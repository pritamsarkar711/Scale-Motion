// VTracer outside the app: same wasm, same config maths as tracePixels, but a
// single Node call instead of launching Electron and driving the UI. Used to
// compare tracer settings on real files.
//
//   node scripts/qa/vtracer-node.mjs <image> [--preset name] [--out file.svg]
//        [--max-edge 1800] [--blur 1.06] [key=value ...]
//
// key=value overrides land in the raw VTracer config (maxColors, filterSpeckle,
// layerDifference, colorPrecision, cornerThreshold, lengthThreshold,
// spliceThreshold, simplify, mode, hierarchical, preset, optimize).

import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const QUALITY = {
  logo: { colors: 4, detail: 0.7, smoothing: 0.78, minArea: 8, maxEdge: 1800 },
  line: { colors: 2, detail: 0.8, smoothing: 0.72, minArea: 10, maxEdge: 1800 },
  clean: { colors: 6, detail: 1.1, smoothing: 0.68, minArea: 16, maxEdge: 2000 },
  product: { colors: 8, detail: 1.3, smoothing: 0.64, minArea: 10, maxEdge: 2000 },
  balanced: { colors: 10, detail: 1.6, smoothing: 0.58, minArea: 8, maxEdge: 2200 },
  detailed: { colors: 16, detail: 2.2, smoothing: 0.48, minArea: 5, maxEdge: 2600 },
  photo: { colors: 24, detail: 3.0, smoothing: 0.38, minArea: 3, maxEdge: 3000 },
};

const argv = process.argv.slice(2);
const file = argv.shift();
if (!file) throw new Error('usage: vtracer-node.mjs <image> [options]');
const flags = new Map();
for (let i = 0; i < argv.length; i += 1) {
  const token = argv[i];
  if (token.startsWith('--')) {
    if (!token.includes('=') && argv[i + 1] && !argv[i + 1].startsWith('-')) flags.set(token.slice(2), argv[++i]);
    else flags.set(token.slice(2), 'true');
  } else if (token.includes('=')) {
    const [key, value] = token.split('=');
    flags.set(key, value);
  }
}

const presetName = flags.get('preset') ?? 'clean';
const preset = QUALITY[presetName];
if (!preset) throw new Error(`unknown preset ${presetName}; try ${Object.keys(QUALITY).join(', ')}`);
const num = (key, fallback) => (flags.has(key) ? Number(flags.get(key)) : fallback);
const detail = num('detail', preset.detail);
const colors = num('colors', preset.colors);
const smoothing = num('smoothing', preset.smoothing);

async function loadGlue() {
  const source = readFileSync(join(process.cwd(), 'src/engine/vtracer/worker.js'), 'utf8').replace(
    /^import wasmUrl from .*$/m,
    'const wasmUrl = undefined;',
  );
  globalThis.self ??= globalThis;
  const entry = join(tmpdir(), 'scalmo-vtracer-glue.mjs');
  writeFileSync(entry, `${source}\nexport { __wbg_init, convert_pixels };\n`);
  const glue = await import(pathToFileURL(entry).href);
  await glue.__wbg_init({ module_or_path: readFileSync(join(process.cwd(), 'src/engine/vtracer/vtracer_bg.wasm')) });
  return glue;
}

const maxEdge = num('max-edge', num('maxEdge', preset.maxEdge));
const blur = num('blur', 0.7 + smoothing * 0.5);
let pipeline = sharp(file, { failOn: 'none' }).rotate();
const meta = await sharp(file, { failOn: 'none' }).metadata();
const scale = Math.min(1, maxEdge / Math.max(meta.width ?? 1, meta.height ?? 1));
const width = Math.max(1, Math.round((meta.width ?? 1) * scale));
const height = Math.max(1, Math.round((meta.height ?? 1) * scale));
pipeline = pipeline.flatten({ background: '#ffffff' }).resize({ width, height, fit: 'fill' });
if (blur > 0) pipeline = pipeline.blur({ sigma: blur / 2 });
const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });

const speckle = Math.max(4, Math.round((width * height) / 200_000));
const config = {
  preset: 'poster',
  clustering: 'color-cluster',
  mode: 'spline',
  hierarchical: 'cutout',
  filterSpeckle: speckle,
  colorPrecision: 6,
  layerDifference: Math.max(4, Math.round(24 / detail)),
  cornerThreshold: Math.round(76 - smoothing * 34),
  lengthThreshold: Math.max(1, (2.2 + smoothing * 4.2) / detail),
  maxIterations: 10,
  spliceThreshold: Math.round(34 + smoothing * 36),
  simplify: (0.22 + smoothing * 0.9) / detail,
  pathPrecision: 2,
  maxColors: Math.min(32, Math.max(6, colors)),
  optimize: 2,
};
for (const [key, value] of flags) {
  if (['preset', 'colors', 'detail', 'smoothing', 'max-edge', 'maxEdge', 'out', 'blur'].includes(key)) continue;
  config[key] = /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
}

const started = Date.now();
const glue = await loadGlue();
const svg = glue.convert_pixels(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), info.width, info.height, config, null);
const box = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
const areas = [...svg.matchAll(/<path d="([^"]*)"/g)].map((match) => {
  const nums = (match[1].match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    minX = Math.min(minX, nums[i]); maxX = Math.max(maxX, nums[i]);
    minY = Math.min(minY, nums[i + 1]); maxY = Math.max(maxY, nums[i + 1]);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
});
const artboard = Number(box?.[1] ?? width) * Number(box?.[2] ?? height);
const fills = [...svg.matchAll(/fill="([^"]*)"/g)].map((match) => match[1].toLowerCase());
const histogram = new Map();
fills.forEach((fill, index) => {
  const entry = histogram.get(fill) ?? { count: 0, area: 0 };
  entry.count += 1;
  entry.area += (areas[index]?.width ?? 0) * (areas[index]?.height ?? 0) / artboard;
  histogram.set(fill, entry);
});

console.log(JSON.stringify({
  file: resolve(file).split(/[\\/]/).pop(),
  preset: presetName,
  raster: `${info.width}x${info.height}`,
  ms: Date.now() - started,
  config,
  paths: fills.length,
  fills: [...histogram.entries()]
    .sort((a, b) => b[1].area - a[1].area)
    .map(([fill, entry]) => `${fill} x${entry.count} area=${(entry.area * 100).toFixed(1)}%`),
}, null, 2));

if (flags.get('out')) writeFileSync(String(flags.get('out')), svg);
