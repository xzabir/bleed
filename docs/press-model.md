# The press model

How a sheet actually gets printed in Bleed, stage by stage, and where the
model stops pretending. If you are tuning the dials, the first half tells
you what each one really moves. If you are deciding whether Bleed is
honest enough for your artwork, read the second half.

Everything happens in one WebGL2 fragment shader pass inside
`BleedRenderer`. The dials and the seed arrive as uniforms — plate drift
directions, roller phase and the starvation offset are rolled from the
seed on the CPU and passed in — so sliders move and impressions change
without recompiling anything. The same model also exists as a CPU
reference implementation sharing the noise hash, screen thresholds and
constants, so the maths can be tested without a GPU.

## The sheet, in order

### 1. Paper

The sheet starts as the `paper` colour you chose — warm off-white on the
riso, grey-yellow on newsprint, near-white on the photocopier — mottled
by low-frequency fbm so no two areas of stock are quite the same white.
Fibre is noise stretched long and thin through the sheet: ink catches on
it and skips between it, so flat colour is never quite flat. A hash
threshold drops the odd dark fleck and dust spot into the stock. The
`fibre` dial scales all of this. Paper is a tint and a grain strength,
not yet a named stock with its own behaviour — that is on the roadmap.

### 2. Separation

Your artwork is split into plates with the textbook-naive conversion:

```
k = 1 − max(r, g, b)
c, m, y = (1 − channel − k) / (1 − k)
```

No ICC profile, no rendering intent, no grey-component replacement or
under-colour removal, no linearisation. Whatever your texture holds is
what gets separated. This is the single largest cheat in the model, and
it shows in predictable places: saturated blues go violet-grey, rich
blacks print as four heavy plates instead of one, and skin tones carry
more magenta and yellow than a press operator would allow. Flat graphic
artwork — posters, type, illustration — survives it happily. Photographs
get a printed look, but not a _proofed_ one.

### 3. Registration

Each plate is sampled at its own offset, rolled from the seed: cyan and
magenta drift the full `registration` distance in random directions,
yellow about 80% of it, black about 45% — black usually sits closest to
true, because the eye reads sharpness from the black plate. The dial is
normalised 0..1 and the renderer scales it to pixels — 8px end to end
at the size you render — so the same setup fringes harder, relative to
the artwork, on a thumbnail than on a poster. (`renderToPNG` scales
the drift with the export, so an exported PNG is the same print,
bigger.) Registration is a rigid translation per plate: real
misregistration also stretches, skews and varies down the sheet as
paper feeds crooked, and none of that is modelled.

### 4. Absorption and dot gain

Before screening, each plate's coverage is gathered from a small cross
of taps around the sample point, wobbled by noise. Two dials share this
stage, because they are two different physical things: `inkBleed` is
lateral wick, ink spreading sideways along the sheet — it sets the tap
radius (scaled by the halftone cell) and the noise wobble; `absorption`
is the stock drinking ink down into itself, and it shows up as dot
gain rather than blur. Two effects fall out of this:

- **Edge feathering.** Hard digital edges lose their certainty, more
  where the ink is heavy, and the feather follows noise rather than a
  ruler, so it reads as wicking instead of blur.
- **Dot gain.** Coverage is pushed up near mid-tones (`coverage ×
(1 − coverage)` peaks at 50%), because wet ink spreads and mid-tones
  print darker than the plate says. The gain coefficient is
  `0.25 + 0.5 × absorption`, plus a contribution from `inkBleed`;
  fibre modulates it further: thirsty grain drinks more at edges,
  never out of blank paper.

This is a blur with good manners, not diffusion. Ink does not travel
along actual fibres, does not pool, and does not depend on how much ink
the previous plate laid down — wet-on-wet trapping is not modelled, and
plates are laid in a fixed order (yellow, magenta, cyan, black) with no
interaction between them beyond multiplying onto the sheet.

### 5. Screening

