import { Instrument, type NoteControl, type Voice } from './instrument';
import type { SampleBank } from './sampleBank';
import { DEFAULT_SETTINGS, OUTPUT_TRIM, type SoundSettings } from './settings';

/** 음이 들어온 경로. 'device' 는 Web MIDI 로 연결한 전자피아노 (src/input/midiDevice.ts) */
export type NoteSource = 'keyboard' | 'mouse' | 'song' | 'device';

export interface NoteEvent {
  type: 'on' | 'off';
  key: string;
  midi: number;
  velocity: number;
  source: NoteSource;
}

export type VoiceEvent =
  | { kind: 'start'; id: number; midi: number; velocity: number; time: number; source: NoteSource }
  | { kind: 'release'; id: number; time: number };

interface Held {
  voice: Voice | null;
  midi: number;
  source: NoteSource;
}

/**
 * 실시간 연주 엔진.
 * 모든 입력(컴퓨터 키보드, 마우스/터치, MIDI 파일, 전자피아노)은 이 클래스를 통해 소리를 냅니다.
 * - noteOn/noteOff: 누르고 있는 동안 울리는 실시간 입력 (key 는 입력 장치별 고유 식별자)
 * - scheduleNote: 시작 시각과 길이를 미리 아는 음 (MIDI 파일 재생)
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  instrument: Instrument | null = null;
  settings: SoundSettings;
  sustain = false;
  analysers: [AnalyserNode, AnalyserNode] | null = null;

  private held = new Map<string, Held>();
  private sustained = new Set<Voice>();
  private noteListeners = new Set<(e: NoteEvent) => void>();
  private voiceListeners = new Set<(e: VoiceEvent) => void>();
  private pedalListeners = new Set<(on: boolean) => void>();

  constructor(settings: Partial<SoundSettings> = {}) {
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
  }

  /** 사용자 제스처(클릭 등) 안에서 호출해야 합니다. */
  async start(): Promise<AudioContext> {
    if (this.ctx) {
      if (this.ctx.state !== 'running') await this.ctx.resume();
      return this.ctx;
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const inst = new Instrument(ctx, null, this.settings, true);
    // 스피커 앞에서 앱 전체 출력 비율을 곱합니다. 레벨 미터는 그 앞(볼륨 노브까지 반영)을 봅니다.
    const trim = new GainNode(ctx, { gain: OUTPUT_TRIM });
    inst.output.connect(trim).connect(ctx.destination);
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    const l = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0 });
    const r = new AnalyserNode(ctx, { fftSize: 1024, smoothingTimeConstant: 0 });
    inst.output.connect(split);
    split.connect(l, 0);
    split.connect(r, 1);
    this.analysers = [l, r];
    this.instrument = inst;
    if (ctx.state !== 'running') await ctx.resume();
    return ctx;
  }

  get now(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /** 출력 지연(초) — 시각화를 소리에 맞추는 데 사용 */
  get outputLatency(): number {
    const c = this.ctx as (AudioContext & { outputLatency?: number }) | null;
    if (!c) return 0;
    return (c.outputLatency || 0) + (c.baseLatency || 0);
  }

  get bank(): SampleBank | null {
    return this.instrument?.bank ?? null;
  }

  setBank(bank: SampleBank): void {
    if (this.instrument) this.instrument.bank = bank;
  }

  /** 곡의 트랙마다 고른 사운드 뱅크(유닛 소리 섞기). 비우면 모든 트랙이 setBank 의 뱅크를 씁니다 */
  setTrackBanks(banks: ReadonlyMap<number, SampleBank>): void {
    if (this.instrument) this.instrument.trackBanks = banks;
  }

  /** 곡의 트랙 음량(배율). 울리고 있는 음에도 바로 적용 */
  setTrackGain(track: number, gain: number): void {
    this.instrument?.setTrackGain(track, gain);
  }

  resetTrackGains(): void {
    this.instrument?.resetTrackGains();
  }

  updateSettings(partial: Partial<SoundSettings>): void {
    Object.assign(this.settings, partial);
    this.instrument?.applySettings(this.settings);
  }

  noteOn(key: string, midi: number, velocity: number, source: NoteSource): void {
    const inst = this.instrument;
    const ctx = this.ctx;
    if (!inst || !ctx) return;
    // 운영체제가 오디오 출력을 바꾸거나 잠자기에서 깨어나 멈춘 경우 다시 켬 (이미 한 번 시작한 페이지라 허용됨)
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (this.held.has(key)) this.noteOff(key);
    // 페달로 유지 중인 같은 음을 다시 치면 이전 음을 놓아줌
    for (const v of this.sustained) {
      if (v.midi === midi) {
        this.sustained.delete(v);
        this.release(v);
      }
    }
    const voice = inst.playNote(midi, velocity, ctx.currentTime, null, source);
    this.held.set(key, { voice, midi, source });
    this.emitNote({ type: 'on', key, midi, velocity, source });
    if (voice) this.emitVoice({ kind: 'start', id: voice.id, midi, velocity, time: voice.start, source });
  }

  noteOff(key: string): void {
    const h = this.held.get(key);
    if (!h) return;
    this.held.delete(key);
    this.emitNote({ type: 'off', key, midi: h.midi, velocity: 0, source: h.source });
    if (!h.voice) return;
    if (this.sustain) {
      this.sustained.add(h.voice);
      return;
    }
    this.release(h.voice);
  }

  isHeld(key: string): boolean {
    return this.held.has(key);
  }

  setSustain(on: boolean): void {
    if (on === this.sustain) return;
    this.sustain = on;
    if (!on) {
      for (const v of this.sustained) this.release(v);
      this.sustained.clear();
    }
    for (const fn of this.pedalListeners) fn(on);
  }

  scheduleNote(
    midi: number,
    velocity: number,
    when: number,
    duration: number,
    source: NoteSource = 'song',
    ctl?: NoteControl,
    /** 이미 울리고 있었던 시간(초) — 곡 중간부터 재생할 때 샘플 중간부터 이어 울림 */
    offset = 0,
  ): Voice | null {
    const v = this.instrument?.playNote(midi, velocity, when, duration, source, ctl, offset) ?? null;
    if (v) {
      this.emitVoice({ kind: 'start', id: v.id, midi, velocity, time: v.start, source });
      this.emitVoice({ kind: 'release', id: v.id, time: v.start + Math.max(0.02, duration) });
    }
    return v;
  }

  stopSource(source: NoteSource): void {
    this.instrument?.chokeAll(source);
  }

  /** 모든 소리 즉시 정지 (걸린 음 방지) */
  panic(): void {
    for (const key of [...this.held.keys()]) this.noteOff(key);
    this.setSustain(false);
    this.instrument?.chokeAll();
  }

  private release(v: Voice): void {
    const t = this.now;
    this.instrument?.releaseVoice(v, t);
    this.emitVoice({ kind: 'release', id: v.id, time: t });
  }

  onNote(fn: (e: NoteEvent) => void): () => void {
    this.noteListeners.add(fn);
    return () => this.noteListeners.delete(fn);
  }

  onVoice(fn: (e: VoiceEvent) => void): () => void {
    this.voiceListeners.add(fn);
    return () => this.voiceListeners.delete(fn);
  }

  onPedal(fn: (on: boolean) => void): () => void {
    this.pedalListeners.add(fn);
    return () => this.pedalListeners.delete(fn);
  }

  private emitNote(e: NoteEvent): void {
    for (const fn of this.noteListeners) fn(e);
  }

  private emitVoice(e: VoiceEvent): void {
    for (const fn of this.voiceListeners) fn(e);
  }
}
