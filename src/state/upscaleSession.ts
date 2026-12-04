import { create } from 'zustand';
import type { ModelSpec } from '../data/models';
import { modelsFor } from '../data/models';
import { isModelReady } from '../engine/vault';
import { decodeImage, canvasToBlob, ctx2d, makeCanvas, slugName } from '../engine/image';
import { upscaleImage } from '../engine/upscale';
import {
  lowPowerMode,
  parallelLimit,
  releaseCanvas,
  runBatchPool,
  type AccelerationMode,
  type MemoryMode,
} from '../engine/performance';
import { releaseSession } from '../engine/onnx';
import { isImageFile, saveBlob } from '../lib/platform';
import { saveBlobToFolder } from '../lib/outputFolder';
import { thumbnailFromCanvas } from '../lib/thumbnail';
import { currentOutputFolder } from './outputFolder';
import { claimHeavy, heavyBusyMessage, releaseHeavy } from './heavyGate';
import { useUpscaleHistory } from './upscaleHistory';
import { readJSON, writeJSON } from '../lib/storage';
import { zipBlobs } from '../lib/zip';
import { toast } from './ui';
import type { BatchItemView, BatchState } from '../components/BatchQueue';

export type UpscaleFormat = 'png' | 'jpg' | 'webp';
export type ScaleMode = 'long-edge' | 'factor';
export type SingleStatus = 'idle' | 'running' | 'done' | 'failed' | 'cancelled';

export interface UpscaleSource {
  file: File;
  name: string;
  url: string;
  width: number;
  height: number;
}

export interface UpscaleResult {
  blob: Blob;
  url: string;
  name: string;
  sourceName: string;
  modelId: string;
  format: UpscaleFormat;
  width: number;
  height: number;
  size: number;
}

export interface SingleJob {
  status: SingleStatus;
  progress: number;
  stage: string;
  detail?: string;
  error?: string;
  saveError?: string;
  savedTo?: string;
  result?: UpscaleResult;
  startedAt?: number;
  finishedAt?: number;
}

export interface BatchItem extends BatchItemView {
  file: File;
  blob?: Blob;
  outputName?: string;
  extension?: 'png' | 'jpg' | 'webp';
  savedTo?: string;
}

export interface UpscalePrefs {
  preset: number;
  mode: ScaleMode;
  factor: number;
  sharpen: number;
  format: UpscaleFormat;
  modelId: string;
}

interface StartSingleInput {
  model: ModelSpec;
  target: { width: number; height: number };
  sharpen: number;
  acceleration: AccelerationMode;
  memoryMode: MemoryMode;
  format: UpscaleFormat;
  quality: number;
}

interface StartBatchInput extends Omit<StartSingleInput, 'target'> {
  preset: number;
  mode: ScaleMode;
  factor: number;
  limit: number;
  batchConcurrency: number;
}

interface UpscaleSessionState {
  source: UpscaleSource | null;
  prefs: UpscalePrefs;
  single: SingleJob;
  batch: BatchItem[];
  batchRunning: boolean;
  batchProgress: number;
  batchStage: string;
  setPrefs: (patch: Partial<UpscalePrefs>) => void;
  loadSource: (file: File) => Promise<boolean>;
  clearSource: () => void;
  startSingle: (input: StartSingleInput) => Promise<void>;
  cancelSingle: () => void;
  saveSingle: (format: UpscaleFormat, quality: number) => Promise<void>;
  addBatch: (files: File[]) => void;
  removeBatch: (id: string) => void;
  clearBatch: () => void;
  startBatch: (input: StartBatchInput) => Promise<void>;
  cancelBatch: () => void;
  saveBatchItem: (id: string) => Promise<void>;
  saveBatchAll: () => Promise<void>;
}

const available = modelsFor('image-upscale');
const savedPrefs = readJSON<Partial<UpscalePrefs>>('upscale-prefs', {});
const preferred = available.find((model) => model.id === 'sm-catmull' && isModelReady(model));
const readyModel = preferred ?? available.find((model) => isModelReady(model)) ?? available[0];

const DEFAULT_PREFS: UpscalePrefs = {
  preset: 3840,
  mode: 'long-edge',
  factor: 2,
  sharpen: 0.25,
  format: 'png',
  modelId: readyModel?.id ?? '',
};

let singleRun = 0;
let batchRun = 0;
let singleController: AbortController | null = null;
let batchController: AbortController | null = null;

function disposeResult(result: UpscaleResult | undefined): void {
  if (!result) return;
  URL.revokeObjectURL(result.url);
}

