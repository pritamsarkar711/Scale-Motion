#!/usr/bin/env node
/**
 * Release manifest checks.
 *
 * public/releases.json is what the download page shows, and a build used to
 * rewrite it: the entry for the version being built, dated now, with zeroed byte
 * sizes. This suite runs the step against fixtures to prove the build path only
 * reports, that a stale or invented-looking manifest is still called out, and
 * that the opt-in `--write` path refuses to touch the file without GitHub data.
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
const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
pass('writing is opt-in', source.includes("'--write'") && !/--write/.test(`${pkg.scripts.build} ${pkg.scripts.test} ${pkg.scripts.verify}`), 'a build script passes --write');
pass('the build runs the manifest step', (pkg.scripts.build ?? '').includes('release-manifest.mjs'));

const tracked = JSON.parse(await readFile(join(ROOT, 'public', 'releases.json'), 'utf8'));
pass('the tracked manifest is a release list', Array.isArray(tracked.releases) && tracked.releases.length > 0);
pass('every tracked release carries real sizes', tracked.releases.every((row) => row.publishedAt && row.assets.length && row.assets.every((asset) => Number(asset.size) > 0)));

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

/** Runs one invocation in a directory that is not a git repository. */
async function isolated({ version, manifest, args = [] }) {
  const dir = await mkdtemp(join(tmpdir(), 'sm-manifest-iso-'));
  try {
    await mkdir(join(dir, 'scripts'), { recursive: true });
    await mkdir(join(dir, 'public'), { recursive: true });
    await copyFile(SCRIPT, join(dir, 'scripts', 'release-manifest.mjs'));
    await writeFile(join(dir, 'package.json'), JSON.stringify({ version }, null, 2));
    const file = join(dir, 'public', 'releases.json');
    const before = manifest === undefined ? null : `${JSON.stringify(manifest, null, 2)}\n`;
    if (before) await writeFile(file, before);
    const env = { ...process.env, GITHUB_TOKEN: '', GH_TOKEN: '', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' };
    let output = '';
    let code = 0;
    try {
      const result = await run(process.execPath, [join(dir, 'scripts', 'release-manifest.mjs'), ...args], { cwd: dir, env });
      output = `${result.stdout}${result.stderr}`;
    } catch (error) {
      output = `${error.stdout ?? ''}${error.stderr ?? ''}${error.message}`;
      code = error.code ?? 1;
    }
    const after = manifest === undefined ? null : await readFile(file, 'utf8');
    return { output: output.trim(), code, untouched: before === null || after === before };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const absent = await isolated({ version: '2.4.0' });
pass('a missing manifest is reported', /releases\.json is missing or unreadable/.test(absent.output), absent.output.slice(0, 160));

const refused = await isolated({ version: '2.4.0', manifest: { releases: published }, args: ['--write'] });
pass('--write refuses outside a GitHub repository', refused.code !== 0 && /nothing written/.test(refused.output), refused.output.slice(0, 160));
pass('--write cannot damage the manifest when it refuses', refused.untouched);

console.log(`\n${failures.length ? '✗' : '✓'} manifest checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
if (failures.length) console.log('Failed checks:', failures.join(' | '));
if (failures.length) process.exitCode = 1;
