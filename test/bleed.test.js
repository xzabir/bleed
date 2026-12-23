import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  makeFragmentShader,
  defaultParams,
  randomiseParams,
  halftoneThreshold,
} from '../src/bleed.js';

// The parameter contract documented in the README. If a default or a
// range changes, change it in both places — a press whose dials do not
// match its manual is no use to anyone.
// The long dial names; makeFragmentShader accepts these as aliases
// for the short names in defaultParams.
const RANGES = {
  inkAbsorption: [0, 1],
  paperFibre: [0, 1],
  rollerPressure: [0, 1],
  registrationError: [0, 1],
  halftoneAngle: [0, 90],
  halftoneFrequency: [10, 300],
  pigmentMixing: [0, 1],
  inkStarvation: [0, 1],
};
const LONG_DEFAULTS = {
  inkAbsorption: 0.65, paperFibre: 0.45, rollerPressure: 0.7,
  registrationError: 0.35, halftoneAngle: 15, halftoneFrequency: 90,
  pigmentMixing: 0.55, inkStarvation: 0.25,
};

const NORMALISED = Object.keys(RANGES).filter(
  (key) => RANGES[key][1] === 1,
);

function assertParamsInRange(params, label) {
  for (const [key, [min, max]] of Object.entries(RANGES)) {
    assert.equal(typeof params[key], 'number', `${label}: ${key} is a number`);
    assert.ok(Number.isFinite(params[key]), `${label}: ${key} is finite`);
    assert.ok(
      params[key] >= min && params[key] <= max,
      `${label}: ${key}=${params[key]} within [${min}, ${max}]`,
    );
  }
}

test('exports the documented API', () => {
  assert.equal(typeof makeFragmentShader, 'function');
  assert.equal(typeof randomiseParams, 'function');
  assert.equal(typeof halftoneThreshold, 'function');
  assert.equal(typeof defaultParams, 'object');
  assert.notEqual(defaultParams, null);
});

test('defaultParams matches the README table', () => {
  assert.deepEqual({ ...defaultParams }, {
    seed: 7, registration: 2.2, halftone: 6, bleed: 0.55,
    fiber: 0.5, pressure: 0.45, starvation: 0.35, ink: 0.92,
  });
});