function mimeFor(format: UpscaleFormat): 'image/png' | 'image/jpeg' | 'image/webp' {
  return format === 'jpg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
}

function extensionFor(format: UpscaleFormat): 'png' | 'jpg' | 'webp' {
  return format;
}

function stageLabel(stage: string): string {
  if (stage === 'prepare') return 'Preparing';
  if (stage === 'resample') return 'Resampling';
  if (stage === 'inference') return 'Enhancing';
  if (stage === 'refine') return 'Finishing';
  if (stage === 'encode') return 'Encoding';
  return stage;
}

function emptySingle(): SingleJob {
  return { status: 'idle', progress: 0, stage: '' };
}

export const useUpscaleSession = create<UpscaleSessionState>((set, get) => ({
  source: null,
  prefs: { ...DEFAULT_PREFS, ...savedPrefs, modelId: available.some((m) => m.id === savedPrefs.modelId) ? savedPrefs.modelId ?? DEFAULT_PREFS.modelId : DEFAULT_PREFS.modelId },
  single: emptySingle(),
  batch: [],
  batchRunning: false,
  batchProgress: 0,
  batchStage: '',

  setPrefs: (patch) => {
    const prefs = { ...get().prefs, ...patch };
    set({ prefs });
    writeJSON('upscale-prefs', prefs);
  },

  loadSource: async (file) => {
    if (!isImageFile(file.name, file.type)) {
      toast.error('Use a JPG, PNG or WebP image.');
      return false;
    }
    try {
      const decoded = await decodeImage(file, file.name);
      const width = decoded.width;
      const height = decoded.height;
      decoded.bitmap.close();
      const previous = get().source;
      if (get().single.status === 'running') get().cancelSingle();
      disposeResult(get().single.result);
      const url = URL.createObjectURL(file);
      if (previous?.url) URL.revokeObjectURL(previous.url);
      set({
        source: { file, name: file.name, url, width, height },
        single: emptySingle(),
      });
      return true;
    } catch {
      toast.error('That image could not be decoded.');
      return false;
    }
  },

  clearSource: () => {
    get().cancelSingle();
    const source = get().source;
    if (source?.url) URL.revokeObjectURL(source.url);
    disposeResult(get().single.result);
    set({ source: null, single: emptySingle() });
  },

  startSingle: async (input) => {
    const source = get().source;
    if (!source || get().batchRunning || get().single.status === 'running') return;
    if (!isModelReady(input.model)) {
      toast.error('Install this model before upscaling.');
      return;
    }
    const gate = claimHeavy({
      key: 'media-upscaler-single',
      label: 'Media Upscaler',
      kind: input.model.runtime === 'classical' ? 'light' : 'model',
    });
    if (!gate) {
      toast.error(heavyBusyMessage('an upscale'));
      return;
    }
    const run = ++singleRun;
    const controller = new AbortController();
    singleController = controller;
    disposeResult(get().single.result);
    set({
      single: {
        status: 'running',
        progress: 1,
        stage: 'Preparing',
        detail: `${source.width}×${source.height}`,
        startedAt: Date.now(),
      },
    });

    let image: Awaited<ReturnType<typeof decodeImage>> | null = null;
    let lastProgressAt = 0;
    try {
      image = await decodeImage(source.file, source.name);
      const output = await upscaleImage(image, input.model, {
        target: input.target,
        sharpen: input.sharpen,
        acceleration: input.acceleration,
        memoryMode: input.memoryMode,
        signal: controller.signal,
        onProgress: (progress) => {
          if (run !== singleRun) return;
          const now = performance.now();
          if (now - lastProgressAt < 90) return;
          lastProgressAt = now;
          set((state) => ({
            single: {
              ...state.single,
              progress: Math.max(1, Math.min(97, progress.percent)),
              stage: stageLabel(progress.stage),
              detail: progress.detail,
            },
          }));
        },
      });
      image.bitmap.close();
      image = null;
      if (run !== singleRun) {
        releaseCanvas(output);
        return;
      }

      set((state) => ({ single: { ...state.single, stage: 'Encoding', progress: 98, detail: undefined } }));
      const blob = await canvasToBlob(output, mimeFor(input.format), input.quality / 100);
      if (run !== singleRun) {
        releaseCanvas(output);
        return;
      }
      const extension = extensionFor(input.format);
      const name = slugName(source.name, `upscaled-${input.model.id}`, extension);
      const width = output.width;
      const height = output.height;
      // The preview and save path use the encoded blob; keeping the full-size
      // canvas here would pin hundreds of MB for a 16K result.
      releaseCanvas(output);
      const result: UpscaleResult = {
        blob,
        url: URL.createObjectURL(blob),
        name,
        sourceName: source.name,
        modelId: input.model.id,
        format: input.format,
        width,
        height,
        size: blob.size,
      };
      set((state) => ({
        single: { ...state.single, status: 'done', progress: 100, stage: 'Done', finishedAt: Date.now(), result },
      }));
      const historyId = useUpscaleHistory.getState().add({
        kind: 'image',
        name,
        sourceName: source.name,
        modelId: input.model.id,
        modelName: input.model.name,
        size: blob.size,
        thumbnail: thumbnailFromCanvas(output),
      });

      const folder = currentOutputFolder();
      if (folder) {
        try {
          const saved = await saveBlobToFolder(folder, blob, name);
          if (run !== singleRun) return;
          const savedTo = saved.path ?? saved.name;
          set((state) => ({ single: { ...state.single, savedTo } }));
          useUpscaleHistory.getState().update(historyId, { savedTo });
          toast.ok(`Saved to ${folder.name}`);
        } catch (error) {
          if (run !== singleRun) return;
          const message = error instanceof Error ? error.message : 'Could not save to the selected folder.';
          set((state) => ({ single: { ...state.single, saveError: message } }));
          toast.error(message);
        }
      } else {
        toast.ok('Upscale complete');
      }
    } catch (error) {
      if (run !== singleRun) return;
      const message = error instanceof Error ? error.message : 'Upscale failed.';
      if (controller.signal.aborted || /cancel/i.test(message)) {
        set((state) => ({ single: { ...state.single, status: 'cancelled', progress: 0, stage: 'Cancelled', detail: undefined } }));
      } else {
        set((state) => ({ single: { ...state.single, status: 'failed', progress: 0, stage: 'Failed', error: message } }));
        toast.error(message);
      }
    } finally {
      releaseHeavy(gate);
      if (image) image.bitmap.close();
      if (singleController === controller) singleController = null;
    }
  },

  cancelSingle: () => {
    singleRun++;
    singleController?.abort();
    singleController = null;
    set((state) => ({
      single: { ...state.single, status: 'cancelled', progress: 0, stage: 'Cancelled', detail: undefined },
    }));
  },

  saveSingle: async (format, quality) => {
    const result = get().single.result;
    if (!result) return;
    const extension = extensionFor(format);
    const name = slugName(result.sourceName, `upscaled-${result.modelId}`, extension);
    try {
      let blob = result.blob;
      if (format !== result.format) {
        // Re-decode only when a different format is requested; the full-size
        // canvas is not kept alive after the original encode.
        const bitmap = await createImageBitmap(result.blob);
        const canvas = makeCanvas(result.width, result.height);
        ctx2d(canvas).drawImage(bitmap, 0, 0);
        bitmap.close();
        blob = await canvasToBlob(canvas, mimeFor(format), quality / 100);
        releaseCanvas(canvas);
      }
      const folder = currentOutputFolder();
      if (folder) {
        const saved = await saveBlobToFolder(folder, blob, name);
        set((state) => ({ single: { ...state.single, savedTo: saved.path ?? saved.name, saveError: undefined } }));
        toast.ok(`Saved to ${folder.name}`);
        return;
      }
      const saved = await saveBlob(blob, name, [{ name: format === 'jpg' ? 'JPG' : format.toUpperCase(), extensions: [extension] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The image could not be saved.');
    }
  },

  addBatch: (files) => {
    const current = get().batch;
    const accepted = files.filter((file) => isImageFile(file.name, file.type));
    if (accepted.length !== files.length) toast.error('Batch accepts JPG, PNG and WebP images only.');
    const room = Math.max(0, 25 - current.length);
    if (accepted.length > room) toast.error('The batch is limited to 25 images.');
    const next: BatchItem[] = accepted.slice(0, room).map((file, index) => ({
      id: `batch-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      size: file.size,
      state: 'queued' as BatchState,
      progress: 0,
      note: 'Queued',
      file,
    }));
    if (next.length) {
      set({ batch: [...current, ...next] });
      toast.ok(`${next.length} image${next.length === 1 ? '' : 's'} queued`);
    }
  },

  removeBatch: (id) => {
    if (get().batchRunning) return;
    set((state) => ({ batch: state.batch.filter((entry) => entry.id !== id) }));
  },

  clearBatch: () => {
    if (get().batchRunning) return;
    set({ batch: [], batchProgress: 0, batchStage: '' });
  },

  startBatch: async (input) => {
    if (get().batchRunning || get().single.status === 'running') return;
    const jobs = get().batch.filter((entry) => entry.state === 'queued' || entry.state === 'failed');
    if (!jobs.length) return;
    if (!isModelReady(input.model)) {
      toast.error('Install this model before upscaling.');
      return;
    }
    const gate = claimHeavy({
      key: 'media-upscaler-batch',
      label: 'Media Upscaler batch',
      kind: input.model.runtime === 'classical' ? 'light' : 'model',
    });
    if (!gate) {
      toast.error(heavyBusyMessage('a batch'));
      return;
    }
    const run = ++batchRun;
    const controller = new AbortController();
    batchController = controller;
    const progressById = new Map<string, number>();
    const lastPatch = new Map<string, { percent: number; stage: string; at: number }>();
    let completed = 0;
    // A 16K canvas is ~0.5 GB per image; two of them at once can exhaust the
    // renderer before the encoder even starts. Keep heavy batches serial.
    const targetEdge = input.mode === 'factor'
      ? Math.round(input.preset * input.factor)
      : input.preset;
    const heavy = targetEdge >= 8192;
    const parallel = input.model.runtime === 'onnx' || heavy
      ? 1
      : parallelLimit(input.memoryMode, lowPowerMode() ? 1 : input.batchConcurrency);
    set({ batchRunning: true, batchProgress: 0, batchStage: `0 of ${jobs.length}` });

    const patch = (id: string, patchValue: Partial<BatchItem>) => {
      if (run !== batchRun) return;
      set((state) => ({
        batch: state.batch.map((entry) => (entry.id === id ? { ...entry, ...patchValue } : entry)),
      }));
    };
    const average = () => jobs.reduce((sum, entry) => sum + (progressById.get(entry.id) ?? 0), 0) / jobs.length;

    try {
      await runBatchPool(
        jobs,
        async (job) => {
          if (run !== batchRun || controller.signal.aborted) return;
          let image: Awaited<ReturnType<typeof decodeImage>> | null = null;
          let output: HTMLCanvasElement | null = null;
          patch(job.id, { state: 'working', note: 'Preparing', progress: 1 });
          try {
            image = await decodeImage(job.file, job.name);
            let longEdge = input.preset;
            if (input.mode === 'factor') longEdge = Math.round(Math.max(image.width, image.height) * input.factor);
            longEdge = Math.min(input.limit, Math.max(1, longEdge));
            const ratio = longEdge / Math.max(image.width, image.height);
            const target = {
              width: Math.max(1, Math.round(image.width * ratio)),
              height: Math.max(1, Math.round(image.height * ratio)),
            };
            patch(job.id, { note: `${target.width}×${target.height}` });
            output = await upscaleImage(image, input.model, {
              target,
              sharpen: input.sharpen,
              acceleration: input.acceleration,
              memoryMode: input.memoryMode,
              signal: controller.signal,
              onProgress: (progress) => {
                progressById.set(job.id, progress.percent);
                const percent = Math.round(progress.percent);
                const now = performance.now();
                const previous = lastPatch.get(job.id);
                // Resampling reports once per band; coalesce identical frames
                // so a 25-image batch does not re-render the queue hundreds of
                // times per second.
                if (previous && previous.percent === percent && previous.stage === progress.stage && now - previous.at < 120) {
                  return;
                }
                lastPatch.set(job.id, { percent, stage: progress.stage, at: now });
                patch(job.id, { note: stageLabel(progress.stage), progress: progress.percent });
                if (run === batchRun) {
                  const value = Math.min(96, Math.round(average() * 0.94));
                  set({ batchProgress: value, batchStage: `${completed} of ${jobs.length}` });
                }
              },
            });
            if (run !== batchRun) {
              releaseCanvas(output);
              output = null;
              return;
            }
            const extension = extensionFor(input.format);
            const blob = await canvasToBlob(output, mimeFor(input.format), input.quality / 100);
            if (run !== batchRun) {
              releaseCanvas(output);
              output = null;
              return;
            }
            const outputName = slugName(job.name, `upscaled-${input.model.id}`, extension);
            completed++;
            progressById.set(job.id, 100);
            patch(job.id, {
              state: 'done',
              progress: 100,
              note: outputName,
              blob,
              outputName,
              extension,
              outputSize: blob.size,
            });
            const historyId = useUpscaleHistory.getState().add({
              kind: 'image',
              name: outputName,
              sourceName: job.name,
              modelId: input.model.id,
              modelName: input.model.name,
              size: blob.size,
              thumbnail: thumbnailFromCanvas(output),
            });

            const folder = currentOutputFolder();
            if (folder) {
              try {
                const saved = await saveBlobToFolder(folder, blob, outputName);
                const savedTo = saved.path ?? saved.name;
                patch(job.id, { savedTo });
                useUpscaleHistory.getState().update(historyId, { savedTo });
              } catch (error) {
                if (run === batchRun) {
                  const message = error instanceof Error ? error.message : 'Save failed';
                  patch(job.id, { savedTo: undefined, note: message });
                  toast.error(`${job.name}: ${message}`);
                }
              }
            }
            if (run === batchRun) {
              set({ batchProgress: Math.min(97, Math.round(average() * 0.95)), batchStage: `${completed} of ${jobs.length}` });
            }
          } catch (error) {
            if (controller.signal.aborted || run !== batchRun) {
              if (run === batchRun) patch(job.id, { state: 'queued', note: 'Stopped', progress: 0 });
              return;
            }
            const message = error instanceof Error ? error.message : 'Upscale failed';
            patch(job.id, { state: 'failed', note: message, progress: 0 });
            toast.error(`${job.name}: ${message}`);
          } finally {
            if (image) image.bitmap.close();
            releaseCanvas(output);
          }
        },
        { concurrency: parallel, signal: controller.signal, memoryMode: input.memoryMode },
      );
      if (run !== batchRun) return;
      if (input.memoryMode === 'eco') await releaseSession(input.model.id);
      set({ batchRunning: false, batchProgress: 100, batchStage: 'Complete' });
      toast.ok(`${completed} image${completed === 1 ? '' : 's'} upscaled`);
    } catch (error) {
      if (run !== batchRun) return;
      const message = error instanceof Error ? error.message : 'Batch failed';
      if (!controller.signal.aborted && !/cancel/i.test(message)) toast.error(message);
      set({ batchRunning: false, batchStage: 'Stopped', batchProgress: 0 });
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
      batch: state.batch.map((entry) =>
        entry.state === 'working' ? { ...entry, state: 'queued', progress: 0, note: 'Stopped' } : entry,
      ),
    }));
  },

  saveBatchItem: async (id) => {
    const entry = get().batch.find((item) => item.id === id);
    if (!entry?.blob || !entry.outputName) return;
    if (entry.savedTo) {
      toast.ok('Already saved.');
      return;
    }
    try {
      const folder = currentOutputFolder();
      if (folder) {
        const saved = await saveBlobToFolder(folder, entry.blob, entry.outputName);
        set((state) => ({
          batch: state.batch.map((item) => (item.id === id ? { ...item, savedTo: saved.path ?? saved.name } : item)),
        }));
        toast.ok(`Saved to ${folder.name}`);
        return;
      }
      const extension = entry.extension ?? 'png';
      const saved = await saveBlob(entry.blob, entry.outputName, [
        { name: extension === 'jpg' ? 'JPG' : extension.toUpperCase(), extensions: [extension] },
      ]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? entry.outputName}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The image could not be saved.');
    }
  },

  saveBatchAll: async () => {
    const ready = get().batch.filter((entry) => entry.state === 'done' && entry.blob && entry.outputName);
    if (!ready.length) return;
    try {
      if (ready.length === 1) {
        await get().saveBatchItem(ready[0].id);
        return;
      }
      const archive = await zipBlobs(ready.map((entry) => ({ name: entry.outputName as string, blob: entry.blob as Blob })));
      const folder = currentOutputFolder();
      if (folder && ready.every((entry) => entry.savedTo)) {
        toast.ok(`All ${ready.length} images are in ${folder.name}.`);
        return;
      }
      const name = `scalmo-upscale-batch-${new Date().toISOString().slice(0, 10)}.zip`;
      if (folder) {
        const saved = await saveBlobToFolder(folder, archive, name);
        toast.ok(`Saved ${saved.name} to ${folder.name}`);
        return;
      }
      const saved = await saveBlob(archive, name, [{ name: 'ZIP archive', extensions: ['zip'] }]);
      if (!saved.canceled) toast.ok(`Saved ${ready.length} images`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The batch archive could not be saved.');
    }
  },
}));

export function upscaleBusy(): boolean {
  const state = useUpscaleSession.getState();
  return state.single.status === 'running' || state.batchRunning;
}
