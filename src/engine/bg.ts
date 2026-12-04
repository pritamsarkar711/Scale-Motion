/**
 * Background removal with matting refinement.
 *
 * Pipeline: model mask → guided-filter edge refinement → soft threshold →
 * colour decontamination → optional feather → composite. The same session is
 * reused for video frames, where masks are additionally stabilised over time.
 */
import type { ModelSpec } from '../data/models';
import { ensureModel, loadWeights } from './vault';
import { openSession, segment, type OrtSession } from './onnx';
import { resample } from './resample';
import { ctx2d, imageDataToCanvas, makeCanvas, makeImageData, type RasterImage } from './image';
import { cooperativePause, releaseCanvas, wantsGpu, type AccelerationMode, type MemoryMode } from './performance';

export interface MatteOptions {
  feather?: number;
  /** Colour tolerance for the built-in cut-out (0-100 scale). */
  tolerance?: number;
  refine?: boolean;
  threshold?: number;
  signal?: AbortSignal;
}

export interface MatteProgress {
  stage: 'prepare' | 'inference' | 'refine' | 'composite';
  percent: number;
  detail?: string;
}

/** Guided filter (He et al.) over a single-channel mask with a luma guide. */
function guidedFilter(
  guide: Float32Array,
  mask: Float32Array,
  width: number,
  height: number,
  radius: number,
  eps: number,
): Float32Array {
  const size = width * height;
  const boxMean = (source: Float32Array, r: number): Float32Array => {
    const integral = new Float64Array((width + 1) * (height + 1));
    for (let y = 0; y < height; y++) {
      let rowSum = 0;
      for (let x = 0; x < width; x++) {
        rowSum += source[y * width + x];
        integral[(y + 1) * (width + 1) + (x + 1)] = integral[y * (width + 1) + (x + 1)] + rowSum;
      }
    }
    const out = new Float32Array(size);
    for (let y = 0; y < height; y++) {
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(height - 1, y + r);
      for (let x = 0; x < width; x++) {
        const x0 = Math.max(0, x - r);
        const x1 = Math.min(width - 1, x + r);
        const area =
          integral[(y1 + 1) * (width + 1) + (x1 + 1)] -
          integral[y0 * (width + 1) + (x1 + 1)] -
          integral[(y1 + 1) * (width + 1) + x0] +
          integral[y0 * (width + 1) + x0];
        out[y * width + x] = area / ((y1 - y0 + 1) * (x1 - x0 + 1));
      }
    }
    return out;
  };

  const meanGuide = boxMean(guide, radius);
  const meanMask = boxMean(mask, radius);
  const corrGuideMask = boxMean(
    Float32Array.from({ length: size }, (_, i) => guide[i] * mask[i]),
    radius,
  );
  const corrGuide = boxMean(
    Float32Array.from({ length: size }, (_, i) => guide[i] * guide[i]),
    radius,
  );
  const a = new Float32Array(size);
  const b = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const varGuide = corrGuide[i] - meanGuide[i] * meanGuide[i];
    const covGuideMask = corrGuideMask[i] - meanGuide[i] * meanMask[i];
    a[i] = covGuideMask / (varGuide + eps);
    b[i] = meanMask[i] - a[i] * meanGuide[i];
  }
  const meanA = boxMean(a, radius);
  const meanB = boxMean(b, radius);
  const out = new Float32Array(size);
  for (let i = 0; i < size; i++) out[i] = meanA[i] * guide[i] + meanB[i];
  return out;
}

function blurMask(mask: Float32Array, width: number, height: number, radius: number): Float32Array {
  if (radius <= 0) return mask;
  const horizontal = new Float32Array(mask.length);
  const out = new Float32Array(mask.length);
  const window = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let i = -radius; i <= radius; i++) {
        const sx = Math.min(width - 1, Math.max(0, x + i));
        sum += mask[y * width + sx];
      }
      horizontal[y * width + x] = sum / window;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let i = -radius; i <= radius; i++) {
        const sy = Math.min(height - 1, Math.max(0, y + i));
        sum += horizontal[sy * width + x];
      }
      out[y * width + x] = sum / window;
    }
  }
  return out;
}

