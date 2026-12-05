import { create } from 'zustand';
import { readJSON, removeKey, writeJSON } from '../lib/storage';
import { supabase, supabaseConfigured } from '../lib/supabase';
import { licenseConfigured, verifyLicenseKey, type LicensePayload } from '../lib/license';
import {
  activateKey as activateScalmoKey,
  checkEntitlement,
  cloudLicensing,
  consumeCode,
  isPlanCode,
  PLAN_META,
  registerDevice as registerScalmoDevice,
  type Entitlement,
  twoFactorStatus,
  type ScalmoPlanCode,
} from '../lib/scalmo';

export type PlanTier = 'free' | 'pro';
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  /** DiceBear portrait generated once when the account is created. */
  avatar?: string;
  createdAt?: string;
}

interface StoredLicense {
  key: string;
  payload: LicensePayload;
}

export interface CachedEntitlement {
  plan: ScalmoPlanCode;
  key?: string;
  email?: string;
  expiresAt?: string | null;
  admin?: boolean;
  checkedAt: string;
}

interface SessionState {
  status: 'loading' | 'anonymous' | 'authenticated' | 'twofactor';
  cloudReady: boolean;
  user: AuthUser | null;
  plan: PlanTier;
  planCode: ScalmoPlanCode | null;
  planName: string;
  admin: boolean;
  needsCode: boolean;
  suspended: string | null;
  offline: boolean;
  entitlementAt: string | null;
  license: StoredLicense | null;
  planExpires: string | null;
  whatsapp: string | null;
  whatsappVerified: boolean;
  error: string | null;
  init: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ ok: boolean; message?: string; twoFactor?: boolean }>;
  signUp: (
    email: string,
    password: string,
    name: string,
  ) => Promise<{ ok: boolean; message?: string; needsConfirm?: boolean }>;
  signOut: () => Promise<void>;
  requestReset: (email: string) => Promise<{ ok: boolean; message: string }>;
  changePassword: (current: string, next: string) => Promise<{ ok: boolean; message: string }>;
  updateProfile: (patch: { name?: string; email?: string; avatar?: string }, currentPassword?: string) => Promise<{ ok: boolean; message: string }>;
  refreshPlan: () => Promise<void>;
  refreshEntitlement: () => Promise<Entitlement | null>;
  completeTwoFactor: (code: string) => Promise<{ ok: boolean; message: string }>;
  verifyStepUp: (code: string) => Promise<{ ok: boolean; message: string }>;
  activateLicense: (key: string) => Promise<{ ok: boolean; message: string }>;
  deactivateLicense: () => Promise<void>;
  bindDevice: () => Promise<{ ok: boolean; message: string }>;
}

const LICENSE_KEY = 'license';
const ENTITLEMENT_KEY = 'scalmo.entitlement';

const RESET_URL =
  (import.meta.env.VITE_RESET_URL as string | undefined)?.trim() || 'https://scalmo.vercel.app/?mode=reset#/auth';
const WEB_URL =
  typeof window !== 'undefined' && /^https?:/i.test(window.location.origin)
    ? window.location.origin
    : 'https://scalmo.vercel.app';

// Local accounts existed in 1.1.x. Cloud authentication replaced them, so
// clear the old keys once and never resurrect a device-only session.
removeKey('accounts');
removeKey('session');

function readLicense(): StoredLicense | null {
  return readJSON<StoredLicense | null>(LICENSE_KEY, null);
}

const OFFLINE_GRACE_MS = 30 * 24 * 60 * 60 * 1000;

function readCachedEntitlement(): CachedEntitlement | null {
  const cached = readJSON<CachedEntitlement | null>(ENTITLEMENT_KEY, null);
  if (!cached || !isPlanCode(cached.plan) || !cached.checkedAt) return null;
  if (cached.expiresAt) {
    if (Date.parse(cached.expiresAt) < Date.now()) return null;
    return cached;
  }
  // A key without an expiry still has to check in once a month; otherwise
  // blocking the desk would keep Pro forever.
  if (Date.now() - Date.parse(cached.checkedAt) > OFFLINE_GRACE_MS) return null;
  return cached;
}

function cacheEntitlement(entitlement: Entitlement): void {
  const plan = isPlanCode(entitlement.plan) ? entitlement.plan : 'FR';
  if (plan === 'FR') {
    removeKey(ENTITLEMENT_KEY);
    return;
  }
  writeJSON(ENTITLEMENT_KEY, {
    plan,
    key: entitlement.key,
    email: entitlement.email,
    expiresAt: entitlement.expires_at_exact || entitlement.expires_at || null,
    admin: entitlement.is_admin,
    checkedAt: new Date().toISOString(),
  } satisfies CachedEntitlement);
}

