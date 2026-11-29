import { create } from 'zustand';
import { derivePassword, readJSON, removeKey, sha256Hex, writeJSON } from '../lib/storage';
import { supabase, supabaseConfigured } from '../lib/supabase';
import { verifyLicenseKey, type LicensePayload } from '../lib/license';

export type PlanTier = 'free' | 'pro';
export type AuthMode = 'cloud' | 'local';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  createdAt?: string;
}

interface LocalAccount extends AuthUser {
  salt: string;
  hash: string;
  plan: PlanTier;
}

interface StoredLicense {
  key: string;
  payload: LicensePayload;
}

interface SessionState {
  status: 'loading' | 'anonymous' | 'authenticated';
  mode: AuthMode;
  cloudReady: boolean;
  user: AuthUser | null;
  plan: PlanTier;
  license: StoredLicense | null;
  planExpires: string | null;
  error: string | null;
  init: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ ok: boolean; message?: string }>;
  signUp: (
    email: string,
    password: string,
    name: string,
  ) => Promise<{ ok: boolean; message?: string; needsConfirm?: boolean }>;
  signOut: () => Promise<void>;
  requestReset: (email: string) => Promise<{ ok: boolean; message: string }>;
  changePassword: (current: string, next: string) => Promise<{ ok: boolean; message: string }>;
  refreshPlan: () => Promise<void>;
  activateLicense: (key: string) => Promise<{ ok: boolean; message: string }>;
  deactivateLicense: () => Promise<void>;
  setPlanLocal: (tier: PlanTier) => void;
}

const SESSION_KEY = 'session';
const ACCOUNTS_KEY = 'accounts';
const LICENSE_KEY = 'license';

function readAccounts(): LocalAccount[] {
  return readJSON<LocalAccount[]>(ACCOUNTS_KEY, []);
}

function writeAccounts(accounts: LocalAccount[]): void {
  writeJSON(ACCOUNTS_KEY, accounts);
}

function readLicense(): StoredLicense | null {
  return readJSON<StoredLicense | null>(LICENSE_KEY, null);
}

async function fetchCloudPlan(userId: string, email: string, name: string) {
  if (!supabase) return { plan: 'free' as PlanTier, name };
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('full_name, plan, plan_expires_at')
      .eq('id', userId)
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      await supabase.from('profiles').upsert({ id: userId, email, full_name: name, plan: 'free' }, { onConflict: 'id' });
      return { plan: 'free' as PlanTier, name, expires: null as string | null };
    }
    const plan = data.plan === 'pro' && (!data.plan_expires_at || Date.parse(data.plan_expires_at) > Date.now()) ? 'pro' : 'free';
    return { plan: plan as PlanTier, name: (data.full_name as string) || name, expires: (data.plan_expires_at as string) || null };
  } catch {
    return { plan: 'free' as PlanTier, name, expires: null as string | null };
  }
}

function effectivePlan(mode: AuthMode, base: PlanTier, license: StoredLicense | null): PlanTier {
  if (base === 'pro') return 'pro';
  if (license && (!license.payload.exp || Date.parse(license.payload.exp) > Date.now())) return 'pro';
  return mode === 'local' ? base : base;
}

