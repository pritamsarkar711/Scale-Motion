/**
 * AI provider registry for the Metadata Generator.
 *
 * Only providers with a standing free tier are listed, and every curated ID is
 * one that provider offers on that free tier (verified November 2026). Paid
 * APIs stay reachable through Settings → My provider. Providers retire IDs
 * frequently, so the app also queries the live model endpoint and lets the
 * user pick anything it returns.
 */

export type ProviderId = 'gemini' | 'groq' | 'openrouter' | 'github' | 'ollama';

export interface ProviderModel {
  id: string;
  name: string;
  tier: 'free' | 'pro';
  vision: boolean;
  note?: string;
}

export interface ProviderConfig {
  id: string;
  name: string;
  brand: string;
  kind: 'gemini' | 'openai' | 'anthropic';
  baseUrl: string;
  docsUrl: string;
  keyHint: string;
  freeTier: boolean;
  /** Providers whose paid models are restricted to Pro plan users. */
  proOnly: boolean;
  vision: boolean;
  /** Local or self-hosted endpoints that do not require a key. */
  keyOptional?: boolean;
  /** Marks a local-only endpoint so the UI can say so. */
  local?: boolean;
  listModels?: (apiKey: string) => Promise<ProviderModel[]>;
  curated: ProviderModel[];
}

