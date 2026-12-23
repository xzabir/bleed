# Presets

The four machines on the shop floor, what their dials are set to, and a
few extra recipes for presses you might meet. Start from a machine with
`createPress`, then argue with its dials:

```ts
import { createPress } from '../src/index.js';

const params = createPress('newsprint', { seed: 31, starvation: 0.45 });
```

Every preset shares seed 7, so switching machines changes the press, not
the pull. Ask for a different impression by setting the seed. Presets are
frozen; `createPress` hands back a mutable copy, and anything you set
out of range is clamped onto the dial's travel.

## The machines

### `riso` — Risograph

Grain-touch screening and soy ink on uncoated stock, one colour per pass
and the second pass never quite landing on the first. FM screening, so
no rosette and no moiré — instead a fine grain that breaks up when the
ink runs thin. Black carries less than the colours, because riso colour
is loud and its black is not. Honesty note: this is process CMYK doing
an impression of a duplicator. True spot-ink drum profiles are on the
roadmap.

| Dial                           | Setting                           |
| ------------------------------ | --------------------------------- |
| `registration`                 | 0.68                              |
| `halftone` / `screenFrequency` | `'fm'` / 110                      |
| `inkBleed` / `absorption`      | 0.52 / 0.62                       |
| `fibre`                        | 0.55                              |
| `rollerBanding` / `starvation` | 0.48 / 0.38                       |
| `paper`                        | `[0.96, 0.94, 0.88]`              |
| `inks`                         | `{ c: 1, m: 1, y: 0.9, k: 0.78 }` |

Worked recipe: [examples/risograph-poster.md](../examples/risograph-poster.md).

### `offset` — Offset litho (the default)

The well-run press: a fine AM screen at the process angles, plates in
register, a coated sheet that keeps the ink where it was put. As close
to clean as Bleed gets — which still isn't clean. Start photographs
here and walk toward `newsprint` until they stop looking like a filter.

| Dial                           | Setting                                  |
| ------------------------------ | ---------------------------------------- |
| `registration`                 | 0.08                                     |
| `halftone` / `screenFrequency` | `'am'` / 150                             |
| `inkBleed` / `absorption`      | 0.18 / 0.28                              |
| `fibre`                        | 0.18                                     |
| `rollerBanding` / `starvation` | 0.12 / 0.05                              |
| `paper`                        | `[0.98, 0.97, 0.94]`                     |
| `inks`                         | `{ c: 0.95, m: 0.95, y: 0.92, k: 0.96 }` |

### `newsprint` — Newsprint

A coarse screen on thirsty grey-yellow stock. Ink wicks sideways and
sinks down, dots swell, registration wanders a little, and the whole
sheet prints hungry. For headlines that should look read on a train.

| Dial                           | Setting                                 |
| ------------------------------ | --------------------------------------- |
| `registration`                 | 0.34                                    |
| `halftone` / `screenFrequency` | `'am'` / 85                             |
| `inkBleed` / `absorption`      | 0.78 / 0.88                             |
| `fibre`                        | 0.72                                    |
| `rollerBanding` / `starvation` | 0.42 / 0.30                             |
| `paper`                        | `[0.89, 0.87, 0.79]`                    |
| `inks`                         | `{ c: 0.82, m: 0.8, y: 0.78, k: 0.86 }` |

### `photocopier` — Photocopier

Toner sitting on top of bright stock instead of sinking in — barely any
bleed or absorption — with drum bands across the page and a cartridge
running low. The black cartridge does the work. Fine linework will
break up; sometimes that is the poster.

| Dial                           | Setting                               |
| ------------------------------ | ------------------------------------- |
| `registration`                 | 0.14                                  |
| `halftone` / `screenFrequency` | `'fm'` / 200                          |
| `inkBleed` / `absorption`      | 0.10 / 0.08                           |
| `fibre`                        | 0.22                                  |
| `rollerBanding` / `starvation` | 0.62 / 0.52                           |
| `paper`                        | `[0.99, 0.99, 0.98]`                  |
| `inks`                         | `{ c: 0.85, m: 0.85, y: 0.85, k: 1 }` |

## Extra recipes

Overrides on a machine, for moods the four presets don't cover. Copy,
spread, argue.

### Wet proof

Fresh off the offset press and still tacky: heavy ink, everything
spreading a touch, colours at their most saturated before they dry down
dull.

```ts
const wetProof = createPress('offset', {
  inkBleed: 0.45,
  absorption: 0.5,
  starvation: 0.02,
  inks: { c: 1, m: 1, y: 1, k: 1 },
});
```

### Dry drum, end of the run

The last copies before somebody services the duplicator. Pale patches,
streaks down the feed direction, register wandering. Print a sequence
with advancing seeds and this one really suffers.

```ts
const dryDrum = createPress('riso', {
  registration: 0.85,
  rollerBanding: 0.8,
  starvation: 0.85,
  inks: { c: 0.8, m: 0.8, y: 0.75, k: 0.65 },
});
```

### Two-colour zine

Take plates off the press entirely. Cyan and magenta only, overlaps
making the third colour — artwork composed for two inks misregisters
gracefully, where full-colour artwork just looks misprinted.

```ts
const twoColour = createPress('riso', {
  inks: { y: 0, k: 0 },
});
```

## Keeping a recipe

A setup you like is worth writing down. `exportPresetJSON` serialises it
deterministically — identical settings, identical bytes — and
`parsePreset` loads it back with validation. `exportSpecSheet` gives
you a printable HTML spec sheet with the preset JSON on it: pin it above
the press and the same sheet comes off it later.

```ts
import { exportPresetJSON, parsePreset, exportSpecSheet } from '../src/index.js';

const json = exportPresetJSON(params, { name: 'gig poster, march' });
const samePress = parsePreset(json);
const sheet = exportSpecSheet(params, { name: 'gig poster, march' });
```

## Adjusting a recipe

- **Artwork with fine type:** raise `screenFrequency` a step and drop
  `inkBleed` with it. Small type under a coarse, wet screen fills in
  and dies.
- **Big flat colour:** raise `starvation` and `rollerBanding` — flat
  areas are where a press shows its hand, and where a clean render
  looks most fake.
- **Register reads as flavour in a narrow band.** Near 0 it is a
  rendering error; the riso's 0.68 is a second pass through a machine;
  at 1 the colours stop describing the same picture.
- **Animating:** keep the recipe, advance the seed. If the boil is too
  frantic, pull every second or third frame rather than shrinking the
  dials.
- **Proof at final size.** Screen, drift and fibre are all measured
  against the sheet. A proof at half size is a different print.
- **A recipe of your own worth keeping?** Send it in — see
  [CONTRIBUTING.md](../CONTRIBUTING.md). Recipes that survive contact
  with real artwork are the whole point of this page.
