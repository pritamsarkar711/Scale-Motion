#!/usr/bin/env node
/**
 * The alternates a seller chooses between.
 *
 * `variation.mjs` proved the ladder draws six different artworks. This suite
 * covers what happens to them afterwards: every candidate has to reach the
 * document-preparation path so the strip shows real geometry, and a chosen
 * alternate has to go through the same finishing as the winner so nothing ships
 * that was never validated.
 *
 * Two levels again. `prepareConcept` is pure vector work and runs headlessly, so
 * pruning, collapsing and arrangement are checked against this file's own
 * fixtures. The finishing path needs a canvas, which Node does not have, so it is
 * checked at the call sites — one tail, called by both the pipeline and the
 * picker — plus the page wiring that hands an alternate back to it.
 *
 *   node scripts/qa/alternates.mjs
 */
import { build } from 'esbuild';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-alternates-'));
const failures = [];
let total = 0;
const check = (name, condition, detail = '') => {
  total++;
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};

const OUTFILE = join(dir, 'engine.mjs');
await build({
  stdin: {
    contents: `
      export * from './src/engine/promptVector';
      export { toSvg, toEps } from './src/engine/vector';
      export { pathBounds } from './src/engine/vectorGeometry';
      export { scorePromptVector, prepareConcept } from './src/engine/vectorPipeline';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  define: { __APP_VERSION__: '"0.0.0-qa"', 'process.env.NODE_ENV': '"test"' },
  outfile: OUTFILE,
  logLevel: 'error',
});
const engine = await import(pathToFileURL(OUTFILE).href);

const geometry = (doc) => doc.shapes.map((shape) => `${shape.name ?? ''}|${shape.d}`).join('#');
const onPage = (doc) => doc.shapes.every((shape) => {
  const box = engine.pathBounds(shape.d || '');
  return Number.isFinite(box.x) && box.x >= -1 && box.y >= -1 && box.x + box.width <= doc.width + 1 && box.y + box.height <= doc.height + 1;
});

/* ------------------------------------------------ one composed candidate */

// 1200 squared, so the speck floor is 1200 * 1200 * 0.000018 = 25.92 square units.
const unitDoc = (extra = []) => ({
  width: 1200,
  height: 1200,
  title: 'Alternate fixture',
  metadata: { style: 'emblem' },
  shapes: [
    { d: 'M0 0H1200V1200H0Z', fill: '#f4f1e9', name: 'Background' },
    { d: 'M400 400H700V700H400Z', fill: '#1d2a24', name: 'Mark' },
    { d: 'M100 100H103V103H100Z', fill: '#1d2a24', name: 'Speck' },
    { d: 'M200 200H202V600H200Z', stroke: '#b18a58', strokeWidth: 2, name: 'Keyline' },
    { d: 'M300 300H320V320H300Z', name: 'Unstyled' },
    ...extra,
  ],
});

const before = unitDoc();
const beforeCount = before.shapes.length;
const prepared = engine.prepareConcept(before, 'none');
check('preparation returns a document of its own', prepared !== before, 'prepareConcept handed back the candidate object');
check('preparation leaves the composed candidate untouched', before.shapes.length === beforeCount && geometry(before) === geometry(unitDoc()), `${before.shapes.length} shapes`);

const names = prepared.shapes.map((shape) => shape.name ?? '');
check('preparation keeps real artwork', names.includes('Mark'), names.join(','));
check('preparation drops a sub-print-dot speck', !names.includes('Speck'), names.join(','));
check('preparation keeps a stroke-only mark', names.includes('Keyline'), names.join(','));
check('preparation drops a shape with neither paint nor line', !names.includes('Unstyled'), names.join(','));

// A crowded document of 298 marks, every one of them above the print-dot floor,
// so pruning removes nothing: a smaller prepared document can only be a collapse.
const dense = {
  width: 1200,
  height: 1200,
  title: 'Crowded fixture',
  metadata: { style: 'pattern' },
  shapes: [
    { d: 'M0 0H1200V1200H0Z', fill: '#f4f1e9', name: 'Background' },
    { d: 'M400 400H700V700H400Z', fill: '#1d2a24', name: 'Mark' },
    ...Array.from({ length: 296 }, (_, index) => ({
      d: `M${60 + (index % 20) * 50} ${60 + Math.floor(index / 20) * 50}h34v34h-34Z`,
      fill: index % 3 === 0 ? '#1d2a24' : index % 3 === 1 ? '#5e8f73' : '#c9a227',
      name: `Tile ${index}`,
    })),
  ],
};
const floor = dense.width * dense.height * 0.000018;
check('the crowded fixture has nothing for pruning to remove', dense.shapes.length === 298 && dense.shapes.every((shape) => {
  const box = engine.pathBounds(shape.d);
  return box.width * box.height >= floor || Boolean(shape.stroke);
}), `${dense.shapes.length} marks`);
const densePrepared = engine.prepareConcept(dense, 'none');
check('a crowded document is collapsed onto its colour layers', densePrepared.shapes.length < dense.shapes.length, `${densePrepared.shapes.length} from ${dense.shapes.length}`);
check('collapsing keeps the artwork on the page', onPage({ ...densePrepared, shapes: densePrepared.shapes.filter((shape) => shape.name !== 'Background') }));
const denseFills = new Set(dense.shapes.map((shape) => shape.fill).filter(Boolean));
const keptFills = new Set(densePrepared.shapes.map((shape) => shape.fill).filter(Boolean));
check('collapsing keeps the colours the artwork was drawn with', [...denseFills].every((hex) => keptFills.has(hex)), `${densePrepared.shapes.length} layers: ${[...keptFills].join(' ')}`);
const roomy = unitDoc(Array.from({ length: 60 }, (_, index) => ({
  d: `M${60 + (index % 10) * 100} ${60 + Math.floor(index / 10) * 100}h40v40h-40Z`,
  fill: '#5e8f73',
  name: `Calm ${index}`,
})));
check('a roomy document is not collapsed', engine.prepareConcept(roomy, 'none').shapes.length === roomy.shapes.length - 2, `${engine.prepareConcept(roomy, 'none').shapes.length} shapes`);

const mirrored = engine.prepareConcept(unitDoc(), 'mirror');
const single = engine.prepareConcept(unitDoc(), 'none');
check('a mirror pair repeats the finished unit', mirrored.shapes.length > single.shapes.length, `${mirrored.shapes.length} vs ${single.shapes.length}`);
check('the arrangement is recorded for the exporter', mirrored.metadata?.symmetry === 'mirror', String(mirrored.metadata?.symmetry));
const rosette = engine.prepareConcept(unitDoc(), 'radial-6');
check('a rosette reports how many copies it drew', rosette.metadata?.['symmetry-copies'] === '6', String(rosette.metadata?.['symmetry-copies']));
check('a rosette stays inside the artboard', onPage({ ...rosette, shapes: rosette.shapes.filter((shape) => shape.name !== 'Background') }), rosette.shapes.length + ' shapes');
check('preparation keeps the artwork name for the layer dock', single.shapes.some((shape) => shape.name === 'Mark'), single.shapes.map((shape) => shape.name).join(','));
const eps = engine.toEps(single);
check('a prepared alternate is still exportable', engine.toSvg(single).includes('<svg') && eps.startsWith('%!PS-Adobe-3.0 EPSF-3.0') && eps.includes('% Mark'), eps.slice(0, 40));

/* ----------------------------------- the set of layouts the run produces */

const RUNGS = [0, 1, 2, 3, 4, 5];
const composed = RUNGS.map((rung) => engine.generatePromptVector({
  prompt: 'vintage coffee roastery emblem',
  width: 1200,
  height: 1200,
  colors: 12,
  detail: 1.4,
  seed: 20261204,
  variant: rung,
  background: true,
  style: 'auto',
}));
const preparedSet = composed.map((doc) => engine.prepareConcept(doc, 'none'));
const uniqueGeometry = new Set(preparedSet.map(geometry));
check('every candidate in the strip is a different drawing', uniqueGeometry.size === RUNGS.length, `${uniqueGeometry.size} of ${RUNGS.length}`);
check('preparation does not merge two layouts into one', new Set(composed.map(geometry)).size === uniqueGeometry.size, '');
const directed = composed.map((doc) => doc.metadata?.['art-direction']);
check('the base layout records no moves of its own', !directed[0], String(directed[0]));
check('a candidate that moved says how', composed.slice(1).every((doc, index) => {
  const moves = doc.metadata?.['art-direction'];
  return moves === undefined || /^(mirrored|subject )/.test(moves);
}), directed.join(' | '));
check('each candidate keeps the moves it was drawn with', composed.every((doc, rung) => {
  const moves = String(doc.metadata?.['art-direction'] ?? '');
  return rung % 2 === 1 ? moves.includes('mirrored') : !moves.includes('mirrored');
}), directed.join(' | '));
// Only the mirroring rung is guaranteed on a six-rung sample: an even rung whose
// subject pick lands on "stay put and keep the size" genuinely has nothing to say.
const deepLadder = Array.from({ length: 12 }, (_, rung) => engine.generatePromptVector({
  prompt: 'cozy cabin in a pine forest',
  width: 1200,
  height: 1200,
  colors: 12,
  detail: 1.4,
  seed: 20261204,
  variant: rung,
  background: true,
  style: 'auto',
}).metadata?.['art-direction'] ?? 'base');
check('the ladder really slides a subject somewhere', deepLadder.some((moves) => moves.includes('subject')), deepLadder.join(' | '));
check('no candidate is a pile of specks', preparedSet.every((doc) => doc.shapes.length > 3), preparedSet.map((doc) => doc.shapes.length).join(','));
check('no candidate leaves the artboard', preparedSet.every((doc) => onPage({ ...doc, shapes: doc.shapes.filter((shape) => shape.name !== 'Background') })));
check('every candidate scores on its own merits', new Set(preparedSet.map((doc) => engine.scorePromptVector(doc, 'vintage coffee roastery emblem', true).total.toFixed(3))).size > 1, preparedSet.map((doc) => engine.scorePromptVector(doc, 'vintage coffee roastery emblem', true).total.toFixed(3)).join(' '));

const arrangedSet = composed.map((doc) => engine.prepareConcept(doc, 'radial-4'));
check('an arrangement applies to each alternate, not only the winner', new Set(arrangedSet.map(geometry)).size === RUNGS.length, `${new Set(arrangedSet.map(geometry)).size}`);
check('arranged alternates keep their own layer names', arrangedSet.every((doc) => doc.shapes.some((shape) => /Background/.test(shape.name ?? ''))), '');

/* --------------------------------------------------------- the wiring */

const pipeline = await readFile(join(ROOT, 'src/engine/vectorPipeline.ts'), 'utf8');
const page = await readFile(join(ROOT, 'src/pages/tools/VectorGenerator.tsx'), 'utf8');

const start = pipeline.indexOf('export async function runVectorPipeline');
const body = pipeline.slice(start);
check('the pipeline hands every candidate to the strip', /alternates: VectorAlternate\[\] = candidates\.map/.test(body), '');
check('the strip is built from prepared geometry', body.includes('doc: prepareConcept(entry.doc, symmetry)'), '');
check('an alternate keeps the composition it was finished from', body.includes('concept: entry.doc'), '');
check('an alternate carries the ranking it was chosen from', /scores,/.test(body) && body.includes('rank: entry.index + 1'), '');
check('the winning layout goes through the same finishing as an alternate', body.includes('const finished = await finishConcept({'), '');
check('the pipeline no longer validates a concept on the side', !body.includes('validateVectorExport(doc,'), '');
const tail = pipeline.slice(pipeline.indexOf('export async function finishConcept'), pipeline.indexOf('export async function runVectorPipeline'));
check('the finishing path prunes, arranges and rasterises', tail.includes('prepareConcept(concept,') && tail.includes('rasterizeVector(arranged, 640)'), '');
check('the finishing path validates what it returns', tail.includes('validateVectorExport(doc, arranged, targets, referenceRaster, palette)'), '');
check('the finishing path records which candidate shipped', /'candidate-rank': String\(rank\)/.test(tail) && /'candidate-count': String\(count\)/.test(tail) && /'candidate-scores': scores/.test(tail), '');
check('the finishing path carries the validation result into the document', tail.includes("'validation-status': validation.status"), '');
check('the finishing path releases the canvas it made', tail.includes('releaseCanvas(referenceRaster)'), '');
check('the finishing path answers a cancel', (tail.match(/assertLive\(input\.signal\)/g) ?? []).length >= 2, `${(tail.match(/assertLive\(input\.signal\)/g) ?? []).length} checks`);
check('a chosen alternate is shipped as itself, not the winner', body.includes('const { concept, doc, validation, palette, raster: referenceSize } = finished;'), '');
check('the result type advertises the alternates', /alternates: VectorAlternate\[\];/.test(pipeline), '');

check('the page asks for the layouts and keeps them', page.includes('setAlternates(pipelineResult.alternates ?? [])') && page.includes('const [alternates, setAlternates] = useState<VectorAlternate[]>([])'), '');
check('picking an alternate re-runs the shared finishing', page.includes('await finishConcept({') && page.includes('concept: alternate.concept'), '');
check('the pick reports the layout it finished', page.includes('candidate: { rank: alternate.rank, count: alternates.length, score: alternate.score, scores: alternate.scores }'), '');
check('the pick keeps the same brief it was generated with', /colors: Number\(colors\),\s*\n?\s*symmetry,/.test(page.slice(page.indexOf('await finishConcept({'), page.indexOf('await finishConcept({') + 600)), '');
check('the picked artwork becomes the document everything exports from', page.includes('setDoc(finished.doc)') && page.includes('validation: finished.validation'), '');
check('a cancelled pick leaves the artwork alone', /if \(signal\.aborted\) return;\r?\n\s+setDoc\(finished\.doc\);/.test(page), '');
check('the strip only appears when there is a choice', page.includes('alternates.length > 1 &&'), '');
check('the chosen layout is marked in the strip', page.includes("entry.rank === chosenRank ? ' is-chosen' : ''") && page.includes('aria-pressed={entry.rank === chosenRank}'), '');
check('the count control cannot out-ask the power mode', page.includes('Math.min(alternateChoice || ') && page.includes(', alternateCeiling)'), '');
check('the count reaches the pipeline as passes', page.includes('maxPasses: Math.max(0, alternateCount - 2)'), '');
check('the control is hidden when one count is all the mode allows', page.includes('alternateCeiling > 3 &&'), '');
check('a fresh run replaces the previous strip', page.includes('setAlternates([])') && page.includes('setAlternates(pipelineResult.alternates ?? [])'), '');
check('restoring history does not keep a stale strip', /const restore = \(entry: VectorHistoryEntry\) => \{[\s\S]{0,260}setAlternates\(\[\]\);/.test(page), '');

const css = await readFile(join(ROOT, 'src/index.css'), 'utf8');
check('the strip has its own row style', css.includes('.vector-alternates {') && css.includes('.vector-alternate {'), '');
check('the chosen thumbnail uses the app selection treatment', css.includes('.vector-alternate.is-chosen {'), '');

console.log(`\n${failures.length ? '✗' : '✓'} alternates${failures.length ? ` failed (${failures.length}/${total})` : ` passed (${total})`}`);
if (failures.length) process.exitCode = 1;
await rm(dir, { recursive: true, force: true });
