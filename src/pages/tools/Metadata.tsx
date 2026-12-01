import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Dropzone, Field, Notice, PageHead, Segmented, Select, TextArea, TextInput } from '../../components/ui';
import { PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { analyseCanvas, generateMetadata, inspectMetadata, metadataCsv, providerSupportsVision, type ImageAnalysis, type MetadataResult } from '../../engine/metadata';
import { PROVIDERS, customProviderConfig, friendlyProviderError, testProvider, type ProviderModel } from '../../lib/providers';
import { completeFullModel, listFullModels, upstreamLabel, type FullModel } from '../../lib/fullModels';
import { ScalemoModelMark } from '../../components/ScalemoModelMark';
import { ProviderPicker } from '../../components/ProviderPicker';
import { useSettings, type ProviderId } from '../../state/settings';
import { useSession } from '../../state/session';
import { decodeImage, ctx2d, slugName } from '../../engine/image';
import { isImageFile, openExternal, saveBlob } from '../../lib/platform';
import { PlatformLogo } from '../../components/PlatformLogo';
import { PLATFORMS, buildPlatformOutput, type PlatformId } from '../../lib/platforms';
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
  const navigate = useNavigate();
  const plan = useSession((s) => s.plan);
  const admin = useSession((s) => s.admin);
  const providers = useSettings((s) => s.providers);
  const setProvider = useSettings((s) => s.setProvider);
  const customProviders = useSettings((s) => s.customProviders);
  const updateCustomProvider = useSettings((s) => s.updateCustomProvider);
  const [providerId, setProviderId] = useState('gemini');
  const [source, setSource] = useState<'builtin' | 'own'>('own');
  const [fullModels, setFullModels] = useState<FullModel[]>([]);
  const [fullModelId, setFullModelId] = useState('');
  const [customModel, setCustomModel] = useState('');
  const [platform, setPlatform] = useState<PlatformId>('adobe');
  const [file, setFile] = useState<LoadedFile | null>(null);
  const [notes, setNotes] = useState('');
  const [result, setResult] = useState<MetadataResult | null>(null);
  const [discovered, setDiscovered] = useState<ProviderModel[]>([]);
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const task = useTask('metadata');
  const bitmap = useRef<ImageBitmap | null>(null);

  const allProviders = useMemo(
    () => [...PROVIDERS, ...customProviders.map(customProviderConfig)],
    [customProviders],
  );
  const provider = allProviders.find((entry) => entry.id === providerId) ?? PROVIDERS[0];
  const custom = customProviders.find((entry) => `custom-${entry.id}` === provider.id);
  const credentials = custom
    ? { apiKey: custom.apiKey, model: custom.model, costNote: custom.costNote }
    : providers[provider.id as ProviderId] ?? providers.gemini;
  const updateProvider = (patch: { apiKey?: string; model?: string; costNote?: string; status?: 'ok' | 'error'; statusMessage?: string; testedAt?: string }) => {
    if (custom) updateCustomProvider(custom.id, patch as { apiKey?: string; model?: string; costNote?: string });
    else setProvider(provider.id as ProviderId, patch);
  };
  const models = useMemo(() => {
    const curated = provider.curated;
    const extra = discovered.filter((model) => !curated.some((entry) => entry.id === model.id));
    return [...curated, ...extra];
  }, [provider, discovered]);
  const modelOptions = useMemo(() => {
    const list = models.map((model) => ({ value: model.id, label: model.name }));
    if (credentials.model && !list.some((entry) => entry.value === credentials.model)) {
      list.push({ value: credentials.model, label: `${credentials.model} (custom)` });
    }
    return list;
  }, [models, credentials.model]);
  const fullModel = fullModels.find((entry) => entry.id === fullModelId) ?? fullModels[0];
  const fullModelPlan = plan !== 'free';
  const planName = useSession((s) => s.planName);
  const planCode = useSession((s) => s.planCode);
  const proQuota = plan === 'free' ? null : planCode === 'LF' ? 'Unlimited' : planName === 'Pro' ? '1,500/month' : '500/month';
  const useBuiltin = fullModelPlan && source === 'builtin';

  useEffect(() => {
    let live = true;
    listFullModels()
      .then((models) => {
        if (!live) return;
        setFullModels(models);
        setFullModelId((current) => current || models[0]?.id || '');
        if (plan !== 'free' && models.length > 0) setSource((current) => (current === 'own' ? 'builtin' : current));
      })
      .catch(() => {
        if (live) setFullModels([]);
      });
    return () => { live = false; };
  }, [plan]);

  // A downgrade falls back to the account's own provider.
  useEffect(() => {
    if (source === 'builtin' && !fullModelPlan) setSource('own');
  }, [plan, source, fullModelPlan]);

  // Results belong to the asset, notes and model that produced them.
  useEffect(() => setResult(null), [file, notes, provider.id, credentials.model, source, fullModelId]);

  const loadFile = async (incoming: File) => {
    const raster = isImageFile(incoming.name, incoming.type);
    if (!raster) {
      const allowed = /\.(eps|svg|ai|pdf)$/i.test(incoming.name);
      if (!allowed) {
        toast.error('Use JPG, PNG, WebP, EPS, SVG, AI or PDF.');
        return;
      }
      task.cancel();
      task.reset();
      bitmap.current?.close();
      bitmap.current = null;
      setFile({ name: incoming.name, raster: false });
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
      let metadata: MetadataResult;
      if (useBuiltin) {
        if (!fullModel) throw new Error('That Scalemo model is not configured yet.');
        report(30, 'Writing metadata', fullModel.name);
        metadata = await generateMetadata({
          providerId: 'scalmo',
          apiKey: '',
          model: fullModel.name,
          fullModel: { id: fullModel.id, name: fullModel.name },
          serverComplete: (input) =>
            completeFullModel({
              modelId: fullModel.id,
              system: input.system,
              user: input.user,
              image: input.image,
              maxTokens: 2600,
              temperature: 0.65,
            }).then((reply) => reply.text),
          filename: file.name,
          image: file.canvas && fullModel.vision ? { canvas: file.canvas, mime: 'image/png' } : undefined,
          notes,
          analysis,
          signal,
        });
      } else {
        if (!credentials.apiKey.trim() && !provider.keyOptional) {
          throw new Error('Add your own API key to generate metadata.');
        }
        report(30, 'Contacting provider', provider.name);
        try {
          metadata = await generateMetadata({
            providerId: provider.id,
            providerConfig: custom ? provider : undefined,
            apiKey: credentials.apiKey,
            model: credentials.model,
            filename: file.name,
            image: file.canvas && vision ? { canvas: file.canvas, mime: 'image/png' } : undefined,
            notes,
            analysis,
            signal,
          });
        } catch (error) {
          throw new Error(friendlyProviderError(error, provider));
        }
      }
      if (signal.aborted) return;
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
    updateProvider({ testedAt: new Date().toISOString(), status: response.ok ? 'ok' : 'error', statusMessage: response.message });
    if (response.models?.length) {
      setDiscovered(response.models);
      const firstFree = response.models.find((model) => model.tier === 'free');
      if (firstFree) updateProvider({ model: firstFree.id });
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

  const checks = useMemo(() => (result ? inspectMetadata(result) : []), [result]);
  const output = useMemo(() => (result ? buildPlatformOutput(result, platform) : null), [result, platform]);

  const exportFile = async (kind: 'json' | 'csv' | 'txt') => {
    if (!result || !output) return;
    const payload = {
      platform: output.platform.id,
      title: output.title,
      description: output.description,
      keywords: output.keywords,
      ...(output.categories ? { categories: output.categories } : {}),
      generatedAt: result.generatedAt,
    };
    const body =
      kind === 'json'
        ? JSON.stringify(payload, null, 2)
        : kind === 'txt'
          ? [
              output.title ? `Title: ${output.title}` : '',
              output.categories?.length ? `Category: ${output.categories.join(' / ')}` : '',
              `Description: ${output.description}`,
              `Keywords: ${output.keywords.join(', ')}`,
            ]
              .filter(Boolean)
              .join('\n')
          : metadataCsv({
              ...result,
              title: output.title || (output.platform.title ? result.title : ''),
              description: output.description,
              keywords: output.keywords,
              category: output.categories?.[0] ?? result.category,
              model: result.model,
            });
    const name = slugName(output.title || result.title, `${output.platform.id}-${kind}`, kind);
    try {
      const saved = await saveBlob(new Blob([body], { type: kind === 'json' ? 'application/json' : kind === 'txt' ? 'text/plain' : 'text/csv' }), name, [
        { name: kind.toUpperCase(), extensions: [kind] },
      ]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
    }
  };

  const vision = file?.raster ? (custom ? custom.vision : providerSupportsVision(provider.id, credentials.model)) : true;

  return (
    <div className="fade-in">
      <PageHead
        icon="tag"
        title="Metadata Generator"
      />
      <div className="split">
        <div className="stack">
          {!file ? (
            <Card>
              <Dropzone
                accept=".jpg,.jpeg,.png,.webp,.eps,.svg,.ai,.pdf"
                title="Drop the asset to describe"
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
                  <Button size="sm" variant="quiet" icon="x" disabled={task.state.busy} onClick={() => { task.cancel(); bitmap.current?.close(); bitmap.current = null; setFile(null); setResult(null); task.reset(); }}>
                    Remove
                  </Button>
                }
              />
              <div className="card-body">
                <PreviewPane minHeight={file.raster ? 220 : 120} busy={task.state.busy && file.raster} scanLabel="Reading the image">
                  {file.canvas ? (
                    <img src={file.canvas.toDataURL('image/jpeg', 0.8)} alt="Asset preview" className="preview-media" style={{ maxHeight: 300 }} />
                  ) : (
                    <div className="col" style={{ alignItems: 'center', gap: 6 }}>
                      <Icon name="file-text" size={22} style={{ color: 'var(--muted)' }} />
                    </div>
                  )}
                </PreviewPane>
                <Field label="Creator notes"  style={{ marginTop: 10 }}>
                  <TextArea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="e.g. Diwali diya on a dark table, festive copy space" style={{ minHeight: 64 }} />
                </Field>
              </div>
            </Card>
          )}

          <Card flush>
            <CardHead title="Platform" icon="globe" />
            <div className="card-body">
              <div className="platform-grid">
                {PLATFORMS.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className={`platform-option${entry.id === 'adobe' ? ' is-adobe' : ''}${platform === entry.id ? ' is-active' : ''}`}
                    onClick={() => setPlatform(entry.id)}
                  >
                    <PlatformLogo id={entry.id} size={18} />
                  </button>
                ))}
              </div>
            </div>
          </Card>

          {result && output ? (
            <Card flush>
              <CardHead
                title={output.platform.name}
                icon="check_circle"
                actions={
                  <div className="row" style={{ gap: 6 }}>
                    <Button
                      size="sm"
                      variant="quiet"
                      icon="copy"
                      onClick={() =>
                        void copy(
                          [output.title, output.description, output.categories?.join(' / '), output.keywords.join(', ')]
                            .filter(Boolean)
                            .join('\n\n'),
                        )
                      }
                    >
                      Copy all
                    </Button>
                    <Button size="sm" variant="quiet" icon="download" onClick={() => void exportFile('json')}>JSON</Button>
                    <Button size="sm" variant="quiet" icon="download" onClick={() => void exportFile('csv')}>CSV</Button>
                    <Button size="sm" variant="quiet" icon="download" onClick={() => void exportFile('txt')}>TXT</Button>
                  </div>
                }
              />
              <div className="card-body col" style={{ gap: 12 }}>
                {output.platform.title && (
                  <>
                    <div className="row-between">
                      <span className="small muted">{output.platform.titleLabel}</span>
                      <Button size="sm" variant="quiet" icon="copy" onClick={() => void copy(output.title)}>Copy</Button>
                    </div>
                    <div className="meta-title">{output.title}</div>
                  </>
                )}
                <div className="row wrap" style={{ gap: 6 }}>
                  <Badge tone="accent">{result.category}</Badge>
                  <Badge tone="plain">{useBuiltin ? 'Scalemo' : result.provider}</Badge>
                  {result.model && (
                    <span className="row" style={{ gap: 5 }}>
                      {useBuiltin && fullModel && <ScalemoModelMark model={fullModel} size={16} />}
                      <Badge tone="plain">{result.model}</Badge>
                    </span>
                  )}
                  <Badge tone="plain">{output.keywords.length} keywords</Badge>
                </div>
                {output.categories && (
                  <div className="grid grid-2">
                    <Field label="Category 1"><Badge tone="plain">{output.categories[0]}</Badge></Field>
                    <Field label="Category 2"><Badge tone="plain">{output.categories[1]}</Badge></Field>
                  </div>
                )}
                <div>
                  <div className="row-between" style={{ marginBottom: 4 }}>
                    <span className="small muted">{output.platform.descriptionLabel}</span>
                    <Button size="sm" variant="quiet" icon="copy" onClick={() => void copy(output.description)}>Copy</Button>
                  </div>
                  <p className="small" style={{ margin: 0 }}>{output.description}</p>
                </div>
                <div>
                  <div className="row-between" style={{ marginBottom: 6 }}>
                    <span className="small muted">Keywords · {output.keywords.length}</span>
                    <Button size="sm" variant="quiet" icon="copy" onClick={() => void copy(output.keywords.join(', '))}>Copy</Button>
                  </div>
                  <div className="row wrap" style={{ gap: 4 }}>
                    {output.keywords.map((keyword) => (
                      <span className="chip" key={keyword}>{keyword}</span>
                    ))}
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
            </Card>
          ) : null}
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Model source" icon="model" />
            <div className="card-body col" style={{ gap: 10 }}>
              <Segmented
                value={source}
                onChange={(value) => setSource(value as 'builtin' | 'own')}
                options={
                  fullModelPlan
                    ? [
                        { value: 'builtin', label: 'Scalemo models' },
                        { value: 'own', label: 'My provider' },
                      ]
                    : [{ value: 'own', label: 'My provider' }]
                }
                block
              />
              {useBuiltin && (
                <div className="col" style={{ gap: 8 }}>
                  <div className="row-between">
                    <span className="small strong">{fullModel?.name ?? 'Scalemo models'}</span>
                    {proQuota && <Badge tone="pro">{proQuota}</Badge>}
                  </div>
                  {fullModels.map((entry) => (
                    <button
                      type="button"
                      key={entry.id}
                      className={`model-choice${fullModel?.id === entry.id ? ' is-active' : ''}`}
                      onClick={() => setFullModelId(entry.id)}
                    >
                      <ScalemoModelMark model={entry} size={26} />
                      <span className="row-main">
                        <span className="row-title">{entry.name}</span>
                        <span className="row-sub">Underlying model · {upstreamLabel(entry.upstream)}</span>
                      </span>
                      {entry.vision && <Badge tone="plain">Vision</Badge>}
                    </button>
                  ))}
                  {fullModels.length === 0 && (
                    <Notice tone="warn" icon="model">
                      No model configured.
                      {admin && (
                        <>
                          {' '}
                          <button type="button" className="link" onClick={() => navigate('/app/admin')}>
                            Admin desk
                          </button>
                        </>
                      )}
                    </Notice>
                  )}
                </div>
              )}
            </div>
          </Card>

          {!useBuiltin && (
          <Card flush>
            <CardHead title="Provider" icon="globe" />
            <div className="card-body col" style={{ gap: 10 }}>
              <ProviderPicker
                providers={allProviders}
                value={provider.id}
                onChange={(value) => {
                  setProviderId(value);
                  setDiscovered([]);
                  setTestMessage(null);
                  setCustomModel('');
                }}
              />
              <Field label={provider.keyOptional ? 'Key (optional)' : 'API key'}>
                <TextInput
                  type="password"
                  value={credentials.apiKey}
                  onChange={(event) => updateProvider({ apiKey: event.target.value, status: undefined })}
                  placeholder={provider.keyHint || 'Key'}
                  disabled={Boolean(custom)}
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
              <Field label="Model">
                <Select
                  value={credentials.model}
                  onChange={(value) => updateProvider({ model: value })}
                  options={modelOptions}
                  disabled={Boolean(custom)}
                />
              </Field>
              {custom && (
                <Field label="Add Model">
                  <div className="row" style={{ gap: 6 }}>
                    <TextInput
                      value={customModel}
                      onChange={(event) => setCustomModel(event.target.value)}
                      placeholder="Model id"
                      spellCheck={false}
                    />
                    <Button
                      size="sm"
                      icon="plus"
                      disabled={!customModel.trim()}
                      onClick={() => updateProvider({ model: customModel.trim() })}
                    >
                      Use
                    </Button>
                  </div>
                </Field>
              )}
              {!credentials.apiKey.trim() && !provider.keyOptional && (
                <Notice tone="warn" icon="key">Add your own API key to generate.</Notice>
              )}
              <div className="row" style={{ gap: 6 }}>
                <Button size="sm" variant="default" icon="gauge" onClick={() => void testKey()} disabled={testing || (!credentials.apiKey.trim() && !provider.keyOptional)}>
                  {testing ? 'Testing' : 'Test key'}
                </Button>
                {provider.docsUrl && (
                  <Button size="sm" variant="quiet" icon="external" onClick={() => void openExternal(provider.docsUrl)}>
                    Get key
                  </Button>
                )}
              </div>
              {testMessage && (
                <div className={`notice ${testMessage.ok ? 'notice-ok' : 'notice-danger'}`}>
                  <Icon name={testMessage.ok ? 'check_circle' : 'circle-x'} size={14} />
                  <span className="small">{testMessage.text}</span>
                </div>
              )}
              {!vision && file?.raster && (
                <Badge tone="warn">Text-only</Badge>
              )}
            </div>
          </Card>
          )}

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
                label="Generate"
                icon="tag"
                disabled={!file || (useBuiltin && !fullModel) || (!useBuiltin && !credentials.apiKey.trim() && !provider.keyOptional)}
              />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
