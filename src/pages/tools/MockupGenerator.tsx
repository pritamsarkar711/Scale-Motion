import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icons';
import { Badge, Button, Card, CardHead, Dropzone, Field, IconSelect, PageHead, Switch } from '../../components/ui';
import { PlatformLogo } from '../../components/PlatformLogo';
import { ExportBar, PlanGate, PreviewPane, QualityControl, RunPanel, useTask } from '../../components/toolkit';
import { canvasToBlob, ctx2d, decodeImage, makeCanvas, slugName } from '../../engine/image';
import { renderMockup } from '../../engine/mockup';
import { releaseCanvas } from '../../engine/performance';
import { toSvg } from '../../engine/vector';
import { mulberry32, pick } from '../../lib/random';
import {
  MOCKUP_SCENES,
  MOCKUP_SIZES,
  aspectForRatio,
  aspectsFor,
  cameraFor,
  faceReach,
  materialsFor,
  planScene,
  rgbHex,
  roomsFor,
  sceneById,
  sheetFor,
  sizeById,
  type MockupExportId,
  type MockupSceneId,
} from '../../lib/mockups';
import type { PixelBuffer } from '../../engine/warp';
import { PATTERN_FAMILIES, patternPrompt } from '../../lib/patterns';
import { PLATFORMS, type PlatformId } from '../../lib/platforms';
import { TECH_RULES } from '../../lib/stockCheck';
import { formatBytes, saveBlob } from '../../lib/platform';
import { saveBlobToFolder } from '../../lib/outputFolder';
import { currentOutputFolder } from '../../state/outputFolder';
import { useToolState } from '../../lib/toolMemory';
import { nextPaint } from '../../lib/paint';
import { designAccountKey, freshDesignSeed } from '../../lib/unique';
import { zipBlobs } from '../../lib/zip';
import { useSession } from '../../state/session';
import { checkGate, useSettings, useUsage } from '../../state/settings';
import { planLimits } from '../../lib/limits';
import { toast } from '../../state/ui';

/**
 * Photographing a design on a product.
 *
 * The geometry is proven in `lib/mockups.ts` and the painting lives in
 * `engine/mockup.ts`, so this page only has to hold the seller's choices, decode
 * their artwork once, and hand both to the renderer at whatever size the export
 * needs. The composition is identical at every size, which is what lets the
 * preview stay cheap while the file goes out at 5400px.
 */
const TOOL = 'mockup-generator' as const;

/** Angles offered in one go: enough for a listing carousel, few enough to stay quick. */
const SHOTS = 6;
/** Neighbouring seeds must not read as the same photograph, so they are spread apart. */
const ANGLE_STEP = 104729;
const THUMB_EDGE = 320;
/** A 1080px preview face never needs more than this, and the buffer is kept in RAM. */
const ART_EDGE = 3072;
const DESIGN_ACCEPT = '.png,.jpg,.jpeg,.webp,.svg,.tif,.tiff,.bmp,.avif';
const DESIGN_MAX = 40 * 1024 * 1024;
const DESIGN_STACK = 12;
/** The preview stays at listing-thumbnail size even on the biggest export rung. */
const PREVIEW_EDGE = 1080;
/**
 * A six-angle pack is six full sheets in one run. The top rung would hold roughly
 * a hundred megabytes of pixel buffers per frame, so the pack stops at the rung
 * below it; a single export still goes as large as the plan allows.
 */
const ANGLES_CAP = 4050;

const seedAt = (base: number, angle: number) => base + angle * ANGLE_STEP;

/** Re-lay a sheet at another long edge, keeping its proportions. */
function sized(sheet: { width: number; height: number }, longEdge: number) {
  const ratio = sheet.width / sheet.height;
  return ratio >= 1
    ? { width: longEdge, height: Math.round(longEdge / ratio) }
    : { width: Math.round(longEdge * ratio), height: longEdge };
}

/**
 * Artwork as pixels. An SVG arrives through the same `decodeImage` path the rest of
 * the app uses, which is the one place that knows Chromium will not build an
 * ImageBitmap directly from a vector.
 */
