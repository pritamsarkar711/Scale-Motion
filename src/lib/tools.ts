import type { IconName } from '../components/Icons';

export type ToolId =
  | 'media-upscaler'
  | 'media-bg-remover'
  | 'html-renderer'
  | 'html-eps'
  | 'html-svg'
  | 'html-mp4'
  | 'html-jpg'
  | 'html-png'
  | 'motion-video'
  | 'image-to-video'
  | 'backgrounds'
  | 'metadata'
  | 'vector-generator'
  | 'image-to-vector'
  | 'adobe-stock'
  | 'image-converter'
  | 'png-to-psd'
  | 'batch-render'
  | 'vector-studio'
  | 'technical-checker'
  | 'seamless-patterns'
  | 'mockup-generator';

export interface ToolMeta {
  id: ToolId;
  name: string;
  route: string;
  icon: IconName;
  group: 'Enhance' | 'Render' | 'Generate' | 'Vector' | 'Studio';
  note: string;
  /** Plain English sentence for people who have not opened the tool yet. */
  summary?: string;
  proOnly?: boolean;
  /** Generations allowed per day on the free plan. Omit for unlimited. */
  freeDaily?: number;
  proModel?: boolean;
}

export const TOOLS: ToolMeta[] = [
  { id: 'media-upscaler', name: 'Media Upscaler', route: '/app/media-upscaler', icon: 'scan', group: 'Enhance', note: 'Image 16K · Video 8K', summary: 'Enlarge a photo up to 16K, or a clip up to 8K, and keep the edges crisp.' },
  { id: 'media-bg-remover', name: 'Media Background Remover', route: '/app/media-bg-remover', icon: 'mask', group: 'Enhance', note: 'Image · Video cut-out', summary: 'Cut the background out of a photo or a video clip.' },
  { id: 'html-renderer', name: 'HTML Renderer', route: '/app/html-renderer', icon: 'code', group: 'Render', note: '5 formats · batch', freeDaily: 5, summary: 'Point it at an HTML page and export PNG, JPG, MP4, EPS or SVG.' },
  { id: 'motion-video', name: 'Motion Generator', route: '/app/motion-video', icon: 'motion', group: 'Generate', note: 'Seamless loops', freeDaily: 5, summary: 'Build motion loops that start and end on the same frame.' },
  { id: 'image-to-video', name: 'Photo to Video', route: '/app/image-to-video', icon: 'play', group: 'Generate', note: 'Animate stills', freeDaily: 5, summary: 'Add camera movement to a still photo and export an MP4 clip.' },
  { id: 'backgrounds', name: 'Background Generator', route: '/app/backgrounds', icon: 'background', group: 'Generate', note: 'Abstract art', freeDaily: 5, summary: 'Generate abstract backdrops to composite products into.' },
  { id: 'vector-generator', name: 'Vector Generator', route: '/app/vector-generator', icon: 'vector-file', group: 'Vector', note: 'SVG · EPS · AI export', proOnly: true, summary: 'Describe the artwork and get editable SVG, EPS and AI files.' },
  { id: 'image-to-vector', name: 'Image to Vector', route: '/app/image-to-vector', icon: 'trace', group: 'Vector', note: 'Trace any raster', summary: 'Trace a logo or an illustration into clean vector paths.' },
  { id: 'vector-studio', name: 'Vector Studio', route: '/app/vector-studio', icon: 'pen', group: 'Vector', note: 'Edit imported vectors', summary: 'Open a vector file, fix the nodes and colours, then save it again.' },
  { id: 'metadata', name: 'Metadata Generator', route: '/app/metadata', icon: 'tag', group: 'Studio', note: 'Titles & keywords', freeDaily: 5, summary: 'Write titles, descriptions and keyword sets that fit each size limit.' },
  { id: 'adobe-stock', name: 'Adobe Stock Tracker', route: '/app/adobe-stock', icon: 'stock', group: 'Studio', note: 'Market research', freeDaily: 5, summary: 'See what is selling on Adobe Stock before you make the next file.' },
  { id: 'technical-checker', name: 'Technical Checker', route: '/app/technical-checker', icon: 'gauge', group: 'Studio', note: 'Pre-upload check', summary: 'Measure a file against the size, colour and format rules each marketplace publishes.' },
  { id: 'seamless-patterns', name: 'Seamless Patterns', route: '/app/seamless-patterns', icon: 'grid', group: 'Vector', note: 'Fabric · wallpaper', freeDaily: 5, summary: 'Draw a repeat that joins on every edge, then check the seam before you sell it.' },
  { id: 'mockup-generator', name: 'Mockup Generator', route: '/app/mockup-generator', icon: 'cube', group: 'Generate', note: '10 products · 6 angles', freeDaily: 5, summary: 'Photograph your design on a frame, a mug or a phone, and export every angle.' },
  { id: 'image-converter', name: 'Image Converter', route: '/app/image-converter', icon: 'refresh', group: 'Enhance', note: 'PNG · JPG · WebP', summary: 'Convert an image between PNG, JPG and WebP.' },
  { id: 'png-to-psd', name: 'PNG to PSD', route: '/app/png-to-psd', icon: 'layers', group: 'Enhance', note: 'Layers in Photoshop', summary: 'Turn a flat image into a layered PSD that opens in Photoshop.' },
];

/**
 * Formats that merged into HTML Renderer. They stay addressable so stored render
 * history, running-job labels and the Batch Pro gate keep resolving after the
 * nav entries disappear, and so a retired route can redirect to its own format.
 */
export const LEGACY_TOOLS: ToolMeta[] = [
  { id: 'html-png', name: 'HTML to PNG', route: '/app/html-renderer/png', icon: 'code', group: 'Render', note: 'Crisp layout render' },
  { id: 'html-jpg', name: 'HTML to JPG', route: '/app/html-renderer/jpg', icon: 'image', group: 'Render', note: 'Lightweight images' },
  { id: 'html-mp4', name: 'HTML to MP4', route: '/app/html-renderer/mp4', icon: 'film_frame', group: 'Render', note: 'Motion preview' },
  { id: 'html-eps', name: 'HTML to EPS', route: '/app/html-renderer/eps', icon: 'file-eps', group: 'Render', note: 'Print-ready vector' },
  { id: 'html-svg', name: 'HTML to SVG', route: '/app/html-renderer/svg', icon: 'file-svg', group: 'Render', note: 'Editable paths' },
  { id: 'batch-render', name: 'Batch Render', route: '/app/html-renderer/batch', icon: 'layers', group: 'Render', note: 'Up to 500 files', proOnly: true },
];

export const TOOL_BY_ID: Record<ToolId, ToolMeta> = Object.fromEntries(
  [...TOOLS, ...LEGACY_TOOLS].map((t) => [t.id, t]),
) as Record<ToolId, ToolMeta>;

/**
 * The five formats draw on the renderer's single daily allowance instead of
 * carrying five budgets, while Batch Render keeps its own Pro gate.
 */
export function gateKey(tool: ToolId): ToolId {
  return tool === 'html-png' || tool === 'html-jpg' || tool === 'html-mp4' || tool === 'html-eps' || tool === 'html-svg'
    ? 'html-renderer'
    : tool;
}

export const GROUPS: ToolMeta['group'][] = ['Enhance', 'Render', 'Generate', 'Vector', 'Studio'];

export function toolByRoute(pathname: string): ToolMeta | undefined {
  return TOOLS.find((t) => pathname.startsWith(t.route));
}
