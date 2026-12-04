#!/usr/bin/env node
/**
 * The model vault.
 *
 * Installing a model can put a few hundred megabytes on the user's disk, and the
 * app used to trust whatever it downloaded forever: the digest branch in the
 * main process never ran because nothing supplied a checksum, `models:read`
 * handed back any bytes that were there, a folder deleted outside the app left a
 * tool promising a model it could not load, and removing a model kept its
 * compiled session alive.
 *
 * This drives the real vault against a fake desktop bridge and a fake browser
 * host (fetch + IndexedDB + webcrypto), plus the real session cache against a
 * stubbed ONNX Runtime, so the release on delete is observed rather than
 * asserted from a comment.
 *
 *   node scripts/qa/vault.mjs
 */
import { build } from 'esbuild';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-vault-'));
const failures = [];
let total = 0;
const check = (name, condition, detail = '') => {
  total++;
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};
const hex = (bytes) => createHash('sha256').update(bytes).digest('hex');
const later = (fn) => queueMicrotask(fn);

/* ----------------------------------------------------------- fake storage */

const local = new Map();
globalThis.localStorage = {
  getItem: (key) => (local.has(key) ? local.get(key) : null),
  setItem: (key, value) => local.set(key, String(value)),
  removeItem: (key) => local.delete(key),
};

/** Minimal IndexedDB: one store, callbacks fired on microtasks. */
const blobs = new Map();
globalThis.indexedDB = {
  open() {
    const storeNames = new Set();
    const db = {
      objectStoreNames: { contains: (name) => storeNames.has(name) },
      createObjectStore: (name) => storeNames.add(name),
      transaction() {
        const ops = [];
        const tx = { objectStore: () => ({
          put: (value, key) => { ops.push(() => blobs.set(key, value)); return {}; },
          get: (key) => {
            const request = { result: undefined };
            ops.push(() => { request.result = blobs.get(key) ?? null; later(() => request.onsuccess?.()); });
            return request;
          },
          delete: (key) => { ops.push(() => blobs.delete(key)); return {}; },
        }) };
        later(() => {
          for (const op of ops) op();
          tx.oncomplete?.();
        });
        return tx;
      },
    };
    const request = { result: db };
    later(() => request.onsuccess?.());
    return request;
  },
};

/** A streamed response for one weight file. */
const serve = (bytes) => () => ({
  ok: true,
  headers: { get: () => String(bytes.byteLength) },
  body: {
    getReader: () => {
      let sent = false;
      return { read: async () => (sent ? { done: true, value: undefined } : ((sent = true), { done: false, value: bytes })) };
    },
  },
});

/* --------------------------------------------------------- fake desktop */

const disk = new Map();
let scanFails = false;
const calls = { download: [], remove: [] };
globalThis.scaleMotion = {
  isDesktop: true,
  platform: 'win32',
  models: {
    list: async () => {
      if (scanFails) throw new Error('readdir failed');
      return [...disk.entries()].map(([id, entry]) => ({
        id,
        fileName: entry.fileName,
        url: entry.url ?? '',
        sha256: entry.sha256 ?? null,
        installedAt: '2026-12-04T00:00:00.000Z',
        installedBytes: entry.bytes,
        dir: `/models/${id}`,
      }));
    },
    download: async (payload) => {
      calls.download.push(payload);
      if (payload.fileName === 'broken.onnx') return { ok: false, error: 'Transfer interrupted: connection reset' };
      disk.set(payload.id, { fileName: payload.fileName, bytes: 4096, sha256: payload.sha256 ?? 'a'.repeat(64), url: payload.url });
      return { ok: true, path: `/models/${payload.id}/${payload.fileName}`, sha256: payload.sha256 ?? 'a'.repeat(64) };
    },
    read: async ({ id }) => {
      const entry = disk.get(id);
      if (!entry) throw new Error('Model file not found');
      return { fileName: entry.fileName, bytes: new Uint8Array(64) };
    },
    remove: async (id) => { calls.remove.push(id); disk.delete(id); return { ok: true }; },
    cancel: async () => ({ ok: true }),
    reveal: async () => ({ ok: true }),
    onProgress: () => () => {},
  },
  engines: { list: async () => [], install: async () => ({ ok: true }), remove: async () => ({ ok: true }) },
};

