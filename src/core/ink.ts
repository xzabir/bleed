// ink — what happens between the plate and the sheet.
//
// Ink does not stay where it lands. It wicks outward along the fibres
// (absorption/bleed, a blur whose radius grows with how thirsty the stock
// is), it arrives unevenly because rollers lay pressure in bands, and
// sometimes it barely arrives at all (starvation: blotchy patches and
// feed-direction streaks where coverage breaks up like a dry brush).

import { clamp, clamp01, fbm, hash2, smoothstep, valueNoise } from './paper.js';

/**
 * How far ink wicks, in pixels, for a given absorption (0..1) and halftone
 * cell. Scaled by the cell so bleed looks the same at any print size.
 */
export function bleedRadius(absorption: number, cell: number): number {
  return clamp01(absorption) * Math.max(cell, 1) * 0.45;
}

/** Gaussian sigma for the absorption blur at this absorption and cell. */
export function absorptionSigma(absorption: number, cell: number): number {
  return Math.max(bleedRadius(absorption, cell) * 0.6, 1e-3);
}

/**
 * Normalised 1D Gaussian kernel, length 2*radius+1, for separable bleed
 * blurs. Radius defaults to covering ±3 sigma.
 */
export function gaussianKernel1D(
  sigma: number,
  radius = Math.max(1, Math.ceil(sigma * 3)),
): Float32Array {
  const r = Math.max(0, Math.floor(radius));
  const kernel = new Float32Array(2 * r + 1);
  const denom = 2 * sigma * sigma;
  let total = 0;
  for (let i = -r; i <= r; i++) {
    const w = Math.exp(-(i * i) / denom);
    kernel[i + r] = w;
    total += w;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] = (kernel[i] ?? 0) / total;
  return kernel;
}

export interface BleedKernel {
  /** Half-width of the kernel in pixels; weights are (2*radius+1)². */
  radius: number;
  sigma: number;
  /** Row-major, normalised to sum to 1. */
  weights: Float32Array;
}

/**
 * The full 2D absorption kernel for a stock: how one point of ink spreads
 * into the sheet. The shader approximates this with a five-tap cross at
 * `bleedRadius` (see CROSS_TAPS) because a full kernel per plate per pixel
 * is a lot of texture fetches for a difference nobody can see in a dot;
 * this is the reference the approximation is measured against.
 */
export function bleedKernel(absorption: number, cell: number): BleedKernel {
  const sigma = absorptionSigma(absorption, cell);
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const row = gaussianKernel1D(sigma, radius);
  const size = 2 * radius + 1;
  const weights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      weights[y * size + x] = (row[y] ?? 0) * (row[x] ?? 0);
    }
  }
  return { radius, sigma, weights };
}

/**
 * The five-tap cross the press actually prints with: centre plus four
 * neighbours at the bleed radius. Weights sum to 1.
 */
export const CROSS_TAPS: readonly {
  dx: number;
  dy: number;
  weight: number;
}[] = [
  { dx: 0, dy: 0, weight: 0.4 },
  { dx: 1, dy: 0, weight: 0.15 },
  { dx: -1, dy: 0, weight: 0.15 },
  { dx: 0, dy: 1, weight: 0.15 },
  { dx: 0, dy: -1, weight: 0.15 },
];

/**
 * Fibre-driven wobble of a plate edge: ink feathers along the grain instead
 * of holding a ruler-straight line. Returns a pixel offset for sampling.
 */
export function wickOffset(
  x: number,
  y: number,
  absorption: number,
  cell: number,
  seed = 0,
): { x: number; y: number } {
  const reach = clamp01(absorption) * Math.max(cell, 1) * 0.35;
  return {
    x: (valueNoise(x * 0.32, y * 0.32, seed) - 0.5) * reach,
    y: (valueNoise(x * 0.32, y * 0.32, seed + 31) - 0.5) * reach,
  };
}

/**
 * Ink starvation field in [0, 1]: blotchy fbm patches plus streaks along
 * the feed direction, thresholded so most of the sheet is fed and the dry
 * patches are patches, not a uniform fade. (u, v) are sheet coordinates
 * 0..1, v along the direction of travel.
 */
export function starvationNoise(
  u: number,
  v: number,
  seed = 0,
  shift: { x: number; y: number } = { x: 0, y: 0 },
): number {
  const patches = fbm(u * 2.6 + shift.x, v * 3.8 + shift.y, seed + 13, 4);
  const streaks = valueNoise(u * 46, v * 2, seed + 29);
  return smoothstep(0.52, 0.86, patches * 0.78 + streaks * 0.34);
}

/**
 * Multiplier on ink density from starvation: 1 where the roller delivered,
 * down toward 0.22 in the driest patch at full starvation.
 */
export function starvationFactor(
  u: number,
  v: number,
  amount: number,
  seed = 0,
  shift: { x: number; y: number } = { x: 0, y: 0 },
): number {
  return 1 - clamp01(amount) * starvationNoise(u, v, seed, shift) * 0.78;
}

/**
 * Per-pixel speckle where starved ink breaks up: even inside a dry patch,
 * some dots land and some simply do not. Returns a multiplier in [0.4, 1]
 * at full starvation, 1 on a well-fed sheet.
 */
export function starvationSpeckle(
  x: number,
  y: number,
  starved: number,
  amount: number,
  seed = 0,
): number {
  const grain = hash2(Math.floor(x), Math.floor(y), seed);
  return 1 - clamp01(amount) * clamp01(starved) * smoothstep(0.7, 1, grain) * 0.6;
}

/**
 * Roller pressure multiplier across the sheet: bands along the feed
 * direction, warped so they never look ruled, a fine chatter on top, and
 * the tail of the sheet printing a touch lighter as it leaves the nip.
 * Centred on 1; `amount` 0 is a perfectly behaved press.
 */
export function pressureAt(
  u: number,
  v: number,
  amount: number,
  phase = 0,
  seed = 0,
): number {
  const a = clamp01(amount);
  const warp = fbm(u * 3, v * 1.5, seed + 7, 4);
  const band = Math.sin(v * 34 + warp * 4 + phase);
  const chatter = Math.sin(v * 190 + phase * 2) * 0.3;
  let pressure = 1 + a * (band * 0.16 + chatter * 0.05);
  pressure *= 1 - a * 0.1 * smoothstep(0.75, 1, v);
  return clamp(pressure, 0.5, 1.5);
}
