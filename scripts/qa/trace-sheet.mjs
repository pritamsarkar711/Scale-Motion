// Side-by-side sheets of the traced files: source raster next to the vector
// the tool produced, so colour and detail loss are visible in one look.
//
//   node scripts/qa/trace-sheet.mjs [--tile 320] [--cols 2]

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};

const DIR = 'vector-audit/trace';
const TILE = Number(flag('tile', 320));
const COLS = Math.max(1, Number(flag('cols', 2)));
const GAP = 10;
const LABEL = 22;

const names = readdirSync(DIR)
  .filter((name) => name.endsWith('.vector.png'))
  .map((name) => name.replace(/\.vector\.png$/, ''))
  .sort();

if (!names.length) throw new Error(`no traced tiles in ${DIR}; run the trace probe first`);

const pad = (value) => String(value).padStart(2, '0');

async function tile(name) {
  const vector = await sharp(join(DIR, `${name}.vector.png`)).resize(TILE, TILE, { fit: 'contain', background: { r: 245, g: 245, b: 245, alpha: 1 } }).png().toBuffer();
  const sourcePath = join(DIR, `${name}.source.png`);
  const source = existsSync(sourcePath)
    ? await sharp(sourcePath).resize(TILE, TILE, { fit: 'contain', background: { r: 245, g: 245, b: 245, alpha: 1 } }).png().toBuffer()
    : await sharp({ create: { width: TILE, height: TILE, channels: 3, background: '#dddddd' } }).png().toBuffer();
  return { source, vector };
}

function label(text) {
  const svg = `<svg width="${TILE * 2 + GAP}" height="${LABEL}"><text x="0" y="${LABEL - 7}" font-family="monospace" font-size="14" fill="#111111">${text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])}</text></svg>`;
  return Buffer.from(svg);
}

const rows = Math.ceil(names.length / COLS);
const cellW = TILE * 2 + GAP;
const cellH = TILE + LABEL;
const canvas = sharp({ create: { width: COLS * cellW + (COLS + 1) * GAP, height: rows * cellH + (rows + 1) * GAP, channels: 3, background: '#ffffff' } });

const inputs = [];
for (const [index, name] of names.entries()) {
  const { source, vector } = await tile(name);
  const col = index % COLS;
  const row = Math.floor(index / COLS);
  const x = GAP + col * (cellW + GAP);
  const y = GAP + row * (cellH + GAP);
  inputs.push({ input: source, left: x, top: y + LABEL });
  inputs.push({ input: vector, left: x + TILE + GAP, top: y + LABEL });
  inputs.push({ input: label(`${pad(index)} ${name.slice(0, 58)}`), left: x, top: y });
}

const out = join(DIR, 'sheet.png');
await canvas.composite(inputs).png().toFile(out);
console.log(`${names.length} pairs → ${out} (${readFileSync(out).length >> 10} KB)`);
