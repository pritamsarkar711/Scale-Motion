/**
 * Runs the classical video upscaler off the main thread.
 *
 * The main thread only seeks the decoder and transfers a small source
 * `VideoFrame`. Resizing to 2K/4K, `VideoFrame` creation and H.264 encoding all
 * happen here, so a long clip no longer blocks navigation or the progress UI.
 */
import { Mp4Writer } from './video';

type InitMessage = {
  type: 'init';
  width: number;
  height: number;
  fps: number;
  bitrate: number;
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
let width = 0;
let height = 0;

function fail(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  scope.postMessage({ type: 'error', message });
}

async function init(message: InitMessage): Promise<void> {
  width = message.width;
  height = message.height;
  canvas = new OffscreenCanvas(width, height);
  context = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
  if (!context) throw new Error('The video canvas is unavailable.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  writer = await Mp4Writer.create({
    width,
    height,
    fps: message.fps,
    bitrate: message.bitrate,
  });
  scope.postMessage({ type: 'ready' });
}

scope.onmessage = (event: MessageEvent<Message>) => {
  const message = event.data;
  void (async () => {
    try {
      if (message.type === 'init') {
        await init(message);
        return;
      }
      if (!writer || !canvas || !context) throw new Error('The video encoder is not ready.');
      if (message.type === 'frame') {
        const frame = message.frame;
        try {
          context!.drawImage(frame, 0, 0, width, height);
        } finally {
          frame.close();
        }
        await writer.addCanvas(canvas, message.timestamp);
        scope.postMessage({ type: 'ack' });
        return;
      }
      if (message.type === 'finish') {
        const blob = await writer.finish();
        const buffer = await blob.arrayBuffer();
        scope.postMessage({ type: 'done', buffer }, [buffer]);
      }
    } catch (error) {
      writer?.abort();
      fail(error);
    }
  })();
};

export {};
