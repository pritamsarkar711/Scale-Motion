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
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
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
        export { slugName } from './src/engine/image';
        export { ASPECT_OPTIONS, VIDEO_RESOLUTIONS, dimensionsFor, MOTION_PRESETS } from './src/engine/motion';
        export { cleanKeywords, metadataCsv, inspectMetadata, generateLocalMetadata, STOCK_CATEGORIES } from './src/engine/metadata';
        export { embedImageMetadata, readImageMetadata, supportsMetadataEmbedding } from './src/lib/imageMetadata';
        export { buildPlatformOutput, recommendCategories, stockCsv, PLATFORM_BY_ID } from './src/lib/platforms';
        export { PROVIDERS, friendlyProviderError, providerModelLabel, runCompletion, testProvider } from './src/lib/providers';
        export { freshDesignSeed, claimDesign, designAccountKey, pickFreshStyle } from './src/lib/unique';
        export { BACKGROUND_STYLES } from './src/engine/backgrounds';
        export { designRecipe, designSignature } from './src/lib/composition';
        export { paletteById, mulberry32, PALETTES } from './src/lib/random';
        export {
          CONCEPT_MODELS,
          selectConceptModel,
          measurePathComplexity,
          collectColours,
          paletteMatch,
          validationTargetsFor,
          validateVectorExport,
        } from './src/engine/vectorPipeline';
        export {
          MEMORY_PROFILES,
          parallelLimit,
          profileFor,
          runBatchPool,
          traceEdgeFor,
        } from './src/engine/performance';
        export { optimiseShapes as mergeTracedShapes, groupShapesIntoLayers as groupTracedLayers, smoothContour, closeMask, seedPalette, curvePath } from './src/engine/vectorize';
        export { matchSubject } from './src/engine/subjectSpecs';
        export { separateShapeElements, separateDocElements, splitSubpaths, nameColourLayers } from './src/engine/vectorGeometry';
        export { zipBlobs } from './src/lib/zip';
        export { inspectMp4, Mp4Writer } from './src/engine/video';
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

  const engine = await import(pathToFileURL(outfile).href);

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

  // A caller that asks for no extension is building a stem it will finish itself,
  // so the helper must not leave a dot behind: that is how bundle members ended up
  // named "name..svg".
  const stem = engine.slugName('rose-pattern', '4096px', '');
  check('a stem has no dangling dot', !stem.endsWith('.'), stem);
  check('a bundle member built on the stem has one dot', !/\.\./.test(stem + '.svg'), stem + '.svg');
  check('a named export keeps its extension', /\.png$/.test(engine.slugName('rose', '2048px', 'png')), engine.slugName('rose', '2048px', 'png'));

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
  // The ceilings are set above everything the corpus measures, but they belong to
  // the brief: an export that blows past them has to fail, which is exactly what
  // the old `maxPaths = shapes + 24` override made impossible.
  check(
    'validation ceilings are fixed by the brief',
    budget.maxPaths === 260 && budget.maxSubpaths === 3120 && budget.maxNodes === 12000 && budget.maxNodesPerPath === 600 && budget.minPaletteMatch > 0.8,
    JSON.stringify(budget),
  );
  check('a larger colour brief buys a larger ceiling', engine.validationTargetsFor(24).maxPaths > budget.maxPaths);
  /** `layers` shapes of `commands` commands each, with enough area to be real artwork. */
  const budgetDoc = (layers, commands) => ({
    width: 1000,
    height: 1000,
    background: '#ffffff',
    shapes: Array.from({ length: layers }, (_, index) => {
      const x = (index % 20) * 50;
      const y = Math.floor(index / 20) * 50;
      const wiggle = Array.from({ length: Math.max(1, commands - 1) }, (_, step) => `L${x + (step % 40)} ${y + (step % 30)}`).join('');
      return { d: `M${x} ${y}${wiggle}Z`, fill: '#4a3b2a' };
    }),
  });
  const tidy = await engine.validateVectorExport(budgetDoc(12, 8), undefined, budget);
  check('a document inside the budget passes', tidy.ok && tidy.issues.length === 0, tidy.issues.join('; '));
  const crowded = await engine.validateVectorExport(budgetDoc(300, 8), undefined, budget);
  check('too many layers fails validation', !crowded.ok && crowded.issues.some((issue) => /paths exceed/.test(issue)), crowded.issues.join('; '));
  const heavy = await engine.validateVectorExport(budgetDoc(250, 50), undefined, budget);
  check('too many nodes fails validation', !heavy.ok && heavy.issues.some((issue) => /nodes exceed/.test(issue)), heavy.issues.join('; '));
  const knotted = await engine.validateVectorExport(budgetDoc(4, 700), undefined, budget);
  check('one runaway contour fails validation', !knotted.ok && knotted.issues.some((issue) => /contour has/.test(issue)), knotted.issues.join('; '));
  check(
    'the report carries the ceiling it judged',
    crowded.targets.maxPaths === budget.maxPaths && heavy.targets.maxNodes === budget.maxNodes,
    JSON.stringify(crowded.targets),
  );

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

  /* ---------------------------------------------------- traced layering
   * The grouping pass folds same-paint contours into one editable layer. It
   * used to append the second and third shape of every role-and-colour pair to
   * a scratch string that nothing read, so a four-petal flower of one colour
   * came back as one petal: traced, counted, then thrown away. Element count is
   * the whole point of image-to-vector, so it is asserted here.
   */
  const quad = (x, y, s) => `M${x} ${y}L${x + s} ${y}L${x + s} ${y + s}L${x} ${y + s}Z`;
  const contourCount = (layers) => layers.reduce((total, layer) => total + layer.d.split('M').length - 1, 0);
  const petals = Array.from({ length: 4 }, (_, index) => ({ d: quad(index * 100, 0, 40), fill: '#c2506a', name: `petal ${index + 1}` }));
  const groupedPetals = engine.groupTracedLayers(petals, 1000, 1000);
  check('layer grouping keeps every traced contour', contourCount(groupedPetals) === 4, `${contourCount(groupedPetals)} of 4 survived into ${groupedPetals.length} layers`);
  // A group holds three contours, so four petals of one colour fold into two
  // layers rather than staying four loose paths or collapsing to one.
  check(
    'layer grouping folds same-paint contours three to a layer',
    groupedPetals.length === 2 && groupedPetals.map((layer) => layer.d.split('M').length - 1).join(',') === '3,1',
    `${groupedPetals.length} layers · ${groupedPetals.map((layer) => layer.d.split('M').length - 1).join('+')}`,
  );

  const leaves = Array.from({ length: 6 }, (_, index) => ({ d: quad(index * 50, 700, 20), fill: '#2f6b52', name: `leaf ${index + 1}` }));
  const groupedMixed = engine.groupTracedLayers([...petals, ...leaves], 1000, 1000);
  check(
    'no traced element is lost across several colours',
    contourCount(groupedMixed) === 10,
    `${contourCount(groupedMixed)} contours · ${groupedMixed.map((layer) => layer.name).join(', ')}`,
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
  check('element separation names the parts', separated.every((shape) => /#8A5A3B · \d/i.test(shape.name || '')));
  check('a single-object layer is left untouched', engine.separateShapeElements({ d: 'M0 0H10V10H0Z', fill: '#000000' }, 100, 100).length === 1);

  /* One label scheme for a finished trace, because the studio dock reads it twice. */
  const renamed = engine.nameColourLayers([
    { d: 'M0 0H10V10H0Z', fill: '#8a5a3b', name: '#8A5A3B · 1' },
    { d: 'M20 20H30V30H20Z', fill: '#8a5a3b', name: '#8A5A3B · 2' },
    { d: 'M40 40H50V50H40Z', fill: '#ca00ca', name: 'Colour 16 · #ca00ca · details' },
    { d: 'M60 60H70V70H60Z', fill: 'none', name: 'Guide' },
  ]);
  check('layer labels count colours, not shapes', renamed[0].name === 'Colour 1 · #8A5A3B', renamed[0].name);
  check('the second piece of a colour is numbered', renamed[1].name === 'Colour 1 · #8A5A3B · 2', renamed[1].name);
  check('a folded detail layer keeps its marker under the new label', renamed[2].name === 'Colour 2 · #CA00CA · details', renamed[2].name);
  check('an unpainted layer keeps the name it was given', renamed[3].name === 'Guide', renamed[3].name);
  check('painted labels all follow the one scheme', renamed.slice(0, 3).every((shape) => /^Colour \d+ · #[0-9A-F]{6}( · (\d+|details))?$/.test(shape.name || '')));
  const reapplied = engine.nameColourLayers(separated);
  check('labelling is stable when a document is named twice', reapplied.map((shape) => shape.name).join('|') === engine.nameColourLayers(reapplied).map((shape) => shape.name).join('|'));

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

  /* The product promises "thousands of different designs, and each account gets
   * its own". Both halves are countable, so both are contracted: the size of the
   * reachable space, and the fact that two accounts drawn at the same moment do
   * not walk the same sequence. */
  const paletteIds = engine.PALETTES.map((entry) => entry.id);
  const compositionSpace = new Set();
  for (const paletteId of paletteIds) {
    for (let index = 1; index <= 1500; index += 1) {
      compositionSpace.add(engine.designSignature(engine.designRecipe(index * 7919, engine.paletteById(paletteId), false)));
    }
  }
  const designSpace = engine.BACKGROUND_STYLES.length * paletteIds.length * compositionSpace.size;
  check('a "New Design" click is drawn from a space of hundreds of thousands', designSpace >= 500_000, `${engine.BACKGROUND_STYLES.length} styles x ${paletteIds.length} palettes x ${compositionSpace.size} compositions = ${designSpace}`);
  console.log(`  · reachable background designs: ${engine.BACKGROUND_STYLES.length} styles x ${paletteIds.length} palettes x ${compositionSpace.size} compositions = ${designSpace.toLocaleString('en-US')}`);
  const accountSequence = (account) => Array.from(
    { length: 60 },
    () => engine.claimDesign(account, 'uniqueness', (seed) => engine.designSignature(engine.designRecipe(seed, engine.paletteById(paletteIds[0])))).signature,
  );
  const firstAccount = accountSequence('account:first@scalmo.local');
  const secondAccount = accountSequence('account:second@scalmo.local');
  check('every click in a session yields a design not seen before in it', new Set(firstAccount).size === firstAccount.length, `${firstAccount.length - new Set(firstAccount).size} repeat(s) in 60 clicks`);
  check('two accounts are not handed the same run of designs', firstAccount.filter((signature) => secondAccount.includes(signature)).length === 0, 'the two sequences share designs');
  const pickedStyles = Array.from({ length: 20 }, () => engine.pickFreshStyle('account:styler', 'backgrounds', engine.BACKGROUND_STYLES.map((entry) => entry.id)));
  check('the style rotation never repeats itself before the wheel turns', new Set(pickedStyles).size === pickedStyles.length, `${pickedStyles.length - new Set(pickedStyles).size} repeats in 20 picks`);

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

  /* ------------------------------------------------------- stock categories */
  const foodMeta = {
    ...meta,
    category: 'Food and Drink',
    title: 'Coffee and cake on a table',
    keywords: ['coffee', 'cake', 'dessert', 'table', 'cafe', 'food', 'drink', 'cup', 'pastry', 'morning'],
  };
  const foodAnalysis = { ...analysis, tokens: ['coffee', 'cake', 'cup', 'table'] };
  const adobe = engine.buildPlatformOutput(foodMeta, 'adobe', foodAnalysis);
  const shutter = engine.buildPlatformOutput(foodMeta, 'shutterstock', foodAnalysis);
  check('Adobe output includes two categories', adobe.categories?.length === 2, JSON.stringify(adobe.categories));
  check('Shutterstock output includes two categories', shutter.categories?.length === 2, JSON.stringify(shutter.categories));
  check('Shutterstock output keeps a required description', shutter.description.length > 40 && shutter.title === '');
  check('food image gets food categories', adobe.categories?.[0] === 'Food' || adobe.categories?.[1] === 'Food', JSON.stringify(adobe.categories));
  check('Shutterstock categories stay in its vocabulary', shutter.categories?.every((category) => ['Food and Drink', 'Objects', 'Backgrounds/Textures', 'Abstract'].includes(category)), JSON.stringify(shutter.categories));
  const stockSheet = engine.stockCsv(adobe, 'coffee.jpg');
  check('stock CSV has a header and one row', stockSheet.split(/\r?\n/).filter(Boolean).length === 2);
  check('stock CSV includes both categories', stockSheet.includes('Category 1') && stockSheet.includes('Category 2'));

  /* ------------------------------------------------------ embed round-trips */
  const embeddedMeta = {
    title: 'Cozy Autumn Café & Bakery',
    description: 'Warm pastries on a wooden table with soft daylight and shallow depth of field.',
    keywords: Array.from({ length: 50 }, (_, index) => `keyword ${index + 1}`),
    categories: ['Food', 'Lifestyle'],
  };
  const jpegSource = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9);
  const jpegOut = engine.embedImageMetadata(jpegSource, 'photo.jpg', embeddedMeta);
  const jpegRead = engine.readImageMetadata(jpegOut);
  check('JPEG XMP/IPTC round-trip keeps the title', jpegRead.title === embeddedMeta.title, jpegRead.title);
  check('JPEG round-trip keeps all keywords', jpegRead.keywords.length === 50, `${jpegRead.keywords.length}`);
  check('JPEG round-trip keeps categories', jpegRead.categories.join('|') === 'Food|Lifestyle', jpegRead.categories.join('|'));
  check('JPEG still starts and ends correctly', jpegOut[0] === 0xff && jpegOut[1] === 0xd8 && jpegOut[jpegOut.length - 2] === 0xff && jpegOut[jpegOut.length - 1] === 0xd9);
  const jpegAgain = engine.embedImageMetadata(jpegOut, 'photo.jpg', embeddedMeta);
  check('JPEG re-embed does not duplicate XMP packets', (engine.readImageMetadata(jpegAgain).keywords.length === 50) && jpegAgain.length === jpegOut.length, `${jpegAgain.length} vs ${jpegOut.length}`);
  const pngSource = Uint8Array.of(0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a, 0,0,0,13, 0x49,0x48,0x44,0x52, 0,0,0,1,0,0,0,1,8,6,0,0,0, 0,0,0,0, 0,0,0,0, 0x49,0x45,0x4e,0x44, 0xae,0x42,0x60,0x82);
  const pngOut = engine.embedImageMetadata(pngSource, 'photo.png', embeddedMeta);
  const pngRead = engine.readImageMetadata(pngOut);
  check('PNG round-trip keeps the description', pngRead.description === embeddedMeta.description);
  check('PNG round-trip keeps all keywords', pngRead.keywords.length === 50);
  const webpSource = Uint8Array.of(...new TextEncoder().encode('RIFF'), 12,0,0,0, ...new TextEncoder().encode('WEBPVP8 '), 0,0,0,0);
  const webpOut = engine.embedImageMetadata(webpSource, 'photo.webp', embeddedMeta);
  const webpRead = engine.readImageMetadata(webpOut);
  check('WebP round-trip keeps the title and keywords', webpRead.title === embeddedMeta.title && webpRead.keywords.length === 50);
  check('embedding support is limited to real raster formats', engine.supportsMetadataEmbedding('a.jpg') && engine.supportsMetadataEmbedding('a.PNG') && !engine.supportsMetadataEmbedding('a.eps'));

  /* -------------------------------------------------- provider catalog/errors */
  const gemini = engine.PROVIDERS.find((provider) => provider.id === 'gemini');
  check('Gemini keeps exactly two verified free models', gemini.curated.length === 2 && gemini.curated[0].id === 'gemini-3.5-flash-lite' && gemini.curated[1].id === 'gemini-3.8-flash', gemini.curated.map((model) => model.id).join(','));
  const banned = /gemma|neon|gemini-3\.5-flash(?!-lite)|gemini-2\.5|gemini-3\.1-pro/i;
  check('retired Gemini and Gemma IDs are gone', !gemini.curated.some((model) => banned.test(model.id)));
  const originalFetch = globalThis.fetch;
  const expectedShort = async (provider, model, status) => {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'A very long vendor explanation that would overlap the interface and must never be shown.' } }), { status, headers: { 'content-type': 'application/json' } });
    try {
      await engine.runCompletion({ provider, apiKey: 'test-key', model, system: 'system', user: 'user', maxTokens: 8 });
      return 'NO ERROR';
    } catch (error) {
      return error.message;
    }
  };
  let shortErrorsOk = true;
  let rateLimitOk = true;
  for (const provider of engine.PROVIDERS) {
    const model = provider.curated[0].id;
    const failure = await expectedShort(provider, model, 500);
    const limited = await expectedShort(provider, model, 429);
    if (failure.length > 80 || /vendor|overlap/i.test(failure) || !failure.endsWith('Not Working.')) shortErrorsOk = false;
    if (limited !== provider.name + ' Rate Limit Reached.') rateLimitOk = false;
  }
  check('every provider failure is one short line', shortErrorsOk);
  check('every provider rate limit is one short line', rateLimitOk);
  let keyErrorsOk = true;
  for (const provider of engine.PROVIDERS) {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'bad key' } }), { status: 401 });
    const result = await engine.testProvider(provider, 'bad-key', provider.curated[0].id);
    if (result.ok || result.message.length > 80 || !result.message.endsWith('Key Rejected.')) keyErrorsOk = false;
  }
  globalThis.fetch = originalFetch;
  check('every provider reports a rejected key in one line', keyErrorsOk);
  let connectionsOk = true;
  for (const provider of engine.PROVIDERS) {
    const model = provider.curated[0].id;
    let calls = 0;
    globalThis.fetch = async (url) => {
      calls += 1;
      const target = String(url);
      if (target.includes('generateContent') || target.includes('/chat/completions') || target.endsWith('/messages')) {
        if (provider.kind === 'gemini') {
          return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ready' }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        if (provider.kind === 'anthropic') {
          return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ready' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: 'ready' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (provider.kind === 'gemini') {
        return new Response(JSON.stringify({ models: [{ name: `models/${model}`, displayName: provider.curated[0].name, supportedGenerationMethods: ['generateContent'] }] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ data: [{ id: model, name: provider.curated[0].name, display_name: provider.curated[0].name }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const result = await engine.testProvider(provider, 'test-key', model);
    if (!result.ok || calls !== 2 || !result.message.endsWith('Ready.')) connectionsOk = false;
  }
  globalThis.fetch = originalFetch;
  check(`all ${engine.PROVIDERS.length} provider connections complete successfully with a key`, connectionsOk);
  const labelled = engine.providerModelLabel(gemini, 'gemini-3.5-flash-lite');
  check('provider errors use the readable model label', labelled === 'Google Gemini 3.5 Flash Lite', labelled);
  const friendly = engine.friendlyProviderError(new TypeError('Failed to fetch'), gemini);
  check('network failures are short', friendly === 'Google Gemini Connection Failed.', friendly);

  /* ------------------------------------------------------------ mp4 container */
  // WebCodecs is a browser API, so the writer is driven through stand-ins that
  // behave like Chromium's software encoder: chunks come back synchronously and
  // carry a decoder description. The container that mp4-muxer then produces is
  // real, which is what the integrity checks need to read.
  class FakeChunk {
    constructor(init) {
      this.type = init.type;
      this.timestamp = init.timestamp;
      this.duration = init.duration;
      this.data = init.data;
    }
    get byteLength() {
      return this.data.byteLength;
    }
    copyTo(target) {
      target.set(this.data);
    }
  }
  globalThis.EncodedVideoChunk = FakeChunk;
  globalThis.VideoFrame = class {
    constructor(source, init) {
      this.timestamp = init.timestamp;
      this.duration = init.duration;
    }
    close() {}
  };
  const encoderConfigs = [];
  globalThis.VideoEncoder = class {
    static async isConfigSupported(config) {
      encoderConfigs.push(config);
      return { supported: true };
    }
    constructor(handlers) {
      this.handlers = handlers;
      this.encodeQueueSize = 0;
      this.sent = 0;
    }
    configure(config) {
      this.config = config;
    }
    encode(frame, options) {
      const key = Boolean(options?.keyFrame);
      const meta =
        this.sent === 0
          ? { decoderConfig: { codec: 'avc1.42001e', description: new Uint8Array([1, 66, 0, 30, 255, 225, 0, 2, 103, 66, 0, 30, 1, 0, 2, 104, 206, 60]) } }
          : undefined;
      this.handlers.output(
        new FakeChunk({
          type: key ? 'key' : 'delta',
          timestamp: frame.timestamp,
          duration: frame.duration,
          data: new Uint8Array(key ? [0, 0, 0, 1, 101, 1, 2, 3, 4] : [0, 0, 0, 1, 65, 9, 9, 9, 9]),
        }),
        meta,
      );
      this.sent += 1;
    }
    async flush() {}
    close() {}
  };

  const oddWriter = await engine.Mp4Writer.create({ width: 1001, height: 751, fps: 24 });
  check('odd frame sizes are floored to what H.264 can encode', oddWriter.width === 1000 && oddWriter.height === 750, `${oddWriter.width}x${oddWriter.height}`);
  const emptyResult = await oddWriter.finish().then(() => null, (error) => error.message);
  check('a clip with no frames is refused instead of shipped', typeof emptyResult === 'string', String(emptyResult));

  const writer = await engine.Mp4Writer.create({ width: 1280, height: 720, fps: 24 });
  for (let index = 0; index < 24; index++) await writer.addCanvas({ width: 1280, height: 720 }, index / 24);
  const blob = await writer.finish();
  const info = writer.inspection;
  check('the muxed clip carries every frame', info?.frameCount === 24, JSON.stringify(info));
  check('the muxed clip lasts as long as its frames', Math.abs((info?.durationSeconds ?? 0) - 1) < 0.05, String(info?.durationSeconds));
  check('the muxed clip reports its real size', info?.width === 1280 && info?.height === 720, `${info?.width}x${info?.height}`);
  check('the muxed clip is h.264', info?.codec === 'avc1', info?.codec);
  check('the reported frame rate comes from the container', Math.abs((info?.frameRate ?? 0) - 24) < 1, String(info?.frameRate));
  const clipFromBlob = engine.inspectMp4(await blob.arrayBuffer());
  check('the saved file parses back as a video', clipFromBlob.ok === true, clipFromBlob.reason ?? '');

  check('a truncated file is refused', engine.inspectMp4(new Uint8Array([0, 0, 0, 8, 109, 100, 97, 116])).ok === false);
  const noHeader = new Uint8Array([0, 0, 0, 8, 102, 116, 121, 112, 0, 0, 0, 24, 109, 100, 97, 116, ...Array.from({ length: 16 }, (_, i) => i)]);
  check('video data with no movie header is refused', engine.inspectMp4(noHeader).reason === 'the movie header is missing', engine.inspectMp4(noHeader).reason ?? '');
  const clipBytes = new Uint8Array(await blob.arrayBuffer());
  check('the inspector reads a byte view as well as a buffer', engine.inspectMp4(clipBytes).frameCount === 24);
  check('the writer only accepts an even frame size', encoderConfigs.every((config) => config.width % 2 === 0 && config.height % 2 === 0));

  /* Which noun the composer is told to draw. The table holds 1,453 names and
   * seventeen of them are also colours (orange, lemon, lime, olive, peach, plum,
   * cream, cherry, melon, grape, apple, pear, fig, date, mint, sage, coral), so a
   * brief in the form "a <colour> <object>" contains two nouns. Reading the earlier
   * one as the subject sent "an orange giraffe" to the citrus slice. The opposite
   * failure is just as bad - "orange whole and segmented" genuinely asks for the
   * fruit, and "bagel with cream cheese" is a bagel, not a cream - so the rule
   * cannot be "ignore colour words"; it has to be about adjacency. */
  const subjectCases = [
    ['an orange giraffe walking through tall grass', 'giraffe'],
    ['orange whole and segmented, citrus vector', 'orange'],
    ['bagel with cream cheese spread', 'bagel'],
    ['a lime cocktail pitcher on a bar cart', 'cocktail'],
    ['a peach crate filled with fruit at a market', 'crate'],
    ['focaccia with rosemary and sea salt', 'focaccia'],
    ['green apple sliced in half', 'apple'],
    ['bunch of grapes on a vine', 'grape'],
    // Everyday nouns the builders could already draw but no word pointed at, so
    // the brief lost its hero to any other noun in the sentence.
    ['a red bicycle leaning on a garden fence', 'bicycle'],
    ['a bike parked against a wall', 'bike'],
    ['ceramic coffee mug on a table', 'mug'],
    ['a wristwatch lying on a notebook', 'wristwatch'],
  ];
  for (const [brief, expected] of subjectCases) {
    const got = engine.matchSubject(brief);
    check(`the subject of "${brief.slice(0, 28)}" is the ${expected}`, got === expected, `matched ${got ?? 'nothing'}`);
  }

  console.log(`\n${failures.length ? '✗' : '✓'} engine checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
  if (failures.length) process.exitCode = 1;
} catch (error) {
  console.error('✗ engine checks crashed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
