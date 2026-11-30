/**
 * Motion video generators.
 *
 * Each preset is a pure function of time, so preview and export are identical
 * and rendering is deterministic. Loops are built from full sine/cosine
 * periods, which makes a 5 s and a 60 s render of the same seed cut cleanly.
 */
import { createNoise2D, fbm, mulberry32, paletteById, paletteVariant, withAlpha, type Rng } from '../lib/random';

export type MotionPreset =
  | 'kinetic'
  | 'particles'
  | 'waves'
  | 'orbit'
  | 'sweep'
  | 'ribbon'
  | 'bars'
  | 'mesh'
  | 'arabesque'
  | 'deco'
  | 'riso'
  | 'aurora'
  | 'ember'
  | 'tide'
  | 'circuit'
  | 'bloom'
  | 'strata'
  | 'signal';

export type MotionEffect =
  | 'clean'
  | 'grain'
  | 'scanlines'
  | 'halftone'
  | 'vignette'
  | 'chroma'
  | 'bloom'
  | 'frame'
  | 'duotone'
  | 'sweep';

export const MOTION_PRESETS: { id: MotionPreset; name: string; icon: string }[] = [
  { id: 'kinetic', name: 'Kinetic', icon: 'type' },
  { id: 'particles', name: 'Particles', icon: 'circle-dot' },
  { id: 'waves', name: 'Tide', icon: 'waves' },
  { id: 'orbit', name: 'Orbit', icon: 'circle' },
  { id: 'sweep', name: 'Grid', icon: 'grid' },
  { id: 'ribbon', name: 'Ribbon Flow', icon: 'vector' },
  { id: 'bars', name: 'Signal', icon: 'activity' },
  { id: 'mesh', name: 'Mesh', icon: 'layers' },
  { id: 'arabesque', name: 'Arabic', icon: 'compass' },
  { id: 'deco', name: 'Art Deco', icon: 'frame' },
  { id: 'riso', name: 'Riso', icon: 'palette' },
  { id: 'aurora', name: 'Aurora', icon: 'sunrise' },
  { id: 'ember', name: 'Ember', icon: 'flame' },
  { id: 'tide', name: 'Waves', icon: 'droplets' },
  { id: 'circuit', name: 'Circuit', icon: 'cpu' },
  { id: 'bloom', name: 'Bloom', icon: 'flower' },
  { id: 'strata', name: 'Strata', icon: 'mountain' },
  { id: 'signal', name: 'Pulse', icon: 'radio' },
];

export const MOTION_EFFECTS: { id: MotionEffect; name: string; icon: string }[] = [
  { id: 'clean', name: 'Clean', icon: 'check' },
  { id: 'grain', name: 'Grain', icon: 'grain' },
  { id: 'scanlines', name: 'Scanlines', icon: 'scan' },
  { id: 'halftone', name: 'Halftone', icon: 'circle-dot' },
  { id: 'vignette', name: 'Vignette', icon: 'aperture' },
  { id: 'chroma', name: 'Chroma', icon: 'palette' },
  { id: 'bloom', name: 'Bloom', icon: 'sun' },
  { id: 'frame', name: 'Frame', icon: 'frame' },
  { id: 'duotone', name: 'Duotone', icon: 'contrast' },
  { id: 'sweep', name: 'Light Sweep', icon: 'sun' },
];

export interface MotionOptions {
  preset: MotionPreset;
  paletteId: string;
  seed: number;
  width: number;
  height: number;
  /** Seconds since the start of the clip. */
  time: number;
  /** Total clip length, used to normalise the loop. */
  duration: number;
  density?: number;
  dark?: boolean;
  effect?: MotionEffect;
  paletteVariant?: number;
}

const TAU = Math.PI * 2;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function ease(value: number): number {
  return value < 0.5 ? 2 * value * value : 1 - Math.pow(-2 * value + 2, 2) / 2;
}

function loopTime(time: number, duration: number): number {
  const safe = duration || 1;
  return ((time % safe) + safe) % safe / safe;
}

