/**
 * Image upscaling pipeline.
 *
 * Three runtime families are supported behind one call:
 *   classical: built-in separable kernels plus detail recovery
 *   onnx: tiled transformer / ESRGAN inference through onnxruntime-web
 *   ncnn: optional Vulkan engine pack executed by the desktop shell
 */
import type { ModelSpec } from '../data/models';
import { desktop, isDesktop } from '../lib/platform';
import { loadWeights, ensureModel } from './vault';
import { openSession, superResolve, type TileProgress } from './onnx';
import { resample } from './resample';
import type { Kernel } from './kernels';
import { cooperativePause, lowPowerMode, profileFor, releaseCanvas, wantsGpu, type AccelerationMode, type MemoryMode } from './performance';
import {
  assertCanvasBudget,
  canvasToBytes,
  ctx2d,
  imageDataToCanvas,
  makeCanvas,
  makeImageData,
  type RasterImage,
} from './image';

export interface UpscaleProgress {
  stage: 'prepare' | 'resample' | 'inference' | 'refine' | 'encode';
  percent: number;
  detail?: string;
}

export interface UpscaleOptions {
  target: { width: number; height: number };
  sharpen?: number;
  signal?: AbortSignal;
  onProgress?: (progress: UpscaleProgress) => void;
  jpegQuality?: number;
  /** `cpu` forces WASM; `auto` and `gpu` try WebGPU. */
  acceleration?: AccelerationMode;
  /** Controls tile size, worker threads and cooling pauses. */
  memoryMode?: MemoryMode;
}

const CLASSICAL_KERNEL: Record<string, Kernel> = {
  'sm-lanczos3': 'lanczos3',
  'sm-catmull': 'catmull',
  'sm-anime-edge': 'lanczos3',
};

/** Unsharp mask on an ImageData buffer (separable box blur approximation). */
export function unsharpMask(canvas: HTMLCanvasElement, amount: number, radius = 1.2): HTMLCanvasElement {
  if (amount <= 0) return canvas;
  const context = ctx2d(canvas);
  const { width, height } = canvas;
  const source = context.getImageData(0, 0, width, height);
  const blurred = boxBlur(source, Math.max(1, Math.round(radius)));
  const out = new ImageData(width, height);
  const a = source.data;
  const b = blurred.data;
  const d = out.data;
  for (let i = 0; i < a.length; i += 4) {
    d[i] = clamp(a[i] + (a[i] - b[i]) * amount);
    d[i + 1] = clamp(a[i + 1] + (a[i + 1] - b[i + 1]) * amount);
    d[i + 2] = clamp(a[i + 2] + (a[i + 2] - b[i + 2]) * amount);
    d[i + 3] = a[i + 3];
  }
  const target = makeCanvas(width, height);
  ctx2d(target).putImageData(out, 0, 0);
  releaseCanvas(canvas);
  return target;
}

function clamp(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

function boxBlur(data: ImageData, radius: number): ImageData {
  const { width, height } = data;
  const temp = new Uint8ClampedArray(data.data.length);
  const out = new ImageData(width, height);
  const src = data.data;
  const window = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let i = -radius; i <= radius; i++) {
        const sx = Math.min(width - 1, Math.max(0, x + i));
        const offset = (y * width + sx) * 4;
        r += src[offset];
        g += src[offset + 1];
        b += src[offset + 2];
        a += src[offset + 3];
      }
      const offset = (y * width + x) * 4;
      temp[offset] = r / window;
      temp[offset + 1] = g / window;
      temp[offset + 2] = b / window;
      temp[offset + 3] = a / window;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let i = -radius; i <= radius; i++) {
        const sy = Math.min(height - 1, Math.max(0, y + i));
        const offset = (sy * width + x) * 4;
        r += temp[offset];
        g += temp[offset + 1];
        b += temp[offset + 2];
        a += temp[offset + 3];
      }
      const offset = (y * width + x) * 4;
      out.data[offset] = r / window;
      out.data[offset + 1] = g / window;
      out.data[offset + 2] = b / window;
      out.data[offset + 3] = a / window;
    }
  }
  return out;
}

