/**
 * Server-owned Scalemo Pro catalogue.
 *
 * The browser only ever sees public labels and upstream IDs. Provider keys live
 * in the server-only api_key column and are read by the scalmo-ai edge function.
 */

import { supabase } from './supabase';

export interface FullModel {
  id: string;
  name: string;
  provider: 'openrouter' | 'deepseek' | 'openai' | 'minimax';
  upstream: string;
  vision: boolean;
  enabled: boolean;
  sort: number;
  key_set?: boolean;
  key_hint?: string | null;
}

export const FULL_MODEL_PROVIDERS: Array<{ value: FullModel['provider']; label: string }> = [
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'minimax', label: 'MiniMax' },
];

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('Scalemo Pro needs a cloud project.');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/**
 * The public catalogue ships with the app so the model picker still explains
 * what Scalemo Pro runs when the licence desk is unreachable. The server list
 * always wins when it is available.
 */
export const FALLBACK_MODELS: FullModel[] = [
  { id: 'scalmo-pro', name: 'Scalmo Pro', provider: 'openrouter', upstream: 'mistralai/mistral-large-4-0', vision: true, enabled: true, sort: 1 },
  { id: 'scalmo-pro-lite', name: 'Scalmo Pro Lite', provider: 'openrouter', upstream: 'z-ai/glm-5.3', vision: false, enabled: true, sort: 2 },
  { id: 'scalmo-flash', name: 'Scalmo Flash', provider: 'openrouter', upstream: 'deepseek/deepseek-v4.1-flash', vision: false, enabled: true, sort: 3 },
  { id: 'scalmo-lite', name: 'Scalmo Lite', provider: 'openrouter', upstream: 'mistralai/mistral-small-2603', vision: false, enabled: true, sort: 4 },
  { id: 'scalmo-nano', name: 'Scalmo Nano', provider: 'openrouter', upstream: 'google/gemini-3.5-flash-lite', vision: true, enabled: true, sort: 5 },
];

export async function listFullModels(includeDisabled = false): Promise<FullModel[]> {
  if (!supabase) return includeDisabled ? [] : FALLBACK_MODELS;
  if (includeDisabled) {
    const data = await rpc<{ models?: FullModel[] }>('scalmo_admin_list_models');
    return data.models ?? [];
  }
  try {
    const data = await rpc<FullModel[]>('scalmo_ai_models_public');
    return Array.isArray(data) && data.length ? data : FALLBACK_MODELS;
  } catch {
    return FALLBACK_MODELS;
  }
}

export interface FullModelReply {
  text: string;
  model?: string;
}

export async function completeFullModel(input: {
  modelId: string;
  system: string;
  user: string;
  image?: { base64: string; mime: string };
  maxTokens?: number;
  temperature?: number;
}): Promise<FullModelReply> {
  if (!supabase) throw new Error('Scalemo Pro needs a signed in account.');
  const { data, error } = await supabase.functions.invoke('scalmo-ai', { body: input });
  if (error) {
    const context = (error as { context?: { error?: string; status?: number } }).context;
    const message = context?.error || error.message || 'The Scalemo Pro did not answer.';
    if (/no (provider )?(api )?key|not configured|missing key/i.test(message)) {
      throw new Error('This Scalemo model needs a provider key. Add one in Admin → Scalemo models.');
    }
    throw new Error(message);
  }
  const reply = data as { text?: string; model?: string; error?: string } | null;
  if (!reply || reply.error || !reply.text) {
    throw new Error(reply?.error || 'The Scalemo Pro did not answer.');
  }
  return { text: reply.text, model: reply.model };
}

export async function saveFullModel(model: FullModel, apiKey = ''): Promise<void> {
  const payload: Record<string, unknown> = {
    id: model.id,
    name: model.name,
    provider: model.provider,
    upstream: model.upstream,
    vision: model.vision,
    enabled: model.enabled,
    sort: model.sort,
  };
  // An empty field means "keep the stored key"; the server only overwrites a
  // key when a new one is actually supplied.
  if (apiKey.trim()) payload.api_key = apiKey.trim();
  await rpc('scalmo_admin_save_model', { p_model: payload });
}

export async function deleteFullModel(id: string): Promise<void> {
  await rpc('scalmo_admin_delete_model', { p_id: id });
}

/** The vendor mark shown beside a Scalemo model, derived from its upstream id. */
export function modelBrand(upstream: string, provider = ''): string {
  const value = `${upstream} ${provider}`.toLowerCase();
  if (value.includes('mistral')) return 'mistralai';
  if (value.includes('z-ai') || value.includes('zhipu') || value.includes('glm')) return 'zhipu';
  if (value.includes('deepseek')) return 'deepseek';
  if (value.includes('google') || value.includes('gemini')) return 'googlegemini';
  if (value.includes('meta') || value.includes('llama')) return 'meta';
  if (value.includes('minimax')) return 'minimax';
  if (value.includes('qwen')) return 'qwen';
  if (value.includes('openai')) return 'openai';
  if (value.includes('anthropic') || value.includes('claude')) return 'anthropic';
  return 'openrouter';
}

export function upstreamLabel(upstream: string): string {
  const known: Record<string, string> = {
    'mistralai/mistral-large-4-0': 'Mistral Ember',
    'z-ai/glm-5.3': 'GLM 5.3',
    'deepseek/deepseek-v4.1-flash': 'DeepSeek V4.1 Flash',
    'mistralai/mistral-small-2603': 'Mistral Small 4',
    'google/gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
  };
  if (known[upstream]) return known[upstream];
  const tail = upstream.split('/').pop() || upstream;
  return tail.replace(/[-_]/g, ' ').replace(/\b\w/g, (character) => character.toUpperCase());
}
