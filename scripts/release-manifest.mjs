import { readFile } from 'node:fs/promises';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const manifest = JSON.parse(await readFile(new URL('../public/releases.json', import.meta.url), 'utf8'));

/**
 * The download page reads public/releases.json, and this step only reports what
 * it will show. Published dates and byte sizes belong to whoever uploaded the
 * assets, so a build must never write them.
 */
const rows = Array.isArray(manifest?.releases) ? manifest.releases : [];
const entry = rows.find((row) => row.version === pkg.version);
const warnings = [];

if (!entry) {
  const newest = rows[0]?.version;
  warnings.push(
    `v${pkg.version} is not in public/releases.json - the download page still offers ${newest ? `v${newest}` : 'nothing'}.`,
  );
} else {
  const assets = Array.isArray(entry.assets) ? entry.assets : [];
  if (!assets.length) warnings.push(`v${pkg.version} lists no downloadable assets.`);
  for (const asset of assets) {
    if (!Number(asset.size)) warnings.push(`v${pkg.version} ${asset.name ?? 'asset'} has no recorded size.`);
  }
  const publishedAt = entry.publishedAt ? new Date(entry.publishedAt).getTime() : NaN;
  if (Number.isNaN(publishedAt)) warnings.push(`v${pkg.version} has no publish date.`);
  else if (publishedAt > Date.now()) warnings.push(`v${pkg.version} claims a publish date in the future.`);
  else {
    const age = Math.round((Date.now() - publishedAt) / 86_400_000);
    console.log(`release manifest: v${pkg.version} published ${age} day(s) ago, ${assets
      .map((asset) => `${asset.name} ${(Number(asset.size) / 1_048_576).toFixed(0)} MB`)
      .join(' / ')}`);
  }
}

for (const warning of warnings) console.warn(`release manifest: ${warning}`);
