import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, CardHead, Field, PageHead, Range, Segmented, Select, Switch } from '../../components/ui';
import { Icon, type IconName } from '../../components/Icons';
import { RunPanel, useTask } from '../../components/toolkit';
import {
  ASPECT_OPTIONS,
  MOTION_DURATIONS,
  MOTION_EFFECTS,
  MOTION_PRESETS,
  VIDEO_RESOLUTIONS,
  dimensionsFor,
  drawMotion,
  type MotionEffect,
  type MotionPreset,
} from '../../engine/motion';
import { Mp4Writer } from '../../engine/video';
import { PALETTES, paletteById, paletteVariant } from '../../lib/random';
import { slugName } from '../../engine/image';
import { saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';
import { freshDesignSeed } from '../../lib/unique';

const VARIANT_SPACE = 1_200_000;
const COMBINATIONS = MOTION_PRESETS.length * MOTION_EFFECTS.length * PALETTES.length * VARIANT_SPACE * 1_000_000;

function formatCombinations(value: number): string {
  if (value >= 1_000_000_000_000_000) return `${(value / 1_000_000_000_000_000).toFixed(1)}Q`;
  if (value >= 1_000_000_000_000) return `${(value / 1_000_000_000_000).toFixed(1)}T`;
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  return String(value);
}

export default function MotionVideoPage() {
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const accountKey = useSession((s) => s.user?.id || s.user?.email || 'guest');
  const limits = planLimits(plan, planCode);
  const [preset, setPreset] = useState<MotionPreset>('kinetic');
  const [effect, setEffect] = useState<MotionEffect>('clean');
  const [paletteId, setPaletteId] = useState('sand-rust');
  const [variant, setVariant] = useState(0);
  const [duration, setDuration] = useState(10);
  const [aspect, setAspect] = useState('16:9');
  const [resolutionId, setResolutionId] = useState('1080');
  const [fps, setFps] = useState(30);
  const [density, setDensity] = useState(0.6);
  const [dark, setDark] = useState(true);
  const [seed, setSeed] = useState(() => freshDesignSeed(accountKey));
  const [result, setResult] = useState<{ url: string; size: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const task = useTask('motion-video');

  const resolutions = VIDEO_RESOLUTIONS;
  const allowedResolutions = useMemo(
    () => VIDEO_RESOLUTIONS.filter((entry) => entry.longEdge <= limits.video),
    [limits.video],
  );
  const resolution = allowedResolutions.find((entry) => entry.id === resolutionId) ?? allowedResolutions[allowedResolutions.length - 1];
  const presetEntry = MOTION_PRESETS.find((entry) => entry.id === preset) ?? MOTION_PRESETS[0];
  const palette = variant ? paletteVariant(paletteById(paletteId), variant) : paletteById(paletteId);

  useEffect(() => {
    if (!allowedResolutions.some((entry) => entry.id === resolutionId)) {
      setResolutionId(allowedResolutions[allowedResolutions.length - 1].id);
    }
  }, [allowedResolutions, resolutionId]);

  useEffect(() => {
    setResult((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return null;
    });
  }, [preset, effect, paletteId, variant, seed, aspect, density, dark, duration, resolutionId, fps]);

  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || result || task.state.busy) return;
    const { width, height } = dimensionsFor(aspect, 1440);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    let frame = 0;
    let last = 0;
    const start = performance.now();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < 33) return;
      last = now;
      drawMotion(ctx, {
        preset,
        effect,
        paletteId,
        paletteVariant: variant,
        seed,
        width,
        height,
        time: ((now - start) / 1000) % duration,
        duration,
        density,
        dark,
      });
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [preset, effect, paletteId, variant, seed, aspect, density, dark, duration, result, task.state.busy]);

  const shuffle = () => {
    const nextPreset = MOTION_PRESETS[Math.floor(Math.random() * MOTION_PRESETS.length)].id;
    const nextEffect = MOTION_EFFECTS[Math.floor(Math.random() * MOTION_EFFECTS.length)].id;
    const nextPalette = PALETTES[Math.floor(Math.random() * PALETTES.length)].id;
    setPreset((current) => (nextPreset === current ? MOTION_PRESETS[(MOTION_PRESETS.findIndex((entry) => entry.id === current) + 1) % MOTION_PRESETS.length].id : nextPreset));
    setEffect((current) => (nextEffect === current ? MOTION_EFFECTS[(MOTION_EFFECTS.findIndex((entry) => entry.id === current) + 1) % MOTION_EFFECTS.length].id : nextEffect));
    setPaletteId((current) => (nextPalette === current ? PALETTES[(PALETTES.findIndex((entry) => entry.id === current) + 1) % PALETTES.length].id : nextPalette));
    setVariant(Math.floor(Math.random() * VARIANT_SPACE));
    setSeed(freshDesignSeed(accountKey));
    setDensity(0.35 + Math.random() * 0.6);
    setAspect((current) => {
      const options = ASPECT_OPTIONS.filter((entry) => entry.id !== current);
      return options[Math.floor(Math.random() * options.length)].id;
    });
    setResolutionId(allowedResolutions[Math.floor(Math.random() * allowedResolutions.length)].id);
  };

  const run = () => {
    // Export the current preview seed; Shuffle is the only action that picks
    // a new design, so a rendered MP4 always matches what the user watched.
    void task.run(async (report, signal) => {
      const { width, height } = dimensionsFor(aspect, resolution.longEdge);
      const frames = Math.max(1, Math.round(duration * fps));
      const writer = await Mp4Writer.create({ width, height, fps, bitrate: Math.round(width * height * fps * 0.1) });
      const frame = document.createElement('canvas');
      frame.width = width;
      frame.height = height;
      const ctx = frame.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Canvas is unavailable.');
      let lastPercent = -1;
      try {
        for (let index = 0; index < frames; index++) {
          if (signal.aborted) {
            writer.abort();
            throw new Error('Cancelled');
          }
          drawMotion(ctx, {
            preset,
            effect,
            paletteId,
            paletteVariant: variant,
            seed,
            width,
            height,
            time: index / fps,
            duration,
            density,
            dark,
          });
          await writer.addCanvas(frame, index / fps);
          const percent = Math.round(((index + 1) / frames) * 97);
          if (percent !== lastPercent && (index % 4 === 0 || index === frames - 1)) {
            lastPercent = percent;
            report(percent, 'Rendering', `${Math.round(((index + 1) / frames) * 100)}%`);
          }
        }
        const blob = await writer.finish();
        if (signal.aborted) return;
        setResult((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { url: URL.createObjectURL(blob), size: blob.size };
        });
        toast.ok('Motion video rendered');
      } catch (error) {
        writer.abort();
        throw error;
      }
    });
  };

  const download = async () => {
    if (!result) return;
    const name = slugName(presetEntry.name || preset, `${aspect.replace(':', 'x')}-${duration}s`, 'mp4');
    try {
      const response = await fetch(result.url);
      if (!response.ok) throw new Error('The clip is no longer available.');
      const blob = await response.blob();
      const saved = await saveBlob(blob, name, [{ name: 'MP4 video', extensions: ['mp4'] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The video could not be saved.');
    }
  };

  return (
    <div className="fade-in">
      <PageHead
        icon="motion"
        title="Motion Generator"
        actions={
          <div className="row" style={{ gap: 6 }}>
            <Button size="sm" variant="quiet" icon="shuffle" onClick={shuffle}>
              Shuffle
            </Button>
            <Button size="sm" variant="primary" icon="download" disabled={!result} onClick={download}>
              Save MP4
            </Button>
          </div>
        }
      />
      <div className="split">
        <div className="stack">
          <Card flush>
            <CardHead title="Preview" icon="eye" />
            <div className="card-body">
              <div className="preview" style={{ padding: 0, overflow: 'hidden', background: '#0b0d0f' }}>
                {result ? (
                  <video src={result.url} controls loop className="preview-media" style={{ maxHeight: 460 }} />
                ) : (
                  <canvas ref={canvasRef} style={{ width: '100%', height: 'auto', display: 'block' }} aria-label="Motion preview" />
                )}
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead
              title="Presets"
              icon="layers"
              actions={<span className="tiny muted">{formatCombinations(COMBINATIONS)} combinations</span>}
            />
            <div className="card-body">
              <div className="choice-grid motion-grid">
                {MOTION_PRESETS.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className={`choice choice-with-icon ${preset === entry.id ? 'is-active' : ''}`}
                    onClick={() => setPreset(entry.id)}
                  >
                    <Icon name={entry.icon as IconName} size={15} />
                    <span className="choice-title">{entry.name}</span>
                  </button>
                ))}
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead title="Finishing" icon="sliders" />
            <div className="card-body">
              <div className="choice-grid motion-grid">
                {MOTION_EFFECTS.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className={`choice choice-with-icon ${effect === entry.id ? 'is-active' : ''}`}
                    onClick={() => setEffect(entry.id)}
                  >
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
              <div className="grid grid-3">
                <Field label="Duration">
                  <Select value={String(duration)} onChange={(value) => setDuration(Number(value))} options={MOTION_DURATIONS.map((value) => ({ value: String(value), label: `${value} s` }))} />
                </Field>
                <Field label="Aspect">
                  <Select value={aspect} onChange={setAspect} options={ASPECT_OPTIONS.map((entry) => ({ value: entry.id, label: entry.label }))} />
                </Field>
                <Field label="Frame rate">
                  <Select value={String(fps)} onChange={(value) => setFps(Number(value))} options={[{ value: '24', label: '24 fps' }, { value: '30', label: '30 fps' }, { value: '60', label: '60 fps' }]} />
                </Field>
              </div>
              <Field label="Resolution">
                <Segmented
                  value={resolutionId}
                  onChange={setResolutionId}
                  options={resolutions.map((entry) => ({
                      value: entry.id,
                      label: entry.label,
                      icon: entry.longEdge <= limits.video ? 'monitor' as const : 'lock' as const,
                      disabled: entry.longEdge > limits.video,
                    }))}
                  block
                />
              </Field>
              <Field label={`Palette${variant ? ` · ${variant}` : ''}`}>
                <div className="row" style={{ gap: 6 }}>
                  <Select value={paletteId} onChange={(value) => { setPaletteId(value); setVariant(0); }} options={PALETTES.map((entry) => ({ value: entry.id, label: entry.name }))} />
                  <Button size="sm" variant="quiet" icon="shuffle" onClick={() => setVariant(Math.floor(Math.random() * VARIANT_SPACE))} aria-label="Vary palette" />
                </div>
                <div className="palette-strip" aria-hidden="true">
                  {palette.colors.map((color, index) => (
                    <span key={`${color}-${index}`} style={{ background: color }} />
                  ))}
                </div>
              </Field>
              <Range label="Density" min={0.2} max={1} step={0.05} value={density} format={(value) => `${Math.round(value * 100)}%`} onChange={setDensity} />
              <Switch checked={dark} onChange={setDark} label="Dark ground" />
            </div>
          </Card>

          <Card flush>
            <CardHead title="Render" icon="play" />
            <div className="card-body">
              <RunPanel
                tool="motion-video"
                busy={task.state.busy}
                progress={task.state.progress}
                stage={task.state.stage}
                detail={task.state.detail}
                error={task.state.error}
                warnings={task.state.warnings}
                onRun={run}
                onCancel={task.cancel}
                label="Render video"
                icon="film"
              />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
