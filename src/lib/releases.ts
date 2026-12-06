/** Windows release history served from this site. No external repository links. */

const MANIFEST_URL = '/releases.json';
const LATEST_DOWNLOAD = '/download/latest';
const PORTABLE_DOWNLOAD = '/download/portable';

export interface ReleaseAsset {
  name: string;
  label: string;
  size: number;
  url: string;
  downloads: number;
}

export interface StudioRelease {
  version: string;
  name: string;
  publishedAt: string;
  prerelease: boolean;
  assets: ReleaseAsset[];
}

interface ManifestAsset {
  name?: string;
  label?: string;
  size?: number;
  downloads?: number;
}

interface ManifestRelease {
  version?: string;
  name?: string;
  publishedAt?: string;
  prerelease?: boolean;
  assets?: ManifestAsset[];
}

function assetLabel(name: string): string {
  if (/setup|installer/i.test(name)) return 'Installer';
  if (/portable/i.test(name)) return 'Portable';
  if (/\.zip$/i.test(name)) return 'Portable ZIP';
  return 'Windows build';
}

function readAsset(asset: ManifestAsset): ReleaseAsset | null {
  const name = asset.name ?? '';
  if (!/\.(exe|msi|zip)$/i.test(name)) return null;
  return {
    name,
    label: asset.label || assetLabel(name),
    size: Number(asset.size) || 0,
    // Vercel has a dedicated redirect for the portable build. Pointing every
    // asset at /download/latest made the Portable button fetch the installer.
    url: /portable|\.zip$/i.test(name) ? PORTABLE_DOWNLOAD : LATEST_DOWNLOAD,
    downloads: Number(asset.downloads) || 0,
  };
}

export async function loadReleases(signal?: AbortSignal): Promise<StudioRelease[]> {
  const response = await fetch(MANIFEST_URL, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error('The download desk is offline.');
  const payload = (await response.json()) as { releases?: ManifestRelease[] } | ManifestRelease[];
  const rows = Array.isArray(payload) ? payload : payload.releases ?? [];
  return rows
    .filter((release) => release.version)
    .map((release) => ({
      version: release.version ?? '',
      name: release.name || release.version || 'Scalmo release',
      publishedAt: release.publishedAt ?? '',
      prerelease: Boolean(release.prerelease),
      assets: (release.assets ?? []).map(readAsset).filter((asset): asset is ReleaseAsset => asset !== null),
    }))
    .filter((release) => release.assets.length > 0);
}

/** Newest published build, with drafts and pre-releases skipped. */
export function pickLatestRelease(releases: StudioRelease[]): StudioRelease | null {
  if (!releases.length) return null;
  return releases.find((release) => !release.prerelease) ?? releases[0] ?? null;
}

export interface ReleaseDownloads {
  installer: ReleaseAsset | null;
  portable: ReleaseAsset | null;
}

/**
 * The two builds a customer can choose. Matching is by name first so a release
 * that labels both assets the same way still offers the right pair.
 */
export function releaseDownloads(release: StudioRelease | null): ReleaseDownloads {
  if (!release) return { installer: null, portable: null };
  const assets = release.assets;
  const portable =
    assets.find((asset) => /portable/i.test(asset.name)) ??
    assets.find((asset) => /portable/i.test(asset.label)) ??
    null;
  const installer =
    assets.find((asset) => /setup|installer/i.test(asset.name)) ??
    assets.find((asset) => /installer/i.test(asset.label)) ??
    assets.find((asset) => asset !== portable && /\.(exe|msi)$/i.test(asset.name)) ??
    null;
  return { installer, portable };
}

/**
 * Divided by 1024 squared and labelled megabytes, which is how Windows reports
 * the same file in Explorer: the figure on the page matches the download.
 */
export function formatReleaseSize(bytes: number): string {
  if (!bytes) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatReleaseDate(value: string): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
