import { BrandLogo } from './brand/BrandLogo';
import { modelBrand, type FullModel } from '../lib/fullModels';

/** Vendor mark for a Scalemo model. */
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
    <span className={`scalemo-model-mark ${className ?? ''}`.trim()} style={{ width: size, height: size }}>
      <BrandLogo slug={modelBrand(model.upstream, model.provider)} size={size} />
    </span>
  );
}