async function pixelsOf(file: File, edge: number): Promise<PixelBuffer> {
  const image = await decodeImage(file, file.name);
  try {
    const scale = Math.min(1, edge / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = makeCanvas(width, height);
    const context = ctx2d(canvas);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image.bitmap, 0, 0, width, height);
    const sheet = context.getImageData(0, 0, width, height);
    releaseCanvas(canvas);
    return { data: sheet.data, width, height };
  } finally {
    image.bitmap.close();
  }
}

/** The composer is the largest module in the app and only the fallback design needs it. */
let composer: Promise<typeof import('../../engine/promptVector')> | null = null;
function loadComposer() {
  composer ??= import('../../engine/promptVector');
  return composer;
}

interface Design {
  id: string;
  name: string;
  size: number;
  file: File;
  url: string;
}

interface Prefs {
  scene: MockupSceneId;
  aspect: string;
  room: string;
  material: string;
  size: string;
  seed: number;
  angle: number;
  roomShown: boolean;
}

const DEFAULTS: Omit<Prefs, 'seed'> = {
  scene: 'frame',
  aspect: '3:4',
  room: 'studio',
  material: 'oak',
  size: 'print',
  angle: 0,
  roomShown: true,
};

/** Which photo lanes this sheet would pass, read from the same table the Checker uses. */
interface LaneRow {
  id: PlatformId;
  state: 'pass' | 'warn' | 'fail';
  note: string;
}

function laneFit(sheet: { width: number; height: number }, roomShown: boolean): LaneRow[] {
  const mp = (sheet.width * sheet.height) / 1_000_000;
  const rows: LaneRow[] = [];
  for (const platform of PLATFORMS) {
    const rule = TECH_RULES[platform.id]?.raster;
    if (!rule) continue;
    if (!roomShown && rule.noAlpha) {
      rows.push({ id: platform.id, state: 'fail', note: `${platform.name} refuses transparency in its photo lane. Turn the room back on, or flatten the file.` });
      continue;
    }
    const floor = rule.minMP ?? 0;
    const ceiling = rule.maxMP ?? Infinity;
    if (rule.minEdge && Math.min(sheet.width, sheet.height) < rule.minEdge) {
      rows.push({ id: platform.id, state: 'fail', note: `${platform.name} wants a ${rule.minEdge}px edge. This sheet is ${Math.min(sheet.width, sheet.height)}px.` });
    } else if (mp < floor) {
      rows.push({ id: platform.id, state: 'fail', note: `${platform.name} asks for ${floor}MP. This sheet is ${mp.toFixed(1)}MP — pick a larger export.` });
    } else if (mp > ceiling) {
      rows.push({ id: platform.id, state: 'warn', note: `${platform.name} caps its photo lane at ${ceiling}MP. This sheet is ${mp.toFixed(1)}MP.` });
    } else {
      rows.push({ id: platform.id, state: 'pass', note: `${platform.name}: ${floor ? `${floor}MP floor` : 'no stated floor'}${Number.isFinite(ceiling) ? ` · ${ceiling}MP ceiling` : ''}. ${mp.toFixed(1)}MP fits.` });
    }
  }
  return rows;
}

function coverageLines(
  reach: { width: number; height: number; share: number },
  placed: number,
  hasArt: boolean,
  roomShown: boolean,
): { ok: boolean; text: string }[] {
  return [
    {
      ok: hasArt ? placed > 0 : true,
      text: hasArt
        ? placed > 0
          ? `${(placed / 1000).toFixed(0)}k pixels of the design sit on the product`
          : 'The design fell outside the product, so nothing was placed'
        : 'No design loaded yet: the product is photographed empty',
    },
    {
      ok: reach.share >= 12,
      text: `The design covers ${reach.share}% of the sheet, so it stays readable as a thumbnail`,
    },
    {
      ok: reach.width >= 4,
      text: `Prints ${reach.width}×${reach.height}in at 300ppi without resampling the design`,
    },
    {
      ok: roomShown,
      text: roomShown
        ? 'The room is painted, so the file is a finished photograph'
        : 'The room is off, so the product ships on transparency',
    },
  ];
}

