/**
 * The resampling maths, shared by every raster path.
 *
 * `resample.worker.ts` answers requests with these functions and the video
 * worker runs them inline, because a worker may not use the host-side promise
 * wrapper. Keeping one copy is the point: a frame that a buyer is told was
 * resampled with Lanczos has to look the same as the still-image result, and
 * two implementations drift.
 *
 * All maths is done in premultiplied space so transparent edges do not grow
 * dark halos. Large upscales are resampled in horizontal bands so the float
 * scratch buffer stays bounded instead of growing to hundreds of MB.
 */
import type { Kernel } from './kernels';

export type { Kernel };

export interface SharpenPass {
  amount: number;
  radius?: number;
}

interface Axis {
  reach: number;
  span: number;
  indices: Int32Array;
  weights: Float32Array;
  sums: Float64Array;
}

function lanczos(x: number, a = 3): number {
  if (x === 0) return 1;
  if (x <= -a || x >= a) return 0;
  const px = Math.PI * x;
  return (a * Math.sin(px) * Math.sin(px / a)) / (px * px);
}

function mitchell(x: number): number {
  const b = 1 / 3;
  const c = 1 / 3;
  const ax = Math.abs(x);
  if (ax < 1) return ((12 - 9 * b - 6 * c) * ax ** 3 + (-18 + 12 * b + 6 * c) * ax ** 2 + (6 - 2 * b)) / 6;
  if (ax < 2) return ((-b - 6 * c) * ax ** 3 + (6 * b + 30 * c) * ax ** 2 + (-12 * b - 48 * c) * ax + (8 * b + 24 * c)) / 6;
  return 0;
}

function catmull(x: number): number {
  const ax = Math.abs(x);
  if (ax < 1) return 1.5 * ax ** 3 - 2.5 * ax ** 2 + 1;
  if (ax < 2) return -0.5 * ax ** 3 + 2.5 * ax ** 2 - 4 * ax + 2;
  return 0;
}

function keyCubic(x: number): number {
  const a = -0.5;
  const ax = Math.abs(x);
  if (ax <= 1) return (a + 2) * ax ** 3 - (a + 3) * ax ** 2 + 1;
  if (ax < 2) return a * ax ** 3 - 5 * a * ax ** 2 + 8 * a * ax - 4 * a;
  return 0;
}

const KERNELS: Record<Exclude<Kernel, 'area'>, (x: number) => number> = {
  lanczos3: (x) => lanczos(x),
  mitchell,
  catmull,
  bicubic: keyCubic,
};

function support(kernel: Exclude<Kernel, 'area'>): number {
  return kernel === 'lanczos3' ? 3 : 2;
}

/** Filter taps depend on the output coordinate only, so build them once. */
export function axisWeights(outSize: number, srcSize: number, kernel: Exclude<Kernel, 'area'>): Axis {
  const filter = KERNELS[kernel];
  const radius = support(kernel);
  const scale = outSize / srcSize;
  const filterScale = Math.max(1, 1 / scale);
  const reach = Math.ceil(radius * filterScale);
  const span = reach * 2 + 1;
  const indices = new Int32Array(outSize * span);
  const weights = new Float32Array(outSize * span);
  const sums = new Float64Array(outSize);
  for (let out = 0; out < outSize; out++) {
    const center = (out + 0.5) / scale - 0.5;
    const base = Math.floor(center);
    const offset = out * span;
    let sum = 0;
    for (let k = 0; k < span; k++) {
      const sx = Math.min(srcSize - 1, Math.max(0, base - reach + k));
      const weight = filter((center - sx) / filterScale);
      indices[offset + k] = sx;
      weights[offset + k] = weight;
      sum += weights[offset + k];
    }
    sums[out] = sum;
  }
  return { reach, span, indices, weights, sums };
}

/** Horizontal pass for a source row range → float rows in the same order. */
function horizontal(
  src: Uint8ClampedArray,
  width: number,
  srcY0: number,
  srcY1: number,
  outWidth: number,
  axis: Axis,
): Float32Array {
  const rows = srcY1 - srcY0;
  const out = new Float32Array(outWidth * rows * 4);
  const { span, indices, weights, sums } = axis;
  for (let y = srcY0; y < srcY1; y++) {
    const rowOffset = y * width * 4;
    const outRow = (y - srcY0) * outWidth * 4;
    for (let x = 0; x < outWidth; x++) {
      const tap = x * span;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < span; k++) {
        const weight = weights[tap + k];
        const offset = rowOffset + indices[tap + k] * 4;
        const alpha = src[offset + 3] / 255;
        r += src[offset] * alpha * weight;
        g += src[offset + 1] * alpha * weight;
        b += src[offset + 2] * alpha * weight;
        a += src[offset + 3] * weight;
      }
      const wsum = sums[x];
      const outOffset = outRow + x * 4;
      if (wsum !== 0) {
        out[outOffset] = (r / wsum) * 255;
        out[outOffset + 1] = (g / wsum) * 255;
        out[outOffset + 2] = (b / wsum) * 255;
        out[outOffset + 3] = a / wsum;
      }
    }
  }
  return out;
}

