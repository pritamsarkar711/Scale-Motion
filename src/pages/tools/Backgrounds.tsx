import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, CardHead, Field, IconSelect, IconButton, PageHead, Range, Switch } from '../../components/ui';
import { ratioIcon, type IconName } from '../../components/Icons';
import { RunPanel, useTask } from '../../components/toolkit';
import { BACKGROUND_STYLES, renderBackground, type BackgroundStyle } from '../../engine/backgrounds';
import { PALETTES, paletteById } from '../../lib/random';
import { designRecipe, designSignature } from '../../lib/composition';
import { nextPaint } from '../../lib/paint';
import { claimDesign, designAccountKey, pickFreshStyle } from '../../lib/unique';
import { canvasToBlob, slugName } from '../../engine/image';
import { saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';
import { checkGate, useSettings, useUsage } from '../../state/settings';

const ASPECTS = [
  { id: '16:9', w: 16, h: 9 },
  { id: '9:16', w: 9, h: 16 },
  { id: '1:1', w: 1, h: 1 },
  { id: '4:5', w: 4, h: 5 },
  { id: '3:4', w: 3, h: 4 },
  { id: '2:3', w: 2, h: 3 },
  { id: '4:3', w: 4, h: 3 },
  { id: '3:2', w: 3, h: 2 },
  { id: '21:9', w: 21, h: 9 },
];

const ALL_SIZES = [2048, 3072, 4096, 6144, 8192, 16384];

function sizeLabel(value: number): string {
  if (value === 16384) return '16K';
  if (value === 8192) return '8K';
  if (value === 6144) return '6K';
  return `${value / 1024}K`;
}

function fingerprint(seed: number, style: BackgroundStyle, paletteId: string): string {
  return `${style}|${paletteId}|${designSignature(designRecipe(seed, paletteById(paletteId), false))}`;
}

function startBackground(accountKey: string): { style: BackgroundStyle; paletteId: string; seed: number } {
  const style = pickFreshStyle(accountKey, 'backgrounds', BACKGROUND_STYLES.map((entry) => entry.id));
  const paletteId = PALETTES[Math.floor(Math.random() * PALETTES.length)].id;
  const seed = claimDesign(accountKey, 'backgrounds', (candidate) => fingerprint(candidate, style, paletteId)).seed;
  return { style, paletteId, seed };
}


export default function BackgroundsPage() {
  const userKey = useSession((s) => s.user?.id || s.user?.email);
  const accountKey = useMemo(() => designAccountKey(userKey), [userKey]);
  const [start] = useState(() => startBackground(accountKey));
  const [style, setStyle] = useState<BackgroundStyle>(start.style);
  const [paletteId, setPaletteId] = useState(start.paletteId);
  const [density, setDensity] = useState(0.55);
  const [grain, setGrain] = useState(true);
  const [invert, setInvert] = useState(false);
  const [aspect, setAspect] = useState('16:9');
  const [size, setSize] = useState(4096);
  const [seed, setSeed] = useState(start.seed);
  const [baseline] = useState(() => ({
    style: start.style, paletteId: start.paletteId, seed: start.seed,
    density: 0.55, grain: true, invert: false, aspect: '16:9',
  }));
  const dirty = style !== baseline.style || paletteId !== baseline.paletteId || seed !== baseline.seed
    || density !== baseline.density || grain !== baseline.grain || invert !== baseline.invert || aspect !== baseline.aspect;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const task = useTask('backgrounds');
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);
  const counts = useUsage((s) => s.counts);
  const consume = useUsage((s) => s.consume);
  const jpegQuality = useSettings((s) => s.jpegQuality);
  const gate = useMemo(() => checkGate('backgrounds', plan), [plan, counts]);
  const allowedSizes = ALL_SIZES.filter((value) => value <= limits.image);
  const palette = paletteById(paletteId);

  useEffect(() => {
    if (size > limits.image) setSize(allowedSizes[allowedSizes.length - 1]);
  }, [limits.image, size, allowedSizes]);

  const dims = useMemo(() => {
    const entry = ASPECTS.find((a) => a.id === aspect) ?? ASPECTS[0];
    const width = entry.w >= entry.h ? size : Math.round((size * entry.w) / entry.h);
    const height = entry.w >= entry.h ? Math.round((size * entry.h) / entry.w) : size;
    return { width, height };
  }, [aspect, size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const previewWidth = 1280;
    const scale = previewWidth / dims.width;
    canvas.width = previewWidth;
    canvas.height = Math.max(1, Math.round(dims.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderBackground(ctx, canvas.width, canvas.height, { style, paletteId, seed, density, grain, invert });
  }, [style, paletteId, seed, density, grain, invert, dims]);

  const shuffle = () => {
    task.reset();
    const nextStyle = pickFreshStyle(accountKey, 'backgrounds', BACKGROUND_STYLES.map((entry) => entry.id));
    const nextPalette = PALETTES[(PALETTES.findIndex((entry) => entry.id === paletteId) + 1 + Math.floor(Math.random() * (PALETTES.length - 1))) % PALETTES.length].id;
    const next = claimDesign(accountKey, 'backgrounds', (candidate) => fingerprint(candidate, nextStyle, nextPalette));
    setStyle(nextStyle);
    setPaletteId(nextPalette);
    setAspect(ASPECTS[Math.floor(Math.random() * ASPECTS.length)].id);
    setDensity(0.2 + Math.random() * 0.75);
    setGrain(Math.random() > 0.35);
    setInvert(Math.random() > 0.72);
    setSeed(next.seed);
  };

  const resetToStart = () => {
    task.reset();
    setStyle(baseline.style);
    setPaletteId(baseline.paletteId);
    setSeed(baseline.seed);
    setDensity(baseline.density);
    setGrain(baseline.grain);
    setInvert(baseline.invert);
    setAspect(baseline.aspect);
  };

  const save = async (format: 'png' | 'jpg') => {
    if (!gate.allowed) {
      toast.error(gate.reason ?? 'Daily limit reached.');
      return;
    }
    if (plan !== 'pro') consume('backgrounds');
    // Export exactly what the preview shows. A new seed is only created with
    // New design, so saving PNG and JPG never swaps the artwork underneath.
    await task.run(async (report, signal) => {
      report(6, 'Preparing');
      await nextPaint();
      const canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas is unavailable.');
      report(18, 'Drawing');
      await nextPaint();
      renderBackground(ctx, dims.width, dims.height, { style, paletteId, seed, density, grain, invert });
      if (signal.aborted) return;
      report(76, 'Encoding');
      await nextPaint();
      const blob = await canvasToBlob(canvas, format === 'jpg' ? 'image/jpeg' : 'image/png', jpegQuality / 100);
      if (signal.aborted) return;
      report(94, 'Saving');
      const name = slugName(`${style}-${paletteId}`, `${dims.width}x${dims.height}`, format);
      const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [format] }]);
      if (!saved.canceled) {
        toast.ok(`Saved ${saved.name ?? name}`);
      }
    });
  };

  return (
    <div className="fade-in">
      <PageHead
        icon="layers"
        title="Background Generator"
        actions={
          <div className="row" style={{ gap: 6 }}>
            {dirty && (
              <IconButton size="sm" variant="quiet" icon="refresh" label="Reset design" onClick={resetToStart} disabled={task.state.busy} />
            )}
            <Button size="sm" variant="quiet" icon="shuffle" onClick={shuffle} disabled={task.state.busy}>
              New design
            </Button>
          </div>
        }
      />
      <div className="tool-columns swap">
        <div className="stack">
        <Card flush>
          <CardHead
            title="Preview"
            icon="eye"
            actions={
              <div className="row" style={{ gap: 6 }}>
                <Button size="sm" variant="primary" icon="download" disabled={task.state.busy || !gate.allowed} onClick={() => void save('png')}>
                  PNG
                </Button>
                <Button size="sm" variant="quiet" icon="download" disabled={task.state.busy || !gate.allowed} onClick={() => void save('jpg')}>
                  JPG
                </Button>
              </div>
            }
          />
          <div className="card-body">
            <div className="preview" style={{ padding: 0, overflow: 'hidden', background: 'var(--paper-2)' }}>
              <canvas ref={canvasRef} style={{ width: '100%', height: 'auto', display: 'block' }} aria-label="Background preview" />
            </div>
          </div>
        </Card>
        </div>

        <div className="stack">
        <Card flush>
          <CardHead title="Design" icon="layers" />
          <div className="card-body col" style={{ gap: 12 }}>
            <IconSelect
              value={style}
              onChange={(value) => setStyle(value as BackgroundStyle)}
              options={BACKGROUND_STYLES.map((entry) => ({
                value: entry.id,
                label: entry.name,
                icon: entry.icon as IconName,
              }))}
              ariaLabel="Background structure"
            />
            <div className="palette-strip" aria-label={`${palette.name} palette`}>
              {palette.colors.map((color) => <span key={color} style={{ background: color }} title={color} />)}
            </div>
          </div>
        </Card>

        <Card flush>
          <CardHead title="Colour & canvas" icon="palette" />
          <div className="card-body col" style={{ gap: 14 }}>
            <Field label="Palette">
              <IconSelect
                value={paletteId}
                onChange={setPaletteId}
                options={PALETTES.map((entry) => ({
                  value: entry.id,
                  label: entry.name,
                  swatch: entry.colors,
                }))}
                ariaLabel="Colour palette"
              />
            </Field>
            <Field label="Aspect">
              <IconSelect
                value={aspect}
                onChange={setAspect}
                options={ASPECTS.map((entry) => ({ value: entry.id, label: entry.id, icon: ratioIcon(entry.id) }))}
                ariaLabel="Aspect ratio"
              />
            </Field>
            <Field label="Resolution">
              <IconSelect
                value={String(size)}
                onChange={(value) => setSize(Number(value))}
                options={ALL_SIZES.map((value) => ({
                  value: String(value),
                  label: `${sizeLabel(value)} · ${value} px`,
                  icon: value <= limits.image ? 'monitor' : 'lock',
                  note: value > limits.image ? 'Included with a larger plan' : undefined,
                  disabled: value > limits.image,
                }))}
                ariaLabel="Output resolution"
              />
            </Field>
            <Range label="Density" min={0.15} max={1} step={0.05} value={density} format={(value) => `${Math.round(value * 100)}%`} onChange={setDensity} />
            <Switch checked={grain} onChange={setGrain} label="Film grain" />
            <Switch checked={invert} onChange={setInvert} label="Invert palette" />
          </div>
        </Card>

        <Card flush>
          <CardHead title="Render" icon="download" />
          <div className="card-body">
            <RunPanel
              busy={task.state.busy}
              progress={task.state.progress}
              stage={task.state.stage}
              detail={task.state.detail}
              error={task.state.error}
              warnings={task.state.warnings}
              onRun={() => void save('png')}
              onCancel={task.cancel}
              label="Save background"
              icon="download"
            />
          </div>
        </Card>
        </div>
      </div>
    </div>
  );
}
