export interface WritableNote {
  midi: number;
  velocity: number;
  time: number;
  duration: number;
}

function vlq(value: number): number[] {
  let v = Math.max(0, Math.round(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

function textBytes(s: string): number[] {
  return Array.from(new TextEncoder().encode(s));
}

/** 녹음한 연주를 표준 MIDI 파일(포맷 0)로 저장 */
export function writeMidi(notes: WritableNote[], opts: { name?: string; bpm?: number; ppq?: number } = {}): Uint8Array<ArrayBuffer> {
  const ppq = opts.ppq ?? 480;
  const bpm = opts.bpm ?? 120;
  const ticksPerSec = (ppq * bpm) / 60;
  const events: { tick: number; order: number; bytes: number[] }[] = [];
  for (const n of notes) {
    const note = Math.max(0, Math.min(127, Math.round(n.midi)));
    const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
    const on = Math.round(n.time * ticksPerSec);
    const off = Math.max(on + 1, Math.round((n.time + n.duration) * ticksPerSec));
    events.push({ tick: on, order: 1, bytes: [0x90, note, vel] });
    events.push({ tick: off, order: 0, bytes: [0x80, note, 0] });
  }
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const track: number[] = [];
  const name = textBytes(opts.name ?? 'SC-1998');
  track.push(0x00, 0xff, 0x03, ...vlq(name.length), ...name);
  const uspq = Math.round(60e6 / bpm);
  track.push(0x00, 0xff, 0x51, 0x03, (uspq >> 16) & 0xff, (uspq >> 8) & 0xff, uspq & 0xff);
  track.push(0x00, 0xff, 0x58, 0x04, 4, 2, 24, 8);
  track.push(0x00, 0xc0, 0x00); // Acoustic Grand Piano
  let last = 0;
  for (const e of events) {
    for (const b of vlq(e.tick - last)) track.push(b);
    for (const b of e.bytes) track.push(b);
    last = e.tick;
  }
  track.push(0x00, 0xff, 0x2f, 0x00);

  const u32 = (v: number) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
  const header = [...textBytes('MThd'), ...u32(6), 0, 0, 0, 1, (ppq >> 8) & 0xff, ppq & 0xff, ...textBytes('MTrk'), ...u32(track.length)];
  const out = new Uint8Array(header.length + track.length);
  out.set(header, 0);
  out.set(track, header.length);
  return out;
}
