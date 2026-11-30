/**
 * Live Adobe Stock research.
 *
 * Adobe has no public contributor API, so the tracker reads public catalogue
 * data through the Apify actor `clearpath/adobe-stock-scraper`. The token is
 * stored on this device and sent only to api.apify.com. There is no sample
 * fallback: without a token the tracker stays empty instead of inventing data.
 *
 * The actor has no upload-date input, so date windows are fetched as the
 * newest catalogue rows and filtered against each asset's real `createdAt`.
 */

export type StockType = 'all' | 'image' | 'video' | 'illustration' | 'vector';
export type StockSort = 'relevance' | 'downloads' | 'recent';
export type StockDateRange = 'any' | 'last7' | 'last13' | 'last3m' | 'last6m' | 'last1y';
export type StockOrientation = 'all' | 'horizontal' | 'vertical' | 'square';

export interface StockFilters {
  keyword: string;
  type: StockType;
  category: string;
  sort: StockSort;
  dateRange: StockDateRange;
  minDownloads: number;
  orientation: StockOrientation;
  limit?: number;
}

export interface StockAsset {
  id: string;
  title: string;
  type: Exclude<StockType, 'all'>;
  category: string;
  downloads: number;
  views: number;
  width: number;
  height: number;
  creator: string;
  added: string;
  thumbnail?: string;
  link: string;
  ai?: boolean;
  premium?: boolean;
  free?: boolean;
}

export interface StockResult {
  assets: StockAsset[];
  total: number;
  source: 'apify' | 'none';
  message?: string;
}

export interface StockCredentials {
  apifyToken: string;
}

export const STOCK_CATEGORIES = [
  'Animals',
  'Architecture',
  'Business',
  'Food',
  'Graphic Resources',
  'Landscapes',
  'Lifestyle',
  'People',
  'Plants',
  'Science',
  'Sports',
  'Technology',
  'Transport',
  'Travel',
];

export const STOCK_TYPES: { value: StockType; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'image', label: 'Photos' },
  { value: 'illustration', label: 'Illustrations' },
  { value: 'vector', label: 'Vectors' },
  { value: 'video', label: 'Video' },
];

export const STOCK_DATE_RANGES: { value: StockDateRange; label: string; days: number | null }[] = [
  { value: 'any', label: 'Any time', days: null },
  { value: 'last7', label: 'Last 7 Days', days: 7 },
  { value: 'last13', label: 'Last 13 Days', days: 13 },
  { value: 'last3m', label: 'Last 3 Months', days: 90 },
  { value: 'last6m', label: 'Last 6 Months', days: 180 },
  { value: 'last1y', label: 'Last 1 Year', days: 365 },
];

export function stockDateLabel(range: StockDateRange): string {
  return STOCK_DATE_RANGES.find((entry) => entry.value === range)?.label ?? 'Any time';
}

export function formatCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}K`;
  return String(Math.round(value));
}

const ACTOR = 'clearpath~adobe-stock-scraper';
const RUN_URL = `https://api.apify.com/v2/acts/${ACTOR}/run-sync-get-dataset-items`;

function typeFrom(value: unknown): Exclude<StockType, 'all'> {
  const text = String(value ?? '').toLowerCase();
  if (/video|film|motion/.test(text)) return 'video';
  if (/vector|eps/.test(text)) return 'vector';
  if (/illustration|graphic/.test(text)) return 'illustration';
  return 'image';
}

function contentTypeFor(type: StockType): string | null {
  if (type === 'all') return null;
  return type === 'image' ? 'photo' : type;
}

