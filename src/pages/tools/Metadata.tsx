import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../../components/Icons';
import { Button, Card, CardHead, Dropzone, Field, Notice, PageHead, Segmented, Select, TextInput } from '../../components/ui';
import { RunPanel, useTask } from '../../components/toolkit';
import { analyseCanvas, generateMetadata, providerSupportsVision, type ImageAnalysis, type MetadataResult } from '../../engine/metadata';
import { PROVIDERS, customProviderConfig, friendlyProviderError, testProvider } from '../../lib/providers';
import { completeFullModel, listFullModels, type FullModel } from '../../lib/fullModels';
import { ScalemoModelMark } from '../../components/ScalemoModelMark';
import { ProviderPicker } from '../../components/ProviderPicker';
import { useSettings, type ProviderId } from '../../state/settings';
import { useSession } from '../../state/session';
import { decodeImage, ctx2d, fitWithin, makeCanvas } from '../../engine/image';
import { isImageFile, openExternal, saveBlob } from '../../lib/platform';
import { PlatformLogo } from '../../components/PlatformLogo';
import { PLATFORMS, buildPlatformOutput, stockCsv, type PlatformId } from '../../lib/platforms';
import { embedImageMetadata, metadataFormat, readImageMetadata, supportsMetadataEmbedding } from '../../lib/imageMetadata';
import { OutputFolderField } from '../../components/OutputFolderField';
import { currentOutputFolder } from '../../state/outputFolder';
import { saveBlobToFolder } from '../../lib/outputFolder';
import { toast } from '../../state/ui';

interface LoadedFile {
  name: string;
  raster: boolean;
  canvas?: HTMLCanvasElement;
  analysis?: ImageAnalysis;
  preview?: string;
  original?: File;
}

function tokensFromName(name: string): string[] {
  return name
    .replace(/\.[a-z0-9]+$/i, '')
    .split(/[^a-z0-9]+/i)
    .map((token) => token.toLowerCase())
    .filter((token) => token.length > 2)
    .slice(0, 8);
}

