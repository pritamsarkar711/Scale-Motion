/**
 * ONNX Runtime wrapper.
 *
 * onnxruntime-web is loaded lazily so the app starts instantly and only pays
 * the runtime cost once a model is actually used. WebGPU is preferred when the
 * host exposes it; WASM (multi-threaded when cross-origin isolated) is the
 * dependable fallback.
 */
import type * as OrtNamespace from 'onnxruntime-web';
import { profileFor, type MemoryMode } from './performance';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url';

let ortPromise: Promise<typeof OrtNamespace> | null = null;
export type OrtSession = OrtNamespace.InferenceSession;

export type DeviceBackend = 'webgpu' | 'wasm';

interface SessionEntry {
  session: OrtSession;
  inputName: string;
  outputName: string;
  backend: DeviceBackend;
  inputDims: readonly (number | string)[];
}

const sessions = new Map<string, SessionEntry>();
let backendPreference: DeviceBackend | null = null;

export async function getOrt(): Promise<typeof OrtNamespace> {
  if (!ortPromise) {
    // The WebGPU build ships the asyncify WASM once; using it here as well as
    // in the vision worker keeps a single runtime binary in the release.
    ortPromise = import('onnxruntime-web/webgpu').then((ort) => {
      ort.env.logLevel = 'error';
      const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
      ort.env.wasm.numThreads = isolated ? Math.min(4, Math.max(1, Math.floor((navigator.hardwareConcurrency || 4) / 2))) : 1;
      ort.env.wasm.simd = true;
      ort.env.wasm.proxy = false;
      // One emitted binary shared with the vision worker.
      ort.env.wasm.wasmPaths = { wasm: ortWasmUrl, mjs: ortMjsUrl };
      return ort;
    });
  }
  return ortPromise;
}

export function gpuAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

let adapterPromise: Promise<boolean> | null = null;

/**
 * Whether a GPU context can actually be created. `'gpu' in navigator` is not
 * enough: locked-down builds, software renderers and remote desktops expose the
 * API but hand back a null adapter, and asking for a WebGPU session then throws.
 */
function hasGpuAdapter(): Promise<boolean> {
  if (!adapterPromise) {
    adapterPromise = (async () => {
      if (!gpuAvailable()) return false;
      try {
        const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown | null> } }).gpu;
        return Boolean(await gpu?.requestAdapter());
      } catch {
        return false;
      }
    })();
  }
  return adapterPromise;
}

export function activeBackend(): DeviceBackend | null {
  return backendPreference;
}

async function createSession(bytes: Uint8Array, backend: DeviceBackend): Promise<SessionEntry> {
  const ort = await getOrt();
  const tryCreate = async (providers: string[]): Promise<OrtSession> =>
    ort.InferenceSession.create(bytes as Uint8Array, {
      executionProviders: providers as never,
      graphOptimizationLevel: 'all',
      executionMode: 'sequential',
    });

  // One node that the GPU provider cannot implement makes the whole WebGPU
  // request throw, and the session then lands on WASM. Measured on the reference
  // laptop with the 1024×1024 matte model: 27 s per frame on one thread against
  // a fraction of that on the GPU. Naming the CPU provider alongside lets the
  // few unsupported nodes run there while the convolutions stay on the GPU.
  const session =
    backend === 'webgpu'
      ? await tryCreate(['webgpu']).catch(() => tryCreate(['webgpu', 'wasm']))
      : await tryCreate(['wasm']);
  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  const inputDims = ((session.inputMetadata?.[0] as { dimensions?: readonly (number | string)[] } | undefined)?.dimensions ?? []) as readonly (number | string)[];
  return { session, inputName, outputName, backend, inputDims };
}

export async function openSession(
  cacheKey: string,
  bytes: Uint8Array | (() => Promise<Uint8Array>),
  options?: { preferGpu?: boolean; memoryMode?: MemoryMode; backend?: DeviceBackend | 'auto' },
): Promise<SessionEntry> {
  // Answered before anything else, because a video hands the same model to this
  // function once per frame: reading the weight file to build a session that
  // already exists is the most expensive way to do nothing.
  const cached = sessions.get(cacheKey);
  if (cached) return cached;

  const ort = await getOrt();
  const profile = profileFor(options?.memoryMode);
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  ort.env.wasm.numThreads = Math.max(1, Math.min(profile.threads, Math.max(1, Math.floor(cores / 2))));

  const weights = typeof bytes === 'function' ? await bytes() : bytes;
  const preferGpu = options?.backend === 'wasm'
    ? false
    : options?.backend === 'webgpu'
      ? true
      : options?.preferGpu !== false;
  if (preferGpu && backendPreference !== 'wasm' && (await hasGpuAdapter())) {
    try {
      const entry = await createSession(weights, 'webgpu');
      backendPreference = 'webgpu';
      sessions.set(cacheKey, entry);
      return entry;
    } catch {
      backendPreference = 'wasm';
    }
  }
  const entry = await createSession(weights, 'wasm');
  backendPreference = 'wasm';
  sessions.set(cacheKey, entry);
  return entry;
}

