/**
 * Raster → vector tracing.
 *
 * Median-cut palette reduction, pixel-boundary contour extraction, RDP
 * simplification and optional curve fitting. The result is a genuinely
 * editable document: every colour becomes a filled path with even-odd holes,
 * not an embedded bitmap.
 */
import { ctx2d, makeCanvas } from './image';
import type { VectorDoc, VectorShape } from './vector';

export interface VectorizeOptions {
  colors?: number;
  maxEdge?: number;
  detail?: number;
  curves?: boolean;
  minArea?: number;
  outputWidth?: number;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

interface Point {
  x: number;
  y: number;
}

function hex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

/** Median-cut quantisation over a sampled histogram. */
function medianCut(data: Uint8ClampedArray, maxColors: number): { color: [number, number, number]; count: number }[] {
  const pixels: [number, number, number][] = [];
  const step = Math.max(4, Math.floor(data.length / 4 / 30000)) * 4;
  for (let i = 0; i < data.length; i += step) {
    if (data[i + 3] < 40) continue;
    pixels.push([data[i], data[i + 1], data[i + 2]]);
  }
  if (!pixels.length) return [{ color: [255, 255, 255], count: 1 }];

  let buckets: [number, number, number][][] = [pixels];
  const target = Math.max(2, maxColors);
  while (buckets.length < target) {
    let index = -1;
    let bestRange = 0;
    let bestChannel = 0;
    buckets.forEach((bucket, i) => {
      if (bucket.length < 2) return;
      for (let channel = 0; channel < 3; channel++) {
        let min = 255;
        let max = 0;
        for (const pixel of bucket) {
          if (pixel[channel] < min) min = pixel[channel];
          if (pixel[channel] > max) max = pixel[channel];
        }
        const range = max - min;
        if (range > bestRange) {
          bestRange = range;
          bestChannel = channel;
          index = i;
        }
      }
    });
    if (index < 0 || bestRange === 0) break;
    const bucket = buckets[index];
    bucket.sort((a, b) => a[bestChannel] - b[bestChannel]);
    const middle = Math.floor(bucket.length / 2);
    buckets = [
      ...buckets.slice(0, index),
      bucket.slice(0, middle),
      bucket.slice(middle),
      ...buckets.slice(index + 1),
    ];
  }

  return buckets
    .filter((bucket) => bucket.length)
    .map((bucket) => {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const pixel of bucket) {
        r += pixel[0];
        g += pixel[1];
        b += pixel[2];
      }
      return {
        color: [r / bucket.length, g / bucket.length, b / bucket.length] as [number, number, number],
        count: bucket.length,
      };
    })
    .sort((a, b) => b.count - a.count);
}

/** Ramer-Douglas-Peucker simplification. */
function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop() as [number, number];
    let maxDistance = 0;
    let index = -1;
    const a = points[first];
    const b = points[last];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy) || 1;
    for (let i = first + 1; i < last; i++) {
      const p = points[i];
      const distance = Math.abs(dy * (p.x - a.x) - dx * (p.y - a.y)) / length;
      if (distance > maxDistance) {
        maxDistance = distance;
        index = i;
      }
    }
    if (maxDistance > tolerance && index > 0) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Closed contour of a pixel mask via directed boundary edges. */
function traceMask(mask: Uint8Array, width: number, height: number, offsetX: number, offsetY: number): Point[][] {
  const edges = new Map<number, number[]>();
  const key = (x: number, y: number) => y * (width + 2) + x;
  const push = (x1: number, y1: number, x2: number, y2: number) => {
    const k = key(x1, y1);
    const list = edges.get(k);
    if (list) list.push(key(x2, y2));
    else edges.set(k, [key(x2, y2)]);
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      const above = y > 0 && mask[(y - 1) * width + x];
      const below = y < height - 1 && mask[(y + 1) * width + x];
      const left = x > 0 && mask[y * width + x - 1];
      const right = x < width - 1 && mask[y * width + x + 1];
      if (!above) push(x, y, x + 1, y);
      if (!right) push(x + 1, y, x + 1, y + 1);
      if (!below) push(x + 1, y + 1, x, y + 1);
      if (!left) push(x, y + 1, x, y);
    }
  }

  const loops: Point[][] = [];
  const visited = new Set<string>();
  for (const [startKey, targets] of edges) {
    for (const firstTarget of targets) {
      const edgeId = `${startKey}>${firstTarget}`;
      if (visited.has(edgeId)) continue;
      const loop: Point[] = [];
      let current = startKey;
      let next = firstTarget;
      let guard = 0;
      while (guard++ < width * height * 4) {
        visited.add(`${current}>${next}`);
        const cx = current % (width + 2);
        const cy = Math.floor(current / (width + 2));
        loop.push({ x: cx + offsetX, y: cy + offsetY });
        current = next;
        if (current === startKey) break;
        const candidates = edges.get(current);
        if (!candidates || !candidates.length) break;
        const unvisited = candidates.find((candidate) => !visited.has(`${current}>${candidate}`));
        if (unvisited === undefined) break;
        next = unvisited;
      }
      if (loop.length > 3) loops.push(loop);
    }
  }
  return loops;
}

