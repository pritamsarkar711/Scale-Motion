#!/usr/bin/env node
/**
 * Variation ladder.
 *
 * The pipeline explores several compositions per prompt and keeps the strongest.
 * Until recently the extras were wasted work: the composers picked a badge frame,
 * a horizon and a tile pitch from the prompt alone, so six candidates of
 * "vintage coffee roastery emblem" were one drawing scored six times, and a
 * seller asking for more variations was being shown the same artwork.
 *
 * Two levels are measured. `variateComposition` is checked against this file's
 * own mirror and scale maths, so a flip that loses a layer, drags the background
 * plate with it, or floats the subject off its shadow fails even when the counts
 * look right. Then every prompt family is rendered at six variants and the pixels
 * are compared with each other, which is the only claim a seller can actually
 * see: no two alternates look alike.
 *
 *   node scripts/qa/variation.mjs
 */
import { build } from 'esbuild';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-variation-'));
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
      export { scorePromptVector } from './src/engine/vectorPipeline';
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

/* ------------------------------------------------------------ the helpers */

const geometry = (doc) => doc.shapes.map((shape) => `${shape.name ?? ''}|${shape.d}`).join('#');
const paints = (doc) => doc.shapes.map((shape) => `${shape.fill ?? ''}/${shape.stroke ?? ''}`).join('#');
const centroid = (shape) => {
  const box = engine.pathBounds(shape.d);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
};

