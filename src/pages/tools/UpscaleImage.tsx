import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardHead,
  Dropzone,
  Field,
  PageHead,
  Progress,
  Range,
  Segmented,
  Select,
  Notice,
} from '../../components/ui';
import { ModelPicker, PreviewPane, RunPanel, useModelSelection, useTask } from '../../components/toolkit';
import { decodeImage, canvasToBlob, slugName, type RasterImage } from '../../engine/image';
import { upscaleImage } from '../../engine/upscale';
import { formatBytes, isImageFile, saveBlob } from '../../lib/platform';
import { useSettings } from '../../state/settings';
import { toast } from '../../state/ui';
import { isModelReady } from '../../engine/vault';

type ScaleMode = 'long-edge' | 'factor';

export default function UpscaleImagePage() {
  const [source, setSource] = useState<RasterImage | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [result, setResult] = useState<HTMLCanvasElement | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [view, setView] = useState<'result' | 'source'>('result');
  const [preset, setPreset] = useState(4096);
  const [mode, setMode] = useState<ScaleMode>('long-edge');
  const [factor, setFactor] = useState(2);
  const [sharpen, setSharpen] = useState(0.25);
  const [format, setFormat] = useState<'png' | 'jpg' | 'webp'>('png');
  const quality = useSettings((s) => s.jpegQuality);
  const task = useTask();
  const { modelId, setModelId, model } = useModelSelection('image-upscale');
  const cleanup = useRef<string[]>([]);

  useEffect(
    () => () => {
      cleanup.current.forEach((url) => URL.revokeObjectURL(url));
      source?.bitmap.close();
    },
    [source],
  );

  const target = useMemo(() => {
    if (!source) return null;
    let longEdge = preset;
    if (mode === 'factor') longEdge = Math.round(Math.max(source.width, source.height) * factor);
    longEdge = Math.min(15360, Math.max(1, longEdge));
    const ratio = longEdge / Math.max(source.width, source.height);
    return { width: Math.round(source.width * ratio), height: Math.round(source.height * ratio), longEdge };
  }, [source, preset, mode, factor]);

  const loadFile = async (file: File) => {
    if (!isImageFile(file.name, file.type)) {
      toast.error('Use a JPG, PNG or WebP image.');
      return;
    }
    try {
      const image = await decodeImage(file, file.name);
      setSource(image);
      setResult(null);
      setView('result');
      task.reset();
      const url = URL.createObjectURL(file);
      cleanup.current.push(url);
      setPreviewUrl(url);
      setResultUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
    } catch {
      toast.error('That image could not be decoded.');
    }
  };

  const run = () => {
    if (!source || !target) return;
    void task.run(async (report, signal) => {
      const canvas = await upscaleImage(source, model, {
        target: { width: target.width, height: target.height },
        sharpen,
        signal,
        onProgress: (progress) => report(progress.percent, progress.stage, progress.detail),
      });
      const blob = await canvasToBlob(canvas, 'image/png');
      setResult(canvas);
      setResultUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return URL.createObjectURL(blob);
      });
      setView('result');
    });
  };

  const download = async () => {
    if (!result || !source) return;
    const type = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const blob = await canvasToBlob(result, type, quality / 100);
    const name = slugName(source.name, `upscaled-${model.id}`, format === 'jpg' ? 'jpg' : format);
    const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [format === 'jpg' ? 'jpg' : format] }]);
    if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
  };

  const modelReady = isModelReady(model);
  const shown = view === 'result' && resultUrl ? resultUrl : previewUrl;

  return (
    <div className="fade-in">
      <PageHead
        icon="scan"
        title="Image Upscaler"
        sub="Upscale JPG, PNG and WebP with built-in resamplers or installed AI models."
        actions={
          <>
            <Badge tone="plain" icon="image">
              {source ? `${source.width}×${source.height}` : 'No image'}
            </Badge>
            {source && (
              <Button
                size="sm"
                variant="quiet"
                icon="x"
                onClick={() => {
                  source.bitmap.close();
                  setSource(null);
                  setPreviewUrl(null);
                  setResult(null);
                  setResultUrl(null);
                  task.reset();
                }}
              >
                Clear
              </Button>
            )}
          </>
        }
      />

      <div className="split">
        <div className="stack">
          {!source ? (
            <Card>
              <Dropzone
                accept=".jpg,.jpeg,.png,.webp"
                title="Drop an image, or click to browse"
                hint="JPG · PNG · WebP · up to 16K output"
                icon="image"
                onFiles={(files) => void loadFile(files[0])}
              />
              <div className="row wrap" style={{ gap: 8, marginTop: 12 }}>
                <Button size="sm" variant="quiet" icon="info" onClick={() => toast.info('Built-in models need no download. Pick a model on the right.')}>
                  How models work
                </Button>
                <span className="tiny muted">Nothing is uploaded. Every pixel stays on this device.</span>
              </div>
            </Card>
          ) : (
            <Card flush>
              <CardHead
                title={source.name}
                icon="image"
                actions={
                  <Segmented
                    value={view}
                    onChange={(value) => setView(value)}
                    options={[
                      { value: 'source', label: 'Source' },
                      { value: 'result', label: 'Result', disabled: !resultUrl },
                    ]}
                    size="sm"
                  />
                }
              />
              <div className="card-body">
                <PreviewPane
                  checker={format === 'png'}
                  minHeight={320}
                  caption={
                    view === 'result' && result
                      ? `${result.width}×${result.height}`
                      : `${source.width}×${source.height}`
                  }
                >
                  {shown ? (
                    <img src={shown} alt="Preview" className="preview-media" style={{ maxHeight: 440 }} />
                  ) : (
                    <span className="small muted">Run the upscale to see the result.</span>
                  )}
                </PreviewPane>

                <div className="row-between wrap" style={{ gap: 8, marginTop: 12 }}>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <Button icon="download" variant="primary" disabled={!result} onClick={download}>
                      Save {format.toUpperCase()}
                    </Button>
                    <Select
                      value={format}
                      onChange={(value) => setFormat(value as 'png' | 'jpg' | 'webp')}
                      options={[
                        { value: 'png', label: 'PNG · lossless' },
                        { value: 'jpg', label: 'JPG · compressed' },
                        { value: 'webp', label: 'WebP · modern' },
                      ]}
                      style={{ width: 168 }}
                    />
                    <Button variant="quiet" icon="upload" onClick={() => document.querySelector<HTMLElement>('.dropzone')?.click()}>
                      Replace
                    </Button>
                  </div>
                  <span className="tiny muted">
                    {resultUrl && result ? `Ready · ${result.width}×${result.height}` : 'Not rendered'}
                  </span>
                </div>
              </div>
            </Card>
          )}

          <Card flush>
            <CardHead title="Target" icon="frame" actions={<span className="tiny muted">Aspect kept automatically</span>} />
            <div className="card-body">
              <div className="grid grid-2">
                <Field label="Scale mode">
                  <Segmented
                    value={mode}
                    onChange={(value) => setMode(value)}
                    options={[
                      { value: 'long-edge', label: 'By size' },
                      { value: 'factor', label: 'By factor' },
                    ]}
                    block
                  />
                </Field>
                {mode === 'long-edge' ? (
                  <Field label="Long edge">
                    <Select
                      value={String(preset)}
                      onChange={(value) => setPreset(Number(value))}
                      options={[
                        { value: '2048', label: '2K · 2048 px' },
                        { value: '2560', label: '2.5K · 2560 px' },
                        { value: '3840', label: '4K · 3840 px' },
                        { value: '6144', label: '6K · 6144 px' },
                        { value: '7680', label: '8K · 7680 px' },
                        { value: '12288', label: '12K · 12288 px' },
                        { value: '15360', label: '16K · 15360 px' },
                      ]}
                    />
                  </Field>
                ) : (
                  <Field label="Factor">
                    <Segmented
                      value={String(factor)}
                      onChange={(value) => setFactor(Number(value))}
                      options={[
                        { value: '2', label: '2×' },
                        { value: '3', label: '3×' },
                        { value: '4', label: '4×' },
                        { value: '8', label: '8×' },
                      ]}
                      block
                    />
                  </Field>
                )}
              </div>
              {target && (
                <div className="row-between" style={{ marginTop: 12 }}>
                  <span className="small muted">
                    Output <strong style={{ color: 'var(--ink)' }}>{target.width}×{target.height}</strong>
                  </span>
                  <span className="tiny muted">
                    ≈ {formatBytes(target.width * target.height * 4)} memory · {(target.width * target.height / 1e6).toFixed(1)} MP
                  </span>
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Model" icon="cpu" actions={<Badge tone={modelReady ? 'ok' : 'plain'}>{modelReady ? 'Ready' : 'Setup'}</Badge>} />
            <div className="card-body">
              <ModelPicker category="image-upscale" value={modelId} onChange={setModelId} showAll />
            </div>
          </Card>

          <Card flush>
            <CardHead title="Run" icon="play" />
            <div className="card-body">
              <div className="col" style={{ gap: 12 }}>
                <Range
                  label="Detail recovery"
                  min={0}
                  max={1}
                  step={0.05}
                  value={sharpen}
                  format={(value) => value.toFixed(2)}
                  onChange={setSharpen}
                  hint="Unsharp pass applied after resampling."
                />
                <RunPanel
                  model={model}
                  busy={task.state.busy}
                  progress={task.state.progress}
                  stage={task.state.stage}
                  detail={task.state.detail}
                  error={task.state.error}
                  warnings={task.state.warnings}
                  onRun={run}
                  onCancel={task.cancel}
                  label="Upscale image"
                  icon="scan"
                  disabled={!source || !modelReady}
                  hint={!source ? 'Add an image to begin.' : !modelReady ? 'Install the selected model first.' : 'Processing stays local and can be cancelled.'}
                />
                {task.state.busy && <Progress value={task.state.progress} />}
              </div>
            </div>
          </Card>

          <Notice icon="info">
            Very large exports are memory bound. 16K keeps the long edge at 15360 px, the practical Chromium canvas ceiling.
          </Notice>
        </div>
      </div>
    </div>
  );
}