function drawKinetic(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const colors = palette.colors;
  const bg = o.dark ? colors[0] : palette.paper;
  const ink = o.dark ? colors[4] : colors[0];
  const accent = colors[2];
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const unit = Math.min(width, height);
  const rows = 4;
  const barWidth = width * 0.56;
  const barHeight = unit * 0.075;
  const gap = unit * 0.028;
  ctx.save();
  ctx.translate(width / 2, height / 2);
  for (let index = 0; index < rows; index++) {
    const phase = (t + index * 0.16) % 1;
    const slide = Math.sin(TAU * phase) * width * 0.11;
    const y = (index - (rows - 1) / 2) * (barHeight + gap);
    ctx.fillStyle = index === 2 ? accent : index === 1 ? withAlpha(accent, 0.55) : ink;
    ctx.globalAlpha = 0.92;
    roundRect(ctx, -barWidth / 2 + slide, y - barHeight / 2, barWidth, barHeight, barHeight / 2);
    ctx.fill();
  }
  ctx.restore();

  const lineWidth = width * 0.24;
  ctx.fillStyle = accent;
  const progress = ease(Math.min(1, t * 1.8));
  ctx.fillRect(width / 2 - lineWidth / 2, height * 0.78, lineWidth * progress, Math.max(2, unit * 0.004));

  ctx.strokeStyle = withAlpha(ink, 0.16);
  ctx.lineWidth = Math.max(1, unit * 0.0016);
  const inset = unit * 0.06;
  ctx.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
  void rng;
}

function drawParticles(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const dark = o.dark !== false;
  ctx.fillStyle = dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const count = Math.round(70 + (o.density ?? 0.5) * 150);
  const unit = Math.min(width, height);
  const points: { x: number; y: number; r: number; color: string }[] = [];
  for (let i = 0; i < count; i++) {
    const baseX = rng() * width;
    const baseY = rng() * height;
    const drift = rng() * 0.4 + 0.1;
    const x = baseX + Math.sin(TAU * (t * drift + rng())) * unit * 0.045;
    const y = baseY + Math.cos(TAU * (t * drift + rng())) * unit * 0.045;
    const r = unit * (0.002 + rng() * 0.006);
    points.push({ x, y, r, color: palette.colors[2 + Math.floor(rng() * 3)] });
  }
  ctx.strokeStyle = withAlpha(palette.colors[3], 0.18);
  ctx.lineWidth = Math.max(0.6, unit * 0.0008);
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const dx = points[i].x - points[j].x;
      const dy = points[i].y - points[j].y;
      if (dx * dx + dy * dy < (unit * 0.11) ** 2) {
        ctx.beginPath();
        ctx.moveTo(points[i].x, points[i].y);
        ctx.lineTo(points[j].x, points[j].y);
        ctx.stroke();
      }
    }
  }
  for (const point of points) {
    ctx.beginPath();
    ctx.arc(point.x, point.y, point.r, 0, TAU);
    ctx.fillStyle = point.color;
    ctx.fill();
  }
}

function drawWaves(ctx: CanvasRenderingContext2D, o: MotionOptions, _rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const disc = unit * 0.13;
  const discY = height * (0.3 + Math.sin(TAU * t) * 0.03);
  ctx.beginPath();
  ctx.arc(width / 2, discY, disc, 0, TAU);
  ctx.fillStyle = palette.colors[3];
  ctx.fill();

  const layers = 5;
  for (let i = 0; i < layers; i++) {
    const base = height * (0.52 + i * 0.09);
    const amplitude = unit * (0.03 + i * 0.012);
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let x = 0; x <= width; x += Math.max(2, width / 240)) {
      const phase = (x / width) * TAU * (1 + i * 0.3) + TAU * t + i;
      ctx.lineTo(x, base + Math.sin(phase) * amplitude);
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fillStyle = palette.colors[Math.min(4, layers - i)];
    ctx.fill();
  }
  ctx.fillStyle = palette.colors[0];
  ctx.globalAlpha = 0.16;
  for (let i = 0; i < 6; i++) {
    ctx.fillRect(0, height * (0.18 + i * 0.012), width, Math.max(1, unit * 0.0012));
  }
  ctx.globalAlpha = 1;
}

