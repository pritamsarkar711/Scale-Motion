import { createAvatar } from '@dicebear/core';
import * as lorelei from '@dicebear/lorelei';

/**
 * Illustrated portrait generated locally from a stable seed. The SVG is stored
 * with the account, so it looks the same on every device and never depends on
 * a remote avatar service.
 */
const BACKGROUNDS = ['b9dff1', 'd7c9f4', 'f6c9d8', 'f7ddba', 'c9e8d8', 'e2dfd4'];

/** A stable set of portrait options for the account picker. */
export function avatarChoices(seed: string, count = 8, size = 192): string[] {
  const base = seed || 'scalmo';
  return Array.from({ length: count }, (_, index) =>
    index === 0 ? avatarFor(base, size) : avatarFor(`${base}-${index + 1}`, size),
  );
}

export function avatarFor(seed: string, size = 192): string {
  const svg = createAvatar(lorelei, {
    seed: seed || 'scalmo',
    size,
    radius: 50,
    backgroundColor: BACKGROUNDS,
    backgroundType: ['solid'],
    scale: 108,
  }).toString();
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
