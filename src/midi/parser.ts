import { finalizeSong, regularBars, TRACK_COLORS, type Song, type SongNote, type SongTrack } from './song';

/** 표준 MIDI 파일(SMF 0/1/2, RIFF-RMID 포함) 파서 — 외부 라이브러리 없이 구현 */

export type MidiEvent =
  | { kind: 'on'; tick: number; ch: number; note: number; vel: number }
  | { kind: 'off'; tick: number; ch: number; note: number }
  | { kind: 'cc'; tick: number; ch: number; cc: number; value: number }
  /** 피치 벤드 −8192..8191 (0 이 가운데) */
  | { kind: 'bend'; tick: number; ch: number; value: number }
  | { kind: 'program'; tick: number; ch: number; program: number };

export interface ParsedTrack {
  name: string;
  events: MidiEvent[];
  endTick: number;
}

export interface ParsedMidi {
  format: number;
  /** 4분음표당 틱 (SMPTE 타이밍이면 null) */
  ppq: number | null;
  /** SMPTE 타이밍일 때 초당 틱 */
  ticksPerSecond: number | null;
  tracks: ParsedTrack[];
  tempos: { tick: number; uspq: number }[];
  timeSigs: { tick: number; num: number; den: number }[];
  /** SysEx 로 정한 드럼 채널 (GM·GS·XG 리셋, GS·XG 드럼 파트 지정). 없으면 10번 채널만 드럼 */
  drumParts: DrumPart[];
}

export interface DrumPart {
  tick: number;
  ch: number;
  drum: boolean;
}

/**
 * 드럼 채널을 정하는 SysEx 를 읽습니다 (data 는 F0 다음 바이트부터).
 * - GM·GM2 System On, GS 리셋, XG System On: 10번 채널만 드럼으로 되돌림
 * - GS 「USE FOR RHYTHM PART」(41 dev 42 12 40 1x 15 vv): 파트 x 를 드럼(vv 1·2) 또는 일반(0)으로
 * - XG 「PART MODE」(43 1n 4C 08 pp 07 vv): 파트 pp 를 드럼(vv 1 이상) 또는 일반(0)으로
 */
function readSysEx(d: Uint8Array, tick: number, out: DrumPart[]): void {
  const reset = () => {
    for (let ch = 0; ch < 16; ch++) out.push({ tick, ch, drum: ch === 9 });
  };
  if (d[0] === 0x7e && d[2] === 0x09 && (d[3] === 0x01 || d[3] === 0x03)) {
    reset();
  } else if (d[0] === 0x41 && d[2] === 0x42 && d[3] === 0x12) {
    const [a1, a2, a3, v] = [d[4], d[5], d[6], d[7]];
    if ((a1 === 0x40 || a1 === 0x00) && a2 === 0x00 && a3 === 0x7f) reset(); // GS 리셋 · 시스템 모드 설정
    else if (a1 === 0x40 && (a2 & 0xf0) === 0x10 && a3 === 0x15 && v !== undefined) {
      // GS 파트 번호: x = 0 이 10번 파트, 1–9 가 1–9번, A–F 가 11–16번
      const x = a2 & 0x0f;
      out.push({ tick, ch: x === 0 ? 9 : x <= 9 ? x - 1 : x, drum: v > 0 });
    }
  } else if (d[0] === 0x43 && (d[1] & 0xf0) === 0x10 && d[2] === 0x4c) {
    const [a1, a2, a3, v] = [d[3], d[4], d[5], d[6]];
    if (a1 === 0x00 && a2 === 0x00 && a3 === 0x7e) reset();
    else if (a1 === 0x08 && a2 < 16 && a3 === 0x07 && v !== undefined) out.push({ tick, ch: a2, drum: v > 0 });
  }
}

