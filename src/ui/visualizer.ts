import { lowerBound, type Song } from '../midi/song';
import { rgba } from './color';
import type { KeyLayout } from './keyLayout';
import { isHandSplit, noteColor, WHITE } from './theme';

export interface VizSource {
  readonly song: Song | null;
  /** 화면에 그릴 곡 위치(초) — 출력 지연 보정 포함 */
  time(): number;
  readonly playing: boolean;
  readonly transpose: number;
  readonly muted: Set<number>;
  /** 왼손 · 강조 색 (유닛마다 다름) */
  readonly tint: string;
}

interface LiveBar {
  id: number;
  midi: number;
  start: number;
  end: number | null;
}

/**
 * 캔버스 시각화. 배경(ui/wallpaper.ts) 위에 겹치는 투명한 층입니다.
 * - MIDI: 둥근 음표가 위에서 내려와 건반에 닿는 순간 소리가 남. 멀리 있을수록 옅고 건반에 가까울수록 또렷함
 * - 실시간 연주: 누른 건반에서 음표가 솟아오르며 옅어짐
 * - 울리는 건반 위에는 빛기둥 하나만
 */
export class Visualizer {
  lookahead = 2.6;
  onSongKeys: ((keys: Map<number, string>) => void) | null = null;

  private readonly ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private fade: CanvasGradient | null = null;
  private live: LiveBar[] = [];
  private liveSeq = 0;
  private activeSong = new Map<number, string>();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly layout: KeyLayout,
    private readonly src: VizSource,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D 를 사용할 수 없습니다');
    this.ctx = ctx;
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = rect.width;
    this.h = rect.height;
    const cw = Math.max(1, Math.round(rect.width * this.dpr));
    const ch = Math.max(1, Math.round(rect.height * this.dpr));
    if (this.canvas.width !== cw) this.canvas.width = cw;
    if (this.canvas.height !== ch) this.canvas.height = ch;
    this.fade = null;
  }

  /** 가운데 도(C4)부터 위는 흰색, 아래는 유닛 색 */
  liveColor(midi: number): string {
    return midi >= 60 ? WHITE : this.src.tint;
  }

  liveOn(midi: number): number {
    const id = ++this.liveSeq;
    this.live.push({ id, midi, start: performance.now() / 1000, end: null });
    return id;
  }

  liveOff(id: number): void {
    const bar = this.live.find((b) => b.id === id);
    if (bar && bar.end === null) bar.end = performance.now() / 1000;
  }

  render(): void {
    const { ctx, w, h } = this;
    if (w < 2 || h < 2) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, w, h);

    const pps = h / this.lookahead;
    const active = new Map<number, string>();
    if (this.src.song) this.drawSong(this.src.song, this.src.time(), pps, active);
    this.drawLive(performance.now() / 1000, pps);
    this.fadeTop();
    this.drawBeams(active);

    if (!sameMap(active, this.activeSong)) {
      this.activeSong = active;
      this.onSongKeys?.(active);
    }
  }

  /** 건반에서 멀수록 옅게: 그려 둔 음표 전체를 한 번에 가려, 긴 음표도 위쪽이 시간 숫자를 덮지 않게 합니다 */
  private fadeTop(): void {
    const { ctx, w, h } = this;
    if (!this.fade) {
      this.fade = ctx.createLinearGradient(0, 0, 0, h);
      for (const u of [0, 0.2, 0.4, 0.6, 0.8, 0.94]) this.fade.addColorStop(u, `rgba(0,0,0,${Math.min(1, 1.12 * u ** 1.7).toFixed(3)})`);
    }
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = this.fade;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }

  private bar(midi: number, y0: number, y1: number, color: string, alpha: number): void {
    const g = this.layout.get(midi);
    if (!g) return;
    const inset = g.black ? 0 : g.w * 0.17;
    const ww = Math.max(2, g.w - inset * 2);
    const hh = Math.max(y1 - y0 - 2, Math.min(ww * 0.6, 8));
    this.ctx.globalAlpha = alpha;
    this.ctx.fillStyle = color;
    this.ctx.beginPath();
    this.ctx.roundRect(g.x + inset, y1 - hh, ww, hh, Math.min(ww, hh) / 2);
    this.ctx.fill();
  }

  private drawSong(song: Song, t: number, pps: number, active: Map<number, string>): void {
    const { h } = this;
    const { transpose, muted, tint } = this.src;
    const notes = song.notes;
    const split = isHandSplit(song);
    const tEnd = t + this.lookahead + 0.05;
    for (let i = lowerBound(notes, t - song.maxNoteDuration - 0.05); i < notes.length && notes[i].time < tEnd; i++) {
      const n = notes[i];
      const end = n.time + n.duration;
      if (end < t) continue;
      const isMuted = muted.has(n.track);
      const midi = n.midi + transpose;
      const color = noteColor(song, n, tint, split);
      if (!isMuted && n.time <= t) active.set(midi, color);
      const y1 = h - (n.time - t) * pps;
      this.bar(midi, Math.max(h - (end - t) * pps, -20), Math.min(y1, h + 20), color, isMuted ? 0.16 : 1);
    }
    this.ctx.globalAlpha = 1;
  }

  private drawLive(now: number, pps: number): void {
    const { h } = this;
    // 짧게 톡 친 음도 보이도록 최소 길이 보장
    const endOf = (b: LiveBar) => (b.end === null ? null : Math.max(b.end, b.start + 0.07));
    this.live = this.live.filter((b) => b.end === null || h - (now - endOf(b)!) * pps > -20);
    for (const b of this.live) {
      const end = endOf(b);
      const y1 = end === null || end > now ? h + 20 : h - (now - end) * pps;
      this.bar(b.midi, Math.max(-20, h - (now - b.start) * pps), y1, this.liveColor(b.midi), 1);
    }
    this.ctx.globalAlpha = 1;
  }

  /** 울리는 건반 위의 빛기둥 */
  private drawBeams(songActive: Map<number, string>): void {
    const { ctx, h } = this;
    const lit = new Map(songActive);
    for (const b of this.live) if (b.end === null) lit.set(b.midi, this.liveColor(b.midi));
    if (!lit.size) return;
    const height = Math.min(190, h * 0.4);
    const fills = new Map<string, CanvasGradient>();
    for (const [midi, color] of lit) {
      const g = this.layout.get(midi);
      if (!g) continue;
      let fill = fills.get(color);
      if (!fill) {
        fill = ctx.createLinearGradient(0, h - height, 0, h);
        fill.addColorStop(0, rgba(color, 0));
        fill.addColorStop(1, rgba(color, 0.42));
        fills.set(color, fill);
      }
      ctx.fillStyle = fill;
      ctx.fillRect(g.x, h - height, g.w, height);
    }
  }
}

function sameMap(a: Map<number, string>, b: Map<number, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}
