import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon, type IconName } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Field, IconSelect, PageHead, Range, Select, Switch } from '../../components/ui';
import { PlatformLogo } from '../../components/PlatformLogo';
import { ExportBar, PlanGate, PreviewPane, RunPanel, useTask } from '../../components/toolkit';
import { canvasToBlob, ctx2d, makeCanvas, slugName } from '../../engine/image';
import { toEps, toPdf, toSvg, type VectorDoc } from '../../engine/vector';
import { PALETTE_PRESETS } from '../../engine/vectorOptions';
import { repeatMarkup, seamReport, tilePhysical, type SeamReport } from '../../lib/patternProof';
import {
  PATTERN_EXPORTS,
  PATTERN_FAMILIES,
  PATTERN_REPEATS,
  PATTERN_SCALES,
  PATTERN_TILES,
  PATTERN_VARIANTS,
  familyById,
  motifOptions,
  patternPrompt,
  type PatternFamilyId,
  type PatternRepeatId,
  type PatternScaleId,
} from '../../lib/patterns';
import { formatBytes, saveBlob } from '../../lib/platform';
import { PLATFORMS, type PlatformId } from '../../lib/platforms';
import { TECH_RULES } from '../../lib/stockCheck';
import { useToolState } from '../../lib/toolMemory';
import { nextPaint } from '../../lib/paint';
import { designAccountKey, freshDesignSeed } from '../../lib/unique';
import { zipBlobs } from '../../lib/zip';
import { useSession } from '../../state/session';
import { checkGate, useUsage } from '../../state/settings';
import { planLimits } from '../../lib/limits';
import { toast } from '../../state/ui';

/**
 * A repeat is sold on one promise: four copies of the tile join with no line. So
 * the page draws the tile, reads its own seam back out of the geometry
 * (`patternProof`) and shows that verdict beside the artwork — measured, not
 * asserted.
 */
const TOOL = 'seamless-patterns' as const;

/** Each repeat scale is a grid pitch, and the chip has to look like one. */
const SCALE_ICONS: Record<PatternScaleId, IconName> = {
  auto: 'shuffle',
  large: 'expand',
  medium: 'frame',
  small: 'grid',
  fine: 'list',
};

const PALETTE_OPTIONS: { value: string; label: string; icon?: IconName; swatch?: string[] }[] = [
  { value: '', label: 'Auto from the motif', icon: 'shuffle' },
  ...PALETTE_PRESETS.map((preset) => ({ value: preset.value, label: preset.label, swatch: preset.colours })),
];

interface Prefs {
  family: PatternFamilyId;
  motif: string;
  scale: PatternScaleId;
  paletteId: string;
  colours: number;
  ground: boolean;
  tile: number;
  raster: number;
  sheet: PatternRepeatId;
  variant: number;
  seed: number;
  view: 'tile' | 'repeat';
  guides: boolean;
}

const DEFAULTS: Omit<Prefs, 'seed'> = {
  family: 'floral',
  motif: '',
  scale: 'auto',
  paletteId: '',
  colours: 12,
  ground: true,
  tile: 4096,
  raster: 2048,
  sheet: '3',
  variant: 0,
  view: 'repeat',
  guides: false,
};

/** The composer is the largest module in the app and only the draw needs it. */
let composer: Promise<typeof import('../../engine/promptVector')> | null = null;
function loadComposer() {
  composer ??= import('../../engine/promptVector');
  return composer;
}

/**
 * Vectors scale, so a bigger PNG is a re-render of the paths rather than an
 * upscale of a bitmap: the root edge is rewritten and the browser rasterises at it.
 */
