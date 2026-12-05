#!/usr/bin/env node
/**
 * Electron-side security checks: zip extraction must never write outside the
 * engine folder, whatever paths a hostile pack contains.
 */
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { zipSync, strToU8 } from 'fflate';

const require = createRequire(import.meta.url);
const { extractZip, safeId } = require('../../electron/engine.cjs');

const failures = [];
const pass = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `: ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

const [mainSource, preloadSource, vaultSource, platformSource, modelsSource, settingsSource, noticesScript, releaseWorkflow] = await Promise.all([
  readFile(new URL('../../electron/main.cjs', import.meta.url), 'utf8'),
  readFile(new URL('../../electron/preload.cjs', import.meta.url), 'utf8'),
  readFile(new URL('../../src/engine/vault.ts', import.meta.url), 'utf8'),
  readFile(new URL('../../src/lib/platform.ts', import.meta.url), 'utf8'),
  readFile(new URL('../../src/pages/Models.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../../src/pages/Settings.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../../scripts/notices.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8'),
]);
pass('an update is offered before a hundred megabytes is downloaded', mainSource.includes('autoUpdater.autoDownload = false') && mainSource.includes("on('update-available'") && mainSource.includes('autoUpdater.downloadUpdate()'));
pass('the published release carries the metadata the updater reads', /release\/latest\.yml/.test(releaseWorkflow) && /release\/\*\.blockmap/.test(releaseWorkflow));
pass('output folder picker is bridged', preloadSource.includes("'dialog:choose-folder'") && mainSource.includes("ipcMain.handle('dialog:choose-folder'"));
pass('output folder writer validates the directory and containment', preloadSource.includes("'file:save-to-folder'") && mainSource.includes("ipcMain.handle('file:save-to-folder'") && mainSource.includes('info?.isDirectory()') && mainSource.includes('getAllowedOutputFolders') && mainSource.includes('startsWith(dir + path.sep)'));
pass('free disk space is readable from the renderer', preloadSource.includes("'storage:free'") && mainSource.includes("ipcMain.handle('storage:free'") && mainSource.includes('bavail') && platformSource.includes('freeDiskBytes'));
pass('a weights file the drive cannot hold is refused before the first byte', mainSource.includes('Not enough free space') && mainSource.includes('freeBytesFor(destination)') && vaultSource.includes('spaceShortfall(model)') && vaultSource.includes("report({ status: 'error', error: short })"));
pass('a drive that fills mid-download keeps its partial file off the model folder', mainSource.includes("error?.code === 'ENOSPC'") && mainSource.includes('rm(part, { force: true })'));
pass('the model manager states the room the drive has left', modelsSource.includes('freeDiskBytes') && modelsSource.includes('{formatBytes(free)} free') && modelsSource.includes('var(--warn)'));
pass('About shows the version, platform and model folder the bridge reports', settingsSource.includes('v={info?.version ?? __APP_VERSION__}') && settingsSource.includes('k="Platform"') && settingsSource.includes('v={info.modelsRoot}'));
pass('About keeps no runtime row after the model folder was renamed', !settingsSource.includes('k="Runtime"') && !settingsSource.includes('Electron ${info.electron}'));
pass('the notice generator names the lock it actually reads', noticesScript.includes("join(root, 'package-lock.json')"));
pass('the About card shows no licence or third-party notices entry', !settingsSource.includes('Third-party notices') && !settingsSource.includes('data/notices'));
pass('the freshness check survives a CRLF checkout', /existing[\s\S]{0,80}replace\(\/\\r\\n\/g, '\\n'\)/.test(noticesScript));

const base = await mkdtemp(join(tmpdir(), 'sm-zip-'));
const target = join(base, 'engine');
const sibling = `${target}-evil`;

try {
  const archive = zipSync({
    'ok.txt': strToU8('safe'),
    'nested/asset.bin': strToU8('nested'),
    '../escaped.txt': strToU8('escape'),
    'nested/../../escaped-two.txt': strToU8('escape'),
    [`../${'engine-evil'}/sibling.txt`]: strToU8('escape'),
  });
  await extractZip(Buffer.from(archive), target);

  pass('extracts ordinary files', (await readFile(join(target, 'ok.txt'), 'utf8')) === 'safe');
  pass('creates nested folders', (await readFile(join(target, 'nested/asset.bin'), 'utf8')) === 'nested');
  for (const escaped of ['escaped.txt', 'escaped-two.txt']) {
    const found = await stat(resolve(base, escaped)).then(() => true).catch(() => false);
    pass(`blocks ${escaped}`, !found);
  }
  const hostile = await stat(join(sibling, 'sibling.txt')).then(() => true).catch(() => false);
  pass('blocks sibling-prefix escape', !hostile);
  pass('safeId strips traversal', safeId('../../evil') === 'evil' || !safeId('../../evil').includes('/'));
  pass('safeId bounds length', safeId('x'.repeat(200)).length <= 64);
} catch (error) {
  pass('zip checks run', false, error instanceof Error ? error.message : String(error));
} finally {
  await rm(base, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} electron check(s) failed`);
  process.exitCode = 1;
} else {
  console.log('\n✓ electron checks passed');
}
