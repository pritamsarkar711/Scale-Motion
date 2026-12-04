import { create } from 'zustand';
import type { ModelSpec } from '../data/models';
import { isModelReady } from '../engine/vault';
import { upscaleCanvas } from '../engine/upscale';
import { makeCanvas } from '../engine/image';
import { cooperativePause, releaseCanvas, type AccelerationMode, type MemoryMode } from '../engine/performance';
import {
  drawVideoFrame,
  formatVideoName,
  loadVideo,
  releaseVideo,
  seekTo,
  Mp4Writer,
  type VideoProbe,
} from '../engine/video';
import { saveBlob } from '../lib/platform';
import { saveBlobToFolder } from '../lib/outputFolder';
import { thumbnailFromCanvas } from '../lib/thumbnail';
import { currentOutputFolder } from './outputFolder';
import { claimHeavy, heavyBusyMessage, releaseHeavy } from './heavyGate';
import { readJSON, writeJSON } from '../lib/storage';
import { zipBlobs } from '../lib/zip';
import { toast } from './ui';
import { useUpscaleHistory } from './upscaleHistory';
import type { BatchItemView } from '../components/BatchQueue';

export const MAX_VIDEO_SECONDS = 180;
export const MAX_VIDEO_BATCH = 10;

export type VideoSingleStatus = 'idle' | 'running' | 'done' | 'failed' | 'cancelled';
export type VideoFpsChoice = 'auto' | 24 | 30 | 60;

export interface VideoSource {
  file: File;
  name: string;
  probe: VideoProbe;
}

export interface VideoResult {
  blob: Blob;
  url: string;
  name: string;
  sourceName: string;
  modelId: string;
  size: number;
  savedTo?: string;
  thumbnail?: string;
}

export interface VideoSingleJob {
  status: VideoSingleStatus;
  progress: number;
  stage: string;
  error?: string;
  saveError?: string;
  result?: VideoResult;
  startedAt?: number;
  finishedAt?: number;
}

export interface VideoJob extends BatchItemView {
  file: File;
  blob?: Blob;
  url?: string;
  outputName?: string;
  savedTo?: string;
  thumbnail?: string;
  error?: string;
}

export interface VideoPrefs {
  preset: number;
  fpsChoice: VideoFpsChoice;
  modelId: string;
}

interface VideoRunInput {
  model: ModelSpec;
  preset: number;
  fpsChoice: VideoFpsChoice;
  acceleration?: AccelerationMode;
  memoryMode?: MemoryMode;
  limit: number;
}

interface VideoUpscaleState {
  source: VideoSource | null;
  prefs: VideoPrefs;
  single: VideoSingleJob;
  batch: VideoJob[];
  batchRunning: boolean;
  batchProgress: number;
  batchStage: string;
  setPrefs: (patch: Partial<VideoPrefs>) => void;
  loadSource: (file: File) => Promise<void>;
  clearSource: () => void;
  startSingle: (input: VideoRunInput) => Promise<void>;
  cancelSingle: () => void;
  saveSingle: () => Promise<void>;
  addBatch: (files: File[]) => void;
  removeBatch: (id: string) => void;
  clearBatch: () => void;
  startBatch: (input: VideoRunInput) => Promise<void>;
  cancelBatch: () => void;
  saveBatchItem: (id: string) => Promise<void>;
  saveBatchAll: () => Promise<void>;
}

const savedPrefs = readJSON<Partial<VideoPrefs>>('video-upscale-prefs', {});
const initialPrefs: VideoPrefs = {
  preset: typeof savedPrefs.preset === 'number' ? savedPrefs.preset : 2560,
  fpsChoice: savedPrefs.fpsChoice === 24 || savedPrefs.fpsChoice === 30 || savedPrefs.fpsChoice === 60 ? savedPrefs.fpsChoice : 'auto',
  modelId: typeof savedPrefs.modelId === 'string' ? savedPrefs.modelId : 'sm-video-lanczos',
};

let singleController: AbortController | null = null;
let singleRun = 0;
let batchController: AbortController | null = null;
let batchRun = 0;
let sourceToken = 0;
let batchCounter = 0;

function idleSingle(): VideoSingleJob {
  return { status: 'idle', progress: 0, stage: '' };
}

function isVideoFile(file: File): boolean {
  return /\.(mp4|webm|mov|m4v|mkv)$/i.test(file.name) || file.type.startsWith('video/');
}

