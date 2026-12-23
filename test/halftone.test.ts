// Halftone screens, measured rather than eyeballed.
//
// Two families of screen: AM clustered dots at the classic process
// angles, and FM stochastic microdots scattered by a seeded hash. Both
// are held to the same ground truth — a patch asked to print at 25%
// should end up roughly a quarter covered, and so on — and the AM
// plates must each sit at their own angle, or the rosette collapses
// into moire.

import { describe, expect, it } from 'vitest';

import {
  amThreshold,
  amThresholdAtAngle,
  cellFromLpi,
  fmThreshold,
  normaliseChannel,
  SCREEN_ANGLES_DEG,
  SCREEN_ANGLES_RAD,
  screenedCoverage,
  screenValue,
  type InkChannel,
} from '../src/core/halftone.js';

const CHANNELS: InkChannel[] = ['c', 'm', 'y', 'k'];
const FREQ = 1 / 6; // a 6px cell

// Fraction of a patch where the plate tone beats the screen threshold,
// i.e. where ink actually lands.
function amCoverage(tone: number, channel: InkChannel, size = 200): number {
  // Sample off the pixel lattice: the yellow screen sits at 0 degrees,
  // axis-aligned with a 6px cell, so integer samples alias against it
  // and misreport its coverage. An irrational-ish step reads the
  // threshold field itself, not the lattice.
  let inked = 0;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      if (tone > amThreshold(channel, i * 1.37 + 0.31, j * 1.37 + 0.73, FREQ)) {
        inked++;
      }
    }
  }
  return inked / (size * size);
}

function fmCoverage(
  tone: number,
  channel: InkChannel,
  seed: number,
  size = 300,
): number {
  let inked = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (tone > fmThreshold(channel, x, y, seed)) inked++;
    }
  }
  return inked / (size * size);
}

describe('AM screen angles per channel', () => {
  it('uses the classic process angles: C 15, M 75, Y 0, K 45', () => {
    expect(SCREEN_ANGLES_DEG).toEqual({ c: 15, m: 75, y: 0, k: 45 });
    for (const channel of CHANNELS) {
      expect(SCREEN_ANGLES_RAD[channel]).toBeCloseTo(
        (SCREEN_ANGLES_DEG[channel] * Math.PI) / 180,
        12,
      );
    }
  });

  it('gives every plate its own angle', () => {
    expect(new Set(Object.values(SCREEN_ANGLES_DEG)).size).toBe(4);
  });

  it('keeps plates at least 15 degrees apart (mod 90) so they rosette, not moire', () => {
    const angles = Object.values(SCREEN_ANGLES_DEG);
    for (let i = 0; i < angles.length; i++) {
      for (let j = i + 1; j < angles.length; j++) {
        const apart = Math.abs((angles[i] ?? 0) - (angles[j] ?? 0)) % 90;
        expect(Math.min(apart, 90 - apart)).toBeGreaterThanOrEqual(15);
      }
    }
  });

  it('each plate screens at its own angle, not a shared one', () => {
    for (const channel of CHANNELS) {
      for (const [x, y] of [
        [3, 7],
        [40, 12],
        [101, 55],
      ] as const) {
        expect(amThreshold(channel, x, y, FREQ)).toBe(
          amThresholdAtAngle(x, y, FREQ, SCREEN_ANGLES_RAD[channel]),
        );
      }
    }
    // And the fields genuinely differ from plate to plate.
    let differing = 0;
    const size = 120;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (amThreshold('c', x, y, FREQ) !== amThreshold('m', x, y, FREQ)) differing++;
      }
    }
    expect(differing / (size * size)).toBeGreaterThan(0.9);
  });
});

describe('AM clustered-dot screen', () => {
  it('returns thresholds within 0..1 on every plate', () => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const channel of CHANNELS) {
      for (let y = 0; y < 120; y += 3) {
        for (let x = 0; x < 120; x += 3) {
          const t = amThreshold(channel, x, y, FREQ);
          lo = Math.min(lo, t);
          hi = Math.max(hi, t);
        }
      }
    }
    expect(Number.isFinite(lo)).toBe(true);
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(1);
  });

  // The cosine screen's threshold distribution is not uniform, so
  // quarter and three-quarter tones land a few points off nominal —
  // dots grow faster than the tone at the dark end. Within eight
  // points is honest; a screen that printed 25% as 5% or 60% would
  // fail here, as it should.
  it.each(CHANNELS)(
    'plate %s covers roughly the asked tone (25/50/75%%)',
    (channel) => {
      expect(Math.abs(amCoverage(0.25, channel) - 0.25)).toBeLessThan(0.08);
      expect(Math.abs(amCoverage(0.5, channel) - 0.5)).toBeLessThan(0.02);
      expect(Math.abs(amCoverage(0.75, channel) - 0.75)).toBeLessThan(0.08);
    },
  );

  it('covers nothing at 0% and (nearly) everything at 100%', () => {
    expect(amCoverage(0, 'k')).toBe(0);
    expect(amCoverage(1, 'k')).toBeGreaterThan(0.99);
  });

  it('coverage grows monotonically with tone', () => {
    let previous = -1;
    for (let tone = 0; tone <= 1.0001; tone += 0.05) {
      const coverage = amCoverage(tone, 'c', 140);
      expect(coverage).toBeGreaterThanOrEqual(previous);
      previous = coverage;
    }
  });

  it('is symmetric: coverage(t) + coverage(1 - t) is the whole patch', () => {
    for (const tone of [0.1, 0.25, 0.4]) {
      const sum = amCoverage(tone, 'k') + amCoverage(1 - tone, 'k');
      expect(Math.abs(sum - 1)).toBeLessThan(0.02);
    }
  });

  it('repeats every cell along the screen axes', () => {
    const cell = 6;
    const angle = SCREEN_ANGLES_RAD.c;
    // One cell along the rotated u axis.
    const dx = cell * Math.cos(angle);
    const dy = -cell * Math.sin(angle);
    for (const [x, y] of [
      [3, 7],
      [40, 12],
      [101, 55],
    ] as const) {
      expect(amThreshold('c', x + dx, y + dy, FREQ)).toBeCloseTo(
        amThreshold('c', x, y, FREQ),
        9,
      );
    }
  });

  it('a finer ruling puts more dots across the same patch', () => {
    const crossings = (freq: number) => {
      let count = 0;
      let previous = amThreshold('k', 0, 30, freq) < 0.5;
      for (let x = 1; x < 240; x++) {
        const inked = amThreshold('k', x, 30, freq) < 0.5;
        if (inked !== previous) count++;
        previous = inked;
      }
      return count;
    };
    expect(crossings(1 / 4)).toBeGreaterThan(crossings(1 / 12));
  });

  it('cell size follows the ruling', () => {
    expect(cellFromLpi(150, 300)).toBe(2);
    expect(cellFromLpi(85, 300)).toBeCloseTo(300 / 85, 9);
    expect(cellFromLpi(0)).toBe(6);
  });
});

