#!/usr/bin/env node
/**
 * Arrangement controls.
 *
 * The Vector Generator could only ever make one artwork per prompt. A seller
 * building a rosette, a monogram tile or a mirrored pair repeated the drawing by
 * hand in the editor, and a hand-made repeat is never exact.
 *
 * Two levels are measured. The layer list is checked against the first copy with
 * this file's own rotation and reflection maths, so a petal placed about the
 * wrong point, painted twice, or thrown off the artboard fails even when the
 * counts look right. The rendered pixels are then compared with the same artwork
 * turned by one step of its own symmetry, which catches what a layer check
 * cannot: a copy that is structurally present but visually different.
 *
 *   node scripts/qa/symmetry.mjs
 */
import { build } from 'esbuild';
import sharp from 'sharp';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-symmetry-'));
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
      export { parsePath, toSvg, toEps } from './src/engine/vector';
      export { pathBounds } from './src/engine/vectorGeometry';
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

/* ------------------------------------------------- the maths under test */

const REPEAT = { mirror: 2, 'radial-3': 3, 'radial-4': 4, 'radial-6': 6, 'radial-8': 8 };
const TAU = Math.PI * 2;

/** Every coordinate a path draws through, read from the engine's own parser. */
const points = (d) =>
  engine
    .parsePath(d)
    .flatMap((command) => {
      if (command.op === 'Z') return [];
      const found = [{ x: command.x, y: command.y }];
      if (command.op === 'C') found.push({ x: command.x1, y: command.y1 }, { x: command.x2, y: command.y2 });
      return found;
    })
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y));

// Written here on purpose: the arrangement must match geometry this file
// computes, not whatever the engine's transform helpers happen to produce.
const turn = (point, angle, cx, cy) => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = point.x - cx;
  const dy = point.y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
};
const flop = (point, cx) => ({ x: 2 * cx - point.x, y: point.y });
const same = (a, b, tol = 0.02) => Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;
const groupsMatch = (expected, actual) =>
  expected.length === actual.length && expected.every((point, index) => same(point, actual[index]));
const centroid = (shapes) => {
  const all = shapes.flatMap((shape) => points(shape.d));
  return { x: all.reduce((sum, p) => sum + p.x, 0) / all.length, y: all.reduce((sum, p) => sum + p.y, 0) / all.length };
};
const paint = (shape) => (shape ? `${shape.fill ?? '-'}/${shape.stroke ?? '-'}` : 'missing');
const artOf = (doc) => {
  const canvas = doc.width * doc.height;
  return doc.shapes.filter((shape) => {
    const box = engine.pathBounds(shape.d);
    return shape.name !== 'Background' && box.width * box.height < canvas * 0.7;
  });
};
const platesOf = (doc) => doc.shapes.length - artOf(doc).length;

/* ------------------------------------------------------ the control list */

check('every arrangement the page can pick repeats a known number of times', engine.SYMMETRY_OPTIONS.every((option) => option.value === 'none' || REPEAT[option.value] === Number(option.value.split('-')[1] || 2)), engine.SYMMETRY_OPTIONS.map((o) => o.value).join(','));
check('leaving the artwork single is the default', engine.SYMMETRY_OPTIONS[0].value === 'none' && engine.SYMMETRY_OPTIONS[0].label === 'Single artwork');
check('the controls are named for sellers, not for the code', engine.SYMMETRY_OPTIONS.every((option) => option.label !== option.value && /^[A-Z]/.test(option.label)), engine.SYMMETRY_OPTIONS.map((o) => `${o.value}=${o.label}`).join(' '));
check('rosettes of 3, 4, 6 and 8 are all offered', ['radial-3', 'radial-4', 'radial-6', 'radial-8'].every((value) => engine.SYMMETRY_OPTIONS.some((option) => option.value === value)));

/* ------------------------------------------------ a document of our own */