function targetFor(probe: VideoProbe, input: VideoRunInput): { width: number; height: number } {
  const sourceEdge = Math.max(probe.width, probe.height);
  const longEdge = Math.min(input.limit, Math.max(1, input.preset));
  const ratio = longEdge / Math.max(1, sourceEdge);
  return {
    width: Math.max(2, Math.round((probe.width * ratio) / 2) * 2),
    height: Math.max(2, Math.round((probe.height * ratio) / 2) * 2),
  };
}

function fpsFor(probe: VideoProbe, choice: VideoFpsChoice): number {
  return choice === 'auto' ? probe.fps || 30 : choice;
}

function resizeVideoFrame(source: HTMLCanvasElement, target: { width: number; height: number }): HTMLCanvasElement {
  const output = makeCanvas(target.width, target.height);
  // Keep the encode canvas GPU-backed. `ctx2d` deliberately asks for
  // `willReadFrequently`, which is right for per-pixel image work but makes a
  // 2K VideoFrame copy ~4x slower on software encoders.
  const context = output.getContext('2d', { alpha: false, willReadFrequently: false });
  if (!context) throw new Error('Canvas 2D is unavailable.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, target.width, target.height);
  return output;
}


function videoWorkerAvailable(): boolean {
  return (
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined'
  );
}

type WorkerReply = {
  type: 'ready' | 'ack' | 'done' | 'error';
  buffer?: ArrayBuffer;
  message?: string;
};

function waitForWorker(
  worker: Worker,
  wanted: WorkerReply['type'],
  signal: AbortSignal,
  timeoutMs: number,
): Promise<WorkerReply> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error: Error | null, reply?: WorkerReply) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      worker.removeEventListener('messageerror', onMessageError);
      signal.removeEventListener('abort', onAbort);
      if (error) reject(error);
      else resolve(reply as WorkerReply);
    };
    const onMessage = (event: MessageEvent<WorkerReply>) => {
      const reply = event.data;
      if (reply.type === 'error') finish(new Error(reply.message || 'The video worker failed.'));
      else if (reply.type === wanted) finish(null, reply);
    };
    const onError = (event: ErrorEvent) => finish(new Error(event.message || 'The video worker failed.'));
    const onMessageError = () => finish(new Error('The video worker could not read a frame.'));
    const onAbort = () => {
      worker.terminate();
      finish(new Error('Cancelled'));
    };
    const timer = window.setTimeout(() => finish(new Error('The video worker stopped responding.')), timeoutMs);
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.addEventListener('messageerror', onMessageError);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Classical video path: the main thread only decodes and transfers a small
 * source frame; resizing, `VideoFrame` creation and H.264 encoding run in a
 * worker. Returns null when the worker cannot start so the caller can use the
 * in-page fallback.
 */
async function renderClassicalInWorker(
  file: File,
  model: ModelSpec,
  probe: VideoProbe,
  target: { width: number; height: number },
  fps: number,
  frames: number,
  input: VideoRunInput,
  report: (progress: number, stage: string) => void,
  signal: AbortSignal,
): Promise<VideoResult | null> {
  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL('../engine/videoUpscaleWorker.ts', import.meta.url), { type: 'module' });
    const ready = waitForWorker(worker, 'ready', signal, 20_000);
    worker.postMessage({
      type: 'init',
      width: target.width,
      height: target.height,
      fps,
      bitrate: Math.round(target.width * target.height * fps * 0.1),
    });
    await ready;
  } catch (error) {
    worker?.terminate();
    if (signal.aborted) throw error;
    return null;
  }

  let thumbnail: string | undefined;
  try {
    for (let index = 0; index < frames; index++) {
      if (signal.aborted) throw new Error('Cancelled');
      report(Math.max(1, Math.round((index / frames) * 96)), 'Upscaling');
      const time = index / fps;
      await seekTo(probe.element, time);
      if (signal.aborted) throw new Error('Cancelled');
      if (!thumbnail) {
        const preview = drawVideoFrame(probe.element, probe.width, probe.height);
        thumbnail = thumbnailFromCanvas(preview);
        releaseCanvas(preview);
      }
      const frame = new VideoFrame(probe.element, {
        timestamp: Math.round(time * 1_000_000),
        duration: Math.round(1_000_000 / fps),
      });
      const ack = waitForWorker(worker, 'ack', signal, 30_000);
      worker.postMessage({ type: 'frame', frame, timestamp: time }, [frame]);
      await ack;
      report(Math.min(97, Math.round(((index + 1) / frames) * 97)), 'Upscaling');
      await cooperativePause(input.memoryMode, 0);
    }

    report(99, 'Finishing');
    const done = waitForWorker(worker, 'done', signal, 90_000);
    worker.postMessage({ type: 'finish' });
    const reply = await done;
    if (!reply.buffer) throw new Error('The video encoder returned no data.');
    const blob = new Blob([reply.buffer], { type: 'video/mp4' });
    return {
      blob,
      url: URL.createObjectURL(blob),
      name: formatVideoName(file.name, `upscaled-${model.id}`),
      sourceName: file.name,
      modelId: model.id,
      size: blob.size,
      thumbnail,
    };
  } finally {
    worker.terminate();
  }
}

