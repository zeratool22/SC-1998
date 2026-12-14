import type { AudioEngine, VoiceEvent } from './audio/engine';
import type { VoiceId } from './audio/voices';
import { finalizeSong, regularBars, TRACK_COLORS, type Song } from './midi/song';

export interface TakeNote {
  midi: number;
  velocity: number;
  time: number;
  duration: number;
}

export interface Take {
  id: string;
  name: string;
  createdAt: number;
  duration: number;
  voiceId: VoiceId;
  notes: TakeNote[];
}

/**
 * 연주 녹음기.
 * 오디오 자체가 아니라 "어떤 음을 언제, 얼마나 세게" 쳤는지를 기록합니다.
 * 내보낼 때 오프라인 렌더링하므로 음질 손실·끊김이 없고, MIDI 로도 저장할 수 있습니다.
 */
export class Recorder {
  recording = false;
  private startTime = 0;
  private notes: TakeNote[] = [];
  private open = new Map<number, TakeNote>();

  constructor(private readonly engine: AudioEngine) {
    engine.onVoice((e) => this.handle(e));
  }

  get elapsed(): number {
    return this.recording ? this.engine.now - this.startTime : 0;
  }

  start(): void {
    this.recording = true;
    this.startTime = this.engine.now;
    this.notes = [];
    this.open.clear();
  }

  private handle(e: VoiceEvent): void {
    if (!this.recording) return;
    if (e.kind === 'start') {
      const time = e.time - this.startTime;
      if (time < 0) return;
      const n: TakeNote = { midi: e.midi, velocity: e.velocity, time, duration: -1 };
      this.notes.push(n);
      this.open.set(e.id, n);
    } else {
      const n = this.open.get(e.id);
      if (!n) return;
      n.duration = Math.max(0.03, e.time - this.startTime - n.time);
      this.open.delete(e.id);
    }
  }

  stop(name: string, voiceId: VoiceId): Take | null {
    if (!this.recording) return null;
    this.recording = false;
    const end = this.engine.now - this.startTime;
    for (const n of this.open.values()) n.duration = Math.max(0.03, end - n.time);
    this.open.clear();
    const notes = this.notes.filter((n) => n.time <= end).map((n) => ({ ...n, duration: Math.min(n.duration, Math.max(0.03, end - n.time + 2)) }));
    this.notes = [];
    if (!notes.length) return null;
    return {
      id: `take-${Date.now().toString(36)}`,
      name,
      createdAt: Date.now(),
      duration: end,
      voiceId,
      notes,
    };
  }
}

export function songFromTake(take: Take): Song {
  return finalizeSong({
    name: take.name,
    source: 'take',
    duration: take.duration,
    notes: take.notes.map((n) => ({ ...n, track: 0, channel: 0 })),
    tracks: [{ index: 0, name: '내 연주', channel: 0, program: 0, isDrum: false, noteCount: take.notes.length, color: TRACK_COLORS[0] }],
    bars: regularBars(take.duration, 120, 4),
    bpm: 120,
  });
}
