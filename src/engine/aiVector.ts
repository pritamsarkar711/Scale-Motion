/**
 * Prompt-aware vector generation.
 *
 * The artwork itself comes from an AI image model (Pollinations, no key) and is
 * then traced into cubic paths with the local colour quantiser. Nothing is
 * picked from a preset library, so every prompt produces different artwork.
 * Pollinations can be swapped for Ideogram Vector or Recraft V4 Vector by
 * replacing `sourceImage` with their text-to-vector endpoint.
 */
import { ctx2d, makeCanvas } from './image';
import { vectorizeCanvas } from './vectorize';
import type { VectorDoc } from './vector';

export interface AiVectorOptions {
  prompt: string;
  width: number;
  height: number;
  colors?: number;
  detail?: number;
  seed?: number;
  background?: boolean;
  signal?: AbortSignal;
  onProgress?: (percent: number, stage: string, detail?: string) => void;
}

async function sourceImage(prompt: string, width: number, height: number, seed: number, signal?: AbortSignal): Promise<ImageBitmap> {
  const edge = 1024;
  const ratio = width / Math.max(1, height);
  const sourceWidth = ratio >= 1 ? edge : Math.round(edge * ratio);
  const sourceHeight = ratio >= 1 ? Math.round(edge / ratio) : edge;
  const query = new URLSearchParams({
    width: String(sourceWidth),
    height: String(sourceHeight),
    seed: String(seed),
    nologo: 'true',
    model: 'flux',
    enhance: 'true',
  });
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(`https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?${query.toString()}`, {
        signal,
        cache: 'no-store',
      });
      if (response.ok) {
        const blob = await response.blob();
        if (blob.type.startsWith('image/')) return await createImageBitmap(blob);
        lastError = new Error('The image model returned no artwork.');
      } else {
        lastError = new Error(`The image model returned ${response.status}.`);
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
    }
    if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
  }
  throw lastError instanceof Error ? lastError : new Error('The image model is busy. Try again.');
}

export async function generateAiVector(options: AiVectorOptions): Promise<VectorDoc> {
  const prompt = options.prompt.trim();
  if (!prompt) throw new Error('Describe the artwork first.');
  options.onProgress?.(8, 'Prompting the model');
  const bitmap = await sourceImage(prompt, options.width, options.height, options.seed ?? 1, options.signal);
  if (options.signal?.aborted) {
    bitmap.close();
    throw new Error('Cancelled');
  }
  options.onProgress?.(34, 'Drawing the source');
  const canvas = makeCanvas(bitmap.width, bitmap.height);
  const context = ctx2d(canvas, false);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  if (options.signal?.aborted) throw new Error('Cancelled');
  const traced = await vectorizeCanvas(canvas, {
    colors: options.colors ?? 12,
    maxEdge: 1500,
    detail: options.detail ?? 1.1,
    curves: true,
    outputWidth: options.width,
    minArea: 18,
    signal: options.signal,
    onProgress: (percent) => options.onProgress?.(36 + Math.round(percent * 0.62), 'Tracing paths', `${percent}%`),
  });
  if (options.background === false) traced.background = undefined;
  traced.title = prompt.slice(0, 90);
  traced.metadata = {
    prompt,
    source: 'pollinations/flux',
    tracedAt: new Date().toISOString(),
  };
  options.onProgress?.(100, 'Vector ready');
  return traced;
}
