import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from '../../components/Icons';
import { Button, Card, CardHead, Dropzone, Field, Notice, PageHead, Segmented, Select, TextInput } from '../../components/ui';
import { RunPanel, useTask } from '../../components/toolkit';
import { analyseCanvas, generateLocalMetadata, generateMetadata, inspectMetadata, providerSupportsVision, type ImageAnalysis, type MetadataResult } from '../../engine/metadata';
import { PROVIDERS, customProviderConfig, friendlyProviderError, testProvider } from '../../lib/providers';
import { generateLocalVisionMetadata, LEGACY_VISION_IDS, LOCAL_VISION_MODELS, recommendLocalTier, type LocalVisionId, type VisionDevice, type VisionProgress } from '../../engine/localVision';
import { lowPowerMode } from '../../engine/performance';
import { ProviderPicker } from '../../components/ProviderPicker';
import { useSettings, type ProviderId } from '../../state/settings';
import { decodeImage, ctx2d, fitWithin, makeCanvas } from '../../engine/image';
import { formatBytes, isImageFile, openExternal, saveBlob } from '../../lib/platform';
import { useToolState } from '../../lib/toolMemory';
import { PlatformLogo } from '../../components/PlatformLogo';

/** A ladder of marks, smallest weight to largest, so the tiers never share a glyph. */
const VISION_GLYPH: Record<string, IconName> = {
  'scalmo-nano': 'dot',
  'scalmo-lite': 'square',
  'scalmo-flash': 'cube',
  'scalmo-plus': 'layers',
  'scalmo-max': 'diamond',
};
import { PLATFORMS, buildPlatformOutput, stockCsv, type PlatformId } from '../../lib/platforms';
import { embedImageMetadata, metadataFormat, readImageMetadata, supportsMetadataEmbedding } from '../../lib/imageMetadata';
import { OutputFolderField } from '../../components/OutputFolderField';
import { currentOutputFolder } from '../../state/outputFolder';
import { saveBlobToFolder } from '../../lib/outputFolder';
import { toast } from '../../state/ui';

