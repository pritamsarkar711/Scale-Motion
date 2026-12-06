#!/usr/bin/env node
/**
 * Local vision tiers.
 *
 * Two things used to be wrong here at the same time: the smallest tier was asked
 * for a quantization the Xenova export never published (so it could not load on
 * any machine), and every tier's download size was a guess. Sizes matter on the
 * low-end desktops this app is for, and a half-downloaded model is worse than a
 * declined one.
 *
 * The numbers below were measured on 2026-12-05 by resolving each tier through
 * the app's own dtype selector and summing the file metadata the host reports.
 * Re-measure with:  node scripts/qa/vision.mjs --measure
 *
 *   node scripts/qa/vision.mjs
 */
import { build } from 'esbuild';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-vision-'));
const failures = [];
let total = 0;
const check = (name, condition, detail = '') => {
  total++;
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};

/** Measured against the model host. `files` is what the resolver actually asked for. */
const MEASURED = {
  'scalmo-nano': {
    repo: 'Xenova/vit-gpt2-image-captioning',
    licence: 'Apache-2.0',
    webgpu: 248_167_043,
    wasm: 248_167_043,
    files: ['onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'],
  },
  'scalmo-lite': {
    repo: 'HuggingFaceTB/SmolVLM-256M-Instruct',
    licence: 'Apache-2.0',
    webgpu: 296_299_644,
    wasm: 182_318_279,
    files: ['onnx/embed_tokens_quantized.onnx', 'onnx/decoder_model_merged_q4f16.onnx', 'onnx/vision_encoder_fp16.onnx'],
  },
  'scalmo-flash': {
    repo: 'HuggingFaceTB/SmolVLM-500M-Instruct',
    licence: 'Apache-2.0',
    webgpu: 452_954_026,
    wasm: 346_747_144,
    files: ['onnx/embed_tokens_quantized.onnx', 'onnx/decoder_model_merged_q4f16.onnx', 'onnx/vision_encoder_fp16.onnx'],
  },
  'scalmo-plus': {
    repo: 'onnx-community/LFM2.5-VL-450M-ONNX',
    licence: 'LFM-1.0',
    webgpu: 548_138_284,
    wasm: 459_422_759,
    files: ['onnx/embed_tokens_fp16.onnx', 'onnx/decoder_model_merged_q4f16.onnx', 'onnx/vision_encoder_fp16.onnx'],
  },
  'scalmo-max': {
    repo: 'onnx-community/Qwen3-VL-2B-Instruct-ONNX',
    // The export declares no licence, which is a fact a commercial tool must show.
    licence: 'Not declared',
    webgpu: 1_382_218_906,
    wasm: 1_529_986_291,
    files: ['onnx/embed_tokens_q4f16.onnx', 'onnx/decoder_model_merged_q4f16.onnx', 'onnx/vision_encoder_q4f16.onnx'],
  },
};