export interface MattePipeline {
  session: OrtSession;
  entry: Awaited<ReturnType<typeof openSession>>;
  model: ModelSpec;
  previous: Float32Array | null;
  memoryMode: MemoryMode;
}

export async function createMattePipeline(
  model: ModelSpec,
  options: { acceleration?: AccelerationMode; memoryMode?: MemoryMode } = {},
): Promise<MattePipeline> {
  await ensureModel(model.id);
  const entry = await openSession(model.id, () => loadWeights(model), {
    preferGpu: wantsGpu(options.acceleration),
    memoryMode: options.memoryMode,
  });
  return { session: entry.session, entry, model, previous: null, memoryMode: options.memoryMode ?? 'balanced' };
}

function letterboxSquare(data: ImageData, size: number): ImageData {
  const canvas = makeCanvas(size, size);
  const context = ctx2d(canvas);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  const source = imageDataToCanvas(data);
  context.drawImage(source, 0, 0, size, size);
  releaseCanvas(source);
  return context.getImageData(0, 0, size, size);
}


function upsampleMask(mask: Float32Array, width: number, height: number, targetWidth: number, targetHeight: number): Float32Array {
  if (width === targetWidth && height === targetHeight) return mask;
  const source = maskToCanvas(mask, width, height);
  const target = makeCanvas(targetWidth, targetHeight);
  const context = ctx2d(target);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, targetWidth, targetHeight);
  const data = context.getImageData(0, 0, targetWidth, targetHeight).data;
  const out = new Float32Array(targetWidth * targetHeight);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4] / 255;
  releaseCanvas(source, target);
  return out;
}

/** Longest edge used for edge refinement and mask arithmetic. */
const MAX_MATTE_EDGE = 2048;


/** Input statistics published with the rembg session families. */
function normalizationFor(model: ModelSpec): { mean: [number, number, number]; std: [number, number, number]; sigmoid?: boolean } {
  const id = model.id;
  if (id.includes('birefnet')) {
    return { mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225], sigmoid: true };
  }
  if (id.includes('isnet-anime')) {
    return { mean: [0.485, 0.456, 0.406], std: [1, 1, 1] };
  }
  if (id.includes('isnet')) {
    return { mean: [0.5, 0.5, 0.5], std: [1, 1, 1] };
  }
  return { mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] };
}

/* ------------------------------------------------------- built-in matting */

/**
 * Fast, dependency-free background cut-out.
 *
 * The mask is estimated at a capped working size (so a 12 MP photo does not
 * stall), then lifted back to the source resolution and refined with the same
 * guided filter the model path uses. Background colours are sampled from the
 * image border and only pixels *connected* to that border are removed, which
 * keeps a white shirt from being punched out just because it is near-white.
 */