const SIDE = 320;
const rasterCache = new Map();
const raster = async (doc, key) => {
  if (rasterCache.has(key)) return rasterCache.get(key);
  const { data } = await sharp(Buffer.from(engine.toSvg(doc)), { density: 96 })
    .flatten({ background: '#ffffff' })
    .ensureAlpha()
    .resize({ width: SIDE, height: SIDE, fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  rasterCache.set(key, data);
  return data;
};
const digest = (buf) => createHash('sha1').update(buf).digest('hex');
const meanAbs = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
  return sum / ((a.length / 4) * 3);
};

const VARIANTS = 6;
const seedFor = (base, variant) => (base + variant * 104729) >>> 0;
const draw = (prompt, variant, extra = {}) =>
  engine.generatePromptVector({
    prompt,
    width: 1200,
    height: 1200,
    colors: 12,
    detail: 1.4,
    seed: seedFor(20261204, Math.max(0, variant ?? 0)),
    variant,
    background: true,
    style: 'auto',
    ...extra,
  });

/* ---------------------------------------------------- the ladder is a function */

// One prompt whose layout picks live in the composer, one whose moves come from
// the shared pass at the end: a rung clamp can break in either place, and the
// story scene would hide a broken composer clamp behind an intact chokepoint.
const LADDER_PROMPTS = [
  ['vintage coffee roastery emblem', 'a badge'],
  ['cozy cabin in a pine forest at dusk', 'a story scene'],
];
const plain = (prompt) => engine.generatePromptVector({ prompt, width: 1200, height: 1200, colors: 12, detail: 1.4, seed: 20261204, background: true, style: 'auto' });
// Held to one seed on purpose. The candidate loop moves the seed with the rung, so
// sampling that way lets a rung's own jitter hide a pick that never changed: with
// the seed fixed, anything different between two rungs changed because of the rung.
const atRung = (prompt, variant, extra = {}) =>
  engine.generatePromptVector({
    prompt,
    width: 1200,
    height: 1200,
    colors: 12,
    detail: 1.4,
    seed: 20261204,
    variant,
    background: true,
    style: 'auto',
    ...extra,
  });

for (const [prompt, label] of LADDER_PROMPTS) {
  check(`${label}: a variant is a layout, not a re-roll`, geometry(draw(prompt, 2)) === geometry(draw(prompt, 2)));
  check(`${label}: variant 0 is the composer’s own layout`, geometry(draw(prompt, 0)) === geometry(plain(prompt)));
  check(`${label}: an omitted variant is variant 0`, geometry(draw(prompt, undefined)) === geometry(draw(prompt, 0)));
  check(`${label}: a negative variant cannot invent a rung`, [-1, -3, -5, -7].every((rung) => geometry(draw(prompt, rung)) === geometry(draw(prompt, 0))), [-1, -3, -5, -7].map((rung) => String(draw(prompt, rung).metadata['art-direction'])).join(' / '));
  check(`${label}: a rung far above the ladder still draws a sound document`, (() => {
    const far = draw(prompt, 999);
    return far.shapes.length > 3 && far.shapes.every((shape) => !/NaN|Infinity/.test(shape.d)) && engine.toSvg(far).includes('</svg>');
  })());
}
check('the variant is not written into the artwork metadata', draw(LADDER_PROMPTS[0][0], 3).metadata.variant === undefined, JSON.stringify(draw(LADDER_PROMPTS[0][0], 3).metadata['art-direction']));

/* ------------------------------------------- variateComposition, exactly */

const PLATE = 'M0 0H1000V1000H0Z';
const unitDoc = (overrides = {}) => ({
  width: 1000,
  height: 1000,
  background: '#f4efe3',
  title: 'Unit',
  metadata: { style: 'illustration' },
  shapes: [
    { d: PLATE, fill: '#1d2a24', name: 'Background' },
    { d: 'M100 100L200 100L200 200L100 200Z', fill: '#d9773f', name: 'Cloud' },
    { d: 'M420 520L470 520L470 620L420 620Z', fill: '#5e8f73', name: 'Hero trunk' },
    { d: 'M380 500C380 440 520 440 520 500C520 560 380 560 380 500Z', fill: '#2f6b4f', name: 'Hero canopy' },
    { d: 'M360 630C360 618 540 618 540 630C540 642 360 642 360 630Z', fill: '#1d2a24', opacity: 0.2, name: 'Contact shadow' },
    { d: 'M800 180A60 60 0 1 1 799 180Z', fill: '#e8c26a', name: 'Sun' },
    ...(overrides.extra ?? []),
  ],
  ...overrides.doc,
});

const mirrored = engine.variateComposition(unitDoc(), 991, 1);
const base = unitDoc();
check('variant 0 returns the document untouched', engine.variateComposition(base, 991, 0) === base);
check('the flip keeps every editable layer', mirrored.shapes.length === base.shapes.length);
check('the flip keeps each layer name', mirrored.shapes.map((s) => s.name).join('|') === base.shapes.map((s) => s.name).join('|'));
check('the flip keeps each layer paint', paints(mirrored) === paints(base));
const scenery = (doc) => doc.shapes.filter((shape) => !/^(Hero|Contact shadow)/.test(shape.name ?? '') && shape.name !== 'Background');
const flipped = scenery(mirrored).filter((shape, index) => {
  const before = centroid(scenery(base)[index]);
  const after = centroid(shape);
  return Math.abs(after.x - (1000 - before.x)) < 0.6 && Math.abs(after.y - before.y) < 0.01;
});
check('every mark lands at its mirror position', flipped.length === scenery(base).length, `${flipped.length} of ${scenery(base).length}`);
check('the page plate is not painted twice over', mirrored.shapes[0].d === PLATE, mirrored.shapes[0].d);
check('the flip is recorded for whoever opens the file', String(mirrored.metadata['art-direction']).includes('mirrored'), JSON.stringify(mirrored.metadata['art-direction']));
check('the same rung always gives the same artwork', geometry(engine.variateComposition(unitDoc(), 991, 1)) === geometry(mirrored));

// A mirrored glyph is a different glyph. The art deco poster alternate came out with
// its "ART DECO" row spelled backwards, so lettering keeps its shape and its reading
// order while the artwork around it still turns around.
const LETTER = { d: 'M700 300L740 300L720 360Z', fill: '#1d2a24', name: 'Letter A' };
const letteredBase = unitDoc({ extra: [LETTER] });
const lettered = engine.variateComposition(letteredBase, 991, 1);
const letterOf = (doc) => doc.shapes.find((shape) => shape.name === 'Letter A');
check('a flip leaves the lettering readable', letterOf(lettered).d === letterOf(letteredBase).d, `${letterOf(letteredBase).d} -> ${letterOf(lettered).d}`);
const cloudBefore = centroid(letteredBase.shapes.find((shape) => shape.name === 'Cloud'));
const cloudAfter = centroid(lettered.shapes.find((shape) => shape.name === 'Cloud'));
check('a flip still turns the artwork around', Math.abs(cloudAfter.x - (1000 - cloudBefore.x)) < 0.6, `${cloudBefore.x} -> ${cloudAfter.x}`);

const subjectShapes = (doc) => doc.shapes.filter((shape) => (shape.name ?? '').startsWith('Hero') || (shape.name ?? '').startsWith('Contact shadow'));
const BASE_SUBJECT = subjectShapes(base).map((shape) => engine.pathBounds(shape.d));
const BASE_GROUND = Math.max(...BASE_SUBJECT.map((box) => box.y + box.height));
// Read only even rungs: a mirrored document moves every mark, so a slide measured
// on an odd rung would pass however the subject placement was chosen.
const slid = [2, 4, 6, 8, 10, 12].map((rung) => {
  const doc = engine.variateComposition(unitDoc(), 991, rung);
  const boxes = subjectShapes(doc).map((shape) => engine.pathBounds(shape.d));
  return { rung, doc, boxes, shift: boxes.map((box, index) => box.x - (BASE_SUBJECT[index]?.x ?? 0)), grow: boxes.map((box, index) => box.width / (BASE_SUBJECT[index]?.width ?? 1)) };
});
const slidReport = slid.map((r) => `${r.rung}:${r.shift.map((v) => v.toFixed(0)).join(',')}/${r.grow.map((v) => v.toFixed(2)).join(',')}`).join(' ');
check('every rung keeps the subject group intact', slid.every((r) => r.boxes.length === BASE_SUBJECT.length), `${BASE_SUBJECT.length} layers expected · ${slid.map((r) => r.boxes.length).join(',')}`);
// The group is scaled about its own centre, so a mark further from that centre
// travels slightly further: the shadow must follow within that spread, not sit
// still while the subject walks away from it.
const followsGroup = (r) => Math.abs(r.shift[0] - r.shift[2]) <= Math.max(6, Math.abs(r.shift[0]) * 0.12);
check('the contact shadow travels with the subject', slid.every((r) => r.boxes.length === BASE_SUBJECT.length && followsGroup(r) && Math.abs(r.grow[0] - r.grow[2]) < 0.02), slidReport);
check('the subject stands on the ground it was drawn for', slid.every((r) => Math.abs(Math.max(...r.boxes.map((box) => box.y + box.height)) - BASE_GROUND) < 1.5), `${BASE_GROUND} vs ${slid.map((r) => Math.max(...r.boxes.map((box) => box.y + box.height)).toFixed(0)).join(',')}`);
check('a rung resizes the subject, another one does not', new Set(slid.map((r) => r.grow[0].toFixed(3))).size >= 2, slid.map((r) => r.grow[0].toFixed(3)).join(' '));
check('a rung slides the subject, another one leaves it put', new Set(slid.map((r) => Math.round(r.boxes[0].x))).size >= 2, slid.map((r) => Math.round(r.boxes[0].x)).join(' '));
check('an even rung never turns the scene around', slid.every((r) => !String(r.doc.metadata['art-direction'] ?? '').includes('mirrored')), slid.map((r) => String(r.doc.metadata['art-direction'])).join(' | '));
check('no rung is pushed off the artboard', slid.flatMap((r) => r.doc.shapes).every((shape) => {
  const box = engine.pathBounds(shape.d);
  return box.x >= -2 && box.y >= -2 && box.x + box.width <= 1002 && box.y + box.height <= 1002;
}));

// Most composers name a ground shadow after its subject ("Pine shadow"), not
// "Contact shadow". A pass that only recognised one spelling would slide the
// subject out from under its own shade.
const shadowUnit = {
  ...unitDoc(),
  shapes: [
    ...unitDoc().shapes,
    { d: 'M380 652C380 644 520 644 520 652C520 660 380 660 380 652Z', fill: '#1d2a24', opacity: 0.14, name: 'Pine shadow' },
  ],
};
const shadowShift = (doc) => {
  const shift = (name) => engine.pathBounds(doc.shapes.find((shape) => shape.name === name).d).x - engine.pathBounds(shadowUnit.shapes.find((shape) => shape.name === name).d).x;
  return { hero: shift('Hero trunk'), shade: shift('Pine shadow') };
};
const shadowRungs = [2, 4, 6, 8].map((rung) => ({ rung, ...shadowShift(engine.variateComposition(shadowUnit, 991, rung)) }));
check('a shadow named after its subject travels with it', shadowRungs.every((r) => Math.abs(r.hero - r.shade) <= Math.max(6, Math.abs(r.hero) * 0.12)), shadowRungs.map((r) => `${r.rung}:${r.hero.toFixed(0)}/${r.shade.toFixed(0)}`).join(' '));
check('some rung moves that subject-and-shade pair', shadowRungs.some((r) => Math.abs(r.hero) > 2), shadowRungs.map((r) => r.hero.toFixed(0)).join(' '));

// The editorial poster names its artwork "Subject · hero" rather than "Hero — …".
// A pass that knew only one spelling would leave that subject standing still while
// every other family moved.
const suffixUnit = {
  ...unitDoc(),
  shapes: unitDoc().shapes.map((shape) => (/^Hero/.test(shape.name ?? '') ? { ...shape, name: 'Subject · hero' } : shape)),
};
const suffixStart = engine.pathBounds(suffixUnit.shapes.find((shape) => shape.name === 'Subject · hero').d).x;
const suffixSlide = [2, 4, 6, 8].map((rung) => engine.pathBounds(engine.variateComposition(suffixUnit, 991, rung).shapes.find((shape) => shape.name === 'Subject · hero').d).x - suffixStart);
check('a subject named with a hero suffix still takes the slide', suffixSlide.some((dx) => Math.abs(dx) > 2), suffixSlide.map((dx) => dx.toFixed(0)).join(' '));
const tiled = engine.variateComposition(
  unitDoc({ doc: { metadata: { style: 'pattern' } } }),
  991,
  3,
);
const motifSize = (doc) => {
  const shape = doc.shapes.find((entry) => /^Hero /.test(entry.name ?? ''));
  if (!shape) return 'none';
  const box = engine.pathBounds(shape.d);
  return `${box.width.toFixed(1)}x${box.height.toFixed(1)}`;
};
check('a repeat keeps its motif size', motifSize(tiled) === motifSize(base) && motifSize(base) !== 'none', `${motifSize(base)} vs ${motifSize(tiled)}`);
const sheet = engine.variateComposition(
  unitDoc({ doc: { metadata: { style: 'icon set' } } }),
  991,
  3,
);
check('an icon grid keeps its motif size', motifSize(sheet) === motifSize(base) && motifSize(base) !== 'none');
const sprawl = engine.variateComposition(
  {
    ...unitDoc(),
    shapes: [
      { d: PLATE, fill: '#1d2a24', name: 'Background' },
      { d: 'M60 60L940 60L940 940L60 940Z', fill: '#5e8f73', name: 'Hero field' },
    ],
  },
  991,
  2,
);
check('a subject that fills the page is left alone', sprawl.shapes[1].d === 'M60 60L940 60L940 940L60 940Z', sprawl.shapes[1].d);
const alone = engine.variateComposition(
  { width: 1000, height: 1000, background: '#fff', title: 'Bare', metadata: { style: 'illustration' }, shapes: [{ d: PLATE, fill: '#111111', name: 'Background' }] },
  991,
  1,
);
check('a page with nothing on it survives the pass', alone.shapes.length === 1 && !/\r?\n/ .test(String(alone.metadata?.['art-direction'] ?? '')));
check('no path is left holding a NaN', [...mirrored.shapes, ...slid.flatMap((r) => r.doc.shapes), ...tiled.shapes].every((shape) => !/NaN|Infinity/.test(shape.d)));

const holed = engine.variateComposition(
  {
    width: 1000,
    height: 1000,
    title: 'Holes',
    metadata: { style: 'emblem' },
    shapes: [{ d: 'M300 300H700V700H300Z M420 420H580V580H420Z', fill: '#1d2a24', fillRule: 'evenodd', name: 'Badge ring' }],
  },
  991,
  1,
);
check('an even-odd hole survives the flip', holed.shapes[0].fillRule === 'evenodd' && (holed.shapes[0].d.match(/M/g) || []).length === 2, holed.shapes[0].d);
const holedPixels = await raster({ ...holed, background: '#ffffff' }, 'holed');
const holedOriginal = await raster({ ...engine.variateComposition(holed, 991, 0), background: '#ffffff' }, 'holed-original');
check('a flipped ring still covers the same amount of paper', Math.abs(holedPixels.filter((_, i) => i % 4 === 0).join(',').length - holedOriginal.filter((_, i) => i % 4 === 0).join(',').length) < 4000);

/* ------------------------------------------------------ what a seller sees */

const FAMILIES = [
  ['vintage coffee roastery emblem', 'a badge'],
  ['retro sunburst badge', 'a symmetric mark'],
  ['minimal mountain line icon', 'an icon'],
  ['botanical seamless pattern', 'a repeat'],
  ['isometric city block poster', 'an isometric scene'],
  ['cozy cabin in a pine forest at dusk', 'a story scene'],
  ['fox reading a book illustration', 'a character'],
  ['ocean whale sunset landscape', 'a wide landscape'],
  ['desert dunes at golden hour', 'a terrain'],
  // No subject group at all: the framing moves on its own, so this is the family
  // that proves the scene itself is re-rolled rather than only reframed.
  ['topographic desert terrain', 'a hero-less scene'],
  ['minimal geometric bauhaus poster', 'a poster'],
];

for (const [prompt, label] of FAMILIES) {
  const docs = [];
  const shots = [];
  const scores = [];
  for (let variant = 0; variant < VARIANTS; variant++) {
    const doc = draw(prompt, variant);
    docs.push(doc);
    shots.push(await raster(doc, `${label}:${variant}`));
    scores.push(engine.scorePromptVector(doc, prompt, true).total);
  }
  const renders = new Set(shots.map(digest)).size;
  const geoms = new Set(docs.map(geometry)).size;
  const dists = [];
  for (let i = 0; i < VARIANTS; i++) for (let j = i + 1; j < VARIANTS; j++) dists.push(meanAbs(shots[i], shots[j]));
  const far = dists.filter((d) => d >= 2).length;
  const sorted = [...dists].sort((a, b) => a - b);
  check(`${label}: six variants render as six artworks`, renders === VARIANTS, `${renders} distinct renders`);
  check(`${label}: the ladder changes structure at all`, geoms >= 2, `${geoms} distinct geometries`);
  check(`${label}: most variant pairs are visibly different`, far >= Math.ceil(dists.length * 0.85), `${far} of ${dists.length} pairs`);
  check(`${label}: the median alternate is a real distance away`, sorted[Math.floor(sorted.length / 2)] >= 5, sorted[Math.floor(sorted.length / 2)].toFixed(2));
  check(`${label}: no variant collapses as a composition`, Math.min(...scores) >= 0.3, scores.map((s) => (s * 100).toFixed(0)).join(','));
  check(`${label}: no variant loses the artwork off the page`, docs.every((doc) => doc.shapes.every((shape) => {
    const box = engine.pathBounds(shape.d);
    return !(box.x > doc.width || box.y > doc.height || box.x + box.width < 0 || box.y + box.height < 0);
  })));
  check(`${label}: every variant stays exportable`, docs.every((doc) => engine.toSvg(doc).includes('</svg>') && !engine.toSvg(doc).includes('NaN')));
}

/* ------------------------------------------------- the picks are structural */

// Sampled at one seed, unlike the candidate loop above. A moving seed changes star
// counts, ridge wobble and hand sizes on its own — enough for a pick that never
// moved to still look varied. Here, a difference can only be a rung.
const RUNGS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const frames = new Set();
for (const rung of RUNGS) {
  const named = atRung('vintage coffee roastery emblem', rung).shapes.map((shape) => shape.name);
  frames.add(named.includes('Outer ring') ? 'ring' : named.includes('Stamp border') ? 'stamp' : named.includes('Shield border') ? 'shield' : named.includes('Arch border') ? 'arch' : 'none');
}
check('a badge tries a different frame per rung', frames.size >= 3, [...frames].join(','));
const frameNames = atRung('vintage coffee roastery emblem', 1).shapes.map((shape) => shape.name ?? '');
check('a badge wears one frame, not two', ['Outer ring', 'Stamp border', 'Shield border', 'Arch border'].filter((name) => frameNames.includes(name)).length <= 1, frameNames.filter((name) => /ring|border/i.test(name)).join(','));

// Read on even rungs: an odd rung mirrors the whole scene, which moves the light by
// itself and would hide a branch that never picks a side of its own.
const evenRungs = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22];
// 'topographic ridge lines' is what actually reaches the terrain branch — a dune or
// cabin prompt is claimed by a story composer first, which draws its own fixed sky.
const terrain = evenRungs.map((rung) => atRung('topographic ridge lines', rung));
const poster = evenRungs.map((rung) => atRung('minimalist concert poster', rung));
const shapeAt = (docs, name) => docs.map((doc) => {
  const shape = doc.shapes.find((entry) => entry.name === name);
  return shape ? centroid(shape) : null;
}).filter((point) => point !== null);

