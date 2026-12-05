import { useEffect, useMemo } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Field, PageHead, Segmented, Select } from '../../components/ui';
import { PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { OutputFolderField } from '../../components/OutputFolderField';
import { RenderHistory } from '../../components/RenderHistory';
import { FramePicker, HtmlSourceCard, frameOption, useHtmlMeasurement } from './HtmlCommon';
import { rasterizeHtml } from '../../engine/html';
import { canvasToBlob, slugName } from '../../engine/image';
import { currentOutputFolder } from '../../state/outputFolder';
import { autoSaveRender, saveRenderBlob, thumbnailFromCanvas, useRenderHistory } from '../../state/renderHistory';
import { artifactFromBlob, useHtmlSession, type ImagePrefs } from '../../state/renderSession';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';
import type { ToolId } from '../../lib/tools';
import type { PageChrome } from '../../components/ui';

const PRESETS = [
  { value: '0', label: 'Original', icon: 'image' as const },
  { value: '2048', label: '2K', icon: 'monitor' as const },
  { value: '3840', label: '4K', icon: 'monitor' as const },
  { value: '7680', label: '8K', icon: 'monitor' as const },
  { value: '15360', label: '16K', icon: 'monitor' as const },
];

function quantize(canvas: HTMLCanvasElement, levels: number): HTMLCanvasElement {
  if (!levels) return canvas;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const step = 255 / (levels - 1);
  for (let index = 0; index < data.data.length; index += 4) {
    data.data[index] = Math.round(data.data[index] / step) * step;
    data.data[index + 1] = Math.round(data.data[index + 1] / step) * step;
    data.data[index + 2] = Math.round(data.data[index + 2] / step) * step;
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

export default function HtmlImagePage({ format, chrome }: { format: 'png' | 'jpg'; chrome?: PageChrome }) {
  const tool: ToolId = format === 'png' ? 'html-png' : 'html-jpg';
  const html = useHtmlSession((s) => s.sources[tool as 'html-png' | 'html-jpg']);
  const setSource = useHtmlSession((s) => s.setSource);
  const prefs = useHtmlSession((s) => s.imagePrefs[format]);
  const setPrefs = useHtmlSession((s) => s.setImagePrefs);
  const result = useHtmlSession((s) => s.images[format]);
  const setImage = useHtmlSession((s) => s.setImage);

  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);
  const task = useTask(tool);
  const { measurement, measuring, error: measureError } = useHtmlMeasurement(html);

  useEffect(() => {
    if (prefs.longEdge > limits.html) setPrefs(format, { longEdge: limits.html });
  }, [prefs.longEdge, limits.html, format, setPrefs]);

  const frameEntry = useMemo(() => frameOption(prefs.frame), [prefs.frame]);
  const isJpg = format === 'jpg';
  const qualityOptions = isJpg
    ? [
        { value: 'maximum', label: 'Maximum' },
        { value: 'normal', label: 'High' },
        { value: 'compact', label: 'Normal' },
      ]
    : [
        { value: 'maximum', label: 'Maximum' },
        { value: 'normal', label: 'Normal' },
        { value: 'compact', label: 'Compact' },
      ];

  const run = () => {
    void task.run(async (report, signal) => {
      const requested = prefs.longEdge || Math.max(measurement?.cssWidth ?? 1440, measurement?.cssHeight ?? 900);
      const longEdge = Math.min(requested, limits.html);
      report(1, 'Preparing', 'Reading the document');
      const raster = await rasterizeHtml(html, {
        longEdge,
        background: measurement?.background,
        ...(frameEntry?.width && frameEntry?.height ? { frameWidth: frameEntry.width, frameHeight: frameEntry.height } : {}),
        signal,
        ...(measurement
          ? {
              cssWidth: measurement.cssWidth,
              cssHeight: measurement.cssHeight,
              offsetX: measurement.offsetX,
              offsetY: measurement.offsetY,
              layoutWidth: measurement.layoutWidth,
              layoutHeight: measurement.layoutHeight,
            }
          : {}),
        onProgress: (percent, detail) => report(percent, 'Rendering', detail),
      });
      if (signal.aborted) return;
      for (const warning of raster.warnings) task.warn(warning);
      if (format === 'png' && prefs.quality !== 'maximum') {
        if (raster.width * raster.height <= 40_000_000) {
          report(96, 'Optimising', prefs.quality === 'compact' ? 'Compact palette' : 'Normal palette');
          quantize(raster.canvas, prefs.quality === 'compact' ? 16 : 32);
        } else {
          task.warn('Palette reduction is skipped above 40 MP to keep memory stable.');
        }
      }
      const type = isJpg ? 'image/jpeg' : 'image/png';
      const jpegQuality = prefs.quality === 'maximum' ? 1 : prefs.quality === 'normal' ? 0.84 : 0.72;
      const blob = await canvasToBlob(raster.canvas, type, jpegQuality);
      if (signal.aborted) return;
      const name = slugName(measurement?.title || 'html-render', `${format}-${prefs.longEdge || 'original'}`, format);
      const artifact = artifactFromBlob(blob, {
        name,
        format,
        width: raster.width,
        height: raster.height,
        thumbnail: thumbnailFromCanvas(raster.canvas),
      });
      setImage(format, artifact);
      const historyId = useRenderHistory.getState().add(
        {
          format,
          name,
          size: blob.size,
          width: raster.width,
          height: raster.height,
          thumbnail: artifact.thumbnail,
          tool,
        },
        blob,
      );
      report(99, 'Saving', currentOutputFolder()?.name ?? 'Downloads');
      const savedTo = await autoSaveRender(blob, name);
      if (savedTo) {
        setImage(format, { ...artifact, savedTo });
        useRenderHistory.getState().markSaved(historyId, savedTo);
      }
    });
  };

  const download = async () => {
    if (!result) return;
    await saveRenderBlob(result.blob, result.name, format);
  };

  return (
    <div className="fade-in html-page">
      <PageHead
        icon={chrome?.icon ?? (isJpg ? 'image' : 'code')}
        title={chrome?.title ?? (isJpg ? 'HTML to JPG' : 'HTML to PNG')}
        actions={chrome?.switch}
      />

      <div className="tool-columns">
        <div className="stack">
        <HtmlSourceCard
          html={html}
          onChange={(value) => setSource(tool as 'html-png' | 'html-jpg', value)}
          measurement={measurement}
          measuring={measuring}
          error={measureError}
        />

        <Card flush>
          <CardHead title="Output" icon="sliders" />
          <div className="card-body col" style={{ gap: 14 }}>
            <div className="grid grid-2">
              <Field label="Frame">
                <FramePicker value={prefs.frame} onChange={(frame) => setPrefs(format, { frame })} tool={tool} />
              </Field>
              <Field label="Quality">
                <Select
                  value={prefs.quality}
                  onChange={(quality) => setPrefs(format, { quality: quality as ImagePrefs['quality'] })}
                  options={qualityOptions}
                />
              </Field>
            </div>
            <Field label="Resolution">
              <Segmented
                value={String(prefs.longEdge)}
                onChange={(value) => setPrefs(format, { longEdge: Number(value) })}
                options={PRESETS.map((entry) => ({
                  ...entry,
                  disabled: Number(entry.value) > limits.html,
                  icon: Number(entry.value) > limits.html ? 'lock' : entry.icon,
                }))}
                block
              />
            </Field>
            <OutputFolderField />
            <RunPanel
              tool={tool}
              busy={task.state.busy}
              progress={task.state.progress}
              stage={task.state.stage}
              detail={task.state.detail}
              error={task.state.error}
              warnings={task.state.warnings}
              onRun={run}
              onCancel={task.cancel}
              label={`Render ${format.toUpperCase()}`}
              icon="frame"
              disabled={!measurement || measuring}
            />
          </div>
        </Card>

        </div>

        <div className="stack">
        <Card flush>
          <CardHead
            title="Result"
            icon="image"
            actions={
              <div className="row" style={{ gap: 6 }}>
                {result && <Badge tone="plain">{result.width}×{result.height}</Badge>}
                <Button size="sm" variant="quiet" icon="download" disabled={!result} onClick={() => void download()}>
                  Save
                </Button>
              </div>
            }
          />
          <div className="card-body">
            <PreviewPane flush minHeight={300}>
              {result ? (
                <img src={result.url} alt="Rendered HTML" className="preview-media" style={{ maxHeight: 520 }} />
              ) : (
                <div className="col" style={{ alignItems: 'center', gap: 8 }}>
                  <Icon name="frame" size={22} style={{ color: 'var(--muted)' }} />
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
