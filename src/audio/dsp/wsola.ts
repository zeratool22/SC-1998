/**
 * WSOLA (Waveform Similarity Overlap-Add) 타임 스트레치.
 * 음높이는 유지한 채 길이만 factor 배로 늘리거나 줄입니다.
 * 리샘플과 결합하면 "길이를 유지하는 피치 변환"이 됩니다.
 */

function hann(n: number): Float32Array {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); // periodic Hann (50% OLA = 1)
  return w;
}

export function timeStretch(x: Float32Array, factor: number, sampleRate: number): Float32Array {
  if (Math.abs(factor - 1) < 1e-3) return x.slice();
  const frame = Math.max(64, Math.round(sampleRate * 0.032) & ~1);
  const hs = frame >> 1; // 합성 홉 (50% 오버랩)
  const ha = hs / factor; // 분석 홉
  const tol = Math.max(8, Math.round(sampleRate * 0.008));
  const win = hann(frame);
  const outLen = Math.max(1, Math.ceil(x.length * factor));
  const acc = new Float32Array(outLen + frame);
  const norm = new Float32Array(outLen + frame);
  const n = x.length;
  const at = (i: number) => (i >= 0 && i < n ? x[i] : 0);
  const DEC = 4; // 상관 탐색 시 다운샘플 간격(속도 최적화)
  const frames = Math.ceil(outLen / hs) + 1;
  let prev = 0;

  for (let k = 0; k < frames; k++) {
    const outPos = k * hs;
    const nominal = Math.round(k * ha);
    let best = nominal;
    if (k > 0) {
      // 이전 프레임의 자연스러운 연속 구간과 가장 닮은 위치를 탐색
      const target = prev + hs;
      let bestScore = -Infinity;
      for (let off = -tol; off <= tol; off += 2) {
        const cand = nominal + off;
        let s = 0;
        let e = 1e-9;
        for (let i = 0; i < hs; i += DEC) {
          const a = at(target + i);
          const b = at(cand + i);
          s += a * b;
          e += b * b;
        }
        const score = s / Math.sqrt(e);
        if (score > bestScore) {
          bestScore = score;
          best = cand;
        }
      }
    }
    for (let i = 0; i < frame; i++) {
      const o = outPos + i;
      if (o >= acc.length) break;
      acc[o] += at(best + i) * win[i];
      norm[o] += win[i];
    }
    prev = best;
  }

  const y = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) y[i] = norm[i] > 1e-3 ? acc[i] / norm[i] : acc[i];
  return y;
}
