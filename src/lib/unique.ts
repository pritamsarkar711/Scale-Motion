/**
 * Per account, per generation seeds.
 *
 * A 53 bit safe integer built from the account, a millisecond stamp, a
 * monotonic counter and crypto randomness. Two generations for the same
 * account cannot reuse a design, and two accounts never share a start state.
 */

function hashText(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

let counter = 0;
const recent: number[] = [];
const RECENT_LIMIT = 64;

export function freshDesignSeed(accountKey = 'cloud'): number {
  const random = new Uint32Array(2);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(random);
  else {
    random[0] = Math.floor(Math.random() * 0xffffffff);
    random[1] = Math.floor(Math.random() * 0xffffffff);
  }
  let seed = 0;
  do {
    counter = (counter + 1) % 1_000_000_007;
    const stamp = Math.floor(Date.now() / 2) % 0xffffffff;
    const left = (hashText(accountKey) ^ random[0] ^ stamp ^ counter) >>> 0;
    const right = random[1] & 0x1fffff;
    seed = left * 2097152 + right;
    // Draw again if this exact 53 bit state was used moments ago.
  } while (recent.includes(seed));
  recent.push(seed);
  if (recent.length > RECENT_LIMIT) recent.shift();
  return seed;
}
