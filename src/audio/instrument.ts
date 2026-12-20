import { clamp } from '../util/notes';
import { createImpulse } from './reverb';
import type { SampleBank } from './sampleBank';
import { roomDecaySeconds, type SoundSettings, VELOCITY_SENS } from './settings';

export interface Voice {
  id: number;
  midi: number;
  source: string;
  /** 곡의 트랙 번호 (건반 연주는 없음) — 같은 높이의 이전 소리는 같은 트랙끼리만 끊음 */
  track: number | undefined;
  start: number;
  sampleEnd: number;
  stopAt: number;
  releaseAt: number | null;
  chokeAt: number | null;
  peak: number;
  /** 반 페달로 늘어난 릴리스(초) */
  releaseExtra: number;
  src: AudioBufferSourceNode;
  env: GainNode;
  choke: GainNode;
  nodes: AudioNode[];
}

/**
 * 동시 발음 수 한도 — 넘으면 가장 오래된 소리부터 정리.
 * 여러 트랙이 같은 음을 겹쳐 울리는 검은악보(Black MIDI)는 한 번에 185개쯤 겹치기도 해서, 잘리는 음이 없도록 넉넉히 둠
 */
const MAX_VOICES = 192;
const ATTACK = 0.003;
/** 이미 울리고 있었을 음을 중간부터 이어 울릴 때, 파형 한가운데서 시작하는 딸깍 소리를 막는 짧은 페이드 인(초) */
const RESUME_FADE = 0.012;
/** 음량·음높이 변화 지점마다 딸깍 소리가 나지 않도록 짧게 이어 줌(초) */
const CURVE_RAMP = 0.005;
/** MIDI 팬이 있을 때 건반 위치에 따른 좌우 퍼짐은 이만큼만 남김 (채널 자리를 지키도록) */
const KEY_SPREAD_WITH_PAN = 0.3;

/** 음이 울리는 동안의 음량 변화: 음 시작 기준 시점(초)과 음량 배율 */
export interface LevelPoint {
  at: number;
  gain: number;
}

/** 음이 울리는 동안의 피치 벤드: 음 시작 기준 시점(초)과 센트 */
export interface BendPoint {
  at: number;
  cents: number;
}

/** 음이 울리는 동안의 팬: 음 시작 기준 시점(초)과 자리 −1..1 */
export interface PanPoint {
  at: number;
  pan: number;
}

/** MIDI 파일에서 온, 음마다의 표현 정보. 비어 있으면 건반으로 친 음과 똑같이 울립니다 */
export interface NoteControl {
  /**
   * 곡의 트랙 번호. 같은 높이를 다시 치면 이전 소리를 댐퍼처럼 끊는데, 같은 트랙끼리만 끊습니다
   * (다른 악기가 같은 음을 길게 끌고 있으면 그대로 둠). 건반 연주는 비워 두어 건반끼리 끊음
   */
  track?: number;
  /** 채널 볼륨·익스프레션(CC7·CC11) 음량 배율 (곡에서 가장 큰 값이 1). 없으면 1 */
  gain?: number;
  /** 울리는 동안 바뀐 음량 */
  levels?: readonly LevelPoint[];
  /** 시작 시점의 피치 벤드(센트) */
  bend?: number;
  /** 울리는 동안 바뀐 피치 벤드 */
  bends?: readonly BendPoint[];
  /** 채널 팬(CC10) −1(왼쪽)..1(오른쪽). 있으면 건반 위치에 따른 퍼짐은 이 자리 둘레로 좁게 */
  pan?: number;
  /** 울리는 동안 바뀐 팬 */
  pans?: readonly PanPoint[];
  /** 서스테인 페달을 반쯤 밟아 늘어난 릴리스(초) — 소리 설정의 Release 에 더함 */
  releaseExtra?: number;
}

/** 울리는 동안 가장 낮게 내려간 피치 벤드(센트, 0 이하) — 샘플이 그만큼 느리게 재생돼 길어짐 */
export function lowestBend(ctl: NoteControl): number {
  let low = Math.min(0, ctl.bend ?? 0);
  for (const b of ctl.bends ?? []) low = Math.min(low, b.cents);
  return low;
}

