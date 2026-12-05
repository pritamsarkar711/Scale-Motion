import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icons';
import { Button, Card, Empty, IconButton, PageHead, Select, TextInput } from '../../components/ui';
import { useSettings } from '../../state/settings';
import { openExternal } from '../../lib/platform';
import {
  STOCK_CATEGORIES,
  STOCK_DATE_RANGES,
  STOCK_TYPES,
  formatCount,
  stockDateLabel,
  trackStock,
  trendingTopics,
  type StockAsset,
  type StockDateRange,
  type StockFilters,
  type StockResult,
  type StockSort,
  type StockType,
} from '../../lib/stock';
import { ADOBE_STOCK_MARK } from '../../components/brand/assets';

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

const TYPE_LABEL = {
  image: 'Photo',
  illustration: 'Illustration',
  vector: 'Vector',
  video: 'Video',
} as const;

function shortDate(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return 'Date unknown';
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function StockThumb({ asset }: { asset: StockAsset }) {
  const [failed, setFailed] = useState(false);
  if (asset.thumbnail && !failed) {
    return <img src={asset.thumbnail} alt={asset.title} loading="lazy" onError={() => setFailed(true)} />;
  }
  return (
    <span className="stock-thumb-fallback">
      <Icon name={TYPE_ICON[asset.type]} size={22} />
    </span>
  );
}

export default function AdobeStockPage() {
  const apifyToken = useSettings((s) => s.stock.apifyToken);
  const [keyword, setKeyword] = useState('abstract background');
  const [query, setQuery] = useState('abstract background');
  const [type, setType] = useState<StockType>('all');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState<StockSort>('downloads');
  const [dateRange, setDateRange] = useState<StockDateRange>('any');
  const [minDownloads, setMinDownloads] = useState(0);
  const [result, setResult] = useState<StockResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  const filters: StockFilters = useMemo(
    () => ({ keyword: query, type, category, sort, dateRange, minDownloads, orientation: 'all', limit: 60 }),
    [query, type, category, sort, dateRange, minDownloads],
  );
  const credentials = useMemo(() => (apifyToken ? { apifyToken } : null), [apifyToken]);

  const search = () => {
    setQuery(keyword.trim() || 'abstract background');
  };

  useEffect(() => {
    controller.current?.abort();
    if (!credentials) {
      setResult(null);
      setError(null);
      setLoading(false);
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
    type !== 'all' || category !== 'all' || sort !== 'downloads' || dateRange !== 'any' || minDownloads > 0;

  const resetFilters = () => {
    setType('all');
    setCategory('all');
    setSort('downloads');
    setDateRange('any');
    setMinDownloads(0);
  };

  const showResults = Boolean(credentials) && (loading || Boolean(result) || Boolean(error));

  const clearResults = () => {
    controller.current?.abort();
    controller.current = null;
    setLoading(false);
    setResult(null);
    setError(null);
  };

  return (
    <div className="fade-in">
      <PageHead
        logo={<img src={ADOBE_STOCK_MARK} alt="" role="presentation" />}
        title="Adobe Stock Tracker"
      />

      <Card flush className="stock-panel">
        <div className="stock-hero">
          <div className="stock-search-row">
            <TextInput
              className="stock-search-input"
              value={keyword}
              placeholder="Search a niche, subject or keyword"
              aria-label="Search Adobe Stock"
              onChange={(event) => setKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') search();
              }}
            />
            <Button variant="primary" onClick={search} loading={loading} disabled={!credentials || !keyword.trim()}>
              Search
            </Button>
          </div>

          <div className="stock-filterbar">
            <div className="stock-filter stock-filter-format">
              <span className="stock-filter-label">Format</span>
              <Select
                value={type}
                onChange={(value) => setType(value as StockType)}
                ariaLabel="Format"
                options={STOCK_TYPES}
              />
            </div>
            <div className="stock-filter">
              <span className="stock-filter-label">Date range</span>
              <Select
                value={dateRange}
                onChange={(value) => setDateRange(value as StockDateRange)}
                ariaLabel="Date range"
                options={STOCK_DATE_RANGES.map(({ value, label }) => ({ value, label }))}
              />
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
                  <button
                    key={topic.word}
                    type="button"
                    className="chip"
                    onClick={() => {
                      setKeyword(topic.word);
                      setQuery(topic.word);
                    }}
                  >
                    {topic.word}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </Card>

      {!credentials && (
        <Card className="stock-connect">
          <Empty
            icon="key"
            title="Connect Adobe Stock in Settings"
            action={
              <Link to="/app/settings" className="btn btn-sm">
                Open Settings
              </Link>
            }
          />
        </Card>
      )}

      {showResults && (
        <Card flush className="stock-results">
          <div className="stock-results-head">
            <div className="stock-results-title">
              <Icon name="stock" size={15} />
              <span>{loading ? 'Searching' : `${result?.total ?? 0} results`}</span>
            </div>
            {!loading && (
              <span className="stock-results-note">
                {dateRange !== 'any' ? stockDateLabel(dateRange) : 'Any time'}
                {live && minDownloads > 0 ? ` · ${formatCount(minDownloads)}+ downloads` : ''}
              </span>
            )}
            {!loading && (result || error) && (
              <IconButton size="sm" variant="quiet" icon="x" label="Clear results" onClick={clearResults} />
            )}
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
                    aria-label={`Open ${asset.title} on Adobe Stock`}
                    onClick={() => void openExternal(asset.link)}
                  >
                    <StockThumb asset={asset} />
                    <span className="stock-card-type">
                      <Icon name={TYPE_ICON[asset.type]} size={11} />
                      {TYPE_LABEL[asset.type]}
                    </span>
                    {asset.ai && <span className="stock-card-ai">AI</span>}
                  </button>
                  <div className="stock-card-body">
                    <span className="stock-card-title" title={asset.title}>{asset.title}</span>
                    <span className="stock-card-creator">
                      {asset.creator}
                      {asset.category && asset.category !== 'Uncategorised' ? ` · ${asset.category}` : ''}
                    </span>
                    <div className="stock-card-stats">
                      <span className="stock-downloads">
                        <Icon name="download" size={12} />
                        {formatCount(asset.downloads)}
                      </span>
                      <span>
                        <Icon name="eye" size={12} />
                        {formatCount(asset.views)}
                      </span>
                      {asset.width > 0 && asset.height > 0 ? (
                        <span>{asset.width}×{asset.height}</span>
                      ) : null}
                    </div>
                    <div className="stock-card-foot">
                      <span>{shortDate(asset.added)}</span>
                      <span className="stock-card-actions">
                        {asset.free ? <span className="stock-license">Free</span> : asset.premium ? <span className="stock-license">Premium</span> : null}
                        <button type="button" className="stock-open" onClick={() => void openExternal(asset.link)}>
                          Open
                          <Icon name="arrow-up-right" size={11} />
                        </button>
                      </span>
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
