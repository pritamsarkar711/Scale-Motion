import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, Card, CardHead, Dropzone, Field, IconSelect, PageHead, Range, Switch } from '../../components/ui';
import { RunPanel, useTask } from '../../components/toolkit';
import type { IconName } from '../../components/Icons';
import { ASPECT_OPTIONS, IMAGE_MOTION_STYLES, MOTION_DURATIONS, VIDEO_RESOLUTIONS, dimensionsFor, drawImageMotion, previewDimensions, type ImageMotionStyle } from '../../engine/motion';
import { Mp4Writer } from '../../engine/video';
import { PALETTES, paletteById } from '../../lib/random';
import { designRecipe, designSignature } from '../../lib/composition';
import { claimDesign, designAccountKey, pickFreshStyle } from '../../lib/unique';
import { nextPaint } from '../../lib/paint';
import { decodeImage, slugName, type RasterImage } from '../../engine/image';
import { formatBytes, isImageFile, saveBlob } from '../../lib/platform';
import { toast } from '../../state/ui';
import { useSession } from '../../state/session';
import { planLimits } from '../../lib/limits';

function fingerprint(seed: number, style: ImageMotionStyle, paletteId: string, dark: boolean): string {
  return `${style}|${paletteId}|${dark ? 'dark' : 'light'}|${designSignature(designRecipe(seed, paletteById(paletteId), dark))}`;
}

function startPhoto(accountKey: string): { style: ImageMotionStyle; paletteId: string; dark: boolean; seed: number } {
  const style = pickFreshStyle(accountKey, 'photo-video', IMAGE_MOTION_STYLES.map((entry) => entry.id));
  const paletteId = PALETTES[Math.floor(Math.random() * PALETTES.length)].id;
  const dark = Math.random() > 0.6;
  const seed = claimDesign(accountKey, 'photo-video', (candidate) => fingerprint(candidate, style, paletteId, dark)).seed;
  return { style, paletteId, dark, seed };
}

