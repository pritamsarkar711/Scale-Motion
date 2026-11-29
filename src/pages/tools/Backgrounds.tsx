import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, CardHead, Field, Notice, PageHead, Range, Select, Switch } from '../../components/ui';
import { RunPanel, useTask } from '../../components/toolkit';
import { BACKGROUND_STYLES, renderBackground, type BackgroundStyle } from '../../engine/backgrounds';
import { PALETTES } from '../../lib/random';
import { canvasToBlob, slugName } from '../../engine/image';
import { formatBytes, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { checkGate, useUsage } from '../../state/settings';

const ASPECTS = [
  { id: '16:9', w: 16, h: 9 },
  { id: '9:16', w: 9, h: 16 },
  { id: '1:1', w: 1, h: 1 },
  { id: '4:5', w: 4, h: 5 },
  { id: '3:2', w: 3, h: 2 },
  { id: '21:9', w: 21, h: 9 },
];

const SIZES = [2048, 3072, 4096, 6144, 8192];

export default function BackgroundsPage() {
  const [style, setStyle] = useState<BackgroundStyle>('contour');
  const [paletteId, setPaletteId] = useState('sage-ink');
  const [density, setDensity] = useState(0.55);
  const [grain, setGrain] = useState(true);
  const [invert, setInvert] = useState(false);
  const [aspect, setAspect] = useState('16:9');
  const [size, setSize] = useState(4096);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  const [exported, setExported] = useState<{ size: number; width: number; height: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const task = useTask();
  const plan = useSession((s) => s.plan);
  const counts = useUsage((s) => s.counts);
  const consume = useUsage((s) => s.consume);
  const gate = useMemo(() => checkGate('backgrounds', plan), [plan, counts]);

  const dims = useMemo(() => {
    const entry = ASPECTS.find((a) => a.id === aspect) ?? ASPECTS[0];
    const width = entry.w >= entry.h ? size : Math.round((size * entry.w) / entry.h);
    const height = entry.w >= entry.h ? Math.round((size * entry.h) / entry.w) : size;
    return { width, height };
  }, [aspect, size]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const previewWidth = 880;
    const scale = previewWidth / dims.width;
    canvas.width = previewWidth;
    canvas.height = Math.max(1, Math.round(dims.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderBackground(ctx, canvas.width, canvas.height, { style, paletteId, seed, density, grain, invert });
  }, [style, paletteId, seed, density, grain, invert, dims]);

  const regenerate = () => {
    setSeed(Math.floor(Math.random() * 1e9));
    setExported(null);
  };

  const save = async (format: 'png' | 'jpg') => {
    if (!gate.allowed) {
      toast.error(gate.reason ?? 'Daily limit reached.');
      return;
    }
    await task.run(async (report) => {
      report(15, 'Building', `${dims.width}×${dims.height}`);
      const canvas = document.createElement('canvas');
      canvas.width = dims.width;
      canvas.height = dims.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas is unavailable.');
      renderBackground(ctx, dims.width, dims.height, { style, paletteId, seed, density, grain, invert });
      report(80, 'Encoding', format.toUpperCase());
      const blob = await canvasToBlob(canvas, format === 'jpg' ? 'image/jpeg' : 'image/png', 0.94);
      const name = slugName(`${style}-${paletteId}`, `${dims.width}x${dims.height}`, format);
      const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [format] }]);
      if (!saved.canceled) {
        setExported({ size: blob.size, width: dims.width, height: dims.height });
        consume('backgrounds');
        toast.ok(`Saved ${saved.name ?? name}`);
      }
    });
  };

  return (
    <div className="fade-in">
      <PageHead
        icon="layers"
        title="Background Image Generator"
        sub="Original abstract backgrounds, unique on every click and safe for commercial use."
        actions={
          <Button size="sm" variant="quiet" icon="shuffle" onClick={regenerate}>
            New design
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
              <div className="row-between" style={{ marginTop: 10 }}>
                <span className="tiny muted">Seeded geometry · no stock assets</span>
                <span className="tiny muted">{exported ? `Last export ${formatBytes(exported.size)}` : 'Preview only'}</span>
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead title="Structure" icon="layers" />
            <div className="card-body">
              <div className="choice-grid">
                {BACKGROUND_STYLES.map((entry) => (
                  <button key={entry.id} type="button" className={`choice ${style === entry.id ? 'is-active' : ''}`} onClick={() => setStyle(entry.id)}>
                    <span className="choice-title">{entry.name}</span>
                    <span className="choice-note">{entry.note}</span>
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
              </Field>
              <div className="grid grid-2">
                <Field label="Aspect">
                  <Select value={aspect} onChange={setAspect} options={ASPECTS.map((entry) => ({ value: entry.id, label: entry.id }))} />
                </Field>
                <Field label="Long edge">
                  <Select value={String(size)} onChange={(value) => setSize(Number(value))} options={SIZES.map((value) => ({ value: String(value), label: `${value} px` }))} />
                </Field>
              </div>
              <Range label="Density" min={0.15} max={1} step={0.05} value={density} format={(value) => `${Math.round(value * 100)}%`} onChange={setDensity} />
              <div className="col" style={{ gap: 8 }}>
                <Switch checked={grain} onChange={setGrain} label="Film grain" hint="Fine monochrome texture." />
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
                label="Export PNG"
                icon="download"
                hint={
                  gate.allowed && gate.limit !== null
                    ? `${gate.remaining} of ${gate.limit} free exports left today.`
                    : 'Pro is unlimited.'
                }
              />
            </div>
          </Card>
          <Notice icon="info">Every seed produces a different composition. Palettes are hand-tuned, so results stay premium rather than random noise.</Notice>
        </div>
      </div>
    </div>
  );
}
