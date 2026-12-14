/**
 * 내장 플레이스홀더 음성: 절차적으로 합성한 "작은 생물의 단말마".
 * 원본 게임 음원은 저작권 때문에 저장소에 넣지 않으므로, 사용자가 원본 WAV 를 불러오기 전까지
 * 이 합성음으로 연주합니다. (원본 음원을 복제한 것이 아닌 독자적인 합성음입니다.)
 */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  bandpass(f: number, q: number, sr: number): void {
    const w = (2 * Math.PI * f) / sr;
    const alpha = Math.sin(w) / (2 * q);
    const a0 = 1 + alpha;
    this.b0 = alpha / a0;
    this.b1 = 0;
    this.b2 = -alpha / a0;
    this.a1 = (-2 * Math.cos(w)) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  lowpass(f: number, q: number, sr: number): void {
    const w = (2 * Math.PI * f) / sr;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const a0 = 1 + alpha;
    this.b0 = (1 - cos) / 2 / a0;
    this.b1 = (1 - cos) / a0;
    this.b2 = this.b0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (u: number) => {
  const x = clamp01(u);
  return x * x * (3 - 2 * x);
};
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

function polyblep(t: number, dt: number): number {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}

const DUR = 1.1;
const BREAK = 0.42;

/** 기본 음높이 윤곽: 짧은 비명 상승 → 유지 → 단말마 하강 */
function contour(t: number): number {
  if (t < 0.045) return lerp(470, 585, smooth(t / 0.045));
  if (t < BREAK) return lerp(585, 500, smooth((t - 0.045) / (BREAK - 0.045)));
  const u = clamp01((t - BREAK) / (DUR - BREAK));
  return 500 * Math.pow(0.42, u * u);
}

const dying = (t: number) => clamp01((t - 0.38) / 0.3);

function ampEnv(t: number): number {
  if (t < 0.008) return smooth(t / 0.008);
  if (t < 0.14) return 1;
  if (t < BREAK) return lerp(1, 0.78, (t - 0.14) / (BREAK - 0.14));
  const u = clamp01((t - BREAK) / (DUR - BREAK - 0.02));
  return 0.78 * Math.pow(1 - u, 1.6);
}

export function synthZerglingCry(sampleRate: number): Float32Array {
  const sr = sampleRate;
  const n = Math.floor(sr * DUR);
  const out = new Float32Array(n);
  const rnd = mulberry32(0x1998);
  const F1 = new Biquad();
  const F2 = new Biquad();
  const F3 = new Biquad();
  const NB = new Biquad();
  const TH = new Biquad();
  TH.lowpass(240, 0.9, sr);
  const gurglePhase = rnd() * Math.PI * 2;
  let phase = 0;
  let jit = 0;
  let jitTarget = 0;
  let gurgleArg = gurglePhase;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    if ((i & 63) === 0) {
      const u = t / DUR;
      const a = clamp01(u / 0.38);
      const b = clamp01((u - 0.38) / 0.62);
      // 모음 흐름: "이—애" → "어—으"
      const f1 = u < 0.38 ? lerp(880, 1000, a) : lerp(1000, 540, b);
      const f2 = u < 0.38 ? lerp(2150, 1800, a) : lerp(1800, 1150, b);
      const f3 = u < 0.38 ? lerp(3050, 2800, a) : lerp(2800, 2350, b);
      F1.bandpass(f1, 5, sr);
      F2.bandpass(f2, 7, sr);
      F3.bandpass(f3, 9, sr);
      NB.bandpass(lerp(3300, 2000, u), 1.2, sr);
      if ((i & 1023) === 0) jitTarget = rnd() * 2 - 1;
    }
    jit += (jitTarget - jit) * 0.0008;
    const d = dying(t);
    const vib = 0.014 * Math.sin(2 * Math.PI * 6.5 * t) * clamp01((t - 0.1) / 0.2);
    const f0 = contour(t) * (1 + 0.02 * jit * (1 + 3 * d) + vib);
    const dt = f0 / sr;
    phase += dt;
    if (phase >= 1) phase -= 1;
    let p2 = phase + 0.3;
    if (p2 >= 1) p2 -= 1;
    const saw = 2 * phase - 1 - polyblep(phase, dt);
    const saw2 = 2 * p2 - 1 - polyblep(p2, dt);
    const pulse = saw - saw2;
    const src = 0.75 * saw + 0.3 * pulse;

    const voiced = 0.18 * src + 1.1 * F1.run(src) + 0.85 * F2.run(src) + 0.45 * F3.run(src);
    const noise = rnd() * 2 - 1;
    const rasp = NB.run(noise) * (0.55 + 0.45 * saw);
    const thump = TH.run(noise) * 2.2 * Math.exp(-t * 38) + Math.sin(2 * Math.PI * 95 * t) * 0.5 * Math.exp(-t * 30);

    gurgleArg += (2 * Math.PI * (26 + 8 * d)) / sr;
    const gurgle = 1 - 0.75 * d * (0.5 + 0.5 * Math.sin(gurgleArg));
    const breath = 0.22 + 0.35 * d;
    const y = (voiced + rasp * breath) * ampEnv(t) * gurgle + thump * 0.6;
    out[i] = Math.tanh(y * 1.7);
  }
  return out;
}