export async function computeClassicalMatte(
  source: ImageData,
  options: MatteOptions & { tolerance?: number } = {},
): Promise<MatteResult> {
  const checkpoint = async () => {
    const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
    if (scheduler?.yield) await scheduler.yield();
    else await new Promise((resolve) => setTimeout(resolve, 0));
    if (options.signal?.aborted) throw new Error('Cancelled');
  };
  const maxEdge = 960;
  const ratio = Math.min(1, maxEdge / Math.max(source.width, source.height));
  const workWidth = Math.max(2, Math.round(source.width * ratio));
  const workHeight = Math.max(2, Math.round(source.height * ratio));
  const work = makeCanvas(workWidth, workHeight);
  const workCtx = ctx2d(work);
  workCtx.imageSmoothingQuality = 'high';
  const sourceImage = imageDataToCanvas(source);
  workCtx.drawImage(sourceImage, 0, 0, workWidth, workHeight);
  releaseCanvas(sourceImage);
  const pixels = workCtx.getImageData(0, 0, workWidth, workHeight);

  // Collect border colours. Using a set rather than the mean keeps gradients
  // and two-tone studio backdrops from averaging into a colour that matches
  // nothing on the actual edge.
  const border: number[] = [];
  const stride = Math.max(1, Math.round(Math.min(workWidth, workHeight) / 48));
  const push = (x: number, y: number) => {
    const p = (y * workWidth + x) * 4;
    border.push(pixels.data[p], pixels.data[p + 1], pixels.data[p + 2]);
  };
  for (let x = 0; x < workWidth; x += stride) { push(x, 0); push(x, workHeight - 1); }
  for (let y = 0; y < workHeight; y += stride) { push(0, y); push(workWidth - 1, y); }

  const tolerance = options.tolerance ?? 40;
  const low = tolerance * tolerance;
  const high = (tolerance * 1.75) ** 2;

  // Edge map used as a barrier during the flood fill. Transparent or
  // low-contrast products (clear glass on a studio sweep) are almost the same
  // colour as their backdrop, but their silhouette still has a gradient. The
  // barrier keeps the backdrop sweep from flooding through that outline and
  // erasing the whole object.
  const luma = new Float32Array(workWidth * workHeight);
  for (let i = 0; i < luma.length; i++) {
    const p = i * 4;
    luma[i] = pixels.data[p] * 0.299 + pixels.data[p + 1] * 0.587 + pixels.data[p + 2] * 0.114;
  }
  const edges = new Float32Array(workWidth * workHeight);
  for (let y = 1; y < workHeight - 1; y++) {
    for (let x = 1; x < workWidth - 1; x++) {
      const i = y * workWidth + x;
      const gx = -luma[i - workWidth - 1] - 2 * luma[i - 1] - luma[i + workWidth - 1]
        + luma[i - workWidth + 1] + 2 * luma[i + 1] + luma[i + workWidth + 1];
      const gy = -luma[i - workWidth - 1] - 2 * luma[i - workWidth] - luma[i - workWidth + 1]
        + luma[i + workWidth - 1] + 2 * luma[i + workWidth] + luma[i + workWidth + 1];
      edges[i] = Math.hypot(gx, gy);
    }
  }
  await checkpoint();
  const edgeGuard = 28;

  // Expected backdrop colour at every point. Corners are averaged, then
  // bilinearly blended: this tracks studio sweeps and gradient backgrounds
  // instead of comparing every pixel to one global average.
  const corner = (cx: number, cy: number) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = Math.max(0, cy - 4); y <= Math.min(workHeight - 1, cy + 4); y++) {
      for (let x = Math.max(0, cx - 4); x <= Math.min(workWidth - 1, cx + 4); x++) {
        const p = (y * workWidth + x) * 4;
        r += pixels.data[p]; g += pixels.data[p + 1]; b += pixels.data[p + 2]; n++;
      }
    }
    return [r / n, g / n, b / n] as const;
  };
  const tl = corner(0, 0), tr = corner(workWidth - 1, 0), bl = corner(0, workHeight - 1), br = corner(workWidth - 1, workHeight - 1);
  await checkpoint();
  // The edge-colour fallback is a nearest-colour lookup. Comparing every pixel
  // with every border sample is O(pixels × samples) and dominated the cut-out
  // on large photos. A small quantised RGB table turns the inner loop into one
  // array read while the final distance is still measured against the real
  // sampled border colour, not the quantised cell.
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

  const distance = new Float32Array(workWidth * workHeight);
  for (let y = 0; y < workHeight; y++) {
    const fy = y / Math.max(1, workHeight - 1);
    for (let x = 0; x < workWidth; x++) {
      const fx = x / Math.max(1, workWidth - 1);
      const er = (tl[0] * (1 - fx) + tr[0] * fx) * (1 - fy) + (bl[0] * (1 - fx) + br[0] * fx) * fy;
      const eg = (tl[1] * (1 - fx) + tr[1] * fx) * (1 - fy) + (bl[1] * (1 - fx) + br[1] * fx) * fy;
      const eb = (tl[2] * (1 - fx) + tr[2] * fx) * (1 - fy) + (bl[2] * (1 - fx) + br[2] * fx) * fy;
      const p = (y * workWidth + x) * 4;
      const dr = pixels.data[p] - er;
      const dg = pixels.data[p + 1] - eg;
      const db = pixels.data[p + 2] - eb;
      let d = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
      if (d > low) {
        // Also allow a close match to a sampled edge colour, which covers
        // vignettes and uneven lighting the bilinear field cannot predict.
        const key =
          ((pixels.data[p] >> BORDER_SHIFT) << (BORDER_BITS * 2)) |
          ((pixels.data[p + 1] >> BORDER_SHIFT) << BORDER_BITS) |
          (pixels.data[p + 2] >> BORDER_SHIFT);
        const c = nearestBorder[key] * 3;
        const rr = pixels.data[p] - border[c];
        const gg = pixels.data[p + 1] - border[c + 1];
        const bb = pixels.data[p + 2] - border[c + 2];
        const dd = rr * rr * 0.3 + gg * gg * 0.59 + bb * bb * 0.11;
        if (dd < d) d = dd;
      }
      distance[y * workWidth + x] = d;
    }
  }

  await checkpoint();
  // Flood fill from the border so only the connected backdrop is removed.
  const background = new Uint8Array(workWidth * workHeight);
  const queue = new Int32Array(workWidth * workHeight);
  let head = 0;
  let tail = 0;
  const seed = (x: number, y: number) => {
    const i = y * workWidth + x;
    if (background[i] || distance[i] > high) return;
    // Do not cross a strong silhouette edge. The pixel itself stays subject
    // (alpha 1) so the outline survives intact.
    if (edges[i] > edgeGuard) return;
    background[i] = 1;
    queue[tail++] = i;
  };
  for (let x = 0; x < workWidth; x++) { seed(x, 0); seed(x, workHeight - 1); }
  for (let y = 0; y < workHeight; y++) { seed(0, y); seed(workWidth - 1, y); }
  while (head < tail) {
    const i = queue[head++];
    const x = i % workWidth;
    const y = (i / workWidth) | 0;
    if (x > 0) seed(x - 1, y);
    if (x + 1 < workWidth) seed(x + 1, y);
    if (y > 0) seed(x, y - 1);
    if (y + 1 < workHeight) seed(x, y + 1);
  }

  await checkpoint();
  // Soft alpha at the edge: background → 0, subject → 1, with a narrow knee.
  const small = new Float32Array(workWidth * workHeight);
  for (let i = 0; i < small.length; i++) {
    if (!background[i]) { small[i] = 1; continue; }
    const d = distance[i];
    if (d <= low) small[i] = 0;
    else {
      const t = Math.min(1, Math.max(0, (d - low) / Math.max(1, high - low)));
      small[i] = t * t * (3 - 2 * t);
    }
  }

  // Remove thin, open edge fragments (studio horizon lines, table seams) that
  // survived only because they acted as flood barriers. A binary morphological
  // opening deletes structures thinner than the kernel while keeping the solid
  // body of a real subject.
  const binary = new Uint8Array(small.length);
  for (let i = 0; i < small.length; i++) binary[i] = small[i] > 0.5 ? 1 : 0;
  const radius = 3;
  // A square structuring element is separable: erode/dilate rows, then
  // columns. This is identical to the 7×7 pass but scans 7 samples per pixel
  // instead of 49.
  const morph = (input: Uint8Array, want: 0 | 1): Uint8Array => {
    const first = new Uint8Array(input.length);
    for (let y = 0; y < workHeight; y++) {
      const row = y * workWidth;
      for (let x = 0; x < workWidth; x++) {
        let value = want === 1 ? 0 : 1;
        for (let dx = -radius; dx <= radius; dx++) {
          const sample = input[row + Math.max(0, Math.min(workWidth - 1, x + dx))];
          if (sample === want) { value = want; break; }
        }
        first[row + x] = value;
      }
    }
    const out = new Uint8Array(input.length);
    for (let y = 0; y < workHeight; y++) {
      for (let x = 0; x < workWidth; x++) {
        let value = want === 1 ? 0 : 1;
        for (let dy = -radius; dy <= radius; dy++) {
          const sy = Math.max(0, Math.min(workHeight - 1, y + dy));
          if (first[sy * workWidth + x] === want) { value = want; break; }
        }
        out[y * workWidth + x] = value;
      }
    }
    return out;
  };
  const eroded = morph(binary, 0);
  const opened = morph(eroded, 1);
  const kept = new Float32Array(small.length);
  for (let i = 0; i < small.length; i++) kept[i] = opened[i] ? small[i] : 0;

  // Refine at the working resolution, then lift once to the source. Running
  // the guided filter over a 16 MP frame allocates several full-size float
  // buffers; on the working canvas the result is visually identical, far
  // faster, and cannot exhaust memory on an 8K export.
  await checkpoint();
  let refined: Float32Array = kept;
  if (options.refine !== false) {
    const guide = new Float32Array(workWidth * workHeight);
    for (let i = 0; i < guide.length; i++) {
      const p = i * 4;
      guide[i] = (pixels.data[p] * 0.299 + pixels.data[p + 1] * 0.587 + pixels.data[p + 2] * 0.114) / 255;
    }
    refined = guidedFilter(guide, kept, workWidth, workHeight, 3, 1e-4);
    const threshold = options.threshold ?? 0.5;
    const knee = 0.2;
    for (let i = 0; i < refined.length; i++) {
      const v = (refined[i] - (threshold - knee / 2)) / knee;
      refined[i] = v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v);
    }
  }
  return { mask: upsampleMask(refined, workWidth, workHeight, source.width, source.height), width: source.width, height: source.height };
}

