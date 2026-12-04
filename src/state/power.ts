/**
 * Power facts for the performance governor.
 *
 * The engine decides *what* to do with a battery reading (see
 * `engine/performance.ts`); this module is the only place that knows where the
 * reading comes from in the desktop shell. It stays a one-way sink: nothing in
 * the UI depends on it, so a machine that reports nothing behaves exactly as it
 * did before the governor existed.
 */
import { applyDesktopPower } from '../engine/performance';
import { desktop } from '../lib/platform';

export interface PowerSnapshot {
  onBattery?: unknown;
}

export function startPowerWatch(): () => void {
  const bridge = desktop?.power;
  if (!bridge) return () => {};
  let disposed = false;
  const apply = (state: PowerSnapshot | null | undefined) => {
    if (disposed || typeof state?.onBattery !== 'boolean') return;
    applyDesktopPower(state.onBattery);
  };
  void bridge.get().then(apply).catch(() => {
    /* Older shells have no power channel; the web API may still answer. */
  });
  const stopSubscription = bridge.onChange(apply);
  return () => {
    disposed = true;
    stopSubscription();
  };
}
