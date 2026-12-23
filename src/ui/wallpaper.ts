import type { VoiceId } from '../audio/voices';

type G = CanvasRenderingContext2D;
type P = [number, number];
type Stops = [number, string][];

/**
 * 유닛마다 다른 배경 그림 (저글링 발톱 · 질럿 수정 · 마린 장갑판).
 * 움직이지 않는 그림이라 창 크기나 유닛이 바뀔 때만 그리고, 유닛을 바꾸면 새 그림이 서서히 겹쳐 나타납니다.
 */
export class Wallpaper {
  private unit: VoiceId | null = null;
  private current: HTMLCanvasElement | null = null;

  constructor(private readonly host: HTMLElement) {
    let timer = 0;
    new ResizeObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => this.current && this.unit && paint(this.current, this.host, this.unit), 120);
    }).observe(host);
  }

  set(unit: VoiceId): void {
    if (unit === this.unit) return;
    this.unit = unit;
    const next = document.createElement('canvas');
    paint(next, this.host, unit);
    const old = [...this.host.children];
    this.host.append(next);
    this.current = next;
    if (!old.length) return;
    const fade = next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 520, easing: 'ease-out' });
    void fade.finished.then(() => old.forEach((c) => c.remove()));
  }
}

function paint(canvas: HTMLCanvasElement, host: HTMLElement, unit: VoiceId): void {
  const w = host.clientWidth;
  const h = host.clientHeight;
  if (w < 2 || h < 2) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const g = canvas.getContext('2d', { alpha: false })!;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const size = Math.max(w * 0.72, h);
  /** 그림 좌표(가운데가 0, 0) → 화면 좌표. 그림의 무게중심은 건반 위 무대에 둠 */
  const at = ([x, y]: P): P => [w * 0.5 + x * size, h * 0.44 + y * size];
  ({ zergling: claws, zealot: crystal, marine: plates })[unit](g, w, h, size, at, dpr);
}

function gradient(g: G, a: P, b: P, stops: Stops): CanvasGradient {
  const l = g.createLinearGradient(a[0], a[1], b[0], b[1]);
  for (const [o, c] of stops) l.addColorStop(o, c);
  return l;
}

function base(g: G, w: number, h: number, stops: Stops): void {
  g.fillStyle = gradient(g, [0, 0], [0, h], stops);
  g.fillRect(0, 0, w, h);
}

type Painter = (g: G, w: number, h: number, size: number, at: (p: P) => P, dpr: number) => void;

const claws: Painter = (g, w, h, size, at, dpr) => {
  base(g, w, h, [[0, '#170B20'], [0.5, '#3B1545'], [1, '#1C0C24']]);
  const claw = (a: P, b: P, c: P, width: number, stops: Stops) => {
    const [p, q, r] = [at(a), at(b), at(c)];
    g.save();
    g.shadowColor = 'rgba(12,2,20,.7)';
    g.shadowBlur = size * 0.11 * dpr;
    g.shadowOffsetX = size * 0.03 * dpr;
    g.lineCap = 'round';
    g.lineWidth = size * width;
    g.strokeStyle = gradient(g, p, r, stops);
    g.beginPath();
    g.moveTo(...p);
    g.quadraticCurveTo(...q, ...r);
    g.stroke();
    g.restore();
  };
  claw([-0.72, 0.62], [-0.5, -0.12], [0.02, -0.62], 0.2, [[0, '#E0563F'], [0.45, '#8E2B62'], [1, '#3A1446']]);
  claw([-0.36, 0.72], [-0.12, -0.05], [0.46, -0.6], 0.22, [[0, '#FF9A5C'], [0.4, '#C53F62'], [1, '#4A1852']]);
  claw([0.08, 0.8], [0.3, 0.12], [0.86, -0.42], 0.2, [[0, '#FFB884'], [0.42, '#D2506A'], [1, '#54195A']]);
};

const crystal: Painter = (g, w, h, _size, at) => {
  base(g, w, h, [[0, '#051527'], [0.55, '#0E3E68'], [1, '#071A2E']]);
  const face = (points: P[], a: P, b: P, from: string, to: string) => {
    g.fillStyle = gradient(g, at(a), at(b), [[0, from], [1, to]]);
    g.beginPath();
    points.forEach((p, i) => (i ? g.lineTo(...at(p)) : g.moveTo(...at(p))));
    g.closePath();
    g.fill();
  };
  const top: P = [-0.12, -0.78];
  const left: P = [-0.62, 0.06];
  const mid: P = [-0.18, 0.2];
  const near: P = [0.2, 0.12];
  const right: P = [0.6, -0.06];
  const tip: P = [0.1, 0.95];
  face([top, left, mid], [-0.12, -0.7], [-0.5, 0.2], '#164E80', '#2F86BE');
  face([top, mid, near], [0, -0.7], [0, 0.2], '#1F6BA3', '#6DB2D6');
  face([top, near, right], [0, -0.7], [0.5, 0.1], '#103F6B', '#1D6296');
  face([left, mid, tip], [-0.6, 0.05], [0, 0.7], '#A8752F', '#5C3617');
  face([mid, near, tip], [0, 0.15], [0, 0.8], '#D9A95C', '#8A5A26');
  face([near, right, tip], [0.5, -0.05], [0.2, 0.8], '#3C86B8', '#0E3557');
};

const plates: Painter = (g, w, h, size, at, dpr) => {
  base(g, w, h, [[0, '#0C1218'], [0.55, '#2A3B49'], [1, '#10171E']]);
  const cx = 0.36;
  const cy = 0.34;
  const layers: [number, string, string][] = [
    [1.12, '#14202A', '#33495B'],
    [0.84, '#1F3040', '#557A93'],
    [0.56, '#2A475C', '#6F97B0'],
    [0.29, '#3F6A86', '#8FB4CB'],
  ];
  for (const [r, dark, light] of layers) {
    const fill = gradient(g, at([cx - r * 0.7, cy - r * 0.8]), at([cx + r * 0.2, cy + r * 0.6]), [[0, light], [1, dark]]);
    g.save();
    g.shadowColor = 'rgba(4,10,16,.6)';
    g.shadowBlur = size * 0.09 * dpr;
    g.fillStyle = fill;
    g.strokeStyle = fill;
    g.lineJoin = 'round';
    g.lineWidth = size * 0.07;
    g.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 3) * k - Math.PI / 2 + 0.12;
      const p = at([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      if (k) g.lineTo(...p);
      else g.moveTo(...p);
    }
    g.closePath();
    g.fill();
    g.shadowColor = 'transparent';
    g.stroke();
    g.restore();
  }
};