function previewFrom(canvas: HTMLCanvasElement): string {
  const size = fitWithin(canvas.width, canvas.height, 560);
  const thumb = makeCanvas(size.width, size.height);
  const context = ctx2d(thumb, false);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, thumb.width, thumb.height);
  context.drawImage(canvas, 0, 0, thumb.width, thumb.height);
  return thumb.toDataURL('image/jpeg', 0.72);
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
  const [result, setResult] = useState<MetadataResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const task = useTask('metadata');
  const loadSequence = useRef(0);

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
  const modelOptions = useMemo(
    () => provider.curated.map((model) => ({ value: model.id, label: model.name })),
    [provider],
  );
  const vision = custom
    ? custom.vision
    : providerSupportsVision(provider.id, credentials.model) || (provider.curated.length === 0 && provider.vision);
  const fullModel = fullModels.find((entry) => entry.id === fullModelId) ?? fullModels[0];
  const fullModelPlan = plan !== 'free';
  const useBuiltin = fullModelPlan && source === 'builtin';
  const output = useMemo(
    () => (result ? buildPlatformOutput(result, platform, file?.analysis) : null),
    [result, platform, file?.analysis],
  );
  const embeddable = Boolean(file?.raster && file.original && supportsMetadataEmbedding(file.name));

  useEffect(() => {
    if (plan === 'free') {
      setFullModels([]);
      setFullModelId('');
      return;
    }
    let live = true;
    listFullModels()
      .then((models) => {
        if (!live) return;
        setFullModels(models);
        setFullModelId((current) => current || models[0]?.id || '');
        if (models.length > 0) setSource((current) => (current === 'own' ? 'builtin' : current));
      })
      .catch(() => {
        if (live) setFullModels([]);
      });
    return () => { live = false; };
  }, [plan]);

  useEffect(() => {
    if (source === 'builtin' && !fullModelPlan) setSource('own');
  }, [source, fullModelPlan]);

  useEffect(() => setResult(null), [file, provider.id, credentials.model, source, fullModelId]);

  const loadFile = async (incoming: File) => {
    const sequence = ++loadSequence.current;
    const raster = isImageFile(incoming.name, incoming.type);
    if (!raster) {
      const allowed = /\.(eps|svg|ai|pdf)$/i.test(incoming.name);
      if (!allowed) {
        toast.error('Use JPG, PNG, WebP, EPS, SVG, AI or PDF.');
        return;
      }
      task.cancel();
      task.reset();
      setFile({ name: incoming.name, raster: false });
      setResult(null);
      setSaveError(null);
      return;
    }
    try {
      task.cancel();
      const image = await decodeImage(incoming, incoming.name);
      if (sequence !== loadSequence.current) {
        image.bitmap.close();
        return;
      }
      // Keep only what the writer needs. A 40 MP source is downscaled once so
      // the page never holds a full-resolution bitmap and canvas at the same time.
      const fitted = fitWithin(image.width, image.height, 1600);
      const canvas = makeCanvas(fitted.width, fitted.height);
      const context = ctx2d(canvas, false);
      context.drawImage(image.bitmap, 0, 0, fitted.width, fitted.height);
      image.bitmap.close();
      const preview = previewFrom(canvas);
      if (sequence !== loadSequence.current) return;
      setFile({
        name: incoming.name,
        raster: true,
        canvas,
        analysis: analyseCanvas(canvas, incoming.name),
        preview,
        original: incoming,
      });
      setResult(null);
      setSaveError(null);
      task.reset();
    } catch {
      if (sequence === loadSequence.current) toast.error('That image could not be decoded.');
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
      const started = Date.now();
      report(10, 'Preparing image');
      const analysis = analysisFor(file);
      report(24, 'Reading the image');
      let timer: number | null = null;
      try {
        let metadata: MetadataResult;
        if (useBuiltin) {
          if (!fullModel) throw new Error('Scalemo model unavailable.');
          report(32, 'Contacting Scalemo');
          timer = window.setInterval(() => {
            if (signal.aborted) return;
            const seconds = (Date.now() - started) / 1000;
            report(Math.min(88, 34 + Math.round(seconds * 1.7)), 'Writing metadata');
          }, 900);
          try {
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
              analysis,
              signal,
            });
          } catch (error) {
            if (signal.aborted) throw error;
            throw new Error(`${fullModel.name} Not Working.`);
          }
        } else {
          if (!credentials.apiKey.trim() && !provider.keyOptional) throw new Error(`${provider.name} Key Required.`);
          report(32, 'Contacting provider');
          timer = window.setInterval(() => {
            if (signal.aborted) return;
            const seconds = (Date.now() - started) / 1000;
            report(Math.min(88, 34 + Math.round(seconds * 1.7)), 'Writing metadata');
          }, 900);
          try {
            metadata = await generateMetadata({
              providerId: provider.id,
              providerConfig: custom ? provider : undefined,
              apiKey: credentials.apiKey,
              model: credentials.model,
              filename: file.name,
              image: file.canvas && vision ? { canvas: file.canvas, mime: 'image/png' } : undefined,
              analysis,
              signal,
            });
          } catch (error) {
            throw new Error(friendlyProviderError(error, provider));
          }
        }
        if (signal.aborted) return;
        report(94, 'Building output');
        setResult(metadata);
        toast.ok('Metadata ready');
      } finally {
        if (timer !== null) window.clearInterval(timer);
      }
    });
  };

  const testKey = async () => {
    setTesting(true);
    setTestMessage(null);
    const response = await testProvider(provider, credentials.apiKey, credentials.model);
    setTesting(false);
    setTestMessage({ ok: response.ok, text: response.message });
    updateProvider({ testedAt: new Date().toISOString(), status: response.ok ? 'ok' : 'error', statusMessage: response.message });
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.ok('Copied');
    } catch {
      toast.error('Clipboard is unavailable.');
    }
  };

  const exportCsv = async () => {
    if (!output || !result) return;
    try {
      const name = `${(file?.name ?? 'metadata').replace(/\.[^.]+$/, '')}.csv`;
      const saved = await saveBlob(new Blob([stockCsv(output, file?.name ?? 'image', result.title)], { type: 'text/csv;charset=utf-8' }), name, [
        { name: 'CSV', extensions: ['csv'] },
      ]);
      if (!saved.canceled) toast.ok('CSV saved');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The CSV could not be saved.');
    }
  };

  const saveImage = async () => {
    if (!output || !result || !file?.original || !file.raster) return;
    const format = metadataFormat(file.name);
    if (!format) {
      setSaveError('JPG, PNG and WebP only.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const sourceBytes = new Uint8Array(await file.original.arrayBuffer());
      // The embedded file always carries both stock titles so one save serves
      // Adobe Stock and Shutterstock without regenerating the copy.
      const embedded = embedImageMetadata(sourceBytes, file.name, {
        title: output.title || result.title,
        description: output.description,
        keywords: output.keywords,
        categories: output.categories,
      });
      const stored = readImageMetadata(embedded);
      if (
        stored.title !== (output.title || result.title) ||
        stored.description !== output.description ||
        output.keywords.some((keyword) => !stored.keywords.includes(keyword))
      ) {
        throw new Error('Metadata verification failed.');
      }
      const extension = file.name.split('.').pop()?.toLowerCase() || 'jpg';
      const name = file.name;
      const blob = new Blob([embedded as unknown as BlobPart], { type: `image/${format}` });
      const folder = currentOutputFolder();
      if (folder) {
        const saved = await saveBlobToFolder(folder, blob, name);
        toast.ok(`Saved ${saved.name}`);
      } else {
        const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [extension] }]);
        if (!saved.canceled) toast.ok('Image saved');
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'The image could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="stack" style={{ gap: 14 }}>
      <PageHead
        icon="tag"
        title="Metadata"
      />

      <Card flush>
        <CardHead
          title="Image"
          icon="image"
          actions={
            file ? (
              <div className="row" style={{ gap: 6 }}>
                <Button size="sm" variant="quiet" icon="upload" onClick={() => document.getElementById('metadata-file')?.click()}>
                  Change
                </Button>
                <Button size="sm" variant="quiet" icon="trash" onClick={() => { task.cancel(); task.reset(); setFile(null); setResult(null); setSaveError(null); }}>
                  Remove
                </Button>
              </div>
            ) : undefined
          }
        />
        <div className="card-body col" style={{ gap: 10 }}>
          {file?.preview ? (
            <div className="meta-preview">
              <img src={file.preview} alt={file.name} />
              <span className="small muted truncate">{file.name}</span>
            </div>
          ) : file ? (
            <div className="row-between">
              <span className="small strong truncate">{file.name}</span>
              <Button size="sm" variant="quiet" icon="x" onClick={() => { setFile(null); setResult(null); }}>Remove</Button>
            </div>
          ) : (
            <Dropzone
              accept="image/*,.eps,.svg,.ai,.pdf"
              onFiles={(files) => void loadFile(files[0])}
              title="Drop an image"
              hint="JPG, PNG, WebP, EPS, SVG, AI or PDF"
              icon="image"
            />
          )}
          <input
            id="metadata-file"
            type="file"
            accept="image/*,.eps,.svg,.ai,.pdf"
            hidden
            onChange={(event) => {
              const next = event.target.files?.[0];
              if (next) void loadFile(next);
              event.target.value = '';
            }}
          />
        </div>
      </Card>

      <Card flush>
        <CardHead title="Model source" icon="model" />
        <div className="card-body col" style={{ gap: 12 }}>
          {fullModelPlan && (
            <Segmented
              value={source}
              onChange={(value) => setSource(value as 'builtin' | 'own')}
              options={[
                { value: 'builtin', label: 'Scalemo models' },
                { value: 'own', label: 'My provider' },
              ]}
              block
            />
          )}
          {useBuiltin ? (
            <div className="col" style={{ gap: 6 }}>
              {fullModels.map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  className={`model-choice${fullModel?.id === entry.id ? ' is-active' : ''}`}
                  onClick={() => setFullModelId(entry.id)}
                >
                  <ScalemoModelMark model={entry} size={22} />
                  <span className="row-title">{entry.name}</span>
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
          ) : (
            <div className="col" style={{ gap: 12 }}>
              <Field label="Provider">
                <ProviderPicker
                  providers={allProviders}
                  value={provider.id}
                  onChange={(value) => {
                    setProviderId(value);
                    setTestMessage(null);
                    setCustomModel('');
                  }}
                />
              </Field>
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
                <Field label="Add model">
                  <div className="row" style={{ gap: 6 }}>
                    <TextInput
                      value={customModel}
                      onChange={(event) => setCustomModel(event.target.value)}
                      placeholder="Model id"
                      spellCheck={false}
                    />
                    <Button size="sm" icon="plus" disabled={!customModel.trim()} onClick={() => updateProvider({ model: customModel.trim() })}>
                      Use
                    </Button>
                  </div>
                </Field>
              )}
              <div className="row wrap" style={{ gap: 6 }}>
                <Button
                  size="sm"
                  variant="default"
                  icon="gauge"
                  onClick={() => void testKey()}
                  disabled={testing || (!credentials.apiKey.trim() && !provider.keyOptional)}
                >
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
            </div>
          )}
        </div>
      </Card>

      <Card flush>
        <CardHead title="Platform" icon="globe" />
        <div className="card-body">
          <div className="platform-grid">
            {PLATFORMS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`platform-option${platform === entry.id ? ' is-active' : ''}`}
                onClick={() => setPlatform(entry.id)}
                aria-pressed={platform === entry.id}
                title={entry.name}
              >
                <PlatformLogo id={entry.id} />
              </button>
            ))}
          </div>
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
            icon="tag"
            disabled={!file || (useBuiltin && !fullModel) || (!useBuiltin && !credentials.apiKey.trim() && !provider.keyOptional)}
          />
        </div>
      </Card>

      {result && output && (
        <>
          <Card flush>
            <CardHead
              title={output.platform.name}
              icon="tag"
              actions={
                <Button size="sm" variant="quiet" icon="download" onClick={() => void exportCsv()}>
                  CSV
                </Button>
              }
            />
            <div className="card-body col" style={{ gap: 16 }}>
              {output.title && (
                <div className="col" style={{ gap: 5 }}>
                  <div className="row-between">
                    <span className="small muted">{output.platform.titleLabel}</span>
                    <Button size="sm" variant="quiet" icon="copy" onClick={() => void copy(output.title)}>Copy</Button>
                  </div>
                  <p className="meta-value">{output.title}</p>
                </div>
              )}
              {output.categories && (
                <div className="grid grid-2" style={{ gap: 12 }}>
                  <div className="col" style={{ gap: 4 }}>
                    <span className="small muted">Category 1</span>
                    <span className="meta-value">{output.categories[0]}</span>
                  </div>
                  <div className="col" style={{ gap: 4 }}>
                    <span className="small muted">Category 2</span>
                    <span className="meta-value">{output.categories[1]}</span>
                  </div>
                </div>
              )}
              <div className="col" style={{ gap: 5 }}>
                <div className="row-between">
                  <span className="small muted">{output.platform.descriptionLabel}</span>
                  <Button size="sm" variant="quiet" icon="copy" onClick={() => void copy(output.description)}>Copy</Button>
                </div>
                <p className="meta-value">{output.description}</p>
              </div>
              <div className="col" style={{ gap: 5 }}>
                <div className="row-between">
                  <span className="small muted">Keywords</span>
                  <Button size="sm" variant="quiet" icon="copy" onClick={() => void copy(output.keywords.join(', '))}>Copy</Button>
                </div>
                <p className="meta-value">{output.keywords.join(', ')}</p>
              </div>
            </div>
          </Card>

          {embeddable && (
            <Card flush>
              <CardHead title="Save image" icon="download" />
              <div className="card-body col" style={{ gap: 12 }}>
                <OutputFolderField />
                <Button variant="primary" icon="download" loading={saving} onClick={() => void saveImage()}>
                  Embed metadata &amp; save
                </Button>
                {saveError && (
                  <Notice tone="danger" icon="circle-x">
                    {saveError}
                  </Notice>
                )}
              </div>
            </Card>
          )}

          {file?.raster && !embeddable && (
            <span className="tiny muted">Metadata embedding supports JPG, PNG and WebP.</span>
          )}
        </>
      )}
    </div>
  );
}
