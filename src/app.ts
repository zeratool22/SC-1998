import { DspClient } from './audio/dsp/client';
import { AudioEngine } from './audio/engine';
import { renderToWav, type RenderNote } from './audio/render';
import { SampleBank, type SampleInfo, type SampleSourceKind } from './audio/sampleBank';
import { DEFAULT_SETTINGS, OUTPUT_TRIM, roomDecaySeconds, sanitizeSettings, TIMBRE_PRESERVE, TIME_LOCK, type SoundSettings, type TimeLockMode } from './audio/settings';
import {
  EDITION_ORDER,
  EDITIONS,
  SOUND_KINDS,
  VOICE_ORDER,
  VOICES,
  voiceSound,
  type SampleEdition,
  type SoundKind,
  type VoiceDef,
  type VoiceId,
} from './audio/voices';
import type { BitDepth } from './audio/wav';
import { ComputerKeyboard } from './input/computerKeyboard';
import { MidiDeviceInput } from './input/midiDevice';
import { DEMO_SONGS, demoIndexOf, loadDemoSong, type DemoSong } from './midi/demo';
import { parseMidi, songFromMidi } from './midi/parser';
import { MidiPlayer } from './midi/player';
import { instrumentFamily, type Song } from './midi/song';
import { writeMidi } from './midi/writer';
import { Recorder, songFromTake, type Take } from './recorder';
import { deleteTake, loadPrefs, loadTakes, savePrefs, saveTake } from './storage';
import { rgba } from './ui/color';
import { createFader } from './ui/fader';
import { icons, unitGlyph } from './ui/icons';
import { HAND_COLORS, isHandSplit, noteColor, THEME } from './ui/theme';
import { autoRange, followRange, KEY_RANGES, KeyLayout } from './ui/keyLayout';
import { PianoKeyboard } from './ui/keyboard';
import { Knob } from './ui/knob';
import { LevelMeter } from './ui/meter';
import { downloadBlob, drawWaveform, isModalOpen, onModalChange, openModal, safeFileName, toast } from './ui/overlay';
import { bindRoving, markChosen } from './ui/roving';
import { Visualizer } from './ui/visualizer';
import { clamp, formatPitch, formatTime, noteName } from './util/notes';

interface Prefs {
  sound: SoundSettings;
  range: string;
  kbBase: number;
  kbVelocity: number;
  rackOpen: boolean;
  drawerOpen: boolean;
  voice: VoiceId;
  /** 음성 종류: 죽음 / 명령 (유닛에 없는 종류면 그 유닛의 기본 음성) */
  voiceSound: SoundKind;
  /** 원본 음성 판: 리마스터 / 1998 */
  edition: SampleEdition;
  loop: boolean;
}

interface RawSample {
  channels: Float32Array[];
  name: string;
  source: SampleSourceKind;
  edition?: SampleEdition;
  sound?: SoundKind;
  /** 미리 분석해 둔 기준음 (있으면 자동 감지보다 우선) */
  root?: number;
}

type ProgressFn = (p: number, label: string) => void;

