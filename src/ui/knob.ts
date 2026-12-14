export interface KnobOptions {
  label: string;
  min: number;
  max: number;
  value: number;
  defaultValue: number;
  step?: number;
  /** 0..1 비율 → 값 (기본: 선형) */
  map?: (u: number) => number;
  /** 값 → 0..1 비율 */
  unmap?: (v: number) => number;
  format: (v: number) => string;
  onInput: (v: number) => void;
  /** 가운데(0)를 기준으로 양쪽으로 채우는 노브 */
  bipolar?: boolean;
  title?: string;
}

const SWEEP = 135; // ±135° = 270° 회전 범위
const CX = 24;
const CY = 24;
const R = 18;

function point(deg: number, r = R): [number, number] {
  const a = (deg * Math.PI) / 180;
  return [CX + r * Math.sin(a), CY - r * Math.cos(a)];
}

function arc(a0: number, a1: number): string {
  if (Math.abs(a1 - a0) < 0.01) return '';
  const [x0, y0] = point(a0);
  const [x1, y1] = point(a1);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${R} ${R} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/**
 * 회전 노브. 위아래 드래그(Shift = 미세 조정), 휠, 방향키, 더블클릭 = 기본값.
 */
export class Knob {
  readonly el: HTMLElement;
  private value: number;
  private readonly dial: HTMLElement;
  private readonly valuePath: SVGPathElement;
  private readonly pointer: SVGLineElement;
  private readonly tip: SVGCircleElement;
  private readonly readout: HTMLElement;
  private readonly map: (u: number) => number;
  private readonly unmap: (v: number) => number;

  constructor(private readonly o: KnobOptions) {
    this.map = o.map ?? ((u) => o.min + u * (o.max - o.min));
    this.unmap = o.unmap ?? ((v) => (v - o.min) / (o.max - o.min));
    this.value = o.value;
    this.el = document.createElement('div');
    this.el.className = 'knob';
    this.el.innerHTML = `
      <div class="knob-dial" tabindex="0" role="slider" aria-label="${o.label}" title="${o.title ?? o.label} · 더블클릭: 기본값">
        <svg viewBox="0 0 48 48" aria-hidden="true">
          <path class="knob-track" d="${arc(-SWEEP, SWEEP)}"/>
          <path class="knob-value" d=""/>
          <circle class="knob-face" cx="24" cy="24" r="13"/>
          <circle class="knob-rim" cx="24" cy="24" r="10.2"/>
          <line class="knob-pointer" x1="24" y1="24" x2="24" y2="14"/>
          <circle class="knob-tip" cx="24" cy="6" r="2"/>
        </svg>
      </div>
      <div class="knob-label">${o.label}</div>
      <div class="knob-readout"></div>`;
    this.dial = this.el.querySelector('.knob-dial')!;
    this.valuePath = this.el.querySelector('.knob-value')!;
    this.pointer = this.el.querySelector('.knob-pointer')!;
    this.tip = this.el.querySelector('.knob-tip')!;
    this.readout = this.el.querySelector('.knob-readout')!;
    this.bind();
    this.render();
  }

  get(): number {
    return this.value;
  }

  set(v: number, emit = false): void {
    let nv = Math.min(this.o.max, Math.max(this.o.min, v));
    if (this.o.step) nv = Math.round(nv / this.o.step) * this.o.step;
    nv = Number(nv.toFixed(6));
    if (nv === this.value) return;
    this.value = nv;
    this.render();
    if (emit) this.o.onInput(nv);
  }

  private setU(u: number): void {
    this.set(this.map(Math.min(1, Math.max(0, u))), true);
  }

  /** 휠·방향키 한 칸. 반올림 단위(step)보다 작게 움직여 제자리로 돌아오면 한 단위만큼 옮깁니다. */
  private nudge(deltaU: number): void {
    const before = this.value;
    this.setU(this.unmap(this.value) + deltaU);
    if (this.value === before && this.o.step) this.set(before + Math.sign(deltaU) * this.o.step, true);
  }

  private render(): void {
    const u = Math.min(1, Math.max(0, this.unmap(this.value)));
    const ang = -SWEEP + u * SWEEP * 2;
    const d = this.o.bipolar ? (ang >= 0 ? arc(0, ang) : arc(ang, 0)) : arc(-SWEEP, ang);
    this.valuePath.setAttribute('d', d);
    const [x1, y1] = point(ang, 4.5);
    const [x2, y2] = point(ang, 10.2);
    this.pointer.setAttribute('x1', x1.toFixed(2));
    this.pointer.setAttribute('y1', y1.toFixed(2));
    this.pointer.setAttribute('x2', x2.toFixed(2));
    this.pointer.setAttribute('y2', y2.toFixed(2));
    const [tx, ty] = point(ang);
    this.tip.setAttribute('cx', tx.toFixed(2));
    this.tip.setAttribute('cy', ty.toFixed(2));
    const text = this.o.format(this.value);
    this.readout.textContent = text;
    this.dial.setAttribute('aria-valuetext', text);
    this.dial.setAttribute('aria-valuenow', String(this.value));
    this.dial.setAttribute('aria-valuemin', String(this.o.min));
    this.dial.setAttribute('aria-valuemax', String(this.o.max));
  }

  private bind(): void {
    let startY = 0;
    let startU = 0;
    let dragging = false;
    this.dial.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.dial.setPointerCapture(e.pointerId);
      this.dial.focus({ preventScroll: true });
      startY = e.clientY;
      startU = this.unmap(this.value);
      dragging = true;
      this.el.classList.add('is-active');
    });
    this.dial.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const sens = e.shiftKey ? 700 : 180;
      this.setU(startU + (startY - e.clientY) / sens);
    });
    const end = () => {
      dragging = false;
      this.el.classList.remove('is-active');
    };
    this.dial.addEventListener('pointerup', end);
    this.dial.addEventListener('pointercancel', end);
    this.dial.addEventListener('dblclick', () => this.set(this.o.defaultValue, true));
    this.dial.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.nudge((e.deltaY > 0 ? -1 : 1) * (e.shiftKey ? 0.005 : 0.025));
      },
      { passive: false },
    );
    this.dial.addEventListener('keydown', (e) => {
      const stepU = e.shiftKey ? 0.005 : 0.025;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') this.nudge(stepU);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') this.nudge(-stepU);
      else if (e.key === 'Home') this.set(this.o.min, true);
      else if (e.key === 'End') this.set(this.o.max, true);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
  }
}
