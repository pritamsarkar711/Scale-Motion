import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, CardHead, Field, PageHead, Range, Segmented, Select, Switch, TextInput } from '../../components/ui';
import { RunPanel, useTask } from '../../components/toolkit';
import { ASPECT_OPTIONS, MOTION_DURATIONS, MOTION_PRESETS, VIDEO_RESOLUTIONS, dimensionsFor, drawMotion, type MotionPreset } from '../../engine/motion';
import { Mp4Writer } from '../../engine/video';
import { PALETTES } from '../../lib/random';
import { slugName } from '../../engine/image';
import { formatBytes, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';

export default function MotionVideoPage() {
  const [preset, setPreset] = useState<MotionPreset>('kinetic');
  const [paletteId, setPaletteId] = useState('sand-rust');
  const [duration, setDuration] = useState(10);
  const [aspect, setAspect] = useState('16:9');
  const [resolutionId, setResolutionId] = useState('1080');
  const [fps, setFps] = useState(30);
  const [text, setText] = useState('Scalmo');
  const [density, setDensity] = useState(0.6);
  const [dark, setDark] = useState(true);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  const [result, setResult] = useState<{ url: string; size: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const task = useTask();

  const resolution = VIDEO_RESOLUTIONS.find((entry) => entry.id === resolutionId) ?? VIDEO_RESOLUTIONS[0];

  useEffect(() => {
    setResult((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return null;
    });
  }, [preset, paletteId, seed, aspect, text, density, dark, duration, resolutionId, fps]);

  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height } = dimensionsFor(aspect, 720);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let frame = 0;
    let last = 0;
    const start = performance.now();
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < 32) return;
      last = now;
      drawMotion(ctx, {
        preset,
        paletteId,
        seed,
        width,
        height,
        time: ((now - start) / 1000) % duration,
        duration,
        text,
        density,
        dark,
      });
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [preset, paletteId, seed, aspect, text, density, dark, duration]);

  const run = () => {
    void task.run(async (report, signal) => {
      const { width, height } = dimensionsFor(aspect, resolution.longEdge);
      const frames = Math.max(1, Math.round(duration * fps));
      const writer = await Mp4Writer.create({ width, height, fps, bitrate: Math.round(width * height * fps * 0.1) });
      try {
        for (let index = 0; index < frames; index++) {
          if (signal.aborted) {
            writer.abort();
            throw new Error('Cancelled');
          }
          const frame = document.createElement('canvas');
          frame.width = width;
          frame.height = height;
          const ctx = frame.getContext('2d');
          if (!ctx) throw new Error('Canvas is unavailable.');
          drawMotion(ctx, {
            preset,
            paletteId,
            seed,
            width,
            height,
            time: index / fps,
            duration,
            text,
            density,
            dark,
          });
          await writer.addCanvas(frame, index / fps);
          report(Math.round(((index + 1) / frames) * 97), 'Rendering', `Frame ${index + 1} of ${frames}`);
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
    const name = slugName(text || preset, `${aspect.replace(':', 'x')}-${duration}s`, 'mp4');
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
        icon="play"
        title="Motion Generator"
        actions={
          <div className="row" style={{ gap: 6 }}>
            <Badge tone="plain">{duration}s · {aspect}</Badge>
            <Button size="sm" variant="quiet" icon="shuffle" onClick={() => setSeed(Math.floor(Math.random() * 1e9))}>
              Shuffle
            </Button>
          </div>
        }
      />
      <div className="split">
        <div className="stack">
          <Card flush>
            <CardHead
              title="Live preview"
              icon="eye"
              actions={
                <div className="row" style={{ gap: 6 }}>
                  {result && <Badge tone="plain">{formatBytes(result.size)}</Badge>}
                  <Button size="sm" variant="primary" icon="download" disabled={!result} onClick={download}>
                    Save MP4
                  </Button>
                </div>
              }
            />
            <div className="card-body">
              <div className="preview" style={{ padding: 0, overflow: 'hidden', background: '#0b0d0f' }}>
                {result ? (
                  <video src={result.url} controls loop className="preview-media" style={{ maxHeight: 460 }} />
                ) : (
                  <canvas ref={canvasRef} style={{ width: '100%', height: 'auto', display: 'block' }} aria-label="Motion preview" />
                )}
              </div>
              <div className="row-between" style={{ marginTop: 10 }}>
                <span className="tiny muted">{resolution.label}</span>
              </div>
            </div>
          </Card>

          <Card flush>
            <CardHead title="Preset" icon="layers" />
            <div className="card-body">
              <div className="choice-grid">
                {MOTION_PRESETS.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    className={`choice ${preset === entry.id ? 'is-active' : ''}`}
                    onClick={() => setPreset(entry.id)}
                  >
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
              <div className="grid grid-2">
                <Field label="Duration">
                  <Select value={String(duration)} onChange={(value) => setDuration(Number(value))} options={MOTION_DURATIONS.map((value) => ({ value: String(value), label: `${value} s` }))} />
                </Field>
                <Field label="Aspect">
                  <Select value={aspect} onChange={setAspect} options={ASPECT_OPTIONS.map((entry) => ({ value: entry.id, label: entry.label }))} />
                </Field>
              </div>
              <div className="grid grid-2">
                <Field label="Resolution">
                  <Segmented
                    value={resolutionId}
                    onChange={setResolutionId}
                    options={VIDEO_RESOLUTIONS.map((entry) => ({ value: entry.id, label: entry.label, icon: 'monitor' as const }))}
                    block
                  />
                </Field>
                <Field label="Frame rate">
                  <Select value={String(fps)} onChange={(value) => setFps(Number(value))} options={[{ value: '24', label: '24 fps' }, { value: '30', label: '30 fps' }, { value: '60', label: '60 fps' }]} />
                </Field>
              </div>
              <Field label="Palette">
                <Select value={paletteId} onChange={setPaletteId} options={PALETTES.map((entry) => ({ value: entry.id, label: entry.name }))} />
              </Field>
              <Field label="Caption">
                <TextInput value={text} onChange={(event) => setText(event.target.value)} maxLength={48} />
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
