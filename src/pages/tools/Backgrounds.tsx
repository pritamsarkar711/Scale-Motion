import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, CardHead, Field, PageHead, Range, Segmented, Select, Switch } from '../../components/ui';
import { Icon, type IconName } from '../../components/Icons';
import { RunPanel, useTask } from '../../components/toolkit';
import { BACKGROUND_STYLES, renderBackground, type BackgroundStyle } from '../../engine/backgrounds';
import { PALETTES, paletteById } from '../../lib/random';
import { canvasToBlob, slugName } from '../../engine/image';
import { saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';
import { checkGate, useSettings, useUsage } from '../../state/settings';
import { freshDesignSeed } from '../../lib/unique';

const ASPECTS = [
  { id: '16:9', w: 16, h: 9 },
  { id: '9:16', w: 9, h: 16 },
  { id: '1:1', w: 1, h: 1 },
  { id: '4:5', w: 4, h: 5 },
  { id: '3:2', w: 3, h: 2 },
  { id: '21:9', w: 21, h: 9 },
];

const ALL_SIZES = [2048, 3072, 4096, 6144, 8192, 16384];

export default function BackgroundsPage() {
  const accountKey = useSession((s) => s.user?.id || s.user?.email || 'guest');
  const [style, setStyle] = useState<BackgroundStyle>('contour');
  const [paletteId, setPaletteId] = useState('sage-ink');
  const [density, setDensity] = useState(0.55);
  const [grain, setGrain] = useState(true);
  const [invert, setInvert] = useState(false);
  const [aspect, setAspect] = useState('16:9');
  const [size, setSize] = useState(4096);
  const [seed, setSeed] = useState(() => freshDesignSeed(accountKey));
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const task = useTask('backgrounds');
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);
  const counts = useUsage((s) => s.counts);
  const consume = useUsage((s) => s.consume);
  const jpegQuality = useSettings((s) => s.jpegQuality);
  const gate = useMemo(() => checkGate('backgrounds', plan), [plan, counts]);
  const sizes = ALL_SIZES;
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
    const nextStyle = BACKGROUND_STYLES[Math.floor(Math.random() * BACKGROUND_STYLES.length)].id;
    const nextPalette = PALETTES[Math.floor(Math.random() * PALETTES.length)].id;
    const nextAspect = ASPECTS[Math.floor(Math.random() * ASPECTS.length)].id;
    setStyle((current) => (nextStyle === current ? BACKGROUND_STYLES[(BACKGROUND_STYLES.findIndex((entry) => entry.id === current) + 1) % BACKGROUND_STYLES.length].id : nextStyle));
    setPaletteId((current) => (nextPalette === current ? PALETTES[(PALETTES.findIndex((entry) => entry.id === current) + 1) % PALETTES.length].id : nextPalette));
    setAspect(nextAspect);
    setDensity(0.2 + Math.random() * 0.75);
    setGrain(Math.random() > 0.35);
    setInvert(Math.random() > 0.72);
    setSeed(freshDesignSeed(accountKey));
  };

  const save = async (format: 'png' | 'jpg') => {
    if (!gate.allowed) {
      toast.error(gate.reason ?? 'Daily limit reached.');
      return;
    }
    if (plan !== 'pro') consume('backgrounds');
    // Export exactly what the preview shows. A new seed is only created by
    // Shuffle, so saving never silently swaps the artwork under the user.
    await task.run(async (report, signal) => {
      report(15, 'Building', `${dims.width}×${dims.height}`);
      const canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas is unavailable.');
      renderBackground(ctx, dims.width, dims.height, { style, paletteId, seed, density, grain, invert });
      if (signal.aborted) return;
      report(80, 'Encoding', format.toUpperCase());
      const blob = await canvasToBlob(canvas, format === 'jpg' ? 'image/jpeg' : 'image/png', jpegQuality / 100);
      if (signal.aborted) return;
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
        title="Backgrounds"
        actions={
          <Button size="sm" variant="quiet" icon="shuffle" onClick={shuffle}>
            Shuffle
          </Button>
        }
      />
      <div className="split">
        <div className="stack">
          <Card flush>
            <CardHead
              title="Canvas"
              icon="eye"
              actions={
                <div className="row" style={{ gap: 6 }}>
                  <Badge tone="plain">{dims.width}×{dims.height}</Badge>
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

          <Card flush>
            <CardHead title="Structure" icon="layers" />
            <div className="card-body">
              <div className="choice-grid">
                {BACKGROUND_STYLES.map((entry) => (
                  <button key={entry.id} type="button" className={`choice choice-with-icon ${style === entry.id ? 'is-active' : ''}`} onClick={() => setStyle(entry.id)}>
                    <Icon name={entry.icon as IconName} size={15} />
                    <span className="choice-title">{entry.name}</span>
                  </button>
                ))}
              </div>
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card flush>
            <CardHead title="Settings" icon="sliders" />
            <div className="card-body col" style={{ gap: 12 }}>
              <Field label="Palette">
                <Select value={paletteId} onChange={setPaletteId} options={PALETTES.map((entry) => ({ value: entry.id, label: entry.name }))} />
                <div className="palette-strip" aria-hidden="true">
                  {palette.colors.map((color) => <span key={color} style={{ background: color }} />)}
                </div>
              </Field>
              <div className="grid grid-2">
                <Field label="Aspect">
                  <Select value={aspect} onChange={setAspect} options={ASPECTS.map((entry) => ({ value: entry.id, label: entry.id }))} />
                </Field>
                <Field label="Resolution">
                  <Segmented
                    value={String(size)}
                    onChange={(value) => setSize(Number(value))}
                    options={sizes.map((value) => ({
                      value: String(value),
                      label: value === 16384 ? '16K' : value === 8192 ? '8K' : value === 6144 ? '6K' : `${value / 1024}K`,
                      icon: value <= limits.image ? 'monitor' as const : 'lock' as const,
                      disabled: value > limits.image,
                    }))}
                    block
                  />
                </Field>
              </div>
              <Range label="Density" min={0.15} max={1} step={0.05} value={density} format={(value) => `${Math.round(value * 100)}%`} onChange={setDensity} />
              <div className="col" style={{ gap: 8 }}>
                <Switch checked={grain} onChange={setGrain} label="Film grain" />
                <Switch checked={invert} onChange={setInvert} label="Invert palette" />
              </div>
              <RunPanel
                busy={task.state.busy}
                progress={task.state.progress}
                stage={task.state.stage}
                detail={task.state.detail}
                error={task.state.error}
                warnings={task.state.warnings}
                onRun={() => void save('png')}
                onCancel={task.cancel}
                label="Save PNG"
                icon="download"
              />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
