import type { VoiceId } from '../audio/voices';
import type { Song, SongNote, SongTrack } from '../midi/song';

/**
 * 유닛마다 다른 화면 빛깔.
 * 오른손(높은 음)은 늘 흰색, 왼손(낮은 음)과 강조는 유닛 색 하나만 씁니다.
 */
export interface UnitTheme {
  /** 왼손 음표 · 강조색 */
  tint: string;
  /** 울리는 건반의 위 · 아래 색 */
  keyTop: string;
  keyBottom: string;
  /** 패널 바탕 (r g b) */
  panel: string;
}

export const UNIT_THEMES: Record<VoiceId, UnitTheme> = {
  zergling: { tint: '#FFAA78', keyTop: '#FFC49E', keyBottom: '#FF9A62', panel: '42 17 48' },
  zealot: { tint: '#FFD682', keyTop: '#FFE3A6', keyBottom: '#FFC85C', panel: '14 34 54' },
  marine: { tint: '#96D4FF', keyTop: '#BFE4FF', keyBottom: '#79C2FA', panel: '24 35 46' },
};

export const WHITE = '#FFFFFF';

/** 트랙이 하나뿐인 곡은 가운데 도(C4)를 기준으로 양손을 나눠 칠합니다. */
export function isHandSplit(song: Song): boolean {
  return song.tracks.filter((t) => !t.isDrum).length === 1;
}

/** 여러 트랙인 곡: 첫 트랙은 흰색, 둘째는 유닛 색, 나머지는 곡에 적힌 옅은 색 */
export function trackColor(track: SongTrack | undefined, tint: string): string {
  if (!track || track.index === 0) return WHITE;
  return track.index === 1 ? tint : track.color;
}

export function noteColor(song: Song, n: SongNote, tint: string, handSplit = isHandSplit(song)): string {
  if (handSplit) return n.midi >= 60 ? WHITE : tint;
  return trackColor(song.tracks[n.track], tint);
}
