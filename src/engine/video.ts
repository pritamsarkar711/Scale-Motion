/**
 * Video pipeline built on WebCodecs and an MP4 muxer.
 *
 * Encoding runs in the renderer with hardware acceleration where available;
 * nothing is shelled out, so the same code powers the desktop app and the web
 * preview. Audio is intentionally not carried over: every generator produces
 * silent motion artwork, and the upscalers keep the original file untouched.
 */
import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { ctx2d, makeCanvas } from './image';

export interface VideoWriterOptions {
  width: number;
  height: number;
  fps: number;
  bitrate?: number;
  codec?: 'avc' | 'av1';
  onProgress?: (percent: number) => void;
}

function levelFor(width: number, height: number): { codec: string; level: string } {
  const pixels = width * height;
  if (pixels > 3840 * 2160) return { codec: 'avc1.64003c', level: 'High 6.0' };
  if (pixels > 1920 * 1080) return { codec: 'avc1.640034', level: 'High 5.2' };
  if (pixels > 1280 * 720) return { codec: 'avc1.640033', level: 'High 5.1' };
  return { codec: 'avc1.640028', level: 'High 4.0' };
}

export function webCodecsAvailable(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

export class Mp4Writer {
  private encoder: VideoEncoder;
  private muxer: Muxer<ArrayBufferTarget>;
  private frameIndex = 0;
  private readonly fps: number;
  private readonly width: number;
  private readonly height: number;
  private closed = false;
  private codecLabel = '';
  private framesWritten = 0;
  private failure: Error | null = null;

  private constructor(
    encoder: VideoEncoder,
    muxer: Muxer<ArrayBufferTarget>,
    options: VideoWriterOptions,
    codecLabel: string,
  ) {
    this.encoder = encoder;
    this.muxer = muxer;
    this.fps = options.fps;
    this.width = options.width;
    this.height = options.height;
    this.codecLabel = codecLabel;
  }

  static async create(options: VideoWriterOptions): Promise<Mp4Writer> {
    if (!webCodecsAvailable()) {
      throw new Error('This build has no WebCodecs encoder. Open the app in a current Chrome or Edge window.');
    }
    const { codec } = levelFor(options.width, options.height);
    const bitrate = options.bitrate ?? Math.max(2_000_000, Math.round(options.width * options.height * options.fps * 0.09));
    const supported = await VideoEncoder.isConfigSupported({
      codec,
      width: options.width,
      height: options.height,
      bitrate,
      framerate: options.fps,
    }).catch(() => ({ supported: false }) as VideoEncoderSupport);

    let config: VideoEncoderConfig = {
      codec,
      width: options.width,
      height: options.height,
      bitrate,
      framerate: options.fps,
    };
    if (supported.supported) {
      // Every frame in this app is painted into a canvas, so a hardware encoder
      // spends most of each frame copying that bitmap off the GPU. Measured on
      // the reference laptop: about 120-155 ms per frame with the media engine
      // against 10-25 ms for the software path, while the GPU is otherwise busy
      // drawing the UI. The software encoder wins on wall clock and keeps the
      // window responsive; builds without it keep the browser's own choice.
      const software = await VideoEncoder.isConfigSupported({
        ...config,
        hardwareAcceleration: 'prefer-software',
      }).catch(() => ({ supported: false }) as VideoEncoderSupport);
      if (software.supported) config = { ...config, hardwareAcceleration: 'prefer-software' };
    }
    if (!supported.supported) {
      // Fall back to Baseline at the same level; a 720p level would be rejected
      // for a 4K stream, so the level has to follow the frame size too.
      const baseline =
        options.width * options.height > 3840 * 2160
          ? 'avc1.42003c'
          : options.width * options.height > 1920 * 1080
            ? 'avc1.420034'
            : options.width * options.height > 1280 * 720
              ? 'avc1.420033'
              : 'avc1.420028';
      const fallback = await VideoEncoder.isConfigSupported({ ...config, codec: baseline }).catch(
        () => ({ supported: false }) as VideoEncoderSupport,
      );
      if (!fallback.supported) {
        throw new Error(
          `MP4 encoding at ${options.width}×${options.height} is not supported by this browser. Try a lower resolution.`,
        );
      }
      config = { ...config, codec: baseline };
    }

    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: { codec: 'avc', width: options.width, height: options.height, frameRate: options.fps },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });

    let failure: Error | null = null;
    let writer: Mp4Writer | null = null;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          muxer.addVideoChunk(chunk, meta);
        } catch (error) {
          failure = error as Error;
          if (writer) writer.failure = failure;
        }
      },
      error: (error) => {
        failure = error instanceof Error ? error : new Error(String(error));
        if (writer) writer.failure = failure;
      },
    });
    try {
      encoder.configure(config);
    } catch (error) {
      try {
        encoder.close();
      } catch {
        /* already closed */
      }
      throw new Error(
        error instanceof Error
          ? `The MP4 encoder rejected ${options.width}×${options.height}: ${error.message}`
          : 'The MP4 encoder rejected this size.',
      );
    }
    if (failure) throw failure;
    writer = new Mp4Writer(encoder, muxer, { ...options, bitrate }, levelFor(options.width, options.height).level);
    return writer;
  }

  get label(): string {
    return `${this.codecLabel} · ${this.width}×${this.height} · ${this.fps} fps`;
  }

  get frameCount(): number {
    return this.framesWritten;
  }

  get progress(): number {
    return this.encoder.encodeQueueSize;
  }

  async addCanvas(canvas: HTMLCanvasElement | OffscreenCanvas, timestampSeconds?: number): Promise<void> {
    if (this.closed) throw new Error('The writer is already closed.');
    if (canvas.width !== this.width || canvas.height !== this.height) {
      const scaled = makeCanvas(this.width, this.height);
      ctx2d(scaled).drawImage(canvas, 0, 0, this.width, this.height);
      canvas = scaled;
    }
    const time = timestampSeconds ?? this.frameIndex / this.fps;
    const frame = new VideoFrame(canvas, {
      timestamp: Math.round(time * 1_000_000),
      duration: Math.round(1_000_000 / this.fps),
    });
    const keyFrame = this.frameIndex % Math.max(12, Math.round(this.fps * 2)) === 0;
    this.encoder.encode(frame, { keyFrame });
    frame.close();
    this.frameIndex++;
    this.framesWritten++;
    if (this.encoder.encodeQueueSize > 6) {
      const deadline = performance.now() + 30_000;
      await new Promise<void>((resolve, reject) => {
        const check = () => {
          if (this.failure) reject(this.failure);
          else if (this.encoder.encodeQueueSize <= 3) resolve();
          else if (performance.now() > deadline) reject(new Error('The encoder stopped responding.'));
          else setTimeout(check, 12);
        };
        check();
      });
    }
  }

  async finish(): Promise<Blob> {
    if (this.closed) throw new Error('The writer is already closed.');
    this.closed = true;
    try {
      await this.encoder.flush();
      if (this.failure) throw this.failure;
      this.muxer.finalize();
      const { buffer } = this.muxer.target;
      return new Blob([buffer], { type: 'video/mp4' });
    } finally {
      try {
        this.encoder.close();
      } catch {
        /* already closed */
      }
    }
  }

  abort(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.encoder.close();
    } catch {
      /* ignore */
    }
  }
}

