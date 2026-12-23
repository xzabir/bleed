// The specimen poster: flat artwork, pasted up clean, for the press to ruin.
//
// Everything here is drawn as a designer would hand it over — flat process
// colour on warm white, type set straight, crop marks where they belong.
// Registration drift, halftone screening, absorption and starvation are the
// renderer's business; this canvas is the sheet before it goes on press.

export interface PosterCopy {
  headline: string;
  body: string;
  kicker?: string | undefined;
  edition?: string | undefined;
}

export const POSTER_WIDTH = 1200;
export const POSTER_HEIGHT = 1500;

export const DEFAULT_COPY: PosterCopy = {
  headline: 'Ink never lands twice',
  body:
    'Plates drift. Ink sinks into the fibre. Rollers press harder where ' +
    'they please. Set the type, choose a press, and pull a copy — the ' +
    'next one will not match.',
  kicker: 'A press, not a filter',
  edition: 'Specimen № 01',
};

const INK = '#191410';
const PAPER = '#f8f3e8';
const CYAN = '#00a3d9';
const MAGENTA = '#e6007e';
const YELLOW = '#ffd900';

const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const SANS = '"Arial Narrow", "Helvetica Neue", Arial, sans-serif';
const SERIF = 'Georgia, "Times New Roman", serif';

