// The four machines, and the two ways onto them: `createPress` rolls a
// fresh setup off a preset, `clampParams` takes whatever dials it is
// handed — a slider, a saved preset, a hand-edited JSON file — and
// brings every one of them back onto its scale.

import type {
  HalftoneMode,
  InkChannel,
  PartialPressParams,
  PresetName,
  PressParams,
  ReadonlyPressParams,
} from './types.js';

/** The plates, in the order they are usually talked about. */
export const INK_CHANNELS: readonly InkChannel[] = ['c', 'm', 'y', 'k'];

/** Every preset name, for menus and for checking untrusted input. */
export const PRESET_NAMES: readonly PresetName[] = [
  'riso',
  'offset',
  'newsprint',
  'photocopier',
];

/** The press you get when you do not ask for a particular one. */
export const DEFAULT_PRESET: PresetName = 'offset';

/** One dial's travel, end to end. */
export interface PressParamRange {
  readonly min: number;
  readonly max: number;
}

/**
 * Where each numeric dial stops. Sliders, spec sheets and the clamp
 * below all read from here, so the manual and the machine agree.
 * The seed is a uint32 and the paper/inks are 0..1 per component.
 */
export const PARAM_RANGES = {
  registration: { min: 0, max: 1 },
  screenFrequency: { min: 10, max: 300 },
  inkBleed: { min: 0, max: 1 },
  absorption: { min: 0, max: 1 },
  fibre: { min: 0, max: 1 },
  rollerBanding: { min: 0, max: 1 },
  starvation: { min: 0, max: 1 },
} as const satisfies Record<string, PressParamRange>;

/** Nameplate copy for each machine, for menus and spec sheets. */
export interface PresetInfo {
  readonly label: string;
  readonly description: string;
}

export const PRESET_INFO: Readonly<Record<PresetName, PresetInfo>> = {
  riso: {
    label: 'Risograph',
    description:
      'Grain-touch screening and soy ink on uncoated stock, one colour ' +
      'per pass and the second pass never quite landing on the first.',
  },
  offset: {
    label: 'Offset litho',
    description:
      'The well-run press: a fine AM screen, plates in register and a ' +
      'coated sheet that keeps the ink where it was put.',
  },
  newsprint: {
    label: 'Newsprint',
    description:
      'A coarse screen on thirsty grey-yellow stock. Ink wicks, dots ' +
      'swell, and the whole sheet prints a little hungry.',
  },
  photocopier: {
    label: 'Photocopier',
    description:
      'Toner sitting on top of bright stock instead of sinking in, ' +
      'drum bands across the page and a cartridge running low.',
  },
};

function freezeParams(params: PressParams): ReadonlyPressParams {
  Object.freeze(params.paper);
  Object.freeze(params.inks);
  return Object.freeze(params);
}

// Every preset shares seed 7, so switching machines changes the press,
// not the pull. Ask for a different impression by setting the seed.
export const PRESETS: Readonly<Record<PresetName, ReadonlyPressParams>> = {
  riso: freezeParams({
    seed: 7,
    registration: 0.68,
    halftone: 'fm',
    screenFrequency: 110,
    inkBleed: 0.52,
    absorption: 0.62,
    fibre: 0.55,
    rollerBanding: 0.48,
    starvation: 0.38,
    paper: [0.96, 0.94, 0.88],
    // Riso colour is loud and its black is not, so black carries less.
    inks: { c: 1, m: 1, y: 0.9, k: 0.78 },
  }),
  offset: freezeParams({
    seed: 7,
    registration: 0.08,
    halftone: 'am',
    screenFrequency: 150,
    inkBleed: 0.18,
    absorption: 0.28,
    fibre: 0.18,
    rollerBanding: 0.12,
    starvation: 0.05,
    paper: [0.98, 0.97, 0.94],
    inks: { c: 0.95, m: 0.95, y: 0.92, k: 0.96 },
  }),
  newsprint: freezeParams({
    seed: 7,
    registration: 0.34,
    halftone: 'am',
    screenFrequency: 85,
    inkBleed: 0.78,
    absorption: 0.88,
    fibre: 0.72,
    rollerBanding: 0.42,
    starvation: 0.3,
    paper: [0.89, 0.87, 0.79],
    inks: { c: 0.82, m: 0.8, y: 0.78, k: 0.86 },
  }),
  photocopier: freezeParams({
    seed: 7,
    registration: 0.14,
    halftone: 'fm',
    screenFrequency: 200,
    inkBleed: 0.1,
    absorption: 0.08,
    fibre: 0.22,
    rollerBanding: 0.62,
    starvation: 0.52,
    paper: [0.99, 0.99, 0.98],
    // Toner is laid, not absorbed, and the black cartridge does the work.
    inks: { c: 0.85, m: 0.85, y: 0.85, k: 1 },
  }),
};

