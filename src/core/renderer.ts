// renderer — the press itself, WebGL2, plus its CPU twin.
//
// One fragment shader does the whole job in press order: separate the
// artwork into CMYK plates, sample each plate a fraction out of register,
// soften it by ink absorption, screen it (AM at the process angles, or FM
// stochastic), then lay the inks down subtractively on fibrous paper under
// uneven roller pressure, with starvation patches where the ink ran thin.
//
// compositePixel() below is the same model on the CPU, sharing the noise
// hash, screen thresholds, kernel taps and constants with the shader, so
// tests can assert on printed pixels without a GPU — and so the model has
// one definition that happens to have two implementations.

import type { InkStrengths, PartialPressParams } from './types.js';
import { clampParams } from './press.js';
import {
  INK_COLORS,
  PRINT_ORDER,
  applyDotGain,
  layInk,
  rgbToCmyk,
  toRgb,
  type RgbTuple,
  type Cmyk,
  type InkChannel,
  type Rgb,
} from './color.js';
import {
  SCREEN_ANGLES_RAD,
  screenValue,
  screenedCoverage,
  type ScreenMode,
} from './halftone.js';
import {
  CROSS_TAPS,
  bleedRadius,
  pressureAt,
  starvationNoise,
  starvationSpeckle,
  wickOffset,
} from './ink.js';
import {
  clamp,
  clamp01,
  fibreNoise,
  fleckAt,
  mottleNoise,
  seedToInt,
  smoothstep,
} from './paper.js';

/** Press settings with every dial resolved to the units the press uses. */
export interface NormalizedPressParams {
  seed: number;
  /** Plate drift out of register, in output pixels. */
  registration: number;
  /** Halftone cell size in output pixels; below 1.5 the tone stays continuous. */
  halftone: number;
  /** Lateral ink bleed / wicking, 0..1. */
  bleed: number;
  /** How thirstily the stock drinks ink down, 0..1; drives dot gain. */
  absorption: number;
  /** Paper fibre visibility, 0..1. */
  fiber: number;
  /** Roller pressure banding, 0..1. */
  pressure: number;
  /** Ink starvation, 0..1. */
  starvation: number;
  /** Overall ink density, 0..1. */
  ink: number;
  /** Dot gain coefficient; see applyDotGain. */
  dotGain: number;
  screenMode: ScreenMode;
  paperTint: Rgb;
  /** Per-plate ink strength, 0..1 each. */
  inks: InkStrengths;
}

// The house press when nobody specifies one: a well-run offset sheet,
// matching the offset preset's dials in press.ts.
export const DEFAULT_PRESS_PARAMS: NormalizedPressParams = {
  seed: 7,
  registration: 0.08 * 8,
  halftone: 540 / 150,
  bleed: 0.18,
  absorption: 0.28,
  fiber: 0.18,
  pressure: 0.12,
  starvation: 0.05,
  ink: 1,
  dotGain: 0.25 + 0.5 * 0.28,
  screenMode: 'am',
  paperTint: { r: 0.98, g: 0.97, b: 0.94 },
  inks: { c: 0.95, m: 0.95, y: 0.92, k: 0.96 },
};

/**
 * Resolve canonical press dials (types.ts PressParams) into the units
 * the press prints in. Missing dials fall back to the default offset
 * press, out-of-range dials are clamped onto their travel, and then:
 *
 * - `registration` 0..1 becomes plate drift in output pixels, 8px
 *   end to end (each plate drifts a seeded fraction of that; black
 *   least — see pressCharacter).
 * - `screenFrequency` (lines per inch) becomes a halftone cell in
 *   output pixels at 540 / lpi, so 150 lpi screens at a 3.6px cell.
 * - `halftone` 'am' | 'fm' picks the screen.
 * - `absorption` becomes dot gain (0.25 + 0.5 * absorption): thirsty
 *   stock swells mid-tone dots. Lateral spread is `inkBleed`'s job.
 * - `fibre`, `rollerBanding`, `starvation`, `paper` and per-plate
 *   `inks` pass through as themselves.
 */
