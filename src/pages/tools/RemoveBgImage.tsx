import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, CardHead, Dropzone, Field, PageHead, Range, Segmented, Select, Switch, TextInput } from '../../components/ui';
import { ModelPicker, PreviewPane, QualityControl, RunPanel, useModelSelection, useTask } from '../../components/toolkit';
import { BatchQueue, type BatchItemView, type BatchState } from '../../components/BatchQueue';
import { PerformanceControls } from '../../components/PerformanceControls';
import { decodeImage, canvasToBlob, slugName, ctx2d, type RasterImage } from '../../engine/image';
import { maskToCanvas, removeBackground } from '../../engine/bg';
import { isImageFile, saveBlob } from '../../lib/platform';
import { useSettings } from '../../state/settings';
import { toast } from '../../state/ui';
import { isModelReady } from '../../engine/vault';
import { parallelLimit, releaseCanvas, runBatchPool } from '../../engine/performance';
import { releaseSession } from '../../engine/onnx';
import { zipBlobs } from '../../lib/zip';

type Background = 'transparent' | 'white' | 'black' | 'custom';

interface BatchJob extends BatchItemView {
  file: File;
  blob?: Blob;
  outputName?: string;
  extension?: 'png' | 'jpg';
}

export default function RemoveBgImagePage() {
  const [source, setSource] = useState<RasterImage | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [result, setResult] = useState<HTMLCanvasElement | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [maskUrl, setMaskUrl] = useState<string | null>(null);
  const [view, setView] = useState<'cutout' | 'matte'>('cutout');
  const [background, setBackground] = useState<Background>('transparent');
  const [customColor, setCustomColor] = useState('#f2f1ec');
  const [feather, setFeather] = useState(0.6);
  const [threshold, setThreshold] = useState(0.5);
  const [refine, setRefine] = useState(true);
  const [bgTolerance, setBgTolerance] = useState(40);
  const [outLongEdge, setOutLongEdge] = useState(0);
  const [format, setFormat] = useState<'png' | 'jpg'>('png');
  const [batch, setBatch] = useState<BatchJob[]>([]);
  const quality = useSettings((s) => s.jpegQuality);
  const memoryMode = useSettings((s) => s.memoryMode);
  const acceleration = useSettings((s) => s.acceleration);
  const batchConcurrency = useSettings((s) => s.batchConcurrency);
  const task = useTask();
  const { modelId, setModelId, model } = useModelSelection('image-bg');
  const fileInput = useRef<HTMLInputElement>(null);
  const activeUrl = useRef<string | null>(null);
  const activeSource = useRef<RasterImage | null>(null);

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

  useEffect(
    () => () => {
      if (maskUrl) URL.revokeObjectURL(maskUrl);
    },
    [maskUrl],
  );

  // The cut-out and matte no longer match once the matting settings change.
  useEffect(() => {
    setResult(null);
    setResultUrl((old) => { if (old) URL.revokeObjectURL(old); return null; });
    setMaskUrl((old) => { if (old) URL.revokeObjectURL(old); return null; });
    setView('cutout');
  }, [background, customColor, feather, threshold, refine, bgTolerance, outLongEdge, model.id]);

  const patchBatch = (id: string, patch: Partial<BatchJob>) => {
    setBatch((current) => current.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  };

  const addBatch = (files: File[]) => {
    const accepted = files.filter((file) => isImageFile(file.name, file.type));
    if (accepted.length !== files.length) toast.error('Batch accepts JPG, PNG and WebP images only.');
    const room = Math.max(0, 25 - batch.length);
    if (accepted.length > room) toast.error('The batch is limited to 25 images.');
    const next: BatchJob[] = accepted.slice(0, room).map((file, index) => ({
      id: `bg-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`,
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

  // A shared ONNX session is serialised; classical cut-outs can run in parallel.
  const batchParallel = model.runtime === 'onnx' ? 1 : parallelLimit(memoryMode, batchConcurrency);

  const batchOutputSize = (width: number, height: number) => {
    if (!outLongEdge) return null;
    const ratio = outLongEdge / Math.max(width, height);
    return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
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
          let flattened: HTMLCanvasElement | null = null;
          patchBatch(job.id, { state: 'working', note: 'Decoding', progress: 2 });
          try {
            image = await decodeImage(job.file, job.name);
            if (signal.aborted) throw new Error('Cancelled');
            const { canvas } = await removeBackground(image, model, {
              background,
              customColor,
              feather,
              threshold,
              refine,
              tolerance: bgTolerance,
              outputSize: batchOutputSize(image.width, image.height),
              acceleration,
              memoryMode,
              signal,
              onProgress: (progress) => {
                progressById.set(job.id, progress.percent);
                const average = jobs.reduce((sum, entry) => sum + (progressById.get(entry.id) ?? 0), 0) / jobs.length;
                patchBatch(job.id, { note: progress.detail || progress.stage, progress: progress.percent });
                report(Math.min(96, Math.round(average * 0.94)), 'Batch cut-outs', `${completed} of ${jobs.length} finished`);
              },
            });
            if (signal.aborted) throw new Error('Cancelled');
            output = canvas;
            if (format === 'jpg' && background === 'transparent') {
              const context = ctx2d(document.createElement('canvas'));
              flattened = context.canvas;
              flattened.width = output.width;
              flattened.height = output.height;
              context.fillStyle = '#ffffff';
              context.fillRect(0, 0, flattened.width, flattened.height);
              context.drawImage(output, 0, 0);
              output = flattened;
            }
            const blob = await canvasToBlob(output, format === 'jpg' ? 'image/jpeg' : 'image/png', quality / 100);
            if (signal.aborted) throw new Error('Cancelled');
            const outputName = slugName(job.name, 'bg-removed', format);
            completed++;
            progressById.set(job.id, 100);
            patchBatch(job.id, {
              state: 'done',
              progress: 100,
              note: outputName,
              blob,
              outputName,
              extension: format,
              outputSize: blob.size,
            });
            const average = jobs.reduce((sum, entry) => sum + (progressById.get(entry.id) ?? 0), 0) / jobs.length;
            report(Math.min(97, Math.round(average * 0.95)), 'Batch cut-outs', `${completed} of ${jobs.length} finished`);
          } catch (error) {
            if (signal.aborted) {
              patchBatch(job.id, { state: 'queued', note: 'Stopped', progress: 0 });
              return;
            }
            const message = error instanceof Error ? error.message : 'Background removal failed';
            patchBatch(job.id, { state: 'failed', note: message, progress: 0 });
            task.warn(`${job.name}: ${message}`);
          } finally {
            image?.bitmap.close();
            if (flattened !== output) releaseCanvas(flattened);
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
        { name: extension === 'jpg' ? 'JPG' : 'PNG', extensions: [extension] },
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
      const saved = await saveBlob(archive, `scalmo-cutouts-batch-${new Date().toISOString().slice(0, 10)}.zip`, [
        { name: 'ZIP archive', extensions: ['zip'] },
      ]);
      if (!saved.canceled) toast.ok(`Saved ${ready.length} cut-outs`);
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
      setResultUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
      setMaskUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
      task.cancel();
      task.reset();
      if (previousUrl) URL.revokeObjectURL(previousUrl);
      if (previousSource) previousSource.bitmap.close();
    } catch {
      toast.error('That image could not be decoded.');
    }
  };

  const run = () => {
    if (!source) return;
    void task.run(async (report, signal) => {
      const outputSize = outLongEdge
        ? (() => {
            const ratio = outLongEdge / Math.max(source.width, source.height);
            return { width: Math.round(source.width * ratio), height: Math.round(source.height * ratio) };
          })()
        : null;
      const { canvas, mask } = await removeBackground(source, model, {
        background,
        customColor,
        feather,
        threshold,
        refine,
        tolerance: bgTolerance,
        outputSize,
        acceleration,
        memoryMode,
        signal,
        onProgress: (progress) => report(progress.percent, progress.stage, progress.detail),
      });
      const matte = maskToCanvas(mask, source.width, source.height);
      if (signal.aborted) return;
      setResult(canvas);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (signal.aborted) return;
      if (blob) {
        setResultUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return URL.createObjectURL(blob);
        });
      }
      const matteBlob = await new Promise<Blob | null>((resolve) => matte.toBlob(resolve, 'image/png'));
      if (signal.aborted) return;
      if (matteBlob) {
        setMaskUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return URL.createObjectURL(matteBlob);
        });
      }
      setView('cutout');
    });
  };

  const download = async () => {
    if (!result || !source) return;
    let canvas = result;
    if (format === 'jpg' && background === 'transparent') {
      const flattened = ctx2d(document.createElement('canvas'));
      const target = flattened.canvas;
      target.width = result.width;
      target.height = result.height;
      flattened.fillStyle = '#ffffff';
      flattened.fillRect(0, 0, target.width, target.height);
      flattened.drawImage(result, 0, 0);
      canvas = target;
    }
    const name = slugName(source.name, 'bg-removed', format === 'jpg' ? 'jpg' : 'png');
    try {
      const blob = await canvasToBlob(canvas, format === 'jpg' ? 'image/jpeg' : 'image/png', quality / 100);
      const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [format] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The image could not be saved.');
    }
  };

  const shown = useMemo(() => {
    if (view === 'matte') return maskUrl ?? previewUrl;
    return resultUrl ?? previewUrl;
  }, [view, maskUrl, resultUrl, previewUrl]);

  const modelReady = isModelReady(model);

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
        icon="mask"
        title="BG Remover"
        actions={
          source && (
            <Button size="sm" variant="quiet" icon="x" disabled={task.state.busy} onClick={() => {
              task.cancel();
              source.bitmap.close();
              activeSource.current = null;
              if (previewUrl) URL.revokeObjectURL(previewUrl);
              activeUrl.current = null;
              setSource(null);
              setPreviewUrl(null);
              setResult(null);
              setResultUrl((old) => { if (old) URL.revokeObjectURL(old); return null; });
              setMaskUrl((old) => { if (old) URL.revokeObjectURL(old); return null; });
              task.reset();
            }}>
              Clear
            </Button>
          )
        }
      />

      <div className="split">
        <div className="stack">
          {!source ? (
            <Card>
              <Dropzone accept=".jpg,.jpeg,.png,.webp" title="Drop a photo" icon="mask" onFiles={(files) => void loadFile(files[0])} />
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
                      { value: 'cutout', label: 'Subject' },
                      { value: 'matte', label: 'Matte', disabled: !maskUrl },
                    ]}
                    size="sm"
                  />
                }
              />
              <div className="card-body">
                <PreviewPane
                  checker
                  busy={task.state.busy}
                  scanLabel="Finding the subject"
                  minHeight={320}
                >
                  {shown ? <img src={shown} alt="Background removal preview" className="preview-media" style={{ maxHeight: 440 }} /> : null}
                </PreviewPane>
                <div className="row-between wrap" style={{ gap: 8, marginTop: 12 }}>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <Button icon="download" variant="primary" disabled={!result} onClick={download}>
                      Save {format.toUpperCase()}
                    </Button>
                    <Select
                      value={format}
                      onChange={(value) => setFormat(value as 'png' | 'jpg')}
                      options={[
                        { value: 'png', label: 'PNG' },
                        { value: 'jpg', label: 'JPG' },
                      ]}
                      style={{ width: 150 }}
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
            <CardHead title="Edges" icon="sliders" />
            <div className="card-body col" style={{ gap: 14 }}>
              <Switch checked={refine} onChange={setRefine} label="Guided-filter refinement" />
              <div className="grid grid-2">
                <Range label="Feather" min={0} max={3} step={0.1} value={feather} format={(v) => `${v.toFixed(1)} px`} onChange={setFeather} />
                <Range label="Alpha threshold" min={0.2} max={0.8} step={0.02} value={threshold} format={(v) => v.toFixed(2)} onChange={setThreshold} />
              </div>
              <div className="grid grid-2">
                <Field label="Background">
                  <Select
                    value={background}
                    onChange={(value) => setBackground(value as Background)}
                    options={[
                      { value: 'transparent', label: 'Transparent' },
                      { value: 'white', label: 'White' },
                      { value: 'black', label: 'Black' },
                      { value: 'custom', label: 'Custom colour' },
                    ]}
                  />
                </Field>
                {model.runtime === 'classical' && (
                  <Range
                    label="Background tolerance"
                    min={16}
                    max={80}
                    step={2}
                    value={bgTolerance}
                    format={(value) => `${value}`}
                    onChange={setBgTolerance}
                  />
                )}
                <Field label="Resolution">
                  <Segmented
                    value={String(outLongEdge)}
                    onChange={(value) => setOutLongEdge(Number(value))}
                    options={[
                      { value: '0', label: 'Original', icon: 'image' },
                      { value: '2048', label: '2K', icon: 'monitor' },
                      { value: '4096', label: '4K', icon: 'monitor' },
                      { value: '8192', label: '8K', icon: 'monitor' },
                    ]}
                    block
                  />
                </Field>
                {background === 'custom' && (
                  <Field label="Colour">
                    <div className="row" style={{ gap: 6 }}>
                      <input type="color" value={customColor} onChange={(e) => setCustomColor(e.target.value)} style={{ width: 40, height: 34, border: '1px solid var(--line-strong)', borderRadius: 3, background: 'var(--surface)', padding: 2 }} aria-label="Background colour" />
                      <TextInput value={customColor} onChange={(e) => setCustomColor(e.target.value)} />
                    </div>
                  </Field>
                )}
              </div>
              {format === 'jpg' && <QualityControl label="JPG quality" />}
            </div>
          </Card>
        </div>

        <div className="stack">
          <PerformanceControls compact />

          <Card flush>
            <CardHead title="Model" icon="cpu" actions={<Badge tone={modelReady ? 'ok' : 'plain'}>{modelReady ? 'Ready' : 'Setup'}</Badge>} />
            <div className="card-body">
              <ModelPicker category="image-bg" value={modelId} onChange={setModelId} showAll />
            </div>
          </Card>
          <Card flush>
            <CardHead title="Run" icon="play" />
            <div className="card-body">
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
                label="Remove background"
                icon="mask"
                disabled={!source || !modelReady}
              />
            </div>
          </Card>
        </div>
      </div>

      <div style={{ marginTop: 16 }}>
        <BatchQueue
          title="Batch background removal"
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
          runLabel="Remove backgrounds"
          hint={`Processed ${batchParallel} at a time. Decoded bitmaps are closed after every frame, so a long queue does not grow memory.`}
        />
      </div>
    </div>
  );
}
