/**
 * 전자피아노(MIDI 장치) → 피아노 입력. Web MIDI API 를 씁니다.
 *
 * USB 케이블(또는 MIDI 인터페이스)로 연결한 장치의 건반과 페달 3개(서스테인·소스테누토·소프트)를 받아 엔진으로 넘깁니다.
 * 연결된 입력 장치를 모두 듣고, 연주 도중에 꽂거나 뽑아도 바로 따라갑니다.
 * Web MIDI 는 HTTPS 또는 localhost 에서만 동작하고, 브라우저가 처음 한 번 사용 허락을 묻습니다.
 */
import { SOFT_PEDAL_VELOCITY } from '../midi/parser';

/** 장치가 보낸 메시지 하나를 해석한 결과 */
export type DeviceMessage =
  | { type: 'noteOn'; channel: number; note: number; velocity: number }
  | { type: 'noteOff'; channel: number; note: number }
  | { type: 'pedal'; channel: number; pedal: PedalKind; on: boolean }
  | { type: 'allNotesOff'; channel: number }
  | { type: 'resetControllers'; channel: number };

export type PedalKind = 'sustain' | 'sostenuto' | 'soft';
const PEDAL_CC: Record<number, PedalKind> = { 64: 'sustain', 66: 'sostenuto', 67: 'soft' };

/** 상태 바이트 뒤에 오는 데이터 바이트 수 (시스템 익스클루시브는 따로 처리) */
function dataLength(status: number): number {
  const cmd = status & 0xf0;
  if (cmd === 0xc0 || cmd === 0xd0) return 1;
  if (cmd < 0xf0) return 2;
  if (status === 0xf1 || status === 0xf3) return 1;
  if (status === 0xf2) return 2;
  return 0;
}

/**
 * 바이트 묶음을 메시지 단위로 나눕니다.
 * Web MIDI 는 보통 메시지 하나씩 넘기지만, 여러 메시지가 붙어 오거나 상태 바이트를 생략한
 * 러닝 스테이터스, 중간에 끼어든 리얼타임 바이트(클록·액티브 센싱), 잘린 메시지가 와도 안전하게 나눕니다.
 */
export function splitMidiMessages(data: ArrayLike<number>): number[][] {
  const out: number[][] = [];
  let running = 0;
  let i = 0;
  while (i < data.length) {
    const b = data[i] & 0xff;
    if (b >= 0xf8) {
      out.push([b]);
      i++;
      continue;
    }
    if (b === 0xf0) {
      // 시스템 익스클루시브: F7 까지 통째로 건너뜀 (연주와 관계없음)
      let j = i + 1;
      while (j < data.length && (data[j] & 0xff) !== 0xf7) j++;
      out.push([0xf0]);
      i = j + 1;
      running = 0;
      continue;
    }
    let status: number;
    if (b & 0x80) {
      status = b;
      running = b < 0xf0 ? b : 0;
      i++;
    } else if (running) {
      status = running;
    } else {
      i++; // 상태를 모르는 데이터 바이트는 버림
      continue;
    }
    const need = dataLength(status);
    const msg = [status];
    while (msg.length <= need && i < data.length) {
      const d = data[i] & 0xff;
      if (d >= 0xf8) {
        out.push([d]); // 메시지 사이에 끼어든 리얼타임 바이트
        i++;
        continue;
      }
      if (d & 0x80) break; // 데이터가 모자란 채로 다음 메시지가 시작됨
      msg.push(d);
      i++;
    }
    if (msg.length === need + 1) out.push(msg);
  }
  return out;
}

/**
 * MIDI 메시지 하나를 해석합니다. velocity 는 0–1 로 바꿉니다. 연주와 관계없는 메시지는 null.
 * Note On 의 세기 0 은 Note Off 로, 페달(CC64·66·67)은 64 이상을 밟음으로 봅니다.
 */
export function parseMidiMessage(data: ArrayLike<number>): DeviceMessage | null {
  if (data.length < 1) return null;
  const status = data[0];
  if (status < 0x80 || status >= 0xf0) return null;
  const cmd = status & 0xf0;
  const channel = status & 0x0f;
  const d1 = (data[1] ?? 0) & 0x7f;
  const d2 = (data[2] ?? 0) & 0x7f;
  switch (cmd) {
    case 0x90:
      if (data.length < 3) return null;
      return d2 > 0 ? { type: 'noteOn', channel, note: d1, velocity: d2 / 127 } : { type: 'noteOff', channel, note: d1 };
    case 0x80:
      if (data.length < 2) return null;
      return { type: 'noteOff', channel, note: d1 };
    case 0xb0: {
      if (data.length < 3) return null;
      const pedal = PEDAL_CC[d1];
      if (pedal) return { type: 'pedal', channel, pedal, on: d2 >= 64 };
      // 120 모든 소리 끄기 · 123 모든 음 끄기 (장치를 리셋하거나 끌 때 보냄) · 121 컨트롤러 초기화
      if (d1 === 120 || d1 === 123) return { type: 'allNotesOff', channel };
      if (d1 === 121) return { type: 'resetControllers', channel };
      return null;
    }
    default:
      return null;
  }
}