class Reader {
  pos = 0;
  constructor(private readonly b: Uint8Array) {}
  u8(): number {
    if (this.pos >= this.b.length) throw new RangeError('파일이 예상보다 짧습니다');
    return this.b[this.pos++];
  }
  peek(): number {
    return this.b[this.pos] ?? 0;
  }
  u16(): number {
    const a = this.u8();
    return (a << 8) | this.u8();
  }
  u32(): number {
    const a = this.u8();
    const b = this.u8();
    const c = this.u8();
    return ((a << 24) >>> 0) + (b << 16) + (c << 8) + this.u8();
  }
  vlq(): number {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      const c = this.u8();
      v = (v << 7) | (c & 0x7f);
      if (!(c & 0x80)) break;
    }
    return v;
  }
  str(n: number): string {
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.u8());
    return s;
  }
  bytes(n: number): Uint8Array {
    const out = this.b.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
}

function findAscii(bytes: Uint8Array, tag: string, from = 0): number {
  outer: for (let i = from; i <= bytes.length - tag.length; i++) {
    for (let j = 0; j < tag.length; j++) if (bytes[i + j] !== tag.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}

function decodeText(data: Uint8Array): string {
  for (const enc of ['utf-8', 'euc-kr', 'shift_jis']) {
    try {
      return new TextDecoder(enc, { fatal: true }).decode(data).replace(/\0/g, '').trim();
    } catch {
      /* 다음 인코딩 시도 */
    }
  }
  return Array.from(data, (b) => String.fromCharCode(b)).join('').trim();
}

export function parseMidi(input: ArrayBuffer | Uint8Array): ParsedMidi {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const head = findAscii(bytes, 'MThd');
  if (head < 0) throw new Error('MIDI 파일이 아닙니다 (MThd 헤더 없음)');
  const r = new Reader(bytes);
  r.pos = head + 4;
  const headerLen = r.u32();
  const format = r.u16();
  const trackCount = r.u16();
  const division = r.u16();
  r.pos = head + 8 + headerLen;

  let ppq: number | null = null;
  let ticksPerSecond: number | null = null;
  if (division & 0x8000) {
    const fps = 256 - (division >> 8);
    ticksPerSecond = (fps === 29 ? 29.97 : fps) * (division & 0xff);
  } else {
    ppq = division || 480;
  }

  const tracks: ParsedTrack[] = [];
  const tempos: ParsedMidi['tempos'] = [];
  const timeSigs: ParsedMidi['timeSigs'] = [];
  const drumParts: DrumPart[] = [];

  while (tracks.length < trackCount && r.pos + 8 <= bytes.length) {
    const id = r.str(4);
    const len = r.u32();
    const end = Math.min(bytes.length, r.pos + len);
    if (id !== 'MTrk') {
      r.pos = end;
      continue;
    }
    const events: MidiEvent[] = [];
    let name = '';
    let tick = 0;
    let running = 0;
    try {
      while (r.pos < end) {
        tick += r.vlq();
        let status = r.peek();
        if (status & 0x80) r.pos++;
        else if (running) status = running;
        else break; // 손상된 데이터
        if (status === 0xff) {
          const type = r.u8();
          const l = r.vlq();
          const data = r.bytes(l);
          if (type === 0x51 && l >= 3) tempos.push({ tick, uspq: (data[0] << 16) | (data[1] << 8) | data[2] });
          else if (type === 0x58 && l >= 2) timeSigs.push({ tick, num: data[0] || 4, den: 2 ** data[1] });
          else if (type === 0x03 && !name) name = decodeText(data);
          else if (type === 0x2f) break;
        } else if (status === 0xf0 || status === 0xf7) {
          // 길이를 먼저 읽어야 함: `r.pos += r.vlq()` 는 vlq() 가 옮긴 위치를 덮어써 1바이트 덜 건너뜀
          const len = r.vlq();
          const data = r.bytes(len);
          if (status === 0xf0) readSysEx(data, tick, drumParts);
        } else if (status >= 0xf0) {
          r.pos += status === 0xf2 ? 2 : status === 0xf1 || status === 0xf3 ? 1 : 0;
        } else {
          running = status;
          const type = status & 0xf0;
          const ch = status & 0x0f;
          const d1 = r.u8() & 0x7f;
          const d2 = type === 0xc0 || type === 0xd0 ? 0 : r.u8() & 0x7f;
          if (type === 0x90 && d2 > 0) events.push({ kind: 'on', tick, ch, note: d1, vel: d2 });
          else if (type === 0x80 || type === 0x90) events.push({ kind: 'off', tick, ch, note: d1 });
          else if (type === 0xb0) events.push({ kind: 'cc', tick, ch, cc: d1, value: d2 });
          else if (type === 0xc0) events.push({ kind: 'program', tick, ch, program: d1 });
          else if (type === 0xe0) events.push({ kind: 'bend', tick, ch, value: ((d2 << 7) | d1) - 8192 });
        }
      }
    } catch {
      /* 잘린 파일: 읽은 데까지 사용 */
    }
    r.pos = end;
    tracks.push({ name, events, endTick: tick });
  }
  if (!tracks.length) throw new Error('MIDI 트랙을 찾을 수 없습니다');
  return { format, ppq, ticksPerSecond, tracks, tempos, timeSigs, drumParts };
}

/** 템포 맵을 반영한 틱 → 초 변환 함수 */
export function makeTickToSeconds(p: ParsedMidi): (tick: number) => number {
  if (p.ticksPerSecond) {
    const tps = p.ticksPerSecond;
    return (t) => t / tps;
  }
  const ppq = p.ppq ?? 480;
  const segs: { tick: number; time: number; uspq: number }[] = [{ tick: 0, time: 0, uspq: 500000 }];
  for (const tp of [...p.tempos].sort((a, b) => a.tick - b.tick)) {
    const last = segs[segs.length - 1];
    if (tp.tick === last.tick) {
      last.uspq = tp.uspq;
      continue;
    }
    segs.push({ tick: tp.tick, time: last.time + ((tp.tick - last.tick) * last.uspq) / 1e6 / ppq, uspq: tp.uspq });
  }
  return (tick) => {
    let lo = 0;
    let hi = segs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segs[mid].tick <= tick) lo = mid;
      else hi = mid - 1;
    }
    const s = segs[lo];
    return s.time + ((tick - s.tick) * s.uspq) / 1e6 / ppq;
  };
}