async function rasterise(markup: string, edge: number): Promise<HTMLCanvasElement> {
  const sized = markup
    .replace(/(<svg[^>]*?)\swidth="[\d.]+"/, `$1 width="${edge}"`)
    .replace(/(<svg[^>]*?)\sheight="[\d.]+"/, `$1 height="${edge}"`);
  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('The tile could not be drawn to a bitmap.'));
      element.src = url;
    });
    const canvas = makeCanvas(edge, edge);
    const context = ctx2d(canvas);
    context.drawImage(image, 0, 0, edge, edge);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function megapixels(edge: number): number {
  return (edge * edge) / 1_000_000;
}

interface LaneRow {
  id: PlatformId;
  state: 'pass' | 'warn' | 'fail';
  note: string;
}

/**
 * Each platform's published vector lane read against this artboard. Megapixels are
 * the only fact a generated tile settles by itself; the EPS dialect, layer names
 * and colour profile belong to the Technical Checker, which reads the real file.
 */
function laneFit(edge: number): LaneRow[] {
  const mp = megapixels(edge);
  const rows: LaneRow[] = [];
  for (const platform of PLATFORMS) {
    const rule = TECH_RULES[platform.id]?.vector;
    if (!rule) continue;
    const floor = rule.minMP ?? 0;
    const ceiling = rule.maxMP ?? Infinity;
    if (mp < floor) {
      rows.push({ id: platform.id, state: 'fail', note: `${platform.name} asks for ${floor}MP on the artboard. This tile is ${mp.toFixed(1)}MP — pick a larger artboard.` });
    } else if (mp > ceiling) {
      rows.push({ id: platform.id, state: 'warn', note: `${platform.name} caps its vector lane at ${ceiling}MP. This tile is ${mp.toFixed(1)}MP.` });
    } else {
      rows.push({ id: platform.id, state: 'pass', note: `${platform.name}: ${floor ? `${floor}MP floor` : 'no stated floor'}${Number.isFinite(ceiling) ? ` · ${ceiling}MP ceiling` : ''}. ${mp.toFixed(1)}MP fits.` });
    }
  }
  return rows;
}

function proofLines(report: SeamReport): { ok: boolean; text: string }[] {
  return [
    {
      ok: report.unpartnered === 0,
      text: report.unpartnered === 0
        ? `All ${report.crossing} motifs the border cuts return from the opposite side`
        : `${report.unpartnered} of ${report.crossing} motifs cut by the border never return`,
    },
    {
      ok: report.overhang === 0,
      text: report.overhang === 0
        ? 'No keyline hangs past the border without its copy'
        : `${report.overhang} strokes hang over the border with nothing to continue them`,
    },
    {
      ok: report.splitPaint === 0,
      text: report.splitPaint === 0
        ? `Each of the ${report.paired} wrapped motifs keeps one colour across the join`
        : `${report.splitPaint} wrapped motifs arrive in two different colours`,
    },
    {
      ok: report.halfDrop,
      text: report.halfDrop
        ? `The ${report.pitch} grid alternates on an even row count, so it stacks`
        : `The ${report.pitch || 'unrecorded'} grid has odd rows, so two shifted rows meet`,
    },
  ];
}

