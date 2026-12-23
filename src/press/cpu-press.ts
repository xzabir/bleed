// The CPU press: the same sheet, printed without a GPU.
//
// When WebGL2 won't lend itself, the playground falls back to this —
// renderPressRows from the core, a band of rows at a time so the page
// stays alive while the sheet comes off, top edge first, like a real
// pull. The artwork is first drawn down to sheet size by the canvas
// itself (which filters better than we would), then sampled plainly;
// the dials that are measured in pixels are scaled to the smaller
// sheet, so the screen and the register keep their proportions.

import { renderPressRows } from '../index';
import type { ArtworkSampler, PressParams } from '../index';

/** Proof width on the CPU press. Bigger is prettier and slower. */
export const CPU_PROOF_WIDTH = 360;
/** Download width on the CPU press — print-ish, not print. */
export const CPU_PNG_WIDTH = 720;

const BAND_ROWS = 24;

/**
 * Dials for a sheet `outWidth` wide printed from artwork
 * `artworkWidth` wide: registration and screen ruling are pixel
 * measures, so they scale with the sheet.
 */
export function scaledCpuParams(
  params: PressParams,
  outWidth: number,
  artworkWidth: number,
): PressParams {
  const factor = outWidth / Math.max(artworkWidth, 1);
  return {
    ...params,
    registration: params.registration * factor,
    screenFrequency: params.screenFrequency / Math.max(factor, 0.01),
  };
}

function samplerFor(artwork: HTMLCanvasElement, width: number, height: number) {
  const plate = document.createElement('canvas');
  plate.width = width;
  plate.height = height;
  const ctx = plate.getContext('2d');
  if (!ctx) throw new Error('No 2D canvas either — this press is done.');
  ctx.drawImage(artwork, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const sample: ArtworkSampler = (u, v) => {
    const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)));
    const y = Math.min(height - 1, Math.max(0, Math.floor(v * height)));
    const i = (y * width + x) * 4;
    return {
      r: (pixels[i] ?? 255) / 255,
      g: (pixels[i + 1] ?? 255) / 255,
      b: (pixels[i + 2] ?? 255) / 255,
      a: (pixels[i + 3] ?? 255) / 255,
    };
  };
  return sample;
}

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export class CpuPress {
  private generation = 0;

  constructor(private canvas: HTMLCanvasElement) {}

  /** Print the proof onto the sheet canvas, band by band. */
  async render(artwork: HTMLCanvasElement, params: PressParams): Promise<void> {
    const generation = ++this.generation;
    const width = CPU_PROOF_WIDTH;
    const height = Math.max(
      1,
      Math.round((width * artwork.height) / Math.max(artwork.width, 1)),
    );
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const sample = samplerFor(artwork, width, height);
    const dials = scaledCpuParams(params, width, artwork.width);
    for (let y = 0; y < height; y += BAND_ROWS) {
      if (generation !== this.generation) return; // a newer pull superseded us
      const rows = renderPressRows(
        sample,
        width,
        height,
        dials,
        y,
        Math.min(height, y + BAND_ROWS),
      );
      ctx.putImageData(
        new ImageData(rows, width, Math.min(BAND_ROWS, height - y)),
        0,
        y,
      );
      await nextFrame();
    }
  }

  /** A bigger pull for download, printed off-screen the same way. */
  async renderToPNG(
    artwork: HTMLCanvasElement,
    params: PressParams,
  ): Promise<{ blob: Blob; width: number; height: number }> {
    const width = CPU_PNG_WIDTH;
    const height = Math.max(
      1,
      Math.round((width * artwork.height) / Math.max(artwork.width, 1)),
    );
    const sheet = document.createElement('canvas');
    sheet.width = width;
    sheet.height = height;
    const ctx = sheet.getContext('2d');
    if (!ctx) throw new Error('No 2D canvas either — this press is done.');
    const sample = samplerFor(artwork, width, height);
    const dials = scaledCpuParams(params, width, artwork.width);
    for (let y = 0; y < height; y += BAND_ROWS) {
      const rows = renderPressRows(
        sample,
        width,
        height,
        dials,
        y,
        Math.min(height, y + BAND_ROWS),
      );
      ctx.putImageData(
        new ImageData(rows, width, Math.min(BAND_ROWS, height - y)),
        0,
        y,
      );
      await nextFrame();
    }
    const blob = await new Promise<Blob>((resolve, reject) => {
      sheet.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('The press produced no PNG.'))),
        'image/png',
      );
    });
    return { blob, width, height };
  }
}
