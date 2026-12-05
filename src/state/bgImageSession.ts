import { create } from 'zustand';
import type { ModelSpec } from '../data/models';
import { modelsFor } from '../data/models';
import { isModelReady } from '../engine/vault';
import { decodeImage, canvasToBlob, slugName, ctx2d, makeCanvas, type RasterImage } from '../engine/image';
import { maskToCanvas, removeBackground } from '../engine/bg';
import { parallelLimit, releaseCanvas, runBatchPool } from '../engine/performance';
import { releaseSession } from '../engine/onnx';
import { isImageFile, saveBlob } from '../lib/platform';
import { zipBlobs } from '../lib/zip';
import { useSettings } from './settings';
import { claimHeavy, heavyBusyMessage, releaseHeavy } from './heavyGate';
import { toast } from './ui';
import type { BatchItemView, BatchState } from '../components/BatchQueue';

export type BgBackground = 'transparent' | 'white' | 'black' | 'custom';
export type BgFormat = 'png' | 'jpg';
export type BgView = 'cutout' | 'matte';
export type BgStatus = 'idle' | 'running' | 'done' | 'failed' | 'cancelled';

export interface BgPrefs {
  background: BgBackground;
  customColor: string;
  feather: number;
  threshold: number;
  refine: boolean;
  tolerance: number;
  outLongEdge: number;
  format: BgFormat;
  modelId: string;
}

export interface BgJob {
  status: BgStatus;
  progress: number;
  stage: string;
  detail?: string;
  error: string | null;
}

export interface BgBatchItem extends BatchItemView {
  file: File;
  blob?: Blob;
  outputName?: string;
  extension?: BgFormat;
}

const MODELS = modelsFor('image-bg');
const DEFAULT_MODEL = MODELS.find((model) => model.id === 'isnet-general-use') ?? MODELS.find((model) => model.runtime === 'onnx') ?? MODELS[0];

const DEFAULT_PREFS: BgPrefs = {
  background: 'transparent',
  customColor: '#f2f1ec',
  feather: 0.6,
  threshold: 0.5,
  refine: true,
  tolerance: 40,
  outLongEdge: 0,
  format: 'png',
  modelId: DEFAULT_MODEL?.id ?? '',
};

let singleRun = 0;
let batchRun = 0;
let singleController: AbortController | null = null;
let batchController: AbortController | null = null;

function idle(): BgJob {
  return { status: 'idle', progress: 0, stage: '', error: null };
}

function modelFor(id: string): ModelSpec {
  return MODELS.find((model) => model.id === id) ?? DEFAULT_MODEL;
}

function disposeResult(result: { url: string | null; mask: string | null }): void {
  if (result.url) URL.revokeObjectURL(result.url);
  if (result.mask) URL.revokeObjectURL(result.mask);
}

function flatten(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const target = ctx2d(document.createElement('canvas'));
  target.canvas.width = canvas.width;
  target.canvas.height = canvas.height;
  target.fillStyle = '#ffffff';
  target.fillRect(0, 0, canvas.width, canvas.height);
  target.drawImage(canvas, 0, 0);
  return target.canvas;
}

function outputSizeFor(source: RasterImage, longEdge: number): { width: number; height: number } | null {
  if (!longEdge) return null;
  const ratio = longEdge / Math.max(source.width, source.height);
  return { width: Math.max(1, Math.round(source.width * ratio)), height: Math.max(1, Math.round(source.height * ratio)) };
}

/**
 * Fraction of the frame the mask actually opened up.
 *
 * Published because a colour cut-out needs a backdrop it can recognise: on a
 * busy photo it can leave every pixel opaque, and without this number the buyer
 * sees a finished-looking preview of the untouched original.
 */
function removedShare(mask: Float32Array): number {
  let cut = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] < 0.5) cut += 1;
  return cut / Math.max(1, mask.length);
}

/** Below this, the run removed nothing a person would notice. */
const EMPTY_CUT = 0.015;

interface BgImageState {
  source: RasterImage | null;
  sourceUrl: string | null;
  result: Blob | null;
  resultUrl: string | null;
  maskUrl: string | null;
  /** Share of the frame the last run opened up, or null before a run. */
  cutShare: number | null;
  view: BgView;
  prefs: BgPrefs;
  task: BgJob;
  batch: BgBatchItem[];
  batchRunning: boolean;
  batchProgress: number;
  batchStage: string;
  setPrefs: (patch: Partial<BgPrefs>) => void;
  setView: (view: BgView) => void;
  loadSource: (file: File) => Promise<boolean>;
  clear: () => void;
  run: () => Promise<void>;
  cancel: () => void;
  saveResult: () => Promise<void>;
  addBatch: (files: File[]) => void;
  removeBatch: (id: string) => void;
  clearBatch: () => void;
  runBatch: () => Promise<void>;
  cancelBatch: () => void;
  saveBatchItem: (id: string) => Promise<void>;
  saveBatchAll: () => Promise<void>;
}