export default function SeamlessPatternsPage() {
  const userKey = useSession((s) => s.user?.id || s.user?.email);
  const accountKey = useMemo(() => designAccountKey(userKey), [userKey]);
  const [prefs, setPrefs] = useToolState<Prefs>(TOOL, () => ({ ...DEFAULTS, seed: freshDesignSeed(accountKey) }));
  const [cached, setCached] = useToolState<{ key: string; doc: VectorDoc } | null>(`${TOOL}:doc`, null);
  const [layouts, setLayouts] = useState<{ key: string; drafts: { svg: string; tileable: boolean }[] } | null>(null);
  const task = useTask(TOOL);
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const counts = useUsage((s) => s.counts);
  const consume = useUsage((s) => s.consume);
  const limits = planLimits(plan, planCode);
  const gate = useMemo(() => checkGate(TOOL, plan), [plan, counts]);
  const charged = useRef('');

  const patch = useCallback((next: Partial<Prefs>) => setPrefs((prev) => ({ ...prev, ...next })), [setPrefs]);
  const motif = prefs.motif.trim();
  const prompt = useMemo(() => patternPrompt({ family: prefs.family, motif, scale: prefs.scale }), [prefs.family, motif, prefs.scale]);
  const palette = useMemo(() => PALETTE_PRESETS.find((preset) => preset.value === prefs.paletteId)?.colours ?? [], [prefs.paletteId]);
  const designKey = `${prompt}|${prefs.tile}|${prefs.colours}|${prefs.paletteId}|${prefs.ground}|${prefs.variant}|${prefs.seed}`;
  /** The layout drafts stay comparable while only the variant moves. */
  const layoutKey = `${prompt}|${prefs.tile}|${prefs.colours}|${prefs.paletteId}|${prefs.ground}|${prefs.seed}`;
  const drafts = layouts && layouts.key === layoutKey ? layouts.drafts : [];
  const draw = useCallback(() => ({
    prompt,
    width: prefs.tile,
    height: prefs.tile,
    seed: prefs.seed,
    colors: prefs.colours,
    style: 'pattern' as const,
    palette,
    background: prefs.ground,
    variant: prefs.variant,
  }), [prompt, prefs.tile, prefs.seed, prefs.colours, prefs.ground, prefs.variant, palette]);
  const doc = cached?.key === designKey ? cached.doc : null;
  const proof = useMemo(() => (doc ? seamReport(doc) : null), [doc]);

  // The raster ceiling is a plan fact rather than a preference, so a size carried
  // over from a bigger plan is pulled back instead of failing at export time.
  useEffect(() => {
    if (prefs.raster > limits.image) setPrefs((prev) => ({ ...prev, raster: Math.max(1024, Math.min(prev.raster, limits.image)) }));
  }, [limits.image, prefs.raster, setPrefs]);

  useEffect(() => {
    void loadComposer();
  }, []);

  useEffect(() => {
    if (cached?.key === designKey) return;
    const options = draw();
    const timer = setTimeout(() => {
      void task.run(async (report, signal) => {
        const { generatePromptVector } = await loadComposer();
        if (signal.aborted) return;
        report(22, 'Drawing the tile');
        await nextPaint();
        const drawn = generatePromptVector(options);
        if (signal.aborted) return;
        report(78, 'Reading the seam');
        await nextPaint();
        const measured = seamReport(drawn);
        setCached({ key: designKey, doc: drawn });
        report(100, measured.tileable ? 'Seamless' : 'Seam needs a look', `${drawn.shapes.length} layers`);
      });
    }, 160);
    return () => clearTimeout(timer);
    // `task` stays out of the list: one draw per design, and the guard above is
    // what decides whether this design has been drawn already.
  }, [designKey, draw, cached, setCached]);

  const compareLayouts = () => {
    void task.run(async (report, signal) => {
      const { generatePromptVector } = await loadComposer();
      const options = draw();
      const candidates: { svg: string; tileable: boolean }[] = [];
      for (let index = 0; index < PATTERN_VARIANTS; index += 1) {
        if (signal.aborted) return;
        report(8 + (index / PATTERN_VARIANTS) * 84, `Layout ${index + 1} of ${PATTERN_VARIANTS}`);
        await nextPaint();
        const candidate = generatePromptVector({ ...options, variant: index });
        candidates.push({ svg: toSvg(candidate), tileable: seamReport(candidate).tileable });
      }
      setLayouts({ key: layoutKey, drafts: candidates });
      report(100, 'Layouts ready', `${candidates.length} arrangements of this motif`);
    });
  };

  const stem = `${motif || familyById(prefs.family).id}-seamless-pattern`;
  const rasterSize = () => Math.min(prefs.raster, limits.image);

  /**
   * The first export of a drawn design spends the daily allowance and every other
   * format of that same design is free, because a listing needs all of them.
   */
  const spend = (): boolean => {
    if (plan === 'pro' || charged.current === designKey) return true;
    if (!gate.allowed) {
      toast.error(gate.reason ?? 'Daily limit reached.');
      return false;
    }
    consume(TOOL);
    charged.current = designKey;
    return true;
  };

  const write = async (blob: Blob, name: string, label: string, extensions: string[]) => {
    const saved = await saveBlob(blob, name, [{ name: label, extensions }]);
    if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
  };

  const saveVector = async (format: 'svg' | 'eps' | 'ai') => {
    if (!doc || !spend()) return;
    const part: BlobPart = format === 'svg' ? toSvg(doc) : format === 'eps' ? toEps(doc) : (toPdf(doc) as unknown as BlobPart);
    const mime = format === 'svg' ? 'image/svg+xml' : format === 'eps' ? 'application/postscript' : 'application/pdf';
    await write(new Blob([part], { type: mime }), slugName(stem, `${prefs.tile}px`, format), format.toUpperCase(), [format]);
  };

  const savePng = async () => {
    if (!doc || !spend()) return;
    const edge = rasterSize();
    try {
      await write(await canvasToBlob(await rasterise(toSvg(doc), edge), 'image/png'), slugName(stem, `${edge}px`, 'png'), 'PNG', ['png']);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The tile could not be rasterised.');
    }
  };

  /** The sheet is one rasterised tile laid n × n, so the seam is exact rather than resampled. */
  const sheetCanvas = async (source: VectorDoc, n: number, edge: number) => {
    const cell = Math.max(1, Math.round(edge / n));
    const tile = await rasterise(toSvg(source), cell);
    const sheet = makeCanvas(cell * n, cell * n);
    const context = ctx2d(sheet, false);
    for (let row = 0; row < n; row += 1) {
      for (let column = 0; column < n; column += 1) context.drawImage(tile, column * cell, row * cell, cell, cell);
    }
    return { tile, sheet, cell };
  };

  const saveSheet = async () => {
    if (!doc || !spend()) return;
    const n = Number(prefs.sheet);
    try {
      const { sheet, cell } = await sheetCanvas(doc, n, rasterSize());
      await write(await canvasToBlob(sheet, 'image/png'), slugName(stem, `${n}x${n}-${cell * n}px`, 'png'), 'PNG', ['png']);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The repeat sheet could not be built.');
    }
  };

  const saveBundle = async () => {
    if (!doc || !spend()) return;
    const n = Number(prefs.sheet);
    try {
      const { tile, sheet } = await sheetCanvas(doc, n, rasterSize());
      const svg = toSvg(doc);
      const base = slugName(stem, `${prefs.tile}px`, '');
      await write(
        await zipBlobs([
          { name: `${base}.svg`, blob: new Blob([svg], { type: 'image/svg+xml' }) },
          { name: `${base}.eps`, blob: new Blob([toEps(doc)], { type: 'application/postscript' }) },
          { name: `${base}.ai`, blob: new Blob([toPdf(doc) as unknown as BlobPart], { type: 'application/pdf' }) },
          { name: `${base}.png`, blob: await canvasToBlob(tile, 'image/png') },
          { name: `${base}-sheet-${n}x${n}.png`, blob: await canvasToBlob(sheet, 'image/png') },
        ]),
        slugName(stem, `${prefs.tile}px-bundle`, 'zip'),
        'ZIP archive',
        ['zip'],
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The bundle could not be built.');
    }
  };

  const svg = useMemo(() => (doc ? toSvg(doc) : null), [doc]);
  const shown = useMemo(
    () => (doc && svg && prefs.view === 'repeat' ? repeatMarkup(svg, doc.width, doc.height, `${TOOL}-tile`) : svg),
    [doc, svg, prefs.view],
  );
  const physical = useMemo(() => (doc ? tilePhysical(doc.width, doc.height, 300) : null), [doc]);
  const fit = useMemo(() => laneFit(prefs.tile), [prefs.tile]);
  const weight = useMemo(() => (svg ? new Blob([svg]).size : 0), [svg]);

  return (
    <div className="fade-in">
      <PageHead
        icon="grid"
        title="Seamless Patterns"
        actions={
          <div className="row" style={{ gap: 6 }}>
            <Button size="sm" variant="quiet" icon="layers-2" onClick={compareLayouts} disabled={task.state.busy || !doc}>
              Compare layouts
            </Button>
            <Button size="sm" variant="primary" icon="shuffle" onClick={() => patch({ seed: freshDesignSeed(accountKey) })} disabled={task.state.busy}>
              New design
            </Button>
          </div>
        }
      />
      <PlanGate tool={TOOL}>
        <div className="tool-columns swap">
          <div className="stack">
            <Card flush>
              <CardHead
                title="Preview"
                icon="eye"
                actions={
                  <div className="segmented" role="group" aria-label="Preview">
                    <button type="button" aria-pressed={prefs.view === 'tile'} onClick={() => patch({ view: 'tile' })}>
                      <Icon name="frame" size={14} /> Tile
                    </button>
                    <button type="button" aria-pressed={prefs.view === 'repeat'} onClick={() => patch({ view: 'repeat' })}>
                      <Icon name="grid" size={14} /> Repeat
                    </button>
                    {prefs.view === 'repeat' && (
                      <button
                        type="button"
                        aria-pressed={prefs.guides}
                        title="Show where the seam falls"
                        onClick={() => patch({ guides: !prefs.guides })}
                      >
                        <Icon name="crop" size={14} /> Guides
                      </button>
                    )}
                  </div>
                }
              />
              <div className="card-body col" style={{ gap: 12 }}>
                <PreviewPane
                  flush
                  checker={!prefs.ground}
                  minHeight={380}
                  busy={task.state.busy}
                  scanLabel="Drawing the repeat"
                  caption={doc && physical
                    ? `${doc.width}×${doc.height}px · ${doc.shapes.length} layers · ${physical.cm.width.toFixed(1)}×${physical.cm.height.toFixed(1)}cm at 300dpi · ${formatBytes(weight)}`
                    : undefined}
                >
                  <div className="pattern-frame">
                    {shown ? (
                      <div className="svg-preview" dangerouslySetInnerHTML={{ __html: shown }} />
                    ) : (
                      <div className="vector-empty">
                        <Icon name="grid" size={30} />
                      </div>
                    )}
                    {prefs.guides && prefs.view === 'repeat' && (
                      <svg className="pattern-guides" viewBox="0 0 3 3" preserveAspectRatio="none" aria-hidden="true">
                        <line x1="1" y1="0" x2="1" y2="3" vectorEffect="non-scaling-stroke" />
                        <line x1="2" y1="0" x2="2" y2="3" vectorEffect="non-scaling-stroke" />
                        <line x1="0" y1="1" x2="3" y2="1" vectorEffect="non-scaling-stroke" />
                        <line x1="0" y1="2" x2="3" y2="2" vectorEffect="non-scaling-stroke" />
                      </svg>
                    )}
                  </div>
                </PreviewPane>

                {drafts.length > 1 && (
                  <div className="pattern-variants" role="group" aria-label="Other arrangements of this motif">
                    {drafts.map((entry, index) => (
                      <button
                        type="button"
                        key={index}
                        className={`pattern-variant${index === prefs.variant ? ' is-chosen' : ''}`}
                        aria-pressed={index === prefs.variant}
                        title={`Layout ${index + 1}${entry.tileable ? ' · seamless' : ' · check the seam'}`}
                        onClick={() => patch({ variant: index })}
                      >
                        <span dangerouslySetInnerHTML={{ __html: entry.svg }} />
                      </button>
                    ))}
                  </div>
                )}

                <ExportBar note={plan === 'pro' ? undefined : `${gate.remaining ?? 0} of ${gate.limit ?? 0} designs left today`}>
                  <Button size="sm" variant="primary" icon="file-svg" onClick={() => void saveVector('svg')} disabled={!doc || task.state.busy}>SVG</Button>
                  <Button size="sm" variant="default" icon="file-eps" onClick={() => void saveVector('eps')} disabled={!doc || task.state.busy}>EPS</Button>
                  <Button size="sm" variant="default" icon="file-ai" onClick={() => void saveVector('ai')} disabled={!doc || task.state.busy}>AI</Button>
                  <Button size="sm" variant="default" icon="download" onClick={() => void savePng()} disabled={!doc || task.state.busy}>PNG</Button>
                  <Button size="sm" variant="default" icon="grid" onClick={() => void saveSheet()} disabled={!doc || task.state.busy}>Sheet</Button>
                  <Button size="sm" variant="quiet" icon="folder" onClick={() => void saveBundle()} disabled={!doc || task.state.busy}>All files</Button>
                </ExportBar>
              </div>
            </Card>

            <Card flush>
              <CardHead
                title="Seam proof"
                icon="scan"
                actions={proof && (
                  <Badge tone={proof.tileable ? 'ok' : 'warn'} icon={proof.tileable ? 'check' : 'x'}>
                    {proof.tileable ? 'Joins on every edge' : `${proof.unpartnered + proof.overhang + proof.splitPaint} to fix`}
                  </Badge>
                )}
              />
              <div className="card-body col" style={{ gap: 10 }}>
                {!proof ? (
                  <p className="small muted">
                    The tile is measured as soon as it is drawn: every motif the border cuts has to arrive again
                    from the opposite side, in the same colour.
                  </p>
                ) : (
                  <>
                    <div className="checker-tally">
                      <span className="tally-chip">{proof.layers} motif layers</span>
                      <span className="tally-chip">{proof.crossing} cut by the border</span>
                      <span className="tally-chip">{proof.paired} wrapped in pairs</span>
                      <span className="tally-chip">{proof.pitch ? `grid ${proof.pitch}` : 'no grid recorded'}</span>
                      <span className={`tally-chip${proof.edgeTouch === 4 ? '' : ' is-warn'}`}>{proof.edgeTouch}/4 edges carry motif</span>
                    </div>
                    <div className="check-list">
                      {proofLines(proof).map((line) => (
                        <p key={line.text} className={`fit-line${line.ok ? '' : ' is-reason'}`}>
                          <Icon name={line.ok ? 'check' : 'x'} size={14} />
                          <span>{line.text}</span>
                        </p>
                      ))}
                    </div>
                    <p className="tiny muted">
                      Read from the paths in the file rather than from a picture of them, so the verdict cannot be
                      flattered by a background colour.
                    </p>
                  </>
                )}
              </div>
            </Card>
          </div>

          <div className="stack">
            <Card flush>
              <CardHead title="Subject" icon="flower" />
              <div className="card-body col" style={{ gap: 12 }}>
                <Field label="Family">
                  <IconSelect
                    value={prefs.family}
                    onChange={(value) => patch({ family: value as PatternFamilyId, motif: '' })}
                    options={PATTERN_FAMILIES.map((family) => ({ value: family.id, label: family.name, icon: family.icon, note: `${family.motifs.length} motifs` }))}
                    ariaLabel="Pattern family"
                  />
                </Field>
                <Field
                  label="Motif"
                  hint={motif ? `The tile is drawn from ${motif}.` : 'The family chooses, so a design is never limited to one motif.'}
                >
                  <div className="pattern-motifs">
                    {motifOptions(prefs.family).map((entry) => (
                      <button
                        type="button"
                        key={entry.value || 'any'}
                        className={`chip${motif === entry.value ? ' is-on' : ''}`}
                        onClick={() => patch({ motif: entry.value })}
                      >
                        {entry.label}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Repeat scale">
                  <IconSelect
                    value={prefs.scale}
                    onChange={(value) => patch({ scale: value as PatternScaleId })}
                    options={PATTERN_SCALES.map((entry) => ({ value: entry.id, label: entry.label, icon: SCALE_ICONS[entry.id], note: entry.note }))}
                    ariaLabel="Repeat scale"
                  />
                </Field>
              </div>
            </Card>

            <Card flush>
              <CardHead title="Colourway" icon="palette" />
              <div className="card-body col" style={{ gap: 12 }}>
                <Field label="Palette">
                  <IconSelect value={prefs.paletteId} onChange={(value) => patch({ paletteId: value })} options={PALETTE_OPTIONS} ariaLabel="Colour palette" />
                </Field>
                <Range
                  label="Colours"
                  min={4}
                  max={24}
                  step={1}
                  value={prefs.colours}
                  format={(value) => `${value} in the ramp`}
                  onChange={(value) => patch({ colours: value })}
                />
                <Switch
                  checked={prefs.ground}
                  onChange={(value) => patch({ ground: value })}
                  label="Solid ground"
                  hint="Off leaves the page plate out, so the repeat sits on a background of your own."
                />
              </div>
            </Card>

            <Card flush>
              <CardHead title="Files" icon="download" />
              <div className="card-body col" style={{ gap: 12 }}>
                <Field label="Vector artboard" hint={`${megapixels(prefs.tile).toFixed(1)}MP measured the way Adobe measures a vector.`}>
                  <Select
                    value={String(prefs.tile)}
                    onChange={(value) => patch({ tile: Number(value) })}
                    options={PATTERN_TILES.map((value) => ({ value: String(value), label: `${value}px · ${megapixels(value).toFixed(1)}MP` }))}
                  />
                </Field>
                <Field label="Raster size">
                  <IconSelect
                    value={String(prefs.raster)}
                    onChange={(value) => patch({ raster: Number(value) })}
                    options={PATTERN_EXPORTS.map((value) => ({
                      value: String(value),
                      label: `${value}px`,
                      icon: value > limits.image ? 'lock' : 'image',
                      note: value > limits.image ? 'Included with a larger plan' : undefined,
                      disabled: value > limits.image,
                    }))}
                    ariaLabel="Raster export size"
                  />
                </Field>
                <Field label="Repeat sheet">
                  <IconSelect
                    value={prefs.sheet}
                    onChange={(value) => patch({ sheet: value as PatternRepeatId })}
                    options={PATTERN_REPEATS.map((entry) => ({
                      value: entry.id,
                      label: entry.label,
                      icon: entry.n === 1 ? 'frame' : 'grid',
                      note: `${Math.round(rasterSize() / entry.n)}px per tile`,
                    }))}
                    ariaLabel="Repeat sheet layout"
                  />
                </Field>
                <div className="fit-grid" aria-label="Vector lane size rules">
                  {fit.map((row) => (
                    <span key={row.id} className={`fit-tile is-static is-${row.state}`} title={row.note}>
                      <PlatformLogo id={row.id} size={15} />
                    </span>
                  ))}
                </div>
                <p className="tiny muted">
                  A platform appears here when it publishes a vector lane, and the tile only has to clear the size
                  that lane states. Shape, layer names and colour profile are the Technical Checker's job.
                </p>
              </div>
            </Card>

            <Card flush>
              <CardHead title="Draw" icon="play" />
              <div className="card-body">
                <RunPanel
                  tool={TOOL}
                  busy={task.state.busy}
                  progress={task.state.progress}
                  stage={task.state.stage}
                  detail={task.state.detail}
                  error={task.state.error}
                  warnings={task.state.warnings}
                  onRun={() => patch({ seed: freshDesignSeed(accountKey) })}
                  onCancel={task.cancel}
                  label="Draw another repeat"
                  icon="shuffle"
                  hint="Every control redraws from the same seed, so a new motif or colourway keeps the design you are looking at."
                />
              </div>
            </Card>
          </div>
        </div>
      </PlanGate>
    </div>
  );
}