function loopArea(points: Point[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area / 2);
}

/** Catmull-Rom → cubic Bezier path string for smooth organic edges. */
function toCurvePath(points: Point[], scale: number): string {
  const n = points.length;
  if (n < 4) return toPolygonPath(points, scale);
  const parts: string[] = [`M${(points[0].x * scale).toFixed(2)} ${(points[0].y * scale).toFixed(2)}`];
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    parts.push(
      `C${(c1x * scale).toFixed(2)} ${(c1y * scale).toFixed(2)} ${(c2x * scale).toFixed(2)} ${(c2y * scale).toFixed(2)} ${(p2.x * scale).toFixed(2)} ${(p2.y * scale).toFixed(2)}`,
    );
  }
  parts.push('Z');
  return parts.join(' ');
}

function toPolygonPath(points: Point[], scale: number): string {
  const parts = points.map((p, index) => `${index === 0 ? 'M' : 'L'}${(p.x * scale).toFixed(2)} ${(p.y * scale).toFixed(2)}`);
  return `${parts.join(' ')} Z`;
}

export async function vectorizeCanvas(canvas: HTMLCanvasElement, options: VectorizeOptions = {}): Promise<VectorDoc> {
  if (options.signal?.aborted) throw new Error('Cancelled');
  const colors = Math.max(2, Math.min(24, options.colors ?? 7));
  const maxEdge = Math.max(200, Math.min(1600, options.maxEdge ?? 1000));
  const detail = Math.max(0.2, Math.min(4, options.detail ?? 0.9));
  const minArea = Math.max(2, options.minArea ?? 24);
  const curves = options.curves !== false;

  const ratio = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
  const workWidth = Math.max(1, Math.round(canvas.width * ratio));
  const workHeight = Math.max(1, Math.round(canvas.height * ratio));
  const work = makeCanvas(workWidth, workHeight);
  const workCtx = ctx2d(work);
  workCtx.imageSmoothingEnabled = true;
  workCtx.imageSmoothingQuality = 'high';
  workCtx.drawImage(canvas, 0, 0, workWidth, workHeight);
  options.onProgress?.(12);
  const data = workCtx.getImageData(0, 0, workWidth, workHeight).data;

  const palette = medianCut(data, colors);
  if (options.signal?.aborted) throw new Error('Cancelled');
  options.onProgress?.(26);

  // Assign every pixel to a palette entry.
  const assignments = new Int16Array(workWidth * workHeight);
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    if (data[i + 3] < 40) {
      assignments[p] = -1;
      continue;
    }
    let best = 0;
    let bestDistance = Infinity;
    for (let c = 0; c < palette.length; c++) {
      const dr = data[i] - palette[c].color[0];
      const dg = data[i + 1] - palette[c].color[1];
      const db = data[i + 2] - palette[c].color[2];
      const distance = dr * dr + dg * dg + db * db;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = c;
      }
    }
    assignments[p] = best;
  }
  options.onProgress?.(40);

  const outputWidth = options.outputWidth ?? canvas.width;
  const scale = outputWidth / workWidth;
  const shapes: VectorShape[] = [];
  const mask = new Uint8Array(workWidth * workHeight);

  for (let c = 0; c < palette.length; c++) {
    if (options.signal?.aborted) throw new Error('Cancelled');
    mask.fill(0);
    for (let p = 0; p < assignments.length; p++) mask[p] = assignments[p] === c ? 1 : 0;
    const loops = traceMask(mask, workWidth, workHeight, 0, 0);
    let d = '';
    let count = 0;
    for (const loop of loops) {
      if (loopArea(loop) < minArea) continue;
      const reduced = simplify(loop, detail);
      if (reduced.length < 3) continue;
      d += curves && reduced.length > 6 ? toCurvePath(reduced, scale) : toPolygonPath(reduced, scale);
      d += ' ';
      count++;
    }
    if (count > 0) {
      const [r, g, b] = palette[c].color;
      shapes.push({ d: d.trim(), fill: hex(r, g, b), fillRule: 'evenodd' });
    }
    options.onProgress?.(40 + Math.round(((c + 1) / palette.length) * 55));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  options.onProgress?.(98);
  return {
    width: Math.round(outputWidth),
    height: Math.round((outputWidth * canvas.height) / canvas.width),
    background: undefined,
    shapes,
    title: 'Traced vector artwork',
    metadata: { generator: 'Scalmo vectorizer', colors: String(palette.length) },
  };
}

/** Simple palette preview used by the vector tool. */
export function palettePreview(canvas: HTMLCanvasElement, count = 7): string[] {
  const small = makeCanvas(64, 64);
  const context = ctx2d(small);
  context.drawImage(canvas, 0, 0, 64, 64);
  const data = context.getImageData(0, 0, 64, 64).data;
  return medianCut(data, count).map(({ color }) => hex(color[0], color[1], color[2]));
}
