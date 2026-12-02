import { useCallback, useState, type SetStateAction } from 'react';

/**
 * In-memory page state for long tools.
 *
 * Leaving Metadata or Image to Vector must not throw away the loaded artwork,
 * the traced document or a result that finishes while another page is open.
 * Values live for the session only; canvases and bitmaps are not serialisable
 * and deliberately stay out of localStorage.
 */
const memory = new Map<string, unknown>();

export function remember(key: string, value: unknown): void {
  memory.set(key, value);
}

export function recall<T>(key: string): T | undefined {
  return memory.get(key) as T | undefined;
}

export function forget(key: string): void {
  memory.delete(key);
}

export function useToolState<T>(key: string, initial: T | (() => T)) {
  const [value, setValue] = useState<T>(() => {
    if (memory.has(key)) return memory.get(key) as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });

  const set = useCallback(
    (next: SetStateAction<T>) => {
      const resolved =
        typeof next === 'function'
          ? (next as (previous: T) => T)(memory.has(key) ? (memory.get(key) as T) : value)
          : next;
      memory.set(key, resolved);
      setValue(resolved);
    },
    [key, value],
  );

  return [value, set] as const;
}
