import { create } from 'zustand';
import { canvasToBlob, ctx2d, decodeImage, makeCanvas, slugName } from '../engine/image';
import { isImageFile, saveBlob } from '../lib/platform';
import { releaseCanvas } from '../engine/performance';
import { useSettings } from './settings';
import { toast } from './ui';

export type ConvertTarget = 'png' | 'jpeg' | 'webp';

export interface Converted {
  name: string;
  size: number;
  original: number;
  blob: Blob;
  width: number;
  height: number;
}

export const CONVERT_TARGETS: { value: ConvertTarget; label: string; ext: string; mime: string; icon: 'image' | 'layers' | 'aperture' }[] = [
  { value: 'png', label: 'PNG', ext: 'png', mime: 'image/png', icon: 'image' },
  { value: 'webp', label: 'WebP', ext: 'webp', mime: 'image/webp', icon: 'layers' },
  { value: 'jpeg', label: 'JPG', ext: 'jpg', mime: 'image/jpeg', icon: 'aperture' },
];

interface ConverterState {
  files: File[];
  target: ConvertTarget;
  busy: boolean;
  progress: number;
  results: Converted[];
  setTarget: (target: ConvertTarget) => void;
  add: (list: FileList | File[]) => void;
  remove: (file: File) => void;
  clear: () => void;
  convert: () => Promise<void>;
  save: (item: Converted) => Promise<void>;
}

let runId = 0;

export const useConverterSession = create<ConverterState>((set, get) => ({
  files: [],
  target: 'webp',
  busy: false,
  progress: 0,
  results: [],

  setTarget: (target) => set({ target, results: [] }),

  add: (list) => {
    const next = Array.from(list).filter((file) => isImageFile(file.name, file.type));
    if (!next.length) {
      toast.error('Choose PNG, JPG, WebP, GIF or AVIF images.');
      return;
    }
    set((state) => ({
      files: [...state.files, ...next.filter((file) => !state.files.some((entry) => entry.name === file.name && entry.size === file.size))],
      results: [],
    }));
  },

  remove: (file) => set((state) => ({ files: state.files.filter((entry) => entry !== file), results: [] })),

  clear: () => {
    runId++;
    set({ files: [], results: [], busy: false, progress: 0 });
  },

  convert: async () => {
    const { files, target } = get();
    if (!files.length || get().busy) return;
    const entry = CONVERT_TARGETS.find((item) => item.value === target) ?? CONVERT_TARGETS[1];
    const run = ++runId;
    set({ busy: true, progress: 0, results: [] });
    const converted: Converted[] = [];
    let skipped = 0;
    for (let index = 0; index < files.length; index++) {
      if (run !== runId) return;
      const file = files[index];
      try {
        const image = await decodeImage(file, file.name);
        const canvas = makeCanvas(image.width, image.height);
        const context = ctx2d(canvas, target !== 'jpeg');
        if (target === 'jpeg') {
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
        context.drawImage(image.bitmap, 0, 0);
        image.bitmap.close();
        // Quality 1 is not "best" for WebP: Chromium switches the encoder to
        // lossless, which doubles the size of a photograph and defeats the point
        // of converting. The same setting the rest of the app uses is applied to
        // every lossy target, and PNG stays bit-exact.
        const lossy = useSettings.getState().jpegQuality / 100;
        const blob = await canvasToBlob(
          canvas,
          entry.mime as 'image/png' | 'image/jpeg' | 'image/webp',
          target === 'png' ? 1 : lossy,
        );
        releaseCanvas(canvas);
        converted.push({
          name: slugName(file.name, 'converted', entry.ext),
          size: blob.size,
          original: file.size,
          blob,
          width: image.width,
          height: image.height,
        });
      } catch {
        skipped++;
      }
      if (run !== runId) return;
      set({ progress: Math.round(((index + 1) / files.length) * 100) });
    }
    set({ busy: false, progress: 100, results: converted });
    if (converted.length) toast.ok(`${converted.length} image${converted.length === 1 ? '' : 's'} converted`);
    if (skipped) toast.error(`${skipped} file${skipped === 1 ? '' : 's'} could not be read.`);
  },

  save: async (item) => {
    const extension = item.name.split('.').pop() ?? 'png';
    try {
      const saved = await saveBlob(item.blob, item.name, [{ name: extension.toUpperCase(), extensions: [extension] }]);
      if (!saved.canceled) toast.ok(`Saved ${saved.name ?? item.name}`);
    } catch {
      toast.error('The file could not be saved.');
    }
  },
}));
