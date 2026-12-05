import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Dropzone, Field, IconSelect, Progress, PageHead, Select, type PageChrome } from '../../components/ui';
import { PlanGate, RunPanel, useTask } from '../../components/toolkit';
import { OutputFolderField } from '../../components/OutputFolderField';
import { RenderHistory } from '../../components/RenderHistory';
import { measureHtml, rasterizeHtml, rasterizeHtmlFrame, releaseHtmlRasterCache, type HtmlMeasurement } from '../../engine/html';
import { vectorizeCanvas } from '../../engine/vectorize';
import { toEps, toSvg } from '../../engine/vector';
import { Mp4Writer, webCodecsAvailable } from '../../engine/video';
import { canvasToBlob, slugName } from '../../engine/image';
import { formatBytes } from '../../lib/platform';
import { saveBlobToFolder } from '../../lib/outputFolder';
import { currentOutputFolder } from '../../state/outputFolder';
import { autoSaveRender, saveRenderBlob, thumbnailFromCanvas, useRenderHistory } from '../../state/renderHistory';
import { artifactFromBlob, useHtmlSession, type BatchFormat, type BatchItem } from '../../state/renderSession';
import { toast } from '../../state/ui';
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';

const FORMATS: { id: BatchFormat; label: string; icon: 'image' | 'film_frame' | 'file-eps' | 'file-svg'; note: string }[] = [
  { id: 'png', label: 'PNG', icon: 'image', note: 'Lossless raster · best for UI and print' },
  { id: 'jpg', label: 'JPG', icon: 'image', note: 'Compact raster · smallest file size' },
  { id: 'mp4', label: 'MP4', icon: 'film_frame', note: 'Animated clip · H.264 video' },
  { id: 'eps', label: 'EPS', icon: 'file-eps', note: 'Editable vector · print and stock' },
  { id: 'svg', label: 'SVG', icon: 'file-svg', note: 'Editable vector · web and stock' },
];

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-').slice(0, 70) || 'render';
}

