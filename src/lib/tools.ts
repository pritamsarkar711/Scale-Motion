import type { IconName } from '../components/Icons';

export type ToolId =
  | 'upscale-image'
  | 'upscale-video'
  | 'remove-bg-image'
  | 'remove-bg-video'
  | 'html-eps'
  | 'html-mp4'
  | 'html-jpg'
  | 'html-png'
  | 'motion-video'
  | 'image-to-video'
  | 'backgrounds'
  | 'metadata'
  | 'eps-generator'
  | 'svg-generator'
  | 'ai-generator';

export interface ToolMeta {
  id: ToolId;
  name: string;
  route: string;
  icon: IconName;
  group: 'Enhance' | 'Render' | 'Generate' | 'Vector' | 'Studio';
  note: string;
  proOnly?: boolean;
  /** Generations allowed per day on the free plan. Omit for unlimited. */
  freeDaily?: number;
  proModel?: boolean;
}

export const TOOLS: ToolMeta[] = [
  {
    id: 'upscale-image',
    name: 'Image Upscaler',
    route: '/app/upscale-image',
    icon: 'scan',
    group: 'Enhance',
    note: 'JPG, PNG, WebP up to 16K',
  },
  {
    id: 'upscale-video',
    name: 'Video Upscaler',
    route: '/app/upscale-video',
    icon: 'film',
    group: 'Enhance',
    note: 'GPU models, up to 4K output',
  },
  {
    id: 'remove-bg-image',
    name: 'Image Background Remover',
    route: '/app/remove-bg-image',
    icon: 'mask',
    group: 'Enhance',
    note: 'Clean alpha edges',
  },
  {
    id: 'remove-bg-video',
    name: 'Video Background Remover',
    route: '/app/remove-bg-video',
    icon: 'layers',
    group: 'Enhance',
    note: 'Alpha video or solid backdrop',
  },
  {
    id: 'html-png',
    name: 'HTML to PNG',
    route: '/app/html-png',
    icon: 'code',
    group: 'Render',
    note: 'Lossless, up to 16K',
  },
  {
    id: 'html-jpg',
    name: 'HTML to JPG',
    route: '/app/html-jpg',
    icon: 'image',
    group: 'Render',
    note: 'Compressed, up to 16K',
  },
  {
    id: 'html-mp4',
    name: 'HTML to MP4',
    route: '/app/html-mp4',
    icon: 'film',
    group: 'Render',
    note: 'Animated capture, up to 8K',
  },
  {
    id: 'html-eps',
    name: 'HTML to EPS',
    route: '/app/html-eps',
    icon: 'vector',
    group: 'Render',
    note: 'Vector PostScript',
  },
  {
    id: 'motion-video',
    name: 'Motion Video Generator',
    route: '/app/motion-video',
    icon: 'motion',
    group: 'Generate',
    note: 'Unique motion loops',
    freeDaily: 3,
  },
  {
    id: 'image-to-video',
    name: 'Image to Video Generator',
    route: '/app/image-to-video',
    icon: 'play',
    group: 'Generate',
    note: 'Animate a still image',
    freeDaily: 3,
  },
  {
    id: 'backgrounds',
    name: 'Background Image Generator',
    route: '/app/backgrounds',
    icon: 'background',
    group: 'Generate',
    note: 'Original abstract art',
    freeDaily: 12,
  },
  {
    id: 'metadata',
    name: 'Metadata Generator',
    route: '/app/metadata',
    icon: 'tag',
    group: 'Studio',
    note: 'Title, description, 50 keywords',
  },
  {
    id: 'eps-generator',
    name: 'EPS File Generator',
    route: '/app/eps-generator',
    icon: 'pen',
    group: 'Vector',
    note: 'Editable PostScript art',
    proOnly: true,
  },
  {
    id: 'svg-generator',
    name: 'SVG File Generator',
    route: '/app/svg-generator',
    icon: 'vector',
    group: 'Vector',
    note: 'Editable vectors',
    proOnly: true,
  },
  {
    id: 'ai-generator',
    name: 'AI File Generator',
    route: '/app/ai-generator',
    icon: 'cube',
    group: 'Vector',
    note: 'Editable .ai artwork',
    proOnly: true,
  },
];

export const TOOL_BY_ID: Record<ToolId, ToolMeta> = Object.fromEntries(
  TOOLS.map((t) => [t.id, t]),
) as Record<ToolId, ToolMeta>;

export const GROUPS: ToolMeta['group'][] = ['Enhance', 'Render', 'Generate', 'Vector', 'Studio'];

export function toolByRoute(pathname: string): ToolMeta | undefined {
  return TOOLS.find((t) => pathname.startsWith(t.route));
}
