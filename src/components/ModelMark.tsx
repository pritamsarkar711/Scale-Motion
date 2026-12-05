import { Icon, type IconName } from './Icons';
import { MODELS, type ModelSpec } from '../data/models';

const FAMILY_GLYPH: Record<string, IconName> = {
  Scalmo: 'model',
  'Real-ESRGAN': 'scan',
  RealESR: 'filter',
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
  BiRefNet: 'eye',
  rembg: 'background',
};

/** Marks are handed out in this order, wrapping only if the catalogue outgrows it. */
const LADDER: IconName[] = [
  'model', 'scan', 'filter', 'palette', 'frame', 'image', 'grid', 'layers', 'layers-2', 'pen',
  'refresh', 'circle-dot', 'crop', 'mask', 'eye', 'background', 'cube', 'square', 'diamond', 'wand-sparkles',
  'trace', 'gauge', 'sliders', 'activity', 'compass', 'sunrise', 'bookmark', 'tag', 'type', 'code',
  'database', 'hard-drive', 'motion', 'waves', 'user', 'globe', 'vector', 'film', 'key', 'monitor',
  'aperture', 'contrast', 'flame', 'droplets', 'mountain', 'flower', 'grain', 'radio', 'clock', 'calendar',
  'folder', 'file-text', 'story', 'portrait', 'landscape', 'width', 'height', 'shuffle', 'zoom-in', 'ungroup',
];

/**
 * A family keeps its own mark, and every further model steps to the next free one, so no two
 * models in the app - in one picker or across the whole library - ever share an icon.
 */
function allocate(): Record<string, IconName> {
  const taken = new Set<IconName>();
  const glyphs: Record<string, IconName> = {};
  for (const model of MODELS) {
    const base = FAMILY_GLYPH[model.family] ?? 'cpu';
    const start = Math.max(0, LADDER.indexOf(base));
    let glyph = base;
    for (let step = 0; step < LADDER.length; step += 1) {
      const candidate = LADDER[(start + step) % LADDER.length];
      if (!taken.has(candidate)) {
        glyph = candidate;
        break;
      }
    }
    taken.add(glyph);
    glyphs[model.id] = glyph;
  }
  return glyphs;
}

const GLYPH_BY_ID = allocate();

export function modelGlyph(model: ModelSpec): IconName {
  return GLYPH_BY_ID[model.id] ?? FAMILY_GLYPH[model.family] ?? 'cpu';
}

/** Compact identifier shown before every model name. */
export function ModelMark({ model, size = 17 }: { model: ModelSpec; size?: number }) {
  return (
    <span className="model-mark" aria-hidden="true">
      <Icon name={modelGlyph(model)} size={size} />
    </span>
  );
}
