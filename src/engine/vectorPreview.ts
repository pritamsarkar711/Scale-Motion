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

  const arms = 34;
  for (let index = 0; index < arms; index++) {
    const angle = (index / arms) * Math.PI * 2 + 0.08;
    const inner = unit * 0.16;
    const outer = unit * (0.3 + (index % 4) * 0.045 + rng() * 0.035);
    const x1 = cx + Math.cos(angle) * inner;
    const y1 = cy + Math.sin(angle) * inner;
    const x2 = cx + Math.cos(angle) * outer;
    const y2 = cy + Math.sin(angle) * outer;
    shapes.push({
      d: `M ${x1.toFixed(2)} ${y1.toFixed(2)} L ${x2.toFixed(2)} ${y2.toFixed(2)}`,
      stroke: colors[index % colors.length],
      strokeWidth: unit * 0.0035,
      opacity: 0.62,
    });
  }

  for (let ring = 1; ring <= 6; ring++) {
    shapes.push({
      d: circle(cx, cy, unit * (0.09 + ring * 0.055)),
      stroke: colors[(ring + 1) % colors.length],
      strokeWidth: unit * 0.0018,
      opacity: 0.5,
    });
  }

  for (let petal = 0; petal < 12; petal++) {
    const angle = (petal / 12) * Math.PI * 2;
    const reach = unit * 0.22;
    const tipX = cx + Math.cos(angle) * reach;
    const tipY = cy + Math.sin(angle) * reach;
    const leftX = cx + Math.cos(angle - 0.2) * unit * 0.075;
    const leftY = cy + Math.sin(angle - 0.2) * unit * 0.075;
    const rightX = cx + Math.cos(angle + 0.2) * unit * 0.075;
    const rightY = cy + Math.sin(angle + 0.2) * unit * 0.075;
    shapes.push({
      d: `M ${cx.toFixed(2)} ${cy.toFixed(2)} C ${leftX.toFixed(2)} ${leftY.toFixed(2)} ${tipX.toFixed(2)} ${tipY.toFixed(2)} ${tipX.toFixed(2)} ${tipY.toFixed(2)} C ${tipX.toFixed(2)} ${tipY.toFixed(2)} ${rightX.toFixed(2)} ${rightY.toFixed(2)} ${cx.toFixed(2)} ${cy.toFixed(2)} Z`,
      fill: colors[petal % colors.length],
      opacity: 0.36,
    });
  }

  for (let dot = 0; dot < 54; dot++) {
    const angle = rng() * Math.PI * 2;
    const radius = unit * (0.34 + rng() * 0.13);
    shapes.push({
      d: circle(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius, unit * (0.002 + rng() * 0.006)),
      fill: colors[Math.floor(rng() * colors.length)],
      opacity: 0.75,
    });
  }

  for (let band = 0; band < 3; band++) {
    shapes.push({
      d: circle(cx, cy, unit * (0.075 - band * 0.022)),
      fill: band === 0 ? colors[2] : band === 1 ? palette.paper : colors[0],
      opacity: 1,
    });
  }

  return {
    width: size,
    height: size,
    background: palette.paper,
    shapes,
    title: 'Studio preview',
    metadata: { preview: 'true', generator: 'Scalmo' },
  };
}
