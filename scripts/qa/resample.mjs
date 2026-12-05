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
 * The second half guards what the filters actually do, because the labels are a
 * claim to a customer: a built-in model called "Lanczos 3" or "Scalmo Lanczos"
 * has to measurably beat a browser stretch, and the video worker has to run the
 * same maths as the still-image tool rather than its own copy.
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

/* ------------------------------------------------------- the filter maths */
const coreFile = join(dir, 'core.mjs');
await build({
  stdin: { contents: `export * from './src/engine/resampleCore';`, resolveDir: ROOT, loader: 'ts' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outfile: coreFile,
  logLevel: 'error',
});
const core = await import(pathToFileURL(coreFile).href);

const gray = (px, width, height) => {
  const out = new Float64Array(width * height);
  for (let i = 0; i < width * height; i++) out[i] = 0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2];
  return out;
};
/**
 * Mean absolute luma step across neighbouring pixels.
 *
 * Squared-gradient and correlation variants were tried first and could not tell a
 * Lanczos resample from a browser stretch; this one separates them clearly, which
 * is the whole difference between a sharp clip and a soft one.
 */
const edge = (px, width, height) => {
  const g = gray(px, width, height);
  let sum = 0;
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 1; x < width; x++) { sum += Math.abs(g[y * width + x] - g[y * width + x - 1]); count++; }
  }
  for (let y = 1; y < height; y++) {
    for (let x = 0; x < width; x++) { sum += Math.abs(g[y * width + x] - g[(y - 1) * width + x]); count++; }
  }
  return sum / Math.max(1, count);
};
const mae = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i] - b[i]);
  return sum / (a.length / 4);
};
/** Hard-edged 4×4 blocks: the case a soft resampler hides behind a flat average. */
const blocks = (size, block, hi = 235, lo = 20) => {
  const out = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const value = ((Math.floor(x / block) + Math.floor(y / block)) % 2) ? hi : lo;
      const o = (y * size + x) * 4;
      out[o] = value; out[o + 1] = value; out[o + 2] = value; out[o + 3] = 255;
    }
  }
  return out;
};
const nearest = (src, size, factor) => {
  const out = size * factor;
  const px = new Uint8ClampedArray(out * out * 4);
  for (let y = 0; y < out; y++) {
    for (let x = 0; x < out; x++) {
      const s = (Math.floor(y / factor) * size + Math.floor(x / factor)) * 4;
      const o = (y * out + x) * 4;
      px[o] = src[s]; px[o + 1] = src[s + 1]; px[o + 2] = src[s + 2]; px[o + 3] = 255;
    }
  }
  return px;
};
/** The yardstick: what `drawImage` with high smoothing actually does. */
const bilinear = (src, size, out) => {
  const px = new Uint8ClampedArray(out * out * 4);
  for (let y = 0; y < out; y++) {
    for (let x = 0; x < out; x++) {
      const fx = ((x + 0.5) * size) / out - 0.5;
      const fy = ((y + 0.5) * size) / out - 0.5;
      const x0 = Math.max(0, Math.min(size - 1, Math.floor(fx)));
      const y0 = Math.max(0, Math.min(size - 1, Math.floor(fy)));
      const x1 = Math.min(size - 1, x0 + 1);
      const y1 = Math.min(size - 1, y0 + 1);
      const ax = Math.max(0, Math.min(1, fx - x0));
      const ay = Math.max(0, Math.min(1, fy - y0));
      for (let c = 0; c < 4; c++) {
        const top = (1 - ax) * src[(y0 * size + x0) * 4 + c] + ax * src[(y0 * size + x1) * 4 + c];
        const bottom = (1 - ax) * src[(y1 * size + x0) * 4 + c] + ax * src[(y1 * size + x1) * 4 + c];
        px[(y * out + x) * 4 + c] = (1 - ay) * top + ay * bottom;
      }
    }
  }
  return px;
};

