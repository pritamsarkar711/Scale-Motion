#!/usr/bin/env node
/**
 * Registry integrity: tools, routes, models and providers must agree.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';

const ROOT = new URL('../../', import.meta.url).pathname;
const read = (path) => readFile(join(ROOT, path), 'utf8');

const failures = [];
const fail = (message) => failures.push(message);

const [toolsSource, modelsSource, providersSource, appSource, vaultSource] = await Promise.all([
  read('src/lib/tools.ts'),
  read('src/data/models.ts'),
  read('src/lib/providers.ts'),
  read('src/App.tsx'),
  read('src/engine/vault.ts'),
]);

/* -------------------------------------------------------------------- tools */
const toolBlocks = toolsSource
  .split(/\n  \{\n    id: '/)
  .slice(1)
  .map((chunk) => {
    const body = chunk.split('\n  {')[0];
    return {
      id: chunk.slice(0, chunk.indexOf("'")),
      route: body.match(/route: '([^']+)'/)?.[1] ?? '',
      group: body.match(/group: '([A-Za-z]+)'/)?.[1] ?? '',
      body,
    };
  });
if (toolBlocks.length !== 15) fail(`expected 15 tools, found ${toolBlocks.length}`);
const ids = new Set();
for (const tool of toolBlocks) {
  if (ids.has(tool.id)) fail(`duplicate tool id ${tool.id}`);
  ids.add(tool.id);
  if (!tool.route.startsWith('/app/')) fail(`${tool.id} has an unexpected route ${tool.route}`);
  if (!appSource.includes(`path="${tool.route.replace('/app/', '')}"`)) fail(`route ${tool.route} is not registered in App.tsx`);
}
for (const required of ['eps-generator', 'svg-generator', 'ai-generator']) {
  const block = toolBlocks.find((tool) => tool.id === required)?.body ?? '';
  if (!/proOnly: true/.test(block)) fail(`${required} must be fully Pro-only`);
}
for (const required of ['motion-video', 'image-to-video', 'backgrounds']) {
  if (!new RegExp(`id: '${required}'[\\s\\S]{0,240}?freeDaily: \\d+`).test(toolsSource)) {
    fail(`${required} must declare a free daily allowance`);
  }
}

/* ------------------------------------------------------------------- models */
const categoryValues = [...modelsSource.matchAll(/category: '([a-z-]+)'/g)].map((m) => m[1]);
const bgFactoryCount = [...modelsSource.matchAll(/bgModel\('/g)].length;
for (let i = 0; i < bgFactoryCount; i++) categoryValues.push('image-bg');
const validCategories = new Set(['image-upscale', 'video-upscale', 'image-bg', 'video-bg']);
const categoryCounts = {};
for (const category of categoryValues) {
  if (!validCategories.has(category)) fail(`unknown model category ${category}`);
}
for (const category of validCategories) {
  const count = categoryValues.filter((value) => value === category).length;
  categoryCounts[category] = count;
  if (count < 2) fail(`category ${category} only has ${count} model(s)`);
}

const modelIds = [...modelsSource.matchAll(/id: '([a-z0-9-]+)',/g)].map((m) => m[1]);
const duplicates = modelIds.filter((id, index) => modelIds.indexOf(id) !== index);
if (duplicates.length) fail(`duplicate model ids: ${[...new Set(duplicates)].join(', ')}`);

const sizes = [...modelsSource.matchAll(/sizeMB:\s*([\d.]+)/g)].map((m) => Number(m[1]));
const oversized = sizes.filter((size) => size > 1200);
if (oversized.length) fail(`model sizes above the 1 GB budget: ${oversized.join(', ')}`);

const runtimes = new Set([...modelsSource.matchAll(/runtime: '([a-z]+)'/g)].map((m) => m[1]));
for (const runtime of runtimes) {
  if (!['classical', 'onnx', 'ncnn'].includes(runtime)) fail(`unknown runtime ${runtime}`);
}

const packs = [...modelsSource.matchAll(/id: '([a-z0-9-]+)',[\s\S]{0,400}?platforms:/g)].map((m) => m[1]);
if (!packs.length) fail('no engine packs are declared');
for (const asset of [...modelsSource.matchAll(/url: '([^']+)'/g)].map((m) => m[1])) {
  const host = new URL(asset).host;
  if (!['github.com', 'objects.githubusercontent.com', 'huggingface.co'].includes(host)) fail(`unexpected model host ${host}`);
}

const proModels = [...modelsSource.matchAll(/tier: 'pro'/g)].length;
const freeModels = [...modelsSource.matchAll(/tier: 'free'/g)].length;
if (!proModels || !freeModels) fail('both Pro and free models must exist');

/* ---------------------------------------------------------------- providers */
const providerBlocks = [...providersSource.matchAll(/id: '([a-z]+)',\n\s+name: '([^']+)'/g)].map((m) => ({ id: m[1], name: m[2] }));
if (providerBlocks.length < 6) fail(`expected at least 6 providers, found ${providerBlocks.length}`);
for (const provider of providerBlocks) {
  const section = providersSource.split(`id: '${provider.id}'`)[1]?.split('curated:')[0] ?? '';
  if (!/freeTier: (true|false)/.test(section)) fail(`${provider.id} is missing the freeTier flag`);
  if (!/keys|key/i.test(section)) fail(`${provider.id} is missing key guidance`);
}
for (const provider of ['deepseek', 'glm', 'qwen']) {
  const section = providersSource.split(`id: '${provider}'`)[1]?.split('curated:')[0] ?? '';
  if (!/proOnly: true/.test(section)) fail(`${provider} must be flagged Pro-only`);
}
const modelIdsFromProviders = [...providersSource.matchAll(/\{ id: '([a-zA-Z0-9./:_-]+)', name:/g)].map((m) => m[1]);
if (modelIdsFromProviders.some((id) => /\s/.test(id))) fail('a provider model id contains whitespace');
if (!modelIdsFromProviders.length) fail('no curated provider models are declared');

/* ------------------------------------------------------------------ engines */
if (!/ENGINE_PACKS/.test(vaultSource)) fail('vault.ts does not reference ENGINE_PACKS');

console.log(`· tools: ${ids.size}`);
console.log(`· models: ${modelIds.length} → ${Object.entries(categoryCounts).map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`· providers: ${providerBlocks.map((p) => p.name).join(', ')} (${modelIdsFromProviders.length} curated models)`);
console.log(`· engine packs: ${packs.length}`);

if (failures.length) {
  console.error(`\n${failures.length} registry failure(s):`);
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}
console.log('✓ registry consistent');
