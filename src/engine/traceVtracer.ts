/**
 * VTracer adapter.
 *
 * VTracer is a Rust raster-to-vector engine compiled to WebAssembly. It does
 * colour clustering, speckle removal and cubic spline fitting in a dedicated
 * worker, which gives noticeably cleaner geometry than pixel marching followed
 * by simplification.
 *
 * The worker and wasm binary are vendored under `engine/vtracer` (MIT OR
 * Apache-2.0, © VisionCortex) so production builds keep working offline.
 */
import type { VectorDoc, VectorShape } from './vector';
import { makeCanvas, ctx2d } from './image';
import { separateShapeElements, pathBounds, scalePath } from './vectorGeometry';

export interface VtracerOptions {
  maxEdge?: number;
  colors?: number;
  detail?: number;
  /** Small pre-blur (in working pixels) that removes JPEG stair-steps. */
  preblur?: number;
  /** 0 keeps every speck; higher removes more isolated pixels. */
  speckle?: number;
  /** 0.25 (crisp) … 0.9 (soft, fewer nodes). */
  smoothing?: number;
  mode?: 'spline' | 'polygon' | 'pixel';
  cornerThreshold?: number;
  lengthThreshold?: number;
  spliceThreshold?: number;
  simplify?: number;
  colorPrecision?: number;
  filterSpeckle?: number;
  hierarchical?: 'stacked' | 'cutout';
  background?: boolean;
  signal?: AbortSignal;
  onProgress?: (percent: number) => void;
}

interface Pending {
  resolve: (svg: string) => void;
  reject: (error: Error) => void;
  onProgress?: (percent: number) => void;
}

let worker: Worker | null = null;
let sequence = 0;
const pending = new Map<number, Pending>();

function ensureWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL('./vtracer/worker.js', import.meta.url), { type: 'module' });
  created.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { id?: number; type?: string; phase?: string; fraction?: number; svg?: string; error?: string };
    if (typeof data.id !== 'number') return;
    const task = pending.get(data.id);
    if (!task) return;
    if (data.type === 'progress') {
      const phaseBase = data.phase === 'segment' ? 0 : data.phase === 'compose' ? 0.55 : 0.88;
      const span = data.phase === 'segment' ? 55 : data.phase === 'compose' ? 33 : 12;
      task.onProgress?.(Math.min(99, Math.round(phaseBase * 100 + (data.fraction ?? 0) * span)));
      return;
    }
    pending.delete(data.id);
    if (data.type === 'success' && data.svg) task.resolve(data.svg);
    else task.reject(new Error(data.error || 'VTracer could not trace this image.'));
  });
  created.addEventListener('error', (event) => {
    const error = new Error(`VTracer failed: ${event.message || 'worker unavailable'}`);
    for (const task of pending.values()) task.reject(error);
    pending.clear();
    created.terminate();
    worker = null;
  });
  worker = created;
  return created;
}

