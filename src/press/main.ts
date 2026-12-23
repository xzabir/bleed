// The press room: controls on the left, a wet sheet on the right.
//
// This file owns the interaction only. Artwork comes from poster.ts (or
// the reader's own upload), printing from BleedRenderer, starting points
// from PRESETS, and files out through the exporters. The dials are
// handed to the renderer as canonical PressParams — registration 0..1,
// halftone 'am' | 'fm', screenFrequency in lines per inch, inkBleed,
// absorption, fibre, rollerBanding, starvation, paper, per-plate inks —
// the same shape createPress returns and preset JSON writes down, so
// what the sliders say is exactly what prints and what exports.

import {
  BleedRenderer,
  PRESETS,
  PRESET_NAMES,
  downloadBlob,
  downloadText,
  exportPresetJSON,
  pressBackend,
} from '../index';
import type {
  HalftoneMode,
  InkStrengths,
  PaperColor,
  PresetName,
  PressParams,
} from '../index';
import { CpuPress } from './cpu-press';
import { DEFAULT_COPY, drawPoster, drawUploadedArtwork } from './poster';

// --------------------------------------------------------------------- types

type ControlKey =
  | 'registration'
  | 'bleed'
  | 'absorption'
  | 'fibre'
  | 'banding'
  | 'starvation'
  | 'screen';

interface PressState {
  registration: number; // 0..1 plate drift
  bleed: number; //        0..1 sideways wicking (inkBleed)
  absorption: number; //   0..1 dot gain / sinking in
  fibre: number; //        0..1 paper grain
  banding: number; //      0..1 roller pressure stripes (rollerBanding)
  starvation: number; //   0..1 ink running thin
  screen: number; //       halftone ruling, lines per inch (screenFrequency)
  screening: HalftoneMode;
  seed: number;
}

interface Preset {
  id: PresetName;
  name: string;
  note: string;
  dots: string[];
  state: Omit<PressState, 'seed'>;
  paper: PaperColor;
  inks: InkStrengths;
}

// ------------------------------------------------------- the four presses
// Dial settings come from PRESETS; the rail adds its own nameplates.

const PRESS_NOTES: Record<PresetName, { name: string; note: string; dots: string[] }> =
  {
    riso: {
      name: 'Risograph',
      note: 'Two drums, fluorescent ink, register by optimism.',
      dots: ['#ff48b0', '#0078bf', '#ffe800', '#191410'],
    },
    offset: {
      name: 'Offset',
      note: 'The well-kept press. Fine screen, plates behaving.',
      dots: ['#00a3d9', '#e6007e', '#ffd900', '#191410'],
    },
    newsprint: {
      name: 'Newsprint',
      note: 'Thirsty stock, coarse dots, ink everywhere it can reach.',
      dots: ['#3d7ea6', '#b03a6b', '#d9b23a', '#2b2620'],
    },
    photocopier: {
      name: 'Photocopier',
      note: 'A copy of a copy. Grain, streaks, toner running low.',
      dots: ['#8d877b', '#5c5546', '#c9c2ae', '#191410'],
    },
  };

const presets: Preset[] = PRESET_NAMES.map((id) => {
  const params = PRESETS[id];
  return {
    id,
    ...PRESS_NOTES[id],
    paper: [...params.paper] as PaperColor,
    inks: { ...params.inks },
    state: {
      registration: params.registration,
      bleed: params.inkBleed,
      absorption: params.absorption,
      fibre: params.fibre,
      banding: params.rollerBanding,
      starvation: params.starvation,
      screen: params.screenFrequency,
      screening: params.halftone,
    },
  };
});

