/**
 * Scalmo local vision — on-device metadata.
 *
 * The model files are fetched once from a public model host and cached by the
 * browser. Nothing is sent anywhere: no account, key, provider or usage limit.
 * The worker imports the runtime lazily so the main bundle stays small and a
 * parsing task never freezes the editor.
 */
import type { ImageAnalysis } from './metadata';
import { generateLocalMetadata, type MetadataResult } from './metadata';
import { reportedMemoryGb, wantsGpu, type AccelerationMode } from './performance';
import { freeDiskBytes, formatBytes } from '../lib/platform';

export type VisionDevice = 'webgpu' | 'wasm';

export type LocalVisionId = 'scalmo-nano' | 'scalmo-lite' | 'scalmo-flash' | 'scalmo-plus' | 'scalmo-max';

/**
 * The tiers were branded "Squlmo" before the product settled on Scalmo. A stored
 * choice has to keep resolving to the same model, so the old ids map to the new
 * ones instead of falling back to a different tier.
 */
export const LEGACY_VISION_IDS: Record<string, LocalVisionId> = {
  'squlmo-nano': 'scalmo-nano',
  'squlmo-lite': 'scalmo-lite',
  'squlmo-flash': 'scalmo-flash',
  'squlmo-pro-lite': 'scalmo-plus',
  'squlmo-pro': 'scalmo-max',
};

interface VisionSpec {
  id: LocalVisionId;
  name: string;
  repo: string;
  kind: 'caption' | 'vlm';
  /**
   * Bytes the first run downloads, measured 2026-12-05 by resolving the same
   * dtype each device asks for against the host's file metadata. The quantized
   * variants differ per device, so a single number would be wrong half the time.
   * scripts/qa/vision.mjs keeps these figures against the resolver.
   */
  downloadBytes: Record<VisionDevice, number>;
  /** The licence the model card declares, shown because stock copy is commercial. */
  licence: string;
  /** What the tier is for, so the choice is about output rather than size. */
  note: string;
  /** Weights a machine should hold without swapping. */
  minRamGb: number;
}

export const LOCAL_VISION: Record<LocalVisionId, VisionSpec> = {
  'scalmo-nano': {
    id: 'scalmo-nano',
    name: 'Scalmo Nano',
    repo: 'Xenova/vit-gpt2-image-captioning',
    kind: 'caption',
    downloadBytes: { webgpu: 248_167_043, wasm: 248_167_043 },
    licence: 'Apache-2.0',
    note: 'One-line caption. The only tier that fits a 4 GB machine.',
    minRamGb: 4,
  },
  'scalmo-lite': {
    id: 'scalmo-lite',
    name: 'Scalmo Lite',
    repo: 'HuggingFaceTB/SmolVLM-256M-Instruct',
    kind: 'vlm',
    downloadBytes: { webgpu: 296_299_644, wasm: 182_318_279 },
    licence: 'Apache-2.0',
    note: 'Fast subject naming. The default for integrated graphics.',
    minRamGb: 6,
  },
  'scalmo-flash': {
    id: 'scalmo-flash',
    name: 'Scalmo Flash',
    repo: 'HuggingFaceTB/SmolVLM-500M-Instruct',
    kind: 'vlm',
    downloadBytes: { webgpu: 452_954_026, wasm: 346_747_144 },
    licence: 'Apache-2.0',
    note: 'More vocabulary, still small enough for a laptop GPU.',
    minRamGb: 8,
  },
  'scalmo-plus': {
    id: 'scalmo-plus',
    name: 'Scalmo Plus',
    repo: 'onnx-community/LFM2.5-VL-450M-ONNX',
    kind: 'vlm',
    downloadBytes: { webgpu: 548_138_284, wasm: 459_422_759 },
    // The card declares "other" with the name lfm1.0, which is not Apache-2.0.
    licence: 'LFM-1.0',
    note: 'Longer descriptions on a mid-range desktop.',
    minRamGb: 12,
  },
  'scalmo-max': {
    id: 'scalmo-max',
    name: 'Scalmo Max',
    repo: 'onnx-community/Qwen3-VL-2B-Instruct-ONNX',
    kind: 'vlm',
    downloadBytes: { webgpu: 1_382_218_906, wasm: 1_529_986_291 },
    // No licence is declared on this export, so the page says so plainly.
    licence: 'Not declared',
    note: 'Best read on a workhorse machine. About 1.3 GB to download once.',
    minRamGb: 16,
  },
};

export interface VisionModelChoice {
  id: LocalVisionId;
  name: string;
  repo: string;
  kind: 'caption' | 'vlm';
  licence: string;
  note: string;
  minRamGb: number;
  downloadBytes: Record<VisionDevice, number>;
}

export const LOCAL_VISION_MODELS: VisionModelChoice[] = Object.values(LOCAL_VISION).map(
  ({ id, name, repo, kind, licence, note, minRamGb, downloadBytes }) => ({
    id,
    name,
    repo,
    kind,
    licence,
    note,
    minRamGb,
    downloadBytes,
  }),
);

