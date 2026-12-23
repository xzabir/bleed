# Bleed

A press, not a filter.

Bleed is a small rendering engine for artwork that looks physically
manufactured — printed, pulled, and slightly at the mercy of the machine
that made it. Feed it an image and it re-prints it: ink sinks into paper
fibre, rollers lay pressure unevenly across the sheet, colours land a
fraction out of register, halftone screens interfere with each other, and
now and then the ink simply runs thin.

Nothing here is a clean overlay of "texture" pasted on top of a finished
picture. The imperfections are part of the rendering itself, which means
they interact: starve the ink and the halftone dots break up; raise the
absorption and the registration error stops looking like a glitch and
starts looking like a misprint.

And because it is a press, no two pulls are identical. Every frame is
printed differently.

## The pull

Bleed v0.1 is a single ES module with no dependencies. It does not own
your canvas or your renderer — it hands you a fragment shader and the
parameters to drive it, and you print with whatever WebGL setup you
already have.

```js
import {
  makeFragmentShader,
  defaultParams,
  randomiseParams,
} from './src/bleed.js';

// One still print.
const shader = makeFragmentShader(defaultParams);

// One print, slightly further from register and hungrier for ink.
const misprint = makeFragmentShader({
  ...defaultParams,
  registrationError: 0.7,
  inkStarvation: 0.45,
});
```

`makeFragmentShader(params)` returns GLSL source for a fragment shader
that samples your artwork from a texture uniform and writes the printed
result. Partial parameter objects are merged over the defaults, so you
only set what you are changing. Plate directions and roller phase are baked in from the seed, so a new
impression wants a freshly compiled shader; the dials themselves are
uniforms (`u_registration`, `u_halftone`, `u_bleed`, …), so sliders can
move without recompiling. Open `index.html` for the press itself:
editable headline, seven sliders, and a button that pulls another copy.

## What happens on press

Roughly in the order it happens to a real sheet:

1. **Registration.** Each colour channel is sampled at a slightly
   different offset, the way separate plates never quite agree on where
   the paper is. Edges fringe; flat areas stay honest.
2. **Halftone screening.** Continuous tone is broken into a dot screen at
   a chosen angle and frequency. Where screens overlap, they interfere —
   moiré is not added as an effect, it falls out of the geometry.
3. **Pigment mixing.** Colours mix subtractively, like ink on paper,
   rather than additively like light on a screen. Overlaps go muddy in
   the right way.
4. **Ink absorption.** Ink wicks outward along the paper and softens.
   Hard digital edges lose their certainty, more where the ink is heavy.
5. **Paper fibre.** The sheet itself has a grain. Ink catches on fibres
   and skips between them, so flat colour is never quite flat.
6. **Roller pressure.** Pressure varies across the sheet and along the
   direction of travel, so one corner prints darker than another.
7. **Ink starvation.** Where the roller has run thin, coverage breaks
   up into speckle and pale patches — the print equivalent of a dry
   brush.

## The controls

All parameters are plain numbers. Most run from `0` (the press behaving
itself) to `1` (the press having a day).

| Parameter      | Default | Range  | What it does on press |
| -------------- | ------- | ------ | --------------------- |
| `registration` | `2.2`   | px     | How far the plates drift out of register. |
| `halftone`     | `6`     | px     | Halftone cell size. Small is a glossy magazine, large is newsprint. |
| `bleed`        | `0.55`  | 0–1    | How far ink wicks into the sheet and softens edges. |
| `fiber`        | `0.5`   | 0–1    | Strength of the paper grain the ink catches and skips on. |
| `pressure`     | `0.45`  | 0–1    | How unevenly roller pressure is laid across the sheet. |
| `starvation`   | `0.35`  | 0–1    | How much the ink runs thin and coverage breaks up. |
| `ink`          | `0.92`  | 0–1    | Overall ink density. |
| `seed`         | `7`     | int    | Which impression this is. Same seed, same print. |

The long names work too, if you prefer the press-room vocabulary:
`inkAbsorption`, `paperFibre`, `rollerPressure`, `registrationError`
(0–1), `halftoneFrequency` and `inkStarvation` are accepted as aliases.

## Every frame is a new pull

A still image printed once is a poster. The same image printed sixty
times a second, each pull very slightly different, is something else:
the grain boils, the register breathes, a dry patch wanders and heals.
That is how printed animation — risograph loops, photocopied frames,
hand-inked cels shot off paper — actually feels, and it is the thing a
static texture overlay can never give you. Freeze the texture and the
eye reads it as dirt on the lens; re-print every frame and the eye reads
it as a material.

So Bleed is built to be re-run per frame. Advance the seed each frame,
and nudge the parameters the way a press drifts during a run:

```js
let params = { ...defaultParams };

function frame(n) {
  // Small, seeded drift — the press warming up, ink thinning,
  // register wandering a hair and coming back.
  params = randomiseParams(defaultParams, n, 0.05);
  draw(makeFragmentShader(params), /* seed */ n);
  requestAnimationFrame(() => frame(n + 1));
}
```

`randomiseParams(params, seed, amount)` returns a new parameter set
nudged by up to `amount` around the one you pass in. The same seed
always gives the same pull, so a frame you like can be re-printed
exactly, and a whole sequence can be rendered deterministically and
exported frame by frame. Keep `amount` small (0.03–0.08) for a press in
good order; push it past 0.2 and you are printing on a machine that
should probably be serviced.

## Honest state of the press: v0.1

This is a first proof, not a finished edition.

- One fragment shader, one pass. The physics is approximated in the
  shader — absorption is a softening and darkening model, not a fluid
  simulation of ink in cellulose, and anyone who has run a real press
  will find places where it cheats.
- No renderer, loader, or UI. You bring the canvas and the texture.
- One screen angle for the whole image. Real process printing screens
  each channel at its own angle; that is coming, and it is where the
  interesting interference lives.
- No colour management. Pigment mixing is subtractive in spirit, not
  calibrated against any measured ink.
- Parameters are tuned by eye against test prints, not against a
  densitometer.

What it does do, already: take clean digital artwork and return
something with a sheet, a roller, and a bad day in it — differently,
every frame.

## On the drying rack

- **Risograph ink profiles.** Measured-ish behaviour for the inks people
  actually print with — fluorescent pink that will not sit still,
  teal that overprints into near-black, the way rice-based inks stay
  slightly wet and offset onto the next sheet.
- **Paper stocks.** Named sheets instead of a fibre slider: newsprint,
  cartridge, recycled fleck, glossy coated. Each stock carries its own
  absorption, fibre, and whiteness, the way choosing paper is the first
  decision in a real print run.
- **Per-channel screens.** A screen angle and frequency per colour
  channel, with real rosette patterns and real moiré when you get them
  wrong.
- **Video export.** Render a sequence frame by frame — each frame its
  own pull, deterministically seeded — and write it out as video,
  rather than screen-recording a canvas and hoping.
- **Plate wear.** Long runs degrade. Edges fill in, fine lines drop
  out, and frame 4,000 should not look like frame 1.

## Test prints

```sh
node --test
```

The tests cover the shader generation, the parameter defaults and
their ranges, seeded randomisation, and the halftone threshold — the
parts that must behave the same on every machine, even if the prints
never do.

There is a worked recipe in
[`examples/risograph-poster.md`](examples/risograph-poster.md) if you
want a starting point that looks like it came off a duplicator in a
community print room.

## Licence

MIT. Print what you like with it. See [LICENSE](LICENSE).