Two screens, the two a real press room argues about. **AM** is the
classic clustered dot: a cosine threshold function rotated per plate to
the process angles — cyan 15°, magenta 75°, yellow 0°, black 45°. Those
angles are why the rosette forms, and why moiré appears when your source
already contains a screen or a fine repeating pattern: the interference
is real geometry, not an effect. **FM** is stochastic screening:
microdots of one size scattered by a seeded hash, denser where the tone
is darker. No angles, no rosette, no moiré — instead a fine grain that
breaks up beautifully when the ink runs thin, which is why the riso and
photocopier presets use it. `screenFrequency` is the ruling in lines
per inch (dots per inch under FM), and the threshold edge is softened
slightly, which keeps dots from shimmering quite as hard when animated,
at the cost of dots a touch less crisp than a real screen.

What is not here: elliptical dots, per-plate rulings, or a screen tied
to a physical output size in inches — the ruling is measured against
the sheet you render, so proof at final size.

### 6. Pigment

Inks multiply onto the sheet — each ink filters what is already down, so
overlaps darken and mix subtractively instead of one colour replacing
another. The process inks carry their usual impurities (the cyan leans
green, the magenta leans red, the yellow is not pure), which is why
overprints go muddy in the right direction. A whisper of ink mist —
coverage leaking past the dots, scaled by `inkBleed` — keeps flat areas from
looking digitally clean. But the ink colours are three numbers chosen by
eye, not measured spectral data, and multiplying RGB triples is a
caricature of pigment mixing. Spot inks, overprint behaviour of real
riso drums, and fluorescent anything are roadmap, not shipped.

### 7. Pressure and starvation

Density — how much ink actually lands — is modulated before the plates
are laid:

- **Roller pressure** is banding along the feed direction: a sine warped
  by fbm so the bands never look ruled, a finer chatter on top, and a
  lighter tail where the sheet leaves the press. The `rollerBanding`
  dial scales the whole thing. It is one-dimensional; real pressure also
  varies across the sheet, roller to roller, and repeats with the roller
  circumference. None of that is in here.
- **Starvation** is fbm patches plus feed-direction streaks, thresholded
  so coverage breaks up into pale blotches rather than fading evenly.
  The patch layout is rolled from the seed, so a dry patch wanders
  between impressions. It does not deplete over a run or refill — every
  pull is equally thirsty.
- The per-plate `inks` strengths are the density each plate brings to
  the argument; `0` takes a plate off the press entirely.

### 8. Finishing

A slight darkening toward the sheet edges, where hands and rollers
reach, and the sheet is done. Output is opaque: alpha in your source is
ignored, white becomes paper.

## Where it cheats, collected

- Naive RGB→CMYK, no colour management, inks chosen by eye.
- Absorption is a five-tap blur plus noise wobble; no diffusion, no
  trapping, no ink–ink interaction, no drying.
- Registration is a rigid per-plate offset; no skew, stretch or feed
  wander down the sheet.
- Paper is a tint plus a grain dial, not a named stock; one screen
  ruling for all four plates, fixed AM angles.
- Pressure bands run one way; starvation does not deplete or repeat with
  a roller.
- No cockling, embossing, show-through, offsetting onto the next sheet,
  or plate wear over a run. (Plate wear is on the roadmap; the rest may
  stay somebody else's problem.)
- The screen ruling is measured against the rendered sheet, not a
  physical size in inches: `screenFrequency` becomes a cell in output
  pixels (540 / lpi), so the same setup at a different canvas size is
  a different print, not the same print scaled — proof at final size.
  (`renderToPNG` is the exception: it scales the cell with the export.)
  None of this is quite what a press operator means by 150 lpi.

## Cost

Twenty texture taps per pixel (four plates × five coverage taps) plus
several octaves of value noise, in one WebGL2 pass. On a desktop GPU
that is nothing at poster size. On a phone at full device pixel ratio
it is a real shader — print at display size, cap your DPR, and if you
are animating, pulling every second or third frame still boils like ink
and costs a fraction of the work.

## Tuning notes from the print room

- **Registration reads as flavour in a narrow band.** Near 0 it is a
  rendering error; the riso preset's 0.68 is a second pass through a
  machine; at 1 the colours stop describing the same picture.
- **Starvation needs flat areas to show in.** On busy artwork it reads
  as noise — turn it down and let `fibre` do the work.
- **Bleed and screen ruling fight.** A coarse screen with high
  `inkBleed` melts into mush; a fine screen with low bleed looks like a
  screenshot of a magazine. Move them in opposite directions.
- **Proof at final size.** Dots, drift and fibre are all sized in
  pixels. A proof at half size is a different print.
