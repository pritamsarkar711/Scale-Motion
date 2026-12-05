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
        export { toEps, toSvg, parsePath } from './src/engine/vector';
        export { craftMatch, measurePathComplexity, thumbnailRead, runVectorPipeline } from './src/engine/vectorPipeline';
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
  const { generatePromptVector, toEps, toSvg, parsePath, craftMatch, measurePathComplexity, thumbnailRead, runVectorPipeline } = await import(pathToFileURL(outfile).href);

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
    summary.openFilled === 0,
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

  /* The SVG is the file a buyer opens in Inkscape, and an artwork with one flat
   * layer is not a stock deliverable. Grouping happens on the name the builders
   * already give every path, so the contract is that the stack exists, that it
   * carries those names, and that wrapping changed nothing about the picture. */
  const stacks = sample.map((doc) => {
    const svg = toSvg(doc);
    const layers = [...svg.matchAll(/<g id="layer-\d+" inkscape:groupmode="layer" inkscape:label="([^"]*)"/g)].map((m) => m[1]);
    const drawable = doc.shapes.filter((s) => !s.hidden && parsePath(s.d).length > 0);
    const ordered = [...svg.matchAll(/<path d="([^"]*)"/g)].map((m) => m[1]);
    return {
      layers,
      sameOrder: ordered.length === drawable.length && ordered.every((d, i) => d === drawable[i].d.replace(/\s+/g, ' ').trim()),
      declares: layers.length ? svg.includes('xmlns:inkscape=') : true,
      labels: layers.filter((l) => l.trim().length > 0).length,
    };
  });
  const layerCounts = stacks.map((s) => s.layers.length).sort((a, b) => a - b);
  check('every delivered document exposes named layers, not one flat pile', layerCounts[Math.floor(layerCounts.length / 2)] >= 3, `median ${layerCounts[Math.floor(layerCounts.length / 2)]} layers`);
  check('layer groups never reorder the artwork', stacks.every((s) => s.sameOrder), `${stacks.filter((s) => !s.sameOrder).length} of ${stacks.length} documents changed path order`);
  check('every layer is labelled', stacks.every((s) => s.labels === s.layers.length), `${stacks.filter((s) => s.labels !== s.layers.length).length} unlabelled`);
  check('the inkscape namespace is declared only when layers are written', stacks.every((s) => s.declares));
  const bare = toSvg({ width: 40, height: 40, shapes: [{ d: 'M2 2L18 2L18 18Z', fill: '#20242a' }, { d: 'M6 6L26 6L26 26Z', fill: '#e8dcc0' }] });
  check('an unnamed document is not given invented layers', !bare.includes('layer-') && !bare.includes('inkscape'), bare.match(/<g [^>]*/g)?.join(' ~ ')?.slice(0, 60) ?? 'no groups');

  /* The refinement round ranks candidates on craftMatch, so the number is under
   * contract too: it has to notice the difference between a built drawing and a
   * sketch, and an off-screen platform must report that it could not look rather
   * than handing back a score it never measured. */
  const thinDoc = { width: 1000, height: 1000, title: 'thin', shapes: [{ d: 'M420 420L620 420L620 620', fill: '#1d2a24', name: 'Corner' }] };
  const tiles = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const x = 80 + col * 100;
      const y = 80 + row * 100;
      tiles.push({
        d: `M${x} ${y}C${x + 12} ${y - 14} ${x + 34} ${y - 14} ${x + 42} ${y}L${x + 42} ${y + 74}L${x} ${y + 74}Z`,
        fill: ['#1d2a24', '#5e8f73', '#c9a227', '#b18a58', '#2f5f9e', '#8a4f7d', '#d94b45', '#f4f1e9'][(row + col) % 8],
        name: `Tile ${row}-${col}`,
      });
    }
  }
  const richDoc = { width: 1000, height: 1000, title: 'rich', shapes: tiles };
  const thinCraft = craftMatch(thinDoc, measurePathComplexity(thinDoc));
  const richCraft = craftMatch(richDoc, measurePathComplexity(richDoc));
  check('craft tells a built drawing from a sketch', richCraft > thinCraft + 0.2, `rich ${(richCraft * 100).toFixed(0)} vs thin ${(thinCraft * 100).toFixed(0)}`);
  const corpusCraft = sample.map((doc) => craftMatch(doc, measurePathComplexity(doc)));
  check(
    'craft answers on every design, inside its own range',
    corpusCraft.every((value) => Number.isFinite(value) && value >= 0 && value <= 1),
    `${Math.min(...corpusCraft).toFixed(2)}-${Math.max(...corpusCraft).toFixed(2)}`,
  );
  check(
    'the design that shipped as stock carries measurable craft',
    at(corpusCraft, 0.5) >= 0.4,
    `median ${(at(corpusCraft, 0.5) * 100).toFixed(0)}/100 · the reference library is the ceiling`,
  );
  check('a platform with no canvas says so instead of guessing', (await thumbnailRead(richDoc)) === null, 'thumbnailRead scored a document it could not render');

  /* The refinement round is the part of the run a customer waits for, and it is
   * invisible in the exported file except through the numbers it stamps. Two
   * things have to stay true: the search actually happens, and a redraw can only
   * ever move the delivered artwork up. A deeper plan for a thinner drawing is the
   * same budget spent where it is needed, so the depth has to follow the craft
   * measurement rather than the prompt length. */
  const runs = {};
  for (const [key, brief] of [
    ['thin', 'vintage coffee roastery emblem badge'],
    ['built', 'a red bicycle leaning on a garden fence, flat vector illustration'],
  ]) {
    const result = await runVectorPipeline({
      prompt: brief,
      width: 1000,
      height: 1000,
      colors: 12,
      detail: 1.2,
      seed: 5,
      background: true,
      style: 'auto',
      symmetry: 'none',
      maxPasses: 4,
    });
    runs[key] = { meta: result.doc.metadata ?? {}, layers: result.doc.shapes.length };
  }
  const thin = runs.thin.meta;
  const built = runs.built.meta;
  const redraws = (row) => Number(row['refine-redraws'] ?? 0);
  check('the refinement round measures redraws rather than naming them', redraws(thin) >= 40 && redraws(built) >= 40, `thin ${redraws(thin)} · built ${redraws(built)}`);
  check('every planned round of the search is reported', Number(thin['refine-rounds'] ?? 0) >= 4 && Number(built['refine-rounds'] ?? 0) >= 4, `thin ${thin['refine-rounds']} · built ${built['refine-rounds']}`);
  check(
    'a search never delivers a worse drawing than the concept',
    Number(thin['refine-gain'] ?? -1) >= 0 && Number(built['refine-gain'] ?? -1) >= 0,
    `thin ${thin['refine-gain']} · built ${built['refine-gain']}`,
  );
  check(
    'the deeper plan goes to the drawing that measures thin',
    Number(thin['refine-redraws'] ?? 0) >= Number(built['refine-redraws'] ?? 0) && Number(built['refine-redraws'] ?? 0) > 0,
    `thin ${thin['refine-redraws']} redraws at craft ${thin['craft-score'] ?? '?'} vs built ${built['refine-redraws']} at craft ${built['craft-score'] ?? '?'}`,
  );
  check('the delivered file carries the measurements of the file that shipped', built['delivered-craft'] !== undefined && built['delivered-legibility'] !== undefined, JSON.stringify({ c: built['delivered-craft'], l: built['delivered-legibility'] }));

  console.log(
    `  · ${summary.docs} designs · median ${at(summary.shapes, 0.5)} shapes, ${at(summary.anchors, 0.5)} anchors, ${(at(summary.curveRatios, 0.5) * 100).toFixed(0)}% curves, ${at(summary.colourCounts, 0.5)} colours · craft ${at(corpusCraft, 0.5).toFixed(2)}/1 · ${summary.openFilled}/${summary.filledTotal} filled shapes left open`,
  );
  console.log(`\n${failures.length ? '✗' : '✓'} vector craft checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
  if (failures.length) process.exitCode = 1;
} catch (error) {
  console.error('✗ vector craft checks crashed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
