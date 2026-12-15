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
  ) {}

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
