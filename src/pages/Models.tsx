import { useMemo, useState } from 'react';
import { Icon } from '../components/Icons';
import { Badge, Button, Card, CardHead, Empty, PageHead, Segmented, Select, TextInput } from '../components/ui';
import { ModelCard } from '../components/toolkit';
import { CATEGORY_LABEL, ENGINE_PACKS, MODELS, modelsFor, type ModelCategory } from '../data/models';
import { useSession } from '../state/session';
import { refreshEngines, isEngineReady, isModelReady, useVault } from '../engine/vault';
import { desktop, formatBytes, isDesktop } from '../lib/platform';
import { toast } from '../state/ui';

type Filter = 'all' | 'installed' | 'free' | 'pro';

export default function ModelsPage() {
  const [category, setCategory] = useState<ModelCategory>('image-upscale');
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [installingEngine, setInstallingEngine] = useState<string | null>(null);
  const plan = useSession((s) => s.plan);
  const installed = useVault((s) => s.installed);
  const engines = useVault((s) => s.engineInstalled);

  const list = useMemo(() => {
    const base = modelsFor(category);
    return base.filter((model) => {
      if (filter === 'installed' && !isModelReady(model)) return false;
      if (filter === 'free' && model.tier !== 'free') return false;
      if (filter === 'pro' && model.tier !== 'pro') return false;
      if (query.trim() && !`${model.name} ${model.family} ${model.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase())) return false;
      return true;
    });
  }, [category, filter, installed, engines, query]);

  const totalInstalled = MODELS.filter((m) => isModelReady(m)).length;
  const totalBytes = MODELS.filter((m) => installed[m.id]).reduce((sum, m) => sum + m.sizeMB * 1024 * 1024, 0);

  return (
    <div className="fade-in">
      <PageHead
        icon="hard-drive"
        title="Model library"
        actions={
          <>
            {isDesktop && desktop !== null && (
              <Button
                icon="folder"
                onClick={async () => {
                  try {
                    await desktop?.models.reveal();
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : 'The folder could not be opened.');
                  }
                }}
              >
                Open folder
              </Button>
            )}
            <Button
              icon="refresh"
              onClick={async () => {
                await refreshEngines();
                toast.info('Model state refreshed');
              }}
            >
              Refresh
            </Button>
          </>
        }
      />

      <div className="grid grid-stats" style={{ marginBottom: 16 }}>
        <div className="stat">
          <span className="stat-label">Ready to use</span>
          <div className="stat-value">{totalInstalled}</div>
          <span className="tiny muted">of {MODELS.length} models</span>
        </div>
        <div className="stat">
          <span className="stat-label">Local storage</span>
          <div className="stat-value">{totalBytes ? formatBytes(totalBytes) : '0 B'}</div>
        </div>
        <div className="stat">
          <span className="stat-label">Vulkan engines</span>
          <div className="stat-value">{engines.length}</div>
        </div>
        <div className="stat">
          <span className="stat-label">Plan</span>
          <div className="stat-value">{plan === 'pro' ? 'Pro' : 'Free'}</div>
        </div>
      </div>

      {isDesktop && (
        <Card flush style={{ marginBottom: 16 }}>
          <CardHead title="Engine packs" icon="cpu" actions={<Badge tone="plain">GPU</Badge>} />
          <div className="card-body">
            <div className="grid grid-2">
              {ENGINE_PACKS.map((pack) => {
                const ready = isEngineReady(pack.id) || engines.includes(pack.id);
                return (
                  <div key={pack.id} className="model-card" style={{ gap: 8 }}>
                    <div className="model-head">
                      <span className="model-logo"><Icon name="cpu" size={16} /></span>
                      <div className="grow">
                        <div className="model-name">{pack.name}</div>
                        <div className="model-meta">
                          <span>{pack.license}</span><span>·</span><span>{formatBytes(pack.sizeMB * 1024 * 1024)}</span>
                        </div>
                      </div>
                      {ready ? <Badge tone="ok" icon="check">Installed</Badge> : <Badge tone="plain">Not installed</Badge>}
                    </div>
                            <div className="row" style={{ gap: 8 }}>
                      {ready ? (
                        <Button
                          size="sm"
                          variant="quiet"
                          icon="trash"
                          onClick={async () => {
                            if (!desktop) return;
                            try {
                              const result = await desktop.engines.remove(pack.id);
                              if (!result.ok) {
                                toast.error('The engine could not be removed.');
                                return;
                              }
                              await refreshEngines();
                              toast.info(`${pack.name} removed`);
                            } catch (error) {
                              toast.error(error instanceof Error ? error.message : 'The engine could not be removed.');
                            }
                          }}
                        >
                          Remove engine
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          icon="download"
                          loading={installingEngine === pack.id}
                          disabled={!isDesktop}
                          onClick={async () => {
                            if (!desktop) return;
                            setInstallingEngine(pack.id);
                            try {
                              const platform = desktop.platform as 'win32' | 'linux' | 'darwin';
                              const url = (pack.variants as Record<string, string>)[platform];
                              const result = await desktop.engines.install({ engineId: pack.id, url: url ?? pack.url });
                              if (result.ok) {
                                await refreshEngines();
                                toast.ok(`${pack.name} installed`);
                              } else toast.error(result.error || 'Engine install failed');
                            } catch (error) {
                              toast.error(error instanceof Error ? error.message : 'Engine install failed');
                            } finally {
                              setInstallingEngine(null);
                            }
                          }}
                        >
                          Install engine
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </Card>
      )}

      <div className="row wrap" style={{ gap: 10, marginBottom: 14 }}>
        <Segmented
          value={category}
          onChange={(value) => setCategory(value)}
          options={(Object.keys(CATEGORY_LABEL) as ModelCategory[]).map((key) => ({ value: key, label: CATEGORY_LABEL[key] }))}
        />
        <div className="spacer" />
        <Select
          value={filter}
          onChange={(value) => setFilter(value as Filter)}
          ariaLabel="Filter models"
          options={[
            { value: 'all', label: 'All' },
            { value: 'installed', label: 'Installed' },
            { value: 'free', label: 'Free' },
            { value: 'pro', label: 'Pro' },
          ]}
          style={{ width: 150 }}
        />
        <div style={{ width: 220 }}>
          <TextInput icon="search" aria-label="Search models" placeholder="Search models" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {list.length === 0 ? (
        <Card>
          <Empty icon="search" title="No models match this filter" />
        </Card>
      ) : (
        <div className="model-grid">
          {list.map((model) => (
            <ModelCard key={model.id} model={model} />
          ))}
        </div>
      )}

    </div>
  );
}
