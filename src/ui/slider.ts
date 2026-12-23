export interface SliderOptions {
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
  /** 가운데(0)를 기준으로 양쪽으로 채움 */
  bipolar?: boolean;
  title?: string;
}

const clamp01 = (u: number) => Math.min(1, Math.max(0, u));

/**
 * 가로 슬라이더. 누른 자리로 바로 가고 끌면 따라옵니다.
 * Shift 를 누른 채 끌면 4배 세밀하게, 두 번 누르면 기본값으로, ← → 와 Home · End 로도 조절합니다.
 */
export class Slider {
  readonly el: HTMLElement;
  private value: number;
  private readonly bar: HTMLElement;
  private readonly rail: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly thumb: HTMLElement;
  private readonly readout: HTMLElement;
  private readonly map: (u: number) => number;
  private readonly unmap: (v: number) => number;

  constructor(private readonly o: SliderOptions) {
    this.map = o.map ?? ((u) => o.min + u * (o.max - o.min));
    this.unmap = o.unmap ?? ((v) => (v - o.min) / (o.max - o.min));
    this.value = o.value;
    this.el = document.createElement('div');
    this.el.className = 'slider';
    this.el.title = `${o.title ?? o.label} · 두 번 누르면 기본값`;
    this.el.innerHTML = `
      <div class="slider-head"><span>${o.label}</span><span class="slider-value"></span></div>
      <div class="slider-bar" tabindex="0" role="slider" aria-label="${o.label}">
        <span class="slider-rail"><span class="slider-fill"></span><span class="slider-thumb"></span></span>
      </div>`;
    this.bar = this.el.querySelector('.slider-bar')!;
    this.rail = this.el.querySelector('.slider-rail')!;
    this.fill = this.el.querySelector('.slider-fill')!;
    this.thumb = this.el.querySelector('.slider-thumb')!;
    this.readout = this.el.querySelector('.slider-value')!;
    this.bind();
    this.render();
  }

  private set(v: number): void {
    let nv = Math.min(this.o.max, Math.max(this.o.min, v));
    if (this.o.step) nv = Math.round(nv / this.o.step) * this.o.step;
    nv = Number(nv.toFixed(6));
    if (nv === this.value) return;
    this.value = nv;
    this.render();
    this.o.onInput(nv);
  }

  private setU(u: number): void {
    this.set(this.map(clamp01(u)));
  }

  /** 방향키 한 칸. 반올림 단위(step)보다 작게 움직여 제자리면 한 단위만큼 옮깁니다. */
  private nudge(deltaU: number): void {
    const before = this.value;
    this.setU(this.unmap(this.value) + deltaU);
    if (this.value === before && this.o.step) this.set(before + Math.sign(deltaU) * this.o.step);
  }

  private render(): void {
    const u = clamp01(this.unmap(this.value));
    const from = this.o.bipolar ? Math.min(0.5, u) : 0;
    const to = this.o.bipolar ? Math.max(0.5, u) : u;
    this.fill.style.left = `${from * 100}%`;
    this.fill.style.width = `${(to - from) * 100}%`;
    this.thumb.style.left = `${u * 100}%`;
    const text = this.o.format(this.value);
    this.readout.textContent = text;
    this.bar.setAttribute('aria-valuetext', text);
    this.bar.setAttribute('aria-valuenow', String(this.value));
    this.bar.setAttribute('aria-valuemin', String(this.o.min));
    this.bar.setAttribute('aria-valuemax', String(this.o.max));
  }

  private bind(): void {
    const { bar, rail } = this;
    let startX = 0;
    let startU = 0;
    let width = 1;
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      bar.classList.add('is-dragging');
      const r = rail.getBoundingClientRect();
      width = Math.max(1, r.width);
      // 손잡이를 잡았으면 그대로 끌고, 막대를 눌렀으면 그 자리로 옮김
      const onThumb = Math.abs(e.clientX - (r.left + clamp01(this.unmap(this.value)) * width)) < 16;
      if (!onThumb && !e.shiftKey) this.setU((e.clientX - r.left) / width);
      startX = e.clientX;
      startU = this.unmap(this.value);
    });
    bar.addEventListener('pointermove', (e) => {
      if (!bar.hasPointerCapture(e.pointerId)) return;
      this.setU(startU + ((e.clientX - startX) / width) * (e.shiftKey ? 0.25 : 1));
    });
    const end = () => bar.classList.remove('is-dragging');
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
    bar.addEventListener('dblclick', () => this.set(this.o.defaultValue));
    bar.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.005 : 0.025;
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') this.nudge(step);
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') this.nudge(-step);
      else if (e.key === 'Home') this.set(this.o.min);
      else if (e.key === 'End') this.set(this.o.max);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
  }
}
