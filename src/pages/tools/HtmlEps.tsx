import { useEffect, useMemo } from 'react';
import { Button, Card, CardHead, Field, PageHead, Range, Select, Switch } from '../../components/ui';
import { PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { OutputFolderField } from '../../components/OutputFolderField';
import { RenderHistory } from '../../components/RenderHistory';
import { FramePicker, HtmlSourceCard, frameOption, useHtmlMeasurement } from './HtmlCommon';
import { rasterizeHtml } from '../../engine/html';
import { vectorizeCanvas } from '../../engine/vectorize';
import { toEps, toSvg } from '../../engine/vector';
import { makeVectorPreview } from '../../engine/vectorPreview';
import { slugName } from '../../engine/image';
import { autoSaveRender, saveRenderBlob, thumbnailFromCanvas, useRenderHistory } from '../../state/renderHistory';
import { artifactFromBlob, useHtmlSession, type VectorFormat } from '../../state/renderSession';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';
import type { ToolId } from '../../lib/tools';
import type { PageChrome } from '../../components/ui';

export function HtmlVectorPage({ format = 'eps', chrome }: { format?: VectorFormat; chrome?: PageChrome } = {}) {
  const tool: ToolId = format === 'svg' ? 'html-svg' : 'html-eps';
  const html = useHtmlSession((s) => s.sources[tool as 'html-eps' | 'html-svg']);
  const setSource = useHtmlSession((s) => s.setSource);
  const prefs = useHtmlSession((s) => s.vectorPrefs[format]);
  const setPrefs = useHtmlSession((s) => s.setVectorPrefs);
  const artifact = useHtmlSession((s) => s.vectors[format]);
  const setVector = useHtmlSession((s) => s.setVector);
  const task = useTask(tool);
  const { measurement, measuring, error: measureError } = useHtmlMeasurement(html);
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);
  const frameEntry = useMemo(() => frameOption(prefs.frame), [prefs.frame]);

  useEffect(() => {
    const patch: Partial<typeof prefs> = {};
    if (prefs.outputWidth > limits.html) patch.outputWidth = limits.html >= 3000 ? 3000 : 2000;
    if (prefs.traceEdge > limits.html) patch.traceEdge = limits.html >= 2200 ? 2200 : 1400;
    if (Object.keys(patch).length) setPrefs(format, patch);
  }, [prefs, limits.html, format, setPrefs]);

  const svg = useMemo(() => (artifact ? toSvg(artifact.doc) : null), [artifact]);
  const placeholderSvg = useMemo(
    () => toSvg(makeVectorPreview(1200, format === 'svg' ? 7 : 11)),
    [format],
  );

  const run = () => {
    void task.run(async (report, signal) => {
      const raster = await rasterizeHtml(html, {
        longEdge: prefs.traceEdge,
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
        onProgress: (percent) => report(Math.round(percent * 0.5), 'Rasterising'),
      });
      const traced = await vectorizeCanvas(raster.canvas, {
        colors: prefs.colors,
        maxEdge: prefs.traceEdge,
        detail: prefs.detail,
        curves: prefs.curves,
        outputWidth: prefs.outputWidth,
        signal,
        onProgress: (percent) => report(50 + Math.round(percent * 0.5), 'Tracing'),
      });
      if (signal.aborted) throw new Error('Cancelled');
      traced.title = measurement?.title || 'HTML vector trace';
      traced.metadata = { source: 'html', traced: new Date().toISOString() };
      const markup = toSvg(traced);
      const blob = format === 'eps'
        ? new Blob([toEps(traced)], { type: 'application/postscript' })
        : new Blob([markup], { type: 'image/svg+xml' });
      const name = slugName(traced.title || 'html-trace', format, format);
      const next = {
        ...artifactFromBlob(blob, {
          name,
          format,
          thumbnail: thumbnailFromCanvas(raster.canvas),
          width: traced.width,
          height: traced.height,
        }),
        format,
        doc: traced,
        svg: markup,
      };
      setVector(format, next);
      const historyId = useRenderHistory.getState().add(
        {
          format,
          name,
          size: blob.size,
          width: traced.width,
          height: traced.height,
          thumbnail: next.thumbnail,
          tool,
        },
        blob,
      );
      report(99, 'Saving');
      const savedTo = await autoSaveRender(blob, name);
      if (savedTo) {
        setVector(format, { ...next, savedTo });
        useRenderHistory.getState().markSaved(historyId, savedTo);
      }
    });
  };

  const save = async (kind: VectorFormat) => {
    if (!artifact) return;
    const blob = kind === 'eps'
      ? new Blob([toEps(artifact.doc)], { type: 'application/postscript' })
      : new Blob([toSvg(artifact.doc)], { type: 'image/svg+xml' });
    const base = slugName(artifact.doc.title || 'html-trace', kind, kind);
    await saveRenderBlob(blob, base, kind);
  };

  const clear = () => {
    task.cancel();
    task.reset();
    setSource(tool as 'html-eps' | 'html-svg', '');
    setVector(format, null);
  };

  const borders = (
    <CardHead
      title="Vector"
      icon="vector-file"
      actions={
        <div className="row" style={{ gap: 6 }}>
          <Button size="sm" variant="quiet" icon="download" disabled={!artifact} onClick={() => void save('eps')}>
            EPS
          </Button>
          <Button size="sm" variant="quiet" icon="download" disabled={!artifact} onClick={() => void save('svg')}>
            SVG
          </Button>
        </div>
      }
    />
  );

  return (
    <div className="fade-in html-page">
      <PageHead
        icon={chrome?.icon ?? (format === 'svg' ? 'pen' : 'vector-file')}
        title={chrome?.title ?? (format === 'svg' ? 'HTML to SVG' : 'HTML to EPS')}
        actions={chrome?.switch}
      />

      <div className="tool-columns">
        <div className="stack">
        <HtmlSourceCard
          html={html}
          onChange={(value) => setSource(tool as 'html-eps' | 'html-svg', value)}
          measurement={measurement}
          measuring={measuring}
          error={measureError}
          onClear={html.trim() || artifact ? clear : undefined}
        />

        <Card flush>
          <CardHead title="Output" icon="sliders" />
          <div className="card-body col" style={{ gap: 14 }}>
            <div className="grid grid-2">
              <Field label="Frame">
                <FramePicker value={prefs.frame} onChange={(frame) => setPrefs(format, { frame })} tool={tool} />
              </Field>
              <Field label="Palette">
                <Select
                  value={String(prefs.colors)}
                  onChange={(value) => setPrefs(format, { colors: Number(value) })}
                  options={[4, 6, 8, 10, 12, 16, 24].map((value) => ({ value: String(value), label: `${value} colours` }))}
                />
              </Field>
            </div>
            <div className="grid grid-2">
              <Field label="Output width">
                <Select
                  value={String(prefs.outputWidth)}
                  onChange={(value) => setPrefs(format, { outputWidth: Number(value) })}
                  options={[2000, 3000, 3840, 6000].map((value) => ({
                    value: String(value),
                    label: `${value} px`,
                    disabled: value > limits.html,
                  }))}
                />
              </Field>
              <Field label="Trace resolution">
                <Select
                  value={String(prefs.traceEdge)}
                  onChange={(value) => setPrefs(format, { traceEdge: Number(value) })}
                  options={[1400, 2200, 3000].map((value) => ({
                    value: String(value),
                    label: `${value} px`,
                    disabled: value > limits.html,
                  }))}
                />
              </Field>
            </div>
            <div className="grid grid-2">
              <Range
                label="Detail"
                min={0.4}
                max={3}
                step={0.1}
                value={prefs.detail}
                format={(value) => value.toFixed(1)}
                onChange={(detail) => setPrefs(format, { detail })}
              />
              <Switch checked={prefs.curves} onChange={(curves) => setPrefs(format, { curves })} label="Curve fitting" />
            </div>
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
              label={format === 'svg' ? 'Trace to SVG' : 'Trace to EPS'}
              icon="vector-file"
              disabled={!measurement || measuring}
            />
          </div>
        </Card>

        </div>

        <div className="stack">
        <Card flush>
          {borders}
          <div className="card-body">
            <PreviewPane minHeight={360} busy={task.state.busy} scanLabel="Tracing the page">
              {svg ? (
                <div className="svg-preview is-fit" style={{ width: '100%' }} dangerouslySetInnerHTML={{ __html: svg }} />
              ) : (
                <div className="svg-preview is-fit" style={{ width: '100%', opacity: 0.92 }} dangerouslySetInnerHTML={{ __html: placeholderSvg }} />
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
