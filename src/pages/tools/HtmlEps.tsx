import { useEffect, useMemo, useState } from 'react';
import { Button, Card, CardHead, Field, PageHead, Range, Select, Switch } from '../../components/ui';
import { PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { HtmlSourceCard, useHtmlMeasurement } from './HtmlCommon';
import { HTML_SAMPLE, rasterizeHtml } from '../../engine/html';
import { vectorizeCanvas } from '../../engine/vectorize';
import { toEps, toSvg, type VectorDoc } from '../../engine/vector';
import { makeVectorPreview } from '../../engine/vectorPreview';
import { slugName } from '../../engine/image';
import { saveBlob } from '../../lib/platform';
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

export function HtmlVectorPage({ format = 'eps' }: { format?: 'eps' | 'svg' }) {
  const [html, setHtml] = useState(HTML_SAMPLE);
  const [colors, setColors] = useState(10);
  const [detail, setDetail] = useState(1.2);
  const [curves, setCurves] = useState(true);
  const [traceEdge, setTraceEdge] = useState(1400);
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);
  const [outputWidth, setOutputWidth] = useState(() => (plan === 'pro' ? 3000 : 2000));
  const [frame, setFrame] = useState('auto');
  const [doc, setDoc] = useState<VectorDoc | null>(null);
  const task = useTask();
  const { measurement, measuring, error: measureError } = useHtmlMeasurement(html);

  const frameEntry = FRAMES.find((entry) => entry.id === frame);

  useEffect(() => setDoc(null), [html, colors, detail, curves, traceEdge, outputWidth, frame]);

  useEffect(() => {
    if (outputWidth > limits.html) setOutputWidth(limits.html >= 3000 ? 3000 : 2000);
  }, [outputWidth, limits.html]);

  const svg = useMemo(() => (doc ? toSvg(doc) : null), [doc]);
  const placeholderSvg = useMemo(() => toSvg(makeVectorPreview(1200, Math.floor(Math.random() * 1e9))), []);

  const run = () => {
    void task.run(async (report, signal) => {
      const raster = await rasterizeHtml(html, {
        longEdge: traceEdge,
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
        onProgress: (percent, label) => report(Math.round(percent * 0.5), 'Rasterising', label),
      });
      const traced = await vectorizeCanvas(raster.canvas, {
        colors,
        maxEdge: traceEdge,
        detail,
        curves,
        outputWidth,
        signal,
        onProgress: (percent) => report(50 + Math.round(percent * 0.5), 'Tracing', `${percent}% contoured`),
      });
      if (signal.aborted) throw new Error('Cancelled');
      traced.title = measurement?.title || 'HTML vector trace';
      traced.metadata = { source: 'html', traced: new Date().toISOString() };
      setDoc(traced);
    });
  };

  const save = async (kind: 'eps' | 'svg') => {
    if (!doc) return;
    const base = slugName(doc.title || 'html-trace', kind, kind);
    try {
      const blob =
        kind === 'eps'
          ? new Blob([toEps(doc)], { type: 'application/postscript' })
          : new Blob([toSvg(doc)], { type: 'image/svg+xml' });
      const saved = await saveBlob(blob, base, [{ name: kind.toUpperCase(), extensions: [kind] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? base}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
    }
  };

  return (
    <div className="fade-in">
      <PageHead
        icon={format === 'svg' ? 'html-vector' : 'vector-file'}
        title={format === 'svg' ? 'HTML to SVG' : 'HTML to EPS'}
      />
      <div className="split">
        <div className="stack">
          <HtmlSourceCard html={html} onChange={setHtml} measurement={measurement} measuring={measuring} error={measureError} />
          <Card flush>
            <CardHead
              title="Vector preview"
              icon="vector-file"
              actions={
                <div className="row" style={{ gap: 6 }}>
                  <Button size="sm" variant="quiet" icon="download" disabled={!doc} onClick={() => void save('eps')}>EPS</Button>
                  <Button size="sm" variant="quiet" icon="download" disabled={!doc} onClick={() => void save('svg')}>SVG</Button>
                </div>
              }
            />
            <div className="card-body">
              <PreviewPane minHeight={320} busy={task.state.busy} scanLabel="Tracing the page">
                {svg ? (
                  <div className="svg-preview" style={{ width: '100%', maxHeight: 460 }} dangerouslySetInnerHTML={{ __html: svg }} />
                ) : (
                  <div className="svg-preview" style={{ width: '100%', maxHeight: 460, opacity: 0.92 }} dangerouslySetInnerHTML={{ __html: placeholderSvg }} />
                )}
              </PreviewPane>
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Trace quality" icon="sliders" />
            <div className="card-body col" style={{ gap: 12 }}>
              <div className="grid grid-2">
                <Field label="Palette">
                  <Select
                    value={String(colors)}
                    onChange={(value) => setColors(Number(value))}
                    options={[4, 6, 8, 10, 12, 16, 24].map((value) => ({ value: String(value), label: `${value} colours` }))}
                  />
                </Field>
                <Field label="Output width">
                  <Select
                    value={String(outputWidth)}
                    onChange={(value) => setOutputWidth(Number(value))}
                    options={[2000, 3000, 3840, 6000].map((value) => ({
                      value: String(value),
                      label: `${value} px`,
                      disabled: value > limits.html,
                    }))}
                  />
                </Field>
              </div>
              <Field label="Frame">
                <Select value={frame} onChange={setFrame} options={FRAMES.map((entry) => ({ value: entry.id, label: entry.label }))} />
              </Field>
              <Range label="Detail" min={0.4} max={3} step={0.1} value={detail} format={(value) => value.toFixed(1)} onChange={setDetail} />
              <div className="grid grid-2">
                <Field label="Trace resolution">
                  <Select
                    value={String(traceEdge)}
                    onChange={(value) => setTraceEdge(Number(value))}
                    options={[
                      { value: '1000', label: '1000 px' },
                      { value: '1400', label: '1400 px' },
                      { value: '1800', label: '1800 px' },
                    ]}
                  />
                </Field>
                <Switch checked={curves} onChange={setCurves} label="Curve fitting" />
              </div>
              <RunPanel
                tool={format === 'svg' ? 'html-svg' : 'html-eps'}
                busy={task.state.busy}
                progress={task.state.progress}
                stage={task.state.stage}
                detail={task.state.detail}
                error={task.state.error}
                warnings={task.state.warnings}
                onRun={run}
                onCancel={task.cancel}
                label={format === 'svg' ? 'Trace to SVG' : 'Trace to EPS'}
                icon="vector-file"
                disabled={!measurement || measuring}
              />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}


export default function HtmlEpsPage() {
  return <HtmlVectorPage format="eps" />;
}
