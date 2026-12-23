// The spec sheet: one page that says exactly how a print was made, so
// it can be made again — or argued with — later.
//
// exportSpecSheet returns a standalone HTML page with its styles inline:
// open it in a browser, print it, pin it above the press. No scripts, no
// external assets, no date stamp. The same settings always produce the
// same sheet, byte for byte; the seed on it is the only clock that
// matters. exportSpecSheetText is the same sheet as plain text, for
// READMEs, commit messages and the back of an envelope.
//
// Inks, screen angles and the screen itself get their own sections
// because those are the choices a print shop would ask about first.
// Everything else on the press is listed underneath, and the preset JSON
// is reproduced at the foot so the sheet is also machine-readable.

import type { PressParams, ReadonlyPressParams } from '../core/types.js';
import { exportPresetJSON } from './preset.js';

export interface SpecSheetOptions {
  /** Sheet heading. Defaults to the preset name, then "Bleed spec sheet". */
  title?: string;
  /** Name of the setup, shown under the heading when it differs. */
  name?: string;
  /** Free note printed at the foot of the sheet, e.g. the stock used. */
  note?: string;
}

type PlainObject = Record<string, unknown>;

interface InkRow {
  channel: string;
  name: string;
  color: string | undefined;
  angle: number | undefined;
  density: number | undefined;
  enabled: boolean;
}

interface SettingRow {
  label: string;
  value: string;
}

// Process inks as the press lays them down, at the angles that keep the
// rosette instead of moiré. Used when a setup does not name its own inks.
const PROCESS_INKS: readonly InkRow[] = [
  {
    channel: 'C',
    name: 'Cyan',
    color: '#1a9ebd',
    angle: 15,
    density: undefined,
    enabled: true,
  },
  {
    channel: 'M',
    name: 'Magenta',
    color: '#db2175',
    angle: 75,
    density: undefined,
    enabled: true,
  },
  {
    channel: 'Y',
    name: 'Yellow',
    color: '#facc1a',
    angle: 0,
    density: undefined,
    enabled: true,
  },
  {
    channel: 'K',
    name: 'Black',
    color: '#17171c',
    angle: 45,
    density: undefined,
    enabled: true,
  },
];

const CHANNEL_NAMES: Readonly<Record<string, string>> = {
  c: 'Cyan',
  cyan: 'Cyan',
  m: 'Magenta',
  magenta: 'Magenta',
  y: 'Yellow',
  yellow: 'Yellow',
  k: 'Black',
  black: 'Black',
  key: 'Black',
};

// Fixed order, press-room labels. Short names first, long aliases after;
// whichever spelling a setup uses, the sheet reads the same.
const DIALS: readonly {
  key: string;
  label: string;
  kind: 'unit' | 'px' | 'lpi' | 'degrees' | 'plain';
}[] = [
  { key: 'registration', label: 'Registration error', kind: 'unit' },
  { key: 'registrationError', label: 'Registration error', kind: 'unit' },
  { key: 'inkBleed', label: 'Ink bleed (lateral wick)', kind: 'unit' },
  { key: 'bleed', label: 'Ink bleed / absorption', kind: 'unit' },
  { key: 'absorption', label: 'Ink absorption', kind: 'unit' },
  { key: 'inkAbsorption', label: 'Ink absorption', kind: 'unit' },
  { key: 'fibre', label: 'Paper fibre', kind: 'unit' },
  { key: 'fiber', label: 'Paper fibre', kind: 'unit' },
  { key: 'paperFibre', label: 'Paper fibre', kind: 'unit' },
  { key: 'paperFiber', label: 'Paper fibre', kind: 'unit' },
  { key: 'rollerBanding', label: 'Roller banding', kind: 'unit' },
  { key: 'pressure', label: 'Roller pressure', kind: 'unit' },
  { key: 'rollerPressure', label: 'Roller pressure', kind: 'unit' },
  { key: 'starvation', label: 'Ink starvation', kind: 'unit' },
  { key: 'inkStarvation', label: 'Ink starvation', kind: 'unit' },
  { key: 'ink', label: 'Ink density', kind: 'unit' },
  { key: 'pigmentMixing', label: 'Pigment mixing', kind: 'unit' },
  { key: 'dotGain', label: 'Dot gain', kind: 'unit' },
];

