import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Dropzone, Field, Notice, PageHead, Select } from '../../components/ui';
import { ModelPicker, RunPanel, useModelSelection, useTask } from '../../components/toolkit';
import { Mp4Writer, drawVideoFrame, formatVideoName, loadVideo, releaseVideo, seekTo, type VideoProbe } from '../../engine/video';
import { upscaleCanvas } from '../../engine/upscale';
import { formatBytes, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { isModelReady } from '../../engine/vault';
import { formatDuration } from '../../lib/platform';

const MAX_SECONDS = 180;

export default function UpscaleVideoPage() {
  const [probe, setProbe] = useState<VideoProbe | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [longEdge, setLongEdge] = useState(1920);
  const [fps, setFps] = useState(30);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [resultSize, setResultSize] = useState(0);
  const [frameCount, setFrameCount] = useState(0);
  const task = useTask();
  const { modelId, setModelId, model } = useModelSelection('video-upscale');
  const dispose = useRef<VideoProbe | null>(null);

  useEffect(
    () => () => {
      if (dispose.current) releaseVideo(dispose.current);
    },
    [],
  );

  useEffect(() => {
    if (!probe) return;
    const ratio = probe.width / probe.height;
    setLongEdge(ratio >= 1 ? Math.min(3840, probe.width * 2) : Math.min(3840, probe.height * 2));
  }, [probe]);

  const loadFile = async (file: File) => {
    try {
      if (dispose.current) releaseVideo(dispose.current);
      setResultUrl(null);
      setFile(file);
      const loaded = await loadVideo(file);
      if (loaded.duration > MAX_SECONDS) {
        releaseVideo(loaded);
        toast.error(`Clips up to ${MAX_SECONDS} seconds are supported. Split longer footage first.`);
        return;
      }
      dispose.current = loaded;
      setProbe(loaded);
      task.reset();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That video could not be opened.');
    }
  };

  const target = probe
    ? (() => {
        const ratio = longEdge / Math.max(probe.width, probe.height);
        return {
          width: Math.max(2, Math.round((probe.width * ratio) / 2) * 2),
          height: Math.max(2, Math.round((probe.height * ratio) / 2) * 2),
        };
      })()
    : null;

  const run = () => {
    if (!probe || !target) return;
    void task.run(async (report, signal) => {
      const duration = probe.duration;
      const frames = Math.max(1, Math.round(duration * fps));
      setFrameCount(frames);
      const writer = await Mp4Writer.create({
        width: target.width,
        height: target.height,
        fps,
        bitrate: Math.round(target.width * target.height * fps * 0.1),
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
          const upscaled = await upscaleCanvas(frame, model, {
            target,
            sharpen: 0.18,
            onProgress: () => undefined,
          });
          await writer.addCanvas(upscaled, time);
          report(Math.round(((index + 1) / frames) * 98), 'Encoding', `Frame ${index + 1} of ${frames}`);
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
    const response = await fetch(resultUrl);
    const blob = await response.blob();
    const name = formatVideoName(file.name, `upscaled-${model.id}`);
    const saved = await saveBlob(blob, name, [{ name: 'MP4 video', extensions: ['mp4'] }]);
    if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
  };

  const modelReady = isModelReady(model);
  const blocks = probe && target ? Math.ceil((probe.duration * fps)) : 0;

  return (
    <div className="fade-in">
      <PageHead
        icon="film"
        title="Video Upscaler"
        sub="Frame-accurate upscaling with GPU models or the built-in resampler."
        actions={probe && <Badge tone="plain">{formatDuration(probe.duration)} · {probe.width}×{probe.height}</Badge>}
      />
      <div className="split">
        <div className="stack">
          {!probe ? (
            <Card>
              <Dropzone accept=".mp4,.webm,.mov,.m4v" title="Drop a video clip" hint="MP4 or WebM · up to 3 minutes · audio is not carried over" icon="film" onFiles={(files) => void loadFile(files[0])} />
              <Notice icon="info" style={{ marginTop: 12 } as never}>
                Video upscaling re-renders every frame. Short clips produce the best results; exports are silent.
              </Notice>
            </Card>
          ) : (
            <Card flush>
              <CardHead
                title={file?.name ?? 'Clip'}
                icon="film"
                actions={
                  <Button size="sm" variant="quiet" icon="x" onClick={() => { releaseVideo(probe); setProbe(null); setResultUrl(null); task.reset(); }}>
                    Remove
                  </Button>
                }
              />
              <div className="card-body">
                <div className="preview" style={{ minHeight: 260 }}>
                  {resultUrl ? (
                    <video src={resultUrl} controls className="preview-media" style={{ maxHeight: 420 }} />
                  ) : (
                    <video src={probe.url} controls muted className="preview-media" style={{ maxHeight: 420 }} />
                  )}
                </div>
                <div className="row-between wrap" style={{ gap: 8, marginTop: 12 }}>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <Button icon="download" variant="primary" disabled={!resultUrl} onClick={download}>
                      Save MP4
                    </Button>
                    <Badge tone="plain">{resultUrl ? 'Rendered' : 'Source'}</Badge>
                  </div>
                  <span className="tiny muted">
                    {resultUrl ? `${formatBytes(resultSize)} · ${frameCount} frames` : `${formatDuration(probe.duration)} · ${probe.width}×${probe.height}`}
                  </span>
                </div>
              </div>
            </Card>
          )}

          <Card flush>
            <CardHead title="Output" icon="frame" />
            <div className="card-body">
              <div className="grid grid-2">
                <Field label="Long edge">
                  <Select
                    value={String(longEdge)}
                    onChange={(value) => setLongEdge(Number(value))}
                    options={[
                      { value: '1280', label: '720p · 1280 px' },
                      { value: '1920', label: '1080p · 1920 px' },
                      { value: '2560', label: '1440p · 2560 px' },
                      { value: '3840', label: '4K · 3840 px' },
                    ]}
                  />
                </Field>
                <Field label="Frame rate">
                  <Select value={String(fps)} onChange={(value) => setFps(Number(value))} options={[{ value: '24', label: '24 fps' }, { value: '30', label: '30 fps' }, { value: '60', label: '60 fps' }]} />
                </Field>
              </div>
              {target && probe && (
                <div className="row-between" style={{ marginTop: 10 }}>
                  <span className="small muted">Output <strong style={{ color: 'var(--ink)' }}>{target.width}×{target.height}</strong></span>
                  <span className="tiny muted">{blocks} frames to render</span>
                </div>
              )}
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Model" icon="cpu" actions={<Badge tone={modelReady ? 'ok' : 'plain'}>{modelReady ? 'Ready' : 'Setup'}</Badge>} />
            <div className="card-body">
              <ModelPicker category="video-upscale" value={modelId} onChange={setModelId} showAll />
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
                label="Upscale video"
                icon="film"
                disabled={!probe || !modelReady}
                hint={!probe ? 'Add a clip to begin.' : !modelReady ? 'Install the selected engine or model first.' : 'Rendering is frame by frame — you can cancel at any time.'}
              />
            </div>
          </Card>
          <div className="notice">
            <Icon name="info" size={15} />
            <span className="small">GPU engine packs give the best quality and speed. Built-in Lanczos is the fastest option for clean footage.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
