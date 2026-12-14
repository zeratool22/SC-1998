export type BitDepth = 16 | 24;

/**
 * PCM WAV 인코더.
 * 16-bit 는 TPDF 디더링으로 양자화 잡음을 자연스럽게, 24-bit 는 그대로 고해상도로 기록합니다.
 */
export function encodeWav(channels: Float32Array[], sampleRate: number, bitDepth: BitDepth = 16): ArrayBuffer {
  const numCh = channels.length;
  const frames = channels[0]?.length ?? 0;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numCh * bytesPerSample;
  const dataSize = frames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  v.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, numCh, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * blockAlign, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, bitDepth, true);
  writeStr(36, 'data');
  v.setUint32(40, dataSize, true);

  let off = 44;
  if (bitDepth === 16) {
    let seed = 22222;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const lsb = 1 / 32768;
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++) {
        const dither = (rand() + rand() - 1) * lsb;
        const s = Math.max(-1, Math.min(1, channels[c][i] + dither));
        v.setInt16(off, Math.round(s < 0 ? s * 32768 : s * 32767), true);
        off += 2;
      }
    }
  } else {
    for (let i = 0; i < frames; i++) {
      for (let c = 0; c < numCh; c++) {
        const s = Math.max(-1, Math.min(1, channels[c][i]));
        let x = Math.round(s < 0 ? s * 8388608 : s * 8388607);
        if (x < 0) x += 0x1000000;
        v.setUint8(off, x & 0xff);
        v.setUint8(off + 1, (x >> 8) & 0xff);
        v.setUint8(off + 2, (x >> 16) & 0xff);
        off += 3;
      }
    }
  }
  return buffer;
}

/** 피크를 목표 dBFS 로 맞춤. 이미 목표보다 작고 normalize=false 면 클리핑 방지만 합니다. */
export function normalizePeak(channels: Float32Array[], targetDb = -1, normalize = true): number {
  let peak = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  if (peak < 1e-9) return 1;
  const target = Math.pow(10, targetDb / 20);
  const gain = normalize || peak > target ? target / peak : 1;
  if (gain !== 1) for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= gain;
  return gain;
}
