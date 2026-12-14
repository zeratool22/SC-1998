/**
 * 업로드된 샘플을 악기용으로 다듬습니다.
 * DC 제거 → 앞뒤 무음 트림 → 피크 노멀라이즈(−1 dBFS) → 클릭 방지 페이드.
 */
export function prepareSample(input: Float32Array[], sampleRate: number, maxSeconds = 8): Float32Array[] {
  if (!input.length || !input[0].length) throw new Error('빈 오디오입니다');
  let chans = input.slice(0, 2).map((c) => Float32Array.from(c));

  // 사실상 같은 스테레오는 모노로 합침(메모리·연산 절약)
  if (chans.length === 2) {
    const [a, b] = chans;
    let diff = 0;
    let energy = 0;
    for (let i = 0; i < a.length; i += 4) {
      const d = a[i] - b[i];
      diff += d * d;
      energy += a[i] * a[i] + b[i] * b[i];
    }
    if (diff < energy * 1e-4) chans = [a];
  }

  // DC 제거 (1차 하이패스 ~10 Hz)
  const R = Math.exp((-2 * Math.PI * 10) / sampleRate);
  for (const c of chans) {
    let x1 = 0;
    let y1 = 0;
    for (let i = 0; i < c.length; i++) {
      const x = c[i];
      const y = x - x1 + R * y1;
      x1 = x;
      y1 = y;
      c[i] = y;
    }
  }

  let peak = 0;
  for (const c of chans) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  if (peak < 1e-5) throw new Error('샘플이 무음입니다');

  const len = chans[0].length;
  const startThr = peak * 0.02;
  const endThr = peak * 0.004;
  const loud = (i: number, thr: number) => chans.some((c) => Math.abs(c[i]) > thr);
  let start = 0;
  while (start < len && !loud(start, startThr)) start++;
  let end = len - 1;
  while (end > start && !loud(end, endThr)) end--;
  start = Math.max(0, start - Math.round(sampleRate * 0.003));
  end = Math.min(len, end + Math.round(sampleRate * 0.03));
  end = Math.min(end, start + Math.round(sampleRate * maxSeconds));
  chans = chans.map((c) => c.slice(start, end));

  const gain = 0.89 / peak;
  const fadeIn = Math.min(Math.round(sampleRate * 0.0015), chans[0].length >> 2);
  const fadeOut = Math.min(Math.round(sampleRate * 0.02), chans[0].length >> 2);
  for (const c of chans) {
    const n = c.length;
    for (let i = 0; i < n; i++) c[i] *= gain;
    for (let i = 0; i < fadeIn; i++) c[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeIn);
    for (let i = 0; i < fadeOut; i++) c[n - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeOut);
  }
  return chans;
}

export function mixdown(chans: Float32Array[]): Float32Array {
  if (chans.length === 1) return chans[0];
  const out = new Float32Array(chans[0].length);
  for (const c of chans) for (let i = 0; i < out.length; i++) out[i] += c[i] / chans.length;
  return out;
}