export type DeviceStatus = 'unsupported' | 'off' | 'requesting' | 'denied' | 'ready';

export interface DeviceInfo {
  id: string;
  name: string;
  /** 포트를 열지 못함 (Windows 에서 다른 프로그램이 쓰고 있을 때 등) */
  busy?: boolean;
}

export interface MidiDeviceHandlers {
  noteOn(key: string, midi: number, velocity: number): void;
  noteOff(key: string): void;
  /** 연결된 장치 중 하나라도 서스테인 페달을 밟고 있는지 */
  sustain(on: boolean): void;
  /** 상태나 장치 목록이 바뀜 */
  changed(): void;
  /** 사용 중에 장치를 새로 꽂거나 뽑음, 또는 포트를 열지 못함 */
  plugged?(kind: 'connected' | 'disconnected' | 'busy', device: DeviceInfo): void;
}

interface Attached {
  input: MIDIInput;
  info: DeviceInfo;
  /** 지금 누르고 있는 음 → 그 음을 보낸 채널들. 야마하 Dual(레이어) 처럼 한 건반이 여러 채널로 오면 한 번만 울림 */
  pressed: Map<number, Set<number>>;
  /** 엔진에 Note On 을 보내고 아직 Note Off 를 보내지 않은 음 */
  sounding: Set<number>;
  /** 페달을 밟고 있는 채널 */
  sustain: Set<number>;
  sostenuto: Set<number>;
  soft: Set<number>;
  /** 소스테누토를 밟은 순간 누르고 있던 음 — 건반을 떼도 페달을 뗄 때까지 울림 */
  held: Set<number>;
}

export const deviceName = (port: MIDIPort): string => {
  const name = (port.name ?? '').trim() || 'MIDI 장치';
  const maker = (port.manufacturer ?? '').trim();
  return maker && !name.toLowerCase().includes(maker.toLowerCase()) ? `${maker} ${name}` : name;
};

export class MidiDeviceInput {
  status: DeviceStatus;
  private access: MIDIAccess | null = null;
  private attached = new Map<string, Attached>();
  private pedalOn = false;

  constructor(private readonly h: MidiDeviceHandlers) {
    this.status = MidiDeviceInput.supported ? 'off' : 'unsupported';
  }

