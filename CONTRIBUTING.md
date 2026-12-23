# Contributing to Bleed

Bleed is a small press, and it should stay small: one shader, four
machines, a handful of dials, no runtime dependencies. Contributions
that keep it that way — a better approximation, a recipe that survives
real artwork, a sharper explanation of where the model cheats — are very
welcome.

## Running the press

```sh
git clone https://github.com/xzabir/bleed.git
cd bleed
npm install
npm run dev     # the demo press, locally
npm run check   # typecheck, lint, test prints
npm run build   # library into dist/
npm run build:demo # demo press into dist-demo/ (what Pages deploys)
```

Node 20 or newer (CI runs Node 22). If your change needs a runtime dependency, it is
probably a different project wearing Bleed's apron.

## House rules

- **Imperfections belong in the rendering, not on top of it.** No
  texture overlays, no grain pasted over a finished picture. If a new
  effect doesn't interact with the plates, the screen or the sheet, it
  doesn't belong in the shader. This is the whole idea of the project.
- **Same seed, same sheet.** Anything seeded must be deterministic
  across machines — no `Math.random()` in the print path, no
  time-based drift that a re-print can't reproduce. Preset JSON is
  byte-for-byte deterministic for the same reason; keep it that way.
- **The dials and the manual must agree.** If you change a default, a
  preset or a range, change the README, `docs/presets.md` and the tests
  in the same pull request. A press whose dials don't match its manual
  is no use to anyone.
- **GPU and CPU print the same sheet.** The shader and the CPU
  reference implementation share one model. Change one, change the
  other, and let the tests prove they still agree.
- **Say where it cheats.** New modelling goes in
  `docs/press-model.md` with its limits stated plainly. "Approximates
  absorption with a small blur" is a fine sentence. Implying a fluid
  simulation is not.
- **Mind the cost.** The shader already takes twenty texture taps per
  pixel. If your change adds taps or noise octaves, say what it costs
  and what it buys, ideally with a frame time at poster size.

## What to send

- **Bug reports:** the artwork (or a description of it), the exact
  press setup — preset JSON from `exportPresetJSON` is perfect, seed
  included — canvas size, browser and GPU if you know it. "It looks
  wrong" with a seed attached is a reproducible print; without one
  it's a rumour.
- **Presets and recipes:** a named setup for `docs/presets.md`, the
  kind of artwork it was tuned on, and what breaks first when you push
  it.
- **Press behaviour:** open an issue before a large shader change.
  Riso spot-ink profiles, paper stocks, plate wear and video export
  are the known roadmap — if you want to take one on, say so and we'll
  talk about the shape of it before you spend a weekend in GLSL.
- **Small fixes** — typos, a wrong number in the docs, a test that
  doesn't test — just send the pull request.

## Pull requests

Keep them to one change a reviewer can hold in their head. Run
`npm run check` before sending; CI runs the same suite plus a build,
and the demo deploys to GitHub Pages from `main`. If your change alters
how a print looks, describe the before and after in the pull request —
which machine, which dial, what moved — so the change can be judged
without re-printing your exact sheet.

By contributing you agree your work is licensed under the MIT licence in
[LICENSE](LICENSE), same as the rest of the press.
