/**
 * 유닛 음성(보이스) 레지스트리.
 * 새 유닛을 추가할 때는 여기에 항목을 추가하고 available 을 true 로 바꾸면 됩니다.
 * 원본 음성 파일은 tools/extract_sc1_sounds.py 로 public/samples/ 에 꺼냅니다.
 */
export type VoiceId = 'zergling' | 'zealot' | 'marine';

/** 같은 원본 음성의 두 판 */
export type SampleEdition = 'remastered' | 'classic';

/** 유닛 음성 종류: 죽을 때의 단말마 / 명령을 내렸을 때의 대답 / 공격이 맞을 때 나는 소리 / 공격할 때 나는 소리 */
export type SoundKind = 'death' | 'yes' | 'hit' | 'attack';

export interface SoundKindDef {
  /** 짧은 이름 (VOICE 패널의 ▲▼ 버튼 사이·상단 칩) */
  label: string;
  /** 언제 나오는 소리인지 */
  desc: string;
}

export const SOUND_KINDS: Record<SoundKind, SoundKindDef> = {
  death: { label: '죽음', desc: '유닛이 죽을 때 내는 단말마' },
  yes: { label: '명령', desc: '유닛에게 이동·공격을 명령할 때 나오는 대답' },
  hit: { label: '적중', desc: '유닛의 공격이 상대에게 맞을 때 나는 소리' },
  attack: { label: '공격', desc: '유닛이 공격할 때 나는 소리' },
};

export const EDITIONS: Record<SampleEdition, { label: string; title: string }> = {
  remastered: { label: '리마스터', title: '스타크래프트: 리마스터 음원 · 44.1 kHz' },
  classic: { label: '1998', title: '1998년 오리지널 음원 · 22 kHz 특유의 거친 질감' },
};
export const EDITION_ORDER: SampleEdition[] = ['remastered', 'classic'];

export interface BundledSample {
  /** public/ 기준 경로 */
  file: string;
  /**
   * 직접 분석해 정한 기준음(실수 MIDI). 잡음이 많은 음성은 자동 감지가 실패하므로 여기 적어 둡니다.
   * 비워 두면 자동 감지 → defaultRoot 순으로 씁니다.
   */
  root?: number;
}

/** 유닛 음성 한 종류 (예: 저글링 죽음 음성) */
export interface VoiceSound {
  kind: SoundKind;
  /** 앱에 함께 들어 있는 원본 음성 (판별) */
  bundled: Partial<Record<SampleEdition, BundledSample>>;
  /** 원본 게임 데이터 안의 경로 (참고용) */
  originalHint: string;
  /** 음색 윤곽 보존 정도 0..1. 비우면 settings.ts 의 TIMBRE_PRESERVE */
  timbre?: number;
}

export interface VoiceDef {
  id: VoiceId;
  name: string;
  nameKo: string;
  race: 'Zerg' | 'Protoss' | 'Terran';
  raceKo: string;
  available: boolean;
  /** 고를 수 있는 음성 종류. 첫 항목이 기본이며, VOICE 패널의 ▲▼ 버튼이 이 순서로 넘깁니다. */
  sounds: VoiceSound[];
  /** 음높이 감지 실패 시 사용할 기준음 */
  defaultRoot: number;
  /** 원본 샘플이 없을 때 쓸 내장 합성음 */
  synth: string | null;
}

