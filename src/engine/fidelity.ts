/**
 * Fidelity guard for tracing.
 *
 * Both tracers can quietly return a document that holds a fraction of the
 * artwork: the contour tracer folds a mark into two pale layers when the
 * background step eats the subject, and the WASM engine drops fragments once a
 * raster passes its safe edge length. A file that opens, exports and looks
 * plausible while missing most of the ink is worse than a visible failure, so
 * the page measures the trace against the source before it ships.
 *
 * Rasterising is the only honest way to compare them: a compound path's
 * bounding box spans the artboard, so bounding-box arithmetic reports full
 * coverage for a trace that painted almost nothing.
 */
import { ctx2d, makeCanvas } from './image';
import { releaseCanvas } from './performance';
import type { VectorDoc } from './vector';

const PROBE = 96;

function isPaper(r: number, g: number, b: number, a: number): boolean {
  return a < 8 || (r > 244 && g > 244 && b > 244);
}

/** Share of the source that carries ink rather than plain paper. */
export function sourceInkShare(canvas: HTMLCanvasElement): number {
  const scale = Math.min(1, PROBE / Math.max(canvas.width, canvas.height));
  const width = Math.max(8, Math.round(canvas.width * scale));
  const height = Math.max(8, Math.round(canvas.height * scale));
  const probe = makeCanvas(width, height);
  const context = ctx2d(probe, false);
  context.drawImage(canvas, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height).data;
  let ink = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (!isPaper(data[i], data[i + 1], data[i + 2], data[i + 3])) ink += 1;
  }
  probe.width = probe.height = 0;
  return ink / Math.max(1, width * height);
}

/** Share of a traced document that ends up painted, at the same probe size. */
export function docInkShare(doc: VectorDoc): number {
  if (!doc.shapes.length) return 0;
  const scale = Math.min(1, PROBE / Math.max(doc.width, doc.height));
  const width = Math.max(8, Math.round(doc.width * scale));
  const height = Math.max(8, Math.round(doc.height * scale));
  const probe = makeCanvas(width, height);
  const context = ctx2d(probe, false);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  const sx = width / Math.max(1, doc.width);
  const sy = height / Math.max(1, doc.height);
  for (const shape of doc.shapes) {
    if (!shape.d) continue;
    const painted = shape.fill && shape.fill !== 'none';
    if (!painted && !(shape.stroke && shape.stroke !== 'none')) continue;
    try {
      const path = new Path2D(shape.d);
      context.save();
      context.scale(sx, sy);
      if (shape.opacity !== undefined && shape.opacity < 1) context.globalAlpha = Math.max(0.05, shape.opacity);
      if (painted) {
        context.fillStyle = shape.fill as string;
        context.fill(path, shape.fillRule === 'nonzero' ? 'nonzero' : 'evenodd');
      }
      if (shape.stroke && shape.stroke !== 'none') {
        context.strokeStyle = shape.stroke;
        context.lineWidth = Math.max(1, (shape.strokeWidth ?? 1) * 0.5);
        context.stroke(path);
      }
      context.restore();
    } catch {
      // A path this engine cannot parse simply does not contribute ink.
    }
  }
  const data = context.getImageData(0, 0, width, height).data;
  let ink = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (!isPaper(data[i], data[i + 1], data[i + 2], data[i + 3])) ink += 1;
  }
  probe.width = probe.height = 0;
  releaseCanvas(probe);
  return ink / Math.max(1, width * height);
}

/**
 * How much of the source ink a trace may lose before it is treated as a failed
 * trace. Anti-aliasing and the paper itself account for a small gap; the
 * measured collapses were an order of magnitude worse (20.2% coverage against
 * 8.6% source ink on a downloaded logo).
 */
export function traceLooksFaithful(sourceShare: number, docShare: number): boolean {
  if (sourceShare <= 0.004) return true;
  const ratio = docShare / sourceShare;
  return ratio >= 0.55 && ratio <= 2.2;
}
