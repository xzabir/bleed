// The press as a whole, through its CPU twin.
//
// `compositePixel` is the shader's model on the CPU — separate,
// misregister, screen, starve, lay ink on paper — so these tests can
// assert on printed pixels without a GPU. The ground truths: printed
// colour always lands in range, a registration offset really does move
// where a plate samples the artwork, starving the press really does
// thin the coverage, and a preset saved to JSON loads back as the
// same press, printing the same sheet.

import { describe, expect, it } from 'vitest';

import type { Rgb } from '../src/core/color.js';
import { starvationFactor, starvationNoise } from '../src/core/ink.js';
import {
  clampParams,
  createPress,
  DEFAULT_PARAMS,
  PRESET_NAMES,
} from '../src/core/press.js';
import { compositePixel, pressCharacter } from '../src/core/renderer.js';
import type { PartialPressParams, PressParams } from '../src/core/types.js';
import { exportPresetJSON, parsePreset, PresetError } from '../src/exporters/preset.js';

// A press with every imperfection turned down, so one dial at a time
// can be turned up and its effect measured on its own.
function quietPress(overrides: PartialPressParams = {}): PressParams {
  return createPress('offset', {
    seed: 7,
    registration: 0,
    screenFrequency: 90, // a 6px cell
    inkBleed: 0,
    absorption: 0,
    fibre: 0,
    rollerBanding: 0,
    starvation: 0,
    ...overrides,
  });
}

const luminance = (rgb: Rgb) => (rgb.r + rgb.g + rgb.b) / 3;

// Mean printed colour of a flat patch of artwork.
function meanPrint(colour: Rgb, params: PressParams, size = 96): Rgb {
  const sum = { r: 0, g: 0, b: 0 };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const printed = compositePixel(colour, x, y, size, size, params);
      sum.r += printed.r;
      sum.g += printed.g;
      sum.b += printed.b;
    }
  }
  return {
    r: sum.r / (size * size),
    g: sum.g / (size * size),
    b: sum.b / (size * size),
  };
}

describe('compositePixel', () => {
  it('always lands within 0..1, however the dials are set', () => {
    const setups: PressParams[] = [
      ...PRESET_NAMES.map((name) => createPress(name)),
      quietPress({
        registration: 1,
        inkBleed: 1,
        absorption: 1,
        fibre: 1,
        rollerBanding: 1,
        starvation: 1,
        screenFrequency: 300,
      }),
      quietPress({ halftone: 'fm', starvation: 1, inkBleed: 1, fibre: 1 }),
      quietPress({ screenFrequency: 10, absorption: 1 }),
    ];
    const colours: Rgb[] = [
      { r: 0, g: 0, b: 0 },
      { r: 1, g: 1, b: 1 },
      { r: 1, g: 0, b: 0 },
      { r: 0, g: 1, b: 1 },
      { r: 0.5, g: 0.5, b: 0.5 },
      { r: 0.9, g: 0.2, b: 0.6 },
    ];
    let lo = Infinity;
    let hi = -Infinity;
    for (const params of setups) {
      for (const colour of colours) {
        for (let y = 0; y < 48; y += 5) {
          for (let x = 0; x < 48; x += 5) {
            const printed = compositePixel(colour, x, y, 48, 48, params);
            lo = Math.min(lo, printed.r, printed.g, printed.b);
            hi = Math.max(hi, printed.r, printed.g, printed.b);
          }
        }
      }
    }
    expect(Number.isFinite(lo)).toBe(true);
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(1);
  }, 20000);

  it('prints white artwork as (nearly) bare paper', () => {
    const printed = meanPrint({ r: 1, g: 1, b: 1 }, quietPress());
    const [pr, pg, pb] = DEFAULT_PARAMS.paper;
    expect(Math.abs(printed.r - pr)).toBeLessThan(0.07);
    expect(Math.abs(printed.g - pg)).toBeLessThan(0.07);
    expect(Math.abs(printed.b - pb)).toBeLessThan(0.07);
    expect(luminance(printed)).toBeGreaterThan(0.85);
  }, 20000);

  it('prints black dark, and mid grey in between', () => {
    const white = luminance(meanPrint({ r: 1, g: 1, b: 1 }, quietPress()));
    const grey = luminance(meanPrint({ r: 0.5, g: 0.5, b: 0.5 }, quietPress()));
    const black = luminance(meanPrint({ r: 0, g: 0, b: 0 }, quietPress()));
    expect(black).toBeLessThan(0.3);
    expect(grey).toBeGreaterThan(black);
    expect(grey).toBeLessThan(white);
  }, 20000);

  it('keeps a cyan patch recognisably cyan', () => {
    const printed = meanPrint({ r: 0, g: 1, b: 1 }, quietPress());
    expect(printed.g).toBeGreaterThan(printed.r + 0.2);
    expect(printed.b).toBeGreaterThan(printed.r + 0.2);
  }, 20000);

  it('is deterministic: same seed, same sheet', () => {
    const params = createPress('riso', { seed: 42 });
    const a = compositePixel({ r: 0.8, g: 0.3, b: 0.2 }, 37, 61, 96, 96, params);
    const b = compositePixel({ r: 0.8, g: 0.3, b: 0.2 }, 37, 61, 96, 96, params);
    expect(a).toEqual(b);
  });

  it('a new seed pulls a different impression', () => {
    const colour = { r: 0.6, g: 0.4, b: 0.3 };
    let differing = 0;
    let sampled = 0;
    for (let y = 0; y < 64; y += 4) {
      for (let x = 0; x < 64; x += 4) {
        sampled++;
        const a = compositePixel(
          colour,
          x,
          y,
          64,
          64,
          createPress('riso', { seed: 7 }),
        );
        const b = compositePixel(
          colour,
          x,
          y,
          64,
          64,
          createPress('riso', { seed: 8 }),
        );
        if (Math.abs(luminance(a) - luminance(b)) > 0.01) differing++;
      }
    }
    expect(differing / sampled).toBeGreaterThan(0.2);
  }, 20000);
});

