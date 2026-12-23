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

/** 원본 음성의 크기 변화를 둥근 막대로 그립니다 */
export function drawWaveform(canvas: HTMLCanvasElement, channels: Float32Array[] | null): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  canvas.width = Math.max(1, Math.round(w * dpr));
  canvas.height = Math.max(1, Math.round(h * dpr));
  const data = channels?.[0];
  if (!data?.length || w < 8) return;
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#fff';
  const bar = 3;
  const cols = Math.floor((w + 2) / (bar + 2));
  const per = data.length / cols;
  const peaks = Array.from({ length: cols }, (_, i) => {
    let peak = 0;
    for (let k = Math.floor(i * per); k < Math.min(data.length, (i + 1) * per); k++) peak = Math.max(peak, Math.abs(data[k]));
    return peak;
  });
  const top = Math.max(1e-6, ...peaks);
  peaks.forEach((p, i) => {
    const bh = Math.max(bar, (p / top) * h);
    ctx.beginPath();
    ctx.roundRect(i * (bar + 2), (h - bh) / 2, bar, bh, bar / 2);
    ctx.fill();
  });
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
