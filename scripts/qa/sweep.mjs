// Headless sweep of the prompt-to-vector generators.
// Bundles the engine with esbuild (already a Vite dependency) and runs it in
// Node, so generator behaviour can be measured without the Electron app.
//
//   node scripts/qa/sweep.mjs [--limit N] [--dir vector-audit]

import { build } from 'esbuild';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { allPrompts } from './corpus.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const outDir = arg('--dir') || 'vector-audit';
const limit = Number(arg('--limit') || 0);

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? '' : process.argv[i + 1];
}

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

const { generatePromptVector, toSvg, pathBounds } = await import(pathToFileURL(bundle).href);

const prompts = limit > 0 ? allPrompts().slice(0, limit) : allPrompts();
const rows = [];

for (const prompt of prompts) {
  const row = { prompt, engine: '', hero: '', setting: '', shapes: 0, colors: 0, coverage: 0, nan: 0, degenerate: 0, offcanvas: 0, error: '' };
  try {
    const doc = generatePromptVector({ prompt, width: 1000, height: 1000, seed: 7, detail: 1.4 });
    row.engine = doc.metadata?.engine || '(none)';
    row.hero = doc.metadata?.motif || '';
    row.setting = doc.metadata?.setting || '';
    row.shapes = doc.shapes.length;
    row.colors = new Set(doc.shapes.map((s) => s.fill || s.stroke || 'none')).size;

    const grid = 48;
    const cells = new Set();
    for (const shape of doc.shapes) {
      const d = shape.d || '';
      // Full-bleed sky/ground plates cover everything; measuring them would
      // report 100% coverage for every artwork. Only subject geometry counts.
      const isWash = /^(background|space background|water background|city sky|street|curb|sky|ground)/i.test(shape.name || '');
      if (/NaN|Infinity/.test(d)) { row.nan++; continue; }
      const b = pathBounds(d);
      if (!Number.isFinite(b.x) || !Number.isFinite(b.width)) { row.nan++; continue; }
      const areaRatio = (b.width * b.height) / (doc.width * doc.height);
      // A lash or stem has a near-zero bounding-box area but is real ink, so
      // judge by largest visible extent instead of area.
      const visible = Math.max(b.width, b.height, shape.strokeWidth || 0);
      if (visible < 3) row.degenerate++;
      if (isWash || areaRatio > 0.85) continue;
      if (b.x > doc.width || b.y > doc.height || b.x + b.width < 0 || b.y + b.height < 0) { row.offcanvas++; continue; }
      const x0 = Math.max(0, Math.floor((b.x / doc.width) * grid));
      const x1 = Math.min(grid - 1, Math.floor(((b.x + b.width) / doc.width) * grid));
      const y0 = Math.max(0, Math.floor((b.y / doc.height) * grid));
      const y1 = Math.min(grid - 1, Math.floor(((b.y + b.height) / doc.height) * grid));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells.add(y * grid + x);
    }
    row.coverage = cells.size / (grid * grid);
    row.svg = toSvg(doc).length;
  } catch (err) {
    row.error = `${err?.name || 'Error'}: ${String(err?.message).slice(0, 120)}`;
  }
  rows.push(row);
}

const failed = rows.filter((r) => r.error);
const byEngine = new Map();
for (const r of rows) {
  const e = byEngine.get(r.engine) || { total: 0, errors: 0 };
  e.total++;
  if (r.error) e.errors++;
  byEngine.set(r.engine, e);
}

const fmt = (v, w) => String(v).padEnd(w);
const fmtN = (v, w) => String(v).padStart(w);
console.log(`\nPROMPT-TO-VECTOR SWEEP  ${rows.length} prompts  ${failed.length} threw (${((failed.length / rows.length) * 100).toFixed(1)}%)`);
console.log(''.padEnd(118, '-'));
for (const r of rows) {
  if (r.error) console.log(`${fmt('THREW', 8)} ${fmt(r.prompt, 52)} ${r.error}`);
}
console.log(''.padEnd(118, '-'));
console.log('OUTCOME  TOTAL  THREW  GENERIC-FALLBACK');
const fallbackKeys = ['local prompt vectors', 'Scalmo vector composer', '(none)'];
for (const [engine, s] of [...byEngine.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 40)) {
  console.log(`${fmt(engine, 36)} ${fmtN(s.total, 5)} ${fmtN(s.errors, 6)} ${s.errors === s.total ? 'ALL DEAD' : s.errors ? `${s.errors}/${s.total} dead` : ''}`);
}
const fallbacks = rows.filter((r) => !r.error && fallbackKeys.includes(r.engine)).length;
console.log(`\nPrompts served by a curated composer: ${rows.length - failed.length - fallbacks}/${rows.length} (${(((rows.length - failed.length - fallbacks) / rows.length) * 100).toFixed(1)}%)`);
console.log(`Prompts landing on the generic fallback: ${fallbacks} (${((fallbacks / rows.length) * 100).toFixed(1)}%)`);

const placeholder = rows.filter((r) => r.hero === 'abstract');
console.log(`\nHeroes drawn as the abstract placeholder: ${placeholder.length}/${rows.length} (${((placeholder.length / rows.length) * 100).toFixed(1)}%)`);
for (const r of placeholder.slice(0, 40)) console.log(`  ${r.prompt}`);

// The corpus only exercises a few wordings, so a subject can be broken and
// invisible here. Every subject a customer can name must come back as itself:
// otherwise the keyword tables have silently re-routed it to a neighbour.
const source = await readFile(path.join(root, 'src/engine/promptVector.ts'), 'utf8');
const subjects = [...source.matchAll(/\{ motif: '([^']+)', words: \[([^\]]*)\]/g)];
const misrouted = [];
for (const entry of subjects) {
  const words = [...entry[2].matchAll(/'([^']+)'/g)].map((w) => w[1]);
  const doc = generatePromptVector({ prompt: `${words[0]} illustration, flat vector`, width: 1000, height: 1000, seed: 7, detail: 1.4 });
  const got = doc.metadata?.motif ?? '';
  if (got !== entry[1]) misrouted.push(`${entry[1]} -> ${got || 'nothing'} (from "${words[0]}")`);
}
console.log(`\nSubjects not drawn as themselves: ${misrouted.length}/${subjects.length}`);
for (const line of misrouted.slice(0, 30)) console.log(`  ${line}`);

const clean = rows.filter((r) => !r.error);const cov = clean.map((r) => r.coverage).sort((a, b) => a - b);
console.log(`coverage: p10 ${(cov[Math.floor(cov.length * 0.1)] * 100).toFixed(0)}%  median ${(cov[Math.floor(cov.length * 0.5)] * 100).toFixed(0)}%  p90 ${(cov[Math.floor(cov.length * 0.9)] * 100).toFixed(0)}%`);
console.log(`NaN paths: ${clean.reduce((a, r) => a + r.nan, 0)}  degenerate shapes: ${clean.reduce((a, r) => a + r.degenerate, 0)}  off-canvas: ${clean.reduce((a, r) => a + r.offcanvas, 0)}`);

await writeFile(path.join(outDir, 'sweep.json'), JSON.stringify(rows, null, 2));
console.log(`\nWrote ${path.join(outDir, 'sweep.json')}`);