/** 변화 목록을 음 시작 뒤 offset 초 지점에서 본 것: [그때까지 마지막 변화, 남은 변화(시점을 offset 만큼 당김)] */
function splitAt<P extends { at: number }>(points: readonly P[], offset: number): [P | undefined, P[]] {
  let last: P | undefined;
  const rest: P[] = [];
  for (const p of points) {
    if (p.at <= offset) last = p;
    else rest.push({ ...p, at: p.at - offset });
  }
  return [last, rest];
}

/**
 * 음 시작 뒤 offset 초 지점부터 본 표현 정보 — 그 시점의 음량·피치 벤드·팬으로 시작하고, 뒤의 변화는 앞당김.
 * 곡 중간부터 재생할 때 이미 울리고 있었을 음을 이어 울리는 데 씀
 */
export function controlFrom(ctl: NoteControl, offset: number): NoteControl {
  if (offset <= 0) return ctl;
  const out: NoteControl = { ...ctl };
  if (ctl.levels) {
    const [last, rest] = splitAt(ctl.levels, offset);
    if (last) out.gain = last.gain;
    out.levels = rest.length ? rest : undefined;
  }
  if (ctl.bends) {
    const [last, rest] = splitAt(ctl.bends, offset);
    if (last) out.bend = last.cents;
    out.bends = rest.length ? rest : undefined;
  }
  if (ctl.pans) {
    const [last, rest] = splitAt(ctl.pans, offset);
    if (last) out.pan = last.pan;
    out.pans = rest.length ? rest : undefined;
  }
  return out;
}

/** 음 시작부터 offset 초 동안 샘플이 실제로 지나간 길이(초, 재생 속도 1 기준) — 피치 벤드로 올라간 동안은 빨리, 내려간 동안은 느리게 */
export function bentSeconds(ctl: NoteControl, offset: number): number {
  let from = 0;
  let cents = ctl.bend ?? 0;
  let sum = 0;
  for (const b of ctl.bends ?? []) {
    if (b.at >= offset) break;
    sum += (b.at - from) * 2 ** (cents / 1200);
    from = b.at;
    cents = b.cents;
  }
  return sum + (offset - from) * 2 ** (cents / 1200);
}
let voiceSeq = 0;

type HoldableParam = AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };

/**
 * 오디오 컨텍스트 하나에 속한 악기(보이스 + 마스터 체인).
 * 실시간 연주용 AudioContext 와 WAV 렌더링용 OfflineAudioContext 에서 똑같이 동작하므로
 * 내보낸 파일이 들리는 소리와 동일합니다.
 *
 * 보이스: source → (벨로시티 로우패스) → env → choke → panner → (트랙 음량) → bus
 * 마스터: bus → EQ(저역/프레즌스/고역) → [dry | convolver → wet] → glue 컴프 → volume → 리미터 → output
 */
export class Instrument {
  readonly output: GainNode;
  bank: SampleBank | null;
  /**
   * 곡의 트랙마다 따로 고른 사운드 뱅크(유닛 소리 섞기). 여기 없는 트랙과 건반 연주는 bank 를 씁니다.
   */
  trackBanks: ReadonlyMap<number, SampleBank> = new Map();
  settings: SoundSettings;

