import { create } from 'zustand';
import {
  chooseOutputFolder,
  clearOutputFolder,
  loadOutputFolder,
  outputFoldersSupported,
  watchOutputFolder,
  type OutputFolder,
} from '../lib/outputFolder';

interface OutputFolderState {
  folder: OutputFolder | null;
  loading: boolean;
  supported: boolean;
  error: string | null;
  init: () => Promise<void>;
  refresh: () => Promise<void>;
  choose: () => Promise<OutputFolder | null>;
  clear: () => Promise<void>;
}

let loaded: Promise<void> | null = null;

export const useOutputFolder = create<OutputFolderState>((set) => ({
  folder: null,
  loading: true,
  supported: outputFoldersSupported(),
  error: null,

  init: async () => {
    if (loaded) return loaded;
    loaded = (async () => {
      try {
        const folder = await loadOutputFolder();
        // Never let a late load replace a folder the user just picked.
        set((state) => ({ folder: state.folder ?? folder, loading: false }));
      } catch (error) {
        set({ loading: false, error: error instanceof Error ? error.message : 'Could not load the output folder.' });
      }
    })();
    return loaded;
  },

  refresh: async () => {
    try {
      const folder = await loadOutputFolder();
      set({ folder, loading: false });
    } catch {
      /* Keep the current folder if a refresh fails. */
    }
  },

  choose: async () => {
    set({ error: null });
    try {
      const folder = await chooseOutputFolder();
      if (folder) set({ folder });
      return folder;
    } catch (error) {
      set({ error: error instanceof Error ? error.message : 'Could not open the folder picker.' });
      return null;
    }
  },

  clear: async () => {
    await clearOutputFolder();
    set({ folder: null, error: null });
  },
}));

export function currentOutputFolder(): OutputFolder | null {
  return useOutputFolder.getState().folder;
}

export type { OutputFolder };

watchOutputFolder(() => {
  void useOutputFolder.getState().refresh();
});
if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => {
    void useOutputFolder.getState().refresh();
  });
}
