/**
 * Scalmo licence desk.
 *
 * Scalmo is sold as Scalmo (scalmo.vercel.app): one key, one Windows PC.
 * Sign-in, key activation, the 2FA step-up and the admin desk all run through
 * SECURITY DEFINER functions on the shared Supabase project, so nothing about
 * the plan is trusted from the client.
 */

import { supabase } from './supabase';
import { DEVICE_PLATFORM, deviceId, deviceLabel } from './device';

export type ScalmoPlanCode = 'FR' | 'ST' | 'PR' | 'LF';

export interface PlanMeta {
  name: string;
  blurb: string;
  pro: boolean;
  price: string;
  cadence: string;
}

export const PLAN_META: Record<ScalmoPlanCode, PlanMeta> = {
  FR: { name: 'Free', blurb: 'Local tools and 5 daily runs', pro: false, price: 'Tk 0', cadence: 'forever' },
  ST: { name: 'Starter', blurb: '4K video and 8K images', pro: true, price: 'Tk 99', cadence: 'per month' },
  PR: { name: 'Pro', blurb: '8K video and 16K images', pro: true, price: 'Tk 249', cadence: 'per month' },
  /** Admin-only entitlement. Never listed for sale to customers. */
  LF: { name: 'Lifetime', blurb: 'Admin only', pro: true, price: '', cadence: 'admin only' },
};

export function isPlanCode(value: unknown): value is ScalmoPlanCode {
  return value === 'FR' || value === 'ST' || value === 'PR' || value === 'LF';
}

export interface Entitlement {
  ok: boolean;
  plan: ScalmoPlanCode;
  message?: string;
  needs_code?: boolean;
  suspended?: boolean;
  key?: string;
  email?: string;
  expires_at?: string | null;
  expires_at_exact?: string | null;
  duration?: string | null;
  is_admin?: boolean;
  two_factor?: boolean;
  active_devices?: number;
  activated_at?: string | null;
  whatsapp?: string | null;
  whatsapp_verified?: boolean;
}

export interface DeviceRow {
  platform: 'android' | 'windows';
  device_id: string;
  device_name: string | null;
  bound_at: string;
}

export interface MintedKey {
  license_key: string;
  plan: ScalmoPlanCode;
  plan_name: string;
  expires_on: string | null;
  expiry_exact: string | null;
  duration_label: string;
  buyer_email?: string | null;
  whatsapp?: string | null;
  duration_days?: number | null;
  duration_hours?: number | null;
}

export interface AdminKeyRow {
  id: number;
  key: string;
  plan_code: ScalmoPlanCode;
  buyer_email: string | null;
  whatsapp: string | null;
  claimed_email: string | null;
  claimed: boolean;
  revoked: boolean;
  expired: boolean;
  activation_count: number;
  duration_label: string | null;
  note: string | null;
  revoke_reason: string | null;
  issued_on: string | null;
  expires_on: string | null;
  expires_at_exact: string | null;
  whatsapp_verified: boolean;
  verified_at: string | null;
  duration_days: number | null;
  duration_hours: number | null;
  android_device: string;
  windows_device: string;
}

export interface AdminAccountRow {
  user_id: string;
  email: string;
  suspended: boolean;
  suspended_until: string | null;
  two_factor: boolean;
  two_factor_pending: boolean;
  moderation_note: string | null;
  joined_on: string;
  last_seen: string | null;
  devices: number;
  device_rows: { platform: string; device: string; name: string | null }[];
  key: string | null;
  plan: ScalmoPlanCode | null;
  expires_at: string | null;
  activated_at: string | null;
  whatsapp: string | null;
  whatsapp_verified: boolean;
  strikes: number;
}

export interface ModerationEntry {
  action: string;
  email: string | null;
  reason: string | null;
  at: string;
}

export interface TwoFactorStatus {
  ok: boolean;
  enabled: boolean;
  pending: boolean;
  friendly_name: string | null;
  verified_at: string | null;
  note: string | null;
  step_up: boolean;
  message?: string;
}

export interface Enrolment {
  ok: boolean;
  secret: string;
  uri: string;
  issuer: string;
  label: string;
  message: string;
}

export function cloudLicensing(): boolean {
  return Boolean(supabase);
}

