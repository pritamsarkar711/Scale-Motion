import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const PROVIDER_URL: Record<string, string> = {
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
  openai: 'https://api.openai.com/v1/chat/completions',
  minimax: 'https://api.minimax.io/v1/text/chatcompletion_v2',
};

const MONTHLY_LIMIT: Record<string, number> = { ST: 200, PR: 750, LF: -1, FR: 0 };

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const authHeader = request.headers.get('Authorization') ?? '';
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    });
    const admin = createClient(url, service);
    const { data: userData } = await userClient.auth.getUser();
    const user = userData.user;
    if (!user) return json({ error: 'Sign in first.' }, 401);

    const body = await request.json() as {
      modelId?: string;
      system?: string;
      user?: string;
      image?: { base64: string; mime: string };
      maxTokens?: number;
      temperature?: number;
    };
    if (!body.user?.trim()) return json({ error: 'The request was empty.' }, 400);

    const { data: profile } = await admin.from('scalmo_profiles').select('plan_code, suspended_until').eq('user_id', user.id).maybeSingle();
    if (!profile) return json({ error: 'The account profile is missing.' }, 403);
    if (profile.suspended_until && new Date(profile.suspended_until) > new Date()) return json({ error: 'This account is on hold.' }, 403);

    const limit = MONTHLY_LIMIT[profile.plan_code] ?? 0;
    if (limit === 0) return json({ error: 'Scalemo Pro is available on Starter and Pro plans.' }, 402);

    const period = new Date().toISOString().slice(0, 7);
    if (limit > 0) {
      const { data: usage } = await admin.from('scalmo_ai_usage').select('runs').eq('user_id', user.id).eq('period', period).maybeSingle();
      if ((usage?.runs ?? 0) >= limit) return json({ error: `This month's Scalemo Pro allowance (${limit}) is used.` }, 429);
    }

    let modelQuery = admin.from('scalmo_ai_models').select('*').eq('enabled', true).order('sort');
    if (body.modelId) modelQuery = modelQuery.eq('id', body.modelId);
    const { data: models } = await modelQuery;
    const model = models?.[0];
    if (!model) return json({ error: 'Scalemo Pro is not configured yet.' }, 503);
    const key = model.api_key || Deno.env.get(`${model.provider.toUpperCase()}_API_KEY`) || '';
    if (!key) return json({ error: 'Scalemo Pro is not configured yet.' }, 503);

    const content: unknown = body.image
      ? [
          { type: 'text', text: body.user },
          { type: 'image_url', image_url: { url: `data:${body.image.mime};base64,${body.image.base64}` } },
        ]
      : body.user;

    const response = await fetch(PROVIDER_URL[model.provider], {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...(model.provider === 'openrouter' ? { 'HTTP-Referer': 'https://scalmo.vercel.app', 'X-Title': 'Scalmo' } : {}),
      },
      body: JSON.stringify({
        model: model.upstream,
        messages: [
          ...(body.system ? [{ role: 'system', content: body.system }] : []),
          { role: 'user', content },
        ],
        max_tokens: Math.min(4000, body.maxTokens ?? 2200),
        temperature: body.temperature ?? 0.6,
      }),
    });
    const payload = await response.json() as Record<string, unknown>;
    if (!response.ok) {
      const message = (payload.error as { message?: string } | undefined)?.message || `The model returned ${response.status}.`;
      return json({ error: message }, 502);
    }
    const choices = payload.choices as Array<{ message?: { content?: string } }> | undefined;
    const text = choices?.[0]?.message?.content?.trim();
    if (!text) return json({ error: 'The model returned no text.' }, 502);

    if (limit > 0) {
      await admin.from('scalmo_ai_usage').upsert({ user_id: user.id, period, runs: (await currentRuns(admin, user.id, period)) + 1 }, { onConflict: 'user_id,period' });
    }
    return json({ text, model: 'Scalemo Pro' });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'Unexpected error.' }, 500);
  }
});

async function currentRuns(admin: ReturnType<typeof createClient>, userId: string, period: string): Promise<number> {
  const { data } = await admin.from('scalmo_ai_usage').select('runs').eq('user_id', userId).eq('period', period).maybeSingle();
  return data?.runs ?? 0;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}
