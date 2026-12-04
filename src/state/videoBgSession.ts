import { create } from 'zustand';
import type { ModelSpec } from '../data/models';
import { modelsFor } from '../data/models';
import { isModelReady } from '../engine/vault';
import {
  Mp4Writer,
  formatVideoName,
  loadVideo,
  releaseVideo,
  seekTo,
  type VideoProbe,
} from '../engine/video';
import { compositeMatte, computeMatte, createMattePipeline } from '../engine/bg';
import { ctx2d, makeCanvas } from '../engine/image';
import { releaseCanvas } from '../engine/performance';
import { releaseSession } from '../engine/onnx';
import { claimHeavy, heavyBusyMessage, releaseHeavy } from './heavyGate';
import { saveBlob } from '../lib/platform';
import { useSettings } from './settings';
import { useSession } from './session';
import { toast } from './ui';

export type Backdrop = 'green' | 'white' | 'black' | 'custom';
export type VideoBgStatus = 'idle' | 'running' | 'done' | 'failed' | 'cancelled';

export interface VideoBgPrefs {
  backdrop: Backdrop;
  customColor: string;
  feather: number;
  temporal: number;
  fpsChoice: 'auto' | number;
  modelId: string;
}

export interface VideoBgTask {
  status: VideoBgStatus;
  progress: number;
  stage: string;
  detail?: string;
}

const MAX_SECONDS = 120;
const MODELS = modelsFor('video-bg');
const DEFAULT_MODEL = MODELS[0];

const DEFAULT_PREFS: VideoBgPrefs = {
  backdrop: 'green',
  customColor: '#f2f1ec',
  feather: 0.8,
  temporal: 0.35,
  fpsChoice: 'auto',
  modelId: DEFAULT_MODEL?.id ?? '',
};

let runId = 0;
let controller: AbortController | null = null;

function idle(): VideoBgTask {
  return { status: 'idle', progress: 0, stage: '' };
}

function modelFor(id: string): ModelSpec {
  return MODELS.find((model) => model.id === id) ?? DEFAULT_MODEL;
}

interface VideoBgState {
  probe: VideoProbe | null;
  file: File | null;
  prefs: VideoBgPrefs;
  task: VideoBgTask;
  resultUrl: string | null;
  resultBlob: Blob | null;
  setPrefs: (patch: Partial<VideoBgPrefs>) => void;
  loadFile: (file: File) => Promise<boolean>;
  clear: () => void;
  run: () => Promise<void>;
  cancel: () => void;
  save: () => Promise<void>;
}

