// color — plates and pigment.
//
// RGB artwork is separated into cyan, magenta, yellow and black plates, and
// the plates are laid back down subtractively: each ink is a filter over
// whatever is already on the sheet, so overlaps darken and go muddy the way
// real process ink does, instead of one colour replacing another.
//
// Channels are plain numbers in 0..1 throughout.

import { clamp, clamp01, DEFAULT_PAPER_TINT } from './paper.js';
import type { InkChannel } from './types.js';

export type { InkChannel };

/** Tuple forms, for callers who keep colours in arrays. */
export type RgbTuple = [number, number, number];
export type CmykTuple = [number, number, number, number];

export function toRgb(color: Rgb | RgbTuple): Rgb {
  return Array.isArray(color) ? { r: color[0], g: color[1], b: color[2] } : color;
}

export function toCmyk(plates: Cmyk | CmykTuple): Cmyk {
  return Array.isArray(plates)
    ? { c: plates[0], m: plates[1], y: plates[2], k: plates[3] }
    : plates;
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface Rgba extends Rgb {
  a: number;
}

export interface Cmyk {
  c: number;
  m: number;
  y: number;
  k: number;
}

export const INK_CHANNELS: readonly InkChannel[] = ['c', 'm', 'y', 'k'];

/**
 * Process inks as they actually come off the roller, impurities included:
 * cyan leans green, magenta leans red, yellow is never quite clean, and
 * black is a very dark blue-grey rather than a hole in the paper.
 */
export const INK_COLORS: Record<InkChannel, Rgb> = {
  c: { r: 0.1, g: 0.62, b: 0.74 },
  m: { r: 0.86, g: 0.13, b: 0.46 },
  y: { r: 0.98, g: 0.8, b: 0.1 },
  k: { r: 0.09, g: 0.09, b: 0.11 },
};

/** Press order: yellow first, black last. */
export const PRINT_ORDER: readonly InkChannel[] = ['y', 'm', 'c', 'k'];

export function rgb(r: number, g: number, b: number): Rgb {
  return { r: clamp01(r), g: clamp01(g), b: clamp01(b) };
}

export function rgbFromHex(hex: string): Rgb {
  const text = hex.replace(/^#/, '');
  const full =
    text.length === 3
      ? text
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : text;
  const value = Number.parseInt(full, 16);
  if (!Number.isFinite(value) || full.length !== 6) {
    throw new Error(`not a hex colour: ${hex}`);
  }
  return {
    r: ((value >> 16) & 0xff) / 255,
    g: ((value >> 8) & 0xff) / 255,
    b: (value & 0xff) / 255,
  };
}

export function rgbToHex(color: Rgb): string {
  const byte = (v: number) =>
    Math.round(clamp01(v) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${byte(color.r)}${byte(color.g)}${byte(color.b)}`;
}

/**
 * Separate RGB into CMYK plates.
 *
 * `blackGeneration` (grey-component replacement) is how much of the common
 * grey is pulled out of CMY and printed with the black plate instead:
 * 1 is full GCR — the textbook separation — 0 leaves black out entirely
 * and lets CMY muddle through on its own, the way a three-colour riso does.
 */
export function rgbToCmyk(color: Rgb, blackGeneration?: number): Cmyk;
export function rgbToCmyk(color: RgbTuple, blackGeneration?: number): CmykTuple;
export function rgbToCmyk(
  color: Rgb | RgbTuple,
  blackGeneration = 1,
): Cmyk | CmykTuple {
  const input = toRgb(color);
  const r = clamp01(input.r);
  const g = clamp01(input.g);
  const b = clamp01(input.b);
  const kFull = 1 - Math.max(r, g, b);
  const k = kFull * clamp01(blackGeneration);
  const denom = Math.max(1 - k, 1e-4);
  const plates: Cmyk = {
    c: clamp01((1 - r - k) / denom),
    m: clamp01((1 - g - k) / denom),
    y: clamp01((1 - b - k) / denom),
    k: clamp01(k),
  };
  return Array.isArray(color) ? [plates.c, plates.m, plates.y, plates.k] : plates;
}

/** The naive inverse separation: what the plates would give back on white. */
export function cmykToRgb(plates: Cmyk): Rgb;
export function cmykToRgb(plates: CmykTuple): RgbTuple;
export function cmykToRgb(plates: Cmyk | CmykTuple): Rgb | RgbTuple {
  const input = toCmyk(plates);
  const k = clamp01(input.k);
  const color: Rgb = {
    r: (1 - clamp01(input.c)) * (1 - k),
    g: (1 - clamp01(input.m)) * (1 - k),
    b: (1 - clamp01(input.y)) * (1 - k),
  };
  return Array.isArray(plates) ? [color.r, color.g, color.b] : color;
}

/**
 * Dot gain: wet ink spreads on the sheet, so a halftone dot prints larger
 * than the plate says and mid-tones come out darker than intended. Modelled
 * as coverage + gain * c * (1 - c) — nothing at the ends, most at the
 * mid-tone, which is where a press operator actually fights it. A gain of
 * 0.6 lifts a 50% dot to 65%: a thirsty uncoated stock on a bad day.
 */
export function applyDotGain(coverage: number, gain: number): number {
  const c = clamp01(coverage);
  return clamp01(c + gain * c * (1 - c));
}

/** Pre-compensate a plate so that, after dot gain, it prints as asked. */
export function compensateDotGain(target: number, gain: number): number {
  const t = clamp01(target);
  if (Math.abs(gain) < 1e-6) return t;
  // Solve c + gain*c*(1-c) = t for c in [0, 1].
  const disc = (1 + gain) * (1 + gain) - 4 * gain * t;
  const root = (1 + gain - Math.sqrt(Math.max(disc, 0))) / (2 * gain);
  return clamp01(root);
}

/**
 * Lay one ink over the sheet. The ink acts as a filter relative to the paper
 * tint — full coverage gives the ink colour, partial coverage interpolates
 * the filter, and what is underneath keeps showing through what the ink
 * does not absorb. This is the subtractive step; everything else is plates.
 */
export function layInk(
  sheet: Rgb,
  channel: InkChannel,
  amount: number,
  paper: Rgb = DEFAULT_PAPER_TINT,
): Rgb {
  const ink = INK_COLORS[channel];
  const a = clamp01(amount);
  const filter = (inkChannel: number, paperChannel: number) =>
    Math.min(inkChannel / Math.max(paperChannel, 1e-4), 1);
  return {
    r: sheet.r * (1 - a + a * filter(ink.r, paper.r)),
    g: sheet.g * (1 - a + a * filter(ink.g, paper.g)),
    b: sheet.b * (1 - a + a * filter(ink.b, paper.b)),
  };
}

export interface MixOptions {
  /** Sheet the inks land on. Defaults to the house stock. */
  paper?: Rgb | RgbTuple;
  /** Dot gain applied to each plate before mixing. Default 0. */
  dotGain?: number;
  /** Overall ink density multiplier, 0..1ish. Default 1. */
  density?: number;
}

/**
 * Mix a full set of plate coverages on paper, in press order, subtractively.
 * Coverages are continuous tone here — screening happens before this, in
 * halftone.ts; what arrives is how much of each ink actually landed.
 */
export function mixInks(plates: Cmyk, options?: MixOptions): Rgb;
export function mixInks(plates: CmykTuple, options?: MixOptions): RgbTuple;
export function mixInks(
  platesInput: Cmyk | CmykTuple,
  options: MixOptions = {},
): Rgb | RgbTuple {
  const plates = toCmyk(platesInput);
  const paper = options.paper ? toRgb(options.paper) : DEFAULT_PAPER_TINT;
  const gain = options.dotGain ?? 0;
  const density = clamp(options.density ?? 1, 0, 1.15);
  let sheet: Rgb = { ...paper };
  for (const channel of PRINT_ORDER) {
    const coverage = applyDotGain(plates[channel], gain);
    sheet = layInk(sheet, channel, coverage * density, paper);
  }
  const mixed: Rgb = {
    r: clamp01(sheet.r),
    g: clamp01(sheet.g),
    b: clamp01(sheet.b),
  };
  return Array.isArray(platesInput) ? [mixed.r, mixed.g, mixed.b] : mixed;
}

/** Total ink on the sheet, 0..4. Presses start to complain past about 3. */
export function totalInkCoverage(platesInput: Cmyk | CmykTuple): number {
  const plates = toCmyk(platesInput);
  return clamp01(plates.c) + clamp01(plates.m) + clamp01(plates.y) + clamp01(plates.k);
}
