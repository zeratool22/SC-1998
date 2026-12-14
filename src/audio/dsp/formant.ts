import { fft } from './fft';

/**
 * 음색 윤곽(스펙트럼 포락선) 보존.
 *
 * 리샘플로 음높이를 p 배 바꾸면 소리의 모든 주파수가 p 배로 옮겨 가서, 음높이뿐 아니라
 * 그 소리다움을 만드는 포락선(어느 대역이 강하고 약한지)까지 E(f) → E(f/p) 로 밀려납니다.
 * 여기서는 원본의 시간별 포락선을 켑스트럼으로 구해 두고, 피치를 옮긴 신호의 각 프레임에
 * G(f) = E(f) / E(f/p) 를 곱해 원래 포락선으로 되돌립니다. 위상과 미세 구조(배음·잡음 결)는
 * 그대로 두므로 음높이는 바뀐 채로 남습니다.
 */

export interface EnvelopeTrack {
  /** FFT 크기 */
  size: number;
  hop: number;
  /** 분석한 원본 샘플 수 */
  length: number;
  /** 프레임마다 size/2+1 개 bin 의 자연로그 진폭 포락선 */
  frames: Float32Array[];
}

/** 약 43 ms 프레임 */
export function frameSizeFor(sampleRate: number): number {
  return sampleRate > 64000 ? 4096 : sampleRate > 32000 ? 2048 : 1024;
}

/**
 * 켑스트럼 리프터 길이. 포락선 해상도를 약 1.1 kHz 로 두어, 그보다 촘촘한 배음 간격
 * (기본음 ~1 kHz 이하)은 포락선에 섞이지 않게 합니다.
 */
function lifterLength(sampleRate: number, resolutionHz: number): number {
  return Math.max(6, Math.round(sampleRate / resolutionHz));
}

const hannCache = new Map<number, Float64Array>();
function hann(n: number): Float64Array {
  let w = hannCache.get(n);
  if (!w) {
    w = new Float64Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    hannCache.set(n, w);
  }
  return w;
}

/** 원본의 시간별 포락선 */
export function analyzeEnvelope(x: Float32Array, sampleRate: number, resolutionHz = 1100): EnvelopeTrack {
  const size = frameSizeFor(sampleRate);
  const hop = size / 4;
  const half = size / 2;
  const win = hann(size);
  const lc = lifterLength(sampleRate, resolutionHz);
  const flat = Math.round(lc * 0.7);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const mag = new Float64Array(half + 1);
  const frames: Float32Array[] = [];
  const count = Math.ceil(x.length / hop) + 1;

  for (let j = 0; j < count; j++) {
    const start = j * hop - half;
    for (let i = 0; i < size; i++) {
      const s = start + i;
      re[i] = s >= 0 && s < x.length ? x[s] * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    let peak = 0;
    for (let k = 0; k <= half; k++) {
      mag[k] = Math.hypot(re[k], im[k]);
      if (mag[k] > peak) peak = mag[k];
    }
    // −80 dB 바닥: 무음 대역이 포락선을 끌어내리지 않게
    const floor = Math.max(peak * 1e-4, 1e-9);
    for (let k = 0; k < size; k++) {
      re[k] = Math.log(Math.max(mag[k <= half ? k : size - k], floor));
      im[k] = 0;
    }
    fft(re, im, true); // 실수 켑스트럼
    for (let q = 1; q < size; q++) {
      const qq = Math.min(q, size - q);
      const w = qq <= flat ? 1 : qq <= lc ? 0.5 + 0.5 * Math.cos((Math.PI * (qq - flat)) / (lc - flat)) : 0;
      re[q] *= w;
      im[q] = 0;
    }
    im[0] = 0;
    fft(re, im); // 매끈한 로그 진폭
    const env = new Float32Array(half + 1);
    for (let k = 0; k <= half; k++) env[k] = re[k];
    frames.push(env);
  }
  return { size, hop, length: x.length, frames };
}

const LN_DB = Math.LN10 / 20;
/** 한 bin 에 줄 수 있는 최대 보정량 */
const MAX_BOOST = 12 * LN_DB;
const MAX_CUT = 36 * LN_DB;

/**
 * pitchRatio 배로 피치를 옮긴 신호 z 의 포락선을 원본(track) 쪽으로 되돌립니다.
 * amount 0 = 그대로, 1 = 원본 포락선. z 는 원본과 시간축이 비례한다고 봅니다(타임 스트레치 포함).
 */
export function preserveFormants(z: Float32Array, track: EnvelopeTrack, pitchRatio: number, amount: number): Float32Array {
  if (amount <= 0 || z.length === 0 || Math.abs(Math.log2(pitchRatio)) < 0.01) return z;
  const { size, hop } = track;
  const half = size / 2;
  const win = hann(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const env = new Float64Array(half + 1);
  const gain = new Float64Array(half + 1);
  const out = new Float64Array(z.length + size);
  const wsum = new Float64Array(z.length + size);
  const timeScale = track.length / z.length;
  const last = track.frames.length - 1;
  const count = Math.ceil(z.length / hop) + 1;

  for (let j = 0; j < count; j++) {
    // 원본에서 같은 시점의 포락선 (프레임 사이 선형 보간)
    const fx = Math.min((j * hop * timeScale) / hop, last);
    const i0 = Math.floor(fx);
    const i1 = Math.min(i0 + 1, last);
    const t = fx - i0;
    const e0 = track.frames[i0];
    const e1 = track.frames[i1];
    for (let k = 0; k <= half; k++) env[k] = e0[k] + (e1[k] - e0[k]) * t;
    for (let k = 0; k <= half; k++) {
      const src = k / pitchRatio;
      let g = 0;
      if (src <= half) {
        const s0 = Math.floor(src);
        const s1 = Math.min(s0 + 1, half);
        const moved = env[s0] + (env[s1] - env[s0]) * (src - s0);
        g = Math.min(MAX_BOOST, Math.max(-MAX_CUT, env[k] - moved));
      }
      gain[k] = Math.exp(g * amount);
    }

    const start = j * hop - half;
    for (let i = 0; i < size; i++) {
      const s = start + i;
      re[i] = s >= 0 && s < z.length ? z[s] * win[i] : 0;
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < size; k++) {
      const g = gain[k <= half ? k : size - k];
      re[k] *= g;
      im[k] *= g;
    }
    fft(re, im, true);
    const base = j * hop; // out[s + half] ↔ 샘플 s
    for (let i = 0; i < size; i++) {
      out[base + i] += re[i] * win[i];
      wsum[base + i] += win[i] * win[i];
    }
  }

  const y = new Float32Array(z.length);
  let ez = 0;
  let ey = 0;
  for (let s = 0; s < z.length; s++) {
    const w = wsum[s + half];
    const v = w > 1e-6 ? out[s + half] / w : 0;
    y[s] = v;
    ez += z[s] * z[s];
    ey += v * v;
  }
  // 보정 전후 전체 음량을 맞춰 건반마다 크기가 튀지 않게
  const level = ey > 0 ? Math.min(4, Math.max(0.25, Math.sqrt(ez / ey))) : 1;
  for (let s = 0; s < y.length; s++) y[s] *= level;
  return y;
}