interface PlanResolution {
  plan: PlanTier;
  code: ScalmoPlanCode | null;
  name: string;
  expires: string | null;
  admin: boolean;
  needsCode: boolean;
  suspended: string | null;
}

function resolvePlan(entitlement: Entitlement): PlanResolution {
  const code = isPlanCode(entitlement.plan) ? entitlement.plan : 'FR';
  const needsCode = Boolean(entitlement.needs_code);
  const suspended = entitlement.suspended ? entitlement.message || 'This account is on hold.' : null;
  const paid = PLAN_META[code].pro && !needsCode && !suspended;
  return {
    plan: paid ? 'pro' : 'free',
    code,
    name: PLAN_META[code].name,
    expires: entitlement.expires_at_exact || entitlement.expires_at || null,
    admin: Boolean(entitlement.is_admin),
    needsCode,
    suspended,
  };
}

function offlinePlan(): PlanResolution {
  const cached = readCachedEntitlement();
  const offlineLicense = readLicense();
  if (offlineLicense && (!offlineLicense.payload.exp || Date.parse(offlineLicense.payload.exp) > Date.now())) {
    return {
      plan: 'pro',
      code: 'LF',
      name: 'Offline licence',
      expires: offlineLicense.payload.exp ?? null,
      admin: false,
      needsCode: false,
      suspended: null,
    };
  }
  if (cached) {
    const meta = PLAN_META[cached.plan];
    return {
      plan: meta.pro ? 'pro' : 'free',
      code: cached.plan,
      name: meta.name,
      expires: cached.expiresAt ?? null,
      admin: Boolean(cached.admin),
      needsCode: false,
      suspended: null,
    };
  }
  return { plan: 'free', code: 'FR', name: 'Free', expires: null, admin: false, needsCode: false, suspended: null };
}

