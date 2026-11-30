import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, CardHead, Dropzone, Field, PageHead, Range, Select, TextInput } from '../../components/ui';
import { ModelPicker, PreviewPane, RunPanel, useModelSelection, useTask } from '../../components/toolkit';
import { Mp4Writer, drawVideoFrame, formatVideoName, loadVideo, releaseVideo, seekTo, type VideoProbe } from '../../engine/video';
import { compositeMatte, computeMatte, createMattePipeline } from '../../engine/bg';
import { ctx2d, makeCanvas } from '../../engine/image';
import { formatBytes, formatDuration, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { isModelReady } from '../../engine/vault';

type Backdrop = 'green' | 'white' | 'black' | 'custom';

const MAX_SECONDS = 120;

export default function RemoveBgVideoPage() {
  const [probe, setProbe] = useState<VideoProbe | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [backdrop, setBackdrop] = useState<Backdrop>('green');
  const [customColor, setCustomColor] = useState('#f2f1ec');
  const [feather, setFeather] = useState(0.8);
  const [temporal, setTemporal] = useState(0.35);
  const [fpsChoice, setFpsChoice] = useState<'auto' | number>('auto');
  const fps = fpsChoice === 'auto' ? (probe?.fps ?? 30) : fpsChoice;
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultSize, setResultSize] = useState(0);
  const task = useTask();
  const { modelId, setModelId, model } = useModelSelection('video-bg');
  const dispose = useRef<VideoProbe | null>(null);

  useEffect(
    () => () => {
      if (dispose.current) releaseVideo(dispose.current);
    },
    [],
  );

  useEffect(
    () => () => {
      if (resultUrl) URL.revokeObjectURL(resultUrl);
    },
    [resultUrl],
  );

  // A rendered clip belongs to the matting settings that produced it.
  useEffect(() => {
    setResultUrl((old) => { if (old) URL.revokeObjectURL(old); return null; });
    setResultSize(0);
  }, [backdrop, customColor, feather, temporal, fps, model.id, probe]);

  const loadFile = async (file: File) => {
    try {
      const loaded = await loadVideo(file);
      if (loaded.duration > MAX_SECONDS) {
        releaseVideo(loaded);
        toast.error(`Clips up to ${MAX_SECONDS} seconds are supported.`);
        return;
      }
      const previous = dispose.current;
      dispose.current = loaded;
      setProbe(loaded);
      setFile(file);
      task.reset();
      setResultUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
      if (previous) releaseVideo(previous);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That video could not be opened.');
    }
  };

  const backgroundHex = backdrop === 'green' ? '#00b140' : backdrop === 'white' ? '#ffffff' : backdrop === 'black' ? '#000000' : customColor;

  const run = () => {
    if (!probe) return;
    void task.run(async (report, signal) => {
      const frames = Math.max(1, Math.round(probe.duration * fps));
      const pipeline = await createMattePipeline(model);
      const writer = await Mp4Writer.create({
        width: probe.width,
        height: probe.height,
        fps,
        bitrate: Math.round(probe.width * probe.height * fps * 0.08),
      });
      try {
        for (let index = 0; index < frames; index++) {
          if (signal.aborted) {
            writer.abort();
            throw new Error('Cancelled');
          }
          const time = index / fps;
          await seekTo(probe.element, time);
          const frame = drawVideoFrame(probe.element, probe.width, probe.height);
          const source = ctx2d(frame).getImageData(0, 0, frame.width, frame.height);
          const matte = await computeMatte(pipeline, source, { temporal, refine: true, threshold: 0.5 });
          const cutout = await compositeMatte(source, matte.mask, {
            background: 'transparent',
            feather,
          });
          const composed = makeCanvas(probe.width, probe.height);
          const context = ctx2d(composed, false);
          context.fillStyle = backgroundHex;
          context.fillRect(0, 0, composed.width, composed.height);
          context.drawImage(cutout, 0, 0);
          await writer.addCanvas(composed, time);
          report(Math.round(((index + 1) / frames) * 98), 'Matting', `Frame ${index + 1} of ${frames}`);
        }
        const blob = await writer.finish();
        setResultSize(blob.size);
        setResultUrl((old) => {
          if (old) URL.revokeObjectURL(old);
          return URL.createObjectURL(blob);
        });
      } catch (error) {
        writer.abort();
        throw error;
      }
    });
  };

  const download = async () => {
    if (!resultUrl || !file) return;
    const name = formatVideoName(file.name, 'bg-removed');
    try {
      const response = await fetch(resultUrl);
      if (!response.ok) throw new Error('The clip is no longer available.');
      const blob = await response.blob();
      const saved = await saveBlob(blob, name, [{ name: 'MP4 video', extensions: ['mp4'] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The video could not be saved.');
    }
  };

  const modelReady = isModelReady(model);
  const frames = probe ? Math.round(probe.duration * fps) : 0;

  return (
    <div className="fade-in">
      <PageHead
        icon="layers"
        title="Video BG Remover"
        actions={probe && <Badge tone="plain">{formatDuration(probe.duration)} · {probe.width}×{probe.height}</Badge>}
      />
      <div className="split">
        <div className="stack">
          {!probe ? (
            <Card>
              <Dropzone accept=".mp4,.webm,.mov,.m4v" title="Drop footage" icon="layers" onFiles={(files) => void loadFile(files[0])} />
            </Card>
          ) : (
            <Card flush>
              <CardHead
                title={file?.name ?? 'Clip'}
                icon="film"
                actions={<Button size="sm" variant="quiet" icon="x" disabled={task.state.busy} onClick={() => {
                    task.cancel();
                    releaseVideo(probe);
                    dispose.current = null;
                    setProbe(null);
                    setFile(null);
                    setResultUrl((old) => { if (old) URL.revokeObjectURL(old); return null; });
                    task.reset();
                  }}>Remove</Button>}
              />
              <div className="card-body">
                <PreviewPane busy={task.state.busy} scanLabel="Tracking the subject" minHeight={280}>
                  <video src={resultUrl ?? probe.url} controls muted className="preview-media" style={{ maxHeight: 420 }} />
                </PreviewPane>
                <div className="row-between wrap" style={{ gap: 8, marginTop: 12 }}>
                  <Button icon="download" variant="primary" disabled={!resultUrl} onClick={download}>Save MP4</Button>
                  <span className="tiny muted">{resultUrl ? `${formatBytes(resultSize)} · ${frames} frames` : 'Source clip'}</span>
                </div>
              </div>
            </Card>
          )}

          <Card flush>
            <CardHead title="Backdrop" icon="sliders" />
            <div className="card-body col" style={{ gap: 14 }}>
              <div className="grid grid-2">
                <Field label="Backdrop">
                  <Select
                    value={backdrop}
                    onChange={(value) => setBackdrop(value as Backdrop)}
                    options={[
                      { value: 'green', label: 'Chroma green' },
                      { value: 'white', label: 'White' },
                      { value: 'black', label: 'Black' },
                      { value: 'custom', label: 'Custom colour' },
                    ]}
                  />
                </Field>
                {backdrop === 'custom' && (
                  <Field label="Colour">
                    <div className="row" style={{ gap: 6 }}>
                      <input type="color" value={customColor} onChange={(e) => setCustomColor(e.target.value)} style={{ width: 40, height: 34, border: '1px solid var(--line-strong)', borderRadius: 3, background: 'var(--surface)', padding: 2 }} aria-label="Backdrop colour" />
                      <TextInput value={customColor} onChange={(e) => setCustomColor(e.target.value)} />
                    </div>
                  </Field>
                )}
                <Field label="Frame rate" hint={fpsChoice === 'auto' ? `Source · ${fps} fps` : undefined}>
                  <Select
                    value={String(fpsChoice)}
                    onChange={(value) => setFpsChoice(value === 'auto' ? 'auto' : Number(value))}
                    options={[
                      { value: 'auto', label: 'Auto' },
                      { value: '24', label: '24 fps' },
                      { value: '30', label: '30 fps' },
                      { value: '60', label: '60 fps' },
                    ]}
                  />
                </Field>
              </div>
              <div className="grid grid-2">
                <Range label="Edge feather" min={0} max={3} step={0.1} value={feather} format={(v) => `${v.toFixed(1)} px`} onChange={setFeather} />
                <Range label="Temporal smoothing" min={0} max={0.8} step={0.05} value={temporal} format={(v) => v.toFixed(2)} onChange={setTemporal} />
              </div>
              {probe && <span className="tiny muted">{frames} frames · output {probe.width}×{probe.height}</span>}
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Model" icon="cpu" actions={<Badge tone={modelReady ? 'ok' : 'plain'}>{modelReady ? 'Ready' : 'Setup'}</Badge>} />
            <div className="card-body">
              <ModelPicker category="video-bg" value={modelId} onChange={setModelId} showAll />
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
                label="Remove video background"
                icon="layers"
                disabled={!probe || !modelReady}
              />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
