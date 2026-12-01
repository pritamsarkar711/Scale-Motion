/**
 * Runtime performance profiles.
 *
 * Every heavy tool (upscaling, matting, tracing) reads the same small profile
 * instead of inventing its own limits. Profiles trade peak quality for lower
 * GPU/CPU occupancy, smaller intermediate buffers and fewer parallel jobs.
 * They are deliberately boring data so the engine can be tested outside React.
 */

export type AccelerationMode = 'auto' | 'gpu' | 'cpu';
export type MemoryMode = 'eco' | 'balanced' | 'quality';

export interface MemoryProfile {
  id: MemoryMode;
  label: string;
  description: string;
  /** Preferred ONNX tile edge. Smaller tiles use less VRAM but more overhead. */
  tileSize: number;
  /** Upper bound for the source raster used during tracing. */
  traceEdge: number;
  /** Maximum simultaneous batch workers. */
  maxParallel: number;
  /** WASM worker threads requested from ONNX Runtime. */
  threads: number;
  /** Quiet pause between tiles / images so the host can drain GPU work. */
  pauseMs: number;
  /** Soft canvas-memory ceiling before a cooperative pause. */
  memoryCeiling: number;
}

export const MEMORY_PROFILES: Record<MemoryMode, MemoryProfile> = {
  eco: {
    id: 'eco',
    label: 'Eco',
    description: 'Lowest heat and battery use. One job at a time, smaller tiles and a lower tracing edge.',
    tileSize: 128,
    traceEdge: 1600,
    maxParallel: 1,
    threads: 1,
    pauseMs: 32,
    memoryCeiling: 0.72,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description: 'The default. Good detail with enough headroom for the rest of the system.',
    tileSize: 192,
    traceEdge: 2200,
    maxParallel: 2,
    threads: 2,
    pauseMs: 8,
    memoryCeiling: 0.84,
  },
  quality: {
    id: 'quality',
    label: 'Quality',
    description: 'Largest tiles and tracing edge. Fastest on a dedicated GPU, hottest under sustained load.',
    tileSize: 256,
    traceEdge: 3600,
    maxParallel: 3,
    threads: 4,
    pauseMs: 0,
    memoryCeiling: 0.92,
  },
};

export function profileFor(mode: MemoryMode | undefined): MemoryProfile {
  return MEMORY_PROFILES[mode ?? 'balanced'] ?? MEMORY_PROFILES.balanced;
}

/** Clamps a user-requested parallel count to what the memory profile allows. */
export function parallelLimit(mode: MemoryMode | undefined, requested = 1): number {
  const profile = profileFor(mode);
  return Math.max(1, Math.min(profile.maxParallel, Math.round(requested) || 1));
}

/** `cpu` explicitly disables WebGPU; `auto` and `gpu` both try it when present. */
export function wantsGpu(mode: AccelerationMode | undefined): boolean {
  return mode !== 'cpu';
}

/** Caps a tracing request without changing the user's output dimensions. */
export function traceEdgeFor(requested: number, mode: MemoryMode | undefined): number {
  return Math.max(500, Math.min(requested, profileFor(mode).traceEdge));
}

export function releaseCanvas(...canvases: Array<HTMLCanvasElement | null | undefined>): void {
  for (const canvas of canvases) {
    if (!canvas) continue;
    // Dropping the backing store is the only reliable way to return a large
    // canvas to the browser's pool before the next image is decoded.
    canvas.width = 1;
    canvas.height = 1;
  }
}

export function deviceMemoryGb(): number | null {
  const value = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return typeof value === 'number' && value > 0 ? value : null;
}

export interface MemorySnapshot {
  used: number;
  limit: number;
  pressure: number;
  supported: boolean;
}

export function memorySnapshot(): MemorySnapshot {
  const memory = (performance as Performance & {
    memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
  }).memory;
  if (!memory || !memory.jsHeapSizeLimit) {
    return { used: 0, limit: 0, pressure: 0, supported: false };
  }
  return {
    used: memory.usedJSHeapSize,
    limit: memory.jsHeapSizeLimit,
    pressure: memory.usedJSHeapSize / memory.jsHeapSizeLimit,
    supported: true,
  };
}

interface SchedulerLike {
  yield?: () => Promise<void>;
}
const schedulerRef = (globalThis as unknown as { scheduler?: SchedulerLike }).scheduler;

export function yieldToBrowser(ms = 0): Promise<void> {
  // Scheduler.yield hands the main thread back without the 4 ms timer clamp,
  // so progress and input stay responsive between resampling passes.
  if (ms <= 0 && schedulerRef?.yield) return schedulerRef.yield();
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

interface BatteryLike {
  level: number;
  charging: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
}
let batteryState: { level: number; charging: boolean } | null = null;
let batteryWatched = false;

function watchBattery(): void {
  if (batteryWatched || typeof navigator === 'undefined') return;
  batteryWatched = true;
  const getter = (navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }).getBattery;
  if (!getter) return;
  void getter
    .call(navigator)
    .then((battery) => {
      const update = () => {
        batteryState = { level: battery.level, charging: battery.charging };
      };
      update();
      battery.addEventListener?.('levelchange', update);
      battery.addEventListener?.('chargingchange', update);
    })
    .catch(() => {
      /* Battery status is optional. */
    });
}

export function lowPowerMode(): boolean {
  watchBattery();
  return Boolean(batteryState && !batteryState.charging && batteryState.level <= 0.2);
}

/**
 * Lets the compositor and GPU queue breathe. If the JS heap is above the
 * profile's soft ceiling we wait longer instead of firing the next tile.
 */
export async function cooperativePause(mode: MemoryMode | undefined, extraMs = 0): Promise<void> {
  const profile = profileFor(mode);
  const snapshot = memorySnapshot();
  const overloaded = snapshot.supported && snapshot.pressure > profile.memoryCeiling;
  // Below 20% while unplugged, add a short cool-down to every yield. The work
  // still finishes; it simply stops pinning the GPU and CPU at maximum.
  const batteryPause = lowPowerMode() ? 24 : 0;
  await yieldToBrowser(profile.pauseMs + extraMs + (overloaded ? 180 : 0) + batteryPause);
}

export interface BatchPoolOptions {
  concurrency: number;
  signal?: AbortSignal;
  memoryMode?: MemoryMode;
  onQueue?: (active: number) => void;
}

/**
 * Runs a bounded worker pool. The apps use this instead of `Promise.all` over
 * every file, which is what caused several decoders and inference sessions to
 * compete for VRAM at once.
 */
export async function runBatchPool<T>(
  items: T[],
  worker: (item: T, index: number) => Promise<void>,
  options: BatchPoolOptions,
): Promise<void> {
  let cursor = 0;
  let active = 0;
  const limit = Math.max(1, Math.min(items.length || 1, Math.round(options.concurrency) || 1));
  const run = async () => {
    while (true) {
      if (options.signal?.aborted) return;
      const index = cursor++;
      if (index >= items.length) return;
      active++;
      options.onQueue?.(active);
      try {
        await worker(items[index], index);
      } finally {
        active--;
        options.onQueue?.(active);
      }
      await cooperativePause(options.memoryMode);
    }
  };
  await Promise.all(Array.from({ length: limit }, () => run()));
}
