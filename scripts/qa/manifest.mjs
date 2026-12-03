#!/usr/bin/env node
/**
 * Release manifest checks.
 *
 * public/releases.json is what the download page shows, and a build used to
 * rewrite it: the entry for the version being built, dated now, with zeroed byte
 * sizes. This suite runs the reporter against fixtures to prove it only reports,
 * and that a stale or invented-looking manifest is still called out.
 */
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCRIPT = join(ROOT, 'scripts', 'release-manifest.mjs');

const failures = [];
const pass = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `: ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

const source = await readFile(SCRIPT, 'utf8');
pass('the manifest step cannot write', !/writeFile|createWriteStream|appendFile/.test(source), 'the step still writes files');
pass('the build runs the manifest step', (await readFile(join(ROOT, 'package.json'), 'utf8')).includes('release-manifest.mjs'));

const tracked = JSON.parse(await readFile(join(ROOT, 'public', 'releases.json'), 'utf8'));
pass('the tracked manifest is a release list', Array.isArray(tracked.releases) && tracked.releases.length > 0);

/** Runs the reporter against a throwaway copy of the repository shape. */
async function report(version, releases) {
  const dir = await mkdtemp(join(tmpdir(), 'sm-manifest-'));
  try {
    await mkdir(join(dir, 'scripts'), { recursive: true });
    await mkdir(join(dir, 'public'), { recursive: true });
    await copyFile(SCRIPT, join(dir, 'scripts', 'release-manifest.mjs'));
    await writeFile(join(dir, 'package.json'), JSON.stringify({ version }, null, 2));
    const file = join(dir, 'public', 'releases.json');
    const before = `${JSON.stringify({ releases }, null, 2)}\n`;
    await writeFile(file, before);
    const { stdout, stderr } = await run(process.execPath, [join(dir, 'scripts', 'release-manifest.mjs')], { cwd: dir });
    const after = await readFile(file, 'utf8');
    return { output: `${stdout}${stderr}`, untouched: after === before };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const published = [
  {
    version: '2.4.0',
    name: 'Scalmo 2.4.0',
    publishedAt: new Date(Date.now() - 3 * 86_400_000).toISOString(),
    prerelease: false,
    assets: [
      { name: 'Scalmo-Setup.exe', label: 'Installer', size: 158_089_157 },
      { name: 'Scalmo-Portable.exe', label: 'Portable', size: 134_130_910 },
    ],
  },
  { version: '2.3.0', name: 'Scalmo 2.3.0', publishedAt: '2026-01-04T10:00:00.000Z', assets: [{ name: 'Scalmo-Setup.exe', size: 1 }] },
];

const good = await report('2.4.0', published);
pass('a published version is reported with its sizes', /published 3 day\(s\) ago/.test(good.output) && /151 MB/.test(good.output) && /128 MB/.test(good.output), good.output.trim());
pass('reporting leaves the manifest alone', good.untouched);

const stale = await report('2.5.0', published);
pass('an unpublished build is named instead of written', /v2\.5\.0 is not in public\/releases\.json.*v2\.4\.0/s.test(stale.output), stale.output.trim());
pass('a stale build still exits clean', stale.untouched);

const zeroed = await report('2.4.0', [
  { ...published[0], assets: [{ name: 'Scalmo-Setup.exe', size: 0 }, { name: 'Scalmo-Portable.exe', size: 134_130_910 }] },
]);
pass('a zeroed asset size is called out', /Scalmo-Setup\.exe has no recorded size/.test(zeroed.output), zeroed.output.trim());

const undated = await report('2.4.0', [{ version: '2.4.0', assets: [{ name: 'Scalmo-Setup.exe', size: 10 }] }]);
pass('a missing publish date is called out', /has no publish date/.test(undated.output), undated.output.trim());

const future = await report('2.4.0', [
  { ...published[0], publishedAt: new Date(Date.now() + 40 * 86_400_000).toISOString() },
]);
pass('a future publish date is called out', /publish date in the future/.test(future.output), future.output.trim());

const assetless = await report('2.4.0', [{ version: '2.4.0', publishedAt: '2026-02-02T00:00:00.000Z', assets: [] }]);
pass('a release with no assets is called out', /lists no downloadable assets/.test(assetless.output), assetless.output.trim());

console.log(`\n${failures.length ? '✗' : '✓'} manifest checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
if (failures.length) console.log('Failed checks:', failures.join(' | '));
if (failures.length) process.exitCode = 1;
