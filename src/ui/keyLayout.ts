import { isBlack, pitchClass } from '../util/notes';

export interface KeyGeom {
  midi: number;
  x: number;
  w: number;
  black: boolean;
}

/** 실제 피아노처럼 검은 건반을 경계에서 살짝 비껴 배치 (흰 건반 폭 대비) */
const BLACK_OFFSET: Record<number, number> = { 1: -0.1, 3: 0.1, 6: -0.13, 8: 0, 10: 0.13 };

export interface KeyRange {
  id: string;
  label: string;
  low: number;
  high: number;
}

export const KEY_RANGES: KeyRange[] = [
  { id: '88', label: '88건반', low: 21, high: 108 },
  { id: '76', label: '76건반', low: 28, high: 103 },
  { id: '61', label: '61건반', low: 36, high: 96 },
  { id: '49', label: '49건반', low: 36, high: 84 },
  { id: '37', label: '37건반', low: 48, high: 84 },
  { id: '25', label: '25건반', low: 48, high: 72 },
  { id: '17', label: '17건반', low: 48, high: 64 },
];

export function whiteCount(low: number, high: number): number {
  let n = 0;
  for (let m = low; m <= high; m++) if (!isBlack(m)) n++;
  return n;
}

/** 화면 폭에 맞는 가장 넓은 건반 범위 (minWhite: 흰 건반의 최소 폭) */
export function autoRange(width: number, minWhite = 18): KeyRange {
  for (const r of KEY_RANGES) if (width / whiteCount(r.low, r.high) >= minWhite) return r;
  return KEY_RANGES[KEY_RANGES.length - 1];
}

/** 컴퓨터 키보드(와 옥타브 단추)가 맡는 음 수: 기준 옥타브 C 부터 두 옥타브 반 */
const KEYBOARD_SPAN = 31;
const LOWEST = 21;
const HIGHEST = 108;

/**
 * 화면 건반이 88개보다 적을 때, 기준 옥타브(base)가 화면 안에 들도록 범위를 옥타브 단위로 가장 적게 옮깁니다.
 * 휴대폰처럼 건반이 두 옥타브뿐이면 옥타브 단추가 곧 건반을 옮기는 단추가 됩니다. 피아노 음역(A0~C8)은 벗어나지 않습니다.
 */
export function followRange(r: KeyRange, base: number): KeyRange {
  const top = base + Math.min(KEYBOARD_SPAN, r.high - r.low);
  let best = 0;
  let bestMiss = Infinity;
  for (const s of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
    const low = r.low + s * 12;
    const high = r.high + s * 12;
    if (low < LOWEST || high > HIGHEST) continue;
    const miss = Math.max(0, low - base) + Math.max(0, top - high);
    if (miss < bestMiss) {
      best = s;
      bestMiss = miss;
    }
  }
  return best ? { ...r, low: r.low + best * 12, high: r.high + best * 12 } : r;
}

/**
 * 건반 기하 정보. 건반(DOM)과 시각화(캔버스)가 같은 레이아웃을 공유해
 * 떨어지는 음표가 정확히 해당 건반 위로 내려옵니다.
 */
export class KeyLayout {
  keys = new Map<number, KeyGeom>();
  whiteW = 0;
  blackW = 0;
  width = 0;

  constructor(
    public low = 21,
    public high = 108,
  ) {}

  setRange(low: number, high: number): void {
    this.low = low;
    this.high = high;
    this.update(this.width);
  }

  update(width: number): void {
    this.width = width;
    this.keys.clear();
    const whites = whiteCount(this.low, this.high);
    this.whiteW = whites ? width / whites : 0;
    this.blackW = this.whiteW * 0.6;
    let wi = 0;
    for (let m = this.low; m <= this.high; m++) {
      if (!isBlack(m)) {
        this.keys.set(m, { midi: m, x: wi * this.whiteW, w: this.whiteW, black: false });
        wi++;
      } else {
        const cx = wi * this.whiteW + (BLACK_OFFSET[pitchClass(m)] ?? 0) * this.whiteW;
        this.keys.set(m, { midi: m, x: cx - this.blackW / 2, w: this.blackW, black: true });
      }
    }
  }

  get(midi: number): KeyGeom | undefined {
    return this.keys.get(midi);
  }

  contains(midi: number): boolean {
    return midi >= this.low && midi <= this.high;
  }
}
