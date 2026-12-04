/**
 * Model vault: installs, tracks and loads model weights.
 *
 * Desktop: files stream through the main process into
 *   <userData>/models/<id>/   (or an engine's models folder)
 * Browser:  a compact blob store in IndexedDB keeps the preview usable.
 */
import { create } from 'zustand';
import { desktop, formatBytes, freeDiskBytes, isDesktop } from '../lib/platform';
import { MODEL_BY_ID, type ModelSpec } from '../data/models';
import { releaseSession } from './onnx';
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

/** What the model folder on this machine actually holds. */
export interface ModelRecord {
  fileName: string;
  bytes: number;
  sha256: string | null;
}

interface VaultState {
  installed: Record<string, { at: string; files: string[] }>;
  records: Record<string, ModelRecord>;
  progress: Record<string, InstallProgress>;
  engineInstalled: string[];
  setProgress: (id: string, patch: Partial<InstallProgress>) => void;
  markInstalled: (id: string, files: string[]) => void;
  unmarkInstalled: (id: string) => void;
  setRecords: (records: Record<string, ModelRecord>) => void;
  setEngines: (ids: string[]) => void;
}

const storedInstalled = readJSON<Record<string, { at: string; files: string[] }>>('models-installed', {});

export const useVault = create<VaultState>((set) => ({
  installed: storedInstalled,
  records: {},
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
      const records = { ...s.records };
      delete records[id];
      writeJSON('models-installed', next);
      return { installed: next, records };
    }),
  setRecords: (records) => set({ records }),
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

/** Lowercase hex sha256, or `null` where the platform has no digest support. */
async function sha256Hex(bytes: Uint8Array): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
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
 *
 * The reverse is also handled: a folder deleted outside the app used to keep its
 * local entry, so the tool promised a model that failed at load time.
 */
export async function reconcileInstalled(): Promise<void> {
  if (!desktop) return;
  try {
    const onDisk = await desktop.models.list();
    const state = useVault.getState();
    const records: Record<string, ModelRecord> = {};
    for (const entry of onDisk) {
      if (!MODEL_BY_ID[entry.id]) continue;
      records[entry.id] = { fileName: entry.fileName, bytes: entry.installedBytes, sha256: entry.sha256 ?? null };
      if (!state.installed[entry.id]) state.markInstalled(entry.id, [entry.fileName]);
    }
    useVault.getState().setRecords(records);
    // Only onnx weights are pruned: ncnn models live inside an engine pack and
    // classical ones have nothing on disk at all.
    for (const id of Object.keys(useVault.getState().installed)) {
      const model = MODEL_BY_ID[id];
      if (!model || model.runtime !== 'onnx' || records[id]) continue;
      useVault.getState().unmarkInstalled(id);
    }
  } catch {
    /* keep whatever local storage reported */
  }
}

/** The measured file on disk, which the catalogue's rounded `sizeMB` is not. */
export function modelRecord(modelId: string): ModelRecord | null {
  return useVault.getState().records[modelId] ?? null;
}

/** Bytes this machine actually holds, counting only recognised model folders. */
export function useInstalledBytes(): number {
  const records = useVault((state) => state.records);
  return Object.values(records).reduce((total, record) => total + record.bytes, 0);
}

/* ---------------------------------------------------------------- install */

/**
 * Refuse a download the drive cannot hold before the first byte moves. A model
 * interrupted by a full disk leaves a partial weights file that loads as a
 * corrupt model, which is far worse to recover from than a declined install.
 * The margin covers the temporary file the main process writes alongside.
 */
async function spaceShortfall(model: ModelSpec): Promise<string | null> {
  if (!desktop) return null;
  const declared = Math.max(model.sizeMB || 0, (model.files ?? []).reduce((sum, f) => sum + (f.sizeMB || 0), 0));
  if (!declared) return null;
  const free = await freeDiskBytes();
  if (free === null) return null;
  const needed = declared * 1024 * 1024 * 1.15 + 96 * 1024 * 1024;
  if (free >= needed) return null;
  return `Not enough free space: needs about ${formatBytes(needed)}, ${formatBytes(free)} available.`;
}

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
    const ncnnShort = await spaceShortfall(model);
    if (ncnnShort) {
      report({ status: 'error', error: ncnnShort });
      return { ok: false, error: ncnnShort };
    }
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
    const short = await spaceShortfall(model);
    if (short) {
      report({ status: 'error', error: short });
      return { ok: false, error: short };
    }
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
        sha256: file.sha256,
      });
      if (!result.ok) {
        report({ status: 'error', error: result.error });
        return { ok: false, error: result.error };
      }
      useVault.getState().markInstalled(model.id, [file.fileName]);
      // Pull the measured size and the recorded digest straight off the manifest
      // so the manager shows what is on disk rather than the catalogue's guess.
      await reconcileInstalled();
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
    report({ status: 'verifying', percent: 98, received, total: total || received });
    const digest = await sha256Hex(bytes);
    if (file.sha256 && digest && digest !== file.sha256.toLowerCase()) {
      const message = 'The downloaded weights did not match their checksum.';
      report({ status: 'error', error: message });
      return { ok: false, error: `${message} Try the install again.` };
    }
    await idbPut(modelKey(model.id, file.fileName), bytes);
    useVault.getState().setRecords({
      ...useVault.getState().records,
      [model.id]: { fileName: file.fileName, bytes: received, sha256: digest },
    });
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
  // The session cache still holds the compiled graph. Releasing it matters twice:
  // the weights stop occupying memory, and a tool can no longer run a model that
  // has just been deleted from the disk.
  await releaseSession(model.id);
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