const lightSides = new Set(shapeAt(terrain, 'Sun').map((point) => Math.round(point.x)));
check('a landscape moves its light from side to side', lightSides.size >= 2, [...lightSides].join(' '));
const lightHeights = new Set(shapeAt(terrain, 'Sun').map((point) => Math.round(point.y)));
check('a landscape raises or lowers its light', lightHeights.size >= 2, [...lightHeights].join(' '));
const horizons = new Set(terrain.map((doc) => {
  const sky = doc.shapes.find((shape) => shape.name === 'Sky');
  return sky ? Math.round(centroid(sky).box.y + centroid(sky).box.height) : null;
}).filter((value) => value !== null));
check('a landscape lifts or drops its horizon', horizons.size >= 2, [...horizons].join(' '));
// A ridge path carries its horizon inside its own coordinates, so hashing the
// drawing whole still moves when only the sky height did. Reading the crest anchors
// relative to the lowest point of the same ridge keeps the profile alone, which is
// the pick that shifts a range along its own length.
const ridgeAnchors = (d) => {
  const ys = [];
  for (const pair of d.match(/-?\d+(?:\.\d+)? -?\d+(?:\.\d+)?/g) ?? []) {
    const y = Number(pair.split(' ')[1]);
    if (!ys.length || Math.abs(ys[ys.length - 1] - y) > 1e-9) ys.push(y);
  }
  return ys;
};
const ridges = new Set(
  terrain
    .map((doc) => {
      const ridge = doc.shapes.find((shape) => (shape.name ?? '') === 'Ridge 1');
      // Thirteen anchors are the crest itself; what follows drops to the page floor.
      const ys = ridge ? ridgeAnchors(ridge.d).slice(0, 13) : [];
      if (ys.length < 13) return null;
      const low = Math.min(...ys);
      return createHash('sha1').update(ys.map((y) => Math.round((y - low) * 10) / 10).join(',')).digest('hex').slice(0, 8);
    })
    .filter(Boolean),
);
check('a landscape reads the range from a different point', ridges.size >= 2, `${ridges.size} profiles`);