  private readonly bus: GainNode;
  private readonly lowShelf: BiquadFilterNode;
  private readonly presence: BiquadFilterNode;
  private readonly highShelf: BiquadFilterNode;
  private readonly dry: GainNode;
  private readonly wet: GainNode;
  private readonly convolver: ConvolverNode;
  private readonly glue: DynamicsCompressorNode;
  private readonly master: GainNode;
  private readonly limiter: DynamicsCompressorNode;
  private voices: Voice[] = [];
  /** 곡의 트랙마다 둔 음량 노드(트랙 페이더). 처음 그 트랙의 음이 울릴 때 만듭니다 */
  private readonly trackBus = new Map<number, GainNode>();
  private readonly trackGain = new Map<number, number>();
  private roomKey = -1;
  private roomTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly ctx: BaseAudioContext,
    bank: SampleBank | null,
    settings: SoundSettings,
    private readonly live = true,
  ) {
    this.bank = bank;
    this.settings = { ...settings };
    this.bus = new GainNode(ctx, { gain: 0.55 });
    this.lowShelf = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 180 });
    this.presence = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 2800, Q: 0.8 });
    this.highShelf = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 6500 });
    this.dry = new GainNode(ctx);
    this.wet = new GainNode(ctx);
    this.convolver = new ConvolverNode(ctx);
    this.glue = new DynamicsCompressorNode(ctx, { threshold: -20, knee: 12, ratio: 2.5, attack: 0.01, release: 0.2 });
    this.master = new GainNode(ctx);
    this.limiter = new DynamicsCompressorNode(ctx, { threshold: -2, knee: 0, ratio: 20, attack: 0.002, release: 0.12 });
    this.output = new GainNode(ctx);

    this.bus.connect(this.lowShelf).connect(this.presence).connect(this.highShelf);
    this.highShelf.connect(this.dry).connect(this.glue);
    this.highShelf.connect(this.convolver).connect(this.wet).connect(this.glue);
    this.glue.connect(this.master).connect(this.limiter).connect(this.output);
    this.applySettings(this.settings, true);
  }

  applySettings(s: SoundSettings, immediate = false): void {
    this.settings = { ...s };
    const t = this.ctx.currentTime;
    const set = (p: AudioParam, v: number) => {
      if (immediate) p.value = v;
      else p.setTargetAtTime(v, t, 0.03);
    };
    set(this.master.gain, s.volume * s.volume * 1.25);
    set(this.highShelf.gain, s.tone * 9);
    set(this.lowShelf.gain, -s.tone * 3.5);
    set(this.presence.gain, s.tone * 2.5);
    set(this.wet.gain, s.reverb * 1.1);
    set(this.dry.gain, 1 - s.reverb * 0.4);

    const key = Math.round(s.roomSize * 100);
    if (key !== this.roomKey) {
      this.roomKey = key;
      const apply = () => {
        this.convolver.buffer = createImpulse(this.ctx, roomDecaySeconds(s.roomSize));
      };
      if (immediate || !this.live) apply();
      else {
        if (this.roomTimer) clearTimeout(this.roomTimer);
        this.roomTimer = setTimeout(apply, 140);
      }
    }
  }

  /** 잔향 꼬리 길이(초) — 렌더링 길이 계산용 */
  tailSeconds(): number {
    return roomDecaySeconds(this.settings.roomSize) + this.settings.release + 0.3;
  }

  /**
   * 트랙 음량(배율, 1 = 그대로). 이미 울리고 있는 음에도 바로 적용됩니다.
   * 건반 연주처럼 트랙이 없는 음에는 쓰이지 않습니다.
   */
  setTrackGain(track: number, gain: number, immediate = false): void {
    this.trackGain.set(track, gain);
    const node = this.trackBus.get(track);
    if (!node) return;
    if (immediate) node.gain.value = gain;
    else node.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.02);
  }

  /** 트랙 음량을 모두 1 로 */
  resetTrackGains(): void {
    for (const t of [...this.trackGain.keys()]) this.setTrackGain(t, 1);
    this.trackGain.clear();
  }

  private destinationFor(track: number | undefined): AudioNode {
    if (track === undefined) return this.bus;
    let node = this.trackBus.get(track);
    if (!node) {
      node = new GainNode(this.ctx, { gain: this.trackGain.get(track) ?? 1 });
      node.connect(this.bus);
      this.trackBus.set(track, node);
    }
    return node;
  }

  /** 이 트랙의 음이 쓸 사운드 뱅크 */
  bankFor(track: number | undefined): SampleBank | null {
    return (track !== undefined ? this.trackBanks.get(track) : undefined) ?? this.bank;
  }

  private velocityGain(v: number): number {
    const exponent = 0.45 + VELOCITY_SENS * 2.1;
    return 0.04 + 0.96 * Math.pow(v, exponent);
  }

  private endOf(v: Voice): number {
    return Math.min(v.sampleEnd, v.stopAt);
  }

  /**
   * 음 하나를 재생합니다.
   * duration 이 null 이면 releaseVoice() 가 호출될 때까지(또는 샘플 끝까지) 울립니다.
   * ctl 은 MIDI 파일에서 온 음량·피치 벤드·팬·반 페달 정보 (세기와 따로 적용).
   * offset 이 있으면 음이 이미 그만큼(초) 울리고 있었던 것으로 보고 샘플 중간부터 이어 울립니다 (duration 은 남은 길이).
   */
  playNote(
    midi: number,
    velocity: number,
    when: number,
    duration: number | null,
    source: string,
    ctl: NoteControl = {},
    offset = 0,
  ): Voice | null {
    const bank = this.bankFor(ctl.track);
    if (!bank) return null;
    const skipped = offset > 0 ? bentSeconds(ctl, offset) : 0;
    ctl = controlFrom(ctl, offset);
    const level = ctl.gain ?? 1;
    const levelChanges = ctl.levels;
    // 처음부터 끝까지 음량이 0 이면 보이스를 쓰지 않음 (다른 음이 동시 발음 한도로 끊기지 않게)
    if (level <= 0 && !levelChanges?.some((c) => c.gain > 0)) return null;
    const ctx = this.ctx;
    const s = this.settings;
    const t = Math.max(when, ctx.currentTime);
    const vel = clamp(velocity, 0.01, 1);
    const { buffer, rate } = bank.pick(midi + s.transpose);
    // 이어 울릴 음의 샘플이 이미 끝났으면 건너뜀
    const sampleOffset = skipped * rate;
    if (sampleOffset >= buffer.duration) return null;
    const peak = this.velocityGain(vel) * bank.levelTrim;

    // 피치 벤드는 재생 속도로 옮김 (detune, 센트) — 샘플러답게 길이와 음색도 그만큼 함께 변함
    const cents = ctl.bend ?? 0;
    const src = new AudioBufferSourceNode(ctx, { buffer, playbackRate: rate, detune: cents });
    if (ctl.bends?.length) {
      let prev = cents;
      for (const b of ctl.bends) {
        src.detune.setValueAtTime(prev, t + b.at);
        src.detune.linearRampToValueAtTime(b.cents, t + b.at + CURVE_RAMP);
        prev = b.cents;
      }
    }
    const env = new GainNode(ctx, { gain: 0 });
    const choke = new GainNode(ctx, { gain: 1 });
    const spread = clamp((midi - 64) / 40, -1, 1) * s.width * 0.85;
    const place = (p: number) => clamp(p + spread * KEY_SPREAD_WITH_PAN, -1, 1);
    const position = ctl.pan === undefined ? spread : place(ctl.pan);
    const pan = new StereoPannerNode(ctx, { pan: position });
    if (ctl.pans?.length) {
      let prev = position;
      for (const p of ctl.pans) {
        const next = place(p.pan);
        pan.pan.setValueAtTime(prev, t + p.at);
        pan.pan.linearRampToValueAtTime(next, t + p.at + CURVE_RAMP);
        prev = next;
      }
    }
    const nodes: AudioNode[] = [src, env, choke, pan];
    let head: AudioNode = src;
    if (s.velocityTone) {
      const cutoff = Math.min(20000, 1000 * Math.pow(2, Math.pow(vel, 0.7) * 4.3));
      const lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: cutoff, Q: 0.3 });
      src.connect(lp);
      head = lp;
      nodes.push(lp);
    }
    head.connect(env);
    let tail: AudioNode = env;
    if (level !== 1 || levelChanges?.length) {
      const lv = new GainNode(ctx, { gain: level });
      let prev = level;
      for (const c of levelChanges ?? []) {
        lv.gain.setValueAtTime(prev, t + c.at);
        lv.gain.linearRampToValueAtTime(c.gain, t + c.at + CURVE_RAMP);
        prev = c.gain;
      }
      env.connect(lv);
      tail = lv;
      nodes.push(lv);
    }
    tail.connect(choke);
    choke.connect(pan);
    pan.connect(this.destinationFor(ctl.track));

    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + (offset > 0 ? RESUME_FADE : ATTACK));
    src.start(t, sampleOffset);

    const voice: Voice = {
      id: ++voiceSeq,
      midi,
      source,
      track: ctl.track,
      start: t,
      sampleEnd: t + (buffer.duration - sampleOffset) / (rate * 2 ** (lowestBend(ctl) / 1200)),
      stopAt: Infinity,
      releaseAt: null,
      chokeAt: null,
      peak,
      releaseExtra: ctl.releaseExtra ?? 0,
      src,
      env,
      choke,
      nodes,
    };

    // 이미 끝난 보이스는 추적 목록에서 정리
    this.voices = this.voices.filter((o) => this.endOf(o) > t - 0.05);
    // 같은 건반을 다시 치면 이전 소리를 댐퍼처럼 빠르게 줄임 — 같은 트랙(건반 연주는 건반끼리)일 때만
    for (const o of this.voices) if (o.midi === midi && o.track === ctl.track && this.endOf(o) > t) this.chokeVoice(o, t, 0.045);
    // 동시 발음 수 제한: 가장 오래된 소리부터 정리
    const active = this.voices.filter((o) => o.start <= t && this.endOf(o) > t && o.chokeAt === null);
    if (active.length >= MAX_VOICES) {
      active.sort((a, b) => a.start - b.start);
      for (let i = 0; i <= active.length - MAX_VOICES; i++) this.chokeVoice(active[i], t, 0.03);
    }

    src.onended = () => this.dispose(voice);
    this.voices.push(voice);
    if (duration !== null) this.releaseVoice(voice, t + Math.max(0.02, duration));
    return voice;
  }

  releaseVoice(v: Voice, when: number): void {
    if (this.settings.oneShot) return;
    if (v.releaseAt !== null && v.releaseAt <= when) return;
    if (when >= this.endOf(v)) return;
    v.releaseAt = when;
    const t = Math.max(when, v.start + ATTACK);
    const rel = Math.max(0.02, this.settings.release + v.releaseExtra);
    const g = v.env.gain as HoldableParam;
    if (typeof g.cancelAndHoldAtTime === 'function') g.cancelAndHoldAtTime(t);
    else {
      g.cancelScheduledValues(t);
      g.setValueAtTime(v.peak, t);
    }
    g.setTargetAtTime(0, t, rel / 5);
    this.setStop(v, t + rel + 0.03);
  }

  private chokeVoice(v: Voice, when: number, fade: number): void {
    if (v.chokeAt !== null && v.chokeAt <= when) return;
    v.chokeAt = when;
    const g = v.choke.gain;
    g.cancelScheduledValues(when);
    g.setValueAtTime(1, when);
    g.linearRampToValueAtTime(0, when + fade);
    this.setStop(v, when + fade + 0.01);
  }

  private setStop(v: Voice, t: number): void {
    if (t >= v.stopAt) return;
    v.stopAt = t;
    try {
      v.src.stop(t);
    } catch {
      /* 일부 구형 브라우저는 stop() 재호출을 허용하지 않음 — 게인으로 이미 정리됨 */
    }
  }

  /** 특정 소스(또는 전체)의 소리를 짧게 페이드 아웃 */
  chokeAll(source?: string): void {
    const t = this.ctx.currentTime;
    for (const v of this.voices) {
      if (source && v.source !== source) continue;
      if (this.endOf(v) > t) this.chokeVoice(v, t, 0.04);
    }
  }

  private dispose(v: Voice): void {
    for (const n of v.nodes) n.disconnect();
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }
}
