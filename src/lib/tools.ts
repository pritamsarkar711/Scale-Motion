import type { IconName } from '../components/Icons';

export type ToolId =
  | 'upscale-image'
  | 'upscale-video'
  | 'remove-bg-image'
  | 'remove-bg-video'
  | 'html-eps'
  | 'html-svg'
  | 'html-mp4'
  | 'html-jpg'
  | 'html-png'
  | 'motion-video'
  | 'image-to-video'
  | 'backgrounds'
  | 'metadata'
  | 'eps-generator'
  | 'svg-generator'
  | 'ai-generator'
  | 'image-to-vector'
  | 'adobe-stock';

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
  { id: 'upscale-image', name: 'Image Upscaler', route: '/app/upscale-image', icon: 'scan', group: 'Enhance', note: 'Up to 16K' },
  { id: 'upscale-video', name: 'Video Upscaler', route: '/app/upscale-video', icon: 'film', group: 'Enhance', note: 'Up to 8K' },
  { id: 'remove-bg-image', name: 'BG Remover', route: '/app/remove-bg-image', icon: 'mask', group: 'Enhance', note: 'Transparent PNG' },
  { id: 'remove-bg-video', name: 'Video BG Remover', route: '/app/remove-bg-video', icon: 'layers', group: 'Enhance', note: 'Clean key' },
  { id: 'html-png', name: 'HTML to PNG', route: '/app/html-png', icon: 'code', group: 'Render', note: '5 free per day', freeDaily: 5 },
  { id: 'html-jpg', name: 'HTML to JPG', route: '/app/html-jpg', icon: 'image', group: 'Render', note: '5 free per day', freeDaily: 5 },
  { id: 'html-mp4', name: 'HTML to MP4', route: '/app/html-mp4', icon: 'film_frame', group: 'Render', note: '5 free per day', freeDaily: 5 },
  { id: 'html-eps', name: 'HTML to EPS', route: '/app/html-eps', icon: 'vector-file', group: 'Render', note: '5 free per day', freeDaily: 5 },
  { id: 'html-svg', name: 'HTML to SVG', route: '/app/html-svg', icon: 'html-vector', group: 'Render', note: '5 free per day', freeDaily: 5 },
  { id: 'motion-video', name: 'Motion Generator', route: '/app/motion-video', icon: 'motion', group: 'Generate', note: 'Seamless loops', freeDaily: 5 },
  { id: 'image-to-video', name: 'Photo to Video', route: '/app/image-to-video', icon: 'play', group: 'Generate', note: 'Animate stills', freeDaily: 5 },
  { id: 'backgrounds', name: 'Backgrounds', route: '/app/backgrounds', icon: 'background', group: 'Generate', note: 'Abstract art', freeDaily: 5 },
  { id: 'eps-generator', name: 'EPS Generator', route: '/app/eps-generator', icon: 'pen', group: 'Vector', note: 'Editable art', proOnly: true },
  { id: 'svg-generator', name: 'SVG Generator', route: '/app/svg-generator', icon: 'layers-2', group: 'Vector', note: 'Editable paths', proOnly: true },
  { id: 'ai-generator', name: 'AI Generator', route: '/app/ai-generator', icon: 'cube', group: 'Vector', note: 'Illustrator file', proOnly: true },
  { id: 'image-to-vector', name: 'Image to Vector', route: '/app/image-to-vector', icon: 'trace', group: 'Vector', note: 'Trace any raster', proOnly: true },
  { id: 'metadata', name: 'Metadata Generator', route: '/app/metadata', icon: 'tag', group: 'Studio', note: 'Titles & keywords' },
  { id: 'adobe-stock', name: 'Adobe Stock Tracker', route: '/app/adobe-stock', icon: 'stock', group: 'Studio', note: '5 free searches per day', freeDaily: 5 },
];

export const TOOL_BY_ID: Record<ToolId, ToolMeta> = Object.fromEntries(
  TOOLS.map((t) => [t.id, t]),
) as Record<ToolId, ToolMeta>;

export const GROUPS: ToolMeta['group'][] = ['Enhance', 'Render', 'Generate', 'Vector', 'Studio'];

export function toolByRoute(pathname: string): ToolMeta | undefined {
  return TOOLS.find((t) => pathname.startsWith(t.route));
}
