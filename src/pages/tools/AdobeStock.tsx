import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Empty, Field, PageHead, Range, Segmented, Select, TextInput } from '../../components/ui';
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
      setError(null);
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

  const saveToken = () => {
    setStock({ apifyToken: token.trim(), status: token.trim() ? 'ok' : undefined });
    toast.ok(token.trim() ? 'Token saved on this device' : 'Token cleared');
  };

  return (
    <div className="fade-in">
      <PageHead
        icon="stock"
        title="Adobe Stock Tracker"
        badge={live ? <Badge tone="pro" icon="activity">Live</Badge> : undefined}
        actions={
          <Button size="sm" variant="quiet" icon="external" onClick={() => void openExternal('https://stock.adobe.com/search')}>
            Adobe Stock
          </Button>
        }
      />

      <Card flush>
        <div className="stock-hero">
          <div className="stock-search">
            <TextInput
              icon="search"
              value={keyword}
              placeholder="Search a niche, subject or keyword"
              aria-label="Search Adobe Stock"
              onChange={(event) => setKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') search();
              }}
            />
            <Button variant="primary" icon="search" onClick={search} loading={loading}>
              Search
            </Button>
          </div>
          <div className="stock-filters">
            <Select
              value={type}
              onChange={(value) => setType(value as StockType)}
              ariaLabel="Content type"
              options={STOCK_TYPES.map((entry) => ({ value: entry.value, label: entry.label }))}
            />
            <Select
              value={category}
              onChange={setCategory}
              ariaLabel="Category"
              options={[{ value: 'all', label: 'All categories' }, ...STOCK_CATEGORIES.map((item) => ({ value: item, label: item }))]}
            />
            <Select
              value={sort}
              onChange={(value) => setSort(value as StockSort)}
              ariaLabel="Sort order"
              options={SORTS.map((entry) => ({ value: entry.value, label: entry.label }))}
            />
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
            <div className="stock-range">
              <Range
                label="Downloads"
                value={minDownloads}
                min={0}
                max={50000}
                step={1000}
                onChange={setMinDownloads}
                format={(value) => (value === 0 ? 'Any' : `${formatCount(value)}+`)}
              />
            </div>
          </div>
          {topics.length > 0 && (
            <div className="stock-chips">
              {topics.map((topic) => (
                <button key={topic.word} type="button" className="chip" onClick={() => { setKeyword(topic.word); setQuery(topic.word); }}>
                  {topic.word}
                </button>
              ))}
            </div>
          )}
        </div>
      </Card>

      {!credentials && (
        <Card>
          <div className="col" style={{ gap: 12 }}>
            <div className="row-between">
              <span className="label">Live data source</span>
              <Badge tone="plain" icon="activity">Apify</Badge>
            </div>
            <Field label="Apify token">
              <TextInput
                type="password"
                value={token}
                spellCheck={false}
                autoComplete="off"
                placeholder="apify_api_..."
                onChange={(event) => setToken(event.target.value)}
              />
            </Field>
            <div className="row wrap" style={{ gap: 6 }}>
              <Button size="sm" variant="primary" icon="key" disabled={!token.trim()} onClick={saveToken}>
                Connect
              </Button>
              <Button size="sm" variant="quiet" icon="external" onClick={() => void openExternal('https://console.apify.com/sign-up')}>
                Get token
              </Button>
            </div>
          </div>
        </Card>
      )}

      <Card flush>
        <CardHead
          title={loading ? 'Searching Adobe Stock' : `${result?.total ?? 0} live results`}
          icon="stock"
          actions={
            result?.assets.length ? (
              <span className="tiny muted">{formatCount(minDownloads)}+ downloads</span>
            ) : undefined
          }
        />
        {error && (
          <div className="stock-note">
            <Icon name="circle-x" size={14} />
            <span>{error}</span>
          </div>
        )}
        {!loading && result && result.assets.length === 0 && !error ? (
          <Empty icon="search" title={result.message ?? 'No assets match'} />
        ) : (
          <div className="stock-grid" aria-busy={loading}>
            {(result?.assets ?? []).map((asset) => (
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
                  <span className="stock-title truncate">{asset.title}</span>
                  <span className="tiny muted truncate">{asset.creator}</span>
                  <div className="stock-card-stats">
                    <span className="stock-downloads">
                      <Icon name="download" size={12} />
                      {formatCount(asset.downloads)}
                    </span>
                    <span className="tiny muted">{formatCount(asset.views)} views</span>
                  </div>
                  <div className="stock-card-meta tiny muted">
                    {asset.category}
                    {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ''}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </Card>

      {credentials && (
        <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
          <Button size="sm" variant="quiet" icon="key" onClick={() => { setStock({ apifyToken: '' }); setToken(''); setResult(null); }}>
            Remove token
          </Button>
        </div>
      )}
    </div>
  );
}
