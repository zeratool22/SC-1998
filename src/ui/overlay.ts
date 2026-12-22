import { mixHex, rgba } from './color';
import { icons } from './icons';

/* ───────────── 토스트 ───────────── */

export type ToastKind = 'info' | 'success' | 'error';

export interface ToastHandle {
  update(message: string): void;
  close(): void;
}

export function toast(
  message: string,
  opts: { kind?: ToastKind; duration?: number; action?: { label: string; onClick: () => void } } = {},
): ToastHandle {
  const root = document.getElementById('toasts')!;
  const el = document.createElement('div');
  el.className = `toast toast-${opts.kind ?? 'info'}`;
  el.setAttribute('role', opts.kind === 'error' ? 'alert' : 'status');
  const msg = document.createElement('div');
  msg.className = 'toast-msg';
  msg.textContent = message;
  el.append(msg);
  if (opts.action) {
    const b = document.createElement('button');
    b.className = 'toast-action';
    b.textContent = opts.action.label;
    b.addEventListener('click', () => {
      opts.action!.onClick();
      close();
    });
    el.append(b);
  }
  root.append(el);
  requestAnimationFrame(() => el.classList.add('is-in'));
  let timer: ReturnType<typeof setTimeout> | null = null;
  const close = () => {
    if (timer) clearTimeout(timer);
    el.classList.remove('is-in');
    setTimeout(() => el.remove(), 300);
  };
  const duration = opts.duration ?? (opts.kind === 'error' ? 6000 : 3200);
  if (duration > 0) timer = setTimeout(close, duration);
  return { update: (m) => (msg.textContent = m), close };
}

/* ───────────── 모달 ───────────── */

let openCount = 0;
let onOpenChange: ((open: boolean) => void) | null = null;
/** 창이 하나라도 열려 있는지 */
export const isModalOpen = (): boolean => openCount > 0;
/** 창이 열리고 닫힐 때 부를 함수 (뒤쪽 앱의 입력을 막는 데 씀) */
export function onModalChange(fn: (open: boolean) => void): void {
  onOpenChange = fn;
}

export interface ModalAction {
  label: string;
  kind?: 'primary' | 'ghost' | 'default';
  /** false 를 반환하면 모달을 닫지 않음 */
  onClick?: () => void | boolean | Promise<void | boolean>;
}

export interface ModalHandle {
  el: HTMLElement;
  body: HTMLElement;
  close(): void;
  setBusy(busy: boolean): void;
}

export function openModal(opts: { title: string; body: HTMLElement | string; actions?: ModalAction[]; wide?: boolean; onClose?: () => void }): ModalHandle {
  const root = document.getElementById('modalRoot')!;
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <div class="modal${opts.wide ? ' modal-wide' : ''}" role="dialog" tabindex="-1" aria-modal="true" aria-label="${opts.title}">
      <div class="modal-head"><h2>${opts.title}</h2><button class="icon-btn modal-x" aria-label="닫기">${icons.close(18)}</button></div>
      <div class="modal-body"></div>
      <div class="modal-foot"></div>
    </div>`;
  const body = wrap.querySelector<HTMLElement>('.modal-body')!;
  if (typeof opts.body === 'string') body.innerHTML = opts.body;
  else body.append(opts.body);
  const foot = wrap.querySelector<HTMLElement>('.modal-foot')!;
  let busy = false;
  let closed = false;
  // 키보드로 연 창이면 닫은 뒤 그 버튼으로 초점을 돌려줌 (마우스로 열었으면 건반 연주를 바로 이어가도록 두고 감)
  const opener = document.activeElement?.matches(':focus-visible') ? (document.activeElement as HTMLElement) : null;
  const close = () => {
    if (busy || closed) return;
    closed = true;
    openCount--;
    onOpenChange?.(openCount > 0);
    opener?.focus();
    document.removeEventListener('keydown', onKey, true);
    wrap.classList.remove('is-in');
    setTimeout(() => wrap.remove(), 220);
    opts.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  for (const a of opts.actions ?? []) {
    const b = document.createElement('button');
    b.className = `btn${a.kind === 'primary' ? ' btn-primary' : a.kind === 'ghost' ? ' btn-ghost' : ''}`;
    b.textContent = a.label;
    b.addEventListener('click', async () => {
      const r = await a.onClick?.();
      if (r !== false) close();
    });
    foot.append(b);
  }
  if (!foot.children.length) foot.remove();
  // 창 바깥을 눌렀다 떼면 닫음. 누르는 순간 닫으면 터치 화면에서 뒤에 있는 버튼까지 눌릴 수 있음
  let pressedOutside = false;
  wrap.addEventListener('pointerdown', (e) => {
    pressedOutside = e.target === wrap;
  });
  wrap.addEventListener('click', (e) => {
    if (pressedOutside && e.target === wrap) close();
  });
  wrap.querySelector('.modal-x')!.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  root.append(wrap);
  openCount++;
  onOpenChange?.(true);
  wrap.querySelector<HTMLElement>('.modal')!.focus();
  requestAnimationFrame(() => wrap.classList.add('is-in'));
  return {
    el: wrap,
    body,
    close,
    setBusy(b: boolean) {
      busy = b;
      wrap.classList.toggle('is-busy', b);
      foot.querySelectorAll('button').forEach((btn) => (btn.disabled = b));
    },
  };
}

/* ───────────── 파형 썸네일 ───────────── */

export function drawWaveform(canvas: HTMLCanvasElement, channels: Float32Array[] | null, colorA: string, colorB: string): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w = rect.width;
  const h = rect.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = rgba(colorA, 0.2);
  ctx.fillRect(0, Math.round(h / 2), w, 1);
  if (!channels || !channels[0]?.length) return;
  const data = channels[0];
  const cols = Math.max(1, Math.floor(w));
  const per = data.length / cols;
  // 앞쪽 타격음은 금빛, 꼬리로 갈수록 청록
  const grad = ctx.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, mixHex(colorA, '#ffffff', 0.25));
  grad.addColorStop(0.28, colorA);
  grad.addColorStop(0.62, mixHex(colorA, colorB, 0.7));
  grad.addColorStop(1, colorB);
  ctx.fillStyle = grad;
  ctx.shadowColor = rgba(colorB, 0.55);
  ctx.shadowBlur = 6;
  for (let x = 0; x < cols; x++) {
    let mn = 1;
    let mx = -1;
    const a = Math.floor(x * per);
    const b = Math.min(data.length, Math.floor((x + 1) * per) + 1);
    for (let i = a; i < b; i++) {
      const v = data[i];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    const y0 = h / 2 - mx * (h / 2 - 2);
    const y1 = h / 2 - mn * (h / 2 - 2);
    ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
  }
}

export function downloadBlob(data: BlobPart, filename: string, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

export function safeFileName(s: string): string {
  return s.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'SC-1998';
}