describe('registration', () => {
  it('each plate drifts its own way, and black sits closest to true', () => {
    const { offsets } = pressCharacter(7);
    const seen = new Set(
      Object.values(offsets).map((o) => `${o.x.toFixed(4)},${o.y.toFixed(4)}`),
    );
    expect(seen.size).toBe(4);
    for (const offset of Object.values(offsets)) {
      expect(Math.hypot(offset.x, offset.y)).toBeGreaterThan(0);
    }

    // On average across impressions, the black plate — the one that
    // carries the drawing — is held tighter than the colour plates.
    const meanReach = { c: 0, m: 0, y: 0, k: 0 };
    const impressions = 60;
    for (let seed = 0; seed < impressions; seed++) {
      const character = pressCharacter(seed);
      for (const channel of ['c', 'm', 'y', 'k'] as const) {
        const offset = character.offsets[channel];
        meanReach[channel] += Math.hypot(offset.x, offset.y) / impressions;
      }
    }
    expect(meanReach.k).toBeLessThan(meanReach.c);
    expect(meanReach.k).toBeLessThan(meanReach.m);
    expect(meanReach.k).toBeLessThan(meanReach.y);
  });

  it('the same seed re-rolls the same drift; a new seed moves the plates', () => {
    expect(pressCharacter(7)).toEqual(pressCharacter(7));
    expect(pressCharacter(8).offsets).not.toEqual(pressCharacter(7).offsets);
  });

  it('a registration offset shifts where each channel samples the artwork', () => {
    const size = 96;
    const x = 48;
    const y = 48;

    const inRegister: [number, number][] = [];
    compositePixel(
      (u, v) => {
        inRegister.push([u, v]);
        return { r: 0.5, g: 0.5, b: 0.5 };
      },
      x,
      y,
      size,
      size,
      quietPress({ registration: 0 }),
    );
    // Plates in agreement: every plate reads the pixel where it stands.
    for (const [u, v] of inRegister) {
      expect(u).toBeCloseTo((x + 0.5) / size, 9);
      expect(v).toBeCloseTo((y + 0.5) / size, 9);
    }

    const drifted: [number, number][] = [];
    compositePixel(
      (u, v) => {
        drifted.push([u, v]);
        return { r: 0.5, g: 0.5, b: 0.5 };
      },
      x,
      y,
      size,
      size,
      quietPress({ registration: 1 }),
    );
    // Full registration error is 8px end to end, each plate shifted by
    // its own drift. Every plate's shifted sample point must appear.
    const { offsets } = pressCharacter(7);
    for (const channel of ['c', 'm', 'y', 'k'] as const) {
      const expectedU = (x + 0.5 + offsets[channel].x * 8) / size;
      const expectedV = (y + 0.5 + offsets[channel].y * 8) / size;
      const found = drifted.some(
        ([u, v]) => Math.abs(u - expectedU) < 1e-9 && Math.abs(v - expectedV) < 1e-9,
      );
      expect(found, `plate ${channel} samples at its drift`).toBe(true);
    }
    // And the plates no longer agree with each other.
    const distinct = new Set(
      drifted.map(([u, v]) => `${u.toFixed(4)},${v.toFixed(4)}`),
    );
    expect(distinct.size).toBeGreaterThan(1);
  });

  it('misregistration fringes a hard edge that was clean in register', () => {
    // Cyan artwork left of the middle, blank right of it.
    const edge = (u: number): Rgb =>
      u < 0.5 ? { r: 0, g: 1, b: 1 } : { r: 1, g: 1, b: 1 };
    const size = 96;
    let fringe = 0;
    for (let y = 8; y < size - 8; y += 4) {
      for (let x = size / 2 - 10; x < size / 2 + 10; x++) {
        const clean = compositePixel(edge, x, y, size, size, quietPress());
        const drifted = compositePixel(
          edge,
          x,
          y,
          size,
          size,
          quietPress({ registration: 1 }),
        );
        if (Math.abs(luminance(clean) - luminance(drifted)) > 0.02) fringe++;
      }
    }
    expect(fringe).toBeGreaterThan(0);
  }, 20000);
});

