// bleed — a small printing press for the browser.
//
// The press takes a flat piece of artwork, separates it into four plates
// (cyan, magenta, yellow, black), and prints it the way a real press would:
// plates land a fraction out of register, ink bleeds along paper fibres,
// rollers press harder in some bands than others, and now and then a patch
// of the sheet is starved of ink. No two impressions come out the same.
//
// This module is pure: it hands you parameters, a halftone threshold, and a
// fragment shader. Drawing the artwork and running WebGL is up to you.

const TAU = Math.PI * 2;

/**
 * Sensible starting point for one impression.
 *
 * registration  plate offset, in pixels
 * halftone      halftone cell size, in pixels
 * bleed         ink bleed / absorption, 0..1
 * fiber         paper fibre visibility, 0..1
 * pressure      roller pressure banding, 0..1
 * starvation    ink starvation patches, 0..1
 * ink           overall ink density, 0..1
 * seed          which impression this is; same seed, same print
 */
export const defaultParams = {
  seed: 7,
  registration: 2.2,
  halftone: 6,
  bleed: 0.55,
  fiber: 0.5,
  pressure: 0.45,
  starvation: 0.35,
  ink: 0.92,
};

// --- small deterministic random -------------------------------------------
// mulberry32: tiny, fast, and good enough for deciding where the magenta
// plate lands this time.

