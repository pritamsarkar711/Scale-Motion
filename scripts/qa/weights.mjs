#!/usr/bin/env node
/**
 * Model weight reads.
 *
 * A video hands the same model to the session layer once per frame. Building the
 * session is correctly cached; reading the weight file is the part that used to
 * happen every single time, which for a 65 MB model and a 300-frame clip is
 * ~19 GB of storage traffic for bytes that were already in memory.
 *
 * This runs the real session cache against a stubbed ONNX Runtime and counts how
 * often the weight loader is asked for bytes.
 *
 *   node scripts/qa/weights.mjs
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-weights-'));
const failures = [];
let total = 0;
const check = (name, condition, detail = '') => {
  total++;
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};

// The stub records every session it creates and hands back a fresh counter, so a
// test can prove what the cache did rather than trusting a comment.
const OUTFILE = join(dir, 'app.mjs');
await build({
  stdin: { contents: `export * from './src/engine/onnx';`, resolveDir: ROOT, loader: 'ts' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outfile: OUTFILE,
  logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"test"' },
  plugins: [
    {
      name: 'onnxruntime-stub',
      setup(b) {
        b.onResolve({ filter: /^onnxruntime-web/ }, (args) => ({ path: args.path, namespace: 'ort' }));
        b.onLoad({ filter: /.*/, namespace: 'ort' }, () => ({
          loader: 'js',
          contents: `
            globalThis.__ort ??= { creates: [], releases: [] };
            export const env = { logLevel: 'error', wasm: {} };
            export class InferenceSession {
              static async create(bytes, options) {
                const text = String.fromCharCode(...Array.from(bytes).slice(0, 8));
                if (text.includes('INVALID')) throw new Error('load failed');
                const id = globalThis.__ort.creates.length + 1;
                globalThis.__ort.creates.push({ id, bytes: text, providers: (options?.executionProviders || []).join('+') });
                return {
                  inputNames: ['input'],
                  outputNames: ['output'],
                  inputMetadata: [{ dimensions: [1, 3, 0, 0] }],
                  async release() { globalThis.__ort.releases.push(id); },
                };
              }
            }
            export default { env, InferenceSession };
          `,
        }));
      },
    },
  ],
});

// Node's own `navigator` has no `gpu`, which keeps every open on the WASM path.
const onnx = await import(pathToFileURL(OUTFILE).href);
const ort = globalThis.__ort;

let reads = 0;
const bytes = (tag) => new Uint8Array([...`${tag}`].map((c) => c.charCodeAt(0)));
const loader = async (tag) => {
  reads++;
  return bytes(tag);
};

/* ------------------------------------------------------- one read per job */
const first = await onnx.openSession('realesrgan-x4', () => loader('AAA'), { preferGpu: false });
check('the first session asks for the weights', reads === 1, `reads=${reads}`);
check('the session reports the WASM backend', first.backend === 'wasm', first.backend);
check('the input name comes from the model', first.inputName === 'input', first.inputName);
check('a loaded model reports a live session', onnx.hasSession('realesrgan-x4') === true);

// 29 more frames through the same call path.
let reused = 0;
for (let frame = 0; frame < 29; frame++) {
  const entry = await onnx.openSession('realesrgan-x4', () => loader('AAA'), { preferGpu: false });
  if (entry === first) reused++;
}
check('a 30-frame job still reads the weights once', reads === 1, `reads=${reads}`);
check('every frame gets the same session', reused === 29 && ort.creates.length === 1, `reused=${reused} sessions=${ort.creates.length}`);

/* ------------------------------------------------------------ independence */
const other = await onnx.openSession(' realesrgan-anime', () => loader('BBB'), { preferGpu: false });
check('a different model reads its own weights', reads === 2, `reads=${reads}`);
check('a different model gets its own session', other !== first);
check('the second model does not reuse the first bytes', ort.creates[1].bytes === 'BBB', ort.creates[1].bytes);

/* ------------------------------------------------------- static bytes work */
const direct = await onnx.openSession('static', bytes('CCC'), { preferGpu: false });
check('a caller that already has the bytes still works', direct !== other && ort.creates[2].bytes === 'CCC', ort.creates[2]?.bytes);
check('static bytes are not re-read for a cache hit', (await onnx.openSession('static', async () => { reads += 100; return bytes('X'); }, { preferGpu: false })) === direct);
check('the loader is never called on a cache hit', reads === 2, `reads=${reads}`);

/* ------------------------------------------------------ release + reclaim */
await onnx.releaseSession('realesrgan-x4');
check('a released session stops claiming to be live', onnx.hasSession('realesrgan-x4') === false);
check('releasing the session releases the runtime', ort.releases.includes(1), JSON.stringify(ort.releases));
await onnx.openSession('realesrgan-x4', () => loader('AAA2'), { preferGpu: false });
check('a released model reads its weights again', reads === 3, `reads=${reads}`);
check('the reopened session is a new runtime session', ort.creates.length === 4, `sessions=${ort.creates.length}`);

await onnx.releaseAll();
check('everything can be dropped at once', onnx.hasSession('static') === false && ort.releases.length === 4, JSON.stringify(ort.releases));

/* --------------------------------------------------------- failure paths */
let threw = false;
try {
  await onnx.openSession('broken', async () => bytes('INVALID!'), { preferGpu: false });
} catch {
  threw = true;
}
check('a model that cannot be read fails the open', threw);
check('a failed open leaves no session behind', onnx.hasSession('broken') === false);
const recovered = await onnx.openSession('broken', () => loader('GOOD'), { preferGpu: false });
check('the same key can be opened after a failure', recovered.inputName === 'input' && ort.creates.at(-1).bytes === 'GOOD', ort.creates.at(-1)?.bytes);

let loaderThrew = false;
try {
  await onnx.openSession('missing', async () => {
    throw new Error('Model is not installed on this device.');
  }, { preferGpu: false });
} catch (error) {
  loaderThrew = /not installed/.test(String(error?.message));
}
check('a failing loader surfaces its own reason', loaderThrew);
check('a failing loader caches nothing', onnx.hasSession('missing') === false);

/* ------------------------------------------------------- the call sites */
for (const [file, label] of [['src/engine/upscale.ts', 'upscaler'], ['src/engine/bg.ts', 'background remover']]) {
  const source = await readFile(join(ROOT, file), 'utf8');
  check(`${label}: weights are handed over as a lazy read`, /openSession\(\s*model\.id,\s*\(\)\s*=>\s*loadWeights\(model\)/.test(source));
  check(`${label}: no up-front weight read remains`, !/const bytes = await loadWeights\(model\);/.test(source));
}
const video = await readFile(join(ROOT, 'src/state/videoUpscaleSession.ts'), 'utf8');
check('the video path goes through the per-frame upscale call', /await upscaleCanvas\(frame, model/.test(video));

await rm(dir, { recursive: true, force: true });
console.log(`\n${failures.length ? '✗' : '✓'} weight-read checks ${failures.length ? `failed (${failures.length} of ${total})` : `passed (${total})`}`);
if (failures.length) process.exitCode = 1;
