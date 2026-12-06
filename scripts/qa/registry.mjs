#!/usr/bin/env node
/**
 * Registry integrity.
 *
 * Bundles the real catalogues and checks them as data: tools, routes, models,
 * engine packs and AI providers must all agree with the shipped UI.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
const read = (path) => readFile(join(ROOT, path), 'utf8');

const failures = [];
const fail = (message) => failures.push(message);
const check = (label, condition, detail = '') => {
  if (!condition) fail(`${label}${detail ? `: ${detail}` : ''}`);
};

const dir = await mkdtemp(join(tmpdir(), 'sm-registry-'));
const outfile = join(dir, 'registry.cjs');

try {
  await build({
    stdin: {
      contents: `
        export { TOOLS, TOOL_BY_ID, LEGACY_TOOLS, gateKey } from './src/lib/tools';
        export { MODELS, ENGINE_PACKS, CATEGORY_LABEL, modelsFor } from './src/data/models';
        export { PROVIDERS } from './src/lib/providers';
      `,
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    outfile,
    logLevel: 'silent',
  });

  const { TOOLS, TOOL_BY_ID, LEGACY_TOOLS, gateKey, MODELS, ENGINE_PACKS, modelsFor, PROVIDERS } = require(outfile);
  const [appSource, iconsSource, brandSource] = await Promise.all([
    read('src/App.tsx'),
    read('src/components/Icons.tsx'),
    read('src/components/brand/paths.ts'),
  ]);

  /* -------------------------------------------------------------------- tools */
  check('exactly 16 tools', TOOLS.length === 16, String(TOOLS.length));
  const ids = new Set();
  for (const tool of TOOLS) {
    check(`duplicate tool id ${tool.id}`, !ids.has(tool.id));
    ids.add(tool.id);
    check(`${tool.id} route`, tool.route.startsWith('/app/'), tool.route);
    check(`${tool.id} is routed in App.tsx`, appSource.includes(`path="${tool.route.replace('/app/', '')}"`));
    check(`${tool.id} has an icon`, new RegExp(`['"]?${tool.icon}['"]?\\s*:`).test(iconsSource), tool.icon);
    check(`${tool.id} has a name`, Boolean(tool.name && tool.name.length > 3));
    check(`${tool.id} group`, ['Enhance', 'Render', 'Generate', 'Vector', 'Studio'].includes(tool.group), tool.group);
  }
  for (const tool of ['vector-generator']) {
    const meta = TOOLS.find((entry) => entry.id === tool);
    check(`${tool} is Pro-only`, meta?.proOnly === true);
  }
  check('image-to-vector is free for everyone', TOOLS.find((entry) => entry.id === 'image-to-vector')?.proOnly !== true);
  for (const tool of ['motion-video', 'image-to-video', 'backgrounds', 'html-renderer', 'seamless-patterns', 'mockup-generator']) {
    const meta = TOOLS.find((entry) => entry.id === tool);
    check(`${tool} has a free daily allowance`, Number.isFinite(meta?.freeDaily) && meta.freeDaily > 0);
  }
  check('Adobe Stock tracker is restored', TOOLS.some((tool) => tool.id === 'adobe-stock'));
  check('Image converter is registered', TOOLS.some((tool) => tool.id === 'image-converter'));
  check('PNG to PSD is registered', TOOLS.some((tool) => tool.id === 'png-to-psd'));
  check('Image to Vector is registered', TOOLS.some((tool) => tool.id === 'image-to-vector'));
  check('Seamless Patterns is registered', TOOLS.some((tool) => tool.id === 'seamless-patterns'));
  check('Mockup Generator is registered', TOOLS.some((tool) => tool.id === 'mockup-generator'));
  // A format chip has to depict the format: paths with handles, crop marks, a nib.
  // A generic sheet or a wand makes the three chips read as one option.
  const generatorSource = await read('src/pages/tools/VectorGenerator.tsx');
  for (const [format, glyph] of Object.entries({ svg: 'file-svg', eps: 'file-eps', ai: 'file-ai' })) {
    check(`${format} has its own glyph`, new RegExp(`^\\s*'${glyph}':`, 'm').test(iconsSource), glyph);
    check(`Vector Generator shows the ${format} glyph`, new RegExp(`value: '${format}',[^\\n]*icon: '${glyph}'`).test(generatorSource), glyph);
  }
  check('no format chip falls back to a generic file mark', !/value: '(?:svg|eps|ai)',[^\n]*icon: '(?:vector|vector-file|html-vector|wand-sparkles)'/.test(generatorSource));
  check('one upscaler covers both media kinds', TOOLS.filter((tool) => /upscal/i.test(tool.id)).map((tool) => tool.id).join() === 'media-upscaler');
  check('one background remover covers both media kinds', TOOLS.filter((tool) => /bg-remover/i.test(tool.id)).map((tool) => tool.id).join() === 'media-bg-remover');
  // Retired routes must keep landing somewhere, so saved links and history survive a merge.
  const redirects = [
    ['upscale-image', '/app/media-upscaler'],
    ['upscale-video', '/app/media-upscaler/video'],
    ['remove-bg-image', '/app/media-bg-remover'],
    ['remove-bg-video', '/app/media-bg-remover/video'],
    ['eps-generator', '/app/vector-generator'],
    ['svg-generator', '/app/vector-generator'],
    ['ai-generator', '/app/vector-generator'],
    ['html-png', '/app/html-renderer'],
    ['html-jpg', '/app/html-renderer/jpg'],
    ['html-mp4', '/app/html-renderer/mp4'],
    ['html-eps', '/app/html-renderer/eps'],
    ['html-svg', '/app/html-renderer/svg'],
    ['batch-render', '/app/html-renderer/batch'],
  ];
  for (const [from, to] of redirects) {
    check(`${from} still redirects`, appSource.includes(`path="${from}" element={<Navigate to="${to}"`), to);
  }
  check('one renderer covers every format', TOOLS.filter((tool) => /^html-/.test(tool.id)).map((tool) => tool.id).join() === 'html-renderer');
  // The retired format ids stay in the catalogue so stored history, running-job
  // labels and gate lookups keep resolving after the nav entries disappear.
  for (const tool of LEGACY_TOOLS) {
    check(`${tool.id} stays addressable`, TOOL_BY_ID[tool.id]?.id === tool.id);
    check(`${tool.id} is routed in App.tsx`, appSource.includes(`path="${tool.route.replace('/app/', '')}"`), tool.route);
  }
  for (const format of ['html-png', 'html-jpg', 'html-mp4', 'html-eps', 'html-svg']) {
    check(`${format} draws on the shared allowance`, gateKey(format) === 'html-renderer', gateKey(format));
  }
  check('batch keeps its own Pro gate', gateKey('batch-render') === 'batch-render' && TOOL_BY_ID['batch-render'].proOnly === true);
  for (const tool of TOOLS) {
    check(`${tool.id} note is short`, tool.note.length <= 24, tool.note);
  }

  /* ------------------------------------------------------------------- models */
  const modelIds = new Set();
  for (const model of MODELS) {
    check(`duplicate model id ${model.id}`, !modelIds.has(model.id));
    modelIds.add(model.id);
    check(`${model.id} category`, ['image-upscale', 'video-upscale', 'image-bg', 'video-bg'].includes(model.category), model.category);
    check(`${model.id} runtime`, ['classical', 'onnx', 'ncnn'].includes(model.runtime), model.runtime);
    check(`${model.id} tier`, ['free', 'pro'].includes(model.tier), model.tier);
    check(`${model.id} licence`, typeof model.license === 'string' && model.license.length > 2);
    check(`${model.id} size`, Number.isFinite(model.sizeMB) && model.sizeMB >= 0 && model.sizeMB <= 1200, String(model.sizeMB));
    check(`${model.id} scale`, Number.isFinite(model.scale) && model.scale >= 1);
    check(`${model.id} scores`, model.quality >= 1 && model.quality <= 5 && model.speed >= 1 && model.speed <= 5);
    check(`${model.id} commercial flag`, ['permissive', 'check'].includes(model.commercial), model.commercial);
    if (model.runtime === 'ncnn') {
      check(`${model.id} names an engine`, typeof model.engineId === 'string' && ENGINE_PACKS.some((pack) => pack.id === model.engineId), model.engineId);
    } else if (model.runtime === 'onnx') {
      check(`${model.id} has a download`, Array.isArray(model.files) && model.files.length > 0);
    }
    for (const file of model.files ?? []) {
      check(`${model.id} file url`, /^https:\/\//.test(file.url), file.url);
      check(`${model.id} file name`, /\.(onnx|bin|param|zip|pth)$/.test(file.fileName), file.fileName);
    }
  }
  for (const category of ['image-upscale', 'video-upscale', 'image-bg', 'video-bg']) {
    check(`category ${category} has models`, modelsFor(category).length >= 2, String(modelsFor(category).length));
    check(`category ${category} has a free model`, modelsFor(category).some((model) => model.tier === 'free'));
    check(`category ${category} has a Pro model`, modelsFor(category).some((model) => model.tier === 'pro'));
  }
  const proModels = MODELS.filter((model) => model.tier === 'pro');
  check('exactly one Pro model per category', proModels.length === 4 && ['image-upscale', 'video-upscale', 'image-bg', 'video-bg'].every((category) => modelsFor(category).filter((model) => model.tier === 'pro').length === 1));
  check('at least 60 MB of matting quality is offered', modelsFor('image-bg').some((model) => model.quality === 5));
  check('image upscalers meet the quality floor', modelsFor('image-upscale').every((model) => model.quality >= 4));

  check('engine packs exist', ENGINE_PACKS.length >= 2);
  for (const pack of ENGINE_PACKS) {
    check(`pack ${pack.id} platforms`, Array.isArray(pack.platforms) && pack.platforms.length > 0);
    check(`pack ${pack.id} licence`, typeof pack.license === 'string' && pack.license.length > 2);
    check(`pack ${pack.id} size`, pack.sizeMB > 0 && pack.sizeMB < 200, String(pack.sizeMB));
    for (const platform of pack.platforms ?? []) {
      const url = pack.variants?.[platform];
      check(`pack ${pack.id} ${platform} url`, typeof url === 'string' && /^https:\/\//.test(url), String(url));
    }
    check(`pack ${pack.id} models use it`, MODELS.some((model) => model.engineId === pack.id));
  }

  /* ---------------------------------------------------------------- providers */
  check('at least 5 free-tier providers', PROVIDERS.length >= 5, String(PROVIDERS.length));
  const providerIds = new Set();
  for (const provider of PROVIDERS) {
    check(`duplicate provider ${provider.id}`, !providerIds.has(provider.id));
    providerIds.add(provider.id);
    check(`${provider.id} brand exists`, brandSource.includes(`"${provider.brand}"`), provider.brand);
    check(`${provider.id} docs url`, /^https:\/\//.test(provider.docsUrl));
    check(`${provider.id} endpoint`, /^https:\/\//.test(provider.baseUrl) || /^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(provider.baseUrl));
    check(`${provider.id} curated models`, provider.curated.length > 0);
    const free = provider.curated.filter((model) => model.tier === 'free');
    if (!provider.proOnly) check(`${provider.id} offers a free model`, free.length > 0);
    const curatedIds = new Set();
    for (const model of provider.curated) {
      check(`duplicate curated model ${provider.id}/${model.id}`, !curatedIds.has(model.id));
      curatedIds.add(model.id);
      check(`${provider.id} model id ${model.id}`, /^[A-Za-z0-9][A-Za-z0-9./:_-]*$/.test(model.id), model.id);
      check(`${provider.id} model tier`, ['free', 'pro'].includes(model.tier));
      check(`${provider.id} model name`, model.name.length > 2);
    }
  }
  check(
    'every listed provider has a free tier',
    PROVIDERS.every((entry) => entry.freeTier),
  );
  check(
    'no paid-only models in the free provider list',
    PROVIDERS.every((entry) => entry.curated.every((model) => model.tier === 'free')),
  );

  const byCategory = Object.fromEntries(
    ['image-upscale', 'video-upscale', 'image-bg', 'video-bg'].map((category) => [category, modelsFor(category).length]),
  );
  console.log(`· tools: ${TOOLS.length} across ${new Set(TOOLS.map((tool) => tool.group)).size} groups`);
  console.log(`· models: ${MODELS.length} (${Object.entries(byCategory).map(([key, value]) => `${key} ${value}`).join(', ')}) · ${proModels.length} Pro`);
  console.log(`· engine packs: ${ENGINE_PACKS.length} · providers: ${PROVIDERS.length} (${PROVIDERS.reduce((sum, p) => sum + p.curated.length, 0)} curated models)`);

  if (failures.length) {
    console.error(`\n${failures.length} registry failure(s):`);
    for (const failure of failures) console.error(`  ✗ ${failure}`);
    process.exitCode = 1;
  } else {
    console.log('✓ registry consistent');
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