async function renderVideo(
  file: File,
  model: ModelSpec,
  input: VideoRunInput,
  report: (progress: number, stage: string) => void,
  signal: AbortSignal,
  existingProbe?: VideoProbe,
): Promise<VideoResult> {
  const probe = existingProbe ?? (await loadVideo(file));
  let writer: Mp4Writer | null = null;
  try {
    if (!probe.duration || !Number.isFinite(probe.duration)) throw new Error('The clip duration could not be read.');
    if (probe.duration > MAX_VIDEO_SECONDS) {
      throw new Error(`Clips up to ${MAX_VIDEO_SECONDS} seconds are supported.`);
    }
    const target = targetFor(probe, input);
    const fps = fpsFor(probe, input.fpsChoice);
    const frames = Math.max(1, Math.round(probe.duration * fps));
    if (model.runtime === 'classical' && videoWorkerAvailable()) {
      const workerResult = await renderClassicalInWorker(
        file,
        model,
        probe,
        target,
        fps,
        frames,
        input,
        report,
        signal,
      );
      if (workerResult) return workerResult;
    }
    writer = await Mp4Writer.create({
      width: target.width,
      height: target.height,
      fps,
      bitrate: Math.round(target.width * target.height * fps * 0.1),
    });
    let thumbnail: string | undefined;

    for (let index = 0; index < frames; index++) {
      if (signal.aborted) throw new Error('Cancelled');
      report(Math.max(1, Math.round((index / frames) * 96)), 'Upscaling');
      const time = index / fps;
      await seekTo(probe.element, time);
      if (signal.aborted) throw new Error('Cancelled');
      const frame = drawVideoFrame(probe.element, probe.width, probe.height);
      let upscaled: HTMLCanvasElement | null = null;
      try {
        if (model.runtime === 'classical') {
          // Browser-native high-quality smoothing keeps video frames fast enough
          // for real-time feedback and batches of ten clips.
          upscaled = resizeVideoFrame(frame, target);
          if (signal.aborted) throw new Error('Cancelled');
        } else {
          upscaled = await upscaleCanvas(frame, model, {
            target,
            sharpen: 0.18,
            acceleration: input.acceleration,
            memoryMode: input.memoryMode,
            signal,
            onProgress: (progress) => {
              report(
                Math.min(96, Math.round(((index + Math.min(0.99, progress.percent / 100)) / frames) * 96)),
                progress.stage === 'encode' ? 'Encoding' : 'Upscaling',
              );
            },
          });
        }
        if (!thumbnail) thumbnail = thumbnailFromCanvas(upscaled);
        await writer.addCanvas(upscaled, time);
      } finally {
        releaseCanvas(frame, upscaled);
      }
      report(Math.min(97, Math.round(((index + 1) / frames) * 97)), 'Upscaling');
      await cooperativePause(input.memoryMode, 0);
    }

    report(99, 'Finishing');
    const blob = await writer.finish();
    const name = formatVideoName(file.name, `upscaled-${model.id}`);
    return {
      blob,
      url: URL.createObjectURL(blob),
      name,
      sourceName: file.name,
      modelId: model.id,
      size: blob.size,
      thumbnail,
    };
  } catch (error) {
    writer?.abort();
    throw error;
  } finally {
    if (!existingProbe) releaseVideo(probe);
  }
}

