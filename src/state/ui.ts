import { create } from 'zustand';

export type ToastTone = 'default' | 'ok' | 'error';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  action?: { label: string; onClick: () => void };
}

interface UiState {
  toasts: ToastItem[];
  sidebarOpen: boolean;
  push: (message: string, tone?: ToastTone, action?: ToastItem['action']) => void;
  dismiss: (id: number) => void;
  setSidebar: (open: boolean) => void;
}

let counter = 0;

export const useUi = create<UiState>((set) => ({
  toasts: [],
  sidebarOpen: false,
  push: (message, tone = 'default', action) => {
    const id = ++counter;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, tone, action }] }));
    window.setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, action ? 9000 : 4800);
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setSidebar: (open) => set({ sidebarOpen: open }),
}));

export const toast = {
  info: (m: string) => useUi.getState().push(m),
  ok: (m: string) => useUi.getState().push(m, 'ok'),
  error: (m: string) => useUi.getState().push(m, 'error'),
  action: (m: string, label: string, onClick: () => void) =>
    useUi.getState().push(m, 'default', { label, onClick }),
};
