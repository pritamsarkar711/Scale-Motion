import { create } from 'zustand';
import { avatarFor } from '../lib/avatar';
import { derivePassword, readJSON, removeKey, sha256Hex, writeJSON } from '../lib/storage';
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
  unregisterDevice as unregisterScalmoDevice,
  type Entitlement,
  twoFactorStatus,
  type ScalmoPlanCode,
} from '../lib/scalmo';

export type PlanTier = 'free' | 'pro';
export type AuthMode = 'cloud' | 'local';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  /** DiceBear portrait generated once when the account is created. */
  avatar?: string;
  createdAt?: string;
}

interface LocalAccount extends AuthUser {
  salt: string;
  hash: string;
  plan: PlanTier;
}

function avatarForUser(user: AuthUser): string {
  return user.avatar || avatarFor(user.id || user.email || user.name, 192);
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
  mode: AuthMode;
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
  updateProfile: (patch: { name?: string; email?: string }, currentPassword?: string) => Promise<{ ok: boolean; message: string }>;
  refreshPlan: () => Promise<void>;
  refreshEntitlement: () => Promise<Entitlement | null>;
  completeTwoFactor: (code: string) => Promise<{ ok: boolean; message: string }>;
  verifyStepUp: (code: string) => Promise<{ ok: boolean; message: string }>;
  activateLicense: (key: string, force?: boolean) => Promise<{ ok: boolean; message: string }>;
  deactivateLicense: () => Promise<void>;
  bindDevice: (force?: boolean) => Promise<{ ok: boolean; message: string }>;
  unbindDevice: () => Promise<{ ok: boolean; message: string }>;
  setPlanLocal: (tier: PlanTier) => void;
}

const SESSION_KEY = 'session';
const ACCOUNTS_KEY = 'accounts';
const LICENSE_KEY = 'license';
const ENTITLEMENT_KEY = 'scalmo.entitlement';

const RESET_URL =
  (import.meta.env.VITE_RESET_URL as string | undefined)?.trim() || 'https://scalmo.vercel.app/auth/reset';

function readAccounts(): LocalAccount[] {
  return readJSON<LocalAccount[]>(ACCOUNTS_KEY, []);
}

