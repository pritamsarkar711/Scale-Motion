import { create } from 'zustand';
import { readJSON, removeKey, writeJSON } from '../lib/storage';

export type UpscaleHistoryKind = 'image' | 'video';

export interface UpscaleHistoryEntry {
  id: string;
  kind: UpscaleHistoryKind;
  name: string;
  sourceName: string;
  modelId: string;
  modelName: string;
  size: number;
  thumbnail?: string;
  savedTo?: string;
  createdAt: number;
}

type HistoryInput = Omit<UpscaleHistoryEntry, 'id' | 'createdAt'>;

interface UpscaleHistoryState {
  items: UpscaleHistoryEntry[];
  add: (entry: HistoryInput) => string;
  update: (id: string, patch: Partial<Pick<UpscaleHistoryEntry, 'savedTo'>>) => void;
  clear: () => void;
}

const STORAGE_KEY = 'upscale-history';
const MAX_ITEMS = 30;

function newId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `history-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

const saved = readJSON<UpscaleHistoryEntry[]>(STORAGE_KEY, []);
const initial = Array.isArray(saved)
  ? saved.filter((entry) => entry && typeof entry.id === 'string' && typeof entry.name === 'string').slice(0, MAX_ITEMS)
  : [];

export const useUpscaleHistory = create<UpscaleHistoryState>((set) => ({
  items: initial,

  add: (entry) => {
    const item: UpscaleHistoryEntry = { ...entry, id: newId(), createdAt: Date.now() };
    set((state) => {
      const items = [item, ...state.items].slice(0, MAX_ITEMS);
      writeJSON(STORAGE_KEY, items);
      return { items };
    });
    return item.id;
  },

  update: (id, patch) => set((state) => {
    const items = state.items.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry));
    writeJSON(STORAGE_KEY, items);
    return { items };
  }),

  clear: () => {
    removeKey(STORAGE_KEY);
    set({ items: [] });
  },
}));
