/**
 * Raster → vector tracing.
 *
 * The pipeline is deliberately conservative about geometry: denoise, quantise
 * in perceptual Lab space, clean the label map, trace exact pixel boundaries,
 * simplify with RDP and fit smooth cubic segments. Every colour becomes an
 * editable path with even-odd holes — never an embedded bitmap.
 */
import { ctx2d, makeCanvas } from './image';
import type { VectorDoc, VectorShape } from './vector';

export interface VectorizeOptions {
  colors?: number;
  maxEdge?: number;
  /** Higher is more detailed. 0.4 = loose, 2.4 = near-photographic. */
  detail?: number;
  curves?: boolean;
  minArea?: number;
  outputWidth?: number;
  /** Remove the sampled border colour and keep an alpha cut-out. */
  removeBackground?: boolean;
  backgroundTolerance?: number;
  /** Optional fixed palette (CSS hex values). */
  palette?: string[];
  /** Majority-filter the label map to remove speckle. */
  smooth?: boolean;
  /** 0 = tight/cornered, 1 = round and buttery. Defaults to 0.55. */
  smoothing?: number;
  /** Combine identical (and near-identical) fill layers into one path. */
  mergeLayers?: boolean;
  /** CIELAB tolerance used when merging near-identical fills. */
  mergeTolerance?: number;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}

interface Point {
  x: number;
  y: number;
}

interface Sample {
  rgb: [number, number, number];
  lab: [number, number, number];
  count: number;
}

function hex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

