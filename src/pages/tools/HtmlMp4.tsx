import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, CardHead, Field, PageHead, Segmented, Select } from '../../components/ui';
import { PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { HtmlSourceCard, useHtmlMeasurement } from './HtmlCommon';
import { HTML_SAMPLE, rasterizeHtmlFrame } from '../../engine/html';
import { Mp4Writer, webCodecsAvailable } from '../../engine/video';
import { canvasToBlob, slugName } from '../../engine/image';
import { formatBytes, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';

const FRAMES = [
  { id: 'auto', label: 'Auto' },
  { id: '16:9', label: '16:9', width: 16, height: 9 },
  { id: '9:16', label: '9:16', width: 9, height: 16 },
  { id: '1:1', label: '1:1', width: 1, height: 1 },
  { id: '4:5', label: '4:5', width: 4, height: 5 },
  { id: '4:3', label: '4:3', width: 4, height: 3 },
  { id: '21:9', label: '21:9', width: 21, height: 9 },
];

const RESOLUTIONS = [
  { value: '1920', label: 'FHD', icon: 'monitor' as const },
  { value: '2560', label: '2K', icon: 'monitor' as const },
  { value: '3840', label: '4K', icon: 'monitor' as const },
  { value: '7680', label: '8K', icon: 'monitor' as const },
];

export default function HtmlMp4Page() {
  const [html, setHtml] = useState(HTML_SAMPLE);
  const [duration, setDuration] = useState(10);
  const [fpsChoice, setFpsChoice] = useState<'auto' | number>('auto');
  const fps = fpsChoice === 'auto' ? 30 : fpsChoice;
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);
  const [longEdge, setLongEdge] = useState(() => Math.min(3840, limits.video));
  const [frame, setFrame] = useState('auto');
  const [result, setResult] = useState<{ url: string; size: number; width: number; height: number } | null>(null);
  const task = useTask();
  const { measurement, measuring, error: measureError } = useHtmlMeasurement(html);

  useEffect(() => {
    if (longEdge > limits.video) setLongEdge(limits.video);
  }, [longEdge, limits.video]);

  useEffect(() => {
    setResult((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return null;
    });
  }, [html, duration, fps, longEdge, frame]);

  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  const frames = useMemo(() => Math.round(duration * fps), [duration, fps]);
  const frameEntry = FRAMES.find((entry) => entry.id === frame);
  const output = useMemo(() => {
    if (!measurement) return null;
    const ratio = frameEntry?.width && frameEntry?.height
      ? frameEntry.width / frameEntry.height
      : measurement.cssWidth / measurement.cssHeight;
    const width = Math.max(1, Math.round(ratio < 1 ? longEdge * ratio : longEdge));
    const height = Math.max(1, Math.round(ratio < 1 ? longEdge : longEdge / ratio));
    return { width, height };
  }, [measurement, longEdge, frameEntry]);

  const run = () => {
    if (!measurement) return;
    void task.run(async (report, signal) => {
      const writer = await Mp4Writer.create({
        width: output?.width ?? 1920,
        height: output?.height ?? 1080,
        fps,
        bitrate: Math.round((output?.width ?? 1920) * (output?.height ?? 1080) * fps * 0.1),
      });
      try {
        for (let index = 0; index < frames; index++) {
          if (signal.aborted) {
            writer.abort();
            throw new Error('Cancelled');
          }
          const canvas = await rasterizeHtmlFrame(html, {
            longEdge,
            cssWidth: measurement.cssWidth,
            cssHeight: measurement.cssHeight,
            offsetX: measurement.offsetX,
            offsetY: measurement.offsetY,
            layoutWidth: measurement.layoutWidth,
            layoutHeight: measurement.layoutHeight,
            background: measurement.background,
            ...(frameEntry?.width && frameEntry?.height ? { frameWidth: frameEntry.width, frameHeight: frameEntry.height } : {}),
            frameTime: index / fps,
          });
          await writer.addCanvas(canvas, index / fps);
          report(Math.round(((index + 1) / frames) * 97), 'Capturing', `Frame ${index + 1} of ${frames}`);
        }
        const blob = await writer.finish();
        if (signal.aborted) return;
        setResult((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return {
            url: URL.createObjectURL(blob),
            size: blob.size,
            width: output?.width ?? 1920,
            height: output?.height ?? 1080,
          };
        });
      } catch (error) {
        writer.abort();
        throw error;
      }
    });
  };

  const download = async () => {
    if (!result) return;
    const name = slugName(measurement?.title || 'html-motion', 'render', 'mp4');
    try {
      const response = await fetch(result.url);
      if (!response.ok) throw new Error('The clip is no longer available.');
      const blob = await response.blob();
      const saved = await saveBlob(blob, name, [{ name: 'MP4 video', extensions: ['mp4'] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The video could not be saved.');
    }
  };

  const downloadPoster = async () => {
    if (!measurement) return;
    try {
      const canvas = await rasterizeHtmlFrame(html, {
        longEdge,
        cssWidth: measurement.cssWidth,
        cssHeight: measurement.cssHeight,
        offsetX: measurement.offsetX,
        offsetY: measurement.offsetY,
        layoutWidth: measurement.layoutWidth,
        layoutHeight: measurement.layoutHeight,
        background: measurement.background,
        ...(frameEntry?.width && frameEntry?.height ? { frameWidth: frameEntry.width, frameHeight: frameEntry.height } : {}),
        frameTime: 0,
      });
      const blob = await canvasToBlob(canvas, 'image/png');
      const name = slugName(measurement.title || 'html-poster', 'poster', 'png');
      const saved = await saveBlob(blob, name);
      if (!saved.canceled) toast.ok('Poster saved');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The poster could not be rendered.');
    }
  };

  return (
    <div className="fade-in">
      <PageHead
        icon="film"
        title="HTML to MP4"
      />

      <div className="split">
        <div className="stack">
          <HtmlSourceCard html={html} onChange={setHtml} measurement={measurement} measuring={measuring} error={measureError} />
          <Card flush>
            <CardHead
              title="Result"
              icon="film"
              actions={
                <div className="row" style={{ gap: 6 }}>
                  {result && <Badge tone="plain">{formatBytes(result.size)}</Badge>}
                  <Button size="sm" variant="quiet" icon="download" disabled={!result} onClick={download}>
                    Save MP4
                  </Button>
                  <Button size="sm" variant="quiet" icon="image" disabled={!measurement} onClick={downloadPoster}>
                    Poster
                  </Button>
                </div>
              }
            />
            <div className="card-body">
              <PreviewPane flush minHeight={300}>
                {result ? (
                  <video src={result.url} controls className="preview-media" style={{ maxHeight: 440 }} />
                ) : (
                  <div className="col" style={{ alignItems: 'center', gap: 6 }}>
                    <Badge tone="plain">{frames} frames</Badge>
                  </div>
                )}
              </PreviewPane>
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Timeline" icon="sliders" />
            <div className="card-body col" style={{ gap: 12 }}>
              <div className="grid grid-2">
                <Field label="Duration">
                  <Select
                    value={String(duration)}
                    onChange={(value) => setDuration(Number(value))}
                    options={[5, 10, 15, 20, 30, 60].map((value) => ({ value: String(value), label: `${value} s` }))}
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
              <Field label="Resolution">
                <Segmented
                  value={String(longEdge)}
                  onChange={(value) => setLongEdge(Number(value))}
                  options={RESOLUTIONS.map((entry) => ({
                    ...entry,
                    disabled: Number(entry.value) > limits.video,
                    icon: Number(entry.value) > limits.video ? 'lock' : 'monitor',
                  }))}
                  block
                />
              </Field>
              <Field label="Frame">
                <Select value={frame} onChange={setFrame} options={FRAMES.map((entry) => ({ value: entry.id, label: entry.label }))} />
              </Field>
              <RunPanel
                tool="html-mp4"
                busy={task.state.busy}
                progress={task.state.progress}
                stage={task.state.stage}
                detail={task.state.detail}
                error={task.state.error}
                warnings={task.state.warnings}
                onRun={run}
                onCancel={task.cancel}
                label="Render MP4"
                icon="film"
                disabled={!measurement || !webCodecsAvailable() || measuring}
              />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
