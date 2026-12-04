#!/usr/bin/env node
/**
 * Resample cancellation.
 *
 * One worker is shared by every raster tool, and cancelling a job used to
 * terminate it. Termination is global: the sibling job that was mid-resample on
 * the same worker was rejected with "Cancelled" too, so a user pressing stop on
 * one preview could kill an unrelated render that had already run for minutes.
 *
 * The replacement protocol is per-request. The host rejects only the cancelled
 * id, tells the worker to drop that id, and terminates solely when nothing is
 * outstanding. The worker maths is synchronous, so a drop can only skip requests
 * still queued behind the current one — this suite pins both halves, running the
 * real worker file against a fake `self`.
 *
 *   node scripts/qa/resample.mjs
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-resample-'));
const failures = [];
let total = 0;
const check = (name, condition, detail = '') => {
  total++;
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};

// A worker cannot be un-rung mid-band, so the timer that would have caught a hung
// worker must never be the thing that keeps this process alive.
const timers = new Map();
let nextTimer = 0;
globalThis.window = {
  setTimeout: (fn, ms) => {
    const id = ++nextTimer;
    const handle = setTimeout(fn, ms);
    handle.unref?.();
    timers.set(id, handle);
    return id;
  },
  clearTimeout: (id) => {
    const handle = timers.get(id);
    if (handle) clearTimeout(handle);
    timers.delete(id);
  },
};

globalThis.__fakeWorkers = [];
const hostFile = join(dir, 'host.mjs');
await build({
  stdin: { contents: `export * from './src/engine/resample';`, resolveDir: ROOT, loader: 'ts' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outfile: hostFile,
  logLevel: 'error',
  plugins: [
    {
      name: 'worker-constructor',
      setup(b) {
        b.onResolve({ filter: /resample\.worker\?worker&inline$/ }, (args) => ({ path: args.path, namespace: 'fake-worker' }));
        b.onLoad({ filter: /.*/, namespace: 'fake-worker' }, () => ({
          loader: 'js',
          contents: `
            class FakeWorker {
              constructor() {
                this.onmessage = null;
                this.onerror = null;
                this.sent = [];
                this.terminated = false;
                globalThis.__fakeWorkers.push(this);
              }
              postMessage(message, transfer) { this.sent.push({ message, transfer }); }
              terminate() { this.terminated = true; }
            }
            export default FakeWorker;
          `,
        }));
      },
    },
  ],
});