const box = (x, y, w, h) => `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`;
const blob = (x, y, r) => `M ${x} ${y - r} C ${x + r} ${y - r} ${x + r} ${y + r} ${x} ${y + r} C ${x - r} ${y + r} ${x - r} ${y - r} ${x} ${y - r} Z`;
const synthetic = () => ({
  width: 1000,
  height: 1000,
  shapes: [
    { d: box(0, 0, 1000, 1000), name: 'Background', fill: '#f4efe3' },
    { d: box(90, 120, 240, 90), name: 'Leaf', fill: '#5e8f73', stroke: '#1d2a24', strokeWidth: 8, noKeyline: true },
    { d: blob(640, 300, 150), name: 'Berry', fill: '#d9773f' },
    { d: `M 300 760 L 780 700`, name: 'Ground', stroke: '#1d2a24', strokeWidth: 6 },
  ],
  metadata: { prompt: 'synthetic' },
});
const artCount = 3;
const cx = 500;
const cy = 500;

const source = synthetic();
const untouched = engine.arrangeSymmetry(source, 'none');
check('single artwork leaves the document exactly as it was', untouched === source, 'the control rewrote a document it should not touch');

const mirror = engine.arrangeSymmetry(synthetic(), 'mirror');
const mirrorArt = artOf(mirror);
check('a mirror pair keeps the plate painted once', mirror.shapes.length - mirrorArt.length === 1, String(mirror.shapes.length - mirrorArt.length));
check('a mirror pair doubles the artwork', mirrorArt.length === artCount * 2, String(mirrorArt.length));
check('the partner is a true reflection, shape by shape', mirrorArt.slice(artCount).every((shape, index) => groupsMatch(points(mirrorArt[index]?.d ?? '').map((point) => flop(point, cx)), points(shape.d))));
check('the partner is on the other side of the page', centroid(mirrorArt.slice(artCount)).x > cx && centroid(mirrorArt.slice(0, artCount)).x < cx, `${centroid(mirrorArt.slice(0, artCount)).x.toFixed(0)} / ${centroid(mirrorArt.slice(artCount)).x.toFixed(0)}`);
check('a mirrored layer keeps its own paints', mirrorArt.slice(artCount).every((shape, index) => paint(shape) === paint(mirrorArt[index])));
check('mirrored strokes shrink with the artwork', (mirrorArt[0]?.strokeWidth ?? 99) < 8 && (mirrorArt[0]?.strokeWidth ?? 0) >= 0.4, String(mirrorArt[0]?.strokeWidth));
check('the layer flags survive the repeat', mirrorArt[0]?.noKeyline === true && mirrorArt[artCount]?.noKeyline === true, JSON.stringify([mirrorArt[0]?.noKeyline, mirrorArt[artCount]?.noKeyline]));
check('repeated layers get their own names', new Set(mirror.shapes.map((shape) => shape.name)).size === mirror.shapes.length, mirror.shapes.map((shape) => shape.name).join(','));
check('the arrangement is recorded in the document', mirror.metadata.symmetry === 'mirror' && mirror.metadata['symmetry-copies'] === '2', JSON.stringify(mirror.metadata));
check('a mirrored drawing stays on the artboard', mirrorArt.every((shape) => {
  const b = engine.pathBounds(shape.d);
  return b.x >= -1.5 && b.y >= -1.5 && b.x + b.width <= 1001.5 && b.y + b.height <= 1001.5;
}), JSON.stringify(mirrorArt.map((shape) => engine.pathBounds(shape.d))));

