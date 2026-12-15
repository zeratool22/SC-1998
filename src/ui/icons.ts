/** 인라인 SVG 아이콘 (stroke 기반, currentColor) */
const svg = (body: string, size = 18, extra = '') =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;

export const icons = {
  caretUp: (s = 18) => svg('<path d="M12 7.5l6.5 8h-13z" fill="currentColor" stroke="none"/>', s),
  caretDown: (s = 18) => svg('<path d="M12 16.5l-6.5-8h13z" fill="currentColor" stroke="none"/>', s),
  play: (s = 18) => svg('<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="none"/>', s),
  pause: (s = 18) => svg('<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>', s),
  stop: (s = 18) => svg('<rect x="5.5" y="5.5" width="13" height="13" rx="2" fill="currentColor" stroke="none"/>', s),
  toStart: (s = 18) => svg('<path d="M6 5v14"/><path d="M19 5.5v13L9 12z" fill="currentColor" stroke="none"/>', s),
  loop: (s = 18) => svg('<path d="M17 2.5l3 3-3 3"/><path d="M4 11.5v-1a5 5 0 0 1 5-5h11"/><path d="M7 21.5l-3-3 3-3"/><path d="M20 12.5v1a5 5 0 0 1-5 5H4"/>', s),
  sliders: (s = 18) => svg('<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>', s),
  library: (s = 18) => svg('<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>', s),
  help: (s = 18) => svg('<circle cx="12" cy="12" r="9.5"/><path d="M9.5 9.2a2.6 2.6 0 0 1 5 1c0 1.8-2.5 2.2-2.5 3.8"/><circle cx="12" cy="17.2" r=".6" fill="currentColor"/>', s),
  upload: (s = 18) => svg('<path d="M12 15V3.5"/><path d="M7 8.5l5-5 5 5"/><path d="M20 15.5v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3"/>', s),
  download: (s = 18) => svg('<path d="M12 3.5V15"/><path d="M7 10l5 5 5-5"/><path d="M20 15.5v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-3"/>', s),
  trash: (s = 18) => svg('<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M9 7V4.5h6V7"/>', s),
  close: (s = 18) => svg('<path d="M6 6l12 12M18 6L6 18"/>', s),
  wave: (s = 18) => svg('<path d="M2 12h2l2-6 3 12 3-15 3 18 3-12 2 6 2-3h0"/>', s),
  midi: (s = 18) => svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v8M12 5v8M16 5v8"/>', s),
  mic: (s = 18) => svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0"/><path d="M12 17.5V21"/>', s),
  eye: (s = 16) => svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', s),
  eyeOff: (s = 16) => svg('<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>', s),
  sparkle: (s = 18) => svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z"/>', s),
  keyboard: (s = 18) => svg('<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>', s),
  pedal: (s = 16) => svg('<path d="M6 20h12"/><path d="M8 20l2-9h4l2 9"/><path d="M12 11V4"/>', s),
  plus: (s = 14) => svg('<path d="M12 5v14M5 12h14"/>', s),
  minus: (s = 14) => svg('<path d="M5 12h14"/>', s),
  lock: (s = 14) => svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', s),
  reset: (s = 14) => svg('<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>', s),
};

/** 유닛 종족 상징 (독자 디자인의 추상 문양) */
export const unitGlyph = {
  Zerg: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M13 40C15 27 21 15 33 7" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/><path d="M21 42c2-11 8-21 18-28" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/><path d="M8 33c1-9 5-17 12-23" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" opacity=".7"/></svg>`,
  Protoss: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M24 4l12 20-12 20-12-20z" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/><path d="M24 4v40M12 24h24" stroke="currentColor" stroke-width="1.6" opacity=".6"/></svg>`,
  Terran: `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M24 4l17 9.5v21L24 44 7 34.5v-21z" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"/><path d="M15 21l9 7 9-7" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};
