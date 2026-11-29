/**
 * AI provider registry for the Metadata Generator.
 *
 * Model lists below were verified against vendor documentation in November
 * 2026. Because providers retire IDs frequently, the app also queries each
 * provider's live model endpoint and lets the user pick anything it returns —
 * the curated list is only a dependable default.
 */

export type ProviderId = 'gemini' | 'nvidia' | 'openrouter' | 'deepseek' | 'glm' | 'qwen';

export interface ProviderModel {
  id: string;
  name: string;
  tier: 'free' | 'pro';
  vision: boolean;
  note?: string;
}

export interface ProviderConfig {
  id: ProviderId;
  name: string;
  brand: string;
  kind: 'gemini' | 'openai';
  baseUrl: string;
  docsUrl: string;
  keyHint: string;
  freeTier: boolean;
  /** Providers whose paid models are restricted to Pro plan users. */
  proOnly: boolean;
  vision: boolean;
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
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', tier: 'free', vision: true, note: 'Newest free Flash' },
      { id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash', tier: 'free', vision: true, note: 'Stable previous Flash' },
      { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', tier: 'free', vision: true, note: 'High daily quota (500/day)' },
      { id: 'gemini-3.1-flash-lite', name: 'Gemini 3.1 Flash-Lite', tier: 'free', vision: true, note: 'Fastest free tier' },
      { id: 'gemma-4-31b-it', name: 'Gemma 4 31B', tier: 'free', vision: false, note: 'Open weights, free' },
      { id: 'gemma-4-26b-a4b-it', name: 'Gemma 4 26B A4B', tier: 'free', vision: false, note: 'Lightweight open model' },
      { id: 'gemini-2.5-flash', name: 'Gemini 2.5 Flash', tier: 'free', vision: true, note: 'Restricted for new projects' },
      { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro Preview', tier: 'pro', vision: true, note: 'Billing required' },
    ],
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    brand: 'nvidia',
    kind: 'openai',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    docsUrl: 'https://build.nvidia.com',
    keyHint: 'nvapi-… key',
    freeTier: true,
    proOnly: false,
    vision: true,
    curated: [
      { id: 'nvidia/nemotron-3-super-120b-a12b', name: 'Nemotron 3 Super 120B', tier: 'free', vision: false, note: '1M context' },
      { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', name: 'Nemotron 3 Nano Omni', tier: 'free', vision: true, note: 'Reads images' },
      { id: 'nvidia/nemotron-3-ultra-550b-a55b', name: 'Nemotron 3 Ultra 550B', tier: 'free', vision: false, note: 'Largest free model' },
      { id: 'meta/llama-3.3-70b-instruct', name: 'Llama 3.3 70B', tier: 'free', vision: false },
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
      { id: 'nvidia/nemotron-3.5-super-vl:free', name: 'Nemotron 3.5 Super VL', tier: 'free', vision: true, note: 'Vision, 1M context' },
      { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra', tier: 'free', vision: false },
      { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', name: 'Nemotron 3 Nano Omni', tier: 'free', vision: true },
      { id: 'deepseek/deepseek-r1:free', name: 'DeepSeek R1', tier: 'free', vision: false },
      { id: 'qwen/qwen3-235b-a22b:free', name: 'Qwen3 235B A22B', tier: 'free', vision: false },
      { id: 'openai/gpt-oss-20b:free', name: 'GPT-OSS 20B', tier: 'free', vision: false },
      { id: 'meta-llama/llama-4-scout:free', name: 'Llama 4 Scout', tier: 'free', vision: false },
      { id: 'openrouter/free', name: 'Free Models Router', tier: 'free', vision: true, note: 'Auto-picks a free model' },
    ],
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    brand: 'deepseek',
    kind: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    docsUrl: 'https://platform.deepseek.com/api_keys',
    keyHint: 'sk-… key',
    freeTier: false,
    proOnly: true,
    vision: true,
    curated: [
      { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', tier: 'pro', vision: false },
      { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', tier: 'pro', vision: false },
      { id: 'deepseek-v4-flash-vision-exp', name: 'DeepSeek V4 Flash Vision', tier: 'pro', vision: true },
    ],
  },
  {
    id: 'glm',
    name: 'Zhipu GLM',
    brand: 'minimax',
    kind: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    docsUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    keyHint: 'API key from Zhipu console',
    freeTier: false,
    proOnly: true,
    vision: true,
    curated: [
      { id: 'glm-5', name: 'GLM-5', tier: 'pro', vision: false },
      { id: 'glm-4.5-flash', name: 'GLM-4.5 Flash', tier: 'pro', vision: false, note: 'Budget tier' },
      { id: 'glm-4.6v', name: 'GLM-4.6V', tier: 'pro', vision: true },
    ],
  },
  {
    id: 'qwen',
    name: 'Alibaba Qwen',
    brand: 'qwen',
    kind: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    docsUrl: 'https://bailian.console.alibabacloud.com',
    keyHint: 'DashScope API key',
    freeTier: false,
    proOnly: true,
    vision: true,
    curated: [
      { id: 'qwen3.7-plus', name: 'Qwen 3.7 Plus', tier: 'pro', vision: true },
      { id: 'qwen3.7-max', name: 'Qwen 3.7 Max', tier: 'pro', vision: false },
      { id: 'qwen3.6-flash', name: 'Qwen 3.6 Flash', tier: 'pro', vision: false },
      { id: 'qwen3-vl-plus', name: 'Qwen3 VL Plus', tier: 'pro', vision: true },
    ],
  },
];

export const PROVIDER_BY_ID: Record<string, ProviderConfig> = Object.fromEntries(PROVIDERS.map((p) => [p.id, p]));

export function providerName(id: string): string {
  return PROVIDER_BY_ID[id]?.name ?? id;
}

export function curatedModel(providerId: string, modelId: string): ProviderModel | undefined {
  return PROVIDER_BY_ID[providerId]?.curated.find((m) => m.id === modelId);
}

/* ------------------------------------------------------------- discovery */

export async function discoverModels(provider: ProviderConfig, apiKey: string): Promise<ProviderModel[]> {
  try {
    if (provider.kind === 'gemini') {
      const response = await fetch(`${provider.baseUrl}/models?key=${encodeURIComponent(apiKey)}`);
      if (!response.ok) throw new Error(String(response.status));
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

    const response = await fetch(`${provider.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!response.ok) throw new Error(String(response.status));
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
  if (!apiKey) throw new Error(`Add your ${provider.name} API key first.`);

  if (provider.kind === 'gemini') {
    const parts: Record<string, unknown>[] = [{ text: user }];
    if (image) parts.unshift({ inline_data: { mime_type: image.mime, data: image.base64 } });
    const response = await fetch(
      `${provider.baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: payload.signal,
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
    if (!response.ok) throw new Error(await describeError(response, provider.name));
    const json = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
      promptFeedback?: { blockReason?: string };
    };
    if (json.promptFeedback?.blockReason) throw new Error(`Blocked by ${provider.name}: ${json.promptFeedback.blockReason}`);
    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    if (!text) throw new Error('The model returned an empty response.');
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

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  };
  if (provider.id === 'openrouter') {
    headers['HTTP-Referer'] = 'https://scale-motion.app';
    headers['X-Title'] = 'Scale Motion';
  }

  const response = await fetch(`${provider.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    signal: payload.signal,
    body: JSON.stringify({
      model,
      messages,
      temperature: payload.temperature ?? 0.7,
      max_tokens: payload.maxTokens ?? 2048,
      stream: false,
    }),
  });
  if (!response.ok) throw new Error(await describeError(response, provider.name));
  const json = (await response.json()) as {
    choices?: { message?: { content?: string | { text?: string }[]; reasoning_content?: string } }[];
    error?: { message?: string };
  };
  if (json.error?.message) throw new Error(json.error.message);
  const content = json.choices?.[0]?.message?.content;
  const text = typeof content === 'string' ? content : content?.map((part) => part.text ?? '').join('') ?? '';
  if (!text) throw new Error('The model returned an empty response.');
  return text;
}

async function describeError(response: Response, providerName: string): Promise<string> {
  let detail = '';
  try {
    const json = (await response.json()) as { error?: { message?: string } | string; message?: string };
    detail =
      typeof json.error === 'string' ? json.error : json.error?.message || json.message || JSON.stringify(json).slice(0, 200);
  } catch {
    detail = await response.text().catch(() => '');
  }
  if (response.status === 401 || response.status === 403) return `${providerName} rejected the key (${response.status}). ${detail}`.trim();
  if (response.status === 429) return `${providerName} rate limit reached. Wait a moment and retry. ${detail}`.trim();
  return `${providerName} error ${response.status}: ${detail || response.statusText}`;
}

export async function testProvider(
  provider: ProviderConfig,
  apiKey: string,
  model: string,
): Promise<{ ok: boolean; message: string; models?: ProviderModel[] }> {
  if (!apiKey.trim()) return { ok: false, message: 'Enter an API key first.' };
  try {
    const models = await discoverModels(provider, apiKey);
    const chosen = models.find((m) => m.id === model) ?? models[0];
    if (!chosen) return { ok: false, message: 'The key works but no usable text model was listed.' };
    const text = await runCompletion({
      provider,
      apiKey,
      model: chosen.id,
      system: 'Reply with the single word: ready',
      user: 'ping',
      maxTokens: 24,
      temperature: 0,
    });
    return {
      ok: true,
      message: `${provider.name} is ready · ${chosen.id}${text ? '' : ' (empty reply)'}`,
      models,
    };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
