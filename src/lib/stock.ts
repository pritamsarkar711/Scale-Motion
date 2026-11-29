/**
 * Adobe Stock research.
 *
 * Adobe's Stock API is not CORS-enabled for browser apps and needs an IMS
 * access token, so the tracker talks to it only when the user supplies their
 * own credentials. Without them — or when the call fails — it falls back to a
 * deterministic sample set so the filters stay testable offline. Credentials
 * never leave the device: requests go straight to adobe.io.
 */

export type StockType = 'all' | 'image' | 'video' | 'illustration' | 'vector';
export type StockSort = 'relevance' | 'downloads' | 'recent';

export interface StockFilters {
  keyword: string;
  type: StockType;
  category: string;
  sort: StockSort;
  minDownloads: number;
  orientation: 'all' | 'horizontal' | 'vertical' | 'square';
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
}

export interface StockResult {
  assets: StockAsset[];
  total: number;
  source: 'adobe' | 'sample';
  message?: string;
}

export interface StockCredentials {
  clientId: string;
  accessToken: string;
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

/** Small deterministic PRNG so sample results stay stable between renders. */
function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function random(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) % 100000) / 100000;
  };
}

const SUBJECTS: Record<string, string[]> = {
  Animals: ['red fox in morning light', 'humpback whale breach', 'stray cat portrait', 'heron on a misty lake'],
  Architecture: ['brutalist concrete stair', 'glass lobby interior', 'terracotta apartment facade', 'old town rooftops'],
  Business: ['team stand-up meeting', 'handshake in bright office', 'analyst at dual monitors', 'warehouse logistics line'],
  Food: ['flat lay of seasonal produce', 'espresso pour close-up', 'artisan bread cooling', 'sushi counter detail'],
  'Graphic Resources': ['paper texture overlay', 'brushed ink stroke', 'geometric grid pattern', 'halftone dot field'],
  Landscapes: ['fog over pine ridge', 'desert dunes at dusk', 'glacier meltwater channels', 'storm over open field'],
  Lifestyle: ['morning routine on a balcony', 'cyclist in city rain', 'reading nook with plant', 'family picnic in park'],
  People: ['portrait of a ceramist', 'dancer mid-leap', 'engineer reviewing plans', 'street vendor smiling'],
  Plants: ['monstera leaf backlit', 'wildflower meadow', 'bonsai on stone ledge', 'fern unfurling macro'],
  Science: ['microscope slide detail', 'laboratory glassware row', 'satellite dish array', 'molecular model close-up'],
  Sports: ['trail runner at sunrise', 'swimmer underwater turn', 'basketball court at night', 'climber chalking hands'],
  Technology: ['circuit board macro', 'server rack aisle', 'code reflected in glasses', 'drone over field'],
  Transport: ['freight train in fog', 'cargo ship at dawn', 'tram in old quarter', 'electric car charging'],
  Travel: ['lantern alley at night', 'mountain pass viewpoint', 'coastal train window', 'market spices overhead'],
};

const STYLES: Record<Exclude<StockType, 'all'>, { suffix: string[]; creator: string[] }> = {
  image: { suffix: ['', ' — editorial', ' — natural light', ' — wide shot'], creator: ['L. Marchetti', 'A. Rahman', 'N. Okafor', 'S. Lindqvist'] },
  illustration: { suffix: [' illustration', ' — flat illustration', ' — editorial illustration'], creator: ['M. Ito', 'R. Costa', 'T. Haddad'] },
  vector: { suffix: [' vector set', ' — line vector', ' — vector pattern'], creator: ['V. Petrova', 'J. Park', 'D. Osei'] },
  video: { suffix: [' — 4K clip', ' — slow motion', ' — timelapse'], creator: ['Frame & Field', 'Northlight', 'Aeris Media'] },
};