interface RawNote {
  start: number;
  end: number;
  note: number;
  vel: number;
  ch: number;
  /** 모든 소리 끄기(CC120)로 끝남 — 페달과 상관없이 그 자리에서 멈춤 */
  cut?: boolean;
}

/** 모든 소리 끄기(CC120)·모든 음 끄기(CC123) */
const ALL_SOUND_OFF = 120;
const ALL_NOTES_OFF = 123;

/** 채널 볼륨·익스프레션의 GM 기본값 (CC7 = 100, CC11 = 127) */
const DEFAULT_VOLUME = 100;
const DEFAULT_EXPRESSION = 127;
/** 피치 벤드 범위: GM 기본 ±2반음, 파일이 RPN 0 으로 바꿀 수 있는 최대 ±24반음 (GM2) */
const DEFAULT_BEND_SEMITONES = 2;
const MAX_BEND_SEMITONES = 24;
/** 음을 뗀 뒤에도 이만큼(초)은 잔향·릴리스가 남으므로 그동안의 음량·음높이 변화도 따라갑니다 */
const CURVE_TAIL = 2.5;
/** 이보다 촘촘한 변화(초)는 하나로 합칩니다 (연속 데이터로 예약이 폭주하지 않게) */
const CURVE_MERGE = 0.015;
/** 소프트 페달(CC67)을 밟고 친 음의 세기 배율 — 3 dB 쯤 작아지고, 터치 음색이 켜져 있으면 조금 어두워짐 */
export const SOFT_PEDAL_VELOCITY = 0.8;
/** 서스테인 페달을 반쯤(값 1–63) 밟고 있을 때 릴리스에 더하는 최대 시간(초) */
export const HALF_PEDAL_RELEASE = 1.5;
/** 페달을 빠르게 떼는 도중 지나가는 중간값은 반 페달이 아니므로, 뗀 뒤 이만큼(초) 지켜본 가장 낮은 값을 씁니다 */
const HALF_PEDAL_SETTLE = 0.15;
/** 피치 벤드를 컨트롤러와 같은 흐름으로 다루기 위한 가상 번호 (값 −8192..8191) */
const BEND = 128;
/** 읽는 컨트롤러: 데이터 입력 6·38, 볼륨 7, 팬 10, 익스프레션 11, 페달 64·66·67, (N)RPN 선택 98–101, 초기화 121 */
const WATCHED_CC = new Set([6, 7, 10, 11, 38, 64, 66, 67, 98, 99, 100, 101, 121]);

