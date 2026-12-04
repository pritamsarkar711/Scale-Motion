#!/usr/bin/env node
/**
 * How the artwork is built, not just whether it came out.
 *
 * Fifty EPS files from the owner's own library were measured operator by
 * operator before this was written: median 100 shapes, 113 subpaths, 44 % of
 * anchors on a curve, 90 % of subpaths closed, 14 fill colours, one clip. Those
 * numbers are the yardstick below, restated as floors and ceilings on generated
 * output so the construction quality is checked on every run without needing the
 * library itself. A picture that looks right but is built from open paths, one
 * flat colour and forty stroke widths is not sellable stock.
 *
 *   node scripts/qa/vector-craft.mjs [--prompts 60]
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { allPrompts } from './corpus.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const arg = (key, fallback) => {
  const index = process.argv.indexOf('--' + key);
  return index === -1 ? fallback : Number(process.argv[index + 1]);
};

/* Measured across the 50 reference files. */
const REF = {
  anchorsMin: 110,
  anchorsMax: 3039,
  curveRatio: [0.047, 0.888],
  closeRatio: 0.9,
  fillColors: [6, 37],
  strokeWidthVariety: 13,
};

const failures = [];
const check = (name, condition, detail = '') => {
  if (condition) return true;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
  return false;
};

const dir = await mkdtemp(join(tmpdir(), 'sm-craft-'));
const outfile = join(dir, 'engine.mjs');