export interface MatteResult {
  mask: Float32Array;
  width: number;
  height: number;
}

/** Runs the model and returns a refined mask at the source resolution. */
export async function computeMatte(
  pipeline: MattePipeline,
  source: ImageData,
  options: MatteOptions & { temporal?: number } = {},
): Promise<MatteResult> {
  const size = pipeline.model.inputSize ?? 1024;
  const prepared = letterboxSquare(source, size);
  const { mask, width, height } = await segment(pipeline.entry, prepared, {
    size,
    outputIndex: pipeline.model.outputIndex ?? 0,
    normalization: normalizationFor(pipeline.model),
  });
  await cooperativePause(pipeline.memoryMode);

  // Mask → a bounded working canvas. A 4K/8K video frame does not need a
  // 33 MP guided-filter pass; filtering at 2048 px and lifting once keeps the
  // edge softness the same while cutting memory and CPU by an order of magnitude.
  const ratio = Math.min(1, MAX_MATTE_EDGE / Math.max(source.width, source.height));
  const workWidth = Math.max(1, Math.round(source.width * ratio));
  const workHeight = Math.max(1, Math.round(source.height * ratio));
  const maskCanvas = makeCanvas(width, height);
  const maskCtx = ctx2d(maskCanvas);
  const image = maskCtx.createImageData(width, height);
  for (let i = 0; i < mask.length; i++) {
    const v = Math.max(0, Math.min(255, mask[i] * 255));
    image.data[i * 4] = v;
    image.data[i * 4 + 1] = v;
    image.data[i * 4 + 2] = v;
    image.data[i * 4 + 3] = 255;
  }
  maskCtx.putImageData(image, 0, 0);

  const target = makeCanvas(workWidth, workHeight);
  const targetCtx = ctx2d(target);
  targetCtx.imageSmoothingEnabled = true;
  targetCtx.imageSmoothingQuality = 'high';
  targetCtx.drawImage(maskCanvas, 0, 0, workWidth, workHeight);
  const scaled = targetCtx.getImageData(0, 0, workWidth, workHeight);
  releaseCanvas(maskCanvas, target);
  const full = new Float32Array(workWidth * workHeight);
  for (let i = 0; i < full.length; i++) full[i] = scaled.data[i * 4] / 255;

  // Temporal stabilisation for video: exponential moving average.
  let smoothed: Float32Array = full;
  if (options.temporal && pipeline.previous && pipeline.previous.length === full.length) {
    const alpha = options.temporal;
    smoothed = new Float32Array(full.length);
    for (let i = 0; i < full.length; i++) smoothed[i] = pipeline.previous[i] * alpha + full[i] * (1 - alpha);
  }
  pipeline.previous = smoothed;

  if (options.refine !== false) {
    const sourceCanvas = makeCanvas(workWidth, workHeight);
    const sourceContext = ctx2d(sourceCanvas);
    sourceContext.imageSmoothingEnabled = true;
    sourceContext.imageSmoothingQuality = 'high';
    const sourceImage = imageDataToCanvas(source);
    sourceContext.drawImage(sourceImage, 0, 0, workWidth, workHeight);
    releaseCanvas(sourceImage);
    const scaledSource = sourceContext.getImageData(0, 0, workWidth, workHeight);
    const guide = new Float32Array(workWidth * workHeight);
    for (let i = 0; i < guide.length; i++) {
      const p = i * 4;
      guide[i] = (scaledSource.data[p] * 0.299 + scaledSource.data[p + 1] * 0.587 + scaledSource.data[p + 2] * 0.114) / 255;
    }
    const refined = guidedFilter(guide, smoothed, workWidth, workHeight, 4, 1e-4);
    const threshold = options.threshold ?? 0.5;
    // Soft knee around the threshold keeps hair and motion blur natural.
    const knee = 0.22;
    for (let i = 0; i < refined.length; i++) {
      const v = (refined[i] - (threshold - knee / 2)) / knee;
      refined[i] = v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v);
    }
    smoothed = refined;
    releaseCanvas(sourceCanvas);
  }

  return { mask: upsampleMask(smoothed, workWidth, workHeight, source.width, source.height), width: source.width, height: source.height };
}