export function localVisionSpec(id: string): VisionSpec {
  const resolved = LEGACY_VISION_IDS[id] ?? id;
  return LOCAL_VISION[resolved as LocalVisionId] ?? LOCAL_VISION['scalmo-lite'];
}

/** Bytes the tier needs on the device we are about to use, plus room to unpack. */
export function visionDownloadBytes(id: string, device: VisionDevice): number {
  return localVisionSpec(id).downloadBytes[device];
}

/**
 * Ask for a tier the machine can hold. `navigator.deviceMemory` is quantized by
 * the browser and missing on some hosts, so an unknown count picks the middle of
 * the ladder rather than the top.
 */
export function recommendVisionTier(input: { device: VisionDevice; memoryGb?: number | null; lowPower?: boolean }): LocalVisionId {
  const ladder: LocalVisionId[] = ['scalmo-nano', 'scalmo-lite', 'scalmo-flash', 'scalmo-plus', 'scalmo-max'];
  const memory = Number.isFinite(input.memoryGb ?? NaN) ? (input.memoryGb as number) : 8;
  let picked: LocalVisionId = 'scalmo-nano';
  for (const id of ladder) {
    if (LOCAL_VISION[id].minRamGb <= memory) picked = id;
  }
  // A 2 B model is the one tier whose weights alone can overwhelm a bus-powered
  // GPU, and a battery run should not try.
  if (picked === 'scalmo-max' && (input.device !== 'webgpu' || input.lowPower)) picked = 'scalmo-flash';
  return picked;
}

/** The tier this machine should start on, plus the signals behind the choice. */
export async function recommendLocalTier(
  acceleration?: AccelerationMode,
  lowPower = false,
): Promise<{ id: LocalVisionId; device: VisionDevice; memoryGb: number | null }> {
  const device = await detectDevice(acceleration);
  const memoryGb = reportedMemoryGb();
  return { id: recommendVisionTier({ device, memoryGb, lowPower }), device, memoryGb };
}

/**
 * Refuse before the first byte moves. A model interrupted by a full disk stays in
 * the browser cache as a partial file that loads as a corrupt model, which is far
 * worse to recover from than a declined run.
 */
export async function visionSpaceShortfall(id: string, device: VisionDevice): Promise<string | null> {
  const free = await freeDiskBytes();
  if (free === null) return null;
  const needed = Math.round(visionDownloadBytes(id, device) * 1.15);
  if (free >= needed) return null;
  return `Not enough free space for ${localVisionSpec(id).name}: needs about ${formatBytes(needed)}, ${formatBytes(free)} available.`;
}

export interface VisionProgress {
  phase: 'loading' | 'generating' | 'reading';
  percent: number;
  detail?: string;
}

function visionEndpoint(): string | undefined {
  try {
    return localStorage.getItem('scalmo:vision-endpoint') || undefined;
  } catch {
    return undefined;
  }
}

interface Pending {
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  onProgress?: (progress: VisionProgress) => void;
}

let worker: Worker | null = null;
let releaseTimer: ReturnType<typeof setTimeout> | null = null;
let sequence = 0;
const pending = new Map<number, Pending>();
const modelCache = new Map<string, string>();

/** Release ~1 GB of model memory after a quiet spell; weights stay cached on disk. */
function scheduleRelease(): void {
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = setTimeout(() => {
    releaseTimer = null;
    if (pending.size === 0) cancelLocalVision();
  }, 120_000);
}

function ensureWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL('./localVision.worker.ts', import.meta.url), { type: 'module' });
  created.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as {
      id?: number;
      type?: string;
      phase?: VisionProgress['phase'];
      percent?: number;
      detail?: string;
      text?: string;
      error?: string;
    };
    if (typeof data.id !== 'number') return;
    const task = pending.get(data.id);
    if (!task) return;
    if (data.type === 'progress') {
      task.onProgress?.({
        phase: data.phase ?? 'loading',
        percent: Math.max(1, Math.min(99, Math.round(data.percent ?? 0))),
        detail: data.detail,
      });
      return;
    }
    pending.delete(data.id);
    if (data.type === 'done' && typeof data.text === 'string') task.resolve(data.text);
    else task.reject(new Error(data.error || 'The local model could not read this image.'));
    scheduleRelease();
  });
  created.addEventListener('error', (event) => {
    const error = new Error(`Local model failed: ${event.message || 'worker unavailable'}`);
    for (const task of pending.values()) task.reject(error);
    pending.clear();
    created.terminate();
    worker = null;
  });
  worker = created;
  return created;
}

export function cancelLocalVision(): void {
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = null;
  if (!worker) return;
  worker.terminate();
  worker = null;
  modelCache.clear();
  for (const task of pending.values()) task.reject(new Error('Cancelled'));
  pending.clear();
}

export function isLocalVisionReady(id: string): boolean {
  return modelCache.has(`${localVisionSpec(id).repo}|wasm`) || modelCache.has(`${localVisionSpec(id).repo}|webgpu`);
}