for (const mode of ['radial-3', 'radial-4', 'radial-6', 'radial-8']) {
  const repeat = REPEAT[mode];
  const doc = engine.arrangeSymmetry(synthetic(), mode);
  const art = artOf(doc);
  const step = TAU / repeat;
  check(`${mode}: the unit appears ${repeat} times`, art.length === artCount * repeat, String(art.length));
  check(`${mode}: every copy sits at its own angle`, art.every((shape, index) => {
    const slot = index % artCount;
    const ring = Math.floor(index / artCount);
    return groupsMatch(points(art[slot]?.d ?? '').map((point) => turn(point, ring * step, cx, cy)), points(shape.d));
  }));
  const centres = Array.from({ length: repeat }, (_, ring) => centroid(art.slice(ring * artCount, (ring + 1) * artCount)));
  check(`${mode}: the copies are not stacked on one another`, new Set(centres.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)).size === repeat, centres.map((c) => `${c.x.toFixed(0)},${c.y.toFixed(0)}`).join(' '));
  check(`${mode}: strokes shrink with the artwork`, art.every((shape) => !shape.strokeWidth || (shape.strokeWidth <= 8 && shape.strokeWidth >= 0.4)), art.map((shape) => shape.strokeWidth).filter(Boolean).join(','));
  check(`${mode}: nothing is rotated off the artboard`, art.every((shape) => {
    const b = engine.pathBounds(shape.d);
    return b.x >= -1.5 && b.y >= -1.5 && b.x + b.width <= 1001.5 && b.y + b.height <= 1001.5;
  }));
  check(`${mode}: the plate is still painted once`, doc.shapes.length - art.length === 1, String(doc.shapes.length - art.length));
}

/* ------------------------------------------------ real generated art */

const PROMPTS = [
  'a single monstera leaf, botanical line art',
  'a vintage coffee roastery emblem, roasted-bean brown and cream',
  'a fox head logo mark',
];
const BASE = { width: 1024, height: 1024, colors: 12, detail: 1.4, seed: 90210, background: true, style: 'auto' };
const CAP = (repeat) => Math.max(6, Math.floor(240 / repeat));

let arrangedForPixels = null;
for (const prompt of PROMPTS) {
  const label = prompt.slice(0, 24);
  const unit = engine.generatePromptVector({ ...BASE, prompt });
  const unitArt = artOf(unit);
  check(`${label}: the single artwork is untouched by the feature`, engine.arrangeSymmetry(unit, 'none').shapes.length === unit.shapes.length);
  for (const mode of ['mirror', 'radial-4', 'radial-8']) {
    const repeat = REPEAT[mode];
    const doc = engine.arrangeSymmetry(unit, mode);
    const art = artOf(doc);
    check(`${label} · ${mode}: the unit is repeated whole`, art.length === repeat * Math.min(unitArt.length, CAP(repeat)), `${art.length} vs unit ${unitArt.length}`);
    check(`${label} · ${mode}: the document stays inside the layer budget`, doc.shapes.length <= 260, String(doc.shapes.length));
    check(`${label} · ${mode}: every copy carries the same paints`, art.every((shape, index) => paint(shape) === paint(art[index % Math.min(unitArt.length, CAP(repeat))])));
    check(`${label} · ${mode}: the artwork stays on the page`, art.every((shape) => {
      const b = engine.pathBounds(shape.d);
      return b.x >= -2 && b.y >= -2 && b.x + b.width <= 1026 && b.y + b.height <= 1026;
    }));
    check(`${label} · ${mode}: the export repeats the geometry, not a clipped instance`, (() => {
      const svg = engine.toSvg(doc);
      return !svg.includes('<use') && !svg.includes('<clipPath') && (svg.match(/<path /g) || []).length === doc.shapes.length && !svg.includes('NaN');
    })());
    if (prompt === PROMPTS[0] && mode === 'radial-4') arrangedForPixels = doc;
  }
  check(`${label}: a busy drawing is thinned to fit eight copies`, artOf(engine.arrangeSymmetry(unit, 'radial-8')).length <= 8 * CAP(8), String(artOf(engine.arrangeSymmetry(unit, 'radial-8')).length));
}

