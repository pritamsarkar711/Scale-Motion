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

/**
 * Total memory the browser is willing to admit to, in whole GB. The platform
 * quantizes it and some hosts omit it entirely, so a null means "unknown" and
 * never "small".
 */
export function reportedMemoryGb(): number | null {
  const value = (navigator as unknown as { deviceMemory?: number }).deviceMemory;
  return typeof value === 'number' && value > 0 ? value : null;
}

/**
 * The profile to start a fresh install on. A 4 GB machine spends Balanced's
 * extra parallelism swapping rather than rendering, so it opens on Eco; an
 * unknown machine keeps the shipped default instead of being guessed downward.
 * Only a default — Settings always wins and nothing here writes a preference.
 */
export function defaultMemoryMode(memoryGb: number | null = reportedMemoryGb()): MemoryMode {
  return memoryGb !== null && memoryGb <= 4 ? 'eco' : 'balanced';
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

/**
 * Power state.
 *
 * Two hosts, two authorities. The desktop shell is the only reliable source for
 * "is the cable plugged in" — Chromium's Battery Status API is deprecated and
 * Electron has its own `powerMonitor`, so the main process pushes that fact.
 * The web API is still the only source for a *percentage*, and it may be absent
 * entirely. Everything is merged into one reading so a machine that reports
 * neither stays on the unthrottled path instead of guessing.
 */
export type PowerSource = 'desktop' | 'browser' | 'unknown';

export interface PowerStatus {
  /** `null` means the host never told us; never treat that as "on battery". */
  unplugged: boolean | null;
  /** Battery fraction 0-1, or `null` when no percentage is exposed. */
  level: number | null;
  source: PowerSource;
}

/** Below this fraction while unplugged, every yield gets a cool-down. */
export const LOW_BATTERY_LEVEL = 0.2;
/** Extra pause added to a yield while the governor is engaged. */
export const BATTERY_PAUSE_MS = 24;

let desktopOnBattery: boolean | null = null;
let batteryLevel: number | null = null;
let batteryCharging: boolean | null = null;

/** Fed by the desktop shell; `null` forgets the fact again. */
export function applyDesktopPower(onBattery: boolean | null): void {
  desktopOnBattery = onBattery;
}

/** Fed by the browser's Battery Status API, or by a test double. */
export function applyBrowserPower(power: { level: number; charging: boolean } | null): void {
  batteryLevel = power ? clamp01(power.level) : null;
  batteryCharging = power ? power.charging : null;
}

function clamp01(value: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : null;
}

export function powerStatus(): PowerStatus {
  watchPower();
  const unplugged = desktopOnBattery ?? (batteryCharging === null ? null : !batteryCharging);
  const source: PowerSource =
    desktopOnBattery !== null ? 'desktop' : batteryLevel !== null || batteryCharging !== null ? 'browser' : 'unknown';
  return { unplugged, level: batteryLevel, source };
}

/** True only when the machine is provably running on its battery. */
export function lowPowerMode(): boolean {
  const status = powerStatus();
  if (status.unplugged !== true) return false;
  // The shell has no percentage API, so "unplugged" alone is enough to cool the
  // GPU down; a browser that reports a level only qualifies when it is low.
  return status.level === null || status.level <= LOW_BATTERY_LEVEL;
}

/** The extra pause a yield deserves right now (0 when plugged in or unknown). */
export function batteryPauseMs(): number {
  return lowPowerMode() ? BATTERY_PAUSE_MS : 0;
}

interface BatteryLike {
  level: number;
  charging: boolean;
  addEventListener?: (type: string, listener: () => void) => void;
}

let powerWatchStarted = false;

/**
 * Starts the web-path read once. It is asynchronous, so the first call still
 * sees `unknown`; kicking it off at module load means it has usually landed
 * before the first tile of a job is submitted.
 */
function watchPower(): void {
  if (powerWatchStarted || typeof navigator === 'undefined') return;
  powerWatchStarted = true;
  const getter = (navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }).getBattery;
  if (typeof getter !== 'function') return;
  void getter
    .call(navigator)
    .then((battery) => {
      const update = () => applyBrowserPower({ level: battery.level, charging: battery.charging });
      update();
      battery.addEventListener?.('levelchange', update);
      battery.addEventListener?.('chargingchange', update);
    })
    .catch(() => {
      /* Battery status is optional; the desktop shell may still report it. */
    });
}

watchPower();

/**
 * Lets the compositor and GPU queue breathe. If the JS heap is above the
 * profile's soft ceiling we wait longer instead of firing the next tile.
 */
export async function cooperativePause(mode: MemoryMode | undefined, extraMs = 0): Promise<void> {
  const profile = profileFor(mode);
  const snapshot = memorySnapshot();
  const overloaded = snapshot.supported && snapshot.pressure > profile.memoryCeiling;
  // Re-read the power state on every pause: unplugging or crossing the low
  // threshold changes the next yield, not the job that is already running.
  await yieldToBrowser(profile.pauseMs + extraMs + (overloaded ? 180 : 0) + batteryPauseMs());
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
