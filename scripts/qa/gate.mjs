#!/usr/bin/env node
/**
 * The heavy-job gate.
 *
 * Each media tool already refused to overlap with itself. Nothing stopped two
 * different tools both claiming the device: a 300-frame video render and a model
 * upscale can be started a click apart, and together they thrash memory and the
 * GPU until one of them times out.
 *
 * This runs the real gate module *and* the real `runJob` used by every tool page,
 * with the four media sessions asserted by source wiring (they need a browser for
 * their canvases). The gate module is loaded first, then `jobs.ts` is bundled
 * against the same module instance so the two halves share one slot.
 *
 *   node scripts/qa/gate.mjs
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-gate-'));
const failures = [];
let total = 0;
const check = (name, condition, detail = '') => {
  total++;
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};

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
  location: { hash: '#/app/media-upscaler' },
};
globalThis.document = { visibilityState: 'visible' };

// One bundle, so the gate the test pokes and the gate `runJob` claims are the same
// module instance — two instances would each own a slot and prove nothing.
const OUTFILE = join(dir, 'app.mjs');
await build({
  stdin: {
    contents: `
      export * from './src/state/heavyGate';
      export * as jobs from './src/state/jobs';
      export { TOOL_BY_ID } from './src/lib/tools';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  outfile: OUTFILE,
  logLevel: 'error',
});

const mod = await import(pathToFileURL(OUTFILE).href);
const { claimHeavy, releaseHeavy, heavyHolder, heavyBusyMessage, jobs } = mod;
const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle = (promise) => promise.then(() => 'ok', (error) => `error:${error?.message}`);

/* ----------------------------------------------------------- the gate itself */
const light = claimHeavy({ key: 'metadata', label: 'Metadata Generator', kind: 'light' });
check('light work is never refused', light !== null && light.held === false);
check('light work does not hold the device', heavyHolder() === null);

const first = claimHeavy({ key: 'video', label: 'Video Upscaler', kind: 'model' });
check('a free device accepts a model job', first !== null && first.held === true);
const second = claimHeavy({ key: 'backgrounds', label: 'Backgrounds', kind: 'render' });
check('a second heavy job is refused', second === null);
check('refusal names the tool holding the device', /Video Upscaler/.test(heavyBusyMessage('a batch')), heavyBusyMessage('a batch'));
check('refusal says what to do about it', /stop it before starting a batch/i.test(heavyBusyMessage('a batch')), heavyBusyMessage('a batch'));
check('the holder reports what it is doing', /running a model/.test(heavyBusyMessage()), heavyBusyMessage());

releaseHeavy(second);
check('releasing a refused claim changes nothing', heavyHolder() === first);
releaseHeavy(first);
check('releasing frees the device', heavyHolder() === null);
const reused = claimHeavy({ key: 'backgrounds', label: 'Backgrounds', kind: 'render' });
check('a released slot accepts the next heavy job', reused !== null);
releaseHeavy(reused);

/* ---------------------------------------------------- supersede, not deadlock */
const leaked = claimHeavy({ key: 'motion', label: 'Motion Generator', kind: 'render' });
const retried = claimHeavy({ key: 'motion', label: 'Motion Generator', kind: 'render' });
check('the same tool can take its own slot back', leaked !== null && retried !== null);
check('the newer claim owns the slot', heavyHolder() === retried);
releaseHeavy(leaked);
check('releasing a superseded claim cannot free the live one', heavyHolder() === retried);
releaseHeavy(retried);
check('releasing the live claim empties the gate', heavyHolder() === null);

const live = claimHeavy({ key: 'video', label: 'Video Upscaler', kind: 'model' });
check('a model job blocks an encode job too', claimHeavy({ key: 'batch', label: 'Batch Render', kind: 'render' }) === null);
releaseHeavy(live);

/* -------------------------------------------------------- through runJob */
check('every earlier claim was released', heavyHolder() === null);
let unblock = () => {};
let innerRan = false;
const running = jobs.runJob('motion-video', async () => {
  innerRan = true;
  await new Promise((resolve) => { unblock = resolve; });
});
await tick();
check('the running job reports busy', jobs.isJobRunning('motion-video') === true);
check('the running job got inside its work', innerRan === true);

let refusedRan = false;
await jobs.runJob('backgrounds', async () => { refusedRan = true; });
check('a second heavy tool never starts', refusedRan === false);
const blocked = jobs.jobState('backgrounds');
check('the blocked tool says why', /Motion Generator is rendering/.test(blocked.error ?? ''), blocked.error);
check('the blocked tool is not left spinning', blocked.busy === false && blocked.stage === 'Stopped');
check('a refusal leaves the running job holding the device', jobs.isJobRunning('motion-video') === true);

let lightRan = false;
await jobs.runJob('metadata', async () => { lightRan = true; });
check('a light tool still runs alongside a heavy job', lightRan === true);
check('a light run leaves no error behind', jobs.jobState('metadata').error === null);