  static get supported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function' && window.isSecureContext;
  }

  /** 연결된 입력 장치 */
  get devices(): DeviceInfo[] {
    return [...this.attached.values()].map((a) => ({ ...a.info }));
  }

  /** 이미 허락받은 사이트인지 (묻는 창 없이 바로 연결할 수 있는지) */
  static async permitted(): Promise<boolean> {
    try {
      const p = await navigator.permissions.query({ name: 'midi' as PermissionName });
      return p.state === 'granted';
    } catch {
      return false;
    }
  }

  /** 장치 사용을 요청하고 연결된 입력을 모두 듣기 시작합니다. 거절되면 status 가 'denied' 가 됩니다. */
  async enable(): Promise<void> {
    if (this.status === 'unsupported' || this.status === 'requesting' || this.access) return;
    this.status = 'requesting';
    this.h.changed();
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      if (this.status !== 'requesting') return; // 기다리는 사이 사용 중지됨
      this.access = access;
      for (const input of access.inputs.values()) this.attach(input, false);
      access.onstatechange = (e) => this.onStateChange(e);
      this.status = 'ready';
    } catch {
      if (this.status === 'requesting') this.status = 'denied';
    }
    this.h.changed();
  }

  /** 듣기를 멈추고, 장치에서 누르고 있던 음과 페달을 모두 뗀 뒤 포트를 닫습니다(다른 프로그램이 쓸 수 있게). */
  disable(): void {
    if (this.access) this.access.onstatechange = null;
    for (const a of [...this.attached.values()]) {
      this.detach(a.info.id, false);
      a.input.close().catch(() => {});
    }
    this.access = null;
    if (this.status !== 'unsupported') this.status = 'off';
    this.h.changed();
  }

  /** 장치에서 누르고 있는 음과 페달을 모두 뗀 것으로 합니다 (모든 소리 끄기). */
  releaseAll(): void {
    for (const a of this.attached.values()) this.reset(a);
    this.updatePedal();
  }

  private onStateChange(e: MIDIConnectionEvent): void {
    const port = e.port;
    if (!port || port.type !== 'input') return;
    if (port.state === 'connected') this.attach(port as MIDIInput, true);
    else this.detach(port.id, true);
  }

  private attach(input: MIDIInput, notify: boolean): void {
    if (input.state !== 'connected' || this.attached.has(input.id)) return;
    const a: Attached = {
      input,
      info: { id: input.id, name: deviceName(input) },
      pressed: new Map(),
      sounding: new Set(),
      sustain: new Set(),
      sostenuto: new Set(),
      soft: new Set(),
      held: new Set(),
    };
    this.attached.set(input.id, a);
    input.onmidimessage = (e) => {
      if (e.data) for (const m of splitMidiMessages(e.data)) this.handle(a, m);
    };
    // onmidimessage 를 달면 포트가 저절로 열리지만, 열지 못한 경우(다른 프로그램이 독점 등)를 알기 위해 직접 엽니다.
    input.open().then(
      () => {
        if (a.info.busy && this.attached.get(input.id) === a) {
          a.info.busy = false;
          this.h.changed();
        }
      },
      () => {
        if (this.attached.get(input.id) !== a) return;
        a.info.busy = true;
        this.h.plugged?.('busy', a.info);
        this.h.changed();
      },
    );
    if (notify) {
      this.h.plugged?.('connected', a.info);
      this.h.changed();
    }
  }

  private detach(id: string, notify: boolean): void {
    const a = this.attached.get(id);
    if (!a) return;
    this.attached.delete(id);
    a.input.onmidimessage = null;
    this.reset(a);
    this.updatePedal();
    if (notify) {
      this.h.plugged?.('disconnected', a.info);
      this.h.changed();
    }
  }

  /** 그 장치에서 울리던 음을 모두 끄고 페달 상태를 비움 */
  private reset(a: Attached): void {
    for (const note of [...a.sounding]) this.stop(a, note);
    a.pressed.clear();
    a.sustain.clear();
    a.sostenuto.clear();
    a.soft.clear();
    a.held.clear();
  }

  private key(a: Attached, note: number): string {
    return `dev:${a.info.id}:${note}`;
  }

  private stop(a: Attached, note: number): void {
    if (a.sounding.delete(note)) this.h.noteOff(this.key(a, note));
  }

  private handle(a: Attached, data: number[]): void {
    const m = parseMidiMessage(data);
    if (!m) return;
    switch (m.type) {
      case 'noteOn': {
        const chans = a.pressed.get(m.note);
        // 다른 채널로 이미 누르고 있는 음(레이어) — 소리는 하나만
        if (chans && chans.size && !chans.has(m.channel)) {
          chans.add(m.channel);
          return;
        }
        a.pressed.set(m.note, chans ?? new Set([m.channel]));
        a.sounding.add(m.note);
        this.h.noteOn(this.key(a, m.note), m.note, m.velocity * (a.soft.size ? SOFT_PEDAL_VELOCITY : 1));
        return;
      }
      case 'noteOff': {
        const chans = a.pressed.get(m.note);
        if (!chans?.delete(m.channel) || chans.size) return;
        a.pressed.delete(m.note);
        if (a.sostenuto.size && a.held.has(m.note)) return;
        this.stop(a, m.note);
        return;
      }
      case 'pedal':
        this.setPedal(a, m.pedal, m.channel, m.on);
        return;
      case 'allNotesOff':
        for (const [note, chans] of [...a.pressed]) {
          if (!chans.delete(m.channel) || chans.size) continue;
          a.pressed.delete(note);
          this.stop(a, note);
        }
        return;
      case 'resetControllers':
        for (const p of ['sustain', 'sostenuto', 'soft'] as const) this.setPedal(a, p, m.channel, false);
        return;
    }
  }

  private setPedal(a: Attached, pedal: PedalKind, channel: number, on: boolean): void {
    const set = a[pedal];
    const was = set.size > 0;
    if (on) set.add(channel);
    else set.delete(channel);
    const now = set.size > 0;
    if (pedal === 'sustain') this.updatePedal();
    if (pedal !== 'sostenuto' || was === now) return;
    if (now) {
      for (const note of a.pressed.keys()) a.held.add(note);
    } else {
      for (const note of a.held) if (!a.pressed.has(note)) this.stop(a, note);
      a.held.clear();
    }
  }

  private updatePedal(): void {
    const on = [...this.attached.values()].some((a) => a.sustain.size > 0);
    if (on === this.pedalOn) return;
    this.pedalOn = on;
    this.h.sustain(on);
  }
}
