import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, CardHead, Dropzone, Field, Notice, PageHead, Range, Select, Switch } from '../../components/ui';
import { RunPanel, useTask } from '../../components/toolkit';
import { ASPECT_OPTIONS, IMAGE_MOTION_STYLES, MOTION_DURATIONS, VIDEO_RESOLUTIONS, dimensionsFor, drawImageMotion, type ImageMotionStyle } from '../../engine/motion';
import { Mp4Writer } from '../../engine/video';
import { PALETTES } from '../../lib/random';
import { decodeImage, slugName, type RasterImage } from '../../engine/image';
import { formatBytes, isImageFile, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';

export default function ImageToVideoPage() {
  const [image, setImage] = useState<RasterImage | null>(null);
  const [style, setStyle] = useState<ImageMotionStyle>('kenburns');
  const [duration, setDuration] = useState(10);
  const [aspect, setAspect] = useState('16:9');
  const [resolutionId, setResolutionId] = useState('1080');
  const [fps, setFps] = useState(30);
  const [paletteId, setPaletteId] = useState('slate-mint');
  const [intensity, setIntensity] = useState(0.7);
  const [dark, setDark] = useState(false);
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e9));
  const [result, setResult] = useState<{ url: string; size: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const task = useTask();

  const resolution = VIDEO_RESOLUTIONS.find((entry) => entry.id === resolutionId) ?? VIDEO_RESOLUTIONS[0];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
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
      drawImageMotion(ctx, {
        style,
        image: image.bitmap,
        width,
        height,
        time: ((now - start) / 1000) % duration,
        duration,
        paletteId,
        seed,
        intensity,
        dark,
      });
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [image, style, aspect, duration, paletteId, seed, intensity, dark]);

  useEffect(() => () => image?.bitmap.close(), [image]);

  const loadFile = async (file: File) => {
    if (!isImageFile(file.name, file.type)) {
      toast.error('Use a JPG, PNG or WebP image.');
      return;
    }
    try {
      const loaded = await decodeImage(file, file.name);
      setImage((old) => {
        old?.bitmap.close();
        return loaded;
      });
      setResult(null);
      task.reset();
    } catch {
      toast.error('That image could not be decoded.');
    }
  };

  const run = () => {
    if (!image) return;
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
          drawImageMotion(ctx, {
            style,
            image: image.bitmap,
            width,
            height,
            time: index / fps,
            duration,
            paletteId,
            seed,
            intensity,
            dark,
          });
          await writer.addCanvas(frame, index / fps);
          report(Math.round(((index + 1) / frames) * 97), 'Rendering', `Frame ${index + 1} of ${frames}`);
        }
        const blob = await writer.finish();
        setResult((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { url: URL.createObjectURL(blob), size: blob.size };
        });
      } catch (error) {
        writer.abort();
        throw error;
      }
    });
  };

  const download = async () => {
    if (!result || !image) return;
    const blob = await (await fetch(result.url)).blob();
    const name = slugName(image.name, style, 'mp4');
    const saved = await saveBlob(blob, name, [{ name: 'MP4 video', extensions: ['mp4'] }]);
    if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
  };

  return (
    <div className="fade-in">
      <PageHead
        icon="image"
        title="Image to Motion"
        sub="Turn a still into a cinematic loop with parallax, sweep and reveal styles."
        actions={<Badge tone="plain">{duration}s · {aspect}</Badge>}
      />
      <div className="split">
        <div className="stack">
          <Card flush>
            <CardHead
              title="Preview"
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
                ) : image ? (
                  <canvas ref={canvasRef} style={{ width: '100%', height: 'auto', display: 'block' }} aria-label="Motion preview" />
                ) : (
                  <Dropzone accept=".jpg,.jpeg,.png,.webp" title="Drop a still image" hint="Landscape stills suit 16:9, portraits suit 9:16" icon="image" onFiles={(files) => void loadFile(files[0])} />
                )}
              </div>
              {image && (
                <div className="row-between" style={{ marginTop: 10 }}>
                  <span className="tiny muted">{image.name}</span>
                  <Button size="sm" variant="quiet" icon="x" onClick={() => { image.bitmap.close(); setImage(null); setResult(null); task.reset(); }}>
                    Remove image
                  </Button>
                </div>
              )}
            </div>
          </Card>

          <Card flush>
            <CardHead title="Motion style" icon="layers" />
            <div className="card-body">
              <div className="choice-grid">
                {IMAGE_MOTION_STYLES.map((entry) => (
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
                  <Select value={resolutionId} onChange={setResolutionId} options={VIDEO_RESOLUTIONS.map((entry) => ({ value: entry.id, label: `${entry.label} · ${entry.longEdge} px` }))} />
                </Field>
                <Field label="Frame rate">
                  <Select value={String(fps)} onChange={(value) => setFps(Number(value))} options={[{ value: '24', label: '24 fps' }, { value: '30', label: '30 fps' }, { value: '60', label: '60 fps' }]} />
                </Field>
              </div>
              <Field label="Palette">
                <Select value={paletteId} onChange={setPaletteId} options={PALETTES.map((entry) => ({ value: entry.id, label: entry.name }))} />
              </Field>
              <Range label="Intensity" min={0.2} max={1} step={0.05} value={intensity} format={(value) => `${Math.round(value * 100)}%`} onChange={setIntensity} />
              <div className="row-between">
                <Switch checked={dark} onChange={setDark} label="Dark ground" />
                <Button size="sm" variant="quiet" icon="shuffle" onClick={() => setSeed(Math.floor(Math.random() * 1e9))}>
                  New motion
                </Button>
              </div>
            </div>
          </Card>
          <Card flush>
            <CardHead title="Render" icon="play" />
            <div className="card-body">
              <RunPanel
                tool="image-to-video"
                busy={task.state.busy}
                progress={task.state.progress}
                stage={task.state.stage}
                detail={task.state.detail}
                error={task.state.error}
                warnings={task.state.warnings}
                onRun={run}
                onCancel={task.cancel}
                label="Render motion"
                icon="film"
                disabled={!image}
                hint={!image ? 'Add an image to begin.' : 'Free plan includes 3 renders a day. Pro is unlimited.'}
              />
            </div>
          </Card>
          <Notice icon="info">The image is cover-fitted and animated with deterministic easing, so a re-render of the same seed always matches.</Notice>
        </div>
      </div>
    </div>
  );
}