// A brand palette and an arrangement are chosen together, so the repeat must
// inherit the pinned colours rather than the colours the composer started with.
const BRAND = ['#0b1f3a', '#f7f2e7', '#e63946', '#f4a261', '#2a9d8f'];
const branded = engine.generatePromptVector({ ...BASE, prompt: PROMPTS[1], palette: BRAND });
const brandedRosette = engine.arrangeSymmetry(branded, 'radial-6');
const brandedArt = artOf(brandedRosette);
check('a pinned palette survives the repeat', brandedArt.every((shape, index) => paint(shape) === paint(brandedArt[index % (brandedArt.length / 6)])));
check('a repeated document still reports the pinned palette', brandedRosette.metadata['palette-pinned'] === '1' && brandedRosette.metadata.palette === engine.authorPalette(BRAND).join(' '), JSON.stringify({ pinned: brandedRosette.metadata['palette-pinned'], palette: brandedRosette.metadata.palette }));

/* ------------------------------------------------------- pixel invariance */

const RASTER = 420;
const pixels = async (doc) => {
  const { data, info } = await sharp(Buffer.from(engine.toSvg(doc)), { density: 96 })
    .flatten({ background: '#ffffff' })
    .ensureAlpha()
    .resize({ width: RASTER, height: RASTER, fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
};
const fmt = (commands) =>
  commands
    .map((command) => {
      const r = (value) => Math.round(value * 1000) / 1000;
      if (command.op === 'Z') return 'Z';
      const head = `${command.op} ${r(command.x)} ${r(command.y)}`;
      return command.op === 'C' ? `${command.op} ${r(command.x1)} ${r(command.y1)} ${r(command.x2)} ${r(command.y2)} ${r(command.x)} ${r(command.y)}` : head;
    })
    .join(' ');
/** This file's own transform, applied to every path of a finished document. */
const remap = (doc, move) => ({
  ...doc,
  shapes: doc.shapes.map((shape) => ({
    ...shape,
    d: fmt(engine.parsePath(shape.d).map((command) => {
      if (command.op === 'Z') return command;
      const next = move(command);
      if (command.op === 'C') {
        const first = move({ x: command.x1, y: command.y1 });
        const second = move({ x: command.x2, y: command.y2 });
        return { ...command, x: next.x, y: next.y, x1: first.x, y1: first.y, x2: second.x, y2: second.y };
      }
      return { ...command, x: next.x, y: next.y };
    })),
  })),
});
/** Compare where the artwork actually is: inside the largest circle the page holds. */
const compare = async (a, b) => {
  const [first, second] = [a, b];
  const radius = (Math.min(first.width, first.height) / 2) * 0.92;
  let sum = 0;
  let drift = 0;
  let count = 0;
  for (let y = 0; y < first.height; y++) {
    for (let x = 0; x < first.width; x++) {
      const dx = x + 0.5 - first.width / 2;
      const dy = y + 0.5 - first.height / 2;
      if (dx * dx + dy * dy > radius * radius) continue;
      const ia = (y * first.width + x) * 4;
      const ib = (y * second.width + x) * 4;
      let worst = 0;
      for (let c = 0; c < 3; c++) worst += Math.abs(first.data[ia + c] - second.data[ib + c]);
      const error = worst / 3;
      sum += error;
      if (error > 24) drift++;
      count++;
    }
  }
  return { mean: sum / count, drift: drift / count };
};

const plain = engine.generatePromptVector({ ...BASE, prompt: PROMPTS[0], background: false });
const rosette = engine.arrangeSymmetry(plain, 'radial-4');
const turned = remap(rosette, (point) => turn(point, TAU / 4, 512, 512));
const [rosettePixels, turnedPixels, plainPixels] = await Promise.all([pixels(rosette), pixels(turned), pixels(plain)]);
const rosetteCompare = await compare(rosettePixels, turnedPixels);
check('the rosette looks the same turned by a quarter turn', rosetteCompare.mean < 2.5 && rosetteCompare.drift < 0.008, `mean ${rosetteCompare.mean.toFixed(2)} drift ${(rosetteCompare.drift * 100).toFixed(2)}%`);
const vsSingle = await compare(rosettePixels, plainPixels);
check('the repeat really changed the picture', vsSingle.mean > 6, `mean ${vsSingle.mean.toFixed(2)}`);

const pair = engine.arrangeSymmetry(plain, 'mirror');
const flopped = remap(pair, (point) => flop(point, 512));
const [pairPixels, floppedPixels] = await Promise.all([pixels(pair), pixels(flopped)]);
const pairCompare = await compare(pairPixels, floppedPixels);
check('the mirror pair looks the same seen from the other side', pairCompare.mean < 2.5 && pairCompare.drift < 0.008, `mean ${pairCompare.mean.toFixed(2)} drift ${(pairCompare.drift * 100).toFixed(2)}%`);

const six = engine.arrangeSymmetry(plain, 'radial-6');
const sixCompare = await compare(await pixels(six), await pixels(remap(six, (point) => turn(point, TAU / 6, 512, 512))));
check('a sixth-turn rosette closes on itself', sixCompare.mean < 2.5 && sixCompare.drift < 0.01, `mean ${sixCompare.mean.toFixed(2)} drift ${(sixCompare.drift * 100).toFixed(2)}%`);

/* ------------------------------------------------------------ exports */

const eps = engine.toEps(arrangedForPixels);
check('every copy survives an EPS round trip as its own layer', (() => {
  const names = artOf(arrangedForPixels).map((shape) => shape.name ?? 'path');
  return names.every((name) => eps.includes(`% ${name}`)) && !eps.includes('NaN');
})(), `${(eps.match(/newpath/g) || []).length} paths · ${artOf(arrangedForPixels).length} copies`);
check('the arrangement is recorded for whoever opens the file', engine.toSvg(arrangedForPixels).includes('<dc:description>symmetry: radial-4</dc:description>'), engine.toSvg(arrangedForPixels).match(/<dc:description>[^<]*/g)?.slice(0, 3).join(' | ') ?? 'no entries');

/* --------------------------------------------------------------- wiring */

const [pipeline, page] = await Promise.all([
  readFile(new URL('../../src/engine/vectorPipeline.ts', import.meta.url), 'utf8'),
  readFile(new URL('../../src/pages/tools/VectorGenerator.tsx', import.meta.url), 'utf8'),
]);
check('the pipeline accepts an arrangement', pipeline.includes('symmetry?: VectorSymmetry'));
// Pruning and arranging both live in prepareConcept now, so read the order out of
// that function's body rather than matching one fixed line of it.
const prepared = pipeline.match(/export function prepareConcept[\s\S]*?\r?\n\}/)?.[0] ?? '';
const filterAt = prepared.indexOf('concept.shapes.filter(');
const arrangeAt = prepared.indexOf('arrangeSymmetry(');
check('the unit is arranged after it is pruned', filterAt >= 0 && arrangeAt > filterAt && prepared.includes('arrangeSymmetry({ ...concept, shapes }, symmetry)'));
check('the speck pruning runs on the single unit', prepared.includes('let shapes = concept.shapes.filter('));
check('the reference raster shows the arrangement too', pipeline.includes('rasterizeVector(arranged, 640)') && pipeline.includes('validateVectorExport(doc, arranged'));
check('the candidates are scored as single artworks', !pipeline.includes('symmetry: options.symmetry'));
check('the page offers the arrangement next to the style', page.includes('label="Arrange"') && page.includes('options={SYMMETRY_OPTIONS.map') && page.includes('icon: SYMMETRY_ICONS[entry.value]'));
check('the chosen arrangement reaches the pipeline', page.includes("const [symmetry, setSymmetry] = useState<VectorSymmetry>('none')") && /[\r\n]\s+symmetry,[\r\n]/.test(page));
check('the arrangement survives a reload', page.includes('if (saved.symmetry && SYMMETRY_OPTIONS.some'));

await rm(dir, { recursive: true, force: true });
console.log(`\n${failures.length ? '✗' : '✓'} arrangement controls ${failures.length ? `failed (${failures.length} of ${total})` : `passed (${total})`}`);
if (failures.length) process.exitCode = 1;
