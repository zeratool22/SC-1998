import type { NoteControl } from '../audio/instrument';

/** 재생·시각화에 쓰는 곡 모델 (MIDI 파일, 데모, 녹음 테이크 공통). 음량·피치 벤드·팬 등은 NoteControl */
export interface SongNote extends NoteControl {
  midi: number;
  /** 시작 시각(초) */
  time: number;
  /** 길이(초) — 서스테인 페달 반영 */
  duration: number;
  /** 0..1 */
  velocity: number;
  track: number;
  channel: number;
}

export interface SongTrack {
  index: number;
  name: string;
  channel: number;
  program: number;
  isDrum: boolean;
  noteCount: number;
  color: string;
}

export interface Song {
  name: string;
  source: 'file' | 'demo' | 'take';
  duration: number;
  notes: SongNote[];
  tracks: SongTrack[];
  /** 마디 시작 시각(초) */
  bars: number[];
  bpm: number;
  maxNoteDuration: number;
}

/** 트랙 색. 앞의 두 트랙은 화면에서 흰색과 유닛 색으로 바뀝니다(ui/theme.ts trackColor). 나머지는 어느 배경에서나 구분되는 옅은 빛깔 */
export const TRACK_COLORS = ['#FFFFFF', '#FFD682', '#CDBDFF', '#FFB3C4', '#A8EBD5', '#FFE58A', '#A9CBFF', '#E8DDCB'];

const GM_FAMILIES = [
  '피아노',
  '크로매틱 퍼커션',
  '오르간',
  '기타',
  '베이스',
  '현악기',
  '앙상블',
  '금관악기',
  '리드',
  '파이프',
  '신스 리드',
  '신스 패드',
  '신스 FX',
  '민속악기',
  '타악기',
  '효과음',
];

export function instrumentFamily(program: number, isDrum: boolean): string {
  if (isDrum) return '드럼';
  return GM_FAMILIES[Math.floor(Math.max(0, Math.min(127, program)) / 8)];
}

/** 정렬·통계 보정 */
export function finalizeSong(song: Omit<Song, 'maxNoteDuration' | 'duration'> & { duration?: number }): Song {
  song.notes.sort((a, b) => a.time - b.time || a.midi - b.midi);
  let end = 0;
  let maxDur = 0;
  for (const n of song.notes) {
    end = Math.max(end, n.time + n.duration);
    maxDur = Math.max(maxDur, n.duration);
  }
  for (const t of song.tracks) t.noteCount = song.notes.filter((n) => n.track === t.index).length;
  return { ...song, duration: Math.max(song.duration ?? 0, end), maxNoteDuration: maxDur };
}

/** 이진 탐색: time >= t 인 첫 음의 인덱스 */
export function lowerBound(notes: SongNote[], t: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (notes[mid].time < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** 일정한 박자로 마디선 생성 */
export function regularBars(duration: number, bpm: number, beatsPerBar: number): number[] {
  const bar = (60 / bpm) * beatsPerBar;
  const out: number[] = [];
  for (let t = 0; t <= duration + bar; t += bar) out.push(t);
  return out;
}
