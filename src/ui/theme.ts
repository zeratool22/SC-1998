import type { Song, SongNote } from '../midi/song';

/**
 * 성소(Sanctum) 테마 색.
 * 남색 바탕 위에 금빛 테두리와 사이오닉 청록 빛. CSS 변수(main.css :root)와 같은 값을 씁니다.
 */
export const THEME = {
  navy: '#070B1A',
  navy2: '#0A1230',
  gold: '#E2BE6A',
  goldLight: '#F1D592',
  goldDeep: '#B48A35',
  cyan: '#5FD6F2',
  cyanLight: '#A8ECFA',
  ivory: '#F6F1E6',
  rose: '#FF8096',
} as const;

/** 왼손(낮은 음) 금빛, 오른손(높은 음) 청록 */
export const HAND_COLORS = { left: THEME.gold, right: THEME.cyan } as const;

/** 트랙이 하나뿐인 곡은 가운데 도(C4)를 기준으로 양손을 나눠 칠합니다. */
export function isHandSplit(song: Song): boolean {
  return song.tracks.filter((t) => !t.isDrum).length === 1;
}

export function noteColor(song: Song, n: SongNote, handSplit = isHandSplit(song)): string {
  if (handSplit) return n.midi >= 60 ? HAND_COLORS.right : HAND_COLORS.left;
  return song.tracks[n.track]?.color ?? THEME.cyan;
}
