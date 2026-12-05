#!/usr/bin/env node
/**
 * The power governor.
 *
 * `cooperativePause`, the batch worker clamp and the upscale tile pause all ask
 * `lowPowerMode()` before they spend device power. That answer is only worth
 * having if the reading behind it is real: Chromium deprecated the Battery
 * Status API, so the desktop shell now supplies the cable state from
 * `powerMonitor` and the web API is a bonus source for a percentage.
 *
 * This runs the real `engine/performance.ts` plus the real `state/power.ts`
 * against a fake `scaleMotion` bridge, then checks the wiring that a headless
 * run cannot execute (main-process IPC and the Electron event subscription).
 *
 *   node scripts/qa/power.mjs
 */
import { build } from 'esbuild';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-power-'));
const failures = [];
let total = 0;
const check = (name, condition, detail = '') => {
  total++;
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};
const tick = (ms = 15) => new Promise((resolve) => setTimeout(resolve, ms));

/** The bridge the packaged renderer would see. */
const listeners = new Set();
const bridge = {
  isDesktop: true,
  platform: 'win32',
  versions: { electron: '45.5.0', chrome: '156.0.0.0' },
  failPower: false,
  power: {
    get: () => (bridge.failPower ? Promise.reject(new Error('no power channel')) : Promise.resolve({ onBattery: true })),
    onChange: (handler) => {
      listeners.add(handler);
      return () => listeners.delete(handler);
    },
  },
};
globalThis.scaleMotion = bridge;

