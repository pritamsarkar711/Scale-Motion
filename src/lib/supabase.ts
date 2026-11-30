import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * The Scalmo licence desk. The publishable (anon) key is public by design: it
 * is the same key the storefront ships, so a build works without a private
 * .env; `VITE_SUPABASE_*` only exists to point a build at another project.
 * Row-level security and SECURITY DEFINER functions do the guarding; the
 * service_role key must never appear here.
 */
const DESK_URL = 'https://dgqnpppmktapvubqdaau.supabase.co';
const DESK_PUBLISHABLE_KEY = 'sb_publishable_l4fJI06ftwsJTdpeRdepKw_GNkSWOQQ';

// QA renders offline with VITE_SUPABASE_OFFLINE=1. Empty build variables are
// treated as "use the Scalmo desk": GitHub Actions exposes missing secrets as
// empty strings, and a desktop build must never fall back to a local account.
const offline = (import.meta.env.VITE_SUPABASE_OFFLINE as string | undefined)?.trim() === '1';
const envUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim();

const url = offline ? '' : envUrl || DESK_URL;
const anonKey = offline ? '' : envKey || DESK_PUBLISHABLE_KEY;

export const supabaseConfigured = Boolean(url && anonKey && /^https:\/\/.+\.supabase\.co$/.test(url));

// A dead connection must fail visibly instead of leaving Sign in spinning.
const fetchWithTimeout: typeof fetch = (input, init = {}) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  const signal = init.signal && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([init.signal, controller.signal])
    : controller.signal;
  return fetch(input, { ...init, signal }).finally(() => clearTimeout(timer));
};

export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url as string, anonKey as string, {
      global: { fetch: fetchWithTimeout },
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        flowType: 'pkce',
        storageKey: 'scale-motion.auth',
      },
    })
  : null;

export const SUPABASE_PROJECT_HOST = supabaseConfigured ? new URL(url as string).host : null;
