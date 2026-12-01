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
        export { freshDesignSeed } from './src/lib/unique';
        export { designRecipe } from './src/lib/composition';
        export { paletteById, mulberry32 } from './src/lib/random';
        export {
          CONCEPT_MODELS,
          selectConceptModel,
          measurePathComplexity,
          collectColours,
          paletteMatch,
          validationTargetsFor,
        } from './src/engine/vectorPipeline';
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

  /* ------------------------------------------------------------ generation */
  const seeds = Array.from({ length: 2000 }, (_, index) => engine.freshDesignSeed(`account-${index % 3}`));
  check('generation seeds are unique', new Set(seeds).size === seeds.length, `${seeds.length - new Set(seeds).size} duplicate(s)`);
  check(
    'mulberry32 keeps the high seed word',
    engine.mulberry32(42)() !== engine.mulberry32(42 + 4294967296)(),
  );
  const recipes = seeds.slice(0, 120).map((seed) => engine.designRecipe(seed, engine.paletteById('sage-ink')));
  check('composition layouts vary', new Set(recipes.map((recipe) => recipe.layout)).size >= 6, String(new Set(recipes.map((recipe) => recipe.layout)).size));
  check('composition tints vary', new Set(recipes.map((recipe) => recipe.palette.colors[3])).size >= 60, String(new Set(recipes.map((recipe) => recipe.palette.colors[3])).size));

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
