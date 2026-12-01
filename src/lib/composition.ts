/**
 * Per-generation composition.
 *
 * Every generator already receives a fresh 53 bit seed. This layer turns that
 * seed into a visible difference even when the chosen style is structural:
 * a restrained palette tint, one flat geometric device and one texture motif.
 * Nothing is random at paint time, so previews, rerenders and exports stay
 * deterministic.
 */
import { mulberry32, paletteNear, withAlpha, type Palette } from './random';

export type AccentLayout =
  | 'halo'
  | 'corner'
  | 'blocks'
  | 'orb'
  | 'wash'
  | 'arc'
  | 'spine'
  | 'diagonal'
  | 'field'
  | 'none';

export type AccentMotif = 'none' | 'dots' | 'rings' | 'strata' | 'ribbon' | 'grid';

export interface DesignRecipe {
  palette: Palette;
  layout: AccentLayout;
  motif: AccentMotif;
  /** 0..1 anchors, kept away from the outer 8% so the crop stays clean. */
  x: number;
  y: number;
  angle: number;
  flip: boolean;
  weight: number;
  dark: boolean;
}

/**
 * Soft, oversized colour fields plus a sparse guide motif. Earlier revisions
 * also drew a 1px ink line with every band and a hairline rectangle around the
 * frame; at preview scale those read as a defect cutting through the artwork.
 * Layout devices stay filled, while the optional motif uses only a few wide,
 * low-contrast guides that read as intentional composition.
 */
const LAYOUTS: AccentLayout[] = [
  'halo',
  'corner',
  'blocks',
  'orb',
  'wash',
  'arc',
  'spine',
  'diagonal',
  'field',
  'none',
];

const MOTIFS: AccentMotif[] = ['none', 'dots', 'rings', 'strata', 'ribbon', 'grid'];

export function designRecipe(seed: number, base: Palette, dark = false): DesignRecipe {
  const rng = mulberry32((seed || 1) + 0x5f3759df);
  return {
    palette: paletteNear(base, seed),
    layout: LAYOUTS[Math.floor(rng() * LAYOUTS.length) % LAYOUTS.length],
    motif: MOTIFS[Math.floor(rng() * MOTIFS.length) % MOTIFS.length],
    x: 0.16 + rng() * 0.58,
    y: 0.16 + rng() * 0.58,
    angle: (rng() - 0.5) * 0.9,
    flip: rng() > 0.5,
    weight: 0.5 + rng() * 0.5,
    dark,
  };
}

/**
 * Compact visual fingerprint used by the uniqueness ledger. Buckets are wide
 * enough that two recipes which read as "the same design" are caught, but
 * narrow enough that the space of distinct compositions stays very large.
 */
export function designSignature(recipe: DesignRecipe): string {
  const bucket = (value: number, steps: number) => Math.round(value * steps);
  return [
    recipe.layout,
    recipe.motif,
    bucket(recipe.x, 14),
    bucket(recipe.y, 14),
    bucket(recipe.angle, 10),
    recipe.flip ? 1 : 0,
    bucket(recipe.weight, 6),
  ].join('-');
}

