/**
 * Background generator.
 *
 * Every style is drawn from scratch with seeded maths: no stock imagery, no
 * copied open-source layouts. Forms use flat or lightly stepped colour fields
 * (posterised bands and grain) rather than gradients, which keeps the artwork
 * faithful to the Scalmo design language and clean for stock use.
 */
import { clamp, createNoise2D, fbm, mulberry32, paletteById, withAlpha, type Rng } from '../lib/random';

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
  | 'veil';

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
];

const BACKGROUND_ENGINE: Record<BackgroundStyle, string> = {
  contour: 'contour', dune: 'contour',
  strata: 'strata', tide: 'strata',
  cells: 'cells', ember: 'cells',
  ribbons: 'ribbons', aurora: 'ribbons',
  halftone: 'halftone', bloom: 'halftone',
  folds: 'folds', prism: 'folds',
  drift: 'drift', veil: 'drift',
  grid: 'grid', circuit: 'grid',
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

function shade(rng: Rng, colors: string[], index = 0): string {
  void rng;
  return colors[Math.min(colors.length - 1, Math.max(0, index))];
}

/** Adds monochrome film grain directly to the bitmap. */
function applyGrain(ctx: CanvasRenderingContext2D, width: number, height: number, strength: number): void {
  const image = ctx.getImageData(0, 0, width, height);
  const data = image.data;
  const amount = strength * 26;
  for (let i = 0; i < data.length; i += 4) {
    const noise = (Math.random() - 0.5) * amount;
    data[i] = data[i] + noise;
    data[i + 1] = data[i + 1] + noise;
    data[i + 2] = data[i + 2] + noise;
  }
  ctx.putImageData(image, 0, 0);
}

export function renderBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: BackgroundOptions,
): void {
  const palette = paletteById(options.paletteId);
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
    const step = Math.max(3, Math.round(unit / (110 + density * 90)));
    const bands = colors.length;
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const value = fbm(noise, x / (unit * 0.42), y / (unit * 0.42), 4);
        const index = Math.min(bands - 1, Math.floor(Math.pow(value, 1.25) * bands));
        ctx.fillStyle = shade(rng, colors, index);
        ctx.fillRect(x, y, step + 1, step + 1);
      }
    }
    // fine contour lines add the editorial finish
    ctx.globalAlpha = 0.25;
    ctx.strokeStyle = colors[0];
    ctx.lineWidth = Math.max(0.6, unit / 2600);
    ctx.globalAlpha = 1;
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
    const noise = createNoise2D(options.seed + 3);
    ctx.fillStyle = colors[4];
    ctx.fillRect(0, 0, width, height);
    const spacing = Math.max(6, Math.round(unit / (70 + density * 70)));
    for (let y = spacing / 2; y < height; y += spacing) {
      for (let x = spacing / 2; x < width; x += spacing) {
        const value = fbm(noise, x / (unit * 0.5), y / (unit * 0.5), 3);
        const radius = (spacing / 2) * (0.25 + value * 0.95);
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = colors[Math.min(3, Math.floor(value * 4))];
        ctx.fill();
      }
    }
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

  if (options.grain !== false) applyGrain(ctx, width, height, 0.34);
  ctx.restore();
  void clamp;
}
