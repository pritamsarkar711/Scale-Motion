/**
 * Model vault: installs, tracks and loads model weights.
 *
 * Desktop: files stream through the main process into
 *   <userData>/models/<id>/   (or an engine's models folder)
 * Browser:  a compact blob store in IndexedDB keeps the preview usable.
 */
import { create } from 'zustand';
import { desktop, isDesktop } from '../lib/platform';
import { MODELS, MODEL_BY_ID, type ModelSpec } from '../data/models';
import { readJSON, writeJSON } from '../lib/storage';
import { toast } from '../state/ui';

export interface InstallProgress {
  status: 'idle' | 'queued' | 'downloading' | 'verifying' | 'installed' | 'error' | 'cancelled';
  percent: number;
  received: number;
  total: number;
  error?: string;
  speed?: number;
}

interface VaultState {
  installed: Record<string, { at: string; files: string[] }>;
  progress: Record<string, InstallProgress>;
  engineInstalled: string[];
  setProgress: (id: string, patch: Partial<InstallProgress>) => void;
  markInstalled: (id: string, files: string[]) => void;
  unmarkInstalled: (id: string) => void;
  setEngines: (ids: string[]) => void;
}

const storedInstalled = readJSON<Record<string, { at: string; files: string[] }>>('models-installed', {});

export const useVault = create<VaultState>((set) => ({
  installed: storedInstalled,
  progress: {},
  engineInstalled: [],
  setProgress: (id, patch) =>
    set((s) => ({ progress: { ...s.progress, [id]: { ...(s.progress[id] ?? { status: 'queued', percent: 0, received: 0, total: 0 }), ...patch } } })),
  markInstalled: (id, files) =>
    set((s) => {
      const next = { ...s.installed, [id]: { at: new Date().toISOString(), files } };
      writeJSON('models-installed', next);
      return { installed: next };
    }),
  unmarkInstalled: (id) =>
    set((s) => {
      const next = { ...s.installed };
      delete next[id];
      writeJSON('models-installed', next);
      return { installed: next };
    }),
  setEngines: (ids) => set({ engineInstalled: ids }),
}));

/* ------------------------------------------------------------------- idb */

const IDB_NAME = 'scale-motion-models';
const IDB_STORE = 'weights';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB unavailable'));
  });
}

async function idbPut(key: string, bytes: Uint8Array): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(bytes, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Unable to store model'));
  });
}

async function idbGet(key: string): Promise<Uint8Array | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as Uint8Array) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbDelete(key: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* ignore */
  }
}

/* ---------------------------------------------------------------- helpers */

function modelKey(id: string, file: string): string {
  return `${id}::${file}`;
}

export function isModelReady(model: ModelSpec): boolean {
  if (model.runtime === 'classical') return true;
  if (model.runtime === 'ncnn') {
    if (!isDesktop || !desktop) return false;
    const state = useVault.getState();
    if (!model.engineId || !state.engineInstalled.includes(model.engineId)) return false;
    if (model.bundled) return true;
    return Boolean(state.installed[model.id]);
  }
  return Boolean(useVault.getState().installed[model.id]);
}

/**
 * Reactive form of isModelReady, for components that gate a control on it.
 * Calling the plain helper from a page render subscribes to nothing, so after a
 * download finished the page kept its old render and the run button stayed
 * disabled until the user navigated away and back.
 */
export function useModelReady(model: ModelSpec): boolean {
  useVault((state) => state.installed);
  useVault((state) => state.engineInstalled);
  return isModelReady(model);
}

export function isEngineReady(engineId: string): boolean {
  return useVault.getState().engineInstalled.includes(engineId);
}

export async function refreshEngines(): Promise<void> {
  if (!desktop) return;
  try {
    const list = await desktop.engines.list();
    useVault.getState().setEngines(list.map((e) => e.id));
  } catch {
    useVault.getState().setEngines([]);
  }
}

/**
 * Weights that are on disk with a manifest are installed, whatever local storage
 * remembers. Losing that entry - a cleared cache, a session killed mid-download -
 * used to leave a finished tool disabled and make the user sit through a second
 * download just to prove the file was already there.
 */
export async function reconcileInstalled(): Promise<void> {
  if (!desktop) return;
  try {
    const onDisk = await desktop.models.list();
    for (const entry of onDisk) {
      const state = useVault.getState();
      if (!MODEL_BY_ID[entry.id] || state.installed[entry.id]) continue;
      state.markInstalled(entry.id, [entry.fileName]);
    }
  } catch {
    /* keep whatever local storage reported */
  }
}

/* ---------------------------------------------------------------- install */

