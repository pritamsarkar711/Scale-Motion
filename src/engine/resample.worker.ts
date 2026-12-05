/// <reference lib="webworker" />
/**
 * Resampling and detail-pass request handler.
 *
 * Only the message protocol lives here. The filter maths is in `resampleCore.ts`
 * so the video worker, which cannot await a second worker, runs the same
 * kernels — a still image and a video frame told the buyer they used Lanczos
 * have to come out the same.
 */
import type { Kernel } from './kernels';
import { areaDownscale, classicalPixels, resampleRows, unsharpInPlace, type SharpenPass } from './resampleCore';

export type { SharpenPass };

interface ResampleRequest {
  kind?: 'resample';
  id: number;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  outWidth: number;
  outHeight: number;
  kernel: Kernel;
}

interface SharpenRequest {
  kind: 'sharpen';
  id: number;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  passes: SharpenPass[];
}

interface PipelineRequest {
  kind: 'pipeline';
  id: number;
  bitmap: ImageBitmap;
  width: number;
  height: number;
  targetWidth: number;
  targetHeight: number;
  kernel: Exclude<Kernel, 'area'>;
  passes: SharpenPass[];
}

type Request = ResampleRequest | SharpenRequest | PipelineRequest;

/**
 * Cancels a queued request. The band maths is synchronous, so a worker in
 * the middle of a task cannot notice a cancellation; what it can do is skip the
 * requests that are still waiting behind it.
 */
interface DropRequest {
  kind: 'drop';
  id: number;
}

const worker = self as unknown as Worker;

/** Requests the host cancelled while they were still queued behind the maths. */
const dropped = new Set<number>();
/** Highest id this worker has answered, so a drop for a finished request is ignored. */
let answered = 0;

function reply(id: number, message: Record<string, unknown>, transfer?: Transferable[]): void {
  answered = Math.max(answered, id);
  worker.postMessage(message, transfer ?? []);
}

worker.onmessage = (event: MessageEvent<Request | DropRequest>) => {
  const request = event.data;
  if (request.kind === 'drop') {
    if (request.id > answered) dropped.add(request.id);
    return;
  }
  // The host stopped waiting when it dropped this id, so there is nothing to
  // answer — and no reason to spend the seconds on it either.
  if (dropped.delete(request.id)) {
    // Pixels transferred in belong to this side now, dropped or not.
    if (request.kind === 'pipeline') request.bitmap.close();
    return;
  }

  if (request.kind === 'sharpen') {
    const src = new Uint8ClampedArray(request.buffer);
    let passes = 0;
    for (const pass of request.passes) {
      if (pass.amount <= 0) continue;
      unsharpInPlace(src, request.width, request.height, pass.amount, Math.max(1, Math.round(pass.radius ?? 1)));
      passes++;
      worker.postMessage({ id: request.id, progress: passes / Math.max(1, request.passes.length) });
    }
    const output = src.buffer as ArrayBuffer;
    reply(request.id, { id: request.id, buffer: output, width: request.width, height: request.height }, [output]);
    return;
  }

  if (request.kind === 'pipeline') {
    try {
      const canvas = new OffscreenCanvas(request.width, request.height);
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Could not read the source image');
      context.drawImage(request.bitmap, 0, 0);
      request.bitmap.close();
      const source = context.getImageData(0, 0, request.width, request.height);
      const result = classicalPixels(
        source.data,
        request.width,
        request.height,
        request.targetWidth,
        request.targetHeight,
        request.kernel,
        request.passes,
        (value) => worker.postMessage({ id: request.id, progress: value }),
      );
      const output = result.data.buffer as ArrayBuffer;
      reply(request.id, { id: request.id, buffer: output, width: result.width, height: result.height }, [output]);
    } catch (error) {
      reply(request.id, { id: request.id, error: error instanceof Error ? error.message : 'Upscale failed' });
    }
    return;
  }

  const { id, buffer, width, height, outWidth, outHeight, kernel } = request;
  const src = new Uint8ClampedArray(buffer);
  let result: Uint8ClampedArray;
  const report = (value: number) => {
    worker.postMessage({ id, progress: Math.max(0, Math.min(1, value)) });
  };

  if (kernel === 'area' || outWidth < width * 0.5 || outHeight < height * 0.5) {
    result = areaDownscale(src, width, height, outWidth, outHeight, report);
  } else {
    result = resampleRows(src, width, height, outWidth, outHeight, kernel, report);
  }

  const output = result.buffer as ArrayBuffer;
  reply(id, { id, buffer: output, width: outWidth, height: outHeight }, [output]);
};
