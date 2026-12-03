/**
 * End-to-end flow harness: account → plan gate → task run → export.
 *
 * The browser's real engines need canvas/WebGPU, so this exercises the seams
 * that every tool shares: the session/plan gate, the `useTask` lifecycle
 * (cancel, supersede, failure, reset) and `saveBlob` in both hosts.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-flow-'));
const outfile = join(dir, 'app.mjs');
await build({
  stdin: {
    contents: `
      export { useSession } from './src/state/session';
      export { useSettings, useUsage, checkGate } from './src/state/settings';
      export { useTask } from './src/components/toolkit';
      export { saveBlob } from './src/lib/platform';
      export { createRoot } from 'react-dom/client';
      export { act, createElement } from 'react';
    `,
    resolveDir: ROOT,
    loader: 'tsx',
  },
  bundle: true, format: 'esm', platform: 'node', target: 'node20', jsx: 'automatic',
  external: ['onnxruntime-web'],
  define: {
    'import.meta.env.VITE_SUPABASE_OFFLINE': '"1"',
    'import.meta.env.VITE_SUPABASE_URL': '""',
    'import.meta.env.VITE_SUPABASE_ANON_KEY': '""',
    'import.meta.env.VITE_LICENSE_PUBLIC_KEY': 'undefined',
    'import.meta.env.VITE_UPGRADE_URL': 'undefined',
    'import.meta.env.VITE_RESET_URL': 'undefined',
    'process.env.NODE_ENV': '"test"',
  },
  outfile, logLevel: 'silent',
  plugins: [{ name: 'assets', setup(b) {
    b.onResolve({ filter: /\.(css|woff2?)$|\?(url|worker&inline)$/ }, a => ({ path: a.path, namespace: 'asset' }));
    b.onLoad({ filter: /.*/, namespace: 'asset' }, a => ({ contents: /worker&inline/.test(a.path) ? 'export default class W{postMessage(){}terminate(){}}' : 'export default "data:application/octet-stream;base64,"', loader: 'js' }));
  }}],
});

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
  virtualConsole: new VirtualConsole(),
});
const { window } = dom;
const globals = {
  window, document: window.document, navigator: window.navigator, location: window.location,
  localStorage: window.localStorage, sessionStorage: window.sessionStorage,
  HTMLElement: window.HTMLElement, HTMLCanvasElement: window.HTMLCanvasElement, HTMLAnchorElement: window.HTMLAnchorElement,
  Element: window.Element, Node: window.Node, Event: window.Event, CustomEvent: window.CustomEvent,
  KeyboardEvent: window.KeyboardEvent, MouseEvent: window.MouseEvent, File: window.File, FileList: window.FileList,
  getComputedStyle: window.getComputedStyle,
  requestAnimationFrame: cb => setTimeout(() => cb(Date.now()), 16), cancelAnimationFrame: id => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} }),
  ResizeObserver: class { observe(){} unobserve(){} disconnect(){} },
  IntersectionObserver: class { observe(){} unobserve(){} disconnect(){} },
};
for (const [k, v] of Object.entries(globals)) if (!(k in globalThis)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
for (const k of ['window', 'document', 'navigator', 'localStorage', 'File', 'HTMLElement', 'HTMLAnchorElement', 'Element', 'Node']) {
  if (globalThis[k] !== globals[k]) { try { Object.defineProperty(globalThis, k, { value: globals[k], configurable: true, writable: true }); } catch {} }
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const realError = console.error;
console.error = (...args) => {
  const text = args.map(String).join(' ');
  if (!/not wrapped in act|not implemented/i.test(text)) realError(...args);
};

const fails = [];
const pass = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `: ${detail}` : ''}`);
  if (!ok) fails.push(name);
};
const wait = (ms = 20) => new Promise(resolve => setTimeout(resolve, ms));

const browserApp = await import(pathToFileURL(outfile).href);
const { act } = browserApp;

/* 1: cloud-only account */
const session = browserApp.useSession;
await session.getState().signOut();
let result = await session.getState().signUp('flow@example.com', 'LongEnough#1', 'Flow Tester');
pass('flow: account creation is cloud-only', !result.ok && /account service/i.test(result.message), result.message);
result = await session.getState().signIn('flow@example.com', 'LongEnough#1');
pass('flow: no device-only sign-in', !result.ok && /account service/i.test(result.message), result.message);
pass('flow: free plan starts at zero usage', (browserApp.useUsage.getState().counts['motion-video'] ?? 0) === 0);
browserApp.useSettings.getState().setPreference('onboardingDone', true);
pass('flow: onboarding marked done', browserApp.useSettings.getState().onboardingDone === true);

/* 2: plan gate */
const usage = browserApp.useUsage;
const first = browserApp.checkGate('motion-video', 'free');
pass('flow: free gate open initially', first.allowed === true, JSON.stringify(first));
usage.getState().consume('motion-video');
pass('flow: consume increments usage', usage.getState().counts['motion-video'] === 1, String(usage.getState().counts['motion-video']));
const limit = 5;
while ((usage.getState().counts['motion-video'] ?? 0) < limit) usage.getState().consume('motion-video');
const blocked = browserApp.checkGate('motion-video', 'free');
pass('flow: free gate closes at the limit', blocked.allowed === false, JSON.stringify(blocked));
pass('flow: pro gate ignores the daily limit', browserApp.checkGate('motion-video', 'pro').allowed === true);

/* 2b: the merged renderer shares one allowance across its five formats */
usage.getState().consume('html-png');
pass('flow: a PNG render spends the renderer budget', (usage.getState().counts['html-renderer'] ?? 0) === 1, JSON.stringify(usage.getState().counts));
const mp4Gate = browserApp.checkGate('html-mp4', 'free');
pass('flow: MP4 reads the same remaining renders', mp4Gate.remaining === 4, JSON.stringify(mp4Gate));
pass('flow: batch keeps its own Pro gate', browserApp.checkGate('batch-render', 'free').allowed === false);

/* 3: task lifecycle */
let task;
function Harness() {
  task = browserApp.useTask();
  return null;
}
const host = window.document.createElement('div');
window.document.body.appendChild(host);
const root = browserApp.createRoot(host);
await act(async () => { root.render(browserApp.createElement(Harness)); await wait(); });
pass('flow: task starts idle', task && task.state.busy === false && task.state.stage === '');

let job;
let runA = task.run(async (report, signal) => {
  report(12, 'Working');
  await new Promise((resolve, reject) => {
    job = { resolve, reject };
    signal.addEventListener('abort', () => reject(new Error('Cancelled')));
  });
});
await act(async () => { await wait(); });
pass('flow: run reports busy', task.state.busy === true && task.state.progress === 12 && task.state.stage === 'Working', JSON.stringify(task.state));
await act(async () => { task.cancel(); await wait(); });
pass('flow: cancel clears busy', task.state.busy === false && task.state.stage === 'Cancelled', JSON.stringify(task.state));
job.resolve();
await act(async () => { await runA; await wait(); });
pass('flow: late settle cannot revive cancel', task.state.stage === 'Cancelled' && task.state.busy === false, JSON.stringify(task.state));

let slow;
const slowRun = task.run(async (_report, signal) => new Promise((resolve, reject) => {
  slow = { resolve, reject, signal };
}));
const fastRun = task.run(async (report) => { report(50, 'Replacement'); });
await act(async () => { await fastRun; await wait(); });
pass('flow: newer run wins', task.state.stage === 'Done' && task.state.progress === 100, JSON.stringify(task.state));
slow.resolve();
await act(async () => { await slowRun; await wait(); });
pass('flow: superseded run cannot overwrite', task.state.stage === 'Done', JSON.stringify(task.state));

let resetJob;
const resetRun = task.run(async (_report, signal) => new Promise((resolve, reject) => {
  resetJob = { resolve, reject, signal };
}));
await act(async () => { await wait(); task.reset(); await wait(); });
resetJob.resolve();
await act(async () => { await resetRun; await wait(); });
pass('flow: reset stays blank after late settle', task.state.stage === '' && task.state.busy === false && task.state.progress === 0, JSON.stringify(task.state));

await act(async () => { await task.run(async () => { throw new Error('Boom'); }); await wait(); });
pass('flow: failure surfaces message', task.state.stage === 'Failed' && task.state.error === 'Boom', JSON.stringify(task.state));
await act(async () => { root.unmount(); });
host.remove();

/* 4: browser export */
let clicked = null;
globalThis.URL.createObjectURL = () => 'blob:qa';
globalThis.URL.revokeObjectURL = () => undefined;
window.HTMLAnchorElement.prototype.click = function click() { clicked = { href: this.href, download: this.download }; };
const saved = await browserApp.saveBlob(new Blob(['flow']), 'scale-motion-flow.txt', [{ name: 'Text', extensions: ['txt'] }]);
pass('flow: browser export resolves', saved.canceled === false && saved.name === 'scale-motion-flow.txt', JSON.stringify(saved));
pass('flow: browser export downloads named file', clicked?.download === 'scale-motion-flow.txt' && clicked?.href === 'blob:qa', JSON.stringify(clicked));

/* 5: desktop export */
let payload = null;
const bridge = {
  isDesktop: true,
  saveFile: async (next) => { payload = next; return { canceled: false, path: `C:/Exports/${next.defaultName}`, name: next.defaultName }; },
};
globalThis.scaleMotion = bridge;
const desktopApp = await import(`${pathToFileURL(outfile).href}?desktop=1`);
const desktopSaved = await desktopApp.saveBlob(new Blob(['desktop']), 'clip.mp4', [{ name: 'MP4', extensions: ['mp4'] }]);
pass('flow: desktop export passes bytes', payload?.bytes instanceof Uint8Array && payload.bytes[0] === 100, JSON.stringify(payload && { name: payload.defaultName, size: payload.bytes.length }));
pass('flow: desktop export keeps name and filters', payload?.defaultName === 'clip.mp4' && payload.filters?.[0]?.extensions?.[0] === 'mp4', JSON.stringify(payload?.filters));
pass('flow: desktop export returns path', desktopSaved.path === 'C:/Exports/clip.mp4', JSON.stringify(desktopSaved));

bridge.saveFile = async () => { throw new Error('disk full'); };
let threw = '';
try { await desktopApp.saveBlob(new Blob(['x']), 'broken.bin'); } catch (error) { threw = error.message; }
pass('flow: desktop export failure propagates', threw === 'disk full', threw);

console.log(`\n${fails.length ? '✗' : '✓'} flow checks ${fails.length ? `failed (${fails.length})` : 'passed'}`);
if (fails.length) console.log('Failed checks:', fails.join(' | '));
await rm(dir, { recursive: true, force: true });
window.close();
dom.window.close();
process.exitCode = fails.length ? 1 : 0;
// jsdom keeps MessagePorts alive after React has unmounted; all assertions are done.
setTimeout(() => process.exit(process.exitCode), 50);