function db() {
  if (!supabase) {
    throw new Error('The account service is unavailable. Check your connection and try again.');
  }
  return supabase;
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/** Reads the plan, key, expiry, 2FA state and admin flag for the signed-in user. */
export async function checkEntitlement(): Promise<Entitlement> {
  const data = await rpc<Entitlement>('scalmo_check_entitlement');
  return { ...data, plan: isPlanCode(data?.plan) ? data.plan : 'FR' };
}

/**
 * Claims a key for the signed-in account and binds this PC to the Windows slot.
 * The server refuses keys that were never issued, cancelled, expired or already
 * claimed by somebody else, and it refuses to steal another account's device.
 */
export async function activateKey(key: string): Promise<{ ok: boolean; plan?: ScalmoPlanCode; message?: string; device_limit?: number }> {
  return rpc('scalmo_activate', {
    p_key: key.trim().toUpperCase(),
    p_platform: DEVICE_PLATFORM,
    p_device: deviceId(),
  });
}

export async function registerDevice(): Promise<{ ok: boolean; message?: string; rebound?: boolean }> {
  return rpc('scalmo_register_device', {
    p_platform: DEVICE_PLATFORM,
    p_device_id: deviceId(),
    p_device_name: deviceLabel(),
    p_force: false,
  });
}

export async function unregisterDevice(): Promise<{ ok: boolean; message?: string }> {
  return rpc('scalmo_unregister_device', { p_platform: DEVICE_PLATFORM, p_device_id: deviceId() });
}

export async function listDevices(): Promise<DeviceRow[]> {
  const { data, error } = await db()
    .from('scalmo_devices')
    .select('platform, device_id, device_name, bound_at')
    .order('bound_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as DeviceRow[];
}

export async function twoFactorStatus(): Promise<TwoFactorStatus> {
  return rpc('scalmo_2fa_status');
}

export async function enroll2fa(password: string, friendlyName = 'Authenticator'): Promise<Enrolment> {
  return rpc('scalmo_2fa_enroll', { p_password: password, p_friendly_name: friendlyName });
}

export async function activate2fa(code: string): Promise<{ ok: boolean; message: string }> {
  return rpc('scalmo_2fa_activate', { p_code: code.trim() });
}

export async function consumeCode(code: string): Promise<{ ok: boolean; message: string }> {
  return rpc('scalmo_2fa_consume', { p_code: code.trim() });
}

export async function disable2fa(code: string, password: string): Promise<{ ok: boolean; message: string }> {
  return rpc('scalmo_2fa_disable', { p_code: code.trim(), p_password: password });
}

export async function adminListKeys(query = '', limit = 80): Promise<AdminKeyRow[]> {
  const data = await rpc<{ ok: boolean; keys: AdminKeyRow[] }>('scalmo_admin_list_keys', { p_query: query, p_limit: limit });
  return data.keys ?? [];
}

export async function adminListAccounts(query = '', limit = 80): Promise<AdminAccountRow[]> {
  const data = await rpc<{ ok: boolean; accounts: AdminAccountRow[] }>('scalmo_admin_list_accounts', { p_query: query, p_limit: limit });
  return data.accounts ?? [];
}

export async function adminModerationLog(limit = 25): Promise<ModerationEntry[]> {
  const data = await rpc<{ ok: boolean; entries: ModerationEntry[] }>('scalmo_admin_moderation_log', { p_limit: limit });
  return data.entries ?? [];
}

export async function adminSuspend(account: string, days = 7, reason = 'Suspicious activity') {
  return rpc<{ ok: boolean; message: string }>('scalmo_admin_suspend_account', { p_account: account, p_days: days, p_reason: reason });
}

export async function adminUnsuspend(account: string) {
  return rpc<{ ok: boolean; message: string }>('scalmo_admin_unsuspend_account', { p_account: account });
}

export async function adminReset2fa(account: string, reason = 'Lost authenticator') {
  return rpc<{ ok: boolean; message: string }>('scalmo_admin_reset_2fa', { p_account: account, p_reason: reason });
}

export async function adminRemove(account: string, reason = 'Suspicious activity') {
  return rpc<{ ok: boolean; message: string }>('scalmo_admin_remove_account', { p_account: account, p_reason: reason });
}

export async function adminAssignPlan(account: string, plan: string, days = 30, note = '', hours = 0) {
  return rpc<{ ok: boolean; message: string; plan?: ScalmoPlanCode; expires_at?: string | null }>('scalmo_admin_assign_plan', {
    p_account: account,
    p_plan: plan,
    p_days: days,
    p_note: note || null,
    p_hours: hours,
  });
}

export async function setWhatsapp(number: string) {
  return rpc<{ ok: boolean; whatsapp: string; verified: boolean }>('scalmo_set_whatsapp', { p_number: number });
}

export async function adminVerifyWhatsapp(account: string, number: string | null, verified: boolean) {
  return rpc<{ ok: boolean; message: string }>('scalmo_admin_verify_whatsapp', {
    p_account: account,
    p_number: number,
    p_verified: verified,
  });
}

export async function adminSetKeyRevocation(keyId: number, revoked: boolean, reason = 'Cancelled by owner') {
  return rpc<{ ok: boolean; message: string }>('scalmo_admin_set_key_revocation', {
    p_id: keyId,
    p_revoked: revoked,
    p_reason: reason,
  });
}

export async function mintKey(input: {
  plan: 'trial' | 'starter' | 'pro' | 'lifetime';
  buyerEmail?: string;
  whatsapp?: string;
  days?: number | null;
  hours?: number | null;
  note?: string;
  verified?: boolean;
}): Promise<MintedKey> {
  const rows = await rpc<MintedKey[]>('scalmo_mint_key', {
    p_plan: input.plan,
    p_buyer_email: input.buyerEmail || null,
    p_whatsapp: input.whatsapp || null,
    p_days: input.days ?? null,
    p_hours: input.hours ?? null,
    p_note: input.note || null,
    p_verified: Boolean(input.verified),
  });
  const row = Array.isArray(rows) ? rows[0] : (rows as unknown as MintedKey);
  if (!row) throw new Error('The key was not returned by the desk.');
  return row;
}

export const scalmo = {
  checkEntitlement,
  activateKey,
  registerDevice,
  unregisterDevice,
  listDevices,
  twoFactorStatus,
  enroll2fa,
  activate2fa,
  consumeCode,
  disable2fa,
  adminListKeys,
  adminListAccounts,
  adminModerationLog,
  adminSuspend,
  adminUnsuspend,
  adminReset2fa,
  adminRemove,
  adminSetKeyRevocation,
  adminAssignPlan,
  adminVerifyWhatsapp,
  setWhatsapp,
  mintKey,
  deviceId,
  deviceLabel,
  planMeta: PLAN_META,
};

export default scalmo;
