import { create } from 'zustand';
import { readJSON, removeKey, todayKey, writeJSON } from '../lib/storage';
import type { PlanTier } from './session';
import { TOOL_BY_ID, type ToolId } from '../lib/tools';
import { PROVIDER_BY_ID, type ProviderId } from '../lib/providers';
import type { AccelerationMode, MemoryMode } from '../engine/performance';

export type { ProviderId };

export interface ProviderCredentials {
  apiKey: string;
  model: string;
  baseUrl?: string;
  /** Optional note such as "$0.02 per 1M input tokens". */
  costNote?: string;
  testedAt?: string;
  status?: 'ok' | 'error';
  statusMessage?: string;
}

export interface CustomProvider {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  vision: boolean;
  costNote?: string;
}

export interface StockCredentialsState {
  apifyToken: string;
  testedAt?: string;
  status?: 'ok' | 'error';
  statusMessage?: string;
}

export interface SettingsState {
  onboardingDone: boolean;
  defaultExportDir: 'ask' | 'downloads';
  jpegQuality: number;
  analyticsOptOut: boolean;
  acceleration: AccelerationMode;
  memoryMode: MemoryMode;
  batchConcurrency: number;
  providers: Record<ProviderId, ProviderCredentials>;
  customProviders: CustomProvider[];
  stock: StockCredentialsState;
  setOnboardingDone: (done: boolean) => void;
  setPreference: <K extends 'defaultExportDir' | 'jpegQuality' | 'analyticsOptOut' | 'acceleration' | 'memoryMode' | 'batchConcurrency'>(
    key: K,
    value: SettingsState[K],
  ) => void;
  setProvider: (id: ProviderId, patch: Partial<ProviderCredentials>) => void;
  clearProvider: (id: ProviderId) => void;
  addCustomProvider: (provider: Omit<CustomProvider, 'id'>) => void;
  updateCustomProvider: (id: string, patch: Partial<Omit<CustomProvider, 'id'>>) => void;
  removeCustomProvider: (id: string) => void;
  setStock: (patch: Partial<StockCredentialsState>) => void;
}

const EMPTY_PROVIDERS: Record<ProviderId, ProviderCredentials> = {
  gemini: { apiKey: '', model: 'gemini-3.5-flash' },
  openai: { apiKey: '', model: 'gpt-6.2-astra' },
  anthropic: { apiKey: '', model: 'claude-sonnet-5-5' },
  nvidia: { apiKey: '', model: 'nvidia/nemotron-3.5-super-vl' },
  openrouter: { apiKey: '', model: 'nvidia/nemotron-3.5-super-vl:free' },
  huggingface: { apiKey: '', model: 'Qwen/Qwen3-235B-A22B-Instruct-2507' },
  github: { apiKey: '', model: 'openai/gpt-4.1-mini' },
  mistral: { apiKey: '', model: 'mistral-small-latest' },
  groq: { apiKey: '', model: 'openai/gpt-oss-120b' },
  cerebras: { apiKey: '', model: 'llama-3.3-70b' },
  together: { apiKey: '', model: 'meta-llama/Llama-Vision-Free' },
  cohere: { apiKey: '', model: 'command-a-03-2025' },
  ollama: { apiKey: '', model: 'qwen3:8b' },
  kimi: { apiKey: '', model: 'kimi-k2.5' },
  deepseek: { apiKey: '', model: 'deepseek-v4.1-flash' },
  glm: { apiKey: '', model: 'glm-5.3' },
  qwen: { apiKey: '', model: 'qwen3.8-plus' },
};

const saved = readJSON<Partial<SettingsState>>('settings', {});

/**
 * Saved settings can point at a model that the provider has since retired.
 * Normalising on boot prevents a dead ID from being tested or displayed as a
 * custom model forever.
 */
function normaliseProviders(input: Partial<Record<ProviderId, ProviderCredentials>> | undefined) {
  const providers = { ...EMPTY_PROVIDERS, ...(input ?? {}) };
  for (const id of Object.keys(providers) as ProviderId[]) {
    const provider = PROVIDER_BY_ID[id];
    if (!provider) continue;
    if (!provider.curated.some((model) => model.id === providers[id].model)) {
      const fallback = provider.curated[0]?.id ?? providers[id].model;
      if (fallback !== providers[id].model) providers[id] = { ...providers[id], model: fallback, status: undefined, statusMessage: undefined };
    }
    if ((providers[id].statusMessage?.length ?? 0) > 90) {
      providers[id] = { ...providers[id], status: undefined, statusMessage: undefined };
    }
  }
  return providers;
}

export const useSettings = create<SettingsState>((set) => ({
  onboardingDone: Boolean(saved.onboardingDone),
  defaultExportDir: saved.defaultExportDir ?? 'ask',
  jpegQuality: saved.jpegQuality ?? 95,
  analyticsOptOut: saved.analyticsOptOut ?? true,
  acceleration: saved.acceleration ?? 'auto',
  memoryMode: saved.memoryMode ?? 'balanced',
  batchConcurrency: Math.max(1, Math.min(3, saved.batchConcurrency ?? 1)),
  providers: normaliseProviders(saved.providers),
  customProviders: saved.customProviders ?? [],
  stock: { apifyToken: '', ...(saved.stock ?? {}) },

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
      acceleration: state.acceleration,
      memoryMode: state.memoryMode,
      batchConcurrency: state.batchConcurrency,
      providers: state.providers,
      customProviders: state.customProviders,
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
      acceleration: state.acceleration,
      memoryMode: state.memoryMode,
      batchConcurrency: state.batchConcurrency,
      providers,
      customProviders: state.customProviders,
      stock: state.stock,
    });
  },
  clearProvider: (id) => {
    const providers = { ...useSettings.getState().providers, [id]: { ...EMPTY_PROVIDERS[id] } };
    set({ providers });
    writeJSON('settings', { ...useSettings.getState(), providers });
  },
  addCustomProvider: (provider) => {
    const customProviders = [
      ...useSettings.getState().customProviders,
      { ...provider, id: `c${Date.now().toString(36)}` },
    ];
    set({ customProviders });
    writeJSON('settings', { ...useSettings.getState(), customProviders });
  },
  updateCustomProvider: (id, patch) => {
    const customProviders = useSettings.getState().customProviders.map((entry) =>
      entry.id === id ? { ...entry, ...patch } : entry,
    );
    set({ customProviders });
    writeJSON('settings', { ...useSettings.getState(), customProviders });
  },
  removeCustomProvider: (id) => {
    const customProviders = useSettings.getState().customProviders.filter((entry) => entry.id !== id);
    set({ customProviders });
    writeJSON('settings', { ...useSettings.getState(), customProviders });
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
      acceleration: state.acceleration,
      memoryMode: state.memoryMode,
      batchConcurrency: state.batchConcurrency,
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
