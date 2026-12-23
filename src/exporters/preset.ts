// Presets: a press setup, written down so the same sheet can be pulled
// again next week.
//
// A preset file is plain JSON in a small envelope:
//
//   {
//     "format": "bleed-preset",
//     "version": 1,
//     "name": "riso poster, drum nearly dry",
//     "params": { "seed": 7, "registration": 0.68, "halftone": "fm", ... }
//   }
//
// Export is deterministic — keys are sorted at every depth, numbers are
// written as-is, and there is no timestamp — so the same settings always
// produce byte-identical text and presets diff cleanly in version control.
// Parsing validates the dials it knows about and refuses anything that
// could not have come off the press (NaN, a starvation of 4, a seed of
// "banana"). Fields it does not recognise are kept, provided they are
// plain JSON, so a preset written by a newer press still loads on this
// one instead of being silently stripped.

import type { PressParams, ReadonlyPressParams } from '../core/types.js';

export const PRESET_FORMAT = 'bleed-preset';
export const PRESET_VERSION = 1;

export interface BleedPreset {
  format: typeof PRESET_FORMAT;
  version: typeof PRESET_VERSION;
  name?: string;
  params: PressParams;
}

export interface ExportPresetOptions {
  /** Human name for the setup, e.g. "newsprint, second pull". */
  name?: string;
}

/** Thrown when a preset cannot be trusted. `issues` lists every problem. */
export class PresetError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(
      issues.length === 1
        ? `Invalid bleed preset: ${issues[0]}`
        : `Invalid bleed preset:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`,
    );
    this.name = 'PresetError';
    this.issues = [...issues];
  }
}

// The dials, with the travel each one actually has. Canonical names are
// the PressParams fields (core/types); longer press-room spellings are
// accepted in preset files too, because recipes in the wild use them.
const UNIT_DIALS = new Set([
  // The dials on the press itself (see core/types).
  'registration',
  'inkBleed',
  'absorption',
  'fibre',
  'rollerBanding',
  'starvation',
  // Older and longer spellings, still found in recipes.
  'bleed',
  'fiber',
  'fibre',
  'pressure',
  'ink',
  'inkAbsorption',
  'paperFibre',
  'paperFiber',
  'rollerPressure',
  'registrationError',
  'pigmentMixing',
  'inkStarvation',
  'dotGain',
  'grain',
]);

const RANGED_DIALS: Readonly<Record<string, readonly [number, number]>> = {
  screenFrequency: [10, 300],
  halftoneFrequency: [10, 300],
  // A single screen angle; per-ink angles are checked separately.
  halftoneAngle: [-360, 360],
  screenAngle: [-360, 360],
};

const MAX_PRESET_BYTES = 256 * 1024;
const MAX_DEPTH = 12;
const MAX_KEYS = 256;
const MAX_ARRAY = 1024;
const MAX_NAME_LENGTH = 200;

type PlainObject = Record<string, unknown>;

function isPlainObject(value: unknown): value is PlainObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function checkJsonValue(
  value: unknown,
  path: string,
  depth: number,
  seen: Set<object>,
  issues: string[],
): void {
  if (depth > MAX_DEPTH) {
    issues.push(`${path} is nested too deeply`);
    return;
  }
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'string') return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) issues.push(`${path} must be a finite number`);
    return;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      issues.push(`${path} is circular`);
      return;
    }
    if (value.length > MAX_ARRAY) {
      issues.push(`${path} has more than ${MAX_ARRAY} entries`);
      return;
    }
    seen.add(value);
    value.forEach((entry, index) =>
      checkJsonValue(entry, `${path}[${index}]`, depth + 1, seen, issues),
    );
    seen.delete(value);
    return;
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) {
      issues.push(`${path} is circular`);
      return;
    }
    const keys = Object.keys(value);
    if (keys.length > MAX_KEYS) {
      issues.push(`${path} has more than ${MAX_KEYS} fields`);
      return;
    }
    seen.add(value);
    for (const key of keys) {
      checkJsonValue(value[key], `${path}.${key}`, depth + 1, seen, issues);
    }
    seen.delete(value);
    return;
  }
  issues.push(`${path} is not plain JSON data`);
}

function checkNumber(
  value: unknown,
  path: string,
  min: number,
  max: number,
  issues: string[],
): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    issues.push(`${path} must be a number`);
  } else if (value < min || value > max) {
    issues.push(`${path} must be between ${min} and ${max}, got ${value}`);
  }
}

