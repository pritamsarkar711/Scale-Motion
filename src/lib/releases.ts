/** Windows release history for the signed-in download desk. */

const RELEASES_API = 'https://api.github.com/repos/pritamsarkar711/Scale-Motion/releases?per_page=30';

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

interface ApiAsset {
  name?: string;
  size?: number;
  browser_download_url?: string;
  download_count?: number;
}

interface ApiRelease {
  tag_name?: string;
  name?: string;
  published_at?: string;
  prerelease?: boolean;
  draft?: boolean;
  assets?: ApiAsset[];
}

function assetLabel(name: string): string {
  if (/setup|installer/i.test(name)) return 'Installer';
  if (/portable/i.test(name)) return 'Portable';
  if (/\.zip$/i.test(name)) return 'Portable ZIP';
  return 'Windows build';
}

function windowsAsset(asset: ApiAsset): ReleaseAsset | null {
  const name = asset.name ?? '';
  if (!/\.(exe|msi|zip)$/i.test(name) || !asset.browser_download_url) return null;
  return {
    name,
    label: assetLabel(name),
    size: Number(asset.size) || 0,
    url: asset.browser_download_url,
    downloads: Number(asset.download_count) || 0,
  };
}

export async function loadReleases(signal?: AbortSignal): Promise<StudioRelease[]> {
  const response = await fetch(RELEASES_API, {
    signal,
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (!response.ok) throw new Error('Release history could not be loaded.');
  const data = (await response.json()) as ApiRelease[];
  return data
    .filter((release) => !release.draft && release.tag_name)
    .map((release) => ({
      version: release.tag_name ?? '',
      name: release.name || release.tag_name || 'Scalmo release',
      publishedAt: release.published_at ?? '',
      prerelease: Boolean(release.prerelease),
      assets: (release.assets ?? []).map(windowsAsset).filter((asset): asset is ReleaseAsset => asset !== null),
    }))
    .filter((release) => release.assets.length > 0);
}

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