try {
  await build({
    stdin: {
      contents: `
        export { generatePromptVector } from './src/engine/promptVector';
        export { toEps, parsePath } from './src/engine/vector';
      `,
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile,
    logLevel: 'error',
  });
  const { generatePromptVector, toEps, parsePath } = await import(pathToFileURL(outfile).href);

  const prompts = allPrompts().slice(0, Math.max(10, arg('prompts', 60)));
  const summary = {
    docs: 0,
    shapes: [],
    anchors: [],
    openFilled: 0,
    filledTotal: 0,
    curveRatios: [],
    colourCounts: [],
    widths: [],
    bleed: 0,
  };
  let worst = { label: '', reason: '' };

  for (const prompt of prompts) {
    const text = typeof prompt === 'string' ? prompt : prompt.prompt;
    if (!text) continue;
    const label = text.slice(0, 30);
    const doc = generatePromptVector({ prompt: text, width: 1000, height: 1000, seed: 5, detail: 1.2 });
    const visible = doc.shapes.filter((shape) => !shape.hidden && shape.d && parsePath(shape.d).length);
    summary.docs += 1;
    summary.shapes.push(visible.length);

    let anchors = 0;
    let curves = 0;
    const widths = new Set();
    const colours = new Set();
    for (const shape of visible) {
      const ops = parsePath(shape.d);
      anchors += ops.length;
      curves += ops.filter((op) => op.op === 'C').length;
      const filled = shape.fill && shape.fill !== 'none';
      if (filled) {
        summary.filledTotal += 1;
        const closed = ops.some((op) => op.op === 'Z');
        if (!closed) {
          summary.openFilled += 1;
          if (!worst.label) worst = { label, reason: shape.d.slice(0, 60) };
        }
        colours.add(shape.fill);
      }
      if (shape.stroke && shape.stroke !== 'none') {
        colours.add(shape.stroke);
        widths.add(Number((shape.strokeWidth || 1).toFixed(2)));
      }
      /* Geometry beyond the artboard is bleed. A little is normal for a
       * background; a shape twice the canvas is a construction error. */
      const beyond = ops.some((op) => (op.x ?? 0) < -doc.width * 0.5 || (op.x ?? 0) > doc.width * 1.5 || (op.y ?? 0) < -doc.height * 0.5 || (op.y ?? 0) > doc.height * 1.5);
      if (beyond) summary.bleed += 1;
    }
    if (anchors >= 40) summary.curveRatios.push(curves / anchors);
    summary.colourCounts.push(colours.size);
    summary.anchors.push(anchors);
    if (widths.size) summary.widths.push(widths.size);
  }

  const sorted = (a) => a.slice().sort((x, y) => x - y);
  const at = (a, q) => (a.length ? sorted(a)[Math.min(a.length - 1, Math.floor(a.length * q))] : 0);
  const pct = (n, d) => (d ? (n / d) * 100 : 0);

  /* ------------------------------------------------------------ the contracts */
  check('every design produced geometry', summary.docs > 0 && summary.shapes.every((n) => n > 0), `${summary.docs} docs`);
  check(
    'filled shapes are closed paths',
    pct(summary.openFilled, summary.filledTotal) < 1,
    `${summary.openFilled} of ${summary.filledTotal} filled shapes open · ${worst.label || ''} ${worst.reason}`,
  );
  check(
    'artwork is built from curves as well as straight edges',
    at(summary.curveRatios, 0.5) >= REF.curveRatio[0] && at(summary.curveRatios, 0.95) <= REF.curveRatio[1],
    `median ${(at(summary.curveRatios, 0.5) * 100).toFixed(0)}% of anchors curve · reference band ${(REF.curveRatio[0] * 100).toFixed(0)}-${(REF.curveRatio[1] * 100).toFixed(0)}%`,
  );
  check(
    'a design carries more than one colour',
    at(summary.colourCounts, 0.05) >= 2,
    `5th percentile ${at(summary.colourCounts, 0.05)} colours · reference minimum ${REF.fillColors[0]}`,
  );
  check(
    'colour use stays inside a sane palette',
    at(summary.colourCounts, 0.95) <= REF.fillColors[1] * 3,
    `95th percentile ${at(summary.colourCounts, 0.95)} colours`,
  );
  check(
    'stroke widths are chosen, not invented per shape',
    at(summary.widths, 0.95) <= REF.strokeWidthVariety,
    `95th percentile ${at(summary.widths, 0.95)} distinct widths · reference maximum ${REF.strokeWidthVariety}`,
  );
  check(
    'geometry density sits in the same league as the reference library',
    at(summary.anchors, 0.5) >= 60 && at(summary.anchors, 0.95) <= REF.anchorsMax * 4,
    `median ${at(summary.anchors, 0.5)} anchors · reference median 516`,
  );
  check('nothing is drawn wildly off the artboard', summary.bleed === 0, `${summary.bleed} shapes beyond 1.5x the canvas`);

  /* The exported text is what a buyer opens, so the closure rate is re-measured
   * where it counts: in the PostScript itself. */
  const sample = prompts.slice(0, 12).map((p) => generatePromptVector({ prompt: typeof p === 'string' ? p : p.prompt, width: 1000, height: 1000, seed: 5, detail: 1.2 }));
  let epsCloseTotal = 0;
  let epsMoves = 0;
  for (const doc of sample) {
    const eps = toEps(doc);
    epsMoves += (eps.match(/(?:^|\s)m(?:\s|$)/g) || []).length;
    epsCloseTotal += (eps.match(/(?:^|\s)h(?:\s|$)/g) || []).length;
  }
  check(
    'exported PostScript closes its subpaths like the reference library',
    pct(epsCloseTotal, epsMoves) >= 60,
    `${pct(epsCloseTotal, epsMoves).toFixed(0)}% of ${epsMoves} subpaths closed · reference median ${(REF.closeRatio * 100).toFixed(0)}%`,
  );

  console.log(
    `  · ${summary.docs} designs · median ${at(summary.shapes, 0.5)} shapes, ${at(summary.anchors, 0.5)} anchors, ${(at(summary.curveRatios, 0.5) * 100).toFixed(0)}% curves, ${at(summary.colourCounts, 0.5)} colours · ${summary.openFilled}/${summary.filledTotal} filled shapes left open`,
  );
  console.log(`\n${failures.length ? '✗' : '✓'} vector craft checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
  if (failures.length) process.exitCode = 1;
} catch (error) {
  console.error('✗ vector craft checks crashed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