export async function installModel(model: ModelSpec, options?: { onProgress?: (p: InstallProgress) => void }): Promise<{ ok: boolean; error?: string }> {
  const report = (patch: Partial<InstallProgress>) => {
    useVault.getState().setProgress(model.id, patch);
    options?.onProgress?.(useVault.getState().progress[model.id]);
  };

  if (model.runtime === 'classical') return { ok: true };

  if (model.runtime === 'ncnn') {
    if (!desktop) return { ok: false, error: 'Install a GPU engine pack first.' };
    if (!model.engineId) return { ok: false, error: 'Engine mapping missing.' };
    const engineId = model.engineId;
    if (!isEngineReady(engineId)) {
      report({ status: 'downloading', percent: 0, received: 0, total: 0 });
      const pack = await import('../data/models').then((m) => m.ENGINE_PACKS.find((e) => e.id === engineId));
      if (!pack) return { ok: false, error: 'Unknown engine pack.' };
      const platform = desktop.platform;
      const url = (pack.variants as Record<string, string>)[platform] ?? pack.url;
      const result = await desktop.engines.install({ engineId, url });
      if (!result.ok) {
        report({ status: 'error', error: result.error });
        return { ok: false, error: result.error };
      }
      await refreshEngines();
    }
    if (model.bundled) {
      useVault.getState().markInstalled(model.id, []);
      report({ status: 'installed', percent: 100 });
      return { ok: true };
    }
    if (!model.files?.length) return { ok: false, error: 'This model has no download source.' };
    report({ status: 'downloading', percent: 4 });
    const result = await desktop.engines.installModel({
      engineId,
      modelName: model.engineModel ?? model.id,
      files: model.files.map((f) => ({ url: f.url, fileName: f.fileName, size: f.sizeMB ? Math.round(f.sizeMB * 1024 * 1024) : undefined })),
    });
    if (!result.ok) {
      report({ status: 'error', error: result.error });
      return { ok: false, error: result.error };
    }
    useVault.getState().markInstalled(model.id, model.files.map((f) => f.fileName));
    report({ status: 'installed', percent: 100 });
    return { ok: true };
  }

  // ONNX weights
  if (!model.files?.length) return { ok: false, error: 'This model has no download source.' };
  if (desktop) {
    const file = model.files[0];
    report({ status: 'downloading', percent: 0, received: 0, total: model.sizeMB * 1024 * 1024 });
    const stop = desktop.models.onProgress((event) => {
      if (event.id !== model.id) return;
      report({
        status: event.status === 'complete' ? 'installed' : event.status === 'error' ? 'error' : 'downloading',
        percent: event.percent ?? 0,
        received: event.received,
        total: event.total,
        error: event.error,
      });
    });
    try {
      const result = await desktop.models.download({
        id: model.id,
        url: file.url,
        fileName: file.fileName,
        size: file.sizeMB ? Math.round(file.sizeMB * 1024 * 1024) : undefined,
      });
      if (!result.ok) {
        report({ status: 'error', error: result.error });
        return { ok: false, error: result.error };
      }
      useVault.getState().markInstalled(model.id, [file.fileName]);
      report({ status: 'installed', percent: 100 });
      return { ok: true };
    } finally {
      stop();
    }
  }

  // Browser path
  const file = model.files[0];
  try {
    report({ status: 'downloading', percent: 0, received: 0, total: model.sizeMB * 1024 * 1024 });
    const response = await fetch(file.url, { mode: 'cors' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const total = Number(response.headers.get('content-length') || 0);
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Streaming is unavailable');
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      report({ status: 'downloading', percent: total ? Math.round((received / total) * 100) : 0, received, total });
    }
    const bytes = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    await idbPut(modelKey(model.id, file.fileName), bytes);
    useVault.getState().markInstalled(model.id, [file.fileName]);
    report({ status: 'installed', percent: 100 });
    return { ok: true };
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    const message = /Failed to fetch|NetworkError|Load failed/i.test(raw)
      ? 'The model host could not be reached. Check your connection, or use the Plain Backdrop Cut-out instead.'
      : raw;
    report({ status: 'error', error: message });
    return { ok: false, error: `${message}.` };
  }
}

export async function removeModel(model: ModelSpec): Promise<void> {
  if (desktop) {
    if (model.runtime === 'ncnn' && model.engineId) {
      await desktop.engines.remove(model.engineId);
      await refreshEngines();
    } else {
      await desktop.models.remove(model.id);
    }
  } else if (model.files?.length) {
    await idbDelete(modelKey(model.id, model.files[0].fileName));
  }
  useVault.getState().unmarkInstalled(model.id);
  useVault.getState().setProgress(model.id, { status: 'idle', percent: 0, received: 0, total: 0 });
}

/** Loads the primary weight file for an installed model. */
export async function loadWeights(model: ModelSpec): Promise<Uint8Array> {
  const file = model.files?.[0];
  if (!file) throw new Error('This model has no weight file.');
  if (desktop) {
    const result = await desktop.models.read({ id: model.id, fileName: file.fileName });
    return result.bytes;
  }
  const cached = await idbGet(modelKey(model.id, file.fileName));
  if (!cached) throw new Error('Model is not installed on this device.');
  return cached;
}

export function modelStatusLabel(model: ModelSpec): string {
  if (model.runtime === 'classical') return 'Built in';
  const progress = useVault.getState().progress[model.id];
  if (progress?.status === 'downloading') return `${progress.percent || 0}%`;
  if (isModelReady(model)) return 'Installed';
  return 'Not installed';
}

/** Installed weight count, used by the dashboard. */
export function installedCount(): number {
  const state = useVault.getState();
  return MODELS.filter((m) => m.runtime === 'classical' || state.installed[m.id]).length;
}

export function findModel(id: string): ModelSpec | undefined {
  return MODEL_BY_ID[id];
}

export async function ensureModel(modelId: string): Promise<ModelSpec> {
  const model = MODEL_BY_ID[modelId];
  if (!model) throw new Error('Unknown model');
  if (!isModelReady(model)) {
    const result = await installModel(model);
    if (!result.ok) {
      toast.error(result.error || 'Model install failed');
      throw new Error(result.error || 'Model install failed');
    }
  }
  return model;
}
