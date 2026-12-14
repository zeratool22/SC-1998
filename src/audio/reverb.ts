/**
 * 알고리즘으로 생성하는 스테레오 리버브 임펄스 응답.
 * 초기 반사음 + 시간이 지날수록 어두워지는 지수 감쇠 잔향.
 */
export function createImpulse(ctx: BaseAudioContext, seconds: number, damping = 0.6): AudioBuffer {
  const sr = ctx.sampleRate;
  const predelay = 0.012;
  const length = Math.max(1, Math.floor(sr * (seconds + predelay)));
  const buffer = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let seed = 0x9e3779b9 ^ (ch * 0x85ebca6b);
    const rand = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return ((seed >>> 0) / 4294967296) * 2 - 1;
    };
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / sr - predelay;
      if (t < 0) continue;
      const u = Math.min(1, t / seconds);
      const env = Math.exp((-6.9 * t) / seconds); // 60 dB 감쇠
      const alpha = Math.max(0.04, 1 - damping * 0.95 * Math.sqrt(u));
      lp += alpha * (rand() - lp);
      data[i] = lp * env * (1 + damping * Math.sqrt(u));
    }
    // 초기 반사음(채널마다 다른 위치)
    const taps = ch === 0 ? [0.0071, 0.0113, 0.0187, 0.0263, 0.0331] : [0.0083, 0.0129, 0.0171, 0.0241, 0.0367];
    taps.forEach((tt, k) => {
      const idx = Math.floor((tt + predelay * 0.4) * sr);
      if (idx < length) data[idx] += (k % 2 ? -1 : 1) * 0.55 * Math.pow(0.72, k);
    });
  }
  return buffer;
}