const OUTFILE = join(dir, 'app.mjs');
await build({
  stdin: {
    contents: `
      export * from './src/engine/vault';
      export * as onnx from './src/engine/onnx';
      export { MODELS } from './src/data/models';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  define: { __APP_VERSION__: '"0.0.0-qa"', 'process.env.NODE_ENV': '"test"' },
  outfile: OUTFILE,
  logLevel: 'error',
  plugins: [
    {
      name: 'onnxruntime-stub',
      setup(b) {
        // Every onnxruntime-web specifier, including the `?url` wasm/mjs imports.
        b.onResolve({ filter: /^onnxruntime-web/ }, (args) => ({ path: args.path, namespace: 'ort' }));
        b.onLoad({ filter: /.*/, namespace: 'ort' }, () => ({
          loader: 'js',
          contents: `
            globalThis.__ort ??= { creates: 0, releases: [] };
            export const env = { logLevel: 'error', wasm: {} };
            export class InferenceSession {
              static async create() {
                globalThis.__ort.creates += 1;
                const id = globalThis.__ort.creates;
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

const vault = await import(pathToFileURL(OUTFILE).href);

/* ------------------------------------------------------------ reconcile */

const onnxModel = vault.MODELS.find((model) => model.runtime === 'onnx' && model.files?.length);
const ncnnModel = vault.MODELS.find((model) => model.runtime === 'ncnn');
check('the catalogue has an onnx model to exercise', Boolean(onnxModel), onnxModel?.id);
check('the catalogue has an ncnn model to protect', Boolean(ncnnModel), ncnnModel?.id);

disk.set(onnxModel.id, { fileName: onnxModel.files[0].fileName, bytes: 12_345_678, sha256: 'b'.repeat(64) });
disk.set('stray-folder', { fileName: 'unknown.onnx', bytes: 1, sha256: null });
vault.useVault.getState().markInstalled(ncnnModel.id, [`${ncnnModel.id}.bin`]);

await vault.reconcileInstalled();
check('a model on disk is installed even when local storage forgot', vault.isModelReady(onnxModel) === true);
check('the measured file size is kept, not the catalogue estimate', vault.modelRecord(onnxModel.id)?.bytes === 12_345_678, JSON.stringify(vault.modelRecord(onnxModel.id)));
check('the recorded digest is kept', vault.modelRecord(onnxModel.id)?.sha256 === 'b'.repeat(64));
check('a folder that is not a catalogue model is ignored', vault.modelRecord('stray-folder') === null);
check('an ncnn model living in an engine pack is not pruned', vault.useVault.getState().installed[ncnnModel.id] !== undefined);

disk.set(onnxModel.id, { fileName: onnxModel.files[0].fileName, bytes: 12_345_678, sha256: 'b'.repeat(64) });
await vault.reconcileInstalled();
check('a successful scan re-installs what the disk holds', vault.isModelReady(onnxModel) === true && vault.modelRecord(onnxModel.id)?.bytes === 12_345_678);

// Same disk state as the prune above, only the scan is broken: a readdir error
// must not be read as "the user deleted their models".
disk.delete(onnxModel.id);
scanFails = true;
await vault.reconcileInstalled();
check('a failed disk scan keeps whatever local storage reported', vault.isModelReady(onnxModel) === true);
check('a failed disk scan prunes nothing', vault.modelRecord(onnxModel.id)?.bytes === 12_345_678 && vault.useVault.getState().installed[ncnnModel.id] !== undefined);
scanFails = false;
await vault.reconcileInstalled();
check('the vanished model is pruned once the scan works again', vault.isModelReady(onnxModel) === false && vault.modelRecord(onnxModel.id) === null);
disk.set(onnxModel.id, { fileName: onnxModel.files[0].fileName, bytes: 12_345_678, sha256: 'b'.repeat(64) });
await vault.reconcileInstalled();

/* -------------------------------------------------------------- install */

const expected = hex(new Uint8Array([1, 2, 3]));
const pinned = { ...onnxModel, files: [{ ...onnxModel.files[0], sha256: expected }] };
const installed = await vault.installModel(pinned);
check('the desktop install succeeds', installed.ok === true, installed.error);
check('the catalogue checksum reaches the downloader', calls.download.at(-1)?.sha256 === expected, JSON.stringify(calls.download.at(-1)));
check('the install refreshes the footprint', vault.modelRecord(onnxModel.id)?.bytes === 4096, JSON.stringify(vault.modelRecord(onnxModel.id)));

const refused = await vault.installModel({ ...onnxModel, files: [{ ...onnxModel.files[0], fileName: 'broken.onnx' }] });
check('a refused download names its own reason', refused.ok === false && /connection reset/.test(refused.error || ''), refused.error);
check('a failed install does not un-install the model', vault.isModelReady(onnxModel) === true);

/* --------------------------------------------------------------- remove */

await vault.onnx.openSession(onnxModel.id, new Uint8Array([9, 9, 9]), { preferGpu: false, memoryMode: 'eco' });
check('a session exists before the removal', vault.onnx.hasSession(onnxModel.id) === true);
const releasedBefore = globalThis.__ort.releases.length;
await vault.removeModel(onnxModel);
check('the weights are deleted on disk', calls.remove.includes(onnxModel.id) && disk.has(onnxModel.id) === false);
check('removing the model drops its cached session', vault.onnx.hasSession(onnxModel.id) === false);
check('the runtime itself is asked to release', globalThis.__ort.releases.length === releasedBefore + 1, JSON.stringify(globalThis.__ort.releases));
check('the footprint record is cleared', vault.modelRecord(onnxModel.id) === null);
check('a removed model is no longer ready', vault.isModelReady(onnxModel) === false);
check('the progress row is reset', vault.useVault.getState().progress[onnxModel.id]?.status === 'idle');

/* --------------------------------------------------------- browser host */

delete globalThis.scaleMotion;
// A second module instance: the bridge is resolved once, at import time.
const BROWSER_FILE = join(dir, 'app-browser.mjs');
await copyFile(OUTFILE, BROWSER_FILE);
const browser = await import(pathToFileURL(BROWSER_FILE).href);

const weights = new Uint8Array([7, 7, 7, 7]);
const goodDigest = hex(weights);
globalThis.fetch = serve(weights);
const webInstall = await browser.installModel({ ...onnxModel, files: [{ ...onnxModel.files[0], sha256: goodDigest }] });
check('the browser install succeeds against a real digest', webInstall.ok === true, webInstall.error);
check('the weights land in the blob store', blobs.get(`${onnxModel.id}::${onnxModel.files[0].fileName}`)?.byteLength === 4);
check('the browser path records a digest', browser.modelRecord(onnxModel.id)?.sha256 === goodDigest);
check('the browser path records the byte count', browser.modelRecord(onnxModel.id)?.bytes === weights.byteLength);
check('the browser install marks the model ready', browser.isModelReady(onnxModel) === true);

const mismatch = await browser.installModel({ ...onnxModel, files: [{ ...onnxModel.files[0], sha256: 'f'.repeat(64) }] });
check('a bad checksum is refused', mismatch.ok === false && /checksum/i.test(mismatch.error || ''), mismatch.error);
check('a refused install keeps the digest that was already there', browser.modelRecord(onnxModel.id)?.sha256 === goodDigest);
check('the page is told the install failed', browser.useVault.getState().progress[onnxModel.id]?.status === 'error');

globalThis.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
const offline = await browser.installModel(onnxModel);
check('an unreachable host names the host, not a stack trace', offline.ok === false && /could not be reached/i.test(offline.error || ''), offline.error);

await browser.reconcileInstalled();
check('a browser host does not pretend to scan the disk', Object.keys(browser.useVault.getState().records).length === 1, JSON.stringify(Object.keys(browser.useVault.getState().records)));

/* -------------------------------------------------------------- wiring */

const [mainSource, modelsSource, toolkitSource, modelsPageSource, upscaleSource, appSource, vaultSource] = await Promise.all([
  readFile(new URL('../../electron/main.cjs', import.meta.url), 'utf8'),
  readFile(new URL('../../src/data/models.ts', import.meta.url), 'utf8'),
  readFile(new URL('../../src/components/toolkit.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../../src/pages/Models.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../../src/engine/upscale.ts', import.meta.url), 'utf8'),
  readFile(new URL('../../src/App.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../../src/engine/vault.ts', import.meta.url), 'utf8'),
]);

check('every finished download is digested, not only a promised one', mainSource.includes('const digest = await sha256File(dest);') && (mainSource.match(/const digest = await sha256File\(dest\);/g) || []).length === 2 && !mainSource.includes('let digest = null;'), String((mainSource.match(/const digest = await sha256File\(dest\);/g) || []).length));
check('a read verifies the file against the recorded digest', mainSource.includes('manifest?.sha256') && mainSource.includes('no longer matches the copy that was installed'));
check('the manifest stores the digest', mainSource.includes('sha256: result.sha256 || payload.sha256 || null'));
check('the catalogue type carries a checksum', /sha256\?: string/.test(modelsSource));
check('the catalogue no longer claims a verification that never ran', !modelsSource.includes('the app verifies on install'));
check('the manager asks before deleting weights', toolkitSource.includes('window.confirm(`Remove ${model.name}?'));
check('the manager shows the measured size', toolkitSource.includes('record?.bytes ??'));
check('the page totals what is on the device and the room that is left', modelsPageSource.includes('useInstalledBytes()') && modelsPageSource.includes('stored') && modelsPageSource.includes('freeDiskBytes'));
check('the model folder is reachable from the page', modelsPageSource.includes('desktop?.models.reveal()'));
check('a corrupt model is not blamed on ONNX Runtime', upscaleSource.includes('no longer matches') && upscaleSource.includes('throw new Error(reason)'));
check('the disk is scanned at boot', appSource.includes('reconcileInstalled()'));
check('no dead count helper is left behind', !vaultSource.includes('installedCount'));

await rm(dir, { recursive: true, force: true });
console.log(`\n${failures.length ? '✗' : '✓'} model vault checks ${failures.length ? `failed (${failures.length} of ${total})` : `passed (${total})`}`);
if (failures.length) process.exitCode = 1;
