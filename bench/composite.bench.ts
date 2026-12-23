// How fast can the press run on the CPU?
//
// The shader prints on the GPU, but `compositePixel` — the CPU twin of
// the same model — is what an export path, a thumbnailer, or a test
// leans on, so it is worth knowing what a whole sheet costs. Each
// bench prints a full grid of artwork: separate every pixel into
// CMYK, sample each plate out of register, screen it, thin the ink
// where the sheet is starved, and lay the four inks down on paper.
//
// Run with: npx vitest bench bench/composite.bench.ts

import { bench, describe } from 'vitest';

import type { Rgb } from '../src/core/color.js';
import { createPress } from '../src/core/press.js';
import { compositePixel, type ArtworkSampler } from '../src/core/renderer.js';
import type { PressParams } from '../src/core/types.js';

// Flat process shapes over a gradient — the sort of poster the demo
// prints — so every plate has real work to do across the sheet.
function makeArtwork(width: number, height: number): Float32Array {
  const source = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const v = y / height;
      let r = 1 - u * 0.4;
      let g = 1 - v * 0.4;
      let b = 1;
      const inCircle = (cx: number, cy: number, radius: number) =>
        (u - cx) ** 2 + (v - cy) ** 2 < radius ** 2;
      if (inCircle(0.38, 0.55, 0.26)) [r, g, b] = [0, 0.68, 0.94]; // cyan
      if (inCircle(0.62, 0.45, 0.3)) [r, g, b] = [0.93, 0, 0.55]; // magenta
      if (v > 0.78) [r, g, b] = [0.09, 0.08, 0.07]; // black band
      const i = (y * width + x) * 3;
      source[i] = r;
      source[i + 1] = g;
      source[i + 2] = b;
    }
  }
  return source;
}

interface Sheet {
  size: number;
  sample: ArtworkSampler;
  out: Float32Array;
}

function sheet(size: number): Sheet {
  const source = makeArtwork(size, size);
  const sample: ArtworkSampler = (u, v): Rgb => {
    const x = Math.min(size - 1, Math.max(0, Math.floor(u * size)));
    const y = Math.min(size - 1, Math.max(0, Math.floor(v * size)));
    const i = (y * size + x) * 3;
    return { r: source[i] ?? 1, g: source[i + 1] ?? 1, b: source[i + 2] ?? 1 };
  };
  return { size, sample, out: new Float32Array(size * size * 3) };
}

// Print a whole sheet into its buffer. The checksum folds the result
// in so the work cannot be optimised away, and so a bench that starts
// producing NaNs says so instead of reporting a suspiciously fast time.
let checksum = 0;
function printSheet({ size, sample, out }: Sheet, params: PressParams) {
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const printed = compositePixel(sample, x, y, size, size, params);
      const i = (y * size + x) * 3;
      out[i] = printed.r;
      out[i + 1] = printed.g;
      out[i + 2] = printed.b;
    }
  }
  checksum += (out[0] ?? 0) + (out[out.length >> 1] ?? 0) + (out[out.length - 1] ?? 0);
  if (!Number.isFinite(checksum)) throw new Error('composite produced NaN');
}

const small = sheet(96);
const medium = sheet(192);
const large = sheet(256);

describe('CPU composite grid', () => {
  bench('print 96x96 sheet, offset press', () => {
    printSheet(small, createPress('offset'));
  });

  bench('print 192x192 sheet, offset press', () => {
    printSheet(medium, createPress('offset'));
  });

  bench('print 256x256 sheet, offset press', () => {
    printSheet(large, createPress('offset'));
  });

  bench('print 192x192 sheet, riso (FM screen, plates adrift)', () => {
    printSheet(medium, createPress('riso'));
  });

  bench('print 192x192 sheet, newsprint (coarse screen, thirsty stock)', () => {
    printSheet(medium, createPress('newsprint'));
  });
});