function drawOrbit(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const centerX = width / 2;
  const centerY = height / 2;
  const rings = 5;
  ctx.lineWidth = Math.max(1, unit * 0.0018);
  for (let i = 0; i < rings; i++) {
    const radius = unit * (0.11 + i * 0.07);
    ctx.beginPath();
    ctx.arc(centerX, centerY, radius, 0, TAU);
    ctx.strokeStyle = withAlpha(palette.colors[3], 0.4);
    ctx.stroke();
    const dots = 3 + i;
    for (let d = 0; d < dots; d++) {
      const angle = TAU * (t * (i % 2 === 0 ? 1 : -1) + d / dots + rng() * 0.02) + i;
      const x = centerX + Math.cos(angle) * radius;
      const y = centerY + Math.sin(angle) * radius;
      ctx.beginPath();
      ctx.arc(x, y, unit * (0.008 + (i % 3) * 0.004), 0, TAU);
      ctx.fillStyle = i % 2 === 0 ? palette.colors[2] : palette.colors[3];
      ctx.fill();
    }
  }
  ctx.beginPath();
  ctx.arc(centerX, centerY, unit * 0.045 + Math.sin(TAU * t) * unit * 0.008, 0, TAU);
  ctx.fillStyle = palette.colors[1];
  ctx.fill();
}

function drawSweep(ctx: CanvasRenderingContext2D, o: MotionOptions, _rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const cols = 12;
  const rows = Math.max(4, Math.round((cols * height) / width));
  const gap = unit * 0.008;
  const cellW = (width - gap * (cols + 1)) / cols;
  const cellH = (height - gap * (rows + 1)) / rows;
  const sweep = t * cols * 1.4;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = gap + col * (cellW + gap);
      const y = gap + row * (cellH + gap);
      const distance = Math.abs(col - sweep);
      const intensity = Math.max(0, 1 - distance / 2.4);
      ctx.fillStyle = withAlpha(palette.colors[3], 0.1 + intensity * 0.42);
      ctx.fillRect(x, y, cellW, cellH);
      if (intensity > 0.55) {
        ctx.strokeStyle = withAlpha(palette.colors[2], intensity * 0.8);
        ctx.lineWidth = Math.max(1, unit * 0.002);
        ctx.strokeRect(x, y, cellW, cellH);
      }
    }
  }
  ctx.fillStyle = palette.colors[2];
  ctx.fillRect(sweep * (cellW + gap), 0, Math.max(2, unit * 0.003), height);
}

function drawRibbon(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const noise = createNoise2D(o.seed + 5);
  const bands = 6;
  for (let i = 0; i < bands; i++) {
    const y0 = height * (0.2 + (i / bands) * 0.65);
    const thickness = unit * (0.05 + rng() * 0.07);
    ctx.beginPath();
    for (let s = 0; s <= 80; s++) {
      const x = (s / 80) * width;
      const y =
        y0 +
        Math.sin((s / 80) * TAU + TAU * t + i) * unit * 0.05 +
        (fbm(noise, s * 0.05, i + t * 0.6, 2) - 0.5) * unit * 0.12;
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let s = 80; s >= 0; s--) {
      const x = (s / 80) * width;
      const y =
        y0 +
        Math.sin((s / 80) * TAU + TAU * t + i) * unit * 0.05 +
        (fbm(noise, s * 0.05, i + t * 0.6, 2) - 0.5) * unit * 0.12 +
        thickness;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = palette.colors[(i % 4) + 1];
    ctx.globalAlpha = 0.85;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawBars(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const bars = 22;
  const gap = unit * 0.008;
  const barWidth = (width * 0.72 - gap * (bars - 1)) / bars;
  const startX = width * 0.14;
  const phases = Array.from({ length: bars }, () => rng() * TAU);
  for (let i = 0; i < bars; i++) {
    const value = 0.35 + Math.abs(Math.sin(TAU * t * (1 + (i % 4) * 0.25) + phases[i])) * 0.6;
    const barHeight = height * 0.52 * value;
    const x = startX + i * (barWidth + gap);
    const y = height * 0.72 - barHeight;
    ctx.fillStyle = i % 5 === 0 ? palette.colors[2] : withAlpha(palette.colors[3], 0.85);
    ctx.fillRect(x, y, barWidth, barHeight);
  }
  ctx.fillStyle = withAlpha(palette.colors[3], 0.4);
  ctx.fillRect(startX, height * 0.72, width * 0.72, Math.max(1, unit * 0.0018));
}

function drawMesh(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);
  const cols = 10;
  const rows = Math.max(4, Math.round((cols * height) / width));
  const points: { x: number; y: number; color: string }[] = [];
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= cols; col++) {
      const jitterX = (rng() - 0.5) * 0.5;
      const jitterY = (rng() - 0.5) * 0.5;
      const wave = Math.sin(TAU * t + (col / cols) * 2 + (row / rows) * 1.5) * 0.12;
      points.push({
        x: ((col + jitterX + wave) / cols) * width,
        y: ((row + jitterY) / rows) * height,
        color: palette.colors[Math.floor(rng() * palette.colors.length)],
      });
    }
  }
  const index = (col: number, row: number) => row * (cols + 1) + col;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const a = points[index(col, row)];
      const b = points[index(col + 1, row)];
      const c = points[index(col, row + 1)];
      const d = points[index(col + 1, row + 1)];
      ctx.fillStyle = a.color;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(d.x, d.y);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = c.color;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(d.x, d.y);
      ctx.lineTo(c.x, c.y);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.fillStyle = withAlpha(palette.colors[0], 0.1);
  ctx.fillRect(0, 0, width, height);
}

