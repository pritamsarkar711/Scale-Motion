/**
 * Runs the classical video upscaler off the main thread.
 *
 * The main thread only seeks the decoder and transfers a small source
 * `VideoFrame`. The resample filter, `VideoFrame` creation and H.264 encoding all
 * happen here, so a long clip no longer blocks navigation or the progress UI.
 *
 * The filter is the one the still-image tool uses. Handing frames to
 * `drawImage` instead measured 60% of the source's edge detail against 71% for
 * the kernel, which is the difference between a clip that reads as sharp on a
 * stock site and one that reads as soft.
 */
import { Mp4Writer } from './video';
import { classicalPixels, type Kernel } from './resampleCore';
import { createGpuUpscaler, type GpuUpscaler } from './glLanczos';

type InitMessage = {
  type: 'init';
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  kernel: Kernel;
};

type FrameMessage = {
  type: 'frame';
  frame: VideoFrame;
  timestamp: number;
};

type FinishMessage = { type: 'finish' };
type Message = InitMessage | FrameMessage | FinishMessage;

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Message>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

let writer: Mp4Writer | null = null;
let canvas: OffscreenCanvas | null = null;
let context: OffscreenCanvasRenderingContext2D | null = null;
let source: OffscreenCanvas | null = null;
let sourceContext: OffscreenCanvasRenderingContext2D | null = null;
let gpu: GpuUpscaler | null = null;
let kernel: Kernel = 'lanczos3';
let width = 0;
let height = 0;

function fail(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  scope.postMessage({ type: 'error', message });
}

function shutdown(): void {
  gpu?.close();
  gpu = null;
  writer = null;
  canvas = null;
  context = null;
  source = null;
  sourceContext = null;
}

async function init(message: InitMessage): Promise<void> {
  width = message.width;
  height = message.height;
  kernel = message.kernel;
  canvas = new OffscreenCanvas(width, height);
  context = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
  if (!context) throw new Error('The video canvas is unavailable.');
  gpu = kernel === 'lanczos3' ? createGpuUpscaler() : null;
  writer = await Mp4Writer.create({
    width,
    height,
    fps: message.fps,
    bitrate: message.bitrate,
  });
  scope.postMessage({ type: 'ready' });
}

/** A reader canvas at the frame's own size, reused while the source resolution holds. */
function readerFor(
  sourceWidth: number,
  sourceHeight: number,
): { canvas: OffscreenCanvas; context: OffscreenCanvasRenderingContext2D } {
  if (!source || source.width !== sourceWidth || source.height !== sourceHeight) {
    source = new OffscreenCanvas(sourceWidth, sourceHeight);
    sourceContext = source.getContext('2d', { alpha: false, willReadFrequently: true });
  }
  if (!source || !sourceContext) throw new Error('The video canvas is unavailable.');
  return { canvas: source, context: sourceContext };
}

/** Read the frame at its own size, resample it, and hand the result to the encoder. */
async function drawFrame(message: FrameMessage): Promise<void> {
  if (!context || !canvas) throw new Error('The video encoder is not ready.');
  const frame = message.frame;
  try {
    const sourceWidth = frame.displayWidth;
    const sourceHeight = frame.displayHeight;
    const reader = readerFor(sourceWidth, sourceHeight);
    reader.context.drawImage(frame, 0, 0, sourceWidth, sourceHeight);

    const fromGpu =
      kernel === 'lanczos3'
        ? gpu?.upscale(reader.canvas, sourceWidth, sourceHeight, width, height) ?? null
        : null;
    if (fromGpu) {
      context.putImageData(fromGpu, 0, 0);
    } else {
      const pixels = reader.context.getImageData(0, 0, sourceWidth, sourceHeight);
      const resampled = classicalPixels(pixels.data, sourceWidth, sourceHeight, width, height, kernel === 'area' ? 'catmull' : kernel, []);
      context.putImageData(new ImageData(resampled.data, resampled.width, resampled.height), 0, 0);
    }
  } finally {
    frame.close();
  }
  await writer!.addCanvas(canvas, message.timestamp);
  scope.postMessage({ type: 'ack' });
}

scope.onmessage = (event: MessageEvent<Message>) => {
  const message = event.data;
  void (async () => {
    try {
      if (message.type === 'init') {
        await init(message);
        return;
      }
      if (message.type === 'frame') {
        await drawFrame(message);
        return;
      }
      if (!writer) throw new Error('The video encoder is not ready.');
      const done = writer;
      const blob = await done.finish();
      const buffer = await blob.arrayBuffer();
      shutdown();
      scope.postMessage({ type: 'done', buffer }, [buffer]);
    } catch (error) {
      writer?.abort();
      shutdown();
      fail(error);
    }
  })();
};

export {};
