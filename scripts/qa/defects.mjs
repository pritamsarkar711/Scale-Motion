// Groups path defects by element name so the offending builders are easy to find.
//
//   node scripts/qa/defects.mjs [limit]
//
// A stray sub-path that renders under 3px, or an element pushed entirely off
// the canvas, is invisible in the artwork but still shows up as an editable
// layer, so both are worth hunting down for stock-grade output.

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'vector-audit');
const bundle = path.join(outDir, '.engine.mjs');
await mkdir(outDir, { recursive: true });
await build({
  entryPoints: [path.join(root, 'scripts/qa/gen-entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  outfile: bundle,
  logLevel: 'error',
});

const { generatePromptVector, pathBounds } = await import(pathToFileURL(bundle).href);
const { allPrompts } = await import(pathToFileURL(path.join(root, 'scripts/qa/corpus.mjs')).href);

const tiny = new Map();
const away = new Map();
let checked = 0;

for (const prompt of allPrompts()) {
  if (Number(process.argv[2] || 0) > 0 && checked >= Number(process.argv[2])) break;
  let doc;
  try {
    doc = generatePromptVector({ prompt, width: 1000, height: 1000, seed: 7, detail: 1.4 });
  } catch {
    continue;
  }
  checked++;
  for (const shape of doc.shapes) {
    const d = shape.d || '';
    if (/NaN|Infinity/.test(d)) continue;
    const b = pathBounds(d);
    if (!Number.isFinite(b.x) || !Number.isFinite(b.width)) continue;
    const name = shape.name || '(unnamed)';
    const visible = Math.max(b.width, b.height, shape.strokeWidth || 0);
    if (visible < 3) {
      const hit = tiny.get(name) || { count: 0, example: '' };
      hit.count++;
      if (!hit.example) hit.example = prompt;
      tiny.set(name, hit);
      continue;
    }
    // Full-bleed plates are meant to overrun the frame; only real elements count.
    const isWash = /^(background|space background|water background|city sky|street|curb|sky|ground)/i.test(name);
    if (isWash || (b.width * b.height) / (doc.width * doc.height) > 0.85) continue;
    if (b.x > doc.width || b.y > doc.height || b.x + b.width < 0 || b.y + b.height < 0) {
      const hit = away.get(name) || { count: 0, example: '' };
      hit.count++;
      if (!hit.example) hit.example = prompt;
      away.set(name, hit);
    }
  }
}

const show = (label, map) => {
  const list = [...map.entries()].sort((a, b) => b[1].count - a[1].count);
  const total = list.reduce((sum, [, v]) => sum + v.count, 0);
  console.log(`\n${label}: ${total} across ${list.length} element names`);
  for (const [name, v] of list.slice(0, 18)) console.log(`  ${String(v.count).padStart(5)}  ${name.padEnd(26)} e.g. "${v.example}"`);
};

console.log(`checked ${checked} prompts`);
show('sub-pixel elements', tiny);
show('off-canvas elements', away);