// ------------------------------------------------------------------- the page

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id}`);
  return node as T;
}

const sheetEl = el<HTMLDivElement>('sheet');
const fallbackEl = el<HTMLDivElement>('fallback');
const captionEl = el<HTMLParagraphElement>('caption');
const statusEl = el<HTMLParagraphElement>('status');
const headlineEl = el<HTMLTextAreaElement>('headline');
const bodyEl = el<HTMLTextAreaElement>('body-copy');
const railEl = el<HTMLDivElement>('preset-rail');
const seedEl = el<HTMLInputElement>('seed');
const uploadEl = el<HTMLInputElement>('upload');
const dropzoneEl = el<HTMLLabelElement>('dropzone');
const specimenBtn = el<HTMLButtonElement>('use-specimen');
const artworkNameEl = el<HTMLSpanElement>('artwork-name');
const printBtn = el<HTMLButtonElement>('print-another');
const pngBtn = el<HTMLButtonElement>('download-png');
const jsonBtn = el<HTMLButtonElement>('download-json');
const impressionNoEl = el<HTMLSpanElement>('impression-no');
const impressionPressEl = el<HTMLSpanElement>('impression-press');
const screeningNoteEl = el<HTMLParagraphElement>('screening-note');
const amBtn = el<HTMLButtonElement>('screen-am');
const fmBtn = el<HTMLButtonElement>('screen-fm');

let activePreset: Preset =
  presets.find((preset) => preset.id === 'offset') ?? (presets[0] as Preset);
let state: PressState = { ...activePreset.state, seed: 7 };
let customised = false;
let impression = 1;
let usingUpload = false;

const artwork = document.createElement('canvas');
drawPoster(artwork, {
  headline: headlineEl.value,
  body: bodyEl.value,
  kicker: DEFAULT_COPY.kicker,
  edition: DEFAULT_COPY.edition,
});

/**
 * The setup in canonical press terms — the exact PressParams the
 * renderer prints from and preset JSON exports. Paper and per-plate
 * inks ride along from the active machine; the sliders own the rest.
 */
function pressParams(): PressParams {
  return {
    seed: state.seed,
    registration: state.registration,
    halftone: state.screening,
    screenFrequency: state.screen,
    inkBleed: state.bleed,
    absorption: state.absorption,
    fibre: state.fibre,
    rollerBanding: state.banding,
    starvation: state.starvation,
    paper: [...activePreset.paper] as PaperColor,
    inks: { ...activePreset.inks },
  };
}

// WebGL2 if the browser will lend it; otherwise the CPU press prints
// the same model on a 2D canvas, slower and a touch softer. Either
// way the dials turn and ink lands.
const press: BleedRenderer | null = (() => {
  try {
    return new BleedRenderer(el<HTMLCanvasElement>('press-canvas'), pressParams());
  } catch {
    return null;
  }
})();
const backend = pressBackend(press !== null);
const cpuPress =
  backend === 'cpu' ? new CpuPress(el<HTMLCanvasElement>('cpu-canvas')) : null;
if (cpuPress) {
  el<HTMLCanvasElement>('press-canvas').hidden = true;
  el<HTMLCanvasElement>('cpu-canvas').hidden = false;
  fallbackEl.hidden = false;
}

function say(message: string): void {
  statusEl.textContent = message;
}

function fitSheet(): void {
  const aspect = artwork.width / artwork.height;
  sheetEl.style.setProperty('--sheet-aspect', `${artwork.width} / ${artwork.height}`);
  // Keep tall artwork on the bench and wide artwork off the floor.
  const frameWidth = Math.min(sheetEl.parentElement?.clientWidth ?? 640, 640) - 52;
  const maxHeight = Math.min(window.innerHeight * 0.78, 800);
  const width = Math.max(240, Math.min(frameWidth, maxHeight * aspect));
  sheetEl.style.width = `${width}px`;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  press?.resize(Math.round(width * dpr), Math.round((width / aspect) * dpr));
}

let renderQueued = false;
let cpuTimer: number | undefined;
function render(): void {
  if (cpuPress) {
    // The CPU press takes a breath between pulls: let the dial settle,
    // then print. A newer pull supersedes one still coming off.
    window.clearTimeout(cpuTimer);
    cpuTimer = window.setTimeout(
      () => void cpuPress.render(artwork, pressParams()),
      220,
    );
    return;
  }
  if (!press || renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    press.render(pressParams());
  });
}

function printNow(): void {
  if (cpuPress) {
    window.clearTimeout(cpuTimer);
    void cpuPress.render(artwork, pressParams());
    return;
  }
  press?.render(pressParams());
}

function refreshArtwork(): void {
  press?.setArtwork(artwork);
  fitSheet();
  printNow();
}

// ------------------------------------------------------------------ controls

const CONTROL_KEYS: ControlKey[] = [
  'registration',
  'bleed',
  'absorption',
  'fibre',
  'banding',
  'starvation',
  'screen',
];

const sliders = new Map<ControlKey, HTMLInputElement>();
const outputs = new Map<ControlKey, HTMLOutputElement>();
for (const key of CONTROL_KEYS) {
  sliders.set(key, el<HTMLInputElement>(`slider-${key}`));
  outputs.set(key, el<HTMLOutputElement>(`out-${key}`));
}

function formatControl(key: ControlKey, value: number): string {
  return key === 'screen' ? `${Math.round(value)} lpi` : `${Math.round(value * 100)}%`;
}

function syncSlider(key: ControlKey): void {
  const slider = sliders.get(key);
  const output = outputs.get(key);
  if (!slider || !output) return;
  const value = state[key];
  slider.value =
    key === 'screen' ? String(Math.round(value)) : String(Math.round(value * 100));
  const min = Number(slider.min);
  const max = Number(slider.max);
  const fill = ((Number(slider.value) - min) / (max - min)) * 100;
  slider.style.setProperty('--fill', `${fill}%`);
  output.textContent = formatControl(key, value);
}

function syncAllSliders(): void {
  for (const key of CONTROL_KEYS) syncSlider(key);
}

const SCREENING_NOTES: Record<HalftoneMode, string> = {
  am:
    'Clustered dots at the old press angles — 15°, 75°, 0°, 45°. ' +
    'Rosettes where the screens agree, moiré where they don’t.',
  fm:
    'Stochastic grain instead of dots: no angles, no rosette, no moiré — ' +
    'just ink scattered where the tone asks for it.',
};

function syncScreening(): void {
  amBtn.setAttribute('aria-pressed', String(state.screening === 'am'));
  fmBtn.setAttribute('aria-pressed', String(state.screening === 'fm'));
  screeningNoteEl.textContent = SCREENING_NOTES[state.screening];
}

function syncImpression(): void {
  impressionNoEl.textContent = `Impression № ${String(impression).padStart(3, '0')}`;
  impressionPressEl.textContent = customised
    ? `${activePreset.name}, argued with`
    : activePreset.name;
  seedEl.value = String(state.seed);
  captionEl.textContent =
    `${activePreset.name} · ${state.screening.toUpperCase()} screen at ` +
    `${Math.round(state.screen)} lpi · seed ${state.seed} — still slightly wet`;
}

function markCustomised(): void {
  if (customised) return;
  customised = true;
  for (const card of railEl.querySelectorAll<HTMLElement>('.preset-card')) {
    card.classList.toggle('is-custom', card.dataset['preset'] === activePreset.id);
  }
  syncImpression();
}

for (const key of CONTROL_KEYS) {
  const slider = sliders.get(key);
  slider?.addEventListener('input', () => {
    const raw = Number(slider.value);
    state[key] = key === 'screen' ? raw : raw / 100;
    syncSlider(key);
    markCustomised();
    render();
  });
}

function setScreening(screening: HalftoneMode): void {
  if (state.screening === screening) return;
  state.screening = screening;
  syncScreening();
  markCustomised();
  syncImpression();
  render();
  say(
    screening === 'fm'
      ? 'FM screening: the dots dissolve into grain.'
      : 'AM screening: clustered dots, back at the press angles.',
  );
}
amBtn.addEventListener('click', () => setScreening('am'));
fmBtn.addEventListener('click', () => setScreening('fm'));

// --------------------------------------------------------------- preset rail

function buildRail(): void {
  railEl.replaceChildren();
  for (const preset of presets) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'preset-card';
    card.dataset['preset'] = preset.id;
    card.setAttribute('aria-pressed', String(preset.id === activePreset.id));

    const dots = document.createElement('span');
    dots.className = 'preset-dots';
    dots.setAttribute('aria-hidden', 'true');
    for (const colour of preset.dots) {
      const dot = document.createElement('i');
      dot.style.background = colour;
      dots.append(dot);
    }

    const name = document.createElement('span');
    name.className = 'preset-name';
    name.textContent = preset.name;

    const note = document.createElement('span');
    note.className = 'preset-note';
    note.textContent = preset.note;

    const custom = document.createElement('span');
    custom.className = 'preset-custom';
    custom.textContent = '· dials moved';

    card.append(dots, name, note, custom);
    card.addEventListener('click', () => applyPreset(preset));
    railEl.append(card);
  }
}

function applyPreset(preset: Preset): void {
  activePreset = preset;
  state = { ...preset.state, seed: state.seed };
  customised = false;
  for (const card of railEl.querySelectorAll<HTMLElement>('.preset-card')) {
    card.setAttribute('aria-pressed', String(card.dataset['preset'] === preset.id));
    card.classList.remove('is-custom');
  }
  syncAllSliders();
  syncScreening();
  syncImpression();
  printNow();
  say(`${preset.name} press, set up and inked. ${preset.note}`);
}

// ------------------------------------------------------------- type + artwork

let typeTimer: number | undefined;
function resetType(): void {
  window.clearTimeout(typeTimer);
  typeTimer = window.setTimeout(() => {
    drawPoster(artwork, {
      headline: headlineEl.value,
      body: bodyEl.value,
      kicker: DEFAULT_COPY.kicker,
      edition: DEFAULT_COPY.edition,
    });
    if (usingUpload) {
      usingUpload = false;
      specimenBtn.disabled = true;
      artworkNameEl.textContent = 'Specimen poster';
      say('Back to the specimen poster, re-set in your words.');
    }
    refreshArtwork();
  }, 140);
}
headlineEl.addEventListener('input', resetType);
bodyEl.addEventListener('input', resetType);

specimenBtn.addEventListener('click', () => {
  if (!usingUpload) return;
  usingUpload = false;
  specimenBtn.disabled = true;
  artworkNameEl.textContent = 'Specimen poster';
  drawPoster(artwork, {
    headline: headlineEl.value,
    body: bodyEl.value,
    kicker: DEFAULT_COPY.kicker,
    edition: DEFAULT_COPY.edition,
  });
  refreshArtwork();
  say('Specimen poster back on the press.');
});

async function loadArtworkFile(file: File): Promise<void> {
  if (!file.type.startsWith('image/')) {
    say(`“${file.name}” is not an image the press can screen. Try a PNG or JPEG.`);
    return;
  }
  try {
    let image: ImageBitmap | HTMLImageElement;
    if ('createImageBitmap' in window) {
      image = await createImageBitmap(file);
    } else {
      image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
          URL.revokeObjectURL(url);
          resolve(img);
        };
        img.onerror = () => {
          URL.revokeObjectURL(url);
          reject(new Error('unreadable image'));
        };
        img.src = url;
      });
    }
    drawUploadedArtwork(artwork, image);
    if ('close' in image) image.close();
    usingUpload = true;
    specimenBtn.disabled = false;
    artworkNameEl.textContent = file.name;
    artworkNameEl.title = file.name;
    refreshArtwork();
    say(`“${file.name}” is on press. Same dials, your artwork.`);
  } catch {
    say(`The press could not read “${file.name}”. Another file, perhaps.`);
  }
}

uploadEl.addEventListener('change', () => {
  const file = uploadEl.files?.[0];
  if (file) void loadArtworkFile(file);
  uploadEl.value = '';
});

// Drag artwork onto the sheet (or anywhere — the bench is forgiving).
let dragDepth = 0;
window.addEventListener('dragenter', (event) => {
  event.preventDefault();
  dragDepth += 1;
  sheetEl.classList.add('is-dragging');
  dropzoneEl.classList.add('is-over');
});
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) {
    sheetEl.classList.remove('is-dragging');
    dropzoneEl.classList.remove('is-over');
  }
});
window.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  sheetEl.classList.remove('is-dragging');
  dropzoneEl.classList.remove('is-over');
  const file = event.dataTransfer?.files?.[0];
  if (file) void loadArtworkFile(file);
});

// ------------------------------------------------------------- another copy

function settleSheet(): void {
  sheetEl.classList.remove('printing');
  void sheetEl.offsetWidth; // restart the settle
  sheetEl.classList.add('printing');
}

printBtn.addEventListener('click', () => {
  state.seed = (state.seed + 1) % 1000000;
  impression += 1;
  syncImpression();
  printNow();
  settleSheet();
  say(
    `Impression № ${String(impression).padStart(3, '0')}, seed ${state.seed}. ` +
      'Same dials, different sheet — that is the whole point.',
  );
});

seedEl.addEventListener('change', () => {
  const value = Math.floor(Number(seedEl.value));
  if (!Number.isFinite(value)) {
    seedEl.value = String(state.seed);
    return;
  }
  state.seed = Math.min(999999, Math.max(0, value));
  syncImpression();
  printNow();
  say(`Seed ${state.seed}. The press remembers this exact sheet.`);
});

// ---------------------------------------------------------------- downloads

async function downloadPng(): Promise<void> {
  if (!press && !cpuPress) return;
  pngBtn.disabled = true;
  try {
    if (cpuPress) {
      say('Printing on the CPU press — this one takes a few seconds…');
      const filename = `bleed-${activePreset.id}-seed-${state.seed}.png`;
      const { blob, width, height } = await cpuPress.renderToPNG(
        artwork,
        pressParams(),
      );
      downloadBlob(filename, blob);
      say(
        `Saved ${filename} — ${width} × ${height} off the CPU press, ` +
          `impression № ${String(impression).padStart(3, '0')}.`,
      );
      return;
    }
    if (!press) return;
    say('Printing at full size…');
    // Re-screen at print size rather than stretching the proof:
    // renderToPNG scales the pixel-measured dials with the sheet, so
    // the export is the same print, bigger.
    const targetWidth = Math.min(3200, Math.max(2480, artwork.width * 2));
    const targetHeight = Math.round((targetWidth * artwork.height) / artwork.width);
    const filename = `bleed-${activePreset.id}-seed-${state.seed}.png`;
    const blob = await press.renderToPNG(
      targetWidth / Math.max(artwork.width, 1),
      pressParams(),
    );
    downloadBlob(filename, blob);
    say(
      `Saved ${filename} — ${targetWidth} × ${targetHeight}, ` +
        `impression № ${String(impression).padStart(3, '0')}.`,
    );
  } catch {
    say('The full-size print failed. The proof on the bench is unharmed; try again.');
  } finally {
    fitSheet();
    printNow();
    pngBtn.disabled = false;
  }
}
pngBtn.addEventListener('click', () => void downloadPng());

function downloadJson(): void {
  const name = customised ? `${activePreset.name}, argued with` : activePreset.name;
  const filename = `bleed-${activePreset.id}-seed-${state.seed}.json`;
  // The exporters' own envelope, so the file loads straight back in
  // through parsePreset and this exact sheet returns.
  const text = exportPresetJSON(pressParams(), { name });
  downloadText(filename, text.endsWith('\n') ? text : `${text}\n`, 'application/json');
  say(`Saved ${filename} — feed it back to the press and this sheet returns.`);
}
jsonBtn.addEventListener('click', downloadJson);

// ---------------------------------------------------------------- first pull

buildRail();
syncAllSliders();
syncScreening();
syncImpression();

if (cpuPress) {
  fitSheet();
  printNow();
  say(
    'No WebGL2 here, so the CPU press is printing — same dials, ' +
      'slower, a touch softer. Move a dial and give it a moment.',
  );
} else if (press) {
  press.setArtwork(artwork);
  fitSheet();
  printNow();
  say('Offset press, specimen poster, first pull. Move a dial.');
}

let resizeTimer: number | undefined;
window.addEventListener('resize', () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    fitSheet();
    printNow();
  }, 120);
});