export const useVideoBgSession = create<VideoBgState>((set, get) => ({
  probe: null,
  file: null,
  prefs: { ...DEFAULT_PREFS, modelId: modelFor(DEFAULT_PREFS.modelId)?.id ?? '' },
  task: idle(),
  resultUrl: null,
  resultBlob: null,

  setPrefs: (patch) => {
    const before = get().prefs;
    const next = { ...before, ...patch };
    if (Object.keys(patch).some((key) => (before as unknown as Record<string, unknown>)[key] !== (next as unknown as Record<string, unknown>)[key])) {
      if (get().resultUrl) URL.revokeObjectURL(get().resultUrl as string);
      // The rendered clip carries the previous settings, so the finished state has
      // to go with it; otherwise the button keeps offering a clip that is gone.
      const running = get().task.status === 'running';
      set({
        prefs: next,
        resultUrl: null,
        resultBlob: null,
        ...(running ? {} : { task: idle() }),
      });
    }
  },

  loadFile: async (file) => {
    try {
      const loaded = await loadVideo(file);
      if (loaded.duration > MAX_SECONDS) {
        releaseVideo(loaded);
        toast.error(`Clips up to ${MAX_SECONDS} seconds are supported.`);
        return false;
      }
      get().cancel();
      const previous = get().probe;
      if (get().resultUrl) URL.revokeObjectURL(get().resultUrl as string);
      set({ probe: loaded, file, resultUrl: null, resultBlob: null, task: idle() });
      if (previous) releaseVideo(previous);
      return true;
    } catch {
      toast.error('That video could not be opened.');
      return false;
    }
  },

  clear: () => {
    get().cancel();
    const probe = get().probe;
    if (probe) releaseVideo(probe);
    if (get().resultUrl) URL.revokeObjectURL(get().resultUrl as string);
    set({ probe: null, file: null, resultUrl: null, resultBlob: null, task: idle() });
  },

  run: async () => {
    const { probe, prefs } = get();
    if (!probe || get().task.status === 'running') return;
    const model = modelFor(prefs.modelId);
    if (!isModelReady(model)) {
      toast.error('Choose an installed model first.');
      return;
    }
    if (model.tier === 'pro' && useSession.getState().plan !== 'pro') {
      toast.error('This model is included with Pro.');
      return;
    }
    const settings = useSettings.getState();
    const gate = claimHeavy({
      key: 'video-bg',
      label: 'Video Background Remover',
      kind: model.runtime === 'classical' ? 'render' : 'model',
    });
    if (!gate) {
      toast.error(heavyBusyMessage('a video cut-out'));
      return;
    }
    const fps = prefs.fpsChoice === 'auto' ? probe.fps : prefs.fpsChoice;
    const run = ++runId;
    const current = new AbortController();
    controller = current;
    if (get().resultUrl) URL.revokeObjectURL(get().resultUrl as string);
    set({ resultUrl: null, resultBlob: null, task: { status: 'running', progress: 1, stage: 'Preparing' } });

    const backgroundHex =
      prefs.backdrop === 'green' ? '#00b140' : prefs.backdrop === 'white' ? '#ffffff' : prefs.backdrop === 'black' ? '#000000' : prefs.customColor;
    const frames = Math.max(1, Math.round(probe.duration * fps));
    let writer: Mp4Writer | null = null;
    let sourceCanvas: HTMLCanvasElement | null = null;
    let composed: HTMLCanvasElement | null = null;
    let finished = false;
    try {
      const pipeline = await createMattePipeline(model, { acceleration: settings.acceleration, memoryMode: settings.memoryMode });
      if (current.signal.aborted) throw new Error('Cancelled');
      writer = await Mp4Writer.create({
        width: probe.width,
        height: probe.height,
        fps,
        bitrate: Math.round(probe.width * probe.height * fps * 0.08),
      });
      sourceCanvas = makeCanvas(probe.width, probe.height);
      composed = makeCanvas(probe.width, probe.height);
      const sourceContext = ctx2d(sourceCanvas);
      const composedContext = ctx2d(composed, false);
      for (let index = 0; index < frames; index++) {
        if (current.signal.aborted) throw new Error('Cancelled');
        const time = index / fps;
        await seekTo(probe.element, time);
        if (current.signal.aborted) throw new Error('Cancelled');
        sourceContext.drawImage(probe.element, 0, 0, probe.width, probe.height);
        const source = sourceContext.getImageData(0, 0, probe.width, probe.height);
        const matte = await computeMatte(pipeline, source, { temporal: prefs.temporal, refine: true, threshold: 0.5 });
        const cutout = await compositeMatte(source, matte.mask, { background: 'transparent', feather: prefs.feather, signal: current.signal });
        if (current.signal.aborted) {
          releaseCanvas(cutout);
          throw new Error('Cancelled');
        }
        composedContext.fillStyle = backgroundHex;
        composedContext.fillRect(0, 0, composed.width, composed.height);
        composedContext.drawImage(cutout, 0, 0);
        await writer.addCanvas(composed, time);
        releaseCanvas(cutout);
        if (run === runId) {
          set({
            task: {
              status: 'running',
              progress: Math.min(98, Math.round(((index + 1) / frames) * 98)),
              stage: 'Matting',
              detail: `Frame ${index + 1} of ${frames}`,
            },
          });
        }
      }
      const blob = await writer.finish();
      finished = true;
      if (run !== runId || current.signal.aborted) return;
      set({
        resultUrl: URL.createObjectURL(blob),
        resultBlob: blob,
        task: { status: 'done', progress: 100, stage: 'Done' },
      });
      if (settings.memoryMode === 'eco') void releaseSession(model.id);
    } catch (error) {
      if (writer && !finished) writer.abort();
      if (run !== runId) return;
      if (current.signal.aborted || (error instanceof Error && /cancel/i.test(error.message))) {
        set({ task: { status: 'cancelled', progress: 0, stage: 'Cancelled' } });
        return;
      }
      set({ task: { status: 'failed', progress: 0, stage: 'Stopped' } });
      toast.error('The video could not be finished. Try a shorter clip.');
    } finally {
      releaseHeavy(gate);
      releaseCanvas(sourceCanvas, composed);
      if (controller === current) controller = null;
    }
  },

  cancel: () => {
    runId++;
    controller?.abort();
    controller = null;
    if (get().task.status === 'running') set({ task: { status: 'cancelled', progress: 0, stage: 'Cancelled' } });
  },

  save: async () => {
    const { resultBlob, file } = get();
    if (!resultBlob || !file) return;
    const name = formatVideoName(file.name, 'bg-removed');
    try {
      const saved = await saveBlob(resultBlob, name, [{ name: 'MP4 video', extensions: ['mp4'] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    } catch {
      toast.error('The video could not be saved.');
    }
  },
}));
