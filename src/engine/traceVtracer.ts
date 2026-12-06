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

/**
 * Largest raster VTracer is trusted to trace, in pixels along the long edge.
 *
 * Above it the module folds sparse ink into the paper colour; see vtraceCanvas.
 * The page's slider and presets show this ceiling rather than the value the user
 * dragged to, so the control cannot offer a size the trace will not honour.
 */
export const VTRACE_MAX_EDGE = 2000;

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

/** The raw settings block VTracer's `convert_pixels` receives. */
export interface VtracerConfig {
  preset?: string;
  clustering: 'color-cluster';
  mode: 'spline' | 'polygon' | 'pixel';
  hierarchical: 'stacked' | 'cutout';
  filterSpeckle: number;
  colorPrecision: number;
  layerDifference: number;
  cornerThreshold: number;
  lengthThreshold: number;
  maxIterations: number;
  spliceThreshold: number;
  simplify: number;
  pathPrecision: number;
  maxColors: number;
  optimize: number;
}

/**
 * The tracer settings, as a pure function of the raster size and the controls.
 *
 * Every value here is scale-dependent (the speckle gate is an area in working
 * pixels) or derived from two sliders, so it has to be one table that the worker
 * and the element-fidelity harness both read. Kept out of `tracePixels` because
 * the QA suite drives the same wasm outside the app and must not re-derive it.
 */