// 'minimalist concert poster' is the editorial poster; the bauhaus wording used in
// the render sweep above diverts to the geometric branch, which has no arch.
const arches = new Set(poster.map((doc) => {
  const arch = doc.shapes.find((shape) => shape.name === 'Arch');
  return arch ? Math.round(centroid(arch).box.width) : null;
}).filter((value) => value !== null));
check('a poster sizes its arch differently per rung', arches.size >= 2, [...arches].join(' '));
const posterSuns = new Set(shapeAt(poster, 'Sun').map((point) => Math.round(point.x)));
check('a poster sits its sun off the centre line sometimes', posterSuns.size >= 2, [...posterSuns].join(' '));
// The editorial poster names its artwork "Subject · hero" and the story composers
// "Hero — …"; both are the movable subject. Where the group meets the page floor is
// the one poster number the slide cannot move, because the scale pivots on it. Two
// composer picks set it — how high the artwork sits, and how large — and each offers
// three options, so a ladder that really indexes both shows more floors than either
// one alone could produce.
const heroish = (shape) => /^Hero\b/.test(shape.name ?? '') || /· hero$/.test(shape.name ?? '');
const posterFloor = poster.map((doc) => {
  const group = doc.shapes.filter(heroish).map((shape) => engine.pathBounds(shape.d));
  return group.length ? Math.round(Math.max(...group.map((box) => box.y + box.height))) : null;
}).filter((value) => value !== null);
check('a poster plants its artwork at heights two picks made', new Set(posterFloor).size >= 4, posterFloor.join(' '));