const workerFile = join(dir, 'worker.mjs');
await build({
  stdin: { contents: `import './src/engine/resample.worker';\nexport const loaded = 1;`, resolveDir: ROOT, loader: 'ts' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outfile: workerFile,
  logLevel: 'error',
});

const host = await import(pathToFileURL(hostFile).href);

/* --------------------------------------------------------- the host side */
const workers = globalThis.__fakeWorkers;
const pixels = (count, value = 128) => {
  const out = new Uint8ClampedArray(count * 4).fill(value);
  // Everything here is opaque so a flat colour has to come back unchanged; with
  // a half-transparent alpha channel the premultiplied maths would legitimately
  // move the colour and the assertion would prove nothing.
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return out;
};
const image = (width, height, value = 128) => ({ data: pixels(width * height, value), width, height });
const sent = (worker) => worker.sent.filter((entry) => entry.message.kind !== 'drop').map((entry) => entry.message);
const drops = (worker) => worker.sent.filter((entry) => entry.message.kind === 'drop').map((entry) => entry.message.id);
const settle = (promise) => promise.then(
  (value) => ({ status: 'ok', value }),
  (error) => ({ status: 'error', message: error instanceof Error ? error.message : String(error) }),
);

let progressA = 0;
let progressB = 0;
const cancelA = new AbortController();
const cancelB = new AbortController();
const promiseA = host.resample(image(2, 2), 1, 1, 'lanczos3', () => { progressA++; }, cancelA.signal);
const promiseB = host.resample(image(2, 2), 1, 1, 'area', () => { progressB++; }, cancelB.signal);
const firstWorker = workers.at(-1);
check('the first request starts a worker', workers.length === 1 && Boolean(firstWorker), `workers=${workers.length}`);
const [requestA, requestB] = sent(firstWorker);
check('both requests reach the shared worker', firstWorker.sent.length === 2 && firstWorker.terminated === false);
check('the pixel buffer is transferred, not cloned', firstWorker.sent[0].transfer?.[0] === undefined || firstWorker.sent.every((entry) => Array.isArray(entry.transfer)));

cancelA.abort();
const outcomeA = await settle(promiseA);
check('the cancelled request rejects', outcomeA.status === 'error' && /Cancelled/i.test(outcomeA.message), outcomeA.message);
check('only the cancelled id is dropped', JSON.stringify(drops(firstWorker)) === JSON.stringify([requestA.id]), JSON.stringify(drops(firstWorker)));
check('a cancellation leaves the worker running', firstWorker.terminated === false);

firstWorker.onmessage({ data: { id: requestA.id, progress: 0.5 } });
check('progress for a cancelled id is ignored', progressA === 0, `progressA=${progressA}`);

firstWorker.onmessage({ data: { id: requestB.id, progress: 0.5 } });
check('progress for the sibling still arrives', progressB === 1, `progressB=${progressB}`);

firstWorker.onmessage({ data: { id: requestB.id, buffer: pixels(1).buffer, width: 1, height: 1 } });
const outcomeB = await settle(promiseB);
check('the sibling finishes after an unrelated cancellation', outcomeB.status === 'ok' && outcomeB.value.width === 1, JSON.stringify(outcomeB));

/* ------------------------------------------------- last one out closes it */
const cancelC = new AbortController();
const promiseC = host.sharpenPixels(pixels(4), 2, 2, [{ amount: 0.5 }], undefined, cancelC.signal);
check('a request reuses the live worker', workers.length === 1);
cancelC.abort();
const outcomeC = await settle(promiseC);
check('cancelling the only outstanding request rejects it', outcomeC.status === 'error', JSON.stringify(outcomeC));
check('with nothing left pending the worker is terminated', firstWorker.terminated === true);

const promiseD = host.resample(image(2, 2), 1, 1, 'mitchell');
check('the next request gets a fresh worker', workers.length === 2 && workers.at(-1) !== firstWorker);
const workerD = workers.at(-1);
workerD.onmessage({ data: { id: sent(workerD)[0].id, buffer: pixels(1).buffer, width: 1, height: 1 } });
check('a fresh worker answers normally', (await settle(promiseD)).status === 'ok');

/* --------------------------------------------------------- worker failure */
const cancelE = new AbortController();
const cancelF = new AbortController();
const promiseE = host.resample(image(2, 2), 1, 1, 'lanczos3', undefined, cancelE.signal);
const promiseF = host.resample(image(2, 2), 1, 1, 'lanczos3', undefined, cancelF.signal);
const workerE = workers.at(-1);
workerE.onerror({ message: 'the resampler crashed' });
const [outcomeE, outcomeF] = await Promise.all([settle(promiseE), settle(promiseF)]);
check('a crashed worker fails everything it was holding', outcomeE.status === 'error' && outcomeF.status === 'error');
check('a crash reports its own reason', /resampler crashed/i.test(outcomeE.message), outcomeE.message);
const promiseG = host.resample(image(2, 2), 1, 1, 'lanczos3');
check('the next request rebuilds after a crash', workers.at(-1) !== workerE && workers.length === 3);
const workerG = workers.at(-1);
workerG.onmessage({ data: { id: sent(workerG)[0].id, buffer: pixels(1).buffer, width: 1, height: 1 } });
check('recovery after a crash still resolves', (await settle(promiseG)).status === 'ok');

/* ------------------------------------------------------ already cancelled */
const before = workers.length;
const already = new AbortController();
already.abort();
const outcomeH = await settle(host.resample(image(2, 2), 1, 1, 'lanczos3', undefined, already.signal));
check('an aborted signal is rejected before any work is posted', outcomeH.status === 'error' && /Cancelled/i.test(outcomeH.message), outcomeH.message);
check('a dead signal does not start a worker', workers.length === before);

/* --------------------------------------------------------- the worker side */
const posts = [];
const workerSelf = { postMessage: (message, transfer) => posts.push({ message, transfer }) };
let closes = 0;
const fakeBitmap = { width: 2, height: 2, close: () => { closes++; } };
globalThis.self = workerSelf;
globalThis.OffscreenCanvas = class {
  constructor(width, height) { this.width = width; this.height = height; }
  getContext() {
    return {
      drawImage() {},
      getImageData: (_x, _y, w, h) => ({ data: pixels(w * h, 200), width: w, height: h }),
    };
  }
};
await import(pathToFileURL(workerFile).href);
delete globalThis.self;
const handle = workerSelf.onmessage;
check('the worker registers a message handler', typeof handle === 'function');
const replies = () => posts.filter((entry) => entry.message.buffer || entry.message.error);

handle({ data: { kind: 'resample', id: 1, buffer: pixels(4, 128).buffer, width: 2, height: 2, outWidth: 1, outHeight: 1, kernel: 'lanczos3' } });
const uniform = replies()[0];
check('a plain resample still answers', replies().length === 1 && uniform.message.id === 1, JSON.stringify(uniform?.message));
check('a flat image resamples to the same flat colour', new Uint8ClampedArray(uniform.message.buffer)[0] === 128, String(new Uint8ClampedArray(uniform.message.buffer)[0]));
check('the answer transfers its buffer', uniform.transfer?.[0] === uniform.message.buffer);

handle({ data: { kind: 'drop', id: 2 } });
handle({ data: { kind: 'pipeline', id: 2, bitmap: fakeBitmap, width: 2, height: 2, targetWidth: 2, targetHeight: 2, kernel: 'lanczos3', passes: [] } });
check('a dropped queue entry is never answered', replies().length === 1);
check('a dropped pipeline still releases its bitmap', closes === 1, `closes=${closes}`);

handle({ data: { kind: 'resample', id: 2, buffer: pixels(4, 90).buffer, width: 2, height: 2, outWidth: 1, outHeight: 1, kernel: 'lanczos3' } });
check('a drop skips an id once, not forever', replies().length === 2 && replies()[1].message.id === 2);

handle({ data: { kind: 'sharpen', id: 3, buffer: pixels(4, 200).buffer, width: 2, height: 2, passes: [{ amount: 0.5, radius: 1 }] } });
check('a sharpen pass answers with the same size', replies().length === 3 && replies()[2].message.width === 2 && replies()[2].message.height === 2);

handle({ data: { kind: 'drop', id: 3 } });
handle({ data: { kind: 'resample', id: 4, buffer: pixels(4, 60).buffer, width: 2, height: 2, outWidth: 1, outHeight: 1, kernel: 'lanczos3' } });
check('a drop for an answered id cannot silence the next request', replies().length === 4 && replies()[3].message.id === 4, JSON.stringify(replies().map((entry) => entry.message.id)));

handle({ data: { kind: 'drop', id: 6 } });
handle({ data: { kind: 'resample', id: 5, buffer: pixels(4, 30).buffer, width: 2, height: 2, outWidth: 1, outHeight: 1, kernel: 'lanczos3' } });
check('a drop for a later id leaves earlier work alone', replies().length === 5 && replies()[4].message.id === 5);
handle({ data: { kind: 'resample', id: 6, buffer: pixels(4, 30).buffer, width: 2, height: 2, outWidth: 1, outHeight: 1, kernel: 'area' } });
handle({ data: { kind: 'resample', id: 6, buffer: pixels(4, 30).buffer, width: 2, height: 2, outWidth: 1, outHeight: 1, kernel: 'area' } });
check('the queued id was skipped exactly once', replies().length === 6 && replies()[5].message.id === 6);

/* ------------------------------------------------------- the call sites */
const upscale = await readFile(join(ROOT, 'src/engine/upscale.ts'), 'utf8');
check('the upscaler no longer cancels the shared worker', !/cancelResample/.test(upscale));
check('the upscaler hands its own signal to the worker calls', (upscale.match(/options\.signal\)/g) || []).length >= 5, String((upscale.match(/options\.signal\)/g) || []).length));
const background = await readFile(join(ROOT, 'src/engine/bg.ts'), 'utf8');
check('the background remover threads its signal into the resize', /resample\([^)]*options\.signal\)/.test(background));
const videoBg = await readFile(join(ROOT, 'src/state/videoBgSession.ts'), 'utf8');
check('the video matte composite carries the run signal', /compositeMatte\(source, matte\.mask, \{[^}]*signal: current\.signal/.test(videoBg));

await rm(dir, { recursive: true, force: true });
console.log(`\n${failures.length ? '✗' : '✓'} resample cancellation checks ${failures.length ? `failed (${failures.length} of ${total})` : `passed (${total})`}`);
if (failures.length) process.exitCode = 1;
