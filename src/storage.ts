import type { Take } from './recorder';

/** 설정·테이크(localStorage) 저장소 */

const PREFS_KEY = 'sc-1998:prefs';
const TAKES_KEY = 'sc-1998:takes';

export function loadJSON<T>(key: 'prefs' | 'takes', fallback: T): T {
  try {
    const raw = localStorage.getItem(key === 'prefs' ? PREFS_KEY : TAKES_KEY);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function saveJSON(key: 'prefs' | 'takes', value: unknown): void {
  try {
    localStorage.setItem(key === 'prefs' ? PREFS_KEY : TAKES_KEY, JSON.stringify(value));
  } catch {
    /* 저장 공간 부족 등은 무시 */
  }
}

export const loadTakes = (): Take[] => loadJSON<Take[]>('takes', []);
export const saveTakes = (takes: Take[]): void => saveJSON('takes', takes);