/** True when a session for this key exists, so no weight read is needed. */
export function hasSession(cacheKey: string): boolean {
  return sessions.has(cacheKey);
}

export async function releaseSession(cacheKey: string): Promise<void> {
  const entry = sessions.get(cacheKey);
  if (!entry) return;
  sessions.delete(cacheKey);
  await entry.session.release().catch(() => undefined);
}

export async function releaseAll(): Promise<void> {
  for (const key of Array.from(sessions.keys())) await releaseSession(key);
  // Forget the negotiated provider too, so the next run honours a newly
  // selected acceleration mode instead of reusing the old badge/state.
  backendPreference = null;
}

/* ------------------------------------------------------------------ tensors */

/** RGBA ImageData → NCHW Float32 tensor in 0..1 (or 0..255). */
export function imageToTensor(data: ImageData, range: '0-1' | '0-255' = '0-1', channels = 3): Float32Array {
  const { width, height } = data;
  const out = new Float32Array(width * height * channels);
  const divisor = range === '0-255' ? 1 : 1 / 255;
  for (let i = 0, p = 0; i < data.data.length; i += 4, p++) {
    out[p] = data.data[i] * divisor;
    if (channels > 1) out[p + width * height] = data.data[i + 1] * divisor;
    if (channels > 2) out[p + width * height * 2] = data.data[i + 2] * divisor;
  }
  return out;
}

export function tensorToImageData(
  tensor: Float32Array,
  dims: readonly number[],
  width: number,
  height: number,
): ImageData {
  const out = new ImageData(width, height);
  const data = out.data;
  const planar = dims.length === 4 && dims[1] === 3;
  if (planar) {
    const plane = width * height;
    for (let i = 0; i < plane; i++) {
      const r = tensor[i];
      const g = tensor[i + plane];
      const b = tensor[i + plane * 2];
      data[i * 4] = clamp255(r * 255);
      data[i * 4 + 1] = clamp255(g * 255);
      data[i * 4 + 2] = clamp255(b * 255);
      data[i * 4 + 3] = 255;
    }
  } else {
    for (let i = 0; i < width * height; i++) {
      data[i * 4] = clamp255(tensor[i * 3] * 255);
      data[i * 4 + 1] = clamp255(tensor[i * 3 + 1] * 255);
      data[i * 4 + 2] = clamp255(tensor[i * 3 + 2] * 255);
      data[i * 4 + 3] = 255;
    }
  }
  return out;
}

export function clamp255(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : value;
}

/* ------------------------------------------------------------ inference ops */

export interface TileProgress {
  done: number;
  total: number;
}

/**
 * Tiled super-resolution. Tiles overlap by `pad` pixels and the overlap is
 * cropped from the scaled result, which removes visible seams.
 */
