import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * The Scalmo licence desk. The publishable (anon) key is public by design: it
 * is the same key the storefront ships, so a build works without a private
 * .env; `VITE_SUPABASE_*` only exists to point a build at another project.
 * Row-level security and SECURITY DEFINER functions do the guarding; the
 * service_role key must never appear here.
 */
const DESK_URL = 'https://ptrhjlcclasidtfulubq.supabase.co';
const DESK_PUBLISHABLE_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB0cmhqbGNjbGFzaWR0ZnVsdWJxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU0MzQ2MDUsImV4cCI6MjExMTAxMDYwNX0.yP9TaWrYq2CfGUKcfYrRQCV2PCuP-6cxJKvhdvIZmIs';

// An explicitly empty variable switches the desk off (used by the offline QA
// render harness and by anyone building a strictly local copy). Undefined means
// "talk to the Scalmo desk".
const envUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const envKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

const url = envUrl === undefined ? DESK_URL : envUrl.trim();
const anonKey = envKey === undefined ? DESK_PUBLISHABLE_KEY : envKey.trim();

export const supabaseConfigured = Boolean(url && anonKey && /^https:\/\/.+\.supabase\.co$/.test(url));

export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url as string, anonKey as string, {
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
