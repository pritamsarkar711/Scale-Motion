/**
 * One heavy job at a time.
 *
 * Model inference, video encoding and full-size tracing each want the GPU, every
 * core and a large share of memory. Running two of them together does not finish
 * twice as fast: they thrash, the resample timeout fires, and on the reference
 * laptop the renderer can be killed with the work of both jobs lost. Nothing in
 * the app governed that — each tool only refused to overlap with *itself*, so a
 * 300-frame video render and a model upscale could be started side by side.
 *
 * The gate is deliberately blunt: a second heavy job is refused with the name of
 * the tool holding the device, so the user stops that one instead of queueing
 * work nobody is watching and wondering why nothing moved.
 */
export type WorkClass = 'model' | 'render' | 'light';

export interface HeavyGate {
  /** Stable identity of the run: a tool page, or one of its batch/single lanes. */
  key: string;
  /** Shown to the user, so it is the tool's display name rather than an id. */
  label: string;
  kind: WorkClass;
  /** False for light work, which never holds the device. */
  held: boolean;
}

const held = new Map<string, HeavyGate>();

/**
 * Claims the device for a heavy run, or returns null when another tool holds it.
 *
 * A claim with the same key replaces the previous one. That is the escape valve
 * for a hold that never got released — a crash between claim and `finally` would
 * otherwise lock the tool out of its own work for the rest of the session.
 */
export function claimHeavy(options: { key: string; label: string; kind: WorkClass }): HeavyGate | null {
  const gate: HeavyGate = { ...options, held: options.kind !== 'light' };
  if (!gate.held) return gate;
  for (const other of held.values()) {
    if (other.key !== options.key) return null;
  }
  held.set(options.key, gate);
  return gate;
}

export function releaseHeavy(gate: HeavyGate | null): void {
  if (!gate?.held) return;
  if (held.get(gate.key) === gate) held.delete(gate.key);
}

/** The tool currently holding the device, if any. */
export function heavyHolder(): HeavyGate | null {
  for (const gate of held.values()) return gate;
  return null;
}

export function heavyBusyMessage(claimer?: string): string {
  const holder = heavyHolder();
  if (!holder) return 'Another heavy job is running. Only one can run at a time.';
  const doing = holder.kind === 'model' ? 'running a model' : 'rendering';
  return `${holder.label} is ${doing}. Only one heavy job can run at a time${claimer ? ` — stop it before starting ${claimer}` : ''}.`;
}
