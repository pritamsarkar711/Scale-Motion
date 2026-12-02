/**
 * Illustrated profile avatars.
 *
 * These use the same Lorelei portrait style the app shipped with originally:
 * soft hand-drawn faces rather than the flat geometric marks that replaced
 * them. Every avatar is generated locally from a seed, so the picker is instant
 * and no image requests leave the device.
 */
import { createAvatar, type Style } from '@dicebear/core';
import * as lorelei from '@dicebear/lorelei';

const STYLE = lorelei as unknown as Style<Record<string, unknown>>;

const BACKGROUNDS = [
  'd8e9f2',
  'f3e2d6',
  'e5e1f4',
  'ddeedd',
  'f6e4e4',
  'e2e8ea',
  'f7eeda',
  'e8e2f0',
  'e0eee9',
  'f5e6d8',
];

function hash(value: string): number {
  let state = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    state ^= value.charCodeAt(index);
    state = Math.imul(state, 16777619);
  }
  return state >>> 0;
}

export function avatarChoices(seed: string, count = 50, size = 96): string[] {
  const base = seed || 'scalmo';
  return Array.from({ length: count }, (_, index) =>
    avatarFor(index === 0 ? base : `${base}:${index + 1}`, size),
  );
}

export function avatarFor(seed: string, size = 192): string {
  const value = hash(seed || 'scalmo');
  return createAvatar(STYLE, {
    seed: seed || 'scalmo',
    size,
    radius: 50,
    backgroundColor: [BACKGROUNDS[value % BACKGROUNDS.length]],
    backgroundType: ['solid'],
  }).toDataUri();
}