export const useBgImageSession = create<BgImageState>((set, get) => ({
  source: null,
  sourceUrl: null,
  result: null,
  resultUrl: null,
  maskUrl: null,
  cutShare: null,
  view: 'cutout',
  prefs: { ...DEFAULT_PREFS, modelId: modelFor(DEFAULT_PREFS.modelId)?.id ?? '' },
  task: idle(),
  batch: [],
  batchRunning: false,
  batchProgress: 0,
  batchStage: '',

  setPrefs: (patch) => {
    const before = get().prefs;
    const next = { ...before, ...patch };
    if (Object.keys(patch).some((key) => (before as unknown as Record<string, unknown>)[key] !== (next as unknown as Record<string, unknown>)[key])) {
      disposeResult({ url: get().resultUrl, mask: get().maskUrl });
      // The matte has the previous settings baked into its pixels, so it is gone
      // the moment they change. Leaving the job marked "done" would keep the
      // button promising a result that no longer exists.
      const running = get().task.status === 'running';
      set({
        prefs: next,
        result: null,
        resultUrl: null,
        maskUrl: null,
        cutShare: null,
        view: 'cutout',
        ...(running ? {} : { task: idle() }),
      });
    }
  },

  setView: (view) => set({ view }),

  loadSource: async (file) => {
    if (!isImageFile(file.name, file.type)) {
      toast.error('Use a JPG, PNG or WebP image.');
      return false;
    }
    try {
      const image = await decodeImage(file, file.name);
      get().cancel();
      const previous = get().source;
      const previousUrl = get().sourceUrl;
      disposeResult({ url: get().resultUrl, mask: get().maskUrl });
      if (previous) previous.bitmap.close();
      if (previousUrl) URL.revokeObjectURL(previousUrl);
      set({
        source: image,
        sourceUrl: URL.createObjectURL(file),
        result: null,
        resultUrl: null,
        maskUrl: null,
        cutShare: null,
        view: 'cutout',
        task: idle(),
      });
      return true;
    } catch {
      toast.error('That image could not be opened.');
      return false;
    }
  },

  clear: () => {
    get().cancel();
    const source = get().source;
    if (source) source.bitmap.close();
    if (get().sourceUrl) URL.revokeObjectURL(get().sourceUrl as string);
    disposeResult({ url: get().resultUrl, mask: get().maskUrl });
    set({ source: null, sourceUrl: null, result: null, resultUrl: null, maskUrl: null, cutShare: null, view: 'cutout', task: idle() });
  },

  run: async () => {
    const { source, prefs } = get();
    if (!source || get().task.status === 'running') return;
    const model = modelFor(prefs.modelId);
    if (!isModelReady(model)) {
      toast.error('Choose an installed model first.');
      return;
    }
    const settings = useSettings.getState();
    const gate = claimHeavy({
      key: 'media-bg-single',
      label: 'Media Background Remover',
      kind: model.runtime === 'classical' ? 'light' : 'model',
    });
    if (!gate) {
      toast.error(heavyBusyMessage('a cut-out'));
      return;
    }
    const run = ++singleRun;
    const controller = new AbortController();
    singleController = controller;
    disposeResult({ url: get().resultUrl, mask: get().maskUrl });
    set({
      result: null,
      resultUrl: null,
      maskUrl: null,
      cutShare: null,
      view: 'cutout',
      task: { status: 'running', progress: 1, stage: 'Preparing', error: null },
    });
    let lastProgressAt = 0;
    try {
      const { canvas, mask } = await removeBackground(source, model, {
        background: prefs.background,
        customColor: prefs.customColor,
        feather: prefs.feather,
        threshold: prefs.threshold,
        refine: prefs.refine,
        tolerance: prefs.tolerance,
        outputSize: outputSizeFor(source, prefs.outLongEdge),
        acceleration: settings.acceleration,
        memoryMode: settings.memoryMode,
        signal: controller.signal,
        onProgress: (progress) => {
          if (run !== singleRun) return;
          const now = performance.now();
          if (now - lastProgressAt < 90) return;
          lastProgressAt = now;
          set((state) => ({
            task: { ...state.task, progress: progress.percent, stage: progress.stage, detail: progress.detail },
          }));
        },
      });
      if (run !== singleRun || controller.signal.aborted) {
        releaseCanvas(canvas);
        return;
      }
      const matte = maskToCanvas(mask, source.width, source.height);
      const cut = removedShare(mask);
      set({
        task: { status: 'running', progress: 99, stage: 'Finishing', error: null },
      });
      const blob = await canvasToBlob(canvas, 'image/png', 1);
      const matteBlob = await canvasToBlob(matte, 'image/png', 1);
      releaseCanvas(matte, canvas);
      if (run !== singleRun || controller.signal.aborted) {
        set({ result: null });
        return;
      }
      set({
        result: blob,
        resultUrl: URL.createObjectURL(blob),
        maskUrl: URL.createObjectURL(matteBlob),
        cutShare: cut,
        task: { status: 'done', progress: 100, stage: 'Done', detail: `${Math.round(cut * 100)}% cleared`, error: null },
      });
      if (cut < EMPTY_CUT && prefs.background === 'transparent') {
        // The advice lives on the control that shows the state; a second copy in
        // the toast would only bury it.
        toast.error('No clear backdrop was found, so nothing was removed.');
      }
      if (settings.memoryMode === 'eco') void releaseSession(model.id);
    } catch (error) {
      if (run !== singleRun) return;
      if (controller.signal.aborted || (error instanceof Error && /cancel/i.test(error.message))) {
        set({ task: { status: 'cancelled', progress: 0, stage: 'Cancelled', error: null } });
        return;
      }
      set({ task: { status: 'failed', progress: 0, stage: 'Stopped', error: null } });
      toast.error('The cut-out could not be completed. Try another photo.');
    } finally {
      releaseHeavy(gate);
    }
  },

  cancel: () => {
    singleRun++;
    singleController?.abort();
    singleController = null;
    if (get().task.status === 'running') {
      set({ task: { status: 'cancelled', progress: 0, stage: 'Cancelled', error: null } });
    }
  },

  saveResult: async () => {
    const { result, source, prefs } = get();
    if (!result || !source) return;
    const quality = useSettings.getState().jpegQuality;
    const name = slugName(source.name, 'bg-removed', prefs.format);
    let canvas: HTMLCanvasElement | null = null;
    try {
      let blob = result;
      if (prefs.format === 'jpg') {
        // The result is stored as a PNG blob; decode only when a JPEG is
        // requested so a 16K cut-out does not keep a full canvas alive.
        const bitmap = await createImageBitmap(result);
        const decoded = makeCanvas(bitmap.width, bitmap.height);
        canvas = decoded;
        ctx2d(decoded).drawImage(bitmap, 0, 0);
        bitmap.close();
        const sourceCanvas = prefs.background === 'transparent' ? flatten(decoded) : decoded;
        blob = await canvasToBlob(sourceCanvas, 'image/jpeg', quality / 100);
        if (sourceCanvas !== decoded) releaseCanvas(sourceCanvas);
      }
      const saved = await saveBlob(blob, name, [{ name: prefs.format.toUpperCase(), extensions: [prefs.format] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch {
      toast.error('The file could not be saved.');
    } finally {
      if (canvas) releaseCanvas(canvas);
    }
  },

  addBatch: (files) => {
    const accepted = files.filter((file) => isImageFile(file.name, file.type));
    if (accepted.length !== files.length) toast.error('Batch accepts JPG, PNG and WebP images only.');
    const room = Math.max(0, 25 - get().batch.length);
    if (accepted.length > room) toast.error('The batch is limited to 25 images.');
    const next: BgBatchItem[] = accepted.slice(0, room).map((file, index) => ({
      id: `bg-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 6)}`,
      name: file.name,
      size: file.size,
      state: 'queued' as BatchState,
      progress: 0,
      note: 'Queued',
      file,
    }));
    if (next.length) {
      set((state) => ({ batch: [...state.batch, ...next] }));
      toast.ok(`${next.length} image${next.length === 1 ? '' : 's'} queued`);
    }
  },

  removeBatch: (id) => set((state) => ({ batch: state.batch.filter((entry) => entry.id !== id) })),

  clearBatch: () => {
    batchController?.abort();
    batchController = null;
    set({ batch: [], batchRunning: false, batchProgress: 0, batchStage: '' });
  },

  runBatch: async () => {
    const { batch, prefs } = get();
    if (get().batchRunning) return;
    const jobs = batch.filter((entry) => entry.state === 'queued' || entry.state === 'failed');
    if (!jobs.length) return;
    const model = modelFor(prefs.modelId);
    if (!isModelReady(model)) {
      toast.error('Choose an installed model first.');
      return;
    }
    const settings = useSettings.getState();
    const gate = claimHeavy({
      key: 'media-bg-batch',
      label: 'Media Background Remover batch',
      kind: model.runtime === 'classical' ? 'light' : 'model',
    });
    if (!gate) {
      toast.error(heavyBusyMessage('a batch'));
      return;
    }
    const run = ++batchRun;
    const controller = new AbortController();
    batchController = controller;
    const heavy = prefs.outLongEdge >= 8192;
    const parallel = model.runtime === 'onnx' || heavy
      ? 1
      : parallelLimit(settings.memoryMode, settings.batchConcurrency);
    set({ batchRunning: true, batchProgress: 0, batchStage: 'Starting' });
    let completed = 0;
    const patch = (id: string, patchValue: Partial<BgBatchItem>) => {
      if (run !== batchRun) return;
      set((state) => ({ batch: state.batch.map((entry) => (entry.id === id ? { ...entry, ...patchValue } : entry)) }));
    };
    try {
      await runBatchPool(
        jobs,
        async (job) => {
          let image: RasterImage | null = null;
          let output: HTMLCanvasElement | null = null;
          let flattened: HTMLCanvasElement | null = null;
          patch(job.id, { state: 'working', note: 'Finding the subject', progress: 2 });
          try {
            image = await decodeImage(job.file, job.name);
            if (controller.signal.aborted) throw new Error('Cancelled');
            const { canvas, mask } = await removeBackground(image, model, {
              background: prefs.background,
              customColor: prefs.customColor,
              feather: prefs.feather,
              threshold: prefs.threshold,
              refine: prefs.refine,
              tolerance: prefs.tolerance,
              outputSize: outputSizeFor(image, prefs.outLongEdge),
              acceleration: settings.acceleration,
              memoryMode: settings.memoryMode,
              signal: controller.signal,
              onProgress: (progress) => patch(job.id, { note: progress.detail || progress.stage, progress: progress.percent }),
            });
            if (controller.signal.aborted) throw new Error('Cancelled');
            output = canvas;
            if (prefs.format === 'jpg' && prefs.background === 'transparent') {
              flattened = flatten(output);
              output = flattened;
            }
            const blob = await canvasToBlob(output, prefs.format === 'jpg' ? 'image/jpeg' : 'image/png', settings.jpegQuality / 100);
            if (controller.signal.aborted) throw new Error('Cancelled');
            const outputName = slugName(job.name, 'bg-removed', prefs.format);
            const cut = removedShare(mask);
            completed++;
            patch(job.id, {
              state: 'done',
              progress: 100,
              note: cut < EMPTY_CUT && prefs.background === 'transparent' ? 'No backdrop found' : outputName,
              blob,
              outputName,
              extension: prefs.format,
              outputSize: blob.size,
            });
            if (run === batchRun) {
              set({ batchProgress: Math.min(97, Math.round((completed / jobs.length) * 97)) });
            }
          } catch (error) {
            if (controller.signal.aborted) {
              patch(job.id, { state: 'queued', note: 'Stopped', progress: 0 });
              return;
            }
            patch(job.id, { state: 'failed', note: 'Could not cut out', progress: 0 });
            toast.error(`${job.name} was skipped.`);
          } finally {
            image?.bitmap.close();
            if (flattened !== output) releaseCanvas(flattened);
            releaseCanvas(output);
          }
        },
        { concurrency: parallel, signal: controller.signal, memoryMode: settings.memoryMode },
      );
      if (controller.signal.aborted) throw new Error('Cancelled');
      if (settings.memoryMode === 'eco') await releaseSession(model.id);
      if (run === batchRun) {
        set({ batchRunning: false, batchProgress: 100, batchStage: `${completed} of ${jobs.length} ready` });
      }
    } catch {
      if (run === batchRun) set({ batchRunning: false, batchStage: 'Cancelled' });
    } finally {
      releaseHeavy(gate);
      if (batchController === controller) batchController = null;
    }
  },

  cancelBatch: () => {
    batchRun++;
    batchController?.abort();
    batchController = null;
    set({ batchRunning: false, batchStage: 'Cancelled', batch: get().batch.map((entry) => (entry.state === 'working' ? { ...entry, state: 'queued', note: 'Stopped', progress: 0 } : entry)) });
  },

  saveBatchItem: async (id) => {
    const entry = get().batch.find((item) => item.id === id);
    if (!entry?.blob || !entry.outputName) return;
    try {
      const extension = entry.extension ?? 'png';
      const saved = await saveBlob(entry.blob, entry.outputName, [{ name: extension === 'jpg' ? 'JPG' : 'PNG', extensions: [extension] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? entry.outputName}`);
    } catch {
      toast.error('The image could not be saved.');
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
      const saved = await saveBlob(archive, `scalmo-cutouts-batch-${new Date().toISOString().slice(0, 10)}.zip`, [
        { name: 'ZIP archive', extensions: ['zip'] },
      ]);
      if (!saved.canceled) toast.ok(`Saved ${ready.length} cut-outs`);
    } catch {
      toast.error('The batch archive could not be saved.');
    }
  },
}));
