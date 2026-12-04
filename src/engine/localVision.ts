/**
 * Squlmo Provider — local vision metadata.
 *
 * The model files are fetched once from a public model host and cached by the
 * browser. Nothing is sent anywhere: no account, key, provider or usage limit.
 * The worker imports the runtime lazily so the main bundle stays small and a
 * parsing task never freezes the editor.
 */
import type { ImageAnalysis } from './metadata';
import { generateLocalMetadata, type MetadataResult } from './metadata';
import { wantsGpu, type AccelerationMode } from './performance';

export type LocalVisionId = 'squlmo-nano' | 'squlmo-lite' | 'squlmo-flash' | 'squlmo-pro-lite' | 'squlmo-pro';

interface VisionSpec {
  id: LocalVisionId;
  name: string;
  repo: string;
  kind: 'caption' | 'vlm';
  /** Approximate first-run download; used only for a friendly size hint. */
  sizeMB: number;
  /** Peak RAM guidance, not a hard requirement. */
  memoryMB: number;
}

export const LOCAL_VISION: Record<LocalVisionId, VisionSpec> = {
  'squlmo-nano': {
    id: 'squlmo-nano',
    name: 'Squlmo Nano',
    repo: 'Xenova/vit-gpt2-image-captioning',
    kind: 'caption',
    sizeMB: 110,
    memoryMB: 450,
  },
  'squlmo-lite': {
    id: 'squlmo-lite',
    name: 'Squlmo Lite',
    repo: 'HuggingFaceTB/SmolVLM-256M-Instruct',
    kind: 'vlm',
    sizeMB: 350,
    memoryMB: 1200,
  },
  'squlmo-flash': {
    id: 'squlmo-flash',
    name: 'Squlmo Flash',
    repo: 'HuggingFaceTB/SmolVLM-500M-Instruct',
    kind: 'vlm',
    sizeMB: 520,
    memoryMB: 1900,
  },
  'squlmo-pro-lite': {
    id: 'squlmo-pro-lite',
    name: 'Squlmo Pro Lite',
    repo: 'onnx-community/LFM2.5-VL-450M-ONNX',
    kind: 'vlm',
    sizeMB: 700,
    memoryMB: 2600,
  },
  'squlmo-pro': {
    id: 'squlmo-pro',
    name: 'Squlmo Pro',
    repo: 'onnx-community/Qwen3-VL-2B-Instruct-ONNX',
    kind: 'vlm',
    sizeMB: 1600,
    memoryMB: 4200,
  },
};

export const LOCAL_VISION_MODELS: { id: LocalVisionId; name: string; sizeMB: number; memoryMB: number }[] = Object.values(LOCAL_VISION).map(
  ({ id, name, sizeMB, memoryMB }) => ({ id, name, sizeMB, memoryMB }),
);

export function localVisionSpec(id: string): VisionSpec {
  return LOCAL_VISION[id as LocalVisionId] ?? LOCAL_VISION['squlmo-lite'];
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
    else task.reject(new Error(data.error || 'The Squlmo model could not read this image.'));
    scheduleRelease();
  });
  created.addEventListener('error', (event) => {
    const error = new Error(`Squlmo model failed: ${event.message || 'worker unavailable'}`);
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
  device: 'webgpu' | 'wasm';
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

async function detectDevice(mode: AccelerationMode | undefined): Promise<'webgpu' | 'wasm'> {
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
  input.onProgress?.({ phase: 'loading', percent: 2, detail: 'Opening the Squlmo model' });
  const prompt =
    spec.kind === 'caption'
      ? ''
      : 'Describe the main subject, setting and colours of this image in one or two factual sentences. Name only what you actually see. Never mention a file name.';
  const maxTokens = spec.kind === 'caption' ? 48 : spec.id === 'squlmo-pro' || spec.id === 'squlmo-pro-lite' ? 110 : 80;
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
  if (!caption) throw new Error('The Squlmo model could not describe this image.');
  // The tiny local models describe far more accurately than they fill a JSON
  // schema. Let the model name the subject, then write the commercial fields
  // from that description plus measured colour/composition data.
  return {
    ...generateLocalMetadata('', input.analysis, caption),
    provider: 'Squlmo',
    model: input.label,
    engine: 'ai',
  };
}
