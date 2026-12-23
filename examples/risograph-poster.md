# Recipe: risograph poster

A poster off a duplicator that has seen some things: grain-touch
screening, register off by enough to notice, ink running thin toward the
edges of the sheet. Good for gig posters, zine covers, and anything that
should look photocopied by a friend rather than exported by a design
tool.

One honesty note before the settings: Bleed prints process CMYK, so the
`riso` preset is CMYK doing an impression of a risograph — the grain,
drift and thirst are there, but the spot inks are not. Fluorescent pink
and teal drum profiles are on the roadmap. Until then, choose artwork
colours that CMYK can actually reach and let the press supply the feel.

## The settings

Start from the machine and push it a little further than house settings:
drum drier, register worse, black plate weaker.

```ts
import { BleedRenderer, createPress } from '../src/index.js';

const press = new BleedRenderer(canvas);

const params = createPress('riso', {
  seed: 23, // keep the seed, keep this exact copy
  registration: 0.75, // the second colour missed, charmingly
  starvation: 0.55, // the drum is nearly dry
  inks: { k: 0.65 }, // riso black is never really black
});

press.setArtwork(posterArtwork);
press.render(params);
```

That inherits the rest of the riso setup: FM screening at 110, ink bleed
0.52, absorption 0.62, fibre 0.55, roller banding 0.48, warm uncoated
paper. The full dial sheet for all four machines is in
[docs/presets.md](../docs/presets.md).

## Notes from the print room

- **Artwork first.** Riso rewards flat shapes and big areas of tone.
  Fine linework under grain-touch screening will break up — sometimes
  that is the poster, sometimes it is just broken. Proof at final size
  before committing; screen and drift are measured against the sheet,
  so a half-size proof is a different print.
- **Two colours in spirit.** Design as if you had two drums: one dark
  colour doing the drawing, one loud colour doing the shouting, and let
  the overlap make the third. Bleed will separate it into four plates
  regardless, but artwork composed for two inks misregisters gracefully,
  while full-colour artwork just looks misprinted. Or take plates off
  the press for real: `inks: { y: 0, k: 0 }` leaves cyan and magenta to
  argue it out.
- **Register is the flavour.** Below ~0.2 the drift reads as a rendering
  error. Around 0.6–0.8 it reads as a second pass through a machine.
  At 1 the colours stop describing the same picture.
- **Starvation needs somewhere to go.** It shows most in large flat
  areas, where coverage can actually break. On busy artwork it mostly
  reads as noise; turn it down and let `fibre` do the work instead.
- **White is paper.** The sheet is a warm off-white and your artwork's
  white becomes that stock. Leave real paper showing in the design —
  margins, knockouts, breathing room — instead of flooding every corner
  with ink a duplicator would never lay down evenly.
- **Animating it.** Re-print every frame with an advancing seed —
  `press.render({ ...params, seed: 1000 + frame })` — and the poster
  boils the way a stack of slightly different pulls does when you flip
  through it. That flip-book shimmer is the whole point; a frozen
  texture just looks like a dirty scan. Pulling every second or third
  frame is cheaper and, honestly, more riso.
- **Keeping the setup.** When a pull is right, write it down:
  `exportPresetJSON(params, { name: 'gig poster' })` (imported
  from the same place) saves the exact
  press setup, seed included, and `exportSpecSheet` prints you a spec
  sheet to pin above the press.
