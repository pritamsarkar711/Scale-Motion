/**
 * Which quantized ONNX variants each local vision family actually publishes.
 *
 * transformers.js builds the file name as `onnx/<key><dtype suffix>.onnx` and has
 * no fallback when that file does not exist, so a wrong spelling here is a
 * download error at the user's machine rather than a log line. Two traps are
 * encoded below and both are guarded by scripts/qa/vision.mjs:
 *
 *  - A repo that publishes only fp32/fp16/q4-f16-free variants (the Xenova caption
 *    export) must be asked for `q8`, never `q4`.
 *  - A per-file dtype map only applies to keys the architecture really exposes.
 *    An unmatched key does not fail: the loader warns and silently takes the
 *    device default, which on WebGPU is fp32. That cost 291 MiB on the captioner.
 */
import type { VisionDevice } from './localVision';

/** The published variants, measured against the model host on 2026-12-05. */
export const CAPTION_DTYPE = 'q8';

export const SMOLVLM_DTYPES = (device: VisionDevice) =>
  ({
    embed_tokens: 'q8',
    decoder_model_merged: device === 'webgpu' ? 'q4f16' : 'q4',
    vision_encoder: device === 'webgpu' ? 'fp16' : 'q4',
  }) as const;

export const LFM_DTYPES = (device: VisionDevice) =>
  ({
    // LFM ships an fp16 embedding table and a q4f16 encoder, not q4 variants.
    embed_tokens: 'fp16',
    decoder_model_merged: device === 'webgpu' ? 'q4f16' : 'q4',
    vision_encoder: device === 'webgpu' ? 'fp16' : 'q4',
  }) as const;

/** The variants transformers.js will accept as a dtype. */
export type VisionDtypeValue = 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16' | 'int8' | 'uint8' | 'bnb4';

export type VisionDtype = VisionDtypeValue | Record<string, VisionDtypeValue>;

export function visionDtype(repo: string, device: VisionDevice): VisionDtype {
  if (/vit-gpt2|image-captioning/i.test(repo)) return CAPTION_DTYPE;
  if (/smolvlm|idefics/i.test(repo)) return SMOLVLM_DTYPES(device);
  if (/lfm2/i.test(repo)) return LFM_DTYPES(device);
  return device === 'webgpu' ? 'q4f16' : 'q4';
}
