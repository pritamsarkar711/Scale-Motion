import { create } from 'zustand';
import type { VectorDoc } from '../engine/vector';
import { HTML_SAMPLE } from '../engine/html';
import type { RenderFormat } from './renderHistory';

export type HtmlTool = 'html-png' | 'html-jpg' | 'html-mp4' | 'html-eps' | 'html-svg';
export type ImageFormat = 'png' | 'jpg';
export type VectorFormat = 'eps' | 'svg';

export interface RenderArtifact {
  blob: Blob;
  url: string;
  name: string;
  size: number;
  format: RenderFormat;
  width?: number;
  height?: number;
  thumbnail?: string;
  savedTo?: string;
}

export interface VectorArtifact extends RenderArtifact {
  format: VectorFormat;
  doc: VectorDoc;
  svg: string;
}

export interface ImagePrefs {
  longEdge: number;
  frame: string;
  quality: 'maximum' | 'normal' | 'compact';
}

export interface VideoPrefs {
  duration: number;
  fpsChoice: 'auto' | number;
  longEdge: number;
  frame: string;
}

export interface VectorPrefs {
  colors: number;
  detail: number;
  curves: boolean;
  traceEdge: number;
  outputWidth: number;
  frame: string;
}

export interface BatchItem {
  file: File;
  html: string;
  state: 'queued' | 'working' | 'done' | 'failed';
  note: string;
  output?: { name: string; size: number };
}

export type BatchFormat = 'png' | 'jpg' | 'mp4' | 'eps' | 'svg';

export interface BatchPrefs {
  format: BatchFormat;
  longEdge: number;
  traceEdge: number;
  colors: number;
  detail: number;
  duration: number;
  fps: number;
  failed: number;
}

interface HtmlSessionState {
  sources: Record<HtmlTool, string>;
  imagePrefs: Record<ImageFormat, ImagePrefs>;
  videoPrefs: VideoPrefs;
  vectorPrefs: Record<VectorFormat, VectorPrefs>;
  images: Record<ImageFormat, RenderArtifact | null>;
  video: RenderArtifact | null;
  vectors: Record<VectorFormat, VectorArtifact | null>;
  batchItems: BatchItem[];
  batchPrefs: BatchPrefs;
  zip: (RenderArtifact & { count: number }) | null;
  setSource: (tool: HtmlTool, html: string) => void;
  setImagePrefs: (format: ImageFormat, patch: Partial<ImagePrefs>) => void;
  setVideoPrefs: (patch: Partial<VideoPrefs>) => void;
  setVectorPrefs: (format: VectorFormat, patch: Partial<VectorPrefs>) => void;
  setImage: (format: ImageFormat, artifact: RenderArtifact | null) => void;
  setVideo: (artifact: RenderArtifact | null) => void;
  setVector: (format: VectorFormat, artifact: VectorArtifact | null) => void;
  setBatchItems: (items: BatchItem[] | ((current: BatchItem[]) => BatchItem[])) => void;
  patchBatchItem: (index: number, patch: Partial<BatchItem>) => void;
  setBatchPrefs: (patch: Partial<BatchPrefs>) => void;
  setZip: (artifact: (RenderArtifact & { count: number }) | null) => void;
}

/**
 * Revoke the previous artifact's URL. The render pages store the same artifact
 * again once the file is auto-saved, so a shared URL must survive that rewrite:
 * revoking it empties the preview of the result the user just produced.
 */
function release(artifact: { url?: string } | null, next?: { url?: string } | null): void {
  if (artifact?.url && artifact.url !== next?.url) {
    try {
      URL.revokeObjectURL(artifact.url);
    } catch {
      /* ignore */
    }
  }
}

export const useHtmlSession = create<HtmlSessionState>((set) => ({
  sources: { 'html-png': HTML_SAMPLE, 'html-jpg': HTML_SAMPLE, 'html-mp4': HTML_SAMPLE, 'html-eps': HTML_SAMPLE, 'html-svg': HTML_SAMPLE },
  imagePrefs: {
    png: { longEdge: 3840, frame: 'auto', quality: 'maximum' },
    jpg: { longEdge: 3840, frame: 'auto', quality: 'maximum' },
  },
  videoPrefs: { duration: 10, fpsChoice: 'auto', longEdge: 1920, frame: 'auto' },
  vectorPrefs: {
    eps: { colors: 12, detail: 1.5, curves: true, traceEdge: 2200, outputWidth: 3000, frame: 'auto' },
    svg: { colors: 12, detail: 1.5, curves: true, traceEdge: 2200, outputWidth: 3000, frame: 'auto' },
  },
  images: { png: null, jpg: null },
  video: null,
  vectors: { eps: null, svg: null },
  batchItems: [],
  batchPrefs: { format: 'png', longEdge: 1920, traceEdge: 1400, colors: 10, detail: 1.4, duration: 3, fps: 12, failed: 0 },
  zip: null,

  // The HTML renderers share one document: paste once, then switch between
  // PNG, JPG, MP4, EPS and SVG without losing the source.
  setSource: (_tool, html) => set({
    sources: { 'html-png': html, 'html-jpg': html, 'html-mp4': html, 'html-eps': html, 'html-svg': html },
  }),

  setImagePrefs: (format, patch) => set((state) => ({
    imagePrefs: { ...state.imagePrefs, [format]: { ...state.imagePrefs[format], ...patch } },
  })),

  setVideoPrefs: (patch) => set((state) => ({ videoPrefs: { ...state.videoPrefs, ...patch } })),

  setVectorPrefs: (format, patch) => set((state) => ({
    vectorPrefs: { ...state.vectorPrefs, [format]: { ...state.vectorPrefs[format], ...patch } },
  })),

  setImage: (format, artifact) => set((state) => {
    release(state.images[format], artifact);
    return { images: { ...state.images, [format]: artifact } };
  }),

  setVideo: (artifact) => set((state) => {
    release(state.video, artifact);
    return { video: artifact };
  }),

  setVector: (format, artifact) => set((state) => {
    release(state.vectors[format], artifact);
    return { vectors: { ...state.vectors, [format]: artifact } };
  }),

  setBatchItems: (items) => set((state) => ({
    batchItems: typeof items === 'function' ? items(state.batchItems) : items,
  })),

  patchBatchItem: (index, patch) => set((state) => ({
    batchItems: state.batchItems.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
  })),

  setBatchPrefs: (patch) => set((state) => ({ batchPrefs: { ...state.batchPrefs, ...patch } })),

  setZip: (artifact) => set((state) => {
    release(state.zip, artifact);
    return { zip: artifact };
  }),
}));

export function htmlSource(tool: HtmlTool, fallback: string): string {
  return useHtmlSession.getState().sources[tool] || fallback;
}

export function artifactFromBlob(
  blob: Blob,
  fields: Omit<RenderArtifact, 'blob' | 'url' | 'size'> & { size?: number },
): RenderArtifact {
  return {
    ...fields,
    blob,
    size: fields.size ?? blob.size,
    url: URL.createObjectURL(blob),
  };
}
