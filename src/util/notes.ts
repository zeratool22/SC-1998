export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

const BLACK_PCS = new Set([1, 3, 6, 8, 10]);

/** 음이름 클래스 (0 = C … 11 = B) */
export const pitchClass = (midi: number): number => ((midi % 12) + 12) % 12;
export const isBlack = (midi: number): boolean => BLACK_PCS.has(pitchClass(midi));
export const noteName = (midi: number): string => `${NOTE_NAMES[pitchClass(midi)]}${Math.floor(midi / 12) - 1}`;
export const midiToFreq = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);
export const freqToMidi = (freq: number): number => 69 + 12 * Math.log2(freq / 440);

/** 실수 MIDI 값을 "C5 −12¢" 형식으로 */
export function formatPitch(midi: number): string {
  const r = Math.round(midi);
  const cents = Math.round((midi - r) * 100);
  return `${noteName(r)} ${cents >= 0 ? '+' : '−'}${Math.abs(cents)}¢`;
}

export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