/**
 * 채널 볼륨(CC7) × 익스프레션(CC11) → 음량 배율.
 * GM2 권장 곡선 (각각 40·log10(값/127) dB) 이라 값/127 을 제곱해서 곱합니다.
 */
export function channelLevel(volume: number, expression: number): number {
  return (volume / 127) ** 2 * (expression / 127) ** 2;
}

/** 팬(CC10) 값 → −1(왼쪽)..1(오른쪽), 64 가 가운데 */
export function panPosition(value: number): number {
  return value < 64 ? (value - 64) / 64 : (value - 64) / 63;
}

/** 서스테인 페달 값 → 반 페달로 늘어나는 릴리스(초). 뗌(0)과 밟음(64 이상)은 0 */
export function halfPedalRelease(value: number): number {
  return value > 0 && value < 64 ? HALF_PEDAL_RELEASE * (value / 64) ** 1.5 : 0;
}

/** 정렬된 배열에서 x 보다 작은 마지막 값의 인덱스 (없으면 −1) */
function lastBelow(arr: readonly number[], x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** 페달을 밟은 구간들 [from, to) */
interface Spans {
  from: number[];
  to: number[];
}

/** 채널 하나의 컨트롤러 값 흐름: 값이 바뀐 틱과 그 값 (틱 순) */
class Curve {
  readonly ticks: number[] = [];
  readonly values: number[] = [];
  constructor(readonly initial: number) {}

  set(tick: number, value: number): void {
    const n = this.ticks.length;
    if (n && this.ticks[n - 1] === tick) this.values[n - 1] = value;
    else if (value !== (n ? this.values[n - 1] : this.initial)) {
      this.ticks.push(tick);
      this.values.push(value);
    }
  }

  /** tick 보다 뒤인 첫 지점의 인덱스 */
  after(tick: number): number {
    return lastBelow(this.ticks, tick + 1) + 1;
  }

  at(tick: number): number {
    const i = this.after(tick);
    return i > 0 ? this.values[i - 1] : this.initial;
  }

  /** 값이 threshold 이상인 구간들. 끝나지 않은 구간은 end 에서 닫음 */
  spans(threshold: number, end: number): Spans {
    const out: Spans = { from: [], to: [] };
    let on = this.initial >= threshold;
    if (on) out.from.push(0);
    for (let k = 0; k < this.ticks.length; k++) {
      const down = this.values[k] >= threshold;
      if (down && !on) out.from.push(this.ticks[k]);
      else if (!down && on) out.to.push(this.ticks[k]);
      on = down;
    }
    if (on) out.to.push(Math.max(end, out.from[out.from.length - 1]));
    return out;
  }

  /** 음 시작(틱 fromTick, 초 t0) 뒤 until 초까지의 변화 — 시점은 음 시작 기준 초 */
  changes(fromTick: number, t0: number, until: number, toSec: (tick: number) => number): { at: number; value: number }[] | undefined {
    let out: { at: number; value: number }[] | undefined;
    let prev = this.at(fromTick);
    for (let k = this.after(fromTick); k < this.ticks.length; k++) {
      const at = toSec(this.ticks[k]) - t0;
      if (at >= until) break;
      const v = this.values[k];
      const last = out?.[out.length - 1];
      if (last && at - last.at < CURVE_MERGE) last.value = v;
      else if (v !== prev) (out ??= []).push({ at, value: v });
      prev = v;
    }
    return out;
  }
}

interface ChannelState {
  vol: number;
  expr: number;
  /** 피치 벤드 원값 −8192..8191 */
  bend: number;
  bendSemis: number;
  bendCents: number;
  /** 채널 미세 조율 RPN 1 (14비트, 8192 가 가운데, ±100센트) */
  fineTune: number;
  /** 채널 거친 조율 RPN 2 (반음, 0 이 가운데) */
  coarseTune: number;
  rpnMsb: number;
  rpnLsb: number;
  /** 음량 배율 (볼륨 × 익스프레션) */
  level: Curve;
  /** 음높이 변화(센트): 피치 벤드 + 채널 조율 */
  pitch: Curve;
  pan: Curve;
  sustain: Curve;
  sostenuto: Curve;
  soft: Curve;
}

export function songFromMidi(p: ParsedMidi, fileName: string): Song {
  const toSec = makeTickToSeconds(p);
  const lastTick = p.tracks.reduce((m, t) => Math.max(m, t.endTick), 0);
  const defaultLevel = channelLevel(DEFAULT_VOLUME, DEFAULT_EXPRESSION);

  // 채널 메시지(컨트롤러·피치 벤드)를 시간순으로 모아 채널마다 값 흐름을 만듭니다.
  // 채널 메시지라서 어느 트랙에 적혀 있든 같은 채널의 모든 음에 적용됩니다.
  const programs = new Map<number, number>();
  const ctlEvents: { tick: number; ch: number; cc: number; value: number }[] = [];
  // 모든 음·소리 끄기도 채널 메시지라 다른 트랙에 적혀 있어도 그 채널의 음을 끕니다
  const allOff: { tick: number; ch: number; ti: number; cut: boolean }[] = [];
  for (const [ti, tr] of p.tracks.entries()) {
    for (const e of tr.events) {
      if (e.kind === 'cc' && (e.cc === ALL_NOTES_OFF || e.cc === ALL_SOUND_OFF)) allOff.push({ tick: e.tick, ch: e.ch, ti, cut: e.cc === ALL_SOUND_OFF });
      else if (e.kind === 'cc' && WATCHED_CC.has(e.cc)) ctlEvents.push({ tick: e.tick, ch: e.ch, cc: e.cc, value: e.value });
      else if (e.kind === 'bend') ctlEvents.push({ tick: e.tick, ch: e.ch, cc: BEND, value: e.value });
      else if (e.kind === 'program' && !programs.has(e.ch)) programs.set(e.ch, e.program);
    }
  }
  // 같은 틱 안에서는 적힌 순서를 지킴 (RPN 선택 → 데이터 입력) — sort 는 안정 정렬
  ctlEvents.sort((a, b) => a.tick - b.tick);
  allOff.sort((a, b) => a.tick - b.tick);
  const channels = new Map<number, ChannelState>();
  let panUsed = false;
  for (const e of ctlEvents) {
    let c = channels.get(e.ch);
    if (!c) {
      c = {
        vol: DEFAULT_VOLUME,
        expr: DEFAULT_EXPRESSION,
        bend: 0,
        bendSemis: DEFAULT_BEND_SEMITONES,
        bendCents: 0,
        fineTune: 8192,
        coarseTune: 0,
        rpnMsb: 127,
        rpnLsb: 127,
        level: new Curve(defaultLevel),
        pitch: new Curve(0),
        pan: new Curve(0),
        sustain: new Curve(0),
        sostenuto: new Curve(0),
        soft: new Curve(0),
      };
      channels.set(e.ch, c);
    }
    // 고른 RPN: 0 벤드 범위, 1 미세 조율, 2 거친 조율 (그 밖·NRPN·해제는 −1)
    const rpn = c.rpnMsb === 0 ? c.rpnLsb : -1;
    switch (e.cc) {
      case 7:
        c.vol = e.value;
        break;
      case 11:
        c.expr = e.value;
        break;
      case 10:
        c.pan.set(e.tick, panPosition(e.value));
        if (e.value !== 64) panUsed = true;
        break;
      case 64:
        c.sustain.set(e.tick, e.value);
        break;
      case 66:
        c.sostenuto.set(e.tick, e.value >= 64 ? 1 : 0);
        break;
      case 67:
        c.soft.set(e.tick, e.value >= 64 ? 1 : 0);
        break;
      case 101:
        c.rpnMsb = e.value;
        break;
      case 100:
        c.rpnLsb = e.value;
        break;
      case 99:
      case 98: // NRPN 을 고르면 그 뒤 데이터 입력은 벤드 범위가 아님
        c.rpnMsb = c.rpnLsb = 127;
        break;
      // 데이터 입력: MSB(6)를 받으면 LSB(38)는 0 으로 봄 (MIDI 1.0 규격)
      case 6:
        if (rpn === 0) {
          c.bendSemis = Math.min(e.value, MAX_BEND_SEMITONES);
          c.bendCents = 0;
        } else if (rpn === 1) c.fineTune = e.value << 7;
        else if (rpn === 2) c.coarseTune = e.value - 64;
        break;
      case 38:
        if (rpn === 0) c.bendCents = Math.min(e.value, 99);
        else if (rpn === 1) c.fineTune = (c.fineTune & ~0x7f) | e.value;
        break;
      case BEND:
        c.bend = e.value;
        break;
      case 121: // 모든 컨트롤러 초기화 (RP-015): 볼륨·팬·벤드 범위·조율은 그대로
        c.expr = DEFAULT_EXPRESSION;
        c.bend = 0;
        c.sustain.set(e.tick, 0);
        c.sostenuto.set(e.tick, 0);
        c.soft.set(e.tick, 0);
        c.rpnMsb = c.rpnLsb = 127;
        break;
    }
    c.level.set(e.tick, channelLevel(c.vol, c.expr));
    const range = c.bendSemis * 100 + c.bendCents;
    const tuning = c.coarseTune * 100 + ((c.fineTune - 8192) / 8192) * 100;
    c.pitch.set(e.tick, (c.bend >= 0 ? (c.bend / 8191) * range : (c.bend / 8192) * range) + tuning);
  }

  const pedals = new Map<number, { sustain: Spans; sostenuto: Spans }>();
  for (const [ch, c] of channels) pedals.set(ch, { sustain: c.sustain.spans(64, lastTick), sostenuto: c.sostenuto.spans(1, lastTick) });

  /** 건반을 뗀 뒤 소리가 실제로 멈추기 시작하는 틱과, 반 페달로 늘어나는 릴리스(초) */
  const noteEnd = (n: RawNote): { end: number; releaseExtra: number } => {
    const c = channels.get(n.ch);
    const ped = pedals.get(n.ch);
    if (!c || !ped || n.cut) return { end: n.end, releaseExtra: 0 };
    let held = n.end;
    // 소스테누토(CC66): 페달을 밟는 순간 누르고 있던 음만 페달을 뗄 때까지 유지
    const so = lastBelow(ped.sostenuto.from, n.end);
    if (so >= 0 && ped.sostenuto.from[so] >= n.start) held = Math.max(held, ped.sostenuto.to[so]);
    // 서스테인(CC64): 64 이상이면 페달을 뗄 때까지 유지
    let end = held;
    const su = lastBelow(ped.sustain.from, held + 1);
    if (su >= 0 && held < ped.sustain.to[su]) end = ped.sustain.to[su];
    // 반 페달: 페달 값이 1–63 에 머물면 댐퍼가 덜 닿아 소리가 천천히 사라짐
    let v = c.sustain.at(end);
    const limit = toSec(end) + HALF_PEDAL_SETTLE;
    for (let k = c.sustain.after(end); v > 0 && k < c.sustain.ticks.length && toSec(c.sustain.ticks[k]) < limit; k++) {
      v = Math.min(v, c.sustain.values[k]);
    }
    return { end, releaseExtra: halfPedalRelease(v) };
  };

  // (트랙, 채널) 쌍마다 가상 트랙으로 분리 — 포맷 0 파일도 악기별로 나뉨
  const groups = new Map<string, { ti: number; ch: number; name: string; notes: RawNote[] }>();
  p.tracks.forEach((tr, ti) => {
    const open = new Map<number, { tick: number; vel: number }[]>();
    const add = (ch: number, note: number, start: number, end: number, vel: number, cut = false) => {
      const key = `${ti}:${ch}`;
      let g = groups.get(key);
      if (!g) groups.set(key, (g = { ti, ch, name: tr.name, notes: [] }));
      g.notes.push(cut ? { start, end, note, vel, ch, cut } : { start, end, note, vel, ch });
    };
    /** 채널 ch 에서 눌려 있는 음을 모두 tick 에서 뗌 */
    const closeAll = (ch: number, tick: number, cut: boolean) => {
      for (const [k, stack] of open) {
        if (k >> 7 !== ch) continue;
        for (const o of stack) add(ch, k & 127, o.tick, tick, o.vel, cut);
        stack.length = 0;
      }
    };
    // 다른 트랙에 적힌 모든 음 끄기는 같은 틱의 새 음보다 먼저 적용 (끈 뒤 새로 시작하는 음이 살아남게)
    let ai = 0;
    const othersUntil = (tick: number) => {
      for (; ai < allOff.length && allOff[ai].tick <= tick; ai++) {
        const a = allOff[ai];
        if (a.ti !== ti) closeAll(a.ch, a.tick, a.cut);
      }
    };
    for (const e of tr.events) {
      othersUntil(e.tick);
      if (e.kind === 'cc' && (e.cc === ALL_NOTES_OFF || e.cc === ALL_SOUND_OFF)) closeAll(e.ch, e.tick, e.cc === ALL_SOUND_OFF);
      else if (e.kind === 'on') {
        const k = e.ch * 128 + e.note;
        let stack = open.get(k);
        if (!stack) open.set(k, (stack = []));
        stack.push({ tick: e.tick, vel: e.vel });
      } else if (e.kind === 'off') {
        const o = open.get(e.ch * 128 + e.note)?.shift();
        if (o) add(e.ch, e.note, o.tick, e.tick, o.vel);
      }
    }
    othersUntil(tr.endTick);
    for (const [k, stack] of open) for (const o of stack) add(k >> 7, k & 127, o.tick, tr.endTick, o.vel);
  });

  const ordered = [...groups.values()].sort((a, b) => a.ti - b.ti || a.ch - b.ch);
  for (const g of ordered) g.notes.sort((a, b) => a.start - b.start);
  // 드럼 여부는 트랙의 첫 음이 울릴 때의 설정으로 (보통 곡 앞에서 SysEx 로 정함)
  const drumParts = [...p.drumParts].sort((a, b) => a.tick - b.tick);
  const isDrumAt = (ch: number, tick: number): boolean => {
    let drum = ch === 9;
    for (const d of drumParts) {
      if (d.tick > tick) break;
      if (d.ch === ch) drum = d.drum;
    }
    return drum;
  };
  const channelsPerTrack = new Map<number, number>();
  for (const g of ordered) channelsPerTrack.set(g.ti, (channelsPerTrack.get(g.ti) ?? 0) + 1);

  const tracks: SongTrack[] = [];
  const notes: SongNote[] = [];
  // 음마다 시작 시점 음량과, 울리는 동안의 음량 변화 (아래에서 곡 전체 기준으로 정규화)
  const rawLevel: number[] = [];
  const rawChanges: ({ at: number; value: number }[] | undefined)[] = [];
  ordered.forEach((g, index) => {
    const isDrum = isDrumAt(g.ch, g.notes[0]?.start ?? 0);
    let name = g.name || (isDrum ? '드럼' : `트랙 ${index + 1}`);
    if ((channelsPerTrack.get(g.ti) ?? 0) > 1) name += ` · Ch ${g.ch + 1}`;
    tracks.push({
      index,
      name,
      channel: g.ch,
      program: programs.get(g.ch) ?? 0,
      isDrum,
      noteCount: g.notes.length,
      color: TRACK_COLORS[index % TRACK_COLORS.length],
    });
    g.notes.forEach((n, i) => {
      const held = noteEnd(n);
      let end = held.end;
      if (end > n.end) {
        // 페달로 늘어난 음은 같은 음이 다시 시작되면 끊음
        for (let j = i + 1; j < g.notes.length; j++) {
          if (g.notes[j].note === n.note && g.notes[j].start > n.start) {
            end = Math.min(end, g.notes[j].start);
            break;
          }
        }
      }
      const c = channels.get(n.ch);
      const t0 = toSec(n.start);
      const duration = Math.max(0.03, toSec(Math.max(end, n.start)) - t0);
      const soft = !!c && c.soft.at(n.start) > 0;
      const note: SongNote = {
        midi: n.note,
        time: t0,
        duration,
        velocity: (n.vel / 127) * (soft ? SOFT_PEDAL_VELOCITY : 1),
        track: index,
        channel: n.ch,
      };
      if (held.releaseExtra > 0) note.releaseExtra = held.releaseExtra;
      const until = duration + CURVE_TAIL + held.releaseExtra;
      // 팬을 쓰는 곡이면 모든 음에 자리를 줌 (팬이 없는 채널은 가운데). 울리는 동안 움직이면 따라감
      if (panUsed) {
        note.pan = c ? c.pan.at(n.start) : 0;
        const pans = c?.pan.changes(n.start, t0, until, toSec);
        if (pans) note.pans = pans.map((p) => ({ at: p.at, pan: p.value }));
      }
      if (c) {
        const cents = c.pitch.at(n.start);
        if (cents !== 0) note.bend = cents;
        const bends = c.pitch.changes(n.start, t0, until, toSec);
        if (bends) note.bends = bends.map((b) => ({ at: b.at, cents: b.value }));
      }
      notes.push(note);
      rawLevel.push(c ? c.level.at(n.start) : defaultLevel);
      rawChanges.push(c?.level.changes(n.start, t0, until, toSec));
    });
  });

  if (!notes.length) throw new Error('재생할 음이 없는 MIDI 파일입니다');

  // 곡에서 가장 큰 음량(드럼 제외)을 1 로 맞춥니다. 음량 정보가 없는 파일은 모든 음이 1 이라 예전과 똑같이 울립니다.
  let maxLevel = 0;
  const scan = (drums: boolean) => {
    for (let i = 0; i < notes.length; i++) {
      if (tracks[notes[i].track].isDrum !== drums) continue;
      maxLevel = Math.max(maxLevel, rawLevel[i]);
      for (const c of rawChanges[i] ?? []) maxLevel = Math.max(maxLevel, c.value);
    }
  };
  scan(false);
  if (maxLevel === 0) scan(true);
  if (maxLevel > 0) {
    for (let i = 0; i < notes.length; i++) {
      const gain = rawLevel[i] / maxLevel;
      if (Math.abs(gain - 1) > 1e-9) notes[i].gain = gain;
      const changes = rawChanges[i];
      if (changes) notes[i].levels = changes.map((c) => ({ at: c.at, gain: c.value / maxLevel }));
    }
  }

  // 곡 템포는 첫 음이 울릴 때의 템포로 표시 (곡 앞에 다른 템포의 짧은 준비 마디를 둔 파일이 있음)
  let firstTick = Infinity;
  for (const g of ordered) if (g.notes.length) firstTick = Math.min(firstTick, g.notes[0].start);
  let uspq = 0;
  for (const t of [...p.tempos].sort((a, b) => a.tick - b.tick)) {
    if (uspq && t.tick > firstTick) break;
    uspq = t.uspq;
  }
  const bpm = uspq ? Math.round(60e6 / uspq) : 120;
  const duration = notes.reduce((m, n) => Math.max(m, n.time + n.duration), toSec(lastTick));
  let bars: number[] = [];
  if (p.ppq) {
    const ppq = p.ppq;
    const sigs = [...p.timeSigs].sort((a, b) => a.tick - b.tick);
    let sig = { tick: 0, num: 4, den: 4 };
    let si = 0;
    let tick = 0;
    for (let guard = 0; tick <= lastTick && guard < 50000; guard++) {
      while (si < sigs.length && sigs[si].tick <= tick) sig = sigs[si++];
      bars.push(toSec(tick));
      let next = tick + ((ppq * 4) / sig.den) * sig.num;
      if (si < sigs.length && sigs[si].tick > tick && sigs[si].tick < next) next = sigs[si].tick;
      tick = next;
    }
  } else {
    bars = regularBars(duration, 120, 4);
  }

  const name = fileName.replace(/\.(mid|midi|kar|rmi)$/i, '');
  return finalizeSong({ name, source: 'file', duration, notes, tracks, bars, bpm });
}
