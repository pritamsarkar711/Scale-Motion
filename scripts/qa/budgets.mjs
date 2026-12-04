#!/usr/bin/env node
/**
 * Do the export budgets still mean anything?
 *
 * `validationTargetsFor()` is the ceiling an export is judged against, and it used
 * to be widened inside `runVectorPipeline` to whatever the artwork produced, so no
 * document could ever breach it. This replays the geometry half of the pipeline
 * (compose, prune dots, collapse dense tiles) over the prompt corpus and checks
 * two things at once: real artwork stays inside the fixed ceilings, and an artwork
 * that does not is reported rather than accommodated.
 *
 *   node scripts/qa/budgets.mjs [--every 6]
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import process from 'node:process';
import { build } from 'esbuild';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const arg = (key, fallback) => {
  const index = process.argv.indexOf('--' + key);
  return index === -1 ? fallback : Number(process.argv[index + 1]);
};

const failures = [];
const check = (name, condition, detail = '') => {
  if (condition) return true;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
  return false;
};

const dir = await mkdtemp(join(tmpdir(), 'sm-budgets-'));
const outfile = join(dir, 'engine.mjs');
try {
  await build({
    stdin: {
      contents: `
        export { generatePromptVector } from './src/engine/promptVector';
        export { measurePathComplexity, validationTargetsFor, validateVectorExport } from './src/engine/vectorPipeline';
        export { optimiseShapes } from './src/engine/vectorize';
        export { pathBounds } from './src/engine/vectorGeometry';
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
  const engine = await import(pathToFileURL(outfile).href);
  const { generatePromptVector, measurePathComplexity, validationTargetsFor, validateVectorExport, optimiseShapes, pathBounds } = engine;
  const { allPrompts } = await import(pathToFileURL(join(ROOT, 'scripts/qa/corpus.mjs')).href);

  // The brief's own colour count, which is what the ceiling is now derived from.
  const budget = validationTargetsFor(12);
  const prompts = allPrompts();
  const every = Math.max(1, arg('every', 6));
  const overBudget = [];
  const peaks = { shapes: 0, subpaths: 0, nodes: 0, largestSubpathNodes: 0 };
  let checked = 0;

  for (let index = 0; index < prompts.length; index += every) {
    const prompt = prompts[index];
    let concept;
    try {
      concept = generatePromptVector({ prompt, width: 1000, height: 1000, seed: 7, detail: 1.4 });
    } catch {
      continue;
    }
    checked += 1;
    // Same two passes the pipeline makes before it validates: drop specks smaller
    // than a print dot, then collapse a tile that grew past the editor's comfort.
    const dotFloor = concept.width * concept.height * 0.000018;
    let shapes = concept.shapes.filter((shape) => {
      if (!shape.fill && !shape.stroke) return false;
      if (shape.stroke) return true;
      const box = pathBounds(shape.d);
      return box.width * box.height >= dotFloor;
    });
    if (shapes.length > 240) shapes = optimiseShapes(shapes, 3.5);
    const metrics = measurePathComplexity({ ...concept, shapes });
    for (const key of Object.keys(peaks)) peaks[key] = Math.max(peaks[key], metrics[key]);
    if (metrics.shapes > budget.maxPaths || metrics.nodes > budget.maxNodes || metrics.subpaths > budget.maxSubpaths || metrics.largestSubpathNodes > budget.maxNodesPerPath) {
      overBudget.push(`${prompt.slice(0, 40)} · ${metrics.shapes} layers · ${metrics.nodes} nodes`);
    }
  }

  check(
    'generated artwork stays inside the fixed export budget',
    overBudget.length === 0,
    `${overBudget.length} of ${checked} over: ${overBudget.slice(0, 3).join(' | ')}`,
  );
  // The ceilings only protect a buyer if they can actually be breached.
  const crowded = await validateVectorExport(
    { width: 1000, height: 1000, shapes: Array.from({ length: budget.maxPaths + 40 }, () => ({ d: 'M0 0L2 2L2 0Z', fill: '#333333' })) },
    undefined,
    budget,
  );
  check('a document over the layer budget is rejected', !crowded.ok && crowded.issues.some((issue) => /paths exceed/.test(issue)), crowded.issues.join('; '));
  const roomy = await validateVectorExport(
    { width: 1000, height: 1000, shapes: Array.from({ length: 20 }, () => ({ d: 'M0 0L2 2L2 0Z', fill: '#333333' })) },
    undefined,
    budget,
  );
  check('a normal document is accepted', roomy.ok, roomy.issues.join('; '));

  const headroom = (value, limit) => `${Math.round((value / limit) * 100)}% of ${limit}`;
  console.log(
    `  ✓ ${checked} prompts · peaks ${peaks.shapes} layers (${headroom(peaks.shapes, budget.maxPaths)})` +
      ` · ${peaks.nodes} nodes (${headroom(peaks.nodes, budget.maxNodes)})` +
      ` · ${peaks.subpaths} contours (${headroom(peaks.subpaths, budget.maxSubpaths)})` +
      ` · ${peaks.largestSubpathNodes} nodes per contour (${headroom(peaks.largestSubpathNodes, budget.maxNodesPerPath)})`,
  );
  console.log(`\n${failures.length ? '✗' : '✓'} export budget checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
  if (failures.length) process.exitCode = 1;
} catch (error) {
  console.error('✗ export budget checks crashed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