function seedToInt(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) {
    return Math.floor(Math.abs(seed)) >>> 0;
  }
  const text = String(seed ?? "");
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(state) {
  let a = state >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (value, places) => {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
};

/**
 * Roll a fresh set of press settings from a seed. Deterministic: the same
 * seed always produces the same impression, a different seed a different
 * one. Call it with no argument to just pull another copy.
 */
export function randomiseParams(seed = Math.floor(Math.random() * 1e9), maybeSeed, amount) {
  // Two call shapes: randomiseParams(seed) rolls a fresh impression;
  // randomiseParams(params, seed, amount) nudges an existing sheet by
  // at most `amount` per dial — a re-pull, not a new setup.
  if (seed && typeof seed === 'object') {
    const base = seed;
    const rng = mulberry32(seedToInt(maybeSeed ?? 0));
    const drift = amount ?? 0.1;
    const ranges = { inkAbsorption:[0,1], paperFibre:[0,1], rollerPressure:[0,1],
      registrationError:[0,1], halftoneAngle:[0,90], halftoneFrequency:[10,300],
      pigmentMixing:[0,1], inkStarvation:[0,1], bleed:[0,1], fiber:[0,1],
      pressure:[0,1], starvation:[0,1], ink:[0,1] };
    const out = {};
    for (const [key, value] of Object.entries(base)) {
      if (typeof value !== 'number' || key === 'seed') { out[key] = value; continue; }
      const [lo, hi] = ranges[key] || [0, 1];
      const span = hi - lo;
      const nudged = value + (rng() * 2 - 1) * drift * span;
      out[key] = Math.min(hi, Math.max(lo, nudged));
    }
    return out;
  }
  const seedInt = seedToInt(seed);
  const rng = mulberry32(seedInt);
  return {
    seed: seedInt,
    registration: round(0.6 + rng() * 4.2, 2),
    halftone: round(4 + rng() * 6, 2),
    bleed: round(0.25 + rng() * 0.65, 3),
    fiber: round(0.2 + rng() * 0.7, 3),
    pressure: round(0.15 + rng() * 0.7, 3),
    starvation: round(rng() * 0.75, 3),
    ink: round(0.82 + rng() * 0.18, 3),
  };
}

/**
 * Clustered-dot halftone threshold at a point.
 *
 * Returns a value in 0..1: ink lands where the plate coverage at (x, y)
 * exceeds the threshold. The screen is rotated by `angle` radians, which is
 * how real plates avoid moiré — each colour gets its own angle.
 */
export function halftoneThreshold(x, y, cell, angle = 0) {
  // Short form halftoneThreshold(x, y, angleDegrees) over unit space,
  // for callers thinking in screen angles rather than cell pixels.
  if (angle === 0 && Number.isFinite(cell) && cell > 1.5) {
    angle = cell * Math.PI / 180;
    cell = 0.08;
  } else if (cell === undefined) {
    cell = 0.08; angle = 15 * Math.PI / 180;
  }
  if (!Number.isFinite(cell) || cell <= 0) return 0.5;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const u = (x * cos - y * sin) / cell;
  const v = (x * sin + y * cos) / cell;
  const t = 0.5 - 0.25 * (Math.cos(TAU * u) + Math.cos(TAU * v));
  return Math.min(1, Math.max(0, t));
}

// --- the press itself ------------------------------------------------------
// One fragment shader does the whole job: separate, misregister, screen,
// bleed, starve, and lay the four inks down on fibrous paper.
//
// Plate directions and roller phase are baked in from the seed, so a new
// impression wants a freshly compiled shader; everything else is a uniform,
// so sliders can move without recompiling.

function floatLiteral(value) {
  return Number(value).toFixed(5);
}

export function makeFragmentShader(params = {}) {
  // Accept the long dial names from the README table too.
  const alias = {};
  if (params.inkAbsorption !== undefined) alias.bleed = params.inkAbsorption;
  if (params.paperFibre !== undefined) alias.fiber = params.paperFibre;
  if (params.rollerPressure !== undefined) alias.pressure = params.rollerPressure;
  if (params.inkStarvation !== undefined) alias.starvation = params.inkStarvation;
  if (params.registrationError !== undefined) alias.registration = params.registrationError * 6;
  if (params.halftoneFrequency !== undefined) alias.halftone = 540 / Math.max(10, params.halftoneFrequency);
  const p = { ...defaultParams, ...alias, ...params };
  const rng = mulberry32(seedToInt(p.seed));

  // Each plate drifts in its own direction, by its own fraction of the
  // registration error. Black usually sits closest to true.
  const plateOffset = (reach) => {
    const angle = rng() * TAU;
    const distance = reach * (0.35 + rng() * 0.65);
    return `vec2(${floatLiteral(Math.cos(angle) * distance)}, ${floatLiteral(
      Math.sin(angle) * distance,
    )})`;
  };
  const offsetC = plateOffset(1.0);
  const offsetM = plateOffset(1.0);
  const offsetY = plateOffset(0.8);
  const offsetK = plateOffset(0.45);
  const rollerPhase = floatLiteral(rng() * TAU);
  const starveShift = `vec2(${floatLiteral(rng() * 40)}, ${floatLiteral(rng() * 40)})`;

  return `
precision highp float;

varying vec2 v_uv;

uniform sampler2D u_source;
uniform vec2 u_resolution;
uniform float u_seed;
uniform float u_registration;
uniform float u_halftone;
uniform float u_bleed;
uniform float u_fiber;
uniform float u_pressure;
uniform float u_starvation;
uniform float u_ink;

const vec2 OFFSET_C = ${offsetC};
const vec2 OFFSET_M = ${offsetM};
const vec2 OFFSET_Y = ${offsetY};
const vec2 OFFSET_K = ${offsetK};
const float ROLLER_PHASE = ${rollerPhase};
const vec2 STARVE_SHIFT = ${starveShift};

// Real screen angles, the ones that keep the rosette instead of moire.
const float ANGLE_C = 0.26180; // 15 degrees
const float ANGLE_M = 1.30899; // 75 degrees
const float ANGLE_Y = 0.0;
const float ANGLE_K = 0.78539; // 45 degrees

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amplitude * noise(p);
    p = p * 2.03 + vec2(17.3, 9.1);
    amplitude *= 0.5;
  }
  return value;
}

float screenThreshold(vec2 frag, float cell, float angle) {
  float c = cos(angle);
  float s = sin(angle);
  vec2 rotated = vec2(frag.x * c - frag.y * s, frag.x * s + frag.y * c) / cell;
  return clamp(0.5 - 0.25 * (cos(6.2831853 * rotated.x) + cos(6.2831853 * rotated.y)), 0.0, 1.0);
}

vec4 rgbToCmyk(vec3 rgb) {
  float k = 1.0 - max(rgb.r, max(rgb.g, rgb.b));
  float denom = max(1.0 - k, 0.0001);
  vec3 cmy = (1.0 - rgb - k) / denom;
  return vec4(clamp(cmy, 0.0, 1.0), k);
}

// Coverage of one plate at a point, with ink bleeding into the sheet:
// a small blur for absorption, plus a fibre-driven wobble so edges feather
// along the grain instead of staying ruler-straight.
float plateCoverage(vec2 uv, vec2 plateOffset, vec4 selector, float wobbleSeed) {
  vec2 px = 1.0 / u_resolution;
  vec2 drift = plateOffset * u_registration * px;

  vec2 frag = uv * u_resolution;
  float wick = noise(frag * 0.32 + wobbleSeed) - 0.5;
  float wick2 = noise(frag * 0.32 + wobbleSeed + 31.7) - 0.5;
  // Scaled by the halftone cell so bleed looks the same at any print size.
  vec2 feather = vec2(wick, wick2) * u_bleed * u_halftone * 0.35 * px;

  vec2 centre = uv + drift + feather;
  float radius = u_bleed * u_halftone * 0.45;
  vec2 d = vec2(radius) * px;

  float coverage = 0.0;
  coverage += dot(rgbToCmyk(texture2D(u_source, centre).rgb), selector) * 0.40;
  coverage += dot(rgbToCmyk(texture2D(u_source, centre + vec2(d.x, 0.0)).rgb), selector) * 0.15;
  coverage += dot(rgbToCmyk(texture2D(u_source, centre - vec2(d.x, 0.0)).rgb), selector) * 0.15;
  coverage += dot(rgbToCmyk(texture2D(u_source, centre + vec2(0.0, d.y)).rgb), selector) * 0.15;
  coverage += dot(rgbToCmyk(texture2D(u_source, centre - vec2(0.0, d.y)).rgb), selector) * 0.15;
  return coverage;
}

vec3 layInk(vec3 sheet, vec3 inkColour, float coverage, float threshold, float density, float edge) {
  // Dot gain: wet ink spreads, so mid-tones print darker than the plate says.
  float gained = clamp(coverage + u_bleed * 0.16 * edge + edge * 0.04, 0.0, 1.0);
  float soft = clamp(1.4 / max(u_halftone, 1.0), 0.05, 0.25);
  float dot = smoothstep(threshold - soft, threshold + soft, gained);
  // A whisper of ink mist beyond the dots, the way offset ink always ghosts.
  float amount = clamp(dot * density + coverage * u_bleed * 0.07, 0.0, 1.0);
  // Pigments multiply: each ink filters what is already on the sheet, so
  // overlaps darken and mix instead of one colour replacing another.
  vec3 filter = min(inkColour / vec3(0.965, 0.945, 0.895), vec3(1.0));
  return mix(sheet, sheet * filter, amount);
}

void main() {
  vec2 uv = v_uv;
  vec2 frag = uv * u_resolution;
  float seed = mod(u_seed, 997.0);

  // --- paper -------------------------------------------------------------
  float mottle = fbm(uv * 5.0 + seed * 0.13);
  vec3 paper = vec3(0.965, 0.945, 0.895) * (0.97 + mottle * 0.05);

  // Fibres run both ways through the sheet, stretched long and thin.
  float fibreA = noise(vec2(frag.x * 0.045, frag.y * 0.85) + seed);
  float fibreB = noise(vec2(frag.x * 0.85, frag.y * 0.045) + seed + 57.0);
  float fibre = (fibreA + fibreB) * 0.5;
  paper *= 1.0 + (fibre - 0.5) * 0.16 * u_fiber;

  // The odd dark fleck and dust spot that came with the stock.
  float fleck = hash(floor(frag * 0.5) + seed);
  paper *= 1.0 - step(0.9986, fleck) * 0.35 * (0.3 + u_fiber);

  // --- press behaviour -----------------------------------------------------
  // Roller pressure: bands across the sheet as it feeds through, warped a
  // little so they never look ruled.
  float bandWarp = fbm(vec2(uv.x * 3.0, uv.y * 1.5) + seed * 0.07);
  float band = sin(uv.y * 34.0 + bandWarp * 4.0 + ROLLER_PHASE);
  float chatter = sin(uv.y * 190.0 + ROLLER_PHASE * 2.0) * 0.3;
  float pressure = 1.0 + u_pressure * (band * 0.16 + chatter * 0.05);
  pressure *= 1.0 - u_pressure * 0.10 * smoothstep(0.75, 1.0, uv.y); // tail of the sheet

  // Ink starvation: blotchy patches and feed-direction streaks where the
  // rollers simply did not deliver.
  float patches = fbm(uv * vec2(2.6, 3.8) + STARVE_SHIFT + seed * 0.11);
  float streaks = noise(vec2(uv.x * 46.0, uv.y * 2.0) + seed * 0.31);
  float starved = smoothstep(0.52, 0.86, patches * 0.78 + streaks * 0.34);
  float feed = 1.0 - u_starvation * starved * 0.78;

  float density = clamp(u_ink * pressure * feed, 0.0, 1.15);

  // --- plates --------------------------------------------------------------
  float covC = plateCoverage(uv, OFFSET_C, vec4(1.0, 0.0, 0.0, 0.0), seed + 3.1);
  float covM = plateCoverage(uv, OFFSET_M, vec4(0.0, 1.0, 0.0, 0.0), seed + 11.7);
  float covY = plateCoverage(uv, OFFSET_Y, vec4(0.0, 0.0, 1.0, 0.0), seed + 23.3);
  float covK = plateCoverage(uv, OFFSET_K, vec4(0.0, 0.0, 0.0, 1.0), seed + 41.9);

  float cell = max(u_halftone, 1.5);
  float thrC = screenThreshold(frag, cell, ANGLE_C);
  float thrM = screenThreshold(frag, cell, ANGLE_M);
  float thrY = screenThreshold(frag, cell, ANGLE_Y);
  float thrK = screenThreshold(frag, cell, ANGLE_K);

  // Fibres drink more ink at edges, so coverage swells where the grain is
  // thirsty — but only near an edge, never out of blank paper.
  float thirst = (fibre - 0.5) * u_fiber * u_bleed * 0.35;

  // Process inks, laid in press order: yellow, magenta, cyan, black.
  // The colours carry the usual impurities — no process ink is pure.
  vec3 sheet = paper;
  sheet = layInk(sheet, vec3(0.98, 0.80, 0.10), covY, thrY, density,
                 covY * (1.0 - covY) * 4.0 * (0.5 + thirst));
  sheet = layInk(sheet, vec3(0.86, 0.13, 0.46), covM, thrM, density,
                 covM * (1.0 - covM) * 4.0 * (0.5 + thirst));
  sheet = layInk(sheet, vec3(0.10, 0.62, 0.74), covC, thrC, density,
                 covC * (1.0 - covC) * 4.0 * (0.5 + thirst));
  sheet = layInk(sheet, vec3(0.09, 0.09, 0.11), covK, thrK, density,
                 covK * (1.0 - covK) * 4.0 * (0.5 + thirst));

  // Slight darkening toward the sheet edges, where hands and rollers reach.
  float edgeShade = smoothstep(0.55, 1.05, length(uv - 0.5) * 1.35);
  sheet *= 1.0 - edgeShade * 0.05;

  gl_FragColor = vec4(clamp(sheet, 0.0, 1.0), 1.0);
}
`.trim();
}