/* ---------------------------------------------------------------- decoding */

export interface VideoProbe {
  duration: number;
  width: number;
  height: number;
  /** Detected source rate; 30 is used when the browser cannot report it. */
  fps: number;
  url: string;
  element: HTMLVideoElement;
}

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (callback: (now: number, metadata: { mediaTime: number }) => void) => number;
};

async function detectFrameRate(element: HTMLVideoElement): Promise<number> {
  const video = element as FrameCallbackVideo;
  if (!video.requestVideoFrameCallback) return 30;
  const original = element.currentTime;
  try {
    element.muted = true;
    await element.play().catch(() => undefined);
    const rate = await new Promise<number>((resolve) => {
      let first = -1;
      let last = -1;
      let frames = 0;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        element.pause();
        const measured = last > first ? (frames - 1) / (last - first) : 30;
        resolve(Number.isFinite(measured) && measured >= 8 && measured <= 240 ? Math.round(measured) : 30);
      };
      const timer = window.setTimeout(finish, 1600);
      const tick = (_now: number, metadata: { mediaTime: number }) => {
        if (first < 0) first = metadata.mediaTime;
        last = metadata.mediaTime;
        frames += 1;
        if (frames >= 24 || last - first >= 0.45) {
          window.clearTimeout(timer);
          finish();
          return;
        }
        video.requestVideoFrameCallback?.(tick);
      };
      video.requestVideoFrameCallback?.(tick);
    });
    element.currentTime = original;
    return rate;
  } catch {
    return 30;
  } finally {
    element.pause();
  }
}

export async function loadVideo(file: File): Promise<VideoProbe> {
  const url = URL.createObjectURL(file);
  const element = document.createElement('video');
  element.preload = 'auto';
  element.muted = true;
  element.playsInline = true;
  element.crossOrigin = 'anonymous';
  element.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('The video took too long to load.')), 30000);
      element.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      element.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('This video format cannot be decoded here. Try MP4 (H.264) or WebM.'));
      };
    });
    if (!element.videoWidth || !element.videoHeight) throw new Error('That video has no visible frames.');
  } catch (error) {
    element.removeAttribute('src');
    element.load();
    URL.revokeObjectURL(url);
    throw error;
  }
  const fps = await detectFrameRate(element).catch(() => 30);
  return {
    duration: Number.isFinite(element.duration) ? element.duration : 0,
    width: element.videoWidth,
    height: element.videoHeight,
    fps,
    url,
    element,
  };
}

export function releaseVideo(probe: VideoProbe): void {
  probe.element.removeAttribute('src');
  probe.element.load();
  URL.revokeObjectURL(probe.url);
}

export async function seekTo(video: HTMLVideoElement, time: number): Promise<void> {
  if (Math.abs(video.currentTime - time) < 0.001) return;
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', done);
      resolve();
    };
    video.addEventListener('seeked', done, { once: true });
    window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve();
      }
    }, 4000);
    try {
      video.currentTime = time;
    } catch {
      reject(new Error('The video could not be seeked.'));
    }
  });
}

export function drawVideoFrame(video: HTMLVideoElement, targetWidth: number, targetHeight: number): HTMLCanvasElement {
  const canvas = makeCanvas(targetWidth, targetHeight);
  const context = ctx2d(canvas);
  context.drawImage(video, 0, 0, targetWidth, targetHeight);
  return canvas;
}

/** Formats that browsers decode reliably; used for hints and validation. */
export const VIDEO_ACCEPT = '.mp4,.webm,.mov,.m4v,.mkv';

export function formatVideoName(base: string, suffix: string): string {
  const stamp = new Date().toISOString().slice(0, 10);
  const clean = base.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `${clean || 'scale-motion'}-${suffix}-${stamp}.mp4`;
}
