/**
 * Prompt-aware vector generation.
 *
 * Every prompt is interpreted locally: subject, palette and composition are
 * read from the words the user typed, then drawn as editable cubic paths. No
 * image API is contacted, so a prompt can never silently produce unrelated
 * artwork and the generator works offline.
 */
import { generatePromptVector, type VectorStyle } from './promptVector';
import type { VectorDoc } from './vector';

export interface AiVectorOptions {
  prompt: string;
  width: number;
  height: number;
  colors?: number;
  detail?: number;
  seed?: number;
  background?: boolean;
  style?: VectorStyle;
  signal?: AbortSignal;
  onProgress?: (percent: number, stage: string, detail?: string) => void;
}

export async function generateAiVector(options: AiVectorOptions): Promise<VectorDoc> {
  const prompt = options.prompt.trim();
  if (!prompt) throw new Error('Describe the artwork first.');
  options.onProgress?.(12, 'Reading the prompt', prompt.slice(0, 60));
  if (options.signal?.aborted) throw new Error('Cancelled');
  await new Promise((resolve) => setTimeout(resolve, 120));
  options.onProgress?.(38, 'Choosing subject and palette');
  const doc = generatePromptVector({
    prompt,
    width: options.width,
    height: options.height,
    colors: options.colors,
    detail: options.detail,
    seed: options.seed,
    background: options.background,
    style: options.style,
  });
  if (options.signal?.aborted) throw new Error('Cancelled');
  options.onProgress?.(78, 'Building editable paths', `${doc.shapes.length} shapes`);
  await new Promise((resolve) => setTimeout(resolve, 120));
  doc.metadata = {
    ...(doc.metadata ?? {}),
    prompt,
    source: 'scalemo local prompt engine',
    createdAt: new Date().toISOString(),
  };
  options.onProgress?.(100, 'Vector ready');
  return doc;
}
