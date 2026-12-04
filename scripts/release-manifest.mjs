import { execFile, execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = new URL('../', import.meta.url);
const pkg = JSON.parse(await readFile(new URL('package.json', ROOT), 'utf8'));
const manifestUrl = new URL('public/releases.json', ROOT);
const write = process.argv.includes('--write');

function assetLabel(name) {
  if (/portable|\.zip$/i.test(name)) return 'Portable';
  if (/setup|installer/i.test(name)) return 'Installer';
  return 'Windows build';
}

/**
 * The download page reads public/releases.json. A build only reports what it
 * will show; `--write` refreshes that file from the releases that were actually
 * published, so dates and byte sizes come from GitHub instead of a guess.
 */
if (write) {
  const fromStore = () => {
    try {
      const out = execFileSync('git', ['credential', 'fill'], {
        input: 'protocol=https\nhost=github.com\n\n',
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      return out.split('\n').find((line) => line.startsWith('password='))?.slice('password='.length).trim() ?? '';
    } catch {
      return '';
    }
  };
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || fromStore();
  if (!token) {
    console.error('release manifest: no GitHub token available, public/releases.json left alone');
    process.exit(1);
  }
  let repo = '';
  try {
    const { stdout: remote } = await run('git', ['remote', 'get-url', 'origin']);
    repo = remote.trim().match(/github\.com[:/]([^/]+\/[^/.]+)/)?.[1] ?? '';
  } catch {
    repo = '';
  }
  if (!repo) {
    console.error('release manifest: origin is not a GitHub repository, nothing written');
    process.exit(1);
  }
  const response = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=30`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
  });
  if (!response.ok) {
    console.error(`release manifest: GitHub answered ${response.status}, public/releases.json left alone`);
    process.exit(1);
  }
  const releases = await response.json();
  const rows = (Array.isArray(releases) ? releases : [])
    .filter((release) => !release.draft)
    .map((release) => ({
      version: String(release.tag_name ?? '').replace(/^v/i, ''),
      name: release.name || `Scalmo ${String(release.tag_name ?? '').replace(/^v/i, '')}`,
      publishedAt: release.published_at ?? '',
      prerelease: Boolean(release.prerelease),
      assets: (release.assets ?? [])
        .filter((asset) => /\.(exe|msi|zip)$/i.test(asset.name))
        .map((asset) => ({
          name: asset.name,
          label: assetLabel(asset.name),
          size: Number(asset.size) || 0,
          downloads: Number(asset.download_count) || 0,
        })),
    }))
    .filter((row) => row.version && row.assets.length);

  if (!rows.length) {
    console.error('release manifest: GitHub published no assets, public/releases.json left alone');
    process.exit(1);
  }
  await writeFile(manifestUrl, `${JSON.stringify({ releases: rows }, null, 2)}\n`);
  console.log(`release manifest: wrote ${rows.length} published release(s), newest v${rows[0].version}`);
  process.exit(0);
}

let manifest = null;
try {
  manifest = JSON.parse(await readFile(manifestUrl, 'utf8'));
} catch {
  manifest = null;
}

const rows = Array.isArray(manifest?.releases) ? manifest.releases : [];
const entry = rows.find((row) => row.version === pkg.version);
const warnings = [];

if (!manifest) {
  warnings.push('public/releases.json is missing or unreadable - the download page will fail to load.');
} else if (!entry) {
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