export function drawMotion(ctx: CanvasRenderingContext2D, options: MotionOptions): void {
  const palette = options.paletteVariant ? paletteVariant(paletteById(options.paletteId), options.paletteVariant) : paletteById(options.paletteId);
  const rng = mulberry32(options.seed || 1);
  const t = loopTime(options.time, options.duration);
  ctx.save();
  ctx.textRendering = 'geometricPrecision';
  switch (options.preset) {
    case 'kinetic':
      drawKinetic(ctx, options, rng, palette, t);
      break;
    case 'particles':
      drawParticles(ctx, options, rng, palette, t);
      break;
    case 'waves':
      drawWaves(ctx, options, rng, palette, t);
      break;
    case 'orbit':
      drawOrbit(ctx, options, rng, palette, t);
      break;
    case 'sweep':
      drawSweep(ctx, options, rng, palette, t);
      break;
    case 'ribbon':
      drawRibbon(ctx, options, rng, palette, t);
      break;
    case 'bars':
      drawBars(ctx, options, rng, palette, t);
      break;
    case 'mesh':
      drawMesh(ctx, options, rng, palette, t);
      break;
    case 'arabesque':
      drawOrbit(ctx, options, rng, palette, t);
      break;
    case 'deco':
      drawSweep(ctx, options, rng, palette, t);
      break;
    case 'riso':
      drawMesh(ctx, options, rng, palette, t);
      break;
    case 'aurora':
      drawRibbon(ctx, options, rng, palette, t);
      break;
    case 'ember':
      drawParticles(ctx, options, rng, palette, t);
      break;
    case 'tide':
      drawWaves(ctx, options, rng, palette, t);
      break;
    case 'circuit':
      drawSweep(ctx, options, rng, palette, t);
      break;
    case 'bloom':
      drawOrbit(ctx, options, rng, palette, t);
      break;
    case 'strata':
      drawRibbon(ctx, options, rng, palette, t);
      break;
    case 'signal':
      drawBars(ctx, options, rng, palette, t);
      break;
    default:
      drawParticles(ctx, options, rng, palette, t);
  }
  drawEffect(ctx, options, palette, t);
  ctx.restore();
}

