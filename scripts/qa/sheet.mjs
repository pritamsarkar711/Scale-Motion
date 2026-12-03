// Contact sheets of generated vectors, so the geometry can be judged by eye.
//
//   node scripts/qa/sheet.mjs [--group prop] [--prompts file] [--start 0] [--count 16] [--tile 320]
//
// Writes vector-audit/sheet-<group>-<start>.png. Rasterising through sharp keeps
// the check offline; the app itself renders the same path data in Chromium.

import { build } from 'esbuild';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { allPrompts } from './corpus.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const opts = { group: arg('--group', 'prop'), list: arg('--prompts', ''), start: Number(arg('--start', '0')), count: Number(arg('--count', '16')), tile: Number(arg('--tile', '320')), cols: Number(arg('--cols', '4')) };

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : process.argv[i + 1];
}

const outDir = 'vector-audit';
await mkdir(outDir, { recursive: true });
const bundle = path.join(outDir, '.sheet-engine.mjs');
await build({
  entryPoints: [path.join(root, 'scripts/qa/sheet-entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  outfile: bundle,
  logLevel: 'error',
});

const { generatePromptVector, toSvg, subjectFamilies } = await import(pathToFileURL(bundle).href);
const families = subjectFamilies();

const wanted = [];
const seen = new Set();
const lines = opts.list ? (await readFile(opts.list, 'utf8')).split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : allPrompts();
for (const prompt of lines) {
  let doc;
  try {
    doc = generatePromptVector({ prompt, width: 1000, height: 1000, seed: 7, detail: 1.4 });
  } catch {
    continue;
  }
  const motif = doc.metadata?.motif || '';
  if (!motif || seen.has(motif)) continue;
  if (opts.group !== 'all' && families[motif] !== opts.group) continue;
  seen.add(motif);
  wanted.push({ prompt, motif });
}

const picked = wanted.slice(opts.start, opts.start + opts.count);
const rows = Math.ceil(picked.length / opts.cols);
const canvas = { width: opts.cols * opts.tile, height: rows * opts.tile };
const tiles = [];
for (let index = 0; index < picked.length; index++) {
  const doc = generatePromptVector({ prompt: picked[index].prompt, width: 1000, height: 1000, seed: 7, detail: 1.4 });
  const svg = toSvg(doc);
  const buffer = await sharp(Buffer.from(svg)).resize(opts.tile, opts.tile, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 1 } }).png().toBuffer();
  tiles.push({ input: buffer, left: (index % opts.cols) * opts.tile, top: Math.floor(index / opts.cols) * opts.tile });
  console.log(`${picked[index].motif.padEnd(24)} ${picked[index].prompt}`);
}

const file = path.join(outDir, `sheet-${opts.group}-${opts.start}.png`);
await sharp({ create: { ...canvas, channels: 4, background: { r: 250, g: 248, b: 242, alpha: 1 } } })
  .composite(tiles)
  .png()
  .toFile(file);
console.log(`\n${wanted.length} subjects in group "${opts.group}"; wrote ${file}`);
