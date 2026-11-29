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

export interface MatteOptions {
  feather?: number;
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
}

export async function createMattePipeline(model: ModelSpec): Promise<MattePipeline> {
  await ensureModel(model.id);
  const bytes = await loadWeights(model);
  const entry = await openSession(model.id, bytes, { preferGpu: true });
  return { session: entry.session, entry, model, previous: null };
}

function letterboxSquare(data: ImageData, size: number): ImageData {
  const canvas = makeCanvas(size, size);
  const context = ctx2d(canvas);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(imageDataToCanvas(data), 0, 0, size, size);
  return context.getImageData(0, 0, size, size);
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
  });

  // Mask → full resolution via a canvas for a smooth bilinear resize.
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

  const target = makeCanvas(source.width, source.height);
  const targetCtx = ctx2d(target);
  targetCtx.imageSmoothingEnabled = true;
  targetCtx.imageSmoothingQuality = 'high';
  targetCtx.drawImage(maskCanvas, 0, 0, source.width, source.height);
  const scaled = targetCtx.getImageData(0, 0, source.width, source.height);
  const full = new Float32Array(source.width * source.height);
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
    const guide = new Float32Array(source.width * source.height);
    for (let i = 0; i < guide.length; i++) {
      const p = i * 4;
      guide[i] = (source.data[p] * 0.299 + source.data[p + 1] * 0.587 + source.data[p + 2] * 0.114) / 255;
    }
    const refined = guidedFilter(guide, smoothed, source.width, source.height, 4, 1e-4);
    const threshold = options.threshold ?? 0.5;
    // Soft knee around the threshold keeps hair and motion blur natural.
    const knee = 0.22;
    for (let i = 0; i < refined.length; i++) {
      const v = (refined[i] - (threshold - knee / 2)) / knee;
      refined[i] = v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v);
    }
    smoothed = refined;
  }

  return { mask: smoothed, width: source.width, height: source.height };
}

export interface CompositeOptions {
  background?: 'transparent' | 'white' | 'black' | 'custom';
  customColor?: string;
  feather?: number;
  decontaminate?: boolean;
  outputSize?: { width: number; height: number } | null;
  onProgress?: (progress: MatteProgress) => void;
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
    const flattened = makeCanvas(width, height);
    const context = ctx2d(flattened);
    context.fillStyle =
      background === 'white' ? '#ffffff' : background === 'black' ? '#000000' : options.customColor || '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(canvas, 0, 0);
    canvas = flattened;
  }

  const target = options.outputSize;
  if (target && (target.width !== width || target.height !== height)) {
    const dataFull = ctx2d(canvas).getImageData(0, 0, width, height);
    const resized = await resample(dataFull, target.width, target.height, 'lanczos3');
    canvas = imageDataToCanvas(makeImageData(resized.data, resized.width, resized.height));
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
  options: CompositeOptions & MatteOptions & { onProgress?: (p: MatteProgress) => void } = {},
): Promise<{ canvas: HTMLCanvasElement; mask: Float32Array }> {
  const base = makeCanvas(image.width, image.height);
  ctx2d(base).drawImage(image.bitmap, 0, 0);
  const source = ctx2d(base).getImageData(0, 0, image.width, image.height);

  options.onProgress?.({ stage: 'prepare', percent: 8, detail: `${image.width}×${image.height}` });
  const pipeline = await createMattePipeline(model);
  options.onProgress?.({ stage: 'inference', percent: 28, detail: model.name });
  const matte = await computeMatte(pipeline, source, options);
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