export default function BatchRenderPage({ chrome }: { chrome?: PageChrome } = {}) {
  const items = useHtmlSession((s) => s.batchItems);
  const setItems = useHtmlSession((s) => s.setBatchItems);
  const patchItem = useHtmlSession((s) => s.patchBatchItem);
  const prefs = useHtmlSession((s) => s.batchPrefs);
  const setPrefs = useHtmlSession((s) => s.setBatchPrefs);
  const zip = useHtmlSession((s) => s.zip);
  const setZip = useHtmlSession((s) => s.setZip);
  const task = useTask('batch-render');

  const addFiles = async (files: File[]) => {
    const htmlFiles = files.filter((file) => /\.html?$/i.test(file.name));
    const room = Math.max(0, 500 - items.length);
    const accepted = htmlFiles.slice(0, room);
    if (htmlFiles.length > room) toast.error('The batch is limited to 500 HTML files.');
    const next: BatchItem[] = [];
    for (const file of accepted) {
      try {
        next.push({ file, html: await file.text(), state: 'queued', note: '' });
      } catch {
        next.push({ file, html: '', state: 'failed', note: 'Could not read' });
      }
    }
    if (next.length) {
      setItems((current) => [...current, ...next]);
      setZip(null);
      setPrefs({ failed: 0 });
      toast.ok(`${next.length} file${next.length === 1 ? '' : 's'} added`);
    }
  };

  const clear = () => {
    if (task.state.busy) return;
    setItems([]);
    setPrefs({ failed: 0 });
    setZip(null);
    task.reset();
  };

  const run = () => {
    if (!items.length) return;
    setPrefs({ failed: 0 });
    setZip(null);
    const snapshot = items;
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
      const edge = prefs.longEdge || 1920;
      const trace = prefs.traceEdge || 1400;
      const palette = prefs.colors || 10;
      const detailValue = prefs.detail || 1.4;
      const seconds = prefs.duration || 3;
      const fps = prefs.fps || 12;
      const frames = Math.max(1, Math.round(seconds * fps));
      let firstThumb: string | undefined;
      let failed = 0;
      let succeeded = 0;

      for (let index = 0; index < snapshot.length; index++) {
        const item = snapshot[index];
        if (signal.aborted) break;
        patchItem(index, { state: 'working', note: '' });
        try {
          if (!item.html.trim()) throw new Error('Empty document');
          const measurement: HtmlMeasurement = await measureHtml(item.html);
          let blob: Blob;
          let extension: string = prefs.format;
          let width: number | undefined;
          let height: number | undefined;
          let thumb: string | undefined;
          if (prefs.format === 'png' || prefs.format === 'jpg') {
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
              onProgress: (percent, label) => report(Math.round(((index + percent / 100) / snapshot.length) * 96), 'Rendering', `${index + 1}/${snapshot.length} · ${label}`),
            });
            width = raster.width;
            height = raster.height;
            thumb = thumbnailFromCanvas(raster.canvas);
            blob = await canvasToBlob(raster.canvas, prefs.format === 'jpg' ? 'image/jpeg' : 'image/png', prefs.format === 'jpg' ? 0.94 : 1);
          } else if (prefs.format === 'mp4') {
            if (!webCodecsAvailable()) throw new Error('MP4 rendering is unavailable on this machine');
            if (frames > 1800) throw new Error('Too many frames');
            width = Math.round(measurement.cssWidth > measurement.cssHeight ? edge : edge * (measurement.cssWidth / measurement.cssHeight));
            height = Math.round(measurement.cssHeight >= measurement.cssWidth ? edge : edge * (measurement.cssHeight / measurement.cssWidth));
            const writer = await Mp4Writer.create({
              width,
              height,
              fps,
              bitrate: Math.round(edge * edge * fps * 0.06),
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
                  frameTime: frame / fps,
                  signal,
                });
                if (!thumb) thumb = thumbnailFromCanvas(canvas);
                await writer.addCanvas(canvas, frame / fps);
                if (frame % 3 === 0 || frame === frames - 1) {
                  const fileProgress = (frame + 1) / frames;
                  report(
                    Math.round(((index + fileProgress) / snapshot.length) * 96),
                    'Rendering',
                    `${index + 1}/${snapshot.length} · frame ${frame + 1} of ${frames}`,
                  );
                }
                await new Promise((resolve) => setTimeout(resolve, 0));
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
            thumb = thumbnailFromCanvas(raster.canvas);
            const doc = await vectorizeCanvas(raster.canvas, {
              colors: palette,
              maxEdge: trace,
              detail: detailValue,
              outputWidth: edge,
              curves: true,
              smooth: true,
              removeBackground: false,
              signal,
              onProgress: (percent) => report(Math.round(((index + 0.5 + percent / 200) / snapshot.length) * 96), 'Tracing', `${index + 1}/${snapshot.length} · ${percent}%`),
            });
            doc.title = measurement.title || baseName(item.file.name);
            width = doc.width;
            height = doc.height;
            if (prefs.format === 'eps') {
              blob = new Blob([toEps(doc)], { type: 'application/postscript' });
              extension = 'eps';
            } else {
              blob = new Blob([toSvg(doc)], { type: 'image/svg+xml' });
              extension = 'svg';
            }
          }
          if (!firstThumb) firstThumb = thumb;
          succeeded += 1;
          const base = baseName(item.file.name);
          const count = (seen.get(base) ?? 0) + 1;
          seen.set(base, count);
          const name = slugName(base, `${String(index + 1).padStart(3, '0')}${count > 1 ? `-${count}` : ''}`, extension);
          if (zipState.archive) {
            const entry = prefs.format === 'mp4' || prefs.format === 'png' || prefs.format === 'jpg'
              ? new ZipPassThrough(name)
              : new ZipDeflate(name, { level: 6 });
            zipState.archive.add(entry);
            entry.push(new Uint8Array(await blob.arrayBuffer()), true);
          }
          let savedTo: string | undefined;
          const folder = currentOutputFolder();
          if (folder) {
            try {
              const saved = await saveBlobToFolder(folder, blob, name);
              savedTo = saved.path ?? saved.name;
            } catch {
              task.warn(`${item.file.name}: could not be written to the chosen folder`);
            }
          }
          patchItem(index, { state: 'done', note: `${formatBytes(blob.size)}${savedTo ? ` · ${savedTo}` : ''}`, output: { name, size: blob.size } });
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Failed';
          if (signal.aborted || /cancel/i.test(message)) break;
          failed += 1;
          setPrefs({ failed });
          patchItem(index, { state: 'failed', note: 'Could not render' });
          task.warn(`${item.file.name}: ${message}`);
        }
        report(Math.round(((index + 1) / snapshot.length) * 96), 'Rendering', `${index + 1} of ${snapshot.length}`);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }

      zipState.archive?.end();
      releaseHtmlRasterCache();
      if (signal.aborted) {
        snapshot.forEach((item, index) => {
          if (item.state === 'working') patchItem(index, { state: 'queued', note: '' });
        });
        report(0, 'Cancelled');
        return;
      }
      if (chunks.length) {
        report(98, 'Packing ZIP', `${chunks.length} parts`);
        await zipDone;
        if (zipError) throw zipError;
        const packed = new Blob(chunks as BlobPart[], { type: 'application/zip' });
        const name = `scalmo-batch-${prefs.format}-${new Date().toISOString().slice(0, 10)}.zip`;
        const artifact = artifactFromBlob(packed, {
          name,
          format: 'zip',
          thumbnail: firstThumb,
        });
        setZip({ ...artifact, count: succeeded });
        const historyId = useRenderHistory.getState().add(
          {
            format: 'zip',
            name,
            size: packed.size,
            thumbnail: firstThumb,
            tool: 'batch-render',
            count: succeeded,
          },
          packed,
        );
        report(100, 'Finished', `${formatBytes(packed.size)} ready`);
        const savedTo = await autoSaveRender(packed, name);
        if (savedTo) {
          setZip({ ...artifact, count: succeeded, savedTo });
          useRenderHistory.getState().markSaved(historyId, savedTo);
        }
      } else {
        report(100, 'Finished', 'No files were produced');
      }
    });
  };

  const downloadZip = async () => {
    if (!zip) return;
    await saveRenderBlob(zip.blob, zip.name, 'zip');
  };

  return (
    <div className="fade-in html-page">
      <PageHead
        icon={chrome?.icon ?? 'layers'}
        title={chrome?.title ?? 'Batch Render'}
        badge={<Badge tone="pro">Pro</Badge>}
        actions={
          <>
            {chrome?.switch}
            {items.length > 0 && <Button variant="quiet" icon="trash" disabled={task.state.busy} onClick={clear}>Clear</Button>}
            {zip && <Button variant="primary" icon="download" onClick={() => void downloadZip()}>ZIP · {formatBytes(zip.size)}</Button>}
          </>
        }
      />
      <PlanGate tool="batch-render">
        <div className="tool-columns swap">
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
              {task.state.busy && (
                <Progress
                  value={task.state.progress}
                  label={[task.state.stage, task.state.detail].filter(Boolean).join(' · ')}
                />
              )}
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


          <RenderHistory />
          </div>

          <div className="stack">
          <Card flush>
            <CardHead title="Output" icon="sliders" />
            <div className="card-body col" style={{ gap: 14 }}>
              <Field label="Format">
                <IconSelect
                  value={prefs.format}
                  onChange={(value) => setPrefs({ format: value as BatchFormat })}
                  options={FORMATS.map((entry) => ({
                    value: entry.id,
                    label: entry.label,
                    icon: entry.icon,
                    note: entry.note,
                  }))}
                  ariaLabel="Batch output format"
                />
              </Field>
              <Field label="Long edge">
                <Select
                  value={String(prefs.longEdge)}
                  onChange={(value) => setPrefs({ longEdge: Number(value) })}
                  options={[1080, 1920, 2560, 3840, 7680].map((value) => ({ value: String(value), label: `${value} px` }))}
                />
              </Field>
              {(prefs.format === 'eps' || prefs.format === 'svg') && (
                <>
                  <Field label="Trace resolution">
                    <Select
                      value={String(prefs.traceEdge)}
                      onChange={(value) => setPrefs({ traceEdge: Number(value) })}
                      options={[1000, 1400, 2200, 3000].map((value) => ({ value: String(value), label: `${value} px` }))}
                    />
                  </Field>
                  <div className="grid grid-2">
                    <Field label="Colours">
                      <Select
                        value={String(prefs.colors)}
                        onChange={(value) => setPrefs({ colors: Number(value) })}
                        options={[4, 6, 8, 10, 12, 16, 24].map((value) => ({ value: String(value), label: String(value) }))}
                      />
                    </Field>
                    <Field label="Detail">
                      <Select
                        value={String(prefs.detail)}
                        onChange={(value) => setPrefs({ detail: Number(value) })}
                        options={[0.8, 1.2, 1.6, 2.2, 3].map((value) => ({ value: String(value), label: String(value) }))}
                      />
                    </Field>
                  </div>
                </>
              )}
              {prefs.format === 'mp4' && (
                <div className="grid grid-2">
                  <Field label="Seconds">
                    <Select
                      value={String(prefs.duration)}
                      onChange={(value) => setPrefs({ duration: Number(value) })}
                      options={[2, 3, 5, 10].map((value) => ({ value: String(value), label: `${value} s` }))}
                    />
                  </Field>
                  <Field label="Frame rate">
                    <Select
                      value={String(prefs.fps)}
                      onChange={(value) => setPrefs({ fps: Number(value) })}
                      options={[12, 24, 30].map((value) => ({ value: String(value), label: `${value} fps` }))}
                    />
                  </Field>
                </div>
              )}
              <OutputFolderField />
              <RunPanel
                tool="batch-render"
                busy={task.state.busy}
                progress={task.state.progress}
                stage={task.state.stage}
                detail={task.state.detail}
                error={task.state.error}
                warnings={task.state.warnings}
                onRun={run}
                onCancel={task.cancel}
                label={`Render ${items.length ? `${items.length} file${items.length === 1 ? '' : 's'}` : 'batch'}`}
                icon="layers"
                disabled={!items.length}
              />
            </div>
          </Card>
          </div>
        </div>
      </PlanGate>
    </div>
  );
}
