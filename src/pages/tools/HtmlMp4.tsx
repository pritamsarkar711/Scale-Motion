import { useEffect, useMemo } from 'react';
import { Badge, Button, Card, CardHead, Field, PageHead, Segmented, Select, type PageChrome } from '../../components/ui';
import { PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { OutputFolderField } from '../../components/OutputFolderField';
import { RenderHistory } from '../../components/RenderHistory';
import { FramePicker, HtmlSourceCard, frameOption, useHtmlMeasurement } from './HtmlCommon';
import { rasterizeHtmlFrame, releaseHtmlRasterCache } from '../../engine/html';
import { Mp4Writer, webCodecsAvailable } from '../../engine/video';
import { slugName } from '../../engine/image';
import { formatBytes } from '../../lib/platform';
import { autoSaveRender, saveRenderBlob, thumbnailFromCanvas, useRenderHistory } from '../../state/renderHistory';
import { artifactFromBlob, useHtmlSession } from '../../state/renderSession';
import { toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';

const RESOLUTIONS = [
  { value: '1280', label: 'HD', icon: 'monitor' as const },
  { value: '1920', label: 'FHD', icon: 'monitor' as const },
  { value: '2560', label: '2K', icon: 'monitor' as const },
  { value: '3840', label: '4K', icon: 'monitor' as const },
  { value: '7680', label: '8K', icon: 'monitor' as const },
];

const MAX_FRAMES = 1800;

export default function HtmlMp4Page({ chrome }: { chrome?: PageChrome } = {}) {
  const html = useHtmlSession((s) => s.sources['html-mp4']);
  const setSource = useHtmlSession((s) => s.setSource);
  const prefs = useHtmlSession((s) => s.videoPrefs);
  const setPrefs = useHtmlSession((s) => s.setVideoPrefs);
  const result = useHtmlSession((s) => s.video);
  const setVideo = useHtmlSession((s) => s.setVideo);
  const task = useTask('html-mp4');
  const { measurement, measuring, error: measureError } = useHtmlMeasurement(html);
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);

  useEffect(() => {
    if (prefs.longEdge > limits.video) setPrefs({ longEdge: limits.video >= 1280 ? 1280 : limits.video });
  }, [prefs.longEdge, limits.video, setPrefs]);

  const fps = prefs.fpsChoice === 'auto' ? 30 : prefs.fpsChoice;
  const frames = Math.max(1, Math.round(prefs.duration * fps));
  const tooLong = frames > MAX_FRAMES;
  const frameEntry = useMemo(() => frameOption(prefs.frame), [prefs.frame]);
  const output = useMemo(() => {
    if (!measurement) return null;
    const ratio = frameEntry?.width && frameEntry?.height
      ? frameEntry.width / frameEntry.height
      : measurement.cssWidth / measurement.cssHeight;
    const width = Math.max(1, Math.round(ratio < 1 ? prefs.longEdge * ratio : prefs.longEdge));
    const height = Math.max(1, Math.round(ratio < 1 ? prefs.longEdge : prefs.longEdge / ratio));
    return { width, height };
  }, [measurement, prefs.longEdge, frameEntry]);

  const run = () => {
    if (!measurement) return;
    if (tooLong) {
      toast.error('The clip is too long. Choose a shorter duration or a lower frame rate.');
      return;
    }
    void task.run(async (report, signal) => {
      const width = output?.width ?? 1920;
      const height = output?.height ?? 1080;
      const writer = await Mp4Writer.create({
        width,
        height,
        fps,
        bitrate: Math.round(width * height * fps * 0.1),
      });
      // H.264 needs even edges, so the encoded size can sit one pixel inside
      // what the ratio maths asked for. Everything below reports the writer.
      const encoded = { width: writer.width, height: writer.height };
      if (!measurement.animated) {
        task.warn('The page has no animation, so the clip will look still.');
      }
      let thumbnail: string | undefined;
      try {
        for (let index = 0; index < frames; index++) {
          if (signal.aborted) {
            writer.abort();
            throw new Error('Cancelled');
          }
          const canvas = await rasterizeHtmlFrame(html, {
            longEdge: prefs.longEdge,
            cssWidth: measurement.cssWidth,
            cssHeight: measurement.cssHeight,
            offsetX: measurement.offsetX,
            offsetY: measurement.offsetY,
            layoutWidth: measurement.layoutWidth,
            layoutHeight: measurement.layoutHeight,
            background: measurement.background,
            ...(frameEntry?.width && frameEntry?.height ? { frameWidth: frameEntry.width, frameHeight: frameEntry.height } : {}),
            frameTime: index / fps,
            signal,
          });
          if (!thumbnail) thumbnail = thumbnailFromCanvas(canvas);
          await writer.addCanvas(canvas, index / fps);
          report(Math.round(((index + 1) / frames) * 97), 'Rendering');
          // Yield after every frame so navigation, the background-task pills and
          // the rest of the UI stay responsive during a long encode.
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        const blob = await writer.finish();
        if (signal.aborted) return;
        const name = slugName(measurement.title || 'html-motion', `${prefs.duration}s-${fps}fps`, 'mp4');
        const artifact = artifactFromBlob(blob, {
          name,
          format: 'mp4',
          width: encoded.width,
          height: encoded.height,
          thumbnail,
        });
        setVideo(artifact);
        const historyId = useRenderHistory.getState().add(
          { format: 'mp4', name, size: blob.size, width: encoded.width, height: encoded.height, thumbnail, tool: 'html-mp4' },
          blob,
        );
        report(99, 'Saving');
        const savedTo = await autoSaveRender(blob, name);
        if (savedTo) {
          setVideo({ ...artifact, savedTo });
          useRenderHistory.getState().markSaved(historyId, savedTo);
        }
        releaseHtmlRasterCache();
      } catch (error) {
        writer.abort();
        releaseHtmlRasterCache();
        throw error;
      }
    });
  };

  const download = async () => {
    if (!result) return;
    await saveRenderBlob(result.blob, result.name, 'mp4');
  };

  const clear = () => {
    task.cancel();
    task.reset();
    setSource('html-mp4', '');
    setVideo(null);
  };

  const downloadPoster = async () => {
    if (!measurement) return;
    if (!result?.thumbnail) {
      toast.error('Render the clip first to capture a poster.');
      return;
    }
    try {
      const response = await fetch(result.thumbnail);
      const blob = await response.blob();
      const name = slugName(measurement.title || 'html-poster', 'poster', 'jpg');
      await saveRenderBlob(blob, name, 'jpg');
    } catch {
      toast.error('The poster could not be saved.');
    }
  };

  return (
    <div className="fade-in html-page">
      <PageHead
        icon={chrome?.icon ?? 'film_frame'}
        title={chrome?.title ?? 'HTML to MP4'}
        actions={chrome?.switch}
      />

      <div className="tool-columns">
        <div className="stack">
        <HtmlSourceCard
          html={html}
          onChange={(value) => setSource('html-mp4', value)}
          measurement={measurement}
          measuring={measuring}
          error={measureError}
          onClear={html.trim() || result ? clear : undefined}
        />

        <Card flush>
          <CardHead title="Output" icon="sliders" />
          <div className="card-body col" style={{ gap: 14 }}>
            <div className="grid grid-2">
              <Field label="Frame">
                <FramePicker value={prefs.frame} onChange={(frame) => setPrefs({ frame })} tool="html-mp4" />
              </Field>
              <Field label="Duration">
                <Select
                  value={String(prefs.duration)}
                  onChange={(value) => setPrefs({ duration: Number(value) })}
                  options={[3, 5, 10, 15, 20, 30, 60].map((value) => ({ value: String(value), label: `${value} s` }))}
                />
              </Field>
            </div>
            <div className="grid grid-2">
              <Field label="Frame rate">
                <Select
                  value={String(prefs.fpsChoice)}
                  onChange={(value) => setPrefs({ fpsChoice: value === 'auto' ? 'auto' : Number(value) })}
                  options={[
                    { value: 'auto', label: 'Auto' },
                    { value: '24', label: '24 fps' },
                    { value: '30', label: '30 fps' },
                    { value: '60', label: '60 fps' },
                  ]}
                />
              </Field>
              <Field label="Frames">
                <span className={tooLong ? 'small' : 'small muted'} style={tooLong ? { color: 'var(--warn)' } : undefined}>
                  {frames} of {MAX_FRAMES}
                </span>
              </Field>
            </div>
            <Field label="Resolution">
              <Segmented
                value={String(prefs.longEdge)}
                onChange={(value) => setPrefs({ longEdge: Number(value) })}
                options={RESOLUTIONS.map((entry) => ({
                  ...entry,
                  disabled: Number(entry.value) > limits.video,
                  icon: Number(entry.value) > limits.video ? 'lock' : entry.icon,
                }))}
                block
              />
            </Field>
            <OutputFolderField />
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
              icon="film_frame"
              disabled={!measurement || !webCodecsAvailable() || measuring || tooLong}
              hint={!webCodecsAvailable() ? 'MP4 rendering needs Chrome or Edge.' : tooLong ? 'Shorten the clip or lower the frame rate.' : undefined}
            />
          </div>
        </Card>

        </div>

        <div className="stack">
        <Card flush>
          <CardHead
            title="Result"
            icon="film"
            actions={
              <div className="row" style={{ gap: 6 }}>
                {result && <Badge tone="plain">{formatBytes(result.size)} · {prefs.duration} s</Badge>}
                <Button size="sm" variant="quiet" icon="download" disabled={!result} onClick={() => void download()}>
                  Save MP4
                </Button>
                <Button size="sm" variant="quiet" icon="image" disabled={!result} onClick={() => void downloadPoster()}>
                  Poster
                </Button>
              </div>
            }
          />
          <div className="card-body">
            <PreviewPane flush minHeight={320}>
              {result ? (
                <video src={result.url} controls className="preview-media" style={{ maxHeight: 520 }} />
              ) : (
                <div className="col" style={{ alignItems: 'center', gap: 6 }}>
                  <Badge tone="plain">{frames} frames</Badge>
                </div>
              )}
            </PreviewPane>
          </div>
        </Card>

        <RenderHistory />
        </div>
      </div>
    </div>
  );
}