function vertical(
  src: Float32Array,
  width: number,
  srcY0: number,
  out: Uint8ClampedArray,
  outY0: number,
  outY1: number,
  axis: Axis,
): void {
  const { span, indices, weights, sums } = axis;
  for (let y = outY0; y < outY1; y++) {
    const tap = y * span;
    const wsum = sums[y];
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < span; k++) {
        const row = indices[tap + k] - srcY0;
        const weight = weights[tap + k];
        const offset = (row * width + x) * 4;
        const alpha = src[offset + 3] / 255;
        r += src[offset] * alpha * weight;
        g += src[offset + 1] * alpha * weight;
        b += src[offset + 2] * alpha * weight;
        a += src[offset + 3] * weight;
      }
      const outOffset = (y * width + x) * 4;
      if (wsum !== 0) {
        const alpha = a / wsum;
        const alphaUnit = alpha > 0.001 ? 1 / alpha : 0;
        out[outOffset] = Math.min(255, (r / wsum) * alphaUnit);
        out[outOffset + 1] = Math.min(255, (g / wsum) * alphaUnit);
        out[outOffset + 2] = Math.min(255, (b / wsum) * alphaUnit);
        out[outOffset + 3] = Math.min(255, alpha);
      }
    }
  }
}

/** Area-average downscale: correct for large reductions (avoids aliasing). */
export function areaDownscale(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
  onProgress?: (value: number) => void,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  const scaleX = width / outWidth;
  const scaleY = height / outHeight;
  const reportEvery = Math.max(1, Math.floor(outHeight / 24));
  for (let y = 0; y < outHeight; y++) {
    if (onProgress && (y % reportEvery === 0 || y === outHeight - 1)) onProgress((y + 1) / outHeight);
    const y0 = Math.floor(y * scaleY);
    const y1 = Math.min(height, Math.max(y0 + 1, Math.floor((y + 1) * scaleY)));
    for (let x = 0; x < outWidth; x++) {
      const x0 = Math.floor(x * scaleX);
      const x1 = Math.min(width, Math.max(x0 + 1, Math.floor((x + 1) * scaleX)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const offset = (sy * width + sx) * 4;
          const alpha = src[offset + 3] / 255;
          r += src[offset] * alpha;
          g += src[offset + 1] * alpha;
          b += src[offset + 2] * alpha;
          a += src[offset + 3];
          count++;
        }
      }
      const outOffset = (y * outWidth + x) * 4;
      if (count) {
        const alpha = a / count;
        const unit = alpha > 0.001 ? 1 / (alpha / 255) : 0;
        out[outOffset] = Math.min(255, (r / count) * unit);
        out[outOffset + 1] = Math.min(255, (g / count) * unit);
        out[outOffset + 2] = Math.min(255, (b / count) * unit);
        out[outOffset + 3] = alpha;
      }
    }
  }
  return out;
}

/** Resample in bands so the float scratch buffer never exceeds ~24 MB. */
export function resampleRows(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
  kernel: Exclude<Kernel, 'area'>,
  onProgress?: (value: number) => void,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  const hAxis = axisWeights(outWidth, width, kernel);
  const vAxis = axisWeights(outHeight, height, kernel);
  const rowFloatBytes = outWidth * 4 * 4;
  const budgetRows = Math.max(1, Math.floor(24_000_000 / Math.max(1, rowFloatBytes)));
  // Aim for ~24 progress updates while still respecting the memory budget.
  const bandRows = Math.max(1, Math.min(budgetRows, Math.ceil(outHeight / 24), outHeight));
  for (let outY0 = 0; outY0 < outHeight; outY0 += bandRows) {
    const outY1 = Math.min(outHeight, outY0 + bandRows);
    const scaleY = outHeight / height;
    const firstCenter = (outY0 + 0.5) / scaleY - 0.5;
    const lastCenter = (outY1 - 0.5) / scaleY - 0.5;
    const srcY0 = Math.max(0, Math.floor(firstCenter) - vAxis.reach);
    const srcY1 = Math.min(height, Math.floor(lastCenter) + vAxis.reach + 1);
    const strip = horizontal(src, width, srcY0, srcY1, outWidth, hAxis);
    vertical(strip, outWidth, srcY0, out, outY0, outY1, vAxis);
    onProgress?.(outY1 / outHeight);
  }
  return out;
}

