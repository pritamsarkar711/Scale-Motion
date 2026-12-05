import { useEffect, useMemo, useState } from 'react';
import { Icon } from '../components/Icons';
import { Badge, Button, Card, CardHead, Empty, PageHead, Segmented, TextInput } from '../components/ui';
import { ModelCard } from '../components/toolkit';
import { CATEGORY_LABEL, ENGINE_PACKS, modelsFor, type ModelCategory } from '../data/models';
import { refreshEngines, isEngineReady, useInstalledBytes, useVault } from '../engine/vault';
import { desktop, formatBytes, freeDiskBytes, isDesktop } from '../lib/platform';
import { toast } from '../state/ui';

export default function ModelsPage() {
  const [category, setCategory] = useState<ModelCategory>('image-upscale');
  const [query, setQuery] = useState('');
  const [installingEngine, setInstallingEngine] = useState<string | null>(null);
  const installed = useVault((s) => s.installed);
  const engines = useVault((s) => s.engineInstalled);
  const onDisk = useInstalledBytes();
  const [free, setFree] = useState<number | null>(null);

  useEffect(() => {
    if (!isDesktop) return;
    let alive = true;
    // Re-measured whenever weights land so the figure never advertises room
    // that the download that just finished has taken away.
    void freeDiskBytes().then((bytes) => {
      if (alive) setFree(bytes);
    });
    return () => {
      alive = false;
    };
  }, [onDisk]);

  const list = useMemo(() => {
    const base = modelsFor(category);
    return base.filter((model) => {
      if (query.trim() && !`${model.name} ${model.family} ${model.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase())) return false;
      return true;
    });
  }, [category, installed, engines, query]);

  return (
    <div className="fade-in">
      <PageHead
        icon="model"
        title="Models"
        actions={
          isDesktop && onDisk > 0 ? (
            <Button
              size="sm"
              variant="quiet"
              icon="folder"
              onClick={() => void desktop?.models.reveal().catch(() => toast.error('The model folder could not be opened.'))}
            >
              Show folder
            </Button>
          ) : undefined
        }
      />

      {isDesktop && (
        <Card flush style={{ marginBottom: 16 }}>
          <CardHead title="Engine packs" icon="cpu" />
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
                          {pack.sizeMB > 0 && <span>{formatBytes(pack.sizeMB * 1024 * 1024)}</span>}
                        </div>
                      </div>
                      {ready && <Badge tone="ok" icon="check">Installed</Badge>}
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
                          variant="primary"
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
                          Install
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

      <div className="model-toolbar">
        <Segmented
          value={category}
          onChange={(value) => setCategory(value)}
          options={(Object.keys(CATEGORY_LABEL) as ModelCategory[]).map((key) => ({ value: key, label: CATEGORY_LABEL[key] }))}
        />
        <div className="model-toolbar-search">
          <TextInput icon="search" aria-label="Search models" placeholder="Search models" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {isDesktop && free !== null && (
          <span
            className="model-toolbar-count"
            style={free < 500 * 1024 * 1024 ? { color: 'var(--warn)' } : undefined}
            title={free < 500 * 1024 * 1024 ? 'Little space left — large models may be refused' : undefined}
          >
            {onDisk > 0 && `${formatBytes(onDisk)} stored · `}
            {formatBytes(free)} free
          </span>
        )}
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
