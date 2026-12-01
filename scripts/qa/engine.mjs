#!/usr/bin/env node
/**
 * Engine behaviour tests.
 *
 * The pure generators are bundled with esbuild and exercised in Node: vector
 * writers, artwork determinism, aspect maths and metadata normalisation.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';

const ROOT = new URL('../../', import.meta.url).pathname;
const dir = await mkdtemp(join(tmpdir(), 'sm-qa-'));
const outfile = join(dir, 'engine.mjs');

const failures = [];
const check = (name, condition, detail = '') => {
  if (condition) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
    failures.push(name);
  }
};

try {
  await build({
    stdin: {
      contents: `
        export { generateVectorArt, VECTOR_DESIGNS, THEMES } from './src/engine/vectorArt';
        export { toSvg, toEps, toPdf, parsePath } from './src/engine/vector';
        export { ASPECT_OPTIONS, VIDEO_RESOLUTIONS, dimensionsFor, MOTION_PRESETS } from './src/engine/motion';
        export { cleanKeywords, metadataCsv, inspectMetadata, generateLocalMetadata, STOCK_CATEGORIES } from './src/engine/metadata';
        export { freshDesignSeed, claimDesign, designAccountKey } from './src/lib/unique';
        export { designRecipe, designSignature } from './src/lib/composition';
        export { paletteById, mulberry32 } from './src/lib/random';
        export {
          CONCEPT_MODELS,
          selectConceptModel,
          measurePathComplexity,
          collectColours,
          paletteMatch,
          validationTargetsFor,
        } from './src/engine/vectorPipeline';
        export {
          MEMORY_PROFILES,
          parallelLimit,
          profileFor,
          runBatchPool,
          traceEdgeFor,
        } from './src/engine/performance';
        export { optimiseShapes as mergeTracedShapes, smoothContour, closeMask, seedPalette, curvePath } from './src/engine/vectorize';
        export { separateShapeElements, separateDocElements, splitSubpaths } from './src/engine/vectorGeometry';
        export { zipBlobs } from './src/lib/zip';
        export { unzipSync } from 'fflate';
      `,
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'node20',
    outfile,
    logLevel: 'silent',
  });

  const engine = await import(outfile);

  /* ------------------------------------------------------------ vector maths */
  const hexPair = /^#[0-9a-f]{6}$/i;
  for (const design of engine.VECTOR_DESIGNS) {
    const doc = engine.generateVectorArt({ design: design.id, themeId: 'festive', seed: 12345, width: 2000, height: 2000 });
    check(`${design.id}: shapes produced`, doc.shapes.length >= 6, `${doc.shapes.length}`);
    check(`${design.id}: fills are valid`, doc.shapes.every((shape) => !shape.fill || shape.fill === 'none' || hexPair.test(shape.fill)));
    check(`${design.id}: paths are usable`, doc.shapes.every((shape) => shape.d.startsWith('M')));
  }

  const a = engine.generateVectorArt({ design: 'mandala', themeId: 'festive', seed: 42, width: 1200, height: 1200 });
  const b = engine.generateVectorArt({ design: 'mandala', themeId: 'festive', seed: 42, width: 1200, height: 1200 });
  const c = engine.generateVectorArt({ design: 'mandala', themeId: 'festive', seed: 43, width: 1200, height: 1200 });
  check('seeded artwork is deterministic', engine.toSvg(a) === engine.toSvg(b));
  check('new seed changes artwork', engine.toSvg(a) !== engine.toSvg(c));

  const svg = engine.toSvg(a);
  check('SVG has a viewBox', svg.includes('viewBox="0 0 1200 1200"'));
  check('SVG has no embedded bitmap', !/<image|xlink:href="data:image/.test(svg));
  const eps = engine.toEps(a);
  check('EPS header', eps.startsWith('%!PS-Adobe-3.0 EPSF-3.0'));
  check('EPS trailer', eps.trimEnd().endsWith('%%EOF'));
  check('EPS bounding box', /%%BoundingBox: 0 0 1200 1200/.test(eps));
  const pdf = engine.toPdf(a);
  const head = String.fromCharCode(...pdf.slice(0, 5));
  check('AI/PDF header', head === '%PDF-');
  const stroked = String.fromCharCode(
    ...engine.toPdf({
      width: 10,
      height: 10,
      shapes: [{ d: 'M1 1 L9 9', fill: '#111111', stroke: '#222222', strokeWidth: 1 }],
    }),
  );
  check('PDF keeps fill and stroke geometry', stroked.includes('1 9 m 9 1 l f') && stroked.includes('1 9 m 9 1 l S'));

  const parsed = engine.parsePath('M0 0 L10 10 C 1 2 3 4 5 6 Z');
  check('path parser understands commands', parsed.length === 4 && parsed[0].op === 'M' && parsed[3].op === 'Z');

  /* --------------------------------------------------------- vector pipeline */
  check('concept registry has licensed models', engine.CONCEPT_MODELS.length >= 5 && engine.CONCEPT_MODELS.every((model) => model.license.length > 2 && model.tags.length >= 3));
  const vintage = engine.selectConceptModel('A vintage coffee roastery emblem, roasted-bean brown, engraved', 'auto');
  check('roastery prompt selects OpenJourney', vintage.model.id === 'openjourney-v4', vintage.model.id);
  const line = engine.selectConceptModel('Minimal line-art mountain and sun, sage green, flat icon', 'auto');
  check('line-art prompt selects FLUX', line.model.id === 'flux-schnell', line.model.id);
  const geometric = engine.selectConceptModel('A bold geometric fox head logo, flat vector triangles', 'auto');
  check('geometric logo selects SDXL', geometric.model.id === 'sdxl-graphic', geometric.model.id);
  const toy = engine.selectConceptModel('A 3d clay toy robot diorama, isometric, glossy', 'auto');
  check('3d prompt selects Playground', toy.model.id === 'playground-v2-5', toy.model.id);
  const studio = engine.selectConceptModel('A photorealistic product photo in a studio, cinematic lighting', 'auto');
  check('photo prompt selects Realistic Vision', studio.model.id === 'realistic-vision-v6', studio.model.id);
  const pattern = engine.selectConceptModel('A seamless eucalyptus botanical pattern, muted sage', 'auto');
  check('pattern prompt selects SDXL', pattern.model.id === 'sdxl-graphic', pattern.model.id);
  check('model selection is deterministic', engine.selectConceptModel('vintage coffee', 'auto').model.id === engine.selectConceptModel('vintage coffee', 'auto').model.id);
  check('confidence is bounded', engine.CONCEPT_MODELS.every((model) => { const result = engine.selectConceptModel(model.tags.join(' '), 'auto'); return result.confidence > 0 && result.confidence <= 1; }));

  const metrics = engine.measurePathComplexity({
    width: 100,
    height: 100,
    shapes: [
      { d: 'M0 0L10 0L10 10Z' },
      { d: 'M20 20L30 20L30 30Z M40 40L50 40L50 50Z' },
    ],
  });
  check('path complexity counts nodes', metrics.shapes === 2 && metrics.nodes === 12 && metrics.subpaths === 3, JSON.stringify(metrics));
  check('path complexity finds the largest contour', metrics.largestSubpathNodes === 4, String(metrics.largestSubpathNodes));
  check('palette match is exact for identical colours', engine.paletteMatch(['#8a5a3b', '#efe6d2'], ['#8a5a3b', '#efe6d2']) === 1);
  check('palette match rejects unrelated colours', engine.paletteMatch(['#ff0000'], ['#00ff00']) === 0);
  check('colour collection dedupes paint', engine.collectColours({ width: 10, height: 10, background: '#ffffff', shapes: [{ d: 'M0 0', fill: '#FFFFFF' }, { d: 'M1 1', stroke: '#000000' }] }).length === 2);
  const budget = engine.validationTargetsFor(12);
  check('validation budgets scale with colour count', budget.maxPaths >= 16 && budget.maxSubpaths >= 64 && budget.maxNodes >= 2400 && budget.minPaletteMatch > 0.8);

  /* -------------------------------------------------------------- performance */
  check('eco profile is the low-load profile', engine.profileFor('eco').tileSize === 128 && engine.profileFor('eco').maxParallel === 1);
  check('quality profile allows more workers', engine.profileFor('quality').maxParallel > engine.profileFor('balanced').maxParallel);
  check('parallel limit clamps eco to one job', engine.parallelLimit('eco', 8) === 1);
  check('parallel limit respects balanced two jobs', engine.parallelLimit('balanced', 8) === 2);
  check('eco caps the trace working edge', engine.traceEdgeFor(3600, 'eco') === engine.profileFor('eco').traceEdge);
  check('quality keeps a 3600 trace', engine.traceEdgeFor(3600, 'quality') === 3600);
  let active = 0;
  let peak = 0;
  const visited = [];
  await engine.runBatchPool([0, 1, 2, 3, 4, 5], async (item) => {
    active++;
    peak = Math.max(peak, active);
    visited.push(item);
    await new Promise((resolve) => setTimeout(resolve, 2));
    active--;
  }, { concurrency: 2 });
  check('batch pool never exceeds the requested workers', peak <= 2, `peak ${peak}`);
  check('batch pool processes every item once', visited.length === 6 && new Set(visited).size === 6);

  const archive = await engine.zipBlobs([
    { name: 'same.png', blob: new Blob(['first']) },
    { name: 'same.png', blob: new Blob(['second']) },
  ]);
  const unpacked = engine.unzipSync(new Uint8Array(await archive.arrayBuffer()));
  const archiveNames = Object.keys(unpacked).sort();
  check('batch ZIP has a valid signature', (await archive.slice(0, 2).text()) === 'PK');
  check('batch ZIP de-duplicates file names', archiveNames.join(',') === 'same-2.png,same.png', archiveNames.join(','));
  check('batch ZIP keeps both payloads', unpacked['same.png'].length === 5 && unpacked['same-2.png'].length === 6);

  const merged = engine.mergeTracedShapes([
    { d: 'M0 0L1 0L1 1Z', fill: '#8a5a3b', name: 'a' },
    { d: 'M2 2L3 2L3 3Z', fill: '#8a5a3b', name: 'b' },
    { d: 'M4 4L5 4L5 5Z', fill: '#8f5d3d', name: 'c' },
    { d: 'M6 6L7 6L7 7Z', fill: '#2244ff', name: 'd' },
  ], 3.5);
  check('near-identical trace fills merge into fewer layers', merged.length === 2, `${merged.length} layers`);
  check('merged layer keeps every contour', merged[0].d.split('M').length - 1 === 3, merged[0].d);

  // Stroke-only marks (snow crystals, keylines) must survive colour merging.
  // A pattern of 300 stroked tiles once exported as an empty background.
  const mergedLines = engine.mergeTracedShapes([
    { d: 'M0 0L1 1', stroke: '#172331', strokeWidth: 2, name: 'crystal a' },
    { d: 'M2 2L3 3', stroke: '#172331', strokeWidth: 2, name: 'crystal b' },
    { d: 'M4 4L5 5', stroke: '#172331', strokeWidth: 6, name: 'heavy line' },
    { d: 'M6 6L7 7Z', fill: '#172331', name: 'fill' },
  ], 3.5);
  check('stroke-only marks survive colour merging', mergedLines.length === 3, `${mergedLines.length} layers`);
  check(
    'identical strokes merge without changing line weight',
    mergedLines.filter((entry) => !entry.fill).map((entry) => entry.strokeWidth).sort().join(',') === '2,6',
  );

  /* ------------------------------------------------------- trace smoothing */
  const squareLoop = [
    { x: 0, y: 0 }, { x: 4, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 4 },
    { x: 8, y: 8 }, { x: 4, y: 8 }, { x: 0, y: 8 }, { x: 0, y: 4 },
  ];
  const smoothedLoop = engine.smoothContour(squareLoop, 2, 1.16);
  check('contour smoothing adds samples', smoothedLoop.length > squareLoop.length, `${smoothedLoop.length}`);
  check(
    'contour smoothing preserves deliberate square corners',
    smoothedLoop.some((p) => p.x === 8 && p.y === 8) && smoothedLoop.some((p) => p.x === 0 && p.y === 8),
  );
  const stairLoop = Array.from({ length: 32 }, (_, i) => ({ x: Math.floor(i / 2), y: i % 2 }));
  const stairSmoothed = engine.smoothContour(stairLoop, 2, 1.16);
  const stairJitter = stairSmoothed.reduce((sum, p, i) => {
    const next = stairSmoothed[(i + 1) % stairSmoothed.length];
    return sum + Math.abs(p.y - next.y);
  }, 0) / stairSmoothed.length;
  check('staircase contour is smoothed', stairJitter < 0.5, `${stairJitter.toFixed(3)}`);
  const gapMask = new Uint8Array([1, 0, 1, 0, 1]);
  const closedMask = engine.closeMask(gapMask, 5, 1, 1);
  check('line-gap closing bridges one-pixel breaks', Array.from(closedMask).every((value) => value === 1), Array.from(closedMask).join(''));

  /* ------------------------------------------------- element separation */
  const compound = {
    d: 'M0 0H10V10H0Z M2 2H4V4H2Z M20 20H30V30H20Z',
    fill: '#8a5a3b',
    fillRule: 'evenodd',
    name: 'Brown',
  };
  check('compound path exposes three subpaths', engine.splitSubpaths(compound.d).length === 3);
  const separated = engine.separateShapeElements(compound, 100, 100, { minAreaRatio: 0, foldSmall: false });
  check('element separation yields one shape per object', separated.length === 2, `${separated.length} elements`);
  check('element separation keeps a hole with its owner', engine.splitSubpaths(separated[0].d).length === 2, separated[0].d);
  check('element separation names the parts', separated.every((shape) => /Brown · \d/.test(shape.name || '')));
  check('a single-object layer is left untouched', engine.separateShapeElements({ d: 'M0 0H10V10H0Z', fill: '#000000' }, 100, 100).length === 1);

  const nestedStrokes = {
    d: 'M0 0H100V100H0Z M20 20V80H80V20Z',
    fill: 'none',
    stroke: '#111111',
    strokeWidth: 1,
    fillRule: 'evenodd',
    name: 'Lines',
  };
  const strokeParts = engine.separateShapeElements(nestedStrokes, 100, 100, { minAreaRatio: 0, foldSmall: false });
  check('unfilled contours separate instead of becoming a ring', strokeParts.length === 2, `${strokeParts.length} elements`);
  check('each stroked contour stays independent', strokeParts.every((shape) => engine.splitSubpaths(shape.d).length === 1), strokeParts.map((shape) => shape.d).join(' | '));
  const strokeDoc = engine.separateDocElements({ width: 100, height: 100, shapes: [nestedStrokes] }, { minAreaRatio: 0, maxExtra: 4, foldSmall: true });
  check('automatic separation includes stroke-only artwork', strokeDoc.shapes.length === 2, `${strokeDoc.shapes.length} layers`);

  const cappedDoc = {
    width: 100,
    height: 100,
    shapes: ['#111111', '#222222', '#333333'].map((fill) => ({
      d: 'M0 0H10V10H0Z M20 20H30V30H20Z M40 40H50V50H40Z',
      fill,
      fillRule: 'evenodd',
    })),
  };
  const capped = engine.separateDocElements(cappedDoc, { minAreaRatio: 0, maxPerLayer: 8, maxExtra: 2, foldSmall: false });
  check('automatic separation respects the added-layer budget', capped.shapes.length <= cappedDoc.shapes.length + 2, `${capped.shapes.length} layers`);
  const folded = engine.separateDocElements({
    width: 1000,
    height: 1000,
    shapes: [{
      d: 'M0 0H200V200H0Z M300 0H500V200H300Z M600 600H610V610H600Z',
      fill: '#8a5a3b',
      fillRule: 'evenodd',
      name: 'Brown',
    }],
  }, { minAreaRatio: 0.02, maxPerLayer: 8, maxExtra: 8, foldSmall: true });
  check('tiny islands fold into a details layer', folded.shapes.length === 3 && folded.shapes[2].name?.includes('details'), folded.shapes.map((shape) => shape.name).join(', '));

  /* ------------------------------------------------------ curve fitting */
  const circle = Array.from({ length: 64 }, (_, index) => {
    const angle = (index / 64) * Math.PI * 2;
    return { x: 100 + 80 * Math.cos(angle), y: 100 + 80 * Math.sin(angle) };
  });
  const curve = engine.curvePath(circle, 1, 0.55);
  const curveCommands = engine.parsePath(curve);
  let curveMaxError = 0;
  let cx = 0;
  let cy = 0;
  for (const command of curveCommands) {
    if (command.op === 'M' || command.op === 'L') {
      cx = command.x;
      cy = command.y;
      curveMaxError = Math.max(curveMaxError, Math.abs(Math.hypot(cx - 100, cy - 100) - 80));
    } else if (command.op === 'C') {
      for (let step = 0; step <= 12; step++) {
        const t = step / 12;
        const mt = 1 - t;
        const x = mt ** 3 * cx + 3 * mt ** 2 * t * command.x1 + 3 * mt * t ** 2 * command.x2 + t ** 3 * command.x;
        const y = mt ** 3 * cy + 3 * mt ** 2 * t * command.y1 + 3 * mt * t ** 2 * command.y2 + t ** 3 * command.y;
        curveMaxError = Math.max(curveMaxError, Math.abs(Math.hypot(x - 100, y - 100) - 80));
      }
      cx = command.x;
      cy = command.y;
    }
  }
  check('smooth contours become cubic Bezier paths', curveCommands.filter((command) => command.op === 'C').length >= 48);
  check('centripetal curve stays on the circle', curveMaxError < 0.05, `${curveMaxError.toFixed(4)} px`);
  check('curve output is finite', !/NaN|Infinity/.test(curve));

  const squareCurve = engine.curvePath(squareLoop, 1, 0.55);
  check('sharp corners remain line segments', (squareCurve.match(/L/g) || []).length >= 4, squareCurve);

  const synthetic = new Uint8ClampedArray(3100 * 4);
  const dye = (offset, count, r, g, b) => {
    for (let i = offset; i < offset + count; i++) {
      synthetic[i * 4] = r;
      synthetic[i * 4 + 1] = g;
      synthetic[i * 4 + 2] = b;
      synthetic[i * 4 + 3] = 255;
    }
  };
  dye(0, 1000, 31, 107, 82);
  dye(1000, 1000, 217, 119, 63);
  dye(2000, 1000, 53, 92, 154);
  dye(3000, 100, 11, 19, 18);
  const seededPalette = engine.seedPalette(synthetic, 4).map((entry) => entry.rgb);
  check('palette seeding keeps a rare distinct colour', seededPalette.some(([r, g, b]) => r < 40 && g < 40 && b < 40), JSON.stringify(seededPalette));
  check('palette seeding keeps the dominant colours', seededPalette.length === 4, `${seededPalette.length}`);

  /* ------------------------------------------------------------ generation */
  const seeds = Array.from({ length: 2000 }, (_, index) => engine.freshDesignSeed(`account-${index % 3}`));
  check('generation seeds are unique', new Set(seeds).size === seeds.length, `${seeds.length - new Set(seeds).size} duplicate(s)`);
  check(
    'mulberry32 keeps the high seed word',
    engine.mulberry32(42)() !== engine.mulberry32(42 + 4294967296)(),
  );
  const recipes = seeds.slice(0, 120).map((seed) => engine.designRecipe(seed, engine.paletteById('sage-ink')));
  check('composition layouts vary', new Set(recipes.map((recipe) => recipe.layout)).size >= 6, String(new Set(recipes.map((recipe) => recipe.layout)).size));
  check('composition motifs vary', new Set(recipes.map((recipe) => recipe.motif)).size >= 4, String(new Set(recipes.map((recipe) => recipe.motif)).size));
  check('composition tints vary', new Set(recipes.map((recipe) => recipe.palette.colors[3])).size >= 60, String(new Set(recipes.map((recipe) => recipe.palette.colors[3])).size));
  const claimed = Array.from({ length: 160 }, () => engine.claimDesign('qa-account', 'engine', (seed) => engine.designSignature(engine.designRecipe(seed, engine.paletteById('sage-ink')))));
  check('design claims produce fresh fingerprints', new Set(claimed.map((claim) => claim.signature)).size === claimed.length, `${claimed.length - new Set(claimed.map((claim) => claim.signature)).size} repeat(s)`);
  check('design account scope is stable', engine.designAccountKey('qa@example.test') === engine.designAccountKey('QA@example.test'));

  /* --------------------------------------------------------------- geometry */
  for (const aspect of engine.ASPECT_OPTIONS) {
    for (const resolution of engine.VIDEO_RESOLUTIONS) {
      const dims = engine.dimensionsFor(aspect.id, resolution.longEdge);
      if (dims.width % 2 !== 0 || dims.height % 2 !== 0) failures.push(`odd dimensions for ${aspect.id} ${resolution.id}`);
      if (Math.max(dims.width, dims.height) !== resolution.longEdge) failures.push(`long edge wrong for ${aspect.id} ${resolution.id}`);
      if (dims.width <= 0 || dims.height <= 0) failures.push(`empty dimensions for ${aspect.id} ${resolution.id}`);
    }
const portrait = engine.dimensionsFor('9:16', 1920);
    if (portrait.height !== 1920) failures.push('9:16 must be taller than wide');
  }
  check('aspect maths produce even dimensions', !failures.some((f) => f.startsWith('odd dimensions')));
  check('every motion preset is named', engine.MOTION_PRESETS.every((preset) => preset.name.length > 2));

  /* --------------------------------------------------------------- metadata */
  const analysis = {
    dominant: ['#8a4b2a', '#2b2118', '#e3bd93'],
    brightness: 0.42,
    saturation: 0.55,
    contrast: 0.6,
    orientation: 'landscape',
    tokens: ['diwali', 'lamp', 'festival', 'dark', 'table'],
  };
  const meta = engine.generateLocalMetadata('diwali-lamp.jpg', analysis, 'festive oil lamp on a dark wooden table');
  check('metadata title present', meta.title.length > 10);
  check('metadata category is stock-safe', engine.STOCK_CATEGORIES.includes(meta.category));
  check('exactly 50 keywords', meta.keywords.length === 50, `${meta.keywords.length}`);
  check('keywords are unique', new Set(meta.keywords).size === meta.keywords.length);
  check('keywords are lowercase', meta.keywords.every((keyword) => keyword === keyword.toLowerCase()));
  check('description is SEO copy', meta.description.length > 60 && meta.description.length < 600);
  const checks = engine.inspectMetadata(meta);
  check('quality inspection passes', checks.every((entry) => entry.ok), checks.filter((entry) => !entry.ok).map((entry) => entry.label).join(', '));
  const csv = engine.metadataCsv(meta);
  check('CSV has one row per field', csv.split('\n').length === 8);
  const cleaned = engine.cleanKeywords(['Lamp', 'lamp', '  festival ', 'a'.repeat(90), 42, 'oil lamp'], analysis.tokens);
  check('keyword cleaner trims and dedupes', cleaned.length === 50 && cleaned.every((keyword) => keyword.length <= 64));

  console.log(`\n${failures.length ? '✗' : '✓'} engine checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
  if (failures.length) process.exitCode = 1;
} catch (error) {
  console.error('✗ engine checks crashed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