test('makeFragmentShader returns a plausible fragment shader', () => {
  const shader = makeFragmentShader(defaultParams);
  assert.equal(typeof shader, 'string');
  assert.ok(shader.length > 200, 'shader is more than a stub');
  assert.match(shader, /void\s+main\s*\(/);
  assert.match(shader, /uniform/);
  // GLSL ES 1.00 or 3.00 output, either is a real print.
  assert.match(shader, /gl_FragColor|out\s+vec4|fragColor/);
  // Balanced braces — the cheapest possible compile check.
  const open = (shader.match(/\{/g) ?? []).length;
  const close = (shader.match(/\}/g) ?? []).length;
  assert.equal(open, close, 'braces balance');
  // No parameter leaked into the source as a JS artefact.
  assert.doesNotMatch(shader, /NaN|undefined|\[object/);
});

test('shader actually models the press, not just a passthrough', () => {
  const shader = makeFragmentShader(defaultParams).toLowerCase();
  const concepts = [
    /halftone|screen|dot/,
    /ink|pigment/,
    /paper|fibre|fiber|grain/,
    /regist|offset|channel/,
    /pressure|roller|starv/,
  ];
  const present = concepts.filter((pattern) => pattern.test(shader));
  assert.ok(
    present.length >= 3,
    `expected at least 3 press concepts in shader, found ${present.length}`,
  );
});

test('makeFragmentShader works with no args and partial overrides', () => {
  for (const params of [undefined, {}, { inkStarvation: 0.9 }]) {
    const shader = makeFragmentShader(params);
    assert.equal(typeof shader, 'string');
    assert.match(shader, /void\s+main\s*\(/);
    assert.doesNotMatch(shader, /NaN|undefined|\[object/);
  }
});

test('randomiseParams is deterministic for a given seed', () => {
  const a = randomiseParams(LONG_DEFAULTS, 42, 0.1);
  const b = randomiseParams(LONG_DEFAULTS, 42, 0.1);
  assert.deepEqual(a, b);
});

test('different seeds give different pulls', () => {
  const pulls = [1, 2, 3, 4, 5].map((seed) =>
    JSON.stringify(randomiseParams(LONG_DEFAULTS, seed, 0.2)),
  );
  assert.ok(new Set(pulls).size > 1, 'seeds do not all print identically');
});

test('randomiseParams returns a new object and leaves the input alone', () => {
  const before = { ...LONG_DEFAULTS };
  const after = randomiseParams(LONG_DEFAULTS, 7, 0.15);
  assert.notEqual(after, LONG_DEFAULTS);
  assert.deepEqual({ ...LONG_DEFAULTS }, before);
  assert.deepEqual(
    Object.keys(after).sort(),
    Object.keys(LONG_DEFAULTS).sort(),
    'same dials, new settings',
  );
});

test('randomiseParams with amount 0 re-prints the same sheet', () => {
  const same = randomiseParams(LONG_DEFAULTS, 99, 0);
  for (const key of Object.keys(RANGES)) {
    assert.equal(same[key], LONG_DEFAULTS[key], `${key} unchanged`);
  }
});

test('randomised parameters stay on their dials and near the base', () => {
  for (let seed = 0; seed < 200; seed++) {
    const params = randomiseParams(LONG_DEFAULTS, seed, 0.08);
    assertParamsInRange(params, `seed ${seed}`);
    for (const key of NORMALISED) {
      assert.ok(
        Math.abs(params[key] - LONG_DEFAULTS[key]) <= 0.08 + 1e-9,
        `seed ${seed}: ${key} drifted ${params[key] - LONG_DEFAULTS[key]}`,
      );
    }
  }
});

test('even a badly serviced press stays in range', () => {
  for (let seed = 0; seed < 200; seed++) {
    const params = randomiseParams(LONG_DEFAULTS, seed, 0.5);
    assertParamsInRange(params, `seed ${seed} amount 0.5`);
  }
});

test('halftoneThreshold returns thresholds in [0, 1]', () => {
  for (let x = 0; x < 20; x++) {
    for (let y = 0; y < 20; y++) {
      const value = halftoneThreshold(x / 20, y / 20, 15);
      assert.equal(typeof value, 'number');
      assert.ok(Number.isFinite(value));
      assert.ok(value >= 0 && value <= 1, `(${x}, ${y}) -> ${value}`);
    }
  }
});

test('halftoneThreshold is deterministic and actually varies', () => {
  assert.equal(
    halftoneThreshold(0.3, 0.7, 15),
    halftoneThreshold(0.3, 0.7, 15),
  );
  const values = new Set();
  for (let x = 0; x < 40; x++) {
    for (let y = 0; y < 40; y++) {
      values.add(halftoneThreshold(x / 40, y / 40, 15).toFixed(4));
    }
  }
  // A screen that returns one threshold everywhere is not a screen.
  assert.ok(values.size > 10, `only ${values.size} distinct thresholds`);
});

test('halftoneThreshold works without an angle and responds to one', () => {
  const fallback = halftoneThreshold(0.25, 0.5);
  assert.ok(fallback >= 0 && fallback <= 1);

  let differs = false;
  for (let x = 0; x < 20 && !differs; x++) {
    for (let y = 0; y < 20; y++) {
      if (
        halftoneThreshold(x / 20, y / 20, 15) !==
        halftoneThreshold(x / 20, y / 20, 45)
      ) {
        differs = true;
        break;
      }
    }
  }
  assert.ok(differs, 'screen angle changes the threshold pattern');
});

test('a randomised pull still produces a clean shader', () => {
  for (const seed of [0, 1, 1234]) {
    const shader = makeFragmentShader(randomiseParams(LONG_DEFAULTS, seed, 0.1));
    assert.match(shader, /void\s+main\s*\(/);
    assert.doesNotMatch(shader, /NaN|undefined|\[object/);
  }
});