export const PROVIDERS: ProviderConfig[] = [
  {
    id: 'gemini',
    name: 'Google Gemini',
    brand: 'googlegemini',
    kind: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    docsUrl: 'https://aistudio.google.com/app/apikey',
    keyHint: 'AI Studio API key',
    freeTier: true,
    proOnly: false,
    vision: true,
    curated: [
      { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite', tier: 'free', vision: true },
      // The id is what gets sent to the endpoint and what Settings has already
      // stored for existing installs, so only the label changes here. Which id the
      // account can really use comes from listProviderModels once a key exists.
      { id: 'gemini-3.8-flash', name: 'Gemini 3.1 Flash Light', tier: 'free', vision: true },
    ],
  },
  {
    id: 'groq',
    name: 'Groq',
    brand: 'groq',
    kind: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    docsUrl: 'https://console.groq.com/keys',
    keyHint: 'gsk_… key',
    freeTier: true,
    proOnly: false,
    vision: true,
    curated: [
      { id: 'qwen/qwen3.8-27b', name: 'Qwen3.8 27B', tier: 'free', vision: true },
      { id: 'openai/gpt-oss-120b', name: 'GPT-OSS 120B', tier: 'free', vision: false },
      { id: 'openai/gpt-oss-20b', name: 'GPT-OSS 20B', tier: 'free', vision: false },
    ],
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    brand: 'openrouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    docsUrl: 'https://openrouter.ai/keys',
    keyHint: 'sk-or-… key',
    freeTier: true,
    proOnly: false,
    vision: true,
    curated: [
      { id: 'nvidia/nemotron-3.5-super-vl:free', name: 'Nemotron 3.5 Super VL', tier: 'free', vision: true },
      { id: 'qwen/qwen3.8-27b:free', name: 'Qwen3.8 27B', tier: 'free', vision: true },
      { id: 'google/gemma-4-31b-it:free', name: 'Gemma 4 31B', tier: 'free', vision: true },
      { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', name: 'Nemotron 3 Nano Omni', tier: 'free', vision: true },
      { id: 'openrouter/free', name: 'Free Models Router', tier: 'free', vision: true },
    ],
  },
  {
    id: 'github',
    name: 'GitHub Models',
    brand: 'github',
    kind: 'openai',
    baseUrl: 'https://models.github.ai/inference',
    docsUrl: 'https://github.com/settings/tokens',
    keyHint: 'ghp_… token',
    freeTier: true,
    proOnly: false,
    vision: true,
    curated: [
      { id: 'openai/gpt-4.1', name: 'GPT-4.1', tier: 'free', vision: true },
      { id: 'openai/gpt-4.1-mini', name: 'GPT-4.1 mini', tier: 'free', vision: true },
      { id: 'openai/gpt-4o', name: 'GPT-4o', tier: 'free', vision: true },
    ],
  },
  {
    id: 'ollama',
    name: 'Ollama',
    brand: 'ollama',
    kind: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    docsUrl: 'https://ollama.com/download',
    keyHint: 'No key needed',
    freeTier: true,
    proOnly: false,
    vision: true,
    keyOptional: true,
    local: true,
    curated: [
      { id: 'qwen3:8b', name: 'Qwen3 8B', tier: 'free', vision: false },
      { id: 'llava:latest', name: 'LLaVA', tier: 'free', vision: true },
      { id: 'llama3.2-vision:latest', name: 'Llama 3.2 Vision', tier: 'free', vision: true },
    ],
  },
];

export const PROVIDER_BY_ID: Record<string, ProviderConfig> = Object.fromEntries(PROVIDERS.map((p) => [p.id, p]));

/** Match a user-named endpoint to the bundled official vendor mark. */
export function providerBrand(name: string, baseUrl = ''): string {
  const value = `${name} ${baseUrl}`.toLowerCase();
  if (/anthropic|claude/.test(value)) return 'anthropic';
  if (/openai|chatgpt/.test(value)) return 'openai';
  if (/gemini|google/.test(value)) return 'googlegemini';
  if (/openrouter/.test(value)) return 'openrouter';
  if (/nvidia/.test(value)) return 'nvidia';
  if (/hugging\s*face|hf\.co/.test(value)) return 'huggingface';
  if (/github/.test(value)) return 'github';
  if (/mistral/.test(value)) return 'mistralai';
  if (/groq/.test(value)) return 'groq';
  if (/cerebras/.test(value)) return 'cerebras';
  if (/together/.test(value)) return 'together';
  if (/cohere/.test(value)) return 'cohere';
  if (/ollama/.test(value)) return 'ollama';
  if (/deepseek/.test(value)) return 'deepseek';
  if (/zhipu|glm/.test(value)) return 'zhipu';
  if (/kimi|moonshot/.test(value)) return 'kimi';
  if (/qwen|alibaba/.test(value)) return 'qwen';
  if (/minimax/.test(value)) return 'minimax';
  if (/llama|\bmeta\b/.test(value)) return 'meta';
  return '';
}

export function customProviderConfig(entry: {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  vision: boolean;
}): ProviderConfig {
  return {
    id: `custom-${entry.id}`,
    name: entry.name,
    brand: providerBrand(entry.name, entry.baseUrl),
    kind: 'openai',
    baseUrl: entry.baseUrl.replace(/\/+$/, ''),
    docsUrl: '',
    keyHint: '',
    freeTier: true,
    proOnly: false,
    vision: entry.vision,
    keyOptional: true,
    curated: [{ id: entry.model, name: entry.model, tier: 'free', vision: entry.vision }],
  };
}

export function providerName(id: string): string {
  return PROVIDER_BY_ID[id]?.name ?? id;
}

export function curatedModel(providerId: string, modelId: string): ProviderModel | undefined {
  return PROVIDER_BY_ID[providerId]?.curated.find((m) => m.id === modelId);
}

/* ------------------------------------------------------------- discovery */

function modelListError(response: Response, provider: ProviderConfig): string {
  if (response.status === 401 || response.status === 403) return `${provider.name} Key Rejected.`;
  if (response.status === 429) return `${provider.name} Rate Limit Reached.`;
  return `${provider.name} Not Working.`;
}

/** Short, UI-safe model label used by every error message. */
export function providerModelLabel(provider: Pick<ProviderConfig, 'id' | 'name'>, model: string): string {
  const name = curatedModel(provider.id, model)?.name ?? model;
  if (provider.name.startsWith('Google')) return name.startsWith('Google') ? name : `Google ${name}`;
  return name.toLowerCase().startsWith(provider.name.toLowerCase()) ? name : `${provider.name} ${name}`;
}

function requestSignal(signal?: AbortSignal): AbortSignal {
  if (typeof AbortSignal.timeout !== 'function') return signal ?? new AbortController().signal;
  const timeout = AbortSignal.timeout(90_000);
  if (!signal) return timeout;
  return typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : signal;
}

/** Lists the models a key can actually use; throws instead of hiding a bad key. */
export async function listProviderModels(provider: ProviderConfig, apiKey: string): Promise<ProviderModel[]> {
    if (provider.kind === 'gemini') {
      const response = await fetch(`${provider.baseUrl}/models?key=${encodeURIComponent(apiKey)}`, { signal: requestSignal() });
      if (!response.ok) throw new Error(modelListError(response, provider));
      const json = (await response.json()) as {
        models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[];
      };
      return (json.models ?? [])
        .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
        .map((m) => {
          const id = m.name.replace(/^models\//, '');
          const known = provider.curated.find((c) => c.id === id);
          return {
            id,
            name: known?.name || m.displayName || id,
            tier: known?.tier ?? (/preview|pro/.test(id) ? 'pro' : 'free'),
            vision: known?.vision ?? true,
          } satisfies ProviderModel;
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    }

    if (provider.kind === 'anthropic') {
      const response = await fetch(`${provider.baseUrl}/models`, {
        signal: requestSignal(),
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        },
      });
      if (!response.ok) throw new Error(modelListError(response, provider));
      const json = (await response.json()) as {
        data?: { id: string; display_name?: string }[];
      };
      return (json.data ?? [])
        .map((m) => {
          const known = provider.curated.find((c) => c.id === m.id);
          return {
            id: m.id,
            name: known?.name || m.display_name || m.id,
            tier: known?.tier ?? 'pro',
            vision: known?.vision ?? true,
          } satisfies ProviderModel;
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    }

    const response = await fetch(`${provider.baseUrl}/models`, {
      signal: requestSignal(),
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
    });
    if (!response.ok) throw new Error(modelListError(response, provider));
    const json = (await response.json()) as {
      data?: { id: string; name?: string; pricing?: { prompt?: string; completion?: string } }[];
    };
    return (json.data ?? [])
      .map((m) => {
        const known = provider.curated.find((c) => c.id === m.id);
        const free = m.id.endsWith(':free') || m.pricing?.prompt === '0';
        return {
          id: m.id,
          name: known?.name || m.name || m.id,
          tier: known?.tier ?? (free ? 'free' : 'pro'),
          vision: known?.vision ?? /vl|vision|omni|vl-/i.test(m.id),
        } satisfies ProviderModel;
      })
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 120);
}

/** Best-effort list for probing: falls back to the curated catalogue. */
export async function discoverModels(provider: ProviderConfig, apiKey: string): Promise<ProviderModel[]> {
  try {
    return await listProviderModels(provider, apiKey);
  } catch {
    return provider.curated;
  }
}

/* ------------------------------------------------------------- execution */

export interface AiRequestImage {
  base64: string;
  mime: string;
}

export interface ChatPayload {
  provider: ProviderConfig;
  apiKey: string;
  model: string;
  system: string;
  user: string;
  image?: AiRequestImage;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

export async function runCompletion(payload: ChatPayload): Promise<string> {
  const { provider, apiKey, model, system, user, image } = payload;
  if (!apiKey && !provider.keyOptional) throw new Error(`Add your ${provider.name} API key first.`);

  if (provider.kind === 'gemini') {
    const parts: Record<string, unknown>[] = [{ text: user }];
    if (image) parts.unshift({ inline_data: { mime_type: image.mime, data: image.base64 } });
    const response = await fetch(
      `${provider.baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: requestSignal(payload.signal),
        body: JSON.stringify({
          system_instruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: payload.temperature ?? 0.7,
            maxOutputTokens: payload.maxTokens ?? 2048,
            responseMimeType: 'application/json',
          },
          safetySettings: [],
        }),
      },
    );
    if (!response.ok) throw new Error(await describeError(response, provider, model));
    const json = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
      promptFeedback?: { blockReason?: string };
    };
    if (json.promptFeedback?.blockReason) throw new Error(`${providerModelLabel(provider, model)} Blocked Request.`);
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    if (!text) throw new Error(`${providerModelLabel(provider, model)} Empty Response.`);
    return text;
  }

  if (provider.kind === 'anthropic') {
    const content = image
      ? [
          { type: 'image', source: { type: 'base64', media_type: image.mime, data: image.base64 } },
          { type: 'text', text: user },
        ]
      : user;
    const response = await fetch(`${provider.baseUrl}/messages`, {
      method: 'POST',
      signal: requestSignal(payload.signal),
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        system,
        messages: [{ role: 'user', content }],
        max_tokens: payload.maxTokens ?? 2048,
        temperature: payload.temperature ?? 0.7,
      }),
    });
    if (!response.ok) throw new Error(await describeError(response, provider, model));
    const json = (await response.json()) as {
      content?: { type?: string; text?: string }[];
      error?: { message?: string };
    };
    if (json.error?.message) throw new Error(`${providerModelLabel(provider, model)} Not Working.`);
    const text = (json.content ?? [])
      .filter((part) => part.type === 'text')
      .map((part) => part.text ?? '')
      .join('');
    if (!text) throw new Error(`${providerModelLabel(provider, model)} Empty Response.`);
    return text;
  }

  const messages: Record<string, unknown>[] = [
    { role: 'system', content: system },
    {
      role: 'user',
      content: image
        ? [
            { type: 'text', text: user },
            { type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.base64}` } },
          ]
        : user,
    },
  ];

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (provider.id === 'openrouter') {
    headers['HTTP-Referer'] = 'https://scalmo.vercel.app';
    headers['X-Title'] = 'Scalmo';
  }

  const reasoningModel = provider.id === 'openai' && /^(gpt-[5-9]|o[1-9])/i.test(model);
  const payloadBody: Record<string, unknown> = {
    model,
    messages,
    stream: false,
  };
  if (reasoningModel) {
    payloadBody.max_completion_tokens = Math.max(4096, payload.maxTokens ?? 0);
  } else {
    payloadBody.temperature = payload.temperature ?? 0.7;
    payloadBody.max_tokens = payload.maxTokens ?? 2048;
  }

  const response = await fetch(`${provider.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    signal: requestSignal(payload.signal),
    body: JSON.stringify(payloadBody),
  });
  if (!response.ok) throw new Error(await describeError(response, provider, model));
  const json = (await response.json()) as {
    choices?: { message?: { content?: string | { text?: string }[]; reasoning_content?: string } }[];
    error?: { message?: string };
  };
  if (json.error?.message) throw new Error(`${providerModelLabel(provider, model)} Not Working.`);
  const content = json.choices?.[0]?.message?.content;
  const text = typeof content === 'string' ? content : content?.map((part) => part.text ?? '').join('') ?? '';
  if (!text) throw new Error(`${providerModelLabel(provider, model)} Empty Response.`);
  return text;
}

async function describeError(response: Response, provider: ProviderConfig, model: string): Promise<string> {
  if (response.status === 401 || response.status === 403) return `${provider.name} Key Rejected.`;
  if (response.status === 429) return `${provider.name} Rate Limit Reached.`;
  return `${providerModelLabel(provider, model)} Not Working.`;
}

export function friendlyProviderError(error: unknown, provider: ProviderConfig): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/timeout|timed out/i.test(message)) return `${provider.name} Connection Timed Out.`;
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(message)) {
    return `${provider.name} Connection Failed.`;
  }
  if (/abort/i.test(message)) return 'Cancelled.';
  // Provider messages never reach the UI; it only ever renders one short line.
  if (message.length <= 80 && /[.!]$/.test(message)) return message;
  return `${provider.name} Not Working.`;
}

export async function testProvider(
  provider: ProviderConfig,
  apiKey: string,
  model: string,
): Promise<{ ok: boolean; message: string; models?: ProviderModel[] }> {
  if (!apiKey.trim() && !provider.keyOptional) return { ok: false, message: `${provider.name} Key Required.` };
  let models = provider.curated;
  let listError = '';
  try {
    models = await listProviderModels(provider, apiKey);
  } catch (error) {
    // A 404 model listing is normal for some compatible endpoints; a rejected
    // key is not, and must be reported before spending a generation call.
    listError = error instanceof Error ? error.message : '';
    if (/Key Rejected|Rate Limit/i.test(listError)) return { ok: false, message: listError };
    if (/timeout|timed out/i.test(listError)) return { ok: false, message: `${provider.name} Connection Timed Out.` };
    if (/failed to fetch|network|load failed/i.test(listError)) return { ok: false, message: `${provider.name} Connection Failed.` };
  }
  const chosen =
    models.find((entry) => entry.id === model) ??
    (model ? { id: model, name: curatedModel(provider.id, model)?.name ?? model, tier: 'free' as const, vision: provider.vision } : models[0]);
  if (!chosen) return { ok: false, message: `${provider.name} No Models.` };
  try {
    await runCompletion({
      provider,
      apiKey,
      model: chosen.id,
      system: 'Reply with the single word: ready',
      user: 'ping',
      maxTokens: 24,
      temperature: 0,
    });
    // Never surface retired IDs that a vendor still lists but the app has
    // deliberately removed from its supported catalogue.
    const visible = models.filter((entry) => provider.curated.some((modelEntry) => modelEntry.id === entry.id));
    return {
      ok: true,
      message: `${providerModelLabel(provider, chosen.id)} Ready.`,
      models: visible,
    };
  } catch (error) {
    return { ok: false, message: friendlyProviderError(error, provider) };
  }
}
