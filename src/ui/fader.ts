/**
 * 가로로 끌어서 값을 바꾸는 작은 페이더 (트랙 음량용).
 *
 * - 막대 아무 곳이나 눌러 끌면 그 자리로 갑니다. Shift 를 누른 채 끌면 4배 세밀하게 움직입니다.
 * - 두 번 누르면 기본값으로 돌아갑니다.
 * - 키보드: ← → (Shift 로 세밀하게), Home/End, 0 또는 Enter 로 기본값.
 * 값 u 는 0…1 의 막대 위치이고, 실제 값으로 바꾸는 일은 부르는 쪽(format·onInput)이 합니다.
 */
export interface FaderOptions {
  /** 막대 위치 0…1 */
  value: number;
  defaultValue: number;
  /** 화면·스크린 리더에 보여 줄 값 */
  format: (u: number) => string;
  onInput: (u: number) => void;
  /** 끌기 시작·끝 (끄는 동안 목록을 다시 그리지 않게) */
  onDrag?: (dragging: boolean) => void;
  label: string;
  title?: string;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function createFader(o: FaderOptions): HTMLElement {
  let u = clamp01(o.value);
  const el = document.createElement('div');
  el.className = 'fader';
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', o.label);
  el.setAttribute('aria-valuemin', '0');
  el.setAttribute('aria-valuemax', '100');
  if (o.title) el.title = o.title;
  el.innerHTML = `
    <span class="fader-rail"><span class="fader-fill"></span><span class="fader-home"></span><span class="fader-knob"></span></span>
    <span class="fader-value"></span>`;
  const rail = el.querySelector<HTMLElement>('.fader-rail')!;
  const fill = el.querySelector<HTMLElement>('.fader-fill')!;
  const knob = el.querySelector<HTMLElement>('.fader-knob')!;
  const label = el.querySelector<HTMLElement>('.fader-value')!;
  el.querySelector<HTMLElement>('.fader-home')!.style.left = `${o.defaultValue * 100}%`;

  const paint = () => {
    const pct = `${u * 100}%`;
    fill.style.width = pct;
    knob.style.left = pct;
    const text = o.format(u);
    label.textContent = text;
    el.setAttribute('aria-valuenow', String(Math.round(u * 100)));
    el.setAttribute('aria-valuetext', text);
    el.classList.toggle('is-changed', Math.abs(u - o.defaultValue) > 1e-3);
    el.classList.toggle('is-silent', u <= 0);
  };
  const set = (v: number) => {
    const next = clamp01(v);
    if (next === u) return;
    u = next;
    paint();
    o.onInput(u);
  };
  paint();

  // 끌기: 누른 자리로 바로 옮긴 뒤, 움직인 만큼 따라감 (Shift 는 세밀하게)
  let startX = 0;
  let startU = 0;
  let width = 1;
  const atX = (x: number) => {
    const r = rail.getBoundingClientRect();
    return (x - r.left) / Math.max(1, r.width);
  };
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    el.focus();
    el.setPointerCapture(e.pointerId);
    el.classList.add('is-dragging');
    o.onDrag?.(true);
    width = Math.max(1, rail.getBoundingClientRect().width);
    if (!e.shiftKey) set(atX(e.clientX));
    startX = e.clientX;
    startU = u;
  });
  el.addEventListener('pointermove', (e) => {
    if (!el.hasPointerCapture(e.pointerId)) return;
    const dx = (e.clientX - startX) / width;
    set(startU + dx * (e.shiftKey ? 0.25 : 1));
  });
  const end = (e: PointerEvent) => {
    if (!el.hasPointerCapture(e.pointerId)) return;
    el.releasePointerCapture(e.pointerId);
    el.classList.remove('is-dragging');
    o.onDrag?.(false);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  // 트랙 줄의 클릭(음소거)으로 번지지 않게
  el.addEventListener('click', (e) => e.stopPropagation());
  el.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    set(o.defaultValue);
  });
  el.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 0.005 : 0.025;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') set(u + step);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') set(u - step);
    else if (e.key === 'Home') set(0);
    else if (e.key === 'End') set(1);
    else if (e.key === '0' || e.key === 'Enter') set(o.defaultValue);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  return el;
}
