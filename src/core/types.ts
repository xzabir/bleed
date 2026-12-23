// The dials on the press, and nothing else. Rendering, screening and
// exporting all read from this one shape, so a preset saved today still
// prints the same way when the shader learns a new trick.
//
// Units, once, so nobody has to guess:
//   seed             which impression this is; a uint32, same seed same pull
//   screenFrequency  lines per inch for an AM screen, dots per inch for FM
//   paper            the bare sheet, sRGB components in 0..1
//   everything else  a plain dial, 0 for a press behaving itself and
//                    1 for a press having a day

/** AM grows and shrinks a regular dot; FM scatters fixed-size dots. */
export type HalftoneMode = 'am' | 'fm';

/** The four machines on the shop floor. */
export type PresetName = 'riso' | 'offset' | 'newsprint' | 'photocopier';

/** One process plate. */
export type InkChannel = 'c' | 'm' | 'y' | 'k';

/** The colour of the unprinted sheet, sRGB, each component 0..1. */
export type PaperColor = [number, number, number];

/**
 * How much of each ink the press is carrying, 0..1 per plate.
 * 1 is a full, honest lay of that ink; 0 takes the plate off the press.
 */
export interface InkStrengths {
  c: number;
  m: number;
  y: number;
  k: number;
}

/** A complete press setup. Every dial, no gaps. */
export interface PressParams {
  /** Which impression this is. Same seed, same pull, every time. */
  seed: number;
  /**
   * How far the plates drift out of register, 0..1. Normalised rather
   * than pixels so the fringe scales with the sheet: 0 is plates in
   * agreement, 1 is a second pass that plainly missed.
   */
  registration: number;
  /** Screening style: 'am' for a ruled dot screen, 'fm' for grain. */
  halftone: HalftoneMode;
  /**
   * Screen ruling in lines per inch (dots per inch under FM), 10..300.
   * Coarse newsprint lives near 85, a glossy offset sheet near 150.
   */
  screenFrequency: number;
  /**
   * Lateral wick: how far wet ink spreads sideways along the sheet,
   * feathering edges and swelling dots. 0..1.
   */
  inkBleed: number;
  /**
   * How thirstily the stock drinks ink down into itself, softening and
   * darkening the lay. Coated paper barely sips; newsprint gulps. 0..1.
   */
  absorption: number;
  /** Strength of the paper grain the ink catches and skips on. 0..1. */
  fibre: number;
  /**
   * Unevenness as the sheet feeds through the rollers: bands across the
   * page where pressure, and therefore density, rises and falls. 0..1.
   */
  rollerBanding: number;
  /**
   * How much the ink runs thin, breaking coverage into pale patches and
   * feed-direction streaks. 0..1.
   */
  starvation: number;
  /** The bare sheet underneath everything. */
  paper: PaperColor;
  /** Per-plate ink strength. */
  inks: InkStrengths;
}

/**
 * A press setup with some dials left where they were. Ink strengths can
 * be set one plate at a time; paper is replaced as a whole sheet.
 * Anything missing is filled in by `clampParams` / `createPress`.
 */
export type PartialPressParams = Omit<Partial<PressParams>, 'inks' | 'paper'> & {
  inks?: Partial<InkStrengths>;
  paper?: PaperColor | readonly [number, number, number];
};

/**
 * A press setup nobody can retune in place. This is what the built-in
 * presets are; `createPress` hands back a mutable copy to work with.
 */
export interface ReadonlyPressParams {
  readonly seed: number;
  readonly registration: number;
  readonly halftone: HalftoneMode;
  readonly screenFrequency: number;
  readonly inkBleed: number;
  readonly absorption: number;
  readonly fibre: number;
  readonly rollerBanding: number;
  readonly starvation: number;
  readonly paper: Readonly<PaperColor>;
  readonly inks: Readonly<InkStrengths>;
}
