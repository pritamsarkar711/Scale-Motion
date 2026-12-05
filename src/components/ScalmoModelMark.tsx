import { Logo } from './Logo';
import type { FullModel } from '../lib/fullModels';

/**
 * Scalmo model mark. Every Scalmo model (Pro, Lite, Plus, Nano, Flash…)
 * carries only the Scalmo tile, never another vendor's logo. The real upstream
 * engine is always named beneath the model so buyers can see exactly what runs.
 */
export function ScalmoModelMark({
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
      className={`scalmo-model-mark ${className ?? ''}`.trim()}
      style={{ width: size, height: size }}
      title={`Scalmo model · runs on ${model.upstream}`}
    >
      <Logo size={size} tone="dark" />
    </span>
  );
}
