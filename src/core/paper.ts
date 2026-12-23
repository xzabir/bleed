// paper — the sheet itself.
//
// Seeded value noise, fbm, and the anisotropic fibre grain ink catches on.
// Everything here is deterministic: same seed, same sheet. The hash is plain
// 32-bit integer arithmetic, chosen so the fragment shader in renderer.ts
// can reproduce it bit for bit with GLSL uint ops — the CPU reference and
// the GPU print are the same sheet, not two similar ones.

import type { Rgb } from './color.js';

export const DEFAULT_PAPER_TINT: Rgb = { r: 0.965, g: 0.945, b: 0.895 };

export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** Any seed — number or string — folded down to a 32-bit integer. */
export function seedToInt(seed: number | string | undefined | null): number {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return Math.floor(seed) | 0;
  }
  const text = String(seed ?? '');
  let hash = 2166136261 | 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash | 0;
}

/**
 * Integer lattice hash in [0, 1). Mirrored exactly in GLSL:
 *   uint h = uint(p.x)*374761393u + uint(p.y)*668265263u + uint(seed)*1442695041u;
 *   h = (h ^ (h >> 13u)) * 1274126177u; h ^= h >> 16u;
 */
export function hash2(ix: number, iy: number, seed = 0): number {
  let h =
    (Math.imul(ix | 0, 374761393) +
      Math.imul(iy | 0, 668265263) +
      Math.imul(seed | 0, 1442695041)) >>>
    0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

/** Smooth value noise in [0, 1). Coordinates are in lattice units. */
export function valueNoise(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * Fractal Brownian motion, normalised back to [0, 1). Each octave gets its
 * own seed offset so octaves never line up with each other.
 */
export function fbm(x: number, y: number, seed = 0, octaves = 4): number {
  let value = 0;
  let amplitude = 0.5;
  let total = 0;
  let px = x;
  let py = y;
  const n = Math.max(1, Math.min(8, Math.floor(octaves)));
  for (let i = 0; i < n; i++) {
    value += amplitude * valueNoise(px, py, seed + i * 101);
    total += amplitude;
    px = px * 2.03 + 17.3;
    py = py * 2.03 + 9.1;
    amplitude *= 0.5;
  }
  return value / total;
}

/**
 * Paper fibre at a pixel: two stretched noise fields, fibres running with
 * and across the sheet, averaged. Long and thin in one axis, tight in the
 * other — that anisotropy is what makes it read as grain rather than cloud.
 * Returns roughly [0, 1), centred near 0.5.
 */
export function fibreNoise(x: number, y: number, seed = 0): number {
  const along = valueNoise(x * 0.045, y * 0.85, seed + 11);
  const across = valueNoise(x * 0.85, y * 0.045, seed + 57);
  return (along + across) * 0.5;
}

/** Low-frequency unevenness in the sheet — the mottle you see held to light. */
export function mottleNoise(u: number, v: number, seed = 0): number {
  return fbm(u * 5, v * 5, seed + 3, 4);
}

/** 1 where a dark fleck or dust spot came with the stock, else 0. */
export function fleckAt(x: number, y: number, seed = 0): number {
  return hash2(Math.floor(x * 0.5), Math.floor(y * 0.5), seed + 71) >= 0.9986 ? 1 : 0;
}

export interface PaperOptions {
  seed?: number | string;
  /** Fibre visibility, 0..1. */
  fiber?: number;
  tint?: Rgb;
}

/**
 * The unprinted sheet at one pixel: tint, mottle, fibre shading, flecks.
 * (x, y) are output pixels, (width, height) the sheet size in pixels.
 * This is exactly the paper stage of the shader, before any ink lands.
 */
export function paperColorAt(
  x: number,
  y: number,
  width: number,
  height: number,
  options: PaperOptions = {},
): Rgb {
  const seed = seedToInt(options.seed ?? 7);
  const fiber = clamp01(options.fiber ?? 0.5);
  const tint = options.tint ?? DEFAULT_PAPER_TINT;
  const u = width > 0 ? x / width : 0;
  const v = height > 0 ? y / height : 0;

  const mottle = mottleNoise(u, v, seed);
  const fibre = fibreNoise(x, y, seed);
  let shade = (0.97 + mottle * 0.05) * (1 + (fibre - 0.5) * 0.16 * fiber);
  shade *= 1 - fleckAt(x, y, seed) * 0.35 * (0.3 + fiber);

  return {
    r: clamp01(tint.r * shade),
    g: clamp01(tint.g * shade),
    b: clamp01(tint.b * shade),
  };
}
