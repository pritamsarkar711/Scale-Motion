/**
 * A deterministic, locally drawn vector poster used as the opening preview in
 * the EPS, SVG and AI generators. It is original geometry, not a stock file,
 * and it gives the tool a finished look before the first generation.
 */
import { mulberry32, paletteById, paletteVariant } from '../lib/random';
import type { VectorDoc, VectorShape } from './vector';

function circle(cx: number, cy: number, radius: number): string {
  const r = Math.max(0.5, radius);
  return `M ${(cx - r).toFixed(2)} ${cy.toFixed(2)} a ${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(r * 2).toFixed(2)} 0 a ${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-r * 2).toFixed(2)} 0`;
}

export function makeVectorPreview(size = 1600, seed = 7, paletteId = 'sand-rust'): VectorDoc {
  const rng = mulberry32(seed || 7);
  const base = paletteById(paletteId);
  const palette = seed % 5 === 0 ? paletteVariant(base, seed % 360) : base;
  const colors = palette.colors;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const unit = size;
  const shapes: VectorShape[] = [];

  // Soft colour fields keep the poster from reading as a flat diagram.
  shapes.push({ d: circle(unit * 0.28, unit * 0.24, unit * 0.32), fill: colors[3], opacity: 0.16 });
  shapes.push({ d: circle(unit * 0.78, unit * 0.74, unit * 0.24), fill: colors[2], opacity: 0.1 });

  // A measured grid.
  for (let line = 1; line < 12; line++) {
    const x = (line / 12) * unit;
    shapes.push({
      d: `M ${x.toFixed(2)} 0 L ${x.toFixed(2)} ${unit.toFixed(2)}`,
      stroke: colors[0],
      strokeWidth: Math.max(0.7, unit * 0.0007),
      opacity: 0.07,
    });
  }

  // Concentric construction rings.
  for (let ring = 1; ring <= 7; ring++) {
    shapes.push({
      d: circle(cx, cy, unit * (0.075 + ring * 0.052)),
      stroke: colors[(ring + 1) % colors.length],
      strokeWidth: Math.max(0.9, unit * (ring < 2 ? 0.0022 : 0.0014)),
      opacity: ring < 3 ? 0.65 : 0.4,
    });
  }

  // A fan of filled, tapered petals — the focal form.
  const petals = 18;
  for (let petal = 0; petal < petals; petal++) {
    const angle = (petal / petals) * Math.PI * 2 - Math.PI / 2;
    const inner = unit * 0.085;
    const reach = unit * (0.265 + 0.045 * Math.sin(petal * 1.7 + seed) + (petal % 3) * 0.012);
    const nx = Math.cos(angle);
    const ny = Math.sin(angle);
    const px = -ny;
    const py = nx;
    const baseX = cx + nx * inner;
    const baseY = cy + ny * inner;
    const tipX = cx + nx * reach;
    const tipY = cy + ny * reach;
    const waist = unit * (0.038 + (petal % 2) * 0.008);
    const bend = (petal % 2 === 0 ? 1 : -1) * unit * 0.016;
    shapes.push({
      d: `M ${baseX.toFixed(2)} ${baseY.toFixed(2)} C ${(baseX + nx * reach * 0.32 + px * waist + px * bend).toFixed(2)} ${(baseY + ny * reach * 0.32 + py * waist + py * bend).toFixed(2)} ${(tipX + px * waist * 0.3).toFixed(2)} ${(tipY + py * waist * 0.3).toFixed(2)} ${tipX.toFixed(2)} ${tipY.toFixed(2)} C ${(tipX - px * waist * 0.3).toFixed(2)} ${(tipY - py * waist * 0.3).toFixed(2)} ${(baseX + nx * reach * 0.32 - px * waist - px * bend).toFixed(2)} ${(baseY + ny * reach * 0.32 - py * waist - py * bend).toFixed(2)} ${baseX.toFixed(2)} ${baseY.toFixed(2)} Z`,
      fill: colors[(petal + 1) % colors.length],
      opacity: petal % 4 === 0 ? 0.78 : 0.48,
      stroke: palette.paper,
      strokeWidth: Math.max(0.8, unit * 0.0012),
      name: `Petal ${petal + 1}`,
    });
  }

  // Central discs.
  shapes.push({ d: circle(cx, cy, unit * 0.075), fill: colors[2] });
  shapes.push({ d: circle(cx, cy, unit * 0.048), fill: palette.paper });
  shapes.push({ d: circle(cx, cy, unit * 0.026), fill: colors[0] });

  // A halftone corner gives the plate print texture.
  for (let dot = 0; dot < 58; dot++) {
    const angle = -0.15 + rng() * 1.35;
    const radius = unit * (0.34 + rng() * 0.15);
    const x = cx + Math.cos(angle) * radius;
    const y = cy - Math.sin(angle) * radius;
    if (x > unit * 0.94 || y < unit * 0.03) continue;
    shapes.push({
      d: circle(x, y, unit * (0.0018 + rng() * 0.005)),
      fill: colors[Math.floor(rng() * colors.length)],
      opacity: 0.5 + rng() * 0.4,
    });
  }

  // Baseline rules and a small accent block anchor the composition.
  shapes.push({ d: `M ${unit * 0.08} ${unit * 0.9} L ${unit * 0.54} ${unit * 0.9}`, stroke: colors[0], strokeWidth: Math.max(1, unit * 0.0012), opacity: 0.35 });
  shapes.push({ d: `M ${unit * 0.08} ${unit * 0.9} L ${unit * 0.25} ${unit * 0.9}`, stroke: colors[2], strokeWidth: Math.max(2, unit * 0.004) });
  shapes.push({ d: `M ${unit * 0.08} ${unit * 0.94} L ${unit * 0.16} ${unit * 0.94}`, stroke: colors[0], strokeWidth: Math.max(1, unit * 0.001), opacity: 0.25 });

  // Thin registration frame.
  const inset = unit * 0.045;
  shapes.push({
    d: `M ${inset} ${inset} L ${unit - inset} ${inset} L ${unit - inset} ${unit - inset} L ${inset} ${unit - inset} Z`,
    stroke: colors[0],
    strokeWidth: Math.max(1, unit * 0.0009),
    opacity: 0.18,
  });

  return {
    width: size,
    height: size,
    background: palette.paper,
    shapes,
    title: 'Vector preview',
    metadata: { preview: 'true', generator: 'Scalmo' },
  };
}
