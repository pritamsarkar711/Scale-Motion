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
import { hasSession, openSession, superResolve, type TileProgress } from './onnx';
import { resample, sharpenPixels, upscaleBitmap, type SharpenPass } from './resample';
import type { Kernel } from './kernels';
import { batteryPauseMs, cooperativePause, profileFor, releaseCanvas, wantsGpu, type AccelerationMode, type MemoryMode } from './performance';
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

const CLASSICAL_KERNEL: Record<string, Exclude<Kernel, 'area'>> = {
  'sm-lanczos3': 'lanczos3',
  'sm-catmull': 'catmull',
  'sm-anime-edge': 'lanczos3',
  'sm-video-lanczos': 'lanczos3',
};

/**
 * The filter a built-in model is named for. The video worker resamples frames
 * itself, so it needs this as data rather than the canvas path below.
 */
export function classicalKernelFor(model: ModelSpec): Exclude<Kernel, 'area'> {
  return CLASSICAL_KERNEL[model.id] ?? 'lanczos3';
}

function sharpenPassesFor(model: ModelSpec, options: UpscaleOptions): SharpenPass[] {
  const amount =
    options.sharpen ?? (model.id === 'sm-catmull' ? 0.35 : model.id === 'sm-anime-edge' ? 0.45 : 0.2);
  const passes: SharpenPass[] = amount > 0 ? [{ amount, radius: 1 }] : [];
  if (model.id === 'sm-anime-edge') passes.push({ amount: 0.35, radius: 1 });
  return passes;
}

async function classical(
  canvas: HTMLCanvasElement,
  kernel: Kernel,
  target: { width: number; height: number },
  options: UpscaleOptions,
  sharpen: SharpenPass[],
): Promise<HTMLCanvasElement> {
  if (
    sharpen.length === 0 &&
    canvas.width === target.width &&
    canvas.height === target.height
  ) {
    return canvas;
  }

  // Keep the pipeline in ImageData space. Converting to a canvas between
  // passes costs a full GPU readback/writeback and doubles peak memory.
  let current = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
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
    const result = await resample(current, nextWidth, nextHeight, kernel, (value) => {
      options.onProgress?.({
        stage: 'resample',
        percent: Math.min(passEnd, passStart + Math.round(value * (passEnd - passStart))),
        detail: `${nextWidth}×${nextHeight}`,
      });
    }, options.signal);
    current = makeImageData(result.data, result.width, result.height);
    await cooperativePause(options.memoryMode, 0);
    guard++;
  }
  if (current.width !== target.width || current.height !== target.height) {
    const result = await resample(current, target.width, target.height, 'area', (value) => {
      options.onProgress?.({ stage: 'resample', percent: 82 + Math.round(value * 4), detail: `${target.width}×${target.height}` });
    }, options.signal);
    current = makeImageData(result.data, result.width, result.height);
  }

  if (sharpen.length > 0) {
    options.onProgress?.({ stage: 'refine', percent: 88, detail: 'Detail pass' });
    const result = await sharpenPixels(current.data, current.width, current.height, sharpen, (value) => {
      options.onProgress?.({ stage: 'refine', percent: 88 + Math.round(value * 8), detail: 'Detail pass' });
    }, options.signal);
    current = makeImageData(result.data, result.width, result.height);
  }
  return imageDataToCanvas(current);
}

async function onnxUpscale(
  model: ModelSpec,
  canvas: HTMLCanvasElement,
  target: { width: number; height: number },
  options: UpscaleOptions,
): Promise<HTMLCanvasElement> {
  await ensureModel(model.id);
  const profile = profileFor(options.memoryMode);
  const fresh = !hasSession(model.id);
  options.onProgress?.({ stage: 'prepare', percent: 6, detail: fresh ? 'Loading weights' : 'Model ready' });
  const entry = await openSession(model.id, () => loadWeights(model), {
    preferGpu: wantsGpu(options.acceleration),
    memoryMode: options.memoryMode,
  }).catch((error: unknown) => {
    // "Could not be loaded by ONNX Runtime" sends a user to the wrong fix when
    // the real reason is that the weights are missing or no longer verify.
    const reason = error instanceof Error ? error.message : String(error);
    if (/not installed|no longer matches|checksum|Model file not found/i.test(reason)) {
      throw new Error(reason);
    }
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
    pauseMs: profile.pauseMs + batteryPauseMs(),
    onProgress: onTile,
    signal: options.signal,
  });

  let output = imageDataToCanvas(result);
  if (output.width !== target.width || output.height !== target.height) {
    options.onProgress?.({ stage: 'refine', percent: 92, detail: 'Fitting final size' });
    const previous = output;
    const data = ctx2d(previous).getImageData(0, 0, previous.width, previous.height);
    const resized = await resample(data, target.width, target.height, 'lanczos3', undefined, options.signal);
    output = imageDataToCanvas(makeImageData(resized.data, resized.width, resized.height));
    releaseCanvas(previous);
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
    const previous = output;
    const data = ctx2d(previous).getImageData(0, 0, previous.width, previous.height);
    const kernel: Kernel = previous.width > target.width ? 'area' : 'lanczos3';
    const resized = await resample(data, target.width, target.height, kernel, undefined, options.signal);
    output = imageDataToCanvas(makeImageData(resized.data, resized.width, resized.height));
    releaseCanvas(previous);
  }
  return output;
}

export async function upscaleImage(
  image: RasterImage,
  model: ModelSpec,
  options: UpscaleOptions,
): Promise<HTMLCanvasElement> {
  const { width, height } = image;
  const target = options.target;

  // Classical models have no runtime dependency, so the entire resize and
  // detail pass can run in the worker. Only the finished frame touches the UI
  // thread; this removes the initial full-resolution canvas readback.
  if (model.runtime === 'classical') {
    assertCanvasBudget(target.width, target.height);
    options.onProgress?.({ stage: 'prepare', percent: 2, detail: `${width}×${height}` });
    try {
      const result = await upscaleBitmap(
        image.bitmap,
        width,
        height,
        target.width,
        target.height,
        classicalKernelFor(model),
        sharpenPassesFor(model, options),
        (value) => {
          options.onProgress?.({
            stage: value >= 0.94 ? 'refine' : 'resample',
            percent: Math.min(96, 8 + Math.round(value * 88)),
            detail: `${target.width}×${target.height}`,
          });
        },
        options.signal,
      );
      options.onProgress?.({ stage: 'encode', percent: 97 });
      return imageDataToCanvas(makeImageData(result.data, result.width, result.height));
    } catch (error) {
      // Once the bitmap has been transferred the worker owns it, so there is
      // nothing left to retry with. Otherwise fall back to the canvas path.
      if (options.signal?.aborted || image.bitmap.width === 0) throw error;
    }
  }

  const base = makeCanvas(width, height);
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

  let output: HTMLCanvasElement;
  if (model.runtime === 'classical') {
    output = await classical(
      base,
      classicalKernelFor(model),
      options.target,
      options,
      sharpenPassesFor(model, options),
    );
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
