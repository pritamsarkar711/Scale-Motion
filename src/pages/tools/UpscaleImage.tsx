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
  } from '../../components/ui';
import { ModelPicker, PreviewPane, QualityControl, RunPanel, useModelSelection, useTask } from '../../components/toolkit';
import { decodeImage, canvasToBlob, slugName, type RasterImage } from '../../engine/image';
import { upscaleImage } from '../../engine/upscale';
import { isImageFile, saveBlob } from '../../lib/platform';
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
  const [preset, setPreset] = useState(3840);
  const [mode, setMode] = useState<ScaleMode>('long-edge');
  const [factor, setFactor] = useState(2);
  const [sharpen, setSharpen] = useState(0.25);
  const [format, setFormat] = useState<'png' | 'jpg' | 'webp'>('png');
  const quality = useSettings((s) => s.jpegQuality);
  const task = useTask();
  const { modelId, setModelId, model } = useModelSelection('image-upscale');
  const fileInput = useRef<HTMLInputElement>(null);
  const activeUrl = useRef<string | null>(null);
  const activeSource = useRef<RasterImage | null>(null);

  // Only tear down what is still live when the page closes. Per-replacement
  // cleanup below avoids revoking the URL that was just created.
  useEffect(
    () => () => {
      if (activeUrl.current) URL.revokeObjectURL(activeUrl.current);
      activeSource.current?.bitmap.close();
      activeUrl.current = null;
      activeSource.current = null;
    },
    [],
  );

  useEffect(
    () => () => {
      if (resultUrl) URL.revokeObjectURL(resultUrl);
    },
    [resultUrl],
  );

  // A finished upscale belongs to the target and detail settings that made it.
  useEffect(() => {
    setResult(null);
    setResultUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
    setView('source');
  }, [source, preset, mode, factor, sharpen, model.id]);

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
      const previousSource = activeSource.current;
      const previousUrl = activeUrl.current;
      const url = URL.createObjectURL(file);
      activeSource.current = image;
      activeUrl.current = url;
      setSource(image);
      setPreviewUrl(url);
      setResult(null);
      setView('result');
      task.cancel();
      task.reset();
      setResultUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
      if (previousUrl) URL.revokeObjectURL(previousUrl);
      if (previousSource) previousSource.bitmap.close();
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
      if (signal.aborted) return;
      const blob = await canvasToBlob(canvas, 'image/png');
      if (signal.aborted) return;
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
    const name = slugName(source.name, `upscaled-${model.id}`, format === 'jpg' ? 'jpg' : format);
    try {
      const blob = await canvasToBlob(result, type, quality / 100);
      const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [format === 'jpg' ? 'jpg' : format] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The image could not be saved.');
    }
  };

  const modelReady = isModelReady(model);
  const shown = view === 'result' && resultUrl ? resultUrl : previewUrl;

  return (
    <div className="fade-in">
      <input
        ref={fileInput}
        type="file"
        accept=".jpg,.jpeg,.png,.webp"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void loadFile(file);
        }}
      />
      <PageHead
        icon="scan"
        title="Image Upscaler"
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
                disabled={task.state.busy}
                onClick={() => {
                  task.cancel();
                  source.bitmap.close();
                  activeSource.current = null;
                  if (previewUrl) URL.revokeObjectURL(previewUrl);
                  activeUrl.current = null;
                  setSource(null);
                  setPreviewUrl(null);
                  setResult(null);
                  setResultUrl((old) => {
                    if (old) URL.revokeObjectURL(old);
                    return null;
                  });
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
                icon="image"
                onFiles={(files) => void loadFile(files[0])}
              />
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
                  busy={task.state.busy}
                  scanLabel="Upscaling"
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
                    <Button variant="quiet" icon="upload" disabled={task.state.busy} onClick={() => fileInput.current?.click()}>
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
            <CardHead title="Target" icon="frame"  />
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
                  <Field label="Resolution" hint={`${preset.toLocaleString()} px long edge`}>
                    <Segmented
                      value={String(preset)}
                      onChange={(value) => setPreset(Number(value))}
                      options={[
                        { value: '2048', label: '2K', icon: 'monitor' },
                        { value: '3840', label: '4K', icon: 'monitor' },
                        { value: '7680', label: '8K', icon: 'monitor' },
                        { value: '15360', label: '16K', icon: 'monitor' },
                      ]}
                      block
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
                />
                {format !== 'png' && <QualityControl label="JPEG / WebP quality" />}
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
                  />
                {task.state.busy && <Progress value={task.state.progress} />}
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
