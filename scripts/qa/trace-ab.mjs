// Before/after table for a re-run of the trace probe: the same measurements the
// probe takes, computed from the SVGs on disk instead of the live page, so a
// change to the vectorizer can be judged against what it produced before.
//
//   node scripts/qa/trace-ab.mjs [before-dir] [after-dir]

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const BEFORE = process.argv[2] || join('vector-audit', 'trace-pre-unsharp');
const AFTER = process.argv[3] || join('vector-audit', 'trace');

function measure(svgText) {
  const groups = [...svgText.matchAll(/<path id="shape-\d+" d="([^"]*)" fill="([^"]*)"([^>]*?)(?:\/>|><\/path>|><title>([^<]*)<\/title><\/path>)/g)];
  const paths = groups.map((match) => match[1]);
  const anchors = paths.map((d) => (d.match(/[MLC]/g) || []).length);
  const curved = paths.filter((d) => /[CcSsQqTt]/.test(d)).length;
  const sorted = anchors.slice().sort((a, b) => a - b);
  return {
    shapes: groups.length,
    colours: new Set(groups.map((match) => match[2] || '')).size,
    curvedShare: groups.length ? Number((curved / groups.length).toFixed(3)) : 0,
    anchorsTotal: anchors.reduce((sum, value) => sum + value, 0),
    anchorsMedian: sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0,
    jaggedShare: groups.length ? Number((anchors.filter((value) => value > 140).length / groups.length).toFixed(3)) : 0,
    nan: paths.filter((d) => /NaN|Infinity|undefined/.test(d)).length,
    generator: (svgText.match(/generator: ([^<]+)/) || ['', 'unknown'])[1],
    svgKB: Math.round(svgText.length / 1024),
  };
}

const files = readdirSync(BEFORE).filter((name) => name.endsWith('.svg'));
const rows = [];
for (const name of files) {
  const after = join(AFTER, name);
  if (!existsSync(after)) {
    rows.push({ tag: name.replace(/\.svg$/, ''), missing: true });
    continue;
  }
  const before = measure(readFileSync(join(BEFORE, name), 'utf8'));
  const now = measure(readFileSync(after, 'utf8'));
  if (before.generator !== 'Scalmo vectorizer') {
    rows.push({ tag: name.replace(/\.svg$/, ''), skipped: before.generator });
    continue;
  }
  rows.push({
    tag: name.replace(/\.svg$/, ''),
    shapes: `${before.shapes} -> ${now.shapes}`,
    colours: `${before.colours} -> ${now.colours}`,
    anchors: `${before.anchorsTotal} -> ${now.anchorsTotal}`,
    median: `${before.anchorsMedian} -> ${now.anchorsMedian}`,
    jagged: `${before.jaggedShare} -> ${now.jaggedShare}`,
    curved: `${before.curvedShare} -> ${now.curvedShare}`,
    kb: `${before.svgKB} -> ${now.svgKB}`,
    nan: now.nan,
  });
}
console.table(rows);
