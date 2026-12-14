import { analyzeEnvelope } from './formant';
import { detectPitch } from './pitch';
import { mixdown, prepareSample } from './prepare';
import { synthZerglingCry } from './synth';
import { buildZone } from './zones';

export type DspRequest =
  | { id: number; type: 'synth'; voice: string; sampleRate: number }
  | { id: number; type: 'prepare'; channels: Float32Array[]; sampleRate: number }
  | {
      id: number;
      type: 'zones';
      channels: Float32Array[];
      sampleRate: number;
      root: number;
      timeLock: number;
      timbre: number;
      centers: number[];
    };

interface WorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<DspRequest>) => void) | null;
}

const scope = self as unknown as WorkerScope;

/** 원본 샘플이 없을 때 쓰는 내장 합성음. VoiceDef.synth 값으로 찾습니다. */
const SYNTHS: Record<string, (sampleRate: number) => Float32Array> = {
  zergling: synthZerglingCry,
};

scope.onmessage = (e) => {
  const m = e.data;
  try {
    switch (m.type) {
      case 'synth': {
        const fn = SYNTHS[m.voice];
        if (!fn) throw new Error(`합성음이 없는 음성: ${m.voice}`);
        const ch = fn(m.sampleRate);
        scope.postMessage({ id: m.id, ok: true, result: { channels: [ch] } }, [ch.buffer]);
        break;
      }
      case 'prepare': {
        const channels = prepareSample(m.channels, m.sampleRate);
        const pitch = detectPitch(mixdown(channels), m.sampleRate);
        scope.postMessage(
          { id: m.id, ok: true, result: { channels, pitch } },
          channels.map((c) => c.buffer),
        );
        break;
      }
      case 'zones': {
        const zones: { center: number; channels: Float32Array[] }[] = [];
        const track = m.timbre > 0 ? analyzeEnvelope(mixdown(m.channels), m.sampleRate) : undefined;
        m.centers.forEach((center, i) => {
          zones.push({ center, channels: buildZone(m.channels, m.sampleRate, m.root, center, m.timeLock, m.timbre, track) });
          scope.postMessage({ id: m.id, progress: (i + 1) / m.centers.length });
        });
        const transfer = zones.flatMap((z) => z.channels.map((c) => c.buffer));
        scope.postMessage({ id: m.id, ok: true, result: { zones } }, transfer);
        break;
      }
    }
  } catch (err) {
    scope.postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
