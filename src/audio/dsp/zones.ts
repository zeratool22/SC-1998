import { preserveFormants, type EnvelopeTrack } from './formant';
import { resampleByStep } from './resample';
import { timeStretch } from './wsola';

/** 존(멀티샘플 영역) 간격(반음). 재생 시 브라우저 보간은 최대 ±3 반음만 담당합니다. */
export const ZONE_STEP = 6;
/**
 * 음색 보존을 켰을 때 88건반 안쪽의 존 간격. 연주 시 재생 속도로 옮기는 폭이 ±1 반음뿐이라
 * 이웃한 건반 사이(특히 존 경계)에서 음색이 튀지 않습니다.
 */
export const ZONE_STEP_FINE = 2;

export interface ZoneOptions {
  /** 0 = 테이프, 1 = 길이 유지 */
  timeLock: number;
  /** 음색 보존 0..1 */
  timbre: number;
}

export function planZoneCenters(root: number, low = 6, high = 124, step = ZONE_STEP): number[] {
  const base = Math.round(root);
  const kMin = Math.floor((low - base) / step);
  const kMax = Math.ceil((high - base) / step);
  const centers: number[] = [];
  for (let k = kMin; k <= kMax; k++) centers.push(base + k * step);
  return centers;
}

/**
 * 음색 보존을 켜면 88건반(A0~C8) 안쪽은 2 반음 간격으로 촘촘하게, 조옮김으로만 닿는
 * 바깥쪽은 기본 간격으로 둡니다. 바깥 저음 존은 길이가 길어 만드는 데 오래 걸리기 때문입니다.
 */
export function planZones(root: number, timbre: number): number[] {
  const coarse = planZoneCenters(root);
  if (timbre <= 0) return coarse;
  const fine = planZoneCenters(root, 20, 109, ZONE_STEP_FINE);
  return [...new Set([...coarse, ...fine])].sort((a, b) => a - b);
}

/**
 * 피치 비율 p 에 대해 적용할 타임 스트레치 배수.
 * timeLock 0 = 테이프(길이가 피치에 반비례), 1 = 길이 유지.
 * 극단적인 음역에서도 자연스럽도록 결과 길이는 원본의 1/8 ~ 6배, 스트레치는 1/6 ~ 6배로 제한합니다.
 */
export function zoneStretchFactor(pitchRatio: number, timeLock: number): number {
  let s = Math.pow(pitchRatio, timeLock);
  s = Math.min(Math.max(s, pitchRatio / 8), pitchRatio * 6);
  s = Math.min(Math.max(s, 1 / 6), 6);
  return s;
}

export function buildZone(
  channels: Float32Array[],
  sampleRate: number,
  root: number,
  center: number,
  timeLock: number,
  timbre = 0,
  track?: EnvelopeTrack,
): Float32Array[] {
  const p = Math.pow(2, (center - root) / 12);
  const s = zoneStretchFactor(p, timeLock);
  return channels.map((ch) => {
    const stretched = Math.abs(s - 1) > 1e-3 ? timeStretch(ch, s, sampleRate) : ch;
    const shifted = resampleByStep(stretched, p);
    return timbre > 0 && track ? preserveFormants(shifted, track, p, timbre) : shifted;
  });
}