function sampleAsset(keyword: string, type: Exclude<StockType, 'all'>, category: string, index: number): StockAsset {
  const seed = hash(`${keyword}|${type}|${category}|${index}`);
  const next = random(seed + 7);
  const categoryNames = Object.keys(SUBJECTS);
  const resolved = category !== 'all' && SUBJECTS[category] ? category : categoryNames[seed % categoryNames.length] ?? 'Graphic Resources';
  const subjects = SUBJECTS[resolved] ?? SUBJECTS['Graphic Resources'];
  const subject = subjects[Math.floor(next() * subjects.length)] ?? 'abstract texture';
  const style = STYLES[type];
  const suffix = style.suffix[Math.floor(next() * style.suffix.length)] ?? '';
  const title = `${subject.charAt(0).toUpperCase()}${subject.slice(1)}${keyword ? ` — ${keyword}` : ''}${suffix}`;
  const video = type === 'video';
  const portrait = next() > 0.72;
  const width = video ? (portrait ? 2160 : 3840) : portrait ? 4000 : 6000;
  const height = video ? (portrait ? 3840 : 2160) : portrait ? 6000 : 4000;
  const downloads = Math.round(320 + next() * next() * 240000);
  return {
    id: `sample-${seed.toString(36)}`,
    title,
    type,
    category: resolved,
    downloads,
    views: Math.round(downloads * (3 + next() * 28)),
    width,
    height,
    creator: style.creator[Math.floor(next() * style.creator.length)] ?? 'Scalmo',
    added: new Date(Date.now() - Math.floor(next() * 540) * 86400000).toISOString().slice(0, 10),
    link: `https://stock.adobe.com/search?k=${encodeURIComponent(keyword || subject)}`,
  };
}

function sampleSearch(filters: StockFilters, message?: string): StockResult {
  const types: Exclude<StockType, 'all'>[] = filters.type === 'all' ? ['image', 'illustration', 'vector', 'video'] : [filters.type];
  const count = filters.keyword ? 42 : 56;
  const assets: StockAsset[] = [];
  const seedBase = hash(`${filters.keyword}|${filters.type}|${filters.category}`);
  for (let i = 0; i < count; i++) {
    const type = types[i % types.length];
    const asset = sampleAsset(filters.keyword, type, filters.category, i + (seedBase % 97));
    if (filters.orientation === 'horizontal' && asset.width <= asset.height) continue;
    if (filters.orientation === 'vertical' && asset.height <= asset.width) continue;
    if (filters.orientation === 'square' && Math.abs(asset.width / asset.height - 1) > 0.08) continue;
    if (asset.downloads < filters.minDownloads) continue;
    assets.push(asset);
  }
  if (filters.sort === 'downloads') assets.sort((a, b) => b.downloads - a.downloads);
  else if (filters.sort === 'recent') assets.sort((a, b) => (a.added < b.added ? 1 : -1));
  else assets.sort((a, b) => b.downloads / Math.max(1, b.views) - a.downloads / Math.max(1, a.views));
  const limited = assets.slice(0, filters.limit ?? 48);
  return { assets: limited, total: assets.length, source: 'sample', message };
}

const TYPE_FROM_ADOBE: Record<string, Exclude<StockType, 'all'>> = {
  '1': 'image',
  '2': 'illustration',
  '3': 'vector',
  '4': 'video',
  photo: 'image',
  image: 'image',
  illustration: 'illustration',
  vector: 'vector',
  video: 'video',
};

interface AdobeFile {
  id?: number | string;
  title?: string;
  media_type_id?: number;
  media_type?: string;
  downloads?: number;
  views?: number;
  width?: number;
  height?: number;
  creator_name?: string;
  creation_date?: string;
  thumbnail_url?: string;
  category?: { name?: string };
  category_id?: number;
}

/**
 * Live search against Adobe Stock. Throws when the credentials are rejected or
 * the endpoint is unreachable so the caller can explain and fall back.
 */