/** The default setup: the offset press, exactly as it ships. */
export const DEFAULT_PARAMS: ReadonlyPressParams = PRESETS[DEFAULT_PRESET];

/** True when a value names one of the four machines. */
export function isPresetName(value: unknown): value is PresetName {
  return (
    typeof value === 'string' && (PRESET_NAMES as readonly string[]).includes(value)
  );
}

function clampNumber(
  value: number | undefined,
  range: PressParamRange,
  fallback: number,
): number {
  // A dial set to NaN, or not set at all, stays where the base press
  // left it. Infinity simply runs to the end of the dial's travel.
  if (typeof value !== 'number' || Number.isNaN(value)) return fallback;
  return Math.min(range.max, Math.max(range.min, value));
}

function clampUnit(value: number | undefined, fallback: number): number {
  return clampNumber(value, { min: 0, max: 1 }, fallback);
}

function clampSeed(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.floor(Math.abs(value)) >>> 0;
}

function clampHalftone(
  value: HalftoneMode | undefined,
  fallback: HalftoneMode,
): HalftoneMode {
  return value === 'am' || value === 'fm' ? value : fallback;
}

/**
 * Resolve a partial setup against a base press: missing dials keep the
 * base setting, set dials are clamped onto their scale, and the result
 * is always a complete, fresh `PressParams` — paper and inks included,
 * never references into the input or into a preset.
 */
function resolveParams(
  base: ReadonlyPressParams,
  overrides: PartialPressParams,
): PressParams {
  const paper = overrides.paper;
  const inks = overrides.inks;
  return {
    seed: clampSeed(overrides.seed, base.seed),
    registration: clampNumber(
      overrides.registration,
      PARAM_RANGES.registration,
      base.registration,
    ),
    halftone: clampHalftone(overrides.halftone, base.halftone),
    screenFrequency: clampNumber(
      overrides.screenFrequency,
      PARAM_RANGES.screenFrequency,
      base.screenFrequency,
    ),
    inkBleed: clampNumber(overrides.inkBleed, PARAM_RANGES.inkBleed, base.inkBleed),
    absorption: clampNumber(
      overrides.absorption,
      PARAM_RANGES.absorption,
      base.absorption,
    ),
    fibre: clampNumber(overrides.fibre, PARAM_RANGES.fibre, base.fibre),
    rollerBanding: clampNumber(
      overrides.rollerBanding,
      PARAM_RANGES.rollerBanding,
      base.rollerBanding,
    ),
    starvation: clampNumber(
      overrides.starvation,
      PARAM_RANGES.starvation,
      base.starvation,
    ),
    paper: [
      clampUnit(paper?.[0], base.paper[0]),
      clampUnit(paper?.[1], base.paper[1]),
      clampUnit(paper?.[2], base.paper[2]),
    ],
    inks: {
      c: clampUnit(inks?.c, base.inks.c),
      m: clampUnit(inks?.m, base.inks.m),
      y: clampUnit(inks?.y, base.inks.y),
      k: clampUnit(inks?.k, base.inks.k),
    },
  };
}

/**
 * Bring a setup onto the press's scales. Anything out of range is
 * pulled back to the nearest stop, anything missing or unreadable
 * falls back to the default offset press, and the input is left alone.
 */
export function clampParams(params: PartialPressParams = {}): PressParams {
  return resolveParams(DEFAULT_PARAMS, params ?? {});
}

/**
 * Roll a fresh setup off one of the machines, optionally with a few
 * dials already turned. The result is yours to mutate — presets are
 * frozen and are never handed out directly.
 *
 * @throws RangeError when `preset` does not name a machine. A dial out
 * of range is clamped, but a press that does not exist is a mistake
 * worth hearing about.
 */
export function createPress(
  preset: PresetName = DEFAULT_PRESET,
  overrides: PartialPressParams = {},
): PressParams {
  if (!isPresetName(preset)) {
    throw new RangeError(
      `Unknown press preset "${String(preset)}". ` +
        `The shop floor has: ${PRESET_NAMES.join(', ')}.`,
    );
  }
  return resolveParams(PRESETS[preset], overrides ?? {});
}