const rings = new Set();
for (const rung of evenRungs) {
  rings.add(atRung('minimal mountain line icon', rung).shapes.some((shape) => shape.name === 'Inner ring') ? 'double' : 'single');
}
check('a mark dresses its ring differently per rung', rings.size === 2, [...rings].join(','));

const tileCounts = new Set();
const tilePalettes = new Set();
for (const rung of RUNGS) {
  const doc = atRung('botanical seamless pattern', rung);
  tileCounts.add(doc.shapes.length);
  tilePalettes.add(doc.metadata.palette);
}
check('a repeat changes its pitch between rungs', tileCounts.size >= 2, [...tileCounts].join(','));
check('a repeat re-assigns which colour plays which role', tilePalettes.size >= 2, tilePalettes.size);

const BRAND = ['#1d2a24', '#f4efe3', '#d9773f', '#5e8f73', '#e8c26a'];
const brandDoc = atRung('botanical seamless pattern', 1, { palette: BRAND });
const brandBase = atRung('botanical seamless pattern', 0, { palette: BRAND });
check('a brand palette still rotates across rungs', paints(brandDoc) !== paints(brandBase) && brandDoc.shapes.length > 0, `${brandBase.metadata.palette} -> ${new Set(brandDoc.shapes.map((shape) => shape.fill).filter(Boolean).slice(0, 4)).size} roles`);
check('the brand palette stays pinned to the supplied colours', brandDoc.metadata['palette-pinned'] === '1' && new Set(brandDoc.shapes.flatMap((shape) => [shape.fill, shape.stroke]).filter((value) => value && value !== 'none')).size <= 12, String(new Set(brandDoc.shapes.flatMap((shape) => [shape.fill, shape.stroke]).filter(Boolean)).size));

