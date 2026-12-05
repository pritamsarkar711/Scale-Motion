/**
 * Raster → vector tracing.
 *
 * The pipeline is deliberately conservative about geometry: denoise, quantise
 * in perceptual Lab space, clean the label map, trace exact pixel boundaries,
 * simplify with RDP and fit smooth cubic segments. Every colour becomes an
 * editable path with even-odd holes — never an embedded bitmap.
 */
import { ctx2d, makeCanvas } from './image';
import { yieldToBrowser } from './performance';
import type { VectorDoc, VectorShape } from './vector';
import { pathBounds } from './vectorGeometry';

/**
 * Bilateral filter: smooths JPEG compression blocks and high-frequency noise
 * while preserving sharp edges. This is critical because JPEG blocking creates
 * false colour boundaries that confuse Lab quantisation and lead to spurious
 * vector paths along block edges.
 *
 * Parameters are tuned for the typical input sizes we encounter (icons up to
 * ~4 MP). The radius controls smoothing extent; sigmaSpace governs how strongly
 * edge proximity influences the blend.
 */
export function bilateralFilter(data: Uint8ClampedArray, width: number, height: number, radius = 1, colorSigma = 8): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  const kernelSize = radius * 2 + 1;
  const halfKernel = radius;
  // Pre-compute Gaussian weights for spatial distance
  const spatialWeights = new Float32Array(kernelSize * kernelSize);
  for (let ky = 0; ky < kernelSize; ky++) {
    for (let kx = 0; kx < kernelSize; kx++) {
      const dx = kx - halfKernel;
      const dy = ky - halfKernel;
      spatialWeights[ky * kernelSize + kx] = Math.exp(-(dx * dx + dy * dy) / (2 * radius * radius));
    }
  }
  // A 3x3 kernel is nine exponentials per pixel, which is most of the time this
  // filter spends. Anything under the contribution gate below can never be
  // added, so the colour weight is a table over a bounded integer range and
  // every rejected distance skips the lookup.
  const twoSigmaSquared = 2 * colorSigma * colorSigma;
  const colourLimit = Math.ceil(Math.log(1000) * twoSigmaSquared);
  const colourWeights = new Float32Array(colourLimit + 1);
  for (let step = 0; step <= colourLimit; step++) colourWeights[step] = Math.exp(-step / twoSigmaSquared);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const ci = (row + x) * 4;
      const cr = data[ci], cg = data[ci + 1], cb = data[ci + 2];
      let wr = 0, wg = 0, wb = 0, wt = 0;
      for (let ky = 0; ky < kernelSize; ky++) {
        const py = Math.min(height - 1, Math.max(0, y + ky - halfKernel));
        const neighbour = py * width;
        const spatialRow = ky * kernelSize;
        for (let kx = 0; kx < kernelSize; kx++) {
          const px = Math.min(width - 1, Math.max(0, x + kx - halfKernel));
          const pi = (neighbour + px) * 4;
          const dr = cr - data[pi];
          const dg = cg - data[pi + 1];
          const db = cb - data[pi + 2];
          const distance = dr * dr + dg * dg + db * db;
          const w = spatialWeights[spatialRow + kx] * (distance > colourLimit ? 0 : colourWeights[distance]);
          if (w > 0.001) {
            wr += data[pi] * w;
            wg += data[pi + 1] * w;
            wb += data[pi + 2] * w;
            wt += w;
          }
        }
      }
      if (wt > 0.001) {
        out[ci] = wr / wt;
        out[ci + 1] = wg / wt;
        out[ci + 2] = wb / wt;
      } else {
        out[ci] = cr;
        out[ci + 1] = cg;
        out[ci + 2] = cb;
      }
      out[ci + 3] = data[ci + 3];
    }
  }
  return out;
}

/**
 * Lightweight unsharp mask: sharpen details without amplifying JPEG noise.
 * Applied after the bilateral filter so noise stays suppressed while edges
 * get crisp.
 */
export function unsharpMask(data: Uint8ClampedArray, width: number, height: number, amount = 0.5, radius = 1): Uint8ClampedArray {
  const smoothed = new Uint8ClampedArray(data.length);
  const boxR = radius;
  const span = radius * 2 + 1;
  // Simple box blur as approximation of Gaussian
  const tmp = new Uint8ClampedArray(data.length);
  // Horizontal pass. Both passes are RGBA-strided: reading the blur buffer with
  // a packed-RGB index (as this used to) mostly sampled zeros, so the "mask"
  // subtracted nothing and the filter turned into a brightness boost.
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      let sr = 0, sg = 0, sb = 0;
      for (let k = -boxR; k <= boxR; k++) {
        const px = Math.min(width - 1, Math.max(0, x + k));
        const pi = row + px * 4;
        sr += data[pi]; sg += data[pi + 1]; sb += data[pi + 2];
      }
      const oi = row + x * 4;
      tmp[oi] = sr / span;
      tmp[oi + 1] = sg / span;
      tmp[oi + 2] = sb / span;
      tmp[oi + 3] = data[oi + 3];
    }
  }
  // Vertical pass → result in smoothed
  for (let y = 0; y < height; y++) {
    const oi = y * width * 4;
    for (let x = 0; x < width; x++) {
      const index = oi + x * 4;
      let sr = 0, sg = 0, sb = 0;
      for (let k = -boxR; k <= boxR; k++) {
        const py = Math.min(height - 1, Math.max(0, y + k));
        const ti = (py * width + x) * 4;
        sr += tmp[ti]; sg += tmp[ti + 1]; sb += tmp[ti + 2];
      }
      smoothed[index] = data[index] + amount * (data[index] - sr / span);
      smoothed[index + 1] = data[index + 1] + amount * (data[index + 1] - sg / span);
      smoothed[index + 2] = data[index + 2] + amount * (data[index + 2] - sb / span);
      smoothed[index + 3] = data[index + 3];
    }
  }
  return smoothed;
}

/**
 * Connected components analysis using union-find for element segmentation.
 * Groups contiguous pixels above a threshold into separate regions. Returns
 * a label map where each connected region gets a unique ID.
 *
 * This enables separating distinct objects within an image before tracing,
 * so users get truly independent editable elements instead of one merged blob.
 */
