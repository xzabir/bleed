# Recipe: risograph poster

A two-colour poster off a duplicator that has seen some things: coarse
screen, register off by enough to notice, ink running thin at the edges
of the sheet. Good for gig posters, zine covers, and anything that
should look photocopied by a friend rather than exported by a design
tool.

## The settings

```js
import { makeFragmentShader, defaultParams } from '../src/bleed.js';

const risoPoster = {
  ...defaultParams,
  inkAbsorption: 0.8,      // uncoated stock drinks the ink
  paperFibre: 0.6,         // cheap cartridge paper, visible grain
  rollerPressure: 0.75,    // one side of the sheet prints heavier
  registrationError: 0.65, // the second colour missed, charmingly
  halftoneAngle: 15,       // classic single-screen angle
  halftoneFrequency: 45,   // coarse — dots you can count
  pigmentMixing: 0.7,      // overlaps go properly muddy
  inkStarvation: 0.5,      // the drum is nearly dry
};

const shader = makeFragmentShader(risoPoster);
```

## Notes from the print room

- **Artwork first.** Riso rewards flat shapes and big areas of tone.
  Fine linework under a coarse 45-frequency screen will break up —
  sometimes that is the poster, sometimes it is just broken. Print a
  proof at final size before committing.
- **Register is the flavour.** Below `0.3` the misregistration reads as
  a rendering error. Around `0.6` it reads as a second pass through a
  machine. Past `0.85` the colours stop describing the same picture.
- **Starvation needs somewhere to go.** `inkStarvation` shows most in
  large flat areas, where coverage can actually break. On busy artwork
  it mostly reads as noise; turn it down and let `paperFibre` do the
  work instead.
- **Animating it.** Re-print every frame with an advancing seed and a
  small drift — `randomiseParams(risoPoster, frame, 0.04)` — and the
  poster boils the way a stack of slightly different pulls does when
  you flip through it. That flip-book shimmer is the whole point; a
  frozen texture just looks like a dirty scan.
- **Paper colour is yours.** Bleed prints onto whatever your shader
  clears to. A warm off-white (`#f4efe4` or so) sells uncoated stock
  far better than pure white, which no duplicator has ever produced.
