import { create } from 'zustand';
import { canvasToBlob, ctx2d, decodeImage, makeCanvas, slugName } from '../engine/image';
import { CONVERT_ACCEPT, encodeFailure, failureReason, isConvertible, rejectedMessage, uniqueName } from '../engine/convert';
import { saveBlob } from '../lib/platform';
import { releaseCanvas } from '../engine/performance';
import { useSettings } from './settings';
import { toast } from './ui';

export type ConvertTarget = 'png' | 'jpeg' | 'webp';
export type ConvertState = 'queued' | 'working' | 'done' | 'failed';

export interface Converted {
  name: string;
  size: number;
  original: number;
  blob: Blob;
  width: number;
  height: number;
  savedTo?: string;
}

/** One file in the tray, plus whatever happened to it. */
export interface ConvertItem {
  id: string;
  file: File;
  name: string;
  size: number;
  state: ConvertState;
  note: string;
  out?: Converted;
}

export const CONVERT_TARGETS: { value: ConvertTarget; label: string; ext: string; mime: string; icon: 'image' | 'layers' | 'aperture' }[] = [
  { value: 'png', label: 'PNG', ext: 'png', mime: 'image/png', icon: 'image' },
  { value: 'webp', label: 'WebP', ext: 'webp', mime: 'image/webp', icon: 'layers' },
  { value: 'jpeg', label: 'JPG', ext: 'jpg', mime: 'image/jpeg', icon: 'aperture' },
];

/** Every result is held in memory until it is saved, so the tray is capped. */
export const CONVERT_MAX = 50;

export { CONVERT_ACCEPT };

interface ConverterState {
  items: ConvertItem[];
  target: ConvertTarget;
  busy: boolean;
  progress: number;
  setTarget: (target: ConvertTarget) => void;
  add: (list: FileList | File[]) => void;
  remove: (id: string) => void;
  clear: () => void;
  convert: () => Promise<void>;
  save: (id: string) => Promise<void>;
  saveAll: () => Promise<void>;
}

let runId = 0;

/** An encode that succeeded geometrically but produced unusable bytes. */
class ConvertFailure extends Error {}

