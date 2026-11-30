import type { PlanTier } from '../state/session';
import type { ScalmoPlanCode } from './scalmo';

export interface PlanLimits {
  /** Long edge for HTML canvas renders. */
  html: number;
  /** Long edge for generated video. */
  video: number;
  /** Long edge for generated still images. */
  image: number;
}

/**
 * Free keeps the 2K video and 4K image ceiling. Starter lifts those to 4K and
 * 8K. Pro and Lifetime unlock the full 8K video and 16K image output.
 */
export function planLimits(plan: PlanTier, code: ScalmoPlanCode | null): PlanLimits {
  if (plan !== 'pro') return { html: 2048, video: 2560, image: 2048 };
  if (code === 'ST') return { html: 3840, video: 3840, image: 7680 };
  return { html: 15360, video: 7680, image: 15360 };
}

export function fits(edge: number, limit: number): boolean {
  return edge <= limit;
}
