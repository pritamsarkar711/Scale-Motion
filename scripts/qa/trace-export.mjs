// Traced artwork has to survive the writers, not just the preview. Every SVG
// captured by the image-to-vector probe is rebuilt as a document, exported as
// EPS and AI, and checked against the structure Adobe Stock accepts.
//
//   node scripts/qa/trace-export.mjs [file.svg ...]

import { build } from 'esbuild';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const OUT = join(ROOT, 'vector-audit', 'export');
mkdirSync(OUT, { recursive: true });

const dir = await mkdtemp(join(tmpdir(), 'sm-export-qa-'));
const bundle = join(dir, 'writers.mjs');
await build({
  entryPoints: [join(ROOT, 'src/engine/vector.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: bundle,
  logLevel: 'silent',
});
const { toEps, toPdf } = await import(pathToFileURL(bundle).href);

const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(join(ROOT, 'vector-audit', 'trace'))
      .filter((name) => name.endsWith('.svg'))
      .map((name) => join(ROOT, 'vector-audit', 'trace', name));

/** Reads back the flat `<g id><title><path>` shape our own writer emits. */
function docFromSvg(markup, title) {
  const box = markup.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
  const pattern = /<g id="shape-\d+"([^>]*)>(?:<title>([^<]*)<\/title>)?\s*<path d="([^"]*)" fill="([^"]*)"([^>]*)(?:\/>|><\/path>)/g;
  return {
    width: Number(box[1]),
    height: Number(box[2]),
    title,
    metadata: { source: 'qa' },
    shapes: [...markup.matchAll(pattern)].map((match) => {
      const stroke = match[5].match(/stroke="(#[0-9a-f]{3,8})"/);
      const strokeWidth = match[5].match(/stroke-width="([\d.]+)"/);
      const opacity = match[5].match(/opacity="([\d.]+)"/);
      return {
        d: match[3],
        fill: match[4] === 'none' ? undefined : match[4],
        fillRule: /evenodd/.test(match[1]) ? 'evenodd' : 'nonzero',
        ...(stroke ? { stroke: stroke[1], strokeWidth: Number(strokeWidth?.[1] ?? 1) } : {}),
        ...(opacity ? { opacity: Number(opacity[1]) } : {}),
        name: match[2] ?? 'Element',
      };
    }),
  };
}

const problems = [];
const rows = [];
for (const file of files) {
  if (!existsSync(file)) continue;
  const markup = readFileSync(file, 'utf8');
  const title = (markup.match(/<title>([^<]*)<\/title>/)?.[1] ?? 'traced').replace(/&amp;/g, '&');
  const doc = docFromSvg(markup, title);
  if (!doc.shapes.length) {
    problems.push(`${file.split(/[\\/]/).pop()}: no shapes parsed`);
    continue;
  }
  const eps = toEps(doc);
  const ai = toPdf(doc);
  const base = file.split(/[\\/]/).pop().replace(/\.svg$/, '');
  writeFileSync(join(OUT, `${base}.eps`), eps);
  writeFileSync(join(OUT, `${base}.ai`), Buffer.from(ai));

  const names = [...eps.matchAll(/^% (.+)$/gm)].map((match) => match[1]);
  const fills = (eps.match(/\brg\b/g) || []).length;
  const paintOps = (eps.match(/\nf\*?\n/g) || []).length;
  const checks = {
    file: `${base}.eps`,
    shapes: doc.shapes.length,
    namedPaths: names.length,
    epsKB: Math.round(eps.length / 1024),
    aiKB: Math.round(ai.length / 1024),
    headerOk: eps.startsWith('%!PS-Adobe-3.0 EPSF-3.0') && eps.includes('%%BoundingBox: 0 0') && eps.trimEnd().endsWith('%%EOF'),
    clipOk: eps.includes('0 0 m') && eps.includes('W'),
    rasterFree: !/%%Image|\/ImageType|\/DCTDecode|_image/.test(eps),
    paintBalanced: fills >= doc.shapes.length && paintOps >= doc.shapes.length - 2,
    boxMatches: eps.includes(`0.0000 ${doc.width.toFixed(4)} ${doc.height.toFixed(4)}`),
    aiPages: (new TextDecoder().decode(ai.slice(0, 4000)).match(/\/Type\s*\/Page[^s]/g) || []).length,
  };
  rows.push(checks);
  for (const [key, value] of Object.entries(checks)) {
    if (value === false) problems.push(`${base}: ${key}`);
  }
  if (checks.namedPaths !== checks.shapes) problems.push(`${base}: ${checks.namedPaths} names for ${checks.shapes} shapes`);
}

for (const row of rows) console.log(JSON.stringify(row));
console.log(problems.length ? `PROBLEMS\n${problems.join('\n')}` : `all ${rows.length} traced exports structurally clean`);
await rm(dir, { recursive: true, force: true });
