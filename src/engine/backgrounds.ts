/**
 * Background generator.
 *
 * Every style is drawn from scratch with seeded maths: no stock imagery, no
 * copied open-source layouts. Forms use flat or lightly stepped colour fields
 * (posterised bands and grain) rather than gradients, which keeps the artwork
 * faithful to the Scalmo design language and clean for stock use.
 *
 * The seed also decides the *structure* of each style — counts, spacing, pivot
 * and order — because a series that only changes colour reads as the same
 * artwork twice, and marketplaces reject that as similar content.
 */
import { clamp, createNoise2D, fbm, int, mulberry32, paletteById, pick, range, withAlpha, } from '../lib/random';
import { designRecipe, drawDesignAccent } from '../lib/composition';

export type BackgroundStyle =
  | 'contour'
  | 'strata'
  | 'cells'
  | 'ribbons'
  | 'halftone'
  | 'folds'
  | 'drift'
  | 'grid'
  | 'dune'
  | 'tide'
  | 'ember'
  | 'aurora'
  | 'prism'
  | 'circuit'
  | 'bloom'
  | 'veil'
  | 'meander'
  | 'scale'
  | 'facet'
  | 'orbit'
  | 'weave'
  | 'terrazzo'
  | 'sonar'
  | 'column'
  | 'mosaic'
  | 'shard'
  | 'ripple'
  | 'fan'
  | 'pulse'
  | 'notch'
  | 'quarry'
  | 'spool'
  | 'tapestry'
  | 'petal'
  | 'orbitals'
  | 'grove'
  | 'runnel'
  | 'glacier'
  | 'tempo'
  | 'choir'
  | 'solo';

export const BACKGROUND_STYLES: { id: BackgroundStyle; name: string; icon: string }[] = [
  { id: 'contour', name: 'Contour', icon: 'mountain' },
  { id: 'dune', name: 'Dune', icon: 'waves' },
  { id: 'strata', name: 'Strata', icon: 'layers' },
  { id: 'tide', name: 'Tide', icon: 'droplets' },
  { id: 'cells', name: 'Cells', icon: 'grid' },
  { id: 'ember', name: 'Ember', icon: 'flame' },
  { id: 'ribbons', name: 'Ribbons', icon: 'vector' },
  { id: 'aurora', name: 'Aurora', icon: 'sunrise' },
  { id: 'halftone', name: 'Halftone', icon: 'circle-dot' },
  { id: 'bloom', name: 'Bloom', icon: 'flower' },
  { id: 'folds', name: 'Folds', icon: 'layers-2' },
  { id: 'prism', name: 'Prism', icon: 'palette' },
  { id: 'drift', name: 'Drift', icon: 'waves' },
  { id: 'veil', name: 'Veil', icon: 'eye-off' },
  { id: 'grid', name: 'Grid', icon: 'grid' },
  { id: 'circuit', name: 'Circuit', icon: 'cpu' },
  { id: 'meander', name: 'Meander', icon: 'compass' },
  { id: 'scale', name: 'Fish Scale', icon: 'layers' },
  { id: 'facet', name: 'Facet', icon: 'diamond' },
  { id: 'orbit', name: 'Orbit', icon: 'circle-dot' },
  { id: 'weave', name: 'Weave', icon: 'grid' },
  { id: 'terrazzo', name: 'Terrazzo', icon: 'palette' },
  { id: 'sonar', name: 'Sonar', icon: 'radio' },
  { id: 'column', name: 'Columns', icon: 'frame' },
  { id: 'mosaic', name: 'Mosaic', icon: 'grid' },
  { id: 'shard', name: 'Shard', icon: 'diamond' },
  { id: 'ripple', name: 'Ripple', icon: 'waves' },
  { id: 'fan', name: 'Fan', icon: 'sunrise' },
  { id: 'pulse', name: 'Pulse', icon: 'activity' },
  { id: 'notch', name: 'Notch', icon: 'frame' },
  { id: 'quarry', name: 'Quarry', icon: 'mountain' },
  { id: 'spool', name: 'Spool', icon: 'aperture' },
  { id: 'tapestry', name: 'Tapestry', icon: 'grid' },
  { id: 'petal', name: 'Petal', icon: 'flower' },
  { id: 'orbitals', name: 'Orbitals', icon: 'circle-dot' },
  { id: 'grove', name: 'Grove', icon: 'leaf' },
  { id: 'runnel', name: 'Runnel', icon: 'waves' },
  { id: 'glacier', name: 'Glacier', icon: 'mountain' },
  { id: 'tempo', name: 'Tempo', icon: 'activity' },
  { id: 'choir', name: 'Choir', icon: 'frame' },
  { id: 'solo', name: 'Solo', icon: 'circle-dot' },
];

const BACKGROUND_ENGINE: Record<BackgroundStyle, string> = {
  contour: 'contour',
  dune: 'dune',
  strata: 'strata',
  tide: 'tide',
  cells: 'cells',
  ember: 'ember',
  ribbons: 'ribbons',
  aurora: 'aurora',
  halftone: 'halftone',
  bloom: 'bloom',
  folds: 'folds',
  prism: 'prism',
  drift: 'drift',
  veil: 'veil',
  grid: 'grid',
  circuit: 'circuit',
  meander: 'meander',
  scale: 'scale',
  facet: 'facet',
  orbit: 'orbit',
  weave: 'weave',
  terrazzo: 'terrazzo',
  sonar: 'sonar',
  column: 'column',
  mosaic: 'mosaic',
  shard: 'shard',
  ripple: 'ripple',
  fan: 'fan',
  pulse: 'pulse',
  notch: 'notch',
  quarry: 'quarry',
  spool: 'spool',
  tapestry: 'tapestry',
  petal: 'petal',
  orbitals: 'orbitals',
  grove: 'grove',
  runnel: 'runnel',
  glacier: 'glacier',
  tempo: 'tempo',
  choir: 'choir',
  solo: 'solo',
};

export interface BackgroundOptions {
  style: BackgroundStyle;
  paletteId: string;
  seed: number;
  /** 0 = calm, 1 = dense */
  density?: number;
  grain?: boolean;
  invert?: boolean;
  vignette?: boolean;
}

/**
 * Adds monochrome film grain as a small repeating tile. Reading every pixel of
 * an 8K/16K canvas would need hundreds of megabytes and stalls the render, so
 * the texture is generated once and painted as a fast canvas pattern.
 */