unblock();
await running;
check('the finished job releases the device', jobs.isJobRunning('motion-video') === false && heavyHolder() === null);
let afterRan = false;
await jobs.runJob('backgrounds', async () => { afterRan = true; });
check('the next heavy tool runs once the slot is free', afterRan === true);
check('the completed job reports done', jobs.jobState('backgrounds').stage === 'Done');

/* ------------------------------------------------ the media session wiring */
const sessions = [
  ['src/state/upscaleSession.ts', 'media-upscaler-single', 'media-upscaler-batch'],
  ['src/state/bgImageSession.ts', 'media-bg-single', 'media-bg-batch'],
  ['src/state/videoUpscaleSession.ts', 'video-upscale-single', 'video-upscale-batch'],
];
for (const [file, singleKey, batchKey] of sessions) {
  const source = await readFile(join(ROOT, file), 'utf8');
  const label = file.split('/').pop();
  check(`${label}: the single lane claims a gate`, source.includes(`key: '${singleKey}'`));
  check(`${label}: the batch lane claims its own gate`, source.includes(`key: '${batchKey}'`));
  check(`${label}: every claim is released in finally`, (source.match(/finally \{\s*releaseHeavy\(gate\)/g) || []).length === 2, String((source.match(/finally \{\s*releaseHeavy\(gate\)/g) || []).length));
}
const upscaleSource = await readFile(join(ROOT, 'src/state/upscaleSession.ts'), 'utf8');
check('the upscaler treats a built-in model as light work', /runtime === 'classical' \? 'light' : 'model'/.test(upscaleSource));
const videoSource = await readFile(join(ROOT, 'src/state/videoUpscaleSession.ts'), 'utf8');
check('a video render is heavy even without a model', /runtime === 'classical' \? 'render' : 'model'/.test(videoSource));
const videoBgSource = await readFile(join(ROOT, 'src/state/videoBgSession.ts'), 'utf8');
check('the video cut-out claims one gate and releases it', /key: 'video-bg'/.test(videoBgSource) && /finally \{\s*releaseHeavy\(gate\)/.test(videoBgSource));

/* --------------------------------------------------- the consent dialog */

/**
 * Separate from the concurrency gate above: this one is about the machine being
 * occupied for minutes, so the user is asked first. It lives in one hook, so the
 * contract is that every heavy page both asks through it and renders its dialog.
 */
const toolkitSource = await readFile(join(ROOT, 'src/components/toolkit.tsx'), 'utf8');
check('one model weight decides what counts as heavy', /const HEAVY_MODEL_MB = 30;/.test(toolkitSource));
check('weight comes from the chosen model, not the page', /Boolean\(model && model\.sizeMB >= HEAVY_MODEL_MB\)/.test(toolkitSource));
check('a remembered agreement skips the question', /if \(!heavy \|\| localStorage\.getItem\(HEAVY_CONSENT\) === '1'\) return run\(\);/.test(toolkitSource));
check('2K is where the question starts', /const HEAVY_EDGE = 2048;/.test(toolkitSource) && /edge === 'batch' \|\| edge >= HEAVY_EDGE/.test(toolkitSource));
check('agreement is remembered and a refusal writes nothing',
  /if \(!run \|\| !ok\) return;\s*try \{\s*localStorage\.setItem\(HEAVY_CONSENT, '1'\)/.test(toolkitSource)
  && (toolkitSource.match(/localStorage\.setItem\(HEAVY_CONSENT/g) || []).length === 1);
check('only two answers exist', (toolkitSource.match(/answer\((?:true|false)\)/g) || []).length >= 3
  && !/Accept|Continue|Proceed/.test(toolkitSource));
check('a queue without a known size quotes no pixel figure', /typeof edge === 'number'/.test(toolkitSource));
const consentPage = async (file) => {
  const source = await readFile(join(ROOT, 'src/pages/tools', file), 'utf8');
  const gates = (source.match(/runGate\.gate\(/g) || []).length;
  const dialogs = (source.match(/\{runGate\.dialog\}/g) || []).length;
  check(`${file}: every run lane asks first`, gates >= 1 && dialogs === gates, `gate=${gates} dialog=${dialogs}`);
  check(`${file}: asks through the shared hook`, /useHeavyRun\(/.test(source));
  return { gates, dialogs };
};
const imageUpscale = await consentPage('UpscaleImage.tsx');
check('the image upscaler asks on both the sheet and the queue', imageUpscale.gates === 2, String(imageUpscale.gates));
const imageBg = await consentPage('RemoveBgImage.tsx');
check('the image cut-out asks on both the sheet and the queue', imageBg.gates === 2, String(imageBg.gates));
const videoUpscale = await consentPage('UpscaleVideo.tsx');
check('the video upscaler asks on both the clip and the queue', videoUpscale.gates === 2, String(videoUpscale.gates));
await consentPage('RemoveBgVideo.tsx');

await rm(dir, { recursive: true, force: true });
console.log(`\n${failures.length ? '✗' : '✓'} heavy-job gate checks ${failures.length ? `failed (${failures.length} of ${total})` : `passed (${total})`}`);
if (failures.length) process.exitCode = 1;
