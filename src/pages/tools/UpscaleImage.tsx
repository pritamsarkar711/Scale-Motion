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
import { BatchQueue, type BatchItemView, type BatchState } from '../../components/BatchQueue';
import { PerformanceControls } from '../../components/PerformanceControls';
import { decodeImage, canvasToBlob, slugName, type RasterImage } from '../../engine/image';
import { upscaleImage } from '../../engine/upscale';
import { isImageFile, saveBlob } from '../../lib/platform';
import { useSettings } from '../../state/settings';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';
import { toast } from '../../state/ui';
import { isModelReady } from '../../engine/vault';
import { parallelLimit, releaseCanvas, runBatchPool } from '../../engine/performance';
import { releaseSession } from '../../engine/onnx';
import { zipBlobs } from '../../lib/zip';

type ScaleMode = 'long-edge' | 'factor';

interface BatchJob extends BatchItemView {
  file: File;
  blob?: Blob;
  outputName?: string;
  extension?: 'png' | 'jpg' | 'webp';
}

export default function UpscaleImagePage() {
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);
  const [source, setSource] = useState<RasterImage | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [result, setResult] = useState<HTMLCanvasElement | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [view, setView] = useState<'result' | 'source'>('result');
  const [preset, setPreset] = useState(3840);

  useEffect(() => {
    if (preset > limits.image) setPreset(limits.image);
  }, [preset, limits.image]);
  const [mode, setMode] = useState<ScaleMode>('long-edge');
  const [factor, setFactor] = useState(2);
  const [sharpen, setSharpen] = useState(0.25);
  const [format, setFormat] = useState<'png' | 'jpg' | 'webp'>('png');
  const [batch, setBatch] = useState<BatchJob[]>([]);
  const quality = useSettings((s) => s.jpegQuality);
  const memoryMode = useSettings((s) => s.memoryMode);
  const acceleration = useSettings((s) => s.acceleration);
  const batchConcurrency = useSettings((s) => s.batchConcurrency);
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

  // Return the previous result canvas to the browser pool when a new run
  // replaces it, instead of waiting for a garbage-collection cycle.
  useEffect(() => () => releaseCanvas(result), [result]);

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
    longEdge = Math.min(limits.image, Math.max(1, longEdge));
    const ratio = longEdge / Math.max(source.width, source.height);
    return { width: Math.round(source.width * ratio), height: Math.round(source.height * ratio), longEdge };
  }, [source, preset, mode, factor, limits.image]);

  const patchBatch = (id: string, patch: Partial<BatchJob>) => {
    setBatch((current) => current.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  };

  const addBatch = (files: File[]) => {
    const accepted = files.filter((file) => isImageFile(file.name, file.type));
    if (accepted.length !== files.length) toast.error('Batch accepts JPG, PNG and WebP images only.');
    const room = Math.max(0, 25 - batch.length);
    if (accepted.length > room) toast.error('The batch is limited to 25 images.');
    const next: BatchJob[] = accepted.slice(0, room).map((file, index) => ({
      id: `batch-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      size: file.size,
      state: 'queued' as BatchState,
      progress: 0,
      note: 'Queued',
      file,
    }));
    if (next.length) {
      setBatch((current) => [...current, ...next]);
      toast.ok(`${next.length} image${next.length === 1 ? '' : 's'} queued`);
    }
  };

  // One ONNX session cannot safely run two inferences at once. Classical
  // kernels can use the profile's parallel limit; model inference stays serial.
  const batchParallel = model.runtime === 'onnx' ? 1 : parallelLimit(memoryMode, batchConcurrency);

  const targetFor = (width: number, height: number) => {
    let longEdge = preset;
    if (mode === 'factor') longEdge = Math.round(Math.max(width, height) * factor);
    longEdge = Math.min(limits.image, Math.max(1, longEdge));
    const ratio = longEdge / Math.max(width, height);
    return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)), longEdge };
  };

  const runBatch = () => {
    if (task.state.busy) return;
    const jobs = batch.filter((entry) => entry.state === 'queued' || entry.state === 'failed');
    if (!jobs.length || !modelReady) return;
    const parallel = batchParallel;
    void task.run(async (report, signal) => {
      const progressById = new Map<string, number>();
      let completed = 0;
      await runBatchPool(
        jobs,
        async (job) => {
          let image: RasterImage | null = null;
          let output: HTMLCanvasElement | null = null;
          patchBatch(job.id, { state: 'working', note: 'Decoding', progress: 2 });
          try {
            image = await decodeImage(job.file, job.name);
            if (signal.aborted) throw new Error('Cancelled');
            const target = targetFor(image.width, image.height);
            patchBatch(job.id, { note: `${target.width}×${target.height}` });
            output = await upscaleImage(image, model, {
              target: { width: target.width, height: target.height },
              sharpen,
              acceleration,
              memoryMode,
              signal,
              onProgress: (progress) => {
                progressById.set(job.id, progress.percent);
                const average = jobs.reduce((sum, entry) => sum + (progressById.get(entry.id) ?? 0), 0) / jobs.length;
                patchBatch(job.id, { note: progress.detail || progress.stage, progress: progress.percent });
                report(Math.min(96, Math.round(average * 0.94)), 'Batch upscaling', `${completed} of ${jobs.length} finished`);
              },
            });
            if (signal.aborted) throw new Error('Cancelled');
            const type = format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
            const blob = await canvasToBlob(output, type, quality / 100);
            if (signal.aborted) throw new Error('Cancelled');
            const extension = format === 'jpg' ? 'jpg' : format;
            const outputName = slugName(job.name, `upscaled-${model.id}`, extension);
            completed++;
            progressById.set(job.id, 100);
            patchBatch(job.id, {
              state: 'done',
              progress: 100,
              note: outputName,
              blob,
              outputName,
              extension,
              outputSize: blob.size,
            });
            const average = jobs.reduce((sum, entry) => sum + (progressById.get(entry.id) ?? 0), 0) / jobs.length;
            report(Math.min(97, Math.round(average * 0.95)), 'Batch upscaling', `${completed} of ${jobs.length} finished`);
          } catch (error) {
            if (signal.aborted) {
              patchBatch(job.id, { state: 'queued', note: 'Stopped', progress: 0 });
              return;
            }
            const message = error instanceof Error ? error.message : 'Upscale failed';
            patchBatch(job.id, { state: 'failed', note: message, progress: 0 });
            task.warn(`${job.name}: ${message}`);
          } finally {
            image?.bitmap.close();
            releaseCanvas(output);
          }
        },
        { concurrency: parallel, signal, memoryMode },
      );
      if (signal.aborted) throw new Error('Cancelled');
      if (memoryMode === 'eco') await releaseSession(model.id);
      report(100, 'Batch complete', `${completed} of ${jobs.length} ready`);
    });
  };

  const saveBatchItem = async (id: string) => {
    const entry = batch.find((item) => item.id === id);
    if (!entry?.blob || !entry.outputName) return;
    try {
      const extension = entry.extension ?? 'png';
      const saved = await saveBlob(entry.blob, entry.outputName, [
        { name: extension === 'jpg' ? 'JPG' : extension.toUpperCase(), extensions: [extension] },
      ]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? entry.outputName}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The image could not be saved.');
    }
  };

  const saveBatchAll = async () => {
    const ready = batch.filter((entry) => entry.state === 'done' && entry.blob && entry.outputName);
    if (!ready.length) return;
    try {
      if (ready.length === 1) {
        await saveBatchItem(ready[0].id);
        return;
      }
      const archive = await zipBlobs(ready.map((entry) => ({ name: entry.outputName as string, blob: entry.blob as Blob })));
      const saved = await saveBlob(archive, `scalmo-upscale-batch-${new Date().toISOString().slice(0, 10)}.zip`, [
        { name: 'ZIP archive', extensions: ['zip'] },
      ]);
      if (!saved.canceled) toast.ok(`Saved ${ready.length} images`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The batch archive could not be saved.');
    }
  };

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
        acceleration,
        memoryMode,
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
                      { value: 'source', label: 'Original' },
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
                >
                  {shown ? (
                    <img src={shown} alt="Preview" className="preview-media" style={{ maxHeight: 440 }} />
                  ) : null}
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
                        { value: 'png', label: 'PNG' },
                        { value: 'jpg', label: 'JPG' },
                        { value: 'webp', label: 'WebP' },
                      ]}
                      style={{ width: 168 }}
                    />
                    <Button variant="quiet" icon="upload" disabled={task.state.busy} onClick={() => fileInput.current?.click()}>
                      Replace
                    </Button>
                  </div>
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
                  <Field label="Resolution">
                    <Segmented
                      value={String(preset)}
                      onChange={(value) => setPreset(Number(value))}
                      options={[2048, 3840, 7680, 15360].map((value) => ({
                        value: String(value),
                        label: value === 2048 ? '2K' : value === 3840 ? '4K' : value === 7680 ? '8K' : '16K',
                        icon: value <= limits.image ? 'monitor' as const : 'lock' as const,
                        disabled: value > limits.image,
                      }))}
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
            </div>
          </Card>
        </div>

        <div className="stack">
          <PerformanceControls compact />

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

      <div style={{ marginTop: 16 }}>
        <BatchQueue
          title="Batch upscaling"
          icon="layers"
          accept=".jpg,.jpeg,.png,.webp"
          items={batch}
          busy={task.state.busy}
          disabled={!modelReady}
          max={25}
          onFiles={addBatch}
          onRun={runBatch}
          onClear={() => {
            if (task.state.busy) return;
            setBatch([]);
            task.reset();
          }}
          onRemove={(id) => setBatch((current) => current.filter((entry) => entry.id !== id))}
          onSave={(id) => void saveBatchItem(id)}
          onSaveAll={() => void saveBatchAll()}
          runLabel="Upscale batch"
          hint={`Processed ${batchParallel} at a time. Each image is decoded, upscaled and closed before the next allocation.`}
        />
      </div>
    </div>
  );
}
