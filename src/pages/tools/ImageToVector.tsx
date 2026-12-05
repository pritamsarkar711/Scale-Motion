import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  CardHead,
  Dropzone,
  Field,
  IconSelect,
  PageHead,
  Range,
  Segmented,
  Select,
  Switch,
} from '../../components/ui';
import type { IconName } from '../../components/Icons';
import { PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { ctx2d, decodeImage, slugName, type RasterImage } from '../../engine/image';
import { toEps, toPdf, toSvg, type VectorDoc } from '../../engine/vector';
import { palettePreview, vectorizeCanvas } from '../../engine/vectorize';
import { prefersVtracer, traceImageToVector, VTRACE_MAX_EDGE } from '../../engine/traceVtracer';
import { foldSpeckleLayers, nameColourLayers, separateDocElements } from '../../engine/vectorGeometry';
import { docInkShare, sourceInkShare, traceLooksFaithful } from '../../engine/fidelity';
import { releaseCanvas, traceEdgeFor } from '../../engine/performance';
import { useSettings } from '../../state/settings';
import { isImageFile, saveBlob } from '../../lib/platform';
import { useToolState } from '../../lib/toolMemory';
import { toast } from '../../state/ui';

function layerLabel(count: number): string {
  return `${count} ${count === 1 ? 'layer' : 'layers'}`;
}

type OutputFormat = 'svg' | 'eps' | 'ai';
type Quality = 'logo' | 'line' | 'clean' | 'product' | 'balanced' | 'detailed' | 'photo';

const QUALITY_ICONS: Record<Quality, IconName> = {
  logo: 'diamond',
  line: 'pen',
  clean: 'eraser',
  product: 'cube',
  balanced: 'sliders',
  detailed: 'scan',
  photo: 'aperture',
};

const QUALITY: Record<
  Quality,
  { colors: number; detail: number; label: string; minArea: number; maxEdge: number; removeBg: boolean; curves: boolean; smoothing: number; closeGaps: boolean }
> = {
  logo: { colors: 4, detail: 0.7, label: 'Logo', minArea: 8, maxEdge: 1800, removeBg: true, curves: true, smoothing: 0.78, closeGaps: true },
  line: { colors: 2, detail: 0.8, label: 'Line art', minArea: 10, maxEdge: 1800, removeBg: true, curves: true, smoothing: 0.72, closeGaps: true },
  clean: { colors: 6, detail: 1.1, label: 'Clean', minArea: 16, maxEdge: 2000, removeBg: true, curves: true, smoothing: 0.68, closeGaps: false },
  product: { colors: 8, detail: 1.3, label: 'Product cut-out', minArea: 10, maxEdge: 2000, removeBg: true, curves: true, smoothing: 0.64, closeGaps: false },
  balanced: { colors: 10, detail: 1.6, label: 'Balanced', minArea: 8, maxEdge: 2200, removeBg: false, curves: true, smoothing: 0.58, closeGaps: false },
  detailed: { colors: 16, detail: 2.2, label: 'Detailed', minArea: 5, maxEdge: 2600, removeBg: false, curves: true, smoothing: 0.48, closeGaps: false },
  photo: { colors: 24, detail: 3.0, label: 'Photo', minArea: 3, maxEdge: 3000, removeBg: false, curves: true, smoothing: 0.38, closeGaps: false },
};

const FORMATS: { id: OutputFormat; label: string; icon: IconName }[] = [
  { id: 'svg', label: 'SVG', icon: 'file-svg' },
  { id: 'eps', label: 'EPS', icon: 'file-eps' },
  { id: 'ai', label: 'AI', icon: 'file-ai' },
];

export default function ImageToVectorPage() {
  const navigate = useNavigate();
  const [source, setSource] = useToolState<RasterImage | null>('i2v:source', null);
  const [previewUrl, setPreviewUrl] = useToolState<string | null>('i2v:preview', null);
  const [doc, setDoc] = useToolState<VectorDoc | null>('i2v:doc', null);
  const [quality, setQuality] = useState<Quality>('clean');
  const [colours, setColours] = useState(6);
  const [curves, setCurves] = useState(true);
  const [smooth, setSmooth] = useState(true);
  const [removeBackground, setRemoveBackground] = useState(true);
  const [bgTolerance] = useState(30);
  const [maxEdge, setMaxEdge] = useState(2000);
  const [outputWidth, setOutputWidth] = useState(4000);
  const [minArea, setMinArea] = useState(16);
  const [smoothing, setSmoothing] = useState(0.68);
  const [closeGaps, setCloseGaps] = useState(false);
  const memoryMode = useSettings((s) => s.memoryMode);
  const [format, setFormat] = useState<OutputFormat>('svg');
  const [compare, setCompare] = useState<'vector' | 'source'>('vector');
  const [palette, setPalette] = useToolState<string[]>('i2v:palette', []);
  const task = useTask('image-to-vector');
  const objectUrl = useRef<string | null>(null);

  // A restored preview keeps its blob URL alive across route changes.
  useEffect(() => {
    objectUrl.current = previewUrl;
  }, [previewUrl]);

  // A traced document no longer matches its inputs once any of them change.
  const lastInputs = useRef({ quality, colours, curves, smooth, smoothing, closeGaps, removeBackground, bgTolerance, maxEdge, outputWidth, minArea, source });
  useEffect(() => {
    const previous = lastInputs.current;
    if (
      previous.quality === quality &&
      previous.colours === colours &&
      previous.curves === curves &&
      previous.smooth === smooth &&
      previous.smoothing === smoothing &&
      previous.closeGaps === closeGaps &&
      previous.removeBackground === removeBackground &&
      previous.bgTolerance === bgTolerance &&
      previous.maxEdge === maxEdge &&
      previous.outputWidth === outputWidth &&
      previous.minArea === minArea &&
      previous.source === source
    ) {
      return;
    }
    lastInputs.current = { quality, colours, curves, smooth, smoothing, closeGaps, removeBackground, bgTolerance, maxEdge, outputWidth, minArea, source };
    setDoc(null);
  }, [quality, colours, curves, smooth, smoothing, closeGaps, removeBackground, bgTolerance, maxEdge, outputWidth, minArea, source]);

  const load = async (file: File) => {
    if (!isImageFile(file.name, file.type)) {
      toast.error('Use a JPG, PNG or WebP image.');
      return;
    }
    try {
      const image = await decodeImage(file, file.name);
      source?.bitmap.close();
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
      setPalette(palettePreview(work, colours));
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
      try {
        const edge = traceEdgeFor(maxEdge, memoryMode);
        let traced: VectorDoc | null = null;
        const vtracerTrace = () =>
          traceImageToVector(raster, {
            colors: colours,
            detail: QUALITY[quality].detail,
            smoothing,
            mode: curves ? 'spline' : 'polygon',
            speckle: smooth ? 2 : 0,
            maxEdge: edge,
            outputWidth,
            removeBorder: removeBackground,
            borderTolerance: bgTolerance,
            // The white plate under the artwork is load-bearing. Dropping it so a
            // transparent PNG keeps its cut-outs measured 41.25 mean dE against
            // 4.44, with coverage falling from 95% to 58.7%: the WASM module reads
            // an alpha hole as nothing to trace rather than as paper. Cut-out
            // shapes come back through the border step instead.
            background: true,
            signal,
            onProgress: (percent) => {
              if (signal.aborted) return;
              report(
                Math.min(94, 6 + percent * 0.88),
                percent < 60 ? 'Separating colours' : percent < 96 ? 'Fitting curves' : 'Finishing paths',
              );
            },
          });
        const legacy = () =>
          vectorizeCanvas(raster, {
            colors: colours,
            detail: QUALITY[quality].detail,
            curves,
            smooth,
            smoothing,
            mergeLayers: false,
            closeGaps,
            removeBackground,
            backgroundTolerance: bgTolerance,
            maxEdge: edge,
            minArea,
            outputWidth,
            signal,
            onProgress: (percent) => {
              if (signal.aborted) return;
              report(percent, percent < 45 ? 'Reading colours' : percent < 95 ? 'Tracing contours' : 'Merging colour layers');
            },
          });
        if (prefersVtracer(raster)) {
          try {
            traced = await vtracerTrace();
            // Every VTracer contour stays its own object. Merging nearby paths
            // produced one uneditable blob per colour, which is exactly what
            // this tool must not do.
            report(96, 'Separating elements');
          } catch (error) {
            if (signal.aborted) throw error;
            traced = null;
          }
        }
        // Smooth photographic gradients and unusual files stay on the proven
        // contour tracer; this is also the safety net if the worker fails.
        if (!traced) traced = await legacy();
        // A trace can come back complete-looking and empty. Measured on a
        // downloaded logo, the contour route returned 20.2% of the ink the
        // source carried, and on a twelve-icon sheet the WASM route returned
        // 73.8% against the contour route's 97.6%. Neither would have been
        // visible except as a file with most of the artwork gone, so the paint
        // is measured and the other engine gets one honest chance.
        const ink = sourceInkShare(raster);
        if (!traceLooksFaithful(ink, docInkShare(traced))) {
          const other = prefersVtracer(raster) ? await legacy().catch(() => null) : await vtracerTrace().catch(() => null);
          if (other && docInkShare(other) > docInkShare(traced)) traced = other;
          else if (!other) task.warn('Some fine detail may be missing from this trace.');
        }
        if (signal.aborted) throw new Error('Cancelled');
        // Colour layers keep the file small, but a sheet of logos or stickers
        // must arrive as separate editable elements rather than six giant
        // compound layers. Folding small fragments keeps the dock usable.
        const folded = foldSpeckleLayers(
          separateDocElements(traced, {
            minAreaRatio: 0.00035,
            maxPerLayer: 96,
            maxExtra: Math.min(720, Math.max(80, colours * 40)),
            foldSmall: true,
          }),
        );
        // Labels settle after the fold so the dock and Illustrator agree on which
        // colour a layer belongs to and which piece of it it is.
        const separated = { ...folded, shapes: nameColourLayers(folded.shapes) };
        separated.title = source.name.replace(/\.[^.]+$/, '') || 'Traced artwork';
        separated.metadata = { ...(traced.metadata ?? {}), source: source.name, quality, elements: String(separated.shapes.length) };
        for (const note of separated.notes ?? []) task.warn(note);
        setDoc(separated);
        setCompare('vector');
        setPalette(palettePreview(raster, colours));
      } finally {
        releaseCanvas(raster);
      }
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
  // The source quantiser is only a plan; the traced document is what the saved
  // file contains. Quoting the plan as "4 colours" while the artwork carries
  // seven paints is the kind of claim the master prompt forbids.
  const fileColours = useMemo(() => {
    const seen: string[] = [];
    for (const shape of doc?.shapes ?? []) {
      for (const paint of [shape.fill, shape.stroke]) {
        const colour = paint && paint !== 'none' ? paint.toLowerCase() : '';
        if (colour && !seen.includes(colour)) seen.push(colour);
      }
    }
    return seen;
  }, [doc]);
  const swatches = fileColours.length ? fileColours : palette;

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
                source?.bitmap.close();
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

        <div className="tool-columns swap">
          <div className="stack">
            <Card flush>
              <CardHead
                title="Preview"
                icon="trace"
                actions={
                  doc && (
                    <>
                      <Badge tone="plain">{layerLabel(shapes)}</Badge>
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
                  caption={doc ? `${doc.width}×${doc.height} · ${layerLabel(shapes)}` : source ? `${source.width}×${source.height}` : undefined}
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
                        <img className="preview-media" src={previewUrl ?? undefined} alt={source?.name ?? 'Imported image'} />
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
                        {previewUrl && <img src={previewUrl} alt={source.name} />}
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
                  actions={<span className="tiny muted">{swatches.length} colours</span>}
                />
                <div className="card-body">
                  <div className="col" style={{ gap: 10 }}>
                    <Field label="Format">
                      <IconSelect
                        value={format}
                        onChange={(value) => setFormat(value as OutputFormat)}
                        options={FORMATS.map((item) => ({ value: item.id, label: item.label, icon: item.icon }))}
                        ariaLabel="Vector output format"
                      />
                    </Field>
                    <div className="row wrap" style={{ gap: 6 }}>
                      <Button
                        size="sm"
                        variant="quiet"
                        icon="pen"
                        onClick={() => {
                          try {
                            try {
                              sessionStorage.setItem('scalmo:vector-doc', JSON.stringify(doc));
                              sessionStorage.removeItem('scalmo:vector');
                            } catch {
                              sessionStorage.setItem('scalmo:vector', toSvg(doc));
                            }
                            navigate('/app/vector-studio');
                          } catch {
                            toast.error('This artwork is too large for the editor. Save the SVG and import it instead.');
                          }
                        }}
                      >
                        Studio
                      </Button>
                      <Button size="sm" variant="primary" icon="download" onClick={() => void exportFile()}>
                        Save {format.toUpperCase()}
                      </Button>
                    </div>
                    <div className="row wrap" style={{ gap: 6 }}>
                      {swatches.map((colour, index) => (
                        <span key={`${colour}-${index}`} className="trace-swatch" title={colour} style={{ background: colour }} />
                      ))}
                    </div>
                  </div>
                </div>
              </Card>
            )}
          </div>

          <div className="stack">
            <Card flush>
              <CardHead title="Preset" icon="sliders" />
              <div className="card-body">
                <IconSelect
                  value={quality}
                  onChange={(value) => {
                    const next = value as Quality;
                    setQuality(next);
                    setColours(QUALITY[next].colors);
                    setMinArea(QUALITY[next].minArea);
                    setMaxEdge(QUALITY[next].maxEdge);
                    setRemoveBackground(QUALITY[next].removeBg);
                    setCurves(QUALITY[next].curves);
                    setSmoothing(QUALITY[next].smoothing);
                    setCloseGaps(QUALITY[next].closeGaps);
                    setSmooth(true);
                  }}
                  options={(Object.keys(QUALITY) as Quality[]).map((key) => ({
                    value: key,
                    label: QUALITY[key].label,
                    icon: QUALITY_ICONS[key],
                  }))}
                  ariaLabel="Vector preset"
                />
              </div>
            </Card>

            <Card flush>
              <CardHead title="Tracing" icon="trace" />
              <div className="card-body col" style={{ gap: 14 }}>
                <Range
                  label="Colours"
                  value={colours}
                  min={2}
                  max={32}
                  step={1}
                  onChange={setColours}
                  format={(value) => `${value}`}
                />
                <Range
                  label="Trace detail"
                  value={maxEdge}
                  min={500}
                  max={3600}
                  step={100}
                  onChange={setMaxEdge}
                  format={(value) => {
                    const settings = traceEdgeFor(value, memoryMode);
                    const capped = Math.min(settings, VTRACE_MAX_EDGE);
                    return `${capped} px${capped < value ? (settings < value ? ' · capped in Settings' : ' · tracer ceiling') : ''}`;
                  }}
                />
                <Range
                  label="Minimum shape"
                  value={minArea}
                  min={2}
                  max={120}
                  step={2}
                  onChange={setMinArea}
                  format={(value) => `${value} px²`}
                />
                <Range
                  label="Curve smoothing"
                  value={Math.round(smoothing * 100)}
                  min={0}
                  max={100}
                  step={2}
                  onChange={(value) => setSmoothing(value / 100)}
                  format={(value) => `${value}%`}
                />
                <Field label="Output width">
                  <Select
                    value={String(outputWidth)}
                    onChange={(value) => setOutputWidth(Number(value))}
                    options={[1000, 2000, 3000, 4000, 6000, 8000].map((value) => ({ value: String(value), label: `${value} px` }))}
                  />
                </Field>
              </div>
            </Card>

            <Card flush>
              <CardHead title="Cleanup" icon="filter" />
              <div className="card-body">
                <Switch checked={removeBackground} onChange={setRemoveBackground} label="Remove background" />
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
    </div>
  );
}
