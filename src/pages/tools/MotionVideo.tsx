import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Card, CardHead, Field, IconSelect, IconButton, PageHead, Range, Switch } from '../../components/ui';
import { ratioIcon, type IconName } from '../../components/Icons';
import { RunPanel, useTask } from '../../components/toolkit';
import {
  ASPECT_OPTIONS,
  MOTION_DURATIONS,
  MOTION_EFFECTS,
  MOTION_PRESETS,
  VIDEO_RESOLUTIONS,
  dimensionsFor,
  previewDimensions,
  drawMotion,
  type MotionEffect,
  type MotionPreset,
} from '../../engine/motion';
import { Mp4Writer } from '../../engine/video';
import { PALETTES, paletteById, paletteVariant } from '../../lib/random';
import { designRecipe, designSignature } from '../../lib/composition';
import { nextPaint } from '../../lib/paint';
import { claimDesign, designAccountKey, pickFreshStyle } from '../../lib/unique';
import { slugName } from '../../engine/image';
import { saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';

const VARIANT_SPACE = 1_200_000;

function fingerprint(seed: number, preset: MotionPreset, effect: MotionEffect, paletteId: string): string {
  return `${preset}|${effect}|${paletteId}|${designSignature(designRecipe(seed, paletteById(paletteId), true))}`;
}

function startMotion(accountKey: string): { preset: MotionPreset; effect: MotionEffect; paletteId: string; seed: number } {
  const preset = pickFreshStyle(accountKey, 'motion', MOTION_PRESETS.map((entry) => entry.id));
  const effect = MOTION_EFFECTS[Math.floor(Math.random() * MOTION_EFFECTS.length)].id;
  const paletteId = PALETTES[Math.floor(Math.random() * PALETTES.length)].id;
  const seed = claimDesign(accountKey, 'motion', (candidate) => fingerprint(candidate, preset, effect, paletteId)).seed;
  return { preset, effect, paletteId, seed };
}

export default function MotionVideoPage() {
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const userKey = useSession((s) => s.user?.id || s.user?.email);
  const accountKey = useMemo(() => designAccountKey(userKey), [userKey]);
  const limits = planLimits(plan, planCode);
  const [start] = useState(() => startMotion(accountKey));
  const [preset, setPreset] = useState<MotionPreset>(start.preset);
  const [effect, setEffect] = useState<MotionEffect>(start.effect);
  const [paletteId, setPaletteId] = useState(start.paletteId);
  const [variant, setVariant] = useState(0);
  const [duration, setDuration] = useState(10);
  const [aspect, setAspect] = useState('16:9');
  const [resolutionId, setResolutionId] = useState('1080');
  const [fps, setFps] = useState(30);
  const [density, setDensity] = useState(0.6);
  const [dark, setDark] = useState(true);
  const [seed, setSeed] = useState(start.seed);
  const [result, setResult] = useState<{ url: string; size: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const task = useTask('motion-video');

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

  // Seed rotation happens only after a finished render, and is deliberately
  // not a reset trigger: the finished clip stays on screen, while the next
  // render starts from a newly claimed, never-seen composition.
  useEffect(() => {
    setResult((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return null;
    });
  }, [preset, effect, paletteId, variant, aspect, density, dark, duration, resolutionId, fps]);

  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || result || task.state.busy) return;
    let { width, height } = previewDimensions(canvas, aspect);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    let frame = 0;
    let last = 0;
    let resized = false;
    const observer = new ResizeObserver(() => {
      resized = true;
    });
    observer.observe(canvas);
    const start = performance.now();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < 33) return;
      last = now;
      if (resized) {
        resized = false;
        const next = previewDimensions(canvas, aspect);
        if (next.width !== width || next.height !== height) {
          width = next.width;
          height = next.height;
          canvas.width = width;
          canvas.height = height;
        }
      }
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
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [preset, effect, paletteId, variant, seed, aspect, density, dark, duration, result, task.state.busy]);

  const shuffle = () => {
    task.reset();
    const nextPreset = pickFreshStyle(accountKey, 'motion', MOTION_PRESETS.map((entry) => entry.id));
    const effectPool = MOTION_EFFECTS.filter((entry) => entry.id !== effect);
    const nextEffect = effectPool[Math.floor(Math.random() * effectPool.length)].id;
    const palettePool = PALETTES.filter((entry) => entry.id !== paletteId);
    const nextPalette = palettePool[Math.floor(Math.random() * palettePool.length)].id;
    const next = claimDesign(accountKey, 'motion', (candidate) => fingerprint(candidate, nextPreset, nextEffect, nextPalette));
    setResult((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return null;
    });
    setPreset(nextPreset);
    setEffect(nextEffect);
    setPaletteId(nextPalette);
    setVariant(Math.floor(Math.random() * VARIANT_SPACE));
    setSeed(next.seed);
    setDensity(0.35 + Math.random() * 0.6);
    setAspect((current) => {
      const options = ASPECT_OPTIONS.filter((entry) => entry.id !== current);
      return options[Math.floor(Math.random() * options.length)].id;
    });
    setResolutionId(allowedResolutions[Math.floor(Math.random() * allowedResolutions.length)].id);
  };

  const run = () => {
    // The render uses the seed that is on screen. After it succeeds a fresh
    // composition is claimed for the next generation.
    void task.run(async (report, signal) => {
      const { width, height } = dimensionsFor(aspect, resolution.longEdge);
      const frames = Math.max(1, Math.round(duration * fps));
      report(2, 'Preparing');
      await nextPaint();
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
          const percent = Math.round(((index + 1) / frames) * 96);
          if (percent !== lastPercent && (index % 3 === 0 || index === frames - 1)) {
            lastPercent = percent;
            report(percent, 'Rendering');
          }
        }
        report(97, 'Encoding');
        await nextPaint();
        const blob = await writer.finish();
        if (signal.aborted) return;
        setResult((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { url: URL.createObjectURL(blob), size: blob.size };
        });
        // Claim the next unique composition without touching the finished clip.
        const next = claimDesign(accountKey, 'motion', (candidate) => fingerprint(candidate, preset, effect, paletteId));
        setSeed(next.seed);
        toast.ok('Motion video rendered');
      } catch (error) {
        writer.abort();
        throw error;
      }
    });
  };

  const clearClip = () => {
    task.cancel();
    task.reset();
    setResult((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return null;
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
            <Button size="sm" variant="quiet" icon="shuffle" onClick={shuffle} disabled={task.state.busy}>
              New design
            </Button>
            <Button size="sm" variant="primary" icon="download" disabled={!result || task.state.busy} onClick={download}>
              Save MP4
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
            actions={result ? <IconButton size="sm" variant="quiet" icon="x" label="Clear clip" onClick={clearClip} /> : undefined}
          />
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

        </div>

        <div className="stack">
        <Card flush>
          <CardHead title="Preset" icon="layers" />
          <div className="card-body">
            <IconSelect
              value={preset}
              onChange={(value) => setPreset(value as MotionPreset)}
              options={MOTION_PRESETS.map((entry) => ({
                value: entry.id,
                label: entry.name,
                icon: entry.icon as IconName,
              }))}
              ariaLabel="Motion preset"
            />
          </div>
        </Card>

        <Card flush>
          <CardHead title="Finishing" icon="sliders" />
          <div className="card-body">
            <IconSelect
              value={effect}
              onChange={(value) => setEffect(value as MotionEffect)}
              options={MOTION_EFFECTS.map((entry) => ({
                value: entry.id,
                label: entry.name,
                icon: entry.icon as IconName,
              }))}
              ariaLabel="Finishing effect"
            />
          </div>
        </Card>

        <Card flush>
          <CardHead title="Settings" icon="settings" />
          <div className="card-body col" style={{ gap: 14 }}>
            <Field label="Resolution">
              <IconSelect
                value={resolutionId}
                onChange={setResolutionId}
                options={VIDEO_RESOLUTIONS.map((entry) => {
                  const size = dimensionsFor(aspect, entry.longEdge);
                  return {
                    value: entry.id,
                    label: `${entry.label} · ${size.width}×${size.height}`,
                    icon: entry.longEdge <= limits.video ? 'monitor' : 'lock',
                    note: entry.longEdge > limits.video ? 'Included with a larger plan' : undefined,
                    disabled: entry.longEdge > limits.video,
                  };
                })}
                ariaLabel="Video resolution"
              />
            </Field>
            <Field label="Duration">
              <IconSelect
                value={String(duration)}
                onChange={(value) => setDuration(Number(value))}
                options={MOTION_DURATIONS.map((value) => ({ value: String(value), label: `${value} seconds`, icon: 'clock' }))}
                ariaLabel="Clip duration"
              />
            </Field>
            <Field label="Aspect">
              <IconSelect
                value={aspect}
                onChange={setAspect}
                options={ASPECT_OPTIONS.map((entry) => ({ value: entry.id, label: entry.label, icon: ratioIcon(entry.id) }))}
                ariaLabel="Aspect ratio"
              />
            </Field>
            <Field label="Frame rate">
              <IconSelect
                value={String(fps)}
                onChange={(value) => setFps(Number(value))}
                options={[
                  { value: '24', label: '24 fps', icon: 'gauge' },
                  { value: '30', label: '30 fps', icon: 'gauge' },
                  { value: '60', label: '60 fps', icon: 'gauge' },
                ]}
                ariaLabel="Frame rate"
              />
            </Field>
            <Field label="Palette">
              <IconSelect
                value={paletteId}
                onChange={(value) => { setPaletteId(value); setVariant(0); }}
                options={PALETTES.map((entry) => ({
                  value: entry.id,
                  label: entry.name,
                  swatch: entry.colors,
                }))}
                ariaLabel="Colour palette"
              />
            </Field>
            <div className="row" style={{ gap: 8 }}>
              <div className="palette-strip grow" aria-label={`${palette.name} palette`}>
                {palette.colors.map((color, index) => (
                  <span key={`${color}-${index}`} style={{ background: color }} title={color} />
                ))}
              </div>
              <Button size="sm" variant="quiet" icon="shuffle" onClick={() => setVariant(Math.floor(Math.random() * VARIANT_SPACE))} aria-label="Vary palette">
                Vary
              </Button>
            </div>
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
