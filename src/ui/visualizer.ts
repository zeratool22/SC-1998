import { lowerBound, type Song } from '../midi/song';
import { isBlack, noteName, pitchClass } from '../util/notes';
import { mixHex, rgba } from './color';
import type { KeyLayout } from './keyLayout';
import { isHandSplit, noteColor, THEME } from './theme';

export interface VizSource {
  readonly song: Song | null;
  /** 화면에 그릴 곡 위치(초) — 출력 지연 보정 포함 */
  time(): number;
  readonly playing: boolean;
  readonly transpose: number;
  readonly muted: Set<number>;
}

interface LiveBar {
  id: number;
  midi: number;
  color: string;
  start: number;
  end: number | null;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: string;
  r: number;
}

const MAX_PARTICLES = 700;
/** 발광을 덧칠할 음표 수 상한 (검은악보처럼 음이 아주 많은 곡에서 프레임을 지키려고) */
const MAX_GLOWS = 160;
const LABEL_FONT = '"Cinzel Variable", Cinzel, Georgia, serif';

/**
 * 캔버스 시각화 (성소 테마).
 * - MIDI: 빛기둥 같은 음표가 위에서 내려와 건반에 닿는 순간 소리가 남 (왼손 금빛 · 오른손 청록)
 * - 실시간 연주: 누른 건반에서 빛줄기가 솟아오름 (낮은 음 금빛 → 높은 음 청록)
 * - 타건 순간 사이오닉 불티, 건반 위 발광
 */
export class Visualizer {
  lookahead = 2.6;
  onSongKeys: ((keys: Map<number, string>) => void) | null = null;

