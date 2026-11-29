import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icons';
import {
  Badge,
  Button,
  Card,
  CardHead,
  Empty,
  Field,
  PageHead,
  Range,
  Segmented,
  Select,
  TextInput,
} from '../../components/ui';
import { useSettings } from '../../state/settings';
import { openExternal } from '../../lib/platform';
import {
  STOCK_CATEGORIES,
  STOCK_TYPES,
  formatCount,
  searchAdobeStock,
  trackStock,
  trendingTopics,
  type StockFilters,
  type StockResult,
  type StockSort,
  type StockType,
} from '../../lib/stock';
import { toast } from '../../state/ui';

const SORTS: { value: StockSort; label: string }[] = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'downloads', label: 'Downloads' },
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
  const [type, setType] = useState<StockType>('all');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState<StockSort>('downloads');
  const [minDownloads, setMinDownloads] = useState(0);
  const [orientation, setOrientation] = useState<'all' | 'horizontal' | 'vertical' | 'square'>('all');
  const [result, setResult] = useState<StockResult | null>(null);
  const [loading, setLoading] = useState(false);

  const [clientId, setClientId] = useState(stock.clientId);
  const [accessToken, setAccessToken] = useState(stock.accessToken);
  const [testing, setTesting] = useState(false);

  const controller = useRef<AbortController | null>(null);

  const filters: StockFilters = useMemo(
    () => ({ keyword, type, category, sort, minDownloads, orientation, limit: 40 }),
    [keyword, type, category, sort, minDownloads, orientation],
  );

  const credentials = useMemo(
    () => (stock.clientId && stock.accessToken ? { clientId: stock.clientId, accessToken: stock.accessToken } : null),
    [stock.clientId, stock.accessToken],
  );

  useEffect(() => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    setLoading(true);
    const handle = window.setTimeout(() => {
      void trackStock(filters, credentials, next.signal)
        .then((value) => {
          if (!next.signal.aborted) setResult(value);
        })
        .finally(() => {
          if (!next.signal.aborted) setLoading(false);
        });
    }, 220);
    return () => {
      window.clearTimeout(handle);
      next.abort();
    };
  }, [filters, credentials]);

  const topics = useMemo(() => trendingTopics(result?.assets ?? [], 8), [result]);

  const testConnection = async () => {
    setTesting(true);
    try {
      const probe = await searchAdobeStock(
        { keyword: keyword || 'trending', type: 'all', category: 'all', sort: 'downloads', minDownloads: 0, orientation: 'all', limit: 6 },
        { clientId: clientId.trim(), accessToken: accessToken.trim() },
      );
      setStock({ status: 'ok', testedAt: new Date().toISOString(), statusMessage: `${probe.total} results` });
      toast.ok('Adobe Stock connected');
    } catch (error) {
      setStock({
        status: 'error',
        testedAt: new Date().toISOString(),
        statusMessage: error instanceof Error ? error.message : 'Connection failed',
      });
      toast.error('Adobe Stock rejected those credentials');
    } finally {
      setTesting(false);
    }
  };

  const saved = Boolean(stock.clientId && stock.accessToken);
  const live = result?.source === 'adobe';

  return (
    <div className="fade-in">
      <PageHead
        icon="stock"
        title="Adobe Stock Tracker"
        badge={
          live ? (
            <Badge tone="pro" icon="activity">Live</Badge>
          ) : (
            <Badge tone="free">Sample</Badge>
          )
        }
        actions={
          <Button size="sm" variant="quiet" icon="external" onClick={() => void openExternal('https://stock.adobe.com/search')}>
            Open Adobe Stock
          </Button>
        }
      />

      <div className="split">
        <div className="stack">
          <Card flush>
            <div className="stock-bar">
              <TextInput
                icon="search"
                value={keyword}
                placeholder="Search keywords, niches or themes"
                aria-label="Search Adobe Stock"
                onChange={(event) => setKeyword(event.target.value)}
              />
              <Select
                value={type}
                onChange={(value) => setType(value as StockType)}
                ariaLabel="Content type"
                options={STOCK_TYPES.map((entry) => ({ value: entry.value, label: entry.label }))}
              />
              <Select
                value={sort}
                onChange={(value) => setSort(value as StockSort)}
                ariaLabel="Sort order"
                options={SORTS.map((entry) => ({ value: entry.value, label: entry.label }))}
              />
            </div>
            <div className="stock-chips">
              {topics.length > 0 && <span className="label" style={{ alignSelf: 'center' }}>Trending</span>}
              {topics.map((topic) => (
                <button
                  key={topic.word}
                  type="button"
                  className="chip"
                  onClick={() => setKeyword(topic.word)}
                  title={`${formatCount(topic.downloads)} downloads across results`}
                >
                  {topic.word}
                </button>
              ))}
            </div>
          </Card>

          <Card flush>
            <CardHead
              title={loading ? 'Searching' : `${result?.total ?? 0} results`}
              icon="stock"
              actions={
                <span className="tiny muted">
                  {minDownloads > 0 ? `${formatCount(minDownloads)}+ downloads` : 'All volumes'}
                  {category !== 'all' ? ` · ${category}` : ''}
                </span>
              }
            />
            {!loading && result && result.assets.length === 0 ? (
              <Empty icon="search" title="No assets match" hint="Loosen a filter or try another keyword." />
            ) : (
              <div className="stock-list" aria-busy={loading}>
                {(result?.assets ?? []).map((asset) => (
                  <article className="stock-row" key={asset.id}>
                    <span className="stock-thumb" aria-hidden="true">
                      {asset.thumbnail ? (
                        <img src={asset.thumbnail} alt="" loading="lazy" />
                      ) : (
                        <Icon name={TYPE_ICON[asset.type]} size={17} />
                      )}
                    </span>
                    <div className="stock-main">
                      <span className="stock-title truncate">{asset.title}</span>
                      <span className="tiny muted truncate">
                        {asset.creator} · {asset.category} · {asset.width}×{asset.height}
                        {asset.added ? ` · ${asset.added}` : ''}
                      </span>
                    </div>
                    <div className="stock-stats">
                      <span className="stock-downloads">
                        <Icon name="download" size={12} />
                        {formatCount(asset.downloads)}
                      </span>
                      <span className="tiny muted">{formatCount(asset.views)} views</span>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Open asset on Adobe Stock"
                      onClick={() => void openExternal(asset.link)}
                    >
                      <Icon name="external" size={14} />
                    </button>
                  </article>
                ))}
              </div>
            )}
            {result?.message && (
              <div className="stock-note">
                <Icon name={live ? 'info' : 'message'} size={14} />
                <span>{result.message}</span>
              </div>
            )}
          </Card>
        </div>

        <div className="stack">
          <Card>
            <div className="col" style={{ gap: 12 }}>
              <div className="row-between">
                <span className="label">Filters</span>
                <Button
                  size="sm"
                  variant="quiet"
                  icon="refresh"
                  onClick={() => {
                    setType('all');
                    setCategory('all');
                    setMinDownloads(0);
                    setOrientation('all');
                    setSort('downloads');
                  }}
                >
                  Reset
                </Button>
              </div>
              <Field label="Category">
                <Select
                  value={category}
                  onChange={setCategory}
                  options={[{ value: 'all', label: 'All categories' }, ...STOCK_CATEGORIES.map((item) => ({ value: item, label: item }))]}
                />
              </Field>
              <Field label="Orientation">
                <Segmented
                  block
                  value={orientation}
                  onChange={(value) => setOrientation(value)}
                  options={[
                    { value: 'all', label: 'Any' },
                    { value: 'horizontal', label: 'Wide' },
                    { value: 'vertical', label: 'Tall' },
                    { value: 'square', label: 'Square' },
                  ]}
                />
              </Field>
              <Range
                label="Minimum downloads"
                value={minDownloads}
                min={0}
                max={50000}
                step={1000}
                onChange={setMinDownloads}
                format={(value) => (value === 0 ? 'Any' : `${formatCount(value)}+`)}
              />
            </div>
          </Card>

          <Card>
            <div className="col" style={{ gap: 10 }}>
              <div className="row-between">
                <span className="label">Adobe Stock API</span>
                {stock.status === 'ok' && <Badge tone="ok" icon="check">Connected</Badge>}
                {stock.status === 'error' && <Badge tone="danger">Error</Badge>}
              </div>
              <Field label="Client ID" htmlFor="stock-client">
                <TextInput
                  id="stock-client"
                  value={clientId}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="Your Adobe client ID"
                  onChange={(event) => setClientId(event.target.value)}
                />
              </Field>
              <Field label="Access token" htmlFor="stock-token" hint="Generate an IMS token in Adobe's developer console.">
                <TextInput
                  id="stock-token"
                  type="password"
                  value={accessToken}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder="Bearer token"
                  onChange={(event) => setAccessToken(event.target.value)}
                />
              </Field>
              <div className="row wrap" style={{ gap: 6 }}>
                <Button
                  size="sm"
                  variant="primary"
                  icon="key"
                  disabled={!clientId.trim() || !accessToken.trim()}
                  onClick={() => {
                    setStock({ clientId: clientId.trim(), accessToken: accessToken.trim() });
                    toast.ok('Saved on this device');
                  }}
                >
                  Save
                </Button>
                <Button
                  size="sm"
                  icon="activity"
                  loading={testing}
                  disabled={!clientId.trim() || !accessToken.trim()}
                  onClick={() => void testConnection()}
                >
                  Test
                </Button>
                <Button
                  size="sm"
                  variant="quiet"
                  onClick={() => {
                    setClientId('');
                    setAccessToken('');
                    setStock({ clientId: '', accessToken: '', status: undefined, statusMessage: undefined });
                  }}
                >
                  Clear
                </Button>
              </div>
              <p className="tiny muted">
                {stock.statusMessage || (saved ? 'Keys stay on this device and are sent only to Adobe.' : 'Without keys the tracker shows an offline sample.')}
              </p>
              <Button
                size="sm"
                variant="quiet"
                icon="external"
                onClick={() => void openExternal('https://developer.adobe.com/stock/docs/getting-started/')}
              >
                Get credentials
              </Button>
            </div>
          </Card>

          <Card>
            <div className="col" style={{ gap: 6 }}>
              <span className="label">Reading the data</span>
              <p className="tiny muted">Downloads show proven demand. Views without downloads mark crowded niches.</p>
              <p className="tiny muted">Sort by newest to spot fresh gaps before they saturate.</p>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
