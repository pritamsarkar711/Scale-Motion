import type { IconName } from '../components/Icons';
import type { ToolMeta } from './tools';

export interface ToolGroupMeta {
  icon: IconName;
  blurb: string;
}

/**
 * One description of every tool room, shared by the storefront and the studio.
 * The icon in a room header is the same glyph the room uses on the web so the
 * two surfaces never drift apart.
 */
export const TOOL_GROUPS: Record<ToolMeta['group'], ToolGroupMeta> = {
  Enhance: { icon: 'scan', blurb: 'Scale, sharpen and cut out.' },
  Render: { icon: 'code', blurb: 'HTML into finished files.' },
  Generate: { icon: 'motion', blurb: 'Motion, loops and backdrops.' },
  Vector: { icon: 'vector', blurb: 'Editable vector artwork.' },
  Studio: { icon: 'tag', blurb: 'Titles, keywords and exports.' },
};
