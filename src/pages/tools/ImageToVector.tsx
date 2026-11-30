import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  CardHead,
  Dropzone,
  Field,
  PageHead,
  Range,
  Segmented,
  Select,
  Switch,
} from '../../components/ui';
import { PlanGate, PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { ctx2d, decodeImage, slugName, type RasterImage } from '../../engine/image';
import { toEps, toPdf, toSvg, type VectorDoc } from '../../engine/vector';
import { palettePreview, vectorizeCanvas } from '../../engine/vectorize';
import { isImageFile, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';

type OutputFormat = 'svg' | 'eps' | 'ai';
type Quality = 'clean' | 'balanced' | 'detailed';

const QUALITY: Record<Quality, { colors: number; detail: number; label: string }> = {
  clean: { colors: 5, detail: 0.7, label: 'Clean' },
  balanced: { colors: 9, detail: 1.2, label: 'Balanced' },
  detailed: { colors: 18, detail: 2.1, label: 'Detailed' },
};

const FORMATS: { id: OutputFormat; label: string }[] = [
  { id: 'svg', label: 'SVG' },
  { id: 'eps', label: 'EPS' },
  { id: 'ai', label: 'AI' },
];

export default function ImageToVectorPage() {
  const [source, setSource] = useState<RasterImage | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [doc, setDoc] = useState<VectorDoc | null>(null);
  const [quality, setQuality] = useState<Quality>('balanced');
  const [curves, setCurves] = useState(true);
  const [maxEdge, setMaxEdge] = useState(1100);
  const [outputWidth, setOutputWidth] = useState(4000);
  const [minArea, setMinArea] = useState(24);
  const [format, setFormat] = useState<OutputFormat>('svg');
  const [compare, setCompare] = useState<'vector' | 'source'>('vector');
  const [palette, setPalette] = useState<string[]>([]);
  const task = useTask();
  const objectUrl = useRef<string | null>(null);

  useEffect(() => {
    const current = source;
    return () => current?.bitmap.close();
  }, [source]);

  useEffect(
    () => () => {
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    },
    [],
  );

  // A traced document no longer matches its inputs once any of them change.
  useEffect(() => setDoc(null), [quality, curves, maxEdge, outputWidth, minArea, source]);

  const load = async (file: File) => {
    if (!isImageFile(file.name, file.type)) {
      toast.error('Use a JPG, PNG or WebP image.');
      return;
    }
    try {
      const image = await decodeImage(file, file.name);
      setSource(image);
      setDoc(null);
      task.cancel();
      task.reset();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = URL.createObjectURL(file);
      setPreviewUrl(objectUrl.current);
      const work = document.createElement('canvas');
      work.width = Math.min(400, image.width);
      work.height = Math.max(1, Math.round((work.width * image.height) / image.width));
      const context = ctx2d(work);
      context.drawImage(image.bitmap, 0, 0, work.width, work.height);
      setPalette(palettePreview(work, QUALITY[quality].colors));
    } catch {
      toast.error('That image could not be decoded.');
    }
  };

  const pickFile = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => input.files?.[0] && void load(input.files[0]);
    input.click();
  };

  const run = () => {
    if (!source) return;
    void task.run(async (report, signal) => {
      const raster = document.createElement('canvas');
      raster.width = source.width;
      raster.height = source.height;
      ctx2d(raster).drawImage(source.bitmap, 0, 0);
      const traced = await vectorizeCanvas(raster, {
        colors: QUALITY[quality].colors,
        detail: QUALITY[quality].detail,
        curves,
        maxEdge,
        minArea,
        outputWidth,
        signal,
        onProgress: (percent) => {
          if (signal.aborted) return;
          report(percent, percent < 45 ? 'Reading colours' : 'Tracing contours');
        },
      });
      if (signal.aborted) throw new Error('Cancelled');
      traced.title = source.name.replace(/\.[^.]+$/, '') || 'Traced artwork';
      traced.metadata = { ...(traced.metadata ?? {}), source: source.name, quality };
      setDoc(traced);
      setCompare('vector');
      setPalette(palettePreview(raster, QUALITY[quality].colors));
    });
  };

  const svg = useMemo(() => (doc ? toSvg(doc) : ''), [doc]);

  const exportFile = async () => {
    if (!doc) return;
    const name = slugName(doc.title || 'traced-artwork', 'vector', format);
    const blob =
      format === 'svg'
        ? new Blob([svg], { type: 'image/svg+xml' })
        : format === 'eps'
          ? new Blob([toEps(doc)], { type: 'application/postscript' })
          : new Blob([toPdf(doc) as unknown as BlobPart], { type: 'application/pdf' });
    try {
      const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [format] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
    }
  };

  const shapes = doc?.shapes.length ?? 0;

  return (
    <div className="fade-in">
      <PageHead
        icon="trace"
        title="Image to Vector"
        actions={
          source && (
            <Button
              size="sm"
              variant="quiet"
              icon="x"
              disabled={task.state.busy}
              onClick={() => {
                if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
                objectUrl.current = null;
                setSource(null);
                setDoc(null);
                setPreviewUrl(null);
                setPalette([]);
                task.cancel();
                task.reset();
              }}
            >
              Clear
            </Button>
          )
        }
      />

        <PlanGate tool="image-to-vector">
        <div className="split">
          <div className="stack">
            <Card flush>
              <CardHead
                title="Preview"
                icon="trace"
                actions={
                  doc && (
                    <>
                      <Badge tone="plain">{shapes} paths</Badge>
                      <Segmented
                        size="sm"
                        value={compare}
                        onChange={(value) => setCompare(value)}
                        options={[
                          { value: 'source', label: 'Source' },
                          { value: 'vector', label: 'Vector' },
                        ]}
                      />
                    </>
                  )
                }
              />
              <div className="card-body">
                <PreviewPane
                  checker
                  minHeight={340}
                  busy={task.state.busy}
                  scanLabel="Tracing the image"
                  caption={doc ? `${doc.width}×${doc.height} · ${shapes} paths` : source ? `${source.width}×${source.height}` : undefined}
                >
                  {!source ? (
                    <Dropzone
                      title="Drop an image to trace"
                      accept="image/*"
                      icon="image"
                      onFiles={(files) => void load(files[0])}
                    />
                  ) : (
                    <div className="trace-stage">
                      {compare === 'vector' && doc ? (
                        <div className="svg-preview" style={{ width: '100%' }} dangerouslySetInnerHTML={{ __html: svg }} />
                      ) : (
                        <img className="preview-media" src={previewUrl ?? undefined} alt="" />
                      )}
                    </div>
                  )}
                </PreviewPane>
                {source && !doc && (
                  <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
                    <Button size="sm" variant="quiet" icon="image" onClick={pickFile}>
                      Replace image
                    </Button>
                  </div>
                )}
              </div>
            </Card>

            {source && (
              <Card flush>
                <CardHead title="Source" icon="image" actions={<span className="tiny muted">{source.type || 'image'}</span>} />
                <div className="card-body">
                  <div className="row-between wrap" style={{ gap: 10 }}>
                    <div className="row" style={{ gap: 10 }}>
                      <span className="stock-thumb" style={{ width: 52, height: 40 }}>
                        {previewUrl && <img src={previewUrl} alt="" />}
                      </span>
                      <div className="col" style={{ gap: 1 }}>
                        <span className="small strong truncate" style={{ maxWidth: 320 }}>{source.name}</span>
                        <span className="tiny muted">{source.width}×{source.height} px</span>
                      </div>
                    </div>
                    <Button size="sm" variant="quiet" icon="refresh" onClick={pickFile}>
                      Replace
                    </Button>
                  </div>
                </div>
              </Card>
            )}

            {doc && (
              <Card flush>
                <CardHead
                  title="Save"
                  icon="download"
                  actions={<span className="tiny muted">{palette.length} colours</span>}
                />
                <div className="card-body">
                  <div className="col" style={{ gap: 10 }}>
                    <div className="row wrap" style={{ gap: 6 }}>
                      {FORMATS.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`chip${format === item.id ? ' is-on' : ''}`}
                          onClick={() => setFormat(item.id)}
                        >
                          {item.label}
                        </button>
                      ))}
                      <span className="spacer" />
                      <Button size="sm" variant="primary" icon="download" onClick={() => void exportFile()}>
                        Save {format.toUpperCase()}
                      </Button>
                    </div>
                    <div className="row wrap" style={{ gap: 6 }}>
                      {palette.map((colour, index) => (
                        <span key={`${colour}-${index}`} className="trace-swatch" title={colour} style={{ background: colour }} />
                      ))}
                    </div>
                  </div>
                </div>
              </Card>
            )}
          </div>

          <div className="stack">
            <Card>
              <div className="col" style={{ gap: 12 }}>
                <Field label="Trace quality">
                  <Select
                    value={quality}
                    onChange={(value) => setQuality(value as Quality)}
                    options={(Object.keys(QUALITY) as Quality[]).map((key) => ({ value: key, label: QUALITY[key].label }))}
                  />
                </Field>
                <Range
                  label="Trace size"
                  value={maxEdge}
                  min={500}
                  max={1600}
                  step={100}
                  onChange={setMaxEdge}
                  format={(value) => `${value} px`}
                />
                <Range
                  label="Minimum shape"
                  value={minArea}
                  min={4}
                  max={120}
                  step={2}
                  onChange={setMinArea}
                  format={(value) => `${value} px²`}
                />
                <Field label="Output width">
                  <Select
                    value={String(outputWidth)}
                    onChange={(value) => setOutputWidth(Number(value))}
                    options={[1000, 2000, 3000, 4000, 6000, 8000].map((value) => ({ value: String(value), label: `${value} px` }))}
                  />
                </Field>
                <Switch checked={curves} onChange={setCurves} label="Curve fitting" />
              </div>
            </Card>

            <RunPanel
              tool="image-to-vector"
              busy={task.state.busy}
              progress={task.state.progress}
              stage={task.state.stage}
              detail={task.state.detail}
              error={task.state.error}
              warnings={task.state.warnings}
              onRun={run}
              onCancel={task.cancel}
              label="Trace image"
              icon="trace"
              disabled={!source}
            />
          </div>
        </div>
        </PlanGate>
    </div>
  );
}
