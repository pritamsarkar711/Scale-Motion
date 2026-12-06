import { memo, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon, ratioIcon, type IconName } from '../../components/Icons';
import { Button, Card, CardHead, Field, IconSelect, PageHead, Range, Select, Switch, TextArea, TextInput } from '../../components/ui';
import { PlanGate, PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import type {
  ConceptSelection,
  ValidationReport,
  VectorAlternate,
} from '../../engine/vectorPipeline';
import { ICON_FAMILY_OPTIONS, iconSheetPrompt, PALETTE_PRESETS, parseColourList, SYMMETRY_OPTIONS, type VectorStyle, type VectorSymmetry } from '../../engine/vectorOptions';

/**
 * The composer is the largest module in the app, and a person who only wants to
 * read the controls should not wait for it. The section renders from the option
 * tables alone and the engine is fetched beside that paint, so the form is
 * usable while the drawing code is still arriving; `Generate` awaits the same
 * promise, so a fast click simply waits instead of failing.
 */
let engine: Promise<typeof import('../../engine/vectorPipeline')> | null = null;
function vectorEngine() {
  engine ??= import('../../engine/vectorPipeline');
  return engine;
}
import { toEps, toPdf, toSvg, type VectorDoc } from '../../engine/vector';
import { slugName } from '../../engine/image';
import { formatBytes, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { freshDesignSeed } from '../../lib/unique';
import { useSession } from '../../state/session';
import { useSettings } from '../../state/settings';
import {
  addHistory,
  clearHistory,
  deleteHistory,
  listHistory,
  type VectorHistoryEntry,
} from '../../lib/vectorStore';

type Format = 'eps' | 'svg' | 'ai';

/**
 * Every format renders the same document, so the choice lives with the export
 * rather than the page. AI is a PDF container that Illustrator opens natively;
 * it is not a proprietary Adobe file, so the label says what it is.
 */
const FORMATS: { value: Format; label: string; icon: IconName; mime: string; caption: string }[] = [
  { value: 'svg', label: 'SVG', icon: 'file-svg', mime: 'image/svg+xml', caption: 'Editable paths' },
  { value: 'eps', label: 'EPS', icon: 'file-eps', mime: 'application/postscript', caption: 'Print-ready vector' },
  { value: 'ai', label: 'AI', icon: 'file-ai', mime: 'application/pdf', caption: 'Illustrator-compatible' },
];

const FORMAT_BY_VALUE: Record<Format, (typeof FORMATS)[number]> = Object.fromEntries(
  FORMATS.map((entry) => [entry.value, entry]),
) as Record<Format, (typeof FORMATS)[number]>;

/** The frame shapes a stock vector is actually sold in. */
const VECTOR_RATIOS = ['1:1', '4:5', '3:4', '2:3', '4:3', '3:2', '16:9', '9:16'] as const;

/** Each arrangement reads as the shape it repeats. */
const SYMMETRY_ICONS: Record<VectorSymmetry, IconName> = {
  none: 'image',
  mirror: 'copy',
  'radial-3': 'aperture',
  'radial-4': 'diamond',
  'radial-6': 'flower',
  'radial-8': 'sun',
};

const PROMPT_PLACEHOLDER =
  'A vintage coffee roastery emblem, roasted-bean brown and cream, circular badge…';

function layerLabel(count: number): string {
  return `${count} ${count === 1 ? 'layer' : 'layers'}`;
}

const STYLE_OPTIONS: { value: VectorStyle; label: string; icon: IconName }[] = [
  { value: 'auto', label: 'Auto from prompt', icon: 'shuffle' },
  { value: 'emblem', label: 'Emblem', icon: 'diamond' },
  { value: 'botanical', label: 'Botanical', icon: 'flower' },
  { value: 'isometric', label: 'Isometric', icon: 'cube' },
  { value: 'celestial', label: 'Celestial', icon: 'sun' },
  { value: 'ribbon', label: 'Ribbon', icon: 'vector' },
  { value: 'terrain', label: 'Terrain', icon: 'mountain' },
  { value: 'poster', label: 'Poster', icon: 'frame' },
  { value: 'pattern', label: 'Pattern', icon: 'grid' },
];

const TOOL = 'vector-generator' as const;

const PALETTE_OPTIONS: { value: string; label: string; swatch?: string[] }[] = [
  { value: 'auto', label: 'Auto from prompt' },
  ...PALETTE_PRESETS.map((preset) => ({ value: preset.value, label: preset.label, swatch: preset.colours })),
  { value: 'custom', label: 'Custom HEX' },
];

/** The colours a run should paint with, in the order the composer expects. */
function chosenPalette(paletteId: string, brandColours: string): string[] {
  if (paletteId === 'custom') return parseColourList(brandColours).colours;
  return PALETTE_PRESETS.find((preset) => preset.value === paletteId)?.colours ?? [];
}

/** Serialises a document once, in every supported format, for the export batch. */
function encode(doc: VectorDoc, format: Format): Blob {
  if (format === 'eps') return new Blob([toEps(doc)], { type: FORMAT_BY_VALUE.eps.mime });
  if (format === 'svg') return new Blob([toSvg(doc)], { type: FORMAT_BY_VALUE.svg.mime });
  return new Blob([toPdf(doc) as unknown as BlobPart], { type: FORMAT_BY_VALUE.ai.mime });
}

const HistoryThumb = memo(function HistoryThumb({ doc }: { doc: VectorDoc }) {
  // Path strings are expensive to rebuild. Memoising each thumbnail keeps
  // progress updates and inspector edits from re-serialising the whole history.
  const markup = useMemo(() => toSvg(doc), [doc]);
  return <span dangerouslySetInnerHTML={{ __html: markup }} />;
});

function whenLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Recently';
  }
}