export async function searchAdobeStock(filters: StockFilters, credentials: StockCredentials, signal?: AbortSignal): Promise<StockResult> {
  const limit = Math.min(filters.limit ?? 48, 100);
  const params = new URLSearchParams();
  params.set('search_parameters[words]', filters.keyword.trim() || filters.category.toLowerCase() || 'trending');
  params.set('search_parameters[limit]', String(limit));
  params.set('search_parameters[offset]', '0');
  if (filters.type !== 'all') params.set('search_parameters[filters][content_type]', filters.type);
  if (filters.category !== 'all') params.set('search_parameters[filters][category]', filters.category);
  if (filters.orientation !== 'all') params.set('search_parameters[filters][orientation]', filters.orientation);
  if (filters.minDownloads > 0) params.set('search_parameters[filters][min_downloads]', String(filters.minDownloads));
  if (filters.sort === 'downloads') params.set('search_parameters[order]', 'nb_downloads');
  else if (filters.sort === 'recent') params.set('search_parameters[order]', 'creation');
  else params.set('search_parameters[order]', 'relevance');
  params.set('result_columns[]', 'id');
  params.set('result_columns[]', 'title');
  params.set('result_columns[]', 'media_type_id');
  params.set('result_columns[]', 'downloads');
  params.set('result_columns[]', 'views');
  params.set('result_columns[]', 'width');
  params.set('result_columns[]', 'height');
  params.set('result_columns[]', 'creator_name');
  params.set('result_columns[]', 'creation_date');
  params.set('result_columns[]', 'thumbnail_url');
  params.set('result_columns[]', 'category');

  const response = await fetch(`https://stock.adobe.io/Rest/Media/1/Search/Files?${params.toString()}`, {
    signal,
    headers: {
      'x-api-key': credentials.clientId,
      Authorization: `Bearer ${credentials.accessToken}`,
      'x-product': 'Scalmo/1.0',
    },
  });
  if (!response.ok) {
    const detail = response.status === 401 || response.status === 403 ? 'key or token rejected' : `HTTP ${response.status}`;
    throw new Error(`Adobe returned ${detail}`);
  }
  const payload = (await response.json()) as { files?: AdobeFile[]; total_results?: number };
  const assets = (payload.files ?? []).map<StockAsset>((file) => {
    const type = TYPE_FROM_ADOBE[String(file.media_type_id ?? file.media_type ?? '1')] ?? 'image';
    return {
      id: String(file.id ?? Math.random().toString(36).slice(2)),
      title: file.title || 'Untitled asset',
      type,
      category: file.category?.name || 'Uncategorised',
      downloads: Number(file.downloads ?? 0),
      views: Number(file.views ?? 0),
      width: Number(file.width ?? 0),
      height: Number(file.height ?? 0),
      creator: file.creator_name || 'Adobe Stock contributor',
      added: (file.creation_date || '').slice(0, 10),
      thumbnail: file.thumbnail_url,
      link: `https://stock.adobe.com/images/${file.id ?? ''}`,
    };
  });
  return { assets, total: payload.total_results ?? assets.length, source: 'adobe' };
}

export async function trackStock(
  filters: StockFilters,
  credentials: StockCredentials | null,
  signal?: AbortSignal,
): Promise<StockResult> {
  if (!credentials?.clientId || !credentials.accessToken) {
    return sampleSearch(filters, 'Sample data — add an Adobe Stock key to search live.');
  }
  try {
    return await searchAdobeStock(filters, credentials, signal);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Adobe Stock is unreachable';
    return sampleSearch(filters, `${reason}. Showing sample data.`);
  }
}

export function trendingTopics(assets: StockAsset[], limit = 8): { word: string; downloads: number }[] {
  const words = new Map<string, number>();
  const stop = new Set(['the', 'a', 'and', 'of', 'in', 'on', 'with', 'for', 'at', 'to', '—', '–', 'vector', 'set', 'photo']);
  for (const asset of assets) {
    for (const word of asset.title.toLowerCase().split(/[^a-z]+/)) {
      if (word.length < 4 || stop.has(word)) continue;
      words.set(word, (words.get(word) ?? 0) + asset.downloads);
    }
  }
  return [...words.entries()]
    .map(([word, downloads]) => ({ word, downloads }))
    .sort((a, b) => b.downloads - a.downloads)
    .slice(0, limit);
}

export function formatCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}K`;
  return String(value);
}