export interface CompositeOptions {
  background?: 'transparent' | 'white' | 'black' | 'custom';
  customColor?: string;
  feather?: number;
  decontaminate?: boolean;
  outputSize?: { width: number; height: number } | null;
  onProgress?: (progress: MatteProgress) => void;
  signal?: AbortSignal;
}

/** Applies a mask to the source and returns a finished canvas. */
export async function compositeMatte(
  source: ImageData,
  mask: Float32Array,
  options: CompositeOptions = {},
): Promise<HTMLCanvasElement> {
  const { width, height } = source;
  const feather = options.feather ?? 0.6;
  const softened = feather > 0 ? blurMask(mask, width, height, Math.max(1, Math.round(feather))) : mask;

  const out = new ImageData(width, height);
  const data = out.data;
  const src = source.data;

  for (let i = 0; i < width * height; i++) {
    const p = i * 4;
    let alpha = softened[i];
    if (alpha < 0.004) alpha = 0;
    let r = src[p];
    let g = src[p + 1];
    let b = src[p + 2];

    if (options.decontaminate !== false && alpha > 0 && alpha < 0.98) {
      // Pull partially transparent pixels towards the local foreground colour.
      const gain = Math.min(1, alpha / 0.85);
      r = r + (r - 255 * (1 - gain)) * (1 - alpha) * 0.35;
      g = g + (g - 255 * (1 - gain)) * (1 - alpha) * 0.35;
      b = b + (b - 255 * (1 - gain)) * (1 - alpha) * 0.35;
    }

    data[p] = clamp(r);
    data[p + 1] = clamp(g);
    data[p + 2] = clamp(b);
    data[p + 3] = Math.round(alpha * 255);
  }

  options.onProgress?.({ stage: 'composite', percent: 94 });
  let canvas = imageDataToCanvas(out);

  const background = options.background ?? 'transparent';
  if (background !== 'transparent') {
    const previous = canvas;
    const flattened = makeCanvas(width, height);
    const context = ctx2d(flattened);
    context.fillStyle =
      background === 'white' ? '#ffffff' : background === 'black' ? '#000000' : options.customColor || '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(previous, 0, 0);
    releaseCanvas(previous);
    canvas = flattened;
  }

  const target = options.outputSize;
  if (target && (target.width !== width || target.height !== height)) {
    const previous = canvas;
    if (target.width >= width && target.height >= height) {
      // Enlarging: the browser's high-quality bilinear path is visually
      // equivalent for a cut-out (the mask was already upsampled) and avoids
      // building two extra full-resolution float buffers. On an 8K export this
      // is the difference between a few seconds and a nearly full minute.
      canvas = makeCanvas(target.width, target.height);
      const context = ctx2d(canvas, true);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = 'high';
      context.drawImage(previous, 0, 0, target.width, target.height);
    } else {
      const dataFull = ctx2d(previous).getImageData(0, 0, width, height);
      const resized = await resample(dataFull, target.width, target.height, 'lanczos3', undefined, options.signal);
      canvas = imageDataToCanvas(makeImageData(resized.data, resized.width, resized.height));
    }
    releaseCanvas(previous);
  }

  return canvas;
}

