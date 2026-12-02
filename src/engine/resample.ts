import type { Kernel } from './kernels';
import ResampleWorker from './resample.worker?worker&inline';

export interface ResampleResult {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface SharpenPass {
  amount: number;
  radius?: number;
}

interface Pending {
  resolve: (value: ResampleResult) => void;
  reject: (reason: Error) => void;
  timer: number;
  onProgress?: (value: number) => void;
}

let worker: Worker | null = null;
let counter = 0;
const pending = new Map<number, Pending>();

/** Terminate the active worker; used for explicit cancel of long pipelines. */
export function cancelResample(): void {
  const active = worker;
  worker = null;
  active?.terminate();
  failAll('Cancelled');
}

function failAll(message: string) {
  for (const entry of pending.values()) {
    window.clearTimeout(entry.timer);
    entry.reject(new Error(message));
  }
  pending.clear();
}

function getWorker(): Worker {
  if (!worker) {
    // Inlined as a blob URL so the worker also loads from file:// in the
    // packaged desktop app, where cross-origin module workers are blocked.
    worker = new ResampleWorker();
    worker.onmessage = (event: MessageEvent<{ id: number; buffer?: ArrayBuffer; width?: number; height?: number; progress?: number; error?: string }>) => {
      const entry = pending.get(event.data.id);
      if (!entry) return;
      if (event.data.error) {
        pending.delete(event.data.id);
        window.clearTimeout(entry.timer);
        entry.reject(new Error(event.data.error));
        return;
      }
      if (typeof event.data.progress === 'number') {
        entry.onProgress?.(event.data.progress);
        return;
      }
      if (!event.data.buffer || typeof event.data.width !== 'number' || typeof event.data.height !== 'number') return;
      pending.delete(event.data.id);
      window.clearTimeout(entry.timer);
      entry.resolve({
        data: new Uint8ClampedArray(event.data.buffer),
        width: event.data.width,
        height: event.data.height,
      });
    };
    worker.onerror = (event) => {
      worker = null;
      failAll(event.message || 'Resampling worker failed');
    };
  }
  return worker;
}

/** Transfer the pixel buffer when possible; ImageData passed here is consumed. */
function takeBuffer(data: Uint8ClampedArray): ArrayBuffer {
  const buffer = data.buffer;
  if (
    buffer instanceof ArrayBuffer &&
    data.byteOffset === 0 &&
    data.byteLength === buffer.byteLength
  ) {
    return buffer;
  }
  return data.slice().buffer;
}

function send(
  payload: Record<string, unknown>,
  transfer: Transferable[],
  onProgress?: (value: number) => void,
): Promise<ResampleResult> {
  const id = ++counter;
  return new Promise<ResampleResult>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error('Resampling timed out'));
    }, 600_000);
    pending.set(id, { resolve, reject, timer, onProgress });

    let active: Worker;
    try {
      active = getWorker();
    } catch (error) {
      pending.delete(id);
      window.clearTimeout(timer);
      reject(error instanceof Error ? error : new Error('Could not start the resampling worker'));
      return;
    }

    try {
      active.postMessage({ ...payload, id }, transfer);
    } catch (error) {
      pending.delete(id);
      window.clearTimeout(timer);
      reject(error instanceof Error ? error : new Error('Could not run the resampler'));
    }
  });
}

/** Resample RGBA pixels. The supplied ImageData is consumed (zero-copy transfer). */
export function resample(
  data: ImageData,
  outWidth: number,
  outHeight: number,
  kernel: Kernel,
  onProgress?: (value: number) => void,
): Promise<ResampleResult> {
  const buffer = takeBuffer(data.data);
  return send(
    {
      kind: 'resample',
      buffer,
      width: data.width,
      height: data.height,
      outWidth,
      outHeight,
      kernel,
    },
    [buffer],
    onProgress,
  );
}

/** Run one or more unsharp passes on the worker thread; pixels are consumed. */
export function sharpenPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  passes: SharpenPass[],
  onProgress?: (value: number) => void,
): Promise<ResampleResult> {
  const buffer = takeBuffer(data);
  return send({ kind: 'sharpen', buffer, width, height, passes }, [buffer], onProgress);
}

/** Run the full classical pipeline in the worker; the bitmap is consumed. */
export function upscaleBitmap(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  targetWidth: number,
  targetHeight: number,
  kernel: Exclude<Kernel, 'area'>,
  passes: SharpenPass[],
  onProgress?: (value: number) => void,
): Promise<ResampleResult> {
  return send(
    { kind: 'pipeline', bitmap, width, height, targetWidth, targetHeight, kernel, passes },
    [bitmap],
    onProgress,
  );
}