function motifPass(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  recipe: DesignRecipe,
  soft: string,
  accent: string,
): void {
  if (recipe.motif === 'none') return;
  const unit = Math.min(width, height);
  const { x, y, weight, angle, flip } = recipe;
  const cx = width * x;
  const cy = height * y;
  ctx.save();

  if (recipe.motif === 'dots') {
    const cols = 7;
    const rows = 5;
    const gap = unit * 0.085;
    const radius = unit * (0.004 + weight * 0.005);
    const originX = Math.min(Math.max(cx - (cols * gap) / 2, unit * 0.05), width - cols * gap - unit * 0.05);
    const originY = Math.min(Math.max(cy - (rows * gap) / 2, unit * 0.05), height - rows * gap - unit * 0.05);
    ctx.fillStyle = withAlpha(soft, 0.11);
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        ctx.beginPath();
        ctx.arc(originX + col * gap, originY + row * gap, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (recipe.motif === 'rings') {
    const radius = unit * (0.16 + weight * 0.16);
    ctx.strokeStyle = withAlpha(accent, 0.09);
    ctx.lineWidth = Math.max(1, unit * 0.0012);
    for (let ring = 0; ring < 3; ring += 1) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius * (1 - ring * 0.23), 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (recipe.motif === 'strata') {
    const bands = 7;
    const bandHeight = height / (bands * 3.2);
    const start = Math.min(Math.max(cy - (bands * bandHeight) / 2, 0), height - bands * bandHeight);
    for (let band = 0; band < bands; band += 1) {
      ctx.fillStyle = withAlpha(band % 2 ? soft : accent, 0.055);
      ctx.fillRect(0, start + band * bandHeight, width, bandHeight);
    }
  } else if (recipe.motif === 'ribbon') {
    const band = unit * (0.1 + weight * 0.12);
    ctx.translate(cx, cy);
    ctx.rotate(angle + (flip ? 0.5 : -0.5));
    ctx.fillStyle = withAlpha(soft, 0.075);
    ctx.fillRect(-width, -band * 1.8, width * 2, band);
    ctx.fillStyle = withAlpha(accent, 0.06);
    ctx.fillRect(-width, band * 1.1, width * 2, band * 0.55);
  } else if (recipe.motif === 'grid') {
    const gap = unit * 0.09;
    ctx.translate(cx, cy);
    ctx.rotate(angle * 0.35);
    const extent = Math.max(width, height);
    ctx.fillStyle = withAlpha(soft, 0.07);
    for (let offset = -extent / 2; offset <= extent / 2; offset += gap) {
      ctx.fillRect(offset, -extent / 2, Math.max(1, unit * 0.0015), extent);
      ctx.fillRect(-extent / 2, offset, extent, Math.max(1, unit * 0.0015));
    }
  }
  ctx.restore();
}

/** Flat, low-contrast devices only: no gradients and no third hue. */
export function drawDesignAccent(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  recipe: DesignRecipe,
): void {
  const { palette, layout, x, y, flip, weight, dark } = recipe;
  const colors = palette.colors;
  const unit = Math.min(width, height);
  const accent = dark ? colors[4] ?? colors[3] : colors[2] ?? colors[1];
  const soft = dark ? colors[3] ?? colors[2] : colors[1] ?? colors[0];
  const cx = width * x;
  const cy = height * y;

  if (layout !== 'none') {
    ctx.save();
    if (layout === 'halo') {
      ctx.fillStyle = withAlpha(soft, 0.1);
      ctx.beginPath();
      ctx.arc(cx, cy, unit * (0.24 + weight * 0.24), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = withAlpha(accent, 0.075);
      ctx.beginPath();
      ctx.arc(cx + (flip ? 1 : -1) * unit * 0.05, cy - unit * 0.03, unit * (0.15 + weight * 0.14), 0, Math.PI * 2);
      ctx.fill();
    } else if (layout === 'corner') {
      const radius = unit * (0.3 + weight * 0.26);
      const cornerX = flip ? 0 : width;
      const cornerY = y > 0.5 ? 0 : height;
      ctx.beginPath();
      ctx.arc(cornerX, cornerY, radius, 0, Math.PI * 2);
      ctx.fillStyle = withAlpha(soft, 0.085);
      ctx.fill();
    } else if (layout === 'blocks') {
      const block = unit * (0.2 + weight * 0.2);
      const radius = unit * 0.045;
      ctx.fillStyle = withAlpha(soft, 0.085);
      ctx.beginPath();
      ctx.roundRect(width * x, height * y, block, block, radius);
      ctx.fill();
      ctx.fillStyle = withAlpha(accent, 0.1);
      ctx.beginPath();
      ctx.roundRect(width * x + block * 0.34, height * y + block * 0.48, block * 0.82, block * 0.82, radius);
      ctx.fill();
    } else if (layout === 'orb') {
      const radius = unit * (0.13 + weight * 0.11);
      ctx.fillStyle = withAlpha(accent, 0.09);
      ctx.beginPath();
      ctx.arc(width - radius * 1.2, height - radius * 1.2, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = withAlpha(soft, 0.06);
      ctx.beginPath();
      ctx.arc(radius * 1.05, height * 0.32, radius * 1.7, 0, Math.PI * 2);
      ctx.fill();
    } else if (layout === 'wash') {
      const wash = ctx.createLinearGradient(0, 0, width, height);
      wash.addColorStop(0, withAlpha(soft, 0.115));
      wash.addColorStop(0.55, withAlpha(accent, 0.035));
      wash.addColorStop(1, withAlpha(soft, 0.09));
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, width, height);
    } else if (layout === 'arc') {
      const radius = unit * (0.28 + weight * 0.24);
      ctx.fillStyle = withAlpha(accent, 0.075);
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.arc(cx + unit * 0.07, cy - unit * 0.04, radius * 0.82, 0, Math.PI * 2, true);
      ctx.fill();
    } else if (layout === 'spine') {
      const band = unit * (0.07 + weight * 0.09);
      const bandX = width * (flip ? 0.16 : 0.76) - band / 2;
      ctx.fillStyle = withAlpha(soft, 0.075);
      ctx.fillRect(bandX, 0, band, height);
      ctx.fillStyle = withAlpha(accent, 0.06);
      ctx.fillRect(bandX + band * 1.7, 0, band * 0.4, height);
    } else if (layout === 'diagonal') {
      const band = unit * (0.16 + weight * 0.14);
      ctx.translate(width / 2, height / 2);
      ctx.rotate(recipe.angle + (flip ? 0.65 : -0.65));
      ctx.fillStyle = withAlpha(soft, 0.07);
      ctx.fillRect(-Math.max(width, height), -band / 2, Math.max(width, height) * 2, band);
      ctx.fillStyle = withAlpha(accent, 0.05);
      ctx.fillRect(-Math.max(width, height), band * 0.85, Math.max(width, height) * 2, band * 0.38);
    } else if (layout === 'field') {
      const radius = unit * (0.22 + weight * 0.24);
      ctx.fillStyle = withAlpha(soft, 0.075);
      ctx.beginPath();
      ctx.ellipse(width * 0.5, height * (flip ? 0.06 : 0.94), width * 0.72, radius, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = withAlpha(accent, 0.065);
      ctx.beginPath();
      ctx.ellipse(width * 0.5, height * (flip ? 0.94 : 0.06), width * 0.62, radius * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  motifPass(ctx, width, height, recipe, soft, accent);
}
