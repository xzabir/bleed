// Bleed — a press, not a filter.
//
// Start with a machine, turn the dials, print:
//
//   import { BleedRenderer, createPress } from './src/index.js';
//
//   const press = new BleedRenderer(canvas);
//   press.setArtwork(artwork);
//   press.render(createPress('riso', { seed: 42, starvation: 0.6 }));
//
// Everything public is re-exported from here: the press and its CPU
// twin, the four machines and their presets, the colour / halftone /
// ink / paper helpers the model is built from, and the ways of writing
// a setup down — preset JSON to load again later, a spec sheet to pin
// above the press, and plain file downloads for the browser.

export type {
  HalftoneMode,
  InkChannel,
  InkStrengths,
  PaperColor,
  PartialPressParams,
  PresetName,
  PressParams,
  ReadonlyPressParams,
} from './core/types.js';

// The machines, and the two ways onto them.
export {
  clampParams,
  createPress,
  DEFAULT_PARAMS,
  DEFAULT_PRESET,
  INK_CHANNELS,
  isPresetName,
  PARAM_RANGES,
  PRESET_INFO,
  PRESET_NAMES,
  PRESETS,
} from './core/press.js';
export type { PresetInfo, PressParamRange } from './core/press.js';

// The press itself (WebGL2) and its CPU twin, compositePixel, which
// prints the same model without a GPU.
export {
  BleedRenderer,
  compositePixel,
  createBleedRenderer,
  DEFAULT_PRESS_PARAMS,
  FRAGMENT_SHADER,
  normalizePressParams,
  pressBackend,
  pressCharacter,
  renderPressPixels,
  renderPressRows,
  samplerFromPixels,
  VERTEX_SHADER,
} from './core/renderer.js';
export type {
  ArtworkSample,
  ArtworkSampler,
  ArtworkSource,
  NormalizedPressParams,
  PressBackend,
  PressCharacter,
} from './core/renderer.js';

// Colour: separation, pigment mixing, dot gain. (INK_CHANNELS lives
// with the press setup in core/press and is re-exported from there.)
export {
  applyDotGain,
  cmykToRgb,
  compensateDotGain,
  INK_COLORS,
  layInk,
  mixInks,
  PRINT_ORDER,
  rgb,
  rgbFromHex,
  rgbToCmyk,
  rgbToHex,
  toCmyk,
  toRgb,
  totalInkCoverage,
} from './core/color.js';
export type { Cmyk, CmykTuple, MixOptions, Rgb, Rgba, RgbTuple } from './core/color.js';

// Halftone screens: AM at the process angles, FM stochastic grain.
export {
  amThreshold,
  amThresholdAtAngle,
  cellFromLpi,
  fmThreshold,
  normaliseChannel,
  SCREEN_ANGLES_DEG,
  SCREEN_ANGLES_RAD,
  screenedCoverage,
  screenValue,
} from './core/halftone.js';
export type { ScreenMode } from './core/halftone.js';

// Ink behaviour: bleed kernels, wicking, starvation, roller pressure.
export {
  absorptionSigma,
  bleedKernel,
  bleedRadius,
  CROSS_TAPS,
  gaussianKernel1D,
  pressureAt,
  starvationFactor,
  starvationNoise,
  starvationSpeckle,
  wickOffset,
} from './core/ink.js';
export type { BleedKernel } from './core/ink.js';

// Paper and the seeded noise everything is rolled from.
export {
  clamp,
  clamp01,
  DEFAULT_PAPER_TINT,
  fbm,
  fibreNoise,
  fleckAt,
  hash2,
  mottleNoise,
  paperColorAt,
  seedToInt,
  smoothstep,
  valueNoise,
} from './core/paper.js';
export type { PaperOptions } from './core/paper.js';

// Writing a setup down, and handing files to the browser.
export {
  createPreset,
  exportPresetJSON,
  isPressParams,
  parsePreset,
  parsePresetJSON,
  PRESET_FORMAT,
  PRESET_VERSION,
  PresetError,
  validatePressParams,
} from './exporters/preset.js';
export type { BleedPreset, ExportPresetOptions } from './exporters/preset.js';
export { exportSpecSheet, exportSpecSheetText } from './exporters/spec-sheet.js';
export type { SpecSheetOptions } from './exporters/spec-sheet.js';
export { downloadBlob, downloadText, sanitizeFilename } from './exporters/download.js';

import { downloadBlob, downloadText, sanitizeFilename } from './exporters/download.js';
import {
  createPreset,
  exportPresetJSON,
  isPressParams,
  parsePreset,
  parsePresetJSON,
  PresetError,
  validatePressParams,
} from './exporters/preset.js';
import { exportSpecSheet, exportSpecSheetText } from './exporters/spec-sheet.js';

/** The exporters as one namespace, for callers who prefer a bag. */
export const exporters = {
  createPreset,
  exportPresetJSON,
  parsePreset,
  parsePresetJSON,
  validatePressParams,
  isPressParams,
  PresetError,
  exportSpecSheet,
  exportSpecSheetText,
  downloadBlob,
  downloadText,
  sanitizeFilename,
};