function rgbToLab(r: number, g: number, b: number): [number, number, number] {
  const srgb = [r, g, b].map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const x = (srgb[0] * 0.4124 + srgb[1] * 0.3576 + srgb[2] * 0.1805) / 0.95047;
  const y = srgb[0] * 0.2126 + srgb[1] * 0.7152 + srgb[2] * 0.0722;
  const z = (srgb[0] * 0.0193 + srgb[1] * 0.1192 + srgb[2] * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function labDistance(a: [number, number, number], b: [number, number, number]): number {
  const dl = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  return dl * dl * 0.85 + da * da + db * db;
}

function hexToRgb(value: string): [number, number, number] {
  const clean = value.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [parseInt(full.slice(0, 2), 16) || 0, parseInt(full.slice(2, 4), 16) || 0, parseInt(full.slice(4, 6), 16) || 0];
}

/** Median-cut seed palette sampled from the visible pixels. */
function medianCut(data: Uint8ClampedArray, maxColors: number): Sample[] {
  const pixels: [number, number, number][] = [];
  const stride = Math.max(1, Math.floor(data.length / 4 / 42000));
  for (let index = 0; index < data.length; index += stride * 4) {
    if (data[index + 3] < 32) continue;
    pixels.push([data[index], data[index + 1], data[index + 2]]);
  }
  if (!pixels.length) return [{ rgb: [255, 255, 255], lab: rgbToLab(255, 255, 255), count: 1 }];

  let buckets: [number, number, number][][] = [pixels];
  const target = Math.max(2, maxColors);
  while (buckets.length < target) {
    let index = -1;
    let bestRange = 0;
    let channel = 0;
    buckets.forEach((bucket, bucketIndex) => {
      if (bucket.length < 2) return;
      for (let axis = 0; axis < 3; axis++) {
        let min = 255;
        let max = 0;
        for (const pixel of bucket) {
          if (pixel[axis] < min) min = pixel[axis];
          if (pixel[axis] > max) max = pixel[axis];
        }
        const range = max - min;
        if (range > bestRange) {
          bestRange = range;
          channel = axis;
          index = bucketIndex;
        }
      }
    });
    if (index < 0 || bestRange === 0) break;
    const bucket = buckets[index];
    bucket.sort((a, b) => a[channel] - b[channel]);
    const middle = Math.floor(bucket.length / 2);
    buckets = [...buckets.slice(0, index), bucket.slice(0, middle), bucket.slice(middle), ...buckets.slice(index + 1)];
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
      const rgb: [number, number, number] = [r / bucket.length, g / bucket.length, b / bucket.length];
      return { rgb, lab: rgbToLab(...rgb), count: bucket.length };
    })
    .sort((a, b) => b.count - a.count);
}

/** Refine median-cut buckets with a few Lab k-means passes. */
function refinePalette(data: Uint8ClampedArray, palette: Sample[], passes = 4): Sample[] {
  if (palette.length < 2) return palette;
  const stride = Math.max(1, Math.floor(data.length / 4 / 52000));
  const samples: { rgb: [number, number, number]; lab: [number, number, number] }[] = [];
  for (let index = 0; index < data.length; index += stride * 4) {
    if (data[index + 3] < 32) continue;
    const rgb: [number, number, number] = [data[index], data[index + 1], data[index + 2]];
    samples.push({ rgb, lab: rgbToLab(...rgb) });
  }
  if (samples.length < palette.length * 3) return palette;
  let centers = palette.map((entry) => ({ lab: [...entry.lab] as [number, number, number], rgb: [...entry.rgb] as [number, number, number] }));
  for (let pass = 0; pass < passes; pass++) {
    const sums = centers.map(() => ({ lab: [0, 0, 0], rgb: [0, 0, 0], count: 0 }));
    for (const sample of samples) {
      let best = 0;
      let bestDistance = Infinity;
      for (let index = 0; index < centers.length; index++) {
        const distance = labDistance(sample.lab, centers[index].lab);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      }
      const bucket = sums[best];
      bucket.lab[0] += sample.lab[0];
      bucket.lab[1] += sample.lab[1];
      bucket.lab[2] += sample.lab[2];
      bucket.rgb[0] += sample.rgb[0];
      bucket.rgb[1] += sample.rgb[1];
      bucket.rgb[2] += sample.rgb[2];
      bucket.count++;
    }
    centers = centers.map((center, index) => {
      const bucket = sums[index];
      if (!bucket.count) return center;
      return {
        lab: [bucket.lab[0] / bucket.count, bucket.lab[1] / bucket.count, bucket.lab[2] / bucket.count],
        rgb: [bucket.rgb[0] / bucket.count, bucket.rgb[1] / bucket.count, bucket.rgb[2] / bucket.count],
      };
    });
  }
  return centers.map((center, index) => ({ ...center, count: palette[index]?.count ?? 1 }));
}

/**
 * Border flood-fill used by "Remove background".
 *
 * The old approach compared every pixel with one flat border colour, so studio
 * gradient sweeps were never removed. This version models the backdrop with a
 * bilinear field built from the four corners, samples the border for local
 * variations, and floods inward from the frame. Strong silhouette gradients
 * act as barriers, which keeps a clear-glass product from being eaten by a
 * background that is almost the same colour. Thin residual seams are removed
 * with a small morphological opening.
 */
function backgroundMaskAt(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  tolerance: number,
): Uint8Array | null {
  const background = new Uint8Array(width * height);
  const corner = (cx: number, cy: number) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = Math.max(0, cy - 3); y <= Math.min(height - 1, cy + 3); y++) {
      for (let x = Math.max(0, cx - 3); x <= Math.min(width - 1, cx + 3); x++) {
        const p = (y * width + x) * 4;
        r += data[p]; g += data[p + 1]; b += data[p + 2]; n++;
      }
    }
    return [r / n, g / n, b / n] as const;
  };
  const tl = corner(0, 0), tr = corner(width - 1, 0), bl = corner(0, height - 1), br = corner(width - 1, height - 1);
  const border: number[] = [];
  const stride = Math.max(1, Math.round(Math.min(width, height) / 32));
  const push = (x: number, y: number) => {
    const p = (y * width + x) * 4;
    border.push(data[p], data[p + 1], data[p + 2]);
  };
  for (let x = 0; x < width; x += stride) { push(x, 0); push(x, height - 1); }
  for (let y = 0; y < height; y += stride) { push(0, y); push(width - 1, y); }

  const luma = new Float32Array(width * height);
  for (let i = 0; i < luma.length; i++) {
    const p = i * 4;
    luma[i] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
  }
  const edges = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const gx = -luma[i - width - 1] - 2 * luma[i - 1] - luma[i + width - 1]
        + luma[i - width + 1] + 2 * luma[i + 1] + luma[i + width + 1];
      const gy = -luma[i - width - 1] - 2 * luma[i - width] - luma[i - width + 1]
        + luma[i + width - 1] + 2 * luma[i + width] + luma[i + width + 1];
      edges[i] = Math.hypot(gx, gy);
    }
  }

  const high = (tolerance * 1.45) ** 2;
  const distance = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const fy = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x++) {
      const fx = x / Math.max(1, width - 1);
      const er = (tl[0] * (1 - fx) + tr[0] * fx) * (1 - fy) + (bl[0] * (1 - fx) + br[0] * fx) * fy;
      const eg = (tl[1] * (1 - fx) + tr[1] * fx) * (1 - fy) + (bl[1] * (1 - fx) + br[1] * fx) * fy;
      const eb = (tl[2] * (1 - fx) + tr[2] * fx) * (1 - fy) + (bl[2] * (1 - fx) + br[2] * fx) * fy;
      const p = (y * width + x) * 4;
      const dr = data[p] - er;
      const dg = data[p + 1] - eg;
      const db = data[p + 2] - eb;
      let d = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
      for (let c = 0; c < border.length; c += 3) {
        const rr = data[p] - border[c];
        const gg = data[p + 1] - border[c + 1];
        const bb = data[p + 2] - border[c + 2];
        const dd = rr * rr * 0.3 + gg * gg * 0.59 + bb * bb * 0.11;
        if (dd < d) d = dd;
      }
      distance[y * width + x] = d;
    }
  }

  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  const seed = (x: number, y: number) => {
    const i = y * width + x;
    if (background[i] || distance[i] > high || edges[i] > 28) return;
    background[i] = 1;
    queue[tail++] = i;
  };
  for (let x = 0; x < width; x++) { seed(x, 0); seed(x, height - 1); }
  for (let y = 0; y < height; y++) { seed(0, y); seed(width - 1, y); }
  while (head < tail) {
    const i = queue[head++];
    const x = i % width;
    const y = (i / width) | 0;
    if (x > 0) seed(x - 1, y);
    if (x + 1 < width) seed(x + 1, y);
    if (y > 0) seed(x, y - 1);
    if (y + 1 < height) seed(x, y + 1);
  }

  // Distance from the flooded backdrop. Edge-barrier pixels form a thin skin
  // around the real silhouette; only structures at least `guard` pixels thick
  // are kept. That removes studio horizon lines and table seams in one pass,
  // without an expensive morphological loop.
  const dist = new Uint16Array(width * height);
  dist.fill(65535);
  let head2 = 0;
  let tail2 = 0;
  for (let i = 0; i < background.length; i++) {
    if (background[i]) { dist[i] = 0; queue[tail2++] = i; }
  }
  while (head2 < tail2) {
    const i = queue[head2++];
    const x = i % width;
    const y = (i / width) | 0;
    const next = dist[i] + 1;
    if (x > 0 && dist[i - 1] === 65535) { dist[i - 1] = next; queue[tail2++] = i - 1; }
    if (x + 1 < width && dist[i + 1] === 65535) { dist[i + 1] = next; queue[tail2++] = i + 1; }
    if (y > 0 && dist[i - width] === 65535) { dist[i - width] = next; queue[tail2++] = i - width; }
    if (y + 1 < height && dist[i + width] === 65535) { dist[i + width] = next; queue[tail2++] = i + width; }
  }
  const guard = Math.max(3, Math.round(Math.min(width, height) * 0.0045));
  const mask = new Uint8Array(width * height);
  let keptPixels = 0;
  for (let i = 0; i < mask.length; i++) {
    const solid = !background[i] && dist[i] > guard;
    mask[i] = solid ? 0 : 1;
    if (solid) keptPixels++;
  }
  // A cut-out that removes almost everything or almost nothing is not useful;
  // fall back to the flat-colour path (or no removal) instead of a blank doc.
  if (keptPixels < width * height * 0.015 || keptPixels > width * height * 0.85) return null;
  return mask;
}

