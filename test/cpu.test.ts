// The CPU press: backend choice, whole-sheet printing, banded
// printing, and the pixel sampler the fallback feeds on.

import { describe, expect, it } from 'vitest';
import {
  compositePixel,
  pressBackend,
  renderPressPixels,
  renderPressRows,
  samplerFromPixels,
} from '../src/core/renderer.js';
import { scaledCpuParams } from '../src/press/cpu-press.js';
import type { PressParams } from '../src/core/types.js';

const params: PressParams = {
  seed: 7,
  registration: 0.2,
  halftone: 'am',
  screenFrequency: 90,
  inkBleed: 0.3,
  absorption: 0.4,
  fibre: 0.3,
  rollerBanding: 0.2,
  starvation: 0.1,
  paper: [0.98, 0.97, 0.94],
  inks: { c: 0.95, m: 0.95, y: 0.92, k: 0.96 },
};

describe('pressBackend', () => {
  it('prints on the GPU when WebGL2 is there', () => {
    expect(pressBackend(true)).toBe('webgl2');
  });

  it('falls back to the CPU press when it is not', () => {
    expect(pressBackend(false)).toBe('cpu');
  });
});

describe('renderPressPixels', () => {
  it('is compositePixel, sheet-wide', () => {
    const colour = { r: 0.75, g: 0.3, b: 0.25 };
    const sheet = renderPressPixels(colour, 24, 18, params);
    expect(sheet).toHaveLength(24 * 18 * 4);
    for (const [x, y] of [
      [0, 0],
      [11, 9],
      [23, 17],
    ] as const) {
      const pixel = compositePixel(colour, x, y, 24, 18, params);
      const i = (y * 24 + x) * 4;
      expect(sheet[i]).toBe(Math.round(pixel.r * 255));
      expect(sheet[i + 1]).toBe(Math.round(pixel.g * 255));
      expect(sheet[i + 2]).toBe(Math.round(pixel.b * 255));
      expect(sheet[i + 3]).toBe(255);
    }
  });

  it('bands reassemble into the whole sheet', () => {
    const colour = { r: 0.2, g: 0.5, b: 0.8 };
    const whole = renderPressPixels(colour, 16, 20, params);
    const top = renderPressRows(colour, 16, 20, params, 0, 7);
    const rest = renderPressRows(colour, 16, 20, params, 7, 20);
    expect([...top, ...rest]).toEqual([...whole]);
    expect(renderPressRows(colour, 16, 20, params, 20, 20)).toHaveLength(0);
  });

  it('the dials and the seed move the CPU sheet too', () => {
    const colour = { r: 0.6, g: 0.4, b: 0.3 };
    const base = renderPressPixels(colour, 32, 32, params);
    const starved = renderPressPixels(colour, 32, 32, {
      ...params,
      starvation: 1,
    });
    const reseeded = renderPressPixels(colour, 32, 32, { ...params, seed: 99 });
    const fm = renderPressPixels(colour, 32, 32, { ...params, halftone: 'fm' });
    expect([...starved]).not.toEqual([...base]);
    expect([...reseeded]).not.toEqual([...base]);
    expect([...fm]).not.toEqual([...base]);
  });
});

describe('samplerFromPixels', () => {
  // 2x1: black, then white.
  const data = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
  const sample = samplerFromPixels(data, 2, 1);

  it('reads texel centres back', () => {
    expect(sample(0.25, 0.5).r).toBeCloseTo(0);
    expect(sample(0.75, 0.5).r).toBeCloseTo(1);
  });

  it('blends between texels and clamps at the edges', () => {
    expect(sample(0.5, 0.5).r).toBeCloseTo(0.5);
    expect(sample(-1, 0.5).r).toBeCloseTo(0);
    expect(sample(2, 0.5).r).toBeCloseTo(1);
  });
});

describe('scaledCpuParams', () => {
  it('scales pixel-measured dials with the sheet', () => {
    const scaled = scaledCpuParams(params, 360, 1200);
    expect(scaled.registration).toBeCloseTo(params.registration * 0.3);
    expect(scaled.screenFrequency).toBeCloseTo(params.screenFrequency / 0.3);
    // The rest of the setup rides along untouched.
    expect(scaled.seed).toBe(params.seed);
    expect(scaled.starvation).toBe(params.starvation);
    expect(scaled.inks).toEqual(params.inks);
  });
});