export const useSession = create<SessionState>((set, get) => ({
  status: 'loading',
  mode: supabaseConfigured ? 'cloud' : 'local',
  cloudReady: supabaseConfigured,
  user: null,
  plan: 'free',
  license: null,
  planExpires: null,
  error: null,

  init: async () => {
    const license = readLicense();
    if (supabase) {
      try {
        const { data } = await supabase.auth.getSession();
        const session = data.session;
        if (session?.user) {
          const user: AuthUser = {
            id: session.user.id,
            email: session.user.email || '',
            name: (session.user.user_metadata?.full_name as string) || session.user.email?.split('@')[0] || 'Member',
            createdAt: session.user.created_at,
          };
          const profile = await fetchCloudPlan(user.id, user.email, user.name);
          set({
            status: 'authenticated',
            mode: 'cloud',
            user: { ...user, name: profile.name },
            plan: effectivePlan('cloud', profile.plan, license),
            planExpires: profile.expires,
            license,
            error: null,
          });
          return;
        }
      } catch {
        /* fall through to anonymous */
      }
      set({ status: 'anonymous', mode: 'cloud', plan: 'free', license, user: null });
      return;
    }

    const stored = readJSON<AuthUser | null>(SESSION_KEY, null);
    if (stored) {
      const account = readAccounts().find((a) => a.id === stored.id);
      set({
        status: 'authenticated',
        mode: 'local',
        user: stored,
        plan: effectivePlan('local', account?.plan ?? 'free', license),
        license,
        error: null,
      });
      return;
    }
    set({ status: 'anonymous', mode: 'local', plan: 'free', license, user: null });
  },

  signIn: async (email, password) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) return { ok: false, message: 'Enter your email and password.' };

    if (supabase) {
      const { data, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
      if (error) {
        const message =
          /Invalid login/i.test(error.message)
            ? 'Email or password is incorrect.'
            : /Email not confirmed/i.test(error.message)
              ? 'Confirm your email address first.'
              : error.message;
        return { ok: false, message };
      }
      const authUser = data.user;
      if (!authUser) return { ok: false, message: 'Sign in did not complete.' };
      const user: AuthUser = {
        id: authUser.id,
        email: authUser.email || cleanEmail,
        name: (authUser.user_metadata?.full_name as string) || cleanEmail.split('@')[0],
        createdAt: authUser.created_at,
      };
      const profile = await fetchCloudPlan(user.id, user.email, user.name);
      const license = get().license ?? readLicense();
      set({
        status: 'authenticated',
        mode: 'cloud',
        user: { ...user, name: profile.name },
        plan: effectivePlan('cloud', profile.plan, license),
        planExpires: profile.expires,
        error: null,
      });
      return { ok: true };
    }

    const accounts = readAccounts();
    const account = accounts.find((a) => a.email === cleanEmail);
    if (!account) return { ok: false, message: 'No account exists for this email.' };
    const hash = await derivePassword(password, account.salt);
    if (hash !== account.hash) return { ok: false, message: 'Email or password is incorrect.' };
    const user: AuthUser = { id: account.id, email: account.email, name: account.name, createdAt: account.createdAt };
    writeJSON(SESSION_KEY, user);
    const license = get().license ?? readLicense();
    set({
      status: 'authenticated',
      mode: 'local',
      user,
      plan: effectivePlan('local', account.plan, license),
      error: null,
    });
    return { ok: true };
  },

  signUp: async (email, password, name) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) return { ok: false, message: 'Enter a valid email address.' };
    if (password.length < 8) return { ok: false, message: 'Use at least 8 characters.' };

    if (supabase) {
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: { data: { full_name: name.trim() || cleanEmail.split('@')[0] } },
      });
      if (error) {
        const message = /already registered/i.test(error.message)
          ? 'An account with this email already exists.'
          : error.message;
        return { ok: false, message };
      }
      if (!data.session) {
        return {
          ok: true,
          needsConfirm: true,
          message: 'Check your inbox to confirm the account, then sign in.',
        };
      }
      const user: AuthUser = {
        id: data.user?.id || crypto.randomUUID(),
        email: cleanEmail,
        name: name.trim() || cleanEmail.split('@')[0],
      };
      const profile = await fetchCloudPlan(user.id, user.email, user.name);
      set({ status: 'authenticated', mode: 'cloud', user: { ...user, name: profile.name }, plan: profile.plan, planExpires: profile.expires });
      return { ok: true };
    }

    const accounts = readAccounts();
    if (accounts.some((a) => a.email === cleanEmail)) {
      return { ok: false, message: 'An account with this email already exists on this device.' };
    }
    const salt = crypto.randomUUID();
    const hash = await derivePassword(password, salt);
    const account: LocalAccount = {
      id: crypto.randomUUID(),
      email: cleanEmail,
      name: name.trim() || cleanEmail.split('@')[0],
      salt,
      hash,
      plan: 'free',
      createdAt: new Date().toISOString(),
    };
    writeAccounts([...accounts, account]);
    const user: AuthUser = { id: account.id, email: account.email, name: account.name, createdAt: account.createdAt };
    writeJSON(SESSION_KEY, user);
    set({ status: 'authenticated', mode: 'local', user, plan: 'free', error: null });
    return { ok: true, message: 'Account created. This is an offline account on this device.' };
  },

  signOut: async () => {
    if (supabase) await supabase.auth.signOut().catch(() => undefined);
    removeKey(SESSION_KEY);
    set({ status: 'anonymous', user: null, plan: 'free', planExpires: null });
  },

  requestReset: async (email) => {
    const cleanEmail = email.trim().toLowerCase();
    if (supabase) {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: 'https://scale-motion.app/reset',
      });
      if (error) return { ok: false, message: error.message };
      return { ok: true, message: 'If that email exists, a reset link is on its way.' };
    }
    const exists = readAccounts().some((a) => a.email === cleanEmail);
    return {
      ok: exists,
      message: exists
        ? 'Offline accounts are stored only on this device. Enter your existing password to change it, or create a cloud account for email recovery.'
        : 'No offline account found for that email on this device.',
    };
  },

  changePassword: async (current, next) => {
    if (next.length < 8) return { ok: false, message: 'Use at least 8 characters.' };
    if (supabase) {
      const { error } = await supabase.auth.updateUser({ password: next });
      if (error) return { ok: false, message: error.message };
      return { ok: true, message: 'Password updated.' };
    }
    const session = readJSON<AuthUser | null>(SESSION_KEY, null);
    if (!session) return { ok: false, message: 'Sign in first.' };
    const accounts = readAccounts();
    const index = accounts.findIndex((a) => a.id === session.id);
    if (index < 0) return { ok: false, message: 'Account not found on this device.' };
    const hash = await derivePassword(current, accounts[index].salt);
    if (hash !== accounts[index].hash) return { ok: false, message: 'Current password is incorrect.' };
    const salt = crypto.randomUUID();
    accounts[index] = { ...accounts[index], salt, hash: await derivePassword(next, salt) };
    writeAccounts(accounts);
    return { ok: true, message: 'Password updated.' };
  },

  refreshPlan: async () => {
    const state = get();
    const license = state.license ?? readLicense();
    if (state.mode === 'cloud' && supabase && state.user) {
      const profile = await fetchCloudPlan(state.user.id, state.user.email, state.user.name);
      set({ plan: effectivePlan('cloud', profile.plan, license), planExpires: profile.expires, license });
      return;
    }
    if (state.mode === 'local' && state.user) {
      const account = readAccounts().find((a) => a.id === state.user?.id);
      set({ plan: effectivePlan('local', account?.plan ?? 'free', license), license });
    }
  },

  activateLicense: async (key) => {
    const result = await verifyLicenseKey(key);
    if (!result.ok || !result.payload) return { ok: false, message: result.message };
    const stored: StoredLicense = { key: key.trim(), payload: result.payload };
    writeJSON(LICENSE_KEY, stored);
    set({ license: stored, plan: 'pro', planExpires: result.payload.exp ?? null });
    return { ok: true, message: 'Pro activated on this device.' };
  },

  deactivateLicense: async () => {
    removeKey(LICENSE_KEY);
    set({ license: null });
    await get().refreshPlan();
  },

  setPlanLocal: (tier) => {
    const state = get();
    if (state.mode !== 'local' || !state.user) {
      set({ plan: tier });
      return;
    }
    const accounts = readAccounts().map((a) => (a.id === state.user?.id ? { ...a, plan: tier } : a));
    writeAccounts(accounts);
    set({ plan: tier });
  },
}));

/** Simple password strength hint used by the auth screens. */
export function passwordScore(value: string): { score: number; label: string } {
  let score = 0;
  if (value.length >= 8) score += 1;
  if (value.length >= 12) score += 1;
  if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score += 1;
  if (/\d/.test(value)) score += 1;
  if (/[^\w\s]/.test(value)) score += 1;
  const labels = ['', 'Weak', 'Fair', 'Good', 'Strong', 'Very strong'];
  return { score, label: labels[Math.min(score, 5)] };
}

export async function hashEmail(email: string): Promise<string> {
  return sha256Hex(email.trim().toLowerCase());
}
