#!/usr/bin/env node
/**
 * Design token integrity.
 *
 * Every `var(--token)` used in CSS must be declared, every declared token must
 * be used, and the radius / spacing scales must stay within the house rules.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const css = await readFile(join(ROOT, 'src/index.css'), 'utf8');

const failures = [];
const fail = (message) => failures.push(message);

const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/);
const hexValue = (token) => (css.match(new RegExp(`${token}\\s*:\\s*(#[0-9a-fA-F]{6})`))?.[1] ?? '#000000');
if (!rootBlock) {
  console.error('✗ index.css has no :root block');
  process.exit(1);
}
const declared = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
const rootTokens = new Set([...rootBlock[1].matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));

const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]));
for (const token of used) {
  if (!declared.has(token)) fail(`var(${token}) is used but never declared`);
}
const unused = [...rootTokens].filter((token) => !used.has(token) && !token.startsWith('--radius') && token !== '--font' && token !== '--font-mono');
for (const token of unused) fail(`token ${token} is declared but never used`);

/* Radius scale must stay subtle. */
for (const token of [...declared].filter((name) => name.startsWith('--radius'))) {
  const value = rootBlock[1].match(new RegExp(`${token}\\s*:\\s*([^;]+)`))?.[1]?.trim() ?? '';
  const px = Number(value.replace('px', ''));
  if (!Number.isFinite(px) || px > 6) fail(`${token} = ${value} is not a subtle radius`);
}
if (!declared.has('--radius-xs')) fail('the radius scale is missing --radius-xs');

/* Contrast pairs that the UI relies on. */
const required = ['--paper', '--surface', '--ink', '--muted', '--accent', '--line', '--danger', '--ok', '--warn', '--pro', '--font-mono'];
for (const token of required) {
  if (!declared.has(token)) fail(`required token ${token} is missing`);
}

/* Two-colour rule: accent and state colours must stay neutral (ink/paper). */
const NEUTRAL_TOKENS = ['--accent', '--accent-hover', '--accent-soft', '--accent-ink', '--pro', '--ok', '--ok-soft', '--warn', '--warn-soft', '--danger', '--danger-soft', '--ink', '--ink-2', '--muted', '--muted-2', '--line', '--line-strong', '--paper', '--surface', '--surface-2', '--surface-3'];
for (const token of NEUTRAL_TOKENS) {
  const value = hexValue(token);
  const int = parseInt(value.slice(1), 16);
  const channels = [(int >> 16) & 255, (int >> 8) & 255, int & 255];
  const chroma = Math.max(...channels) - Math.min(...channels);
  if (chroma > 14) fail(`${token} = ${value} adds a hue: the palette is ink and paper only`);
}

/* Flat colour: no gradient functions in the stylesheet. */
if (/gradient\s*\(/.test(css)) fail('index.css contains a gradient');

/* Dark rail must stay dark and paper must stay light. */
const hex = (token) => rootBlock[1].match(new RegExp(`${token}\\s*:\\s*(#[0-9a-f]{6})`, 'i'))?.[1] ?? '#000000';
const luminance = (value) => {
  const int = parseInt(value.slice(1), 16);
  const [r, g, b] = [(int >> 16) & 255, (int >> 8) & 255, int & 255].map((channel) => {
    const v = channel / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
};
const body = contrast(hex('--paper'), hex('--ink'));
if (body < 12) fail(`body contrast is too low (${body.toFixed(1)}:1)`);
const muted = contrast(hex('--paper'), hex('--muted'));
if (muted < 4.2) fail(`muted text contrast is too low (${muted.toFixed(1)}:1)`);

console.log(`· ${declared.size} tokens declared, ${used.size} referenced`);
console.log(`· body contrast ${body.toFixed(1)}:1, muted ${muted.toFixed(1)}:1`);
if (failures.length) {
  console.error(`\n${failures.length} token failure(s):`);
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}
console.log('✓ tokens consistent');
