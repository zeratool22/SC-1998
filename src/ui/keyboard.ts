import { clamp, isBlack, noteName, pitchClass } from '../util/notes';
import type { KeyLayout } from './keyLayout';
import { WHITE } from './theme';

export interface KeyboardHandlers {
  onNoteOn(key: string, midi: number, velocity: number): void;
  onNoteOff(key: string): void;
}

/**
 * 화면 건반 (DOM).
 * - 마우스/터치: 건반 아래쪽을 누를수록 세게(벨로시티), 누른 채로 미끄러지면 글리산도, 멀티터치 지원
 * - 실시간 입력과 MIDI 재생 하이라이트를 각각 관리
 */
export class PianoKeyboard {
  private keyEls = new Map<number, HTMLElement>();
  private live = new Map<number, { count: number; color: string }>();
  private song = new Map<number, string>();
  private pointers = new Map<number, { key: string; midi: number }>();
  private labels = new Map<number, string>();

  constructor(
    readonly el: HTMLElement,
    readonly layout: KeyLayout,
    private readonly handlers: KeyboardHandlers,
  ) {
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('lostpointercapture', this.onUp);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  build(): void {
    this.releasePointers();
    this.el.textContent = '';
    this.keyEls.clear();
    if (this.layout.width <= 0) this.layout.update(1000); // 비율만 쓰므로 임시 폭으로 계산
    const { low, high } = this.layout;
    const total = this.layout.width;
    const whites: HTMLElement[] = [];
    const blacks: HTMLElement[] = [];
    for (let m = low; m <= high; m++) {
      const black = isBlack(m);
      const k = document.createElement('div');
      k.className = `key ${black ? 'key-black' : 'key-white'}`;
      k.dataset.midi = String(m);
      k.setAttribute('aria-label', noteName(m));
      const showName = !black && pitchClass(m) === 0;
      k.innerHTML = `<span class="key-kbd"></span>${showName ? `<span class="key-name">${noteName(m)}</span>` : ''}`;
      const g = this.layout.get(m);
      if (g) {
        k.style.left = `${(g.x / total) * 100}%`;
        k.style.width = `${(g.w / total) * 100}%`;
      }
      (black ? blacks : whites).push(k);
      this.keyEls.set(m, k);
    }
    this.el.append(...whites, ...blacks);
    this.applyLabels();
    for (const m of this.keyEls.keys()) this.refresh(m);
  }

  setLabels(labels: Map<number, string>): void {
    this.labels = labels;
    this.applyLabels();
  }

  private applyLabels(): void {
    for (const [m, el] of this.keyEls) {
      const span = el.querySelector<HTMLElement>('.key-kbd');
      if (span) span.textContent = this.labels.get(m) ?? '';
    }
  }

  press(midi: number, color: string): void {
    const cur = this.live.get(midi);
    this.live.set(midi, { count: (cur?.count ?? 0) + 1, color });
    this.refresh(midi);
  }

  release(midi: number): void {
    const cur = this.live.get(midi);
    if (!cur) return;
    if (cur.count <= 1) this.live.delete(midi);
    else cur.count--;
    this.refresh(midi);
  }

  /** 시작 화면에서 눌러 보라고 켜 두는 건반 (null 이면 끔) */
  hint(midi: number | null): void {
    for (const [m, el] of this.keyEls) el.classList.toggle('is-hint', m === midi);
  }

  /** MIDI 재생 중 울리는 건반 (프레임마다 변경분만 반영) */
  setSongKeys(keys: Map<number, string>): void {
    for (const m of [...this.song.keys()]) {
      if (!keys.has(m)) {
        this.song.delete(m);
        this.refresh(m);
      }
    }
    for (const [m, c] of keys) {
      if (this.song.get(m) !== c) {
        this.song.set(m, c);
        this.refresh(m);
      }
    }
  }

  private refresh(midi: number): void {
    const el = this.keyEls.get(midi);
    if (!el) return;
    const live = this.live.get(midi);
    const song = this.song.get(midi);
    el.classList.toggle('is-down', !!live);
    el.classList.toggle('is-song', !live && !!song);
    const color = live?.color ?? song;
    // 오른손(흰색)은 흰 건반에서 보이지 않으므로 유닛 색으로 켭니다
    if (color === WHITE) el.style.removeProperty('--hit');
    else if (color) el.style.setProperty('--hit', color);
  }

  releasePointers(): void {
    for (const p of this.pointers.values()) this.handlers.onNoteOff(p.key);
    this.pointers.clear();
  }

  private keyAt(target: EventTarget | null): HTMLElement | null {
    const el = target instanceof Element ? target.closest<HTMLElement>('[data-midi]') : null;
    return el && this.el.contains(el) ? el : null;
  }

  private begin(pointerId: number, keyEl: HTMLElement, clientY: number): void {
    const midi = Number(keyEl.dataset.midi);
    const rect = keyEl.getBoundingClientRect();
    const ratio = clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1);
    const velocity = 0.3 + 0.7 * Math.pow(ratio, 0.85);
    const key = `ptr:${pointerId}:${midi}`;
    this.pointers.set(pointerId, { key, midi });
    this.handlers.onNoteOn(key, midi, velocity);
  }

  private onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const keyEl = this.keyAt(e.target);
    if (!keyEl) return;
    e.preventDefault();
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      /* 무시 */
    }
    this.begin(e.pointerId, keyEl, e.clientY);
  };

  private onMove = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    const keyEl = this.keyAt(document.elementFromPoint(e.clientX, e.clientY));
    if (!keyEl || Number(keyEl.dataset.midi) === p.midi) return;
    this.handlers.onNoteOff(p.key);
    this.begin(e.pointerId, keyEl, e.clientY);
  };

  private onUp = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    this.handlers.onNoteOff(p.key);
  };
}
