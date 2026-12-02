/**
 * On-device vision metadata.
 *
 * The model files are fetched once from a public model host and cached by the
 * browser. Nothing is sent anywhere: no account, key, provider or usage limit.
 * The worker imports the runtime lazily so the main bundle stays small and a
 * parsing task never freezes the editor.
 */
import type { ImageAnalysis } from './metadata';
import { generateLocalMetadata, metadataFromReply, type MetadataResult } from './metadata';

export type LocalVisionId = 'scalmo-nano' | 'scalmo-lite' | 'scalmo-flash' | 'scalmo-pro-lite' | 'scalmo-pro';

interface VisionSpec {
  id: LocalVisionId;
  repo: string;
  kind: 'caption' | 'vlm' | 'moondream';
  /** Approximate first-run download; used only for a friendly size hint. */
  sizeMB: number;
  /** Peak RAM guidance, not a hard requirement. */
  memoryMB: number;
  /** Very short, non-technical capability note for the picker. */
  note: string;
}

export const LOCAL_VISION: Record<LocalVisionId, VisionSpec> = {
  'scalmo-nano': {
    id: 'scalmo-nano',
    repo: 'Xenova/vit-gpt2-image-captioning',
    kind: 'caption',
    sizeMB: 110,
    memoryMB: 450,
    note: 'Fastest · low memory',
  },
  'scalmo-lite': {
    id: 'scalmo-lite',
    repo: 'HuggingFaceTB/SmolVLM-256M-Instruct',
    kind: 'vlm',
    sizeMB: 320,
    memoryMB: 1100,
    note: 'Fast · everyday images',
  },
  'scalmo-flash': {
    id: 'scalmo-flash',
    repo: 'HuggingFaceTB/SmolVLM-500M-Instruct',
    kind: 'vlm',
    sizeMB: 560,
    memoryMB: 1800,
    note: 'Sharper detail',
  },
  'scalmo-pro-lite': {
    id: 'scalmo-pro-lite',
    repo: 'Xenova/moondream2',
    kind: 'moondream',
    sizeMB: 1250,
    memoryMB: 3000,
    note: 'Detailed reading',
  },
  'scalmo-pro': {
    id: 'scalmo-pro',
    repo: 'onnx-community/Qwen3-VL-2B-Instruct-ONNX',
    kind: 'vlm',
    sizeMB: 1400,
    memoryMB: 3600,
    note: 'Best accuracy',
  },
};

export function localVisionSpec(id: string): VisionSpec {
  return LOCAL_VISION[id as LocalVisionId] ?? LOCAL_VISION['scalmo-lite'];
}

export interface VisionProgress {
  phase: 'loading' | 'generating' | 'reading';
  percent: number;
  detail?: string;
}

interface Pending {
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  onProgress?: (progress: VisionProgress) => void;
}

let worker: Worker | null = null;
let sequence = 0;
const pending = new Map<number, Pending>();
const modelCache = new Map<string, string>();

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
    else task.reject(new Error(data.error || 'The on-device model could not read this image.'));
  });
  created.addEventListener('error', (event) => {
    const error = new Error(`On-device model failed: ${event.message || 'worker unavailable'}`);
    for (const task of pending.values()) task.reject(error);
    pending.clear();
    created.terminate();
    worker = null;
  });
  worker = created;
  return created;
}

export function cancelLocalVision(): void {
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
  device: 'webgpu' | 'wasm';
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
      });
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

const SYSTEM = `You are a senior stock-photo metadata editor. You look at the actual image and write commercially useful, accurate copy. Never invent a subject that is not visible. Prefer specific nouns, materials, colours, actions, moods and use cases. Avoid brand names, people's names, trademarks, camera terms and keyword stuffing.
Return ONLY a JSON object with these keys:
{"title":"40-80 character natural title","description":"80-220 character factual description","keywords":["30-45 single or two-word keywords"],"category":"one of Abstract, Backgrounds, Nature, Business, Technology, People, Food and Drink, Travel, Education, Holiday, Illustration, Textures, Architecture, Sport, Health, Music, Fashion, Transport, Animals, Industry, Religion, Seasonal, Wedding, Interior, Beauty, Science"}
Do not wrap the JSON in prose or markdown.`;

export function buildVisionPrompt(filename: string, hasImage: boolean): string {
  return [
    `File name: ${filename}`,
    hasImage ? 'Read the attached image carefully. Name the main subject, setting, colours, light and composition.' : 'Use the file name only.',
    'Write a title, a description and 40 searchable keywords that a buyer would actually type. Include the subject, action, setting, mood, season, colour and a plausible commercial use.',
    'Use sentence case for the title. Keep the description factual and free of hype.',
    'Return the JSON object now.',
  ].join('\n');
}

export interface VisionMetadataInput {
  tier: string;
  label: string;
  image: { canvas: HTMLCanvasElement };
  filename: string;
  analysis: ImageAnalysis;
  signal?: AbortSignal;
  onProgress?: (progress: VisionProgress) => void;
}

/**
 * Runs a local vision model. A caption model still contributes its caption to
 * the offline writer; a vision-language model writes the complete JSON. Either
 * path ends in the same normaliser and quality gates as the cloud path.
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

  const device: 'webgpu' | 'wasm' =
    typeof navigator !== 'undefined' && 'gpu' in navigator ? 'webgpu' : 'wasm';
  input.onProgress?.({ phase: 'loading', percent: 2, detail: 'Opening the on-device model' });
  let text: string;
  try {
    text = await runWorker({
      spec,
      image,
      prompt: spec.kind === 'caption' ? '' : `${SYSTEM}\n\n${buildVisionPrompt(input.filename, true)}`,
      device,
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
        prompt: spec.kind === 'caption' ? '' : `${SYSTEM}\n\n${buildVisionPrompt(input.filename, true)}`,
        device: 'wasm',
        signal: input.signal,
        onProgress: input.onProgress,
      });
    } else {
      throw error;
    }
  }
  if (spec.kind === 'caption') {
    const caption = text.replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
    return {
      ...generateLocalMetadata(input.filename, input.analysis, caption),
      provider: 'Scalmo',
      model: input.label,
      engine: 'ai',
    };
  }
  return metadataFromReply(text, {
    filename: input.filename,
    analysis: input.analysis,
    label: input.label,
  });
}