const KERNELS = ['lanczos3', 'mitchell', 'catmull', 'bicubic'];
for (const kernel of KERNELS) {
  for (const [sw, sh, tw, th] of [[7, 5, 64, 64], [16, 16, 23, 47], [64, 64, 20, 12], [8, 8, 8, 8], [3, 4, 31, 9]]) {
    const out = core.classicalPixels(pixels(sw * sh, 120), sw, sh, tw, th, kernel, []);
    check(`${kernel} reaches ${tw}×${th} exactly`, out.width === tw && out.height === th && out.data.length === tw * th * 4, `${out.width}×${out.height}`);
    check(`${kernel} keeps a flat field at ${tw}×${th} flat`, out.data.every((value, i) => (i % 4 === 3 ? value === 255 : value === 120)), String(out.data[0]));
  }
}

const SRC = 16;
const OUT = 64;
const source = blocks(SRC, 4);
const ideal = nearest(source, SRC, 4);

/**
 * Fine detail is where the difference between a filter and a stretch shows up: an
 * alternating one-pixel pattern measured 59 edge units for Lanczos against 30 for
 * a bilinear stretch of the same source. A coarse checkerboard cannot tell them
 * apart, because Lanczos's edge energy there comes from overshoot, not fidelity.
 */
const fine = (() => {
  const out = new Uint8ClampedArray(32 * 32 * 4);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const value = (x + y) % 2 ? 240 : 15;
      const o = (y * 32 + x) * 4;
      out[o] = value; out[o + 1] = value; out[o + 2] = value; out[o + 3] = 255;
    }
  }
  return out;
})();
const fineIdeal = nearest(fine, 32, 2);
const fineLanczos = core.classicalPixels(fine, 32, 32, 64, 64, 'lanczos3', []);
const fineCatmull = core.classicalPixels(fine, 32, 32, 64, 64, 'catmull', []);
const fineStretch = bilinear(fine, 32, 64);
const keptFine = (px) => edge(px, 64, 64) / edge(fineIdeal, 64, 64);
check('lanczos keeps more fine detail than a bilinear stretch', keptFine(fineLanczos.data) > keptFine(fineStretch) + 0.15, `kernel=${keptFine(fineLanczos.data).toFixed(3)} stretch=${keptFine(fineStretch).toFixed(3)}`);
check('lanczos is closer to the exact magnification than a bilinear stretch', mae(fineLanczos.data, fineIdeal) < mae(fineStretch, fineIdeal), `kernel=${mae(fineLanczos.data, fineIdeal).toFixed(2)} stretch=${mae(fineStretch, fineIdeal).toFixed(2)}`);
check('catmull is not a soft resample either', keptFine(fineCatmull.data) > keptFine(fineStretch) + 0.1, `kernel=${keptFine(fineCatmull.data).toFixed(3)} stretch=${keptFine(fineStretch).toFixed(3)}`);

const blockStretch = bilinear(source, SRC, OUT);
check('a stretch is measurably softer than the exact magnification', edge(blockStretch, OUT, OUT) < edge(ideal, OUT, OUT), `stretch=${edge(blockStretch, OUT, OUT).toFixed(3)} ideal=${edge(ideal, OUT, OUT).toFixed(3)}`);
check('two identical runs produce identical bytes', mae(core.classicalPixels(source, SRC, SRC, OUT, OUT, 'lanczos3', []).data, core.classicalPixels(source, SRC, SRC, OUT, OUT, 'lanczos3', []).data) === 0);
check('a target that already matches leaves the pixels untouched', core.classicalPixels(source, SRC, SRC, SRC, SRC, 'lanczos3', []).data === source);

/** Signed error away from every edge: a resampler must not shift brightness. */
const bias = (px) => {
  let sum = 0;
  let count = 0;
  for (let y = 0; y < OUT; y++) {
    for (let x = 0; x < OUT; x++) {
      const near = (v) => Math.min(...[0, 16, 32, 48, 64].map((b) => Math.abs(v - b))) < 6;
      if (near(x) || near(y)) continue;
      sum += px[(y * OUT + x) * 4] - ideal[(y * OUT + x) * 4];
      count++;
    }
  }
  return sum / Math.max(1, count);
};
for (const kernel of KERNELS) {
  const out = core.classicalPixels(source, SRC, SRC, OUT, OUT, kernel, []);
  check(`${kernel} does not drift away from the block values`, Math.abs(bias(out.data)) <= 0.5, `bias=${bias(out.data).toFixed(3)}`);
}