function writeAccounts(accounts: LocalAccount[]): void {
  writeJSON(ACCOUNTS_KEY, accounts);
}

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
  return { plan: 'free', code: 'FR', name: 'Trial', expires: null, admin: false, needsCode: false, suspended: null };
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
  planCode: null,
  planName: 'Trial',
  admin: false,
  needsCode: false,
  suspended: null,
  offline: false,
  entitlementAt: null,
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
            avatar:
              (session.user.user_metadata?.avatar as string) ||
              avatarFor(session.user.id || session.user.email || 'Scalmo', 192),
            createdAt: session.user.created_at,
          };
          const factor = await twoFactorStatus().catch(() => null);
          if (factor?.enabled) {
            set({ status: 'twofactor', mode: 'cloud', user, license });
            return;
          }
          set({ status: 'authenticated', mode: 'cloud', user, license });
          await get().refreshEntitlement();
          return;
        }
      } catch {
        /* fall through to anonymous */
      }
      set({ status: 'anonymous', mode: 'cloud', plan: 'free', planCode: null, planName: 'Trial', license, user: null });
      return;
    }

    const stored = readJSON<AuthUser | null>(SESSION_KEY, null);
    if (stored) {
      const account = readAccounts().find((a) => a.id === stored.id);
      const user = { ...stored, avatar: avatarForUser(stored) };
      writeJSON(SESSION_KEY, user);
      set({
        status: 'authenticated',
        mode: 'local',
        user,
        plan: effectivePlan('local', account?.plan ?? 'free', license),
        planCode: (account?.plan ?? 'free') === 'pro' ? 'LF' : 'FR',
        planName: (account?.plan ?? 'free') === 'pro' ? 'Lifetime' : 'Trial',
        license,
        error: null,
      });
      return;
    }
    set({ status: 'anonymous', mode: 'local', plan: 'free', planCode: 'FR', planName: 'Trial', license, user: null });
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
                : error.message;
        return { ok: false, message };
      }
      const authUser = data.user;
      if (!authUser) return { ok: false, message: 'Sign in did not complete.' };
      const user: AuthUser = {
        id: authUser.id,
        email: authUser.email || cleanEmail,
        name: (authUser.user_metadata?.full_name as string) || cleanEmail.split('@')[0],
        avatar:
          (authUser.user_metadata?.avatar as string) ||
          avatarFor(authUser.id || cleanEmail, 192),
        createdAt: authUser.created_at,
      };
      const license = get().license ?? readLicense();
      const factor = await twoFactorStatus().catch(() => null);
      if (factor?.enabled) {
        set({ status: 'twofactor', mode: 'cloud', user, license, error: null });
        return { ok: true, twoFactor: true };
      }
      set({ status: 'authenticated', mode: 'cloud', user, license, error: null });
      await get().refreshEntitlement();
      return { ok: true };
    }

    const accounts = readAccounts();
    const account = accounts.find((a) => a.email === cleanEmail);
    if (!account) return { ok: false, message: 'No account exists for this email.' };
    const hash = await derivePassword(password, account.salt);
    if (hash !== account.hash) return { ok: false, message: 'Email or password is incorrect.' };
    const user: AuthUser = {
      id: account.id,
      email: account.email,
      name: account.name,
      avatar: account.avatar || avatarFor(account.id, 192),
      createdAt: account.createdAt,
    };
    writeJSON(SESSION_KEY, user);
    const license = get().license ?? readLicense();
    set({
      status: 'authenticated',
      mode: 'local',
      user,
      plan: effectivePlan('local', account.plan, license),
      planCode: account.plan === 'pro' ? 'LF' : 'FR',
      planName: account.plan === 'pro' ? 'Lifetime' : 'Trial',
      error: null,
    });
    return { ok: true };
  },

  signUp: async (email, password, name) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) return { ok: false, message: 'Enter a valid email address.' };
    if (password.length < 8) return { ok: false, message: 'Use at least 8 characters.' };

    if (supabase) {
      const avatar = avatarFor(crypto.randomUUID(), 192);
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            full_name: name.trim() || cleanEmail.split('@')[0],
            avatar,
          },
        },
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
        avatar,
      };
      set({ status: 'authenticated', mode: 'cloud', user });
      await get().refreshEntitlement();
      return { ok: true };
    }

    const accounts = readAccounts();
    if (accounts.some((a) => a.email === cleanEmail)) {
      return { ok: false, message: 'An account with this email already exists on this device.' };
    }
    const salt = crypto.randomUUID();
    const hash = await derivePassword(password, salt);
    const id = crypto.randomUUID();
    const account: LocalAccount = {
      id,
      email: cleanEmail,
      name: name.trim() || cleanEmail.split('@')[0],
      avatar: avatarFor(id, 192),
      salt,
      hash,
      plan: 'free',
      createdAt: new Date().toISOString(),
    };
    writeAccounts([...accounts, account]);
    const user: AuthUser = {
      id: account.id,
      email: account.email,
      name: account.name,
      avatar: account.avatar || avatarFor(account.id, 192),
      createdAt: account.createdAt,
    };
    writeJSON(SESSION_KEY, user);
    set({ status: 'authenticated', mode: 'local', user, plan: 'free', planCode: 'FR', planName: 'Trial', error: null });
    return { ok: true, message: 'Account created. This is an offline account on this device.' };
  },

  signOut: async () => {
    if (supabase) await supabase.auth.signOut().catch(() => undefined);
    removeKey(SESSION_KEY);
    removeKey(ENTITLEMENT_KEY);
    set({
      status: 'anonymous',
      user: null,
      plan: 'free',
      planCode: null,
      planName: 'Trial',
      planExpires: null,
      admin: false,
      needsCode: false,
      suspended: null,
      offline: false,
      entitlementAt: null,
    });
  },

  requestReset: async (email) => {
    const cleanEmail = email.trim().toLowerCase();
    if (supabase) {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, { redirectTo: RESET_URL });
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
    if (supabase && get().mode === 'cloud') {
      if (email && email !== current.email) {
        const reauth = await supabase.auth.signInWithPassword({ email: current.email, password: currentPassword ?? '' });
        if (reauth.error) return { ok: false, message: 'Current password is incorrect.' };
      }
      const { data, error } = await supabase.auth.updateUser({
        ...(email && email !== current.email ? { email } : {}),
        data: { ...(name ? { full_name: name } : {}) },
      });
      if (error) return { ok: false, message: error.message };
      const nextUser: AuthUser = {
        ...current,
        name: name || current.name,
        email: data.user?.email || current.email,
        avatar: current.avatar,
      };
      set({ user: nextUser });
      return {
        ok: true,
        message: email && email !== current.email
          ? 'Confirmation sent. Open the link in your new inbox to finish the change.'
          : 'Profile updated.',
      };
    }
    const accounts = readAccounts();
    const index = accounts.findIndex((account) => account.id === current.id);
    if (index < 0) return { ok: false, message: 'This account is no longer on this device.' };
    if (email && email !== current.email) {
      if (accounts.some((account, i) => i !== index && account.email === email)) {
        return { ok: false, message: 'That email is already used on this device.' };
      }
      const hash = await derivePassword(currentPassword ?? '', accounts[index].salt);
      if (hash !== accounts[index].hash) return { ok: false, message: 'Current password is incorrect.' };
      accounts[index] = { ...accounts[index], email };
    }
    if (name) accounts[index] = { ...accounts[index], name };
    writeAccounts(accounts);
    const nextUser = { ...current, name: name || current.name, email: email || current.email };
    writeJSON(SESSION_KEY, nextUser);
    set({ user: nextUser });
    return { ok: true, message: 'Profile updated.' };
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
          planName: 'Trial',
          planExpires: null,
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
    const state = get();
    if (state.mode === 'cloud' && supabase && state.user) {
      await get().refreshEntitlement();
      return;
    }
    if (state.mode === 'local' && state.user) {
      const account = readAccounts().find((a) => a.id === state.user?.id);
      const license = state.license ?? readLicense();
      set({
        plan: effectivePlan('local', account?.plan ?? 'free', license),
        planCode: (account?.plan ?? 'free') === 'pro' ? 'LF' : 'FR',
        planName: (account?.plan ?? 'free') === 'pro' ? 'Lifetime' : 'Trial',
        license,
      });
    }
  },

  completeTwoFactor: async (code) => {
    if (!supabase) return { ok: false, message: 'Cloud sign-in is not configured in this build.' };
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
    if (!supabase) return { ok: false, message: 'Cloud sign-in is not configured in this build.' };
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

  activateLicense: async (key, force = false) => {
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
        const result = await activateScalmoKey(trimmed, { force });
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

  bindDevice: async (force = false) => {
    try {
      const result = await registerScalmoDevice(force);
      if (!result.ok) return { ok: false, message: result.message || 'This PC could not be bound.' };
      await get().refreshEntitlement();
      return { ok: true, message: result.rebound ? 'This PC now holds the Windows slot.' : 'This PC is bound to your account.' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'This PC could not be bound.' };
    }
  },

  unbindDevice: async () => {
    try {
      const result = await unregisterScalmoDevice();
      if (!result.ok) return { ok: false, message: result.message || 'The device could not be released.' };
      await get().refreshEntitlement();
      return { ok: true, message: 'This PC released the Windows slot.' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'The device could not be released.' };
    }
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
