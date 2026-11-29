/**
 * Generative vector artwork for the EPS / SVG / AI generators.
 *
 * Everything is produced from seeded geometry, so each click creates a new,
 * original composition with no third-party assets. Shapes are emitted as cubic
 * paths, which keeps the files genuinely editable in Illustrator, Inkscape and
 * CorelDRAW.
 */
import { mulberry32, paletteById, type Rng } from '../lib/random';
import type { VectorDoc, VectorShape } from './vector';

export type VectorDesign = 'mandala' | 'icon-sheet' | 'emblem' | 'pattern' | 'poster' | 'linework';

export const VECTOR_DESIGNS: { id: VectorDesign; name: string; note: string }[] = [
  { id: 'mandala', name: 'Radial ornament', note: 'Symmetric mandala or rangoli' },
  { id: 'icon-sheet', name: 'Icon sheet', note: 'Grid of matching geometric icons' },
  { id: 'emblem', name: 'Emblem', note: 'Circular badge with rings and ticks' },
  { id: 'pattern', name: 'Seamless pattern', note: 'Repeating tile for backgrounds' },
  { id: 'poster', name: 'Composition', note: 'Editorial geometric poster' },
  { id: 'linework', name: 'Line work', note: 'Fine continuous-line motif' },
];

export interface ThemeOption {
  id: string;
  name: string;
  paletteId: string;
  motif: 'radial' | 'angular' | 'organic' | 'mixed';
}

export const THEMES: ThemeOption[] = [
  { id: 'festive', name: 'Diwali', paletteId: 'sand-rust', motif: 'radial' },
  { id: 'eid', name: 'Eid', paletteId: 'deep-ocean', motif: 'radial' },
  { id: 'christmas', name: 'Christmas', paletteId: 'forest', motif: 'angular' },
  { id: 'newyear', name: 'New Year', paletteId: 'amber-char', motif: 'radial' },
  { id: 'halloween', name: 'Halloween', paletteId: 'bordeaux', motif: 'angular' },
  { id: 'valentine', name: 'Valentine', paletteId: 'bordeaux', motif: 'organic' },
  { id: 'holi', name: 'Holi', paletteId: 'citrus', motif: 'organic' },
  { id: 'puja', name: 'Durga Puja', paletteId: 'terracotta', motif: 'radial' },
  { id: 'wedding', name: 'Wedding', paletteId: 'plum', motif: 'radial' },
  { id: 'spring', name: 'Spring', paletteId: 'sage-ink', motif: 'organic' },
  { id: 'summer', name: 'Summer', paletteId: 'citrus', motif: 'mixed' },
  { id: 'winter', name: 'Winter', paletteId: 'nordic', motif: 'angular' },
  { id: 'autumn', name: 'Autumn', paletteId: 'terracotta', motif: 'organic' },
  { id: 'corporate', name: 'Corporate', paletteId: 'slate-mint', motif: 'angular' },
  { id: 'minimal', name: 'Minimal', paletteId: 'mono', motif: 'angular' },
  { id: 'abstract', name: 'Abstract', paletteId: 'plum', motif: 'mixed' },
];

export interface VectorArtOptions {
  design: VectorDesign;
  themeId: string;
  seed: number;
  paletteId?: string;
  width: number;
  height: number;
  complexity?: number;
  background?: boolean;
}

const TAU = Math.PI * 2;

function n(value: number): string {
  return (Math.round(value * 100) / 100).toString();
}

function circle(cx: number, cy: number, r: number): string {
  const k = 0.5522847498 * r;
  return `M${n(cx - r)} ${n(cy)}C${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)}C${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)}C${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)}C${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)}Z`;
}

function ring(cx: number, cy: number, outer: number, inner: number): string {
  return `${circle(cx, cy, outer)} ${circle(cx, cy, inner)}`;
}