describe('ink starvation', () => {
  it('the starvation field stays within 0..1 and is seeded', () => {
    let lo = Infinity;
    let hi = -Infinity;
    let deterministic = true;
    for (let j = 0; j <= 40; j++) {
      for (let i = 0; i <= 40; i++) {
        const value = starvationNoise(i / 40, j / 40, 7);
        lo = Math.min(lo, value);
        hi = Math.max(hi, value);
        if (starvationNoise(i / 40, j / 40, 7) !== value) deterministic = false;
      }
    }
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(1);
    expect(deterministic).toBe(true);
  });

  it('a well-fed press keeps full density; a starved one thins it', () => {
    let fedMin = Infinity;
    let starvedSum = 0;
    let starvedMin = Infinity;
    let sampled = 0;
    for (let j = 0; j <= 40; j++) {
      for (let i = 0; i <= 40; i++) {
        sampled++;
        fedMin = Math.min(fedMin, starvationFactor(i / 40, j / 40, 0, 7));
        const factor = starvationFactor(i / 40, j / 40, 1, 7);
        starvedSum += factor;
        starvedMin = Math.min(starvedMin, factor);
        expect(factor).toBeLessThanOrEqual(1);
      }
    }
    expect(fedMin).toBe(1);
    expect(starvedSum / sampled).toBeLessThan(0.98);
    // Even the driest patch keeps a floor of ink.
    expect(starvedMin).toBeGreaterThanOrEqual(0.22 - 1e-9);
  });

  it('starving the press reduces coverage: the print comes out paler', () => {
    for (const colour of [
      { r: 0.5, g: 0.5, b: 0.5 },
      { r: 0.8, g: 0.2, b: 0.2 },
      { r: 0.2, g: 0.2, b: 0.8 },
    ]) {
      const fed = luminance(meanPrint(colour, quietPress({ starvation: 0 })));
      const starved = luminance(meanPrint(colour, quietPress({ starvation: 1 })));
      expect(starved).toBeGreaterThan(fed + 0.01);
    }
  }, 30000);

  it('coverage falls off gradually, not in one step', () => {
    const grey = { r: 0.5, g: 0.5, b: 0.5 };
    const levels = [0, 0.5, 1].map((starvation) =>
      luminance(meanPrint(grey, quietPress({ starvation }))),
    );
    expect(levels[1] ?? 0).toBeGreaterThan(levels[0] ?? 0);
    expect(levels[2] ?? 0).toBeGreaterThan(levels[1] ?? 0);
  }, 30000);
});

describe('presets', () => {
  it.each(PRESET_NAMES)('the %s machine survives a save/load round-trip', (name) => {
    const params = createPress(name);
    expect(parsePreset(exportPresetJSON(params))).toEqual(params);
  });

  it('a hand-set press survives the round-trip unchanged', () => {
    const setup = createPress('riso', {
      seed: 42,
      registration: 0.9,
      starvation: 0.6,
      screenFrequency: 110,
      inks: { k: 0.5 },
    });
    expect(parsePreset(exportPresetJSON(setup))).toEqual(setup);
    expect(parsePreset(exportPresetJSON(setup, { name: 'poster run' }))).toEqual(setup);
  });

  it('the same settings always write the same preset file', () => {
    const setup = createPress('newsprint', { seed: 1234 });
    expect(exportPresetJSON(setup)).toBe(exportPresetJSON({ ...setup }));
  });

  it('a bare params object loads as a hand-written recipe', () => {
    const setup = createPress('photocopier', { seed: 5 });
    expect(parsePreset(JSON.stringify(setup))).toEqual(setup);
    expect(parsePreset(setup)).toEqual(setup);
  });

  it('a round-tripped preset prints the identical sheet', () => {
    const setup = createPress('riso', { seed: 2024, starvation: 0.55 });
    const restored = parsePreset(exportPresetJSON(setup));
    const colour = { r: 0.7, g: 0.25, b: 0.4 };
    for (const [x, y] of [
      [8, 8],
      [40, 70],
      [88, 31],
    ] as const) {
      expect(compositePixel(colour, x, y, 96, 96, restored)).toEqual(
        compositePixel(colour, x, y, 96, 96, setup),
      );
    }
  });

  it('a preset that cannot be trusted is refused, with reasons', () => {
    expect(() => parsePreset('not json')).toThrow(PresetError);
    expect(() => parsePreset('{"seed": 7}')).toThrow(PresetError);
    const wild = { ...createPress('offset'), starvation: 4 };
    expect(() => parsePreset(JSON.stringify(wild))).toThrow(PresetError);
  });

  it('dials are clamped onto their scales when a press is set up', () => {
    const params = clampParams({
      registration: 4,
      starvation: -1,
      screenFrequency: 9999,
    });
    expect(params.registration).toBe(1);
    expect(params.starvation).toBe(0);
    expect(params.screenFrequency).toBe(300);
    // Missing dials keep the default press's settings.
    expect(params.seed).toBe(DEFAULT_PARAMS.seed);
    expect(params.halftone).toBe(DEFAULT_PARAMS.halftone);
  });

  it('asking for a machine that does not exist is a mistake, not a clamp', () => {
    expect(() => createPress('letterpress' as never)).toThrow(RangeError);
  });
});
