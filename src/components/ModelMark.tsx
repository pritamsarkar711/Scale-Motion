import { Icon, type IconName } from './Icons';
import type { ModelSpec } from '../data/models';

const FAMILY_GLYPH: Record<string, IconName> = {
  Scalmo: 'model',
  'Real-ESRGAN': 'scan',
  RealESR: 'scan',
  'Real-CUGAN': 'palette',
  Swin2SR: 'frame',
  NMKD: 'image',
  Nomos: 'grid',
  LSDIR: 'layers',
  HFA: 'pen',
  UniScale: 'refresh',
  ISNet: 'circle-dot',
  U2Net: 'mask',
  Silueta: 'layers-2',
  BiRefNet: 'scan',
  rembg: 'mask',
};

export function modelGlyph(model: ModelSpec): IconName {
  return FAMILY_GLYPH[model.family] ?? 'cpu';
}

/** Compact identifier shown before every model name. */
export function ModelMark({ model, size = 17 }: { model: ModelSpec; size?: number }) {
  return (
    <span className="model-mark" aria-hidden="true">
      <Icon name={modelGlyph(model)} size={size} />
    </span>
  );
}
