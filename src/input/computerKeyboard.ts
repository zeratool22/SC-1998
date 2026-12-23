/**
 * 컴퓨터 키보드 → 피아노 입력.
 * 물리 키 위치(event.code)를 쓰므로 한글 입력 상태에서도 그대로 연주됩니다.
 *
 *  아랫줄: Z S X D C V G B H N J M , L . ; /   → 기준 옥타브 C ~ 다음 옥타브 E
 *  윗줄:   Q 2 W 3 E R 5 T 6 Y 7 U I 9 O 0 P [ = ]  → 한 옥타브 위 C ~ G
 */
const LOWER = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma', 'KeyL', 'Period', 'Semicolon', 'Slash'];
const UPPER = ['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU', 'KeyI', 'Digit9', 'KeyO', 'Digit0', 'KeyP', 'BracketLeft', 'Equal', 'BracketRight'];

const OFFSETS = new Map<string, number>();
LOWER.forEach((c, i) => OFFSETS.set(c, i));
UPPER.forEach((c, i) => OFFSETS.set(c, 12 + i));

const SYMBOLS: Record<string, string> = { Comma: ',', Period: '.', Semicolon: ';', Slash: '/', BracketLeft: '[', BracketRight: ']', Equal: '=' };
export const codeLabel = (code: string): string => SYMBOLS[code] ?? code.replace(/^Key|^Digit/, '');

export interface ComputerKeyboardHandlers {
  noteOn(key: string, midi: number, velocity: number): void;
  noteOff(key: string): void;
  sustain(on: boolean): void;
  togglePlay(): void;
  escape(): void;
  /** 건반이 아닌 단축키 (처리했으면 true) */
  command(code: string): boolean;
  changed(): void;
}

/** 글자나 화살표를 스스로 쓰는 칸 — 건반 키를 가로채지 않음 */
function isInteractive(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) && !['range', 'checkbox'].includes((t as HTMLInputElement).type);
}

/** Space 로 누르는 버튼·체크 상자 (Tab 으로 옮겨 와 있을 때) */
const isPressable = (t: EventTarget | null): boolean => t instanceof HTMLButtonElement || (t instanceof HTMLInputElement && t.type === 'checkbox');

export class ComputerKeyboard {
  /** 아랫줄 Z 에 해당하는 MIDI 음 (기본 C3) */
  base = 48;
  velocity = 0.8;
  /** 끄면 어떤 키에도 반응하지 않음 (시작 화면·열린 창 뒤에서) */
  enabled = true;
  /** 기준 옥타브의 아래 한계 */
  minBase = 12;
  private pedal = false;
  private down = new Set<string>();

  constructor(private readonly h: ComputerKeyboardHandlers) {}

  attach(): void {
    window.addEventListener('keydown', this.onDown);
    window.addEventListener('keyup', this.onUp);
    window.addEventListener('blur', this.releaseAll);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
  }

  /** 건반을 연주하는 키인지 */
  static plays(code: string): boolean {
    return OFFSETS.has(code);
  }

  /** 건반에 표시할 키 라벨 (윗줄 우선) */
  labels(): Map<number, string> {
    const map = new Map<number, string>();
    LOWER.forEach((c, i) => map.set(this.base + i, codeLabel(c)));
    UPPER.forEach((c, i) => map.set(this.base + 12 + i, codeLabel(c)));
    return map;
  }

  shiftOctave(dir: number): void {
    this.base = Math.min(84, Math.max(this.minBase, this.base + dir * 12));
    this.h.changed();
  }

  setVelocity(v: number): void {
    this.velocity = Math.min(1, Math.max(0.1, Math.round(v * 100) / 100));
    this.h.changed();
  }

  releaseAll = (): void => {
    for (const code of this.down) this.h.noteOff(`kb:${code}`);
    this.down.clear();
    this.pedal = false;
    this.h.sustain(false);
  };

  private onDown = (e: KeyboardEvent): void => {
    if (!this.enabled || isInteractive(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const code = e.code;
    switch (code) {
      case 'Space':
        if (isPressable(e.target)) return;
        e.preventDefault();
        if (!e.repeat) {
          this.pedal = true;
          this.h.sustain(true);
        }
        return;
      case 'ArrowLeft':
      case 'ArrowRight':
        e.preventDefault();
        if (!e.repeat) this.shiftOctave(code === 'ArrowLeft' ? -1 : 1);
        return;
      case 'ArrowUp':
      case 'ArrowDown':
        e.preventDefault();
        this.setVelocity(this.velocity + (code === 'ArrowUp' ? 0.05 : -0.05));
        return;
      case 'Enter':
        if (e.target instanceof HTMLButtonElement) return;
        e.preventDefault();
        if (!e.repeat) this.h.togglePlay();
        return;
      case 'Escape':
        this.h.escape();
        return;
    }
    if (!e.repeat && this.h.command(code)) {
      e.preventDefault();
      return;
    }
    const off = OFFSETS.get(code);
    if (off === undefined) return;
    e.preventDefault();
    if (e.repeat || this.down.has(code)) return;
    const midi = this.base + off;
    if (midi > 127) return;
    if (isPressable(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.down.add(code);
    this.h.noteOn(`kb:${code}`, midi, this.velocity);
  };

  private onUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space') {
      if (!this.pedal) return;
      e.preventDefault();
      this.pedal = false;
      this.h.sustain(false);
      return;
    }
    if (!this.down.has(e.code)) return;
    this.down.delete(e.code);
    this.h.noteOff(`kb:${e.code}`);
  };
}