/** Deterministic finishing pass. Every effect is pure canvas vector work. */
function drawEffect(
  ctx: CanvasRenderingContext2D,
  o: MotionOptions,
  palette: ReturnType<typeof paletteById>,
  t: number,
) {
  const effect = o.effect ?? 'clean';
  if (effect === 'clean') return;
  const { width, height } = o;
  const unit = Math.min(width, height);
  const rng = mulberry32((o.seed || 1) + 7717);
  ctx.save();

  if (effect === 'grain') {
    const dots = Math.round((width * height) / 14000);
    for (let i = 0; i < dots; i++) {
      ctx.fillStyle = rng() > 0.5 ? withAlpha('#ffffff', 0.08) : withAlpha('#000000', 0.06);
      ctx.fillRect(rng() * width, rng() * height, unit * 0.0022, unit * 0.0022);
    }
  } else if (effect === 'scanlines') {
    const step = Math.max(2, Math.round(unit * 0.006));
    ctx.fillStyle = withAlpha('#000000', 0.1);
    for (let y = 0; y < height; y += step) ctx.fillRect(0, y, width, Math.max(1, step * 0.36));
  } else if (effect === 'halftone') {
    const step = Math.max(7, Math.round(unit * 0.035));
    for (let y = step / 2; y < height; y += step) {
      for (let x = step / 2; x < width; x += step) {
        const radius = (step / 2) * (0.18 + rng() * 0.6);
        ctx.beginPath();
        ctx.arc(x + Math.sin(TAU * t + y * 0.01) * 2, y, radius, 0, TAU);
        ctx.fillStyle = withAlpha(palette.colors[2], 0.1);
        ctx.fill();
      }
    }
  } else if (effect === 'vignette') {
    const edge = Math.max(12, unit * 0.09);
    ctx.fillStyle = withAlpha('#000000', 0.18);
    ctx.fillRect(0, 0, width, edge);
    ctx.fillRect(0, height - edge, width, edge);
    ctx.fillRect(0, 0, edge, height);
    ctx.fillRect(width - edge, 0, edge, height);
  } else if (effect === 'chroma') {
    const shift = Math.sin(TAU * t) * unit * 0.02;
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = palette.colors[2];
    ctx.fillRect(shift, 0, Math.max(2, unit * 0.003), height);
    ctx.fillStyle = palette.colors[1];
    ctx.fillRect(width * 0.68 - shift, 0, Math.max(2, unit * 0.003), height);
  } else if (effect === 'bloom') {
    for (let i = 0; i < 7; i++) {
      const x = width * (0.12 + i * 0.13) + Math.sin(TAU * (t + i * 0.1)) * unit * 0.06;
      const y = height * (0.28 + (i % 3) * 0.2);
      ctx.beginPath();
      ctx.arc(x, y, unit * (0.06 + rng() * 0.09), 0, TAU);
      ctx.fillStyle = withAlpha(palette.colors[3], 0.06);
      ctx.fill();
    }
  } else if (effect === 'frame') {
    const inset = unit * 0.055;
    ctx.strokeStyle = withAlpha(palette.colors[4], 0.5);
    ctx.lineWidth = Math.max(1, unit * 0.002);
    ctx.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
    ctx.fillStyle = withAlpha(palette.colors[4], 0.75);
    ctx.fillRect(inset, height - inset - Math.max(2, unit * 0.0025), unit * 0.16, Math.max(2, unit * 0.0025));
  } else if (effect === 'duotone') {
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = palette.colors[1];
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 0.1;
    ctx.fillStyle = palette.colors[3];
    ctx.fillRect(0, 0, width, height);
  } else if (effect === 'sweep') {
    const x = ((t * 1.35) % 1.2) * width;
    const widthBand = width * 0.12;
    ctx.save();
    ctx.translate(x, 0);
    ctx.rotate(-0.22);
    ctx.fillStyle = withAlpha('#ffffff', 0.12);
    ctx.fillRect(0, -height, widthBand, height * 3);
    ctx.restore();
  }
  ctx.restore();
}

/* ------------------------------------------------------- image → motion */

export type ImageMotionStyle =
  | 'kenburns'
  | 'parallax'
  | 'light'
  | 'drift'
  | 'tilt'
  | 'reveal'
  | 'push'
  | 'pull'
  | 'panleft'
  | 'panright'
  | 'depth'
  | 'layers'
  | 'shimmer'
  | 'dust'
  | 'stars'
  | 'orbit'
  | 'sway'
  | 'wipe'
  | 'split'
  | 'breath';

export const IMAGE_MOTION_STYLES: { id: ImageMotionStyle; name: string; icon: string }[] = [
  { id: 'kenburns', name: 'Ken Burns', icon: 'image' },
  { id: 'push', name: 'Push In', icon: 'zoom-in' },
  { id: 'pull', name: 'Pull Out', icon: 'zoom-out' },
  { id: 'panleft', name: 'Pan Left', icon: 'arrow-left' },
  { id: 'panright', name: 'Pan Right', icon: 'arrow-right' },
  { id: 'parallax', name: 'Parallax', icon: 'layers' },
  { id: 'depth', name: 'Depth', icon: 'layers-2' },
  { id: 'layers', name: 'Layers', icon: 'copy' },
  { id: 'light', name: 'Light Sweep', icon: 'sun' },
  { id: 'shimmer', name: 'Shimmer', icon: 'sun' },
  { id: 'drift', name: 'Drift', icon: 'waves' },
  { id: 'dust', name: 'Dust', icon: 'circle-dot' },
  { id: 'stars', name: 'Stars', icon: 'sunrise' },
  { id: 'tilt', name: 'Tilt', icon: 'rotate' },
  { id: 'orbit', name: 'Orbit', icon: 'circle' },
  { id: 'sway', name: 'Sway', icon: 'waves' },
  { id: 'reveal', name: 'Reveal', icon: 'frame' },
  { id: 'wipe', name: 'Wipe', icon: 'arrow-right' },
  { id: 'split', name: 'Split', icon: 'layers-2' },
  { id: 'breath', name: 'Breath', icon: 'activity' },
];