const SPEEDS = [0.25, 0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2];
const SOURCE_LABEL: Record<SampleSourceKind, string> = { synth: '내장 합성음', bundled: '원본 게임 음성' };

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} 요소가 없습니다`);
  return el as T;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const channelsOf = (b: AudioBuffer) => Array.from({ length: b.numberOfChannels }, (_, i) => b.getChannelData(i).slice());

export function bootstrap(): void {
  /* ───────────── 상태 ───────────── */
  const saved = loadPrefs<Partial<Prefs>>({});
  const prefs: Prefs = {
    range: 'auto',
    kbBase: 48,
    kbVelocity: 0.8,
    rackOpen: false,
    drawerOpen: window.innerWidth >= 1280,
    voice: 'zergling',
    voiceSound: 'death',
    edition: 'remastered',
    loop: false,
    ...saved,
    sound: sanitizeSettings(saved.sound),
  };
  // 앱을 열 때는 소리 설정을 항상 닫아 둡니다(예전에 열어 둔 상태가 저장돼 있어도 마찬가지).
  prefs.rackOpen = false;
  if (!VOICES[prefs.voice]?.available) prefs.voice = 'zergling';
  if (!EDITIONS[prefs.edition]) prefs.edition = 'remastered';
  if (!SOUND_KINDS[prefs.voiceSound]) prefs.voiceSound = 'death';
  let saveTimer = 0;
  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => savePrefs(prefs), 250);
  };

  const engine = new AudioEngine(prefs.sound);
  prefs.sound = engine.settings;
  const S = engine.settings;
  const dsp = new DspClient();
  const player = new MidiPlayer(engine);
  player.loop = prefs.loop;
  const recorder = new Recorder(engine);
  let takes: Take[] = [];
  /** 이 브라우저에 저장하지 못한 테이크 (창을 닫으면 사라짐) */
  const unsavedTakes = new Set<string>();
  let voice: VoiceDef = VOICES[prefs.voice];
  /** 지금 고른 유닛·종류의 음성 */
  const currentSound = () => voiceSound(voice, prefs.voiceSound);
  let bank: SampleBank | null = null;
  let bankToken = 0;
  let started = false;
  /** 서스테인 페달: Space 키 · 화면의 SUS 고정 · 전자피아노 페달 중 하나라도 켜져 있으면 울림 유지 */
  let pedalLatched = false;
  let pedalKey = false;
  let pedalDevice = false;
  const applySustain = () => engine.setSustain(pedalKey || pedalDevice || pedalLatched);

  const app = $('app');
  const stage = $('stage');
  const keyboardEl = $('keyboard');
  const drawer = $('drawer');
  const midiInput = $<HTMLInputElement>('midiInput');

  /* ───────────── 아이콘 주입 ───────────── */
  const setIcon = (id: string, html: string) => ($(id).innerHTML = html);
  setIcon('rackToggle', icons.sliders());
  setIcon('libraryToggle', icons.library());
  setIcon('helpBtn', icons.help());
  setIcon('drawerClose', icons.close(16));
  setIcon('auditionBtn', icons.play(13));
  setIcon('demoBtn', `${icons.play(14)}<span>데모 곡 재생</span>`);
  setIcon('openMidiBtn', `${icons.midi(16)}<span>MIDI 파일 열기</span>`);
  setIcon('dropzoneIcon', icons.upload(22));
  setIcon('songExportBtn', `${icons.download(14)}<span>WAV로 내보내기</span>`);
  setIcon('takesEmptyIcon', icons.mic(26));
  setIcon('dropIcon', icons.upload(30));
  setIcon('tpStart', icons.toStart(16));
  setIcon('tpStop', icons.stop(13));
  setIcon('tpLoop', icons.loop(16));
  setIcon('startBtn', `${icons.play(16)}<span>시작하기</span>`);
  for (const id of ['speedDown', 'songTrDown', 'octDown', 'velDown']) setIcon(id, icons.minus(12));
  for (const id of ['speedUp', 'songTrUp', 'octUp', 'velUp']) setIcon(id, icons.plus(12));

  /* ───────────── 상단 바 자동 숨김 ─────────────
   * 마우스를 화면 맨 위 가까이(REVEAL_Y) 가져가면 상단 바가 내려오고, 상단 바 아래로 벗어나면 다시 숨습니다.
   * 숨기는 조건(마우스 화면·소리 설정 닫힘)과 모양은 CSS 가 정합니다. */
  const topbar = document.querySelector<HTMLElement>('.topbar')!;
  const REVEAL_Y = 24;
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType !== 'mouse') return;
      if (e.clientY <= REVEAL_Y) topbar.classList.add('is-revealed');
      else if (e.clientY > topbar.offsetHeight + 12) topbar.classList.remove('is-revealed');
    },
    { passive: true },
  );

  /* ───────────── 건반 · 시각화 ───────────── */
  const layout = new KeyLayout();
  const keyboard = new PianoKeyboard(keyboardEl, layout, {
    onNoteOn: (key, midi, vel) => {
      if (ready()) engine.noteOn(key, midi, vel, 'mouse');
    },
    onNoteOff: (key) => engine.noteOff(key),
  });

  const viz = new Visualizer($<HTMLCanvasElement>('viz'), layout, {
    get song() {
      return player.song;
    },
    time: () => (player.playing ? player.currentTime() - engine.outputLatency * player.speed : player.currentTime()),
    get playing() {
      return player.playing;
    },
    get transpose() {
      return player.transpose;
    },
    get muted() {
      return player.muted;
    },
  });
  viz.onSongKeys = (keys) => keyboard.setSongKeys(keys);
  const meter = new LevelMeter($<HTMLCanvasElement>('meter'));

  const ready = () => started && !!engine.bank;

  const ckb = new ComputerKeyboard({
    noteOn: (key, midi, vel) => {
      app.classList.add('uses-keys'); // 터치 화면에서도 이때부터 건반에 키 글자를 보여 줌
      if (ready()) engine.noteOn(key, midi, vel, 'keyboard');
    },
    noteOff: (key) => engine.noteOff(key),
    sustain: (on) => {
      pedalKey = on;
      applySustain();
    },
    togglePlay: () => togglePlay(),
    panic: () => {
      keyboard.releasePointers();
      device.releaseAll();
      pedalLatched = false;
      pedalKey = false;
      pedalDevice = false;
      $('pedalInd').classList.remove('is-latched');
      $('pedalInd').setAttribute('aria-pressed', 'false');
      engine.panic();
    },
    changed: () => {
      prefs.kbBase = ckb.base;
      prefs.kbVelocity = ckb.velocity;
      persist();
      renderKbInfo();
      applyRange();
      keyboard.setLabels(ckb.labels());
    },
  });
  ckb.base = prefs.kbBase;
  ckb.velocity = prefs.kbVelocity;
  ckb.attach();

  /* ───────────── 입력 막기 ─────────────
   * 시작 화면이 떠 있거나 창이 열려 있는 동안에는 뒤쪽 앱이 마우스·키보드·Tab 에 반응하지 않습니다.
   * (전자피아노 연주는 그대로 울림) */
  const guardInput = () => {
    const blocked = !started || isModalOpen();
    if (blocked) {
      ckb.releaseAll();
      keyboard.releasePointers();
    }
    ckb.enabled = !blocked;
    app.inert = blocked;
  };
  onModalChange(guardInput);
  guardInput();

  // 마우스로 누른 버튼에는 초점을 남기지 않습니다. 그래야 Enter(재생)·Space(페달)가 방금 누른 버튼을 다시 누르지 않습니다.
  // Tab 으로 옮겨 온 버튼은 그대로 두어 키보드만으로도 조작할 수 있습니다.
  document.addEventListener('click', (e) => {
    const b = e.detail > 0 ? (e.target as Element).closest?.<HTMLElement>('button') : null;
    if (b && app.contains(b)) b.blur();
  });
  app.addEventListener('change', (e) => {
    const el = e.target as HTMLElement;
    if (!el.matches(':focus-visible')) el.blur();
  });

  /* ───────────── 전자피아노 (Web MIDI) ─────────────
   * 따로 켜는 버튼 없이, 연결된 전자피아노를 저절로 알아보고 마우스·컴퓨터 키보드와 함께 연주합니다.
   * 「시작하기」를 누를 때 브라우저가 MIDI 장치 사용을 한 번 묻고, 허락하면 그 뒤로 꽂는 장치도 바로 받습니다.
   * 이미 허락한 사이트면 묻지 않고 앱을 열 때부터 듣습니다. 거절하면 다시 묻지 않습니다. */
  let deviceHintShown = false;
  const device = new MidiDeviceInput({
    noteOn: (key, midi, vel) => {
      if (ready()) engine.noteOn(key, midi, vel, 'device');
      else if (!deviceHintShown) {
        deviceHintShown = true;
        toast('「시작하기」를 누르면 전자피아노로 연주할 수 있습니다.');
      }
    },
    noteOff: (key) => engine.noteOff(key),
    sustain: (on) => {
      pedalDevice = on;
      applySustain();
    },
    changed: () => {},
    plugged: (kind, d) => {
      if (kind === 'connected') toast(`${d.name} 연결됨 · 전자피아노로 연주할 수 있습니다`, { kind: 'success' });
      else if (kind === 'disconnected') toast(`${d.name} 연결이 끊겼습니다.`);
      else toast(`${d.name}을(를) 열지 못했습니다. 다른 음악 프로그램이 쓰고 있으면 닫은 뒤 케이블을 다시 꽂아 주세요.`, { kind: 'error', duration: 9000 });
    },
  });

  /** 「시작하기」 뒤에 부름: 아직이면 장치 사용을 요청하고, 이미 연결된 장치를 알림 */
  async function listenDevices(): Promise<void> {
    if (device.status === 'off') await device.enable();
    if (device.status !== 'ready') return;
    const names = device.devices.filter((d) => !d.busy).map((d) => d.name);
    if (names.length) toast(`${names.join(', ')} 연결됨 · 전자피아노로 연주할 수 있습니다`, { kind: 'success' });
  }
  void MidiDeviceInput.permitted().then((ok) => {
    if (ok) void device.enable();
  });

  const liveIds = new Map<string, number>();
  engine.onNote((e) => {
    if (e.source === 'song') return;
    if (e.type === 'on') {
      keyboard.press(e.midi, viz.liveColor(e.midi));
      liveIds.set(e.key, viz.liveOn(e.midi));
      hideEmpty();
    } else {
      keyboard.release(e.midi);
      const id = liveIds.get(e.key);
      if (id !== undefined) viz.liveOff(id);
      liveIds.delete(e.key);
    }
  });
  engine.onPedal((on) => $('pedalInd').classList.toggle('is-on', on));

  /* ───────────── 건반 범위 · 리사이즈 ───────────── */
  const rangeSelect = $<HTMLSelectElement>('rangeSelect');
  rangeSelect.innerHTML =
    `<option value="auto">자동</option>` + KEY_RANGES.map((r) => `<option value="${r.id}">${r.label}</option>`).join('');
  rangeSelect.value = prefs.range;
  let currentRange = '';
  const applyRange = (force = false) => {
    const width = keyboardEl.clientWidth;
    const picked = prefs.range === 'auto' ? autoRange(width) : (KEY_RANGES.find((x) => x.id === prefs.range) ?? KEY_RANGES[0]);
    // 두세 옥타브만 보이는 화면에서는 옥타브를 건반이 있는 곳까지만 옮깁니다
    ckb.minBase = picked.high - picked.low <= 36 ? 24 : 12;
    const r = followRange(picked, ckb.base);
    const id = `${r.low}-${r.high}`;
    if (force || id !== currentRange) {
      currentRange = id;
      layout.setRange(r.low, r.high);
      layout.update(width);
      keyboard.build();
      keyboard.setLabels(ckb.labels());
    } else {
      layout.update(width);
    }
    keyboardEl.classList.toggle('is-dense', layout.whiteW < 21);
    viz.resize();
  };
  rangeSelect.addEventListener('change', () => {
    prefs.range = rangeSelect.value;
    persist();
    applyRange(true);
  });
  const ro = new ResizeObserver(() => {
    applyRange();
    meter.resize();
    drawTimelineMap();
    drawWave();
  });
  ro.observe(keyboardEl);
  ro.observe(stage);

  /* ───────────── 테마 · 보이스 ───────────── */
  function applyTheme(): void {
    $('voiceChipGlyph').innerHTML = unitGlyph[voice.race];
    $('voiceChipName').textContent = voice.name;
    drawWave();
  }

  function renderVoiceCards(): void {
    const wrap = $('voiceCards');
    wrap.innerHTML = '';
    for (const id of VOICE_ORDER) {
      const v = VOICES[id];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `voice-card${v.id === voice.id ? ' is-active' : ''}${v.available ? '' : ' is-locked'}`;
      b.setAttribute('aria-pressed', String(v.id === voice.id));
      b.title = v.available ? `${v.nameKo} 음성` : `${v.nameKo} 음성은 다음 업데이트에서 추가됩니다`;
      b.innerHTML = `
        <span class="vc-medal"><span class="vc-glyph">${unitGlyph[v.race]}</span>${v.available ? '' : `<span class="vc-lock">${icons.lock(10)}</span>`}</span>
        <span class="vc-name">${v.name}</span>
        <span class="vc-ko">${v.available ? `${v.nameKo} · ${v.raceKo}` : `${v.nameKo} · 준비 중`}</span>`;
      b.addEventListener('click', () => {
        if (!v.available) {
          toast(`${v.nameKo}(${v.name}) 음성은 다음 업데이트에서 추가될 예정입니다.`);
          return;
        }
        if (v.id !== voice.id) void switchVoice(v.id);
      });
      wrap.append(b);
    }
  }

  async function switchVoice(id: VoiceId): Promise<void> {
    voice = VOICES[id];
    prefs.voice = id;
    persist();
    applyTheme();
    renderVoiceCards();
    renderSoundKind();
    if (!started) return;
    await reloadVoice('음성을 불러오는 중…');
  }

  /* 음성 종류(죽음 / 명령): VOICE 패널의 ▲▼ 버튼으로 차례로 넘깁니다. 끝에서 넘기면 처음으로 돌아갑니다. */
  $('soundPrev').innerHTML = icons.caretUp(14);
  $('soundNext').innerHTML = icons.caretDown(14);
  function renderSoundKind(): void {
    const list = voice.sounds;
    const cur = currentSound();
    const i = list.indexOf(cur);
    const kind = SOUND_KINDS[cur.kind];
    $('soundKindName').textContent = kind.label;
    $('soundKindPos').textContent = `${i + 1} / ${list.length}`;
    $('soundKindValue').title = `${voice.nameKo} ${kind.label} 음성 — ${kind.desc}`;
    const single = list.length < 2;
    for (const [id, step] of [['soundPrev', -1], ['soundNext', 1]] as const) {
      const b = $<HTMLButtonElement>(id);
      b.disabled = single;
      const next = SOUND_KINDS[list[(i + step + list.length) % list.length].kind];
      b.title = single ? `${voice.nameKo} 음성은 한 가지입니다` : `${next.label} 음성으로 바꾸기`;
    }
    $('soundKind').classList.toggle('is-single', single);
  }
  async function stepSound(step: number): Promise<void> {
    const list = voice.sounds;
    if (list.length < 2) return;
    const next = list[(list.indexOf(currentSound()) + step + list.length) % list.length];
    prefs.voiceSound = next.kind;
    persist();
    renderSoundKind();
    applyTheme();
    await reloadVoice(`${SOUND_KINDS[next.kind].label} 음성 불러오는 중…`);
  }
  $('soundPrev').addEventListener('click', () => void stepSound(-1));
  $('soundNext').addEventListener('click', () => void stepSound(1));

  async function reloadVoice(label: string): Promise<void> {
    if (!started) {
      renderSampleControls();
      return;
    }
    setSampleBusy(label);
    try {
      await loadVoice((_, l) => setSampleBusy(l));
    } catch (err) {
      toast(`음성을 불러오지 못했습니다: ${errMsg(err)}`, { kind: 'error' });
    } finally {
      setSampleBusy(null);
    }
  }

  const drawWave = () => drawWaveform($<HTMLCanvasElement>('waveThumb'), bank?.channels ?? null, THEME.gold, THEME.cyan);

  function setSampleBusy(text: string | null): void {
    $('sampleBusy').classList.toggle('is-on', !!text);
    if (text) $('sampleBusyText').textContent = text;
  }

  function setStatus(state: 'idle' | 'loading' | 'ready' | 'error' | 'render', text: string): void {
    $('statusPill').dataset.state = state;
    $('statusText').textContent = text;
  }
  const readyStatus = () => setStatus('ready', `준비됨 · ${((engine.ctx?.sampleRate ?? 48000) / 1000).toFixed(1)} kHz`);

  function renderSampleInfo(): void {
    if (!bank) return;
    const info = bank.info;
    const src = SOURCE_LABEL[info.source];
    $('voiceChipSrc').textContent = info.source === 'bundled' && info.sound ? `원본 ${SOUND_KINDS[info.sound].label} 음성` : src;
    $('voiceChip').classList.toggle('is-synth', info.source === 'synth');
    const pitch =
      info.rootSource === 'detected' && info.pitch
        ? `${formatPitch(info.root)} <em>${Math.round(info.pitch.confidence * 100)}%</em>`
        : info.rootSource === 'preset'
          ? `${formatPitch(info.root)} <em title="잡음이 많은 음성이라 직접 분석한 값">분석값</em>`
          : `${noteName(Math.round(info.root))} <em>감지 실패</em>`;
    $('sampleMeta').innerHTML = `
      <div class="sm-name" title="${esc(info.fileName)}">${esc(info.fileName)}</div>
      <div class="sm-grid">
        <span>출처</span><b>${src}</b>
        <span>길이</span><b>${info.duration.toFixed(2)}s</b>
        <span>기준음</span><b>${pitch}</b>
      </div>`;
    renderSampleControls();
    drawWave();
  }

  /** 판 선택(리마스터 / 1998) 상태 */
  const editionSeg = $('editionSeg');
  function renderSampleControls(): void {
    const bundled = currentSound().bundled;
    editionSeg.hidden = !EDITION_ORDER.some((e) => bundled[e]);
    editionSeg.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
      const e = b.dataset.value as SampleEdition;
      b.hidden = !bundled[e];
    });
    markChosen(editionSeg, (b) => b.dataset.value === prefs.edition);
  }
  editionSeg.innerHTML = EDITION_ORDER.map(
    (e) => `<button type="button" role="radio" data-value="${e}" title="${esc(EDITIONS[e].title)}">${EDITIONS[e].label}</button>`,
  ).join('');
  bindRoving(editionSeg);
  editionSeg.addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-value]');
    if (!b) return;
    const e = b.dataset.value as SampleEdition;
    if (e === prefs.edition && bank?.info.edition === e) return;
    prefs.edition = e;
    persist();
    void reloadVoice(`${EDITIONS[e].label} 음성 불러오는 중…`);
  });
  renderSampleControls();

  /* ───────────── 샘플 로딩 ───────────── */
  /** 함께 들어 있는 원본 음성. 고른 판이 없으면 다른 판을 씁니다. */
  async function fetchBundled(def: VoiceDef, kind: SoundKind, ctx: AudioContext): Promise<RawSample | null> {
    const sound = voiceSound(def, kind);
    const order = [prefs.edition, ...EDITION_ORDER.filter((e) => e !== prefs.edition)];
    for (const edition of order) {
      const entry = sound.bundled[edition];
      if (!entry) continue;
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}${entry.file}`);
        if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) continue;
        const decoded = await ctx.decodeAudioData(await res.arrayBuffer());
        return {
          channels: channelsOf(decoded),
          name: `${def.nameKo} ${SOUND_KINDS[sound.kind].label} 음성 · ${EDITIONS[edition].label}`,
          source: 'bundled',
          edition,
          sound: sound.kind,
          root: entry.root,
        };
      } catch {
        /* 다음 판 시도 */
      }
    }
    return null;
  }

  async function buildBank(def: VoiceDef, kind: SoundKind, raw: RawSample, progress: ProgressFn): Promise<SampleBank> {
    const sr = engine.ctx!.sampleRate;
    progress(0.2, '음성 분석 중…');
    const prep = await dsp.prepare(raw.channels, sr);
    const info: SampleInfo = {
      voiceId: def.id,
      source: raw.source,
      fileName: raw.name,
      edition: raw.edition,
      sound: raw.sound,
      duration: prep.channels[0].length / sr,
      root: raw.root ?? prep.pitch?.midi ?? def.defaultRoot,
      rootSource: raw.root !== undefined ? 'preset' : prep.pitch ? 'detected' : 'fallback',
      pitch: prep.pitch,
    };
    progress(0.3, '건반별 소리 만드는 중…');
    return SampleBank.build(dsp, info, prep.channels, sr, zoneOptions(def, kind), (p) =>
      progress(0.3 + p * 0.7, `건반별 소리 만드는 중 · ${Math.round(p * 100)}%`),
    );
  }

  /** 존 생성 옵션. 음색 보존 정도는 음성마다 정할 수 있고, 정하지 않았으면 기본값을 씁니다. */
  const zoneOptions = (def: VoiceDef = voice, kind: SoundKind = prefs.voiceSound) => ({
    timeLock: TIME_LOCK[S.timeLock],
    timbre: voiceSound(def, kind).timbre ?? TIMBRE_PRESERVE,
  });

  /**
   * 만들어 둔 사운드 뱅크. 지금 쓰는 뱅크(연주용 하나 + 트랙마다 고른 것)는 모두 두고, 그 밖에는 최근 것 2개까지
   * 보관합니다(뱅크 하나에 약 16 MB). 음성 종류·판을 오가거나 트랙 소리를 바꿀 때 몇 초씩 다시 만들지 않게 합니다.
   * 키는 요청한 유닛·종류·판·피치 방식이라, 고른 판이 없어 다른 판으로 만든 뱅크도 같은 키로 찾습니다.
   */
  const bankCache = new Map<string, SampleBank>();
  const BANK_SPARE = 2;
  const bankKey = (def: VoiceDef, kind: SoundKind) =>
    `${def.id}|${voiceSound(def, kind).kind}|${prefs.edition}|${TIME_LOCK[S.timeLock]}`;
  function rememberBank(key: string, nb: SampleBank): void {
    bankCache.delete(key);
    bankCache.set(key, nb);
    const inUse = new Set<SampleBank>([nb, ...(bank ? [bank] : []), ...trackBanks.values()]);
    let spare = [...bankCache].filter(([, b]) => !inUse.has(b)).length;
    for (const [k, b] of bankCache) {
      if (spare <= BANK_SPARE) break;
      if (inUse.has(b)) continue;
      bankCache.delete(k);
      spare--;
    }
  }

  /** 뱅크 만들기는 한 번에 하나씩 (워커 하나를 나눠 쓰므로) */
  let buildChain: Promise<unknown> = Promise.resolve();
  function queueBuild<T>(job: () => Promise<T>): Promise<T> {
    const run = buildChain.then(job, job);
    buildChain = run.catch(() => {});
    return run;
  }

  /** 유닛·종류의 사운드 뱅크 — 만들어 둔 것이 있으면 그대로, 없으면 원본을 불러와 만듭니다 */
  function getBank(def: VoiceDef, kind: SoundKind, progress: ProgressFn): Promise<SampleBank> {
    const key = bankKey(def, kind);
    const cached = bankCache.get(key);
    if (cached) return Promise.resolve(cached);
    return queueBuild(async () => {
      const again = bankCache.get(key);
      if (again) return again;
      const ctx = engine.ctx!;
      progress(0.04, '음성을 찾는 중…');
      let raw = await fetchBundled(def, kind, ctx);
      if (!raw && def.synth) {
        progress(0.12, '내장 합성음 만드는 중…');
        const r = await dsp.synth(def.synth, ctx.sampleRate);
        raw = { channels: r.channels, name: '내장 합성음 · Synth-ling', source: 'synth' };
      }
      if (!raw) throw new Error(`${def.nameKo} 음성 파일이 없습니다`);
      const nb = await buildBank(def, kind, raw, progress);
      rememberBank(key, nb);
      return nb;
    });
  }

  function installBank(nb: SampleBank): void {
    bank = nb;
    engine.setBank(nb);
    rememberBank(bankKey(voice, prefs.voiceSound), nb);
    renderSampleInfo();
    readyStatus();
    renderTracks();
  }

  async function loadVoice(progress: ProgressFn): Promise<void> {
    const token = ++bankToken;
    const nb = await getBank(voice, prefs.voiceSound, progress);
    if (token === bankToken) installBank(nb);
    syncTrackBanks();
  }

  async function rebuildBank(): Promise<void> {
    if (!bank) return;
    const token = ++bankToken;
    setSampleBusy('건반별 소리 다시 만드는 중…');
    try {
      const nb = await queueBuild(() =>
        bank!.rebuild(dsp, zoneOptions(), (p) => setSampleBusy(`건반별 소리 다시 만드는 중 · ${Math.round(p * 100)}%`)),
      );
      if (token === bankToken) installBank(nb);
    } catch (err) {
      toast(`건반별 소리를 만들지 못했습니다: ${errMsg(err)}`, { kind: 'error' });
    } finally {
      if (token === bankToken) setSampleBusy(null);
    }
    syncTrackBanks();
  }

  /* ───────────── 유닛 소리 섞기 (트랙별 배정) ───────────── */
  /** 트랙에 고를 수 있는 유닛 소리. 값은 '유닛:종류' (예: 'zealot:hit') */
  const MIX_SOUNDS = VOICE_ORDER.filter((id) => VOICES[id].available).flatMap((id) =>
    VOICES[id].sounds.map((s) => ({ value: `${id}:${s.kind}`, def: VOICES[id], kind: s.kind, label: `${VOICES[id].nameKo} ${SOUND_KINDS[s.kind].label}` })),
  );
  const mixSound = (value: string | undefined) => MIX_SOUNDS.find((m) => m.value === value);
  /** 지금 곡의 트랙 번호 → 고른 유닛 소리. 곡을 바꾸면 비웁니다(비운 트랙은 연주용 음성을 씀) */
  const trackSounds = new Map<number, string>();
  /** 트랙 번호 → 그 트랙이 실제로 쓰는 뱅크 (준비된 것만) */
  let trackBanks = new Map<number, SampleBank>();
  /** 아직 만드는 중인 트랙 소리(뱅크 키) */
  const pendingKeys = new Set<string>();
  /** 만들다 실패한 뱅크 키 — 같은 설정에서 다시 시도하지 않음 */
  const failedKeys = new Set<string>();

  /**
   * 트랙 배정을 엔진에 반영합니다. 아직 없는 뱅크는 뒤에서 만들고, 다 되면 다시 반영합니다.
   * 만드는 동안 그 트랙은 연주용 음성으로 울립니다.
   */
  function syncTrackBanks(): void {
    if (!bank) {
      renderTracks();
      return;
    }
    const next = new Map<number, SampleBank>();
    for (const [track, value] of trackSounds) {
      const m = mixSound(value);
      if (!m) continue;
      const key = bankKey(m.def, m.kind);
      const ready = bankCache.get(key);
      if (ready) {
        next.set(track, ready);
        continue;
      }
      if (pendingKeys.has(key) || failedKeys.has(key)) continue;
      pendingKeys.add(key);
      getBank(m.def, m.kind, () => {})
        .catch((err) => {
          failedKeys.add(key);
          toast(`${m.label} 소리를 준비하지 못했습니다: ${errMsg(err)}`, { kind: 'error' });
        })
        .finally(() => {
          pendingKeys.delete(key);
          syncTrackBanks();
        });
    }
    trackBanks = next;
    engine.setTrackBanks(next);
    renderTracks();
  }

  function setTrackSound(track: number, value: string): void {
    if (value) trackSounds.set(track, value);
    else trackSounds.delete(track);
    syncTrackBanks();
  }

  /* 트랙 음량 (트랙 줄의 페이더) — 막대 위치 u 와 배율은 gain = 2u², 가운데보다 조금 오른쪽(u = 1/√2)이 0 dB, 끝이 +6 dB */
  const FADER_HOME = Math.SQRT1_2;
  const faderGain = (u: number) => 2 * u * u;
  const gainFader = (g: number) => Math.sqrt(g / 2);
  const formatGain = (u: number) => {
    if (u <= 0) return '−∞';
    const db = 20 * Math.log10(faderGain(u));
    return Math.abs(db) < 0.05 ? '0 dB' : `${db > 0 ? '+' : '−'}${Math.abs(db).toFixed(1)} dB`;
  };
  /** 지금 곡의 트랙 번호 → 음량 배율. 1 이 아닌 것만 둡니다. 곡을 바꾸면 비웁니다 */
  const trackGains = new Map<number, number>();
  /** 페이더를 끄는 동안에는 트랙 목록을 다시 그리지 않고, 끝난 뒤에 한 번 그림 */
  let faderDragging = false;
  let tracksStale = false;

  function setTrackGain(track: number, gain: number): void {
    if (Math.abs(gain - 1) < 1e-4) trackGains.delete(track);
    else trackGains.set(track, gain);
    engine.setTrackGain(track, gain);
  }

  function clearTrackMix(): void {
    trackSounds.clear();
    trackGains.clear();
    engine.resetTrackGains();
    syncTrackBanks();
  }

  /** 트랙이 실제로 섞어 쓰는 소리가 있는지 (WAV 내보내기 안내용) */
  const mixedSoundCount = () => new Set([...trackSounds.values()].filter((v) => v !== `${voice.id}:${currentSound().kind}`)).size;

  $('auditionBtn').addEventListener('click', () => {
    if (!ready() || !bank) return;
    engine.scheduleNote(bank.info.root - S.transpose, 0.9, engine.now + 0.01, bank.info.duration, 'mouse');
  });

  /* ───────────── 소리 설정 노브 ───────────── */
  const update = (partial: Partial<SoundSettings>) => {
    engine.updateSettings(partial);
    persist();
  };
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const signed = (v: number, unit = '') => `${v > 0 ? '+' : ''}${v}${unit}`;
  const knobs = {
    transpose: new Knob({ label: 'Transpose', title: '전체 음높이(반음)', min: -24, max: 24, step: 1, value: S.transpose, defaultValue: 0, bipolar: true, format: (v) => signed(v, ' st'), onInput: (v) => update({ transpose: v }) }),
    release: new Knob({
      label: 'Release',
      title: '건반을 뗀 뒤 소리가 사라지는 시간',
      min: 0.02,
      max: 3,
      value: S.release,
      defaultValue: DEFAULT_SETTINGS.release,
      map: (u) => 0.02 + 2.98 * u * u,
      unmap: (v) => Math.sqrt(Math.max(0, v - 0.02) / 2.98),
      format: (v) => (v < 1 ? `${Math.round(v * 1000)}ms` : `${v.toFixed(2)}s`),
      onInput: (v) => update({ release: v }),
    }),
    tone: new Knob({ label: 'Tone', title: '소리의 밝기: 어둡게 ↔ 밝게', min: -1, max: 1, value: S.tone, defaultValue: 0, bipolar: true, format: (v) => signed(Math.round(v * 100)), onInput: (v) => update({ tone: v }) }),
    reverb: new Knob({ label: 'Reverb', title: '울림의 양', min: 0, max: 1, value: S.reverb, defaultValue: DEFAULT_SETTINGS.reverb, format: pct, onInput: (v) => update({ reverb: v }) }),
    room: new Knob({ label: 'Room', title: '울림이 이어지는 시간', min: 0, max: 1, value: S.roomSize, defaultValue: DEFAULT_SETTINGS.roomSize, format: (v) => `${roomDecaySeconds(v).toFixed(1)}s`, onInput: (v) => update({ roomSize: v }) }),
    width: new Knob({ label: 'Width', title: '소리가 좌우로 퍼지는 정도 (낮은 음 ← → 높은 음)', min: 0, max: 1, value: S.width, defaultValue: DEFAULT_SETTINGS.width, format: pct, onInput: (v) => update({ width: v }) }),
    volume: new Knob({
      label: 'Volume',
      title: '전체 음량',
      min: 0,
      max: 1,
      value: S.volume,
      defaultValue: DEFAULT_SETTINGS.volume,
      format: (v) => (v < 0.01 ? '−∞' : `${(20 * Math.log10(v * v * 1.25)).toFixed(1)}dB`),
      onInput: (v) => update({ volume: v }),
    }),
  };
  $('knobsDyn').append(knobs.transpose.el, knobs.release.el, knobs.tone.el);
  $('knobsSpace').append(knobs.reverb.el, knobs.room.el, knobs.width.el, knobs.volume.el);

  const bindToggle = (id: string, key: 'oneShot' | 'velocityTone') => {
    const el = $<HTMLInputElement>(id);
    el.checked = S[key];
    el.addEventListener('change', () => update({ [key]: el.checked }));
  };
  bindToggle('oneShotToggle', 'oneShot');
  bindToggle('velToneToggle', 'velocityTone');

  const seg = $('timeLockSeg');
  const SEG_HINT: Record<TimeLockMode, string> = {
    hybrid: '낮은 음은 조금 길게, 높은 음은 조금 짧게 재생합니다',
    natural: '모든 음을 원본과 같은 길이로 재생합니다',
  };
  const renderSeg = () => {
    markChosen(seg, (b) => b.dataset.value === S.timeLock);
    $('timeLockHint').textContent = SEG_HINT[S.timeLock];
  };
  bindRoving(seg);
  seg.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    const mode = b?.dataset.value as TimeLockMode | undefined;
    if (!mode || mode === S.timeLock) return;
    update({ timeLock: mode });
    renderSeg();
    void rebuildBank();
  });

  /* ───────────── 패널 토글 ───────────── */
  /** 가로로 눕힌 휴대폰처럼 낮은 화면 — 소리 설정과 목록이 같은 자리에 겹쳐 뜨므로 하나씩만 엽니다 */
  const lowScreen = window.matchMedia('(max-height: 560px)');
  const applyPanels = () => {
    app.classList.toggle('rack-collapsed', !prefs.rackOpen);
    $('rackToggle').classList.toggle('is-active', prefs.rackOpen);
    for (const id of ['rackToggle', 'voiceChip']) $(id).setAttribute('aria-expanded', String(prefs.rackOpen));
    drawer.classList.toggle('is-open', prefs.drawerOpen);
    $('libraryToggle').classList.toggle('is-active', prefs.drawerOpen);
    $('libraryToggle').setAttribute('aria-expanded', String(prefs.drawerOpen));
  };
  const toggleRack = () => {
    prefs.rackOpen = !prefs.rackOpen;
    if (prefs.rackOpen && lowScreen.matches) prefs.drawerOpen = false;
    persist();
    applyPanels();
  };
  $('rackToggle').addEventListener('click', toggleRack);
  $('voiceChip').addEventListener('click', toggleRack);

  const tabs = drawer.querySelector<HTMLElement>('.tabs')!;
  bindRoving(tabs);
  function openDrawer(tab?: 'midi' | 'takes'): void {
    prefs.drawerOpen = true;
    if (lowScreen.matches) prefs.rackOpen = false;
    persist();
    applyPanels();
    if (tab) selectTab(tab);
  }
  function selectTab(tab: 'midi' | 'takes'): void {
    markChosen(tabs, (t) => t.dataset.tab === tab, 'aria-selected');
    drawer.querySelectorAll<HTMLElement>('.drawer-body').forEach((p) => (p.hidden = p.dataset.pane !== tab));
  }
  $('libraryToggle').addEventListener('click', () => {
    prefs.drawerOpen = !prefs.drawerOpen;
    if (prefs.drawerOpen && lowScreen.matches) prefs.rackOpen = false;
    persist();
    applyPanels();
  });
  $('drawerClose').addEventListener('click', () => {
    prefs.drawerOpen = false;
    persist();
    applyPanels();
  });
  drawer.querySelectorAll<HTMLElement>('.tab').forEach((t) => t.addEventListener('click', () => selectTab(t.dataset.tab as 'midi' | 'takes')));

  /* ───────────── MIDI 재생 ───────────── */
  const hideEmpty = () => $('stageEmpty').classList.add('is-hidden');

  function setSong(song: Song): void {
    // 트랙 번호는 곡마다 다르므로, 곡을 바꾸면 트랙 소리 배정을 비웁니다
    if (song !== player.song) clearTrackMix();
    player.load(song);
    $('stageSong').hidden = false;
    $('stageSongKind').textContent = { file: 'MIDI', demo: 'DEMO', take: 'TAKE' }[song.source];
    $('stageSongName').textContent = song.name;
    hideEmpty();
    renderSongCard();
    drawTimelineMap();
  }

  function closeSong(): void {
    player.unload();
    clearTrackMix();
    $('stageSong').hidden = true;
    renderSongCard();
    drawTimelineMap();
  }

  /** 데모 곡을 불러와 무대에 올립니다. 실패하면 알림만 띄우고 false */
  async function openDemo(demo: DemoSong = DEMO_SONGS[0]): Promise<boolean> {
    try {
      setSong(await loadDemoSong(demo));
      return true;
    } catch (err) {
      toast(`데모 곡을 불러올 수 없습니다: ${errMsg(err)}`, { kind: 'error' });
      return false;
    }
  }

  function playDemo(demo: DemoSong = DEMO_SONGS[0]): void {
    void openDemo(demo).then((ok) => ok && player.play());
  }

  // 데모 곡이 끝나면 다음 데모 곡을 이어서 재생 (반복 재생이 켜져 있으면 플레이어가 같은 곡을 반복)
  player.onEnd = () => {
    const i = demoIndexOf(player.song);
    const next = i >= 0 ? DEMO_SONGS[i + 1] : undefined;
    if (next) playDemo(next);
  };

  function togglePlay(): void {
    if (!started) return;
    if (player.song) player.toggle();
    else playDemo();
  }

  async function importMidi(file: File): Promise<void> {
    try {
      const song = songFromMidi(parseMidi(await file.arrayBuffer()), file.name);
      setSong(song);
      openDrawer('midi');
      const drums = song.tracks.some((t) => t.isDrum);
      toast(`'${song.name}' · ${song.notes.length.toLocaleString()}음${drums ? ' · 드럼 트랙은 음소거됨' : ''}`, {
        kind: 'success',
        action: started ? { label: '재생', onClick: () => player.play() } : undefined,
      });
    } catch (err) {
      toast(`MIDI 파일을 읽을 수 없습니다: ${errMsg(err)}`, { kind: 'error' });
    }
  }

  function renderSongCard(): void {
    const song = player.song;
    $('songCard').hidden = !song;
    $('dropzone').classList.toggle('is-compact', !!song);
    $('trackLabel').hidden = !song;
    renderDemoLinks();
    if (song) {
      const di = demoIndexOf(song);
      $('songKind').textContent =
        di >= 0 && DEMO_SONGS.length > 1
          ? `데모 곡 ${di + 1}/${DEMO_SONGS.length}`
          : { file: 'MIDI 파일', demo: '데모 곡', take: '녹음 테이크' }[song.source];
      $('songTitle').textContent = song.name;
      $('songStats').innerHTML = [
        `<span>${formatTime(song.duration)}</span>`,
        `<span>${song.notes.length.toLocaleString()}음</span>`,
        `<span>${song.tracks.length}트랙</span>`,
        `<span>♩ ${song.bpm}</span>`,
      ].join('');
    }
    renderTracks();
  }

  /** 곡이 없으면 데모 곡 전부, 데모 곡을 여는 중이면 나머지 데모 곡을 보여 줌 */
  function renderDemoLinks(): void {
    const wrap = $('demoLinks');
    const song = player.song;
    const current = demoIndexOf(song);
    wrap.hidden = !!song && current < 0;
    wrap.innerHTML = '';
    DEMO_SONGS.forEach((d, i) => {
      if (i === current) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'demo-link';
      const label = DEMO_SONGS.length > 1 ? `데모 곡 ${i + 1}` : '데모 곡';
      b.innerHTML = `${icons.sparkle(14)}<span>${label} · ${esc(d.shortTitle)}</span>`;
      b.addEventListener('click', () => void openDemo(d));
      wrap.append(b);
    });
  }

  function renderTracks(): void {
    if (faderDragging) {
      tracksStale = true;
      return;
    }
    tracksStale = false;
    const list = $('trackList');
    // 키보드로 조작하던 자리는 목록을 다시 그린 뒤에도 이어 갑니다
    const focused = document.activeElement;
    const part = focused && list.contains(focused) && focused.matches(':focus-visible') ? ['.track-hit', '.track-eye', 'select', '.fader'].find((s) => focused.matches(s)) : undefined;
    const back = part && `[data-track="${focused!.closest<HTMLElement>('.track')?.dataset.track}"] ${part}`;
    list.innerHTML = '';
    const song = player.song;
    if (!song) return;
    const handSplit = isHandSplit(song);
    const mainLabel = `${voice.nameKo} ${SOUND_KINDS[currentSound().kind].label}`;
    for (const t of song.tracks) {
      const muted = player.muted.has(t.index);
      const picked = mixSound(trackSounds.get(t.index));
      const preparing = !!picked && !trackBanks.has(t.index);
      const row = document.createElement('div');
      row.dataset.track = String(t.index);
      row.className = `track${muted ? ' is-muted' : ''}${picked ? ' has-sound' : ''}`;
      const dot = handSplit && !t.isDrum ? `background:linear-gradient(90deg, ${HAND_COLORS.left} 50%, ${HAND_COLORS.right} 50%)` : `background:${t.color}`;
      const muteTitle = muted ? '클릭해서 소리 켜기' : '클릭해서 음소거';
      row.innerHTML = `
        <button type="button" class="track-hit" title="${muteTitle}" aria-pressed="${muted}">
          <span class="track-dot" style="${dot}"></span>
          <span class="track-main"><span class="track-name">${esc(t.name)}</span><span class="track-meta">${instrumentFamily(t.program, t.isDrum)} · ${t.noteCount.toLocaleString()}음${preparing ? ' · <em>소리 준비 중…</em>' : ''}</span></span>
        </button>
        <span class="track-sound">
          <span class="track-sound-glyph">${unitGlyph[(picked?.def ?? voice).race]}</span>
          <select aria-label="${esc(t.name)} 트랙의 유닛 소리" title="이 트랙을 연주할 유닛 소리 · 기본은 지금 고른 음성(${esc(mainLabel)})${handSplit ? ' · 이 곡은 트랙이 하나라 곡 전체에 적용' : ''}">
            <option value="">기본</option>
            ${MIX_SOUNDS.map((m) => `<option value="${m.value}"${picked?.value === m.value ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}
          </select>
        </span>
        <button type="button" class="track-eye" title="${muteTitle}" aria-label="${muteTitle}">${muted ? icons.eyeOff(15) : icons.eye(15)}</button>`;
      for (const b of row.querySelectorAll('button')) b.addEventListener('click', () => player.setMuted(t.index, !muted));
      const select = row.querySelector('select')!;
      select.addEventListener('change', () => setTrackSound(t.index, select.value));
      const fader = createFader({
        value: gainFader(trackGains.get(t.index) ?? 1),
        defaultValue: FADER_HOME,
        format: formatGain,
        onInput: (u) => setTrackGain(t.index, faderGain(u)),
        onDrag: (on) => {
          faderDragging = on;
          if (!on && tracksStale) renderTracks();
        },
        label: `${t.name} 트랙 음량`,
        title: '끌어서 이 트랙의 음량 조절 · Shift를 누른 채 끌면 세밀하게 · 두 번 누르면 0 dB',
      });
      fader.classList.add('track-fader');
      row.append(fader);
      list.append(row);
    }
    if (back) list.querySelector<HTMLElement>(back)?.focus();
  }

  function drawTimelineMap(): void {
    const c = $<HTMLCanvasElement>('timelineMap');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = c.getBoundingClientRect();
    c.width = Math.max(1, Math.round(r.width * dpr));
    c.height = Math.max(1, Math.round(r.height * dpr));
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, r.width, r.height);
    const song = player.song;
    if (!song || !song.notes.length) return;
    let lo = 127;
    let hi = 0;
    for (const n of song.notes) {
      lo = Math.min(lo, n.midi);
      hi = Math.max(hi, n.midi);
    }
    const span = Math.max(12, hi - lo);
    const dur = Math.max(0.001, song.duration);
    const split = isHandSplit(song);
    for (const n of song.notes) {
      if (player.muted.has(n.track)) continue;
      const x = (n.time / dur) * r.width;
      const y = r.height - 4 - ((n.midi - lo) / span) * (r.height - 8);
      g.fillStyle = rgba(noteColor(song, n, split), 0.5);
      g.fillRect(x, y, Math.max(1, (n.duration / dur) * r.width), 1.4);
    }
  }

  const timeline = $('timeline');
  const tpTime = $('tpTime');
  let lastTimeText = '';
  /** 지금 위치를 숫자와 화면 낭독기에 표시 (글자가 바뀔 때만) */
  function showTime(force = false): void {
    const t = clamp(player.currentTime(), 0, player.duration);
    const text = formatTime(t);
    if (!force && text === lastTimeText) return;
    lastTimeText = text;
    tpTime.textContent = text;
    timeline.setAttribute('aria-valuenow', String(Math.round(t)));
    timeline.setAttribute('aria-valuetext', `${text} / ${formatTime(player.duration)}`);
  }

  function renderTransport(): void {
    const play = $('tpPlay');
    play.innerHTML = player.playing ? icons.pause(17) : icons.play(17);
    play.classList.toggle('is-playing', player.playing);
    play.setAttribute('aria-label', player.playing ? '일시정지' : '재생');
    $('tpDur').textContent = formatTime(player.duration);
    $('speedVal').textContent = `${Math.round(player.speed * 100)}%`;
    $('songTrVal').textContent = signed(player.transpose);
    $('tpLoop').classList.toggle('is-on', player.loop);
    $('tpLoop').setAttribute('aria-pressed', String(player.loop));
    timeline.tabIndex = player.song ? 0 : -1;
    timeline.setAttribute('aria-valuemax', String(Math.round(player.duration)));
    showTime(true);
    $('transport').classList.toggle('has-song', !!player.song);
  }

  let lastMuteKey = '';
  player.onChange = () => {
    renderTransport();
    const muteKey = [...player.muted].sort().join(',');
    if (muteKey !== lastMuteKey) {
      lastMuteKey = muteKey;
      renderTracks();
      drawTimelineMap();
    }
  };

  $('tpPlay').addEventListener('click', () => togglePlay());
  $('tpStop').addEventListener('click', () => player.stop());
  $('tpStart').addEventListener('click', () => player.seek(0));
  $('tpLoop').addEventListener('click', () => {
    player.loop = !player.loop;
    prefs.loop = player.loop;
    persist();
    renderTransport();
  });
  const stepSpeed = (dir: number) => {
    let i = SPEEDS.findIndex((s) => Math.abs(s - player.speed) < 1e-6);
    if (i < 0) i = SPEEDS.indexOf(1);
    player.setSpeed(SPEEDS[clamp(i + dir, 0, SPEEDS.length - 1)]);
  };
  $('speedDown').addEventListener('click', () => stepSpeed(-1));
  $('speedUp').addEventListener('click', () => stepSpeed(1));
  const stepSongTr = (d: number) => {
    player.transpose = clamp(player.transpose + d, -24, 24);
    renderTransport();
  };
  $('songTrDown').addEventListener('click', () => stepSongTr(-1));
  $('songTrUp').addEventListener('click', () => stepSongTr(1));

  let scrubbing = false;
  const scrub = (e: PointerEvent) => {
    const r = timeline.getBoundingClientRect();
    player.seek(clamp((e.clientX - r.left) / r.width, 0, 1) * player.duration);
  };
  timeline.addEventListener('pointerdown', (e) => {
    if (!player.song) return;
    scrubbing = true;
    timeline.setPointerCapture(e.pointerId);
    scrub(e);
  });
  timeline.addEventListener('pointermove', (e) => {
    if (scrubbing) scrub(e);
  });
  const endScrub = () => (scrubbing = false);
  timeline.addEventListener('pointerup', endScrub);
  timeline.addEventListener('pointercancel', endScrub);
  // 마우스로 눌렀을 때는 초점을 받지 않아, ← → 가 계속 옥타브를 옮깁니다. Tab 으로 들어오면 ← → 가 재생 위치를 옮깁니다.
  timeline.addEventListener('mousedown', (e) => e.preventDefault());
  timeline.addEventListener('keydown', (e) => {
    if (!player.song) return;
    const t = player.currentTime();
    const to = { ArrowRight: t + 5, ArrowUp: t + 5, ArrowLeft: t - 5, ArrowDown: t - 5, PageUp: t + 30, PageDown: t - 30, Home: 0, End: player.duration }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    player.seek(to);
  });

  /* 컴퓨터 키보드 정보 */
  function renderKbInfo(): void {
    $('octVal').textContent = noteName(ckb.base);
    $('velVal').textContent = String(Math.round(ckb.velocity * 127));
  }
  $('octDown').addEventListener('click', () => ckb.shiftOctave(-1));
  $('octUp').addEventListener('click', () => ckb.shiftOctave(1));
  $('velDown').addEventListener('click', () => ckb.setVelocity(ckb.velocity - 0.05));
  $('velUp').addEventListener('click', () => ckb.setVelocity(ckb.velocity + 0.05));
  $('pedalInd').addEventListener('click', () => {
    pedalLatched = !pedalLatched;
    applySustain();
    $('pedalInd').classList.toggle('is-latched', pedalLatched);
    $('pedalInd').setAttribute('aria-pressed', String(pedalLatched));
  });

  /* MIDI 열기 */
  const openMidiPicker = () => midiInput.click();
  $('dropzone').addEventListener('click', openMidiPicker);
  $('openMidiBtn').addEventListener('click', openMidiPicker);
  midiInput.addEventListener('change', () => {
    const f = midiInput.files?.[0];
    midiInput.value = '';
    if (f) void importMidi(f);
  });
  $('demoBtn').addEventListener('click', () => playDemo());
  $('songCloseBtn').addEventListener('click', closeSong);
  $('songExportBtn').addEventListener('click', () => {
    const song = player.song;
    if (!song) return;
    const notes = song.notes
      .filter((n) => !player.muted.has(n.track) && trackGains.get(n.track) !== 0)
      .map((n) => ({ ...n, midi: n.midi + player.transpose }));
    if (pendingKeys.size && [...trackSounds.keys()].some((t) => !trackBanks.has(t))) {
      toast('트랙에 고른 유닛 소리를 아직 준비하고 있습니다. 잠시 뒤에 다시 눌러 주세요.');
      return;
    }
    const mixed = mixedSoundCount();
    openExport(song.name, notes, `SC-1998_${mixed ? 'Mix' : voice.name}_${song.name}`, { banks: trackBanks, gains: trackGains });
  });

  /* ───────────── 녹음 ───────────── */
  const recBtn = $('recBtn');
  const nextTakeNumber = () => takes.reduce((m, t) => Math.max(m, Number(/(\d+)$/.exec(t.name)?.[1] ?? 0)), 0) + 1;

  function showRecording(on: boolean): void {
    recBtn.classList.toggle('is-recording', on);
    recBtn.setAttribute('aria-pressed', String(on));
    app.classList.toggle('is-recording', on);
    $('recTime').textContent = $('recMiniTime').textContent = '0:00';
  }

  /** 테이크를 브라우저에 저장합니다. 실패하면 목록에 표시해 두고 false */
  async function storeTake(take: Take): Promise<boolean> {
    try {
      await saveTake(take);
      unsavedTakes.delete(take.id);
    } catch {
      unsavedTakes.add(take.id);
    }
    renderTakes();
    return !unsavedTakes.has(take.id);
  }

  async function toggleRecord(): Promise<void> {
    if (!started) {
      toast('먼저 「시작하기」를 눌러 주세요.');
      return;
    }
    if (!recorder.recording) {
      recorder.start();
      showRecording(true);
      toast('녹음 중입니다. 연주를 마치면 녹음 버튼을 다시 누르세요.');
      return;
    }
    const take = recorder.stop(`테이크 ${nextTakeNumber()}`, voice.id);
    showRecording(false);
    if (!take) {
      toast('녹음된 음이 없어 테이크를 만들지 않았습니다.');
      return;
    }
    takes.unshift(take);
    openDrawer('takes');
    const action = { label: 'WAV로 내보내기', onClick: () => exportTakeWav(take) };
    if (await storeTake(take)) {
      toast(`${take.name} 저장 · ${formatTime(take.duration)} · ${take.notes.length.toLocaleString()}음`, { kind: 'success', duration: 5000, action });
    } else {
      toast(`이 브라우저에 녹음을 저장하지 못했습니다. 창을 닫으면 사라지니 WAV나 MIDI로 내보내 주세요.`, { kind: 'error', duration: 12000, action });
    }
  }
  recBtn.addEventListener('click', () => void toggleRecord());
  $('recMini').addEventListener('click', () => void toggleRecord());

  // 녹음 중이거나 저장하지 못한 테이크가 있으면, 창을 닫기 전에 브라우저가 한 번 묻습니다
  window.addEventListener('beforeunload', (e) => {
    if (recorder.recording || unsavedTakes.size) e.preventDefault();
  });

  /** 녹음은 음 정보만 담으므로 지금 고른 음성으로 내보냅니다. 파일 이름에도 그 음성을 적습니다 */
  const exportTakeWav = (t: Take) => openExport(t.name, t.notes, `SC-1998_${voice.name}_${t.name}`);

  function renderTakes(): void {
    const badge = $('takesBadge');
    badge.textContent = String(takes.length);
    badge.hidden = takes.length === 0;
    $('takesEmpty').hidden = takes.length > 0;
    const list = $('takeList');
    list.innerHTML = '';
    for (const t of takes) {
      const row = document.createElement('div');
      const unsaved = unsavedTakes.has(t.id);
      row.className = 'take';
      const when = new Date(t.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
      row.innerHTML = `
        <button class="take-play" type="button" title="재생" aria-label="${esc(t.name)} 재생">${icons.play(13)}</button>
        <div class="take-main">
          <div class="take-name">${esc(t.name)}</div>
          <div class="take-meta">${formatTime(t.duration)} · ${t.notes.length.toLocaleString()}음</div>
          <div class="take-meta">${when}</div>
          ${unsaved ? '<div class="take-warn">저장되지 않음</div>' : ''}
        </div>
        <div class="take-actions">
          <button type="button" class="chip-btn" data-act="wav" title="WAV로 내보내기">WAV</button>
          <button type="button" class="chip-btn" data-act="mid" title="MIDI로 내보내기">MIDI</button>
          <button type="button" class="icon-btn icon-btn-sm" data-act="del" title="삭제" aria-label="${esc(t.name)} 삭제">${icons.trash(14)}</button>
        </div>`;
      row.querySelector('.take-play')!.addEventListener('click', () => {
        if (!started) return;
        setSong(songFromTake(t));
        player.play();
      });
      row.querySelector('[data-act=wav]')!.addEventListener('click', () => exportTakeWav(t));
      row.querySelector('[data-act=mid]')!.addEventListener('click', () => {
        downloadBlob(writeMidi(t.notes, { name: `SC-1998 ${t.name}` }), `${safeFileName(`SC-1998_${t.name}`)}.mid`, 'audio/midi');
        toast(`${t.name}을(를) MIDI로 내보냈습니다.`, { kind: 'success' });
      });
      row.querySelector('[data-act=del]')!.addEventListener('click', () => {
        openModal({
          title: '테이크 삭제',
          body: `<p class="modal-text">'<b>${esc(t.name)}</b>'을(를) 삭제할까요? 삭제하면 되돌릴 수 없습니다.</p>`,
          actions: [
            { label: '취소', kind: 'ghost' },
            {
              label: '삭제',
              kind: 'primary',
              onClick: async () => {
                try {
                  await deleteTake(t.id);
                } catch (err) {
                  // 저장된 적이 없는 테이크는 목록에서만 지우면 됩니다
                  if (!unsavedTakes.has(t.id)) {
                    toast(`${t.name}을(를) 삭제하지 못했습니다: ${errMsg(err)}`, { kind: 'error' });
                    return;
                  }
                }
                unsavedTakes.delete(t.id);
                takes = takes.filter((x) => x.id !== t.id);
                renderTakes();
              },
            },
          ],
        });
      });
      list.append(row);
    }
  }

  /* ───────────── WAV 내보내기 ───────────── */
  /** trackBanks: 곡의 트랙마다 고른 유닛 소리 (곡을 내보낼 때만, 녹음 테이크는 연주용 음성 하나) */
  function openExport(
    title: string,
    notes: RenderNote[],
    baseName: string,
    mix?: { banks: ReadonlyMap<number, SampleBank>; gains: ReadonlyMap<number, number> },
  ): void {
    const b = bank;
    if (!started || !b) {
      toast('소리가 아직 준비되지 않았습니다. 「시작하기」를 눌러 주세요.');
      return;
    }
    const mixedCount = mix?.banks.size ? mixedSoundCount() : 0;
    const voiceText = mixedCount ? `${voice.nameKo} + 트랙별 유닛 소리 ${mixedCount}종` : `${voice.nameKo} · ${SOURCE_LABEL[b.info.source]}`;
    const gainText = mix?.gains.size ? ` · 트랙 음량 ${mix.gains.size}개 조절` : '';
    if (!notes.length) {
      toast('내보낼 음이 없습니다. 트랙이 모두 음소거되었는지 확인하세요.');
      return;
    }
    let depth: BitDepth = 16;
    const dur = notes.reduce((m, n) => Math.max(m, n.time + n.duration), 0);
    const body = document.createElement('div');
    body.className = 'export';
    body.innerHTML = `
      <div class="export-summary">
        <span>대상</span><b>${esc(title)}</b>
        <span>길이</span><b>약 ${formatTime(dur + 1.5)}</b>
        <span>음</span><b>${notes.length.toLocaleString()}개</b>
        <span>음성</span><b>${voiceText}${gainText}</b>
        <span>형식</span><b>WAV · ${(b.sampleRate / 1000).toFixed(1)} kHz · 스테레오</b>
      </div>
      <div class="field">
        <div class="field-label">음질</div>
        <div class="segmented" data-role="depth" role="radiogroup" aria-label="음질">
          <button type="button" role="radio" data-value="16">16비트 · 일반</button>
          <button type="button" role="radio" data-value="24">24비트 · 편집용</button>
        </div>
      </div>
      <label class="check"><input type="checkbox" data-role="norm" checked /><span>음량을 알맞게 키우기 (최대 −1 dB)</span></label>
      <p class="export-note">지금의 음성과 소리 설정을 그대로 담습니다. 재생할 때와 같은 소리를 끊김 없이 저장합니다.</p>
      <div class="export-progress" hidden><div class="progress"><span></span></div><div class="export-status">내보낼 준비 중…</div></div>`;
    const depthSeg = body.querySelector<HTMLElement>('[data-role=depth]')!;
    depthSeg.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!btn) return;
      depth = Number(btn.dataset.value) as BitDepth;
      markChosen(depthSeg, (x) => x === btn);
    });
    bindRoving(depthSeg);
    markChosen(depthSeg, (x) => x.dataset.value === '16');
    const modal = openModal({
      title: 'WAV 내보내기',
      body,
      actions: [
        { label: '취소', kind: 'ghost' },
        {
          label: '내보내기',
          kind: 'primary',
          onClick: async () => {
            const normalize = body.querySelector<HTMLInputElement>('[data-role=norm]')!.checked;
            const prog = body.querySelector<HTMLElement>('.export-progress')!;
            const bar = prog.querySelector<HTMLElement>('.progress span')!;
            const status = prog.querySelector<HTMLElement>('.export-status')!;
            prog.hidden = false;
            modal.setBusy(true);
            setStatus('render', '내보내는 중');
            try {
              const { wav } = await renderToWav(notes, b, { ...engine.settings }, {
                sampleRate: b.sampleRate,
                bitDepth: depth,
                normalize,
                trackBanks: mix?.banks,
                trackGains: mix ? new Map(mix.gains) : undefined,
                onProgress: (p) => {
                  bar.style.width = `${Math.round(p * 100)}%`;
                  status.textContent = `내보내는 중 · ${Math.round(p * 100)}%`;
                },
              });
              downloadBlob(wav, `${safeFileName(baseName)}.wav`, 'audio/wav');
              toast(`WAV로 내보냈습니다 · ${(wav.byteLength / 1048576).toFixed(1)} MB`, { kind: 'success' });
            } catch (err) {
              toast(`내보내지 못했습니다: ${errMsg(err)}`, { kind: 'error' });
              prog.hidden = true;
              return false; // 창을 열어 두어 다시 시도할 수 있게
            } finally {
              modal.setBusy(false);
              readyStatus();
            }
          },
        },
      ],
    });
  }

  /* ───────────── 도움말 ───────────── */
  function openHelp(): void {
    openModal({
      title: 'SC-1998 사용법',
      wide: true,
      body: `
        <div class="help-grid">
          <section>
            <h3>${icons.keyboard(16)} 연주</h3>
            <ul>
              <li><b>마우스·터치</b> — 건반 아래쪽을 누를수록 세게 울립니다. 누른 채 옆으로 끌면 이어서 연주됩니다</li>
              <li><b>컴퓨터 키보드</b> — <kbd>Z</kbd>~<kbd>/</kbd> 낮은 음, <kbd>Q</kbd>~<kbd>]</kbd> 높은 음</li>
              <li><kbd>←</kbd> <kbd>→</kbd> 옥타브 · <kbd>↑</kbd> <kbd>↓</kbd> 세기</li>
              <li><kbd>Space</kbd> 누르는 동안 소리 유지 · 화면의 <b>SUS</b>를 누르면 고정</li>
              <li><kbd>Esc</kbd> 모든 소리 끄기</li>
              <li><b>전자피아노</b> — USB로 연결하면 저절로 알아봅니다. 처음 한 번 MIDI 장치 사용을 허용해 주세요 (Chrome·Edge)</li>
            </ul>
          </section>
          <section>
            <h3>${icons.midi(16)} 곡 재생</h3>
            <ul>
              <li><b>MIDI 파일</b>(.mid)을 화면에 끌어다 놓으면 열립니다</li>
              <li><kbd>Enter</kbd> 재생 / 일시정지 · 재생 막대를 누르거나 끌어서 위치 이동</li>
              <li><b>트랙 이름</b>을 누르면 그 트랙을 끄고 켭니다. 드럼은 처음에 꺼져 있습니다</li>
              <li><b>트랙마다 유닛 소리</b>를 따로 골라 섞을 수 있습니다</li>
              <li><b>음량 막대</b>를 끌어 트랙의 크기를 맞춥니다. 두 번 누르면 원래 크기로 돌아갑니다</li>
            </ul>
          </section>
          <section>
            <h3>${icons.mic(16)} 녹음</h3>
            <ul>
              <li><b>REC</b>를 누르고 연주한 뒤 다시 누르면 저장됩니다. 재생 중인 곡도 함께 녹음됩니다</li>
              <li>소리 파일 <b>WAV</b>나 악보 형식 <b>MIDI</b>로 내보낼 수 있습니다</li>
              <li>녹음한 뒤에 유닛 음성이나 소리 설정을 바꿔도, 바꾼 소리로 다시 듣고 내보낼 수 있습니다</li>
            </ul>
          </section>
          <section>
            <h3>${icons.sliders(16)} 소리 설정</h3>
            <ul>
              <li><b>VOICE</b> — 유닛을 고르고 <b>▲ ▼</b>로 음성 종류를 바꿉니다: 죽음 · 명령 · 적중</li>
              <li><b>PITCH</b> — Hybrid는 음높이에 따라 길이가 조금씩 달라지고, Natural은 원본 길이를 지킵니다</li>
              <li><b>SAMPLE</b> — 리마스터는 깨끗한 음질, 1998은 원작의 거친 음질입니다</li>
              <li><b>노브</b> — 위아래로 끌어 조절하고, 두 번 누르면 기본값으로 돌아갑니다</li>
            </ul>
          </section>
        </div>
        <p class="legal">수익을 목적으로 하지 않는 비공식 팬 프로젝트입니다. StarCraft와 게임 음성의 권리는 Blizzard Entertainment에 있으며, 권리자의 요청에 의해 비공개 처리될 수 있습니다.</p>`,
    });
  }
  $('helpBtn').addEventListener('click', openHelp);

  /* ───────────── 드래그 & 드롭 ───────────── */
  const overlay = $('dropOverlay');
  let dragDepth = 0;
  const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    if (!isModalOpen()) overlay.classList.add('is-on');
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) overlay.classList.remove('is-on');
  });
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    overlay.classList.remove('is-on');
    const f = e.dataTransfer!.files[0];
    if (!f || isModalOpen()) return;
    if (/\.(mid|midi|kar|rmi)$/i.test(f.name) || f.type.includes('midi')) void importMidi(f);
    else toast('지원하지 않는 파일입니다. .mid 파일을 놓아 주세요.', { kind: 'error' });
  });

  /* ───────────── 시작 화면 ───────────── */
  const startBtn = $<HTMLButtonElement>('startBtn');
  // 「시작하기」 버튼 소리: 스타크래프트 메뉴의 배틀넷 화면 버튼 소리(리마스터). 페이지를 열 때 미리 받아 둡니다.
  // 오디오 엔진을 켜기 전에 울려야 하므로 Web Audio 대신 <audio> 로 재생하고, 파일이 없으면 조용히 넘어갑니다.
  const startClick = new Audio(`${import.meta.env.BASE_URL}samples/menu-click.wav`);
  startClick.preload = 'auto';
  startClick.volume = OUTPUT_TRIM;
  startBtn.addEventListener('click', async () => {
    startClick.play().catch(() => {});
    startBtn.disabled = true;
    $('splashProgress').hidden = false;
    const bar = $('splashBar');
    const status = $('splashStatus');
    const progress: ProgressFn = (p, label) => {
      bar.style.width = `${Math.round(p * 100)}%`;
      status.textContent = label;
    };
    try {
      progress(0.02, '오디오 시작 중…');
      await engine.start();
      meter.setAnalysers(engine.analysers);
      setStatus('loading', '소리 준비 중');
      await loadVoice(progress);
      started = true;
      guardInput();
      // 상단 바가 있다는 것을 알 수 있게 잠깐 보여 준 뒤 숨깁니다
      topbar.classList.add('is-intro');
      setTimeout(() => topbar.classList.remove('is-intro'), 3200);
      progress(1, '준비 완료');
      void listenDevices();
      const splash = $('splash');
      splash.classList.add('is-leaving');
      setTimeout(() => splash.remove(), 700);
      if (bank?.info.source === 'synth') {
        setTimeout(
          () =>
            toast('원본 음성 파일을 찾지 못해 내장 합성음으로 연주합니다.', { kind: 'error', duration: 8000 }),
          900,
        );
      }
    } catch (err) {
      progress(0, `시작하지 못했습니다: ${errMsg(err)}`);
      setStatus('error', '오류');
      startBtn.disabled = false;
    }
  });

  /* ───────────── 렌더 루프 ───────────── */
  const fill = $('timelineFill');
  const thumb = $('timelineThumb');
  const recTime = $('recTime');
  const recMiniTime = $('recMiniTime');
  const loop = (ts: number) => {
    requestAnimationFrame(loop);
    viz.render(ts);
    meter.draw(ts / 1000);
    const dur = player.duration;
    const t = clamp(player.currentTime(), 0, dur);
    showTime();
    const u = dur > 0 ? t / dur : 0;
    fill.style.transform = `scaleX(${u})`;
    thumb.style.left = `${u * 100}%`;
    if (recorder.recording) recTime.textContent = recMiniTime.textContent = formatTime(recorder.elapsed);
  };

  /* ───────────── 초기 렌더 ───────────── */
  applyTheme();
  renderVoiceCards();
  renderSoundKind();
  renderSeg();
  renderKbInfo();
  renderTransport();
  renderSongCard();
  renderTakes();
  selectTab('midi');
  applyPanels();
  applyRange(true);
  setStatus('idle', '오디오 대기');
  loadTakes().then(
    (list) => {
      takes = [...takes, ...list];
      renderTakes();
    },
    (err) => toast(`저장된 녹음을 불러오지 못했습니다: ${errMsg(err)}`, { kind: 'error' }),
  );
  requestAnimationFrame(loop);
  startBtn.focus();

  // 개발 모드 전용 디버그 핸들 (프로덕션 빌드에서는 제거됨)
  if (import.meta.env.DEV) {
    Object.assign(window, {
      __sc1998: { engine, player, recorder, renderToWav, loadDemoSong, DEMO_SONGS, getBank: () => bank },
    });
  }
}
