/**
 * Per account, per generation design identity.
 *
 * Three layers keep repeat runs from looking alike:
 *  1. a 53 bit seed built from the account, a persisted sequence counter, the
 *     clock and crypto randomness;
 *  2. a short account-scoped history of composition fingerprints, so a new
 *     seed is drawn if a recipe would repeat;
 *  3. a stable device identity for signed-out visitors, so guests on the same
 *     browser do not inherit each other's artwork.
 *
 * The history is local to the browser because the studio is offline-first.
 * Account keys are hashed before they touch storage.
 */

function hashText(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const memory = new Map<string, string>();

function readStorage(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const value = window.localStorage.getItem(key);
      if (value !== null) return value;
    }
  } catch {
    /* storage can be denied in private windows */
  }
  return memory.get(key) ?? null;
}

function writeStorage(key: string, value: string): void {
  memory.set(key, value);
  try {
    if (typeof window !== 'undefined' && window.localStorage) window.localStorage.setItem(key, value);
  } catch {
    /* an in-memory counter still guarantees uniqueness for this session */
  }
}

const COUNTER_KEY = 'scale-motion.design-sequence.v1';
let counter = 0;
let counterLoaded = false;

function nextSequence(): number {
  if (!counterLoaded) {
    counterLoaded = true;
    const stored = Number(readStorage(COUNTER_KEY));
    counter = Number.isFinite(stored) ? Math.max(0, Math.trunc(stored)) : 0;
  }
  counter = (counter + 1) % 2_000_000_011;
  writeStorage(COUNTER_KEY, String(counter));
  return counter;
}

const recent: number[] = [];
const RECENT_LIMIT = 128;

export function freshDesignSeed(accountKey = 'cloud'): number {
  const random = new Uint32Array(2);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(random);
  else {
    random[0] = Math.floor(Math.random() * 0xffffffff);
    random[1] = Math.floor(Math.random() * 0xffffffff);
  }
  let seed = 0;
  do {
    const sequence = nextSequence();
    // Microseconds keep two rapid generations apart even when the clock has
    // millisecond granularity and crypto is unavailable.
    const stamp = Math.floor((typeof performance !== 'undefined' ? performance.now() : Date.now()) * 1000) % 0xffffffff;
    const left = (hashText(`${accountKey}:${sequence}`) ^ random[0] ^ stamp) >>> 0;
    const right = random[1] & 0x1fffff;
    seed = left * 2097152 + right;
    // Draw again if this exact 53 bit state was used moments ago.
  } while (recent.includes(seed));
  recent.push(seed);
  if (recent.length > RECENT_LIMIT) recent.shift();
  return seed;
}

/* ------------------------------------------------------------- identity */

function makeDeviceKey(): string {
  const random = new Uint32Array(2);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(random);
  else {
    random[0] = Math.floor(Math.random() * 0xffffffff);
    random[1] = Math.floor(Math.random() * 0xffffffff);
  }
  return `device-${random[0].toString(36)}-${random[1].toString(36)}`;
}

/**
 * A stable account scope for design history. Signed-in accounts use their id
 * (or e-mail), while visitors get a persistent device identity instead of a
 * shared "guest" bucket.
 */
export function designAccountKey(userKey?: string | null): string {
  const clean = (userKey ?? '').trim();
  if (clean && clean !== 'guest') return `account:${clean.toLowerCase()}`;
  const key = 'scale-motion.device-id.v1';
  const stored = readStorage(key);
  if (stored) return `visitor:${stored}`;
  const created = makeDeviceKey();
  writeStorage(key, created);
  return `visitor:${created}`;
}

/* ------------------------------------------------------- uniqueness claims */

export interface DesignClaim {
  seed: number;
  signature: string;
  /** How many candidate seeds were rejected as a repeat. */
  attempts: number;
}

const HISTORY_LIMIT = 180;

function historyKey(accountKey: string, kind: string): string {
  return `scale-motion.design-history.v1:${kind}:${hashText(accountKey).toString(36)}`;
}

function readHistory(accountKey: string, kind: string): string[] {
  const raw = readStorage(historyKey(accountKey, kind));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * Draw a seed whose composition signature has not appeared in this account's
 * recent history. `signatureFor` must be deterministic for a seed.
 */
export function claimDesign(
  accountKey: string,
  kind: string,
  signatureFor: (seed: number) => string,
): DesignClaim {
  const history = new Set(readHistory(accountKey, kind));
  let seed = freshDesignSeed(`${accountKey}:${kind}`);
  let signature = signatureFor(seed);
  let attempts = 0;
  while (history.has(signature) && attempts < 96) {
    attempts += 1;
    seed = freshDesignSeed(`${accountKey}:${kind}:retry:${attempts}`);
    signature = signatureFor(seed);
  }
  history.add(signature);
  const next = Array.from(history).slice(-HISTORY_LIMIT);
  writeStorage(historyKey(accountKey, kind), JSON.stringify(next));
  return { seed, signature, attempts };
}

/**
 * Pick a style that has not been used recently for this account, so Shuffle
 * cannot land on the same structure twice in a row even if its random draw
 * happens to collide.
 */
export function pickFreshStyle<T extends string>(
  accountKey: string,
  kind: string,
  options: readonly T[],
): T {
  if (!options.length) throw new Error('No styles available');
  const key = `scale-motion.design-styles.v1:${kind}:${hashText(accountKey).toString(36)}`;
  let used: string[] = [];
  try {
    const parsed = JSON.parse(readStorage(key) ?? '[]') as unknown;
    if (Array.isArray(parsed)) used = parsed.filter((entry): entry is string => typeof entry === 'string');
  } catch {
    used = [];
  }
  const fresh = options.filter((option) => !used.includes(option));
  const pool = fresh.length ? fresh : options;
  const picked = pool[Math.floor(Math.random() * pool.length)];
  used.push(picked);
  writeStorage(key, JSON.stringify(used.slice(-Math.max(1, options.length - 1))));
  return picked;
}
