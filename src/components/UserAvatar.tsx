import { useMemo } from 'react';
import clsx from 'clsx';
import { avatarFor } from '../lib/avatar';

export function UserAvatar({
  name,
  avatar,
  size = 28,
  className,
}: {
  name?: string | null;
  avatar?: string | null;
  size?: number;
  className?: string;
}) {
  const seed = name || 'Scalmo';
  const src = useMemo(
    () => avatar || avatarFor(seed, Math.max(64, size * 2)),
    [avatar, seed, size],
  );
  return (
    <img
      className={clsx('avatar-img', className)}
      src={src}
      alt={name ? `${name}'s avatar` : 'Account avatar'}
      width={size}
      height={size}
      style={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flex: '0 0 auto' }}
      draggable={false}
    />
  );
}
