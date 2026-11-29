import { useMemo, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Field, Notice, PageHead, Range, Select, TextInput } from '../../components/ui';
import { PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { HtmlSourceCard, useHtmlMeasurement } from './HtmlCommon';
import { HTML_SAMPLE, rasterizeHtml } from '../../engine/html';
import { canvasToBlob, slugName } from '../../engine/image';
import { saveBlob } from '../../lib/platform';
import { useSettings } from '../../state/settings';
import { toast } from '../../state/ui';

const PRESETS = [
  { value: '2048', label: '2K · 2048 px' },
  { value: '2560', label: '2.5K · 2560 px' },
  { value: '3840', label: '4K · 3840 px' },
  { value: '6144', label: '6K · 6144 px' },
  { value: '7680', label: '8K · 7680 px' },
  { value: '12288', label: '12K · 12288 px' },
  { value: '15360', label: '16K · 15360 px' },
];

export default function HtmlImagePage({ format }: { format: 'png' | 'jpg' }) {
  const [html, setHtml] = useState(HTML_SAMPLE);
  const [longEdge, setLongEdge] = useState(3840);
  const [background, setBackground] = useState<'transparent' | 'white' | 'custom'>('white');
  const [customColor, setCustomColor] = useState('#f4f3ef');
  const [quality, setQuality] = useState(useSettings.getState().jpegQuality);
  const [result, setResult] = useState<{ url: string; width: number; height: number; size: number } | null>(null);
  const task = useTask();
  const { measurement, measuring } = useHtmlMeasurement(html);

  const bg = background === 'custom' ? customColor : background;
  const output = useMemo(() => {
    if (!measurement) return null;
    const scale = longEdge / Math.max(measurement.cssWidth, measurement.cssHeight);
    return {
      width: Math.round(measurement.cssWidth * scale),
      height: Math.round(measurement.cssHeight * scale),
      scale,
    };
  }, [measurement, longEdge]);

  const run = () => {
    void task.run(async (report, signal) => {
      const raster = await rasterizeHtml(html, {
        longEdge,
        background: format === 'jpg' && background === 'transparent' ? '#ffffff' : bg,
        signal,
        onProgress: (percent, detail) => report(percent, 'Rendering', detail),
      });
      for (const warning of raster.warnings) task.warn(warning);
      const type = format === 'jpg' ? 'image/jpeg' : 'image/png';
      const blob = await canvasToBlob(raster.canvas, type, quality / 100);
      setResult((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { url: URL.createObjectURL(blob), width: raster.width, height: raster.height, size: blob.size };
      });
    });
  };

  const download = async () => {
    if (!result) return;
    const response = await fetch(result.url);
    const blob = await response.blob();
    const name = slugName(measurement?.title || 'html-render', `${format}-${longEdge}`, format);
    const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [format] }]);
    if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
  };

  const isJpg = format === 'jpg';

  return (
    <div className="fade-in">
      <PageHead
        icon={isJpg ? 'image' : 'code'}
        title={isJpg ? 'HTML to JPG' : 'HTML to PNG'}
        sub={`Render markup to a ${isJpg ? 'compressed photo' : 'lossless image'} at up to 16K, with the aspect ratio detected for you.`}
        actions={
          <Badge tone="plain" icon="frame">
            {measurement ? measurement.aspectLabel : '—'}
          </Badge>
        }
      />

      <div className="split">
        <div className="stack">
          <HtmlSourceCard html={html} onChange={setHtml} measurement={measurement} measuring={measuring} />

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
              <PreviewPane checker={!isJpg && background === 'transparent'} minHeight={300} caption={result ? `${(result.size / 1024).toFixed(0)} KB` : undefined}>
                {result ? (
                  <img src={result.url} alt="Rendered HTML" className="preview-media" style={{ maxHeight: 460 }} />
                ) : (
                  <div className="col" style={{ alignItems: 'center', gap: 8 }}>
                    <Icon name="frame" size={22} style={{ color: 'var(--muted)' }} />
                    <span className="small muted">Render to see the result here.</span>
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
              <Field label="Long edge" hint={output ? `${output.width}×${output.height} px` : undefined}>
                <Select value={String(longEdge)} onChange={(value) => setLongEdge(Number(value))} options={PRESETS} />
              </Field>
              <Field label="Background">
                <Select
                  value={background}
                  onChange={(value) => setBackground(value as 'transparent' | 'white' | 'custom')}
                  options={[
                    { value: 'white', label: 'White' },
                    ...(isJpg ? [] : [{ value: 'transparent', label: 'Transparent' }]),
                    { value: 'custom', label: 'Custom colour' },
                  ]}
                />
              </Field>
              {background === 'custom' && (
                <Field label="Colour">
                  <div className="row" style={{ gap: 6 }}>
                    <input
                      type="color"
                      value={customColor}
                      onChange={(event) => setCustomColor(event.target.value)}
                      style={{ width: 40, height: 34, border: '1px solid var(--line-strong)', borderRadius: 3, background: 'var(--surface)', padding: 2 }}
                      aria-label="Background colour"
                    />
                    <TextInput value={customColor} onChange={(event) => setCustomColor(event.target.value)} />
                  </div>
                </Field>
              )}
              {isJpg && (
                <Range label="JPEG quality" min={70} max={100} value={quality} format={(value) => `${value}%`} onChange={setQuality} />
              )}
              <RunPanel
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
                disabled={!html.trim() || measuring}
                hint={measuring ? 'Waiting for the document to settle…' : 'Rendering happens locally in Chromium.'}
              />
            </div>
          </Card>

          <Notice icon="info">
            External stylesheets and images are inlined before rendering. Anything the browser cannot fetch is skipped and reported above.
          </Notice>
        </div>
      </div>
    </div>
  );
}