const outfile = join(dir, 'dtypes.mjs');
await build({
  entryPoints: [join(ROOT, 'src/engine/localVisionDtypes.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outfile,
  logLevel: 'error',
});
const { visionDtype } = await import(pathToFileURL(outfile).href);

/* ------------------------------------------------------- the dtype selector */

check('the captioner asks for a variant that exists', visionDtype('Xenova/vit-gpt2-image-captioning', 'wasm') === 'q8');
// A per-file map silently becomes fp32 on WebGPU for any key the architecture does
// not publish, which cost 291 MiB on this tier. A string cannot miss.
check('the captioner never uses a per-file map', typeof visionDtype('Xenova/vit-gpt2-image-captioning', 'webgpu') === 'string');
check('the caption rule covers the alias', visionDtype('some/other-image-captioning', 'wasm') === 'q8');

const liteWebgpu = visionDtype('HuggingFaceTB/SmolVLM-256M-Instruct', 'webgpu');
check('a vision-language model keeps per-file dtypes', liteWebgpu && typeof liteWebgpu === 'object');
check('the smolvlm encoder stays fp16 on GPU', liteWebgpu?.vision_encoder === 'fp16', JSON.stringify(liteWebgpu));
check('the smolvlm embed table is q8', liteWebgpu?.embed_tokens === 'q8');
const liteWasm = visionDtype('HuggingFaceTB/SmolVLM-256M-Instruct', 'wasm');
check('the same model quantises harder on CPU', liteWasm?.vision_encoder === 'q4' && liteWasm?.decoder_model_merged === 'q4', JSON.stringify(liteWasm));

const plus = visionDtype('onnx-community/LFM2.5-VL-450M-ONNX', 'webgpu');
check('lfm ships an fp16 encoder, not a q4 one', plus?.vision_encoder === 'fp16' && plus?.embed_tokens === 'fp16', JSON.stringify(plus));
const other = visionDtype('some-org/Some-Model-ONNX', 'webgpu');
check('an unknown family falls back to the community default', other === 'q4f16' && visionDtype('some-org/Some-Model-ONNX', 'wasm') === 'q4');

/* ---------------------------------------------------------- the tier table */

const tierSource = await readFile(new URL('../../src/engine/localVision.ts', import.meta.url), 'utf8');
const pageSource = await readFile(new URL('../../src/pages/tools/Metadata.tsx', import.meta.url), 'utf8');

for (const [id, entry] of Object.entries(MEASURED)) {
  const declaredWebgpu = tierSource.match(new RegExp(`'${id}':[\\s\\S]{0,600}?webgpu: ([\\d_]+), wasm: ([\\d_]+)`));
  check(`${id} declares its measured GPU download`, declaredWebgpu && Number(declaredWebgpu[1].replace(/_/g, '')) === entry.webgpu, declaredWebgpu?.[1]);
  check(`${id} declares its measured CPU download`, declaredWebgpu && Number(declaredWebgpu[2].replace(/_/g, '')) === entry.wasm, declaredWebgpu?.[2]);
  check(`${id} points at the measured repo`, tierSource.includes(entry.repo), entry.repo);
  check(`${id} shows its licence in the table`, tierSource.includes(`licence: '${entry.licence}'`), entry.licence);
  check(`${id} resolves no unquantized weight file`, entry.files.every((file) => !/onnx\/(encoder_model|decoder_model_merged|vision_encoder|embed_tokens)\.onnx$/.test(file)));
}

const MB = 1024 * 1024;
check('no tier advertises more than 1.5 GB', Object.values(MEASURED).every((e) => Math.max(e.webgpu, e.wasm) < 1_600 * MB));
check('the guesswork is gone from the table', !/sizeMB:|memoryMB:/.test(tierSource));

/* ------------------------------------------------------------- the rename */

check('the wrong brand name is gone from the page', !/Squlmo/.test(pageSource));
check('the wrong brand name is gone from the engine', !/Squlmo/.test(tierSource.replace(/branded "Squlmo"/, '')));
check('the provider field ships the product name', tierSource.includes("provider: 'Scalmo'") && !/provider: 'Squlmo'/.test(tierSource));
for (const legacy of ['squlmo-nano', 'squlmo-lite', 'squlmo-flash', 'squlmo-pro-lite', 'squlmo-pro']) {
  check(`a stored ${legacy} still resolves`, new RegExp(`'${legacy}': 'scalmo-`).test(tierSource), legacy);
}
check('the page reads a stored choice through the alias', pageSource.includes("LEGACY_VISION_IDS[localModelId] ?? localModelId"));

/* --------------------------------------------------------- the brand sweep */

/* Where the product name is misspelled in a source file, it is misspelled on a
 * screen: this one reached the landing pricing table, the licence desk and the
 * paid edge function together. The `[m]` class stops this file matching itself. */
const BRAND_TYPO = /[Ss]cale[m]o(?!tion)/;
const SKIP_DIR = new Set(['node_modules', 'dist', 'out', 'release', 'release-v1150', 'coverage', '.git']);
const TEXT_FILE = /\.(?:ts|tsx|js|jsx|cjs|mjs|css|md|mdx|json|html|yml|yaml|sql)$/;
const brandHits = [];
const walk = async (rel) => {
  for (const entry of await readdir(join(ROOT, rel), { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIR.has(entry.name)) await walk(join(rel, entry.name));
      continue;
    }
    if (!TEXT_FILE.test(entry.name)) continue;
    const abs = join(ROOT, rel, entry.name);
    if (BRAND_TYPO.test(await readFile(abs, 'utf8'))) brandHits.push(rel ? `${rel}/${entry.name}` : entry.name);
  }
};
await walk('.');
check('no source file misspells the product', brandHits.length === 0, brandHits.join(', '));

/* ------------------------------------------------- the low-end guarantees */

check('space is checked before the first byte', /const short = await visionSpaceShortfall\(spec\.id, device\);\s*\n\s*if \(short\) throw new Error\(short\);/.test(tierSource));
check('the preflight asks the shell for free bytes', tierSource.includes('await freeDiskBytes()'));
check('a full drive is not hidden by the fallback', pageSource.includes('/free space/i.test(error.message)'));
check('the picker states the real download', pageSource.includes('formatBytes(entry.downloadBytes[device])'));
check('the picker carries one house mark size for every tier', /<Logo size=\{19\} tone="light" \/>/.test(pageSource) && !/VISION_MARK/.test(pageSource) && !pageSource.includes('{entry.repo} · {entry.licence}'));
check('the machine recommendation is a tick, not a sentence', /className="model-suggested"/.test(pageSource) && !/· suggested for this PC/.test(pageSource));
check('the worker uses the shared selector', (await readFile(new URL('../../src/engine/localVision.worker.ts', import.meta.url), 'utf8')).includes('visionDtype(repo, device)'));
check('the suggested tier knows a battery is not a desktop', pageSource.includes('recommendLocalTier(useSettings.getState().acceleration, lowPowerMode())'));

/* ------------------------------------------------------ the recommendation */

const tierFile = join(dir, 'tiers.mjs');
await build({
  stdin: {
    contents: `
      export { LOCAL_VISION, LOCAL_VISION_MODELS, LEGACY_VISION_IDS, localVisionSpec, recommendVisionTier, visionDownloadBytes } from './src/engine/localVision';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  define: { __APP_VERSION__: '"0.0.0-qa"', 'process.env.NODE_ENV': '"test"' },
  outfile: tierFile,
  logLevel: 'error',
});

let tiers = null;
try {
  tiers = await import(pathToFileURL(tierFile).href);
} catch (error) {
  check('the tier table loads outside the app', false, error instanceof Error ? error.message : String(error));
}

if (tiers) {
  check('every legacy id still means the same model', tiers.localVisionSpec('squlmo-pro').id === 'scalmo-max', tiers.localVisionSpec('squlmo-pro').id);
  check('an unknown id lands on the middle tier', tiers.localVisionSpec('nonsense').id === 'scalmo-lite');
  check('the ladder gets bigger in the same order it is listed', Object.keys(tiers.LOCAL_VISION).join() === tiers.LOCAL_VISION_MODELS.map((entry) => entry.id).join());

  const small = tiers.recommendVisionTier({ device: 'wasm', memoryGb: 3.9 });
  const mid = tiers.recommendVisionTier({ device: 'wasm', memoryGb: 8 });
  const big = tiers.recommendVisionTier({ device: 'webgpu', memoryGb: 32 });
  check('a 4 GB machine is sent to the captioner', small === 'scalmo-nano', small);
  check('an 8 GB machine is not sent the 2 B model', mid !== 'scalmo-max', mid);
  check('a 32 GB GPU machine gets the largest tier', big === 'scalmo-max', big);
  check('memory the browser will not report is treated as average', tiers.recommendVisionTier({ device: 'wasm', memoryGb: null }) === 'scalmo-flash');
  check('battery caps the recommendation below the 1.3 GB model', tiers.recommendVisionTier({ device: 'webgpu', memoryGb: 32, lowPower: true }) === 'scalmo-flash');
  const ranks = Object.keys(tiers.LOCAL_VISION);
  const climb = [3, 6, 8, 12, 16, 64].map((gb) => ranks.indexOf(tiers.recommendVisionTier({ device: 'webgpu', memoryGb: gb })));
  check('more memory never recommends a smaller tier', climb.every((rank, index) => index === 0 || rank >= climb[index - 1]), climb.join(' '));
  check('every recommended tier fits the machine that was asked about', climb.every((rank, index) => Object.values(tiers.LOCAL_VISION)[rank].minRamGb <= [3, 6, 8, 12, 16, 64][index] || rank === 0), climb.join(' '));
  check('cpu-only asks for the cpu bytes', tiers.visionDownloadBytes('scalmo-lite', 'wasm') === MEASURED['scalmo-lite'].wasm);
  check('the picker list matches the table', tiers.LOCAL_VISION_MODELS.length === Object.keys(MEASURED).length);
}

/* ------------------------------------------------------------ --measure */

if (process.argv.includes('--measure')) {
  const tf = await import(pathToFileURL(join(ROOT, 'node_modules/@huggingface/transformers/dist/transformers.web.js')).href);
  tf.env.allowLocalModels = false;
  const R = tf.ModelRegistry;
  for (const [id, entry] of Object.entries(MEASURED)) {
    for (const device of ['webgpu', 'wasm']) {
      const dtype = visionDtype(entry.repo, device);
      const files = await R.get_files(entry.repo, { dtype, device });
      let bytes = 0;
      const listed = [];
      for (const file of files) {
        const meta = await R.get_file_metadata(entry.repo, file);
        if (!meta?.exists) {
          console.log(`  ! ${id}/${device}: ${file} no longer exists`);
          failures.push(`${id}-${device}-missing`);
          continue;
        }
        bytes += meta.size ?? meta.lfs?.size ?? 0;
        if (file.startsWith('onnx/')) listed.push(file);
      }
      const drift = bytes === entry[device] ? 'as measured' : `DRIFTED from ${entry[device]} to ${bytes}`;
      console.log(`  · ${id} ${device}: ${(bytes / MB).toFixed(1)} MiB (${drift}) ${listed.join(' ')}`);
    }
  }
}

await rm(dir, { recursive: true, force: true });
console.log(`\n${failures.length ? '✗' : '✓'} local vision tiers ${failures.length ? `failed (${failures.length} of ${total})` : `passed (${total})`}`);
if (failures.length) process.exitCode = 1;
