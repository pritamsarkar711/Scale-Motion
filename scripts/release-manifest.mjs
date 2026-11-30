import { readFile, writeFile } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const publishedAt = new Date().toISOString();
const manifest = {
  releases: [
    {
      version: pkg.version,
      name: `Scalmo ${pkg.version}`,
      publishedAt,
      prerelease: false,
      assets: [
        { name: 'Scalmo-Setup.exe', label: 'Installer', size: 0 },
        { name: 'Scalmo-Portable.exe', label: 'Portable', size: 0 },
      ],
    },
  ],
};
await writeFile(new URL('../public/releases.json', import.meta.url), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`release manifest: ${pkg.version}`);