export default function MockupGeneratorPage() {
  const userKey = useSession((s) => s.user?.id || s.user?.email);
  const accountKey = useMemo(() => designAccountKey(userKey), [userKey]);
  const [prefs, setPrefs] = useToolState<Prefs>(TOOL, () => ({ ...DEFAULTS, seed: freshDesignSeed(accountKey) }));
  const [designs, setDesigns] = useToolState<Design[]>('mockup:designs', []);
  const [chosen, setChosen] = useToolState<string>('mockup:chosen', '');
  const [cached, setCached] = useToolState<{ id: string; buffer: PixelBuffer } | null>('mockup:art', null);
  const [strip, setStrip] = useState<{ angle: number; url: string }[]>([]);
  const [placed, setPlaced] = useState(0);
  const task = useTask(TOOL);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const decoding = useRef('');
  const quality = useSettings((s) => s.jpegQuality);
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const counts = useUsage((s) => s.counts);
  const consume = useUsage((s) => s.consume);
  const limits = planLimits(plan, planCode);
  const gate = useMemo(() => checkGate(TOOL, plan), [plan, counts]);
  const charged = useRef('');

  const patch = useCallback((next: Partial<Prefs>) => setPrefs((prev) => ({ ...prev, ...next })), [setPrefs]);
  const scene = sceneById(prefs.scene);
  const design = designs.find((entry) => entry.id === chosen) ?? designs[0] ?? null;
  const designId = design?.id ?? '';
  const artwork = useMemo(() => (cached && cached.id === designId ? { buffer: cached.buffer } : null), [cached, designId]);
  const artDims = cached && cached.id === designId ? cached.buffer : null;

  const shotSeed = seedAt(prefs.seed, prefs.angle);
  const camera = useMemo(() => cameraFor(scene, mulberry32(shotSeed)), [scene, shotSeed]);
  const previewSheet = useMemo(
    () => sized(sheetFor(scene, prefs.size), Math.min(PREVIEW_EDGE, limits.image)),
    [scene, prefs.size, limits.image],
  );
  const exportSheet = useMemo(
    () => sized(sheetFor(scene, prefs.size), Math.min(sizeById(prefs.size).edge, limits.image)),
    [scene, prefs.size, limits.image],
  );
  const shown = useMemo(
    () => planScene({ scene: prefs.scene, aspect: prefs.aspect, room: prefs.room, material: prefs.material, camera, ...previewSheet }),
    [prefs.scene, prefs.aspect, prefs.room, prefs.material, camera, previewSheet],
  );
  // Measured off the sheet that is actually written, not the preview: the preview is a
  // third of the export's edge, so quoting print inches from it understates the file.
  const exportPlan = useMemo(
    () => planScene({ scene: prefs.scene, aspect: prefs.aspect, room: prefs.room, material: prefs.material, camera, ...exportSheet }),
    [prefs.scene, prefs.aspect, prefs.room, prefs.material, camera, exportSheet],
  );
  const reach = useMemo(() => faceReach(exportPlan, 300), [exportPlan]);
  const fit = useMemo(() => laneFit(exportSheet, prefs.roomShown), [exportSheet, prefs.roomShown]);
  const recipe = `${designId}|${prefs.scene}|${prefs.aspect}|${prefs.room}|${prefs.material}|${prefs.seed}|${prefs.angle}`;

  /** A product is only photographed on a wall, a desk or a floor that suits it. */
  const pickScene = (next: MockupSceneId) => {
    const target = sceneById(next);
    const rooms = roomsFor(target);
    const materials = materialsFor(target);
    const aspects = aspectsFor(target);
    patch({
      scene: next,
      angle: 0,
      room: rooms.some((entry) => entry.id === prefs.room) ? prefs.room : rooms[0].id,
      material: materials.some((entry) => entry.id === prefs.material) ? prefs.material : materials[0].id,
      aspect: aspects.some((entry) => entry.id === prefs.aspect) ? prefs.aspect : target.sheet,
    });
  };

  const addDesigns = (incoming: File[]) => {
    const usable = incoming.filter((file) => file.size <= DESIGN_MAX);
    if (usable.length < incoming.length) toast.error(`${incoming.length - usable.length} file${incoming.length - usable.length === 1 ? '' : 's'} skipped: over ${formatBytes(DESIGN_MAX)}.`);
    const room = DESIGN_STACK - designs.length;
    if (usable.length > room) toast.error(`The stack holds ${DESIGN_STACK} designs, so the last ${Math.max(0, usable.length - room)} were skipped.`);
    const batch = usable.slice(0, Math.max(0, room));
    if (!batch.length) return;
    const made: Design[] = batch.map((file) => ({
      id: `${file.name}-${file.size}`,
      name: file.name,
      size: file.size,
      file,
      url: URL.createObjectURL(file),
    }));
    setDesigns((prev) => [...prev.filter((entry) => !made.some((fresh) => fresh.id === entry.id)), ...made]);
    if (!designs.some((entry) => entry.id === chosen)) setChosen(made[0].id);
  };

  const removeDesign = (id: string) => {
    const gone = designs.find((entry) => entry.id === id);
    if (gone) URL.revokeObjectURL(gone.url);
    const left = designs.filter((entry) => entry.id !== id);
    setDesigns(left);
    if (cached?.id === id) setCached(null);
    if (chosen === id) setChosen(left[0]?.id ?? '');
  };

  /**
   * A design with no artwork behind it is a normal thing to want to see, so the
   * composer draws a repeat and feeds it back through the same decode path as an
   * upload rather than as a second kind of artwork.
   */
  const generateDesign = () => {
    void task.run(async (report, signal) => {
      const { generatePromptVector } = await loadComposer();
      if (signal.aborted) return;
      report(24, 'Drawing a design');
      await nextPaint();
      const random = mulberry32(freshDesignSeed(accountKey));
      const family = pick(random, PATTERN_FAMILIES);
      const motif = pick(random, family.motifs);
      const doc = generatePromptVector({
        prompt: patternPrompt({ family: family.id, motif }),
        width: 2048,
        height: 2048,
        seed: Math.abs(Math.trunc(random() * 1_000_000_000)) || 1,
        colors: 12,
        style: 'pattern',
      });
      if (signal.aborted) return;
      report(76, 'Turning it into artwork');
      await nextPaint();
      addDesigns([new File([toSvg(doc)], `${motif}-design.svg`, { type: 'image/svg+xml' })]);
      report(100, 'Design ready', `${family.name} · ${motif}`);
    });
  };

  useEffect(() => {
    if (!design) {
      decoding.current = '';
      if (cached) setCached(null);
      return;
    }
    if (cached?.id === design.id || decoding.current === design.id) return;
    decoding.current = design.id;
    let live = true;
    void pixelsOf(design.file, ART_EDGE)
      .then((buffer) => {
        if (!live) return;
        decoding.current = '';
        setCached({ id: design.id, buffer });
        // The shape chips promise the proportions of the artwork, so the decoded file
        // picks the rung: a square print stretched over a portrait frame is the classic
        // tell of a fake mockup, and nothing else on the page would notice.
        patch({ aspect: aspectForRatio(sceneById(prefs.scene), buffer.width / buffer.height).id });
      })
      .catch(() => {
        if (!live) return;
        decoding.current = '';
        toast.error(`${design.name} could not be opened as artwork.`);
      });
    return () => {
      live = false;
    };
  }, [design, cached, setCached]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const timer = setTimeout(() => {
      setPlaced(renderMockup(canvas, shown, artwork, { seed: shotSeed, backdrop: prefs.roomShown }).placed);
    }, 70);
    return () => clearTimeout(timer);
  }, [shown, artwork, shotSeed, prefs.roomShown]);

  const photograph = useCallback(
    async (angle: number, sheet: { width: number; height: number }, format: MockupExportId) => {
      const seed = seedAt(prefs.seed, angle);
      const canvas = makeCanvas(sheet.width, sheet.height);
      try {
        const shot = planScene({
          scene: prefs.scene,
          aspect: prefs.aspect,
          room: prefs.room,
          material: prefs.material,
          camera: cameraFor(sceneById(prefs.scene), mulberry32(seed)),
          ...sheet,
        });
        // A JPEG has no place to put transparency, so it always carries the room.
        renderMockup(canvas, shot, artwork, { seed, backdrop: format === 'jpg' ? true : prefs.roomShown });
        return await canvasToBlob(canvas, format === 'jpg' ? 'image/jpeg' : 'image/png', quality);
      } finally {
        releaseCanvas(canvas);
      }
    },
    [prefs.seed, prefs.scene, prefs.aspect, prefs.room, prefs.material, prefs.roomShown, artwork, quality],
  );

  // The angle strip arrives one render at a time so the page never stalls on it.
  useEffect(() => {
    const urls: string[] = [];
    let live = true;
    setStrip([]);
    const timer = setTimeout(() => {
      void (async () => {
        const sheet = sized(previewSheet, THUMB_EDGE);
        for (let angle = 0; angle < SHOTS; angle += 1) {
          if (!live) break;
          const blob = await photograph(angle, sheet, 'png');
          const url = URL.createObjectURL(blob);
          if (!live) {
            URL.revokeObjectURL(url);
            break;
          }
          urls.push(url);
          setStrip((prev) => [...prev, { angle, url }]);
          await nextPaint();
        }
      })();
    }, 140);
    return () => {
      live = false;
      clearTimeout(timer);
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [photograph, previewSheet]);

  useEffect(() => {
    if (sizeById(prefs.size).edge <= limits.image) return;
    const fits = MOCKUP_SIZES.filter((entry) => entry.edge <= limits.image);
    const rung = fits.at(-1) ?? MOCKUP_SIZES[0];
    if (rung.id !== prefs.size) setPrefs((prev) => ({ ...prev, size: rung.id }));
  }, [limits.image, prefs.size, setPrefs]);

  const stem = `${design?.name || prefs.scene}-mockup`;

  /** The first export of a shot spends the allowance; its other formats are free. */
  const spend = (): boolean => {
    if (plan === 'pro' || charged.current === recipe) return true;
    if (!gate.allowed) {
      toast.error(gate.reason ?? 'Daily limit reached.');
      return false;
    }
    consume(TOOL);
    charged.current = recipe;
    return true;
  };

  const write = async (blob: Blob, name: string, label: string, extensions: string[]) => {
    const folder = currentOutputFolder();
    try {
      const saved: { canceled?: boolean; name?: string } = folder
        ? { name: (await saveBlobToFolder(folder, blob, name)).name }
        : await saveBlob(blob, name, [{ name: label, extensions }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The file could not be written.');
    }
  };

  const saveOne = (format: MockupExportId) => {
    if (!spend()) return;
    void task.run(async (report) => {
      report(34, format === 'jpg' ? 'Flattening the room' : 'Rendering the shot');
      await nextPaint();
      const blob = await photograph(prefs.angle, exportSheet, format);
      await write(blob, slugName(stem, `${prefs.scene}-${exportSheet.width}x${exportSheet.height}`, format), format.toUpperCase(), [format]);
      report(100, 'Saved', `${exportSheet.width}×${exportSheet.height}px`);
    });
  };

  const saveAngles = () => {
    if (!spend()) return;
    void task.run(async (report, signal) => {
      const files: { name: string; blob: Blob }[] = [];
      for (let angle = 0; angle < SHOTS; angle += 1) {
        if (signal.aborted) return;
        report(4 + (angle / SHOTS) * 90, `Angle ${angle + 1} of ${SHOTS}`);
        await nextPaint();
        const sheet = sized(exportSheet, Math.min(Math.max(exportSheet.width, exportSheet.height), ANGLES_CAP));
        files.push({ name: slugName(stem, `${prefs.scene}-${String(angle + 1).padStart(2, '0')}`, 'png'), blob: await photograph(angle, sheet, 'png') });
      }
      await write(
        await zipBlobs(files),
        slugName(stem, `${prefs.scene}-${SHOTS}-angles`, 'zip'),
        'ZIP archive',
        ['zip'],
      );
      report(100, 'Saved', `${files.length} angles of one design`);
    });
  };

  const blocked = fit.filter((row) => row.state === 'fail').length;

  return (
    <div className="fade-in">
      <PageHead
        icon="cube"
        title="Mockup Generator"
        actions={
          <div className="row" style={{ gap: 6 }}>
            <Button
              size="sm"
              variant="primary"
              icon="aperture"
              onClick={() => patch({ seed: freshDesignSeed(accountKey), angle: 0 })}
              disabled={task.state.busy}
            >
              New shot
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
                actions={<Badge tone={artwork ? 'ok' : 'warn'} icon={artwork ? 'check' : 'x'}>{artwork ? design?.name ?? 'Design' : 'No design yet'}</Badge>}
              />
              <div className="card-body col" style={{ gap: 12 }}>
                <PreviewPane
                  flush
                  checker={!prefs.roomShown}
                  minHeight={380}
                  busy={task.state.busy}
                  scanLabel="Photographing the product"
                  caption={`${previewSheet.width}×${previewSheet.height}px · ${scene.name} · design covers ${reach.share}% of the sheet`}
                >
                  <div className="mockup-frame">
                    <canvas ref={canvasRef} width={previewSheet.width} height={previewSheet.height} />
                  </div>
                </PreviewPane>

                <div className="mockup-strip" role="group" aria-label="Angles photographed from this design">
                  {strip.map((shot) => (
                    <button
                      type="button"
                      key={shot.angle}
                      className={`mockup-shot${shot.angle === prefs.angle ? ' is-chosen' : ''}`}
                      aria-pressed={shot.angle === prefs.angle}
                      title={`Angle ${shot.angle + 1}`}
                      onClick={() => patch({ angle: shot.angle })}
                    >
                      <img src={shot.url} alt="" />
                    </button>
                  ))}
                  {task.state.busy && strip.length === 0 && <span className="tiny muted">Photographing angles…</span>}
                </div>

                <ExportBar note={plan === 'pro' ? undefined : `${gate.remaining ?? 0} of ${gate.limit ?? 0} designs left today`}>
                  <Button size="sm" variant="primary" icon="image" onClick={() => saveOne('png')} disabled={task.state.busy} title="PNG keeps the transparency when the room is off">PNG</Button>
                  <Button size="sm" variant="default" icon="landscape" onClick={() => saveOne('jpg')} disabled={task.state.busy} title="JPG is always photographed with the room">JPG</Button>
                  <Button size="sm" variant="quiet" icon="folder" onClick={saveAngles} disabled={task.state.busy} title={`All ${SHOTS} angles in one archive, up to ${ANGLES_CAP}px`}>All angles</Button>
                </ExportBar>
              </div>
            </Card>

            <Card flush>
              <CardHead title="How it lands" icon="scan" />
              <div className="card-body col" style={{ gap: 10 }}>
                <div className="checker-tally">
                  <span className="tally-chip">{exportSheet.width}×{exportSheet.height}px export</span>
                  <span className="tally-chip">{artDims ? `${artDims.width}×${artDims.height}px artwork` : 'no artwork loaded'}</span>
                  <span className="tally-chip">{reach.share}% of the sheet</span>
                  <span className={`tally-chip${blocked ? ' is-warn' : ''}`}>{blocked ? `${blocked} lanes refuse this size` : 'every photo lane takes it'}</span>
                </div>
                <div className="check-list">
                  {coverageLines(reach, placed, Boolean(artwork), prefs.roomShown).map((line) => (
                    <p key={line.text} className={`fit-line${line.ok ? '' : ' is-reason'}`}>
                      <Icon name={line.ok ? 'check' : 'x'} size={14} />
                      <span>{line.text}</span>
                    </p>
                  ))}
                </div>
                <div className="fit-grid" aria-label="Photo lane size rules">
                  {fit.map((row) => (
                    <span key={row.id} className={`fit-tile is-static is-${row.state}`} title={row.note}>
                      <PlatformLogo id={row.id} size={15} />
                    </span>
                  ))}
                </div>
                <p className="tiny muted">
                  Coverage and print size are measured off the projected face, not off the export box: a mockup
                  sells on the design, and this is the size the design actually arrives at.
                </p>
              </div>
            </Card>
          </div>

          <div className="stack">
            <Card flush>
              <CardHead title="Product" icon="cube" />
              <div className="card-body col" style={{ gap: 12 }}>
                <Field label="Product" hint={scene.note}>
                  <IconSelect
                    value={prefs.scene}
                    onChange={(value) => pickScene(value as MockupSceneId)}
                    options={MOCKUP_SCENES.map((entry) => ({ value: entry.id, label: entry.name, icon: entry.icon, note: entry.note }))}
                    ariaLabel="Product"
                  />
                </Field>
                <Field
                  label="Design shape"
                  hint={scene.lockedAspect ? `The ${scene.name.toLowerCase()} screen is fixed, so a different shape is letterboxed inside it.` : 'The proportions of the artwork you uploaded.'}
                >
                  <div className="mockup-chips">
                    {aspectsFor(scene).map((entry) => (
                      <button
                        type="button"
                        key={entry.id}
                        className={`chip${prefs.aspect === entry.id ? ' is-on' : ''}`}
                        title={entry.note}
                        onClick={() => patch({ aspect: entry.id })}
                      >
                        {entry.label}
                      </button>
                    ))}
                  </div>
                </Field>
                <Field label="Export">
                  <IconSelect
                    value={prefs.size}
                    onChange={(value) => patch({ size: value })}
                    options={MOCKUP_SIZES.map((entry) => ({
                      value: entry.id,
                      label: `${entry.label} · ${entry.edge}px`,
                      icon: entry.edge > limits.image ? 'lock' : 'image',
                      note: entry.edge > limits.image ? 'Included with a larger plan' : entry.note,
                      disabled: entry.edge > limits.image,
                    }))}
                    ariaLabel="Export size"
                  />
                </Field>
                <QualityControl />
              </div>
            </Card>

            <Card flush>
              <CardHead title="Setting" icon="palette" />
              <div className="card-body col" style={{ gap: 12 }}>
                <Field label="Room" hint="Where the light comes from, and what colour the wall is.">
                  <IconSelect
                    value={prefs.room}
                    onChange={(value) => patch({ room: value })}
                    options={roomsFor(scene).map((entry) => ({
                      value: entry.id,
                      label: entry.name,
                      note: entry.note,
                      swatch: [rgbHex(entry.wall), rgbHex(entry.shade), rgbHex(entry.floor ?? entry.wall)],
                    }))}
                    ariaLabel="Room"
                  />
                </Field>
                <Field label="Material" hint="The frame, body or fabric the product is made of.">
                  <IconSelect
                    value={prefs.material}
                    onChange={(value) => patch({ material: value })}
                    options={materialsFor(scene).map((entry) => ({
                      value: entry.id,
                      label: entry.name,
                      note: entry.note,
                      swatch: [rgbHex(entry.rgb)],
                    }))}
                    ariaLabel="Material"
                  />
                </Field>
                <Switch
                  checked={prefs.roomShown}
                  onChange={(value) => patch({ roomShown: value })}
                  label="Show the room"
                  hint="Off leaves the product cut out on transparency, for a page or a listing template of your own."
                />
              </div>
            </Card>

            <Card flush>
              <CardHead
                title="Designs"
                icon="image"
                actions={
                  <Button size="sm" variant="quiet" icon="wand-sparkles" onClick={generateDesign} disabled={task.state.busy}>
                    Draw one
                  </Button>
                }
              />
              <div className="card-body col" style={{ gap: 10 }}>
                <Dropzone
                  accept={DESIGN_ACCEPT}
                  multiple
                  compact
                  onFiles={addDesigns}
                  title="Drop your artwork"
                  hint={`PNG, JPG, WebP or SVG · up to ${DESIGN_STACK} designs in the stack`}
                  icon="cloud-up"
                />
                {designs.length > 0 && (
                  <div className="mockup-designs" role="group" aria-label="Loaded designs">
                    {designs.map((entry) => (
                      <span key={entry.id} className={`mockup-design${entry.id === designId ? ' is-chosen' : ''}`}>
                        <button type="button" onClick={() => setChosen(entry.id)} title={`${entry.name} · ${formatBytes(entry.size)}`}>
                          <img src={entry.url} alt="" />
                        </button>
                        <button type="button" className="mockup-design-x" aria-label={`Remove ${entry.name}`} onClick={() => removeDesign(entry.id)}>
                          <Icon name="x" size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <p className="tiny muted">
                  Every design is placed on the product at its own proportions through the same homography the
                  page draws with, so a turned frame bends the print instead of pasting it flat.
                </p>
              </div>
            </Card>

            <Card flush>
              <CardHead title="Shoot" icon="play" />
              <div className="card-body">
                <RunPanel
                  tool={TOOL}
                  busy={task.state.busy}
                  progress={task.state.progress}
                  stage={task.state.stage}
                  detail={task.state.detail}
                  error={task.state.error}
                  warnings={task.state.warnings}
                  onRun={() => patch({ seed: freshDesignSeed(accountKey), angle: 0 })}
                  onCancel={task.cancel}
                  label="Photograph it again"
                  icon="aperture"
                  hint="The camera swings, tilts and moves within what this product can physically do, so no two exports of one design are the same photograph."
                />
              </div>
            </Card>
          </div>
        </div>
      </PlanGate>
    </div>
  );
}
