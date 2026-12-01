import { create } from 'zustand';
import { readJSON, removeKey, writeJSON } from '../lib/storage';
import { formatBytes, saveBlob } from '../lib/platform';
import { saveBlobToFolder } from '../lib/outputFolder';
import { currentOutputFolder } from './outputFolder';
import { toast } from './ui';
import type { ToolId } from '../lib/tools';
import { makeCanvas } from '../engine/image';

export type RenderFormat = 'png' | 'jpg' | 'mp4' | 'eps' | 'svg' | 'zip';

export interface RenderHistoryEntry {
  id: string;
  format: RenderFormat;
  name: string;
  size: number;
  width?: number;
  height?: number;
  thumbnail?: string;
  tool: ToolId;
  createdAt: number;
  savedTo?: string;
  count?: number;
}

interface RenderHistoryState {
  items: RenderHistoryEntry[];
  add: (entry: Omit<RenderHistoryEntry, 'id' | 'createdAt'>, blob?: Blob) => string;
  markSaved: (id: string, path: string) => void;
  clear: () => void;
}

const STORAGE_KEY = 'render-history';
const MAX_ITEMS = 24;
const MAX_BLOBS = 12;
const MAX_BLOB_BYTES = 384 * 1024 * 1024;

const blobs = new Map<string, Blob>();
const blobOrder: string[] = [];
let blobBytes = 0;

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `render-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

function remember(id: string, blob?: Blob): void {
  if (!blob) return;
  blobs.set(id, blob);
  blobOrder.push(id);
  blobBytes += blob.size;
  while (blobOrder.length > MAX_BLOBS || blobBytes > MAX_BLOB_BYTES) {
    const dropped = blobOrder.shift();
    if (!dropped) break;
    const value = blobs.get(dropped);
    if (value) blobBytes -= value.size;
    blobs.delete(dropped);
  }
}

const saved = readJSON<RenderHistoryEntry[]>(STORAGE_KEY, []);
const initial = Array.isArray(saved)
  ? saved.filter((entry) => entry && typeof entry.id === 'string' && typeof entry.name === 'string').slice(0, MAX_ITEMS)
  : [];

export const useRenderHistory = create<RenderHistoryState>((set) => ({
  items: initial,

  add: (entry, blob) => {
    const item: RenderHistoryEntry = { ...entry, id: newId(), createdAt: Date.now() };
    remember(item.id, blob);
    set((state) => {
      const items = [item, ...state.items].slice(0, MAX_ITEMS);
      writeJSON(STORAGE_KEY, items);
      return { items };
    });
    return item.id;
  },

  markSaved: (id, path) => set((state) => {
    const items = state.items.map((entry) => (entry.id === id ? { ...entry, savedTo: path } : entry));
    writeJSON(STORAGE_KEY, items);
    return { items };
  }),

  clear: () => {
    removeKey(STORAGE_KEY);
    blobs.clear();
    blobOrder.length = 0;
    blobBytes = 0;
    set({ items: [] });
  },
}));

export function renderBlob(id: string): Blob | undefined {
  return blobs.get(id);
}

export function describeRender(entry: RenderHistoryEntry): string {
  const size = formatBytes(entry.size);
  if (entry.format === 'mp4') return `MP4 · ${size}`;
  if (entry.format === 'zip') return `ZIP · ${entry.count ? `${entry.count} files · ` : ''}${size}`;
  const format = entry.format.toUpperCase();
  return entry.width && entry.height ? `${format} · ${entry.width}×${entry.height} · ${size}` : `${format} · ${size}`;
}

export function thumbnailFromCanvas(canvas: HTMLCanvasElement, maxEdge = 160): string {
  const ratio = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
  const thumb = makeCanvas(Math.max(1, Math.round(canvas.width * ratio)), Math.max(1, Math.round(canvas.height * ratio)));
  const context = thumb.getContext('2d');
  if (!context) return '';
  context.fillStyle = '#f4f3ee';
  context.fillRect(0, 0, thumb.width, thumb.height);
  context.drawImage(canvas, 0, 0, thumb.width, thumb.height);
  return thumb.toDataURL('image/jpeg', 0.74);
}

export function svgThumbnail(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export async function saveRender(entry: RenderHistoryEntry): Promise<boolean> {
  const blob = blobs.get(entry.id);
  if (!blob) {
    toast.error('This render is no longer in memory. Render it again to save it.');
    return false;
  }
  try {
    const folder = currentOutputFolder();
    if (folder) {
      const saved = await saveBlobToFolder(folder, blob, entry.name);
      useRenderHistory.getState().markSaved(entry.id, saved.path ?? saved.name);
      toast.ok(`Saved to ${folder.name}`);
      return true;
    }
    const saved = await saveBlob(blob, entry.name, [{ name: entry.format.toUpperCase(), extensions: [entry.format] }]);
    if (!saved.canceled) toast.ok(`Saved ${saved.name ?? entry.name}`);
    return !saved.canceled;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
    return false;
  }
}

export type { ToolId };

/** Writes a finished render into the chosen folder, when one is set. */
export async function autoSaveRender(blob: Blob, name: string): Promise<string | undefined> {
  const folder = currentOutputFolder();
  if (!folder) return undefined;
  try {
    const saved = await saveBlobToFolder(folder, blob, name);
    return saved.path ?? saved.name;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'The file could not be saved to the selected folder.');
    return undefined;
  }
}

/** Saves a blob into the chosen folder, or falls back to the normal save dialog. */
export async function saveRenderBlob(blob: Blob, name: string, format: RenderFormat): Promise<boolean> {
  try {
    const folder = currentOutputFolder();
    if (folder) {
      await saveBlobToFolder(folder, blob, name);
      toast.ok(`Saved to ${folder.name}`);
      return true;
    }
    const saved = await saveBlob(blob, name, [{ name: format.toUpperCase(), extensions: [format] }]);
    if (!saved.canceled) toast.ok(`Saved ${saved.name ?? name}`);
    return !saved.canceled;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : 'The file could not be saved.');
    return false;
  }
}
