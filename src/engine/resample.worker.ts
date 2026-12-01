/// <reference lib="webworker" />
/**
 * Separable resampling worker.
 * All maths is done in premultiplied linear-ish space to avoid dark halos
 * around transparent edges.
 */

type Kernel = 'lanczos3' | 'mitchell' | 'catmull' | 'bicubic' | 'area';

interface Request {
  id: number;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  outWidth: number;
  outHeight: number;
  kernel: Kernel;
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
  return kernel === 'lanczos3' ? 3 : kernel === 'mitchell' ? 2 : 2;
}

/** Horizontal pass: src (w×h RGBA8) → preallocated float buffer. */
function horizontal(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  outWidth: number,
  kernel: Exclude<Kernel, 'area'>,
  onProgress?: (value: number) => void,
): Float32Array {
  const out = new Float32Array(outWidth * height * 4);
  const filter = KERNELS[kernel];
  const radius = support(kernel);
  const scale = outWidth / width;
  const filterScale = Math.max(1, 1 / scale);
  const reach = Math.ceil(radius * filterScale);

  const reportEvery = Math.max(1, Math.floor(height / 24));
  for (let y = 0; y < height; y++) {
    if (onProgress && (y % reportEvery === 0 || y === height - 1)) onProgress((y + 1) / height);
    const rowOffset = y * width * 4;
    for (let x = 0; x < outWidth; x++) {
      const center = (x + 0.5) / scale - 0.5;
      const base = Math.floor(center);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let wsum = 0;
      for (let i = -reach; i <= reach; i++) {
        const sx = Math.min(width - 1, Math.max(0, base + i));
        const weight = filter((center - sx) / filterScale);
        if (weight === 0) continue;
        const offset = rowOffset + sx * 4;
        const alpha = src[offset + 3] / 255;
        r += src[offset] * alpha * weight;
        g += src[offset + 1] * alpha * weight;
        b += src[offset + 2] * alpha * weight;
        a += src[offset + 3] * weight;
        wsum += weight;
      }
      const outOffset = (y * outWidth + x) * 4;
      if (wsum !== 0) {
        out[outOffset] = (r / wsum) * 255;
        out[outOffset + 1] = (g / wsum) * 255;
        out[outOffset + 2] = (b / wsum) * 255;
        out[outOffset + 3] = (a / wsum);
      }
    }
  }
  return out;
}

function vertical(
  src: Float32Array,
  width: number,
  height: number,
  outHeight: number,
  kernel: Exclude<Kernel, 'area'>,
  onProgress?: (value: number) => void,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * outHeight * 4);
  const filter = KERNELS[kernel];
  const radius = support(kernel);
  const scale = outHeight / height;
  const filterScale = Math.max(1, 1 / scale);
  const reach = Math.ceil(radius * filterScale);

  const reportEvery = Math.max(1, Math.floor(outHeight / 24));
  for (let y = 0; y < outHeight; y++) {
    if (onProgress && (y % reportEvery === 0 || y === outHeight - 1)) onProgress((y + 1) / outHeight);
    const center = (y + 0.5) / scale - 0.5;
    const base = Math.floor(center);
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let wsum = 0;
      for (let i = -reach; i <= reach; i++) {
        const sy = Math.min(height - 1, Math.max(0, base + i));
        const weight = filter((center - sy) / filterScale);
        if (weight === 0) continue;
        const offset = (sy * width + x) * 4;
        const alpha = src[offset + 3] / 255;
        r += src[offset] * alpha * weight;
        g += src[offset + 1] * alpha * weight;
        b += src[offset + 2] * alpha * weight;
        a += src[offset + 3] * weight;
        wsum += weight;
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
  return out;
}

/** Area-average downscale: correct for large reductions (avoids aliasing). */
function areaDownscale(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
  onProgress?: (value: number) => void,
): Uint8ClampedArray {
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

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, buffer, width, height, outWidth, outHeight, kernel } = event.data;
  const src = new Uint8ClampedArray(buffer);
  let result: Uint8ClampedArray;
  const report = (value: number) => {
    (self as unknown as Worker).postMessage({ id, progress: Math.max(0, Math.min(1, value)) });
  };

  if (kernel === 'area' || outWidth < width * 0.5 || outHeight < height * 0.5) {
    result = areaDownscale(src, width, height, outWidth, outHeight, report);
  } else {
    const horizontalBuffer = horizontal(src, width, height, outWidth, kernel, (value) => report(value * 0.55));
    result = vertical(horizontalBuffer, outWidth, height, outHeight, kernel, (value) => report(0.55 + value * 0.45));
  }

  const output = result.buffer as ArrayBuffer;
  (self as unknown as Worker).postMessage({ id, buffer: output, width: outWidth, height: outHeight }, [output]);
};
