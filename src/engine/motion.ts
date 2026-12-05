/**
 * Motion video generators.
 *
 * Each preset is a pure function of time, so preview and export are identical
 * and rendering is deterministic. Loops are built from full sine/cosine
 * periods, which makes a 5 s and a 60 s render of the same seed cut cleanly.
 */
import { createNoise2D, fbm, mulberry32, paletteById, paletteVariant, withAlpha, type Rng } from '../lib/random';
import { designRecipe, drawDesignAccent } from '../lib/composition';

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
  | 'signal'
  | 'lattice'
  | 'vortex'
  | 'flare'
  | 'stairs'
  | 'rosette'
  | 'chime';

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
  { id: 'lattice', name: 'Lattice', icon: 'grid' },
  { id: 'vortex', name: 'Vortex', icon: 'compass' },
  { id: 'flare', name: 'Flare', icon: 'sun' },
  { id: 'stairs', name: 'Stairs', icon: 'activity' },
  { id: 'rosette', name: 'Rosette', icon: 'flower' },
  { id: 'chime', name: 'Chime', icon: 'aperture' },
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
  const unit = Math.min(width, height);
  const left = width * 0.15;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // A measured graph-paper base keeps the frame composed at every aspect ratio.
  ctx.strokeStyle = withAlpha(ink, 0.055);
  ctx.lineWidth = Math.max(0.6, unit * 0.0007);
  const cols = 10;
  const rows = Math.max(5, Math.round((cols * height) / width));
  for (let col = 1; col < cols; col++) {
    const x = (col / cols) * width;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let row = 1; row < rows; row++) {
    const y = (row / rows) * height;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // A large ghost index anchors the empty upper-left field.
  ctx.save();
  ctx.font = `700 ${unit * 0.42}px "Inter", "Segoe UI", system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  ctx.fillStyle = withAlpha(ink, 0.08);
  ctx.fillText('01', left, height * 0.12);
  ctx.restore();

  // Offset orbital forms behind the type bars.
  const discX = width * 0.74;
  const discY = height * 0.47;
  const discR = unit * 0.295;
  ctx.fillStyle = withAlpha(accent, o.dark ? 0.1 : 0.07);
  ctx.beginPath();
  ctx.arc(discX, discY, discR * 0.86, 0, TAU);
  ctx.fill();
  ctx.lineWidth = Math.max(1, unit * 0.0022);
  ctx.strokeStyle = withAlpha(ink, 0.24);
  ctx.beginPath();
  ctx.arc(discX, discY, discR, 0, TAU);
  ctx.stroke();
  ctx.lineWidth = Math.max(0.8, unit * 0.0012);
  ctx.strokeStyle = withAlpha(ink, 0.22);
  ctx.beginPath();
  ctx.arc(discX, discY, discR * 1.16, 0, TAU);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(discX, discY, discR * 0.66, 0, TAU);
  ctx.stroke();
  const orbit = TAU * t - Math.PI / 4;
  const dotX = discX + Math.cos(orbit) * discR;
  const dotY = discY + Math.sin(orbit) * discR;
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(dotX, dotY, unit * 0.018, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = withAlpha(accent, 0.7);
  ctx.lineWidth = Math.max(1, unit * 0.0015);
  ctx.beginPath();
  ctx.moveTo(discX, discY);
  ctx.lineTo(dotX, dotY);
  ctx.stroke();

  // Five counter-moving bars with independent widths and weights.
  const barH = unit * 0.056;
  const gap = unit * 0.034;
  const baseY = height * 0.5 - ((5 - 1) / 2) * (barH + gap);
  for (let index = 0; index < 5; index++) {
    const phase = t + index * 0.14;
    const widthVariation = 0.72 + 0.28 * Math.sin(TAU * phase);
    const barWidth = unit * (0.44 + (index % 2) * 0.13) * widthVariation;
    const slide = Math.sin(TAU * (phase + 0.25)) * width * 0.045;
    const y = baseY + index * (barH + gap);
    const color = index === 2 ? accent : index === 0 ? colors[1] : index === 4 ? withAlpha(accent, 0.86) : withAlpha(accent, 0.55 + index * 0.08);
    ctx.fillStyle = color;
    roundRect(ctx, left + slide, y, barWidth, barH, barH * 0.5);
    ctx.fill();

    const tickWidth = unit * 0.018;
    ctx.fillStyle = withAlpha(ink, index === 2 ? 0.9 : 0.32);
    ctx.fillRect(left, y + barH / 2 - unit * 0.0015, tickWidth, Math.max(1, unit * 0.003));
  }

  // A thick progress track instead of a hairline baseline and ruler ticks.
  // The 1px rule used to read as a stray mark in the live preview.
  const baseLine = height * 0.82;
  const trackHeight = Math.max(4, unit * 0.012);
  const progress = 0.08 + 0.84 * ease((Math.sin(TAU * t - Math.PI / 2) + 1) / 2);
  ctx.fillStyle = withAlpha(ink, 0.1);
  ctx.beginPath();
  roundRect(ctx, left, baseLine, width * 0.58, trackHeight, trackHeight / 2);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.beginPath();
  roundRect(ctx, left, baseLine, width * 0.58 * Math.max(0.02, progress), trackHeight, trackHeight / 2);
  ctx.fill();

  // Three small counters at the lower right.
  for (let block = 0; block < 3; block++) {
    const bx = width * 0.79 + block * unit * 0.045;
    const bh = unit * (0.018 + block * 0.014);
    ctx.fillStyle = withAlpha(block === 1 ? accent : ink, block === 1 ? 0.9 : 0.38);
    ctx.fillRect(bx, baseLine - bh, unit * 0.016, bh);
  }

  // No corner registration marks. They used to print four detached brackets
  // near the crop and read as a defect in the exported video.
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
  const disc = unit * 0.15;
  const discY = height * (0.3 + Math.sin(TAU * t) * 0.03);
  const halo = ctx.createRadialGradient(width / 2, discY, disc * 0.2, width / 2, discY, disc * 2.6);
  halo.addColorStop(0, withAlpha(palette.colors[3], 0.5));
  halo.addColorStop(1, withAlpha(palette.colors[3], 0));
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, width, height);
  ctx.beginPath();
  ctx.arc(width / 2, discY, disc, 0, TAU);
  ctx.fillStyle = palette.colors[3];
  ctx.fill();
  const layers = 6;
  for (let i = 0; i < layers; i++) {
    const base = height * (0.48 + i * 0.085);
    const amplitude = unit * (0.035 + i * 0.014);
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
    ctx.strokeStyle = withAlpha(palette.colors[4], 0.28);
    ctx.lineWidth = Math.max(1, unit * 0.0016);
    ctx.stroke();
  }
  ctx.fillStyle = withAlpha(palette.colors[0], 0.2);
  for (let i = 0; i < 8; i++) {
    ctx.fillRect(0, height * (0.14 + i * 0.014), width, Math.max(1, unit * 0.0016));
  }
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
  // A soft leading column instead of a 2px line down the full frame. The hard
  // stripe read as a rendering seam in the live preview.
  const lead = sweep * (cellW + gap);
  const glow = ctx.createLinearGradient(lead - cellW * 0.8, 0, lead + cellW * 0.8, 0);
  glow.addColorStop(0, withAlpha(palette.colors[2], 0));
  glow.addColorStop(0.5, withAlpha(palette.colors[2], 0.22));
  glow.addColorStop(1, withAlpha(palette.colors[2], 0));
  ctx.fillStyle = glow;
  ctx.fillRect(lead - cellW * 0.8, 0, cellW * 1.6, height);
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


function drawArabesque(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = o.dark ? colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(TAU * t * 0.1);
  // Interlaced twelve-point star rings: the hallmark of a geometric
  // arabesque, rather than a ring of loose dots.
  for (let ring = 6; ring >= 0; ring--) {
    const points = 12;
    const outer = unit * (0.08 + ring * 0.058);
    const inner = outer * 0.56;
    ctx.beginPath();
    for (let point = 0; point < points * 2; point++) {
      const radius = point % 2 === 0 ? outer : inner;
      const angle = (point / (points * 2)) * TAU + ring * 0.09;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (point === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = withAlpha(colors[(ring % 3) + 1], 0.16 + ring * 0.018);
    ctx.fill();
    ctx.strokeStyle = withAlpha(colors[(ring % 2) + 2], 0.7);
    ctx.lineWidth = Math.max(1.2, unit * 0.002);
    ctx.stroke();
    ctx.beginPath();
    for (let point = 0; point < points; point++) {
      const a = (point / points) * TAU + ring * 0.09;
      const b = ((point + 5) / points) * TAU + ring * 0.09;
      ctx.moveTo(Math.cos(a) * outer, Math.sin(a) * outer);
      ctx.lineTo(Math.cos(b) * outer, Math.sin(b) * outer);
    }
    ctx.strokeStyle = withAlpha(colors[1], 0.32);
    ctx.lineWidth = Math.max(1, unit * 0.0013);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, unit * 0.052, 0, TAU);
  ctx.fillStyle = colors[2];
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, unit * 0.078, 0, TAU);
  ctx.strokeStyle = withAlpha(colors[4], 0.85);
  ctx.lineWidth = Math.max(1.4, unit * 0.0024);
  ctx.stroke();
  ctx.restore();
  void rng;
}

function drawDeco(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = o.dark ? colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const cx = width / 2;
  const base = height * 0.88;
  ctx.save();
  ctx.translate(cx, height * 0.42);
  for (let ray = 0; ray < 36; ray++) {
    const angle = (ray / 36) * TAU + t * 0.08;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(angle) * unit * 0.8, Math.sin(angle) * unit * 0.8);
    ctx.strokeStyle = withAlpha(colors[3], ray % 3 === 0 ? 0.3 : 0.13);
    ctx.lineWidth = Math.max(1, unit * (ray % 3 === 0 ? 0.0022 : 0.0012));
    ctx.stroke();
  }
  ctx.restore();
  for (let step = 0; step < 8; step++) {
    const archWidth = unit * (0.22 + step * 0.035);
    const rise = unit * (0.16 + step * 0.072);
    ctx.beginPath();
    ctx.moveTo(cx - archWidth, base);
    ctx.lineTo(cx - archWidth, base - rise * 0.55);
    ctx.quadraticCurveTo(cx, base - rise * 1.8, cx + archWidth, base - rise * 0.55);
    ctx.lineTo(cx + archWidth, base);
    ctx.fillStyle = withAlpha(colors[(step % 3) + 1], 0.2 + (step % 2) * 0.15);
    ctx.fill();
    ctx.strokeStyle = withAlpha(step % 2 ? colors[4] : colors[2], 0.88);
    ctx.lineWidth = Math.max(1.2, unit * (0.0018 + step * 0.0002));
    ctx.stroke();
  }
  for (let side = -1; side <= 1; side += 2) {
    for (let step = 0; step < 5; step++) {
      const w = unit * (0.03 + step * 0.025);
      const h = unit * (0.06 + step * 0.04);
      ctx.fillStyle = withAlpha(colors[(step % 3) + 1], 0.7);
      ctx.fillRect(cx + side * unit * 0.44 - (side < 0 ? w : 0), base - h, w, h);
    }
  }
  const sweep = (t * 2) % 1;
  const beam = ctx.createLinearGradient(0, 0, 0, height);
  beam.addColorStop(0, withAlpha(colors[2], 0));
  beam.addColorStop(sweep, withAlpha(colors[2], 0.18));
  beam.addColorStop(1, withAlpha(colors[2], 0));
  ctx.fillStyle = beam;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = withAlpha(colors[4], 0.9);
  ctx.fillRect(0, height * sweep, width, Math.max(1.5, unit * 0.0028));
  void rng;
}

function drawRiso(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);
  for (let layer = 0; layer < 9; layer++) {
    const x = width * (0.18 + rng() * 0.64) + Math.sin(TAU * (t + layer * 0.1)) * unit * 0.035;
    const y = height * (0.18 + rng() * 0.64) + Math.cos(TAU * (t * 0.8 + layer * 0.13)) * unit * 0.03;
    const radius = unit * (0.08 + rng() * 0.19);
    ctx.globalAlpha = 0.42;
    ctx.fillStyle = colors[(layer % 4) + 1];
    ctx.beginPath();
    ctx.arc(x + unit * 0.008, y + unit * 0.006, radius, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = colors[(layer + 2) % 4];
    ctx.beginPath();
    ctx.arc(x - unit * 0.007, y - unit * 0.004, radius * 0.98, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawAurora(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = colors[0];
  ctx.fillRect(0, 0, width, height);
  const noise = createNoise2D(o.seed + 11);
  for (let curtain = 0; curtain < 9; curtain++) {
    const baseX = width * (0.04 + curtain * 0.12);
    const top = height * (0.08 + Math.sin(TAU * (t + curtain * 0.12)) * 0.035);
    const body = () => {
      ctx.beginPath();
      for (let step = 0; step <= 64; step++) {
        const y = top + (step / 64) * height * 0.78;
        const x = baseX + Math.sin(step * 0.13 + TAU * t + curtain) * unit * 0.09 + (fbm(noise, step * 0.05, curtain + t, 2) - 0.5) * unit * 0.14;
        if (step === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let step = 64; step >= 0; step--) {
        const y = top + (step / 64) * height * 0.78;
        const x = baseX + unit * 0.1 + Math.sin(step * 0.13 + TAU * t + curtain + 0.5) * unit * 0.09;
        ctx.lineTo(x, y);
      }
      ctx.closePath();
    };
    body();
    ctx.fillStyle = withAlpha(colors[(curtain % 4) + 1], 0.34);
    ctx.fill();
    body();
    ctx.strokeStyle = withAlpha(colors[4], 0.24);
    ctx.lineWidth = Math.max(1, unit * 0.0012);
    ctx.stroke();
  }
  const horizon = ctx.createLinearGradient(0, height * 0.68, 0, height);
  horizon.addColorStop(0, withAlpha(colors[2], 0));
  horizon.addColorStop(1, withAlpha(colors[2], 0.18));
  ctx.fillStyle = horizon;
  ctx.fillRect(0, height * 0.68, width, height * 0.32);
  ctx.fillStyle = withAlpha(colors[4], 0.5);
  for (let star = 0; star < 130; star++) {
    const size = Math.max(1, unit * (0.0008 + rng() * 0.002));
    ctx.fillRect(rng() * width, rng() * height * 0.55, size, size);
  }
}

function drawEmber(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = colors[0];
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(width * 0.5, height * 1.02, 0, width * 0.5, height * 1.02, unit * 0.9);
  glow.addColorStop(0, withAlpha(colors[2], 0.65));
  glow.addColorStop(0.4, withAlpha(colors[3], 0.2));
  glow.addColorStop(1, withAlpha(colors[0], 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  const count = Math.round(120 + (o.density ?? 0.5) * 260);
  for (let index = 0; index < count; index++) {
    const x = width * (0.12 + rng() * 0.76);
    const speed = 0.3 + rng() * 0.9;
    const rise = ((t * speed + rng()) % 1);
    const y = height * (1.04 - rise * 1.1);
    const size = unit * (0.002 + rng() * rng() * 0.008);
    ctx.globalAlpha = 0.3 + rise * 0.7;
    ctx.fillStyle = colors[2 + (Math.floor(rng() * 3) % 3)];
    ctx.beginPath();
    ctx.arc(x + Math.sin(rise * TAU * 2 + index) * unit * 0.014, y, size, 0, TAU);
    ctx.fill();
    if (index % 7 === 0) {
      ctx.strokeStyle = withAlpha(colors[4], 0.42);
      ctx.lineWidth = Math.max(1, unit * 0.0014);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rng() - 0.5) * unit * 0.02, y - unit * (0.025 + rng() * 0.06));
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  const bed = ctx.createLinearGradient(0, height * 0.9, 0, height);
  bed.addColorStop(0, withAlpha(colors[2], 0));
  bed.addColorStop(1, withAlpha(colors[2], 0.55));
  ctx.fillStyle = bed;
  ctx.fillRect(0, height * 0.9, width, height * 0.1);
  ctx.fillStyle = withAlpha(colors[4], 0.85);
  ctx.fillRect(0, height * 0.91, width, Math.max(1.5, unit * 0.0024));
}

function drawTide(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = o.dark ? colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, height * 0.54);
  for (let ring = 0; ring < 16; ring++) {
    const progress = ((ring / 16) + t) % 1;
    const radiusX = unit * (0.06 + progress * 0.55);
    const radiusY = radiusX * 0.42;
    ctx.beginPath();
    ctx.ellipse(0, 0, radiusX, radiusY, Math.sin(TAU * t) * 0.12, 0, TAU);
    ctx.strokeStyle = withAlpha(colors[2 + (ring % 3)], 0.2 + (1 - progress) * 0.7);
    ctx.lineWidth = Math.max(1.4, unit * (0.0045 - progress * 0.003));
    ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = withAlpha(colors[3], 0.24);
  for (let line = 0; line < 11; line++) {
    ctx.fillRect(0, height * (0.07 + line * 0.019), width, Math.max(1, unit * 0.0012));
  }
  void rng;
}

function drawCircuit(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = o.dark ? colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const cols = 14;
  const rows = Math.max(6, Math.round((cols * height) / width));
  const cellW = width / cols;
  const cellH = height / rows;
  ctx.lineWidth = Math.max(1, unit * 0.0016);
  for (let trace = 0; trace < 62; trace++) {
    let x = Math.floor(rng() * cols);
    let y = Math.floor(rng() * rows);
    const steps = 4 + Math.floor(rng() * 8);
    ctx.beginPath();
    ctx.moveTo((x + 0.5) * cellW, (y + 0.5) * cellH);
    for (let step = 0; step < steps; step++) {
      if (rng() > 0.5) x = Math.max(0, Math.min(cols - 1, x + (rng() > 0.5 ? 1 : -1)));
      else y = Math.max(0, Math.min(rows - 1, y + (rng() > 0.5 ? 1 : -1)));
      ctx.lineTo((x + 0.5) * cellW, (y + 0.5) * cellH);
    }
    ctx.strokeStyle = withAlpha(colors[2 + (trace % 3)], 0.68);
    ctx.stroke();
    const pulse = (t + trace * 0.07) % 1;
    ctx.fillStyle = withAlpha(colors[4], 0.5 + pulse * 0.5);
    ctx.beginPath();
    ctx.arc((x + 0.5) * cellW, (y + 0.5) * cellH, unit * (0.004 + pulse * 0.008), 0, TAU);
    ctx.fill();
  }
  ctx.strokeStyle = withAlpha(colors[3], 0.18);
  for (let col = 0; col <= cols; col++) {
    ctx.beginPath();
    ctx.moveTo(col * cellW, 0);
    ctx.lineTo(col * cellW, height);
    ctx.stroke();
  }
}

function drawBloom(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = o.dark ? colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(t * TAU * 0.16);
  for (let layer = 0; layer < 4; layer++) {
    const petals = 6 + layer * 2;
    const length = unit * (0.12 + layer * 0.075);
    const widthPetal = unit * (0.03 + layer * 0.012);
    for (let petal = 0; petal < petals; petal++) {
      const angle = (petal / petals) * TAU + layer * 0.2;
      ctx.save();
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.ellipse(length * 0.55, 0, length * 0.52, widthPetal, 0, 0, TAU);
      ctx.fillStyle = withAlpha(colors[(layer + petal) % 4], 0.46);
      ctx.fill();
      ctx.strokeStyle = withAlpha(colors[3], 0.28);
      ctx.lineWidth = Math.max(1, unit * 0.0012);
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
  ctx.fillStyle = colors[2];
  ctx.beginPath();
  ctx.arc(width / 2, height / 2, unit * (0.025 + Math.sin(TAU * t) * 0.004), 0, TAU);
  ctx.fill();
  void rng;
}

function drawStrata(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);
  const noise = createNoise2D(o.seed + 21);
  const bands = 9;
  for (let band = 0; band < bands; band++) {
    const top = height * (0.08 + band * 0.1);
    ctx.beginPath();
    ctx.moveTo(0, top);
    for (let step = 0; step <= 60; step++) {
      const x = (step / 60) * width;
      const y = top + Math.sin(step * 0.15 + band + TAU * t * 0.3) * unit * 0.008 + (fbm(noise, step * 0.08, band, 2) - 0.5) * unit * 0.035;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width, top + height * 0.1);
    ctx.lineTo(0, top + height * 0.1);
    ctx.closePath();
    ctx.fillStyle = withAlpha(colors[(band % 4) + 1], 0.22);
    ctx.fill();
    ctx.strokeStyle = withAlpha(colors[0], 0.22);
    ctx.lineWidth = Math.max(1, unit * 0.0012);
    ctx.stroke();
  }
  ctx.fillStyle = withAlpha(colors[2], 0.65);
  for (let crack = 0; crack < 7; crack++) {
    const x = rng() * width;
    const y = height * (0.2 + rng() * 0.6);
    ctx.fillRect(x, y, Math.max(1, unit * 0.0014), unit * (0.02 + rng() * 0.08));
  }
}

function drawSignal(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = o.dark ? colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const cx = width * 0.5;
  const cy = height * 0.48;
  for (let ring = 0; ring < 14; ring++) {
    const progress = ((ring / 14) + t) % 1;
    const radius = unit * (0.04 + progress * 0.58);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, TAU);
    ctx.strokeStyle = withAlpha(colors[2 + (ring % 3)], Math.max(0.08, 0.9 - progress * 0.85));
    ctx.lineWidth = Math.max(1.4, unit * (0.0045 - progress * 0.003));
    ctx.stroke();
  }
  ctx.beginPath();
  for (let step = 0; step <= 180; step++) {
    const x = (step / 180) * width;
    const phase = ((step / 180) * 4 - t) % 1;
    const burst = Math.exp(-Math.pow((phase - 0.18) / 0.045, 2));
    const y = cy + Math.sin((step / 180) * TAU * 2) * unit * 0.008 - burst * unit * 0.2;
    if (step === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = withAlpha(colors[4], 0.9);
  ctx.lineWidth = Math.max(1.6, unit * 0.003);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, unit * 0.022, 0, TAU);
  ctx.fillStyle = colors[4];
  ctx.fill();
  void rng;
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


function drawLattice(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const cols = 7;
  const rows = 7;
  const cell = Math.min(width / cols, height / rows);
  const ox = (width - cell * cols) / 2;
  const oy = (height - cell * rows) / 2;
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(Math.sin(TAU * t) * 0.22);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = ox + col * cell - width / 2 + cell / 2;
      const y = oy + row * cell - height / 2 + cell / 2;
      const phase = (t * 2 + row * 0.08 + col * 0.06) % 1;
      const scale = 0.35 + Math.sin(TAU * phase) * 0.24 + rng() * 0.04;
      const size = cell * scale;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((row - col) * 0.08 + t * 0.3);
      ctx.fillStyle = withAlpha(palette.colors[(row + col) % palette.colors.length], 0.72);
      ctx.fillRect(-size / 2, -size / 2, size, size);
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawVortex(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const count = Math.round(160 + (o.density ?? 0.5) * 220);
  for (let index = 0; index < count; index++) {
    const spread = rng();
    const angle = spread * Math.PI * 9 + t * TAU * (1.2 - spread * 0.8);
    const radius = unit * (0.02 + spread * 0.44) * (1 + Math.sin(TAU * t + index) * 0.05);
    const size = unit * (0.004 + (1 - spread) * 0.013);
    ctx.beginPath();
    ctx.arc(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, size, 0, TAU);
    ctx.fillStyle = withAlpha(palette.colors[index % palette.colors.length], 0.65);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, unit * 0.045, 0, TAU);
  ctx.fillStyle = palette.colors[1];
  ctx.fill();
}

function drawFlare(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const cx = width * (0.38 + rng() * 0.24);
  const cy = height * (0.38 + rng() * 0.2);
  const count = 18 + Math.round((o.density ?? 0.5) * 18);
  for (let index = 0; index < count; index++) {
    const angle = (index / count) * TAU + t * 0.08;
    const length = unit * (0.25 + rng() * 0.3) * (0.86 + Math.sin(TAU * (t + index * 0.03)) * 0.14);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(angle - 0.012) * length, cy + Math.sin(angle - 0.012) * length);
    ctx.lineTo(cx + Math.cos(angle + 0.012) * length, cy + Math.sin(angle + 0.012) * length);
    ctx.closePath();
    ctx.fillStyle = withAlpha(palette.colors[index % palette.colors.length], 0.6);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, unit * (0.06 + Math.sin(TAU * t) * 0.008), 0, TAU);
  ctx.fillStyle = palette.paper;
  ctx.fill();
}

function drawStairs(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const steps = 9;
  const stepW = width / steps;
  const stepH = height / (steps + 2);
  for (let index = 0; index < steps; index++) {
    for (let row = 0; row < steps; row++) {
      const phase = (t + row * 0.07) % 1;
      const rise = Math.sin(TAU * phase) * stepH * 1.4;
      const x = index * stepW;
      const y = height - stepH * (row + 1) + rise;
      ctx.fillStyle = withAlpha(palette.colors[(index + row) % palette.colors.length], 0.65);
      ctx.fillRect(x + stepW * 0.06, y, stepW * 0.88, stepH * 0.8);
    }
  }
  ctx.fillStyle = withAlpha(palette.colors[1], 0.12);
  ctx.fillRect(0, 0, width, unit * 0.18);
  void rng;
}

function drawRosette(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const cx = width / 2;
  const cy = height / 2;
  const rings = 5;
  for (let ring = 0; ring < rings; ring++) {
    const petals = 8 + ring * 3;
    const radius = unit * (0.06 + ring * 0.07);
    const size = unit * (0.075 - ring * 0.008);
    for (let petal = 0; petal < petals; petal++) {
      const angle = (petal / petals) * TAU + t * TAU * (ring % 2 ? -0.25 : 0.25) + ring * 0.2;
      ctx.save();
      ctx.translate(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
      ctx.rotate(angle + Math.PI / 2);
      ctx.beginPath();
      ctx.ellipse(0, 0, size * 0.34, size, 0, 0, TAU);
      ctx.fillStyle = withAlpha(palette.colors[(ring + petal) % palette.colors.length], 0.55 + rng() * 0.2);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.beginPath();
  ctx.arc(cx, cy, unit * 0.035, 0, TAU);
  ctx.fillStyle = palette.paper;
  ctx.fill();
}

function drawChime(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const count = 7;
  for (let index = 0; index < count; index++) {
    const angle = -0.8 + (index / (count - 1)) * 1.6 + Math.sin(TAU * (t + index * 0.08)) * 0.2;
    const radius = unit * (0.52 + rng() * 0.3);
    const cx = width * 0.5;
    const cy = height * 0.04;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, Math.PI / 2 + angle - 0.04, Math.PI / 2 + angle + 0.04);
    ctx.closePath();
    ctx.fillStyle = withAlpha(palette.colors[(index + 1) % palette.colors.length], 0.55);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + Math.sin(angle) * radius, cy + Math.cos(angle) * radius, unit * 0.038, 0, TAU);
    ctx.fillStyle = palette.paper;
    ctx.fill();
  }
}

export function drawMotion(ctx: CanvasRenderingContext2D, options: MotionOptions): void {
  const base = options.paletteVariant
    ? paletteVariant(paletteById(options.paletteId), options.paletteVariant)
    : paletteById(options.paletteId);
  const recipe = designRecipe(options.seed || 1, base, Boolean(options.dark));
  const palette = recipe.palette;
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
      drawArabesque(ctx, options, rng, palette, t);
      break;
    case 'deco':
      drawDeco(ctx, options, rng, palette, t);
      break;
    case 'riso':
      drawRiso(ctx, options, rng, palette, t);
      break;
    case 'aurora':
      drawAurora(ctx, options, rng, palette, t);
      break;
    case 'ember':
      drawEmber(ctx, options, rng, palette, t);
      break;
    case 'tide':
      drawTide(ctx, options, rng, palette, t);
      break;
    case 'circuit':
      drawCircuit(ctx, options, rng, palette, t);
      break;
    case 'bloom':
      drawBloom(ctx, options, rng, palette, t);
      break;
    case 'strata':
      drawStrata(ctx, options, rng, palette, t);
      break;
    case 'signal':
      drawSignal(ctx, options, rng, palette, t);
      break;
    case 'lattice':
      drawLattice(ctx, options, rng, palette, t);
      break;
    case 'vortex':
      drawVortex(ctx, options, rng, palette, t);
      break;
    case 'flare':
      drawFlare(ctx, options, rng, palette, t);
      break;
    case 'stairs':
      drawStairs(ctx, options, rng, palette, t);
      break;
    case 'rosette':
      drawRosette(ctx, options, rng, palette, t);
      break;
    case 'chime':
      drawChime(ctx, options, rng, palette, t);
      break;
    default:
      drawParticles(ctx, options, rng, palette, t);
  }
  drawDesignAccent(ctx, options.width, options.height, recipe);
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
  const basePalette = paletteById(options.paletteId);
  const recipe = designRecipe(options.seed || 1, basePalette, options.dark !== false);
  const palette = recipe.palette;
  const intensity = options.intensity ?? 0.6;
  // A per-generation motion signature. The same photo and style still get a
  // different push, drift and light angle on the next render.
  const signature = mulberry32((options.seed || 1) + 0x9e3779b9);
  const phase = signature() * TAU;
  const travel = Math.sin(TAU * t + phase) * 0.5 + 0.5;
  const direction = signature() > 0.5 ? 1 : -1;
  const zoomDepth = 0.09 + signature() * 0.12;
  const panDepth = 0.035 + signature() * 0.045;
  const tiltDepth = 0.022 + signature() * 0.032;
  const lightTilt = -0.14 - signature() * 0.26;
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
      ? 1 + travel * zoomDepth * 2 * intensity
      : options.style === 'pull'
        ? 1.04 + zoomDepth - travel * zoomDepth * 1.6 * intensity
        : 1 + travel * zoomDepth * 1.2 * intensity;
    ctx.translate(width / 2, height / 2);
    ctx.scale(zoom, zoom);
    ctx.translate(-width / 2, -height / 2);
    const pan = options.style === 'panleft' ? (0.5 - travel) * direction : options.style === 'panright' ? (travel - 0.5) * direction : -travel * direction;
    const driftX = options.style === 'breath' ? Math.sin(TAU * t + phase) * width * 0.012 * intensity : pan * width * panDepth * 2 * intensity;
    ctx.drawImage(image, baseX + driftX, baseY, drawWidth, drawHeight);
  } else if (engine === 'parallax') {
    const shift = (travel - 0.5) * width * panDepth * 2 * intensity * direction;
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
    const bandX = (travel * 1.6 - 0.3) * width;
    const bandWidth = width * (0.12 + (recipe.weight) * 0.12);
    ctx.save();
    ctx.translate(bandX, 0);
    ctx.rotate(lightTilt * direction);
    ctx.fillStyle = withAlpha('#ffffff', 0.13 + intensity * 0.06);
    ctx.fillRect(0, -height, bandWidth, height * 3);
    ctx.restore();
    ctx.fillStyle = withAlpha('#ffffff', 0.2);
    ctx.fillRect(0, height * (0.86 + (recipe.y - 0.45) * 0.08), width * travel, Math.max(2, height * 0.0035));
  } else if (engine === 'drift') {
    const zoom = 1.02 + travel * 0.05 * intensity;
    ctx.drawImage(image, baseX - (drawWidth * zoom - drawWidth) / 2, baseY - (drawHeight * zoom - drawHeight) / 2, drawWidth * zoom, drawHeight * zoom);
    const rng = mulberry32(options.seed + 9);
    const particles = 42 + Math.floor((options.seed % 79));
    for (let i = 0; i < particles; i++) {
      const x = rng() * width;
      const y = rng() * height;
      const radius = (0.5 + rng() * 2.4) * (width / 1920);
      const orbit = 7 + rng() * 12;
      const px = x + Math.sin(TAU * (t + rng()) + phase) * orbit;
      const py = y + Math.cos(TAU * (t + rng()) + phase) * orbit;
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, TAU);
      ctx.fillStyle = withAlpha('#ffffff', 0.15 + rng() * 0.4);
      ctx.fill();
    }
  } else if (engine === 'tilt') {
    const angle = (travel - 0.5) * tiltDepth * 2 * intensity * direction;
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
  { id: '3:4', label: '3:4', width: 3, height: 4 },
  { id: '2:3', label: '2:3', width: 2, height: 3 },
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

/**
 * The size a live preview canvas should be drawn at: the box it is displayed in
 * at device resolution, capped on the long edge. Redrawing a fixed 1440 px
 * picture thirty times a second is what spins a laptop fan while the canvas is
 * only a few hundred pixels wide on screen.
 */
export function previewDimensions(canvas: HTMLCanvasElement, aspectId: string, cap = 1440): { width: number; height: number } {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  const longEdge = Math.max(320, Math.min(cap, Math.round(Math.max(rect.width, rect.height) * dpr)));
  return dimensionsFor(aspectId, longEdge);
}
