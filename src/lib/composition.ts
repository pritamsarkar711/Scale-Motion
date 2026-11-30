/**
 * Per-generation composition.
 *
 * Every generator already receives a fresh 53 bit seed. This layer turns that
 * seed into a visible difference even when the chosen style is structural:
 * a restrained palette tint plus one flat geometric device. Nothing is random
 * at paint time, so previews, rerenders and exports stay deterministic.
 */
import { mulberry32, paletteNear, withAlpha, type Palette } from './random';

export type AccentLayout = 'band' | 'frame' | 'split' | 'corner' | 'dots' | 'diagonal' | 'blocks' | 'none';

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

const LAYOUTS: AccentLayout[] = ['band', 'frame', 'split', 'corner', 'dots', 'diagonal', 'blocks'];

export function designRecipe(seed: number, base: Palette, dark = false): DesignRecipe {
  const rng = mulberry32((seed || 1) + 0x5f3759df);
  return {
    palette: paletteNear(base, seed),
    layout: LAYOUTS[Math.floor(rng() * LAYOUTS.length) % LAYOUTS.length],
    x: 0.12 + rng() * 0.66,
    y: 0.12 + rng() * 0.66,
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
  const { palette, layout, x, y, angle, flip, weight, dark } = recipe;
  if (layout === 'none') return;
  const colors = palette.colors;
  const unit = Math.min(width, height);
  // Pick a contrasting ink for the ground so the device reads on both the
  // light paper styles and the dark motion presets.
  const accent = dark ? colors[4] ?? colors[3] : colors[1] ?? colors[0];
  const edge = dark ? colors[3] ?? colors[2] : colors[0];
  const ink = dark ? colors[4] ?? colors[0] : colors[0];

  ctx.save();
  if (layout === 'band') {
    const band = height * (0.045 + weight * 0.075);
    ctx.fillStyle = withAlpha(accent, 0.13);
    ctx.fillRect(0, height * y - band / 2, width, band);
    ctx.fillStyle = withAlpha(ink, 0.24);
    ctx.fillRect(0, height * y - band / 2, width, Math.max(1, unit * 0.0016));
  } else if (layout === 'frame') {
    const margin = unit * (0.035 + weight * 0.035);
    ctx.strokeStyle = withAlpha(edge, 0.42);
    ctx.lineWidth = Math.max(1, unit * 0.0022);
    ctx.strokeRect(margin, margin, width - margin * 2, height - margin * 2);
  } else if (layout === 'split') {
    const panel = width * (0.16 + weight * 0.14);
    const left = flip;
    ctx.fillStyle = withAlpha(accent, 0.16);
    ctx.fillRect(left ? 0 : width - panel, 0, panel, height);
    ctx.fillStyle = withAlpha(edge, 0.4);
    ctx.fillRect(left ? panel : width - panel, 0, Math.max(1, unit * 0.0022), height);
  } else if (layout === 'corner') {
    const radius = unit * (0.26 + weight * 0.22);
    const cx = flip ? 0 : width;
    const cy = angle > 0 ? 0 : height;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = withAlpha(accent, 0.18);
    ctx.fill();
    ctx.strokeStyle = withAlpha(ink, 0.22);
    ctx.lineWidth = Math.max(1, unit * 0.0016);
    ctx.stroke();
  } else if (layout === 'dots') {
    const cols = 4;
    const rows = 3;
    const gap = unit * 0.055;
    const radius = unit * 0.012;
    const startX = width * x;
    const startY = height * y;
    ctx.fillStyle = withAlpha(edge, 0.42);
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        ctx.beginPath();
        ctx.arc(startX + col * gap, startY + row * gap, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (layout === 'diagonal') {
    ctx.translate(width * x, height * y);
    ctx.rotate(angle);
    const band = unit * (0.06 + weight * 0.08);
    ctx.fillStyle = withAlpha(accent, 0.13);
    ctx.fillRect(-width, -band / 2, width * 2, band);
    ctx.fillStyle = withAlpha(edge, 0.22);
    ctx.fillRect(-width, -band / 2, width * 2, Math.max(1, unit * 0.0014));
  } else if (layout === 'blocks') {
    const block = unit * (0.14 + weight * 0.16);
    ctx.fillStyle = withAlpha(edge, 0.2);
    ctx.fillRect(width * x, height * y, block, block);
    ctx.fillStyle = withAlpha(accent, 0.28);
    ctx.fillRect(width * x + block * 0.45, height * y + block * 0.7, block * 0.7, block * 0.7);
  }
  ctx.restore();
}