function tracePixels(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  options: VtracerOptions,
): Promise<string> {
  const id = ++sequence;
  const instance = ensureWorker();
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress: options.onProgress });
    const detail = Math.max(0.2, Math.min(4, options.detail ?? 1));
    const colors = Math.max(2, Math.min(32, options.colors ?? 8));
    const smoothing = options.smoothing ?? 0.5;
    // JPEG and resampling noise makes VTracer chase single-pixel notches along
    // a colour seam. A sub-pixel pre-blur plus a wider speckle gate keeps the
    // contour on the real edge; without it a flat logo gains hundreds of
    // stair-step segments even when spline fitting is on.
    const speckle = Math.max(0, Math.round(options.speckle ?? options.filterSpeckle ?? Math.max(1, 2 / detail)));
    const config = {
      preset: options.mode === 'spline' ? 'poster' : undefined,
      clustering: 'color-cluster' as const,
      mode: options.mode ?? 'spline',
      hierarchical: options.hierarchical ?? 'cutout',
      filterSpeckle: speckle,
      colorPrecision: Math.max(1, Math.min(8, options.colorPrecision ?? 6)),
      layerDifference: Math.max(4, Math.round(24 / detail)),
      cornerThreshold: options.cornerThreshold ?? Math.round(76 - smoothing * 34),
      lengthThreshold: options.lengthThreshold ?? Math.max(1, (2.2 + smoothing * 4.2) / detail),
      maxIterations: 10,
      spliceThreshold: options.spliceThreshold ?? Math.round(34 + smoothing * 36),
      simplify: options.simplify ?? (0.22 + smoothing * 0.9) / detail,
      pathPrecision: 2,
      maxColors: colors,
      optimize: 2,
    };
    try {
      instance.postMessage(
        { id, type: 'convert-pixels', pixels: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength), width, height, options: config, reportProgress: Boolean(options.onProgress) },
        [],
      );
    } catch (error) {
      pending.delete(id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function normaliseColour(value: string, fallback = '#1b1d1b'): string {
  const raw = value.trim().toLowerCase();
  if (/^#[0-9a-f]{3,8}$/.test(raw)) {
    if (raw.length === 4) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`;
    return raw.slice(0, 7);
  }
  const rgb = raw.match(/rgba?\(([^)]+)\)/);
  if (rgb) {
    const parts = rgb[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    if (parts.length >= 3) return `#${parts.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
  }
  return fallback;
}

function rectPath(x: number, y: number, width: number, height: number): string {
  return `M${x} ${y}H${x + width}V${y + height}H${x}Z`;
}

/** Converts VTracer's SVG into the editor's flat shape contract. */
export function svgToVectorDoc(svg: string, title = 'Traced artwork'): VectorDoc {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = parsed.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg') throw new Error('VTracer returned an invalid SVG.');
  const viewBox = (root.getAttribute('viewBox') || '').split(/[ ,]+/).map(Number);
  const width = viewBox.length === 4 && viewBox[2] > 0 ? viewBox[2] : Number(root.getAttribute('width')) || 1;
  const height = viewBox.length === 4 && viewBox[3] > 0 ? viewBox[3] : Number(root.getAttribute('height')) || 1;
  const shapes: VectorShape[] = [];

  const visit = (node: Element, inherited: { fill?: string; stroke?: string; fillRule?: string; opacity?: number }) => {
    for (const child of Array.from(node.children)) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'defs' || tag === 'metadata' || tag === 'title' || tag === 'desc') continue;
      const fill = child.getAttribute('fill') || inherited.fill;
      const stroke = child.getAttribute('stroke') || inherited.stroke;
      const fillRule = (child.getAttribute('fill-rule') || inherited.fillRule) as 'nonzero' | 'evenodd' | undefined;
      const opacity = (inherited.opacity ?? 1) * Number(child.getAttribute('opacity') || child.getAttribute('fill-opacity') || 1);
      if (tag === 'g') {
        visit(child, { fill, stroke, fillRule, opacity });
        continue;
      }
      if (tag !== 'path' && tag !== 'rect' && tag !== 'polygon') continue;
      const d = tag === 'path'
        ? child.getAttribute('d') || ''
        : tag === 'rect'
          ? rectPath(Number(child.getAttribute('x') || 0), Number(child.getAttribute('y') || 0), Number(child.getAttribute('width') || 0), Number(child.getAttribute('height') || 0))
          : '';
      if (!d || !/[MLCQAZ]/i.test(d)) continue;
      if (!fill || fill === 'none') {
        // VTracer normally emits filled regions. A stroke-only path is still
        // geometry worth keeping; paint it with the inherited stroke.
        if (!stroke || stroke === 'none') continue;
      }
      const paint = fill && fill !== 'none' ? normaliseColour(fill) : normaliseColour(stroke || '#1b1d1b');
      shapes.push({
        d,
        fill: paint,
        fillRule: fillRule ?? 'evenodd',
        ...(opacity < 0.999 ? { opacity: Math.max(0.01, opacity) } : {}),
        name: `Colour ${shapes.length + 1} · ${paint}`,
      });
    }
  };
  visit(root, {});
  if (!shapes.length) throw new Error('VTracer returned no drawable paths.');
  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
    shapes,
    title,
    metadata: { generator: 'VTracer', colors: String(shapes.length), source: 'raster trace' },
  };
}

/**
 * Traces a canvas with VTracer. The raster is bounded before tracing so a
 * 40 MP photo does not spend seconds clustering invisible detail.
 */
export async function vtraceCanvas(canvas: HTMLCanvasElement, options: VtracerOptions = {}): Promise<VectorDoc> {
  if (options.signal?.aborted) throw new Error('Cancelled');
  const maxEdge = Math.max(200, Math.min(4096, options.maxEdge ?? 1600));
  const scale = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
  const width = Math.max(1, Math.round(canvas.width * scale));
  const height = Math.max(1, Math.round(canvas.height * scale));
  const work = makeCanvas(width, height);
  const context = ctx2d(work, false);
  if (options.background) {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
  }
  context.imageSmoothingQuality = 'high';
  const blur = Math.max(0, Math.min(3, options.preblur ?? 0.7 + (options.smoothing ?? 0.5) * 0.5));
  if (blur) context.filter = `blur(${blur}px)`;
  context.drawImage(canvas, 0, 0, width, height);
  context.filter = 'none';
  const data = context.getImageData(0, 0, width, height).data;
  const svg = await tracePixels(data, width, height, { ...options, maxEdge });
  if (options.signal?.aborted) throw new Error('Cancelled');
  options.onProgress?.(100);
  return svgToVectorDoc(svg);
}

/**
 * Picks the tracer that suits the artwork. VTracer's colour clustering is
 * excellent on flat art, logos and line work, but a smooth photographic
 * gradient collapses into one dominant layer. Measuring truly flat pixels
 * (zero local colour change) separates those cases cheaply, before any
 * expensive tracing starts.
 */
