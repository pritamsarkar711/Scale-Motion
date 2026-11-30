import { readFile, writeFile } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const manifestUrl = new URL('../public/releases.json', import.meta.url);

/** Keep the recorded build metadata when this version was already published. */
let previous = null;
try {
  const current = JSON.parse(await readFile(manifestUrl, 'utf8'));
  previous = current.releases?.find((entry) => entry.version === pkg.version) ?? null;
} catch {
  previous = null;
}

const assets = [
  { name: 'Scalmo-Setup.exe', label: 'Installer' },
  { name: 'Scalmo-Portable.exe', label: 'Portable' },
].map((asset) => ({
  ...asset,
  size: previous?.assets?.find((entry) => entry.name === asset.name)?.size ?? 0,
}));

const manifest = {
  releases: [
    {
      version: pkg.version,
      name: `Scalmo ${pkg.version}`,
      publishedAt: previous?.publishedAt ?? new Date().toISOString(),
      prerelease: false,
      assets,
    },
  ],
};
await writeFile(manifestUrl, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`release manifest: ${pkg.version}`);
