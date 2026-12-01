/**
 * Destination folder for finished raster files.
 *
 * Browsers use the File System Access API and remember the directory handle in
 * IndexedDB. The desktop shell uses a native folder dialog and writes through
 * IPC. When neither is available the normal save dialog/download is used.
 */
import { desktop, isDesktop } from './platform';

const DB_NAME = 'scalmo-output-folders';
const STORE = 'folders';
const HANDLE_KEY = 'image-upscale';
const DESKTOP_KEY = 'scalmo:output-folder:desktop';

interface DirectoryHandle extends FileSystemDirectoryHandle {
  queryPermission?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

declare global {
  interface Window {
    showDirectoryPicker?: (options?: {
      mode?: 'read' | 'readwrite';
      startIn?: FileSystemHandle | string;
    }) => Promise<FileSystemDirectoryHandle>;
  }
}

export type OutputFolder =
  | { kind: 'browser'; name: string; handle: FileSystemDirectoryHandle }
  | { kind: 'desktop'; name: string; path: string };

export interface SavedFile {
  name: string;
  path?: string;
}

export function outputFoldersSupported(): boolean {
  return isDesktop || (typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function');
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Folder memory is unavailable.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Folder memory is unavailable.'));
  });
}

async function readHandle(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openDb();
    return await new Promise<FileSystemDirectoryHandle | null>((resolve) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(HANDLE_KEY);
      request.onsuccess = () => resolve((request.result as FileSystemDirectoryHandle | undefined) ?? null);
      request.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function writeHandle(handle: FileSystemDirectoryHandle | null): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const store = db.transaction(STORE, 'readwrite').objectStore(STORE);
      if (handle) store.put(handle, HANDLE_KEY);
      else store.delete(HANDLE_KEY);
      store.transaction.oncomplete = () => resolve();
      store.transaction.onerror = () => resolve();
    });
  } catch {
    /* Persistence is optional: the handle still works this session. */
  }
}

function desktopFolder(): OutputFolder | null {
  try {
    const raw = localStorage.getItem(DESKTOP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { path?: string; name?: string };
    if (!parsed.path) return null;
    return { kind: 'desktop', path: parsed.path, name: parsed.name || parsed.path.split(/[\\/]/).pop() || 'Output' };
  } catch {
    return null;
  }
}

export async function loadOutputFolder(): Promise<OutputFolder | null> {
  if (desktop) return desktopFolder();
  if (!outputFoldersSupported()) return null;
  const handle = await readHandle();
  return handle ? { kind: 'browser', name: handle.name, handle } : null;
}

export async function chooseOutputFolder(): Promise<OutputFolder | null> {
  if (desktop) {
    const result = await desktop.chooseFolder();
    if (result.canceled || !result.path) return null;
    const folder: OutputFolder = {
      kind: 'desktop',
      path: result.path,
      name: result.name || result.path.split(/[\\/]/).pop() || 'Output',
    };
    try {
      localStorage.setItem(DESKTOP_KEY, JSON.stringify({ path: folder.path, name: folder.name }));
    } catch {
      /* The folder still applies for this session. */
    }
    return folder;
  }

  if (!window.showDirectoryPicker) {
    throw new Error('Folder selection is not available in this browser.');
  }
  const handle = await window.showDirectoryPicker({ mode: 'readwrite', startIn: 'pictures' });
  await writeHandle(handle);
  return { kind: 'browser', name: handle.name, handle };
}

export async function clearOutputFolder(): Promise<void> {
  try {
    localStorage.removeItem(DESKTOP_KEY);
  } catch {
    /* ignore */
  }
  await writeHandle(null);
}

async function ensurePermission(handle: DirectoryHandle): Promise<boolean> {
  if (!handle.queryPermission) return true;
  if ((await handle.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
  if (!handle.requestPermission) return false;
  return (await handle.requestPermission({ mode: 'readwrite' })) === 'granted';
}

async function uniqueName(handle: FileSystemDirectoryHandle, name: string): Promise<string> {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let index = 0; index < 1000; index++) {
    const candidate = index === 0 ? name : `${base} (${index})${ext}`;
    const exists = await handle.getFileHandle(candidate).then(() => true).catch(() => false);
    if (!exists) return candidate;
  }
  return `${base}-${Date.now()}${ext}`;
}

export async function saveBlobToFolder(
  folder: OutputFolder,
  blob: Blob,
  name: string,
): Promise<SavedFile> {
  if (folder.kind === 'desktop') {
    if (!desktop) throw new Error('The desktop file bridge is unavailable.');
    const result = await desktop.saveFileToFolder({
      folder: folder.path,
      name,
      bytes: new Uint8Array(await blob.arrayBuffer()),
    });
    if (!result.ok) throw new Error(result.error || 'Could not write to the selected folder.');
    return { name: result.name ?? name, path: result.path };
  }

  if (!(await ensurePermission(folder.handle as DirectoryHandle))) {
    throw new Error('Folder access expired. Choose the folder again.');
  }
  const finalName = await uniqueName(folder.handle, name);
  const file = await folder.handle.getFileHandle(finalName, { create: true });
  const writable = await file.createWritable();
  await writable.write(blob);
  await writable.close();
  return { name: finalName, path: `${folder.name}/${finalName}` };
}
