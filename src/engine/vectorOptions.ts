/**
 * The words a person can choose from, kept apart from the machine that draws.
 *
 * The Vector Generator page needs these option tables before it can paint a
 * single control, and the composer needs them too. Sharing one module for both
 * meant that opening the section downloaded the whole 17,000-line generator
 * first: the form could not exist until the engine had been fetched and parsed,
 * which is the "very slow when entering Vector Generator" the app was criticised
 * for. Everything here is data or a pure string test, so a page can render from
 * it while the engine arrives in the background.
 */
import { parseColour } from './vector';

export type VectorStyle =
  | 'auto'
  | 'emblem'
  | 'botanical'
  | 'isometric'
  | 'celestial'
  | 'ribbon'
  | 'terrain'
  | 'poster'
  | 'pattern';

/**
 * How the artwork is repeated around the artboard. `mirror` is a left/right
 * pair, `radial-n` is n-fold rotational repetition. Applied by `arrangeSymmetry`
 * once the winning document exists, not while the composition is being built.
 */
export type VectorSymmetry = 'none' | 'mirror' | 'radial-3' | 'radial-4' | 'radial-6' | 'radial-8';

export const SYMMETRY_OPTIONS: { value: VectorSymmetry; label: string }[] = [
  { value: 'none', label: 'Single artwork' },
  { value: 'mirror', label: 'Mirror pair' },
  { value: 'radial-3', label: 'Radial 3' },
  { value: 'radial-4', label: 'Radial 4' },
  { value: 'radial-6', label: 'Radial 6' },
  { value: 'radial-8', label: 'Radial 8' },
];

export const PALETTES: Record<string, string[]> = {
  ink: ['#151a18', '#f6f2e8', '#2f6b52', '#cfe0d5', '#8a9a91'],
  sage: ['#1d2a24', '#f4efe3', '#5e8f73', '#d7c9a7', '#2f6b52'],
  sunset: ['#2b1b2e', '#ffe8c2', '#ef7c4d', '#c94c5b', '#7a3d68'],
  ocean: ['#071d2b', '#e8f4f2', '#2c8c99', '#7cc6bd', '#123f56'],
  forest: ['#10241b', '#eef0df', '#3f6b45', '#a7b98a', '#d3a54d'],
  mono: ['#111312', '#f4f1e9', '#6d716c', '#c8c6bf', '#2b2f2c'],
  candy: ['#291b33', '#fff1f2', '#f27a9b', '#8f6cf2', '#ffc857'],
  earth: ['#2c2119', '#f1e7d6', '#a7653d', '#d8b07a', '#5f6b4d'],
  space: ['#090d1c', '#eef1ff', '#5b6cff', '#c26bff', '#f3b34c'],
  sunflower: ['#3a2a16', '#fdf3d8', '#e8b23a', '#d9773f', '#5b4636'],
  honey: ['#2c2119', '#fbf3da', '#e8b23a', '#b46a3c', '#7a8b5a'],
};

const PALETTE_LABELS: Record<string, string> = {
  ink: 'Ink',
  sage: 'Sage',
  sunset: 'Sunset',
  ocean: 'Ocean',
  forest: 'Forest',
  mono: 'Monochrome',
  candy: 'Candy',
  earth: 'Earth',
  space: 'Space',
  sunflower: 'Sunflower',
  honey: 'Honey',
};

/** The colour stories the generator can be told to use instead of reading the prompt. */
export const PALETTE_PRESETS: { value: string; label: string; colours: string[] }[] = Object.keys(PALETTES).map(
  (key) => ({ value: key, label: PALETTE_LABELS[key] ?? key, colours: [...PALETTES[key]] }),
);

/**
 * The family sizes the product promises. Anything else snaps to the nearest
 * rung so a sheet is always a whole number of rows and columns.
 */
export const ICON_FAMILY_SIZES = [4, 6, 12, 24, 50, 100];

/** What the Vector Generator offers: one artwork, or a family of the promised sizes. */
export const ICON_FAMILY_OPTIONS: { value: string; label: string }[] = [
  { value: '0', label: 'Single artwork' },
  { value: '12', label: '12 icons' },
  { value: '24', label: '24 icons' },
  { value: '50', label: '50 icons' },
  { value: '100', label: '100 icons' },
];

/** Splits a typed colour list, naming anything that is not a colour instead of dropping it. */
export function parseColourList(input: string): { colours: string[]; rejected: string[] } {
  const colours: string[] = [];
  const rejected: string[] = [];
  // Breaking on every comma and space would cut `rgb(17, 17, 17)` in half, so
  // separators inside a function call are left alone.
  const parts: string[] = [];
  let token = '';
  let depth = 0;
  for (const char of input) {
    if (char === '(') depth += 1;
    else if (char === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (char === ',' || char === ' ' || char === '\n' || char === '\t')) {
      if (token) parts.push(token);
      token = '';
      continue;
    }
    token += char;
  }
  if (token) parts.push(token);
  for (const part of parts) {
    const parsed = parseColour(part);
    if (parsed) colours.push(parsed.hex.toLowerCase());
    else rejected.push(part);
  }
  return { colours, rejected };
}

/**
 * Which prompts ask for a sheet of icons rather than one artwork. The page
 * shows its Family size control on exactly this test, so the routing rule and
 * the control cannot drift apart.
 */
export function iconSheetPrompt(prompt: string): boolean {
  // "icon set" and "set icons" are the same request with the words swapped, and a
  // buyer types both; the sheet composer only ever matched the first.
  return /icon set|icon sheet|icon family|icon pack|collection|grid|\b\d{1,3}\s*(?:icons|glyphs|marks)\b|\bicons?\b[\s\-/]*(?:set|pack|family|sheet|collection|grid)|\b(?:set|pack|family|sheet|collection|grid)\b[\s\-/]*(?:of\s+)?(?:line\s+)?icons?\b/i.test(prompt);
}