interface LoadedFile {
  name: string;
  raster: boolean;
  bytes: number;
  width?: number;
  height?: number;
  canvas?: HTMLCanvasElement;
  analysis?: ImageAnalysis;
  preview?: string;
  /** True when `preview` is an object URL that has to be released. */
  previewUrl?: boolean;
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

/** What the loaded file actually is, so a preview is not the only evidence. */
function fileReadout(file: LoadedFile): string {
  const extension = (file.name.split('.').pop() ?? '').toUpperCase();
  const size = formatBytes(file.bytes ?? 0);
  if (file.raster && file.width && file.height) {
    return `${extension} · ${file.width} × ${file.height} px · ${size}`;
  }
  return `${extension} · ${size}`;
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
  const providers = useSettings((s) => s.providers);
  const setProvider = useSettings((s) => s.setProvider);
  const customProviders = useSettings((s) => s.customProviders);
  const updateCustomProvider = useSettings((s) => s.updateCustomProvider);
  const [providerId, setProviderId] = useState('gemini');
  const [source, setSource] = useState<'builtin' | 'own'>('builtin');
  const [localModelId, setLocalModelId] = useToolState<LocalVisionId>('metadata:model', 'scalmo-lite');
  const [machine, setMachine] = useState<{ id: LocalVisionId; device: VisionDevice; memoryGb: number | null } | null>(null);
  const [customModel, setCustomModel] = useState('');
  const [platform, setPlatform] = useToolState<PlatformId>('metadata:platform', 'adobe');
  const [file, setFile] = useToolState<LoadedFile | null>('metadata:file', null);
  const [result, setResult] = useToolState<MetadataResult | null>('metadata:result', null);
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
  // A choice made before the tiers were renamed still has to mean the same model.
  const chosenModelId = LEGACY_VISION_IDS[localModelId] ?? localModelId;
  const localModel = LOCAL_VISION_MODELS.find((entry) => entry.id === chosenModelId) ?? LOCAL_VISION_MODELS[1];
  const useBuiltin = source === 'builtin';
  const output = useMemo(
    () => (result ? buildPlatformOutput(result, platform, file?.analysis) : null),
    [result, platform, file?.analysis],
  );
  const embeddable = Boolean(file?.raster && file.original && supportsMetadataEmbedding(file.name));
  // Keyed on the authored result, not the platform rendering: the portal rules
  // describe the metadata the engine wrote, and toggling a platform must not
  // silently re-colour a pass.
  const checks = useMemo(() => (result ? inspectMetadata(result) : []), [result]);
  const failedChecks = checks.filter((entry) => !entry.ok).length;

  const lastInputs = useRef({ file, provider: provider.id, model: credentials.model, source, localModelId });
  useEffect(() => {
    // Keep a restored result on mount (including StrictMode's double mount);
    // clear it only after the person actually changes an input.
    const previous = lastInputs.current;
    const next = { file, provider: provider.id, model: credentials.model, source, localModelId };
    if (
      previous.file === next.file &&
      previous.provider === next.provider &&
      previous.model === next.model &&
      previous.source === next.source &&
      previous.localModelId === next.localModelId
    ) {
      return;
    }
    lastInputs.current = next;
    setResult(null);
  }, [file, provider.id, credentials.model, source, localModelId]);

  const releasePreview = (loaded: LoadedFile | null) => {
    if (loaded?.previewUrl && loaded.preview) URL.revokeObjectURL(loaded.preview);
  };

  // The page state survives navigation on purpose, so the object URL must outlive
  // this component. It is released when the file is replaced or removed, never on
  // unmount, or coming back would show a broken preview.
  const clearFile = () => {
    task.cancel();
    task.reset();
    releasePreview(file);
    setFile(null);
    setResult(null);
    setSaveError(null);
  };

  useEffect(() => {
    let stale = false;
    void recommendLocalTier(useSettings.getState().acceleration, lowPowerMode()).then((suggestion) => {
      if (!stale) setMachine(suggestion);
    });
    return () => {
      stale = true;
    };
  }, []);

  const loadFile = async (incoming: File) => {
    const sequence = ++loadSequence.current;
    releasePreview(file);
    const raster = isImageFile(incoming.name, incoming.type);
    if (!raster) {
      const allowed = /\.(eps|svg|ai|pdf)$/i.test(incoming.name);
      if (!allowed) {
        toast.error('Use JPG, PNG, WebP, EPS, SVG, AI or PDF.');
        return;
      }
      task.cancel();
      task.reset();
      // An SVG is a text format the browser already draws, so a vector asset gets
      // a real preview instead of a file name. `<img>` never runs script inside an
      // SVG, so an untrusted drawing cannot execute here. EPS, AI and PDF need a
      // layout engine the app does not carry, so the row says so plainly.
      const previewable = /\.svg$/i.test(incoming.name);
      setFile({
        name: incoming.name,
        raster: false,
        bytes: incoming.size,
        preview: previewable ? URL.createObjectURL(incoming) : undefined,
        previewUrl: previewable,
        original: incoming,
      });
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
        bytes: incoming.size,
        width: image.width,
        height: image.height,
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
          if (!file.canvas) throw new Error('Add an image first.');
          report(24, 'Opening the local model');
          try {
            metadata = await generateLocalVisionMetadata({
              tier: localModel.id,
              label: localModel.name,
              image: { canvas: file.canvas },
              analysis,
              acceleration: useSettings.getState().acceleration,
              signal,
              onProgress: (progress: VisionProgress) => {
                if (signal.aborted) return;
                const label =
                  progress.phase === 'loading'
                    ? progress.detail || 'Opening the local model'
                    : progress.phase === 'reading'
                      ? 'Looking at the image'
                      : 'Writing metadata';
                report(Math.min(92, 20 + progress.percent * 0.72), label);
              },
            });
          } catch (error) {
            if (signal.aborted) throw error;
            // A drive that cannot hold the weights is fixable and must not be
            // hidden behind usable-looking copy. Everything else degrades.
            if (error instanceof Error && /free space/i.test(error.message)) throw error;
            // A missing download, an older GPU or an unsupported file must
            // never lose the job. The offline writer still returns usable copy.
            // Do not pretend this is a model reading. The fallback uses the
            // measured colours and layout only, never the file name.
            metadata = generateLocalMetadata('', analysis);
            toast.info('The local model could not run. Wrote copy from the image colours only.');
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
                <Button size="sm" variant="quiet" icon="trash" onClick={clearFile}>
                  Remove
                </Button>
              </div>
            ) : undefined
          }
        />
        <div className="card-body col" style={{ gap: 10 }}>
          {file?.preview ? (
            <div className={`meta-preview${file.raster ? '' : ' is-vector'}`}>
              <img src={file.preview} alt={file.name} />
              <div className="col" style={{ gap: 2, minWidth: 0 }}>
                <span className="small truncate">{file.name}</span>
                <span className="tiny muted">{fileReadout(file)}</span>
              </div>
            </div>
          ) : file ? (
            <div className="col" style={{ gap: 6 }}>
              <div className="row-between">
                <span className="small strong truncate">{file.name}</span>
                <Button size="sm" variant="quiet" icon="x" onClick={clearFile}>Remove</Button>
              </div>
              <span className="tiny muted">{fileReadout(file)}</span>
              <span className="tiny muted">
                No preview for this format: the on-device model reads pixels, so add the exported JPG or PNG to generate copy.
              </span>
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
          {(
            <Segmented
              value={source}
              onChange={(value) => setSource(value as 'builtin' | 'own')}
              options={[
                { value: 'builtin', label: 'Scalmo local model' },
                { value: 'own', label: 'My provider' },
              ]}
              block
            />
          )}
          {useBuiltin ? (
            <div className="col" style={{ gap: 6 }}>
              {LOCAL_VISION_MODELS.map((entry) => {
                const device = machine?.device ?? 'wasm';
                return (
                  <button
                    type="button"
                    key={entry.id}
                    className={`model-choice${localModel.id === entry.id ? ' is-active' : ''}`}
                    onClick={() => setLocalModelId(entry.id)}
                  >
                    <Icon name={VISION_GLYPH[entry.id] ?? 'model'} size={20} />
                    <span className="row-main col" style={{ gap: 2 }}>
                      <span className="row-title">
                        {entry.name}
                        {machine?.id === entry.id && entry.id !== localModel.id ? ' · suggested for this PC' : ''}
                      </span>
                    </span>
                    <span className="model-choice-note">{formatBytes(entry.downloadBytes[device])}</span>
                  </button>
                );
              })}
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
            disabled={!file || (!useBuiltin && !credentials.apiKey.trim() && !provider.keyOptional)}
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
              {checks.length > 0 && (
                <div
                  className="meta-checks"
                  role="group"
                  aria-label={failedChecks ? `${failedChecks} of ${checks.length} stock submission checks to fix` : `${checks.length} stock submission checks passed`}
                >
                  {checks.map((entry) => (
                    <span key={entry.label} className={`meta-check${entry.ok ? ' is-ok' : ' is-fail'}`}>
                      <Icon name={entry.ok ? 'check_circle' : 'circle-x'} size={12} />
                      <span>{entry.label}</span>
                      <b>{entry.detail}</b>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </Card>

          {embeddable && (
            <Card flush>
              <CardHead title="Save image" icon="download" />
              <div className="card-body col" style={{ gap: 12 }}>
                <OutputFolderField compact />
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