function runWorker(input: {
  spec: VisionSpec;
  prompt: string;
  image: string;
  maxTokens?: number;
  device: VisionDevice;
  endpoint?: string;
  signal?: AbortSignal;
  onProgress?: (progress: VisionProgress) => void;
}): Promise<string> {
  const id = ++sequence;
  const instance = ensureWorker();
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress: input.onProgress });
    const abort = () => {
      pending.delete(id);
      reject(new Error('Cancelled'));
      // A generation cannot be interrupted inside ONNX, so retire the worker
      // and let the next run load from the (already cached) weights.
      cancelLocalVision();
    };
    input.signal?.addEventListener('abort', abort, { once: true });
    try {
      instance.postMessage({
        id,
        type: 'run',
        repo: input.spec.repo,
        kind: input.spec.kind,
        prompt: input.prompt,
        image: input.image,
        device: input.device,
        endpoint: input.endpoint,
        maxTokens: input.maxTokens,
      });
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

async function detectDevice(mode: AccelerationMode | undefined): Promise<VisionDevice> {
  // "CPU only" is a user setting, not a suggestion: honour it before probing, so
  // a machine with a working adapter still stays off the GPU.
  if (!wantsGpu(mode)) return 'wasm';
  // `'gpu' in navigator` is not enough: locked-down Chrome builds, software
  // renderers and remote desktops expose the API but return a null adapter.
  if (typeof navigator === 'undefined' || !('gpu' in navigator)) return 'wasm';
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown | null> } }).gpu;
    const adapter = await gpu?.requestAdapter();
    return adapter ? 'webgpu' : 'wasm';
  } catch {
    return 'wasm';
  }
}

export interface VisionMetadataInput {
  tier: string;
  label: string;
  image: { canvas: HTMLCanvasElement };
  analysis: ImageAnalysis;
  acceleration?: AccelerationMode;
  signal?: AbortSignal;
  onProgress?: (progress: VisionProgress) => void;
}

/**
 * Runs a local vision model. The model describes what is in the pixels; the
 * offline writer turns that description plus measured colour/layout data into
 * commercial fields. No file name is ever sent to the model.
 */
export async function generateLocalVisionMetadata(input: VisionMetadataInput): Promise<MetadataResult> {
  const spec = localVisionSpec(input.tier);
  if (input.signal?.aborted) throw new Error('Cancelled');
  const longest = 768;
  const ratio = Math.min(1, longest / Math.max(input.image.canvas.width, input.image.canvas.height));
  const width = Math.max(1, Math.round(input.image.canvas.width * ratio));
  const height = Math.max(1, Math.round(input.image.canvas.height * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('This browser cannot read the image.');
  // White avoids transparent PNGs turning black inside the vision encoder.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(input.image.canvas, 0, 0, width, height);
  const image = canvas.toDataURL('image/jpeg', 0.88);
  canvas.width = canvas.height = 0;

  const device = await detectDevice(input.acceleration);
  // Weights are cached per device, so the room needed depends on which one won.
  const short = await visionSpaceShortfall(spec.id, device);
  if (short) throw new Error(short);
  input.onProgress?.({
    phase: 'loading',
    percent: 2,
    detail: `Opening ${spec.name} · ${formatBytes(spec.downloadBytes[device])} on first run`,
  });
  const prompt =
    spec.kind === 'caption'
      ? ''
      : 'Describe the main subject, setting and colours of this image in one or two factual sentences. Name only what you actually see. Never mention a file name.';
  const maxTokens = spec.kind === 'caption' ? 48 : spec.id === 'scalmo-max' || spec.id === 'scalmo-plus' ? 110 : 80;
  let text: string;
  try {
    text = await runWorker({
      spec,
      image,
      prompt,
      maxTokens,
      device,
      endpoint: visionEndpoint(),
      signal: input.signal,
      onProgress: input.onProgress,
    });
  } catch (error) {
    if (input.signal?.aborted) throw error;
    if (device === 'webgpu') {
      // Older GPUs and locked-down Electron builds can expose WebGPU but fail
      // to allocate. Retry once on the CPU rather than losing the task.
      input.onProgress?.({ phase: 'loading', percent: 2, detail: 'Starting the CPU model' });
      text = await runWorker({
        spec,
        image,
        prompt,
        maxTokens,
        device: 'wasm',
        endpoint: visionEndpoint(),
        signal: input.signal,
        onProgress: input.onProgress,
      });
    } else {
      throw error;
    }
  }
  const caption = text.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
  if (!caption) throw new Error('The local model could not describe this image.');
  // The tiny local models describe far more accurately than they fill a JSON
  // schema. Let the model name the subject, then write the commercial fields
  // from that description plus measured colour/composition data.
  return {
    ...generateLocalMetadata('', input.analysis, caption),
    provider: 'Scalmo',
    model: input.label,
    engine: 'ai',
  };
}
