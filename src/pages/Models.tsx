import { useMemo, useState } from 'react';
import { Icon } from '../components/Icons';
import { Badge, Button, Card, CardHead, Empty, Notice, PageHead, Segmented, Select, TextInput } from '../components/ui';
import { ModelCard } from '../components/toolkit';
import { CATEGORY_LABEL, ENGINE_PACKS, MODELS, modelsFor, type ModelCategory } from '../data/models';
import { useSession } from '../state/session';
import { installModel, refreshEngines, isEngineReady, useVault } from '../engine/vault';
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
      if (filter === 'installed' && model.runtime !== 'classical' && !installed[model.id]) return false;
      if (filter === 'free' && model.tier !== 'free') return false;
      if (filter === 'pro' && model.tier !== 'pro') return false;
      if (query.trim() && !`${model.name} ${model.family} ${model.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase())) return false;
      return true;
    });
  }, [category, filter, installed, query]);

  const totalInstalled = MODELS.filter((m) => m.runtime === 'classical' || installed[m.id]).length;
  const totalBytes = MODELS.filter((m) => installed[m.id]).reduce((sum, m) => sum + m.sizeMB * 1024 * 1024, 0);

  return (
    <div className="fade-in">
      <PageHead
        icon="hard-drive"
        title="Model library"
        sub="Install only the weights you need. Every model is verified on download and stored locally."
        actions={
          <>
            {isDesktop && desktop !== null && (
              <Button icon="folder" onClick={() => desktop?.models.reveal()}>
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
          <span className="tiny muted">Downloaded weights</span>
        </div>
        <div className="stat">
          <span className="stat-label">Vulkan engines</span>
          <div className="stat-value">{engines.length}</div>
          <span className="tiny muted">{isDesktop ? 'GPU packs installed' : 'Desktop app required'}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Plan</span>
          <div className="stat-value">{plan === 'pro' ? 'Pro' : 'Free'}</div>
          <span className="tiny muted">Pro models {plan === 'pro' ? 'unlocked' : 'locked'}</span>
        </div>
      </div>

      <Card flush style={{ marginBottom: 16 }}>
        <CardHead title="Engine packs" icon="cpu" actions={<Badge tone="plain">Optional · GPU</Badge>} />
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
                        <span>{pack.license}</span><span>·</span><span>{pack.sizeMB} MB</span>
                      </div>
                    </div>
                    {ready ? <Badge tone="ok" icon="check">Installed</Badge> : <Badge tone="plain">Not installed</Badge>}
                  </div>
                  <p className="tiny muted">{pack.notes}</p>
                  <div className="row" style={{ gap: 8 }}>
                    {ready ? (
                      <Button
                        size="sm"
                        variant="quiet"
                        icon="trash"
                        onClick={async () => {
                          if (!desktop) return;
                          await desktop.engines.remove(pack.id);
                          await refreshEngines();
                          toast.info(`${pack.name} removed`);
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
                          const platform = desktop.platform as 'win32' | 'linux' | 'darwin';
                          const url = (pack.variants as Record<string, string>)[platform];
                          const result = await desktop.engines.install({ engineId: pack.id, url: url ?? pack.url });
                          setInstallingEngine(null);
                          if (result.ok) {
                            await refreshEngines();
                            toast.ok(`${pack.name} installed`);
                          } else toast.error(result.error || 'Engine install failed');
                        }}
                      >
                        Install engine
                      </Button>
                    )}
                    <span className="tiny muted">{isDesktop ? 'Windows · Linux · macOS' : 'Available in the desktop app'}</span>
                  </div>
                </div>
              );
            })}
          </div>
          <Notice icon="info" style={{ marginTop: 12 } as never}>
            Engine packs are Vulkan builds published by their authors. They are downloaded on demand, never bundled, and run locally without
            a network connection.
          </Notice>
        </div>
      </Card>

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
          options={[
            { value: 'all', label: 'All models' },
            { value: 'installed', label: 'Installed' },
            { value: 'free', label: 'Free' },
            { value: 'pro', label: 'Pro' },
          ]}
          style={{ width: 150 }}
        />
        <div style={{ width: 220 }}>
          <TextInput icon="search" placeholder="Search models" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>

      {list.length === 0 ? (
        <Card>
          <Empty icon="search" title="No models match this filter" hint="Clear the search or switch category." />
        </Card>
      ) : (
        <div className="model-grid">
          {list.map((model) => (
            <ModelCard key={model.id} model={model} />
          ))}
        </div>
      )}

      <Card style={{ marginTop: 18 }}>
        <div className="col" style={{ gap: 10 }}>
          <div className="row" style={{ gap: 8 }}>
            <Icon name="info" size={16} />
            <span className="strong" style={{ fontSize: 13 }}>About these weights</span>
          </div>
          <p className="small muted" style={{ maxWidth: '80ch' }}>
            Only models whose licences permit commercial output are listed as commercial. Models marked “Check licence” carry terms that
            vary by model card — verify them before selling generated work. Non-commercial weights (for example BRIA RMBG 2.0) are
            deliberately excluded from this catalogue.
          </p>
          <div className="row wrap" style={{ gap: 8 }}>
            <Badge tone="ok">Apache-2.0</Badge>
            <Badge tone="ok">MIT</Badge>
            <Badge tone="ok">BSD-3-Clause</Badge>
            <Badge tone="ok">CC-BY-4.0</Badge>
            <Badge tone="warn">Check licence</Badge>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <Button
              size="sm"
              variant="quiet"
              icon="download"
              onClick={async () => {
                const missing = modelsFor(category).filter((m) => m.tier === 'free' && m.runtime !== 'classical');
                if (!missing.length) {
                  toast.info('Nothing to install in this category');
                  return;
                }
                for (const model of missing) {
                  if (useVault.getState().installed[model.id]) continue;
                  const result = await installModel(model);
                  if (!result.ok) {
                    toast.error(`${model.name}: ${result.error}`);
                    break;
                  }
                }
                toast.ok('Free models installed');
              }}
            >
              Install all free models
            </Button>
            <span className="tiny muted">Sequential downloads with live progress.</span>
          </div>
        </div>
      </Card>
    </div>
  );
}
