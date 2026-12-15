import type { AudioEngine } from '../audio/engine';
import type { NoteControl } from '../audio/instrument';
import { lowerBound, type Song, type SongNote } from './song';

/** 재생 속도에 맞춰 음 안의 변화 시점(음량·피치 벤드·팬)을 당기거나 늦춤 */
function atSpeed(n: SongNote, speed: number): NoteControl {
  if (speed === 1 || (!n.levels && !n.bends && !n.pans)) return n;
  return {
    ...n,
    levels: n.levels?.map((c) => ({ at: c.at / speed, gain: c.gain })),
    bends: n.bends?.map((c) => ({ at: c.at / speed, cents: c.cents })),
    pans: n.pans?.map((c) => ({ at: c.at / speed, pan: c.pan })),
  };
}

/**
 * MIDI 곡 재생기 — Web Audio 시계 기반 "미리 예약(lookahead)" 스케줄러.
 * setInterval 타이밍이 흔들려도 음은 샘플 단위로 정확한 시각에 시작됩니다.
 */
export class MidiPlayer {
  song: Song | null = null;
  playing = false;
  speed = 1;
  loop = false;
  transpose = 0;
  muted = new Set<number>();
  onChange: (() => void) | null = null;
  onEnd: (() => void) | null = null;

  private pos = 0;
  private anchorCtx = 0;
  private anchorSong = 0;
  private scheduledUntil = 0;
  private next = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly engine: AudioEngine) {}

  get duration(): number {
    return this.song?.duration ?? 0;
  }

  load(song: Song): void {
    this.halt();
    this.song = song;
    this.pos = 0;
    this.muted = new Set(song.tracks.filter((t) => t.isDrum).map((t) => t.index));
    this.changed();
  }

  unload(): void {
    this.halt();
    this.song = null;
    this.pos = 0;
    this.changed();
  }

  /** 현재 곡 위치(초). 재생 중이면 오디오 시계로 계산 */
  currentTime(): number {
    if (!this.playing || !this.engine.ctx) return this.pos;
    return this.anchorSong + (this.engine.ctx.currentTime - this.anchorCtx) * this.speed;
  }

  play(): void {
    const ctx = this.engine.ctx;
    if (!this.song || !ctx || this.playing) return;
    if (this.pos >= this.duration - 0.05) this.pos = 0;
    this.anchorCtx = ctx.currentTime + 0.06;
    this.anchorSong = this.pos;
    this.scheduledUntil = this.pos;
    this.next = lowerBound(this.song.notes, this.pos);
    this.playing = true;
    this.resumeHeld();
    this.tick();
    this.timer = setInterval(this.tick, 25);
    this.changed();
  }

  pause(): void {
    if (!this.playing) return;
    this.pos = Math.max(0, Math.min(this.duration, this.currentTime()));
    this.halt();
    this.changed();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  stop(): void {
    this.halt();
    this.pos = 0;
    this.changed();
  }

  seek(t: number): void {
    const was = this.playing;
    this.halt();
    this.pos = Math.max(0, Math.min(this.duration, t));
    if (was) this.play();
    else this.changed();
  }

  setSpeed(s: number): void {
    if (this.playing && this.engine.ctx) {
      // 이미 예약된 구간 끝에서 시계를 다시 맞춰 끊김 없이 속도 변경
      const ctxAt = this.anchorCtx + (this.scheduledUntil - this.anchorSong) / this.speed;
      this.anchorCtx = ctxAt;
      this.anchorSong = this.scheduledUntil;
    }
    this.speed = s;
    this.changed();
  }

  setMuted(track: number, muted: boolean): void {
    if (muted) this.muted.add(track);
    else this.muted.delete(track);
    this.changed();
  }

  private halt(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.playing) this.engine.stopSource('song');
    this.playing = false;
  }

  /**
   * 재생 위치보다 앞에서 시작해 아직 울리고 있어야 할 음(페달로 길게 끄는 화음 등)을 그 지점부터 이어 울림.
   * 탐색하거나 일시정지 뒤 다시 재생해도 소리가 비지 않게 합니다
   */
  private resumeHeld(): void {
    const song = this.song;
    if (!song || this.pos <= 0) return;
    const notes = song.notes;
    for (let i = lowerBound(notes, this.pos - song.maxNoteDuration); i < this.next; i++) {
      const n = notes[i];
      const into = this.pos - n.time;
      if (into <= 0 || n.time + n.duration <= this.pos || this.muted.has(n.track)) continue;
      this.engine.scheduleNote(
        n.midi + this.transpose,
        n.velocity,
        this.anchorCtx,
        (n.duration - into) / this.speed,
        'song',
        atSpeed(n, this.speed),
        into / this.speed,
      );
    }
  }

  private tick = (): void => {
    const ctx = this.engine.ctx;
    const song = this.song;
    if (!ctx || !song || !this.playing) return;
    const lookahead = document.hidden ? 1.6 : 0.22;
    const horizon = this.anchorSong + (ctx.currentTime + lookahead - this.anchorCtx) * this.speed;
    const notes = song.notes;
    while (this.next < notes.length && notes[this.next].time < horizon) {
      const n = notes[this.next++];
      if (this.muted.has(n.track)) continue;
      const when = this.anchorCtx + (n.time - this.anchorSong) / this.speed;
      this.engine.scheduleNote(n.midi + this.transpose, n.velocity, when, n.duration / this.speed, 'song', atSpeed(n, this.speed));
    }
    this.scheduledUntil = Math.max(this.scheduledUntil, horizon);

    if (this.currentTime() >= this.duration + 0.25) {
      if (this.loop) {
        this.halt();
        this.pos = 0;
        this.play();
      } else {
        this.halt();
        this.pos = this.duration;
        this.changed();
        this.onEnd?.();
      }
    }
  };

  private changed(): void {
    this.onChange?.();
  }
}