export function connectedComponents(labelMap: Uint8Array, width: number, height: number, minArea: number): Map<number, number[]> {
  const parent = new Int32Array(width * height);
  const size = new Int32Array(width * height).fill(1);

  function find(i: number): number {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  }

  function union(a: number, b: number) {
    let ra = find(a), rb = find(b);
    if (ra === rb) return;
    if (size[ra] < size[rb]) { const t = ra; ra = rb; rb = t; }
    parent[rb] = ra;
    size[ra] += size[rb];
  }

  // Initialize all foreground pixels as their own component
  for (let i = 0; i < parent.length; i++) {
    if (labelMap[i]) parent[i] = i;
    else parent[i] = -1;
  }

  // Union adjacent foreground pixels
  for (let y = 1; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (!labelMap[idx]) continue;
      if (labelMap[idx - 1]) union(idx, idx - 1); // left
      if (labelMap[idx - width]) union(idx, idx - width); // top
    }
  }

  // Collect components
  const components = new Map<number, number[]>();
  for (let i = 0; i < parent.length; i++) {
    if (parent[i] < 0) continue;
    const root = find(i);
    if (size[root] < minArea) continue;
    let arr = components.get(root);
    if (!arr) { arr = []; components.set(root, arr); }
    arr.push(i);
  }

  return components;
}

/**
 * Time-sliced yielding: scan rows freely, then hand the frame back once the
 * slice budget is spent. Yielding on every row would add seconds of timer
 * clamp overhead on a 4 MP raster.
 */
function createYielder(intervalMs = 10): () => Promise<void> {
  let last = performance.now();
  return async () => {
    const now = performance.now();
    if (now - last < intervalMs) return;
    last = now;
    await yieldToBrowser();
  };
}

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
  /** Close one-pixel breaks in fine line art before tracing. */
  closeGaps?: boolean;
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

/**
 * Seed the palette from a coarse Lab histogram.
 *
 * Plain median cut split by pixel count, so a small but visually essential
 * colour (the black eyes in a mascot, a brand accent) was averaged into a
 * neighbouring dark tone. Weighted farthest-point seeding keeps dominant tones
 * while guaranteeing that distinct minority colours receive a palette slot.
 */
export function seedPalette(data: Uint8ClampedArray, maxColors: number): Sample[] {
  const target = Math.max(2, maxColors);
  const bins = 16;
  const counts = new Uint32Array(bins * bins * bins);
  const sumsR = new Float64Array(counts.length);
  const sumsG = new Float64Array(counts.length);
  const sumsB = new Float64Array(counts.length);
  const pixelCount = data.length / 4;
  const stride = Math.max(1, Math.floor(pixelCount / 65000));
  let samples = 0;
  for (let index = 0; index < data.length; index += stride * 4) {
    if (data[index + 3] < 32) continue;
    const r = data[index];
    const g = data[index + 1];
    const b = data[index + 2];
    const bin = ((r >> 4) * bins + (g >> 4)) * bins + (b >> 4);
    counts[bin]++;
    sumsR[bin] += r;
    sumsG[bin] += g;
    sumsB[bin] += b;
    samples++;
  }
  if (!samples) return [{ rgb: [255, 255, 255], lab: rgbToLab(255, 255, 255), count: 1 }];

  const candidates: Sample[] = [];
  for (let bin = 0; bin < counts.length; bin++) {
    const count = counts[bin];
    if (!count) continue;
    const rgb: [number, number, number] = [sumsR[bin] / count, sumsG[bin] / count, sumsB[bin] / count];
    candidates.push({ rgb, lab: rgbToLab(...rgb), count });
  }
  // Ignore single-pixel noise bins, but keep small brand marks.
  const floor = Math.max(2, Math.round(samples * 0.00025));
  let first = 0;
  for (let index = 1; index < candidates.length; index++) {
    if (candidates[index].count > candidates[first].count) first = index;
  }
  const chosen = new Uint8Array(candidates.length);
  chosen[first] = 1;
  const selected = [first];
  const nearest = new Float64Array(candidates.length).fill(Infinity);
  const update = (index: number) => {
    for (let other = 0; other < candidates.length; other++) {
      const distance = labDistance(candidates[other].lab, candidates[index].lab);
      if (distance < nearest[other]) nearest[other] = distance;
    }
  };
  update(first);
  while (selected.length < target) {
    let best = -1;
    let bestScore = 0;
    for (let index = 0; index < candidates.length; index++) {
      if (chosen[index] || candidates[index].count < floor) continue;
      const score = candidates[index].count * Math.sqrt(nearest[index]);
      if (score > bestScore) {
        bestScore = score;
        best = index;
      }
    }
    if (best < 0) break;
    chosen[best] = 1;
    selected.push(best);
    update(best);
  }
  return selected
    .map((index) => candidates[index])
    .sort((a, b) => b.count - a.count);
}

/**
 * Samples a flat concept raster into a locked palette.
 *
 * Concept documents can use semi-transparent shapes. Reading their raw fill
 * values misses the composited tones (a cream cup on a cream backdrop, for
 * example) and the tracer then flattens them into the background. Sampling the
 * rendered concept keeps those subtle shapes as real, editable colours.
 */
export function paletteFromCanvas(canvas: HTMLCanvasElement, maxColors: number): string[] {
  const context = ctx2d(canvas);
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const palette = refinePalette(data, seedPalette(data, Math.max(2, Math.round(maxColors))));
  return palette.map((entry) => hex(entry.rgb[0], entry.rgb[1], entry.rgb[2]));
}

/** Refine histogram seeds with a few Lab k-means passes. */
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
 * Drop palette entries that are simply a light blend between a real colour and
 * the flat backdrop. Anti-aliased rims otherwise become a grey halo layer
 * around line art and logotypes.
 */