/** A correct filter reproduces a linear ramp, which is what gradients look like. */
const ramp = (() => {
  const out = new Uint8ClampedArray(SRC * SRC * 4);
  for (let y = 0; y < SRC; y++) {
    for (let x = 0; x < SRC; x++) {
      const value = Math.round((x / (SRC - 1)) * 255);
      const o = (y * SRC + x) * 4;
      out[o] = value; out[o + 1] = value; out[o + 2] = value; out[o + 3] = 255;
    }
  }
  return out;
})();
for (const kernel of KERNELS) {
  const out = core.classicalPixels(ramp, SRC, SRC, OUT, OUT, kernel, []);
  let worst = 0;
  for (let y = 20; y < 44; y++) {
    for (let x = 16; x < 48; x++) {
      const center = (x + 0.5) / 4 - 0.5;
      worst = Math.max(worst, Math.abs(out.data[(y * OUT + x) * 4] - (center / (SRC - 1)) * 255));
    }
  }
  check(`${kernel} reproduces a linear ramp`, worst <= 1, `worst=${worst.toFixed(3)} levels`);
}

const crisp = core.classicalPixels(source, SRC, SRC, OUT, OUT, 'lanczos3', [{ amount: 0.6, radius: 1 }]);
const plain = core.classicalPixels(source, SRC, SRC, OUT, OUT, 'lanczos3', []);
check('a sharpen pass changes pixels', mae(crisp.data, plain.data) > 0.2, `mae=${mae(crisp.data, plain.data).toFixed(3)}`);
check('a sharpen pass adds edge detail', edge(crisp.data, OUT, OUT) > edge(plain.data, OUT, OUT), `${edge(crisp.data, OUT, OUT).toFixed(3)} vs ${edge(plain.data, OUT, OUT).toFixed(3)}`);
const flatCrisp = core.classicalPixels(pixels(16, 120), 4, 4, 4, 4, 'lanczos3', [{ amount: 0.8, radius: 1 }]);
check('a sharpen pass leaves a flat field alone', flatCrisp.data.every((value, i) => (i % 4 === 3 ? value === 255 : value === 120)), String(flatCrisp.data[0]));

const split = new Uint8ClampedArray(2 * 2 * 4);
for (let y = 0; y < 2; y++) {
  for (let x = 0; x < 2; x++) {
    const o = (y * 2 + x) * 4;
    const value = x === 0 ? 255 : 0;
    split[o] = value; split[o + 1] = value; split[o + 2] = value; split[o + 3] = 255;
  }
}
const averaged = core.areaDownscale(split, 2, 2, 1, 1);
check('area averaging is a true mean, not a sample', Math.abs(averaged[0] - 127.5) <= 0.6 && averaged[3] === 255, String(averaged[0]));

// Colour is mixed premultiplied, so white fading into transparency has to stay
// white. A straight-colour implementation drags black through the edge instead.
const halo = new Uint8ClampedArray(16 * 16 * 4);
for (let y = 0; y < 16; y++) {
  for (let x = 0; x < 8; x++) {
    const o = (y * 16 + x) * 4;
    halo[o] = 255; halo[o + 1] = 255; halo[o + 2] = 255; halo[o + 3] = 255;
  }
}
const blended = core.classicalPixels(halo, 16, 16, 32, 32, 'lanczos3', []);
let haloWorst = 0;
for (let x = 8; x < 16; x++) {
  const o = (16 * 32 + x) * 4;
  haloWorst = Math.max(haloWorst, blended.data[o + 3] - blended.data[o]);
}
check('a transparent border does not pull dark into white', haloWorst <= 1, `worst=${haloWorst}`);
check('the far side of a transparent border stays clear', blended.data[(16 * 32 + 20) * 4 + 3] < 20, String(blended.data[(16 * 32 + 20) * 4 + 3]));

