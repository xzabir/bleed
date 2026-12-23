# Changelog

Notable changes to the press, newest first. Versions follow semver in
spirit: while Bleed is 0.x, a minor bump may move the dials.

## Unreleased

- A CPU press for browsers without WebGL2. `renderPressPixels` /
  `renderPressRows` print a whole sheet (or a band of it) with the
  same model `compositePixel` describes, `samplerFromPixels` feeds
  them from raw pixels, and `pressBackend` picks the press. The demo
  falls back to it automatically: same dials, presets and seed, a
  smaller proof printed band by band, and a 720px PNG download.

## 0.2.0 — 2026-12-23

The press grows up: a typed package, four machines, and a renderer of
its own. ESM and CJS builds with types, no runtime dependencies. Not
on npm yet — clone the repo and run the demo press, or import from
source.

### Added

- `BleedRenderer` — the WebGL2 press. `setArtwork` loads a canvas,
  image, bitmap, video or offscreen canvas; `render(params)` prints one
  impression; `renderToPNG(scale, params)` pulls a PNG relative to the
  artwork's size with the canvas restored afterwards; `dispose` shuts
  the press down. A blank sheet prints until artwork arrives, so
  `render()` never has nothing to say.
- Four preset machines — `riso`, `offset` (the default), `newsprint`,
  `photocopier` — via `createPress(preset, overrides)`, with `PRESETS`,
  `PRESET_INFO`, `PARAM_RANGES` and `clampParams` for building your own
  controls. Presets are frozen; you always get a mutable copy, and
  out-of-range dials are clamped rather than thrown.
- The full dial set as one typed `PressParams`: seed, normalised
  registration, AM/FM halftone with screen frequency, ink bleed and
  absorption as separate dials, fibre, roller banding, starvation,
  paper colour, and per-plate ink strengths (0 takes a plate off the
  press).
- FM stochastic screening alongside AM at the process angles (cyan 15°,
  magenta 75°, yellow 0°, black 45°). The riso and photocopier presets
  screen FM; offset and newsprint screen AM.
- Writing a setup down: `exportPresetJSON` / `parsePreset` for
  deterministic, validated preset JSON, and `exportSpecSheet` for a
  printable HTML spec sheet with the preset on it.
- A CPU reference implementation of the press model sharing the noise
  hash, screen thresholds and constants with the shader, so printed
  pixels can be asserted in tests without a GPU.
- Demo press: four machines, editable specimen poster, your own artwork
  upload, impression counter and PNG download.
- Docs: the press model and where it cheats (`docs/press-model.md`),
  the machines and extra recipes (`docs/presets.md`), a risograph
  poster recipe (`examples/risograph-poster.md`), and a minimal
  runnable example (`examples/basic.ts`).

### Known limits

- Naive RGB→CMYK separation, no colour management, inks chosen by eye.
- Process colour only: no spot inks yet, so `riso` is CMYK doing an
  impression of a duplicator. True risograph drum profiles and video
  export are the roadmap.
- The output is an opaque sheet; transparent artwork prints as
  unprinted paper. WebGL2 or nothing —
  no canvas-2D fallback.

## 0.1.0 — 2026-12-23

First proof: a single dependency-free ES module generating one fragment
shader — CMYK separation, registration drift, halftone screens, ink
absorption, paper fibre, roller pressure and starvation — plus a demo
page with seven sliders. Superseded the same day by 0.2.0; kept here
because a press remembers its first pull.