function dropEdgeBlends(palette: Sample[], backgroundLab: [number, number, number] | null): Sample[] {
  if (!backgroundLab || palette.length < 2) return palette;
  const kept = palette.filter((entry) => {
    const toBackdrop = Math.sqrt(labDistance(entry.lab, backgroundLab));
    if (toBackdrop < 2) return false;
    let nearest = Infinity;
    for (const other of palette) {
      if (other === entry) continue;
      const distance = Math.sqrt(labDistance(entry.lab, other.lab));
      if (distance < nearest) nearest = distance;
    }
    if (!Number.isFinite(nearest)) return true;
    const blend = nearest / (nearest + toBackdrop);
    const chroma = Math.hypot(entry.lab[1], entry.lab[2]);
    // A near-neutral, light rim colour is almost certainly anti-aliasing.
    // Tinted highlights (a pink reflection on a red apple) and darker greys
    // are real paint and stay in the palette.
    return !(blend > 0.55 && chroma < 6 && toBackdrop < 35);
  });
  return kept.length ? kept : palette;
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
  const strict = (tolerance * 0.4) ** 2;

  // Nearest border colour is looked up through a small quantised RGB table.
  // Scanning every border sample for every pixel is O(pixels × samples); this
  // keeps the result while reducing the inner loop to a single array read.
  const BORDER_BITS = 5;
  const BORDER_SHIFT = 8 - BORDER_BITS;
  const BORDER_SIDE = 1 << BORDER_BITS;
  const nearestBorder = new Uint16Array(BORDER_SIDE ** 3);
  const centre = (cell: number) => (cell << BORDER_SHIFT) + (1 << (BORDER_SHIFT - 1));
  for (let rq = 0; rq < BORDER_SIDE; rq++) {
    for (let gq = 0; gq < BORDER_SIDE; gq++) {
      for (let bq = 0; bq < BORDER_SIDE; bq++) {
        let best = 0;
        let bestDistance = Infinity;
        const r = centre(rq);
        const g = centre(gq);
        const b = centre(bq);
        for (let c = 0, index = 0; c < border.length; c += 3, index++) {
          const rr = r - border[c];
          const gg = g - border[c + 1];
          const bb = b - border[c + 2];
          const dd = rr * rr * 0.3 + gg * gg * 0.59 + bb * bb * 0.11;
          if (dd < bestDistance) {
            bestDistance = dd;
            best = index;
          }
        }
        nearestBorder[(rq << (BORDER_BITS * 2)) | (gq << BORDER_BITS) | bq] = best;
      }
    }
  }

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
      if (d > strict) {
        const key =
          ((data[p] >> BORDER_SHIFT) << (BORDER_BITS * 2)) |
          ((data[p + 1] >> BORDER_SHIFT) << BORDER_BITS) |
          (data[p + 2] >> BORDER_SHIFT);
        const c = nearestBorder[key] * 3;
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
    // A soft studio edge around a white product can be only a few levels deep.
    // A low barrier stops the flood at that silhouette; a high one leaked
    // straight into the cup body and left only its shadows.
    if (background[i] || distance[i] > high || edges[i] > 6) return;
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

  // Enclosed backdrop regions (letter counters, handle openings) never touch
  // the frame, so the border flood cannot reach them. Grow components of
  // pixels that match the local backdrop field and remove those components.
  // This also cleans leftover strips when a strong edge barrier stops the
  // flood. The threshold is deliberately stricter than the cut-out tolerance.
  const minInterior = Math.max(4, Math.round(width * height * 0.00002));
  const interiorSeen = new Uint8Array(width * height);
  for (let i = 0; i < background.length; i++) {
    if (background[i] || interiorSeen[i] || distance[i] >= strict) continue;
    let head3 = 0;
    let tail3 = 0;
    queue[tail3++] = i;
    interiorSeen[i] = 1;
    let touchesFrame = false;
    while (head3 < tail3) {
      const j = queue[head3++];
      const x = j % width;
      const y = (j / width) | 0;
      if (x === 0 || y === 0 || x + 1 === width || y + 1 === height) touchesFrame = true;
      if (x > 0 && !interiorSeen[j - 1] && !background[j - 1] && distance[j - 1] < strict) {
        interiorSeen[j - 1] = 1;
        queue[tail3++] = j - 1;
      }
      if (x + 1 < width && !interiorSeen[j + 1] && !background[j + 1] && distance[j + 1] < strict) {
        interiorSeen[j + 1] = 1;
        queue[tail3++] = j + 1;
      }
      if (y > 0 && !interiorSeen[j - width] && !background[j - width] && distance[j - width] < strict) {
        interiorSeen[j - width] = 1;
        queue[tail3++] = j - width;
      }
      if (y + 1 < height && !interiorSeen[j + width] && !background[j + width] && distance[j + width] < strict) {
        interiorSeen[j + width] = 1;
        queue[tail3++] = j + width;
      }
    }
    // Tiny specks are usually compression noise or a highlight, not a real
    // opening. A component that reaches the frame was stopped by a silhouette
    // edge, so the flood deliberately kept it: pale petals, white products and
    // cream paper all touch the frame and must not be erased. Only enclosed
    // regions (letter counters, handle openings) are background.
    if (!touchesFrame && tail3 >= minInterior) {
      for (let k = 0; k < tail3; k++) background[queue[k]] = 1;
    }
  }

  // Distance from the flooded backdrop. The old version dropped every pixel
  // within a 4-5px skin, which erased handles, glasses, stems and other thin
  // but real details. Keep the silhouette intact and only trim the thin
  // anti-aliased seam whose colour is still close to the backdrop.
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
  const guard = Math.max(1.5, Math.min(width, height) * 0.0016);
  const mask = new Uint8Array(width * height);
  let keptPixels = 0;
  let removedPixels = 0;
  let tintedPixels = 0;
  for (let i = 0; i < mask.length; i++) {
    // A pixel belongs to the background if the flood reached it, or if it is
    // a one/two-pixel blend of backdrop colour on the silhouette edge. Colour
    // is the deciding factor, not thickness, so thin subject details survive.
    const fringe = !background[i] && dist[i] <= guard && distance[i] < high;
    const solid = !background[i] && !fringe;
    mask[i] = solid ? 0 : 1;
    if (solid) keptPixels++;
    else {
      removedPixels++;
      // Pixels a little away from the modelled backdrop are paint the flood
      // ate, not paper. A pale watercolour petal blends into white at its edge
      // but its body is still several ΔE tinted; counting these catches a
      // cut-out that is quietly deleting the subject.
      if (distance[i] > strict * 0.6) tintedPixels++;
    }
  }
  // A cut-out that removes almost everything or almost nothing is not useful;
  // fall back to the flat-colour path (or no removal) instead of a blank doc.
  if (keptPixels < width * height * 0.015 || keptPixels > width * height * 0.85) return null;
  // If a meaningful share of the removed area is tinted, the flood leaked
  // through a soft silhouette (watercolour, white-on-white, a cream product on
  // cream paper). Keeping the frame is far better than shipping a shredded
  // subject, so let the caller trace the full picture instead. A real studio
  // sweep stays well under this share; its removed area is paper and shadow.
  if (removedPixels && tintedPixels / removedPixels > 0.1) return null;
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

/**
 * Corner-preserving Chaikin smoothing for a closed contour.
 *
 * A plain Chaikin pass turns every stair-step into another soft stair-step;
 * two passes plus a wide-span corner test removes the pixel staircase without
 * rounding the deliberate corners of letters and logos. The wide span is the
 * key: a staircase reverses direction over a few pixels, while a real corner
 * keeps turning over the same distance.
 */
export function smoothContour(points: Point[], passes = 1, sharpAngle = 1.2): Point[] {
  if (points.length < 8) return points;
  let current = points;
  const rounds = Math.max(0, Math.min(3, Math.round(passes)));
  for (let pass = 0; pass < rounds; pass++) {
    const n = current.length;
    if (n < 8) break;
    const reach = Math.max(2, Math.min(5, Math.floor(n / 12)));
    const next: Point[] = [];
    for (let i = 0; i < n; i++) {
      const before = current[(i - reach + n) % n];
      const prev = current[(i - 1 + n) % n];
      const cur = current[i];
      const after = current[(i + 1) % n];
      const beyond = current[(i + reach) % n];
      const inX = cur.x - before.x;
      const inY = cur.y - before.y;
      const outX = beyond.x - cur.x;
      const outY = beyond.y - cur.y;
      const turn = Math.abs(Math.atan2(inX * outY - inY * outX, inX * outX + inY * outY));
      // Cut the incoming corner, keep a genuine sharp corner, then cut the
      // outgoing corner. This is a closed-cycle Chaikin edge pair.
      next.push({ x: cur.x * 0.75 + prev.x * 0.25, y: cur.y * 0.75 + prev.y * 0.25 });
      if (turn > sharpAngle) next.push({ x: cur.x, y: cur.y });
      next.push({ x: cur.x * 0.75 + after.x * 0.25, y: cur.y * 0.75 + after.y * 0.25 });
    }
    current = next;
  }
  return current;
}

/** Morphological closing (dilate then erode) for one-pixel line breaks. */
export function closeMask(mask: Uint8Array, width: number, height: number, radius = 1): Uint8Array {
  const r = Math.max(0, Math.min(2, Math.round(radius)));
  if (!r) return mask;
  const grown = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      for (let oy = -r; oy <= r; oy++) {
        const ny = y + oy;
        if (ny < 0 || ny >= height) continue;
        for (let ox = -r; ox <= r; ox++) {
          const nx = x + ox;
          if (nx >= 0 && nx < width) grown[ny * width + nx] = 1;
        }
      }
    }
  }
  const closed = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let solid = true;
      for (let oy = -r; oy <= r && solid; oy++) {
        const ny = y + oy;
        if (ny < 0 || ny >= height) continue;
        for (let ox = -r; ox <= r; ox++) {
          const nx = x + ox;
          if (nx < 0 || nx >= width) continue;
          if (!grown[ny * width + nx]) { solid = false; break; }
        }
      }
      if (solid) closed[y * width + x] = 1;
    }
  }
  return closed;
}

