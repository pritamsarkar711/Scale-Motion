// Measures generated artwork against the professional reference packs.
//
//   node scripts/qa/parity.mjs [--prompts file] [--count 48] [--cols 6] [--tile 300]
//
// Prints the same structural metrics for the generator as for the reference
// EPS files, and writes contact sheets so the geometry can be judged by eye.
// Offline: esbuild bundle + sharp rasterising, no Electron and no network.

import { build } from 'esbuild';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { allPrompts } from './corpus.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const arg = (k, d = '') => {
  const i = process.argv.indexOf('--' + k);
  return i === -1 ? d : process.argv[i + 1];
};
const outDir = 'vector-audit';
const count = Number(arg('count', 48));
const cols = Number(arg('cols', 6));
const tile = Number(arg('tile', 300));
const per = cols * 4;
const listFile = arg('prompts', '');

await mkdir(outDir, { recursive: true });
const bundle = path.join(outDir, '.parity-engine.mjs');
await build({
  entryPoints: [path.join(root, 'scripts/qa/gen-entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  outfile: bundle,
  logLevel: 'error',
});
const { generatePromptVector, toSvg, toEps } = await import(pathToFileURL(bundle).href);

const list = listFile ? (await readFile(listFile, 'utf8')).split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : allPrompts();
const prompts = list.slice(0, count);

/** Same counting rules the reference inspector uses, so the numbers compare. */
function measure(doc) {
  let curves = 0;
  let lines = 0;
  let anchors = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const fills = new Set();
  let strokes = 0;
  for (const s of doc.shapes) {
    const d = s.d || '';
    if (/NaN|Infinity/.test(d)) continue;
    curves += (d.match(/C/g) || []).length;
    lines += (d.match(/[LVH]/g) || []).length;
    anchors += (d.match(/[MLC]/g) || []).length;
    if (s.stroke) strokes++;
    else if (s.fill) fills.add(s.fill);
    for (const m of d.matchAll(/(-?[\d.]+)[ ,]+(-?[\d.]+)/g)) {
      const x = Number(m[1]);
      const y = Number(m[2]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  const coverage = Number.isFinite(minX) ? ((maxX - minX) / doc.width) * ((maxY - minY) / doc.height) : 0;
  const svg = toSvg(doc);
  return {
    shapes: doc.shapes.length,
    curves,
    lines,
    curveShare: +(curves / Math.max(1, curves + lines)).toFixed(2),
    anchorsPerShape: +(anchors / Math.max(1, doc.shapes.length)).toFixed(2),
    colours: fills.size,
    strokes,
    clipped: (svg.match(/clip-path/g) || []).length,
    coverage: +Math.min(4, coverage).toFixed(2),
    kb: +(toEps(doc).length / 1024).toFixed(1),
    svg,
  };
}

const rows = [];
const pages = [];
for (const prompt of prompts) {
  try {
    const doc = generatePromptVector({ prompt, width: 1000, height: 1000, seed: 7, detail: 1.4 });
    const m = measure(doc);
    rows.push({ prompt, motif: doc.metadata?.motif || '', engine: doc.metadata?.engine || '', ...m, svg: undefined });
    pages.push({ prompt, motif: doc.metadata?.motif || '', w: doc.width, h: doc.height, svg: m.svg });
  } catch (error) {
    rows.push({ prompt, error: String(error?.message || error).slice(0, 90) });
  }
}

const avg = (k) => {
  const v = rows.map((r) => r[k]).filter((x) => typeof x === 'number');
  return v.length ? +(v.reduce((s, x) => s + x, 0) / v.length).toFixed(2) : 0;
};
const summary = {
  files: pages.length,
  shapes: avg('shapes'),
  curveShare: avg('curveShare'),
  anchorsPerShape: avg('anchorsPerShape'),
  colours: avg('colours'),
  strokes: avg('strokes'),
  clipped: avg('clipped'),
  coverage: avg('coverage'),
  kb: avg('kb'),
};

const refs = {};
for (const name of ['refpro', 'reffest', 'reffold', 'refgov']) {
  try {
    refs[name] = JSON.parse(await readFile(path.join(outDir, `${name}-metrics.json`), 'utf8'));
  } catch {
    refs[name] = {};
  }
}
console.log('\nPARITY  generated vs reference packs  (' + pages.length + ' prompts)');
console.log('metric            generated  ' + Object.keys(refs).map((k) => k.padStart(10)).join(''));
for (const key of ['shapes', 'curveShare', 'anchorsPerShape', 'colours', 'strokes', 'clipped', 'coverage', 'kb']) {
  console.log(key.padEnd(16) + String(summary[key]).padStart(10) + '  ' + Object.keys(refs).map((k) => String(refs[k].summary?.[key] ?? '-').padStart(10)).join(''));
}
const failed = rows.filter((r) => r.error);
console.log(`threw: ${failed.length}`);
for (const r of failed.slice(0, 10)) console.log(`  ${r.prompt} -> ${r.error}`);

await writeFile(path.join(outDir, 'parity.json'), JSON.stringify({ summary, rows }, null, 1));

for (let p = 0; p * per < pages.length && process.argv.indexOf('--nosheets') === -1; p++) {
  const items = pages.slice(p * per, (p + 1) * per);
  if (!items.length) break;
  const rowsN = Math.ceil(items.length / cols);
  const gap = 8;
  const W = cols * (tile + gap) + gap;
  const H = rowsN * (tile + gap) + gap;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><defs>`;
  items.forEach((it, i) => {
    s += `<clipPath id="t${p}_${i}"><rect x="${gap + (i % cols) * (tile + gap)}" y="${gap + Math.floor(i / cols) * (tile + gap)}" width="${tile}" height="${tile}"/></clipPath>`;
  });
  s += `</defs><rect width="${W}" height="${H}" fill="#ffffff"/>`;
  items.forEach((it, i) => {
    const scale = Math.min(tile / it.w, tile / it.h);
    const x = gap + (i % cols) * (tile + gap);
    const y = gap + Math.floor(i / cols) * (tile + gap) + (tile - it.h * scale) / 2;
    const uid = `p${p}i${i}_`;
    const body = it.svg
      .replace(/^[\s\S]*?<svg[^>]*>/, '')
      .replace(/<\/svg>\s*$/, '')
      .replace(/id="/g, `id="${uid}`)
      .replace(/url\(#/g, `url(#${uid}`);
    s += `<g clip-path="url(#t${p}_${i})"><g transform="translate(${x} ${y}) scale(${scale.toFixed(5)})"><rect width="${it.w}" height="${it.h}" fill="#f7f7f5"/>${body}</g></g>`;
    s += `<rect x="${x}" y="${y}" width="${it.w * scale}" height="${it.h * scale}" fill="none" stroke="#e0e0e0"/>`;
    s += `<text x="${x + 6}" y="${y + tile - 6}" font-family="sans-serif" font-size="20" fill="#00000080">${it.motif}</text>`;
  });
  const png = await sharp(Buffer.from(s + '</svg>'), { density: 96 }).png().toBuffer();
  await writeFile(path.join(outDir, `parity-sheet-${p}.png`), png);
  console.log(`sheet ${p}: ${items.length} tiles -> ${outDir}/parity-sheet-${p}.png`);
}
