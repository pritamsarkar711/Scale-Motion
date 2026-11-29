import { useMemo, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Field, Notice, PageHead, Range, Select, Switch } from '../../components/ui';
import { PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { HtmlSourceCard, useHtmlMeasurement } from './HtmlCommon';
import { HTML_SAMPLE, rasterizeHtml } from '../../engine/html';
import { vectorizeCanvas } from '../../engine/vectorize';
import { toEps, toSvg, type VectorDoc } from '../../engine/vector';
import { slugName } from '../../engine/image';
import { formatBytes, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';

export default function HtmlEpsPage() {
  const [html, setHtml] = useState(HTML_SAMPLE);
  const [colors, setColors] = useState(10);
  const [detail, setDetail] = useState(1.2);
  const [curves, setCurves] = useState(true);
  const [traceEdge, setTraceEdge] = useState(1400);
  const [outputWidth, setOutputWidth] = useState(3000);
  const [doc, setDoc] = useState<VectorDoc | null>(null);
  const task = useTask();
  const { measurement, measuring } = useHtmlMeasurement(html);

  const svg = useMemo(() => (doc ? toSvg(doc) : null), [doc]);
  const uniqueColors = useMemo(() => (doc ? new Set(doc.shapes.map((shape) => shape.fill)).size : 0), [doc]);

  const run = () => {
    void task.run(async (report, signal) => {
      const raster = await rasterizeHtml(html, {
        longEdge: traceEdge,
        background: '#ffffff',
        signal,
        onProgress: (percent, label) => report(Math.round(percent * 0.5), 'Rasterising', label),
      });
      const traced = await vectorizeCanvas(raster.canvas, {
        colors,
        maxEdge: traceEdge,
        detail,
        curves,
        outputWidth,
        onProgress: (percent) => report(50 + Math.round(percent * 0.5), 'Tracing', `${percent}% contoured`),
      });
      traced.title = measurement?.title || 'HTML vector trace';
      traced.metadata = { source: 'html', traced: new Date().toISOString() };
      setDoc(traced);
    });
  };

  const save = async (kind: 'eps' | 'svg') => {
    if (!doc) return;
    const base = slugName(doc.title || 'html-trace', kind, kind);
    if (kind === 'eps') {
      const saved = await saveBlob(new Blob([toEps(doc)], { type: 'application/postscript' }), base, [{ name: 'EPS', extensions: ['eps'] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? base}`);
      return;
    }
    const saved = await saveBlob(new Blob([toSvg(doc)], { type: 'image/svg+xml' }), base, [{ name: 'SVG', extensions: ['svg'] }]);
    if (!saved.canceled) toast.ok(`Saved ${saved.name ?? base}`);
  };

  return (
    <div className="fade-in">
      <PageHead
        icon="vector"
        title="HTML to EPS"
        sub="Trace rendered markup into editable vector paths for print and design tools."
        actions={<Badge tone="plain" icon="layers">{doc ? `${doc.shapes.length} paths` : 'Vector output'}</Badge>}
      />
      <div className="split">
        <div className="stack">
          <HtmlSourceCard html={html} onChange={setHtml} measurement={measurement} measuring={measuring} />
          <Card flush>
            <CardHead
              title="Vector preview"
              icon="vector"
              actions={
                <div className="row" style={{ gap: 6 }}>
                  {doc && <Badge tone="plain">{uniqueColors} colours</Badge>}
                  <Button size="sm" variant="quiet" icon="download" disabled={!doc} onClick={() => void save('eps')}>EPS</Button>
                  <Button size="sm" variant="quiet" icon="download" disabled={!doc} onClick={() => void save('svg')}>SVG</Button>
                </div>
              }
            />
            <div className="card-body">
              <PreviewPane minHeight={320} caption={doc ? formatBytes(toEps(doc).length) : undefined}>
                {svg ? (
                  <div className="svg-preview" style={{ width: '100%', maxHeight: 460 }} dangerouslySetInnerHTML={{ __html: svg }} />
                ) : (
                  <div className="col" style={{ alignItems: 'center', gap: 8 }}>
                    <Icon name="vector" size={22} style={{ color: 'var(--muted)' }} />
                    <span className="small muted">Trace the document to generate vector paths.</span>
                  </div>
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
                    options={[2000, 3000, 4000, 6000].map((value) => ({ value: String(value), label: `${value} px` }))}
                  />
                </Field>
              </div>
              <Range label="Detail" min={0.4} max={3} step={0.1} value={detail} format={(value) => value.toFixed(1)} onChange={setDetail} hint="Higher keeps small shapes and text edges." />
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
                <Switch checked={curves} onChange={setCurves} label="Curve fitting" hint="Smooth cubic paths instead of straight segments." />
              </div>
              <RunPanel
                busy={task.state.busy}
                progress={task.state.progress}
                stage={task.state.stage}
                detail={task.state.detail}
                error={task.state.error}
                warnings={task.state.warnings}
                onRun={run}
                onCancel={task.cancel}
                label="Trace to EPS"
                icon="vector"
                disabled={!html.trim() || measuring}
                hint="Every colour becomes a filled path with transparent holes — nothing is embedded as a bitmap."
              />
            </div>
          </Card>
          <Notice icon="info">Text keeps its shape but not its font, so glyphs stay identical everywhere. Live text is better re-typeset in Illustrator.</Notice>
        </div>
      </div>
    </div>
  );
}