export const VOICES: Record<VoiceId, VoiceDef> = {
  zergling: {
    id: 'zergling',
    name: 'Zergling',
    nameKo: '저글링',
    race: 'Zerg',
    raceKo: '저그',
    available: true,
    sounds: [
      {
        kind: 'death',
        // 앞부분은 음정 없는 비명, 뒤 0.5~0.9초에 F#5 −30¢ 근처의 또렷한 음이 이어짐(두 판 동일).
        // 첫 타격음(F4~F#4)과 맞춰 한 옥타브 아래를 기준음으로 씀.
        bundled: {
          remastered: { file: 'samples/zergling.wav', root: 65.7 },
          classic: { file: 'samples/zergling-1998.wav', root: 65.7 },
        },
        originalHint: 'sound/zerg/zergling/zzedth00.wav',
      },
      {
        kind: 'yes',
        // 처음 0.25초가 가장 큰 비명으로, 540~620 Hz 에 몰린 소리 덩어리의 가운데가 D5 +25¢ 근처이고
        // 파형은 그 절반 주기(D4)로 되풀이됨. 뒤로는 B3 → A3 → C#3 로 내려가는 낮은 으르렁(두 판 동일).
        // 첫 비명에 맞추고 죽음 음성(F#4 근처)과 음역이 비슷하도록 D4 +25¢ 를 기준음으로 씀.
        bundled: {
          remastered: { file: 'samples/zergling-yes.wav', root: 62.25 },
          classic: { file: 'samples/zergling-yes-1998.wav', root: 62.25 },
        },
        originalHint: 'sound/zerg/zergling/zzeyes02.wav',
      },
    ],
    defaultRoot: 72,
    synth: 'zergling',
  },
  zealot: {
    id: 'zealot',
    name: 'Zealot',
    nameKo: '질럿',
    race: 'Protoss',
    raceKo: '프로토스',
    available: true,
    sounds: [
      {
        kind: 'hit',
        // 사이오닉 칼날이 상대에게 맞는 0.6초짜리 타격음. 60~250 Hz 의 '쿵'(가장 강한 봉우리 70.7 Hz, C#2 +38¢)과
        // 2~16 kHz 의 금속성 '칭'(가장 강한 봉우리 4710 Hz, D8 +4¢)으로 이루어짐(두 판 동일).
        // 두 봉우리의 가운데인 D4 −30¢ 를 기준음으로 써서, 어느 건반이든 두 성분이 모두 건반과 같은 음이름(±35¢)에 듦.
        bundled: {
          remastered: { file: 'samples/zealot-hit.wav', root: 61.7 },
          classic: { file: 'samples/zealot-hit-1998.wav', root: 61.7 },
        },
        originalHint: 'sound/protoss/zealot/pzehit00.wav',
        // 음정은 '쿵'이 맡아 보존 정도와 무관하므로, 높은 건반에서도 '칭'이 남도록 포락선을 끝까지 되돌림.
        timbre: 1,
      },
    ],
    defaultRoot: 64,
    synth: null,
  },
  marine: {
    id: 'marine',
    name: 'Marine',
    nameKo: '마린',
    race: 'Terran',
    raceKo: '테란',
    available: true,
    sounds: [
      {
        kind: 'death',
        // 죽음 음성 두 가지 중 들어 보고 고른 거친 쪽. 처음 0.2초의 비명이 349~357 Hz(F4 0~+40¢)로 되풀이되고 F6 배음이 가장 강하며,
        // 뒤로는 1~1.5 kHz 에 몰린 거친 잡음이 이어짐(두 판 동일). 자동 감지는 두 옥타브 위의 E6 를 잡아 직접 적음.
        // 첫 비명에 맞고 에너지가 가장 많이 모이는 음이름인 F4 +25¢ 를 기준음으로 씀(저글링 죽음 음성과 비슷한 음역).
        bundled: {
          remastered: { file: 'samples/marine.wav', root: 65.25 },
          classic: { file: 'samples/marine-1998.wav', root: 65.25 },
        },
        originalHint: 'sound/terran/marine/tmadth00.wav',
      },
      {
        kind: 'attack',
        // 가우스 소총을 쏘는 1.23초 연사로, 79 ms 묶음(세 발)이 되풀이됨. 자동 감지는 실패함. 가장 강한 봉우리는 50.5 Hz 지만
        // 작은 스피커에서 들리지 않으므로, 귀에 가장 잘 들리는 342 Hz(E4 +60¢)의 울림에 맞춰 그 한 옥타브 아래를 기준음으로 씀(두 판 동일).
        bundled: {
          remastered: { file: 'samples/marine-attack.wav', root: 52.6 },
          classic: { file: 'samples/marine-attack-1998.wav', root: 52.6 },
        },
        originalHint: 'sound/bullet/tmafir00.wav',
      },
    ],
    defaultRoot: 65,
    synth: null,
  },
};

export const VOICE_ORDER: VoiceId[] = ['zergling', 'zealot', 'marine'];

/** 유닛의 해당 종류 음성. 그 종류가 없는 유닛이면 기본(첫) 음성을 돌려줍니다. */
export function voiceSound(def: VoiceDef, kind: SoundKind): VoiceSound {
  return def.sounds.find((s) => s.kind === kind) ?? def.sounds[0];
}
