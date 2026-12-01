import type { Kernel } from './kernels';
import ResampleWorker from './resample.worker?worker&inline';

export interface ResampleResult {
  data: Uint8ClampedArray;
  width: number;
  height: number;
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
    worker.onmessage = (event: MessageEvent<{ id: number; buffer?: ArrayBuffer; width?: number; height?: number; progress?: number }>) => {
      const entry = pending.get(event.data.id);
      if (!entry) return;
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

export function resample(
  data: ImageData,
  outWidth: number,
  outHeight: number,
  kernel: Kernel,
  onProgress?: (value: number) => void,
): Promise<ResampleResult> {
  const id = ++counter;
  const buffer = data.data.slice().buffer;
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
      active.postMessage({ id, buffer, width: data.width, height: data.height, outWidth, outHeight, kernel }, [buffer]);
    } catch (error) {
      pending.delete(id);
      window.clearTimeout(timer);
      reject(error instanceof Error ? error : new Error('Could not run the resampler'));
    }
  });
}
