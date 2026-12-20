import type { DspClient } from './dsp/client';
import type { PitchEstimate } from './dsp/pitch';
import { planZones, type ZoneOptions } from './dsp/zones';
import type { SampleEdition, SoundKind, VoiceId } from './voices';

export type SampleSourceKind = 'synth' | 'bundled';

export interface SampleInfo {
  voiceId: VoiceId;
  source: SampleSourceKind;
  fileName: string;
  /** 다듬은 샘플 길이(초) */
  duration: number;
  /** 원본 음성일 때 어느 판인지 */
  edition?: SampleEdition;
  /** 원본 음성일 때 어떤 종류(죽음·명령)인지 */
  sound?: SoundKind;
  /** 샘플이 실제로 내는 음높이(실수 MIDI) */
  root: number;
  /** root 를 정한 방법: 자동 감지 / 미리 분석한 값 / 감지 실패 시 기본값 */
  rootSource: 'detected' | 'preset' | 'fallback';
  pitch: PitchEstimate | null;
}

/**
 * 음량 맞춤 기준(dBFS) — 정리한 샘플에서 가장 큰 0.3초 구간의 RMS. 저글링 죽음 음성(리마스터)의 값이라
 * 기본 음성은 그대로 울리고, 다른 음성은 이 크기에 맞춰 키우거나 줄입니다(유닛 소리를 섞어도 크기가 튀지 않게).
 */
export const LOUDNESS_REF = -13.2;
/** 음량 맞춤으로 바꾸는 최대 폭(dB) */
const LOUDNESS_RANGE = 4;

/** 가장 큰 window 초 구간의 RMS(dBFS) */
export function loudnessOf(channels: Float32Array[], sampleRate: number, window = 0.3): number {
  const len = channels[0]?.length ?? 0;
  const n = Math.max(1, Math.min(len, Math.round(window * sampleRate)));
  let sum = 0;
  let best = 0;
  for (let i = 0; i < len; i++) {
    for (const c of channels) sum += c[i] * c[i];
    if (i >= n) for (const c of channels) sum -= c[i - n] * c[i - n];
    if (i >= n - 1) best = Math.max(best, sum / (n * channels.length));
  }
  return 10 * Math.log10(Math.max(best, 1e-12));
}

export interface Zone {
  center: number;
  buffer: AudioBuffer;
}

function toAudioBuffer(channels: Float32Array[], sampleRate: number): AudioBuffer {
  const buffer = new AudioBuffer({ length: Math.max(1, channels[0].length), numberOfChannels: channels.length, sampleRate });
  channels.forEach((c, i) => buffer.getChannelData(i).set(c));
  return buffer;
}

/**
 * 하나의 원본 샘플로부터 만든 멀티존 샘플 뱅크.
 * 존마다 고품질로 피치를 옮겨 둔 버퍼를 갖고, 연주 시 가장 가까운 존을 골라 미세 조정만 합니다.
 */
export class SampleBank {
  private constructor(
    readonly info: SampleInfo,
    readonly channels: Float32Array[],
    readonly sampleRate: number,
    readonly options: ZoneOptions,
    readonly zones: Zone[],
  ) {
    this.loudness = loudnessOf(channels, sampleRate);
    const db = Math.max(-LOUDNESS_RANGE, Math.min(LOUDNESS_RANGE, LOUDNESS_REF - this.loudness));
    this.levelTrim = Math.pow(10, db / 20);
  }

  /** 정리한 원본 샘플의 음량(dBFS, loudnessOf) */
  readonly loudness: number;
  /** 음량 맞춤 배율 — 모든 음성이 LOUDNESS_REF 크기로 울리도록 보이스 음량에 곱함 */
  readonly levelTrim: number;

  static async build(
    dsp: DspClient,
    info: SampleInfo,
    channels: Float32Array[],
    sampleRate: number,
    options: ZoneOptions,
    onProgress?: (p: number) => void,
  ): Promise<SampleBank> {
    const centers = planZones(info.root, options.timbre);
    const { zones } = await dsp.zones(channels, sampleRate, info.root, options, centers, onProgress);
    const built = zones
      .map((z) => ({ center: z.center, buffer: toAudioBuffer(z.channels, sampleRate) }))
      .sort((a, b) => a.center - b.center);
    return new SampleBank(info, channels, sampleRate, { ...options }, built);
  }

  rebuild(dsp: DspClient, options: ZoneOptions, onProgress?: (p: number) => void): Promise<SampleBank> {
    return SampleBank.build(dsp, this.info, this.channels, this.sampleRate, options, onProgress);
  }

  /** 실수 MIDI 음높이 → (버퍼, playbackRate) */
  pick(note: number): { buffer: AudioBuffer; rate: number } {
    let best = this.zones[0];
    let bestDist = Infinity;
    for (const z of this.zones) {
      const d = Math.abs(note - z.center);
      if (d < bestDist) {
        bestDist = d;
        best = z;
      }
    }
    return { buffer: best.buffer, rate: Math.pow(2, (note - best.center) / 12) };
  }

  /** 해당 음을 끝까지 재생했을 때의 길이(초) */
  noteLength(note: number): number {
    const { buffer, rate } = this.pick(note);
    return buffer.duration / rate;
  }
}