export default function VectorGeneratorPage() {
  const [format, setFormat] = useState<Format>('eps');
  const info = FORMAT_BY_VALUE[format];
  const navigate = useNavigate();
  const [prompt, setPrompt] = useState('');
  const [aspect, setAspect] = useState<(typeof VECTOR_RATIOS)[number]>('1:1');
  const [size, setSize] = useState('3000');
  const [colors, setColors] = useState('12');
  const [detail, setDetail] = useState(1.4);
  const [style, setStyle] = useState<VectorStyle>('auto');
  const [symmetry, setSymmetry] = useState<VectorSymmetry>('none');
  const [iconCount, setIconCount] = useState(0);
  const [paletteId, setPaletteId] = useState('auto');
  const [brandColours, setBrandColours] = useState('');
  const typedColours = useMemo(() => parseColourList(brandColours), [brandColours]);
  const [background, setBackground] = useState(true);
  // The prompt classifier picks the best internal look; no model picker is
  // exposed, so people only see artwork styles.
  const [modelId] = useState('auto');
  const [pipeline, setPipeline] = useState<{
    selection: ConceptSelection;
    validation: ValidationReport;
    passes: number;
  } | null>(null);
  const accountKey = useSession((s) => s.user?.id || s.user?.email || 'guest');
  const memoryMode = useSettings((s) => s.memoryMode);
  const [doc, setDoc] = useState<VectorDoc | null>(null);
  const [generated, setGenerated] = useState(false);
  // The layouts this run produced. Session-only: the strip is a choice between
  // artworks made from one seed, and history already keeps the one that shipped.
  const [alternates, setAlternates] = useState<VectorAlternate[]>([]);
  const [chosenRank, setChosenRank] = useState(0);
  const [picking, setPicking] = useState(false);
  const [history, setHistory] = useState<VectorHistoryEntry[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const task = useTask(TOOL);
  // The power mode decides how much composition work is safe to ask for; the
  // Alternates control chooses within that ceiling rather than overriding it.
  const alternateCeiling = memoryMode === 'eco' ? 3 : memoryMode === 'quality' ? 6 : 4;
  const [alternateChoice, setAlternateChoice] = useState(0);
  const alternateCount = Math.min(alternateChoice || (memoryMode === 'quality' ? 5 : 4), alternateCeiling);
  const pipelineBudget = useMemo(() => ({ maxPasses: Math.max(0, alternateCount - 2) }), [alternateCount]);
  // An icon prompt is the only case where the sheet size is a decision the
  // seller has to make, so the control appears for it and for nothing else.
  const iconFamily = iconSheetPrompt(prompt);
  const storageKey = 'scalmo:vector-gen';

  // Warm the composer while the person reads the controls. Awaiting it here
  // rather than in `run` means the first `Generate` click does not pay for the
  // download, and a click that beats it simply waits on the same promise.
  useEffect(() => {
    void vectorEngine();
  }, []);

  // One artwork survives every format switch, which is the point of the merged
  // tool: the design is generated once and written out three ways.
  useEffect(() => {
    let live = true;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const saved = JSON.parse(raw) as {
          prompt?: string;
          doc?: VectorDoc | null;
          aspect?: typeof aspect;
          size?: string;
          colors?: string;
          detail?: number;
          style?: VectorStyle;
          symmetry?: VectorSymmetry;
          iconCount?: number;
          paletteId?: string;
          brandColours?: string;
          background?: boolean;
          modelId?: string;
          format?: Format;
        };
        if (saved.prompt) setPrompt(saved.prompt);
        if (saved.aspect) setAspect(saved.aspect);
        if (saved.size) setSize(saved.size);
        if (saved.colors) setColors(saved.colors);
        if (typeof saved.detail === 'number') setDetail(saved.detail);
        if (saved.style) setStyle(saved.style);
        if (saved.symmetry && SYMMETRY_OPTIONS.some((option) => option.value === saved.symmetry)) setSymmetry(saved.symmetry);
        if (saved.paletteId && PALETTE_OPTIONS.some((option) => option.value === saved.paletteId)) setPaletteId(saved.paletteId);
        if (typeof saved.iconCount === 'number' && ICON_FAMILY_OPTIONS.some((option) => option.value === String(saved.iconCount))) setIconCount(saved.iconCount);
        if (saved.brandColours) setBrandColours(saved.brandColours);
        if (typeof saved.background === 'boolean') setBackground(saved.background);
        if (saved.format && saved.format in FORMAT_BY_VALUE) setFormat(saved.format);
        if (saved.doc && Array.isArray(saved.doc.shapes)) {
          setDoc(saved.doc);
          setGenerated(true);
        }
      }
    } catch {
      /* ignore a corrupt or oversized snapshot */
    }
    if (live) setHydrated(true);
    return () => { live = false; };
  }, [storageKey]);

  useEffect(() => {
    if (!hydrated) return;
    const snapshot = { prompt, doc, generated, aspect, size, colors, detail, style, symmetry, iconCount, paletteId, brandColours, background, modelId, format };
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(snapshot));
    } catch {
      try {
        sessionStorage.setItem(storageKey, JSON.stringify({ ...snapshot, doc: null }));
      } catch {
        /* session storage is optional */
      }
    }
  }, [hydrated, storageKey, prompt, doc, generated, aspect, size, colors, detail, style, symmetry, iconCount, paletteId, brandColours, background, modelId, format]);

  useEffect(() => {
    let live = true;
    listHistory()
      .then((rows) => { if (live) setHistory(rows); })
      .catch(() => { if (live) setHistory([]); });
    return () => { live = false; };
  }, []);

  const refreshHistory = async () => {
    try {
      setHistory(await listHistory());
    } catch {
      /* local storage can be unavailable in private windows */
    }
  };

  const dimensions = () => {
    const [w, h] = aspect.split(':').map(Number);
    const edge = Number(size);
    return {
      width: w >= h ? edge : Math.round((edge * w) / h),
      height: w >= h ? Math.round((edge * h) / w) : edge,
    };
  };

  const run = () => {
    const output = dimensions();
    void task.run(async (report, signal) => {
      const { runVectorPipeline } = await vectorEngine();
      const seed = freshDesignSeed(accountKey);
      let lastTick = 0;
      let lastStage = '';
      const progress = (percent: number, stage: string, detailText?: string) => {
        // The tracer emits fine-grained percentages. Repainting the inspector
        // on every tick steals frames from the trace itself.
        const now = performance.now();
        // The buyer wants one number, not a running commentary on which internal
        // stage is busy. The stage still gates the throttle, so a real jump in the
        // work repaints immediately instead of waiting out the interval.
        if (stage === lastStage && percent < 100 && now - lastTick < 70) return;
        lastTick = now;
        lastStage = stage;
        void detailText;
        report(percent, '');
      };
      const pipelineResult = await runVectorPipeline({
        prompt,
        width: output.width,
        height: output.height,
        colors: Number(colors),
        detail,
        style,
        symmetry,
        background,
        seed,
        modelId: modelId === 'auto' ? undefined : modelId,
        palette: chosenPalette(paletteId, brandColours),
        iconCount: iconCount || undefined,
        maxPasses: pipelineBudget.maxPasses,
        signal,
        onProgress: progress,
      });
      if (signal.aborted) return;
      const result: VectorDoc = pipelineResult.doc;
      setPipeline({
        selection: pipelineResult.selection,
        validation: pipelineResult.validation,
        passes: pipelineResult.passes,
      });
      setAlternates(pipelineResult.alternates ?? []);
      setChosenRank(pipelineResult.alternates?.[0]?.rank ?? 0);
      const measured = pipelineResult.validation;
      for (const issue of measured.issues.slice(0, 4)) task.warn(issue);
      report(100, 'Vector ready', `${result.shapes.length} layers`);
      setDoc(result);
      setGenerated(true);
      try {
        await addHistory(format, prompt, result);
        await refreshHistory();
      } catch {
        /* generation still succeeds when history cannot be stored */
      }
    });
  };

  // Choosing a different layout is not a lesser path: the alternate goes through
  // the same finishing the winner did — prune, arrange, reference raster, colour
  // list, validation — so what ships was validated as itself, not by proxy.
  const choose = (alternate: VectorAlternate) => {
    const selection = pipeline?.selection;
    if (!selection || alternate.rank === chosenRank) return;
    void task.run(async (report, signal) => {
      setPicking(true);
      try {
        const { finishConcept } = await vectorEngine();
        const finished = await finishConcept({
          concept: alternate.concept,
          selection,
          prompt,
          colors: Number(colors),
          symmetry,
          candidate: { rank: alternate.rank, count: alternates.length, score: alternate.score, scores: alternate.scores },
          signal,
          onProgress: report,
        });
        if (signal.aborted) return;
        setDoc(finished.doc);
        setChosenRank(alternate.rank);
        setPipeline((current) => (current ? { ...current, validation: finished.validation } : current));
        const measured = finished.validation;
        for (const issue of measured.issues.slice(0, 4)) task.warn(issue);
        report(100, 'Layout ready', `${finished.doc.shapes.length} layers · layout ${alternate.rank} of ${alternates.length}`);
        try {
          await addHistory(format, prompt, finished.doc);
          await refreshHistory();
        } catch {
          /* the artwork still changes when history cannot be stored */
        }
      } finally {
        setPicking(false);
      }
    });
  };

  const clear = () => {
    task.cancel();
    task.reset();
    setDoc(null);
    setGenerated(false);
    setPipeline(null);
    setAlternates([]);
    setChosenRank(0);
    setPrompt('');
    toast.info('Cleared. Describe a new artwork when you are ready.');
  };

  const restore = (entry: VectorHistoryEntry) => {
    setDoc(entry.doc);
    setGenerated(true);
    setPipeline(null);
    setAlternates([]);
    setChosenRank(0);
    setPrompt(entry.prompt);
    setFormat(entry.format);
    toast.ok('Artwork restored from this history');
  };

  const removeEntry = async (entry: VectorHistoryEntry) => {
    try {
      await deleteHistory(entry.id);
      await refreshHistory();
      toast.ok('History entry deleted');
    } catch {
      toast.error('That history entry could not be deleted.');
    }
  };

  const wipeHistory = async () => {
    try {
      await clearHistory();
      setHistory([]);
      toast.ok('History cleared');
    } catch {
      toast.error('History could not be cleared.');
    }
  };

  const validationBlocked = Boolean(pipeline && !pipeline.validation.ok);

  const save = async (chosen: Format = format, force = false) => {
    if (!doc) return null;
    if (validationBlocked && !force) {
      toast.error('Validation flagged this trace. Use Export anyway if you want to keep it.');
      return null;
    }
    const base = slugName(prompt || doc.title || 'scalmo-vector', chosen, chosen);
    try {
      const saved = await saveBlob(encode(doc, chosen), base, [
        { name: chosen === 'ai' ? 'AI (Illustrator-compatible)' : chosen.toUpperCase(), extensions: [chosen] },
      ]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? base}`);
      return saved;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
      return null;
    }
  };

  /** Writes the identical document to all three formats, keeping the base name. */
  const saveAll = async (force = false) => {
    if (!doc) return;
    if (validationBlocked && !force) {
      toast.error('Validation flagged this trace. Use Export anyway if you want to keep it.');
      return;
    }
    let written = 0;
    for (const entry of FORMATS) {
      const saved = await save(entry.value, true);
      if (saved && !saved.canceled) written += 1;
    }
    if (written) toast.ok(`Exported ${written} ${written === 1 ? 'file' : 'files'} of this design`);
  };

  // Serialising the document is the most expensive render-time operation on
  // this page. It must happen when the artwork changes, not on every progress
  // tick or control change.
  const svg = useMemo(() => (doc ? toSvg(doc) : null), [doc]);
  const stats = useMemo(() => (doc ? { paths: doc.shapes.length, bytes: encode(doc, format).size } : null), [doc, format]);

  return (
    <div className="fade-in vector-generator-page">
      <PageHead
        icon="vector-file"
        title="Vector Generator"
        actions={
          <div className="row wrap" style={{ gap: 6 }}>
            {doc && (
              <Button size="sm" variant="quiet" icon="x" onClick={clear} aria-label="Clear artwork" title="Clear" />
            )}
            <Button
              size="sm"
              variant="quiet"
              icon="pen"
              aria-label="Open in Studio"
              title="Open in Vector Studio"
              disabled={!doc}
              onClick={() => {
                if (!doc) return;
                try {
                  sessionStorage.setItem('scalmo:vector-doc', JSON.stringify(doc));
                  sessionStorage.removeItem('scalmo:vector');
                  navigate('/app/vector-studio');
                } catch {
                  try {
                    sessionStorage.setItem('scalmo:vector', toSvg(doc));
                    navigate('/app/vector-studio');
                  } catch {
                    toast.error('This artwork is too large for the editor. Save the SVG and import it instead.');
                  }
                }
              }}
            />
            {validationBlocked && (
              <Button
                size="sm"
                variant="quiet"
                icon="download"
                onClick={() => void save(format, true)}
                aria-label="Export anyway"
                title="Export anyway"
              />
            )}
            <Button
              size="sm"
              variant="quiet"
              icon="layers-2"
              disabled={!doc || validationBlocked}
              onClick={() => void saveAll()}
              aria-label="Export all formats"
              title="Export SVG, EPS and AI"
            />
            <Button
              size="sm"
              variant="primary"
              icon="download"
              disabled={!doc || validationBlocked}
              onClick={() => void save()}
              aria-label={`Download ${info.label}`}
              title={validationBlocked ? 'Review validation before downloading' : `Download ${info.label}`}
            />
          </div>
        }
      />
      <PlanGate tool={TOOL}>
        <div className="tool-columns">
          <div className="stack">
          <Card flush>
            <CardHead title="Prompt" icon="message" />
            <div className="card-body">
              <TextArea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder={PROMPT_PLACEHOLDER}
                style={{ minHeight: 118 }}
                aria-label="Vector artwork prompt"
              />
            </div>
          </Card>

          <Card flush>
            <CardHead title="Design" icon="sliders" />
            <div className="card-body col" style={{ gap: 14 }}>
              <Field label="Style">
                <IconSelect
                  value={style}
                  onChange={(value) => setStyle(value as VectorStyle)}
                  options={STYLE_OPTIONS}
                  ariaLabel="Artwork style"
                />
              </Field>
              <Field label="Arrange">
                <IconSelect
                  value={symmetry}
                  onChange={(value) => setSymmetry(value as VectorSymmetry)}
                  options={SYMMETRY_OPTIONS.map((entry) => ({ ...entry, icon: SYMMETRY_ICONS[entry.value] }))}
                  ariaLabel="Arrange"
                />
              </Field>
              {alternateCeiling > 3 && (
                <Field label="Alternates">
                  <Select
                    value={String(alternateCount)}
                    onChange={(value) => setAlternateChoice(Number(value))}
                    options={Array.from({ length: alternateCeiling - 2 }, (_, index) => ({
                      value: String(index + 3),
                      label: String(index + 3),
                    }))}
                  />
                </Field>
              )}
              {iconFamily && (
                <Field label="Family size">
                  <Select
                    value={String(iconCount)}
                    onChange={(value) => setIconCount(Number(value))}
                    options={ICON_FAMILY_OPTIONS}
                  />
                </Field>
              )}
              <Field label="Palette">
                <IconSelect value={paletteId} onChange={setPaletteId} options={PALETTE_OPTIONS} ariaLabel="Colour palette" />
              </Field>
              {paletteId === 'custom' && (
                <Field label="Brand colours">
                  <TextInput
                    value={brandColours}
                    onChange={(event) => setBrandColours(event.target.value)}
                    placeholder="#1d2a24, #f4efe3, #d9773f"
                    aria-label="Custom HEX colours"
                  />
                  {typedColours.rejected.length > 0 && (
                    <span className="tiny" style={{ color: 'var(--danger)' }}>
                      Not a colour: {typedColours.rejected.join(', ')}
                    </span>
                  )}
                </Field>
              )}
            </div>
          </Card>

          <Card flush>
            <CardHead title="Output" icon="frame" />
            <div className="card-body col" style={{ gap: 14 }}>
              <Field label="Format">
                <IconSelect
                  value={format}
                  onChange={(value) => setFormat(value as Format)}
                  options={FORMATS.map((entry) => ({ value: entry.value, label: entry.label, icon: entry.icon, note: entry.caption }))}
                  ariaLabel="Download format"
                />
              </Field>
              <Field label="Aspect">
                <IconSelect
                  value={aspect}
                  onChange={(value) => setAspect(value as typeof aspect)}
                  options={VECTOR_RATIOS.map((value) => ({ value, label: value, icon: ratioIcon(value) }))}
                  ariaLabel="Frame ratio"
                />
              </Field>
              <Field label="Size">
                <Select value={size} onChange={setSize} options={[2000, 3000, 4000, 5000].map((value) => ({ value: String(value), label: `${value} px` }))} />
              </Field>
              <Field label="Colours">
                <Select value={colors} onChange={setColors} options={[6, 8, 10, 12, 16, 20, 24].map((value) => ({ value: String(value), label: String(value) }))} />
              </Field>
              <Range label="Detail" min={0.4} max={3.2} step={0.1} value={detail} format={(value) => value.toFixed(1)} onChange={setDetail} />
              <Switch checked={background} onChange={setBackground} label="Background" />
            </div>
          </Card>

          <Card flush>
            <CardHead title="Generate" icon="play" />
            <div className="card-body">
              <RunPanel
                tool={TOOL}
                busy={task.state.busy}
                progress={task.state.progress}
                stage={task.state.stage}
                detail={task.state.detail}
                error={task.state.error}
                warnings={task.state.warnings}
                onRun={run}
                onCancel={task.cancel}
                label="Generate artwork"
                icon="vector-file"
                disabled={!prompt.trim() || (paletteId === 'custom' && typedColours.colours.length === 0)}
              />
            </div>
          </Card>

          </div>

          <div className="stack">
          <Card flush>
            <CardHead title="Preview" icon={info.icon} />
            <div className="card-body">
              <PreviewPane
                checker={!background}
                minHeight={420}
                busy={task.state.busy}
                scanLabel={picking ? 'Preparing the alternate layout' : 'Generating vector artwork'}
                caption={generated && doc && stats ? `${doc.width}×${doc.height} · ${layerLabel(stats.paths)} · ${info.label} · ${formatBytes(stats.bytes)}` : undefined}
              >
                {svg ? (
                  <div className="svg-preview vector-stage" dangerouslySetInnerHTML={{ __html: svg }} />
                ) : (
                  <div className="vector-empty">
                    <Icon name={info.icon} size={30} />
                  </div>
                )}
              </PreviewPane>
              {alternates.length > 1 && (
                <div className="vector-alternates" role="group" aria-label="Other layouts from this run">
                  {alternates.map((entry) => (
                    <button
                      type="button"
                      key={entry.rank}
                      className={`vector-alternate${entry.rank === chosenRank ? ' is-chosen' : ''}`}
                      onClick={() => void choose(entry)}
                      aria-pressed={entry.rank === chosenRank}
                      title={`Layout ${entry.rank} · ${Math.round(entry.score.total * 100)}/100`}
                    >
                      <HistoryThumb doc={entry.doc} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Card>

          <Card flush>
            <CardHead
              title="History"
              icon="clock"
              actions={history.length ? <Button size="sm" variant="quiet" icon="trash" onClick={() => void wipeHistory()} aria-label="Clear history" title="Clear history" /> : undefined}
            />
            <div className="card-body">
              {history.length === 0 ? (
                <div className="studio-empty">
                  <span className="small muted">No history yet</span>
                </div>
              ) : (
                <div className="vector-history">
                  {history.map((entry) => (
                    <div key={entry.id} className="vector-history-row">
                      <button type="button" className="vector-history-thumb" onClick={() => restore(entry)} aria-label={`Restore ${entry.prompt || 'artwork'}`}>
                        <HistoryThumb doc={entry.doc} />
                      </button>
                      <button type="button" className="vector-history-copy" onClick={() => restore(entry)}>
                        <span className="row-title truncate">{entry.prompt || entry.doc.title || 'Untitled artwork'}</span>
                        <span className="row-sub">{whenLabel(entry.createdAt)} · {layerLabel(entry.doc.shapes.length)}</span>
                      </button>
                      <Button size="sm" variant="quiet" icon="trash" aria-label="Delete history entry" onClick={() => void removeEntry(entry)} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
          </div>
        </div>
      </PlanGate>
    </div>
  );
}
