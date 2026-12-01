/**
 * Background generator.
 *
 * Every style is drawn from scratch with seeded maths: no stock imagery, no
 * copied open-source layouts. Forms use flat or lightly stepped colour fields
 * (posterised bands and grain) rather than gradients, which keeps the artwork
 * faithful to the Scalmo design language and clean for stock use.
 */
import { clamp, createNoise2D, fbm, mulberry32, paletteById, withAlpha, } from '../lib/random';
import { designRecipe } from '../lib/composition';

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
  | 'choir';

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
      { x: width * (0.34 + (options.seed % 17) / 100), y: height * 0.43, r: unit * 0.045 },
      { x: width * 0.72, y: height * 0.62, r: unit * 0.032 },
    ];
    centres.forEach((centre, centreIndex) => {
      const rings = 11 + Math.round(density * 8);
      // Soft elevation wash instead of filled bands: a radial gradient fades
      // to nothing, so no ring edge can ever read as a seam on export.
      const reach = centre.r + rings * unit * (0.031 + centreIndex * 0.005);
      const wash = ctx.createRadialGradient(centre.x, centre.y, 0, centre.x, centre.y, reach * 1.3);
      wash.addColorStop(0, withAlpha(colors[3], 0.055 + density * 0.025));
      wash.addColorStop(0.5, withAlpha(colors[3], 0.03));
      wash.addColorStop(1, withAlpha(colors[3], 0));
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, width, height);
      for (let ring = rings; ring >= 0; ring--) {
        const radius = centre.r + ring * unit * (0.031 + centreIndex * 0.005);
        // Sample densely, then join with quadratic curves through the midpoints
        // so large rings stay smooth instead of turning into visible polygons.
        const steps = 220;
        const points: { x: number; y: number }[] = [];
        for (let step = 0; step < steps; step++) {
          const angle = (step / steps) * Math.PI * 2;
          const warp = fbm(noise, Math.cos(angle) * 3.2 + centreIndex * 5.4, Math.sin(angle) * 3.2, 3) - 0.5;
          const r = radius * (1 + warp * (0.15 + density * 0.07));
          points.push({
            x: centre.x + Math.cos(angle) * r * 1.18,
            y: centre.y + Math.sin(angle) * r * 0.82,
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
        ctx.strokeStyle = ring % 7 === 0
          ? withAlpha(colors[2], 0.8)
          : withAlpha(colors[0], ring < 3 ? 0.82 : 0.5);
        ctx.lineWidth = Math.max(1.2, unit * (ring < 3 ? 0.0026 : 0.0017));
        ctx.stroke();
      }
    });
    // No edge vignette: a thin strip at the top and bottom looked like a
    // stray rule in the preview and on export. The rings finish cleanly.
    void rng;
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
    const spacing = Math.max(5, unit / (90 + density * 70));
    const angle = (options.seed % 17) * 0.12;
    for (let y = spacing / 2; y < height; y += spacing) {
      for (let x = spacing / 2; x < width; x += spacing) {
        const nx = (x / width - 0.5) * Math.cos(angle) + (y / height - 0.5) * Math.sin(angle);
        const ny = -(x / width - 0.5) * Math.sin(angle) + (y / height - 0.5) * Math.cos(angle);
        const wave = Math.sin(nx * 7.5 + Math.cos(ny * 5.2) * 1.7) * 0.5 + 0.5;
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
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, width, height);
    const cells = 5;
    const gap = unit * 0.012;
    const cell = (Math.min(width, height) - gap * (cells + 1)) / cells;
    const originX = (width - (cell * cells + gap * (cells - 1))) / 2;
    const originY = (height - (cell * cells + gap * (cells - 1))) / 2;
    for (let row = 0; row < cells; row++) {
      for (let col = 0; col < cells; col++) {
        const x = originX + col * (cell + gap);
        const y = originY + row * (cell + gap);
        const variant = Math.floor(rng() * 5);
        ctx.fillStyle = colors[1 + Math.floor(rng() * 3)];
        if (variant === 0) {
          ctx.beginPath();
          ctx.arc(x + cell / 2, y + cell / 2, cell * 0.42, 0, Math.PI * 2);
          ctx.fill();
        } else if (variant === 1) {
          ctx.fillRect(x, y + cell * 0.3, cell, cell * 0.4);
        } else if (variant === 2) {
          ctx.beginPath();
          ctx.moveTo(x, y + cell);
          ctx.lineTo(x + cell, y + cell);
          ctx.lineTo(x + cell / 2, y);
          ctx.closePath();
          ctx.fill();
        } else if (variant === 3) {
          ctx.beginPath();
          ctx.arc(x + cell / 2, y + cell / 2, cell * 0.3, 0, Math.PI * 2);
          ctx.fillStyle = colors[4];
          ctx.fill();
          ctx.beginPath();
          ctx.arc(x + cell / 2, y + cell / 2, cell * 0.14, 0, Math.PI * 2);
          ctx.fillStyle = colors[1];
          ctx.fill();
        } else {
          ctx.fillStyle = colors[3];
          ctx.fillRect(x, y, cell, cell);
          ctx.fillStyle = colors[0];
          ctx.fillRect(x + cell * 0.15, y + cell * 0.15, cell * 0.7, cell * 0.12);
          ctx.fillRect(x + cell * 0.15, y + cell * 0.4, cell * 0.45, cell * 0.12);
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
    const cx = width * 0.46;
    const cy = height * 0.54;
    for (let ring = 0; ring < 24; ring++) {
      const radius = unit * (0.04 + ring * 0.026);
      ctx.beginPath();
      ctx.ellipse(cx, cy, radius, radius * 0.55, Math.sin(ring * 0.3) * 0.25, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(colors[ring % colors.length], Math.max(0.3, 0.9 - ring * 0.02));
      ctx.lineWidth = Math.max(1.2, unit * (0.0024 + (ring % 4) * 0.0011));
      ctx.stroke();
    }
  }

  if (style === 'ember') {
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, width, height);
    const glow = ctx.createRadialGradient(width * 0.58, height * 0.64, 0, width * 0.58, height * 0.64, unit * 0.52);
    glow.addColorStop(0, withAlpha(colors[2], 0.42));
    glow.addColorStop(0.55, withAlpha(colors[3], 0.16));
    glow.addColorStop(1, withAlpha(colors[0], 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    // A rising column of sparks, weighted towards the warm centre.
    const count = Math.round(160 + density * 260);
    for (let index = 0; index < count; index++) {
      const x = width * (0.5 + (rng() - 0.5) * (0.45 + rng() * 0.5));
      const y = height * (0.1 + rng() * 0.85);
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
    for (let curtain = 0; curtain < 12; curtain++) {
      const x = width * (curtain / 12);
      const wobble = Math.sin(curtain * 0.8) * unit * 0.06;
      ctx.beginPath();
      ctx.moveTo(x + wobble, 0);
      ctx.bezierCurveTo(x - unit * 0.12, height * 0.32, x + unit * 0.14, height * 0.62, x + wobble * 0.4, height);
      ctx.lineTo(x + unit * 0.15, height);
      ctx.bezierCurveTo(x + unit * 0.3, height * 0.6, x - unit * 0.02, height * 0.3, x + unit * 0.12, 0);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[curtain % colors.length], 0.24);
      ctx.fill();
    }
  }

  if (style === 'bloom') {
    ctx.save();
    ctx.translate(width / 2, height / 2);
    for (let layer = 0; layer < 7; layer++) {
      const petals = 7 + layer * 2;
      const reach = unit * (0.1 + layer * 0.055);
      for (let petal = 0; petal < petals; petal++) {
        const angle = (petal / petals) * Math.PI * 2 + layer * 0.16;
        ctx.save();
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.ellipse(reach * 0.7, 0, reach * 0.55, unit * (0.018 + layer * 0.004), 0, 0, Math.PI * 2);
        ctx.fillStyle = withAlpha(colors[(layer + petal) % colors.length], 0.42);
        ctx.fill();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  if (style === 'prism') {
    const points = 12;
    for (let index = 0; index < points; index++) {
      const a = (index / points) * Math.PI * 2;
      const b = ((index + 1) / points) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(width / 2, height / 2);
      ctx.lineTo(width / 2 + Math.cos(a) * unit, height / 2 + Math.sin(a) * unit);
      ctx.lineTo(width / 2 + Math.cos(b) * unit, height / 2 + Math.sin(b) * unit);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[index % colors.length], 0.3);
      ctx.fill();
    }
  }

  if (style === 'veil') {
    for (let sheet = 0; sheet < 9; sheet++) {
      ctx.save();
      ctx.translate(width * (0.1 + sheet * 0.1), height * 0.5);
      ctx.rotate((sheet - 4) * 0.08);
      ctx.fillStyle = withAlpha(colors[sheet % colors.length], 0.18);
      ctx.fillRect(-unit * 0.3, -height * 0.7, unit * 0.6, height * 1.4);
      ctx.restore();
    }
  }

  if (style === 'circuit') {
    const cols = 18;
    const rows = Math.round((cols * height) / width);
    const cellW = width / cols;
    const cellH = height / rows;
    ctx.lineWidth = Math.max(1.2, unit * 0.0026);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let trace = 0; trace < 54; trace++) {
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
      ctx.strokeStyle = withAlpha(colors[1 + (trace % 3)], 0.62);
      ctx.stroke();
      // Solder pads at both ends make the traces read as a circuit, not a sketch.
      for (const pad of [{ x: startX, y: startY }, { x: (x + 0.5) * cellW, y: (y + 0.5) * cellH }]) {
        ctx.beginPath();
        ctx.arc(pad.x, pad.y, unit * 0.0065, 0, Math.PI * 2);
        ctx.fillStyle = withAlpha(colors[0], 0.72);
        ctx.fill();
      }
    }
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
  }

  if (style === 'meander') {
    const rows = 8;
    const step = height / rows;
    for (let row = 0; row < rows; row++) {
      const y = row * step;
      ctx.strokeStyle = colors[(row + 1) % colors.length];
      ctx.lineWidth = Math.max(1, step * 0.16);
      ctx.beginPath();
      for (let col = 0; col < 7; col++) {
        const x = (col / 7) * width;
        const w = width / 7;
        ctx.moveTo(x, y + step * 0.7);
        ctx.lineTo(x + w * 0.18, y + step * 0.7);
        ctx.lineTo(x + w * 0.18, y + step * 0.2);
        ctx.lineTo(x + w * 0.7, y + step * 0.2);
        ctx.lineTo(x + w * 0.7, y + step * 0.5);
        ctx.lineTo(x + w * 0.42, y + step * 0.5);
      }
      ctx.stroke();
    }
  }

  if (style === 'scale') {
    const rows = Math.round(8 + density * 8);
    const size = width / Math.round(8 + density * 6);
    for (let row = 0; row < rows; row++) {
      for (let col = -1; col < Math.ceil(width / size) + 1; col++) {
        const x = col * size + (row % 2 ? size / 2 : 0);
        const y = row * size * 0.55;
        ctx.beginPath();
        ctx.arc(x, y, size * 0.62, 0, Math.PI);
        ctx.fillStyle = colors[(row + col + colors.length) % colors.length];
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
    const cx = width * 0.5;
    const cy = height * 0.5;
    for (let ring = 0; ring < 13; ring++) {
      const radius = unit * (0.05 + ring * 0.036);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(colors[ring % colors.length], 0.85);
      ctx.lineWidth = Math.max(1.2, unit * 0.0019);
      ctx.stroke();
      const angle = ring * 0.7;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, unit * 0.016, 0, Math.PI * 2);
      ctx.fillStyle = colors[(ring + 2) % colors.length];
      ctx.fill();
    }
  }

  if (style === 'weave') {
    const strips = Math.round(9 + density * 9);
    const w = width / strips;
    for (let index = 0; index < strips; index++) {
      ctx.fillStyle = withAlpha(colors[index % colors.length], index % 2 ? 0.55 : 0.28);
      ctx.fillRect(index * w, 0, w * 0.72, height);
      ctx.fillStyle = withAlpha(colors[(index + 2) % colors.length], index % 2 ? 0.28 : 0.55);
      ctx.fillRect(0, index * (height / strips), width, (height / strips) * 0.72);
    }
  }

  if (style === 'terrazzo') {
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, width, height);
    const count = Math.round(70 + density * 150);
    for (let index = 0; index < count; index++) {
      const x = rng() * width;
      const y = rng() * height;
      const r = unit * (0.004 + rng() * 0.022);
      ctx.fillStyle = colors[Math.floor(rng() * colors.length)];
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
    }
  }

  if (style === 'sonar') {
    ctx.fillStyle = colors[0];
    ctx.fillRect(0, 0, width, height);
    const cx = width * 0.2;
    const cy = height * 0.8;
    for (let wedge = 0; wedge < 18; wedge++) {
      const a = -Math.PI / 2 + wedge * 0.05;
      const b = a + 0.045;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, Math.max(width, height) * 1.2, a, b);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[1 + (wedge % 3)], 0.28 + (wedge / 18) * 0.5);
      ctx.fill();
    }
    for (let ring = 1; ring < 7; ring++) {
      ctx.beginPath();
      ctx.arc(cx, cy, unit * ring * 0.14, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(colors[4], 0.42);
      ctx.lineWidth = Math.max(1, unit * 0.0014);
      ctx.stroke();
    }
  }

  if (style === 'column') {
    const count = Math.round(10 + density * 10);
    for (let index = 0; index < count; index++) {
      const x = (index / count) * width;
      const w = width / count;
      ctx.fillStyle = withAlpha(colors[index % colors.length], 0.45);
      ctx.fillRect(x, 0, w * 0.86, height);
      ctx.fillStyle = withAlpha(colors[(index + 2) % colors.length], 0.3);
      ctx.fillRect(x + w * 0.2, 0, w * 0.18, height);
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
    const lines = Math.round(28 + density * 30);
    for (let line = 0; line < lines; line++) {
      const base = (line / lines) * height;
      ctx.beginPath();
      for (let step = 0; step <= 70; step++) {
        const x = (step / 70) * width;
        const y = base + Math.sin(step * 0.25 + line * 0.7) * unit * 0.015 * Math.sin((line / lines) * Math.PI);
        if (step === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = withAlpha(colors[line % colors.length], 0.8);
      ctx.lineWidth = Math.max(1.2, unit * 0.0016);
      ctx.stroke();
    }
  }

  if (style === 'fan') {
    ctx.save();
    ctx.translate(width / 2, height * 0.9);
    for (let ray = 0; ray < 31; ray++) {
      const angle = -Math.PI + (ray / 30) * Math.PI;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(angle) * unit, Math.sin(angle) * unit);
      ctx.strokeStyle = withAlpha(colors[ray % colors.length], 0.78);
      ctx.lineWidth = Math.max(1.4, unit * 0.0026);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (style === 'pulse') {
    const cx = width * 0.5;
    const cy = height * 0.45;
    for (let ring = 0; ring < 16; ring++) {
      const radius = unit * (0.03 + ring * 0.045);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(colors[ring % colors.length], Math.max(0.28, 0.9 - ring * 0.03));
      ctx.lineWidth = Math.max(1.4, unit * (0.005 - ring * 0.00018));
      ctx.stroke();
    }
  }

  if (style === 'notch') {
    const rows = 9;
    const step = height / rows;
    for (let row = 0; row < rows; row++) {
      ctx.beginPath();
      ctx.moveTo(0, row * step);
      for (let col = 0; col < 10; col++) {
        const x = (col / 10) * width;
        const w = width / 10;
        ctx.lineTo(x + w * 0.5, row * step + step * 0.35);
        ctx.lineTo(x + w, row * step);
      }
      ctx.lineTo(width, row * step + step * 0.7);
      ctx.lineTo(0, row * step + step * 0.7);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[row % colors.length], 0.45);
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
    const cx = width * 0.5;
    const cy = height * 0.5;
    for (let turn = 0; turn < 70; turn++) {
      const angle = turn * 0.36;
      const radius = unit * (0.02 + turn * 0.006);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, angle, angle + 0.9);
      ctx.strokeStyle = withAlpha(colors[turn % colors.length], 0.88);
      ctx.lineWidth = Math.max(1.3, unit * 0.004);
      ctx.stroke();
    }
  }


  if (style === 'tapestry') {
    const cols = 9;
    const rows = Math.round((cols * height) / width) + 1;
    const cw = width / cols;
    const ch = height / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const cx = (col + 0.5) * cw;
        const cy = (row + 0.5) * ch;
        ctx.beginPath();
        ctx.moveTo(cx, cy - ch * 0.62);
        ctx.lineTo(cx + cw * 0.52, cy);
        ctx.lineTo(cx, cy + ch * 0.62);
        ctx.lineTo(cx - cw * 0.52, cy);
        ctx.closePath();
        ctx.fillStyle = withAlpha(colors[(row * 3 + col) % colors.length], (row + col) % 2 ? 0.9 : 0.45);
        ctx.fill();
        if ((row + col) % 4 === 0) {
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
    const cx = width * 0.5;
    const cy = height * 0.5;
    const count = Math.round(10 + density * 16);
    for (let index = 0; index < count; index++) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((index / count) * Math.PI + rng() * 0.12);
      ctx.beginPath();
      ctx.ellipse(0, 0, unit * (0.14 + (index / count) * 0.42), unit * (0.04 + rng() * 0.08), 0, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(colors[index % colors.length], 0.5);
      ctx.lineWidth = Math.max(1, unit * (0.006 - (index / count) * 0.003));
      ctx.stroke();
      ctx.restore();
    }
  }

  if (style === 'grove') {
    const count = Math.round(7 + density * 9);
    for (let index = 0; index < count; index++) {
      const x = (index + 0.5) * (width / count) + (rng() - 0.5) * width * 0.03;
      const base = height * (0.98 - rng() * 0.13);
      const top = height * (0.14 + rng() * 0.24);
      ctx.strokeStyle = withAlpha(colors[index % colors.length], 0.55);
      ctx.lineWidth = Math.max(1.5, unit * (0.004 + rng() * 0.004));
      ctx.beginPath();
      ctx.moveTo(x, base);
      ctx.quadraticCurveTo(x + (rng() - 0.5) * unit * 0.1, (base + top) / 2, x, top);
      ctx.stroke();
      const leaves = 4 + Math.floor(rng() * 4);
      for (let leaf = 0; leaf < leaves; leaf++) {
        const at = top + ((base - top) * (0.15 + leaf / (leaves + 1)));
        ctx.beginPath();
        ctx.ellipse(x + (leaf % 2 ? 1 : -1) * unit * 0.026, at, unit * 0.03, unit * 0.012, (leaf % 2 ? 1 : -1) * 0.6, 0, Math.PI * 2);
        ctx.fillStyle = withAlpha(colors[(index + 2) % colors.length], 0.45);
        ctx.fill();
      }
    }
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
      const w = (width / arches) * (0.5 + rng() * 0.2);
      const h = height * (0.38 + rng() * 0.32);
      const base = height;
      ctx.beginPath();
      ctx.moveTo(x - w / 2, base);
      ctx.lineTo(x - w / 2, base - h + w / 2);
      ctx.arc(x, base - h + w / 2, w / 2, Math.PI, 0);
      ctx.lineTo(x + w / 2, base);
      ctx.closePath();
      ctx.fillStyle = withAlpha(colors[(arch + 2) % colors.length], 0.35);
      ctx.fill();
      ctx.strokeStyle = withAlpha(colors[0], 0.3);
      ctx.lineWidth = Math.max(1, unit * 0.002);
      ctx.stroke();
    }
  }

  if (options.grain !== false) applyGrain(ctx, width, height, 0.34, options.seed || 1);
  ctx.restore();
  void clamp;
}