function clamp(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

/**
 * Horizontal box blur. A sliding window keeps each channel at four reads per
 * pixel instead of 2·radius+1 while producing exactly the same integer sums.
 */
export function horizontalBlur(src: Uint8ClampedArray, width: number, height: number, radius: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const window = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let i = -radius; i <= radius; i++) {
      const offset = row + Math.min(width - 1, Math.max(0, i)) * 4;
      r += src[offset];
      g += src[offset + 1];
      b += src[offset + 2];
      a += src[offset + 3];
    }
    for (let x = 0; x < width; x++) {
      const offset = row + x * 4;
      out[offset] = r / window;
      out[offset + 1] = g / window;
      out[offset + 2] = b / window;
      out[offset + 3] = a / window;
      if (x === width - 1) break;
      const remove = row + Math.max(0, x - radius) * 4;
      const add = row + Math.min(width - 1, x + radius + 1) * 4;
      r += src[add] - src[remove];
      g += src[add + 1] - src[remove + 1];
      b += src[add + 2] - src[remove + 2];
      a += src[add + 3] - src[remove + 3];
    }
  }
  return out;
}

/** Unsharp mask, fused so only one full-size scratch buffer is allocated. */
export function unsharpInPlace(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  amount: number,
  radius: number,
): void {
  if (amount <= 0) return;
  const blurred = horizontalBlur(src, width, height, radius);
  const window = radius * 2 + 1;
  const row = new Uint8ClampedArray(width * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let i = -radius; i <= radius; i++) {
        const sy = Math.min(height - 1, Math.max(0, y + i));
        const offset = (sy * width + x) * 4;
        r += blurred[offset];
        g += blurred[offset + 1];
        b += blurred[offset + 2];
        a += blurred[offset + 3];
      }
      const rowOffset = x * 4;
      row[rowOffset] = r / window;
      row[rowOffset + 1] = g / window;
      row[rowOffset + 2] = b / window;
      row[rowOffset + 3] = a / window;
    }
    const rowOffset = y * width * 4;
    for (let i = 0; i < width * 4; i += 4) {
      const offset = rowOffset + i;
      src[offset] = clamp(src[offset] + (src[offset] - row[i]) * amount);
      src[offset + 1] = clamp(src[offset + 1] + (src[offset + 1] - row[i + 1]) * amount);
      src[offset + 2] = clamp(src[offset + 2] + (src[offset + 2] - row[i + 2]) * amount);
    }
  }
}

/**
 * Staged upscale: never more than 3x in one tap set, then an exact fit.
 *
 * The buffer types are spelled out so a caller can wrap the result in an
 * `ImageData` without copying a full frame first.
 */
export function classicalPixels(
  source: Uint8ClampedArray<ArrayBuffer>,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
  kernel: Exclude<Kernel, 'area'>,
  passes: SharpenPass[],
  report?: (value: number) => void,
): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } {
  let data: Uint8ClampedArray<ArrayBuffer> = source;
  let width = sourceWidth;
  let height = sourceHeight;

  if (width === targetWidth && height === targetHeight && passes.length === 0) {
    return { data, width, height };
  }

  const overallRatio = Math.max(targetWidth / width, targetHeight / height);
  let estimate = 1;
  let plannedPasses = 0;
  while (estimate < overallRatio - 0.001 && plannedPasses < 4) {
    estimate *= Math.min(3, Math.max(1.05, overallRatio / estimate));
    plannedPasses++;
  }
  const totalPasses = Math.max(1, plannedPasses);
  let guard = 0;
  while ((width < targetWidth - 1 || height < targetHeight - 1) && guard < 4) {
    const remaining = Math.max(targetWidth / width, targetHeight / height);
    const step = Math.min(3, Math.max(1.05, remaining));
    const nextWidth = Math.min(targetWidth, Math.round(width * step));
    const nextHeight = Math.min(targetHeight, Math.round(height * step));
    const passStart = guard / totalPasses;
    const passEnd = (guard + 1) / totalPasses;
    data = resampleRows(data, width, height, nextWidth, nextHeight, kernel, (value) => {
      report?.(Math.min(0.9, (passStart + value * (passEnd - passStart)) * 0.9));
    });
    width = nextWidth;
    height = nextHeight;
    guard++;
  }
  if (width !== targetWidth || height !== targetHeight) {
    data = areaDownscale(data, width, height, targetWidth, targetHeight, (value) => {
      report?.(0.9 * (0.94 + value * 0.06));
    });
    width = targetWidth;
    height = targetHeight;
  }
  for (let i = 0; i < passes.length; i++) {
    const pass = passes[i];
    if (pass.amount > 0) {
      unsharpInPlace(data, width, height, pass.amount, Math.max(1, Math.round(pass.radius ?? 1)));
    }
    report?.(0.94 + (0.06 * (i + 1)) / Math.max(1, passes.length));
  }
  return { data, width, height };
}