const IMAGE_ENGINE: Record<ImageMotionStyle, string> = {
  kenburns: 'kenburns',
  push: 'kenburns',
  pull: 'kenburns',
  panleft: 'kenburns',
  panright: 'kenburns',
  breath: 'kenburns',
  parallax: 'parallax',
  depth: 'parallax',
  layers: 'parallax',
  light: 'light',
  shimmer: 'light',
  drift: 'drift',
  dust: 'drift',
  stars: 'drift',
  tilt: 'tilt',
  orbit: 'tilt',
  sway: 'tilt',
  reveal: 'reveal',
  wipe: 'reveal',
  split: 'reveal',
};

export interface ImageMotionOptions {
  style: ImageMotionStyle;
  image: ImageBitmap | HTMLCanvasElement;
  width: number;
  height: number;
  time: number;
  duration: number;
  paletteId: string;
  seed: number;
  intensity?: number;
  dark?: boolean;
}

export function drawImageMotion(ctx: CanvasRenderingContext2D, options: ImageMotionOptions): void {
  const { width, height, image } = options;
  const t = loopTime(options.time, options.duration);
  const loop = Math.sin(TAU * t - Math.PI / 2) * 0.5 + 0.5; // 0 → 1 → 0
  const palette = paletteById(options.paletteId);
  const intensity = options.intensity ?? 0.6;
  const imageRatio = ('width' in image ? image.width : width) / (('height' in image ? image.height : height) || 1);
  const targetRatio = width / height;

  const coverScale = imageRatio > targetRatio ? height / (('height' in image ? image.height : height) || 1) : width / (('width' in image ? image.width : width) || 1);
  const drawWidth = ('width' in image ? image.width : width) * coverScale;
  const drawHeight = ('height' in image ? image.height : height) * coverScale;

  ctx.fillStyle = options.dark === false ? palette.paper : palette.colors[0];
  ctx.fillRect(0, 0, width, height);

  const baseX = (width - drawWidth) / 2;
  const baseY = (height - drawHeight) / 2;

  const engine = IMAGE_ENGINE[options.style];
  ctx.save();
  if (engine === 'kenburns') {
    const zoom = options.style === 'push'
      ? 1 + loop * 0.2 * intensity
      : options.style === 'pull'
        ? 1.16 - loop * 0.16 * intensity
        : 1 + loop * 0.12 * intensity;
    ctx.translate(width / 2, height / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-width / 2, -height / 2);
    const pan = options.style === 'panleft' ? (0.5 - loop) : options.style === 'panright' ? (loop - 0.5) : -loop;
    const driftX = options.style === 'breath' ? 0 : pan * width * 0.05 * intensity;
    ctx.drawImage(image, baseX + driftX, baseY, drawWidth, drawHeight);
  } else if (engine === 'parallax') {
    const shift = (loop - 0.5) * width * 0.06 * intensity;
    const bands = 3;
    for (let i = 0; i < bands; i++) {
      const bandTop = (height / bands) * i;
      const bandHeight = height / bands + 1;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, bandTop, width, bandHeight);
      ctx.clip();
      const offset = shift * (i - 1) * 1.6;
      ctx.drawImage(image, baseX + offset, baseY, drawWidth * 1.04, drawHeight * 1.02);
      ctx.restore();
    }
  } else if (engine === 'light') {
    const zoom = 1.04;
    ctx.drawImage(image, baseX - (drawWidth * zoom - drawWidth) / 2, baseY - (drawHeight * zoom - drawHeight) / 2, drawWidth * zoom, drawHeight * zoom);
    ctx.fillStyle = withAlpha(palette.colors[0], 0.5);
    ctx.fillRect(0, 0, width, height);
    const bandX = (loop * 1.6 - 0.3) * width;
    const bandWidth = width * 0.18;
    ctx.save();
    ctx.translate(bandX, 0);
    ctx.rotate(-0.24);
    ctx.fillStyle = withAlpha('#ffffff', 0.16);
    ctx.fillRect(0, -height, bandWidth, height * 3);
    ctx.restore();
    ctx.fillStyle = withAlpha('#ffffff', 0.22);
    ctx.fillRect(0, height * 0.9, width * loop, Math.max(2, height * 0.004));
  } else if (engine === 'drift') {
    const zoom = 1.02 + loop * 0.05 * intensity;
    ctx.drawImage(image, baseX - (drawWidth * zoom - drawWidth) / 2, baseY - (drawHeight * zoom - drawHeight) / 2, drawWidth * zoom, drawHeight * zoom);
    const rng = mulberry32(options.seed + 9);
    for (let i = 0; i < 90; i++) {
      const x = rng() * width;
      const y = rng() * height;
      const radius = (0.5 + rng() * 2.4) * (width / 1920);
      const px = x + Math.sin(TAU * (t + rng())) * 12;
      const py = y + Math.cos(TAU * (t + rng())) * 12;
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, TAU);
      ctx.fillStyle = withAlpha('#ffffff', 0.15 + rng() * 0.4);
      ctx.fill();
    }
  } else if (engine === 'tilt') {
    const angle = (loop - 0.5) * 0.04 * intensity;
    ctx.translate(width / 2, height / 2);
    ctx.rotate(angle);
    const zoom = 1.08;
    ctx.drawImage(image, -drawWidth * zoom / 2, -drawHeight * zoom / 2, drawWidth * zoom, drawHeight * zoom);
    ctx.restore();
    ctx.save();
    ctx.fillStyle = withAlpha(palette.colors[0], 0.18);
    ctx.fillRect(0, height * 0.82, width, height * 0.18);
    ctx.fillRect(0, 0, width, height * 0.06);
  } else {
    ctx.drawImage(image, baseX, baseY, drawWidth, drawHeight);
    const wipe = ease(Math.min(1, t * 1.4));
    ctx.fillStyle = palette.paper;
    ctx.beginPath();
    ctx.moveTo(width * wipe, 0);
    ctx.lineTo(width, 0);
    ctx.lineTo(width, height);
    ctx.lineTo(width * (wipe - 0.18), height);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = palette.colors[2];
    ctx.lineWidth = Math.max(2, width * 0.003);
    ctx.beginPath();
    ctx.moveTo(width * wipe, 0);
    ctx.lineTo(width * (wipe - 0.18), height);
    ctx.stroke();
  }
  ctx.restore();
}