  private readonly ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  private bg: HTMLCanvasElement | null = null;
  private live: LiveBar[] = [];
  private particles: Particle[] = [];
  private lastSongTime = -1;
  private lastFrame = 0;
  private liveSeq = 0;
  private activeSong = new Map<number, string>();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly layout: KeyLayout,
    private readonly src: VizSource,
  ) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D 를 사용할 수 없습니다');
    this.ctx = ctx;
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = rect.width;
    this.h = rect.height;
    this.canvas.width = Math.max(1, Math.round(rect.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * this.dpr));
    this.bg = null;
  }

  invalidate(): void {
    this.bg = null;
  }

  /** 가운데 도(C4) 아래는 금빛(낮을수록 짙게), 위는 청록(높을수록 짙게). 두 색을 섞으면 탁해져서 나눕니다. */
  liveColor(midi: number): string {
    const clamp01 = (u: number) => Math.min(1, Math.max(0, u));
    if (midi < 60) return mixHex(THEME.goldDeep, THEME.goldLight, clamp01((midi - 30) / 30));
    return mixHex(THEME.cyanLight, THEME.cyan, clamp01((midi - 60) / 30));
  }

  liveOn(midi: number): number {
    const id = ++this.liveSeq;
    const now = performance.now() / 1000;
    this.live.push({ id, midi, color: this.liveColor(midi), start: now, end: null });
    const g = this.layout.get(midi);
    if (g) this.burst(g.x + g.w / 2, this.h, this.liveColor(midi), g.w, 14);
    return id;
  }

  liveOff(id: number): void {
    const bar = this.live.find((b) => b.id === id);
    if (bar && bar.end === null) bar.end = performance.now() / 1000;
  }

  private burst(x: number, y: number, color: string, width: number, count: number): void {
    for (let i = 0; i < count && this.particles.length < MAX_PARTICLES; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * width * 0.7,
        y: y - 2,
        vx: (Math.random() - 0.5) * 90,
        vy: -(70 + Math.random() * 220),
        life: 0,
        max: 0.4 + Math.random() * 0.6,
        color,
        r: 0.7 + Math.random() * 1.5,
      });
    }
  }

  private renderBackground(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const g = c.getContext('2d')!;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const { w, h } = this;
    // 깊은 우주: 위는 짙은 남색, 아래로 갈수록 조금 밝게
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#050816');
    grad.addColorStop(0.55, '#081028');
    grad.addColorStop(1, '#0B1534');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    // 위쪽 금빛 후광 · 아래쪽 청록 사이오닉 빛
    ellipseGlow(g, w / 2, -h * 0.12, w * 0.42, h * 0.55, THEME.gold, 0.1);
    ellipseGlow(g, w / 2, h * 1.1, w * 0.6, h * 0.75, THEME.cyan, 0.2);

    // 희미한 별 (같은 자리에 찍히도록 고정 시드)
    let seed = 1998;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const stars = Math.round((w * h) / 9000);
    for (let i = 0; i < stars; i++) {
      const x = rnd() * w;
      const y = rnd() * h * 0.8;
      const a = 0.05 + rnd() * 0.22;
      const r = 0.4 + rnd() * 0.8;
      g.fillStyle = rgba(rnd() < 0.3 ? THEME.goldLight : '#cfe6ff', a);
      g.fillRect(x, y, r, r);
    }

    // 검은 건반 레인 · 도(C)마다 금빛 선, 파(F)는 더 옅게
    for (const k of this.layout.keys.values()) {
      if (k.black) {
        g.fillStyle = 'rgba(2,4,12,0.26)';
        g.fillRect(k.x, 0, k.w, h);
      } else if (pitchClass(k.midi) === 0 || pitchClass(k.midi) === 5) {
        const isC = pitchClass(k.midi) === 0;
        const line = g.createLinearGradient(0, 0, 0, h);
        line.addColorStop(0, rgba(THEME.gold, 0));
        line.addColorStop(0.45, rgba(THEME.gold, isC ? 0.13 : 0.04));
        line.addColorStop(1, rgba(THEME.gold, isC ? 0.24 : 0.07));
        g.fillStyle = line;
        g.fillRect(Math.round(k.x), 0, 1, h);
        if (isC && this.layout.whiteW > 9) {
          g.fillStyle = rgba(THEME.gold, 0.42);
          g.font = `600 9px ${LABEL_FONT}`;
          g.fillText(noteName(k.midi), k.x + 4, 15);
        }
      }
    }
    return c;
  }

  render(ts: number): void {
    const now = ts / 1000;
    const dt = this.lastFrame ? Math.min(0.05, now - this.lastFrame) : 0.016;
    this.lastFrame = now;
    const { ctx, w, h } = this;
    if (w < 2 || h < 2) return;
    const nowPerf = performance.now() / 1000;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    if (!this.bg) this.bg = this.renderBackground();
    ctx.drawImage(this.bg, 0, 0, w, h);

    const pps = h / this.lookahead;
    const active = new Map<number, string>();
    const song = this.src.song;
    if (song) {
      const t = this.src.time();
      this.drawBars(song, t, pps);
      this.drawSong(song, t, pps, active);
    } else {
      this.lastSongTime = -1;
    }
    this.drawLive(nowPerf, pps);
    this.drawGlows(active);
    this.drawParticles(dt);

    if (!sameMap(active, this.activeSong)) {
      this.activeSong = active;
      this.onSongKeys?.(active);
    }
  }

  private drawBars(song: Song, t: number, pps: number): void {
    const { ctx, w, h } = this;
    const bars = song.bars;
    let lo = 0;
    let hi = bars.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (bars[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    ctx.font = `600 9.5px ${LABEL_FONT}`;
    for (let i = lo; i < bars.length && bars[i] <= t + this.lookahead; i++) {
      const y = Math.round(h - (bars[i] - t) * pps);
      ctx.fillStyle = rgba(THEME.gold, 0.065);
      ctx.fillRect(0, y, w, 1);
      ctx.fillStyle = rgba(THEME.gold, 0.34);
      ctx.fillText(String(i + 1), 6, y - 4);
    }
  }

  private drawSong(song: Song, t: number, pps: number, active: Map<number, string>): void {
    const { ctx, h } = this;
    const notes = song.notes;
    const transpose = this.src.transpose;
    const muted = this.src.muted;
    const split = isHandSplit(song);
    const forward = this.src.playing && t >= this.lastSongTime && t - this.lastSongTime < 0.5;
    const tEnd = t + this.lookahead + 0.05;
    let i = lowerBound(notes, t - song.maxNoteDuration - 0.05);
    const glowing: { x: number; y0: number; ww: number; hh: number; color: string }[] = [];

    for (; i < notes.length && notes[i].time < tEnd; i++) {
      const n = notes[i];
      const end = n.time + n.duration;
      if (end < t) continue;
      const isMuted = muted.has(n.track);
      const midi = n.midi + transpose;
      const color = noteColor(song, n, split);
      const on = !isMuted && n.time <= t;
      if (on) active.set(midi, color);
      const g = this.layout.get(midi);
      if (!g) continue;
      if (forward && on && n.time > this.lastSongTime) this.burst(g.x + g.w / 2, h, color, g.w, 8);

      const yBottom = h - (n.time - t) * pps;
      const yTop = h - (end - t) * pps;
      const y0 = Math.max(yTop, -6);
      const y1 = Math.min(yBottom, h + 6);
      if (y1 - y0 < 1) continue;
      // 건반보다 가는 빛기둥
      const inset = g.black ? Math.max(0.5, g.w * 0.14) : Math.max(1.5, g.w * 0.2);
      const x = g.x + inset;
      const ww = Math.max(2, g.w - inset * 2);
      const hh = y1 - y0;

      ctx.globalAlpha = isMuted ? 0.16 : 1;
      const grad = ctx.createLinearGradient(0, y0, 0, y1);
      grad.addColorStop(0, rgba(color, on ? 0.34 : 0.16));
      grad.addColorStop(1, rgba(color, on ? 1 : 0.78));
      ctx.fillStyle = grad;
      capsule(ctx, x, y0, ww, hh);
      ctx.fill();
      // 가운데 밝은 심지
      if (ww >= 4 && hh > 6) {
        const core = Math.max(1, ww * 0.26);
        ctx.fillStyle = rgba(mixHex(color, '#ffffff', 0.6), on ? 0.9 : 0.42);
        ctx.fillRect(x + (ww - core) / 2, y0 + ww / 2, core, Math.max(0, hh - ww));
      }
      if (on && glowing.length < MAX_GLOWS) glowing.push({ x, y0, ww, hh, color });
    }
    ctx.globalAlpha = 1;

    // 울리는 음표에 번지는 빛 (shadowBlur 없이 겹쳐 칠해 가볍게)
    if (glowing.length) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const gl of glowing) {
        const spread = Math.max(3, gl.ww * 0.8);
        ctx.fillStyle = rgba(gl.color, 0.07);
        capsule(ctx, gl.x - spread, gl.y0 - spread, gl.ww + spread * 2, gl.hh + spread * 2);
        ctx.fill();
        ctx.fillStyle = rgba(gl.color, 0.12);
        capsule(ctx, gl.x - spread / 2.5, gl.y0, gl.ww + (spread / 2.5) * 2, gl.hh);
        ctx.fill();
      }
      ctx.restore();
    }
    this.lastSongTime = t;
  }

  private drawLive(now: number, pps: number): void {
    const { ctx, h } = this;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    this.live = this.live.filter((b) => b.end === null || h - (now - Math.max(b.end, b.start + 0.07)) * pps > -20);
    for (const b of this.live) {
      const g = this.layout.get(b.midi);
      if (!g) continue;
      const yTop = h - (now - b.start) * pps;
      // 짧게 톡 친 음도 보이도록 최소 길이 보장
      const end = b.end === null ? null : Math.max(b.end, b.start + 0.07);
      const yBottom = end === null || end > now ? h : h - (now - end) * pps;
      const y0 = Math.max(-10, yTop);
      if (yBottom - y0 < 1) continue;
      const inset = g.black ? Math.max(0.5, g.w * 0.14) : Math.max(1.5, g.w * 0.2);
      const x = g.x + inset;
      const ww = Math.max(2, g.w - inset * 2);
      const grad = ctx.createLinearGradient(0, y0, 0, yBottom);
      grad.addColorStop(0, rgba(b.color, 0));
      grad.addColorStop(0.65, rgba(b.color, 0.5));
      grad.addColorStop(1, rgba(mixHex(b.color, '#ffffff', 0.4), b.end === null ? 0.95 : 0.7));
      ctx.fillStyle = grad;
      capsule(ctx, x, y0, ww, yBottom - y0);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawGlows(songActive: Map<number, string>): void {
    const { ctx, h } = this;
    const lit = new Map(songActive);
    for (const b of this.live) if (b.end === null) lit.set(b.midi, b.color);
    if (!lit.size) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const [midi, color] of lit) {
      const g = this.layout.get(midi);
      if (!g) continue;
      const cx = g.x + g.w / 2;
      const gw = Math.max(g.w * 2.2, 16);
      const gh = Math.min(140, h * 0.38);
      const grad = ctx.createLinearGradient(0, h - gh, 0, h);
      grad.addColorStop(0, rgba(color, 0));
      grad.addColorStop(1, rgba(color, isBlack(midi) ? 0.26 : 0.34));
      ctx.fillStyle = grad;
      ctx.fillRect(cx - gw / 2, h - gh, gw, gh);
      // 바닥에 번지는 타원 빛
      ellipseGlow(ctx, cx, h, gw * 0.9, 22, color, 0.45);
      ctx.fillStyle = rgba(mixHex(color, '#ffffff', 0.55), 0.95);
      ctx.fillRect(g.x + 1, h - 2, g.w - 2, 2);
    }
    ctx.restore();
  }

  private drawParticles(dt: number): void {
    if (!this.particles.length) return;
    const { ctx } = this;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const alive: Particle[] = [];
    for (const p of this.particles) {
      p.life += dt;
      if (p.life >= p.max) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 110 * dt;
      p.vx *= 0.98;
      const a = 1 - p.life / p.max;
      ctx.fillStyle = rgba(p.color, a * 0.9);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (0.6 + a * 0.6), 0, Math.PI * 2);
      ctx.fill();
      alive.push(p);
    }
    this.particles = alive;
    ctx.restore();
  }
}

/** 양 끝이 둥근 기둥 */
function capsule(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  const rr = Math.max(0, Math.min(w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** (cx, cy) 를 중심으로 가로 rx · 세로 ry 로 퍼지는 부드러운 타원 빛 */
function ellipseGlow(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ry: number, color: string, alpha: number): void {
  if (rx <= 0 || ry <= 0) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx / ry, 1);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, ry);
  g.addColorStop(0, rgba(color, alpha));
  g.addColorStop(0.55, rgba(color, alpha * 0.35));
  g.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = g;
  ctx.fillRect(-ry, -ry, ry * 2, ry * 2);
  ctx.restore();
}

function sameMap(a: Map<number, string>, b: Map<number, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}