describe('FM stochastic screen', () => {
  it('is deterministic: the same seed scatters the same dots', () => {
    let identical = true;
    for (let y = 0; y < 80; y++) {
      for (let x = 0; x < 80; x++) {
        if (fmThreshold('m', x, y, 7) !== fmThreshold('m', x, y, 7)) {
          identical = false;
        }
      }
    }
    expect(identical).toBe(true);
    expect(fmCoverage(0.5, 'm', 7)).toBe(fmCoverage(0.5, 'm', 7));
  });

  it('a different seed re-scatters nearly every dot', () => {
    let differing = 0;
    const size = 120;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (fmThreshold('c', x, y, 7) !== fmThreshold('c', x, y, 8)) differing++;
      }
    }
    expect(differing / (size * size)).toBeGreaterThan(0.99);
  });

  it('plates do not share a scatter', () => {
    let differing = 0;
    const size = 120;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (fmThreshold('c', x, y, 7) !== fmThreshold('k', x, y, 7)) differing++;
      }
    }
    expect(differing / (size * size)).toBeGreaterThan(0.99);
  });

  it('covers close to the asked tone at 25/50/75%', () => {
    // A uniform hash threshold tracks tone far tighter than the
    // clustered screen can; two points of slack is plenty.
    for (const tone of [0.25, 0.5, 0.75]) {
      expect(Math.abs(fmCoverage(tone, 'c', 7) - tone)).toBeLessThan(0.02);
      expect(Math.abs(fmCoverage(tone, 'k', 1234) - tone)).toBeLessThan(0.02);
    }
  });

  it('has no cell to repeat: a shifted patch is a different scatter', () => {
    let sameSide = 0;
    const size = 200;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const here = fmThreshold('y', x, y, 7) < 0.5;
        const shifted = fmThreshold('y', x + 6, y, 7) < 0.5;
        if (here === shifted) sameSide++;
      }
    }
    // Uncorrelated dots agree about half the time; a periodic screen
    // shifted by its own cell would agree everywhere.
    expect(sameSide / (size * size)).toBeLessThan(0.55);
  });

  it('thresholds stay within 0..1 and average near a half', () => {
    let sum = 0;
    let lo = Infinity;
    let hi = -Infinity;
    const size = 200;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const t = fmThreshold('k', x, y, 42);
        lo = Math.min(lo, t);
        hi = Math.max(hi, t);
        sum += t;
      }
    }
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(1);
    expect(Math.abs(sum / (size * size) - 0.5)).toBeLessThan(0.02);
  });
});

describe('screenValue and screenedCoverage', () => {
  it('dispatches to the AM or FM field as asked', () => {
    expect(screenValue('c', 10, 20, FREQ, 'am', 7)).toBe(
      amThreshold('c', 10, 20, FREQ),
    );
    expect(screenValue('c', 10, 20, FREQ, 'fm', 7)).toBe(fmThreshold('c', 10, 20, 7));
    // AM is the default screen.
    expect(screenValue('c', 10, 20, FREQ)).toBe(amThreshold('c', 10, 20, FREQ));
  });

  it('accepts channel names however the caller spells them', () => {
    expect(normaliseChannel('cyan')).toBe('c');
    expect(normaliseChannel('Magenta')).toBe('m');
    expect(normaliseChannel('yellow')).toBe('y');
    expect(normaliseChannel('black')).toBe('k');
    expect(normaliseChannel(0)).toBe('c');
    expect(normaliseChannel(3)).toBe('k');
    expect(amThreshold('cyan', 5, 5, FREQ)).toBe(amThreshold('c', 5, 5, FREQ));
  });

  it('screened coverage rises with plate coverage and stays in range', () => {
    let previous = -1;
    for (let coverage = 0; coverage <= 1.0001; coverage += 0.05) {
      const landed = screenedCoverage(coverage, 0.5);
      expect(landed).toBeGreaterThanOrEqual(0);
      expect(landed).toBeLessThanOrEqual(1);
      expect(landed).toBeGreaterThanOrEqual(previous);
      previous = landed;
    }
    // Well clear of the threshold, the dot is simply on or off.
    expect(screenedCoverage(1, 0.2)).toBe(1);
    expect(screenedCoverage(0, 0.8)).toBe(0);
    expect(screenedCoverage(0.5, 0.5)).toBeCloseTo(0.5, 9);
  });
});