// Fields already given their own section, or pure labelling.
const HANDLED = new Set([
  'seed',
  'inks',
  'angles',
  'screenAngles',
  'channelAngles',
  'halftone',
  'halftoneFrequency',
  'screenFrequency',
  'halftoneAngle',
  'screenAngle',
  'dotShape',
  'screenType',
  'halftoneShape',
  'dpi',
  'resolution',
  'paper',
  'screenFrequency',
  'name',
  'title',
  ...DIALS.map((dial) => dial.key),
]);

function asRecord(params: PressParams | ReadonlyPressParams): PlainObject {
  return typeof params === 'object' && params !== null
    ? (params as unknown as PlainObject)
    : {};
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function isRecord(value: unknown): value is PlainObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 2.2000 prints as 2.2; 0.55 stays 0.55. Nothing is rounded away quietly. */
function fmt(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
}

function fmtDial(value: number, kind: (typeof DIALS)[number]['kind']): string {
  switch (kind) {
    case 'unit':
      return `${fmt(value)} (${fmt(value * 100)}%)`;
    case 'px':
      return `${fmt(value)} px`;
    case 'lpi':
      return `${fmt(value)} lpi`;
    case 'degrees':
      return `${fmt(value)}°`;
    case 'plain':
      return fmt(value);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Only colours that cannot break out of a style attribute get a swatch.
function safeColor(color: string | undefined): string | undefined {
  if (color === undefined) return undefined;
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color)) return color;
  if (/^[a-z]+$/i.test(color)) return color;
  if (/^(?:rgb|rgba|hsl|hsla)\([\d\s.,%/]+\)$/i.test(color)) return color;
  return undefined;
}

function angleFor(
  params: PlainObject,
  channel: string,
  name: string,
  index: number,
): number | undefined {
  for (const key of ['angles', 'screenAngles', 'channelAngles'] as const) {
    const angles = params[key];
    if (Array.isArray(angles)) {
      const angle = asNumber(angles[index]);
      if (angle !== undefined) return angle;
    } else if (isRecord(angles)) {
      for (const alias of [channel, channel.toLowerCase(), name, name.toLowerCase()]) {
        const angle = asNumber(angles[alias]);
        if (angle !== undefined) return angle;
      }
    }
  }
  return asNumber(params['halftoneAngle']) ?? asNumber(params['screenAngle']);
}

function deriveInks(params: PlainObject): { inks: InkRow[]; usedDefaults: boolean } {
  const overallDensity = asNumber(params['ink']);
  const listed = params['inks'];
  // FM grain has no ruling angle; the sheet says so instead of
  // printing process angles the press never used.
  const fm = params['halftone'] === 'fm';

  if (isRecord(listed)) {
    const inks = PROCESS_INKS.map((ink, index) => {
      const strength = asNumber(listed[ink.channel.toLowerCase()]);
      return {
        ...ink,
        angle: fm
          ? undefined
          : (angleFor(params, ink.channel, ink.name, index) ?? ink.angle),
        density: strength ?? overallDensity,
        enabled: strength === undefined || strength > 0,
      };
    });
    return { inks, usedDefaults: false };
  }

  if (Array.isArray(listed) && listed.length > 0) {
    const inks = listed.map((entry, index): InkRow => {
      if (typeof entry === 'string') {
        const name = CHANNEL_NAMES[entry.toLowerCase()] ?? entry;
        const channel =
          entry.length === 1 ? entry.toUpperCase() : name.charAt(0).toUpperCase();
        return {
          channel,
          name,
          color: undefined,
          angle: fm ? undefined : angleFor(params, channel, name, index),
          density: overallDensity,
          enabled: true,
        };
      }
      const ink = isRecord(entry) ? entry : {};
      const rawName =
        asString(ink['name']) ??
        asString(ink['label']) ??
        asString(ink['channel']) ??
        `Ink ${index + 1}`;
      const name = CHANNEL_NAMES[rawName.toLowerCase()] ?? rawName;
      const channel =
        asString(ink['channel']) ??
        (rawName.length === 1 ? rawName.toUpperCase() : name.charAt(0).toUpperCase());
      return {
        channel,
        name,
        color:
          asString(ink['color']) ?? asString(ink['colour']) ?? asString(ink['hex']),
        angle: fm
          ? undefined
          : (asNumber(ink['angle']) ?? angleFor(params, channel, name, index)),
        density: asNumber(ink['density']) ?? overallDensity,
        enabled: ink['enabled'] !== false,
      };
    });
    return { inks, usedDefaults: false };
  }

  // No inks named: the four process plates, at their usual angles,
  // unless the setup overrides an angle.
  const inks = PROCESS_INKS.map((ink, index) => ({
    ...ink,
    angle: fm
      ? undefined
      : (angleFor(params, ink.channel, ink.name, index) ?? ink.angle),
    density: overallDensity,
  }));
  return { inks, usedDefaults: true };
}

function screenRows(params: PlainObject, inks: readonly InkRow[]): SettingRow[] {
  const rows: SettingRow[] = [];
  const mode = asString(params['halftone']);
  const cell = asNumber(params['halftone']);
  const frequency =
    asNumber(params['screenFrequency']) ?? asNumber(params['halftoneFrequency']);
  const dpi = asNumber(params['dpi']) ?? asNumber(params['resolution']);

  if (mode === 'am') rows.push({ label: 'Screen type', value: 'AM — clustered dot' });
  else if (mode === 'fm')
    rows.push({ label: 'Screen type', value: 'FM — stochastic grain' });
  else if (mode !== undefined) rows.push({ label: 'Screen type', value: mode });

  if (cell !== undefined)
    rows.push({ label: 'Halftone cell', value: `${fmt(cell)} px` });
  if (frequency !== undefined) {
    // Lines per inch for a ruled AM screen, dots per inch for FM grain.
    rows.push({
      label: 'Screen frequency',
      value: mode === 'fm' ? `${fmt(frequency)} dpi` : `${fmt(frequency)} lpi`,
    });
  } else if (cell !== undefined && dpi !== undefined && cell > 0) {
    // A cell of N pixels at a known resolution is a ruling, not a guess.
    rows.push({
      label: 'Screen frequency',
      value: `${fmt(dpi / cell)} lpi (at ${fmt(dpi)} dpi)`,
    });
  }
  if (dpi !== undefined && frequency !== undefined) {
    rows.push({ label: 'Resolution', value: `${fmt(dpi)} dpi` });
  }

  const shape =
    asString(params['dotShape']) ??
    asString(params['screenType']) ??
    asString(params['halftoneShape']);
  if (shape !== undefined) rows.push({ label: 'Dot shape', value: shape });

  if (mode === 'fm') {
    rows.push({ label: 'Screen angles', value: 'none — FM grain has no ruling angle' });
  } else {
    const angles = inks
      .filter((ink) => ink.angle !== undefined)
      .map((ink) => `${ink.channel} ${fmt(ink.angle as number)}°`)
      .join(' · ');
    if (angles !== '') rows.push({ label: 'Screen angles', value: angles });
  }

  if (rows.length === 0) rows.push({ label: 'Screen', value: 'not set' });
  return rows;
}

function settingRows(params: PlainObject): SettingRow[] {
  const rows: SettingRow[] = [];
  const paper = params['paper'];
  if (
    Array.isArray(paper) &&
    paper.length === 3 &&
    paper.every((component) => asNumber(component) !== undefined)
  ) {
    const [r, g, b] = paper as [number, number, number];
    const hex = [r, g, b]
      .map((component) =>
        Math.round(Math.min(1, Math.max(0, component)) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
    rows.push({
      label: 'Paper',
      value: `#${hex} (sRGB ${fmt(r)}, ${fmt(g)}, ${fmt(b)})`,
    });
  } else if (typeof paper === 'string' && paper.trim() !== '') {
    rows.push({ label: 'Paper', value: paper.trim() });
  }
  for (const dial of DIALS) {
    const value = asNumber(params[dial.key]);
    if (value !== undefined) {
      rows.push({ label: dial.label, value: fmtDial(value, dial.kind) });
    }
  }

  // Whatever else the setup carries — paper stock, plate wear, dials
  // this version of the sheet has no label for — in sorted order, so
  // two sheets can be compared line by line.
  for (const key of Object.keys(params).sort()) {
    if (HANDLED.has(key)) continue;
    const value = params[key];
    if (value === undefined) continue;
    rows.push({
      label: key,
      value:
        typeof value === 'string'
          ? value
          : typeof value === 'number'
            ? fmt(value)
            : typeof value === 'boolean'
              ? value
                ? 'on'
                : 'off'
              : JSON.stringify(value),
    });
  }
  return rows;
}

interface Sheet {
  title: string;
  name: string | undefined;
  seed: string;
  inks: InkRow[];
  usedDefaultInks: boolean;
  screen: SettingRow[];
  settings: SettingRow[];
  note: string | undefined;
  presetJSON: string | undefined;
}

function buildSheet(
  params: PressParams | ReadonlyPressParams,
  options: SpecSheetOptions,
): Sheet {
  const record = asRecord(params);
  const { inks, usedDefaults } = deriveInks(record);
  const seed = record['seed'];
  const name = options.name ?? asString(record['name']) ?? asString(record['title']);

  let presetJSON: string | undefined;
  try {
    presetJSON = exportPresetJSON(params, name === undefined ? {} : { name });
  } catch {
    // A partial setup still deserves a sheet; it just does not get the
    // machine-readable block at the foot.
    presetJSON = undefined;
  }

  return {
    title: options.title ?? name ?? 'Bleed spec sheet',
    name,
    seed:
      typeof seed === 'number' && Number.isFinite(seed)
        ? fmt(seed)
        : (asString(seed) ?? 'not set'),
    inks,
    usedDefaultInks: usedDefaults,
    screen: screenRows(record, inks),
    settings: settingRows(record),
    note: options.note,
    presetJSON,
  };
}

/**
 * A printable spec sheet for one press setup, as a standalone HTML
 * document. Deterministic: the same settings give the same sheet.
 */
export function exportSpecSheet(
  params: PressParams | ReadonlyPressParams,
  options: SpecSheetOptions = {},
): string {
  const sheet = buildSheet(params, options);

  const inkRows = sheet.inks
    .map((ink) => {
      const swatch = safeColor(ink.color);
      const swatchHtml =
        swatch === undefined
          ? ''
          : `<span class="swatch" style="background:${escapeHtml(swatch)}"></span>`;
      return [
        '        <tr>',
        `          <td>${escapeHtml(ink.channel)}</td>`,
        `          <td>${swatchHtml}${escapeHtml(ink.name)}${ink.enabled ? '' : ' (off)'}</td>`,
        `          <td>${ink.color === undefined ? '—' : escapeHtml(ink.color)}</td>`,
        `          <td>${ink.angle === undefined ? '—' : `${fmt(ink.angle)}°`}</td>`,
        `          <td>${ink.density === undefined ? '—' : fmtDial(ink.density, 'unit')}</td>`,
        '        </tr>',
      ].join('\n');
    })
    .join('\n');

  const rowHtml = (rows: readonly SettingRow[]): string =>
    rows
      .map(
        (row) =>
          `        <tr><th scope="row">${escapeHtml(row.label)}</th><td>${escapeHtml(row.value)}</td></tr>`,
      )
      .join('\n');

  const subtitle =
    sheet.name !== undefined && sheet.name !== sheet.title
      ? `\n    <p class="name">${escapeHtml(sheet.name)}</p>`
      : '';
  const defaultNote = sheet.usedDefaultInks
    ? `\n    <p class="note">Process inks at the usual press angles; this setup does not name its own.</p>`
    : '';
  const note =
    sheet.note === undefined
      ? ''
      : `\n    <p class="note">${escapeHtml(sheet.note)}</p>`;
  const preset =
    sheet.presetJSON === undefined
      ? ''
      : `
    <h2>Preset</h2>
    <p class="note">Feed this back to the press and the same sheet comes off it.</p>
    <pre>${escapeHtml(sheet.presetJSON.trimEnd())}</pre>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(sheet.title)} — Bleed spec sheet</title>
<style>
  body { font-family: Georgia, "Times New Roman", serif; color: #1b1712;
         background: #f3efe4; margin: 0; padding: 40px 24px; }
  main { max-width: 720px; margin: 0 auto; background: #fbf8ef;
         border: 1px solid #d8d0ba; padding: 36px 40px 40px; }
  h1 { margin: 0; font-size: 34px; line-height: 1.05; text-transform: uppercase;
       letter-spacing: -0.01em; }
  h2 { margin: 30px 0 10px; font-family: ui-monospace, Menlo, monospace;
       font-size: 12px; letter-spacing: 0.22em; text-transform: uppercase;
       border-bottom: 3px double #1b1712; padding-bottom: 6px; }
  .name { margin: 6px 0 0; font-style: italic; color: #5c5546; }
  .seed { margin: 14px 0 0; font-family: ui-monospace, Menlo, monospace;
          font-size: 13px; letter-spacing: 0.14em; text-transform: uppercase; }
  table { width: 100%; border-collapse: collapse; font-size: 15px; }
  th, td { text-align: left; padding: 7px 10px 7px 0; vertical-align: top;
           border-bottom: 1px solid #e4dcc4; }
  thead th { font-family: ui-monospace, Menlo, monospace; font-size: 11px;
             letter-spacing: 0.14em; text-transform: uppercase; color: #5c5546; }
  tbody th { font-weight: normal; color: #5c5546; width: 45%; }
  .swatch { display: inline-block; width: 12px; height: 12px; margin-right: 8px;
            border: 1px solid rgba(27, 23, 18, 0.35); vertical-align: -1px;
            print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  .note { font-style: italic; color: #5c5546; font-size: 14px; line-height: 1.5; }
  pre { font-family: ui-monospace, Menlo, monospace; font-size: 12.5px;
        line-height: 1.55; background: #f3efe4; border: 1px solid #d8d0ba;
        padding: 16px; overflow-x: auto; white-space: pre-wrap; }
  footer { margin-top: 34px; padding-top: 12px; border-top: 1px solid #d8d0ba;
           font-family: ui-monospace, Menlo, monospace; font-size: 11px;
           letter-spacing: 0.14em; text-transform: uppercase; color: #5c5546;
           display: flex; justify-content: space-between; gap: 16px; }
  @page { margin: 18mm; }
  @media print {
    body { background: #fff; padding: 0; }
    main { border: none; max-width: none; padding: 0; }
    pre { overflow: visible; }
  }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(sheet.title)}</h1>${subtitle}
  <p class="seed">Seed ${escapeHtml(sheet.seed)} · same seed, same print</p>

  <h2>Inks</h2>
  <table>
    <thead>
      <tr><th>Plate</th><th>Ink</th><th>Colour</th><th>Angle</th><th>Density</th></tr>
    </thead>
    <tbody>
${inkRows}
    </tbody>
  </table>${defaultNote}

  <h2>Screen</h2>
  <table>
    <tbody>
${rowHtml(sheet.screen)}
    </tbody>
  </table>

  <h2>On press</h2>
  <table>
    <tbody>
${rowHtml(sheet.settings)}
    </tbody>
  </table>${note}${preset}

  <footer><span>Bleed · a printing press, of sorts</span><span>Seed ${escapeHtml(sheet.seed)}</span></footer>
</main>
</body>
</html>
`;
}

/** The same spec sheet as plain text. Deterministic, like the HTML one. */
export function exportSpecSheetText(
  params: PressParams | ReadonlyPressParams,
  options: SpecSheetOptions = {},
): string {
  const sheet = buildSheet(params, options);
  const lines: string[] = [];

  lines.push(sheet.title.toUpperCase());
  if (sheet.name !== undefined && sheet.name !== sheet.title) lines.push(sheet.name);
  lines.push(`Seed ${sheet.seed} · same seed, same print`);
  lines.push('');

  lines.push('INKS');
  for (const ink of sheet.inks) {
    const parts = [
      `${ink.channel}  ${ink.name}${ink.enabled ? '' : ' (off)'}`,
      ink.color ?? '—',
      ink.angle === undefined ? 'angle —' : `${fmt(ink.angle)}°`,
      ink.density === undefined
        ? 'density —'
        : `density ${fmtDial(ink.density, 'unit')}`,
    ];
    lines.push(`  ${parts.join('  ·  ')}`);
  }
  if (sheet.usedDefaultInks) {
    lines.push('  (process inks at the usual press angles; this setup names none)');
  }
  lines.push('');

  const section = (heading: string, rows: readonly SettingRow[]): void => {
    lines.push(heading);
    const width = Math.max(...rows.map((row) => row.label.length), 0);
    for (const row of rows) {
      lines.push(`  ${row.label.padEnd(width)}  ${row.value}`);
    }
    lines.push('');
  };
  section('SCREEN', sheet.screen);
  section('ON PRESS', sheet.settings);

  if (sheet.note !== undefined) {
    lines.push(sheet.note);
    lines.push('');
  }
  if (sheet.presetJSON !== undefined) {
    lines.push('PRESET');
    lines.push(sheet.presetJSON.trimEnd());
    lines.push('');
  }
  lines.push(`Bleed · a printing press, of sorts · seed ${sheet.seed}`);
  return `${lines.join('\n')}\n`;
}