export default function ImageToVideoPage() {
  const userKey = useSession((s) => s.user?.id || s.user?.email);
  const accountKey = useMemo(() => designAccountKey(userKey), [userKey]);
  const [image, setImage] = useState<RasterImage | null>(null);
  const [start] = useState(() => startPhoto(accountKey));
  const [style, setStyle] = useState<ImageMotionStyle>(start.style);
  const [duration, setDuration] = useState(10);
  const [aspect, setAspect] = useState('16:9');
  const [resolutionId, setResolutionId] = useState('1080');
  const [fps, setFps] = useState(30);
  const [paletteId, setPaletteId] = useState(start.paletteId);
  const [intensity, setIntensity] = useState(0.7);
  const [dark, setDark] = useState(start.dark);
  const [seed, setSeed] = useState(start.seed);
  const [result, setResult] = useState<{ url: string; size: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const task = useTask('image-to-video');
  const plan = useSession((s) => s.plan);
  const planCode = useSession((s) => s.planCode);
  const limits = planLimits(plan, planCode);

  const allowedResolutions = VIDEO_RESOLUTIONS.filter((entry) => entry.longEdge <= limits.video);
  const resolution = allowedResolutions.find((entry) => entry.id === resolutionId) ?? allowedResolutions[allowedResolutions.length - 1];
  const palette = paletteById(paletteId);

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
  }, [image, style, aspect, duration, paletteId, intensity, dark, resolutionId, fps]);

  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image || result || task.state.busy) return;
    let { width, height } = previewDimensions(canvas, aspect, 720);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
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
      if (now - last < 32) return;
      last = now;
      if (resized) {
        resized = false;
        const next = previewDimensions(canvas, aspect, 720);
        if (next.width !== width || next.height !== height) {
          width = next.width;
          height = next.height;
          canvas.width = width;
          canvas.height = height;
        }
      }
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
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [image, style, aspect, duration, paletteId, seed, intensity, dark, result, task.state.busy]);

  useEffect(() => () => image?.bitmap.close(), [image]);

  const loadFile = async (file: File) => {
    if (!isImageFile(file.name, file.type)) {
      toast.error('Use a JPG, PNG or WebP image.');
      return;
    }
    try {
      const loaded = await decodeImage(file, file.name);
      setImage(loaded);
      setResult((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return null;
      });
      task.cancel();
      task.reset();
    } catch {
      toast.error('That image could not be decoded.');
    }
  };

  const shuffleMotion = () => {
    task.reset();
    const nextStyle = pickFreshStyle(accountKey, 'photo-video', IMAGE_MOTION_STYLES.map((entry) => entry.id));
    const palettePool = PALETTES.filter((entry) => entry.id !== paletteId);
    const nextPalette = palettePool[Math.floor(Math.random() * palettePool.length)].id;
    const nextDark = Math.random() > 0.55;
    const next = claimDesign(accountKey, 'photo-video', (candidate) => fingerprint(candidate, nextStyle, nextPalette, nextDark));
    setResult((old) => {
      if (old) URL.revokeObjectURL(old.url);
      return null;
    });
    setStyle(nextStyle);
    setPaletteId(nextPalette);
    setSeed(next.seed);
    setIntensity(0.25 + Math.random() * 0.7);
    setDark(nextDark);
    setAspect((current) => {
      const options = ASPECT_OPTIONS.filter((entry) => entry.id !== current);
      return options[Math.floor(Math.random() * options.length)].id;
    });
    setResolutionId(allowedResolutions[Math.floor(Math.random() * allowedResolutions.length)].id);
  };

  const run = () => {
    if (!image) return;
    void task.run(async (report, signal) => {
      const { width, height } = dimensionsFor(aspect, resolution.longEdge);
      const frames = Math.max(1, Math.round(duration * fps));
      report(2, 'Preparing', `${width}×${height} · ${frames} frames`);
      await nextPaint();
      const writer = await Mp4Writer.create({ width, height, fps, bitrate: Math.round(width * height * fps * 0.1) });
      const frame = document.createElement('canvas');
      frame.width = width;
      frame.height = height;
      const ctx = frame.getContext('2d');
      if (!ctx) throw new Error('Canvas is unavailable.');
      let lastPercent = -1;
      try {
        for (let index = 0; index < frames; index++) {
          if (signal.aborted) {
            writer.abort();
            throw new Error('Cancelled');
          }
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
          const percent = Math.round(((index + 1) / frames) * 96);
          if (percent !== lastPercent && (index % 3 === 0 || index === frames - 1)) {
            lastPercent = percent;
            report(percent, 'Rendering', `Frame ${index + 1} of ${frames}`);
          }
        }
        report(97, 'Encoding', 'Writing MP4 container');
        await nextPaint();
        const blob = await writer.finish();
        if (signal.aborted) return;
        setResult((old) => {
          if (old) URL.revokeObjectURL(old.url);
          return { url: URL.createObjectURL(blob), size: blob.size };
        });
        const next = claimDesign(accountKey, 'photo-video', (candidate) => fingerprint(candidate, style, paletteId, dark));
        setSeed(next.seed);
        toast.ok('Photo motion rendered');
      } catch (error) {
        writer.abort();
        throw error;
      }
    });
  };

  const download = async () => {
    if (!result || !image) return;
    const name = slugName(image.name, style, 'mp4');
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
        icon="image"
        title="Photo to Video"
        actions={
          <Button size="sm" variant="quiet" icon="shuffle" onClick={shuffleMotion} disabled={task.state.busy}>
            New motion
          </Button>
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
                {result && <Badge tone="plain">{formatBytes(result.size)}</Badge>}
                <Button size="sm" variant="primary" icon="download" disabled={!result || task.state.busy} onClick={download}>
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
                <Dropzone accept=".jpg,.jpeg,.png,.webp" title="Drop a still image" icon="image" onFiles={(files) => void loadFile(files[0])} />
              )}
            </div>
            {image && (
              <div className="row" style={{ marginTop: 10, justifyContent: 'flex-end' }}>
                <Button
                  size="sm"
                  variant="quiet"
                  icon="x"
                  disabled={task.state.busy}
                  onClick={() => {
                    task.cancel();
                    setImage(null);
                    setResult((old) => {
                      if (old) URL.revokeObjectURL(old.url);
                      return null;
                    });
                    task.reset();
                  }}
                >
                  Remove image
                </Button>
              </div>
            )}
          </div>
        </Card>

        </div>

        <div className="stack">
        <Card flush>
          <CardHead title="Motion style" icon="layers" />
          <div className="card-body">
            <IconSelect
              value={style}
              onChange={(value) => setStyle(value as ImageMotionStyle)}
              options={IMAGE_MOTION_STYLES.map((entry) => ({
                value: entry.id,
                label: entry.name,
                icon: entry.icon as IconName,
              }))}
              ariaLabel="Motion style"
            />
          </div>
        </Card>

        <Card flush>
          <CardHead title="Settings" icon="sliders" />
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
                options={ASPECT_OPTIONS.map((entry) => ({ value: entry.id, label: entry.label, icon: 'crop' }))}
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
                onChange={setPaletteId}
                options={PALETTES.map((entry) => ({
                  value: entry.id,
                  label: entry.name,
                  swatch: entry.colors,
                }))}
                ariaLabel="Colour palette"
              />
            </Field>
            <div className="palette-strip" aria-label={`${palette.name} palette`}>
              {palette.colors.map((color) => <span key={color} style={{ background: color }} title={color} />)}
            </div>
            <Range label="Intensity" min={0.2} max={1} step={0.05} value={intensity} format={(value) => `${Math.round(value * 100)}%`} onChange={setIntensity} />
            <Switch checked={dark} onChange={setDark} label="Dark ground" />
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
            />
          </div>
        </Card>
        </div>
      </div>
    </div>
  );
}
