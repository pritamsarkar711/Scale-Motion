#!/usr/bin/env node
/**
 * Icon-family checks.
 *
 * A family is sold as a set, so the things that matter are the things a single
 * artwork never has to prove: that every glyph in the library is drawn on the
 * same grid with the same weight, that none of them leaves its cell, that a
 * hundred of them still fit the export budget, and that a re-roll actually
 * changes which icons the seller gets. The old path could not supply that —
 * `silhouette()` marks are multi-part illustrations, and a hundred of them is
 * a thousand layers against a 260-path ceiling — so the family draws from its
 * own monoline library instead, and this suite is what keeps that library
 * honest.
 *
 *   node scripts/qa/iconset.mjs
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import process from 'node:process';
import { build } from 'esbuild';
import sharp from 'sharp';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const failures = [];
const check = (name, condition, detail = '') => {
  if (condition) return true;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
  return false;
};
const note = (line) => console.log(`  · ${line}`);

const dir = await mkdtemp(join(tmpdir(), 'sm-iconset-'));
const outfile = join(dir, 'engine.mjs');
try {
  await build({
    stdin: {
      contents: `
        export * from './src/engine/promptVector';
        export { toSvg } from './src/engine/vector';
        export { measurePathComplexity, validationTargetsFor } from './src/engine/vectorPipeline';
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
  const {
    generatePromptVector,
    iconSheetPrompt,
    ICON_FAMILY_OPTIONS,
    ICON_GLYPHS,
    makeIconPen,
    toSvg,
    measurePathComplexity,
    validationTargetsFor,
    pathBounds,
  } = engine;
  const read = (file) => readFile(join(ROOT, file), 'utf8');

  /* ----------------------------------------------------------------- library */
  // A family of 12 has to come from one subject pool to look themed, so every
  // pool needs enough glyphs to fill the smallest sheet on its own.
  const pools = {};
  for (const glyph of ICON_GLYPHS) pools[glyph.pool] = (pools[glyph.pool] || 0) + 1;
  const thin = Object.entries(pools).filter(([, count]) => count < 12);
  check('every subject pool can fill a 12-icon sheet', thin.length === 0, thin.map(([key, count]) => `${key}=${count}`).join(' '));
  check('the library is large enough for the promised sheet', ICON_GLYPHS.length >= 150, `${ICON_GLYPHS.length} glyphs`);
  const names = ICON_GLYPHS.map((glyph) => glyph.name);
  check('no glyph name is used twice', new Set(names).size === names.length, names.filter((name, index) => names.indexOf(name) !== index).join(' '));

  // `disc()` has an absolute floor for hairline dots, so the box is measured at
  // sheet scale; at half=1 every speck would be reported as a 0.6-radius balloon.
  const PROBE_HALF = 100;
  let worstReach = 0;
  let silent = 0;
  let cramped = 0;
  let strokeless = 0;
  for (const glyph of ICON_GLYPHS) {
    const painted = glyph.draw(makeIconPen(0, 0, PROBE_HALF));
    const parts = Object.keys(painted).filter((key) => painted[key]);
    if (!parts.length) {
      silent++;
      continue;
    }
    // A filled blob with no outline is the one thing a line family cannot ship:
    // it carries no stroke weight, so the sheet stops reading as one hand.
    if (!painted.o) strokeless++;
    let reach = 0;
    let span = 0;
    for (const key of parts) {
      const box = pathBounds(painted[key]);
      reach = Math.max(reach, Math.abs(box.x), Math.abs(box.x + box.width), Math.abs(box.y), Math.abs(box.y + box.height));
      span = Math.max(span, (box.width + box.height) / PROBE_HALF);
    }
    reach /= PROBE_HALF;
    // Stroke weight is not part of the box, so a hair of overshoot is allowed.
    if (reach > 1.04) worstReach = Math.max(worstReach, reach);
    if (span < 0.4) cramped++;
  }
  check('every glyph paints something', silent === 0, `${silent} silent glyphs`);
  check('every glyph carries line work', strokeless === 0, `${strokeless} glyphs drawn only as a fill`);
  check('every glyph fills its cell without crowding it', cramped === 0, `${cramped} glyphs smaller than 0.4 of the box`);
  check('no glyph paints outside its optical box', worstReach === 0, `worst reach ${worstReach.toFixed(3)}`);

  /* ---------------------------------------------------------------- routing */
  const FAMILY_PROMPTS = [
    'minimal line icon family, 12 icons',
    'weather icon set of 24, forecast glyphs',
    'app UI icon pack, 50 icons for a dashboard',
    'food and kitchen icons, icon family of 100',
  ];
  for (const prompt of FAMILY_PROMPTS) check('an icon sheet is recognised', iconSheetPrompt(prompt));
  for (const prompt of ['hand drawn logo mark for a coffee shop', 'seamless floral pattern with wildflowers', 'watercolour landscape poster']) {
    check('a single artwork is not treated as a family', !iconSheetPrompt(prompt), prompt);
  }

  const run = (prompt, options = {}) =>
    generatePromptVector({ prompt, width: 1024, height: 1024, colors: 12, detail: 1.2, seed: 7, background: true, ...options });

  const legacy = run('weather icons icon set');
  check('a sheet with no size keeps the single-artwork composer', legacy.metadata?.['icon-family'] === undefined, String(legacy.metadata?.['icon-family']));
  check('the legacy sheet is still an icon set', legacy.metadata?.style === 'icon set', String(legacy.metadata?.style));

  const snapped = run('icon set of 30 glyphs');
  check('a number between the rungs snaps to the nearest one', snapped.metadata?.['icon-family'] === '24', String(snapped.metadata?.['icon-family']));
  const overridden = run('12 icons', { iconCount: 50 });
  check('the control beats the prompt', overridden.metadata?.['icon-family'] === '50', String(overridden.metadata?.['icon-family']));

  /* ------------------------------------------------------- grid and packing */
  const SIZES = ICON_FAMILY_OPTIONS.map((option) => Number(option.value)).filter((value) => value > 0);
  check('the control offers the promised family sizes', SIZES.join(',') === '12,24,50,100', SIZES.join(','));

  /** Ink layers are the glyphs themselves; plates, frames and keylines are not. */
  const isFurniture = (name) => / (plate|frame|accent)$/.test(name) || name === 'Icon grid' || name === 'Background';
  const baseName = (name) => name.replace(/ accent$/, '');

  function cluster(values, tolerance) {
    const sorted = [...values].sort((a, b) => a - b);
    const groups = [];
    for (const value of sorted) {
      const last = groups[groups.length - 1];
      if (last && Math.abs(value - last.sum / last.count) < tolerance) {
        last.sum += value;
        last.count += 1;
      } else {
        groups.push({ sum: value, count: 1 });
      }
    }
    return groups.map((group) => group.sum / group.count);
  }

  function evenSpacing(positions) {
    if (positions.length < 2) return 0;
    const gaps = positions.slice(1).map((value, index) => value - positions[index]);
    return Math.max(...gaps) - Math.min(...gaps);
  }

  for (const size of SIZES) {
    const doc = run(`icon family of ${size} glyphs`);
    const label = `${size}-icon sheet`;
    const [columns, rows] = String(doc.metadata?.['icon-grid'] || 'x').split('x').map(Number);
    check(`${label}: the grid divides the family`, columns * rows === size, `${columns}x${rows} for ${size}`);
    check(`${label}: the sheet is titled by its family`, doc.title === `Icon family of ${size}`, doc.title);

    const glyphs = doc.shapes.filter((shape) => shape.name && !isFurniture(shape.name));
    check(`${label}: one ink layer per icon`, new Set(glyphs.map((shape) => baseName(shape.name))).size === size, `${new Set(glyphs.map((shape) => baseName(shape.name))).size} named glyphs`);
    const ink = glyphs.filter((shape) => shape.stroke);
    check(`${label}: every glyph carries ink`, ink.length >= size, `${ink.length} stroked layers`);

    // The lattice is taken from the sheet's own furniture — the keyline path
    // for a dense sheet, the plates for a plated one — because a glyph's
    // bounding box centre drifts with its shape and would excuse a real offset.
    const rects = [];
    const keyline = doc.shapes.find((shape) => shape.name === 'Icon grid');
    if (keyline) {
      for (const match of keyline.d.matchAll(/M(-?[\d.]+) (-?[\d.]+)h([\d.]+)v([\d.]+)h(-?[\d.]+)Z/g)) {
        rects.push({ x: Number(match[1]), y: Number(match[2]), width: Number(match[3]), height: Number(match[4]) });
      }
    } else {
      for (const shape of doc.shapes.filter((entry) => / plate$/.test(entry.name || ''))) {
        rects.push(pathBounds(shape.d));
      }
    }
    check(`${label}: the sheet draws one cell per icon`, rects.length === size, `${rects.length} cells`);
    const cellWidth = rects.length > 1 ? Math.max(...rects.map((rect) => rect.width)) : 0;
    const latticeX = cluster(rects.map((rect) => rect.x + rect.width / 2), cellWidth / 2);
    const latticeY = cluster(rects.map((rect) => rect.y + rect.height / 2), cellWidth / 2);
    check(`${label}: the cells form ${columns} columns`, latticeX.length === columns, `${latticeX.length} column centres`);
    check(`${label}: the cells form ${rows} rows`, latticeY.length === rows, `${latticeY.length} row centres`);
    const pitch = Math.max(evenSpacing(latticeX), evenSpacing(latticeY));
    check(`${label}: the lattice is evenly spaced`, pitch <= 0.6, `spacing varies by ${pitch.toFixed(2)}px`);
    const cell = Math.min(cellWidth, rects.length ? Math.max(...rects.map((rect) => rect.height)) : 0);

    let offCentre = 0;
    let bled = 0;
    let worstBleed = 0;
    const occupants = new Map();
    for (const shape of glyphs) {
      const box = pathBounds(shape.d);
      const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      let nearest = rects[0];
      let bestDistance = Infinity;
      for (const rect of rects) {
        const distance = Math.hypot(rect.x + rect.width / 2 - centre.x, rect.y + rect.height / 2 - centre.y);
        if (distance < bestDistance) {
          bestDistance = distance;
          nearest = rect;
        }
      }
      if (bestDistance > cell * 0.18) offCentre++;
      const key = `${Math.round(nearest.x)},${Math.round(nearest.y)}`;
      occupants.set(key, (occupants.get(key) || 0) + 1);
      const pad = (shape.strokeWidth || 0) / 2;
      const overshoot = Math.max(
        nearest.x - (box.x - pad),
        box.x + box.width + pad - (nearest.x + nearest.width),
        nearest.y - (box.y - pad),
        box.y + box.height + pad - (nearest.y + nearest.height),
      );
      if (overshoot > 0) {
        bled++;
        worstBleed = Math.max(worstBleed, overshoot);
      }
    }
    check(`${label}: every glyph is centred in a cell`, offCentre === 0, `${offCentre} glyphs sit off their cell centre`);
    check(`${label}: no glyph overruns the cell it was given`, bled === 0, `${bled} overhangs, worst ${worstBleed.toFixed(1)}px`);
    check(`${label}: one glyph per cell`, occupants.size === size && [...occupants.values()].every((count) => count >= 1 && count <= 2), `${occupants.size} occupied cells`);

    const grid = doc.shapes.filter((shape) => shape.name === 'Icon grid');
    if (size <= 24) {
      const plates = doc.shapes.filter((shape) => / plate$/.test(shape.name || ''));
      const frames = doc.shapes.filter((shape) => / frame$/.test(shape.name || ''));
      check(`${label}: each icon gets its own plate and frame`, plates.length === size && frames.length === size, `${plates.length} plates, ${frames.length} frames`);
    } else {
      check(`${label}: a dense sheet merges the keyline into one layer`, grid.length === 1, `${grid.length} grid layers`);
      check(`${label}: the merged keyline stays inside the node ceiling`, measurePathComplexity(doc).largestShapeNodes <= 600, String(measurePathComplexity(doc).largestShapeNodes));
    }

    const strokes = new Set(ink.map((shape) => shape.stroke));
    const weights = new Set(ink.map((shape) => Number(shape.strokeWidth).toFixed(2)));
    check(`${label}: one ink colour across the family`, strokes.size === 1, [...strokes].join(' '));
    check(`${label}: one stroke weight across the family`, weights.size === 1, [...weights].join(' '));
    const accents = glyphs.filter((shape) => shape.fill);
    const accentColours = new Set(accents.map((shape) => shape.fill));
    check(`${label}: accents share one tint`, accentColours.size <= 2, [...accentColours].join(' '));
  }

  /* ------------------------------------------------------------- on theme */
  // A buyer searching for fitness icons must not get a bell and an envelope
  // because the ui pool happens to be listed first in the library.
  const poolOf = new Map(ICON_GLYPHS.map((glyph) => [glyph.name, glyph.pool]));
  const glyphOrder = (doc) => doc.shapes.filter((shape) => shape.name && !isFurniture(shape.name)).map((shape) => baseName(shape.name));
  for (const key of ['fitness', 'science', 'home', 'animal']) {
    const drawn = glyphOrder(run(`${key} icon family of 12`));
    check(`${key}: a themed sheet stays inside its own pool`, drawn.every((name) => poolOf.get(name) === key), drawn.filter((name) => poolOf.get(name) !== key).map((name) => `${name}=${poolOf.get(name)}`).join(' '));
  }
  const themedRolls = ['fitness', 'science', 'home', 'animal'].map((key) => {
    const first = glyphOrder(run(`${key} icon family of 12`, { variant: 0 }));
    const second = glyphOrder(run(`${key} icon family of 12`, { variant: 1 }));
    return { key, first, second };
  });
  for (const roll of themedRolls) {
    check(`${roll.key}: a themed re-roll keeps the same family`, [...roll.first].sort().join() === [...roll.second].sort().join(), `${roll.first.join(' ')} vs ${roll.second.join(' ')}`);
    check(`${roll.key}: a themed re-roll still rearranges the sheet`, roll.first.join() !== roll.second.join(), roll.first.join());
  }

  /* --------------------------------------------------------- budget ceiling */
  for (const size of SIZES) {
    const doc = run(`icon family of ${size} glyphs`);
    const targets = validationTargetsFor(12);
    const metrics = measurePathComplexity(doc);
    const label = `${size}-icon budget`;
    check(`${label}: paths inside the ceiling`, doc.shapes.length <= targets.maxPaths, `${doc.shapes.length}/${targets.maxPaths}`);
    check(`${label}: contours inside the ceiling`, metrics.subpaths <= targets.maxSubpaths, `${metrics.subpaths}/${targets.maxSubpaths}`);
    check(`${label}: nodes inside the ceiling`, metrics.nodes <= targets.maxNodes, `${metrics.nodes}/${targets.maxNodes}`);
    check(`${label}: no path is a wall of anchors`, metrics.largestShapeNodes <= targets.maxNodesPerPath, `${metrics.largestShapeNodes}/${targets.maxNodesPerPath}`);
    // The engine fails a document whose specks outnumber this allowance, which
    // is exactly what a dense sheet of tiny glyphs is at risk of.
    check(`${label}: specks stay under the failure threshold`, metrics.tinyShapes <= Math.max(2, doc.shapes.length * 0.12), `${metrics.tinyShapes} tiny of ${doc.shapes.length}`);
  }

  /* ------------------------------------------------------------- raster ink */
  for (const size of [12, 100]) {
    // Rasterised without the page colour: a background rect is opaque, which
    // would report every cell as full ink even in a sheet whose glyphs vanished.
    const doc = run(`icon family of ${size} glyphs`, { background: false });
    const raster = await sharp(Buffer.from(toSvg(doc))).resize(1024, 1024).ensureAlpha().raw().toBuffer();
    // Only solid ink counts: a plate (14% alpha) or a keyline (26%) would make
    // every cell look drawn even in a sheet whose glyphs had vanished.
    const SOLID = 180;
    const cells = [];
    const keyline = doc.shapes.find((shape) => shape.name === 'Icon grid');
    if (keyline) {
      for (const match of keyline.d.matchAll(/M(-?[\d.]+) (-?[\d.]+)h([\d.]+)v([\d.]+)h(-?[\d.]+)Z/g)) {
        cells.push({ x: Number(match[1]), y: Number(match[2]), width: Number(match[3]), height: Number(match[4]) });
      }
    } else {
      for (const shape of doc.shapes.filter((entry) => / plate$/.test(entry.name || ''))) cells.push(pathBounds(shape.d));
    }
    let emptyCells = 0;
    let lightest = 1;
    let solidInk = 0;
    for (const rect of cells) {
      const from = { x: Math.max(0, Math.round(rect.x)), y: Math.max(0, Math.round(rect.y)) };
      const to = { x: Math.min(1024, Math.ceil(rect.x + rect.width)), y: Math.min(1024, Math.ceil(rect.y + rect.height)) };
      let ink = 0;
      for (let y = from.y; y < to.y; y++) {
        for (let x = from.x; x < to.x; x++) {
          if (raster[(y * 1024 + x) * 4 + 3] >= SOLID) ink++;
        }
      }
      solidInk += ink;
      const fraction = ink / Math.max(1, (to.x - from.x) * (to.y - from.y));
      lightest = Math.min(lightest, fraction);
      if (fraction < 0.004) emptyCells++;
    }
    // Guards the threshold itself: if SOLID were set above the heaviest stroke
    // the loop would report an empty sheet and the check below would agree.
    const coverage = solidInk / (1024 * 1024);
    check(`${size}-icon sheet: the sheet carries measurable ink`, coverage > 0.0008, `${(coverage * 100).toFixed(3)}% solid coverage`);
    check(`${size}-icon sheet: every cell holds drawn ink`, emptyCells === 0, `${emptyCells} cells with no solid ink`);
    note(`${size}-icon sheet: lightest cell ${(lightest * 100).toFixed(2)}% solid ink, ${(coverage * 100).toFixed(2)}% across the sheet`);
  }

  /* ------------------------------------------------------- reroll variety */
  const first = run('icon family of 24 glyphs', { variant: 0 });
  const same = run('icon family of 24 glyphs', { variant: 0 });
  check('the same seed and variant repeat exactly', JSON.stringify(first.shapes.map((shape) => shape.d)) === JSON.stringify(same.shapes.map((shape) => shape.d)));
  const families = [];
  for (let variant = 0; variant < 6; variant++) {
    const doc = run('icon family of 24 glyphs', { variant });
    families.push(new Set(doc.shapes.filter((shape) => shape.name && !isFurniture(shape.name)).map((shape) => baseName(shape.name))));
    check(`variant ${variant} keeps the same grid`, doc.metadata?.['icon-grid'] === first.metadata?.['icon-grid'], String(doc.metadata?.['icon-grid']));
  }
  let identicalPairs = 0;
  for (let a = 0; a < families.length; a++) {
    for (let b = a + 1; b < families.length; b++) {
      if ([...families[a]].every((name) => families[b].has(name))) identicalPairs++;
    }
  }
  check('each alternate offers a different family', identicalPairs === 0, `${identicalPairs} duplicate pairs of 24`);
  const union = new Set(families.flatMap((family) => [...family]));
  check('the six alternates cover more of the library than one does', union.size > families[0].size, `${union.size} distinct glyphs across 6 sheets`);

  /* --------------------------------------------------------------- plumbing */
  const [pageSource, pipelineSource, engineSource, optionsSource] = await Promise.all([
    read('src/pages/tools/VectorGenerator.tsx'),
    read('src/engine/vectorPipeline.ts'),
    read('src/engine/promptVector.ts'),
    read('src/engine/vectorOptions.ts'),
  ]);
  check('the page asks the engine which prompts are families', pageSource.includes('iconSheetPrompt(prompt)'));
  check('the Family size control appears only for a family', pageSource.includes('{iconFamily && (') && pageSource.includes('label="Family size"'));
  check('the control list comes from the engine', pageSource.includes('ICON_FAMILY_OPTIONS') && pageSource.includes("from '../../engine/vectorOptions'"));
  // One table, two readers. The option module owns the list, the page renders it
  // and the engine re-exports it, so a family size cannot exist in one half only.
  check('the option module owns the family sizes', /export const ICON_FAMILY_OPTIONS/.test(optionsSource));
  check('the engine re-exports the same table', /export\s*\{[\s\S]{0,200}ICON_FAMILY_OPTIONS[\s\S]{0,200}\}\s*from\s*'\.\/vectorOptions'/.test(engineSource) && !/const ICON_FAMILY_OPTIONS/.test(engineSource));
  // The composer is ~935 kB. A static import would put it back between clicking
  // the sidebar and seeing the first control.
  check('the page defers the composer', !/^import\s*\{[^}]*runVectorPipeline[^}]*\}\s*from/m.test(pageSource) && pageSource.includes("import('../../engine/vectorPipeline')"));
  check('the page forwards the family size', pageSource.includes('iconCount: iconCount || undefined'));
  check('the family size survives a reload', pageSource.includes('saved.iconCount') && pageSource.includes('iconCount, paletteId'));
  check('the pipeline forwards the family size', pipelineSource.includes('iconCount: options.iconCount'));
  check('the pipeline declares the option', /iconCount\?: number;/.test(pipelineSource));

  console.log(`\n${failures.length ? '✗' : '✓'} icon-family checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
  if (failures.length) console.log('Failed checks:', failures.join(' | '));
  if (failures.length) process.exitCode = 1;
} catch (error) {
  console.error('✗ icon-family checks crashed:', error instanceof Error ? `${error.message}\n${error.stack}` : error);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
