import { create } from 'zustand';
import { readJSON, removeKey, todayKey, writeJSON } from '../lib/storage';
import type { PlanTier } from './session';
import { TOOL_BY_ID, type ToolId } from '../lib/tools';

export type ProviderId = 'gemini' | 'nvidia' | 'openrouter' | 'deepseek' | 'glm' | 'qwen';

export interface ProviderCredentials {
  apiKey: string;
  model: string;
  baseUrl?: string;
  testedAt?: string;
  status?: 'ok' | 'error';
  statusMessage?: string;
}

export interface StockCredentialsState {
  clientId: string;
  accessToken: string;
  testedAt?: string;
  status?: 'ok' | 'error';
  statusMessage?: string;
}

export interface SettingsState {
  onboardingDone: boolean;
  defaultExportDir: 'ask' | 'downloads';
  jpegQuality: number;
  analyticsOptOut: boolean;
  providers: Record<ProviderId, ProviderCredentials>;
  stock: StockCredentialsState;
  setOnboardingDone: (done: boolean) => void;
  setPreference: <K extends 'defaultExportDir' | 'jpegQuality' | 'analyticsOptOut'>(
    key: K,
    value: SettingsState[K],
  ) => void;
  setProvider: (id: ProviderId, patch: Partial<ProviderCredentials>) => void;
  clearProvider: (id: ProviderId) => void;
  setStock: (patch: Partial<StockCredentialsState>) => void;
}

const EMPTY_PROVIDERS: Record<ProviderId, ProviderCredentials> = {
  gemini: { apiKey: '', model: 'gemini-3.8-flash' },
  nvidia: { apiKey: '', model: 'nvidia/nemotron-3-super-120b-a12b' },
  openrouter: { apiKey: '', model: 'nvidia/nemotron-3.5-super-vl:free' },
  deepseek: { apiKey: '', model: 'deepseek-v4-flash' },
  glm: { apiKey: '', model: 'glm-4.5-flash' },
  qwen: { apiKey: '', model: 'qwen3.6-flash' },
};

const saved = readJSON<Partial<SettingsState>>('settings', {});

export const useSettings = create<SettingsState>((set) => ({
  onboardingDone: Boolean(saved.onboardingDone),
  defaultExportDir: saved.defaultExportDir ?? 'ask',
  jpegQuality: saved.jpegQuality ?? 95,
  analyticsOptOut: saved.analyticsOptOut ?? true,
  providers: { ...EMPTY_PROVIDERS, ...(saved.providers ?? {}) },
  stock: { clientId: '', accessToken: '', ...(saved.stock ?? {}) },

  setOnboardingDone: (done) => {
    writeJSON('settings', { ...useSettings.getState(), onboardingDone: done });
    set({ onboardingDone: done });
  },
  setPreference: (key, value) => {
    set({ [key]: value } as Pick<SettingsState, typeof key>);
    const state = useSettings.getState();
    writeJSON('settings', {
      onboardingDone: state.onboardingDone,
      defaultExportDir: state.defaultExportDir,
      jpegQuality: state.jpegQuality,
      analyticsOptOut: state.analyticsOptOut,
      providers: state.providers,
      stock: state.stock,
    });
  },
  setProvider: (id, patch) => {
    const providers = { ...useSettings.getState().providers, [id]: { ...useSettings.getState().providers[id], ...patch } };
    set({ providers });
    const state = useSettings.getState();
    writeJSON('settings', {
      onboardingDone: state.onboardingDone,
      defaultExportDir: state.defaultExportDir,
      jpegQuality: state.jpegQuality,
      analyticsOptOut: state.analyticsOptOut,
      providers,
      stock: state.stock,
    });
  },
  clearProvider: (id) => {
    const providers = { ...useSettings.getState().providers, [id]: { ...EMPTY_PROVIDERS[id] } };
    set({ providers });
    writeJSON('settings', { ...useSettings.getState(), providers });
  },
  setStock: (patch) => {
    const stock = { ...useSettings.getState().stock, ...patch };
    set({ stock });
    const state = useSettings.getState();
    writeJSON('settings', {
      onboardingDone: state.onboardingDone,
      defaultExportDir: state.defaultExportDir,
      jpegQuality: state.jpegQuality,
      analyticsOptOut: state.analyticsOptOut,
      providers: state.providers,
      stock,
    });
  },
}));

/* ------------------------------------------------------------------- usage */

interface UsageRecord {
  date: string;
  counts: Partial<Record<ToolId, number>>;
}

interface UsageState {
  date: string;
  counts: Partial<Record<ToolId, number>>;
  consume: (tool: ToolId) => void;
  reset: () => void;
  used: (tool: ToolId) => number;
}

const storedUsage = readJSON<UsageRecord>('usage', { date: todayKey(), counts: {} });

export const useUsage = create<UsageState>((set, get) => ({
  date: storedUsage.date === todayKey() ? storedUsage.date : todayKey(),
  counts: storedUsage.date === todayKey() ? storedUsage.counts : {},
  consume: (tool) => {
    const today = todayKey();
    const base = get().date === today ? get().counts : {};
    const counts = { ...base, [tool]: (base[tool] ?? 0) + 1 };
    set({ date: today, counts });
    writeJSON('usage', { date: today, counts });
  },
  reset: () => {
    removeKey('usage');
    set({ date: todayKey(), counts: {} });
  },
  used: (tool) => (get().date === todayKey() ? get().counts[tool] ?? 0 : 0),
}));

export interface GateResult {
  allowed: boolean;
  reason?: string;
  limit?: number | null;
  remaining?: number | null;
}

export function checkGate(tool: ToolId, plan: PlanTier): GateResult {
  const meta = TOOL_BY_ID[tool];
  if (!meta) return { allowed: true };
  if (meta.proOnly && plan !== 'pro') {
    return { allowed: false, reason: 'Included with Pro.', limit: 0, remaining: 0 };
  }
  if (meta.freeDaily && plan !== 'pro') {
    const used = useUsage.getState().used(tool);
    const remaining = Math.max(0, meta.freeDaily - used);
    if (remaining <= 0) {
      return {
        allowed: false,
        reason: `Free plan limit reached (${meta.freeDaily}/day). Resets at midnight.`,
        limit: meta.freeDaily,
        remaining: 0,
      };
    }
    return { allowed: true, limit: meta.freeDaily, remaining };
  }
  return { allowed: true, limit: null, remaining: null };
}