function clamp(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

/** Convenience: full removal for a still image. */
export async function removeBackground(
  image: RasterImage,
  model: ModelSpec,
  options: CompositeOptions & MatteOptions & {
    onProgress?: (p: MatteProgress) => void;
    acceleration?: AccelerationMode;
    memoryMode?: MemoryMode;
  } = {},
): Promise<{ canvas: HTMLCanvasElement; mask: Float32Array }> {
  const base = makeCanvas(image.width, image.height);
  ctx2d(base).drawImage(image.bitmap, 0, 0);
  const source = ctx2d(base).getImageData(0, 0, image.width, image.height);
  releaseCanvas(base);

  options.onProgress?.({ stage: 'prepare', percent: 8, detail: `${image.width}×${image.height}` });
  let matte: MatteResult;
  if (model.runtime === 'classical') {
    options.onProgress?.({ stage: 'inference', percent: 28, detail: model.name });
    matte = await computeClassicalMatte(source, options);
  } else {
    const pipeline = await createMattePipeline(model, {
      acceleration: options.acceleration,
      memoryMode: options.memoryMode,
    });
    options.onProgress?.({ stage: 'inference', percent: 28, detail: model.name });
    matte = await computeMatte(pipeline, source, options);
  }
  options.onProgress?.({ stage: 'refine', percent: 72, detail: 'Edge refinement' });
  const canvas = await compositeMatte(source, matte.mask, options);
  return { canvas, mask: matte.mask };
}

/** Renders the mask itself (useful for a black & white alpha preview). */
export function maskToCanvas(mask: Float32Array, width: number, height: number): HTMLCanvasElement {
  const canvas = makeCanvas(width, height);
  const context = ctx2d(canvas);
  const data = context.createImageData(width, height);
  for (let i = 0; i < mask.length; i++) {
    const v = Math.round(Math.max(0, Math.min(1, mask[i])) * 255);
    data.data[i * 4] = v;
    data.data[i * 4 + 1] = v;
    data.data[i * 4 + 2] = v;
    data.data[i * 4 + 3] = 255;
  }
  context.putImageData(data, 0, 0);
  return canvas;
}