/** Ramer–Douglas–Peucker simplification. */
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
function traceMask(mask: Uint8Array, width: number, height: number): Point[][] {
  const key = (x: number, y: number) => y * (width + 2) + x;
  const outgoing = new Map<number, number[]>();
  const edgeTo: number[] = [];
  const edgeDir: number[] = [];
  const push = (x1: number, y1: number, x2: number, y2: number) => {
    const from = key(x1, y1);
    const id = edgeTo.length;
    edgeTo.push(key(x2, y2));
    edgeDir.push(x2 > x1 ? 0 : y2 > y1 ? 1 : x2 < x1 ? 2 : 3);
    const list = outgoing.get(from);
    if (list) list.push(id);
    else outgoing.set(from, [id]);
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
  const visited = new Uint8Array(edgeTo.length);
  for (const [startKey, firstEdges] of outgoing) {
    for (const firstEdge of firstEdges) {
      if (visited[firstEdge]) continue;
      const loop: Point[] = [];
      let current = startKey;
      let edge = firstEdge;
      let guard = 0;
      while (guard++ < width * height * 4) {
        visited[edge] = 1;
        loop.push({ x: current % (width + 2), y: Math.floor(current / (width + 2)) });
        const incoming = edgeDir[edge];
        current = edgeTo[edge];
        if (current === startKey) break;
        const candidates = outgoing.get(current);
        if (!candidates || !candidates.length) break;
        // Prefer the firmest right turn, then straight, then left, then back.
        // Picking the first unvisited edge (the old behaviour) could jump
        // between two touching regions and fold the outline into itself.
        const rank = (candidate: number) => (edgeDir[candidate] - incoming + 4) % 4;
        const order = [1, 0, 3, 2];
        let next: number | undefined;
        for (const turn of order) {
          const found = candidates.find((candidate) => !visited[candidate] && rank(candidate) === turn);
          if (found !== undefined) {
            next = found;
            break;
          }
        }
        if (next === undefined) next = candidates.find((candidate) => !visited[candidate]);
        if (next === undefined) break;
        edge = next;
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

/**
 * Catmull-Rom → cubic Bezier with corner preservation.
 *
 * Smooth runs become cubics, but a turn sharper than ~40° stays a straight
 * line. The old version curved every vertex, which rounded the corners of
 * letters and logos and was the main source of "distorted" traces.
 */
function toCurvePath(points: Point[], scale: number, smoothing = 0.55): string {
  const n = points.length;
  if (n < 5) return toPolygonPath(points, scale);
  const cornerThreshold = 0.62 + smoothing * 0.34;
  const tension = 0.30 + smoothing * 0.15;
  const parts: string[] = [`M${(points[0].x * scale).toFixed(2)} ${(points[0].y * scale).toFixed(2)}`];
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const inX = p_axis(p1.x - p0.x, p1.y - p0.y);
    const outX = p_axis(p2.x - p1.x, p2.y - p1.y);
    const turn = Math.abs(Math.atan2(inX.x * outX.y - inX.y * outX.x, inX.x * outX.x + inX.y * outX.y));
    if (turn > cornerThreshold) {
      parts.push(`L${(p2.x * scale).toFixed(2)} ${(p2.y * scale).toFixed(2)}`);
      continue;
    }
    const max = Math.hypot(p2.x - p1.x, p2.y - p1.y) * tension;
    const tangent = (x: number, y: number, sign: number) => {
      const tx = (p2.x - p0.x) / 6;
      const ty = (p2.y - p0.y) / 6;
      const length = Math.hypot(tx, ty);
      const factor = length > max && length > 0 ? max / length : 1;
      return { x: x + tx * factor * sign, y: y + ty * factor * sign };
    };
    const c1 = tangent(p1.x, p1.y, 1);
    const c2 = tangent(p2.x, p2.y, -1);
    parts.push(
      `C${(c1.x * scale).toFixed(2)} ${(c1.y * scale).toFixed(2)} ${(c2.x * scale).toFixed(2)} ${(c2.y * scale).toFixed(2)} ${(p2.x * scale).toFixed(2)} ${(p2.y * scale).toFixed(2)}`,
    );
  }
  parts.push('Z');
  return parts.join(' ');
}

function p_axis(x: number, y: number): Point {
  const length = Math.hypot(x, y) || 1;
  return { x: x / length, y: y / length };
}

function toPolygonPath(points: Point[], scale: number): string {
  const parts = points.map((p, index) => `${index === 0 ? 'M' : 'L'}${(p.x * scale).toFixed(2)} ${(p.y * scale).toFixed(2)}`);
  return `${parts.join(' ')} Z`;
}

function majoritySmooth(labels: Int16Array, width: number, height: number): Int16Array {
  const out = new Int16Array(labels);
  const counts = new Map<number, number>();
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const index = y * width + x;
      const own = labels[index];
      counts.clear();
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const value = labels[(y + oy) * width + x + ox];
          counts.set(value, (counts.get(value) ?? 0) + 1);
        }
      }
      let best = own;
      let bestCount = counts.get(own) ?? 0;
      for (const [value, count] of counts) {
        if (count > bestCount) {
          best = value;
          bestCount = count;
        }
      }
      // Only overwrite an isolated pixel; a 4-of-9 majority preserves edges.
      if (best !== own && bestCount >= 6) out[index] = best;
    }
  }
  return out;
}