export async function superResolve(
  entry: SessionEntry,
  source: ImageData,
  modelScale: number,
  options: {
    tile?: number;
    pad?: number;
    range?: '0-1' | '0-255';
    pauseMs?: number;
    onProgress?: (progress: TileProgress) => void;
    signal?: AbortSignal;
  } = {},
): Promise<ImageData> {
  const ort = await getOrt();
  const tile = Math.max(64, options.tile ?? 256);
  const pad = options.pad ?? 8;
  const range = options.range ?? '0-1';
  const pauseMs = Math.max(0, options.pauseMs ?? 0);

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = source.width;
  srcCanvas.height = source.height;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) throw new Error('Canvas 2D is unavailable');
  srcCtx.putImageData(source, 0, 0);

  const cols = Math.ceil(source.width / tile);
  const rows = Math.ceil(source.height / tile);
  const total = cols * rows;
  void modelScale;

  let output: ImageData | null = null;
  let done = 0;

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      if (options.signal?.aborted) throw new Error('Cancelled');
      const x0 = col * tile;
      const y0 = row * tile;
      const w = Math.min(tile, source.width - x0);
      const h = Math.min(tile, source.height - y0);
      const ex0 = Math.max(0, x0 - pad);
      const ey0 = Math.max(0, y0 - pad);
      const ex1 = Math.min(source.width, x0 + w + pad);
      const ey1 = Math.min(source.height, y0 + h + pad);

      const tileData = srcCtx.getImageData(ex0, ey0, ex1 - ex0, ey1 - ey0);
      const tensor = imageToTensor(tileData, range);
      const input = new ort.Tensor('float32', tensor, [1, 3, tileData.height, tileData.width]);
      const results = await entry.session.run({ [entry.inputName]: input });
      const first = results[entry.outputName];
      const dims = first.dims as number[];
      const outH = dims[dims.length - 2];
      const outW = dims[dims.length - 1];
      const widthScale = outW / tileData.width;
      const heightScale = outH / tileData.height;
      if (row === 0 && col === 0) {
        output = new ImageData(
          Math.round(source.width * widthScale),
          Math.round(source.height * heightScale),
        );
      }
      if (!output) throw new Error('Inference produced no output');

      const data = first.data as Float32Array;
      const dst = output.data;
      const offsetX = Math.round((x0 - ex0) * widthScale);
      const offsetY = Math.round((y0 - ey0) * heightScale);
      const copyW = Math.round(w * widthScale);
      const copyH = Math.round(h * heightScale);
      const dstX = Math.round(x0 * widthScale);
      const dstY = Math.round(y0 * heightScale);
      const plane = outW * outH;

      for (let y = 0; y < copyH; y++) {
        const sy = y + offsetY;
        if (sy >= outH) continue;
        const dy = dstY + y;
        if (dy >= output.height) break;
        for (let x = 0; x < copyW; x++) {
          const sx = x + offsetX;
          if (sx >= outW) break;
          const dx = dstX + x;
          if (dx >= output.width) break;
          const s = sy * outW + sx;
          const d = (dy * output.width + dx) * 4;
          dst[d] = clamp255(data[s] * 255);
          dst[d + 1] = clamp255(data[s + plane] * 255);
          dst[d + 2] = clamp255(data[s + plane * 2] * 255);
          dst[d + 3] = 255;
        }
      }

      done++;
      options.onProgress?.({ done, total });
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
  }

  if (!output) throw new Error('Inference produced no output');
  // The source copy is no longer needed once every tile has been read.
  srcCanvas.width = 1;
  srcCanvas.height = 1;
  return output;
}

/** Segmentation: returns a 0..1 alpha mask at `size`×`size`. */
export interface MatteNormalization {
  mean: [number, number, number];
  std: [number, number, number];
  /** BiRefNet heads emit logits; rembg applies a sigmoid before scaling. */
  sigmoid?: boolean;
}

export async function segment(
  entry: SessionEntry,
  input: ImageData,
  options: { size: number; outputIndex?: number; normalization?: MatteNormalization },
): Promise<{ mask: Float32Array; width: number; height: number }> {
  const ort = await getOrt();
  const size = options.size;
  const tensor = imageToTensor(input);
  // Each rembg family has its own input statistics. Raw 0..1 data makes ISNet
  // and U2Net clip hair and dark clothing, so apply the model's own mean/std.
  const mean = options.normalization?.mean ?? [0.485, 0.456, 0.406];
  const std = options.normalization?.std ?? [0.229, 0.224, 0.225];
  const plane = input.width * input.height;
  for (let i = 0; i < tensor.length; i++) {
    const channel = i < plane ? 0 : i < plane * 2 ? 1 : 2;
    tensor[i] = (tensor[i] - mean[channel]) / std[channel];
  }
  const ortInput = new ort.Tensor('float32', tensor, [1, 3, input.height, input.width]);
  const results = await entry.session.run({ [entry.inputName]: ortInput });
  const names = entry.session.outputNames;
  const chosen = names[Math.min(options.outputIndex ?? 0, names.length - 1)];
  const output = results[chosen];
  const dims = output.dims as number[];
  const height = dims[dims.length - 2];
  const width = dims[dims.length - 1];
  const values = output.data as Float32Array;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    if (options.normalization?.sigmoid) values[i] = 1 / (1 + Math.exp(-values[i]));
    if (values[i] < min) min = values[i];
    if (values[i] > max) max = values[i];
  }
  const span = max - min || 1;
  const mask = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) mask[i] = (values[i] - min) / span;
  void size;
  return { mask, width, height };
}
