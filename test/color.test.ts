// Colour separation, pinned down.
//
// RGB artwork is separated into cyan, magenta, yellow and black plates
// before anything else happens on press, so the separation has to be
// boringly correct: white is no ink at all, black is the black plate
// alone, and a colour separated and recombined comes back as itself.

import { describe, expect, it } from 'vitest';

import {
  applyDotGain,
  cmykToRgb,
  compensateDotGain,
  INK_CHANNELS,
  layInk,
  mixInks,
  PRINT_ORDER,
  rgbFromHex,
  rgbToCmyk,
  rgbToHex,
  totalInkCoverage,
  type Cmyk,
  type Rgb,
} from '../src/core/color.js';
import { DEFAULT_PAPER_TINT } from '../src/core/paper.js';

function expectRgbClose(actual: Rgb, expected: Rgb, tol = 1e-9) {
  expect(Math.abs(actual.r - expected.r), 'r').toBeLessThanOrEqual(tol);
  expect(Math.abs(actual.g - expected.g), 'g').toBeLessThanOrEqual(tol);
  expect(Math.abs(actual.b - expected.b), 'b').toBeLessThanOrEqual(tol);
}

function expectCmykClose(actual: Cmyk, expected: Cmyk, tol = 1e-9) {
  for (const channel of INK_CHANNELS) {
    expect(Math.abs(actual[channel] - expected[channel]), channel).toBeLessThanOrEqual(
      tol,
    );
  }
}