export function vtracerConfig(width: number, height: number, options: VtracerOptions = {}): VtracerConfig {
  const detail = Math.max(0.2, Math.min(4, options.detail ?? 1));
  const colors = Math.max(2, Math.min(32, options.colors ?? 8));
  // The colour count describes the finished palette, not how coarsely the
  // raster is clustered. With only two clusters the dark ink of a drawing is
  // averaged into the paper colour and the artwork vanishes; tracing with a
  // little headroom keeps the contours, and the measured fills are quantised
  // back down afterwards.
  const clusters = Math.min(32, Math.max(6, colors));
  const smoothing = options.smoothing ?? 0.5;
  // JPEG and resampling noise makes VTracer chase single-pixel notches along
  // a colour seam. A sub-pixel pre-blur plus a wider speckle gate keeps the
  // contour on the real edge; without it a flat logo gains hundreds of
  // stair-step segments even when spline fitting is on.
  const speckle = Math.max(
    Math.round(options.speckle ?? options.filterSpeckle ?? 0),
    4,
    // The gate VTracer applies is an area measured in working pixels, so it
    // has to scale with the raster: a fixed value keeps every JPEG artefact
    // on a 2000 px trace and eats real detail on a 400 px one.
    Math.round((width * height) / 200_000),
  );
  return {
    preset: options.mode === 'spline' ? 'poster' : undefined,
    clustering: 'color-cluster',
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
    maxColors: clusters,
    optimize: 2,
  };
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
    const config = vtracerConfig(width, height, options);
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

type Swatch = { rgb: [number, number, number]; weight: number };

function rgbDistance(a: [number, number, number], b: [number, number, number]): number {
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
}

/**
 * The colour that owns most of a cluster's area.
 *
 * Blending every member of a cluster gives the honest centroid of a photograph
 * but drifts on flat art: paper that was drawn #ffffff came back #fdfdfd and a
 * #2f9e6b chevron #35936b, because each seam pixel was averaged into the fill.
 * The value with the most canvas behind it is the one the artwork actually used.
 */
function dominantOf(pool: Swatch[]): [number, number, number] {
  const buckets = new Map<number, { rgb: [number, number, number]; weight: number }>();
  for (const entry of pool) {
    const key = ((entry.rgb[0] >> 2) << 14) | ((entry.rgb[1] >> 2) << 7) | (entry.rgb[2] >> 2);
    const bucket = buckets.get(key);
    if (bucket) bucket.weight += entry.weight;
    else buckets.set(key, { rgb: [...entry.rgb] as [number, number, number], weight: entry.weight });
  }
  let best: { rgb: [number, number, number]; weight: number } | null = null;
  for (const bucket of buckets.values()) if (!best || bucket.weight > best.weight) best = bucket;
  return best ? best.rgb : pool[0].rgb;
}

/**
 * Few, true colours. Sampling every region gives the honest hue but also one
 * variant per anti-aliased seam, and a stock file with 54 near-identical
 * browns looks amateur. Clustering by weighted area collapses the variants
 * back onto the palette the artwork was drawn with.
 */
function clusterSwatches(samples: Swatch[], cap: number): Swatch[] {
  const centroids: Swatch[] = [];
  const pools: Swatch[][] = [];
  const absorb = (target: number, addition: Swatch[]) => {
    pools[target].push(...addition);
    centroids[target].rgb = dominantOf(pools[target]);
  };
  for (const sample of samples.slice().sort((a, b) => b.weight - a.weight)) {
    const target = centroids.findIndex((entry) => rgbDistance(entry.rgb, sample.rgb) <= 26);
    if (target >= 0) {
      centroids[target].weight += sample.weight;
      absorb(target, [sample]);
    } else {
      centroids.push({ rgb: [...sample.rgb] as [number, number, number], weight: sample.weight });
      pools.push([sample]);
    }
  }
  while (centroids.length > Math.max(2, cap)) {
    let closest = { a: 0, b: 1, distance: Infinity };
    for (let i = 0; i < centroids.length; i += 1) {
      for (let j = i + 1; j < centroids.length; j += 1) {
        const distance = rgbDistance(centroids[i].rgb, centroids[j].rgb);
        if (distance < closest.distance) closest = { a: i, b: j, distance };
      }
    }
    const heavy = centroids[closest.a].weight >= centroids[closest.b].weight ? closest.a : closest.b;
    const light = heavy === closest.a ? closest.b : closest.a;
    centroids[heavy].weight += centroids[light].weight;
    absorb(heavy, pools[light]);
    centroids.splice(light, 1);
    pools.splice(light, 1);
  }
  return centroids;
}

/**
 * VTracer paints each cluster with the average colour of everything it lumped
 * in, so JPEG art drifts: the red hat of a flat illustration comes back brown.
 * Measuring the pixels that are actually inside every painted region puts the
 * colour back where the artwork had it.
 */
function refitFills(
  doc: VectorDoc,
  context: CanvasRenderingContext2D,
  data: Uint8ClampedArray,
  width: number,
  height: number,
  paletteSize = 12,
): VectorDoc {
  const sampled: { index: number; swatch: Swatch }[] = [];
  // Hit-testing is not free, so the pass is capped: the largest regions and
  // the first few thousand get true colours, the rest keep the tracer's.
  const budget = Math.min(60_000, Math.max(6000, doc.shapes.length * 24));
  let tests = 0;
  for (const [index, shape] of doc.shapes.entries()) {
    if (!shape.fill || shape.fill === 'none') continue;
    // A layer with many contours spans the artboard, so its bounding box is a
    // meaningless window to sample from. Those keep the cluster colour.
    if ((shape.d.match(/M/g) || []).length > 12) continue;
    if (tests >= budget) break;
    const box = pathBounds(shape.d);
    if (box.width < 2 || box.height < 2) continue;
    const step = Math.max(2, Math.round(Math.sqrt(box.width * box.height) / 6));
    const path = new Path2D(shape.d);
    const rule: CanvasFillRule = shape.fillRule === 'nonzero' ? 'nonzero' : 'evenodd';
    const channels: [number[], number[], number[]] = [[], [], []];
    for (let y = box.y + step / 2; y < box.y + box.height; y += step) {
      for (let x = box.x + step / 2; x < box.x + box.width; x += step) {
        tests += 1;
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        if (!context.isPointInPath(path, x, y, rule)) continue;
        const i = (Math.floor(y) * width + Math.floor(x)) * 4;
        if (data[i + 3] < 8) continue;
        channels[0].push(data[i]);
        channels[1].push(data[i + 1]);
        channels[2].push(data[i + 2]);
      }
    }
    if (channels[0].length < 4) continue;
    const mid = (list: number[]) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)];
    sampled.push({
      index,
      swatch: { rgb: channels.map((list) => mid(list)) as [number, number, number], weight: Math.max(1, box.width * box.height) },
    });
  }
  if (!sampled.length) return doc;
  const centroids = clusterSwatches(sampled.map((entry) => entry.swatch), paletteSize);
  const nearestPaint = (rgb: [number, number, number]) => {
    const best = centroids.reduce((near, candidate) => (rgbDistance(candidate.rgb, rgb) < rgbDistance(near.rgb, rgb) ? candidate : near), centroids[0]);
    return `#${best.rgb.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
  };
  const shapes = doc.shapes.slice();
  for (const entry of sampled) {
    const shape = shapes[entry.index];
    const paint = nearestPaint(entry.swatch.rgb);
    if (colourDistance(paint, shape.fill as string) <= 14) continue;
    shapes[entry.index] = { ...shape, fill: paint, name: shape.name ? shape.name.replace(/#[0-9a-f]{6}$/i, paint) : shape.name };
  }
  // Regions the sampling budget skipped, and the ones whose many contours made a
  // bounding-box sample meaningless, kept the tracer's own average. That is how a
  // six-colour trace came back with khaki and slate paints no part of the artwork
  // was drawn with; every layer now answers to the palette the control set.
  for (const [index, shape] of shapes.entries()) {
    const fill = shape.fill;
    if (!fill || fill === 'none' || !/^#[0-9a-f]{6}$/.test(fill)) continue;
    const paint = nearestPaint(parseHex(fill));
    if (paint === fill) continue;
    shapes[index] = { ...shape, fill: paint, name: shape.name ? shape.name.replace(/#[0-9a-f]{6}$/i, paint) : shape.name };
  }
  return { ...doc, shapes };
}

/**
 * Traces a canvas with VTracer. The raster is bounded before tracing so a
 * 40 MP photo does not spend seconds clustering invisible detail.
 */
export async function vtraceCanvas(canvas: HTMLCanvasElement, options: VtracerOptions = {}): Promise<VectorDoc> {
  if (options.signal?.aborted) throw new Error('Cancelled');
  // The page presets and the slider must show the same ceiling the trace honours.
  // VTracer stops being faithful above a 2000 px raster. Measured on a fixture of
  // 12 dots and 6 hairlines carrying 0.77% of the canvas in ink, the traced layers
  // survive at 2000 px and collapse into the paper colour at 2100 px and above —
  // independent of colour count, detail, smoothing or the speckle gate, and the
  // same fixture at 2000x1900 is fine, so it is the edge length and not the pixel
  // area (gui/step112_area_vs_edge.mjs). The legacy contour tracer keeps the ink at
  // those sizes, so the defect is inside the WASM module (gui/step113_legacy_cliff.mjs).
  // Export size is unaffected: paths scale to `outputWidth`.
  const maxEdge = Math.max(200, Math.min(VTRACE_MAX_EDGE, options.maxEdge ?? 1600));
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
  const requested = Math.max(2, Math.min(32, options.colors ?? 8));
  // The raster was clustered with deliberate headroom; the finished palette is
  // what the control says. Doubling the request here left a "4 colour" trace with
  // seven paints, so the number the user set meant nothing in the saved file.
  const paletteSize = requested;
  return refitFills(svgToVectorDoc(svg), context, data, width, height, paletteSize);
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
  const signals = rasterArtSignals(data, width, height);
  small.width = small.height = 0;
  return vtracerSuits(signals);
}

/**
 * What the routing gate measures about a raster, kept apart from the decision
 * itself so a caller can log why an upload went where it did.
 */
export interface VtracerGateSignals {
  flatShare: number;
  topShare: number;
  palette: number;
}

/**
 * The three numbers the engine choice is made from, read off raw RGBA pixels.
 *
 * Separate from `prefersVtracer` because a harness outside the app has the pixels
 * from a decoder but no 2d context, and the routing decision is worth testing on
 * its own: sending multi-element art to the wrong tracer is invisible except as a
 * file with the elements merged.
 */
export function rasterArtSignals(data: Uint8ClampedArray, width: number, height: number): VtracerGateSignals {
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
  return { flatShare: flat / Math.max(1, sampled), topShare: top, palette: [...buckets.values()].filter((count) => count / total >= 0.004).length };
}

/** The gate itself, so the harness can read the decision and the signals apart. */
export function vtracerSuits(signals: VtracerGateSignals): boolean {
  // A wide palette is the tell that the art is really several objects or a
  // gradient, and the WASM module is the weaker engine for both. Measured over 12
  // real downloads (gui/step133_gate_signals.mjs, gui/step132_i2v_score.mjs): the
  // flat single-mark files trace 6-14x closer with VTracer (gitlab mean dE 0.54
  // against 4.47, tabler-ship 0.44 against 0.92), while anything carrying more
  // than about ten colours does better on the contour tracer (the Google mark
  // measures 0.37 mean dE there against 1.40 here, and a twelve-icon sheet keeps
  // 97.6% of its ink against 73.8%).
  return (signals.flatShare >= 0.6 || signals.topShare >= 0.9) && signals.palette <= 10;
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
  if (!visible.length) return doc;
  // An enclosed patch of the page colour is kept on purpose — a white label inside
  // a badge is artwork, not background — but the export then still paints it, and
  // the user needs to know that area is not transparent.
  const enclosed = visible.filter((shape) => shape.fill && colourDistance(shape.fill, backdrop) <= tolerance).length;
  return {
    ...doc,
    background: undefined,
    shapes: visible,
    notes: enclosed
      ? [...(doc.notes ?? []), `${enclosed} enclosed ${enclosed === 1 ? 'area keeps' : 'areas keep'} the removed backdrop colour instead of turning transparent.`]
      : doc.notes,
  };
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