function checkInks(value: unknown, issues: string[]): void {
  // Per-plate strength: how much of each ink the press is carrying.
  if (!isPlainObject(value)) {
    issues.push('params.inks must be an object of per-plate strengths { c, m, y, k }');
    return;
  }
  for (const channel of ['c', 'm', 'y', 'k'] as const) {
    if (!(channel in value)) {
      issues.push(`params.inks.${channel} is missing`);
    } else {
      checkNumber(value[channel], `params.inks.${channel}`, 0, 1, issues);
    }
  }
  for (const key of Object.keys(value)) {
    if (!['c', 'm', 'y', 'k'].includes(key)) {
      issues.push(`params.inks.${key} is not a plate (c, m, y or k)`);
    }
  }
}

function checkPaper(value: unknown, issues: string[]): void {
  // The bare sheet: sRGB components, each 0..1.
  if (!Array.isArray(value) || value.length !== 3) {
    issues.push('params.paper must be [red, green, blue], each 0..1');
    return;
  }
  value.forEach((component, index) =>
    checkNumber(component, `params.paper[${index}]`, 0, 1, issues),
  );
}

// A complete setup, every dial, no gaps — that is what PressParams is,
// so that is what a preset has to hold to load.
const REQUIRED_FIELDS = [
  'seed',
  'registration',
  'halftone',
  'screenFrequency',
  'inkBleed',
  'absorption',
  'fibre',
  'rollerBanding',
  'starvation',
  'paper',
  'inks',
] as const;

function checkAngles(value: unknown, path: string, issues: string[]): void {
  if (Array.isArray(value)) {
    if (value.length === 0 || value.length > 16) {
      issues.push(`${path} must hold between 1 and 16 angles`);
      return;
    }
    value.forEach((angle, index) =>
      checkNumber(angle, `${path}[${index}]`, -360, 360, issues),
    );
    return;
  }
  if (isPlainObject(value)) {
    for (const [channel, angle] of Object.entries(value)) {
      checkNumber(angle, `${path}.${channel}`, -360, 360, issues);
    }
    return;
  }
  issues.push(`${path} must be an array or an object of channel angles`);
}

function collectIssues(params: unknown): string[] {
  const issues: string[] = [];
  if (!isPlainObject(params)) {
    return ['params must be an object of press settings'];
  }
  for (const field of REQUIRED_FIELDS) {
    if (!(field in params)) issues.push(`params.${field} is missing`);
  }

  checkJsonValue(params, 'params', 0, new Set(), issues);

  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) {
      issues.push(`params.${key} is undefined`);
      continue;
    }
    if (key === 'seed') {
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > 4294967295
      ) {
        issues.push('params.seed must be a uint32 (an integer from 0 to 4294967295)');
      }
    } else if (key === 'halftone') {
      if (value !== 'am' && value !== 'fm') {
        issues.push('params.halftone must be "am" or "fm"');
      }
    } else if (key === 'paper') {
      checkPaper(value, issues);
    } else if (UNIT_DIALS.has(key)) {
      checkNumber(value, `params.${key}`, 0, 1, issues);
    } else if (key in RANGED_DIALS) {
      const range = RANGED_DIALS[key];
      if (range) checkNumber(value, `params.${key}`, range[0], range[1], issues);
    } else if (key === 'inks') {
      checkInks(value, issues);
    } else if (key === 'angles' || key === 'screenAngles' || key === 'channelAngles') {
      checkAngles(value, `params.${key}`, issues);
    } else if (key === 'stock') {
      if (typeof value !== 'string' || value.trim() === '') {
        issues.push('params.stock must be a non-empty stock name');
      }
    } else if (key === 'name' || key === 'title') {
      if (typeof value !== 'string') {
        issues.push(`params.${key} must be a string`);
      } else if (value.length > MAX_NAME_LENGTH) {
        issues.push(`params.${key} is longer than ${MAX_NAME_LENGTH} characters`);
      }
    }
    // Anything else is kept as-is: it was already checked to be plain
    // JSON above, and a newer press may know what it means.
  }
  return issues;
}

/**
 * Check a parameter set without serialising it. Returns the same object,
 * typed, or throws a PresetError listing every problem found.
 */
