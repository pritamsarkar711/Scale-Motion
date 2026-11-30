import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Button, Card, Empty, PageHead, Segmented, Select, TextInput } from '../../components/ui';
import { useSettings } from '../../state/settings';
import { openExternal } from '../../lib/platform';
import {
  STOCK_CATEGORIES,
  STOCK_TYPES,
  formatCount,
  trackStock,
  trendingTopics,
  type StockFilters,
  type StockResult,
  type StockSort,
  type StockType,
} from '../../lib/stock';
import { toast } from '../../state/ui';
import { PlatformLogo } from '../../components/PlatformLogo';

const SORTS: { value: StockSort; label: string }[] = [
  { value: 'downloads', label: 'Downloads' },
  { value: 'relevance', label: 'Relevance' },
  { value: 'recent', label: 'Newest' },
];

const TYPE_ICON = {
  image: 'image',
  illustration: 'palette',
  vector: 'vector',
  video: 'film',
} as const;

export default function AdobeStockPage() {
  const stock = useSettings((s) => s.stock);
  const setStock = useSettings((s) => s.setStock);
  const [keyword, setKeyword] = useState('abstract background');
  const [query, setQuery] = useState('abstract background');
  const [type, setType] = useState<StockType>('all');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState<StockSort>('downloads');
  const [minDownloads, setMinDownloads] = useState(0);
  const [orientation, setOrientation] = useState<'all' | 'horizontal' | 'vertical' | 'square'>('all');
  const [result, setResult] = useState<StockResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState(stock.apifyToken ?? '');
  const [tokenOpen, setTokenOpen] = useState(!stock.apifyToken);
  const controller = useRef<AbortController | null>(null);

  const filters: StockFilters = useMemo(
    () => ({ keyword: query, type, category, sort, minDownloads, orientation, limit: 60 }),
    [query, type, category, sort, minDownloads, orientation],
  );
  const credentials = useMemo(() => (stock.apifyToken ? { apifyToken: stock.apifyToken } : null), [stock.apifyToken]);

  const search = () => {
    setQuery(keyword.trim() || 'abstract background');
  };

  useEffect(() => {
    controller.current?.abort();
    if (!credentials) {
      setResult(null);
      setError(stock.apifyToken ? 'Search a keyword or niche.' : null);
      return;
    }
    const next = new AbortController();
    controller.current = next;
    setLoading(true);
    setError(null);
    void trackStock(filters, credentials, next.signal)
      .then((value) => {
        if (!next.signal.aborted) setResult(value);
      })
      .catch((reason: unknown) => {
        if (next.signal.aborted) return;
        setResult(null);
        setError(reason instanceof Error ? reason.message : 'The live search failed.');
      })
      .finally(() => {
        if (!next.signal.aborted) setLoading(false);
      });
    return () => next.abort();
  }, [filters, credentials]);

  const topics = useMemo(() => trendingTopics(result?.assets ?? [], 8), [result]);
  const live = result?.source === 'apify';
  const changed =
    type !== 'all' || category !== 'all' || sort !== 'downloads' || minDownloads > 0 || orientation !== 'all';

  const resetFilters = () => {
    setType('all');
    setCategory('all');
    setSort('downloads');
    setMinDownloads(0);
    setOrientation('all');
  };

  const saveToken = () => {
    const clean = token.trim();
    setStock({ apifyToken: clean, status: clean ? 'ok' : undefined });
    setTokenOpen(!clean);
    toast.ok(clean ? 'Token saved on this device' : 'Token cleared');
  };

  const removeToken = () => {
    setStock({ apifyToken: '' });
    setToken('');
    setResult(null);
    setTokenOpen(true);
  };

  const showResults = Boolean(credentials) && (loading || Boolean(result) || Boolean(error));

  return (
    <div className="fade-in">
      <PageHead
        icon="stock"
        title="Adobe Stock Tracker"
        actions={
          <div className="row" style={{ gap: 6 }}>
            <Button size="sm" variant="quiet" icon="key" onClick={() => setTokenOpen((value) => !value)}>
              Token
            </Button>
            <Button size="sm" variant="quiet" icon="external" onClick={() => void openExternal('https://stock.adobe.com/search')}>
              Adobe Stock
            </Button>
          </div>
        }
      />

      <Card flush className="stock-panel">
        <div className="stock-hero">
          <div className="stock-search-row">
            <div className="stock-search-brand">
              <PlatformLogo id="adobe" size={18} />
            </div>
            <TextInput
              icon="search"
              className="stock-search-input"
              value={keyword}
              placeholder="Search a niche, subject or keyword"
              aria-label="Search Adobe Stock"
              onChange={(event) => setKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') search();
              }}
            />
            <Button variant="primary" icon="search" onClick={search} loading={loading} disabled={!credentials}>
              Search
            </Button>
          </div>

          <div className="stock-filterbar">
            <div className="stock-filter stock-filter-format">
              <span className="stock-filter-label">Format</span>
              <Segmented value={type} onChange={(value) => setType(value as StockType)} options={STOCK_TYPES} />
            </div>
            <div className="stock-filter">
              <span className="stock-filter-label">Category</span>
              <Select
                value={category}
                onChange={setCategory}
                ariaLabel="Category"
                options={[{ value: 'all', label: 'All' }, ...STOCK_CATEGORIES.map((item) => ({ value: item, label: item }))]}
              />
            </div>
            <div className="stock-filter">
              <span className="stock-filter-label">Sort</span>
              <Select
                value={sort}
                onChange={(value) => setSort(value as StockSort)}
                ariaLabel="Sort order"
                options={SORTS.map((entry) => ({ value: entry.value, label: entry.label }))}
              />
            </div>
            <div className="stock-filter stock-filter-shape">
              <span className="stock-filter-label">Shape</span>
              <Segmented
                value={orientation}
                onChange={setOrientation}
                options={[
                  { value: 'all', label: 'Any' },
                  { value: 'horizontal', label: 'Wide' },
                  { value: 'vertical', label: 'Tall' },
                  { value: 'square', label: 'Square' },
                ]}
              />
            </div>
            <div className="stock-filter stock-filter-range">
              <span className="stock-filter-label">Downloads</span>
              <Select
                value={String(minDownloads)}
                onChange={(value) => setMinDownloads(Number(value))}
                ariaLabel="Minimum downloads"
                options={[
                  { value: '0', label: 'Any' },
                  { value: '1000', label: '1K+' },
                  { value: '5000', label: '5K+' },
                  { value: '10000', label: '10K+' },
                  { value: '25000', label: '25K+' },
                  { value: '50000', label: '50K+' },
                ]}
              />
            </div>
            {changed && (
              <button className="link-button stock-reset" type="button" onClick={resetFilters}>
                Reset
              </button>
            )}
          </div>

          {topics.length > 0 && (
            <div className="stock-topics">
              <span className="stock-filter-label">Trending</span>
              <div className="stock-chips">
                {topics.map((topic) => (
                  <button key={topic.word} type="button" className="chip" onClick={() => { setKeyword(topic.word); setQuery(topic.word); }}>
                    {topic.word}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </Card>

      {(!credentials || tokenOpen) && (
        <Card className="stock-token-card">
          <div className="stock-token-row">
            <span className="stock-token-label">
              <Icon name="key" size={15} />
              Apify token
            </span>
            <TextInput
              type="password"
              value={token}
              spellCheck={false}
              autoComplete="off"
              placeholder="apify_api_..."
              aria-label="Apify token"
              onChange={(event) => setToken(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && token.trim()) saveToken();
              }}
            />
            <div className="stock-token-actions">
              <Button size="sm" variant="primary" icon="check" disabled={!token.trim() && !credentials} onClick={saveToken}>
                {credentials ? 'Update' : 'Connect'}
              </Button>
              <Button size="sm" variant="quiet" icon="external" onClick={() => void openExternal('https://console.apify.com/sign-up')}>
                Get token
              </Button>
              {credentials && (
                <Button size="sm" variant="quiet" icon="x" onClick={removeToken}>
                  Disconnect
                </Button>
              )}
            </div>
          </div>
        </Card>
      )}

      {showResults && (
        <Card flush className="stock-results">
          <div className="stock-results-head">
            <div className="stock-results-title">
              <Icon name="stock" size={15} />
              <span>{loading ? 'Searching' : `${result?.total ?? 0} results`}</span>
            </div>
            {!loading && live && minDownloads > 0 && <span className="stock-results-note">{formatCount(minDownloads)}+ downloads</span>}
          </div>

          {error && !loading && (
            <div className="stock-note">
              <Icon name="circle-x" size={14} />
              <span>{error}</span>
            </div>
          )}

          {loading && !result?.assets.length && (
            <div className="stock-grid" aria-busy="true" aria-label="Loading results">
              {Array.from({ length: 8 }).map((_, index) => (
                <div className="stock-skeleton" key={index}>
                  <span className="stock-skeleton-thumb" />
                  <span className="stock-skeleton-line" />
                  <span className="stock-skeleton-line is-short" />
                </div>
              ))}
            </div>
          )}

          {!loading && result && result.assets.length === 0 && !error && (
            <Empty icon="search" title={result.message ?? 'No assets found'} />
          )}

          {result && result.assets.length > 0 && (
            <div className={`stock-grid${loading ? ' is-loading' : ''}`} aria-busy={loading}>
              {result.assets.map((asset) => (
                <article className="stock-card" key={asset.id}>
                  <button
                    type="button"
                    className="stock-card-thumb"
                    aria-label="Open asset on Adobe Stock"
                    onClick={() => void openExternal(asset.link)}
                  >
                    {asset.thumbnail ? (
                      <img src={asset.thumbnail} alt="" loading="lazy" />
                    ) : (
                      <Icon name={TYPE_ICON[asset.type]} size={20} />
                    )}
                    <span className="stock-card-type">
                      <Icon name={TYPE_ICON[asset.type]} size={12} />
                    </span>
                  </button>
                  <div className="stock-card-body">
                    <span className="stock-card-title">{asset.title}</span>
                    <span className="stock-card-creator">{asset.creator}</span>
                    <div className="stock-card-stats">
                      <span className="stock-downloads">
                        <Icon name="download" size={12} />
                        {formatCount(asset.downloads)}
                      </span>
                      <span>{formatCount(asset.views)} views</span>
                      {asset.width && asset.height ? <span>{asset.width}×{asset.height}</span> : null}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
