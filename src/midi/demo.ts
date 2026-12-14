import { parseMidi, songFromMidi } from './parser';
import type { Song } from './song';

/**
 * 데모 곡 목록. 곡은 코드에 적지 않고 public/demo/ 에 둔 MIDI 파일을 그대로 불러옵니다.
 * 「데모 곡 재생」은 1번부터 차례로 재생합니다. 출처는 public/demo/README.md 참고.
 */
export interface DemoSong {
  /** 곡 이름 (무대·곡 카드에 표시) */
  title: string;
  /** 짧은 이름 (데모 버튼에 표시) */
  shortTitle: string;
  /** public/ 기준 경로 */
  file: string;
}

export const DEMO_SONGS: readonly DemoSong[] = [
  {
    title: '최종귀축 여동생 플랑도르 S — 검은악보 버전',
    shortTitle: '플랑도르 S (검은악보)',
    file: 'demo/flandre-s-black.mid',
  },
];

const pending = new Map<DemoSong, Promise<Song>>();

/** MIDI 바이트를 데모 곡으로 변환 */
export function demoSongFromMidi(bytes: ArrayBuffer | Uint8Array, demo: DemoSong): Song {
  return { ...songFromMidi(parseMidi(bytes), demo.title), name: demo.title, source: 'demo' };
}

/** 곡이 몇 번째 데모 곡인지 (데모가 아니면 -1) */
export function demoIndexOf(song: Song | null): number {
  if (song?.source !== 'demo') return -1;
  return DEMO_SONGS.findIndex((d) => d.title === song.name);
}

/** 데모 곡을 내려받아 해석합니다. 한 번 읽은 곡은 다시 받지 않습니다. */
export function loadDemoSong(demo: DemoSong = DEMO_SONGS[0]): Promise<Song> {
  let p = pending.get(demo);
  if (!p) {
    p = (async () => {
      const res = await fetch(new URL(demo.file, document.baseURI));
      // 개발 서버는 없는 경로에 index.html 을 돌려주므로 HTML 응답도 "없음"으로 봅니다
      if (!res.ok || res.headers.get('content-type')?.includes('text/html')) {
        throw new Error(`데모 MIDI 파일이 없습니다 (public/${demo.file})`);
      }
      return demoSongFromMidi(await res.arrayBuffer(), demo);
    })();
    pending.set(demo, p);
    p.catch(() => pending.delete(demo));
  }
  return p;
}
