/**
 * Kaiser 창 sinc 보간 리샘플러.
 *
 * 브라우저의 AudioBufferSourceNode.playbackRate 는 선형 보간이라 높은 음으로 올릴 때
 * 앨리어싱이 생깁니다. 그래서 건반 영역(zone)마다 미리 고품질로 리샘플한 버퍼를 만들어 두고,
 * 재생 시에는 ±3 반음 이내의 미세한 비율만 브라우저에 맡깁니다.
 */

const ZERO_CROSSINGS = 16; // 커널 반폭(컷오프 기준 영점 개수)
const TABLE_RES = 512; // 영점 하나당 테이블 샘플 수
const KAISER_BETA = 8.6;

let kernel: Float32Array | null = null;

function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  const hx = x / 2;
  for (let k = 1; k < 64; k++) {
    term *= (hx / k) * (hx / k);
    sum += term;
    if (term < 1e-12 * sum) break;
  }
  return sum;
}

function getKernel(): Float32Array {
  if (kernel) return kernel;
  const len = ZERO_CROSSINGS * TABLE_RES + 2;
  const table = new Float32Array(len);
  const i0b = besselI0(KAISER_BETA);
  for (let i = 0; i < len; i++) {
    const x = i / TABLE_RES;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const r = x / ZERO_CROSSINGS;
    const w = r < 1 ? besselI0(KAISER_BETA * Math.sqrt(1 - r * r)) / i0b : 0;
    table[i] = sinc * w;
  }
  kernel = table;
  return table;
}

/**
 * 입력을 출력 샘플 하나당 `step` 샘플씩 읽어 리샘플합니다.
 * step > 1 이면 음이 올라가고(길이 감소), step < 1 이면 내려갑니다(길이 증가).
 */
export function resampleByStep(input: Float32Array, step: number): Float32Array {
  if (!(step > 0)) throw new Error('step must be positive');
  const T = getKernel();
  const tableMax = T.length - 2;
  const outLen = Math.max(1, Math.floor((input.length - 1) / step) + 1);
  const out = new Float32Array(outLen);
  // 다운샘플(음 올리기)일 때는 앨리어싱 방지를 위해 컷오프를 낮춤
  const fc = step > 1 ? 0.95 / step : 0.95;
  const halfWidth = ZERO_CROSSINGS / fc;
  const scale = fc * TABLE_RES;
  const last = input.length - 1;
  for (let n = 0; n < outLen; n++) {
    const pos = n * step;
    const k0 = Math.max(0, Math.ceil(pos - halfWidth));
    const k1 = Math.min(last, Math.floor(pos + halfWidth));
    let acc = 0;
    for (let k = k0; k <= k1; k++) {
      const d = Math.abs(pos - k) * scale;
      const i = d | 0;
      if (i >= tableMax) continue;
      const f = d - i;
      acc += input[k] * (T[i] + (T[i + 1] - T[i]) * f);
    }
    out[n] = acc * fc;
  }
  return out;
}

/** fromRate → toRate 샘플레이트 변환 */
export function resampleRate(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input.slice();
  return resampleByStep(input, fromRate / toRate);
}
