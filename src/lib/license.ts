/**
 * Offline licence keys.
 *
 * A key is `SM1.<base64url(payload)>.<base64url(signature)>` where the payload
 * is JSON `{ email, plan, exp }` and the signature is Ed25519 over the exact
 * payload bytes. Only the public key ships with the app; the private key stays
 * with the publisher (see scripts/license.mjs).
 */

const PUBLIC_KEY = (import.meta.env.VITE_LICENSE_PUBLIC_KEY as string | undefined)?.trim() || '';

export interface LicensePayload {
  email: string;
  plan: 'pro';
  exp?: string;
}

export const licenseConfigured = Boolean(PUBLIC_KEY);

function b64urlToBytes(value: string): Uint8Array {
  const pad = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4));
  const raw = atob(value.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function decodePayload(segment: string): LicensePayload {
  return JSON.parse(new TextDecoder().decode(b64urlToBytes(segment))) as LicensePayload;
}

async function importPublicKey(): Promise<CryptoKey> {
  const bytes = b64urlToBytes(PUBLIC_KEY);
  return crypto.subtle.importKey('raw', bytes as BufferSource, { name: 'Ed25519' }, false, ['verify']);
}

export async function verifyLicenseKey(key: string): Promise<{ ok: boolean; message: string; payload?: LicensePayload }> {
  if (!licenseConfigured) {
    return { ok: false, message: 'Offline licence keys are not configured in this build.' };
  }
  const parts = key.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'SM1') {
    return { ok: false, message: 'That does not look like a Scale Motion licence key.' };
  }
  try {
    const payloadBytes = b64urlToBytes(parts[1]);
    const signature = b64urlToBytes(parts[2]);
    const publicKey = await importPublicKey();
    const valid = await crypto.subtle.verify('Ed25519', publicKey, signature as BufferSource, payloadBytes as BufferSource);
    if (!valid) return { ok: false, message: 'The licence signature is not valid.' };
    const payload = decodePayload(parts[1]);
    if (payload.exp && Date.parse(payload.exp) < Date.now()) {
      return { ok: false, message: `This licence expired on ${payload.exp}.` };
    }
    return { ok: true, message: 'Licence activated.', payload };
  } catch {
    return { ok: false, message: 'The licence key could not be read.' };
  }
}