function numberFrom(value: unknown): number {
  if (typeof value === 'number') return value;
  const parsed = Number(String(value ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function pickString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return '';
}

function mapAsset(item: Record<string, unknown>): StockAsset {
  const id = pickString(item.id, item.assetId, item.contentId, item.asset_id) || crypto.randomUUID();
  const width = numberFrom(item.width ?? item.assetWidth ?? item.imageWidth);
  const height = numberFrom(item.height ?? item.assetHeight ?? item.imageHeight);
  const nested = (value: unknown, key: string) =>
    value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
  const preview = pickString(
    item.thumbnailUrl,
    item.thumbnailLargeUrl,
    nested(item.thumbnail, 'url'),
    typeof item.thumbnail === 'string' ? item.thumbnail : undefined,
    item.previewUrl,
    nested(item.preview, 'url'),
    typeof item.preview === 'string' ? item.preview : undefined,
    item.imageUrl,
    item.contentUrl,
    item.thumbnail_url,
  );
  const safePreview = preview.startsWith('http') ? preview : undefined;
  const premiumLevel = pickString(item.premiumLevel).toLowerCase();
  return {
    id,
    title: pickString(item.title, item.name, item.description) || `Adobe Stock ${id}`,
    type: typeFrom(item.mediaType ?? item.type ?? item.assetType ?? item.contentType),
    category: pickString(item.category, item.categoryName) || 'Uncategorised',
    downloads: numberFrom(item.downloads ?? item.downloadCount ?? item.download_count ?? item.nbDownloads ?? nested(item.stats, 'downloads')),
    views: numberFrom(item.views ?? item.viewCount ?? item.view_count ?? nested(item.stats, 'views')),
    width,
    height,
    creator: pickString(item.creator, item.creatorName, item.author, item.ownerName) || 'Unknown creator',
    added: pickString(item.createdAt, item.publishedAt, item.added, item.date),
    thumbnail: safePreview,
    link: pickString(item.url, item.link, item.assetUrl, item.pageUrl) ||
      `https://stock.adobe.com/images/${encodeURIComponent(pickString(item.title, 'asset').toLowerCase().replace(/[^a-z0-9]+/g, '-'))}/${id}`,
    ai: Boolean(item.isAiGenerated ?? item.aiGenerated ?? item.isGenerativeAi ?? item.isFireflyGenerated),
    premium: Boolean(item.isPremium) || premiumLevel === 'premium',
    free: Boolean(item.isFree) || premiumLevel === 'free',
  };
}

function cutoffFor(range: StockDateRange): number | null {
  const days = STOCK_DATE_RANGES.find((entry) => entry.value === range)?.days ?? null;
  return days ? Date.now() - days * 86_400_000 : null;
}

export async function trackStock(
  filters: StockFilters,
  credentials: StockCredentials | null,
  signal?: AbortSignal,
): Promise<StockResult> {
  const token = credentials?.apifyToken.trim();
  if (!token) {
    return {
      assets: [],
      total: 0,
      source: 'none',
      message: 'Add an Apify token in Settings to load live Adobe Stock data.',
    };
  }
  const query = filters.keyword.trim() || filters.category;
  if (!query || query === 'all') {
    return { assets: [], total: 0, source: 'none', message: 'Search a keyword or niche.' };
  }

  const limit = Math.min(filters.limit ?? 60, 200);
  const dated = filters.dateRange !== 'any';
  // Date windows need the newest catalogue rows; the chosen sort is applied
  // on this device after the real upload dates have been filtered.
  const requestLimit = dated ? 200 : limit;
  const actorSort = dated ? 'newest' : filters.sort === 'downloads' ? 'downloads' : filters.sort === 'recent' ? 'newest' : undefined;
  const contentType = contentTypeFor(filters.type);
  const body = {
    searchQueries: [query],
    maxItems: requestLimit,
    ...(contentType ? { contentTypes: [contentType] } : {}),
    ...(filters.orientation !== 'all' ? { orientation: filters.orientation } : {}),
    ...(actorSort ? { sortBy: actorSort } : {}),
  };
  let response: Response;
  try {
    response = await fetch(`${RUN_URL}?token=${encodeURIComponent(token)}&format=json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new Error('Apify could not be reached from this browser. Check the token and your connection.');
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    if (response.status === 401 || response.status === 403) {
      throw new Error('Apify rejected the token. Check it in Settings.');
    }
    throw new Error(`Apify returned ${response.status}. ${detail.slice(0, 160)}`.trim());
  }
  const payload = (await response.json()) as unknown;
  const rows = Array.isArray(payload)
    ? payload
    : Array.isArray((payload as { items?: unknown[] })?.items)
      ? ((payload as { items: unknown[] }).items)
      : [];
  let assets = rows
    .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object')
    .map(mapAsset);

  const cutoff = cutoffFor(filters.dateRange);
  if (cutoff !== null) {
    assets = assets.filter((asset) => {
      const uploaded = Date.parse(asset.added);
      return Number.isFinite(uploaded) && uploaded >= cutoff;
    });
  }
  if (filters.type !== 'all') assets = assets.filter((asset) => asset.type === filters.type);
  if (filters.orientation === 'horizontal') assets = assets.filter((asset) => asset.width > asset.height);
  if (filters.orientation === 'vertical') assets = assets.filter((asset) => asset.height > asset.width);
  if (filters.orientation === 'square' && assets.length) {
    assets = assets.filter((asset) => Math.abs(asset.width / Math.max(1, asset.height) - 1) <= 0.08);
  }
  if (filters.minDownloads > 0) assets = assets.filter((asset) => asset.downloads >= filters.minDownloads);
  if (filters.category !== 'all') {
    assets = assets.filter((asset) => asset.category.toLowerCase().includes(filters.category.toLowerCase()));
  }
  if (filters.sort === 'downloads') assets.sort((a, b) => b.downloads - a.downloads);
  else if (filters.sort === 'recent') assets.sort((a, b) => (a.added < b.added ? 1 : -1));
  else assets.sort((a, b) => b.downloads / Math.max(1, b.views) - a.downloads / Math.max(1, a.views));
  return {
    assets: assets.slice(0, limit),
    total: assets.length,
    source: 'apify',
    message: assets.length ? undefined : dated ? 'No assets were uploaded in that date range.' : 'No live assets matched those filters.',
  };
}

export function trendingTopics(assets: StockAsset[], limit = 8): { word: string; downloads: number }[] {
  const scores = new Map<string, number>();
  for (const asset of assets) {
    for (const word of asset.title.toLowerCase().split(/[^a-z]+/)) {
      if (word.length < 4) continue;
      scores.set(word, (scores.get(word) ?? 0) + Math.max(1, asset.downloads));
    }
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([word, downloads]) => ({ word, downloads }));
}