/** Closed contour of a pixel mask via directed boundary edges. */
async function traceMask(
  mask: Uint8Array,
  width: number,
  height: number,
  yieldSoon: () => Promise<void>,
): Promise<Point[][]> {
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
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (!mask[row + x]) continue;
      const above = y > 0 && mask[row - width + x];
      const below = y < height - 1 && mask[row + width + x];
      const left = x > 0 && mask[row + x - 1];
      const right = x < width - 1 && mask[row + x + 1];
      if (!above) push(x, y, x + 1, y);
      if (!right) push(x + 1, y, x + 1, y + 1);
      if (!below) push(x + 1, y + 1, x, y + 1);
      if (!left) push(x, y + 1, x, y);
    }
    // A 4 MP mask otherwise occupies the main thread for hundreds of ms.
    if ((y & 15) === 15) await yieldSoon();
  }

  const loops: Point[][] = [];
  const visited = new Uint8Array(edgeTo.length);
  let walked = 0;
  for (const [startKey, firstEdges] of outgoing) {
    for (const firstEdge of firstEdges) {
      if ((++walked & 63) === 0) await yieldSoon();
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
 * Centripetal Catmull-Rom → cubic Bezier with corner preservation.
 *
 * Smooth runs become cubics whose control arms follow the local chord lengths,
 * so uneven samples do not overshoot or form loops. A turn sharper than ~45°
 * stays a straight line, which protects letters, logos and geometric marks.
 * Exported for the engine QA harness.
 */
export function curvePath(points: Point[], scale: number, smoothing = 0.55): string {
  const n = points.length;
  if (n < 5) return toPolygonPath(points, scale);
  const cornerThreshold = 0.62 + smoothing * 0.34;
  const tension = 0.34 + smoothing * 0.08;
  const parts: string[] = [`M${(points[0].x * scale).toFixed(1)} ${(points[0].y * scale).toFixed(1)}`];

  const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
  const vector = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y });

  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    const inX = p_axis(p1.x - p0.x, p1.y - p0.y);
    const outX = p_axis(p2.x - p1.x, p2.y - p1.y);
    const turn = Math.abs(Math.atan2(inX.x * outX.y - inX.y * outX.x, inX.x * outX.x + inX.y * outX.y));
    if (turn > cornerThreshold) {
      parts.push(`L${(p2.x * scale).toFixed(1)} ${(p2.y * scale).toFixed(1)}`);
      continue;
    }

    const d1 = distance(p0, p1);
    const d2 = distance(p1, p2);
    const d3 = distance(p2, p3);
    let c1 = { x: p1.x + (p2.x - p0.x) / 6, y: p1.y + (p2.y - p0.y) / 6 };
    let c2 = { x: p2.x - (p2.x - p0.x) / 6, y: p2.y - (p2.y - p0.y) / 6 };

    if (d1 > 1e-4 && d2 > 1e-4 && d3 > 1e-4) {
      // Non-uniform (centripetal) Catmull-Rom tangents. The square-root
      // parameterisation is the standard cure for overshoot on unevenly
      // spaced contour samples.
      const t0 = 0;
      const t1 = Math.sqrt(d1);
      const t2 = t1 + Math.sqrt(d2);
      const t3 = t2 + Math.sqrt(d3);
      const v10 = vector(p0, p1);
      const v20 = vector(p0, p2);
      const v21 = vector(p1, p2);
      const v31 = vector(p1, p3);
      const v32 = vector(p2, p3);
      const m1 = {
        x: v10.x / (t1 - t0) - v20.x / (t2 - t0) + v21.x / (t2 - t1),
        y: v10.y / (t1 - t0) - v20.y / (t2 - t0) + v21.y / (t2 - t1),
      };
      const m2 = {
        x: v21.x / (t2 - t1) - v31.x / (t3 - t1) + v32.x / (t3 - t2),
        y: v21.y / (t2 - t1) - v31.y / (t3 - t1) + v32.y / (t3 - t2),
      };
      const span = (t2 - t1) / 3;
      c1 = { x: p1.x + m1.x * span, y: p1.y + m1.y * span };
      c2 = { x: p2.x - m2.x * span, y: p2.y - m2.y * span };
    }

    // A tangent that travels farther than the chord is the usual source of
    // little loops around tight curves. Clamp each arm independently.
    const maxArm = Math.max(1e-4, d2 * tension);
    const clampArm = (anchor: Point, control: Point) => {
      const arm = vector(anchor, control);
      const length = Math.hypot(arm.x, arm.y);
      if (length <= maxArm || length === 0) return control;
      return { x: anchor.x + (arm.x / length) * maxArm, y: anchor.y + (arm.y / length) * maxArm };
    };
    c1 = clampArm(p1, c1);
    c2 = clampArm(p2, c2);

    parts.push(
      `C${(c1.x * scale).toFixed(1)} ${(c1.y * scale).toFixed(1)} ${(c2.x * scale).toFixed(1)} ${(c2.y * scale).toFixed(1)} ${(p2.x * scale).toFixed(1)} ${(p2.y * scale).toFixed(1)}`,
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
  const parts = points.map((p, index) => `${index === 0 ? 'M' : 'L'}${(p.x * scale).toFixed(1)} ${(p.y * scale).toFixed(1)}`);
  return `${parts.join(' ')} Z`;
}

async function majoritySmooth(
  labels: Int16Array,
  width: number,
  height: number,
  colorCount: number,
  yieldSoon: () => Promise<void>,
  onProgress?: (percent: number) => void,
): Promise<Int16Array> {
  const out = new Int16Array(labels);
  // Labels are in [-1, colorCount). A small dense histogram is dramatically
  // faster than allocating a Map for every pixel (the old hot path).
  const counts = new Uint8Array(colorCount + 1);
  const rowStep = Math.max(32, Math.round(height / 12));
  for (let startY = 1; startY < height - 1; startY += rowStep) {
    const endY = Math.min(height - 1, startY + rowStep);
    for (let y = startY; y < endY; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const index = row + x;
        const own = labels[index];
        // Flat interiors are already stable. Skipping them avoids millions of
        // histogram clear/fill cycles on poster-sized rasters.
        if (
          labels[index - 1] === own && labels[index + 1] === own &&
          labels[index - width] === own && labels[index + width] === own &&
          labels[index - width - 1] === own && labels[index - width + 1] === own &&
          labels[index + width - 1] === own && labels[index + width + 1] === own
        ) continue;
        counts.fill(0);
        for (let oy = -1; oy <= 1; oy++) {
          const neighborRow = (y + oy) * width;
          for (let ox = -1; ox <= 1; ox++) counts[labels[neighborRow + x + ox] + 1]++;
        }
        let best = own;
        let bestCount = counts[own + 1];
        for (let value = -1; value < colorCount; value++) {
          const count = counts[value + 1];
          if (count > bestCount) {
            best = value;
            bestCount = count;
          }
        }
        // Only overwrite an isolated pixel; a 6-of-9 majority preserves edges.
        if (best !== own && bestCount >= 6) out[index] = best;
      }
    }
    onProgress?.(Math.round((Math.min(endY, height - 2) / Math.max(1, height - 2)) * 100));
    await yieldSoon();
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
  const closeGaps = Boolean(options.closeGaps);
  const removeBackground = Boolean(options.removeBackground);

  // Small bitmaps (icon sheets, logos) trace into mush at native size because
  // minArea is measured in pixels. Upscale them before quantising so strokes
  // keep their shape; large photos still only ever downscale.
  const longest = Math.max(canvas.width, canvas.height);
  const fit = maxEdge / longest;
  const boost = Math.max(1, Math.min(3, 1500 / longest));
  const ratio = fit < 1 ? fit : Math.min(fit, boost);
  const workWidth = Math.max(1, Math.round(canvas.width * ratio));
  const workHeight = Math.max(1, Math.round(canvas.height * ratio));
  const work = makeCanvas(workWidth, workHeight);
  const workCtx = ctx2d(work);
  workCtx.imageSmoothingEnabled = true;
  workCtx.imageSmoothingQuality = 'high';
  workCtx.drawImage(canvas, 0, 0, workWidth, workHeight);
  options.onProgress?.(10);
  const data = workCtx.getImageData(0, 0, workWidth, workHeight).data;

  // Preprocessing pass: reduce JPEG compression artifacts and enhance edge
  // contrast so Lab quantisation clusters real colours instead of block-boundary
  // artefacts. Small images (< 500 px) skip this to keep performance snappy.
  if (workWidth > 500 && workHeight > 500) {
    // Sharpening is what makes a logo crisp, and on a photograph it hardens
    // every pixel step into a contour: the trace comes back heavy and
    // saw-toothed. High-detail runs are photographs, so they get a light touch.
    const clean = bilateralFilter(data, workWidth, workHeight, 1, 6);
    // Two seconds of filter work in one block is long enough for the window to
    // look frozen, so the UI gets a paint between the passes.
    await yieldToBrowser();
    const sharpened = unsharpMask(clean, workWidth, workHeight, detail >= 2 ? 0.12 : 0.4, 1);
    for (let i = 0; i < sharpened.length; i++) data[i] = sharpened[i];
    options.onProgress?.(12);
    await yieldToBrowser();
  }

  let transparentSource = false;
  for (let alpha = 3; alpha < data.length; alpha += 4) {
    if (data[alpha] < 250) {
      transparentSource = true;
      break;
    }
  }

  // The background mask is only trustworthy when the border is a flat, single
  // colour. A landscape's sky/hill or a full-bleed illustration touches every
  // edge; flooding those regions used to delete half the artwork.
  let cutout: Uint8Array | null = null;

  // Border colour is the most reliable background sample for logos and cut-outs.
  let backgroundLab: [number, number, number] | null = null;
  let backgroundRgb: [number, number, number] | null = null;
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
      if (variance / count < 34 ** 2) {
        backgroundLab = rgbToLab(...mean);
        backgroundRgb = mean;
      }
    }
  }
  if (removeBackground && backgroundLab) {
    cutout = backgroundMaskAt(data, workWidth, workHeight, options.backgroundTolerance ?? 26);
    // If the mask rejected the cut-out (too much or too little subject), do not
    // fall back to global colour removal: that erased cream panels and white
    // products that share the page colour. Trace the full frame instead.
    if (!cutout) {
      backgroundLab = null;
      backgroundRgb = null;
    }
  }

  // Build the palette from the subject only when a cut-out is in use. Otherwise
  // a large plain backdrop would consume most of the colour slots and leave the
  // product with only one or two usable tones.
  let paletteSource = data;
  if (cutout) {
    const visible = new Uint8ClampedArray(data);
    let visiblePixels = 0;
    for (let i = 0, pixel = 0; i < visible.length; i += 4, pixel++) {
      if (cutout[pixel]) {
        visible[i + 3] = 0;
        continue;
      }
      const x = pixel % workWidth;
      const y = (pixel / workWidth) | 0;
      // Drop the one-pixel anti-aliased rim when sampling the palette. Those
      // blend pixels would otherwise become a separate grey/brown layer along
      // every edge, inflating the trace and putting a halo around line art.
      const rim = x === 0 || y === 0 || x + 1 === workWidth || y + 1 === workHeight
        || cutout[pixel - 1] || cutout[pixel + 1] || cutout[pixel - workWidth] || cutout[pixel + workWidth];
      if (rim) {
        visible[i + 3] = 0;
        continue;
      }
      visiblePixels++;
    }
    // Thin one-pixel artwork has no interior to sample; keep the full subject
    // so the palette is never empty.
    if (visiblePixels > workWidth * workHeight * 0.002) paletteSource = visible;
  }

  let palette: Sample[];
  if (options.palette?.length) {
    palette = options.palette.slice(0, colors).map((value) => {
      const rgb = hexToRgb(value);
      return { rgb, lab: rgbToLab(...rgb), count: 1 };
    });
  } else {
    const refined = refinePalette(paletteSource, seedPalette(paletteSource, colors));
    if (cutout && backgroundLab && backgroundRgb && refined.length) {
      // Keep the exact backdrop tone available to the subject. A white cup or
      // sticker interior is the same colour as the removed page, and quantising
      // it to the nearest grey made product cut-outs look dirty.
      let closest = 0;
      for (let index = 1; index < refined.length; index++) {
        if (labDistance(refined[index].lab, backgroundLab) < labDistance(refined[closest].lab, backgroundLab)) closest = index;
      }
      if (labDistance(refined[closest].lab, backgroundLab) > 3) {
        refined[closest] = { rgb: backgroundRgb, lab: backgroundLab, count: Math.max(1, refined[closest].count) };
      }
    }
    // Edge-blend removal is only for a backdrop that will be cut away. With a
    // real cut-out mask, a white product or sticker fill is subject colour and
    // must stay in the palette.
    palette = cutout ? refined : dropEdgeBlends(refined, backgroundLab);
  }
  if (options.signal?.aborted) throw new Error('Cancelled');
  options.onProgress?.(28);

  const yieldSoon = createYielder();
  const labels = new Int16Array(workWidth * workHeight);
  const tolerance = (options.backgroundTolerance ?? 26) ** 2;
  const labelCache = new Map<number, number>();
  const nearestLabel = (lab: [number, number, number]) => {
    let best = 0;
    let bestDistance = Infinity;
    for (let entry = 0; entry < palette.length; entry++) {
      const distance = labDistance(lab, palette[entry].lab);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = entry;
      }
    }
    return best;
  };
  const classify = (r: number, g: number, b: number) => {
    const lab = rgbToLab(r, g, b);
    // When a cut-out exists, the flood-fill mask alone decides what is
    // background. Re-checking the backdrop colour globally erased enclosed
    // whites such as a white cup or the inside of a sticker.
    if (!cutout && backgroundLab && labDistance(lab, backgroundLab) < tolerance) return -1;
    return nearestLabel(lab);
  };
  // Per-label bounds let the colour masks skip empty regions instead of
  // sweeping the whole canvas once per palette entry.
  const bounds = new Int32Array(palette.length * 4);
  for (let entry = 0; entry < palette.length; entry++) {
    bounds[entry * 4] = workWidth;
    bounds[entry * 4 + 1] = workHeight;
    bounds[entry * 4 + 2] = -1;
    bounds[entry * 4 + 3] = -1;
  }
  const rowStep = Math.max(16, Math.round(workHeight / 14));
  for (let startY = 0; startY < workHeight; startY += rowStep) {
    const endY = Math.min(workHeight, startY + rowStep);
    for (let y = startY; y < endY; y++) {
      const row = y * workWidth;
      let index = row * 4;
      for (let x = 0; x < workWidth; x++, index += 4) {
        const pixel = row + x;
        if (data[index + 3] < 32) {
          labels[pixel] = -1;
          continue;
        }
        if (cutout?.[pixel]) {
          labels[pixel] = -1;
          continue;
        }
        const r = data[index];
        const g = data[index + 1];
        const b = data[index + 2];
        // Flat concept art repeats a handful of RGB values millions of times.
        // Classify each distinct colour once instead of converting it to Lab
        // (and searching the palette) for every pixel.
        const key = (r << 16) | (g << 8) | b;
        let label = labelCache.get(key);
        if (label === undefined) {
          label = classify(r, g, b);
          // Photographic sources can contain hundreds of thousands of unique
          // RGB values. Cap the exact-colour cache so it cannot grow without
          // bound; flat vector concepts stay far below this limit.
          if (labelCache.size < 150_000) labelCache.set(key, label);
        }
        labels[pixel] = label;
        if (label >= 0) {
          const box = label * 4;
          if (x < bounds[box]) bounds[box] = x;
          if (y < bounds[box + 1]) bounds[box + 1] = y;
          if (x > bounds[box + 2]) bounds[box + 2] = x;
          if (y > bounds[box + 3]) bounds[box + 3] = y;
        }
      }
    }
    options.onProgress?.(28 + Math.round((endY / workHeight) * 12));
    await yieldSoon();
  }
  options.onProgress?.(40);
  if (options.signal?.aborted) throw new Error('Cancelled');

  const cleaned = smooth
    ? await majoritySmooth(labels, workWidth, workHeight, palette.length, yieldSoon, (percent) => {
        options.onProgress?.(40 + Math.round(percent * 0.08));
      })
    : labels;
  options.onProgress?.(48);

  if (options.signal?.aborted) throw new Error('Cancelled');
  const outputWidth = options.outputWidth ?? canvas.width;
  const scale = outputWidth / workWidth;
  const shapes: VectorShape[] = [];
  // Every traced contour competes for one complexity budget. A 10 MP photo
  // quantised to 24 colours can otherwise emit hundreds of thousands of
  // specks: a 10 MB SVG that stalls editors and GPUs. Rank contours by area
  // (big readable shapes win) and stop once the budget is spent.
  const candidates: { entry: number; points: Point[]; area: number }[] = [];
  const mask = new Uint8Array(workWidth * workHeight);
  // Detail raises the sampling tolerance: tighter geometry, more nodes.
  // Smoothing stretches that tolerance and softens corners, which removes
  // the sawtooth chains that made traces look fragmented at print sizes.
  const smoothing = Math.max(0, Math.min(1, options.smoothing ?? 0.55));
  // Smoothing does the de-staircasing, so simplification can stay tighter:
  // the curve fit receives clean samples instead of chunky pixel corners.
  // A photographic trace is the exception. Its boundaries are pixel staircases
  // by construction, and a sub-pixel tolerance hands every step to the curve
  // fit, which then reads them as corners and emits straight segments.
  const staircase = detail >= 2 ? Math.max(1, Math.max(workWidth, workHeight) / 900) : 1;
  const simplifyTolerance = Math.max(0.28, Math.min(2.4, (2.15 / detail) * (0.7 + smoothing * 0.75) * staircase));
  // Photographs have no corners to protect, and a pixel staircase only reads
  // as a corner to the curve fit, which then gives up and draws straight
  // segments. Extra smoothing rounds the steps instead.
  const smoothPasses = detail >= 2 ? 2 : smoothing >= 0.62 ? 2 : smoothing >= 0.18 ? 1 : 0;
  const sharpAngle = 0.86 + smoothing * 0.5;

  for (let entry = 0; entry < palette.length; entry++) {
    if (options.signal?.aborted) throw new Error('Cancelled');
    mask.fill(0);
    // Majority smoothing can move a boundary pixel one step outside the
    // original label bounds, so pad the scan by one pixel.
    const minX = Math.max(0, bounds[entry * 4] - 1);
    const minY = Math.max(0, bounds[entry * 4 + 1] - 1);
    const maxX = Math.min(workWidth - 1, bounds[entry * 4 + 2] + 1);
    const maxY = Math.min(workHeight - 1, bounds[entry * 4 + 3] + 1);
    let pixels = 0;
    if (maxX >= minX && maxY >= minY) {
      for (let y = minY; y <= maxY; y++) {
        const row = y * workWidth;
        for (let x = minX; x <= maxX; x++) {
          const pixel = row + x;
          if (cleaned[pixel] !== entry) continue;
          mask[pixel] = 1;
          pixels++;
        }
        if ((y & 15) === 15) await yieldSoon();
      }
    }
    if (!pixels) {
      options.onProgress?.(48 + Math.round(((entry + 1) / palette.length) * 48));
      continue;
    }
    const tracedMask = closeGaps ? closeMask(mask, workWidth, workHeight, 1) : mask;
    const loops = await traceMask(tracedMask, workWidth, workHeight, yieldSoon);
    await yieldSoon();
    for (const loop of loops) {
      // Scale the floor with the working edge, but not so aggressively that
      // legitimate thin strokes disappear at 2K/3K trace resolutions.
      const area = loopArea(loop);
      if (area < Math.max(2, minArea * (maxEdge / 2000))) continue;
      const softened = smoothPasses ? smoothContour(loop, smoothPasses, sharpAngle) : loop;
      const reduced = simplify(softened, simplifyTolerance);
      if (reduced.length < 3) continue;
      candidates.push({ entry, points: reduced, area });
    }
    options.onProgress?.(48 + Math.round(((entry + 1) / palette.length) * 48));
    await yieldSoon();
  }

  // A traced photograph is judged on its edges, not on how many pixels it
  // reproduces: past a few tens of thousands of nodes the file stalls editors
  // and the extra anchors only re-draw the sawtooth they are meant to remove.
  const nodeBudget = Math.max(24_000, Math.min(64_000, Math.round(outputWidth * outputWidth * 0.02)));
  candidates.sort((a, b) => b.area - a.area);
  const keptByEntry = new Map<number, Point[][]>();
  const overflowByEntry = new Map<number, Point[][]>();
  let nodes = 0;
  // The overflow gets its own half-budget, so a busy photograph degrades into
  // coarser detail rather than losing its detail outright.
  const overflowBudget = Math.round(nodeBudget * 0.5);
  let overflowNodes = 0;
  for (const candidate of candidates) {
    if (nodes < nodeBudget) {
      const bucket = keptByEntry.get(candidate.entry);
      if (bucket) bucket.push(candidate.points);
      else keptByEntry.set(candidate.entry, [candidate.points]);
      nodes += candidate.points.length;
      continue;
    }
    // Past the budget this loop used to `break`, which silently deleted every
    // remaining contour — and because candidates are sorted largest-first,
    // those were always the smallest elements: eyelashes, grain, the far side
    // of a fence. Element count is what a trace is judged on, so nothing is
    // thrown away now. Instead each leftover is re-simplified hard and parked
    // in a separate details path, which costs anchors but keeps the shape.
    if (overflowNodes >= overflowBudget) continue;
    const coarse = simplify(candidate.points, Math.max(1.5, simplifyTolerance * 4));
    if (coarse.length < 3) continue;
    const over = overflowByEntry.get(candidate.entry);
    if (over) over.push(coarse);
    else overflowByEntry.set(candidate.entry, [coarse]);
    overflowNodes += coarse.length;
  }
  candidates.length = 0;
  for (let entry = 0; entry < palette.length; entry++) {
    const bucket = keptByEntry.get(entry);
    const over = overflowByEntry.get(entry);
    if (!bucket?.length && !over?.length) continue;
    const [r, g, b] = palette[entry].rgb;
    const colour = hex(r, g, b);
    if (bucket?.length) {
      const paths = bucket.map((points) => (curves && points.length > 6 ? curvePath(points, scale, smoothing) : toPolygonPath(points, scale)));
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
    if (over?.length) {
      // Straight segments: these are the marks the budget could not afford
      // curves for, and a polygon at this size is a few pixels across.
      shapes.push({
        d: over.map((points) => toPolygonPath(points, scale)).join(' '),
        fill: colour,
        stroke: colour,
        strokeWidth: Math.max(0.4, scale * 0.55),
        fillRule: 'evenodd',
        name: `Colour ${entry + 1} · details`,
      });
    }
  }

  options.onProgress?.(97);
  const optimised = options.mergeLayers === false
    ? shapes
    : optimiseShapes(shapes, options.mergeTolerance ?? 3.5);
  // Without a cut-out the picture is meant to keep its backdrop. A paper plate
  // also stops the one-pixel gaps between independently simplified colour
  // regions from showing through as transparent speckles in the exported SVG
  // and EPS. A source that was already transparent keeps its alpha.
  const dominant = cutout || transparentSource
    ? undefined
    : palette.reduce((best, entry) => (entry.count > best.count ? entry : best), palette[0]);
  const background = dominant ? hex(dominant.rgb[0], dominant.rgb[1], dominant.rgb[2]) : undefined;
  options.onProgress?.(99);

  // Group optimised shapes into named layers based on spatial proximity and
  // colour similarity. Users get clean layer names like "Background", "Main
  // subject", "Detail cluster A/B" instead of a flat list of generic paths.
  // Contours were already scaled into output space, so the grouping reference
  // box has to be the output box rather than the source raster.
  const docWidth = Math.round(outputWidth);
  const docHeight = Math.round((outputWidth * canvas.height) / canvas.width);
  const grouped = groupShapesIntoLayers(optimised, docWidth, docHeight);

  return {
    width: docWidth,
    height: docHeight,
    background,
    shapes: grouped,
    title: 'Traced vector artwork',
    metadata: {
      generator: 'Scalmo vectorizer',
      colors: String(grouped.length),
      paths: String(grouped.length),
      source: 'raster trace',
      smoothing: smoothing.toFixed(2),
      merged: String(shapes.length - optimised.length),
      layers: String(new Set(grouped.map((s) => s.name ?? '')).size),
    },
  };
}

