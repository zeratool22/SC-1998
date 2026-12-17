export type TimeLockMode = 'hybrid' | 'natural';

export const TIME_LOCK: Record<TimeLockMode, number> = { hybrid: 0.55, natural: 1 };

/**
 * 앱 전체 출력 비율 (0.5 = −6 dB) — 스피커로 나가는 모든 소리(연주·재생·시작하기 버튼 소리)에 곱합니다.
 * 볼륨 노브는 그 앞에서 그대로 작동하고, 내보내는 WAV 파일에는 적용하지 않습니다.
 */
export const OUTPUT_TRIM = 0.5;

/** 세기(벨로시티) 민감도 — 화면에서 조절하지 않는 고정값 */
export const VELOCITY_SENS = 0.55;
/** 음색 윤곽 보존 정도 0..1 — 화면에서 조절하지 않는 고정값 */
export const TIMBRE_PRESERVE = 0.5;

export interface SoundSettings {
  /** 마스터 볼륨 0..1 */
  volume: number;
  /** 리버브 양 0..1 */
  reverb: number;
  /** 공간 크기 0..1 (잔향 0.4 ~ 5초) */
  roomSize: number;
  /** 건반을 뗐을 때 소리가 사라지는 시간(초) */
  release: number;
  /** 음색 기울기 −1(어둡게) ~ +1(밝게) */
  tone: number;
  /** 스테레오 폭 0..1 (저음 왼쪽, 고음 오른쪽) */
  width: number;
  /** 전체 조옮김(반음) */
  transpose: number;
  timeLock: TimeLockMode;
  /** 건반을 떼도 샘플 끝까지 재생 */
  oneShot: boolean;
  /** 세게 칠수록 밝은 음색 */
  velocityTone: boolean;
}

export const DEFAULT_SETTINGS: SoundSettings = {
  volume: 0.8,
  reverb: 0.24,
  roomSize: 0.42,
  release: 0.35,
  tone: 0,
  width: 0.55,
  transpose: 0,
  timeLock: 'hybrid',
  oneShot: false,
  velocityTone: true,
};

/** 저장된 설정에서 지금 쓰는 항목만 골라 담습니다. 없어진 항목·잘못된 값은 기본값으로. */
export function sanitizeSettings(saved: unknown): SoundSettings {
  const out: SoundSettings = { ...DEFAULT_SETTINGS };
  if (!saved || typeof saved !== 'object') return out;
  const src = saved as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof SoundSettings)[]) {
    const v = src[key];
    if (typeof v === typeof DEFAULT_SETTINGS[key]) (out as unknown as Record<string, unknown>)[key] = v;
  }
  if (!(out.timeLock in TIME_LOCK)) out.timeLock = DEFAULT_SETTINGS.timeLock;
  return out;
}

export const roomDecaySeconds = (roomSize: number): number => 0.4 + Math.pow(roomSize, 1.5) * 4.6;
