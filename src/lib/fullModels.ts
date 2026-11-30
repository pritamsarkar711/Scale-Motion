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

export async function listFullModels(includeDisabled = false): Promise<FullModel[]> {
  if (!supabase) return [];
  if (includeDisabled) {
    const data = await rpc<{ models?: FullModel[] }>('scalmo_admin_list_models');
    return data.models ?? [];
  }
  const data = await rpc<FullModel[]>('scalmo_ai_models_public');
  return Array.isArray(data) ? data : [];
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
    const context = (error as { context?: { error?: string } }).context;
    throw new Error(context?.error || error.message || 'The Scalemo Pro did not answer.');
  }
  const reply = data as { text?: string; model?: string; error?: string } | null;
  if (!reply || reply.error || !reply.text) {
    throw new Error(reply?.error || 'The Scalemo Pro did not answer.');
  }
  return { text: reply.text, model: reply.model };
}

export async function saveFullModel(model: FullModel, apiKey = ''): Promise<void> {
  await rpc('scalmo_admin_save_model', {
    p_model: {
      id: model.id,
      name: model.name,
      provider: model.provider,
      upstream: model.upstream,
      vision: model.vision,
      enabled: model.enabled,
      sort: model.sort,
      api_key: apiKey.trim(),
    },
  });
}

export async function deleteFullModel(id: string): Promise<void> {
  await rpc('scalmo_admin_delete_model', { p_id: id });
}