export function normalizePressParams(
  params?: PartialPressParams | null,
): NormalizedPressParams {
  const p = clampParams(params ?? {});
  return {
    seed: p.seed,
    registration: p.registration * 8,
    halftone: 540 / p.screenFrequency,
    bleed: p.inkBleed,
    absorption: p.absorption,
    fiber: p.fibre,
    pressure: p.rollerBanding,
    starvation: p.starvation,
    ink: 1,
    dotGain: 0.25 + 0.5 * p.absorption,
    screenMode: p.halftone,
    paperTint: { r: p.paper[0], g: p.paper[1], b: p.paper[2] },
    inks: { ...p.inks },
  };
}

// --- seeded press character -------------------------------------------------
// Which way each plate drifts, where the roller bands fall, where the dry
// patches sit: all rolled from the seed, so a pull can be re-printed.

function mulberry32(state: number): () => number {
  let a = state >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PressCharacter {
  /** Unit-ish drift direction per plate; black sits closest to true. */
  offsets: Record<InkChannel, { x: number; y: number }>;
  rollerPhase: number;
  starveShift: { x: number; y: number };
}

export function pressCharacter(seed: number | string): PressCharacter {
  const rng = mulberry32(seedToInt(seed));
  const plate = (reach: number) => {
    const angle = rng() * Math.PI * 2;
    const distance = reach * (0.35 + rng() * 0.65);
    return { x: Math.cos(angle) * distance, y: Math.sin(angle) * distance };
  };
  const offsets = { c: plate(1), m: plate(1), y: plate(0.8), k: plate(0.45) };
  return {
    offsets,
    rollerPhase: rng() * Math.PI * 2,
    starveShift: { x: rng() * 40, y: rng() * 40 },
  };
}

/** Per-plate seed offsets for edge wobble and starvation speckle. */
const PLATE_SEED: Record<InkChannel, number> = { c: 3, m: 11, y: 23, k: 41 };

// --- CPU reference ----------------------------------------------------------

export interface ArtworkSample extends Rgb {
  a?: number;
}

/** Samples artwork at (u, v) in 0..1, origin top-left, y down. */
export type ArtworkSampler = (u: number, v: number) => ArtworkSample | RgbTuple;

/**
 * Print one pixel on the CPU: the reference implementation of the shader.
 *
 * `sample` reads the artwork in uv space (or pass a constant colour for a
 * flat test patch); (x, y) is the output pixel, (width, height) the sheet.
 * Registration, bleed blur, screening, fibre, banding and starvation all
 * behave as they do on the GPU, to float precision.
 */
export function compositePixel(
  sample: ArtworkSampler | ArtworkSample | RgbTuple,
  x: number,
  y: number,
  width: number,
  height: number,
  params?: PartialPressParams | null,
): Rgb {
  const p = normalizePressParams(params);
  const read: ArtworkSampler = typeof sample === 'function' ? sample : () => sample;
  return compositeResolved(read, x, y, width, height, p, pressCharacter(p.seed));
}

// One pixel with the dials and the press's seeded character already
// resolved, so printing a whole sheet on the CPU does not re-roll the
// press for every pixel.
function compositeResolved(
  read: ArtworkSampler,
  x: number,
  y: number,
  width: number,
  height: number,
  p: NormalizedPressParams,
  character: PressCharacter,
): Rgb {
  const w = Math.max(width, 1);
  const h = Math.max(height, 1);
  const u = (x + 0.5) / w;
  const v = (y + 0.5) / h;
  const cell = Math.max(p.halftone, 1.5);
  const continuous = p.halftone < 1.5;

  const fibre = fibreNoise(x + 0.5, y + 0.5, p.seed);
  const starved = starvationNoise(u, v, p.seed, character.starveShift);
  const feed = 1 - p.starvation * starved * 0.78;
  const density = clamp(
    p.ink * pressureAt(u, v, p.pressure, character.rollerPhase, p.seed) * feed,
    0,
    1.15,
  );
  const thirst = (fibre - 0.5) * p.fiber * p.bleed * 0.6;
  const soft = clamp(1.4 / cell, 0.05, 0.25);
  const radius = bleedRadius(p.bleed, cell);

  // Plate coverage at this pixel: sampled out of register, feathered along
  // the fibre, and blurred by absorption.
  const coverage = (channel: InkChannel): number => {
    const drift = character.offsets[channel];
    const wick = wickOffset(
      x + 0.5,
      y + 0.5,
      p.bleed,
      cell,
      p.seed + PLATE_SEED[channel],
    );
    const cx = x + 0.5 + drift.x * p.registration + wick.x;
    const cy = y + 0.5 + drift.y * p.registration + wick.y;
    let total = 0;
    for (const tap of CROSS_TAPS) {
      const su = clamp01((cx + tap.dx * radius) / w);
      const sv = clamp01((cy + tap.dy * radius) / h);
      const rawTexel = read(su, sv);
      const texel: ArtworkSample = Array.isArray(rawTexel) ? toRgb(rawTexel) : rawTexel;
      const alpha = texel.a ?? 1;
      // Transparent artwork is unprinted paper.
      const rgb: Rgb = {
        r: texel.r * alpha + p.paperTint.r * (1 - alpha),
        g: texel.g * alpha + p.paperTint.g * (1 - alpha),
        b: texel.b * alpha + p.paperTint.b * (1 - alpha),
      };
      total += rgbToCmyk(rgb)[channel] * tap.weight;
    }
    return total;
  };

  // The unprinted sheet, paperColorAt's maths with the fibre field
  // already in hand rather than rolled a second time.
  const mottle = mottleNoise((x + 0.5) / w, (y + 0.5) / h, p.seed);
  let paperShade = (0.97 + mottle * 0.05) * (1 + (fibre - 0.5) * 0.16 * p.fiber);
  paperShade *= 1 - fleckAt(x + 0.5, y + 0.5, p.seed) * 0.35 * (0.3 + p.fiber);
  let sheet: Rgb = {
    r: clamp01(p.paperTint.r * paperShade),
    g: clamp01(p.paperTint.g * paperShade),
    b: clamp01(p.paperTint.b * paperShade),
  };

  for (const channel of PRINT_ORDER) {
    const cov = coverage(channel);
    const gained = applyDotGain(cov, (p.dotGain + p.bleed * 0.45) * (0.7 + thirst));
    const threshold = screenValue(
      channel,
      x + 0.5,
      y + 0.5,
      1 / cell,
      p.screenMode,
      p.seed,
    );
    const dot = continuous ? gained : screenedCoverage(gained, threshold, soft);
    // A whisper of ink mist beyond the dots, and speckle where it ran thin.
    let amount = clamp01(dot * density + cov * p.bleed * 0.07);
    amount *= p.inks[channel];
    amount *= starvationSpeckle(
      x + 0.5,
      y + 0.5,
      starved,
      p.starvation,
      p.seed + PLATE_SEED[channel] * 17,
    );
    sheet = layInk(sheet, channel, amount, p.paperTint);
  }

  // Slight darkening toward the sheet edges, where hands and rollers reach.
  const edge = smoothstep(0.55, 1.05, Math.hypot(u - 0.5, v - 0.5) * 1.35);
  const shade = 1 - edge * 0.05;
  const printed: Rgb = {
    r: clamp01(sheet.r * shade),
    g: clamp01(sheet.g * shade),
    b: clamp01(sheet.b * shade),
  };
  return printed;
}

/** Which press a page should run: the GPU one, or its CPU twin. */
export type PressBackend = 'webgl2' | 'cpu';

/**
 * Pick a backend from whether a WebGL2 context could be had. There is
 * no third answer: without WebGL2 the CPU press prints the same model,
 * slower and usually at a smaller sheet.
 */
export function pressBackend(webgl2Available: boolean): PressBackend {
  return webgl2Available ? 'webgl2' : 'cpu';
}

/**
 * An artwork sampler over a raw RGBA pixel buffer (ImageData-shaped),
 * bilinear like the GPU texture, clamped at the edges.
 */
export function samplerFromPixels(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): (u: number, v: number) => ArtworkSample {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  return (u, v) => {
    const fx = clamp01(u) * w - 0.5;
    const fy = clamp01(v) * h - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const cx0 = Math.min(w - 1, Math.max(0, x0));
    const cx1 = Math.min(w - 1, Math.max(0, x0 + 1));
    const cy0 = Math.min(h - 1, Math.max(0, y0));
    const cy1 = Math.min(h - 1, Math.max(0, y0 + 1));
    const ia = (cy0 * w + cx0) * 4;
    const ib = (cy0 * w + cx1) * 4;
    const ic = (cy1 * w + cx0) * 4;
    const id = (cy1 * w + cx1) * 4;
    const wa = (1 - tx) * (1 - ty);
    const wb = tx * (1 - ty);
    const wc = (1 - tx) * ty;
    const wd = tx * ty;
    const channel = (offset: number) =>
      ((data[ia + offset] ?? 255) * wa +
        (data[ib + offset] ?? 255) * wb +
        (data[ic + offset] ?? 255) * wc +
        (data[id + offset] ?? 255) * wd) /
      255;
    return { r: channel(0), g: channel(1), b: channel(2), a: channel(3) };
  };
}

/**
 * Print a whole sheet on the CPU into an RGBA buffer, row by row, top
 * left first — the fallback press for browsers without WebGL2, and the
 * same model compositePixel describes one pixel at a time. Dials are
 * resolved once for the sheet. This is honest work, not fast work:
 * keep the sheet modest or expect a pause.
 */
export function renderPressPixels(
  sample: ArtworkSampler | ArtworkSample | RgbTuple,
  width: number,
  height: number,
  params?: PartialPressParams | null,
): Uint8ClampedArray<ArrayBuffer> {
  return renderPressRows(sample, width, height, params, 0, height);
}

/**
 * Print rows [y0, y1) of a sheet on the CPU. Same sheet as
 * renderPressPixels, a band at a time, so a page can print
 * progressively and stay responsive between bands instead of locking
 * up for the whole impression.
 */
export function renderPressRows(
  sample: ArtworkSampler | ArtworkSample | RgbTuple,
  width: number,
  height: number,
  params: PartialPressParams | null | undefined,
  y0: number,
  y1: number,
): Uint8ClampedArray<ArrayBuffer> {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const top = Math.min(h, Math.max(0, Math.floor(y0)));
  const bottom = Math.min(h, Math.max(top, Math.floor(y1)));
  const p = normalizePressParams(params);
  const character = pressCharacter(p.seed);
  const read: ArtworkSampler = typeof sample === 'function' ? sample : () => sample;
  const out = new Uint8ClampedArray(w * (bottom - top) * 4);
  for (let y = top; y < bottom; y++) {
    for (let x = 0; x < w; x++) {
      const printed = compositeResolved(read, x, y, w, h, p, character);
      const i = ((y - top) * w + x) * 4;
      out[i] = Math.round(printed.r * 255);
      out[i + 1] = Math.round(printed.g * 255);
      out[i + 2] = Math.round(printed.b * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

// --- shaders ----------------------------------------------------------------

export const VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const f = (n: number) => n.toFixed(6);

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform sampler2D u_artwork;
uniform vec2 u_resolution;
uniform int u_seed;
uniform float u_registration;
uniform float u_cell;
uniform float u_bleed;
uniform float u_fiber;
uniform float u_pressure;
uniform float u_starvation;
uniform float u_ink;
uniform float u_dotGain;
uniform int u_screenMode; // 0 = AM clustered dot, 1 = FM stochastic
uniform float u_detailScale;
uniform vec3 u_paper;
uniform vec4 u_inks; // per-plate strength, c m y k
uniform vec2 u_offsetC;
uniform vec2 u_offsetM;
uniform vec2 u_offsetY;
uniform vec2 u_offsetK;
uniform float u_rollerPhase;
uniform vec2 u_starveShift;

out vec4 outColor;

// Process screen angles: C 15, M 75, Y 0, K 45 degrees.
const float ANGLE_C = ${f(SCREEN_ANGLES_RAD.c)};
const float ANGLE_M = ${f(SCREEN_ANGLES_RAD.m)};
const float ANGLE_Y = ${f(SCREEN_ANGLES_RAD.y)};
const float ANGLE_K = ${f(SCREEN_ANGLES_RAD.k)};

const vec3 INK_C = vec3(${f(INK_COLORS.c.r)}, ${f(INK_COLORS.c.g)}, ${f(INK_COLORS.c.b)});
const vec3 INK_M = vec3(${f(INK_COLORS.m.r)}, ${f(INK_COLORS.m.g)}, ${f(INK_COLORS.m.b)});
const vec3 INK_Y = vec3(${f(INK_COLORS.y.r)}, ${f(INK_COLORS.y.g)}, ${f(INK_COLORS.y.b)});
const vec3 INK_K = vec3(${f(INK_COLORS.k.r)}, ${f(INK_COLORS.k.g)}, ${f(INK_COLORS.k.b)});

// Integer hash, bit-identical to hash2() in paper.ts.
float hash2(ivec2 p, int seed) {
  uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u + uint(seed) * 1442695041u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  h = h ^ (h >> 16u);
  return float(h) / 4294967296.0;
}

float valueNoise(vec2 p, int seed) {
  ivec2 i = ivec2(floor(p));
  vec2 fr = fract(p);
  vec2 u = fr * fr * (3.0 - 2.0 * fr);
  float a = hash2(i, seed);
  float b = hash2(i + ivec2(1, 0), seed);
  float c = hash2(i + ivec2(0, 1), seed);
  float d = hash2(i + ivec2(1, 1), seed);
  return a + (b - a) * u.x + (c - a) * u.y + (a - b - c + d) * u.x * u.y;
}

float fbm(vec2 p, int seed) {
  float value = 0.0;
  float amplitude = 0.5;
  float total = 0.0;
  for (int i = 0; i < 4; i++) {
    value += amplitude * valueNoise(p, seed + i * 101);
    total += amplitude;
    p = p * 2.03 + vec2(17.3, 9.1);
    amplitude *= 0.5;
  }
  return value / total;
}

vec4 rgbToCmyk(vec3 rgb) {
  float k = 1.0 - max(rgb.r, max(rgb.g, rgb.b));
  vec3 cmy = (1.0 - rgb - k) / max(1.0 - k, 0.0001);
  return vec4(clamp(cmy, 0.0, 1.0), k);
}

float amThreshold(vec2 frag, float cell, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  vec2 rotated = vec2(frag.x * c - frag.y * s, frag.x * s + frag.y * c) / cell;
  return clamp(0.5 - 0.25 * (cos(6.2831853 * rotated.x) + cos(6.2831853 * rotated.y)), 0.0, 1.0);
}

float screenThreshold(vec2 frag, float cell, float angle, int salt) {
  if (u_screenMode == 1) {
    return hash2(ivec2(floor(frag)), u_seed + salt);
  }
  return amThreshold(frag, cell, angle);
}

// One plate's coverage here: sampled out of register, feathered along the
// fibre, blurred by absorption with the five-tap cross from ink.ts.
float plateCoverage(vec2 frag, vec2 offset, vec4 selector, int plateSeed) {
  float cell = max(u_cell, 1.5);
  vec2 wick = vec2(
    valueNoise(frag * u_detailScale * 0.32, u_seed + plateSeed) - 0.5,
    valueNoise(frag * u_detailScale * 0.32, u_seed + plateSeed + 31) - 0.5
  ) * u_bleed * cell * 0.35;
  vec2 centre = frag + offset * u_registration + wick;
  float radius = u_bleed * cell * 0.45;

  float coverage = 0.0;
  // centre 0.40, neighbours 0.15 — CROSS_TAPS, unrolled.
  vec2 taps[5];
  taps[0] = vec2(0.0, 0.0);
  taps[1] = vec2(radius, 0.0);
  taps[2] = vec2(-radius, 0.0);
  taps[3] = vec2(0.0, radius);
  taps[4] = vec2(0.0, -radius);
  float weights[5];
  weights[0] = 0.40; weights[1] = 0.15; weights[2] = 0.15;
  weights[3] = 0.15; weights[4] = 0.15;
  for (int i = 0; i < 5; i++) {
    vec2 uv = clamp((centre + taps[i]) / u_resolution, 0.0, 1.0);
    vec4 texel = texture(u_artwork, uv);
    vec3 rgb = mix(u_paper, texel.rgb, texel.a);
    coverage += dot(rgbToCmyk(rgb), selector) * weights[i];
  }
  return coverage;
}

vec3 layInk(vec3 sheet, vec3 inkColour, float coverage, float threshold,
            float density, float thirst, float starved, int plateSeed,
            vec2 frag, float strength) {
  float cell = max(u_cell, 1.5);
  float gain = (u_dotGain + u_bleed * 0.45) * (0.7 + thirst);
  float gained = clamp(coverage + gain * coverage * (1.0 - coverage), 0.0, 1.0);
  float soft = clamp(1.4 / cell, 0.05, 0.25);
  float t = soft + threshold * (1.0 - 2.0 * soft);
  float dot = u_cell < 1.5
    ? gained
    : smoothstep(t - soft, t + soft, gained);
  float amount = clamp(dot * density + coverage * u_bleed * 0.07, 0.0, 1.0);
  float grain = hash2(ivec2(floor(frag)), u_seed + plateSeed * 17);
  amount *= strength;
  amount *= 1.0 - u_starvation * starved * smoothstep(0.7, 1.0, grain) * 0.6;
  vec3 filter = min(inkColour / max(u_paper, vec3(0.0001)), vec3(1.0));
  return mix(sheet, sheet * filter, amount);
}

void main() {
  // Fragment coordinates with y down, matching the CPU reference and the
  // artwork's own orientation (texture is uploaded unflipped).
  vec2 frag = vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y);
  vec2 uv = frag / u_resolution;
  vec2 detail = frag * u_detailScale;

  // Paper: mottle, anisotropic fibre, the odd fleck.
  float mottle = fbm(uv * 5.0, u_seed + 3);
  float fibreA = valueNoise(vec2(detail.x * 0.045, detail.y * 0.85), u_seed + 11);
  float fibreB = valueNoise(vec2(detail.x * 0.85, detail.y * 0.045), u_seed + 57);
  float fibre = (fibreA + fibreB) * 0.5;
  vec3 sheet = u_paper * (0.97 + mottle * 0.05);
  sheet *= 1.0 + (fibre - 0.5) * 0.16 * u_fiber;
  float fleck = step(0.9986, hash2(ivec2(floor(detail * 0.5)), u_seed + 71));
  sheet *= 1.0 - fleck * 0.35 * (0.3 + u_fiber);

  // Roller pressure banding.
  float warp = fbm(uv * vec2(3.0, 1.5), u_seed + 7);
  float band = sin(uv.y * 34.0 + warp * 4.0 + u_rollerPhase);
  float chatter = sin(uv.y * 190.0 + u_rollerPhase * 2.0) * 0.3;
  float pressure = 1.0 + u_pressure * (band * 0.16 + chatter * 0.05);
  pressure *= 1.0 - u_pressure * 0.10 * smoothstep(0.75, 1.0, uv.y);

  // Ink starvation patches and feed streaks.
  float patches = fbm(uv * vec2(2.6, 3.8) + u_starveShift, u_seed + 13);
  float streaks = valueNoise(vec2(uv.x * 46.0, uv.y * 2.0), u_seed + 29);
  float starved = smoothstep(0.52, 0.86, patches * 0.78 + streaks * 0.34);
  float feed = 1.0 - u_starvation * starved * 0.78;

  float density = clamp(u_ink * pressure * feed, 0.0, 1.15);
  float thirst = (fibre - 0.5) * u_fiber * u_bleed * 0.6;
  float cell = max(u_cell, 1.5);

  float covC = plateCoverage(frag, u_offsetC, vec4(1, 0, 0, 0), ${PLATE_SEED.c});
  float covM = plateCoverage(frag, u_offsetM, vec4(0, 1, 0, 0), ${PLATE_SEED.m});
  float covY = plateCoverage(frag, u_offsetY, vec4(0, 0, 1, 0), ${PLATE_SEED.y});
  float covK = plateCoverage(frag, u_offsetK, vec4(0, 0, 0, 1), ${PLATE_SEED.k});

  // Press order: yellow, magenta, cyan, black. FM salts match halftone.ts.
  sheet = layInk(sheet, INK_Y, covY, screenThreshold(frag, cell, ANGLE_Y, 3037),
                 density, thirst, starved, ${PLATE_SEED.y}, frag, u_inks.z);
  sheet = layInk(sheet, INK_M, covM, screenThreshold(frag, cell, ANGLE_M, 2027),
                 density, thirst, starved, ${PLATE_SEED.m}, frag, u_inks.y);
  sheet = layInk(sheet, INK_C, covC, screenThreshold(frag, cell, ANGLE_C, 1013),
                 density, thirst, starved, ${PLATE_SEED.c}, frag, u_inks.x);
  sheet = layInk(sheet, INK_K, covK, screenThreshold(frag, cell, ANGLE_K, 4051),
                 density, thirst, starved, ${PLATE_SEED.k}, frag, u_inks.w);

  float edgeShade = smoothstep(0.55, 1.05, length(uv - 0.5) * 1.35);
  sheet *= 1.0 - edgeShade * 0.05;

  outColor = vec4(clamp(sheet, 0.0, 1.0), 1.0);
}
`;

// --- the press --------------------------------------------------------------

export type ArtworkSource =
  | HTMLCanvasElement
  | HTMLImageElement
  | ImageBitmap
  | HTMLVideoElement
  | OffscreenCanvas;

function sourceSize(source: ArtworkSource): { width: number; height: number } {
  const anySource = source as unknown as Record<string, number | undefined>;
  return {
    width:
      anySource['naturalWidth'] ?? anySource['videoWidth'] ?? anySource['width'] ?? 0,
    height:
      anySource['naturalHeight'] ??
      anySource['videoHeight'] ??
      anySource['height'] ??
      0,
  };
}

export class BleedRenderer {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private texture: WebGLTexture;
  private uniforms = new Map<string, WebGLUniformLocation | null>();
  private artworkSize: { width: number; height: number } | null = null;
  private lastParams: NormalizedPressParams = normalizePressParams();
  private lastRaw: PartialPressParams = {};
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, params?: PartialPressParams | null) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      throw new Error('Bleed needs WebGL2; this browser would not provide it.');
    }
    this.gl = gl;
    if (params) this.setParams(params);
    this.program = this.buildProgram();
    gl.useProgram(this.program);

    const names = [
      'u_artwork',
      'u_resolution',
      'u_seed',
      'u_registration',
      'u_cell',
      'u_bleed',
      'u_fiber',
      'u_pressure',
      'u_starvation',
      'u_ink',
      'u_dotGain',
      'u_screenMode',
      'u_detailScale',
      'u_paper',
      'u_inks',
      'u_offsetC',
      'u_offsetM',
      'u_offsetY',
      'u_offsetK',
      'u_rollerPhase',
      'u_starveShift',
    ];
    for (const name of names) {
      this.uniforms.set(name, gl.getUniformLocation(this.program, name));
    }

    // One fullscreen triangle; the fragment shader is the press.
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // A blank sheet until artwork arrives, so render() always prints.
    this.texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([255, 255, 255, 255]),
    );
  }

  private buildProgram(): WebGLProgram {
    const gl = this.gl;
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(`Bleed shader failed to compile: ${log}`);
      }
      return shader;
    };
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Bleed shader failed to link: ${gl.getProgramInfoLog(program)}`);
    }
    return program;
  }

  private assertAlive(): void {
    if (this.disposed) throw new Error('This press has been disposed.');
  }

  /** Load the artwork to be re-printed. Replaces any previous sheet. */
  setArtwork(source: ArtworkSource): void {
    this.assertAlive();
    const { width, height } = sourceSize(source);
    if (width <= 0 || height <= 0) {
      throw new Error('Artwork has no size yet — wait for it to load.');
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.artworkSize = { width, height };
  }

  get artworkDimensions(): { width: number; height: number } | null {
    return this.artworkSize ? { ...this.artworkSize } : null;
  }

  /**
   * Turn dials without printing. Partial setups merge over the current
   * one, so a slider can send just the dial it moved.
   */
  setParams(params: PartialPressParams): void {
    this.lastRaw = {
      ...this.lastRaw,
      ...params,
      // Ink strengths merge plate by plate, so a slider can send one
      // plate without resetting the other three to house settings.
      inks: { ...this.lastRaw.inks, ...params.inks },
    };
    this.lastParams = normalizePressParams(this.lastRaw);
  }

  /** The dials as the press currently understands them. */
  get params(): NormalizedPressParams {
    return { ...this.lastParams, inks: { ...this.lastParams.inks } };
  }

  /** Size the sheet (drawing buffer) in pixels. */
  resize(width: number, height: number): void {
    this.assertAlive();
    this.canvas.width = Math.max(1, Math.round(width));
    this.canvas.height = Math.max(1, Math.round(height));
  }

  /** Print one impression onto the canvas at its current size. */
  render(params?: PartialPressParams | null): void {
    this.assertAlive();
    if (params) this.setParams(params);
    this.draw(this.lastParams, 1);
  }

  private draw(p: NormalizedPressParams, detailScale: number): void {
    const gl = this.gl;
    const { width, height } = this.canvas;
    if (width <= 0 || height <= 0) return;
    const character = pressCharacter(p.seed);
    const u = (name: string) => this.uniforms.get(name) ?? null;

    gl.viewport(0, 0, width, height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(u('u_artwork'), 0);
    gl.uniform2f(u('u_resolution'), width, height);
    gl.uniform1i(u('u_seed'), p.seed);
    gl.uniform1f(u('u_registration'), p.registration);
    gl.uniform1f(u('u_cell'), p.halftone);
    gl.uniform1f(u('u_bleed'), p.bleed);
    gl.uniform1f(u('u_fiber'), p.fiber);
    gl.uniform1f(u('u_pressure'), p.pressure);
    gl.uniform1f(u('u_starvation'), p.starvation);
    gl.uniform1f(u('u_ink'), p.ink);
    gl.uniform1f(u('u_dotGain'), p.dotGain);
    gl.uniform1i(u('u_screenMode'), p.screenMode === 'fm' ? 1 : 0);
    gl.uniform1f(u('u_detailScale'), detailScale);
    gl.uniform3f(u('u_paper'), p.paperTint.r, p.paperTint.g, p.paperTint.b);
    gl.uniform4f(u('u_inks'), p.inks.c, p.inks.m, p.inks.y, p.inks.k);
    gl.uniform2f(u('u_offsetC'), character.offsets.c.x, character.offsets.c.y);
    gl.uniform2f(u('u_offsetM'), character.offsets.m.x, character.offsets.m.y);
    gl.uniform2f(u('u_offsetY'), character.offsets.y.x, character.offsets.y.y);
    gl.uniform2f(u('u_offsetK'), character.offsets.k.x, character.offsets.k.y);
    gl.uniform1f(u('u_rollerPhase'), character.rollerPhase);
    gl.uniform2f(u('u_starveShift'), character.starveShift.x, character.starveShift.y);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * Pull a PNG of the current impression. `scale` is relative to the
   * artwork's own size (or the canvas, before artwork loads); the dials
   * that are measured in pixels scale with it, so a 2× export is the same
   * print, bigger — not a finer screen. The canvas is restored afterwards.
   */
  async renderToPNG(scale = 1, params?: PartialPressParams | null): Promise<Blob> {
    this.assertAlive();
    if (!(scale > 0)) throw new Error('Export scale must be positive.');
    if (params) this.setParams(params);
    const base = this.artworkSize ?? {
      width: this.canvas.width,
      height: this.canvas.height,
    };
    const targetWidth = Math.max(1, Math.round(base.width * scale));
    const targetHeight = Math.max(1, Math.round(base.height * scale));
    const factor = targetWidth / Math.max(base.width, 1);
    const savedWidth = this.canvas.width;
    const savedHeight = this.canvas.height;

    this.canvas.width = targetWidth;
    this.canvas.height = targetHeight;
    try {
      this.draw(
        {
          ...this.lastParams,
          registration: this.lastParams.registration * factor,
          halftone: this.lastParams.halftone * factor,
        },
        1 / factor,
      );
      // toBlob must be called in the same task as the draw: the drawing
      // buffer is not preserved past compositing.
      return await new Promise<Blob>((resolve, reject) => {
        this.canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('The press produced no PNG.'));
        }, 'image/png');
      });
    } finally {
      this.canvas.width = savedWidth;
      this.canvas.height = savedHeight;
      this.draw(this.lastParams, 1);
    }
  }

  /** Shut the press down and release the GPU resources. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    gl.deleteTexture(this.texture);
    gl.deleteProgram(this.program);
    gl.deleteVertexArray(this.vao);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

export function createBleedRenderer(
  canvas: HTMLCanvasElement,
  params?: PartialPressParams | null,
): BleedRenderer {
  return new BleedRenderer(canvas, params);
}

export type { Cmyk, InkChannel, Rgb, RgbTuple, ScreenMode };