/**
 * Groups shapes into named layers by spatial proximity and colour.
 * Background plates go first, then hero-sized shapes, then clusters.
 */
export function groupShapesIntoLayers(shapes: VectorShape[], docWidth: number, docHeight: number): VectorShape[] {
  if (!shapes.length) return shapes;

  // Classify each shape by role
  interface Classified { d: string; fill: string; stroke?: string; strokeWidth?: number; opacity?: number; name: string; role: string }
  const classified: Classified[] = [];

  for (const shape of shapes) {
    if (!shape.d) continue;
    try {
      const box = pathBounds(shape.d);
      const areaFrac = (box.width * box.height) / (docWidth * docHeight);
      const isFullBleed = box.x < 2 && box.y < 2 && box.width > docWidth * 0.95 && box.height > docHeight * 0.95;
      let role = 'detail';
      // Only a plate that actually runs to every edge is a background. A large
      // subject is not: measured on a flat fox illustration, four layers
      // carrying 46-63% of the artboard were all labelled "Background plate",
      // including the black body, because the test was area alone.
      if (isFullBleed) role = 'background';
      else if (areaFrac > 0.08) role = 'hero';
      else if (areaFrac > 0.02) role = 'supporting';
      classified.push({
        d: shape.d,
        fill: shape.fill ?? 'none',
        stroke: shape.stroke,
        strokeWidth: shape.strokeWidth,
        opacity: shape.opacity,
        name: shape.name ?? '',
        role,
      });
    } catch {
      classified.push({ ...shape, name: shape.name ?? '', role: 'detail' } as any);
    }
  }

  // Sort: background → hero → supporting → detail
  const roleOrder: Record<string, number> = { background: 0, hero: 1, supporting: 2, detail: 3 };
  classified.sort((a, b) => roleOrder[a.role] - roleOrder[b.role]);

  // Assign layer groups based on color proximity within roles
  const layers: VectorShape[] = [];
  const activeGroups: { role: string; colorHash: string; count: number; layerIndex: number }[] = [];

  for (const item of classified) {
    const hash = normaliseColour(item.fill);
    const existingGroup = activeGroups.find((g) => g.role === item.role && g.colorHash === hash);

    if (existingGroup && existingGroup.count < 3) {
      // Merge into existing group. This used to append to a `combinedD` string
      // that nothing ever read, so the second and third shape of every
      // role-and-colour pair was traced, counted and then thrown away — a
      // four-petal flower of one colour came back as one petal. The geometry
      // now joins the layer it belongs to, which is what "merge" always meant
      // here: one editable path per role and colour, not fewer elements.
      const target = layers[existingGroup.layerIndex];
      target.d = `${target.d.trim()} ${item.d}`.trim();
      existingGroup.count++;
    } else if (!existingGroup) {
      // Start new group
      const groupLabel = item.role === 'hero' ? 'Main element' :
                         item.role === 'supporting' ? `Supporting detail` :
                         item.role === 'background' ? 'Background plate' : `Detail`;
      activeGroups.push({ role: item.role, colorHash: hash, count: 1, layerIndex: layers.length });
      layers.push({
        d: item.d,
        fill: item.fill,
        stroke: item.stroke,
        strokeWidth: item.strokeWidth,
        opacity: item.opacity,
        fillRule: 'evenodd',
        name: groupLabel,
      });
    } else {
      // Too many same-color items in this role — keep separate with numbered suffix
      const existingCount = activeGroups.filter((g) => g.role === item.role && g.colorHash === hash).length;
      const label = `${item.role} element ${existingCount + 1}`;
      activeGroups.push({ role: item.role, colorHash: hash, count: 1, layerIndex: layers.length });
      layers.push({
        d: item.d,
        fill: item.fill,
        stroke: item.stroke,
        strokeWidth: item.strokeWidth,
        opacity: item.opacity,
        fillRule: 'evenodd',
        name: label,
      });
    }
  }

  return layers.length ? layers : shapes.map((s) => ({
    ...s,
    name: s.name || 'Path segment',
    fillRule: s.fillRule || 'evenodd',
  }));
}