export async function vectorizeCanvas(canvas: HTMLCanvasElement, options: VectorizeOptions = {}): Promise<VectorDoc> {
  if (options.signal?.aborted) throw new Error('Cancelled');
  const colors = Math.max(2, Math.min(32, options.colors ?? 7));
  const maxEdge = Math.max(200, Math.min(4096, options.maxEdge ?? 1800));
  const detail = Math.max(0.2, Math.min(4, options.detail ?? 0.9));
  const minArea = Math.max(2, options.minArea ?? 24);
  const curves = options.curves !== false;
  const smooth = options.smooth !== false;
  const removeBackground = Boolean(options.removeBackground);

  const ratio = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
  const workWidth = Math.max(1, Math.round(canvas.width * ratio));
  const workHeight = Math.max(1, Math.round(canvas.height * ratio));
  const work = makeCanvas(workWidth, workHeight);
  const workCtx = ctx2d(work);
  workCtx.imageSmoothingEnabled = true;
  workCtx.imageSmoothingQuality = 'high';
  workCtx.drawImage(canvas, 0, 0, workWidth, workHeight);
  options.onProgress?.(10);
  const data = workCtx.getImageData(0, 0, workWidth, workHeight).data;

  const cutout = removeBackground
    ? backgroundMaskAt(data, workWidth, workHeight, options.backgroundTolerance ?? 26)
    : null;

  // Build the palette from the subject only when a cut-out is in use. Otherwise
  // a large plain backdrop would consume most of the colour slots and leave the
  // product with only one or two usable tones.
  let paletteSource = data;
  if (cutout) {
    const visible = new Uint8ClampedArray(data);
    for (let i = 0, pixel = 0; i < visible.length; i += 4, pixel++) {
      if (cutout[pixel]) visible[i + 3] = 0;
    }
    paletteSource = visible;
  }

  let palette: Sample[];
  if (options.palette?.length) {
    palette = options.palette.slice(0, colors).map((value) => {
      const rgb = hexToRgb(value);
      return { rgb, lab: rgbToLab(...rgb), count: 1 };
    });
  } else {
    palette = refinePalette(paletteSource, medianCut(paletteSource, colors));
  }
  if (options.signal?.aborted) throw new Error('Cancelled');
  options.onProgress?.(28);

  // Border colour is the most reliable background sample for logos and cut-outs.
  let backgroundLab: [number, number, number] | null = null;
  if (removeBackground) {
    const points = [
      [0, 0], [workWidth - 1, 0], [0, workHeight - 1], [workWidth - 1, workHeight - 1],
      [Math.floor(workWidth / 2), 0], [Math.floor(workWidth / 2), workHeight - 1],
      [0, Math.floor(workHeight / 2)], [workWidth - 1, Math.floor(workHeight / 2)],
    ];
    const sum: [number, number, number] = [0, 0, 0];
    let count = 0;
    for (const [x, y] of points) {
      const index = (y * workWidth + x) * 4;
      if (data[index + 3] < 32) continue;
      sum[0] += data[index];
      sum[1] += data[index + 1];
      sum[2] += data[index + 2];
      count++;
    }
    if (count) {
      const mean: [number, number, number] = [sum[0] / count, sum[1] / count, sum[2] / count];
      let variance = 0;
      for (const [x, y] of points) {
        const index = (y * workWidth + x) * 4;
        if (data[index + 3] < 32) continue;
        variance += (data[index] - mean[0]) ** 2 + (data[index + 1] - mean[1]) ** 2 + (data[index + 2] - mean[2]) ** 2;
      }
      // A photographic or gradient border is not a background colour. Cutting
      // it out deleted real detail and left ragged edges, so only a genuinely
      // flat border is removed.
      if (variance / count < 34 ** 2) backgroundLab = rgbToLab(...mean);
    }
  }

  const labels = new Int16Array(workWidth * workHeight);
  const tolerance = (options.backgroundTolerance ?? 26) ** 2;
  for (let index = 0, pixel = 0; index < data.length; index += 4, pixel++) {
    if (data[index + 3] < 32) {
      labels[pixel] = -1;
      continue;
    }
    if (cutout) {
      if (cutout[pixel]) {
        labels[pixel] = -1;
        continue;
      }
    } else if (backgroundLab) {
      const lab = rgbToLab(data[index], data[index + 1], data[index + 2]);
      if (labDistance(lab, backgroundLab) < tolerance) {
        labels[pixel] = -1;
        continue;
      }
    }
    const lab = rgbToLab(data[index], data[index + 1], data[index + 2]);
    let best = 0;
    let bestDistance = Infinity;
    for (let entry = 0; entry < palette.length; entry++) {
      const distance = labDistance(lab, palette[entry].lab);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = entry;
      }
    }
    labels[pixel] = best;
  }
  options.onProgress?.(44);
  if (options.signal?.aborted) throw new Error('Cancelled');

  const cleaned = smooth ? majoritySmooth(labels, workWidth, workHeight) : labels;
  const outputWidth = options.outputWidth ?? canvas.width;
  const scale = outputWidth / workWidth;
  const shapes: VectorShape[] = [];
  const mask = new Uint8Array(workWidth * workHeight);
  // Detail raises the sampling tolerance: tighter geometry, more nodes.
  // Smoothing stretches that tolerance and softens corners, which removes
  // the sawtooth chains that made traces look fragmented at print sizes.
  const smoothing = Math.max(0, Math.min(1, options.smoothing ?? 0.55));
  const simplifyTolerance = Math.max(0.28, (2.6 / detail) * (0.76 + smoothing * 0.9));

  for (let entry = 0; entry < palette.length; entry++) {
    if (options.signal?.aborted) throw new Error('Cancelled');
    mask.fill(0);
    let pixels = 0;
    let minX = workWidth;
    let minY = workHeight;
    let maxX = 0;
    let maxY = 0;
    for (let pixel = 0; pixel < cleaned.length; pixel++) {
      if (cleaned[pixel] !== entry) continue;
      mask[pixel] = 1;
      pixels++;
      const x = pixel % workWidth;
      const y = Math.floor(pixel / workWidth);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (!pixels) {
      options.onProgress?.(44 + Math.round(((entry + 1) / palette.length) * 52));
      continue;
    }
    const loops = traceMask(mask, workWidth, workHeight);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const paths: string[] = [];
    let count = 0;
    for (const loop of loops) {
      if (loopArea(loop) < Math.max(2, minArea * (maxEdge / 1200))) continue;
      const reduced = simplify(loop, simplifyTolerance);
      if (reduced.length < 3) continue;
      paths.push(curves && reduced.length > 6 ? toCurvePath(reduced, scale, smoothing) : toPolygonPath(reduced, scale));
      count++;
    }
    if (count > 0) {
      const [r, g, b] = palette[entry].rgb;
      const colour = hex(r, g, b);
      shapes.push({
        d: paths.join(' '),
        fill: colour,
        // A hairline stroke in the same colour closes the anti-aliasing seam
        // between adjacent colour regions without adding a visible outline.
        stroke: colour,
        strokeWidth: Math.max(0.4, scale * 0.55),
        fillRule: 'evenodd',
        name: `Colour ${entry + 1} · ${colour}`,
      });
    }
    options.onProgress?.(44 + Math.round(((entry + 1) / palette.length) * 52));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  options.onProgress?.(97);
  const optimised = options.mergeLayers === false
    ? shapes
    : optimiseShapes(shapes, options.mergeTolerance ?? 3.5);
  options.onProgress?.(99);
  return {
    width: Math.round(outputWidth),
    height: Math.round((outputWidth * canvas.height) / canvas.width),
    background: undefined,
    shapes: optimised,
    title: 'Traced vector artwork',
    metadata: {
      generator: 'Scalmo vectorizer',
      colors: String(optimised.length),
      paths: String(optimised.length),
      source: 'raster trace',
      smoothing: smoothing.toFixed(2),
      merged: String(shapes.length - optimised.length),
    },
  };
}

/**
 * Merges same-paint contours and folds perceptually identical fills into one
 * layer. Fewer draw calls means the editor and EPS/SVG previews stay responsive
 * even on photographic traces, without touching the actual path geometry.
 */
export function optimiseShapes(shapes: VectorShape[], tolerance: number): VectorShape[] {
  const out: VectorShape[] = [];
  const groups: { rgb: [number, number, number]; index: number }[] = [];
  const limit = Math.max(0, tolerance) ** 2;
  for (const shape of shapes) {
    if (!shape.fill || shape.fill === 'none' || !shape.d) continue;
    const rgb = hexToRgb(shape.fill);
    const lab = rgbToLab(...rgb);
    let target = -1;
    for (const group of groups) {
      if (labDistance(lab, rgbToLab(...group.rgb)) <= limit) {
        target = group.index;
        break;
      }
    }
    if (target < 0) {
      groups.push({ rgb, index: out.length });
      out.push({ ...shape });
      continue;
    }
    const existing = out[target];
    existing.d = `${existing.d} ${shape.d}`.trim();
    existing.name = existing.name || shape.name;
  }
  return out;
}

/** Simple palette preview used by the vector tool. */
export function palettePreview(canvas: HTMLCanvasElement, count = 7): string[] {
  const small = makeCanvas(64, 64);
  const context = ctx2d(small);
  context.drawImage(canvas, 0, 0, 64, 64);
  const data = context.getImageData(0, 0, 64, 64).data;
  return medianCut(data, count).map(({ rgb }) => hex(...rgb));
}