export const useSession = create<SessionState>((set, get) => ({
  status: 'loading',
  cloudReady: supabaseConfigured,
  user: null,
  plan: 'free',
  planCode: null,
  planName: 'Free',
  admin: false,
  needsCode: false,
  suspended: null,
  offline: false,
  entitlementAt: null,
  license: null,
  planExpires: null,
  whatsapp: null,
  whatsappVerified: false,
  error: null,

  init: async () => {
    const license = readLicense();
    // Browser QA (Vite dev only) can open the studio without a cloud account.
    // Production builds never take this branch: import.meta.env.DEV is false.
    if (import.meta.env.DEV && typeof localStorage !== 'undefined' && localStorage.getItem('scalmo:qa') === '1') {
      set({
        status: 'authenticated',
        user: { id: 'qa-reviewer', email: 'qa@scalmo.local', name: 'QA Reviewer' },
        plan: 'pro',
        planCode: 'LF',
        planName: 'Pro',
        admin: localStorage.getItem('scalmo:qa-admin') === '1',
        offline: true,
        license,
      });
      return;
    }
    if (supabase) {
      try {
        const { data } = await supabase.auth.getSession();
        const session = data.session;
        if (session?.user) {
          const user: AuthUser = {
            id: session.user.id,
            email: session.user.email || '',
            name: (session.user.user_metadata?.full_name as string) || session.user.email?.split('@')[0] || 'Member',
            avatar: (session.user.user_metadata?.avatar as string) || '',
            createdAt: session.user.created_at,
          };
          const factor = await twoFactorStatus().catch(() => null);
          if (factor?.enabled) {
            set({ status: 'twofactor', user, license });
            return;
          }
          set({ status: 'authenticated', user, license });
          await get().refreshEntitlement();
          return;
        }
      } catch {
        /* fall through to anonymous */
      }
    }

    set({ status: 'anonymous', plan: 'free', planCode: null, planName: 'Free', license, user: null });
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
              : /banned|suspend/i.test(error.message)
                ? 'This account is on hold. Message +880 1887-799071 on WhatsApp.'
                : /abort|timeout|fetch|network/i.test(error.message)
                  ? 'Could not reach the account service. Check your connection and try again.'
                  : error.message;
        return { ok: false, message };
      }
      const authUser = data.user;
      if (!authUser) return { ok: false, message: 'Sign in did not complete.' };
      const user: AuthUser = {
        id: authUser.id,
        email: authUser.email || cleanEmail,
        name: (authUser.user_metadata?.full_name as string) || cleanEmail.split('@')[0],
        avatar: (authUser.user_metadata?.avatar as string) || '',
        createdAt: authUser.created_at,
      };
      const license = get().license ?? readLicense();
      const factor = await twoFactorStatus().catch(() => null);
      if (factor?.enabled) {
        set({ status: 'twofactor', user, license, error: null });
        return { ok: true, twoFactor: true };
      }
      set({ status: 'authenticated', user, license, error: null });
      await get().refreshEntitlement();
      return { ok: true };
    }

    return { ok: false, message: 'The account service is unavailable. Check your connection and try again.' };
  },

  signUp: async (email, password, name) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) return { ok: false, message: 'Enter a valid email address.' };
    if (password.length < 8) return { ok: false, message: 'Use at least 8 characters.' };

    if (supabase) {
      // Keep the avatar renderer out of the initial bundle; it is only needed
      // once, when a new account is created.
      const { avatarFor } = await import('../lib/avatar');
      const avatar = avatarFor(crypto.randomUUID(), 192);
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: `${WEB_URL}/?confirmed=1#/auth`,
          data: {
            full_name: name.trim() || cleanEmail.split('@')[0],
            avatar,
          },
        },
      });
      if (error) {
        const message = /already registered/i.test(error.message)
          ? 'An account with this email already exists.'
          : /abort|timeout|fetch|network/i.test(error.message)
            ? 'Could not reach the account service. Check your connection and try again.'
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
        avatar,
      };
      set({ status: 'authenticated', user });
      await get().refreshEntitlement();
      return { ok: true };
    }

    return { ok: false, message: 'The account service is unavailable. Check your connection and try again.' };
  },

  signOut: async () => {
    // Clear the cached licence first. A slow or unreachable auth server must
    // never leave the app looking signed in after the user presses Sign out.
    removeKey(ENTITLEMENT_KEY);
    set({
      status: 'anonymous',
      user: null,
      plan: 'free',
      planCode: null,
      planName: 'Free',
      planExpires: null,
      whatsapp: null,
      whatsappVerified: false,
      admin: false,
      needsCode: false,
      suspended: null,
      offline: false,
      entitlementAt: null,
    });
    if (supabase) {
      await Promise.race([
        supabase.auth.signOut({ scope: 'local' }).catch(() => undefined),
        new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
      ]);
    }
  },

  requestReset: async (email) => {
    const cleanEmail = email.trim().toLowerCase();
    if (supabase) {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, { redirectTo: RESET_URL });
      if (error) {
        return {
          ok: false,
          message: /abort|timeout|fetch|network/i.test(error.message)
            ? 'Could not reach the account service. Check your connection and try again.'
            : error.message,
        };
      }
      return { ok: true, message: 'If that email exists, a reset link is on its way.' };
    }
    return { ok: false, message: 'The account service is unavailable. Check your connection and try again.' };
  },

  updateProfile: async (patch, currentPassword) => {
    const current = get().user;
    if (!current) return { ok: false, message: 'Sign in first.' };
    const name = patch.name?.trim();
    const email = patch.email?.trim().toLowerCase();
    if (name !== undefined && name.length < 2) return { ok: false, message: 'Use at least two characters for your name.' };
    if (email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return { ok: false, message: 'Enter a valid email address.' };
    }
    if (email && email !== current.email && (!currentPassword || !currentPassword.trim())) {
      return { ok: false, message: 'Enter your current password to change the email.' };
    }
    if (supabase) {
      if (email && email !== current.email) {
        const reauth = await supabase.auth.signInWithPassword({ email: current.email, password: currentPassword ?? '' });
        if (reauth.error) return { ok: false, message: 'Current password is incorrect.' };
      }
      const avatar = patch.avatar?.trim();
      const { data, error } = await supabase.auth.updateUser({
        ...(email && email !== current.email ? { email } : {}),
        data: { ...(name ? { full_name: name } : {}), ...(avatar ? { avatar } : {}) },
      });
      if (error) return { ok: false, message: error.message };
      const nextUser: AuthUser = {
        ...current,
        name: name || current.name,
        email: data.user?.email || current.email,
        avatar: avatar || current.avatar,
      };
      set({ user: nextUser });
      return {
        ok: true,
        message: email && email !== current.email
          ? 'Confirmation sent. Open the link in your new inbox to finish the change.'
          : 'Profile updated.',
      };
    }
    return { ok: false, message: 'The account service is unavailable. Check your connection and try again.' };
  },

  changePassword: async (current, next) => {
    if (next.length < 8) return { ok: false, message: 'Use at least 8 characters.' };
    if (supabase) {
      const email = get().user?.email;
      if (!email) return { ok: false, message: 'Sign in first.' };
      if (!current.trim()) return { ok: false, message: 'Enter your current password.' };
      const reauth = await supabase.auth.signInWithPassword({ email, password: current });
      if (reauth.error) return { ok: false, message: 'Current password is incorrect.' };
      const { error } = await supabase.auth.updateUser({ password: next });
      if (error) return { ok: false, message: error.message };
      return { ok: true, message: 'Password updated.' };
    }
    return { ok: false, message: 'The account service is unavailable. Check your connection and try again.' };
  },

  refreshEntitlement: async () => {
    if (!cloudLicensing()) return null;
    try {
      const entitlement = await checkEntitlement();
      const resolved = resolvePlan(entitlement);
      if (resolved.plan === 'pro') cacheEntitlement(entitlement);
      set({
        plan: resolved.plan,
        planCode: resolved.code,
        planName: resolved.name,
        planExpires: resolved.expires,
        whatsapp: entitlement.whatsapp ?? null,
        whatsappVerified: Boolean(entitlement.whatsapp_verified),
        admin: resolved.admin,
        needsCode: resolved.needsCode,
        suspended: resolved.suspended,
        offline: false,
        entitlementAt: new Date().toISOString(),
        license: get().license ?? readLicense(),
        error: null,
      });
      return entitlement;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The licence desk could not be reached.';
      if (/on hold|removed by the owner|account was removed/i.test(message)) {
        removeKey(ENTITLEMENT_KEY);
        set({
          plan: 'free',
          planCode: 'FR',
          planName: 'Free',
          planExpires: null,
          whatsapp: null,
          whatsappVerified: false,
          admin: false,
          needsCode: false,
          suspended: message,
          offline: false,
          error: message,
        });
        return null;
      }
      const offline = offlinePlan();
      set({
        plan: offline.plan,
        planCode: offline.code,
        planName: offline.name,
        planExpires: offline.expires,
        admin: offline.admin,
        offline: true,
        error: message,
      });
      return null;
    }
  },

  refreshPlan: async () => {
    if (supabase && get().user) await get().refreshEntitlement();
  },

  completeTwoFactor: async (code) => {
    if (!supabase) return { ok: false, message: 'The account service is unavailable. Check your connection and try again.' };
    if (!/^\d{6}$/.test(code.trim())) return { ok: false, message: 'Enter the six digits from your authenticator.' };
    try {
      const result = await consumeCode(code);
      if (!result.ok) return { ok: false, message: result.message || 'That code did not match.' };
      set({ status: 'authenticated' });
      await get().refreshEntitlement();
      return { ok: true, message: result.message || 'Verified.' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'The code could not be checked.' };
    }
  },

  verifyStepUp: async (code) => {
    if (!supabase) return { ok: false, message: 'The account service is unavailable. Check your connection and try again.' };
    if (!/^\d{6}$/.test(code.trim())) return { ok: false, message: 'Enter the six digits from your authenticator.' };
    try {
      const result = await consumeCode(code);
      if (!result.ok) return { ok: false, message: result.message || 'That code did not match.' };
      await get().refreshEntitlement();
      return { ok: true, message: result.message || 'Verified.' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'The code could not be checked.' };
    }
  },

  activateLicense: async (key) => {
    const trimmed = key.trim();
    if (!trimmed) return { ok: false, message: 'Paste the key the seller sent you.' };

    if (licenseConfigured && trimmed.startsWith('SM1.')) {
      const offline = await verifyLicenseKey(trimmed);
      if (!offline.ok || !offline.payload) return { ok: false, message: offline.message };
      const stored: StoredLicense = { key: trimmed, payload: offline.payload };
      writeJSON(LICENSE_KEY, stored);
      set({ license: stored, plan: 'pro', planCode: 'LF', planName: 'Offline licence', planExpires: offline.payload.exp ?? null });
      return { ok: true, message: 'Pro activated on this device with a signed key.' };
    }

    if (supabase && get().status === 'authenticated') {
      try {
        const result = await activateScalmoKey(trimmed);
        if (!result.ok) return { ok: false, message: result.message || 'That key could not be activated.' };
        await get().refreshEntitlement();
        const code = isPlanCode(result.plan) ? result.plan : 'FR';
        return {
          ok: true,
          message: `${PLAN_META[code].name} activated on this PC.`,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'That key could not be activated.';
        return { ok: false, message };
      }
    }

    const result = await verifyLicenseKey(trimmed);
    if (!result.ok || !result.payload) return { ok: false, message: result.message };
    const stored: StoredLicense = { key: trimmed, payload: result.payload };
    writeJSON(LICENSE_KEY, stored);
    set({ license: stored, plan: 'pro', planCode: 'LF', planName: 'Offline licence', planExpires: result.payload.exp ?? null });
    return { ok: true, message: 'Pro activated on this device.' };
  },

  deactivateLicense: async () => {
    removeKey(LICENSE_KEY);
    set({ license: null });
    await get().refreshPlan();
  },

  bindDevice: async () => {
    try {
      const result = await registerScalmoDevice();
      if (!result.ok) return { ok: false, message: result.message || 'This PC could not be bound.' };
      await get().refreshEntitlement();
      return { ok: true, message: result.rebound ? 'This PC now holds the Windows slot.' : 'This PC is bound to your account.' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'This PC could not be bound.' };
    }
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