async function classical(
  canvas: HTMLCanvasElement,
  kernel: Kernel,
  target: { width: number; height: number },
  options: UpscaleOptions,
): Promise<HTMLCanvasElement> {
  let current = canvas;
  let guard = 0;
  const overallRatio = Math.max(target.width / canvas.width, target.height / canvas.height);
  let estimate = 1;
  let plannedPasses = 0;
  while (estimate < overallRatio - 0.001 && plannedPasses < 4) {
    const remaining = overallRatio / estimate;
    estimate *= Math.min(3, Math.max(1.05, remaining));
    plannedPasses++;
  }
  const totalPasses = Math.max(1, plannedPasses);
  while (
    (current.width < target.width - 1 || current.height < target.height - 1) &&
    guard < 4
  ) {
    if (options.signal?.aborted) throw new Error('Cancelled');
    const remaining = Math.max(target.width / current.width, target.height / current.height);
    const step = Math.min(3, Math.max(1.05, remaining));
    const nextWidth = Math.min(target.width, Math.round(current.width * step));
    const nextHeight = Math.min(target.height, Math.round(current.height * step));
    const passStart = 8 + Math.round((guard / totalPasses) * 74);
    const passEnd = 8 + Math.round(((guard + 1) / totalPasses) * 74);
    options.onProgress?.({ stage: 'resample', percent: passStart, detail: `${nextWidth}×${nextHeight}` });
    const data = ctx2d(current).getImageData(0, 0, current.width, current.height);
    const result = await resample(data, nextWidth, nextHeight, kernel, (value) => {
      options.onProgress?.({
        stage: 'resample',
        percent: Math.min(passEnd, passStart + Math.round(value * (passEnd - passStart))),
        detail: `${nextWidth}×${nextHeight}`,
      });
    });
    const previous = current;
    current = imageDataToCanvas(makeImageData(result.data, result.width, result.height));
    // Release the intermediate buffer before the next pass allocates another one.
    if (previous !== canvas) releaseCanvas(previous);
    await cooperativePause(options.memoryMode, 0);
    guard++;
  }
  if (current.width !== target.width || current.height !== target.height) {
    const data = ctx2d(current).getImageData(0, 0, current.width, current.height);
    const result = await resample(data, target.width, target.height, 'area', (value) => {
      options.onProgress?.({ stage: 'resample', percent: 82 + Math.round(value * 4), detail: `${target.width}×${target.height}` });
    });
    const previous = current;
    current = imageDataToCanvas(makeImageData(result.data, result.width, result.height));
    if (previous !== canvas) releaseCanvas(previous);
  }
  return current;
}

async function onnxUpscale(
  model: ModelSpec,
  canvas: HTMLCanvasElement,
  target: { width: number; height: number },
  options: UpscaleOptions,
): Promise<HTMLCanvasElement> {
  await ensureModel(model.id);
  options.onProgress?.({ stage: 'prepare', percent: 6, detail: 'Loading weights' });
  const bytes = await loadWeights(model);
  const profile = profileFor(options.memoryMode);
  const entry = await openSession(model.id, bytes, {
    preferGpu: wantsGpu(options.acceleration),
    memoryMode: options.memoryMode,
  }).catch(async () => {
    throw new Error('This model could not be loaded by ONNX Runtime.');
  });
  const source = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);

  const onTile = (p: TileProgress) => {
    options.onProgress?.({
      stage: 'inference',
      percent: 10 + Math.round((p.done / p.total) * 78),
      detail: `Tile ${p.done}/${p.total}${entry.backend === 'webgpu' ? ' · GPU' : ' · CPU'}`,
    });
  };

  const result = await superResolve(entry, source, model.scale, {
    // The profile tile keeps VRAM use bounded; never exceed the model's own
    // native input window.
    tile: Math.min(model.inputSize ?? profile.tileSize, profile.tileSize),
    pad: 8,
    range: model.range ?? '0-1',
    pauseMs: profile.pauseMs + (lowPowerMode() ? 24 : 0),
    onProgress: onTile,
    signal: options.signal,
  });

  let output = imageDataToCanvas(result);
  if (output.width !== target.width || output.height !== target.height) {
    options.onProgress?.({ stage: 'refine', percent: 92, detail: 'Fitting final size' });
    if (output.width > target.width) {
      const data = ctx2d(output).getImageData(0, 0, output.width, output.height);
      const resized = await resample(data, target.width, target.height, 'lanczos3');
      output = imageDataToCanvas(makeImageData(resized.data, resized.width, resized.height));
    } else {
      const data = ctx2d(output).getImageData(0, 0, output.width, output.height);
      const resized = await resample(data, target.width, target.height, 'lanczos3');
      output = imageDataToCanvas(makeImageData(resized.data, resized.width, resized.height));
    }
  }
  return output;
}

