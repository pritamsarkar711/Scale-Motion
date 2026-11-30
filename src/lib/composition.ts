/**
 * Per-generation composition.
 *
 * Every generator already receives a fresh 53 bit seed. This layer turns that
 * seed into a visible difference even when the chosen style is structural:
 * a restrained palette tint plus one flat geometric device. Nothing is random
 * at paint time, so previews, rerenders and exports stay deterministic.
 */
import { mulberry32, paletteNear, withAlpha, type Palette } from './random';

export type AccentLayout = 'halo' | 'corner' | 'blocks' | 'orb' | 'wash' | 'arc' | 'none';

export interface DesignRecipe {
  palette: Palette;
  layout: AccentLayout;
  /** 0..1 anchors, kept away from the outer 8% so the crop stays clean. */
  x: number;
  y: number;
  angle: number;
  flip: boolean;
  weight: number;
  dark: boolean;
}

/**
 * Soft, oversized colour fields only. Earlier revisions also drew a 1px ink
 * line with every band and a hairline rectangle around the frame; at preview
 * scale those read as a defect cutting through the artwork. Everything here
 * is now a filled shape with no stroke, so no generator can inherit a seam.
 */
const LAYOUTS: AccentLayout[] = ['halo', 'corner', 'blocks', 'orb', 'wash', 'arc', 'none'];

export function designRecipe(seed: number, base: Palette, dark = false): DesignRecipe {
  const rng = mulberry32((seed || 1) + 0x5f3759df);
  return {
    palette: paletteNear(base, seed),
    layout: LAYOUTS[Math.floor(rng() * LAYOUTS.length) % LAYOUTS.length],
    x: 0.16 + rng() * 0.58,
    y: 0.16 + rng() * 0.58,
    angle: (rng() - 0.5) * 0.9,
    flip: rng() > 0.5,
    weight: 0.5 + rng() * 0.5,
    dark,
  };
}

/** Flat, low-contrast devices only: no gradients and no third hue. */
export function drawDesignAccent(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  recipe: DesignRecipe,
): void {
  const { palette, layout, x, y, flip, weight, dark } = recipe;
  if (layout === 'none') return;
  const colors = palette.colors;
  const unit = Math.min(width, height);
  const accent = dark ? colors[4] ?? colors[3] : colors[2] ?? colors[1];
  const soft = dark ? colors[3] ?? colors[2] : colors[1] ?? colors[0];
  const cx = width * x;
  const cy = height * y;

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
  }
  ctx.restore();
}