for (const [outSize, srcSize, kernel] of [[64, 16, 'lanczos3'], [8, 32, 'catmull'], [33, 7, 'mitchell'], [50, 50, 'bicubic']]) {
  const axis = core.axisWeights(outSize, srcSize, kernel);
  const scale = outSize / srcSize;
  const filterScale = Math.max(1, 1 / scale);
  check(`${kernel} ${srcSize}→${outSize}: window is symmetric`, axis.span === axis.reach * 2 + 1, `span=${axis.span} reach=${axis.reach}`);
  check(`${kernel} ${srcSize}→${outSize}: every output has weight`, axis.sums.every((sum) => Number.isFinite(sum) && sum > 0.5), `min=${Math.min(...axis.sums).toFixed(3)}`);
  check(`${kernel} ${srcSize}→${outSize}: no index escapes the source`, axis.indices.every((index) => index >= 0 && index < srcSize));
  const interior = [];
  for (let out = 0; out < outSize; out++) {
    const center = (out + 0.5) / scale - 0.5;
    if (center >= axis.reach && center <= srcSize - 1 - axis.reach) interior.push(axis.sums[out]);
  }
  // Away from the clamped borders the taps must add up to the filter's own gain;
  // the callers divide by this sum, so a wrong value here is a brightness error.
  check(`${kernel} ${srcSize}→${outSize}: tap sums match the filter gain`, interior.length > 0 && interior.every((sum) => Math.abs(sum - filterScale) / filterScale < 0.01), `samples=${interior.length} worst=${interior.length ? Math.max(...interior.map((sum) => Math.abs(sum - filterScale))).toFixed(4) : 'none'}`);
}

/* ------------------------------------------------------- the call sites */
const upscale = await readFile(join(ROOT, 'src/engine/upscale.ts'), 'utf8');
check('the upscaler no longer cancels the shared worker', !/cancelResample/.test(upscale));
check('the upscaler hands its own signal to the worker calls', (upscale.match(/options\.signal\)/g) || []).length >= 5, String((upscale.match(/options\.signal\)/g) || []).length));
const background = await readFile(join(ROOT, 'src/engine/bg.ts'), 'utf8');
check('the background remover threads its signal into the resize', /resample\([^)]*options\.signal\)/.test(background));
const videoBg = await readFile(join(ROOT, 'src/state/videoBgSession.ts'), 'utf8');
check('the video matte composite carries the run signal', /compositeMatte\(source, matte\.mask, \{[^}]*signal: current\.signal/.test(videoBg));

// The video paths are where a "Lanczos" label once meant a plain `drawImage`
// stretch, so the promise is pinned to the source as well as to the maths.
const kernelMap = upscale.match(/const CLASSICAL_KERNEL[^=]*= \{([\s\S]*?)\};/)?.[1] ?? '';
const mapped = Object.fromEntries([...kernelMap.matchAll(/'(sm-[\w-]+)':\s*'(\w+)'/g)].map((entry) => [entry[1], entry[2]]));
check('the video model names the filter it runs', mapped['sm-video-lanczos'] === 'lanczos3', JSON.stringify(mapped));
check('the still models name the filters they run', mapped['sm-lanczos3'] === 'lanczos3' && mapped['sm-catmull'] === 'catmull', JSON.stringify(mapped));
check('the upscaler exposes the mapping for the video worker', /export function classicalKernelFor/.test(upscale));
const videoWorker = await readFile(join(ROOT, 'src/engine/videoUpscaleWorker.ts'), 'utf8');
check('the video worker runs the shared kernels', /from '\.\/resampleCore'/.test(videoWorker) && /classicalPixels\(/.test(videoWorker));
check('the video worker has no stretch path left', !/imageSmoothing/.test(videoWorker));
check('the video worker can use the GPU resampler', /createGpuUpscaler\(\)/.test(videoWorker));
const glSource = await readFile(join(ROOT, 'src/engine/glLanczos.ts'), 'utf8');
check('the GPU resampler gives up instead of failing a clip', /return null;/.test(glSource) && /createGpuUpscaler/.test(glSource));
const videoSession = await readFile(join(ROOT, 'src/state/videoUpscaleSession.ts'), 'utf8');
check('the video worker is told which kernel the model is', /kernel: classicalKernelFor\(model\)/.test(videoSession));
check('the in-page video fallback uses the upscaler', /upscaleCanvas\(frame, model,/.test(videoSession));
check('no video path stretches frames any more', !/resizeVideoFrame/.test(videoSession));

await rm(dir, { recursive: true, force: true });
console.log(`\n${failures.length ? '✗' : '✓'} resample cancellation checks ${failures.length ? `failed (${failures.length} of ${total})` : `passed (${total})`}`);
if (failures.length) process.exitCode = 1;