async function ncnnUpscale(
  model: ModelSpec,
  canvas: HTMLCanvasElement,
  target: { width: number; height: number },
  options: UpscaleOptions,
): Promise<HTMLCanvasElement> {
  if (!isDesktop || !desktop) {
    throw new Error('Install the Vulkan engine pack to run this model, or choose a built-in model.');
  }
  if (!model.engineId) throw new Error('This model has no engine assigned.');
  if (options.acceleration === 'cpu') throw new Error('This engine needs a GPU. Choose Auto or GPU in Performance controls.');
  options.onProgress?.({ stage: 'prepare', percent: 8, detail: 'Encoding frame' });
  const png = await canvasToBytes(canvas, 'image/png');
  options.onProgress?.({ stage: 'inference', percent: 24, detail: 'GPU pass' });
  const result = await desktop.engines.run({
    engineId: model.engineId,
    modelName: model.engineModel ?? model.id,
    inputBytes: png,
    inputName: 'input.png',
    scale: model.scale,
  });
  if (!result.ok || !result.bytes) throw new Error(result.error || 'The GPU engine failed.');
  options.onProgress?.({ stage: 'refine', percent: 90, detail: 'Decoding' });
  const blob = new Blob([result.bytes as BlobPart], { type: 'image/png' });
  const bitmap = await createImageBitmap(blob);
  let output = makeCanvas(bitmap.width, bitmap.height);
  ctx2d(output).drawImage(bitmap, 0, 0);
  bitmap.close();
  if (output.width !== target.width || output.height !== target.height) {
    const data = ctx2d(output).getImageData(0, 0, output.width, output.height);
    const kernel: Kernel = output.width > target.width ? 'area' : 'lanczos3';
    const resized = await resample(data, target.width, target.height, kernel);
    output = imageDataToCanvas(makeImageData(resized.data, resized.width, resized.height));
  }
  return output;
}

export async function upscaleImage(
  image: RasterImage,
  model: ModelSpec,
  options: UpscaleOptions,
): Promise<HTMLCanvasElement> {
  const base = makeCanvas(image.width, image.height);
  ctx2d(base).drawImage(image.bitmap, 0, 0);
  const output = await upscaleCanvas(base, model, options);
  // Classical resampling can legitimately return the input canvas when the
  // target already matches the source; never clear the result in that case.
  if (output !== base) releaseCanvas(base);
  return output;
}

/** Canvas-in / canvas-out entry point, also used by the video pipeline. */
export async function upscaleCanvas(
  base: HTMLCanvasElement,
  model: ModelSpec,
  options: UpscaleOptions,
): Promise<HTMLCanvasElement> {
  const { width, height } = options.target;
  assertCanvasBudget(width, height);
  options.onProgress?.({ stage: 'prepare', percent: 2, detail: `${base.width}×${base.height}` });
  await new Promise((resolve) => setTimeout(resolve, 16));

  let output: HTMLCanvasElement;
  if (model.runtime === 'classical') {
    output = await classical(base, CLASSICAL_KERNEL[model.id] ?? 'lanczos3', options.target, options);
    const amount =
      options.sharpen ?? (model.id === 'sm-catmull' ? 0.35 : model.id === 'sm-anime-edge' ? 0.45 : 0.2);
    options.onProgress?.({ stage: 'refine', percent: 88, detail: 'Detail pass' });
    output = unsharpMask(output, amount, 1);
    if (model.id === 'sm-anime-edge') output = unsharpMask(output, 0.35, 1);
  } else if (model.runtime === 'onnx') {
    output = await onnxUpscale(model, base, options.target, options);
  } else {
    output = await ncnnUpscale(model, base, options.target, options);
  }

  options.onProgress?.({ stage: 'encode', percent: 97 });
  return output;
}

/** Preview helper: fits an image into a display box without upscaling. */
export function fitPreview(
  image: { width: number; height: number },
  box: { width: number; height: number },
): { width: number; height: number } {
  const ratio = Math.min(box.width / image.width, box.height / image.height, 1);
  return { width: Math.round(image.width * ratio), height: Math.round(image.height * ratio) };
}