function applyGrain(ctx: CanvasRenderingContext2D, width: number, height: number, strength: number, seed = 1): void {
  const tile = document.createElement('canvas');
  tile.width = 384;
  tile.height = 384;
  const tctx = tile.getContext('2d');
  if (!tctx) return;
  const image = tctx.createImageData(tile.width, tile.height);
  const data = image.data;
  const rng = mulberry32(seed + 9011);
  const amount = Math.min(0.5, strength);
  for (let i = 0; i < data.length; i += 4) {
    const value = rng() > 0.5 ? 255 : 0;
    data[i] = value;
    data[i + 1] = value;
    data[i + 2] = value;
    data[i + 3] = Math.round(rng() * amount * 64);
  }
  tctx.putImageData(image, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.globalAlpha = 0.72;
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function renderBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: BackgroundOptions,
): void {
  const recipe = designRecipe(options.seed || 1, paletteById(options.paletteId), false);
  const palette = recipe.palette;
  const style = BACKGROUND_ENGINE[options.style];
  const rng = mulberry32(options.seed || 1);
  const density = options.density ?? 0.55;
  const colors = options.invert ? [...palette.colors].reverse() : palette.colors;
  const paper = palette.paper;

  ctx.save();
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = colors[4] ?? paper;
  ctx.fillRect(0, 0, width, height);
  const unit = Math.min(width, height);

  if (style === 'contour') {
    const noise = createNoise2D(options.seed);
    // Smooth topographic rings: organic closed paths, layered from a shifting
    // pair of centres. No pixel blocks, so the art stays clean at 16K.
    const centres = [
      { x: width * range(rng, 0.2, 0.46), y: height * range(rng, 0.3, 0.56), r: unit * range(rng, 0.028, 0.055) },
      { x: width * range(rng, 0.58, 0.86), y: height * range(rng, 0.48, 0.74), r: unit * range(rng, 0.02, 0.05) },
    ];
    // One spacing, warp scale and elevation per map, shared by both centres.
    const rings = int(rng, 8, 14) + Math.round(density * 8);
    const pitch = range(rng, 0.024, 0.038);
    const pitchStep = range(rng, 0.002, 0.009);
    const stretchX = range(rng, 1.04, 1.34);
    const stretchY = range(rng, 0.68, 0.96);
    const warpFreq = range(rng, 2.2, 4.6);
    const emphasise = int(rng, 4, 9);
    centres.forEach((centre, centreIndex) => {
      const step = pitch + centreIndex * pitchStep;
      // Soft elevation wash instead of filled bands: a radial gradient fades
      // to nothing, so no ring edge can ever read as a seam on export.
      const reach = centre.r + rings * unit * step;
      const wash = ctx.createRadialGradient(centre.x, centre.y, 0, centre.x, centre.y, reach * 1.3);
      wash.addColorStop(0, withAlpha(colors[2], 0.14 + density * 0.06));
      wash.addColorStop(0.5, withAlpha(colors[3], 0.07));
      wash.addColorStop(1, withAlpha(colors[3], 0));
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, width, height);
      for (let ring = rings; ring >= 0; ring--) {
        const radius = centre.r + ring * unit * step;
        // Sample densely, then join with quadratic curves through the midpoints
        // so large rings stay smooth instead of turning into visible polygons.
        const steps = 220;
        const points: { x: number; y: number }[] = [];
        for (let i = 0; i < steps; i++) {
          const angle = (i / steps) * Math.PI * 2;
          const warp = fbm(noise, Math.cos(angle) * warpFreq + centreIndex * 5.4, Math.sin(angle) * warpFreq, 3) - 0.5;
          const r = radius * (1 + warp * (0.15 + density * 0.07));
          points.push({
            x: centre.x + Math.cos(angle) * r * stretchX,
            y: centre.y + Math.sin(angle) * r * stretchY,
          });
        }
        const first = points[0];
        const second = points[1];
        ctx.beginPath();
        ctx.moveTo((first.x + second.x) / 2, (first.y + second.y) / 2);
        for (let i = 1; i <= steps; i++) {
          const point = points[i % steps];
          const next = points[(i + 1) % steps];
          ctx.quadraticCurveTo(point.x, point.y, (point.x + next.x) / 2, (point.y + next.y) / 2);
        }
        ctx.closePath();
        ctx.strokeStyle = ring % emphasise === 0
          ? withAlpha(colors[1], 0.95)
          : withAlpha(colors[0], ring < 3 ? 0.92 : 0.68);
        ctx.lineWidth = Math.max(1.4, unit * (ring < 3 ? 0.0032 : 0.0021));
        ctx.stroke();
      }
    });
    // No edge vignette: a thin strip at the top and bottom looked like a
    // stray rule in the preview and on export. The rings finish cleanly.
  }

  if (style === 'strata') {
    const noise = createNoise2D(options.seed + 11);
    const layers = 16 + Math.round(density * 18);
    for (let i = 0; i < layers; i++) {
      const yBase = (i / layers) * height;
      ctx.beginPath();
      ctx.moveTo(0, yBase);
      const segments = 26;
      for (let s = 0; s <= segments; s++) {
        const x = (s / segments) * width;
        const wobble = fbm(noise, x / (width * 0.35), i * 0.6, 3) - 0.5;
        ctx.lineTo(x, yBase + wobble * height * 0.12);
      }
      ctx.lineTo(width, height);
      ctx.lineTo(0, height);
      ctx.closePath();
      ctx.fillStyle = colors[i % colors.length];
      ctx.globalAlpha = 0.9;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  if (style === 'cells') {
    const count = Math.round(90 + density * 260);
    const points = Array.from({ length: count }, () => ({
      x: rng() * width,
      y: rng() * height,
      color: colors[Math.floor(rng() * colors.length)],
    }));
    const cellSize = Math.max(3, Math.round(unit / (160 + density * 160)));
    for (let y = 0; y < height; y += cellSize) {
      for (let x = 0; x < width; x += cellSize) {
        let nearest = points[0];
        let distance = Infinity;
        for (const point of points) {
          const dx = point.x - x;
          const dy = point.y - y;
          const d = dx * dx + dy * dy;
          if (d < distance) {
            distance = d;
            nearest = point;
          }
        }
        ctx.fillStyle = nearest.color;
        ctx.fillRect(x, y, cellSize, cellSize);
      }
    }
    ctx.fillStyle = withAlpha(colors[0], 0.12);
    for (let i = 0; i < 400; i++) {
      ctx.fillRect(rng() * width, rng() * height, 1, 1);
    }
  }

  if (style === 'ribbons') {
    const noise = createNoise2D(options.seed + 7);
    const ribbons = 7 + Math.round(density * 9);
    for (let i = 0; i < ribbons; i++) {
      const thickness = unit * (0.05 + rng() * 0.16);
      const y0 = rng() * height;
      const amplitude = height * (0.08 + rng() * 0.22);
      ctx.beginPath();
      const steps = 60;
      for (let s = 0; s <= steps; s++) {
        const x = (s / steps) * (width + unit * 0.2) - unit * 0.1;
        const y = y0 + Math.sin((s / steps) * Math.PI * 2 + i) * amplitude * 0.4 + (fbm(noise, s * 0.06, i) - 0.5) * amplitude;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let s = steps; s >= 0; s--) {
        const x = (s / steps) * (width + unit * 0.2) - unit * 0.1;
        const y =
          y0 +
          Math.sin((s / steps) * Math.PI * 2 + i) * amplitude * 0.4 +
          (fbm(noise, s * 0.06, i) - 0.5) * amplitude +
          thickness;
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = colors[(i + 1) % colors.length];
      ctx.globalAlpha = 0.75 + rng() * 0.25;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  if (style === 'halftone') {
    // A single low-frequency wave field: dot size and colour both follow it,
    // which reads as a clean printed gradient rather than a square grid.
    ctx.fillStyle = colors[4];
    ctx.fillRect(0, 0, width, height);
    const spacing = Math.max(5, unit / (int(rng, 60, 140) + density * 70));
    const angle = range(rng, 0, Math.PI);
    const freqX = range(rng, 4.5, 11);
    const freqY = range(rng, 3, 8);
    const curve = range(rng, 0.9, 2.6);
    for (let y = spacing / 2; y < height; y += spacing) {
      for (let x = spacing / 2; x < width; x += spacing) {
        const nx = (x / width - 0.5) * Math.cos(angle) + (y / height - 0.5) * Math.sin(angle);
        const ny = -(x / width - 0.5) * Math.sin(angle) + (y / height - 0.5) * Math.cos(angle);
        const wave = Math.sin(nx * freqX + Math.cos(ny * freqY) * curve) * 0.5 + 0.5;
        const value = Math.min(1, Math.max(0, wave * 0.8 + density * 0.2));
        const radius = (spacing / 2) * (0.16 + value * 0.82);
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = value > 0.62 ? colors[2] : value > 0.34 ? colors[3] : colors[1];
        ctx.globalAlpha = 0.92;
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  if (style === 'folds') {
    const panels = 5 + Math.round(density * 7);
    for (let i = 0; i < panels; i++) {
      const x0 = (i / panels) * width - width * 0.06;
      const w = (width / panels) * (1.1 + rng() * 0.6);
      const skew = height * (rng() * 0.4 - 0.2);
      ctx.beginPath();
      ctx.moveTo(x0, 0);
      ctx.lineTo(x0 + w, 0);
      ctx.lineTo(x0 + w + skew, height);
      ctx.lineTo(x0 + skew * 0.6, height);
      ctx.closePath();
      ctx.fillStyle = colors[i % colors.length];
      ctx.globalAlpha = 0.85;
      ctx.fill();
      ctx.strokeStyle = withAlpha(colors[0], 0.16);
      ctx.lineWidth = Math.max(1, unit / 1400);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  if (style === 'drift') {
    const noise = createNoise2D(options.seed + 21);
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, width, height);
    const particles = Math.round(400 + density * 1600);
    for (let i = 0; i < particles; i++) {
      let x = rng() * width;
      let y = rng() * height;
      ctx.beginPath();
      ctx.moveTo(x, y);
      const steps = 24 + Math.round(rng() * 60);
      for (let s = 0; s < steps; s++) {
        const angle = fbm(noise, x / (unit * 0.3), y / (unit * 0.3), 3) * Math.PI * 4;
        x += Math.cos(angle) * unit * 0.006;
        y += Math.sin(angle) * unit * 0.006;
        ctx.lineTo(x, y);
      }
      ctx.strokeStyle = colors[1 + Math.floor(rng() * (colors.length - 1))];
      ctx.lineWidth = Math.max(0.5, unit / 3000);
      ctx.globalAlpha = 0.5 + rng() * 0.4;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  if (style === 'grid') {
    // Full-bleed modular grid: one motif per tile, alternating solid and
    // outlined cells. The gaps stay dark so the structure reads at any size.
    const cols = Math.round(7 + density * 4);
    const rows = Math.max(3, Math.round((cols * height) / width));
    const gap = Math.max(2, unit * 0.012);
    const cellW = width / cols;
    const cellH = height / rows;
    const cell = Math.min(cellW, cellH);
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, width, height);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = col * cellW + gap / 2;
        const y = row * cellH + gap / 2;
        const w = cellW - gap;
        const h = cellH - gap;
        const variant = Math.floor(rng() * 6);
        const tone = colors[1 + Math.floor(rng() * 4)];
        if (variant === 0) {
          ctx.fillStyle = tone;
          ctx.beginPath();
          ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) * 0.42, 0, Math.PI * 2);
          ctx.fill();
        } else if (variant === 1) {
          ctx.fillStyle = tone;
          ctx.fillRect(x, y + h * 0.28, w, h * 0.44);
        } else if (variant === 2) {
          ctx.fillStyle = tone;
          ctx.beginPath();
          ctx.moveTo(x, y + h);
          ctx.lineTo(x + w, y + h);
          ctx.lineTo(x + w / 2, y);
          ctx.closePath();
          ctx.fill();
        } else if (variant === 3) {
          ctx.fillStyle = colors[4];
          ctx.beginPath();
          ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) * 0.34, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = colors[0];
          ctx.beginPath();
          ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) * 0.16, 0, Math.PI * 2);
          ctx.fill();
        } else if (variant === 4) {
          ctx.fillStyle = tone;
          ctx.fillRect(x, y, w, h);
          ctx.fillStyle = colors[0];
          ctx.fillRect(x + w * 0.15, y + h * 0.18, w * 0.7, Math.max(2, h * 0.1));
          ctx.fillRect(x + w * 0.15, y + h * 0.4, w * 0.44, Math.max(2, h * 0.1));
        } else {
          ctx.strokeStyle = withAlpha(tone, 0.95);
          ctx.lineWidth = Math.max(2, cell * 0.055);
          ctx.strokeRect(x + w * 0.14, y + h * 0.14, w * 0.72, h * 0.72);
        }
      }
    }
  }


  if (style === 'dune') {
    const noise = createNoise2D(options.seed + 31);
    // Draw from the horizon down. Each band only covers the strip below the
    // previous crest, so the layered dunes stay visible instead of the last
    // band painting the whole canvas one flat colour.
    const bands = 9;
    for (let band = 0; band < bands; band++) {
      const base = height * (0.25 + band * 0.085);
      ctx.beginPath();
      ctx.moveTo(0, base);
      for (let step = 0; step <= 48; step++) {
        const x = (step / 48) * width;
        const y = base + (fbm(noise, x / (width * 0.28), band * 0.7, 3) - 0.5) * height * 0.13;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(width, height);
      ctx.lineTo(0, height);
      ctx.closePath();
      ctx.fillStyle = colors[(band + 1) % colors.length];
      ctx.globalAlpha = 0.96;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    const sun = ctx.createRadialGradient(width * 0.72, height * 0.3, 0, width * 0.72, height * 0.3, unit * 0.18);
    sun.addColorStop(0, withAlpha(colors[2], 0.55));
    sun.addColorStop(1, withAlpha(colors[2], 0));
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, width, height);
  }

  if (style === 'tide') {
    const cx = width * range(rng, 0.28, 0.72);
    const cy = height * range(rng, 0.3, 0.7);
    const rings = int(rng, 9, 34);
    const radiusStart = unit * range(rng, 0.015, 0.07);
    const radiusStep = Math.min(unit * range(rng, 0.014, 0.038), (unit * 0.78) / rings);
    const squash = range(rng, 0.34, 0.8);
    const twist = range(rng, 0.06, 0.6);
    const twistAmp = range(rng, 0.05, 0.42);
    const emphasis = int(rng, 3, 8);
    for (let ring = 0; ring < rings; ring++) {
      const radius = radiusStart + ring * radiusStep;
      ctx.beginPath();
      ctx.ellipse(cx, cy, radius, radius * squash, Math.sin(ring * twist) * twistAmp, 0, Math.PI * 2);
      ctx.strokeStyle = ring % emphasis === 0
        ? withAlpha(colors[1], 0.95)
        : withAlpha(colors[0], Math.max(0.45, 0.88 - ring * 0.014));
      ctx.lineWidth = Math.max(1.5, unit * (0.0032 + (ring % 4) * 0.0014));
      ctx.stroke();
    }
  }

  if (style === 'ember') {
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, width, height);
    const glowX = width * range(rng, 0.32, 0.72);
    const glowY = height * range(rng, 0.4, 0.78);
    const glow = ctx.createRadialGradient(glowX, glowY, 0, glowX, glowY, unit * range(rng, 0.3, 0.72));
    glow.addColorStop(0, withAlpha(colors[2], 0.42));
    glow.addColorStop(0.55, withAlpha(colors[3], 0.16));
    glow.addColorStop(1, withAlpha(colors[0], 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    // A rising column of sparks, weighted towards the warm centre.
    const count = Math.round(90 + density * 260) + int(rng, 0, 160);
    const columnX = glowX / width;
    const spread = range(rng, 0.28, 0.9);
    const rise = range(rng, 0.02, 0.28);
    for (let index = 0; index < count; index++) {
      const x = width * (columnX + (rng() - 0.5) * (spread * (0.5 + rng() * 0.8)));
      const y = height * (rise + rng() * (0.9 - rise));
      const size = unit * (0.0015 + rng() * rng() * 0.012);
      ctx.globalAlpha = 0.35 + rng() * 0.6;
      ctx.fillStyle = colors[2 + (Math.floor(rng() * 3) % 3)];
      ctx.beginPath();
      ctx.arc(x, y, size, 0, Math.PI * 2);
      ctx.fill();
      if (rng() > 0.82) {
        ctx.strokeStyle = withAlpha(colors[4], 0.32);
        ctx.lineWidth = Math.max(1, unit * 0.0012);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (rng() - 0.5) * unit * 0.03, y - unit * (0.02 + rng() * 0.05));
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  if (style === 'aurora') {
    const curtains = int(rng, 7, 22);
    const sway = range(rng, 0.25, 1.4);
    const lean = range(rng, 0.07, 0.2) * (rng() > 0.5 ? 1 : -1);
    const toneStep = int(rng, 1, 3);
    const shift = range(rng, -0.25, 0.25);
    const hem = range(rng, 0.24, 0.52);
    for (let curtain = 0; curtain < curtains; curtain++) {
      const x = width * ((curtain + shift) / curtains);
      const wobble = Math.sin(curtain * sway + lean) * unit * 0.06;
      const tone = (curtain * toneStep) % 4;
      ctx.beginPath();
      ctx.moveTo(x + wobble, 0);
      ctx.bezierCurveTo(x - unit * lean, height * 0.32, x + unit * lean * 1.2, height * 0.62, x + wobble * 0.4, height);
      ctx.lineTo(x + unit * hem * 0.62, height);
      ctx.bezierCurveTo(x + unit * hem, height * 0.6, x - unit * lean * 0.2, height * 0.3, x + unit * lean * 1.2, 0);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[tone === 0 ? 1 : tone === 1 ? 2 : 3], tone === 0 ? 0.52 : 0.34);
      ctx.fill();
      ctx.strokeStyle = withAlpha(colors[0], 0.26);
      ctx.lineWidth = Math.max(1, unit * 0.0016);
      ctx.stroke();
    }
  }

  if (style === 'bloom') {
    ctx.save();
    ctx.translate(width * range(rng, 0.34, 0.66), height * range(rng, 0.34, 0.66));
    const layers = int(rng, 3, 11);
    const petalBase = int(rng, 4, 13);
    const petalStep = int(rng, 0, 4);
    const reachStart = range(rng, 0.04, 0.16);
    const reachStep = Math.min(range(rng, 0.03, 0.09), 0.5 / Math.max(1, layers));
    const twist = range(rng, 0.02, 0.5) * (rng() > 0.5 ? 1 : -1);
    const thin = range(rng, 0.008, 0.05);
    const round = range(rng, 0.3, 0.75);
    const toneShift = int(rng, 0, 4);
    for (let layer = 0; layer < layers; layer++) {
      const petals = petalBase + layer * petalStep;
      const reach = unit * (reachStart + layer * reachStep);
      for (let petal = 0; petal < petals; petal++) {
        const angle = (petal / petals) * Math.PI * 2 + layer * twist;
        ctx.save();
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.ellipse(reach * 0.7, 0, reach * 0.55, unit * (thin + layer * 0.004), 0, 0, Math.PI * 2);
        ctx.fillStyle = withAlpha(colors[(layer + petal + toneShift) % colors.length], round);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  if (style === 'prism') {
    const points = int(rng, 5, 19);
    const cx = width * range(rng, 0.26, 0.74);
    const cy = height * range(rng, 0.26, 0.74);
    const turn = range(rng, 0, Math.PI * 2);
    const near = unit * range(rng, 0.1, 0.55);
    const far = unit * range(rng, 0.85, 1.4);
    const alternate = rng() > 0.45;
    const toneBase = int(rng, 0, colors.length - 1);
    for (let index = 0; index < points; index++) {
      const a = turn + (index / points) * Math.PI * 2;
      const b = turn + ((index + 1) / points) * Math.PI * 2;
      const first = alternate && index % 2 ? near : far;
      const next = alternate && (index + 1) % 2 ? near : far;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * first, cy + Math.sin(a) * first);
      ctx.lineTo(cx + Math.cos(b) * next, cy + Math.sin(b) * next);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[(index + toneBase) % colors.length], 0.3);
      ctx.fill();
    }
  }

  if (style === 'veil') {
    // Overlapping sheets of gauze: broad translucent panels with a crisp
    // folded edge, so the layers stay legible on light palettes and in print.
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, width, height);
    const sheets = int(rng, 6, 19);
    const spread = range(rng, 0.95, 1.55) / sheets;
    const wide = range(rng, 0.16, 0.42);
    const foldStep = range(rng, 0.018, 0.07) * (rng() > 0.5 ? 1 : -1);
    const toneStep = int(rng, 1, 3);
    for (let sheet = 0; sheet < sheets; sheet++) {
      const x = width * (-0.1 + sheet * spread);
      const lean = (sheet - sheets / 2) * unit * foldStep;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(x + lean, -height * 0.08);
      ctx.lineTo(x + unit * wide + lean * 0.7, -height * 0.08);
      ctx.lineTo(x + unit * wide - lean * 0.6, height * 1.08);
      ctx.lineTo(x - lean, height * 1.08);
      ctx.closePath();
      const tone = (sheet * toneStep) % 4;
      ctx.fillStyle = withAlpha(colors[tone === 0 ? 3 : tone === 1 ? 2 : 1], sheet % 3 === 0 ? 0.5 : 0.28);
      ctx.fill();
      ctx.strokeStyle = withAlpha(colors[4], sheet % 2 === 0 ? 0.28 : 0.14);
      ctx.lineWidth = Math.max(1, unit * 0.0022);
      ctx.stroke();
      ctx.restore();
    }
    const sheen = ctx.createLinearGradient(0, rng() > 0.5 ? height : 0, width, 0);
    sheen.addColorStop(0, withAlpha(colors[4], 0));
    sheen.addColorStop(0.5, withAlpha(colors[4], 0.28));
    sheen.addColorStop(1, withAlpha(colors[1], 0.12));
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, width, height);
  }

  if (style === 'circuit') {
    const cols = 22;
    const rows = Math.round((cols * height) / width);
    const cellW = width / cols;
    const cellH = height / rows;
    ctx.lineWidth = Math.max(1.5, unit * 0.0032);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let trace = 0; trace < 84; trace++) {
      let x = Math.floor(rng() * cols);
      let y = Math.floor(rng() * rows);
      const startX = (x + 0.5) * cellW;
      const startY = (y + 0.5) * cellH;
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      for (let step = 0; step < 9; step++) {
        if (rng() > 0.5) x = Math.max(0, Math.min(cols - 1, x + (rng() > 0.5 ? 1 : -1)));
        else y = Math.max(0, Math.min(rows - 1, y + (rng() > 0.5 ? 1 : -1)));
        ctx.lineTo((x + 0.5) * cellW, (y + 0.5) * cellH);
      }
      ctx.strokeStyle = withAlpha(colors[trace % 4 === 0 ? 2 : trace % 4 === 1 ? 1 : 0], trace % 5 === 0 ? 0.95 : 0.78);
      ctx.stroke();
      // Solder pads at both ends make the traces read as a circuit, not a sketch.
      for (const pad of [{ x: startX, y: startY }, { x: (x + 0.5) * cellW, y: (y + 0.5) * cellH }]) {
        ctx.beginPath();
        ctx.arc(pad.x, pad.y, unit * 0.008, 0, Math.PI * 2);
        ctx.fillStyle = withAlpha(colors[0], 0.9);
        ctx.fill();
      }
    }
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
  }

  if (style === 'meander') {
    // A repeating key pattern that fills the whole frame, drawn alternately
    // with dark and mid tones so adjacent rows separate cleanly.
    const rows = Math.round(4 + density * 6) + int(rng, 0, 6);
    const step = height / rows;
    const cols = Math.max(3, Math.round((rows * width) / height));
    const key = pick(rng, [
      [0.04, 0.2, 0.78, 0.46],
      [0.06, 0.34, 0.62, 0.9],
      [0.02, 0.28, 0.54, 0.8],
      [0.08, 0.5, 0.24, 0.72],
    ]);
    const high = range(rng, 0.16, 0.34);
    const low = range(rng, 0.64, 0.86);
    const mid = range(rng, high + 0.1, low - 0.06);
    const skip = int(rng, 2, 5);
    const slide = range(rng, -0.5, 0.5);
    const weight = Math.max(2, step * range(rng, 0.11, 0.22));
    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';
    for (let row = 0; row < rows; row++) {
      const y = row * step;
      ctx.strokeStyle = withAlpha(row % skip === 0 ? colors[1] : colors[0], row % skip === 0 ? 0.8 : 0.92);
      ctx.lineWidth = weight;
      ctx.beginPath();
      for (let col = -1; col <= cols; col++) {
        const w = width / cols;
        const x = (col / cols) * width + w * slide;
        ctx.moveTo(x + w * key[0], y + step * low);
        ctx.lineTo(x + w * key[1], y + step * low);
        ctx.lineTo(x + w * key[1], y + step * high);
        ctx.lineTo(x + w * key[2], y + step * high);
        ctx.lineTo(x + w * key[2], y + step * mid);
        ctx.lineTo(x + w * key[3], y + step * mid);
      }
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
  }

  if (style === 'scale') {
    const cols = Math.max(3, Math.round(5 + density * 9) + int(rng, 0, 7));
    const size = width / cols;
    const pitch = size * range(rng, 0.34, 0.72);
    const rows = Math.ceil(height / pitch) + 1;
    const rowStep = int(rng, 1, 3);
    const shift = size * range(rng, 0, 1);
    const bulge = range(rng, 0.44, 0.68);
    const tilt = range(rng, -0.25, 0.25);
    const toneStep = int(rng, 1, 3);
    for (let row = 0; row < rows; row++) {
      for (let col = -1; col <= Math.ceil(width / size) + 1; col++) {
        const x = col * size + (row % rowStep === 0 ? shift : 0);
        const y = row * pitch;
        ctx.beginPath();
        ctx.arc(x, y, size * bulge, tilt, Math.PI + tilt);
        ctx.fillStyle = colors[(row * toneStep + col + colors.length) % colors.length];
        ctx.globalAlpha = 0.65;
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  if (style === 'facet') {
    const cols = Math.round(6 + density * 8);
    const rows = Math.round((cols * height) / width);
    const cw = width / cols;
    const ch = height / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = col * cw;
        const y = row * ch;
        ctx.fillStyle = colors[Math.floor(rng() * colors.length)];
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + cw, y + (rng() > 0.5 ? 0 : ch));
        ctx.lineTo(x + cw * 0.5, y + ch);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = withAlpha(colors[Math.floor(rng() * colors.length)], 0.5);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + cw, y);
        ctx.lineTo(x + cw * 0.5, y + ch);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  if (style === 'orbit') {
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, width, height);
    const cx = width * range(rng, 0.3, 0.7);
    const cy = height * range(rng, 0.28, 0.72);
    const rings = int(rng, 7, 24);
    const radiusStart = unit * range(rng, 0.02, 0.09);
    const radiusStep = Math.min(unit * range(rng, 0.02, 0.06), (unit * 0.62) / rings);
    const angleStep = range(rng, 0.18, 1.4);
    const squash = range(rng, 0.5, 1);
    const tilt = range(rng, 0, Math.PI);
    const bead = unit * range(rng, 0.008, 0.03);
    const emphasise = int(rng, 2, 6);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tilt);
    for (let ring = 0; ring < rings; ring++) {
      const radius = radiusStart + ring * radiusStep;
      ctx.beginPath();
      ctx.ellipse(0, 0, radius, radius * squash, 0, 0, Math.PI * 2);
      const strong = ring % emphasise === 0;
      ctx.strokeStyle = withAlpha(strong ? colors[3] : colors[1], strong ? 0.92 : 0.62);
      ctx.lineWidth = Math.max(1.5, unit * (strong ? 0.0038 : 0.0022));
      ctx.stroke();
      const angle = ring * angleStep;
      const px = Math.cos(angle) * radius;
      const py = Math.sin(angle) * radius * squash;
      ctx.beginPath();
      ctx.arc(px, py, bead, 0, Math.PI * 2);
      ctx.fillStyle = colors[3];
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(px, py);
      ctx.strokeStyle = withAlpha(colors[2], 0.22);
      ctx.lineWidth = Math.max(1, unit * 0.0012);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, unit * range(rng, 0.02, 0.07), 0, Math.PI * 2);
    ctx.fillStyle = colors[4];
    ctx.fill();
    ctx.restore();
  }

  if (style === 'weave') {
    const strips = Math.max(4, Math.round(5 + density * 9) + int(rng, 0, 10));
    const w = width / strips;
    const h = height / strips;
    const weft = range(rng, 0.4, 0.86);
    const warp = range(rng, 0.4, 0.86);
    const lean = w * range(rng, -0.4, 0.4);
    for (let index = 0; index < strips; index++) {
      ctx.fillStyle = withAlpha(index % 3 === 0 ? colors[1] : colors[2], index % 2 ? 0.72 : 0.42);
      ctx.fillRect(index * w + lean, 0, w * weft, height);
      ctx.fillStyle = withAlpha(index % 4 === 0 ? colors[0] : colors[1], index % 2 ? 0.42 : 0.72);
      ctx.fillRect(0, index * h, width * 1.2, h * warp);
    }
  }

  if (style === 'terrazzo') {
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, width, height);
    const count = Math.round(95 + density * 190);
    for (let index = 0; index < count; index++) {
      const x = rng() * width;
      const y = rng() * height;
      const r = unit * (0.005 + rng() * 0.026);
      const tone = colors[Math.floor(rng() * 4)];
      ctx.fillStyle = tone;
      ctx.beginPath();
      for (let corner = 0; corner < 5; corner++) {
        const angle = (corner / 5) * Math.PI * 2;
        const radius = r * (0.6 + rng() * 0.7);
        const px = x + Math.cos(angle) * radius;
        const py = y + Math.sin(angle) * radius;
        if (corner === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = withAlpha(colors[0], 0.24);
      ctx.lineWidth = Math.max(0.8, unit * 0.0009);
      ctx.stroke();
    }
  }

  if (style === 'sonar') {
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, width, height);
    const cx = width * range(rng, 0.04, 0.96);
    const cy = height * range(rng, 0.04, 0.96);
    const wedges = int(rng, 8, 40);
    const spread = range(rng, 0.02, 0.11);
    const thick = spread * range(rng, 0.35, 0.9);
    const fan = range(rng, -Math.PI, Math.PI);
    const toneStep = int(rng, 1, 3);
    const reach = Math.max(width, height) * range(rng, 0.9, 1.6);
    for (let wedge = 0; wedge < wedges; wedge++) {
      const a = fan + wedge * spread;
      const b = a + thick;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, reach, a, b);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[1 + ((wedge * toneStep) % 3)], 0.28 + (wedge / wedges) * 0.5);
      ctx.fill();
    }
    const rings = int(rng, 3, 12);
    const ringStep = range(rng, 0.07, 0.2);
    for (let ring = 1; ring <= rings; ring++) {
      ctx.beginPath();
      ctx.arc(cx, cy, unit * ring * ringStep, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(colors[4], 0.42);
      ctx.lineWidth = Math.max(1, unit * 0.0014);
      ctx.stroke();
    }
  }

  if (style === 'column') {
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, width, height);
    const count = Math.max(3, Math.round(5 + density * 8) + int(rng, 0, 9));
    const toneStep = int(rng, 1, 4);
    const edge = range(rng, 0.02, 0.2);
    const body = range(rng, 0.45, 0.82);
    const hairline = range(rng, 0.04, 0.2);
    for (let index = 0; index < count; index++) {
      const x = (index / count) * width;
      const w = width / count;
      const tone = colors[index % toneStep === 0 ? 3 : index % toneStep === 1 ? 2 : 1];
      ctx.fillStyle = withAlpha(tone, 0.95);
      ctx.fillRect(x + w * edge, 0, w * body, height);
      ctx.fillStyle = withAlpha(colors[4], 0.28);
      ctx.fillRect(x + w * (edge + hairline), 0, w * hairline, height);
      ctx.fillStyle = withAlpha(colors[0], 0.35);
      ctx.fillRect(x + w * (1 - edge - hairline * 0.4), 0, w * hairline * 0.4, height);
    }
  }

  if (style === 'mosaic') {
    const cols = Math.round(7 + density * 8);
    const rows = Math.round((cols * height) / width);
    const cw = width / cols;
    const ch = height / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const gap = Math.min(cw, ch) * 0.08;
        ctx.fillStyle = colors[Math.floor(rng() * colors.length)];
        ctx.fillRect(col * cw + gap, row * ch + gap, cw - gap * 2, ch - gap * 2);
      }
    }
  }

  if (style === 'shard') {
    for (let index = 0; index < 34; index++) {
      const x = rng() * width;
      const y = rng() * height;
      const w = unit * (0.08 + rng() * 0.28);
      const h = unit * (0.04 + rng() * 0.2);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + w, y + h * 0.2);
      ctx.lineTo(x + w * 0.55, y + h);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[index % colors.length], 0.82);
      ctx.fill();
    }
  }

  if (style === 'ripple') {
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, width, height);
    const lines = Math.round(14 + density * 34) + int(rng, 0, 26);
    const cycles = range(rng, 1, 6);
    const phaseStep = range(rng, 0.15, 1.6);
    const amp = unit * range(rng, 0.006, 0.05);
    const gather = range(rng, 0.55, 1.1);
    const emphasise = int(rng, 3, 9);
    const offset = range(rng, 0, Math.PI * 2);
    for (let line = 0; line < lines; line++) {
      const base = (line / lines) * height;
      ctx.beginPath();
      for (let step = 0; step <= 80; step++) {
        const x = (step / 80) * width;
        const y =
          base +
          Math.sin((step / 80) * Math.PI * 2 * cycles + offset + line * phaseStep) *
            amp *
            Math.sin((line / lines) * Math.PI * gather);
        if (step === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const strong = line % emphasise === 0;
      ctx.strokeStyle = withAlpha(strong ? colors[3] : line % 3 === 0 ? colors[2] : colors[1], strong ? 0.95 : 0.72);
      ctx.lineWidth = Math.max(1.4, unit * (strong ? 0.0032 : 0.0018));
      ctx.stroke();
    }
  }

  if (style === 'fan') {
    const pivotY = range(rng, 0.62, 1.16);
    const pivotX = range(rng, 0.16, 0.84);
    const arc = range(rng, Math.PI * 0.55, Math.PI);
    const turn = range(rng, 0, Math.PI * 2);
    ctx.save();
    ctx.translate(width * pivotX, height * pivotY);
    const rays = int(rng, 9, 61);
    const reachBase = range(rng, 0.55, 0.95);
    const reachStep = range(rng, 0.02, 0.14);
    const wedgeEvery = int(rng, 1, 4);
    const spread = arc / rays / range(rng, 1.6, 5);
    for (let ray = 0; ray < rays; ray++) {
      const angle = turn - Math.PI + ((ray + 0.5) / rays) * arc;
      const reach = unit * (reachBase + (ray % 4) * reachStep);
      if (ray % wedgeEvery === 0) {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, reach, angle - spread, angle + spread);
        ctx.closePath();
        ctx.fillStyle = withAlpha(colors[ray % 3 === 0 ? 1 : 2], 0.5);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(angle) * reach, Math.sin(angle) * reach);
      ctx.strokeStyle = withAlpha(colors[0], 0.85);
      ctx.lineWidth = Math.max(2, unit * (ray % 3 === 0 ? 0.004 : 0.0026));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, unit * range(rng, 0.02, 0.09), 0, Math.PI * 2);
    ctx.fillStyle = colors[3];
    ctx.fill();
    ctx.restore();
  }

  if (style === 'pulse') {
    const cx = width * range(rng, 0.26, 0.74);
    const cy = height * range(rng, 0.26, 0.7);
    const rings = int(rng, 7, 30);
    const radiusStart = unit * range(rng, 0.012, 0.06);
    const radiusStep = Math.min(unit * range(rng, 0.02, 0.06), (unit * 0.8) / rings);
    const emphasis = int(rng, 2, 7);
    const weight = range(rng, 0.0022, 0.0075);
    const taper = range(rng, 0.00004, 0.0003);
    for (let ring = 0; ring < rings; ring++) {
      const radius = radiusStart + ring * radiusStep;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(ring % emphasis === 0 ? colors[1] : colors[0], Math.max(0.38, 0.95 - ring * 0.025));
      ctx.lineWidth = Math.max(1.5, unit * (weight - ring * taper));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, radiusStart * range(rng, 0.5, 1.4), 0, Math.PI * 2);
    ctx.fillStyle = colors[2];
    ctx.fill();
  }

  if (style === 'notch') {
    const rows = int(rng, 4, 17);
    const step = height / rows;
    const cols = int(rng, 3, 18);
    const dip = range(rng, 0.16, 0.6);
    const skirt = range(rng, 0.3, 0.85);
    const slide = range(rng, 0, 1);
    const toneStep = int(rng, 1, 3);
    for (let row = 0; row <= rows; row++) {
      ctx.beginPath();
      ctx.moveTo(-step, row * step);
      for (let col = -1; col <= cols; col++) {
        const x = (col / cols) * width;
        const w = width / cols;
        ctx.lineTo(x + w * (0.35 + slide * 0.3), row * step + step * dip);
        ctx.lineTo(x + w, row * step);
      }
      ctx.lineTo(width + step, row * step + step * skirt);
      ctx.lineTo(-step, row * step + step * skirt);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[(row * toneStep) % colors.length], 0.45);
      ctx.fill();
    }
  }

  if (style === 'quarry') {
    const cols = 5;
    const rows = Math.round((cols * height) / width) + 1;
    const cw = width / cols;
    const ch = height / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const jitter = cw * 0.08;
        ctx.beginPath();
        ctx.moveTo(col * cw + rng() * jitter, row * ch + rng() * jitter);
        ctx.lineTo((col + 1) * cw - rng() * jitter, row * ch + rng() * jitter);
        ctx.lineTo((col + 1) * cw - rng() * jitter, (row + 1) * ch - rng() * jitter);
        ctx.lineTo(col * cw + rng() * jitter, (row + 1) * ch - rng() * jitter);
        ctx.closePath();
        ctx.fillStyle = colors[Math.floor(rng() * colors.length)];
        ctx.fill();
      }
    }
  }

  if (style === 'spool') {
    // A wound spool: overlapping arc segments build a dense coil, with a
    // darker rim every few turns to hold the structure together.
    const cx = width * range(rng, 0.3, 0.7);
    const cy = height * range(rng, 0.3, 0.7);
    const turns = int(rng, 26, 150);
    const pitch = range(rng, 0.12, 0.72);
    const radiusStart = unit * range(rng, 0.008, 0.05);
    const radiusStep = Math.min(unit * range(rng, 0.002, 0.009), (unit * 0.72) / turns);
    const sweep = range(rng, 0.28, 2.4);
    const rimEvery = int(rng, 3, 11);
    const winding = rng() > 0.5 ? 1 : -1;
    for (let turn = 0; turn < turns; turn++) {
      const angle = turn * pitch * winding;
      const radius = radiusStart + turn * radiusStep;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, angle, angle + sweep);
      const rim = turn % rimEvery === 0;
      ctx.strokeStyle = withAlpha(rim ? colors[0] : colors[turn % 3 === 0 ? 1 : 2], rim ? 0.95 : 0.7);
      ctx.lineWidth = Math.max(2, unit * (rim ? 0.007 : 0.005));
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, radiusStart * range(rng, 1, 2.2), 0, Math.PI * 2);
    ctx.fillStyle = colors[0];
    ctx.fill();
  }

  if (style === 'tapestry') {
    const cols = int(rng, 4, 19);
    const rows = Math.round((cols * height) / width) + 1;
    const cw = width / cols;
    const ch = height / rows;
    const tall = range(rng, 0.34, 0.78);
    const wide = range(rng, 0.3, 0.62);
    const rowTone = int(rng, 1, 4);
    const check = int(rng, 1, 4);
    const stitch = int(rng, 2, 7);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const cx = (col + 0.5) * cw;
        const cy = (row + 0.5) * ch;
        ctx.beginPath();
        ctx.moveTo(cx, cy - ch * tall);
        ctx.lineTo(cx + cw * wide, cy);
        ctx.lineTo(cx, cy + ch * tall);
        ctx.lineTo(cx - cw * wide, cy);
        ctx.closePath();
        ctx.fillStyle = withAlpha(colors[(row * rowTone + col) % colors.length], (row + col) % check ? 0.9 : 0.45);
        ctx.fill();
        if ((row + col) % stitch === 0) {
          ctx.strokeStyle = withAlpha(colors[0], 0.55);
          ctx.lineWidth = Math.max(1, unit * 0.0025);
          ctx.stroke();
        }
      }
    }
  }

  if (style === 'petal') {
    const cx = width * (0.36 + rng() * 0.28);
    const cy = height * (0.4 + rng() * 0.2);
    const count = Math.round(9 + density * 12);
    for (let index = 0; index < count; index++) {
      const angle = (index / count) * Math.PI * 2 + rng() * 0.08;
      const length = unit * (0.28 + rng() * 0.36);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.ellipse(length * 0.46, 0, length * 0.52, length * 0.16, 0, 0, Math.PI * 2);
      ctx.fillStyle = withAlpha(colors[(index + 1) % colors.length], 0.35 + (index % 3) * 0.14);
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, unit * 0.08, 0, Math.PI * 2);
    ctx.fillStyle = colors[3];
    ctx.fill();
  }

  if (style === 'orbitals') {
    // Concentric tilted orbits that run off the frame, so the pattern feels
    // deep rather than like a small diagram sitting in the middle.
    const cx = width * 0.5;
    const cy = height * 0.52;
    const count = Math.round(12 + density * 14);
    for (let index = 0; index < count; index++) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((index / count) * Math.PI + rng() * 0.1);
      ctx.beginPath();
      ctx.ellipse(0, 0, unit * (0.18 + (index / count) * 0.58), unit * (0.05 + (index / count) * 0.1), 0, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(index % 5 === 0 ? colors[0] : index % 3 === 0 ? colors[1] : colors[2], index % 5 === 0 ? 0.9 : 0.62);
      ctx.lineWidth = Math.max(1.4, unit * (0.0065 - (index / count) * 0.0035));
      ctx.stroke();
      if (index % 4 === 0) {
        const a = rng() * Math.PI * 2;
        const px = Math.cos(a) * unit * (0.18 + (index / count) * 0.58);
        const py = Math.sin(a) * unit * (0.05 + (index / count) * 0.1);
        ctx.beginPath();
        ctx.arc(px, py, unit * 0.015, 0, Math.PI * 2);
        ctx.fillStyle = colors[index % 2 ? 3 : 1];
        ctx.fill();
      }
      ctx.restore();
    }
  }

  if (style === 'grove') {
    // A layered tree line with grounded silhouettes and visible canopies.
    ctx.fillStyle = withAlpha(colors[1], 0.16);
    ctx.fillRect(0, height * 0.68, width, height * 0.32);
    const count = Math.round(6 + density * 7);
    for (let index = 0; index < count; index++) {
      const x = ((index + 0.5) / count) * width + (rng() - 0.5) * width * 0.04;
      const base = height * (0.94 - rng() * 0.1);
      const top = height * (0.2 + rng() * 0.22);
      const trunk = Math.max(3, unit * (0.008 + rng() * 0.006));
      ctx.strokeStyle = withAlpha(colors[0], 0.88);
      ctx.lineWidth = trunk;
      ctx.beginPath();
      ctx.moveTo(x, base);
      ctx.quadraticCurveTo(x + (rng() - 0.5) * unit * 0.12, (base + top) / 2, x + (rng() - 0.5) * unit * 0.04, top);
      ctx.stroke();
      const canopy = unit * (0.07 + rng() * 0.06);
      const depth = 4 + Math.floor(rng() * 3);
      for (let blob = 0; blob < depth; blob++) {
        const bx = x + (rng() - 0.5) * canopy * 1.4;
        const by = top + (rng() - 0.4) * canopy * 1.1;
        ctx.beginPath();
        ctx.arc(bx, by, canopy * (0.42 + rng() * 0.42), 0, Math.PI * 2);
        ctx.fillStyle = withAlpha(colors[1 + (blob % 3)], 0.5 + rng() * 0.28);
        ctx.fill();
      }
    }
    ctx.fillStyle = withAlpha(colors[0], 0.55);
    ctx.fillRect(0, height * 0.945, width, height * 0.055);
  }

  if (style === 'runnel') {
    const bands = Math.round(8 + density * 10);
    for (let band = 0; band < bands; band++) {
      const y0 = (band / bands) * height;
      const amp = unit * (0.03 + rng() * 0.08);
      ctx.beginPath();
      ctx.moveTo(0, y0);
      for (let x = 0; x <= width; x += Math.max(3, width / 120)) {
        ctx.lineTo(x, y0 + Math.sin((x / width) * Math.PI * (2 + (band % 4)) + band) * amp);
      }
      ctx.lineTo(width, y0 + unit * 0.08);
      ctx.lineTo(0, y0 + unit * 0.08);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[band % colors.length], 0.32);
      ctx.fill();
    }
  }

  if (style === 'glacier') {
    const cols = 6;
    const rows = Math.round((cols * height) / width) + 1;
    const cw = width / cols;
    const ch = height / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = col * cw;
        const y = row * ch;
        const split = 0.25 + rng() * 0.5;
        ctx.beginPath();
        ctx.moveTo(x + cw * split, y);
        ctx.lineTo(x + cw, y + ch * split);
        ctx.lineTo(x + cw * (split * 0.8), y + ch);
        ctx.lineTo(x, y + ch * (1 - split));
        ctx.closePath();
        ctx.fillStyle = withAlpha(colors[(row + col) % colors.length], 0.42 + rng() * 0.35);
        ctx.fill();
      }
    }
  }

  if (style === 'tempo') {
    const bands = Math.round(10 + density * 18);
    const angle = -0.36;
    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.rotate(angle);
    for (let band = 0; band < bands; band++) {
      const x = (band / bands) * width * 1.7 - width * 0.85;
      const w = (width / bands) * (0.25 + rng() * 0.9);
      ctx.fillStyle = withAlpha(colors[band % colors.length], 0.35 + rng() * 0.4);
      ctx.fillRect(x, -height, w, height * 2);
    }
    ctx.restore();
  }

  if (style === 'choir') {
    const arches = Math.round(6 + density * 7);
    for (let arch = 0; arch < arches; arch++) {
      const x = ((arch + 0.5) / arches) * width;
      const w = (width / arches) * (0.58 + rng() * 0.24);
      const h = height * (0.38 + rng() * 0.34);
      const base = height;
      ctx.beginPath();
      ctx.moveTo(x - w / 2, base);
      ctx.lineTo(x - w / 2, base - h + w / 2);
      ctx.arc(x, base - h + w / 2, w / 2, Math.PI, 0);
      ctx.lineTo(x + w / 2, base);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[(arch % 3) + 1], 0.62);
      ctx.fill();
      ctx.strokeStyle = withAlpha(colors[0], 0.62);
      ctx.lineWidth = Math.max(1.5, unit * 0.0026);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x, base - h + w / 2);
      ctx.lineTo(x, base);
      ctx.strokeStyle = withAlpha(colors[0], 0.22);
      ctx.lineWidth = Math.max(1, unit * 0.0016);
      ctx.stroke();
    }
    ctx.fillStyle = withAlpha(colors[0], 0.22);
    ctx.fillRect(0, height * 0.93, width, height * 0.07);
  }

  drawDesignAccent(ctx, width, height, recipe);

  if (style === 'solo') {
    const radius = unit * (0.21 + density * 0.16);
    const cx = width * (0.32 + rng() * 0.36);
    const cy = height * (0.34 + rng() * 0.3);
    const offset = radius * (0.34 + rng() * 0.18);
    const direction = rng() > 0.5 ? 1 : -1;

    // One quiet halo, one solid form, then a paper-coloured crescent that
    // keeps the silhouette open. Every shape is opaque or softly translucent,
    // so Solo exports cleanly on both light and dark palettes.
    ctx.fillStyle = withAlpha(colors[3], 0.24 + density * 0.16);
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.22, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = withAlpha(colors[1], 0.94);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = withAlpha(colors[2], 0.72);
    ctx.beginPath();
    ctx.arc(cx + radius * 0.22, cy + radius * 0.16, radius * 0.68, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = colors[4] ?? paper;
    ctx.beginPath();
    ctx.arc(cx + direction * offset, cy - offset * 0.7, radius * 0.78, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = withAlpha(colors[4] ?? paper, 0.72);
    ctx.beginPath();
    ctx.arc(cx + direction * radius * 1.65, cy + radius * 1.2, radius * 0.1, 0, Math.PI * 2);
    ctx.fill();
  }

  if (options.grain !== false) applyGrain(ctx, width, height, 0.34, options.seed || 1);
  ctx.restore();
  void clamp;
}
