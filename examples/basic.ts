// The smallest honest use of Bleed: one canvas, one machine, one pull.
//
// Bleed is not on npm yet — clone the repo and import from src, or
// `npm run build` and import the dist build. In this repo:
//
// Drop a <canvas id="sheet"> in your page, point ARTWORK at a poster,
// and this prints it off the risograph — then keeps re-printing it,
// a fresh impression every few frames, the way printed animation boils.

import { BleedRenderer, createPress } from '../src/index.js';

const ARTWORK = '/poster.png';

const canvas = document.querySelector<HTMLCanvasElement>('#sheet');
if (!canvas) throw new Error('No sheet: add <canvas id="sheet"> to the page.');

// Size the canvas to the print you want, in device pixels. Bleed prints
// at canvas size; registration and screen detail are measured against
// the sheet, so a bigger canvas is the same print, bigger.
canvas.width = 1240;
canvas.height = 1550;

const press = new BleedRenderer(canvas); // WebGL2; throws if unavailable

// Start from a machine, then argue with its dials. `createPress` clamps
// anything out of range onto the dial's travel instead of throwing.
const params = createPress('riso', {
  seed: 42, // impression №42 — same seed, same sheet, every machine
  starvation: 0.6, // the drum is running dry
});

const artwork = new Image();
artwork.src = ARTWORK;
await artwork.decode(); // setArtwork throws until the source has a size

press.setArtwork(artwork);
press.render(params);

// --- printed animation ---------------------------------------------------
// Advance the seed and the sheet is re-printed: register breathes, fibre
// re-rolls, a dry patch wanders and heals. Pulling every third frame
// still boils like ink and costs a third of the work — printed animation
// is choppy in exactly that way. Delete this block for a still poster.

let frame = 0;
function tick(): void {
  if (frame % 3 === 0) {
    press.render({ ...params, seed: 1000 + frame });
  }
  frame += 1;
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

// --- pulling a file off the press ----------------------------------------
// renderToPNG exports relative to the artwork's own size and restores
// the canvas afterwards. Wire this to a button, or call it once:
//
//   const png = await press.renderToPNG(2, params);
//   const url = URL.createObjectURL(png);
//   // …hand `url` to an <a download>, then revoke it.
//
// And when the page is done with the press:
//
//   press.dispose();
