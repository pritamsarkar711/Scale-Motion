import { useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Dropzone, Field, Notice, PageHead, Select, TextArea, TextInput } from '../../components/ui';
import { RunPanel, useTask } from '../../components/toolkit';
import { analyseCanvas, generateMetadata, inspectMetadata, metadataCsv, providerSupportsVision, type ImageAnalysis, type MetadataResult } from '../../engine/metadata';
import { PROVIDERS, testProvider, type ProviderModel } from '../../lib/providers';
import { useSettings } from '../../state/settings';
import { useSession } from '../../state/session';
import { decodeImage, ctx2d, slugName } from '../../engine/image';
import { isImageFile, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';

interface LoadedFile {
  name: string;
  raster: boolean;
  canvas?: HTMLCanvasElement;
  analysis?: ImageAnalysis;
  note?: string;
}

function tokensFromName(name: string): string[] {
  return name
    .replace(/\.[a-z0-9]+$/i, '')
    .split(/[^a-z0-9]+/i)
    .map((token) => token.toLowerCase())
    .filter((token) => token.length > 2)
    .slice(0, 8);
}

export default function MetadataPage() {
  const plan = useSession((s) => s.plan);
  const providers = useSettings((s) => s.providers);
  const setProvider = useSettings((s) => s.setProvider);
  const [providerId, setProviderId] = useState('gemini');
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [notes, setNotes] = useState('');
  const [result, setResult] = useState<MetadataResult | null>(null);
  const [discovered, setDiscovered] = useState<ProviderModel[]>([]);
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const task = useTask();
  const bitmap = useRef<ImageBitmap | null>(null);

  const provider = PROVIDERS.find((entry) => entry.id === providerId) ?? PROVIDERS[0];
  const credentials = providers[providerId as keyof typeof providers];
  const locked = provider.proOnly && plan !== 'pro';
  const models = useMemo(() => {
    const curated = provider.curated.filter((model) => plan === 'pro' || model.tier === 'free');
    const extra = discovered.filter((model) => !curated.some((entry) => entry.id === model.id));
    return [...curated, ...extra];
  }, [provider, plan, discovered]);

  const loadFile = async (incoming: File) => {
    const raster = isImageFile(incoming.name, incoming.type);
    if (!raster) {
      const allowed = /\.(eps|svg|ai|pdf)$/i.test(incoming.name);
      if (!allowed) {
        toast.error('Use JPG, PNG, WebP, EPS, SVG, AI or PDF.');
        return;
      }
      setFile({ name: incoming.name, raster: false, note: 'Vector file — the model works from the file name and your notes.' });
      setResult(null);
      return;
    }
    try {
      bitmap.current?.close();
      const image = await decodeImage(incoming, incoming.name);
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      ctx2d(canvas, false).drawImage(image.bitmap, 0, 0);
      bitmap.current = image.bitmap;
      setFile({ name: incoming.name, raster: true, canvas, analysis: analyseCanvas(canvas, incoming.name) });
      setResult(null);
      task.reset();
    } catch {
      toast.error('That image could not be decoded.');
    }
  };

  const analysisFor = (loaded: LoadedFile): ImageAnalysis => {
    if (loaded.analysis) return loaded.analysis;
    return {
      dominant: ['#c9c7c0', '#8a8880', '#4a4945'],
      brightness: 0.55,
      saturation: 0.35,
      contrast: 0.4,
      orientation: 'square',
      tokens: tokensFromName(loaded.name),
    };
  };

  const generate = () => {
    if (!file) return;
    void task.run(async (report, signal) => {
      report(12, 'Preparing', file.name);
      const analysis = analysisFor(file);
      report(30, credentials.apiKey.trim() ? 'Contacting provider' : 'Writing offline', provider.name);
      const metadata = await generateMetadata({
        providerId,
        apiKey: credentials.apiKey,
        model: credentials.model,
        filename: file.name,
        image: file.canvas ? { canvas: file.canvas, mime: 'image/png' } : undefined,
        notes,
        analysis,
        signal,
      });
      report(94, 'Normalising', `${metadata.keywords.length} keywords`);
      setResult(metadata);
      toast.ok(`${metadata.engine === 'ai' ? metadata.provider : 'Offline engine'} · ${metadata.keywords.length} keywords`);
    });
  };

  const testKey = async () => {
    setTesting(true);
    setTestMessage(null);
    const response = await testProvider(provider, credentials.apiKey, credentials.model);
    setTesting(false);
    setTestMessage({ ok: response.ok, text: response.message });
    setProvider(provider.id, { testedAt: new Date().toISOString(), status: response.ok ? 'ok' : 'error', statusMessage: response.message });
    if (response.models?.length) {
      setDiscovered(response.models);
      const firstFree = response.models.find((model) => model.tier === 'free');
      if (firstFree) setProvider(provider.id, { model: firstFree.id });
    }
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.ok('Copied');
    } catch {
      toast.error('Clipboard is unavailable.');
    }
  };

  const exportFile = async (kind: 'json' | 'csv') => {
    if (!result) return;
    const body = kind === 'json' ? JSON.stringify(result, null, 2) : metadataCsv(result);
    const name = slugName(result.title, kind, kind);
    const saved = await saveBlob(new Blob([body], { type: kind === 'json' ? 'application/json' : 'text/csv' }), name, [
      { name: kind.toUpperCase(), extensions: [kind] },
    ]);
    if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
  };

  const checks = useMemo(() => (result ? inspectMetadata(result) : []), [result]);
  const vision = file?.raster ? providerSupportsVision(providerId, credentials.model) : true;

  return (
    <div className="fade-in">
      <PageHead
        icon="tag"
        title="Metadata Generator"
        sub="Titles, categories, descriptions and exactly 50 SEO keywords for stock submission."
        actions={<Badge tone="plain">{result ? `${result.keywords.length} keywords` : 'Stock ready'}</Badge>}
      />
      <div className="split">
        <div className="stack">
          {!file ? (
            <Card>
              <Dropzone
                accept=".jpg,.jpeg,.png,.webp,.eps,.svg,.ai,.pdf"
                title="Drop the asset to describe"
                hint="JPG, PNG, WebP, EPS, SVG, AI or PDF"
                icon="tag"
                onFiles={(files) => void loadFile(files[0])}
              />
            </Card>
          ) : (
            <Card flush>
              <CardHead
                title={file.name}
                icon="tag"
                actions={
                  <Button size="sm" variant="quiet" icon="x" onClick={() => { bitmap.current?.close(); setFile(null); setResult(null); task.reset(); }}>
                    Remove
                  </Button>
                }
              />
              <div className="card-body">
                <div className="preview" style={{ minHeight: file.raster ? 220 : 120 }}>
                  {file.canvas ? (
                    <img src={file.canvas.toDataURL('image/jpeg', 0.8)} alt="Asset preview" className="preview-media" style={{ maxHeight: 300 }} />
                  ) : (
                    <div className="col" style={{ alignItems: 'center', gap: 6 }}>
                      <Icon name="file-text" size={22} style={{ color: 'var(--muted)' }} />
                      <span className="small muted">{file.note}</span>
                    </div>
                  )}
                </div>
                <Field label="Creator notes" hint="Subject, mood, usage — improves the result." style={{ marginTop: 10 }}>
                  <TextArea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="e.g. Diwali diya on a dark table, festive copy space" style={{ minHeight: 64 }} />
                </Field>
              </div>
            </Card>
          )}

          {result ? (
            <Card flush>
              <CardHead
                title="Metadata"
                icon="check_circle"
                actions={
                  <div className="row" style={{ gap: 6 }}>
                    <Button size="sm" variant="quiet" icon="copy" onClick={() => void copy(`${result.title}\n\n${result.description}\n\n${result.keywords.join(', ')}`)}>
                      Copy all
                    </Button>
                    <Button size="sm" variant="quiet" icon="download" onClick={() => void exportFile('json')}>JSON</Button>
                    <Button size="sm" variant="quiet" icon="download" onClick={() => void exportFile('csv')}>CSV</Button>
                  </div>
                }
              />
              <div className="card-body col" style={{ gap: 12 }}>
                <div className="row-between">
                  <span className="small muted">Title</span>
                  <Button size="sm" variant="quiet" icon="copy" onClick={() => void copy(result.title)}>Copy</Button>
                </div>
                <div className="meta-title">{result.title}</div>
                <div className="grid grid-2">
                  <div>
                    <span className="small muted">Category</span>
                    <div className="row wrap" style={{ gap: 6, marginTop: 4 }}>
                      <Badge tone="accent">{result.category}</Badge>
                      <Badge tone="plain">{result.engine === 'ai' ? result.provider : 'Offline'}</Badge>
                      {result.model && result.engine === 'ai' && <Badge tone="plain">{result.model}</Badge>}
                    </div>
                  </div>
                  <div>
                    <span className="small muted">Quality</span>
                    <div className="col" style={{ gap: 3, marginTop: 4 }}>
                      {checks.map((check) => (
                        <div className="row" key={check.label} style={{ gap: 6 }}>
                          <Icon name={check.ok ? 'check' : 'minus'} size={13} style={{ color: check.ok ? 'var(--ok)' : 'var(--muted)' }} />
                          <span className="tiny">{check.label}</span>
                          <span className="tiny muted">{check.detail}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                <div>
                  <div className="row-between" style={{ marginBottom: 4 }}>
                    <span className="small muted">Description</span>
                    <Button size="sm" variant="quiet" icon="copy" onClick={() => void copy(result.description)}>Copy</Button>
                  </div>
                  <p className="small" style={{ margin: 0 }}>{result.description}</p>
                </div>
                <div>
                  <div className="row-between" style={{ marginBottom: 6 }}>
                    <span className="small muted">Keywords · {result.keywords.length}</span>
                    <Button size="sm" variant="quiet" icon="copy" onClick={() => void copy(result.keywords.join(', '))}>Copy</Button>
                  </div>
                  <div className="row wrap" style={{ gap: 4 }}>
                    {result.keywords.map((keyword) => (
                      <span className="chip" key={keyword}>{keyword}</span>
                    ))}
                  </div>
                </div>
              </div>
            </Card>
          ) : null}
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Provider" icon="globe" actions={locked ? <Badge tone="pro" icon="diamond">Pro</Badge> : <Badge tone="plain">Free tier</Badge>} />
            <div className="card-body col" style={{ gap: 10 }}>
              <Select
                value={providerId}
                onChange={(value) => { setProviderId(value); setDiscovered([]); setTestMessage(null); }}
                options={PROVIDERS.map((entry) => ({
                  value: entry.id,
                  label: `${entry.name}${entry.proOnly && plan !== 'pro' ? ' · Pro' : ''}`,
                }))}
              />
              <Field label={provider.keyHint} hint={provider.proOnly ? 'Pro provider — a paid key is required.' : 'Stored locally on this device only.'}>
                <TextInput
                  type="password"
                  value={credentials.apiKey}
                  onChange={(event) => setProvider(provider.id, { apiKey: event.target.value, status: undefined })}
                  placeholder="Paste API key"
                  disabled={locked}
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
              <Field label="Model">
                <Select
                  value={credentials.model}
                  onChange={(value) => setProvider(provider.id, { model: value })}
                  options={(() => {
                    const list = models.filter((model) => model.tier === 'free' || plan === 'pro');
                    const rows = list.map((model) => ({ value: model.id, label: `${model.name}${model.vision ? ' · vision' : ''}` }));
                    if (!rows.some((row) => row.value === credentials.model)) {
                      rows.unshift({ value: credentials.model, label: `${credentials.model} · unlock with Pro` });
                    }
                    return rows;
                  })()}
                  disabled={locked}
                />
              </Field>
              <div className="row" style={{ gap: 6 }}>
                <Button size="sm" variant="default" icon="gauge" onClick={() => void testKey()} disabled={testing || locked || !credentials.apiKey.trim()}>
                  {testing ? 'Testing…' : 'Test key'}
                </Button>
                <Button size="sm" variant="quiet" icon="external" onClick={() => window.open(provider.docsUrl, '_blank', 'noreferrer')}>
                  Get key
                </Button>
              </div>
              {testMessage && (
                <div className={`notice ${testMessage.ok ? 'notice-ok' : 'notice-danger'}`}>
                  <Icon name={testMessage.ok ? 'check_circle' : 'circle-x'} size={14} />
                  <span className="small">{testMessage.text}</span>
                </div>
              )}
              {!vision && file?.raster && (
                <span className="tiny" style={{ color: 'var(--warn)' }}>This model is text-only, so the image will not be analysed. Pick a vision model.</span>
              )}
              {provider.proOnly && plan !== 'pro' && (
                <span className="tiny muted">DeepSeek, GLM and Qwen are available with Pro. Gemini, NVIDIA and OpenRouter work on the free plan.</span>
              )}
            </div>
          </Card>

          <Card flush>
            <CardHead title="Generate" icon="play" />
            <div className="card-body">
              <RunPanel
                tool="metadata"
                busy={task.state.busy}
                progress={task.state.progress}
                stage={task.state.stage}
                detail={task.state.detail}
                error={task.state.error}
                warnings={task.state.warnings}
                onRun={generate}
                onCancel={task.cancel}
                label="Generate metadata"
                icon="tag"
                disabled={!file}
                hint={!file ? 'Add an asset to begin.' : credentials.apiKey ? 'Runs against your own key.' : 'No key needed — the offline writer works immediately.'}
              />
            </div>
          </Card>
          <Notice icon="info">Keywords are lowercase, deduplicated and SEO-natural. The offline engine never leaves the device.</Notice>
        </div>
      </div>
    </div>
  );
}