describe('rgbToCmyk', () => {
  it('separates white as no ink on any plate', () => {
    expectCmykClose(rgbToCmyk({ r: 1, g: 1, b: 1 }), { c: 0, m: 0, y: 0, k: 0 });
  });

  it('separates black as the black plate alone', () => {
    expectCmykClose(rgbToCmyk({ r: 0, g: 0, b: 0 }), { c: 0, m: 0, y: 0, k: 1 });
  });

  it.each([
    ['cyan', { r: 0, g: 1, b: 1 }, { c: 1, m: 0, y: 0, k: 0 }],
    ['magenta', { r: 1, g: 0, b: 1 }, { c: 0, m: 1, y: 0, k: 0 }],
    ['yellow', { r: 1, g: 1, b: 0 }, { c: 0, m: 0, y: 1, k: 0 }],
    ['red', { r: 1, g: 0, b: 0 }, { c: 0, m: 1, y: 1, k: 0 }],
    ['green', { r: 0, g: 1, b: 0 }, { c: 1, m: 0, y: 1, k: 0 }],
    ['blue', { r: 0, g: 0, b: 1 }, { c: 1, m: 1, y: 0, k: 0 }],
  ] as [string, Rgb, Cmyk][])(
    'separates %s onto its own plates',
    (_name, rgb, cmyk) => {
      expectCmykClose(rgbToCmyk(rgb), cmyk);
    },
  );

  it('carries a neutral grey on the black plate only', () => {
    for (const tone of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      expectCmykClose(rgbToCmyk({ r: tone, g: tone, b: tone }), {
        c: 0,
        m: 0,
        y: 0,
        k: 1 - tone,
      });
    }
  });

  it('always leaves one process plate empty (full black extraction)', () => {
    // The strongest channel is carried by K, so its complementary
    // plate has nothing to print.
    let worst = 0;
    for (let r = 0; r <= 1.0001; r += 0.1) {
      for (let g = 0; g <= 1.0001; g += 0.1) {
        for (let b = 0; b <= 1.0001; b += 0.1) {
          const plates = rgbToCmyk({ r, g, b });
          worst = Math.max(worst, Math.min(plates.c, plates.m, plates.y));
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(1e-9);
  });

  it('keeps every plate within 0..1 across the colour cube', () => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let r = 0; r <= 1.0001; r += 0.05) {
      for (let g = 0; g <= 1.0001; g += 0.05) {
        for (let b = 0; b <= 1.0001; b += 0.05) {
          const plates = rgbToCmyk({ r, g, b });
          for (const channel of INK_CHANNELS) {
            lo = Math.min(lo, plates[channel]);
            hi = Math.max(hi, plates[channel]);
          }
        }
      }
    }
    expect(Number.isFinite(lo)).toBe(true);
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(1);
  });

  it('clamps out-of-range input instead of inventing ink', () => {
    expectCmykClose(rgbToCmyk({ r: 2, g: 1, b: 1 }), { c: 0, m: 0, y: 0, k: 0 });
    expectCmykClose(rgbToCmyk({ r: -1, g: -1, b: -1 }), { c: 0, m: 0, y: 0, k: 1 });
  });

  it('with black generation off, CMY muddles through alone', () => {
    // No black plate: grey becomes equal CMY, the three-colour riso way.
    expectCmykClose(rgbToCmyk({ r: 0.5, g: 0.5, b: 0.5 }, 0), {
      c: 0.5,
      m: 0.5,
      y: 0.5,
      k: 0,
    });
    expectCmykClose(rgbToCmyk({ r: 0, g: 0, b: 0 }, 0), { c: 1, m: 1, y: 1, k: 0 });
  });

  it('partial black generation splits the grey between CMY and K', () => {
    const plates = rgbToCmyk({ r: 0.4, g: 0.4, b: 0.4 }, 0.5);
    expect(plates.k).toBeCloseTo(0.3, 9);
    expect(plates.c).toBeGreaterThan(0);
    expect(plates.c).toBeCloseTo(plates.m, 9);
    expect(plates.m).toBeCloseTo(plates.y, 9);
    // Whatever the split, it still recombines to the same grey.
    expectRgbClose(cmykToRgb(plates), { r: 0.4, g: 0.4, b: 0.4 }, 1e-9);
  });
});

describe('cmykToRgb', () => {
  it.each([
    ['no ink is paper white', { c: 0, m: 0, y: 0, k: 0 }, { r: 1, g: 1, b: 1 }],
    ['full black plate is black', { c: 0, m: 0, y: 0, k: 1 }, { r: 0, g: 0, b: 0 }],
    [
      'half black plate is mid grey',
      { c: 0, m: 0, y: 0, k: 0.5 },
      { r: 0.5, g: 0.5, b: 0.5 },
    ],
    ['cyan plate alone', { c: 1, m: 0, y: 0, k: 0 }, { r: 0, g: 1, b: 1 }],
    ['magenta plate alone', { c: 0, m: 1, y: 0, k: 0 }, { r: 1, g: 0, b: 1 }],
    ['yellow plate alone', { c: 0, m: 0, y: 1, k: 0 }, { r: 1, g: 1, b: 0 }],
    ['rich black stays black', { c: 0.6, m: 0.4, y: 0.4, k: 1 }, { r: 0, g: 0, b: 0 }],
  ] as [string, Cmyk, Rgb][])('%s', (_name, cmyk, rgb) => {
    expectRgbClose(cmykToRgb(cmyk), rgb);
  });

  it('darkens monotonically as any single plate fills', () => {
    for (const channel of INK_CHANNELS) {
      let previous = Infinity;
      for (let amount = 0; amount <= 1.0001; amount += 0.1) {
        const plates: Cmyk = { c: 0.2, m: 0.2, y: 0.2, k: 0.1 };
        plates[channel] = amount;
        const rgb = cmykToRgb(plates);
        const luminance = rgb.r + rgb.g + rgb.b;
        expect(luminance).toBeLessThanOrEqual(previous + 1e-12);
        previous = luminance;
      }
    }
  });
});

describe('separation round-trip', () => {
  it('rgb -> cmyk -> rgb returns the original colour on a grid', () => {
    let worst = 0;
    for (let r = 0; r <= 1.0001; r += 0.1) {
      for (let g = 0; g <= 1.0001; g += 0.1) {
        for (let b = 0; b <= 1.0001; b += 0.1) {
          const back = cmykToRgb(rgbToCmyk({ r, g, b }));
          worst = Math.max(
            worst,
            Math.abs(back.r - r),
            Math.abs(back.g - g),
            Math.abs(back.b - b),
          );
        }
      }
    }
    expect(worst).toBeLessThan(1e-6);
  });

  it('round-trips a seeded scatter of colours, corners included', () => {
    // Small deterministic LCG: the same scatter on every machine.
    let state = 0x2f6e2b1;
    const next = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const colours: Rgb[] = [
      { r: 0, g: 0, b: 0 },
      { r: 1, g: 1, b: 1 },
      { r: 1, g: 0, b: 0 },
      { r: 0.001, g: 0.002, b: 0.003 },
      { r: 0.999, g: 0.5, b: 0.001 },
    ];
    for (let i = 0; i < 500; i++) {
      colours.push({ r: next(), g: next(), b: next() });
    }
    for (const rgb of colours) {
      expectRgbClose(cmykToRgb(rgbToCmyk(rgb)), rgb, 1e-6);
    }
  });

  it('cmyk -> rgb -> cmyk is stable for canonical separations', () => {
    // CMYK is not unique in general — grey can move between K and CMY —
    // but a separation with one process plate empty is the canonical
    // form the press produces, and that form must survive the trip.
    for (let c = 0; c <= 1.0001; c += 0.2) {
      for (let m = 0; m <= 1.0001; m += 0.2) {
        // (k = 1 is excluded: full black swallows the other plates,
        // and no separation can recover what never reached the paper.)
        for (let k = 0; k <= 0.8001; k += 0.2) {
          const plates: Cmyk = { c, m, y: 0, k };
          expectCmykClose(rgbToCmyk(cmykToRgb(plates)), plates, 1e-6);
        }
      }
    }
  });
});

describe('laying ink on paper', () => {
  it('prints in press order: yellow, magenta, cyan, black', () => {
    expect(PRINT_ORDER).toEqual(['y', 'm', 'c', 'k']);
  });

  it('no ink leaves the bare sheet', () => {
    expectRgbClose(mixInks({ c: 0, m: 0, y: 0, k: 0 }), DEFAULT_PAPER_TINT);
    expectRgbClose(layInk(DEFAULT_PAPER_TINT, 'k', 0), DEFAULT_PAPER_TINT);
  });

  it('a full black plate prints near-black, not a hole in the paper', () => {
    const printed = mixInks({ c: 0, m: 0, y: 0, k: 1 });
    expect(printed.r).toBeLessThan(0.15);
    expect(printed.g).toBeLessThan(0.15);
    expect(printed.b).toBeLessThan(0.15);
    expect(printed.r).toBeGreaterThan(0);
  });

  it('overlapping inks darken subtractively', () => {
    const cyanOnly = mixInks({ c: 1, m: 0, y: 0, k: 0 });
    const cyanMagenta = mixInks({ c: 1, m: 1, y: 0, k: 0 });
    const all = mixInks({ c: 1, m: 1, y: 1, k: 1 });
    const luminance = (rgb: Rgb) => rgb.r + rgb.g + rgb.b;
    expect(luminance(cyanMagenta)).toBeLessThan(luminance(cyanOnly));
    expect(luminance(all)).toBeLessThan(luminance(cyanMagenta));
    // Cyan over paper: red is absorbed, green and blue survive.
    expect(cyanOnly.g).toBeGreaterThan(cyanOnly.r + 0.2);
    expect(cyanOnly.b).toBeGreaterThan(cyanOnly.r + 0.2);
  });

  it('mixed ink stays within 0..1 at the extremes', () => {
    for (const plates of [
      { c: 1, m: 1, y: 1, k: 1 },
      { c: 2, m: -1, y: 0.5, k: 3 },
      { c: 0.5, m: 0.5, y: 0.5, k: 0.5 },
    ]) {
      const printed = mixInks(plates, { dotGain: 1, density: 1.15 });
      for (const value of [printed.r, printed.g, printed.b]) {
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });

  it('total ink coverage sums the plates', () => {
    expect(totalInkCoverage({ c: 0, m: 0, y: 0, k: 0 })).toBe(0);
    expect(totalInkCoverage({ c: 1, m: 1, y: 1, k: 1 })).toBe(4);
    expect(totalInkCoverage({ c: 0.25, m: 0.5, y: 0.75, k: 0.1 })).toBeCloseTo(1.6, 9);
  });
});

describe('dot gain', () => {
  it('leaves the ends alone and lifts the mid-tone most', () => {
    expect(applyDotGain(0, 0.6)).toBe(0);
    expect(applyDotGain(1, 0.6)).toBe(1);
    expect(applyDotGain(0.5, 0.6)).toBeCloseTo(0.65, 9);
    expect(applyDotGain(0.5, 0)).toBe(0.5);
  });

  it('compensation undoes the gain', () => {
    for (const gain of [0.1, 0.3, 0.6, 1]) {
      for (let tone = 0; tone <= 1.0001; tone += 0.05) {
        expect(applyDotGain(compensateDotGain(tone, gain), gain)).toBeCloseTo(tone, 6);
      }
    }
  });
});

describe('hex colours', () => {
  it('round-trips through hex', () => {
    expect(rgbToHex({ r: 1, g: 0, b: 0 })).toBe('#ff0000');
    expectRgbClose(rgbFromHex('#00aeef'), {
      r: 0,
      g: 0xae / 255,
      b: 0xef / 255,
    });
    expectRgbClose(rgbFromHex(rgbToHex({ r: 0.2, g: 0.4, b: 0.6 })), {
      r: Math.round(0.2 * 255) / 255,
      g: Math.round(0.4 * 255) / 255,
      b: Math.round(0.6 * 255) / 255,
    });
  });

  it('refuses a colour that is not hex', () => {
    expect(() => rgbFromHex('magenta-ish')).toThrow();
  });
});
