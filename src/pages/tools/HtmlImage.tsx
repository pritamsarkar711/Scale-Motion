import { useEffect, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Field, PageHead, Segmented, Select } from '../../components/ui';
import { PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { HtmlSourceCard, useHtmlMeasurement } from './HtmlCommon';
import { HTML_SAMPLE, rasterizeHtml } from '../../engine/html';
import { canvasToBlob, slugName } from '../../engine/image';
import { saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';

const PRESETS = [
  { value: '0', label: 'Original', icon: 'image' as const },
  { value: '2048', label: '2K', icon: 'monitor' as const },
  { value: '3840', label: '4K', icon: 'monitor' as const },
  { value: '7680', label: '8K', icon: 'monitor' as const },
  { value: '15360', label: '16K', icon: 'monitor' as const },
];

const FRAMES = [
  { id: 'auto', label: 'Auto' },
  { id: '16:9', label: '16:9', width: 16, height: 9 },
  { id: '9:16', label: '9:16', width: 9, height: 16 },
  { id: '1:1', label: '1:1', width: 1, height: 1 },
  { id: '4:5', label: '4:5', width: 4, height: 5 },
  { id: '4:3', label: '4:3', width: 4, height: 3 },
  { id: '3:2', label: '3:2', width: 3, height: 2 },
  { id: '21:9', label: '21:9', width: 21, height: 9 },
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

export default function HtmlImagePage({ format }: { format: 'png' | 'jpg' }) {
  const [html, setHtml] = useState(HTML_SAMPLE);
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);
  const [longEdge, setLongEdge] = useState(() => Math.min(3840, limits.html));
  const [frame, setFrame] = useState('auto');
  const [quality, setQuality] = useState<'maximum' | 'normal' | 'compact'>('maximum');
  const [result, setResult] = useState<{ url: string; width: number; height: number; size: number } | null>(null);
  const task = useTask();
  const { measurement, measuring, error: measureError } = useHtmlMeasurement(html);

  useEffect(() => {
    if (longEdge > limits.html) setLongEdge(limits.html);
  }, [longEdge, limits.html]);

  useEffect(() => {
    setResult((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return null;
    });
  }, [html, longEdge, frame, quality, format]);

  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  const frameEntry = FRAMES.find((entry) => entry.id === frame);

  const run = () => {
    void task.run(async (report, signal) => {
      report(1, 'Preparing', 'Reading the document');
      const raster = await rasterizeHtml(html, {
        longEdge: longEdge || Math.max(measurement?.cssWidth ?? 1440, measurement?.cssHeight ?? 900),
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
      if (format === 'png' && quality !== 'maximum') {
        report(96, 'Optimising', quality === 'compact' ? 'Compact palette' : 'Normal palette');
        quantize(raster.canvas, quality === 'compact' ? 16 : 32);
      }
      const type = format === 'jpg' ? 'image/jpeg' : 'image/png';
      const jpegQuality = quality === 'maximum' ? 1 : quality === 'normal' ? 0.84 : 0.72;
      const blob = await canvasToBlob(raster.canvas, type, jpegQuality);
      if (signal.aborted) return;
      setResult((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { url: URL.createObjectURL(blob), width: raster.width, height: raster.height, size: blob.size };
      });
    });
  };

  const download = async () => {
    if (!result) return;
    const name = slugName(measurement?.title || 'html-render', `${format}-${longEdge || 'original'}`, format);
    try {
      const response = await fetch(result.url);
      if (!response.ok) throw new Error('The render is no longer available.');
      const blob = await response.blob();
      const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [format] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
    }
  };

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

  return (
    <div className="fade-in">
      <PageHead icon={isJpg ? 'image' : 'code'} title={isJpg ? 'HTML to JPG' : 'HTML to PNG'} />

      <div className="split">
        <div className="stack">
          <HtmlSourceCard html={html} onChange={setHtml} measurement={measurement} measuring={measuring} error={measureError} />

          <Card flush>
            <CardHead
              title="Result"
              icon="image"
              actions={
                <div className="row" style={{ gap: 6 }}>
                  {result && <Badge tone="plain">{result.width}×{result.height}</Badge>}
                  <Button size="sm" variant="quiet" icon="download" disabled={!result} onClick={download}>
                    Save
                  </Button>
                </div>
              }
            />
            <div className="card-body">
              <PreviewPane flush minHeight={300}>
                {result ? (
                  <img src={result.url} alt="Rendered HTML" className="preview-media" style={{ maxHeight: 460 }} />
                ) : (
                  <div className="col" style={{ alignItems: 'center', gap: 8 }}>
                    <Icon name="frame" size={22} style={{ color: 'var(--muted)' }} />
                  </div>
                )}
              </PreviewPane>
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Output" icon="sliders" />
            <div className="card-body col" style={{ gap: 12 }}>
              <Field label="Resolution">
                <Segmented
                  value={String(longEdge)}
                  onChange={(value) => setLongEdge(Number(value))}
                  options={PRESETS.map((entry) => ({
                    ...entry,
                    disabled: Number(entry.value) > limits.html,
                    icon: Number(entry.value) > limits.html ? 'lock' : 'monitor',
                  }))}
                  block
                />
              </Field>
              <Field label="Frame">
                <Select
                  value={frame}
                  onChange={setFrame}
                  options={FRAMES.map((entry) => ({ value: entry.id, label: entry.label }))}
                />
              </Field>
              <Field label="Quality">
                <Select value={quality} onChange={(value) => setQuality(value as 'maximum' | 'normal' | 'compact')} options={qualityOptions} />
              </Field>
              <RunPanel
                tool={format === 'png' ? 'html-png' : 'html-jpg'}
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
      </div>
    </div>
  );
}