export const MOTION_DURATIONS = [5, 10, 15, 20, 30, 60];

export const ASPECT_OPTIONS = [
  { id: '16:9', label: '16:9', width: 16, height: 9 },
  { id: '9:16', label: '9:16', width: 9, height: 16 },
  { id: '1:1', label: '1:1', width: 1, height: 1 },
  { id: '4:5', label: '4:5', width: 4, height: 5 },
  { id: '4:3', label: '4:3', width: 4, height: 3 },
  { id: '3:2', label: '3:2', width: 3, height: 2 },
  { id: '21:9', label: '21:9', width: 21, height: 9 },
];

export const VIDEO_RESOLUTIONS = [
  { id: '1080', label: 'FHD', longEdge: 1920 },
  { id: '1440', label: '2K', longEdge: 2560 },
  { id: '2160', label: '4K', longEdge: 3840 },
  { id: '4320', label: '8K', longEdge: 7680 },
];

export function dimensionsFor(aspectId: string, longEdge: number, orientation: 'landscape' | 'portrait' | 'square' = 'landscape'): { width: number; height: number } {
  const aspect = ASPECT_OPTIONS.find((a) => a.id === aspectId) ?? ASPECT_OPTIONS[0];
  let width: number;
  let height: number;
  if (aspect.width === aspect.height) {
    width = longEdge;
    height = longEdge;
  } else if (orientation === 'portrait' || aspect.height > aspect.width) {
    height = longEdge;
    width = Math.round((longEdge * aspect.width) / aspect.height);
  } else {
    width = longEdge;
    height = Math.round((longEdge * aspect.height) / aspect.width);
  }
  return { width: width - (width % 2), height: height - (height % 2) };
}
