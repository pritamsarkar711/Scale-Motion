/**
 * This machine's identity for the Scalmo licence desk.
 *
 * The backend keeps one Windows slot per account, so the id has to survive
 * restarts and updates: it is generated once, stored beside the other local
 * settings, and sent as `p_device_id` when a key is activated.
 */

import { readJSON, writeJSON } from './storage';

const DEVICE_KEY = 'scalmo.device.id';

export const DEVICE_PLATFORM = 'windows' as const;

function makeId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `SMW-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

let cached: string | null = null;

export function deviceId(): string {
  if (cached) return cached;
  const stored = readJSON<string>(DEVICE_KEY, '');
  if (typeof stored === 'string' && stored.trim()) {
    cached = stored.trim();
    return cached;
  }
  const next = makeId();
  writeJSON(DEVICE_KEY, next);
  cached = next;
  return next;
}

/** A short, human label for the admin desk and the account's device list. */
export function deviceLabel(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const os = /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'macOS' : /Linux/i.test(ua) ? 'Linux' : 'Desktop';
  return `${os} desktop`;
}