export function prefersVtracer(canvas: HTMLCanvasElement): boolean {
  const scale = Math.min(1, 96 / Math.max(canvas.width, canvas.height));
  const width = Math.max(1, Math.round(canvas.width * scale));
  const height = Math.max(1, Math.round(canvas.height * scale));
  const small = makeCanvas(width, height);
  const context = ctx2d(small, false);
  context.drawImage(canvas, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height).data;
  const buckets = new Map<number, number>();
  for (let i = 0; i < data.length; i += 4) {
    const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  const total = Math.max(1, width * height);
  const top = [...buckets.values()].sort((a, b) => b - a).slice(0, 8).reduce((a, b) => a + b, 0) / total;
  let flat = 0;
  let sampled = 0;
  const at = (x: number, y: number) => (y * width + x) * 4;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = at(x, y);
      sampled += 1;
      let same = true;
      for (let c = 0; c < 3; c += 1) {
        if (
          Math.abs(data[i + c] - data[at(x + 1, y) + c]) > 3 ||
          Math.abs(data[i + c] - data[at(x, y + 1) + c]) > 3 ||
          Math.abs(data[i + c] - data[at(x - 1, y) + c]) > 3 ||
          Math.abs(data[i + c] - data[at(x, y - 1) + c]) > 3
        ) {
          same = false;
          break;
        }
      }
      if (same) flat += 1;
    }
  }
  small.width = small.height = 0;
  return flat / Math.max(1, sampled) >= 0.6 || top >= 0.9;
}

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  return [parseInt(full.slice(0, 2), 16) || 0, parseInt(full.slice(2, 4), 16) || 0, parseInt(full.slice(4, 6), 16) || 0];
}

function colourDistance(a: string, b: string): number {
  const [r1, g1, b1] = parseHex(a);
  const [r2, g2, b2] = parseHex(b);
  return Math.sqrt((r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2);
}

/**
 * Removes the page colour when the outer border is flat enough to be a real
 * backdrop. Unlike a flood fill this keeps enclosed white details (labels,
 * eyes, cups) because only contours that touch the artboard edge are removed.
 */
export function removeBorderBackground(doc: VectorDoc, canvas: HTMLCanvasElement, tolerance = 26): VectorDoc {
  if (!doc.shapes.length) return doc;
  const sample = makeCanvas(24, 24);
  const context = ctx2d(sample, false);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, 24, 24);
  context.drawImage(canvas, 0, 0, 24, 24);
  const pixels = context.getImageData(0, 0, 24, 24).data;
  const corners: string[] = [];
  for (const [x, y] of [[0, 0], [23, 0], [0, 23], [23, 23]]) {
    const i = (y * 24 + x) * 4;
    corners.push(`#${[pixels[i], pixels[i + 1], pixels[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`);
  }
  // Only a consistent border is a trustworthy backdrop.
  const mean = corners.reduce((acc, c) => { const v = parseHex(c); return [acc[0] + v[0], acc[1] + v[1], acc[2] + v[2]]; }, [0, 0, 0]).map((v) => Math.round(v / corners.length));
  const backdrop = `#${mean.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const spread = corners.reduce((max, c) => Math.max(max, colourDistance(c, backdrop)), 0);
  // A gradient or a photo backdrop is not a cut-out. Requiring a near-flat
  // border avoids deleting the entire artwork when corners merely resemble
  // each other.
  if (spread > 10) return doc;
  const edge = Math.max(2, Math.min(doc.width, doc.height) * 0.006);
  const shapes: VectorShape[] = [];
  for (const shape of doc.shapes) {
    if (!shape.fill || colourDistance(shape.fill, backdrop) > tolerance) {
      shapes.push(shape);
      continue;
    }
    const parts = separateShapeElements(shape, doc.width, doc.height, { minAreaRatio: 0, maxPerLayer: 200, foldSmall: false });
    const keep = parts.filter((part) => {
      const box = pathBounds(part.d);
      return !(box.x <= edge || box.y <= edge || box.x + box.width >= doc.width - edge || box.y + box.height >= doc.height - edge);
    });
    shapes.push(...keep);
  }
  const visible = shapes.filter((shape) => Boolean(shape.d));
  return { ...doc, background: undefined, shapes: visible.length ? visible : doc.shapes };
}


/**
 * Full image-to-vector pass. Traces at a bounded edge, removes only a genuine
 * page-coloured border, then scales the finished geometry to the export width
 * so paths stay crisp without a second raster round-trip.
 */
export async function traceImageToVector(
  canvas: HTMLCanvasElement,
  options: VtracerOptions & { outputWidth?: number; removeBorder?: boolean; borderTolerance?: number; title?: string } = {},
): Promise<VectorDoc> {
  let doc = await vtraceCanvas(canvas, { ...options, background: options.background ?? options.removeBorder ?? false });
  if (options.removeBorder) doc = removeBorderBackground(doc, canvas, options.borderTolerance ?? 26);
  if (options.outputWidth && options.outputWidth > doc.width) {
    const factor = options.outputWidth / doc.width;
    const shapes = doc.shapes.map((shape) => ({
      ...shape,
      d: scalePath(shape.d, factor, factor, 0, 0),
    }));
    doc = {
      ...doc,
      width: Math.round(options.outputWidth),
      height: Math.round(doc.height * factor),
      shapes,
    };
  }
  if (options.title) doc = { ...doc, title: options.title };
  return doc;
}
