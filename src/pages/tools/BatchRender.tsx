import { useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Dropzone, Field, Progress, PageHead, Select } from '../../components/ui';
import { PlanGate, RunPanel, useTask } from '../../components/toolkit';
import { measureHtml, rasterizeHtml, rasterizeHtmlFrame, type HtmlMeasurement } from '../../engine/html';
import { vectorizeCanvas } from '../../engine/vectorize';
import { toEps, toSvg } from '../../engine/vector';
import { Mp4Writer, webCodecsAvailable } from '../../engine/video';
import { canvasToBlob, slugName } from '../../engine/image';
import { formatBytes, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

type Format = 'png' | 'jpg' | 'mp4' | 'eps' | 'svg';

interface Item {
  file: File;
  html: string;
  state: 'queued' | 'working' | 'done' | 'failed';
  note: string;
  output?: { name: string; size: number };
}

const FORMATS: { id: Format; label: string }[] = [
  { id: 'png', label: 'PNG' },
  { id: 'jpg', label: 'JPG' },
  { id: 'mp4', label: 'MP4' },
  { id: 'eps', label: 'EPS' },
  { id: 'svg', label: 'SVG' },
];

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-').slice(0, 70) || 'render';
}

export default function BatchRenderPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [format, setFormat] = useState<Format>('png');
  const [longEdge, setLongEdge] = useState('1920');
  const [traceEdge, setTraceEdge] = useState('1400');
  const [colors, setColors] = useState('10');
  const [detail, setDetail] = useState('1.4');
  const [duration, setDuration] = useState('3');
  const [fps, setFps] = useState('12');
  const [failed, setFailed] = useState(0);
  const [zipBlob, setZipBlob] = useState<Blob | null>(null);
  const task = useTask();
  const cancelRef = useRef(false);

  const loaded = useMemo(() => items.filter((item) => item.state === 'done').length, [items]);
  const outputs = useMemo(() => items.map((item) => item.output).filter((value): value is { name: string; size: number } => Boolean(value)), [items]);

  const addFiles = async (files: File[]) => {
    const htmlFiles = files.filter((file) => /\.html?$/i.test(file.name));
    const room = Math.max(0, 500 - items.length);
    const accepted = htmlFiles.slice(0, room);
    if (htmlFiles.length > room) toast.error('The batch is limited to 500 HTML files.');
    const next: Item[] = [];
    for (const file of accepted) {
      try {
        next.push({ file, html: await file.text(), state: 'queued', note: 'Ready' });
      } catch {
        next.push({ file, html: '', state: 'failed', note: 'Could not read' });
      }
    }
    if (next.length) {
      setItems((current) => [...current, ...next]);
      setZipBlob(null);
      toast.ok(`${next.length} file${next.length === 1 ? '' : 's'} added`);
    }
  };

  const clear = () => {
    if (task.state.busy) return;
    setItems([]);
    setFailed(0);
    setZipBlob(null);
    task.reset();
  };

  const run = () => {
    if (!items.length) return;
    cancelRef.current = false;
    setFailed(0);
    setZipBlob(null);
    void task.run(async (report, signal) => {
      const seen = new Map<string, number>();
      const chunks: Uint8Array[] = [];
      let zipError: Error | null = null;
      const zipState: { archive: Zip | null } = { archive: null };
      const zipDone = new Promise<void>((resolve) => {
        zipState.archive = new Zip((error, chunk, final) => {
          if (error) zipError = error;
          if (chunk) chunks.push(chunk);
          if (final) resolve();
        });
      });
      const edge = Number(longEdge) || 1920;
      const trace = Number(traceEdge) || 1400;
      const palette = Number(colors) || 10;
      const detailValue = Number(detail) || 1.4;
      const seconds = Number(duration) || 3;
      const frames = Math.max(1, Math.round(seconds * (Number(fps) || 12)));

      for (let index = 0; index < items.length; index++) {
        if (signal.aborted || cancelRef.current) {
          report(100, 'Stopped', `${chunks.length ? 'Partial archive ready' : 'No files ready'}`);
          break;
        }
        const item = items[index];
        setItems((current) => current.map((entry, entryIndex) => (entryIndex === index ? { ...entry, state: 'working', note: 'Rendering' } : entry)));
        try {
          if (!item.html.trim()) throw new Error('Empty document');
          const measurement: HtmlMeasurement = await measureHtml(item.html);
          let blob: Blob;
          let extension = format;
          if (format === 'png' || format === 'jpg') {
            const raster = await rasterizeHtml(item.html, {
              longEdge: edge,
              background: measurement.background,
              cssWidth: measurement.cssWidth,
              cssHeight: measurement.cssHeight,
              offsetX: measurement.offsetX,
              offsetY: measurement.offsetY,
              layoutWidth: measurement.layoutWidth,
              layoutHeight: measurement.layoutHeight,
              signal,
              onProgress: (percent, label) => report(Math.round(((index + percent / 100) / items.length) * 96), 'Rendering', `${index + 1}/${items.length} · ${label}`),
            });
            blob = await canvasToBlob(raster.canvas, format === 'jpg' ? 'image/jpeg' : 'image/png', format === 'jpg' ? 0.94 : 1);
          } else if (format === 'mp4') {
            if (!webCodecsAvailable()) throw new Error('MP4 rendering is unavailable on this machine');
            const writer = await Mp4Writer.create({
              width: Math.round(measurement.cssWidth > measurement.cssHeight ? edge : edge * (measurement.cssWidth / measurement.cssHeight)),
              height: Math.round(measurement.cssHeight >= measurement.cssWidth ? edge : edge * (measurement.cssHeight / measurement.cssWidth)),
              fps: Number(fps) || 12,
              bitrate: Math.round(edge * edge * (Number(fps) || 12) * 0.06),
            });
            try {
              for (let frame = 0; frame < frames; frame++) {
                if (signal.aborted) {
                  writer.abort();
                  throw new Error('Cancelled');
                }
                const canvas = await rasterizeHtmlFrame(item.html, {
                  longEdge: edge,
                  cssWidth: measurement.cssWidth,
                  cssHeight: measurement.cssHeight,
                  offsetX: measurement.offsetX,
                  offsetY: measurement.offsetY,
                  layoutWidth: measurement.layoutWidth,
                  layoutHeight: measurement.layoutHeight,
                  background: measurement.background,
                  frameTime: frame / (Number(fps) || 12),
                });
                await writer.addCanvas(canvas, frame / (Number(fps) || 12));
              }
              blob = await writer.finish();
            } catch (error) {
              writer.abort();
              throw error;
            }
          } else {
            const raster = await rasterizeHtml(item.html, {
              longEdge: trace,
              background: measurement.background,
              cssWidth: measurement.cssWidth,
              cssHeight: measurement.cssHeight,
              offsetX: measurement.offsetX,
              offsetY: measurement.offsetY,
              layoutWidth: measurement.layoutWidth,
              layoutHeight: measurement.layoutHeight,
              signal,
            });
            const doc = await vectorizeCanvas(raster.canvas, {
              colors: palette,
              maxEdge: trace,
              detail: detailValue,
              outputWidth: edge,
              curves: true,
              smooth: true,
              removeBackground: false,
              signal,
              onProgress: (percent) => report(Math.round(((index + 0.5 + percent / 200) / items.length) * 96), 'Tracing', `${index + 1}/${items.length} · ${percent}%`),
            });
            doc.title = measurement.title || baseName(item.file.name);
            if (format === 'eps') {
              blob = new Blob([toEps(doc)], { type: 'application/postscript' });
              extension = 'eps';
            } else {
              blob = new Blob([toSvg(doc)], { type: 'image/svg+xml' });
              extension = 'svg';
            }
          }
          const base = baseName(item.file.name);
          const count = (seen.get(base) ?? 0) + 1;
          seen.set(base, count);
          const name = slugName(base, `${String(index + 1).padStart(3, '0')}${count > 1 ? `-${count}` : ''}`, extension);
          if (zipState.archive) {
            const entry = format === 'mp4' || format === 'png' || format === 'jpg'
              ? new ZipPassThrough(name)
              : new ZipDeflate(name, { level: 6 });
            zipState.archive.add(entry);
            entry.push(new Uint8Array(await blob.arrayBuffer()), true);
          }
          setItems((current) => current.map((entry, entryIndex) => (entryIndex === index ? { ...entry, state: 'done', note: formatBytes(blob.size), output: { name, size: blob.size } } : entry)));
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Failed';
          setItems((current) => current.map((entry, entryIndex) => (entryIndex === index ? { ...entry, state: 'failed', note: message } : entry)));
          setFailed((value) => value + 1);
          task.warn(`${item.file.name}: ${message}`);
        }
        report(Math.round(((index + 1) / items.length) * 96), 'Rendering', `${index + 1} of ${items.length}`);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      if (zipState.archive && chunks.length) {
        report(98, 'Packing ZIP', `${chunks.length} parts`);
        zipState.archive.end();
        await zipDone;
        if (zipError) throw zipError;
        const packed = new Blob(chunks as BlobPart[], { type: 'application/zip' });
        setZipBlob(packed);
        report(100, 'Finished', `${formatBytes(packed.size)} ready`);
      } else {
        report(100, 'Finished', 'No files were produced');
      }
    });
  };

  const downloadZip = async () => {
    if (!zipBlob) return;
    try {
      const saved = await saveBlob(zipBlob, `scalmo-batch-${format}-${Date.now()}.zip`, [{ name: 'ZIP archive', extensions: ['zip'] }]);
      if (!saved.canceled) toast.ok('Batch saved');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The ZIP could not be saved.');
    }
  };

  return (
    <div className="fade-in">
      <PageHead
        icon="layers"
        title="Batch Render"
        badge={<Badge tone="pro">Pro</Badge>}
        actions={
          <>
            {items.length > 0 && <Button variant="quiet" icon="trash" disabled={task.state.busy} onClick={clear}>Clear</Button>}
            {zipBlob && <Button variant="primary" icon="download" onClick={() => void downloadZip()}>ZIP · {formatBytes(zipBlob.size)}</Button>}
          </>
        }
      />
      <PlanGate tool="batch-render">
        <div className="split">
          <div className="stack">
            <Card flush>
              <CardHead title="Files" icon="file-text" actions={<Badge tone="plain">{items.length}/500</Badge>} />
              <div className="card-body col" style={{ gap: 12 }}>
                <Dropzone
                  multiple
                  accept=".html,.htm,text/html"
                  title="Drop HTML files"
                  icon="layers"
                  hint="Up to 500 files"
                  onFiles={(files) => void addFiles(files)}
                  disabled={task.state.busy}
                />
                <div className="batch-summary">
                  <span><strong>{loaded}</strong> done</span>
                  <span><strong>{failed}</strong> failed</span>
                  <span><strong>{items.length - loaded - failed}</strong> left</span>
                </div>
                {task.state.busy && <Progress value={task.state.progress} />}
                <div className="batch-list">
                  {items.map((item, index) => (
                    <div className="batch-row" key={`${item.file.name}-${index}`}>
                      <span className={`batch-state is-${item.state}`}>
                        <Icon name={item.state === 'done' ? 'check' : item.state === 'failed' ? 'x' : item.state === 'working' ? 'refresh' : 'dot'} size={13} />
                      </span>
                      <span className="batch-name truncate">{item.file.name}</span>
                      <span className="batch-note truncate">{item.note}</span>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          </div>

          <div className="stack">
            <Card flush>
              <CardHead title="Output" icon="sliders" />
              <div className="card-body col" style={{ gap: 12 }}>
                <Field label="Format">
                  <div className="row wrap" style={{ gap: 6 }}>
                    {FORMATS.map((entry) => (
                      <button key={entry.id} type="button" className={`chip${format === entry.id ? ' is-on' : ''}`} onClick={() => setFormat(entry.id)}>
                        {entry.label}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Long edge">
                  <Select
                    value={longEdge}
                    onChange={setLongEdge}
                    options={[1080, 1920, 2560, 3840, 7680].map((value) => ({ value: String(value), label: `${value} px` }))}
                  />
                </Field>
                {(format === 'eps' || format === 'svg') && (
                  <>
                    <Field label="Trace resolution">
                      <Select value={traceEdge} onChange={setTraceEdge} options={[1000, 1400, 2200, 3000].map((value) => ({ value: String(value), label: `${value} px` }))} />
                    </Field>
                    <div className="grid grid-2">
                      <Field label="Colours">
                        <Select value={colors} onChange={setColors} options={[4, 6, 8, 10, 12, 16, 24].map((value) => ({ value: String(value), label: String(value) }))} />
                      </Field>
                      <Field label="Detail">
                        <Select value={detail} onChange={setDetail} options={['0.8', '1.2', '1.6', '2.2', '3'].map((value) => ({ value, label: value }))} />
                      </Field>
                    </div>
                  </>
                )}
                {format === 'mp4' && (
                  <div className="grid grid-2">
                    <Field label="Seconds">
                      <Select value={duration} onChange={setDuration} options={[2, 3, 5, 10].map((value) => ({ value: String(value), label: `${value} s` }))} />
                    </Field>
                    <Field label="Frame rate">
                      <Select value={fps} onChange={setFps} options={[12, 24, 30].map((value) => ({ value: String(value), label: `${value} fps` }))} />
                    </Field>
                  </div>
                )}
                <RunPanel
                  tool="batch-render"
                  busy={task.state.busy}
                  progress={task.state.progress}
                  stage={task.state.stage}
                  detail={task.state.detail}
                  error={task.state.error}
                  warnings={task.state.warnings}
                  onRun={run}
                  onCancel={() => { cancelRef.current = true; task.cancel(); }}
                  label={`Render ${items.length ? `${items.length} files` : 'batch'}`}
                  icon="layers"
                  disabled={!items.length}
                />
              </div>
            </Card>
            {outputs.length > 0 && (
              <Card flush>
                <CardHead title="Ready" icon="download" actions={<Badge tone="ok">{outputs.length} files</Badge>} />
                <div className="card-body">
                  <Button block variant="primary" icon="download" onClick={() => void downloadZip()}>
                    Download ZIP
                  </Button>
                </div>
              </Card>
            )}
          </div>
        </div>
      </PlanGate>
    </div>
  );
}