/* ------------------------------------------------------------ exports carry it */

const directed = draw(LADDER_PROMPTS[1][0], 1);
const svg = engine.toSvg(directed);
check('the SVG records the art direction', svg.includes(`art-direction: ${directed.metadata['art-direction']}`), svg.match(/<dc:description>[^<]*/)?.[0] ?? 'no entries');
const eps = engine.toEps(directed);
// The EPS body is ASCII by declaration, so a name with an em dash or an accent
// arrives folded, not verbatim. What must survive is the name, not the byte.
const epsSafe = (name) =>
  (name ?? 'path')
    .normalize('NFD')
    .replace(/[\u0300-\u036F]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim() || 'path';
check(
  'the EPS keeps the directed layer list',
  (directed.shapes ?? []).every((shape) => eps.includes(`% ${epsSafe(shape.name)}`)) && !eps.includes('NaN'),
);

/* ------------------------------------------------------------------ wiring */

const [pipeline, options] = await Promise.all([
  readFile(new URL('../../src/engine/vectorPipeline.ts', import.meta.url), 'utf8'),
  readFile(new URL('../../src/engine/promptVector.ts', import.meta.url), 'utf8'),
]);
const docs = await readFile(new URL('../../docs/vector-pipeline.md', import.meta.url), 'utf8');

check('the composer exposes the ladder', /variant\?:\s*number;/.test(options), 'PromptVectorOptions.variant');
check('the pipeline walks the ladder', /[\r\n]\s*variant,[\r\n]/.test(pipeline) && /compose\(index\)/.test(pipeline));
check('a duplicate candidate is re-rolled, not counted', /drawn\.has\(signature\)/.test(pipeline) && /compose\(index \+ candidateCount\)/.test(pipeline));
check('the re-roll cannot loop forever', !/while\s*\(drawn\.has/.test(pipeline));
check('candidate identity is measured from geometry and paint', /candidateSignature/.test(pipeline) && /shape\.fill \?\? ''/.test(pipeline));
// The fallback landscape plates are only reachable through prompt routes the
// semantic composers claim first, so a pick pinned there cannot be watched in
// pixels. Every pick in the file is checked to read the rung instead.
const pickCalls = (options.match(/layoutPick\([^)]*\)/g) ?? []).filter((call) => !call.includes('salt: number'));
check('no layout pick is left pinned to the prompt', pickCalls.every((call) => /, variant\)$/.test(call)), pickCalls.filter((call) => !/, variant\)$/.test(call)).join(' | ') || `${pickCalls.length} picks all read the rung`);
check('the ladder reaches every layout branch, not just the badge', pickCalls.length >= 18, `${pickCalls.length} picks`);
check('the accent order rides the ladder', /const turn = variant % tail\.length/.test(options));
check('the ladder is a pure function of the seed', /hash\(`\$\{seed >>> 0\}:\$\{salt\}:\$\{variant\}`\)/.test(options));
check('the variation count still comes from the memory profile', /candidateCount = clamp\(\(options\.maxPasses \?\? 2\) \+ 2, 2, 6\)/.test(pipeline));
check('the docs carry a variation section that names the ladder', /^## \d+\. Variation$/m.test(docs) && /the variant is a rung, not a dice roll/.test(docs) && /re-rolls a candidate/.test(docs), 'docs/vector-pipeline.md');
check('the docs describe what makes two candidates different', /geometry and paints turn out identical/.test(docs) && /pure function/.test(docs), 'docs/vector-pipeline.md');
check('the pipeline documents the artwork it delivers', /the document records the moves as `art-direction` metadata/.test(docs) && /<dc:description>/.test(docs), 'docs/vector-pipeline.md');

await rm(dir, { recursive: true, force: true });

console.log(`\n${failures.length ? '✗' : '✓'} variation ladder passed (${total})`);
if (failures.length) process.exitCode = 1;
