import type { PitchEstimate } from './pitch';
import type { ZoneOptions } from './zones';

interface Pending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  onProgress?: (p: number) => void;
}

interface WorkerReply {
  id: number;
  ok?: boolean;
  result?: unknown;
  error?: string;
  progress?: number;
}

/** 무거운 DSP(합성·분석·존 생성)를 Web Worker 에서 실행하는 클라이언트 */
export class DspClient {
  private worker: Worker;
  private seq = 0;
  private pending = new Map<number, Pending>();

  constructor() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const msg = e.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      if (msg.progress !== undefined && msg.ok === undefined) {
        p.onProgress?.(msg.progress);
        return;
      }
      this.pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error ?? 'DSP 작업 실패'));
    };
    this.worker.onerror = (e) => {
      const err = new Error(e.message || 'DSP 워커 오류');
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
  }

  private call<T>(payload: Record<string, unknown>, transfer: Transferable[] = [], onProgress?: (p: number) => void): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, onProgress });
      this.worker.postMessage({ ...payload, id }, transfer);
    });
  }

  synth(voice: string, sampleRate: number): Promise<{ channels: Float32Array[] }> {
    return this.call({ type: 'synth', voice, sampleRate });
  }

  /** channels 는 워커로 전송(transfer)되어 호출 측에서 더 이상 쓸 수 없습니다. */
  prepare(channels: Float32Array[], sampleRate: number): Promise<{ channels: Float32Array[]; pitch: PitchEstimate | null }> {
    return this.call({ type: 'prepare', channels, sampleRate }, channels.map((c) => c.buffer));
  }

  zones(
    channels: Float32Array[],
    sampleRate: number,
    root: number,
    opts: ZoneOptions,
    centers: number[],
    onProgress?: (p: number) => void,
  ): Promise<{ zones: { center: number; channels: Float32Array[] }[] }> {
    const copies = channels.map((c) => c.slice());
    return this.call(
      { type: 'zones', channels: copies, sampleRate, root, timeLock: opts.timeLock, timbre: opts.timbre, centers },
      copies.map((c) => c.buffer),
      onProgress,
    );
  }
}