export function validatePressParams(params: unknown): PressParams {
  const issues = collectIssues(params);
  if (issues.length > 0) throw new PresetError(issues);
  return params as PressParams;
}

/** True when `value` is a press setup this version of Bleed can load. */
export function isPressParams(value: unknown): value is PressParams {
  return collectIssues(value).length === 0;
}

// Sorted keys at every depth, -0 written as 0. Same settings in,
// same bytes out, on every machine.
function stableStringify(value: unknown, indent: number): string {
  const pad = '  '.repeat(indent);
  const innerPad = '  '.repeat(indent + 1);
  if (value === null || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') return JSON.stringify(value === 0 ? 0 : value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const items = value.map(
      (entry) => `${innerPad}${stableStringify(entry, indent + 1)}`,
    );
    return `[\n${items.join(',\n')}\n${pad}]`;
  }
  const entries = Object.entries(value as PlainObject).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  if (entries.length === 0) return '{}';
  const lines = entries.map(
    ([key, entry]) =>
      `${innerPad}${JSON.stringify(key)}: ${stableStringify(entry, indent + 1)}`,
  );
  return `{\n${lines.join(',\n')}\n${pad}}`;
}

/** Wrap press settings in the preset envelope, validated. */
export function createPreset(
  params: PressParams | ReadonlyPressParams,
  options: ExportPresetOptions = {},
): BleedPreset {
  validatePressParams(params);
  const preset: BleedPreset = {
    format: PRESET_FORMAT,
    version: PRESET_VERSION,
    params: params as PressParams,
  };
  if (options.name !== undefined) {
    const name = options.name.trim();
    if (name === '' || name.length > MAX_NAME_LENGTH) {
      throw new PresetError([
        `name must be between 1 and ${MAX_NAME_LENGTH} characters`,
      ]);
    }
    preset.name = name;
  }
  return preset;
}

/**
 * Serialise press settings as preset JSON text, ready to save to a
 * `.json` file. Deterministic: identical settings give identical text.
 */
export function exportPresetJSON(
  params: PressParams | ReadonlyPressParams,
  options: ExportPresetOptions = {},
): string {
  return `${stableStringify(createPreset(params, options), 0)}\n`;
}

function unwrapPreset(value: unknown, issues: string[]): unknown {
  if (!isPlainObject(value)) return value;

  const hasEnvelope =
    'format' in value ||
    ('params' in value && isPlainObject(value['params']) && !('seed' in value));
  if (!hasEnvelope) return value;

  if (value['format'] !== undefined && value['format'] !== PRESET_FORMAT) {
    issues.push(
      `format must be "${PRESET_FORMAT}", got ${JSON.stringify(value['format'])}`,
    );
  }
  const version = value['version'];
  if (version !== undefined && version !== PRESET_VERSION) {
    issues.push(
      typeof version === 'number' && version > PRESET_VERSION
        ? `preset version ${version} is newer than this press understands (${PRESET_VERSION})`
        : `version must be ${PRESET_VERSION}, got ${JSON.stringify(version)}`,
    );
  }
  if (value['name'] !== undefined && typeof value['name'] !== 'string') {
    issues.push('name must be a string');
  }
  if (!isPlainObject(value['params'])) {
    issues.push('preset has no params object');
    return undefined;
  }
  return value['params'];
}

/**
 * Load press settings from preset JSON text (or an already-parsed
 * object). Accepts the envelope written by exportPresetJSON and, for
 * hand-written recipes, a bare params object — either way the setup
 * must be complete, every dial present and on its scale. Throws
 * PresetError with every problem listed if it cannot be trusted.
 */
export function parsePreset(input: unknown): PressParams {
  let value: unknown = input;
  if (typeof input === 'string') {
    if (input.length > MAX_PRESET_BYTES) {
      throw new PresetError([`preset is larger than ${MAX_PRESET_BYTES} bytes`]);
    }
    try {
      value = JSON.parse(input) as unknown;
    } catch {
      throw new PresetError(['preset is not valid JSON']);
    }
  }

  const issues: string[] = [];
  const params = unwrapPreset(value, issues);
  if (params !== undefined) issues.push(...collectIssues(params));
  if (issues.length > 0) throw new PresetError(issues);
  return params as PressParams;
}

/** Alias for parsePreset, for callers who think in file formats. */
export const parsePresetJSON = parsePreset;