function polygon(points: { x: number; y: number }[]): string {
  if (!points.length) return '';
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${n(p.x)} ${n(p.y)}`).join(' ') + 'Z';
}

function roundedRect(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.min(radius, w / 2, h / 2);
  const k = r * 0.5522847498;
  return [
    `M${n(x + r)} ${n(y)}`,
    `L${n(x + w - r)} ${n(y)}`,
    `C${n(x + w - r + k)} ${n(y)} ${n(x + w)} ${n(y + r - k)} ${n(x + w)} ${n(y + r)}`,
    `L${n(x + w)} ${n(y + h - r)}`,
    `C${n(x + w)} ${n(y + h - r + k)} ${n(x + w - r + k)} ${n(y + h)} ${n(x + w - r)} ${n(y + h)}`,
    `L${n(x + r)} ${n(y + h)}`,
    `C${n(x + r - k)} ${n(y + h)} ${n(x)} ${n(y + h - r + k)} ${n(x)} ${n(y + h - r)}`,
    `L${n(x)} ${n(y + r)}`,
    `C${n(x)} ${n(y + r - k)} ${n(x + r - k)} ${n(y)} ${n(x + r)} ${n(y)}Z`,
  ].join(' ');
}

function petal(cx: number, cy: number, length: number, width: number, angle: number): string {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const tip = { x: cx + cos * length, y: cy + sin * length };
  const control = length * 0.62;
  const p1 = { x: cx + cos * control - sin * width, y: cy + sin * control + cos * width };
  const p2 = { x: cx + cos * control + sin * width, y: cy + sin * control - cos * width };
  return `M${n(cx)} ${n(cy)}C${n(p1.x)} ${n(p1.y)} ${n(tip.x)} ${n(tip.y)} ${n(tip.x)} ${n(tip.y)}C${n(tip.x)} ${n(tip.y)} ${n(p2.x)} ${n(p2.y)} ${n(cx)} ${n(cy)}Z`;
}

function arcBand(cx: number, cy: number, radius: number, from: number, to: number, thickness: number): string {
  const steps = Math.max(6, Math.round(((to - from) / TAU) * 90));
  const outer: { x: number; y: number }[] = [];
  const inner: { x: number; y: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = from + ((to - from) * i) / steps;
    outer.push({ x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
    inner.push({ x: cx + Math.cos(angle) * (radius - thickness), y: cy + Math.sin(angle) * (radius - thickness) });
  }
  return `${polygon(outer)} ${polygon(inner.reverse())}`;
}

/* ------------------------------------------------------------------ designs */

function mandala(rng: Rng, colors: string[], width: number, height: number, complexity: number): VectorShape[] {
  const shapes: VectorShape[] = [];
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) * 0.44;
  const rings = 3 + Math.round(complexity * 4);

  shapes.push({ d: ring(cx, cy, radius, radius * 0.965), fill: colors[1], fillRule: 'evenodd' });
  for (let r = 0; r < rings; r++) {
    const ringRadius = radius * (0.9 - (r / rings) * 0.72);
    const petals = 8 + r * 4;
    const length = radius * (0.3 - (r / rings) * 0.16);
    const thickness = length * (0.22 + rng() * 0.2);
    for (let p = 0; p < petals; p++) {
      const angle = (p / petals) * TAU + r * 0.16 + rng() * 0.02;
      shapes.push({
        d: petal(cx, cy, length, thickness, angle),
        fill: colors[(r + p) % colors.length],
        opacity: r === 0 ? 0.95 : 0.82,
        fillRule: 'nonzero',
      });
      const dotRadius = length * 0.1;
      shapes.push({
        d: circle(cx + Math.cos(angle) * length * 1.06, cy + Math.sin(angle) * length * 1.06, dotRadius),
        fill: colors[(r + p + 2) % colors.length],
      });
    }
    shapes.push({
      d: ring(cx, cy, ringRadius, ringRadius - Math.max(1, radius * 0.006)),
      fill: colors[0],
      fillRule: 'evenodd',
      opacity: 0.5,
    });
  }

  shapes.push({ d: circle(cx, cy, radius * 0.14), fill: colors[1] });
  shapes.push({ d: ring(cx, cy, radius * 0.11, radius * 0.085), fill: colors[4], fillRule: 'evenodd' });
  shapes.push({ d: circle(cx, cy, radius * 0.04), fill: colors[2] });
  return shapes;
}

const GLYPHS: ((x: number, y: number, s: number) => string)[] = [
  (x, y, s) => `${circle(x + s / 2, y + s / 2, s * 0.36)} ${roundedRect(x + s * 0.2, y + s * 0.44, s * 0.6, s * 0.12, s * 0.02)}`,
  (x, y, s) => polygon([
    { x: x + s / 2, y: y + s * 0.16 },
    { x: x + s * 0.86, y: y + s * 0.82 },
    { x: x + s * 0.14, y: y + s * 0.82 },
  ]),
  (x, y, s) => `${roundedRect(x + s * 0.16, y + s * 0.16, s * 0.68, s * 0.68, s * 0.08)} ${roundedRect(x + s * 0.34, y + s * 0.34, s * 0.32, s * 0.32, s * 0.04)}`,
  (x, y, s) => `${circle(x + s * 0.5, y + s * 0.5, s * 0.34)} ${circle(x + s * 0.5, y + s * 0.5, s * 0.18)}`,
  (x, y, s) => `${roundedRect(x + s * 0.18, y + s * 0.3, s * 0.64, s * 0.1, s * 0.02)} ${roundedRect(x + s * 0.18, y + s * 0.56, s * 0.44, s * 0.1, s * 0.02)}`,
  (x, y, s) => polygon([
    { x: x + s * 0.5, y: y + s * 0.14 },
    { x: x + s * 0.84, y: y + s * 0.5 },
    { x: x + s * 0.5, y: y + s * 0.86 },
    { x: x + s * 0.16, y: y + s * 0.5 },
  ]),
  (x, y, s) => `${arcBand(x + s * 0.5, y + s * 0.56, s * 0.36, Math.PI, TAU, s * 0.1)} ${roundedRect(x + s * 0.18, y + s * 0.58, s * 0.64, s * 0.1, s * 0.02)}`,
  (x, y, s) => `${roundedRect(x + s * 0.42, y + s * 0.16, s * 0.16, s * 0.68, s * 0.04)} ${roundedRect(x + s * 0.16, y + s * 0.42, s * 0.68, s * 0.16, s * 0.04)}`,
];

function iconSheet(rng: Rng, colors: string[], width: number, height: number, complexity: number): VectorShape[] {
  const shapes: VectorShape[] = [];
  const columns = 4 + Math.round(complexity * 3);
  const margin = Math.min(width, height) * 0.06;
  const cell = (Math.min(width, height) - margin * 2 - (columns - 1) * margin * 0.12) / columns;
  const rows = Math.floor((height - margin * 2 + margin * 0.12) / (cell + margin * 0.12));
  const offsetX = (width - (columns * cell + (columns - 1) * margin * 0.12)) / 2;
  const offsetY = (height - (rows * cell + (rows - 1) * margin * 0.12)) / 2;
  const gap = margin * 0.12;
  const startGlyph = Math.floor(rng() * GLYPHS.length);

  shapes.push({
    d: roundedRect(width * 0.035, height * 0.035, width * 0.93, height * 0.93, Math.min(width, height) * 0.02),
    fill: colors[4],
    opacity: 0.55,
  });

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      if (rng() < 0.06) continue;
      const x = offsetX + col * (cell + gap);
      const y = offsetY + row * (cell + gap);
      const glyph = GLYPHS[(startGlyph + row * columns + col) % GLYPHS.length];
      shapes.push({
        d: roundedRect(x, y, cell, cell, cell * 0.06),
        fill: colors[3],
        opacity: 0.32,
      });
      shapes.push({
        d: glyph(x, y, cell),
        fill: colors[(row + col) % 2 === 0 ? 0 : 1],
        fillRule: 'evenodd',
      });
    }
  }
  return shapes;
}

function emblem(rng: Rng, colors: string[], width: number, height: number, complexity: number): VectorShape[] {
  const shapes: VectorShape[] = [];
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.min(width, height) * 0.4;
  shapes.push({ d: circle(cx, cy, radius), fill: colors[0] });
  shapes.push({ d: ring(cx, cy, radius * 0.985, radius * 0.94), fill: colors[2], fillRule: 'evenodd' });
  shapes.push({ d: ring(cx, cy, radius * 0.84, radius * 0.83), fill: colors[4], fillRule: 'evenodd', opacity: 0.6 });

  const ticks = 24 + Math.round(complexity * 48);
  for (let i = 0; i < ticks; i++) {
    const angle = (i / ticks) * TAU;
    const length = i % 6 === 0 ? radius * 0.08 : radius * 0.035;
    const thickness = radius * (i % 6 === 0 ? 0.012 : 0.006);
    const x1 = cx + Math.cos(angle) * radius * 0.9;
    const y1 = cy + Math.sin(angle) * radius * 0.9;
    const x2 = cx + Math.cos(angle) * (radius * 0.9 - length);
    const y2 = cy + Math.sin(angle) * (radius * 0.9 - length);
    const nx = Math.cos(angle + Math.PI / 2) * thickness;
    const ny = Math.sin(angle + Math.PI / 2) * thickness;
    shapes.push({
      d: polygon([{ x: x1 + nx, y: y1 + ny }, { x: x2 + nx * 0.4, y: y2 + ny * 0.4 }, { x: x2 - nx * 0.4, y: y2 - ny * 0.4 }, { x: x1 - nx, y: y1 - ny }]),
      fill: colors[4],
      opacity: 0.85,
    });
  }

  shapes.push({ d: circle(cx, cy, radius * 0.56), fill: colors[1] });
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * TAU + rng() * 0.05;
    shapes.push({
      d: petal(cx, cy, radius * 0.46, radius * (0.06 + rng() * 0.05), angle),
      fill: colors[i % 2 === 0 ? 3 : 4],
      opacity: 0.9,
    });
  }
  shapes.push({ d: circle(cx, cy, radius * 0.17), fill: colors[0] });
  shapes.push({ d: ring(cx, cy, radius * 0.13, radius * 0.1), fill: colors[2], fillRule: 'evenodd' });
  shapes.push({ d: circle(cx, cy, radius * 0.055), fill: colors[4] });
  return shapes;
}

function pattern(rng: Rng, colors: string[], width: number, height: number, complexity: number): VectorShape[] {
  const shapes: VectorShape[] = [];
  const tile = Math.min(width, height) / (3 + Math.round(complexity * 3));
  const cols = Math.ceil(width / tile) + 1;
  const rows = Math.ceil(height / tile) + 1;
  const style = Math.floor(rng() * 4);

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = col * tile;
      const y = row * tile;
      const flip = (row + col) % 2 === 0;
      const color = colors[(row * 3 + col * 5) % colors.length];
      if (style === 0) {
        shapes.push({ d: circle(x + tile / 2, y + tile / 2, tile * 0.34), fill: color, opacity: 0.9 });
        shapes.push({ d: circle(x + tile / 2, y + tile / 2, tile * 0.16), fill: colors[4] });
      } else if (style === 1) {
        shapes.push({
          d: arcBand(x + tile / 2, y + tile / 2, tile * 0.45, flip ? 0 : Math.PI, flip ? Math.PI : TAU, tile * 0.16),
          fill: color,
          fillRule: 'evenodd',
        });
      } else if (style === 2) {
        shapes.push({ d: petal(x + tile / 2, y + tile / 2, tile * 0.46, tile * 0.16, (flip ? 0.4 : -0.4) + rng() * 0.1), fill: color });
        shapes.push({ d: petal(x + tile / 2, y + tile / 2, tile * 0.46, tile * 0.16, Math.PI + (flip ? 0.4 : -0.4)), fill: colors[3] });
      } else {
        shapes.push({
          d: polygon([
            { x: x + tile * 0.1, y: y + tile * 0.1 },
            { x: x + tile * 0.9, y: y + tile * 0.1 },
            { x: x + tile * 0.9, y: y + tile * 0.55 },
            { x: x + tile * 0.5, y: y + tile * 0.9 },
            { x: x + tile * 0.1, y: y + tile * 0.55 },
          ]),
          fill: color,
          opacity: flip ? 0.9 : 0.65,
        });
        shapes.push({ d: circle(x + tile / 2, y + tile * 0.42, tile * 0.1), fill: colors[4] });
      }
    }
  }
  return shapes;
}

function poster(rng: Rng, colors: string[], width: number, height: number, complexity: number): VectorShape[] {
  const shapes: VectorShape[] = [];
  const margin = Math.min(width, height) * 0.07;
  shapes.push({ d: roundedRect(margin, margin, width - margin * 2, height - margin * 2, Math.min(width, height) * 0.01), fill: colors[4] });
  shapes.push({ d: circle(width * 0.72, height * 0.3, Math.min(width, height) * 0.2), fill: colors[2] });
  shapes.push({
    d: polygon([
      { x: margin, y: height * 0.62 },
      { x: width * 0.52, y: margin },
      { x: width - margin, y: height * 0.62 },
      { x: width - margin, y: height - margin },
      { x: margin, y: height - margin },
    ]),
    fill: colors[0],
    opacity: 0.92,
  });
  const bars = 4 + Math.round(complexity * 5);
  for (let i = 0; i < bars; i++) {
    const barWidth = (width - margin * 2) / (bars * 2.4);
    shapes.push({
      d: roundedRect(margin + i * barWidth * 1.9, height * 0.7 + rng() * height * 0.04, barWidth, height * (0.08 + rng() * 0.14), barWidth * 0.1),
      fill: i % 3 === 0 ? colors[3] : colors[2],
    });
  }
  shapes.push({ d: arcBand(width * 0.28, height * 0.44, Math.min(width, height) * 0.19, Math.PI * 1.05, Math.PI * 1.95, Math.min(width, height) * 0.035), fill: colors[1], fillRule: 'evenodd' });
  shapes.push({ d: circle(width * 0.28, height * 0.44, Math.min(width, height) * 0.05), fill: colors[3] });
  return shapes;
}

function linework(rng: Rng, colors: string[], width: number, height: number, complexity: number): VectorShape[] {
  const shapes: VectorShape[] = [];
  const loops = 3 + Math.round(complexity * 4);
  const stroke = Math.max(1.2, Math.min(width, height) * 0.006);
  for (let l = 0; l < loops; l++) {
    const cx = width * (0.35 + rng() * 0.3);
    const cy = height * (0.35 + rng() * 0.3);
    const radius = Math.min(width, height) * (0.16 + rng() * 0.24);
    const points: { x: number; y: number }[] = [];
    const segments = 72;
    for (let i = 0; i <= segments; i++) {
      const angle = (i / segments) * TAU;
      const wobble = 1 + Math.sin(angle * (3 + l) + l) * 0.16 + Math.cos(angle * (2 + l)) * 0.1;
      points.push({ x: cx + Math.cos(angle) * radius * wobble, y: cy + Math.sin(angle) * radius * wobble });
    }
    shapes.push({
      d: points.map((p, i) => `${i === 0 ? 'M' : 'L'}${n(p.x)} ${n(p.y)}`).join(' '),
      stroke: colors[(l + 1) % colors.length],
      strokeWidth: stroke,
      fill: 'none',
    });
  }
  for (let i = 0; i < 14; i++) {
    shapes.push({ d: circle(rng() * width, rng() * height, stroke * (0.8 + rng() * 1.4)), fill: colors[1] });
  }
  return shapes;
}

export function generateVectorArt(options: VectorArtOptions): VectorDoc {
  const theme = THEMES.find((t) => t.id === options.themeId) ?? THEMES[0];
  const palette = paletteById(options.paletteId || theme.paletteId);
  const rng = mulberry32(options.seed || 1);
  const complexity = options.complexity ?? 0.6;
  const { width, height } = options;

  let shapes: VectorShape[];
  switch (options.design) {
    case 'icon-sheet':
      shapes = iconSheet(rng, palette.colors, width, height, complexity);
      break;
    case 'emblem':
      shapes = emblem(rng, palette.colors, width, height, complexity);
      break;
    case 'pattern':
      shapes = pattern(rng, palette.colors, width, height, complexity);
      break;
    case 'poster':
      shapes = poster(rng, palette.colors, width, height, complexity);
      break;
    case 'linework':
      shapes = linework(rng, palette.colors, width, height, complexity);
      break;
    default:
      shapes = mandala(rng, palette.colors, width, height, complexity);
  }

  return {
    width,
    height,
    background: options.background === false ? undefined : palette.paper,
    shapes,
    title: `${VECTOR_DESIGNS.find((d) => d.id === options.design)?.name ?? 'Artwork'} · ${theme.name}`,
    metadata: {
      theme: theme.name,
      design: options.design,
      palette: palette.name,
      seed: String(options.seed),
    },
  };
}
