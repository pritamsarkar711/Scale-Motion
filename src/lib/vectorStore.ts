/**
 * Local vector library.
 *
 * IndexedDB keeps full documents (path data, not bitmaps), so a 4K poster with
 * hundreds of paths fits comfortably. A generation is one artwork that can be
 * written out as SVG, EPS or AI, so the history is shared rather than split per
 * format. The `format` column records which export was selected at the time and
 * keeps entries written by the older per-format generators readable.
 */
import type { VectorDoc } from '../engine/vector';

export type VectorFormat = 'eps' | 'svg' | 'ai';

export interface VectorHistoryEntry {
  id: string;
  format: VectorFormat;
  prompt: string;
  createdAt: string;
  doc: VectorDoc;
}

export interface VectorFileEntry {
  id: string;
  name: string;
  updatedAt: string;
  doc: VectorDoc;
}

const DB_NAME = 'scalmo-vector-library';
const DB_VERSION = 1;
const HISTORY = 'history';
const FILES = 'files';
/** One shared library now, so the old 12-per-format budget becomes 24 total. */
const HISTORY_LIMIT = 24;
const FILE_LIMIT = 30;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Local storage is unavailable.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(HISTORY)) {
        const store = db.createObjectStore(HISTORY, { keyPath: 'id' });
        store.createIndex('format', 'format', { unique: false });
      }
      if (!db.objectStoreNames.contains(FILES)) {
        db.createObjectStore(FILES, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Local storage could not open.'));
  });
  return dbPromise;
}

function requestAsPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Storage request failed.'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Storage transaction failed.'));
    tx.onabort = () => reject(tx.error ?? new Error('Storage transaction was cancelled.'));
  });
}

function id(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function allHistory(): Promise<VectorHistoryEntry[]> {
  const db = await openDb();
  const tx = db.transaction(HISTORY, 'readonly');
  const rows = await requestAsPromise(tx.objectStore(HISTORY).getAll() as IDBRequest<VectorHistoryEntry[]>);
  await txDone(tx);
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listHistory(): Promise<VectorHistoryEntry[]> {
  return (await allHistory()).slice(0, HISTORY_LIMIT);
}

export async function addHistory(format: VectorFormat, prompt: string, doc: VectorDoc): Promise<VectorHistoryEntry> {
  const db = await openDb();
  const entry: VectorHistoryEntry = {
    id: id(`history-${format}`),
    format,
    prompt: prompt.slice(0, 600),
    createdAt: new Date().toISOString(),
    doc,
  };
  const tx = db.transaction(HISTORY, 'readwrite');
  tx.objectStore(HISTORY).put(entry);
  await txDone(tx);
  // Keep the newest entries; older generations are pruned quietly.
  const rows = await allHistory();
  const stale = rows.slice(HISTORY_LIMIT);
  if (stale.length) {
    const trim = db.transaction(HISTORY, 'readwrite');
    for (const row of stale) trim.objectStore(HISTORY).delete(row.id);
    await txDone(trim);
  }
  return entry;
}

export async function deleteHistory(entryId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(HISTORY, 'readwrite');
  tx.objectStore(HISTORY).delete(entryId);
  await txDone(tx);
}

export async function clearHistory(): Promise<void> {
  const rows = await allHistory();
  const db = await openDb();
  const tx = db.transaction(HISTORY, 'readwrite');
  for (const row of rows) tx.objectStore(HISTORY).delete(row.id);
  await txDone(tx);
}

async function allFiles(): Promise<VectorFileEntry[]> {
  const db = await openDb();
  const tx = db.transaction(FILES, 'readonly');
  const rows = await requestAsPromise(tx.objectStore(FILES).getAll() as IDBRequest<VectorFileEntry[]>);
  await txDone(tx);
  return rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listFiles(): Promise<VectorFileEntry[]> {
  return (await allFiles()).slice(0, FILE_LIMIT);
}

export async function saveFile(name: string, doc: VectorDoc): Promise<VectorFileEntry> {
  const db = await openDb();
  const entry: VectorFileEntry = {
    id: id('file'),
    name: name.trim().slice(0, 90) || doc.title || 'Untitled design',
    updatedAt: new Date().toISOString(),
    doc,
  };
  const tx = db.transaction(FILES, 'readwrite');
  tx.objectStore(FILES).put(entry);
  await txDone(tx);
  const rows = await allFiles();
  const stale = rows.slice(FILE_LIMIT);
  if (stale.length) {
    const trim = db.transaction(FILES, 'readwrite');
    for (const row of stale) trim.objectStore(FILES).delete(row.id);
    await txDone(trim);
  }
  return entry;
}

export async function deleteFile(fileId: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(FILES, 'readwrite');
  tx.objectStore(FILES).delete(fileId);
  await txDone(tx);
}