/** Deterministic speckle so the artwork itself never changes between pulls. */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines: string[] = [];
  let line = words[0] ?? '';
  for (const word of words.slice(1)) {
    const candidate = `${line} ${word}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      line = candidate;
    } else {
      lines.push(line);
      line = word;
    }
  }
  lines.push(line);
  return lines;
}

function registrationTarget(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
): void {
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - r * 1.55, y);
  ctx.lineTo(x + r * 1.55, y);
  ctx.moveTo(x, y - r * 1.55);
  ctx.lineTo(x, y + r * 1.55);
  ctx.stroke();
  ctx.restore();
}

function cropMarks(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.save();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  const inset = 36;
  const gap = 12;
  const len = 46;
  const corners: Array<[number, number, number, number]> = [
    [inset, inset, 1, 1],
    [w - inset, inset, -1, 1],
    [inset, h - inset, 1, -1],
    [w - inset, h - inset, -1, -1],
  ];
  for (const [x, y, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(x + dx * gap, y);
    ctx.lineTo(x + dx * (gap + len), y);
    ctx.moveTo(x, y + dy * gap);
    ctx.lineTo(x, y + dy * (gap + len));
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draw the specimen poster onto `canvas` (sized to POSTER_WIDTH ×
 * POSTER_HEIGHT unless `width` is given) and return the canvas, ready to
 * hand to the renderer as artwork.
 */
export function drawPoster(
  canvas: HTMLCanvasElement,
  copy: PosterCopy = DEFAULT_COPY,
  width: number = POSTER_WIDTH,
): HTMLCanvasElement {
  const scale = width / POSTER_WIDTH;
  canvas.width = Math.round(POSTER_WIDTH * scale);
  canvas.height = Math.round(POSTER_HEIGHT * scale);

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  const W = POSTER_WIDTH;
  const H = POSTER_HEIGHT;
  const margin = 92;
  const measure = W - margin * 2;

  // --- the sheet -----------------------------------------------------------
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, W, H);

  // A whisper of fleck in the stock. The press will add its own.
  const fleck = seededRandom(1907);
  ctx.fillStyle = 'rgba(90, 74, 48, 0.16)';
  for (let i = 0; i < 260; i += 1) {
    const x = fleck() * W;
    const y = fleck() * H;
    ctx.fillRect(x, y, 1 + fleck() * 2.2, 1 + fleck() * 1.4);
  }

  cropMarks(ctx, W, H);

  // --- masthead ------------------------------------------------------------
  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = `700 26px ${MONO}`;
  ctx.fillText('BLEED PRESS', margin, 122);
  ctx.font = `500 22px ${MONO}`;
  ctx.fillStyle = '#5c5546';
  const edition = (copy.edition ?? DEFAULT_COPY.edition ?? '').toUpperCase();
  ctx.fillText(edition, margin + 238, 122);
  ctx.fillRect(margin, 142, measure, 3);
  registrationTarget(ctx, W - margin - 30, 100, 25);

  // --- kicker + headline ---------------------------------------------------
  ctx.fillStyle = MAGENTA;
  ctx.font = `700 25px ${MONO}`;
  const kicker = (copy.kicker ?? DEFAULT_COPY.kicker ?? '').toUpperCase();
  ctx.fillText(kicker.split('').join('  '), margin, 208);

  const headline = (copy.headline.trim() || 'Bleed').toUpperCase();
  let size = 178;
  let lines: string[] = [];
  while (size > 52) {
    ctx.font = `900 ${size}px ${SANS}`;
    lines = wrapText(ctx, headline, measure);
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    if (lines.length <= 3 && widest <= measure) break;
    size -= 6;
  }
  ctx.fillStyle = INK;
  ctx.font = `900 ${size}px ${SANS}`;
  const lineHeight = size * 0.94;
  let y = 238 + size * 0.82;
  for (const line of lines.slice(0, 3)) {
    ctx.fillText(line, margin - 5, y);
    y += lineHeight;
  }

  // Process rule under the type: four inks, side by side, no overlap yet.
  const ruleY = Math.min(y + 14, 716);
  const segments: Array<[string, number]> = [
    [CYAN, 118],
    [MAGENTA, 118],
    [YELLOW, 118],
    [INK, 118],
  ];
  let ruleX = margin;
  for (const [colour, w] of segments) {
    ctx.fillStyle = colour;
    ctx.fillRect(ruleX, ruleY, w, 13);
    ruleX += w + 6;
  }

  // --- body copy -----------------------------------------------------------
  ctx.fillStyle = '#2c2619';
  ctx.font = `400 35px ${SERIF}`;
  const bodyLines = wrapText(ctx, copy.body.trim(), measure * 0.86).slice(0, 4);
  let bodyY = ruleY + 72;
  for (const line of bodyLines) {
    ctx.fillText(line, margin, bodyY);
    bodyY += 47;
  }

  // --- the picture ---------------------------------------------------------
  // Flat process shapes, multiplied where they overlap — the overlaps are
  // where a press earns its keep.
  ctx.globalCompositeOperation = 'multiply';

  ctx.save();
  ctx.translate(392, 1148);
  ctx.rotate(-0.12);
  ctx.fillStyle = YELLOW;
  ctx.fillRect(-308, -178, 616, 356);
  ctx.restore();

  ctx.fillStyle = CYAN;
  ctx.beginPath();
  ctx.arc(438, 1108, 238, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = MAGENTA;
  ctx.beginPath();
  ctx.arc(738, 1046, 274, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = INK;
  ctx.lineWidth = 42;
  ctx.beginPath();
  ctx.arc(918, 1262, 154, Math.PI * 0.92, Math.PI * 2.08);
  ctx.stroke();

  ctx.save();
  ctx.translate(228, 1296);
  ctx.rotate(0.48);
  ctx.fillStyle = INK;
  ctx.fillRect(-168, -16, 336, 32);
  ctx.restore();

  // A hand-set dot ramp in the corner: dots growing left to right, the way
  // a screen test strip sits on a proof.
  ctx.fillStyle = INK;
  const rampX = W - margin - 252;
  const rampY = 880;
  for (let row = 0; row < 5; row += 1) {
    for (let col = 0; col < 9; col += 1) {
      const r = 1.6 + col * 1.55;
      ctx.beginPath();
      ctx.arc(rampX + col * 30, rampY + row * 30, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.globalCompositeOperation = 'source-over';

  // --- colour bars + colophon ----------------------------------------------
  const bars: Array<[string, string]> = [
    [CYAN, 'C'],
    [MAGENTA, 'M'],
    [YELLOW, 'Y'],
    [INK, 'K'],
    ['#7fd4f7', ''],
    ['#f78fc4', ''],
    ['#fff59a', ''],
    ['#8d877b', ''],
  ];
  const barW = 54;
  const barH = 62;
  const barY = H - 168;
  const barX = W - margin - bars.length * barW;
  ctx.font = `700 21px ${MONO}`;
  ctx.textAlign = 'center';
  bars.forEach(([colour, label], i) => {
    ctx.fillStyle = colour;
    ctx.fillRect(barX + i * barW, barY, barW, barH);
    if (label) {
      ctx.fillStyle = label === 'Y' ? INK : '#f8f3e8';
      ctx.fillText(label, barX + i * barW + barW / 2, barY + barH / 2 + 8);
    }
  });
  ctx.textAlign = 'left';

  ctx.fillStyle = INK;
  ctx.font = `500 23px ${MONO}`;
  ctx.fillText('REGISTRATION · ABSORPTION', margin, barY + 24);
  ctx.fillText('FIBRE · BANDING · STARVATION', margin, barY + 58);

  ctx.fillStyle = '#5c5546';
  ctx.font = `500 21px ${MONO}`;
  ctx.fillText('PULLED ON THE BLEED PRESS — EVERY COPY DIFFERS', margin, H - 62);

  return canvas;
}

/** A fresh artwork canvas with the specimen poster already on it. */
export function makePosterCanvas(copy: PosterCopy = DEFAULT_COPY): HTMLCanvasElement {
  return drawPoster(document.createElement('canvas'), copy);
}

/**
 * Draw an uploaded image onto an artwork canvas at its own aspect ratio
 * (long edge capped, so the press is not asked to screen a billboard).
 */
export function drawUploadedArtwork(
  canvas: HTMLCanvasElement,
  image: CanvasImageSource & { width: number; height: number },
  maxEdge = 1800,
): HTMLCanvasElement {
  const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
  canvas.width = Math.max(2, Math.round(image.width * scale));
  canvas.height = Math.max(2, Math.round(image.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  // Artwork with transparency prints onto paper, not onto nothing.
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