export const useVideoUpscaleSession = create<VideoUpscaleState>((set, get) => ({
  source: null,
  prefs: initialPrefs,
  single: idleSingle(),
  batch: [],
  batchRunning: false,
  batchProgress: 0,
  batchStage: '',

  setPrefs: (patch) => {
    const prefs = { ...get().prefs, ...patch };
    writeJSON('video-upscale-prefs', prefs);
    set({ prefs });
  },

  loadSource: async (file) => {
    if (get().single.status === 'running' || get().batchRunning) return;
    if (!isVideoFile(file)) {
      toast.error('Use an MP4, WebM or MOV video.');
      return;
    }
    const token = ++sourceToken;
    try {
      const probe = await loadVideo(file);
      if (token !== sourceToken) {
        releaseVideo(probe);
        return;
      }
      if (probe.duration > MAX_VIDEO_SECONDS) {
        releaseVideo(probe);
        toast.error(`Clips up to ${MAX_VIDEO_SECONDS} seconds are supported.`);
        return;
      }
      const previous = get().source;
      const previousResult = get().single.result;
      if (previousResult) URL.revokeObjectURL(previousResult.url);
      if (previous) releaseVideo(previous.probe);
      set({
        source: { file, name: file.name, probe },
        single: idleSingle(),
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'That video could not be opened.');
    }
  },

  clearSource: () => {
    if (get().single.status === 'running') return;
    sourceToken++;
    const source = get().source;
    const result = get().single.result;
    if (result) URL.revokeObjectURL(result.url);
    if (source) releaseVideo(source.probe);
    set({ source: null, single: idleSingle() });
  },

  startSingle: async (input) => {
    const source = get().source;
    if (!source || get().single.status === 'running' || get().batchRunning) return;
    if (!isModelReady(input.model)) {
      toast.error('Install this model before upscaling.');
      return;
    }
    const gate = claimHeavy({
      key: 'video-upscale-single',
      label: 'Video Upscaler',
      kind: input.model.runtime === 'classical' ? 'render' : 'model',
    });
    if (!gate) {
      toast.error(heavyBusyMessage('a video render'));
      return;
    }
    const run = ++singleRun;
    const controller = new AbortController();
    singleController = controller;
    const previous = get().single.result;
    if (previous) URL.revokeObjectURL(previous.url);
    set({
      single: { status: 'running', progress: 0, stage: 'Starting', startedAt: Date.now() },
    });

    try {
      const result = await renderVideo(
        source.file,
        input.model,
        input,
        (progress, stage) => {
          if (run !== singleRun) return;
          set((state) => ({
            single: { ...state.single, progress: Math.max(0, Math.min(100, progress)), stage },
          }));
        },
        controller.signal,
        source.probe,
      );
      if (run !== singleRun) {
        URL.revokeObjectURL(result.url);
        return;
      }
      set((state) => ({
        single: { ...state.single, status: 'done', progress: 100, stage: 'Done', finishedAt: Date.now(), result },
      }));
      const historyId = useUpscaleHistory.getState().add({
        kind: 'video',
        name: result.name,
        sourceName: source.name,
        modelId: input.model.id,
        modelName: input.model.name,
        size: result.size,
        thumbnail: result.thumbnail,
      });

      const folder = currentOutputFolder();
      if (folder) {
        try {
          const saved = await saveBlobToFolder(folder, result.blob, result.name);
          if (run !== singleRun) return;
          const savedTo = saved.path ?? saved.name;
          set((state) => (state.single.result ? { single: { ...state.single, result: { ...state.single.result, savedTo } } } : state));
          useUpscaleHistory.getState().update(historyId, { savedTo });
          toast.ok(`Saved to ${folder.name}`);
        } catch (error) {
          if (run !== singleRun) return;
          const message = error instanceof Error ? error.message : 'Could not save to the selected folder.';
          set((state) => ({ single: { ...state.single, saveError: message } }));
          toast.error(message);
        }
      } else {
        toast.ok('Video upscale complete');
      }
    } catch (error) {
      if (run !== singleRun) return;
      const message = error instanceof Error ? error.message : 'Video upscale failed.';
      if (controller.signal.aborted || /cancel/i.test(message)) {
        set((state) => ({ single: { ...state.single, status: 'cancelled', progress: 0, stage: 'Cancelled' } }));
      } else {
        set((state) => ({ single: { ...state.single, status: 'failed', progress: 0, stage: 'Failed', error: message } }));
        toast.error(message);
      }
    } finally {
      releaseHeavy(gate);
      if (singleController === controller) singleController = null;
    }
  },

  cancelSingle: () => {
    singleRun++;
    singleController?.abort();
    singleController = null;
    set((state) => ({ single: { ...state.single, status: 'cancelled', progress: 0, stage: 'Cancelled' } }));
  },

  saveSingle: async () => {
    const result = get().single.result;
    if (!result) return;
    try {
      const folder = currentOutputFolder();
      if (folder) {
        const saved = await saveBlobToFolder(folder, result.blob, result.name);
        const savedTo = saved.path ?? saved.name;
        set((state) => (state.single.result ? { single: { ...state.single, result: { ...state.single.result, savedTo } } } : state));
        toast.ok(`Saved to ${folder.name}`);
        return;
      }
      const saved = await saveBlob(result.blob, result.name, [{ name: 'MP4 video', extensions: ['mp4'] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? result.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The video could not be saved.');
    }
  },

  addBatch: (files) => {
    if (get().batchRunning || get().single.status === 'running') return;
    const current = get().batch;
    const room = MAX_VIDEO_BATCH - current.length;
    if (room <= 0) {
      toast.info(`Up to ${MAX_VIDEO_BATCH} videos per batch.`);
      return;
    }
    const accepted = files.filter(isVideoFile);
    if (accepted.length !== files.length) toast.info('Some files were not videos.');
    const next = accepted.slice(0, room).map((file) => ({
      id: `video-${Date.now()}-${++batchCounter}`,
      name: file.name,
      size: file.size,
      state: 'queued' as const,
      progress: 0,
      note: 'Queued',
      file,
    }));
    if (accepted.length > room) toast.info(`Only ${room} more video${room === 1 ? '' : 's'} fit in this batch.`);
    if (next.length) set({ batch: [...current, ...next] });
  },

  removeBatch: (id) => {
    if (get().batchRunning) return;
    set((state) => ({ batch: state.batch.filter((job) => job.id !== id) }));
  },

  clearBatch: () => {
    if (get().batchRunning) return;
    for (const job of get().batch) {
      if (job.url) URL.revokeObjectURL(job.url);
    }
    set({ batch: [], batchProgress: 0, batchStage: '' });
  },

  startBatch: async (input) => {
    if (get().batchRunning || get().single.status === 'running') return;
    const jobs = get().batch.filter((job) => job.state === 'queued' || job.state === 'failed');
    if (!jobs.length) return;
    if (!isModelReady(input.model)) {
      toast.error('Install this model before upscaling.');
      return;
    }
    const gate = claimHeavy({
      key: 'video-upscale-batch',
      label: 'Video Upscaler batch',
      kind: input.model.runtime === 'classical' ? 'render' : 'model',
    });
    if (!gate) {
      toast.error(heavyBusyMessage('a video batch'));
      return;
    }
    const run = ++batchRun;
    const controller = new AbortController();
    batchController = controller;
    let completed = 0;
    const progressById = new Map<string, number>();
    set({ batchRunning: true, batchProgress: 0, batchStage: `0 of ${jobs.length}` });

    const patch = (id: string, value: Partial<VideoJob>) => {
      if (run !== batchRun) return;
      set((state) => ({
        batch: state.batch.map((job) => (job.id === id ? { ...job, ...value } : job)),
      }));
    };
    const overall = () => jobs.reduce((sum, job) => sum + (progressById.get(job.id) ?? 0), 0) / jobs.length;

    try {
      for (let index = 0; index < jobs.length; index++) {
        const job = jobs[index];
        if (run !== batchRun || controller.signal.aborted) break;
        patch(job.id, { state: 'working', progress: 1, note: 'Starting', error: undefined });
        set({ batchStage: `${index + 1} of ${jobs.length}` });
        try {
          const result = await renderVideo(
            job.file,
            input.model,
            input,
            (progress, stage) => {
              if (run !== batchRun) return;
              progressById.set(job.id, progress);
              patch(job.id, { progress, note: stage });
              set({ batchProgress: Math.min(99, Math.round(overall())) });
            },
            controller.signal,
          );
          if (run !== batchRun) {
            URL.revokeObjectURL(result.url);
            break;
          }
          completed++;
          progressById.set(job.id, 100);
          const previous = get().batch.find((entry) => entry.id === job.id)?.url;
          if (previous) URL.revokeObjectURL(previous);
          patch(job.id, {
            state: 'done',
            progress: 100,
            note: result.name,
            blob: result.blob,
            url: result.url,
            outputName: result.name,
            outputSize: result.size,
            thumbnail: result.thumbnail,
          });
          const historyId = useUpscaleHistory.getState().add({
            kind: 'video',
            name: result.name,
            sourceName: job.name,
            modelId: input.model.id,
            modelName: input.model.name,
            size: result.size,
            thumbnail: result.thumbnail,
          });

          const folder = currentOutputFolder();
          if (folder) {
            try {
              const saved = await saveBlobToFolder(folder, result.blob, result.name);
              if (run !== batchRun) break;
              const savedTo = saved.path ?? saved.name;
              patch(job.id, { savedTo });
              useUpscaleHistory.getState().update(historyId, { savedTo });
            } catch (error) {
              if (run !== batchRun) break;
              const message = error instanceof Error ? error.message : 'Save failed';
              patch(job.id, { savedTo: undefined, note: message });
              toast.error(`${job.name}: ${message}`);
            }
          }
          set({ batchProgress: Math.min(99, Math.round(overall() * 0.99)) });
        } catch (error) {
          if (controller.signal.aborted || run !== batchRun) {
            patch(job.id, { state: 'queued', progress: 0, note: 'Stopped' });
            break;
          }
          const message = error instanceof Error ? error.message : 'Video upscale failed';
          progressById.set(job.id, 100);
          patch(job.id, { state: 'failed', progress: 0, note: message, error: message });
          toast.error(`${job.name}: ${message}`);
        }
      }
      if (run !== batchRun) return;
      set({
        batchRunning: false,
        batchProgress: 100,
        batchStage: 'Complete',
      });
      toast.ok(`${completed} video${completed === 1 ? '' : 's'} upscaled`);
    } catch (error) {
      if (run !== batchRun) return;
      const message = error instanceof Error ? error.message : 'Batch failed';
      set({ batchRunning: false, batchStage: 'Stopped', batchProgress: 0 });
      if (!controller.signal.aborted && !/cancel/i.test(message)) toast.error(message);
    } finally {
      releaseHeavy(gate);
      if (batchController === controller) batchController = null;
    }
  },

  cancelBatch: () => {
    batchRun++;
    batchController?.abort();
    batchController = null;
    set((state) => ({
      batchRunning: false,
      batchProgress: 0,
      batchStage: 'Stopped',
      batch: state.batch.map((job) =>
        job.state === 'working' ? { ...job, state: 'queued', progress: 0, note: 'Stopped' } : job,
      ),
    }));
  },

  saveBatchItem: async (id) => {
    const job = get().batch.find((entry) => entry.id === id);
    if (!job?.blob || !job.outputName) return;
    if (job.savedTo) {
      toast.ok('Already saved.');
      return;
    }
    try {
      const folder = currentOutputFolder();
      if (folder) {
        const saved = await saveBlobToFolder(folder, job.blob, job.outputName);
        const savedTo = saved.path ?? saved.name;
        set((state) => ({
          batch: state.batch.map((entry) => (entry.id === id ? { ...entry, savedTo } : entry)),
        }));
        toast.ok(`Saved to ${folder.name}`);
        return;
      }
      const saved = await saveBlob(job.blob, job.outputName, [{ name: 'MP4 video', extensions: ['mp4'] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? job.outputName}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The video could not be saved.');
    }
  },

  saveBatchAll: async () => {
    const ready = get().batch.filter((job) => job.state === 'done' && job.blob && job.outputName);
    if (!ready.length) return;
    try {
      if (ready.length === 1) {
        await get().saveBatchItem(ready[0].id);
        return;
      }
      const folder = currentOutputFolder();
      if (folder && ready.every((job) => job.savedTo)) {
        toast.ok(`All ${ready.length} videos are in ${folder.name}.`);
        return;
      }
      const archive = await zipBlobs(ready.map((job) => ({ name: job.outputName as string, blob: job.blob as Blob })));
      const name = `scalmo-video-upscale-${new Date().toISOString().slice(0, 10)}.zip`;
      if (folder) {
        const saved = await saveBlobToFolder(folder, archive, name);
        toast.ok(`Saved ${saved.name} to ${folder.name}`);
        return;
      }
      const saved = await saveBlob(archive, name, [{ name: 'ZIP archive', extensions: ['zip'] }]);
      if (!saved.canceled) toast.ok(`Saved ${ready.length} videos`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The batch archive could not be saved.');
    }
  },
}));

export function videoUpscaleBusy(): boolean {
  const state = useVideoUpscaleSession.getState();
  return state.single.status === 'running' || state.batchRunning;
}
