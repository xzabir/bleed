# Bleed

[![CI](https://github.com/xzabir/bleed/actions/workflows/ci.yml/badge.svg)](https://github.com/xzabir/bleed/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-1b1712.svg)](LICENSE)

A press, not a filter.

Bleed re-prints your artwork. It separates a flat image into cyan, magenta,
yellow and black plates, then lays those plates down the way a real press
does: a fraction out of register, screened into halftone dots, ink wicking
into paper fibre, roller pressure banding across the sheet, and patches
where the ink simply never arrived. The imperfections interact, because
they happen in the same pass — starve the ink and the dots break up; raise
the absorption and the misregistration stops looking like a glitch and
starts looking like a misprint.

And because it is a press, no two pulls are identical. Every seed is a
different impression. Print the same frame sixty times and the grain boils
the way a stack of slightly different copies does when you flip through it.

**[Pull a copy on the demo press →](https://xzabir.github.io/bleed/)**
Pick a machine, set the headline, move the dials, print another copy.

## Quickstart

Bleed is not on npm yet. Clone it and run the demo press, or import
the library from source (or `npm run build` and use `dist/`):

```sh
git clone https://github.com/xzabir/bleed.git
cd bleed
npm install
npm run dev     # the demo press, locally
```

```ts
import { BleedRenderer, createPress } from './src/index.js';

const canvas = document.querySelector<HTMLCanvasElement>('#sheet')!;
const press = new BleedRenderer(canvas); // WebGL2; throws if unavailable

// Start from a machine, then argue with its dials.
const params = createPress('riso', {
  seed: 42, // impression №42 — same seed, same sheet
  starvation: 0.6, // the drum is running dry
});

const artwork = new Image();
artwork.src = '/poster.png';
await artwork.decode();

press.setArtwork(artwork);
press.render(params);

// Another pull is another seed. Nothing else has to change.
params.seed = 43;
press.render(params);

// A PNG of the current impression, at twice the artwork's size.
// Pixel-measured detail scales with it, so it is the same print, bigger.
const png = await press.renderToPNG(2, params);
```

A still print is a poster. Re-printing every frame is printed animation:

```ts
let frame = 0;
function tick() {
  // Advance the seed and the sheet is re-printed: register breathes,
  // fibre re-rolls, a dry patch wanders and heals. Pulling every
  // second or third frame still boils like ink and costs less —
  // printed animation is choppy in exactly that way.
  press.render({ ...params, seed: 1000 + frame++ });
  requestAnimationFrame(tick);
}
tick();
```

Same seed, same sheet, every time — so a frame you like can be re-printed
exactly, and a whole sequence can be rendered deterministically. A
complete, runnable version of the above is in
[`examples/basic.ts`](examples/basic.ts).

## The four machines

You don't start from a blank press. You start from a machine with a
temperament, then turn its dials:

| Preset        | Temperament                                                                                                                         |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `riso`        | Grain-touch (FM) screening and soy ink on uncoated stock, one colour per pass and the second pass never quite landing on the first. |
| `offset`      | The well-run press: fine AM screen, plates in register, coated sheet that keeps ink where it was put. The default.                  |
| `newsprint`   | Coarse screen on thirsty grey-yellow stock. Ink wicks, dots swell, the sheet prints a little hungry.                                |
| `photocopier` | Toner sitting on bright stock instead of sinking in, drum bands across the page, cartridge running low.                             |

```ts
createPress(); // offset, house settings
createPress('newsprint', { seed: 7 }); // newsprint, your pull
createPress('riso', { inks: { k: 0.5 } }); // one plate turned down
```

`createPress` returns a complete, mutable `PressParams` — presets
themselves are frozen and never handed out. Exact dial settings for each
machine, plus extra recipes, are in [docs/presets.md](docs/presets.md);
a worked poster is in
[examples/risograph-poster.md](examples/risograph-poster.md).

## The dials

Most dials run `0` (the press behaving itself) to `1` (the press having
a day). Out-of-range values are clamped onto the dial's travel rather
than throwing — a slider, a saved preset and a hand-edited JSON file all
land safely.

| Parameter         | Range          | What it does on press                                                                                                       |
| ----------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `seed`            | uint32         | Which impression this is. Same seed, same print.                                                                            |
| `registration`    | 0–1            | How far the plates drift out of register, normalised so the fringe scales with the sheet. Black drifts least, as it should. |
| `halftone`        | `'am' \| 'fm'` | Screening style: AM clustered dots at the process angles, or FM stochastic grain with no angles and no rosette.             |
| `screenFrequency` | 10–300         | Screen ruling, lines per inch (dots per inch under FM). Coarse newsprint lives near 85, glossy offset near 150.             |
| `inkBleed`        | 0–1            | Lateral wick: wet ink spreading sideways along the sheet, feathering edges and swelling dots.                               |
| `absorption`      | 0–1            | How thirstily the stock drinks ink down into itself, softening and darkening the lay. Coated paper sips; newsprint gulps.   |
| `fibre`           | 0–1            | Paper grain the ink catches and skips on, flecks included.                                                                  |
| `rollerBanding`   | 0–1            | Bands across the page where roller pressure, and therefore density, rises and falls.                                        |
| `starvation`      | 0–1            | Ink running thin: coverage breaking into pale patches and feed-direction streaks.                                           |
| `paper`           | `[r, g, b]`    | The bare sheet, sRGB components 0–1. White in your artwork becomes this.                                                    |
| `inks`            | `{c,m,y,k}`    | Per-plate ink strength, 0–1 each. `0` takes a plate off the press entirely.                                                 |

## API

Everything public is exported from `src/index.ts`, with types. No
runtime dependencies.

### `new BleedRenderer(canvas, params?)`

The press itself, WebGL2. Throws if the browser won't provide a context.
Size the canvas before rendering — its pixel size is the print size.
`createBleedRenderer(canvas, params?)` is the same press as a factory.

- `setArtwork(source)` — load the artwork to be re-printed: an
  `HTMLCanvasElement`, `HTMLImageElement`, `ImageBitmap`,
  `HTMLVideoElement` or `OffscreenCanvas`. Replaces any previous sheet.
  Throws if the source has no size yet, so wait for it to load.
- `setParams(params)` — turn dials without printing. Partial setups
  merge over the current one, ink strengths plate by plate, so a
  slider can send just the dial it moved.
- `render(params?)` — print one impression. Pass a full setup from
  `createPress`; call with no argument to re-print the last setup.
  Dials are canonical `PressParams` throughout: `registration` 0..1
  (8px of plate drift end to end), `halftone` `'am' | 'fm'`,
  `screenFrequency` in lines per inch, `inkBleed`, `absorption`,
  `fibre`, `rollerBanding`, `starvation`, `paper`, per-plate `inks`.
- `renderToPNG(scale?, params?) → Promise<Blob>` — pull a PNG relative
  to the artwork's own size; pixel-measured dials scale with it, so a
  2× export is the same print, bigger. The canvas is restored
  afterwards.
- `resize(width, height)` — size the sheet in pixels.
- `params` — the dials as the press currently understands them, in
  print units (`normalizePressParams` does that conversion).
- `artworkDimensions` — the loaded artwork's size, or `null`.
- `dispose()` — shut the press down and release the GPU resources.
- `compositePixel(sample, x, y, width, height, params?)` — the same
  press model on the CPU, one pixel at a time, no GPU. This is what
  the tests assert on; `pressCharacter(seed)` rolls the seeded plate
  drift, roller phase, and starvation offset.
- `renderPressPixels(sample, width, height, params?)` — a whole sheet
  on the CPU into an RGBA buffer; `renderPressRows(...)` prints it a
  band at a time so a page can stay responsive, and
  `samplerFromPixels(data, width, height)` feeds either from raw
  pixels. `pressBackend(webgl2Available)` picks `'webgl2'` or `'cpu'`.
  The demo press falls back to this when WebGL2 won't lend itself —
  same dials, smaller sheet, slower pull.

### Press setups

- `createPress(preset?, overrides?) → PressParams` — roll a setup off a
  machine (`'riso' | 'offset' | 'newsprint' | 'photocopier'`, default
  `'offset'`). Throws `RangeError` for a press that doesn't exist;
  dials out of range are clamped.
- `clampParams(params?) → PressParams` — bring any partial setup onto
  the scales, filling gaps from the default offset press.
- `PRESETS`, `PRESET_NAMES`, `PRESET_INFO`, `DEFAULT_PARAMS`,
  `DEFAULT_PRESET`, `PARAM_RANGES`, `isPresetName` — the machines, their
  nameplates, and where each dial stops, for building your own controls.

### Writing a setup down

- `exportPresetJSON(params, { name? }) → string` — serialise a setup as
  preset JSON. Deterministic: identical settings, identical bytes.
  `createPreset` builds the envelope object; `PRESET_FORMAT` /
  `PRESET_VERSION` name it.
- `parsePreset(json) → PressParams` — load it back, validating as it
  goes (`parsePresetJSON` is an alias). Also accepts a bare params
  object for hand-written recipes. `validatePressParams` /
  `isPressParams` check a setup without the envelope; failures throw
  `PresetError` listing every problem.
- `exportSpecSheet(params, options?) → string` — a printable spec sheet
  for one setup as a standalone HTML document, preset JSON included:
  pin it above the press and the same sheet comes off it later.
  `exportSpecSheetText` is the same sheet as plain text.
- `downloadBlob(filename, blob)`, `downloadText(filename, text,
mimeType?)`, `sanitizeFilename(name)` — hand files to the browser.
- `exporters` — all of the above as one namespace object.

### The model underneath

The helpers the press is built from are exported too, for anyone
building their own sheet: colour (`rgbToCmyk`, `cmykToRgb`, `mixInks`,
`layInk`, `applyDotGain`, `INK_COLORS`, `PRINT_ORDER`, …), halftone
(`amThreshold`, `fmThreshold`, `screenValue`, `screenedCoverage`,
`SCREEN_ANGLES_DEG`, `cellFromLpi`, …), ink (`bleedKernel`,
`wickOffset`, `starvationFactor`, `pressureAt`, …), and paper
(`paperColorAt`, `fibreNoise`, `fbm`, `hash2`, …). `INK_CHANNELS`
(`['c', 'm', 'y', 'k']`) is exported once, from the press setup.

## What happens on press

Roughly in the order it happens to a real sheet — the full account, with
the maths and the cheating, is in [docs/press-model.md](docs/press-model.md):

1. **Separation.** RGB is split into CMYK plates.
2. **Registration.** Each plate is sampled at its own seeded offset.
   Edges fringe; flat areas stay honest.
3. **Absorption.** Coverage softens and feathers along the grain;
   mid-tones gain, because wet ink spreads.
4. **Screening.** AM plates are thresholded at the process angles — cyan
   15°, magenta 75°, yellow 0°, black 45° — so rosettes form and moiré
   falls out of the geometry. FM plates get stochastic grain instead.
5. **Pigment mixing.** Inks multiply onto the sheet in press order
   (yellow, magenta, cyan, black), impurities and all. Overlaps go muddy
   in the right way.
6. **Paper, pressure, starvation.** Fibre, flecks and mottle in the
   stock; roller bands modulating density; blotchy patches and streaks
   where the ink ran thin.

## Honest state of the press

This is a working press, not a finished edition. Version 0.2, and while
it is 0.x the dials may still move between minor versions.

- **It is an approximation wearing a press's clothes.** Absorption is a
  small blur with a noise wobble, not ink diffusing through cellulose.
  Banding is warped sine, starvation is fbm, fibre is stretched noise.
  Anyone who has run a real press will find the seams; the aim is that
  the seams are in the right places.
  [docs/press-model.md](docs/press-model.md) lists exactly where it cheats.
- **No colour management.** Separation is the textbook-naive conversion
  with no ICC profiles, no calibrated inks, and your source treated
  as-is. Rich blacks and saturated blues will not behave the way a print
  shop would promise. Flat graphic artwork survives happily; photographs
  get a printed look, not a proofed one.
- **Process colour only.** Four CMYK plates. The `riso` preset gets the
  _feel_ of a duplicator — grain, drift, thirst — but it is CMYK
  underneath, not fluorescent pink off a drum.
- **The output is an opaque sheet.** White in your artwork becomes
  paper, and transparent artwork is treated as unprinted paper — the
  colour hiding under the alpha does not print.
- **The CPU press is a proof, not a production run.** Without WebGL2
  the demo prints on the CPU at a smaller sheet, band by band — the
  same model, but a pull takes a moment and the download is 720px
  wide, not print size. On the GPU the shader takes twenty texture
  taps per pixel plus noise: fine on a desktop at poster size, a real
  cost full-screen on a phone. Print at the size you display.
- Parameters are tuned by eye against test prints, not against a
  densitometer.

What it does do, already: take clean digital artwork and return something
with a sheet, a roller and a bad day in it — differently, every frame.

## On the drying rack

- **Risograph ink profiles.** True spot-ink separations for the inks
  people actually print with — fluorescent pink that will not sit still,
  teal that overprints into near-black, rice-based inks that stay
  slightly wet and offset onto the next sheet. Two drums, two passes,
  register error between them. This is the big one.
- **Video export.** Render a sequence frame by frame — each frame its
  own seeded pull — and write it out as video (WebCodecs where
  available), instead of screen-recording a canvas and hoping.
  Deterministic seeds mean a re-export is the same edition.
- **Paper stocks.** Named sheets instead of a fibre dial and a tint:
  newsprint, cartridge, recycled fleck, glossy coated, each carrying
  its own absorption, fibre and whiteness.
- **Plate wear.** Long runs degrade. Edges fill in, fine lines drop
  out, and frame 4,000 should not look like frame 1.

## Working on Bleed

```sh
npm install
npm run dev     # the demo press, locally
npm run check   # typecheck, lint, test prints
npm run build   # library into dist/
npm run build:demo # demo press into dist-demo/ (what Pages deploys)
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before sending a change, and
[CHANGELOG.md](CHANGELOG.md) for what each edition changed.

## Licence

MIT. Print what you like with it. See [LICENSE](LICENSE).