const OUTFILE = join(dir, 'app.mjs');
await build({
  stdin: {
    contents: `
      export * from './src/engine/performance';
      export * as power from './src/state/power';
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
});

const mod = await import(pathToFileURL(OUTFILE).href);

/* ------------------------------------------------------------------ */
/* 1. the reading itself                                               */
/* ------------------------------------------------------------------ */

check('a host that reports nothing is an unknown power source', mod.powerStatus().source === 'unknown', JSON.stringify(mod.powerStatus()));
check('unknown never counts as low power', mod.lowPowerMode() === false);
check('unknown adds no cool-down to a yield', mod.batteryPauseMs() === 0);
check('the cable state is unknown rather than assumed', mod.powerStatus().unplugged === null);
check('the unused deviceMemory helper is gone', mod.deviceMemoryGb === undefined);
check('a 4 GB machine starts on Eco', mod.defaultMemoryMode(4) === 'eco');
check('an 8 GB machine starts on Balanced', mod.defaultMemoryMode(8) === 'balanced');
check('memory the browser will not report is not guessed downward', mod.defaultMemoryMode(null) === 'balanced');

mod.applyBrowserPower({ level: 0.1, charging: false });
check('a low browser battery is low power', mod.lowPowerMode() === true);
check('the web API is credited as the source', mod.powerStatus().source === 'browser');
check('the reported percentage is kept', mod.powerStatus().level === 0.1);
check('the documented low threshold is 20%', mod.LOW_BATTERY_LEVEL === 0.2);
check('the documented cool-down is 24ms', mod.BATTERY_PAUSE_MS === 24);

mod.applyBrowserPower({ level: 0.5, charging: false });
check('a half-charged battery unplugged is not low power', mod.lowPowerMode() === false);
mod.applyBrowserPower({ level: 0.2, charging: false });
check('exactly the threshold still qualifies', mod.lowPowerMode() === true);
mod.applyBrowserPower({ level: 0.1, charging: true });
check('a charging battery is not low power however empty', mod.lowPowerMode() === false && mod.powerStatus().unplugged === false);

mod.applyDesktopPower(true);
check('the shell outranks a charging web reading', mod.powerStatus().source === 'desktop' && mod.powerStatus().unplugged === true && mod.lowPowerMode() === true);
mod.applyBrowserPower(null);
check('the shell alone still means low power', mod.lowPowerMode() === true);
check('a shell with no percentage reports a null level', mod.powerStatus().level === null);
mod.applyBrowserPower({ level: 0.1, charging: false });
mod.applyDesktopPower(false);
check('a plugged shell outranks a low web reading', mod.lowPowerMode() === false && mod.powerStatus().unplugged === false);
mod.applyDesktopPower(null);
check('forgetting the shell falls back to the web reading', mod.powerStatus().source === 'browser' && mod.lowPowerMode() === true);

mod.applyBrowserPower({ level: 1.8, charging: false });
check('a nonsense level is clamped', mod.powerStatus().level === 1 && mod.lowPowerMode() === false);
mod.applyBrowserPower({ level: Number.NaN, charging: false });
check('an unreadable level is treated as no percentage', mod.powerStatus().level === null && mod.lowPowerMode() === true);
mod.applyBrowserPower(null);
check('everything forgotten is unknown again', mod.powerStatus().source === 'unknown' && mod.lowPowerMode() === false);

/* ------------------------------------------------------------------ */
/* 2. the pause actually changes                                       */
/* ------------------------------------------------------------------ */

const sample = async () => {
  const started = Date.now();
  await mod.cooperativePause('eco');
  return Date.now() - started;
};

/* The battery step is 24ms on a host whose timers are coarse and whose scheduler
 * can stretch any single wait, so one slow plugged reading used to invert the
 * comparison. A lower bound is load-proof: extra delay can only lengthen a pause,
 * never shorten it, so the fastest sample of each is the honest number. */
const bestOf = async (runs) => Math.min(...(await Promise.all(Array.from({ length: runs }, () => sample()))));

mod.applyDesktopPower(false);
const pluggedMs = await bestOf(3);
mod.applyDesktopPower(true);
const unpluggedMs = await bestOf(3);
mod.applyDesktopPower(null);
check('an unplugged yield waits longer', unpluggedMs - pluggedMs >= 12, `plugged ${pluggedMs}ms vs unplugged ${unpluggedMs}ms`);
check('a plugged yield stays near the profile pause', pluggedMs >= 20 && pluggedMs <= 120, `${pluggedMs}ms`);

/* ------------------------------------------------------------------ */
/* 3. the desktop bridge sink                                          */
/* ------------------------------------------------------------------ */

const stop = mod.power.startPowerWatch();
await tick();
check('the shell reading reaches the engine', mod.powerStatus().source === 'desktop' && mod.powerStatus().unplugged === true);
check('an unplugged shell engages the governor', mod.lowPowerMode() === true);
check('the governor pause is what a yield adds', mod.batteryPauseMs() === mod.BATTERY_PAUSE_MS);
check('the shell change is subscribed', listeners.size === 1, `${listeners.size} listeners`);
const [push] = [...listeners];
push({ onBattery: false });
check('plugging in mid-job relaxes the next yield', mod.lowPowerMode() === false);
push({});
check('a malformed snapshot leaves the last known state', mod.powerStatus().unplugged === false && mod.lowPowerMode() === false);
push({ onBattery: true });
check('the same watcher reports a later unplug', mod.lowPowerMode() === true);
stop();
check('the subscription is released on teardown', listeners.size === 0);
push({ onBattery: false });
check('a stopped watcher ignores a late push', mod.lowPowerMode() === true);

/* A second bundle instance, because the web watcher runs once per module. */
const WEB_FILE = join(dir, 'app-web.mjs');
await copyFile(OUTFILE, WEB_FILE);
const battery = {
  level: 0.15,
  charging: false,
  handlers: {},
  addEventListener(type, handler) {
    this.handlers[type] = handler;
  },
};
let getBatteryCalls = 0;
const canStubBattery = (() => {
  try {
    navigator.getBattery = () => {
      getBatteryCalls++;
      return Promise.resolve(battery);
    };
    return typeof navigator.getBattery === 'function';
  } catch {
    return false;
  }
})();
check('the harness can stub navigator.getBattery', canStubBattery, 'Node refused the stub');
bridge.failPower = true;
const web = canStubBattery ? await import(pathToFileURL(WEB_FILE).href) : mod;
if (canStubBattery) {
  await tick();
  check('the module load itself starts the web read', getBatteryCalls === 1, `${getBatteryCalls} calls`);
  check('a rejected shell channel falls back to the web API', web.powerStatus().source === 'browser');
  check('the web percentage arrives without any boot call', web.lowPowerMode() === true);
  battery.level = 0.9;
  battery.handlers.levelchange?.();
  check('a level change is observed without re-asking', web.powerStatus().level === 0.9 && web.lowPowerMode() === false && getBatteryCalls === 1);
  battery.charging = true;
  battery.level = 0.1;
  battery.handlers.chargingchange?.();
  check('charging is observed too', web.lowPowerMode() === false);
}

const FAIL_FILE = join(dir, 'app-fail.mjs');
await copyFile(OUTFILE, FAIL_FILE);
navigator.getBattery = () => Promise.reject(new Error('Battery Status API removed'));
const failing = await import(pathToFileURL(FAIL_FILE).href);
await tick();
check('a host with neither source stays unknown', failing.powerStatus().source === 'unknown' && failing.lowPowerMode() === false);
check('a missing Battery Status API is not an error', failing.powerStatus().unplugged === null);
delete navigator.getBattery;

/* ------------------------------------------------------------------ */
/* 4. wiring a headless run cannot execute                             */
/* ------------------------------------------------------------------ */

const sources = {};
for (const file of [
  'electron/main.cjs',
  'electron/preload.cjs',
  'src/lib/platform.ts',
  'src/App.tsx',
  'src/engine/performance.ts',
  'src/engine/upscale.ts',
  'src/engine/localVision.ts',
  'src/engine/vectorize.ts',
  'src/state/upscaleSession.ts',
  'src/state/power.ts',
  'src/state/settings.ts',
  'src/pages/tools/Metadata.tsx',
]) {
  sources[file] = await readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
}

check('the shell answers from powerMonitor', /powerMonitor/.test(sources['electron/main.cjs']) && sources['electron/main.cjs'].includes('powerMonitor.isOnBatteryPower()'));
check('the shell tolerates a platform without battery reporting', /function readPower\(\)[\s\S]{0,160}catch/.test(sources['electron/main.cjs']));
check('the cable state is exposed over IPC and pushed on change', sources['electron/main.cjs'].includes("ipcMain.handle('power:state'") && sources['electron/main.cjs'].includes("send('power:change'"));
check('transitions and a poll both refresh the state', sources['electron/main.cjs'].includes("powerMonitor.on(event, pushPower)") && /'on-ac', 'on-battery'/.test(sources['electron/main.cjs']) && /setInterval\(pushPower/.test(sources['electron/main.cjs']));
const mainSource = sources['electron/main.cjs'];
check('power watching starts once the app is ready', mainSource.indexOf('whenReady()') < mainSource.indexOf('watchPowerState();') && mainSource.indexOf('watchPowerState();') > mainSource.indexOf('createWindow();'));
check('the preload bridges the power channel', sources['electron/preload.cjs'].includes("invoke('power:state')") && sources['electron/preload.cjs'].includes("on('power:change'"));
check('the bridge type declares it', /power:\s*\{[\s\S]{0,160}onBattery/.test(sources['src/lib/platform.ts']));
check('the renderer starts the watcher at boot', sources['src/App.tsx'].includes('startPowerWatch()'));
check('a bridge without the channel is tolerated', sources['src/state/power.ts'].includes('if (!bridge) return'));
check('the upscale tile pause uses the shared helper', sources['src/engine/upscale.ts'].includes('batteryPauseMs()') && !sources['src/engine/upscale.ts'].includes('? 24 : 0'));
check('batch workers still drop to one on battery', sources['src/state/upscaleSession.ts'].includes('lowPowerMode() ? 1 : input.batchConcurrency'));
check('a fresh install picks its profile from the machine', sources['src/state/settings.ts'].includes('saved.memoryMode ?? defaultMemoryMode()'));
check('the engine has no dead device-memory helper', !sources['src/engine/performance.ts'].includes('deviceMemoryGb'));
check('the engine still listens for a battery at all', sources['src/engine/performance.ts'].includes('getBattery') && sources['src/engine/performance.ts'].includes("'levelchange'"));
check('the CPU-only setting is honoured before probing WebGPU', /if \(!wantsGpu\(mode\)\) return 'wasm';/.test(sources['src/engine/localVision.ts']));
check('the vision call receives the user acceleration mode', sources['src/engine/localVision.ts'].includes('detectDevice(input.acceleration)') && sources['src/pages/tools/Metadata.tsx'].includes('acceleration: useSettings.getState().acceleration'));
check('the tracer yields through the shared helper', sources['src/engine/vectorize.ts'].includes("import { yieldToBrowser } from './performance'") && !sources['src/engine/vectorize.ts'].includes('const yieldToBrowser ='));

await rm(dir, { recursive: true, force: true });
console.log(`\n${failures.length ? '✗' : '✓'} power governor checks ${failures.length ? `failed (${failures.length} of ${total})` : `passed (${total})`}`);
if (failures.length) process.exitCode = 1;
