// halftone — breaking continuous tone into dots.
//
// Two screens, the two a real press room argues about:
//
//   AM (amplitude modulated) — clustered dots on a regular grid, one screen
//   angle per plate. The classic process angles — cyan 15°, magenta 75°,
//   yellow 0°, black 45° — are 30° apart where it matters, which is what
//   makes the rosette instead of moiré. Yellow gets the leftover angle
//   because nobody can see yellow dots anyway.
//
//   FM (frequency modulated) — stochastic screening: microdots of one size,
//   placed pseudo-randomly, denser where the tone is darker. No angles, no
//   rosette, no moiré; instead a fine grain that breaks up beautifully when
//   the ink runs thin.
//
// Both are expressed as threshold fields: ink lands where plate coverage
// exceeds the threshold at that point. Coordinates are output pixels;
// `freq` is screen ruling in cycles per pixel (a 6px cell is freq 1/6).

import type { HalftoneMode, InkChannel } from './types.js';
import { clamp01, hash2, smoothstep } from './paper.js';

/** Screening style; same dial as PressParams.halftone. */
export type ScreenMode = HalftoneMode;
export type { HalftoneMode, InkChannel };

/** The real process screen angles, in degrees. */
export const SCREEN_ANGLES_DEG: Record<InkChannel, number> = {
  c: 15,
  m: 75,
  y: 0,
  k: 45,
};

export const SCREEN_ANGLES_RAD: Record<InkChannel, number> = {
  c: (15 * Math.PI) / 180,
  m: (75 * Math.PI) / 180,
  y: 0,
  k: (45 * Math.PI) / 180,
};

/** Per-plate salt so FM fields for different inks never line up. */
const CHANNEL_SALT: Record<InkChannel, number> = {
  c: 1013,
  m: 2027,
  y: 3037,
  k: 4051,
};

/** Accept 'c', 'C', 'cyan', 'black', 0..3 — whatever the caller has. */
export function normaliseChannel(channel: string | number): InkChannel {
  if (typeof channel === 'number') {
    return (['c', 'm', 'y', 'k'] as const)[Math.abs(Math.floor(channel)) % 4] ?? 'k';
  }
  const name = channel.toLowerCase();
  if (name.startsWith('c')) return 'c';
  if (name.startsWith('m')) return 'm';
  if (name.startsWith('y')) return 'y';
  return 'k';
}

/**
 * AM clustered-dot threshold at an arbitrary angle. The cosine sum gives a
 * round dot that grows from the cell centre and joins its neighbours past
 * the mid-tone, the way a real screen dot does.
 */
export function amThresholdAtAngle(
  x: number,
  y: number,
  freq: number,
  angleRad: number,
): number {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const u = (x * cos - y * sin) * freq;
  const v = (x * sin + y * cos) * freq;
  const t = 0.5 - 0.25 * (Math.cos(2 * Math.PI * u) + Math.cos(2 * Math.PI * v));
  return clamp01(t);
}

/** AM threshold for a plate, at that plate's process angle. */
export function amThreshold(
  channel: string | number,
  x: number,
  y: number,
  freq: number,
): number {
  const plate = normaliseChannel(channel);
  return amThresholdAtAngle(x, y, freq, SCREEN_ANGLES_RAD[plate]);
}

/**
 * FM stochastic threshold: a seeded hash per pixel, decorrelated per plate.
 * Coverage c inks roughly the darkest c fraction of pixels — microdots, no
 * grid. Deterministic for a given seed, so a pull can be re-printed.
 */
export function fmThreshold(
  channel: string | number,
  x: number,
  y: number,
  seed = 0,
): number {
  const plate = normaliseChannel(channel);
  return hash2(Math.floor(x), Math.floor(y), seed + CHANNEL_SALT[plate]);
}

/**
 * The threshold field for one plate — the one function the renderer and the
 * CPU reference both call. `freq` is cycles per pixel for AM; FM dots are
 * pixel-sized and ignore it.
 */
export function screenValue(
  channel: string | number,
  x: number,
  y: number,
  freq: number,
  mode: ScreenMode = 'am',
  seed = 0,
): number {
  return mode === 'fm'
    ? fmThreshold(channel, x, y, seed)
    : amThreshold(channel, x, y, freq);
}

/**
 * Turn coverage + threshold into landed ink, with a soft edge: real dots
 * are not hard discs, they feather into the sheet. `softness` is in
 * coverage units; the renderer derives it from the cell size so small
 * cells stay crisp and newsprint cells stay woolly.
 */
export function screenedCoverage(
  coverage: number,
  threshold: number,
  softness = 0.12,
): number {
  const soft = Math.min(Math.max(softness, 1e-4), 0.49);
  // Remap the threshold into [soft, 1 - soft] so the soft edge never
  // leaks ink into a blank highlight or leaves holes in a solid.
  const t = soft + clamp01(threshold) * (1 - 2 * soft);
  return smoothstep(t - soft, t + soft, clamp01(coverage));
}

/** Cell size in pixels for a ruling given in lines per inch at a DPI. */
export function cellFromLpi(lpi: number, dpi = 300): number {
  return lpi > 0 ? dpi / lpi : 6;
}