function normaliseColour(value: string): string {
  return value.trim().toLowerCase().replace('#', '');
}

/**
 * Merges same-paint contours and folds perceptually identical fills into one
 * layer. Fewer draw calls means the editor and EPS/SVG previews stay responsive
 * even on photographic traces, without touching the actual path geometry.
 */
export function optimiseShapes(shapes: VectorShape[], tolerance: number): VectorShape[] {
  const out: VectorShape[] = [];
  const groups: { rgb: [number, number, number]; index: number; stroke: boolean; strokeWidth: number }[] = [];
  const limit = Math.max(0, tolerance) ** 2;
  for (const shape of shapes) {
    if (!shape.d) continue;
    // Stroke-only marks (snow crystals, tick marks, keylines) are real line
    // work. This function used to drop them, which erased an entire snowflake
    // pattern down to its background. Merge them only with strokes of the same
    // paint and width so line weight stays intact.
    const strokeOnly = !shape.fill || shape.fill === 'none';
    const paint = strokeOnly ? shape.stroke : shape.fill;
    if (!paint || paint === 'none') continue;
    const rgb = hexToRgb(paint);
    const lab = rgbToLab(...rgb);
    const width = strokeOnly ? shape.strokeWidth ?? 1 : 0;
    let target = -1;
    for (const group of groups) {
      if (group.stroke !== strokeOnly) continue;
      if (strokeOnly && Math.abs(group.strokeWidth - width) > Math.max(0.2, width * 0.05)) continue;
      if (labDistance(lab, rgbToLab(...group.rgb)) <= limit) {
        target = group.index;
        break;
      }
    }
    if (target < 0) {
      groups.push({ rgb, index: out.length, stroke: strokeOnly, strokeWidth: width });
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
  const edge = 192;
  const ratio = Math.min(1, edge / Math.max(canvas.width, canvas.height));
  const small = makeCanvas(Math.max(1, Math.round(canvas.width * ratio)), Math.max(1, Math.round(canvas.height * ratio)));
  const context = ctx2d(small);
  context.drawImage(canvas, 0, 0, small.width, small.height);
  const data = context.getImageData(0, 0, small.width, small.height).data;
  return refinePalette(data, seedPalette(data, count)).map(({ rgb }) => hex(Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2])));
}
