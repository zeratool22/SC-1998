import { Instrument, lowestBend, type NoteControl } from './instrument';
import type { SampleBank } from './sampleBank';
import { roomDecaySeconds, type SoundSettings } from './settings';
import { encodeWav, normalizePeak, type BitDepth } from './wav';

/** 렌더링할 음. MIDI 파일에서 온 음은 음량·피치 벤드·팬·반 페달 정보와 트랙 번호(NoteControl)도 함께 */
export interface RenderNote extends NoteControl {
  midi: number;
  velocity: number;
  time: number;
  duration: number;
}

export interface RenderOptions {
  sampleRate: number;
  bitDepth: BitDepth;
  normalize: boolean;
  onProgress?: (p: number) => void;
  /** 트랙마다 고른 사운드 뱅크(유닛 소리 섞기). 여기 없는 트랙은 bank */
  trackBanks?: ReadonlyMap<number, SampleBank>;
  /** 트랙 음량(배율, 트랙 페이더). 여기 없는 트랙은 1 */
  trackGains?: ReadonlyMap<number, number>;
}

const LEAD = 0.03;
const CHUNK = 4;

/**
 * 음 목록을 OfflineAudioContext 로 렌더링해 WAV 로 만듭니다.
 * 실시간과 같은 Instrument 를 쓰므로 소리가 같고, 실시간 녹음과 달리 끊김·지연이 전혀 없습니다.
 */
export async function renderToWav(
  notes: RenderNote[],
  bank: SampleBank,
  settings: SoundSettings,
  opts: RenderOptions,
): Promise<{ wav: ArrayBuffer; duration: number }> {
  if (!notes.length) throw new Error('렌더링할 음이 없습니다');
  const sorted = [...notes].sort((a, b) => a.time - b.time);
  const trackBanks = opts.trackBanks ?? new Map<number, SampleBank>();
  const bankOf = (n: RenderNote) => (n.track !== undefined ? trackBanks.get(n.track) : undefined) ?? bank;
  let end = 0;
  for (const n of sorted) {
    // 피치 벤드로 내려가면 샘플이 느리게 재생돼 그만큼 길어짐
    const natural = bankOf(n).noteLength(n.midi + settings.transpose) / 2 ** (lowestBend(n) / 1200);
    const held = settings.oneShot ? natural : Math.min(natural, n.duration + (settings.release + (n.releaseExtra ?? 0)) * 1.2);
    end = Math.max(end, n.time + held);
  }
  const tail = roomDecaySeconds(settings.roomSize) + settings.release + 0.3;
  const total = LEAD + end + tail;
  const length = Math.ceil(total * opts.sampleRate);

  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate: opts.sampleRate });
  const inst = new Instrument(ctx, bank, settings, false);
  inst.trackBanks = trackBanks;
  for (const [t, g] of opts.trackGains ?? []) inst.setTrackGain(t, g, true);
  inst.output.connect(ctx.destination);

  let idx = 0;
  const scheduleUntil = (t: number) => {
    while (idx < sorted.length && sorted[idx].time < t) {
      const n = sorted[idx++];
      inst.playNote(n.midi, n.velocity, LEAD + n.time, n.duration, 'render', n);
    }
  };

  // 긴 곡은 suspend 지점마다 조금씩 예약해 메모리를 아끼고 진행률을 보고합니다.
  const canSuspend = typeof (ctx as OfflineAudioContext & { suspend?: unknown }).suspend === 'function';
  if (!canSuspend || total < CHUNK * 2) {
    scheduleUntil(Infinity);
  } else {
    scheduleUntil(CHUNK * 2);
    for (let t = CHUNK; t < total - 0.5; t += CHUNK) {
      const at = t;
      ctx
        .suspend(at)
        .then(() => {
          scheduleUntil(at + CHUNK * 2);
          opts.onProgress?.(at / total);
          return ctx.resume();
        })
        .catch(() => {
          scheduleUntil(Infinity);
        });
    }
  }

  const rendered = await ctx.startRendering();
  opts.onProgress?.(1);
  const channels = [rendered.getChannelData(0).slice(), rendered.getChannelData(1).slice()];
  normalizePeak(channels, -1, opts.normalize);
  return { wav: encodeWav(channels, opts.sampleRate, opts.bitDepth), duration: total };
}
