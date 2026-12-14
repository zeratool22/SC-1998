import { freqToMidi } from '../../util/notes';
import { resampleByStep } from './resample';

export interface PitchEstimate {
  /** 실수 MIDI 음높이 (예: 72.3) */
  midi: number;
  freq: number;
  /** 0..1 — 주기성(유성음) 신뢰도 */
  confidence: number;
  frames: number;
}

/**
 * YIN 알고리즘 기반 대표 음높이 추정.
 * 비명/울음처럼 음높이가 흔들리는 소리도 다루도록, 에너지·신뢰도로 가중한 중앙값을 사용합니다.
 */
export function detectPitch(
  input: Float32Array,
  sampleRate: number,
  opts: { minHz?: number; maxHz?: number; maxSeconds?: number } = {},
): PitchEstimate | null {
  const minHz = opts.minHz ?? 55;
  const maxHz = opts.maxHz ?? 1600;
  const maxSeconds = opts.maxSeconds ?? 3;

  let x = input.length > sampleRate * maxSeconds ? input.subarray(0, Math.floor(sampleRate * maxSeconds)) : input;
  let sr = sampleRate;
  const targetSr = 16000;
  if (sampleRate > targetSr * 1.05) {
    const step = sampleRate / targetSr;
    x = resampleByStep(x, step);
    sr = sampleRate / step;
  }

  const W = 1024;
  const hop = 256;
  const tauMin = Math.max(2, Math.floor(sr / maxHz));
  const tauMax = Math.min(W - 1, Math.ceil(sr / minHz));
  const need = W + tauMax;
  if (x.length < need) {
    const padded = new Float32Array(need);
    padded.set(x);
    x = padded;
  }

  const starts: number[] = [];
  const rms: number[] = [];
  let maxRms = 0;
  for (let s = 0; s + need <= x.length; s += hop) {
    let e = 0;
    for (let i = 0; i < W; i++) e += x[s + i] * x[s + i];
    const r = Math.sqrt(e / W);
    starts.push(s);
    rms.push(r);
    if (r > maxRms) maxRms = r;
  }
  if (maxRms <= 1e-6) return null;

  const d = new Float32Array(tauMax + 1);
  const cm = new Float32Array(tauMax + 1);
  const found: { midi: number; w: number; conf: number }[] = [];

  for (let f = 0; f < starts.length; f++) {
    const r = rms[f];
    if (r < maxRms * 0.2) continue;
    const s = starts[f];
    for (let tau = 1; tau <= tauMax; tau++) {
      let sum = 0;
      for (let i = 0; i < W; i++) {
        const diff = x[s + i] - x[s + i + tau];
        sum += diff * diff;
      }
      d[tau] = sum;
    }
    cm[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      running += d[tau];
      cm[tau] = running > 0 ? (d[tau] * tau) / running : 1;
    }
    let tau = -1;
    for (let t = tauMin; t <= tauMax; t++) {
      if (cm[t] < 0.15) {
        while (t + 1 <= tauMax && cm[t + 1] < cm[t]) t++;
        tau = t;
        break;
      }
    }
    if (tau < 0) {
      let best = tauMin;
      for (let t = tauMin + 1; t <= tauMax; t++) if (cm[t] < cm[best]) best = t;
      if (cm[best] < 0.35) tau = best;
      else continue;
    }
    let refined = tau;
    if (tau > 1 && tau < tauMax) {
      const a = cm[tau - 1];
      const b = cm[tau];
      const c = cm[tau + 1];
      const den = a + c - 2 * b;
      if (Math.abs(den) > 1e-12) refined = tau + (a - c) / (2 * den);
    }
    const freq = sr / refined;
    if (freq < minHz || freq > maxHz) continue;
    const conf = 1 - cm[tau];
    found.push({ midi: freqToMidi(freq), w: r * conf * conf, conf });
  }

  if (!found.length) return null;
  found.sort((a, b) => a.midi - b.midi);
  const total = found.reduce((s, v) => s + v.w, 0);
  let acc = 0;
  let median = found[0].midi;
  for (const v of found) {
    acc += v.w;
    if (acc >= total / 2) {
      median = v.midi;
      break;
    }
  }
  const confidence = found.reduce((s, v) => s + v.conf * v.w, 0) / total;
  return { midi: median, freq: 440 * 2 ** ((median - 69) / 12), confidence, frames: found.length };
}