export const useConverterSession = create<ConverterState>((set, get) => {
  const patch = (id: string, changes: Partial<ConvertItem>) =>
    set((state) => ({ items: state.items.map((item) => (item.id === id ? { ...item, ...changes } : item)) }));

  const encodeOne = async (item: ConvertItem, entry: (typeof CONVERT_TARGETS)[number], lossy: number): Promise<Omit<Converted, 'name'>> => {
    const image = await decodeImage(item.file, item.name);
    const canvas = makeCanvas(image.width, image.height);
    const context = ctx2d(canvas, entry.value !== 'jpeg');
    if (entry.value === 'jpeg') {
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(image.bitmap, 0, 0);
    image.bitmap.close();
    // Quality 1 is not "best" for WebP: Chromium switches the encoder to
    // lossless, which doubles the size of a photograph and defeats the point
    // of converting. The same setting the rest of the app uses is applied to
    // every lossy target, and PNG stays bit-exact.
    const blob = await canvasToBlob(canvas, entry.mime as 'image/png' | 'image/jpeg' | 'image/webp', entry.value === 'png' ? 1 : lossy);
    releaseCanvas(canvas);
    const problem = encodeFailure(entry.mime, blob);
    if (problem) throw new ConvertFailure(problem);
    return { size: blob.size, original: item.size, blob, width: image.width, height: image.height };
  };

  return {
    items: [],
    target: 'webp',
    busy: false,
    progress: 0,

    // Encoded bytes belong to a format, not to a file: switching target stops the
    // batch and makes every result in the tray stale.
    setTarget: (target) => {
      runId++;
      set((state) => ({
        target,
        busy: false,
        progress: 0,
        items: state.items.map((item) => ({ ...item, state: 'queued' as ConvertState, note: '', out: undefined })),
      }));
    },

    add: (list) => {
      const incoming = Array.from(list);
      const accepted = incoming.filter((file) => isConvertible(file.name, file.type));
      const refused = incoming.filter((file) => !isConvertible(file.name, file.type)).map((file) => file.name);
      if (refused.length) toast.error(rejectedMessage(refused));
      if (!accepted.length) return;
      const room = CONVERT_MAX - get().items.length;
      if (room <= 0) {
        toast.error(`The tray holds ${CONVERT_MAX} images. Save or clear some first.`);
        return;
      }
      if (accepted.length > room) toast.error(`Only the first ${room} of ${accepted.length} images fit in the tray.`);
      set((state) => {
        const seen = new Set(state.items.map((item) => item.id));
        const fresh = accepted
          .filter((file) => !seen.has(`${file.name}-${file.size}`))
          .slice(0, Math.max(0, CONVERT_MAX - state.items.length))
          .map<ConvertItem>((file) => ({
            id: `${file.name}-${file.size}`,
            file,
            name: file.name,
            size: file.size,
            state: 'queued',
            note: '',
          }));
        return { items: [...state.items, ...fresh] };
      });
    },

    // Removing a file mid-batch must not strand the run: the loop's writes for a
    // gone id simply no-op, and the remaining files still finish.
    remove: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) })),

    clear: () => {
      runId++;
      set({ items: [], busy: false, progress: 0 });
    },

    convert: async () => {
      const { items, target } = get();
      const queue = items.filter((item) => item.state !== 'done');
      if (!queue.length || get().busy) return;
      const entry = CONVERT_TARGETS.find((item) => item.value === target) ?? CONVERT_TARGETS[1];
      const lossy = useSettings.getState().jpegQuality / 100;
      const run = ++runId;
      const taken = new Set(get().items.map((item) => item.out?.name).filter(Boolean) as string[]);
      set({ busy: true, progress: 0 });
      queue.forEach((item) => patch(item.id, { state: 'queued', note: '', out: undefined }));
      let stopped = false;
      for (let index = 0; index < queue.length; index++) {
        if (run !== runId) {
          stopped = true;
          break;
        }
        const item = queue[index];
        patch(item.id, { state: 'working' });
        try {
          const result = await encodeOne(item, entry, lossy);
          const name = uniqueName(taken, slugName(item.name, 'converted', entry.ext));
          taken.add(name);
          patch(item.id, { state: 'done', note: `${result.width}×${result.height}`, out: { ...result, name } });
        } catch (error) {
          const note = error instanceof ConvertFailure ? error.message : failureReason(error);
          patch(item.id, { state: 'failed', note, out: undefined });
        }
        set({ progress: Math.round(((index + 1) / queue.length) * 100) });
      }
      if (stopped) return;
      set({ busy: false, progress: 100 });
      const converted = get().items.filter((item) => item.state === 'done').length;
      const failed = get().items.filter((item) => item.state === 'failed').length;
      if (converted) toast.ok(`${converted} image${converted === 1 ? '' : 's'} converted`);
      // Each failure is named in the tray; this only says the batch was not clean.
      if (failed) toast.error(`${failed} file${failed === 1 ? '' : 's'} could not be converted.`);
    },

    save: async (id) => {
      const item = get().items.find((entry) => entry.id === id);
      const out = item?.out;
      if (!item || !out) return;
      const extension = out.name.split('.').pop() ?? 'png';
      try {
        const saved = await saveBlob(out.blob, out.name, [{ name: extension.toUpperCase(), extensions: [extension] }]);
        if (saved.canceled) return;
        patch(id, { out: { ...out, savedTo: saved.path ?? saved.name } });
        toast.ok(`Saved ${saved.name ?? out.name}`);
      } catch {
        patch(id, { note: 'The file could not be saved.' });
        toast.error('The file could not be saved.');
      }
    },

    saveAll: async () => {
      const pending = get().items.filter((item) => item.out && !item.out.savedTo);
      if (!pending.length) return;
      let written = 0;
      for (const item of pending) {
        await get().save(item.id);
        const saved = get().items.find((entry) => entry.id === item.id)?.out?.savedTo;
        if (saved) written++;
      }
      if (written) toast.ok(`${written} file${written === 1 ? '' : 's'} saved`);
    },
  };
});
