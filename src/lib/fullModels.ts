/**
 * Server-owned Full Model catalogue.
 *
 * The browser only ever sees public labels and upstream IDs. Provider keys live
 * in Supabase edge function secrets and are never part of this table or bundle.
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
}

export const FULL_MODEL_PROVIDERS: Array<{ value: FullModel['provider']; label: string }> = [
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openai', label: 'OpenAI' },
  { value: 'minimax', label: 'MiniMax' },
];

export async function listFullModels(includeDisabled = false): Promise<FullModel[]> {
  if (!supabase) return [];
  let query = supabase
    .from('scalmo_ai_models')
    .select('id,name,provider,upstream,vision,enabled,sort')
    .order('sort', { ascending: true })
    .order('name', { ascending: true });
  if (!includeDisabled) query = query.eq('enabled', true);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as FullModel[];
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
  if (!supabase) throw new Error('Full Model needs a signed in account.');
  const { data, error } = await supabase.functions.invoke('scalmo-ai', { body: input });
  if (error) {
    const context = (error as { context?: { error?: string } }).context;
    throw new Error(context?.error || error.message || 'The Full Model did not answer.');
  }
  const reply = data as { text?: string; model?: string; error?: string } | null;
  if (!reply || reply.error || !reply.text) {
    throw new Error(reply?.error || 'The Full Model did not answer.');
  }
  return { text: reply.text, model: reply.model };
}

export async function saveFullModel(model: FullModel): Promise<void> {
  if (!supabase) throw new Error('The desk is offline.');
  const { error } = await supabase.from('scalmo_ai_models').upsert(model, { onConflict: 'id' });
  if (error) throw new Error(error.message);
}

export async function deleteFullModel(id: string): Promise<void> {
  if (!supabase) throw new Error('The desk is offline.');
  const { error } = await supabase.from('scalmo_ai_models').delete().eq('id', id);
  if (error) throw new Error(error.message);
}
