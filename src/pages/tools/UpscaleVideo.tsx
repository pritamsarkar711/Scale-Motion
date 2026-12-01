import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, CardHead, Dropzone, Field, PageHead, Segmented, Select } from '../../components/ui';
import { ModelPicker, PreviewPane, RunPanel, useModelSelection, useTask } from '../../components/toolkit';
import { Mp4Writer, drawVideoFrame, formatVideoName, loadVideo, releaseVideo, seekTo, type VideoProbe } from '../../engine/video';
import { upscaleCanvas } from '../../engine/upscale';
import { saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';
import { isModelReady } from '../../engine/vault';
import { PerformanceControls } from '../../components/PerformanceControls';
import { useSettings } from '../../state/settings';
import { releaseCanvas } from '../../engine/performance';

const MAX_SECONDS = 180;

export default function UpscaleVideoPage() {
  const [probe, setProbe] = useState<VideoProbe | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);
  const [longEdge, setLongEdge] = useState(1920);

  useEffect(() => {
    if (longEdge > limits.video) setLongEdge(limits.video);
  }, [longEdge, limits.video]);
  const [fpsChoice, setFpsChoice] = useState<'auto' | number>('auto');
  const fps = fpsChoice === 'auto' ? (probe?.fps ?? 30) : fpsChoice;
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const task = useTask();
  const memoryMode = useSettings((s) => s.memoryMode);
  const acceleration = useSettings((s) => s.acceleration);
  const { modelId, setModelId, model } = useModelSelection('video-upscale');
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

  // A rendered clip belongs to the settings that produced it.
  useEffect(() => {
    setResultUrl((old) => { if (old) URL.revokeObjectURL(old); return null; });
  }, [longEdge, fps, model.id, probe]);

  useEffect(() => {
    if (!probe) return;
    const ratio = probe.width / probe.height;
    setLongEdge(ratio >= 1 ? Math.min(7680, probe.width * 2) : Math.min(7680, probe.height * 2));
  }, [probe]);

  const loadFile = async (file: File) => {
    try {
      const loaded = await loadVideo(file);
      if (loaded.duration > MAX_SECONDS) {
        releaseVideo(loaded);
        toast.error(`Clips up to ${MAX_SECONDS} seconds are supported. Split longer footage first.`);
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
            acceleration,
            memoryMode,
            onProgress: () => undefined,
          });
          await writer.addCanvas(upscaled, time);
          releaseCanvas(frame, upscaled);
          report(Math.round(((index + 1) / frames) * 98), 'Encoding', `Frame ${index + 1} of ${frames}`);
        }
        const blob = await writer.finish();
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
    const name = formatVideoName(file.name, `upscaled-${model.id}`);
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

  return (
    <div className="fade-in">
      <PageHead
        icon="film_frame"
        title="Video Upscaler"
      />
      <div className="split">
        <div className="stack">
          {!probe ? (
            <Card>
              <Dropzone accept=".mp4,.webm,.mov,.m4v" title="Drop Video Clip" icon="film_frame" onFiles={(files) => void loadFile(files[0])} />
            </Card>
          ) : (
            <Card flush>
              <CardHead
                title={file?.name ?? 'Clip'}
                icon="film_frame"
                actions={
                  <Button size="sm" variant="quiet" icon="x" disabled={task.state.busy} onClick={() => {
                    task.cancel();
                    releaseVideo(probe);
                    dispose.current = null;
                    setProbe(null);
                    setFile(null);
                    setResultUrl((old) => { if (old) URL.revokeObjectURL(old); return null; });
                    task.reset();
                  }}>
                    Remove
                  </Button>
                }
              />
              <div className="card-body">
                <PreviewPane busy={task.state.busy} scanLabel="Upscaling frames" minHeight={280}>
                  {resultUrl ? (
                    <video src={resultUrl} controls className="preview-media" style={{ maxHeight: 420 }} />
                  ) : (
                    <video src={probe.url} controls muted className="preview-media" style={{ maxHeight: 420 }} />
                  )}
                </PreviewPane>
                <div className="row-between wrap" style={{ gap: 8, marginTop: 12 }}>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <Button icon="download" variant="primary" disabled={!resultUrl} onClick={download}>
                      Save MP4
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          )}

          <Card flush>
            <CardHead title="Output" icon="frame" />
            <div className="card-body">
              <div className="grid grid-2">
                <Field label="Resolution">
                  <Segmented
                    value={String(longEdge)}
                    onChange={(value) => setLongEdge(Number(value))}
                    options={[2560, 3840, 7680].map((value) => ({
                      value: String(value),
                      label: value === 2560 ? '2K' : value === 3840 ? '4K' : '8K',
                      icon: value <= limits.video ? 'monitor' as const : 'lock' as const,
                      disabled: value > limits.video,
                    }))}
                    block
                  />
                </Field>
                <Field label="Frame rate">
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
            </div>
          </Card>
        </div>

        <div className="stack">
          <PerformanceControls compact />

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
                icon="film_frame"
                disabled={!probe || !modelReady}
              />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
