/**
 * Motion video generators.
 *
 * Each preset is a pure function of time, so preview and export are identical
 * and rendering is deterministic. Loops are built from full sine/cosine
 * periods, which makes a 5 s and a 60 s render of the same seed cut cleanly.
 *
 * Every preset also takes its *structure* from the seed — counts, spacing,
 * order and axis, not just colour. A contributor uploads a series, and the
 * marketplaces reject frames that read as the same composition recoloured, so
 * a preset that only moved its palette would produce near-duplicates. Spin and
 * drift rates stay whole multiples of a shape's own symmetry step, which keeps
 * that variation inside the same seamless loop.
 */
import { createNoise2D, fbm, int, mulberry32, paletteById, paletteVariant, pick, range, withAlpha, type Rng } from '../lib/random';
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

/** Positive modulo, so a phase that runs backwards still lands in 0…1. */
function wrap01(value: number): number {
  return ((value % 1) + 1) % 1;
}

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
  // Layout constants come from the seed, not from a template: the same preset
  // in the same palette must not land on the same composition twice.
  const left = width * range(rng, 0.09, 0.22);
  const gridCols = int(rng, 6, 16);
  const ghost = String(int(rng, 1, 99)).padStart(2, '0');
  const tone = int(rng, 0, Math.max(1, colors.length - 1));
  const discX = width * range(rng, 0.62, 0.84);
  const discY = height * range(rng, 0.3, 0.62);
  const discR = unit * range(rng, 0.2, 0.34);
  const barCount = int(rng, 3, 7);
  const barH = unit * range(rng, 0.042, 0.072);
  const barGap = unit * range(rng, 0.022, 0.048);
  const barWidths = Array.from({ length: barCount }, () => range(rng, 0.62, 1.12));
  const orbitStart = range(rng, 0, TAU);

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // A measured graph-paper base keeps the frame composed at every aspect ratio.
  ctx.strokeStyle = withAlpha(ink, 0.055);
  ctx.lineWidth = Math.max(0.6, unit * 0.0007);
  const cols = gridCols;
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
  ctx.font = `700 ${unit * range(rng, 0.28, 0.5)}px "Inter", "Segoe UI", system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  ctx.fillStyle = withAlpha(ink, 0.08);
  ctx.fillText(ghost, left, height * 0.12);
  ctx.restore();

  // Offset orbital forms behind the type bars.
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
  const orbit = TAU * t + orbitStart;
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

  // Counter-moving bars with independent widths and weights.
  const gap = barGap;
  const emphasise = int(rng, 0, barCount - 1);
  const baseY = height * 0.5 - ((barCount - 1) / 2) * (barH + gap);
  for (let index = 0; index < barCount; index++) {
    const phase = t + index * range(rng, 0.06, 0.24);
    const widthVariation = 0.72 + 0.28 * Math.sin(TAU * phase);
    const barWidth = unit * 0.5 * barWidths[index] * widthVariation;
    const slide = Math.sin(TAU * (phase + 0.25)) * width * 0.045;
    const y = baseY + index * (barH + gap);
    const color = index === emphasise
      ? accent
      : index === 0
        ? colors[(1 + tone) % colors.length]
        : withAlpha(colors[(tone + index) % colors.length], 0.5 + index * 0.07);
    ctx.fillStyle = color;
    roundRect(ctx, left + slide, y, barWidth, barH, barH * 0.5);
    ctx.fill();

    const tickWidth = unit * 0.018;
    ctx.fillStyle = withAlpha(ink, index === emphasise ? 0.9 : 0.32);
    ctx.fillRect(left, y + barH / 2 - unit * 0.0015, tickWidth, Math.max(1, unit * 0.003));
  }

  // A thick progress track instead of a hairline baseline and ruler ticks.
  // The 1px rule used to read as a stray mark in the live preview.
  const baseLine = height * range(rng, 0.74, 0.88);
  const trackHeight = Math.max(4, unit * 0.012);
  const trackWidth = width * range(rng, 0.42, 0.66);
  const progress = 0.08 + 0.84 * ease((Math.sin(TAU * t - Math.PI / 2) + 1) / 2);
  ctx.fillStyle = withAlpha(ink, 0.1);
  ctx.beginPath();
  roundRect(ctx, left, baseLine, trackWidth, trackHeight, trackHeight / 2);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.beginPath();
  roundRect(ctx, left, baseLine, trackWidth * Math.max(0.02, progress), trackHeight, trackHeight / 2);
  ctx.fill();

  // Small counters above the track.
  const blocks = int(rng, 2, 6);
  const blockStep = unit * range(rng, 0.03, 0.06);
  const highlight = int(rng, 0, blocks - 1);
  for (let block = 0; block < blocks; block++) {
    const bx = width * 0.79 + block * blockStep;
    const bh = unit * (0.018 + block * 0.014);
    ctx.fillStyle = withAlpha(block === highlight ? accent : ink, block === highlight ? 0.9 : 0.38);
    ctx.fillRect(bx, baseLine - bh, unit * 0.016, bh);
  }

  // No corner registration marks. They used to print four detached brackets
  // near the crop and read as a defect in the exported video.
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
    const drift = int(rng, 1, 2);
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

function drawWaves(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const layers = int(rng, 4, 9);
  const tone = int(rng, 0, Math.max(1, palette.colors.length - 1));
  const disc = unit * range(rng, 0.08, 0.19);
  const discX = width * range(rng, 0.22, 0.78);
  const discY = height * range(rng, 0.18, 0.4);
  const bob = unit * range(rng, 0.015, 0.05);
  const waterline = range(rng, 0.4, 0.58);
  const spacing = Math.min(range(rng, 0.06, 0.11), 0.44 / Math.max(1, layers - 1));
  const bands = int(rng, 0, 14);

  // The light source sits wherever the seed put it, and the halo scales with it.
  const halo = ctx.createRadialGradient(discX, discY, disc * 0.2, discX, discY, disc * range(rng, 1.8, 3.4));
  halo.addColorStop(0, withAlpha(palette.colors[(3 + tone) % palette.colors.length], 0.5));
  halo.addColorStop(1, withAlpha(palette.colors[(3 + tone) % palette.colors.length], 0));
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, width, height);
  ctx.beginPath();
  ctx.arc(discX, discY + Math.sin(TAU * t) * bob, disc, 0, TAU);
  ctx.fillStyle = palette.colors[(3 + tone) % palette.colors.length];
  ctx.fill();
  for (let i = 0; i < layers; i++) {
    const base = height * (waterline + i * spacing);
    const amplitude = unit * (0.02 + i * range(rng, 0.008, 0.02));
    // Whole turns per loop keep the seam invisible; the spatial frequency is
    // free to vary because it does not move with time.
    const drift = int(rng, 1, 2) * (i % 2 === 0 ? 1 : -1);
    const frequency = 1 + i * range(rng, 0.15, 0.55);
    const offset = range(rng, 0, TAU);
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let x = 0; x <= width; x += Math.max(2, width / 240)) {
      const phase = (x / width) * TAU * frequency + TAU * t * drift + offset;
      ctx.lineTo(x, base + Math.sin(phase) * amplitude);
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fillStyle = palette.colors[Math.min(4, (tone + layers - i) % palette.colors.length)];
    ctx.fill();
    ctx.strokeStyle = withAlpha(palette.colors[(4 + tone) % palette.colors.length], 0.28);
    ctx.lineWidth = Math.max(1, unit * 0.0016);
    ctx.stroke();
  }
  ctx.fillStyle = withAlpha(palette.colors[0], 0.2);
  for (let i = 0; i < bands; i++) {
    ctx.fillRect(0, height * (0.14 + i * range(rng, 0.008, 0.02)), width, Math.max(1, unit * 0.0016));
  }
}

function drawOrbit(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const centerX = width / 2;
  const centerY = height / 2;
  const rings = int(rng, 3, 8);
  const first = range(rng, 0.07, 0.14);
  const spread = range(rng, 0.045, 0.09);
  const squash = range(rng, 0.34, 1);
  const tilt = range(rng, 0, TAU);
  const turns = int(rng, 1, 2);
  const tone = int(rng, 0, Math.max(1, palette.colors.length - 1));
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate(tilt);
  ctx.lineWidth = Math.max(1, unit * 0.0018);
  for (let i = 0; i < rings; i++) {
    const radius = unit * (first + i * spread);
    ctx.beginPath();
    ctx.ellipse(0, 0, radius, radius * squash, 0, 0, TAU);
    ctx.strokeStyle = withAlpha(palette.colors[(3 + tone) % palette.colors.length], 0.4);
    ctx.stroke();
    const dots = int(rng, 2, 6) + i;
    const dotR = unit * (0.006 + (i % 3) * 0.004) * range(rng, 0.7, 1.6);
    for (let d = 0; d < dots; d++) {
      // A whole number of turns per loop keeps the seam invisible at any tilt.
      const angle = TAU * (t * turns * (i % 2 === 0 ? 1 : -1) + d / dots) + i;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius * squash;
      ctx.beginPath();
      ctx.arc(x, y, dotR, 0, TAU);
      ctx.fillStyle = i % 2 === 0 ? palette.colors[(2 + tone) % palette.colors.length] : palette.colors[(3 + tone) % palette.colors.length];
      ctx.fill();
    }
  }
  ctx.beginPath();
  ctx.arc(0, 0, unit * range(rng, 0.03, 0.06) + Math.sin(TAU * t) * unit * 0.008, 0, TAU);
  ctx.fillStyle = palette.colors[(1 + tone) % palette.colors.length];
  ctx.fill();
  ctx.restore();
}

function drawSweep(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const vertical = rng() > 0.5;
  const long = int(rng, 6, 22);
  const gap = unit * range(rng, 0.003, 0.014);
  const trail = range(rng, 1.2, 3.6);
  const passes = int(rng, 1, 2);
  const tone = int(rng, 0, Math.max(1, palette.colors.length - 1));
  const cols = vertical ? Math.max(3, Math.round((long * width) / height)) : long;
  const rows = vertical ? long : Math.max(3, Math.round((long * height) / width));
  const cellW = (width - gap * (cols + 1)) / cols;
  const cellH = (height - gap * (rows + 1)) / rows;
  // A few cells keep their own accent colour, so two grids in the same palette
  // still read as different pictures rather than the same picture at a delay.
  const marks = Array.from({ length: int(rng, 0, 6) }, () => [int(rng, 0, cols - 1), int(rng, 0, rows - 1)]);
  for (const [col, row] of marks) {
    ctx.fillStyle = withAlpha(palette.colors[(tone + 1) % palette.colors.length], 0.55);
    ctx.fillRect(gap + col * (cellW + gap), gap + row * (cellH + gap), cellW, cellH);
  }
  // One pass plus the trail on either side: the beam is off-frame at both ends,
  // which is what keeps the loop seam invisible at any pass count.
  const travel = ((vertical ? rows : cols) + trail * 2) * passes;
  const sweep = t * travel - trail;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = gap + col * (cellW + gap);
      const y = gap + row * (cellH + gap);
      const distance = Math.abs((vertical ? row : col) - sweep);
      const intensity = Math.max(0, 1 - distance / trail);
      ctx.fillStyle = withAlpha(palette.colors[(3 + tone) % palette.colors.length], 0.1 + intensity * 0.42);
      ctx.fillRect(x, y, cellW, cellH);
      if (intensity > 0.55) {
        ctx.strokeStyle = withAlpha(palette.colors[(2 + tone) % palette.colors.length], intensity * 0.8);
        ctx.lineWidth = Math.max(1, unit * 0.002);
        ctx.strokeRect(x, y, cellW, cellH);
      }
    }
  }
  // A soft leading band instead of a 2px line down the full frame. The hard
  // stripe read as a rendering seam in the live preview.
  const lead = vertical
    ? gap + sweep * (cellH + gap) + cellH / 2
    : gap + sweep * (cellW + gap) + cellW / 2;
  const half = (vertical ? cellH : cellW) * 0.8;
  const glow = vertical
    ? ctx.createLinearGradient(0, lead - half, 0, lead + half)
    : ctx.createLinearGradient(lead - half, 0, lead + half, 0);
  glow.addColorStop(0, withAlpha(palette.colors[(2 + tone) % palette.colors.length], 0));
  glow.addColorStop(0.5, withAlpha(palette.colors[(2 + tone) % palette.colors.length], 0.22));
  glow.addColorStop(1, withAlpha(palette.colors[(2 + tone) % palette.colors.length], 0));
  ctx.fillStyle = glow;
  if (vertical) ctx.fillRect(0, lead - half, width, half * 2);
  else ctx.fillRect(lead - half, 0, half * 2, height);
}

function drawRibbon(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const noise = createNoise2D(o.seed + 5);
  const bands = int(rng, 3, 11);
  const bandStart = range(rng, 0.12, 0.3);
  const bandSpan = range(rng, 0.45, 0.8);
  const thickness = range(rng, 0.03, 0.08);
  // The noise is walked around a circle instead of along a line, so the ribbon
  // breathes organically and still lands on its own first frame at the wrap.
  const orbit = range(rng, 0.3, 0.9);
  const loopX = Math.cos(TAU * t) * orbit;
  const loopY = Math.sin(TAU * t) * orbit;
  for (let i = 0; i < bands; i++) {
    const y0 = height * (bandStart + (i / bands) * bandSpan);
    const deep = thickness * (0.6 + rng() * 1.4);
    ctx.beginPath();
    for (let s = 0; s <= 80; s++) {
      const x = (s / 80) * width;
      const y =
        y0 +
        Math.sin((s / 80) * TAU + TAU * t + i) * unit * 0.05 +
        (fbm(noise, s * 0.05 + loopX, i + loopY, 2) - 0.5) * unit * 0.12;
      if (s === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let s = 80; s >= 0; s--) {
      const x = (s / 80) * width;
      const y =
        y0 +
        Math.sin((s / 80) * TAU + TAU * t + i) * unit * 0.05 +
        (fbm(noise, s * 0.05 + loopX, i + loopY, 2) - 0.5) * unit * 0.12 +
        unit * deep;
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
  const points = pick(rng, [6, 8, 10, 12, 16]);
  const rings = int(rng, 4, 9);
  const innerRatio = range(rng, 0.38, 0.72);
  const twist = range(rng, 0.03, 0.22);
  const chord = int(rng, 2, Math.max(2, Math.floor(points / 2)));
  const step = Math.min(range(rng, 0.04, 0.075), 0.38 / Math.max(1, rings - 1));
  const tone = int(rng, 0, Math.max(1, colors.length - 1));
  // A whole number of symmetry steps per loop, so the last frame meets the
  // first without a jump no matter how the star is ordered.
  const spin = (int(rng, 1, 3) / points) * (rng() > 0.5 ? 1 : -1);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(TAU * t * spin);
  // Interlaced star rings: the hallmark of a geometric arabesque, rather than
  // a ring of loose dots.
  for (let ring = rings - 1; ring >= 0; ring--) {
    const outer = unit * (0.06 + ring * step);
    const inner = outer * innerRatio;
    ctx.beginPath();
    for (let point = 0; point < points * 2; point++) {
      const radius = point % 2 === 0 ? outer : inner;
      const angle = (point / (points * 2)) * TAU + ring * twist;
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      if (point === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = withAlpha(colors[((ring + tone) % 3) + 1], 0.16 + ring * 0.018);
    ctx.fill();
    ctx.strokeStyle = withAlpha(colors[(tone + ring) % colors.length], 0.7);
    ctx.lineWidth = Math.max(1.2, unit * 0.002);
    ctx.stroke();
    ctx.beginPath();
    for (let point = 0; point < points; point++) {
      const a = (point / points) * TAU + ring * twist;
      const b = ((point + chord) / points) * TAU + ring * twist;
      ctx.moveTo(Math.cos(a) * outer, Math.sin(a) * outer);
      ctx.lineTo(Math.cos(b) * outer, Math.sin(b) * outer);
    }
    ctx.strokeStyle = withAlpha(colors[(1 + tone) % colors.length], 0.32);
    ctx.lineWidth = Math.max(1, unit * 0.0013);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, unit * range(rng, 0.03, 0.07), 0, TAU);
  ctx.fillStyle = colors[(2 + tone) % colors.length];
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, 0, unit * range(rng, 0.05, 0.1), 0, TAU);
  ctx.strokeStyle = withAlpha(colors[(4 + tone) % colors.length], 0.85);
  ctx.lineWidth = Math.max(1.4, unit * 0.0024);
  ctx.stroke();
  ctx.restore();
}

function drawDeco(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = o.dark ? colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const cx = width * range(rng, 0.36, 0.64);
  const base = height * range(rng, 0.78, 0.95);
  const rays = int(rng, 18, 48);
  // Every third ray is brighter and thicker, so the fan can only repeat if it
  // turns by a whole number of complete circles. Stepping by ray gaps instead
  // hands those rays their neighbours' paint whenever the gap count is not a
  // multiple of three, which reads as a flicker the moment the clip repeats.
  const rayTurns = int(rng, 0, 1);
  const fanY = height * range(rng, 0.28, 0.52);
  const fanReach = unit * range(rng, 0.6, 0.95);
  const arches = int(rng, 4, 10);
  const archStart = range(rng, 0.14, 0.3);
  const archStep = range(rng, 0.018, 0.05);
  const riseStart = range(rng, 0.1, 0.2);
  const riseStep = range(rng, 0.04, 0.11);
  const stacks = int(rng, 2, 7);
  const tone = int(rng, 0, Math.max(1, colors.length - 1));
  const passes = int(rng, 1, 2);
  ctx.save();
  ctx.translate(cx, fanY);
  for (let ray = 0; ray < rays; ray++) {
    const angle = (ray / rays) * TAU + t * TAU * rayTurns;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(angle) * fanReach, Math.sin(angle) * fanReach);
    ctx.strokeStyle = withAlpha(colors[(3 + tone) % colors.length], ray % 3 === 0 ? 0.3 : 0.13);
    ctx.lineWidth = Math.max(1, unit * (ray % 3 === 0 ? 0.0022 : 0.0012));
    ctx.stroke();
  }
  ctx.restore();
  for (let step = 0; step < arches; step++) {
    const archWidth = unit * (archStart + step * archStep);
    const rise = unit * (riseStart + step * riseStep);
    ctx.beginPath();
    ctx.moveTo(cx - archWidth, base);
    ctx.lineTo(cx - archWidth, base - rise * 0.55);
    ctx.quadraticCurveTo(cx, base - rise * 1.8, cx + archWidth, base - rise * 0.55);
    ctx.lineTo(cx + archWidth, base);
    ctx.fillStyle = withAlpha(colors[((step + tone) % 3) + 1], 0.2 + (step % 2) * 0.15);
    ctx.fill();
    ctx.strokeStyle = withAlpha((step + tone) % 2 ? colors[4] : colors[2], 0.88);
    ctx.lineWidth = Math.max(1.2, unit * (0.0018 + step * 0.0002));
    ctx.stroke();
  }
  for (let side = -1; side <= 1; side += 2) {
    for (let step = 0; step < stacks; step++) {
      const w = unit * (0.03 + step * range(rng, 0.014, 0.036));
      const h = unit * (0.06 + step * range(rng, 0.02, 0.06));
      ctx.fillStyle = withAlpha(colors[((step + tone) % 3) + 1], 0.7);
      ctx.fillRect(cx + side * unit * 0.44 - (side < 0 ? w : 0), base - h, w, h);
    }
  }
  const sweep = (t * passes) % 1;
  // Fading the scan line in and out at the frame edges is what lets it restart
  // at the top; a constant-alpha bar teleported and the loop clicked.
  const glowAlpha = Math.sin(Math.PI * sweep) * 0.18;
  const barAlpha = Math.sin(Math.PI * sweep) * 0.9;
  const beam = ctx.createLinearGradient(0, 0, 0, height);
  beam.addColorStop(0, withAlpha(colors[(2 + tone) % colors.length], 0));
  beam.addColorStop(sweep, withAlpha(colors[(2 + tone) % colors.length], glowAlpha));
  beam.addColorStop(1, withAlpha(colors[(2 + tone) % colors.length], 0));
  ctx.fillStyle = beam;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = withAlpha(colors[(4 + tone) % colors.length], barAlpha);
  ctx.fillRect(0, height * sweep, width, Math.max(1.5, unit * 0.0028));
}

function drawRiso(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);
  const layers = int(rng, 5, 16);
  const swirl = int(rng, 1, 2);
  for (let layer = 0; layer < layers; layer++) {
    // Whole cycles per loop on both axes; 0.8 of a cycle left the paper
    // shifting sideways the instant the clip wrapped.
    const x = width * (0.1 + rng() * 0.8) + Math.sin(TAU * (t * swirl + layer * 0.1)) * unit * 0.035;
    const y = height * (0.1 + rng() * 0.8) + Math.cos(TAU * (t * swirl + layer * 0.13)) * unit * 0.03;
    const radius = unit * (0.05 + rng() * 0.22);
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
  const curtains = int(rng, 5, 15);
  const curtainGap = 1 / (curtains + range(rng, 0.4, 2.4));
  const orbit = range(rng, 0.3, 1.1);
  const loopX = Math.cos(TAU * t) * orbit;
  const loopY = Math.sin(TAU * t) * orbit;
  for (let curtain = 0; curtain < curtains; curtain++) {
    const baseX = width * (curtain * curtainGap);
    const top = height * (0.08 + Math.sin(TAU * (t + curtain * 0.12)) * 0.035);
    const body = () => {
      ctx.beginPath();
      for (let step = 0; step <= 64; step++) {
        const y = top + (step / 64) * height * 0.78;
        const x = baseX + Math.sin(step * 0.13 + TAU * t + curtain) * unit * 0.09 + (fbm(noise, step * 0.05 + loopX, curtain + loopY, 2) - 0.5) * unit * 0.14;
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
  const stars = int(rng, 40, 240);
  ctx.fillStyle = withAlpha(colors[4], 0.5);
  for (let star = 0; star < stars; star++) {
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
  const bedX = width * range(rng, 0.34, 0.66);
  const glow = ctx.createRadialGradient(bedX, height * 1.02, 0, bedX, height * 1.02, unit * 0.9);
  glow.addColorStop(0, withAlpha(colors[2], 0.65));
  glow.addColorStop(0.4, withAlpha(colors[3], 0.2));
  glow.addColorStop(1, withAlpha(colors[0], 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  const count = Math.round(120 + (o.density ?? 0.5) * 260);
  for (let index = 0; index < count; index++) {
    const x = width * (0.12 + rng() * 0.76);
    // Each spark completes a whole number of rises per loop; 0.3–1.2 of a rise
    // meant the column reset to a different set of heights on every repeat.
    const speed = int(rng, 1, 2);
    const sway = int(rng, 1, 3);
    const rise = ((t * speed + rng()) % 1);
    const y = height * (1.04 - rise * 1.1);
    const size = unit * (0.002 + rng() * rng() * 0.008);
    ctx.globalAlpha = 0.3 + rise * 0.7;
    ctx.fillStyle = colors[2 + (Math.floor(rng() * 3) % 3)];
    ctx.beginPath();
    ctx.arc(x + Math.sin(rise * TAU * sway + index) * unit * 0.014, y, size, 0, TAU);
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
  const rings = int(rng, 8, 24);
  const squash = range(rng, 0.24, 0.62);
  const reach = range(rng, 0.38, 0.68);
  const wobble = range(rng, 0, 0.2);
  const dir = rng() > 0.5 ? 1 : -1;
  const tone = int(rng, 0, Math.max(1, colors.length - 1));
  const bands = int(rng, 0, 18);
  ctx.save();
  ctx.translate(width * range(rng, 0.34, 0.66), height * range(rng, 0.4, 0.68));
  ctx.rotate(range(rng, -0.4, 0.4));
  for (let ring = 0; ring < rings; ring++) {
    // One full phase shift per loop, so the ripple that leaves the frame is the
    // one that started at the centre.
    const progress = wrap01(ring / rings + t * dir);
    // A ring is born in the middle and dies at the rim, so it has to be painted
    // out at both ends. A ripple that keeps its opacity jumps from the widest
    // radius back to the narrowest the moment the clip repeats.
    const fade = Math.sin(Math.PI * progress);
    const radiusX = unit * (0.04 + progress * reach);
    const radiusY = radiusX * squash;
    ctx.beginPath();
    ctx.ellipse(0, 0, radiusX, radiusY, Math.sin(TAU * t) * wobble, 0, TAU);
    ctx.strokeStyle = withAlpha(colors[(2 + tone + (ring % 3)) % colors.length], fade * 0.9);
    ctx.lineWidth = Math.max(1.4, unit * (0.0045 - progress * 0.003));
    ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = withAlpha(colors[(3 + tone) % colors.length], 0.24);
  for (let line = 0; line < bands; line++) {
    ctx.fillRect(0, height * (0.07 + line * range(rng, 0.012, 0.03)), width, Math.max(1, unit * 0.0012));
  }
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
    // The pulse swells and settles inside one loop instead of growing to full
    // size and snapping back, which is the jump the wrap used to show.
    const pulse = (t + trace * 0.07) % 1;
    const glow = Math.sin(Math.PI * pulse);
    ctx.fillStyle = withAlpha(colors[4], 0.12 + glow * 0.78);
    ctx.beginPath();
    ctx.arc((x + 0.5) * cellW, (y + 0.5) * cellH, unit * (0.004 + glow * 0.011), 0, TAU);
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
  const layers = int(rng, 3, 7);
  const petalBase = int(rng, 4, 11);
  const petalStep = int(rng, 1, 3);
  const lengthStart = range(rng, 0.08, 0.18);
  const lengthStep = Math.min(range(rng, 0.05, 0.11), 0.4 / Math.max(1, layers - 1));
  const petalWide = range(rng, 0.018, 0.05);
  const twist = range(rng, 0, 0.5);
  const tone = int(rng, 0, Math.max(1, colors.length - 1));
  ctx.save();
  ctx.translate(width * range(rng, 0.36, 0.64), height * range(rng, 0.34, 0.66));
  for (let layer = 0; layer < layers; layer++) {
    const petals = petalBase + layer * petalStep;
    // Whole revolutions per loop, alternating by layer. Landing on a neighbour
    // petal's own colour is not enough: the petals overlap, so a partial turn
    // flips which one is on top and the flower pops as the clip repeats.
    const spin = int(rng, 1, 3) * (layer % 2 ? -1 : 1);
    const length = unit * (lengthStart + layer * lengthStep);
    const widthPetal = unit * petalWide * (1 + layer * 0.4);
    for (let petal = 0; petal < petals; petal++) {
      const angle = (petal / petals) * TAU + layer * twist + t * TAU * spin;
      ctx.save();
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.ellipse(length * 0.55, 0, length * 0.52, widthPetal, 0, 0, TAU);
      ctx.fillStyle = withAlpha(colors[(layer + petal + tone) % colors.length], 0.46);
      ctx.fill();
      ctx.strokeStyle = withAlpha(colors[(3 + tone) % colors.length], 0.28);
      ctx.lineWidth = Math.max(1, unit * 0.0012);
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();
  ctx.fillStyle = colors[(2 + tone) % colors.length];
  ctx.beginPath();
  ctx.arc(width / 2, height / 2, unit * (0.025 + Math.sin(TAU * t) * 0.004), 0, TAU);
  ctx.fill();
}

function drawStrata(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  const unit = Math.min(width, height);
  const colors = palette.colors;
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);
  const noise = createNoise2D(o.seed + 21);
  const bands = int(rng, 5, 14);
  const pitch = Math.min(0.13, 0.96 / bands);
  const start = range(rng, 0.02, 0.12);
  const wiggle = range(rng, 0.06, 0.3);
  const drift = int(rng, 1, 2);
  const relief = range(rng, 0.02, 0.06);
  const fold = range(rng, 0.04, 0.16);
  const thickness = range(rng, 0.5, 1);
  const cracks = int(rng, 0, 18);
  const tone = int(rng, 0, Math.max(1, colors.length - 1));
  // One dip for the whole sequence, the way a real strata layer tilts.
  const dip = range(rng, -0.1, 0.1);
  for (let band = 0; band < bands; band++) {
    const top = height * (start + band * pitch);
    const depth = height * pitch * thickness;
    ctx.beginPath();
    ctx.moveTo(0, top);
    for (let step = 0; step <= 60; step++) {
      const x = (step / 60) * width;
      const y = top
        + Math.sin(step * wiggle + band + TAU * t * drift) * unit * 0.008
        + (fbm(noise, step * fold, band * fold, 2) - 0.5) * unit * relief
        + (step / 60 - 0.5) * height * dip;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width, top + depth);
    ctx.lineTo(0, top + depth);
    ctx.closePath();
    ctx.fillStyle = withAlpha(colors[((band + tone) % 4) + 1], 0.22);
    ctx.fill();
    ctx.strokeStyle = withAlpha(colors[tone % colors.length], 0.22);
    ctx.lineWidth = Math.max(1, unit * 0.0012);
    ctx.stroke();
  }
  ctx.fillStyle = withAlpha(colors[(2 + tone) % colors.length], 0.65);
  for (let crack = 0; crack < cracks; crack++) {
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
  const rings = int(rng, 8, 22);
  const reach = range(rng, 0.4, 0.72);
  const dir = rng() > 0.5 ? 1 : -1;
  const cycles = int(rng, 1, 6);
  const burstAt = range(rng, 0.1, 0.45);
  const burstWide = range(rng, 0.02, 0.08);
  const burstLift = range(rng, 0.12, 0.3);
  const ripple = range(rng, 0.004, 0.02);
  const tone = int(rng, 0, Math.max(1, colors.length - 1));
  const cx = width * range(rng, 0.34, 0.66);
  const cy = height * range(rng, 0.38, 0.58);
  for (let ring = 0; ring < rings; ring++) {
    const progress = wrap01(ring / rings + t * dir);
    // The ring has to be gone before it can start again, or the widest circle
    // snaps back to the smallest one across the seam.
    const fade = Math.sin(Math.PI * progress);
    const radius = unit * (0.04 + progress * reach);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, TAU);
    ctx.strokeStyle = withAlpha(colors[(2 + tone + (ring % 3)) % colors.length], fade * 0.9);
    ctx.lineWidth = Math.max(1.4, unit * (0.0045 - progress * 0.003));
    ctx.stroke();
  }
  // The trace scrolls by whole cycles per loop, so the pulse re-enters seamlessly.
  ctx.beginPath();
  for (let step = 0; step <= 180; step++) {
    const x = (step / 180) * width;
    const phase = wrap01((step / 180) * cycles - t);
    const burst = Math.exp(-Math.pow((phase - burstAt) / burstWide, 2));
    const y = cy + Math.sin((step / 180) * TAU * cycles) * unit * ripple - burst * unit * burstLift;
    if (step === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = withAlpha(colors[(4 + tone) % colors.length], 0.9);
  ctx.lineWidth = Math.max(1.6, unit * 0.003);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, unit * range(rng, 0.014, 0.034), 0, TAU);
  ctx.fillStyle = colors[(4 + tone) % colors.length];
  ctx.fill();
}

function drawBars(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const bars = int(rng, 11, 34);
  const gap = unit * 0.008;
  const barWidth = (width * 0.72 - gap * (bars - 1)) / bars;
  const startX = width * 0.14;
  const beat = int(rng, 1, 3);
  const accent = int(rng, 3, 9);
  const phases = Array.from({ length: bars }, () => rng() * TAU);
  for (let i = 0; i < bars; i++) {
    // Integer cycles per loop: 1.25 or 1.75 left the meters at a different
    // height the moment the clip wrapped.
    const value = 0.35 + Math.abs(Math.sin(TAU * t * (beat + (i % 4)) + phases[i])) * 0.6;
    const barHeight = height * 0.52 * value;
    const x = startX + i * (barWidth + gap);
    const y = height * 0.72 - barHeight;
    ctx.fillStyle = i % accent === 0 ? palette.colors[2] : withAlpha(palette.colors[3], 0.85);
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
  const cols = int(rng, 4, 11);
  const rows = int(rng, 4, 11);
  const cell = Math.min(width / cols, height / rows);
  const ox = (width - cell * cols) / 2;
  const oy = (height - cell * rows) / 2;
  const sway = range(rng, 0, 0.3);
  const skew = range(rng, 0.02, 0.3);
  const base = range(rng, 0.24, 0.5);
  const swing = range(rng, 0.1, 0.3);
  const tone = int(rng, 0, Math.max(1, palette.colors.length - 1));
  const shape = pick(rng, ['square', 'diamond', 'circle'] as const);
  // A quarter turn per loop is the longest spin that still meets itself, because
  // every tile here has four-fold symmetry.
  const spin = int(rng, -1, 1);
  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.rotate(Math.sin(TAU * t) * sway);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = ox + col * cell - width / 2 + cell / 2;
      const y = oy + row * cell - height / 2 + cell / 2;
      const phase = wrap01(t * 2 + row * 0.08 + col * 0.06);
      const scale = base + Math.sin(TAU * phase) * swing + rng() * 0.04;
      const size = cell * Math.max(0.05, scale);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((row - col) * skew + t * (TAU / 4) * spin);
      ctx.fillStyle = withAlpha(palette.colors[(row + col + tone) % palette.colors.length], 0.72);
      ctx.beginPath();
      if (shape === 'circle') ctx.arc(0, 0, size / 2, 0, TAU);
      else {
        if (shape === 'diamond') ctx.rotate(Math.PI / 4);
        ctx.rect(-size / 2, -size / 2, size, size);
      }
      ctx.fill();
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
    // Whole revolutions per loop, alternating by depth, so the swirl keeps its
    // differential spin without snapping back at the wrap.
    const turns = (1 + Math.floor(spread * 2)) * (index % 2 ? -1 : 1);
    const angle = spread * Math.PI * 9 + t * TAU * turns;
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
  // A whole turn per loop, not 0.08 radians: the burst is coloured ray by ray,
  // so any partial rotation shows as a jump when the clip repeats.
  const turns = int(rng, 1, 2) * (rng() > 0.5 ? 1 : -1);
  for (let index = 0; index < count; index++) {
    const angle = (index / count) * TAU + t * TAU * turns;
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
  const steps = int(rng, 4, 16);
  const rows = int(rng, 2, steps);
  const stepW = width / steps;
  const stepH = height / (rows + range(rng, 0.5, 3));
  const inset = range(rng, 0.03, 0.2);
  const riseAmp = range(rng, 0.4, 2.2);
  const wave = range(rng, 0.03, 0.16);
  const tone = int(rng, 0, Math.max(1, palette.colors.length - 1));
  const mirror = rng() > 0.5;
  const band = range(rng, 0, 0.3);
  for (let index = 0; index < steps; index++) {
    for (let row = 0; row < rows; row++) {
      const phase = wrap01(t + row * wave);
      const rise = Math.sin(TAU * phase) * stepH * riseAmp;
      const x = (mirror ? steps - 1 - index : index) * stepW;
      const y = height - stepH * (row + 1) + rise;
      ctx.fillStyle = withAlpha(palette.colors[(index + row + tone) % palette.colors.length], 0.65);
      ctx.fillRect(x + stepW * inset, y, stepW * (1 - inset * 2), stepH * 0.8);
    }
  }
  if (band > 0.02) {
    ctx.fillStyle = withAlpha(palette.colors[(1 + tone) % palette.colors.length], 0.12);
    ctx.fillRect(0, 0, width, unit * band);
  }
}

function drawRosette(ctx: CanvasRenderingContext2D, o: MotionOptions, rng: Rng, palette: ReturnType<typeof paletteById>, t: number) {
  const { width, height } = o;
  ctx.fillStyle = o.dark ? palette.colors[0] : palette.paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);
  const cx = width * range(rng, 0.36, 0.64);
  const cy = height * range(rng, 0.34, 0.66);
  const rings = int(rng, 3, 8);
  const petalBase = int(rng, 4, 14);
  const petalStep = int(rng, 1, 5);
  const radiusStart = range(rng, 0.04, 0.12);
  const radiusStep = Math.min(range(rng, 0.05, 0.1), 0.42 / Math.max(1, rings - 1));
  const sizeStart = range(rng, 0.05, 0.1);
  const sizeTaper = range(rng, 0, 0.012);
  const elongation = range(rng, 0.2, 0.6);
  const twist = range(rng, 0, 0.5);
  const tone = int(rng, 0, Math.max(1, palette.colors.length - 1));
  for (let ring = 0; ring < rings; ring++) {
    const petals = petalBase + ring * petalStep;
    const radius = unit * (radiusStart + ring * radiusStep);
    const size = unit * Math.max(0.012, sizeStart - ring * sizeTaper);
    // Whole revolutions per loop, in a direction each ring picks for itself.
    // A partial turn is not enough here: the petals are tinted one after
    // another and overlap, so even landing on a neighbour's own colour leaves
    // the stacking order flipped and the flower clicks as the clip repeats.
    const turn = int(rng, 1, 3) * (ring % 2 ? -1 : 1);
    const wash = 0.55 + rng() * 0.2;
    for (let petal = 0; petal < petals; petal++) {
      const angle = (petal / petals) * TAU + t * TAU * turn + ring * twist;
      ctx.save();
      ctx.translate(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
      ctx.rotate(angle + Math.PI / 2);
      ctx.beginPath();
      ctx.ellipse(0, 0, size * elongation, size, 0, 0, TAU);
      ctx.fillStyle = withAlpha(palette.colors[(ring + petal + tone) % palette.colors.length], wash);
      ctx.fill();
      ctx.restore();
    }
  }
  ctx.beginPath();
  ctx.arc(cx, cy, unit * range(rng, 0.02, 0.05), 0, TAU);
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
