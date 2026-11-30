import { Logo } from './Logo';
import type { FullModel } from '../lib/fullModels';

/**
 * Scalemo model mark. Every Scalemo model (Pro, Lite, Plus, Nano, Flash…)
 * carries only the Scalmo tile, never another vendor's logo. The real upstream
 * engine is always named beneath the model so buyers can see exactly what runs.
 */
export function ScalemoModelMark({
  model,
  size = 20,
  className,
}: {
  model: Pick<FullModel, 'provider' | 'upstream'>;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={`scalemo-model-mark ${className ?? ''}`.trim()}
      style={{ width: size, height: size }}
      title={`Scalemo model · runs on ${model.upstream}`}
    >
      <Logo size={size} tone="dark" />
    </span>
  );
}
