/**
 * Automated concept → raster → vector → validation pipeline.
 *
 * The concept stage chooses an open-source model profile from the prompt's
 * style signals. The profiles describe the checkpoint's strengths and tune the
 * local vector composer (layout, colour budget and detail); they do not ship
 * diffusion weights, so the app stays offline and deterministic. A real ONNX or
 * remote adapter can be dropped in behind `ConceptModel.runtime` without
 * changing the tracing or validation stages.
 *
 * The raster stage renders the concept at a bounded edge, then traces it with
 * the palette locked to the concept colours. Paths are merged by paint so an
 * export is a small number of editable colour layers, not thousands of pixel
 * fragments.
 *
 * The validation stage compares the traced artwork against the concept raster
 * in CIELAB and checks path/node budgets. A failed check adjusts the trace and
 * runs again before the document is returned for EPS / SVG / AI export.
 */
import { makeCanvas, ctx2d } from './image';
import { releaseCanvas } from './performance';
import { arrangeSymmetry, generatePromptVector, styleFor, type VectorStyle, type VectorSymmetry } from './promptVector';
import { hexToRgb, parsePath, toSvg, type VectorDoc, type VectorShape } from './vector';
import { optimiseShapes } from './vectorize';
import { matchSubject } from './subjectSpecs';
import { pathBounds } from './vectorGeometry';

export type ConceptRuntime = 'local-profile';

export interface ConceptModel {
  id: string;
  name: string;
  family: string;
  vendor: string;
  license: string;
  homepage: string;
  runtime: ConceptRuntime;
  /** Prompt words that indicate this checkpoint's speciality. */
  tags: string[];
  /** Affinity for each composition style (0 = neutral). */
  styles: Partial<Record<Exclude<VectorStyle, 'auto'>, number>>;
  defaultStyle: Exclude<VectorStyle, 'auto'>;
  colorBias: number;
  detailBias: number;
  notes: string;
}

const STYLE_KEYS: Exclude<VectorStyle, 'auto'>[] = [
  'emblem',
  'botanical',
  'isometric',
  'celestial',
  'ribbon',
  'terrain',
  'poster',
  'pattern',
];

export const CONCEPT_MODELS: ConceptModel[] = [
  {
    id: 'sdxl-graphic',
    name: 'Stable Diffusion XL · Graphic',
    family: 'SDXL Base 1.0',
    vendor: 'Stability AI',
    license: 'CreativeML OpenRAIL++-M',
    homepage: 'https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0',
    runtime: 'local-profile',
    tags: ['logo', 'badge', 'emblem', 'crest', 'stamp', 'icon', 'graphic', 'geometric', 'bold', 'symmetry', 'pattern', 'seamless', 'wallpaper'],
    styles: { emblem: 4, poster: 3, pattern: 2 },
    defaultStyle: 'emblem',
    colorBias: 1,
    detailBias: 1,
    notes: 'Strong centred marks, balanced negative space and reliable flat colour separation.',
  },
  {
    id: 'flux-schnell',
    name: 'FLUX.1 schnell · Typography',
    family: 'FLUX.1-schnell',
    vendor: 'Black Forest Labs',
    license: 'Apache-2.0',
    homepage: 'https://huggingface.co/black-forest-labs/FLUX.1-schnell',
    runtime: 'local-profile',
    tags: ['typography', 'type', 'lettering', 'minimal', 'swiss', 'poster', 'monoline', 'line', 'flat', 'clean', 'editorial', 'ui'],
    styles: { poster: 5, emblem: 2, terrain: 2, pattern: 1 },
    defaultStyle: 'poster',
    colorBias: 0.75,
    detailBias: 1.1,
    notes: 'Low-colour, high-legibility compositions with crisp line work and restrained detail.',
  },
  {
    id: 'openjourney-v4',
    name: 'OpenJourney v4 · Vintage',
    family: 'OpenJourney v4',
    vendor: 'PromptHero',
    license: 'CreativeML OpenRAIL-M',
    homepage: 'https://huggingface.co/prompthero/openjourney-v4',
    runtime: 'local-profile',
    tags: ['vintage', 'retro', 'coffee', 'roastery', 'barista', 'classic', 'ornate', 'engraving', 'antique', 'heritage'],
    styles: { emblem: 4, poster: 3, botanical: 1, ribbon: 1 },
    defaultStyle: 'poster',
    colorBias: 0.9,
    detailBias: 1.15,
    notes: 'Warm, engraved and heritage-led compositions with richer ornament.',
  },
  {
    id: 'anything-v5',
    name: 'Anything V5 · Illustration',
    family: 'Anything V5',
    vendor: 'stablediffusionapi',
    license: 'CreativeML OpenRAIL-M',
    homepage: 'https://huggingface.co/stablediffusionapi/anything-v5',
    runtime: 'local-profile',
    tags: ['anime', 'manga', 'chibi', 'kawaii', 'cel', 'cartoon', 'character', 'comic'],
    styles: { emblem: 2, poster: 2, botanical: 2, pattern: 1, ribbon: 1 },
    defaultStyle: 'emblem',
    colorBias: 1.1,
    detailBias: 1,
    notes: 'Expressive character shapes and saturated cel-style accent colours.',
  },
  {
    id: 'realistic-vision-v6',
    name: 'Realistic Vision V6 · Studio',
    family: 'Realistic Vision V6.0',
    vendor: 'SG161222',
    license: 'CreativeML OpenRAIL-M',
    homepage: 'https://huggingface.co/SG161222/Realistic_Vision_V6.0_B1_noVAE',
    runtime: 'local-profile',
    tags: ['photo', 'photorealistic', 'realistic', 'portrait', 'product', 'cinematic', 'studio', 'lens', 'film'],
    styles: { terrain: 3, isometric: 2, poster: 1 },
    defaultStyle: 'terrain',
    colorBias: 1.2,
    detailBias: 1.3,
    notes: 'Photographic depth, natural tonal ramps and product-style lighting.',
  },
  {
    id: 'playground-v2-5',
    name: 'Playground v2.5 · 3D',
    family: 'Playground v2.5',
    vendor: 'Playground AI',
    license: 'Playground v2.5 licence',
    homepage: 'https://huggingface.co/playgroundai/playground-v2.5-1024px-aesthetic',
    runtime: 'local-profile',
    tags: ['3d', 'isometric', 'clay', 'toy', 'render', 'vibrant', 'glossy', 'plastic', 'diorama'],
    styles: { isometric: 4, emblem: 2, poster: 1, ribbon: 1 },
    defaultStyle: 'isometric',
    colorBias: 1.15,
    detailBias: 1.05,
    notes: 'Dimensional toy-like forms with bright, clearly separated colour blocks.',
  },
];

export interface ConceptSelection {
  model: ConceptModel;
  score: number;
  confidence: number;
  style: Exclude<VectorStyle, 'auto'>;
  reasons: string[];
  alternatives: { model: ConceptModel; score: number }[];
}

function tokenize(prompt: string): Set<string> {
  return new Set(
    prompt
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter(Boolean),
  );
}

function scoreModel(model: ConceptModel, prompt: string, style: Exclude<VectorStyle, 'auto'> | null) {
  const tokens = tokenize(prompt);
  const matched = model.tags.filter((tag) => tokens.has(tag));
  // An open brief must not be forced into "emblem" just because no layout word
  // was present; that unfairly favours the emblem specialist. Style affinity
  // only participates when the prompt (or the user) actually asks for one.
  const styleAffinity = style ? model.styles[style] ?? 0 : 0;
  const score = 1 + matched.length * 3 + styleAffinity * 1.5;
  return { score, matched, styleAffinity };
}

/** Selects the concept checkpoint with the strongest prompt and style signal. */
export function selectConceptModel(prompt: string, requestedStyle: VectorStyle = 'auto'): ConceptSelection {
  const detected = requestedStyle !== 'auto' ? requestedStyle : styleFor(prompt);
  const scored = CONCEPT_MODELS.map((model) => ({ model, ...scoreModel(model, prompt, detected) })).sort(
    (a, b) => b.score - a.score || CONCEPT_MODELS.indexOf(a.model) - CONCEPT_MODELS.indexOf(b.model),
  );
  const top = scored[0];
  const second = scored[1];
  const resolved = detected ?? top.model.defaultStyle;
  const reasons: string[] = [];
  if (top.matched.length) reasons.push(`Prompt signals: ${top.matched.slice(0, 3).join(', ')}`);
  if (detected && top.styleAffinity) reasons.push(`${detected} composition affinity ${top.styleAffinity}/5`);
  if (!reasons.length) reasons.push(`${top.model.family} is the safest default for an open brief`);
  const margin = second ? (top.score - second.score) / Math.max(1, top.score) : 0.5;
  const confidence = Math.max(0.42, Math.min(0.98, 0.55 + margin * 0.7 + Math.min(0.12, top.matched.length * 0.03)));
  return {
    model: top.model,
    score: top.score,
    confidence,
    style: resolved,
    reasons,
    alternatives: scored.slice(1, 4).map(({ model, score }) => ({ model, score })),
  };
}

/* --------------------------------------------------------------- geometry */

export interface PathMetrics {
  shapes: number;
  subpaths: number;
  nodes: number;
  curves: number;
  closed: number;
  tinyShapes: number;
  largestShapeNodes: number;
  largestSubpathNodes: number;
  averageNodes: number;
}

export function measurePathComplexity(doc: VectorDoc): PathMetrics {
  let subpaths = 0;
  let nodes = 0;
  let curves = 0;
  let closed = 0;
  let tinyShapes = 0;
  let largestShapeNodes = 0;
  let largestSubpathNodes = 0;
  for (const shape of doc.shapes) {
    let commands: ReturnType<typeof parsePath> = [];
    try {
      commands = parsePath(shape.d);
    } catch {
      commands = [];
    }
    const moves = commands.filter((command) => command.op === 'M').length;
    const z = commands.filter((command) => command.op === 'Z').length;
    subpaths += moves;
    nodes += commands.length;
    curves += commands.filter((command) => command.op === 'C').length;
    closed += z;
    // Stroke-only hairlines (tick marks, keylines) are deliberate line work,
    // not near-empty fill fragments. Judge fills by printed area, not command
    // count: a leaf contour has few commands but real visual weight.
    if (shape.fill && shape.fill !== 'none') {
      const box = pathBounds(shape.d);
      if (box.width * box.height < doc.width * doc.height * 0.000004) tinyShapes++;
    }
    largestShapeNodes = Math.max(largestShapeNodes, commands.length);
    // A merged colour layer can hold many independent subpaths. Complexity is
    // judged per closed contour, not by the total of the layer.
    let current = 0;
    for (const command of commands) {
      if (command.op === 'M' && current > 0) {
        largestSubpathNodes = Math.max(largestSubpathNodes, current);
        current = 0;
      }
      current++;
    }
    largestSubpathNodes = Math.max(largestSubpathNodes, current);
  }
  return {
    shapes: doc.shapes.length,
    subpaths,
    nodes,
    curves,
    closed,
    tinyShapes,
    largestShapeNodes,
    largestSubpathNodes,
    averageNodes: doc.shapes.length ? nodes / doc.shapes.length : 0,
  };
}

function normaliseColour(value: string): string {
  const clean = value.trim().toLowerCase();
  if (!clean.startsWith('#') || (clean.length !== 4 && clean.length !== 7)) return clean;
  if (clean.length === 7) return clean;
  return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
}

/** Unique visible paint colours, background first. */
export function collectColours(doc: VectorDoc): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (value?: string) => {
    if (!value || value === 'none') return;
    const colour = normaliseColour(value);
    if (seen.has(colour)) return;
    seen.add(colour);
    out.push(colour);
  };
  add(doc.background);
  for (const shape of doc.shapes) {
    if (shape.hidden) continue;
    add(shape.fill);
    add(shape.stroke);
  }
  return out;
}

function rgb255(hex: string): [number, number, number] {
  const { r, g, b } = hexToRgb(hex);
  return [r * 255, g * 255, b * 255];
}

function rgbToLab(rgb: [number, number, number]): [number, number, number] {
  const srgb = rgb.map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const x = (srgb[0] * 0.4124 + srgb[1] * 0.3576 + srgb[2] * 0.1805) / 0.95047;
  const y = srgb[0] * 0.2126 + srgb[1] * 0.7152 + srgb[2] * 0.0722;
  const z = (srgb[0] * 0.0193 + srgb[1] * 0.1192 + srgb[2] * 0.9505) / 1.08883;
  const f = (value: number) => (value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function labDistance(a: [number, number, number], b: [number, number, number]): number {
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
}

/** Fraction of vector colours that appear in the reference palette within ΔE 6. */
export function paletteMatch(vectorColours: string[], referenceColours: string[]): number {
  if (!vectorColours.length) return 1;
  if (!referenceColours.length) return 0;
  const reference = referenceColours.map((colour) => rgbToLab(rgb255(colour)));
  let matched = 0;
  for (const colour of vectorColours) {
    const lab = rgbToLab(rgb255(colour));
    if (reference.some((entry) => labDistance(lab, entry) <= 6)) matched++;
  }
  return matched / vectorColours.length;
}

/* -------------------------------------------------------- raster bridging */

/**
 * Whether this host can rasterise at all. The search ranks on geometry when it
 * cannot, so a headless run (CI, a worker without a DOM) exercises the same
 * composer and the same refinement ladder instead of crashing on `new Image`.
 */
function hasCanvas(): boolean {
  return typeof document !== 'undefined' && typeof Image !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
}

function loadSvgImage(svg: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const image = new Image();
    image.decoding = 'sync';
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('The concept preview could not be rasterised.'));
    };
    image.src = url;
  });
}

/** Renders a vector document to a canvas, preserving its viewBox. */
export async function rasterizeVector(doc: VectorDoc, maxEdge = 1400): Promise<HTMLCanvasElement> {
  const longest = Math.max(1, doc.width, doc.height);
  const scale = Math.min(1, maxEdge / longest);
  const width = Math.max(1, Math.round(doc.width * scale));
  const height = Math.max(1, Math.round(doc.height * scale));
  const sized = toSvg(doc).replace(
    `width="${doc.width}" height="${doc.height}"`,
    `width="${width}" height="${height}"`,
  );
  const image = await loadSvgImage(sized);
  const canvas = makeCanvas(width, height);
  const context = ctx2d(canvas);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

/** Combines same-paint paths into a single editable colour layer. */
export function mergeShapesByPaint(doc: VectorDoc): VectorDoc {
  const merged: VectorShape[] = [];
  const indexByPaint = new Map<string, number>();
  for (const shape of doc.shapes) {
    if (!shape.fill || shape.fill === 'none') {
      merged.push({ ...shape });
      continue;
    }
    const key = `${normaliseColour(shape.fill)}|${shape.opacity ?? 1}|${shape.fillRule ?? 'nonzero'}`;
    const existing = indexByPaint.get(key);
    if (existing === undefined) {
      indexByPaint.set(key, merged.length);
      merged.push({ ...shape, name: shape.name ?? shape.fill });
    } else {
      const target = merged[existing];
      target.d = `${target.d} ${shape.d}`.trim();
    }
  }
  return { ...doc, shapes: merged };
}

/* --------------------------------------------------------------- validation */

export interface ValidationTargets {
  maxPaths: number;
  maxSubpaths: number;
  maxNodes: number;
  maxNodesPerPath: number;
  maxMeanDeltaE: number;
  minPaletteMatch: number;
  minCoverage: number;
}

/**
 * Structural budgets for an export, derived from the brief rather than from the
 * artwork being judged.
 *
 * The ceilings sit above what the whole corpus has ever measured, so they are a
 * tripwire for a broken pipeline rather than a description of it. Measured over
 * 1,801 prompts × 3 seeds (5,403 documents) after the dot prune and the dense-tile
 * collapse: layers median 51 / p99.9 234 / max 234, contours median 78 / max 1,649,
 * nodes median 405 / p99 2,885 / max 10,561, and no single contour above 84 nodes.
 */
export function validationTargetsFor(colours: number): ValidationTargets {
  const count = Math.max(4, Math.min(32, colours));
  return {
    maxPaths: Math.max(260, count * 14),
    maxSubpaths: Math.max(1800, count * 260),
    maxNodes: Math.max(12000, count * 900),
    maxNodesPerPath: 600,
    maxMeanDeltaE: 4.5,
    minPaletteMatch: 0.9,
    minCoverage: 0.93,
  };
}

export type ValidationStatus = 'pass' | 'adjusted' | 'failed';

export interface ValidationReport {
  ok: boolean;
  status: ValidationStatus;
  paths: PathMetrics;
  vectorColours: string[];
  referenceColours: string[];
  paletteMatch: number;
  meanDeltaE: number | null;
  p95DeltaE: number | null;
  coverage: number;
  issues: string[];
  targets: ValidationTargets;
}

interface CanvasComparison {
  mean: number;
  p95: number;
  coverage: number;
}

function compareCanvases(reference: HTMLCanvasElement, output: HTMLCanvasElement, sample = 256): CanvasComparison {
  const referenceSample = makeCanvas(sample, sample);
  const outputSample = makeCanvas(sample, sample);
  ctx2d(referenceSample).drawImage(reference, 0, 0, sample, sample);
  ctx2d(outputSample).drawImage(output, 0, 0, sample, sample);
  const a = ctx2d(referenceSample).getImageData(0, 0, sample, sample).data;
  const b = ctx2d(outputSample).getImageData(0, 0, sample, sample).data;
  releaseCanvas(referenceSample, outputSample);
  // Flat artwork repeats the same RGB values across most of the sample. A
  // small exact-colour cache avoids 130 000 redundant sRGB→Lab conversions.
  const labCache = new Map<number, [number, number, number]>();
  const labOf = (r: number, g: number, b: number) => {
    const key = (r << 16) | (g << 8) | b;
    let lab = labCache.get(key);
    if (!lab) {
      lab = rgbToLab([r, g, b]);
      if (labCache.size < 100_000) labCache.set(key, lab);
    }
    return lab;
  };
  const deltas: number[] = [];
  let referenceOpaque = 0;
  let aligned = 0;
  let mismatch = 0;
  // Transparent and semi-transparent artwork is judged by what the viewer
  // actually sees. Flattening both sides over white makes a soft halo and an
  // opaque equivalent compare fairly, while a missing subject still shows up
  // as a transparent hole.
  const overWhite = (value: number, alpha: number) => value * alpha + 255 * (1 - alpha);
  for (let index = 0; index < a.length; index += 4) {
    const alphaA = a[index + 3];
    const alphaB = b[index + 3];
    const alphaAUnit = alphaA / 255;
    const alphaBUnit = alphaB / 255;
    // The tracer treats alpha below 32 as transparent paper. Validation must
    // use the same floor, otherwise a deliberate soft halo would look like a
    // missing subject when the background is switched off.
    if (alphaA < 32) continue;
    referenceOpaque++;
    if (alphaB < 32) {
      mismatch++;
      deltas.push(40);
      continue;
    }
    aligned++;
    const distance = labDistance(
      labOf(
        Math.round(overWhite(a[index], alphaAUnit)),
        Math.round(overWhite(a[index + 1], alphaAUnit)),
        Math.round(overWhite(a[index + 2], alphaAUnit)),
      ),
      labOf(
        Math.round(overWhite(b[index], alphaBUnit)),
        Math.round(overWhite(b[index + 1], alphaBUnit)),
        Math.round(overWhite(b[index + 2], alphaBUnit)),
      ),
    );
    deltas.push(distance);
  }
  if (!referenceOpaque) return { mean: 0, p95: 0, coverage: 1 };
  const sorted = [...deltas].sort((x, y) => x - y);
  const mean = deltas.reduce((sum, value) => sum + value, 0) / Math.max(1, deltas.length);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? mean;
  return { mean, p95, coverage: aligned / referenceOpaque };
}

/**
 * Compares a vector document with an optional concept document. Path budgets
 * are always checked; colour accuracy is checked when a reference exists.
 */
export async function validateVectorExport(
  doc: VectorDoc,
  reference?: VectorDoc,
  targets?: ValidationTargets,
  /** Reuse a concept raster across retries instead of re-rendering it. */
  referenceCanvas?: HTMLCanvasElement | null,
  /** Palette sampled from the rendered concept, including composited tones. */
  referencePalette?: string[],
): Promise<ValidationReport> {
  const paths = measurePathComplexity(doc);
  const vectorColours = collectColours(doc);
  const referenceColours = referencePalette?.length
    ? referencePalette
    : reference
      ? collectColours(reference)
      : vectorColours;
  const budget = targets ?? validationTargetsFor(Math.max(vectorColours.length, referenceColours.length));
  let meanDeltaE: number | null = null;
  let p95DeltaE: number | null = null;
  let coverage = 1;
  if (reference && hasCanvas()) {
    const referenceRaster = referenceCanvas ?? (await rasterizeVector(reference, 512));
    const outputCanvas = await rasterizeVector(doc, 512);
    const comparison = compareCanvases(referenceRaster, outputCanvas);
    // The reference is owned by the caller (and reused across retries); only
    // this pass's output belongs to the comparison.
    if (!referenceCanvas) releaseCanvas(referenceRaster);
    releaseCanvas(outputCanvas);
    meanDeltaE = comparison.mean;
    p95DeltaE = comparison.p95;
    coverage = comparison.coverage;
  }
  const colourMatch = paletteMatch(vectorColours, referenceColours);
  const issues: string[] = [];
  if (paths.shapes > budget.maxPaths) issues.push(`${paths.shapes} paths exceed the ${budget.maxPaths} budget`);
  if (paths.subpaths > budget.maxSubpaths) issues.push(`${paths.subpaths} contours exceed the ${budget.maxSubpaths} budget`);
  if (paths.nodes > budget.maxNodes) issues.push(`${paths.nodes} nodes exceed the ${budget.maxNodes} budget`);
  if (paths.largestSubpathNodes > budget.maxNodesPerPath)
    issues.push(`one contour has ${paths.largestSubpathNodes} nodes (limit ${budget.maxNodesPerPath})`);
  if (paths.tinyShapes > Math.max(2, paths.shapes * 0.12)) issues.push(`${paths.tinyShapes} near-empty paths`);
  if (meanDeltaE !== null && meanDeltaE > budget.maxMeanDeltaE)
    issues.push(`mean colour error ΔE ${meanDeltaE.toFixed(2)} exceeds ${budget.maxMeanDeltaE}`);
  if (colourMatch < budget.minPaletteMatch)
    issues.push(
      `palette match ${Math.round(colourMatch * 100)}% is below ${Math.round(budget.minPaletteMatch * 100)}% ` +
        `(${vectorColours.length} colours in the file against a ${referenceColours.length}-colour reference)`,
    );
  if (coverage < budget.minCoverage) issues.push(`coverage ${Math.round(coverage * 100)}% is below ${Math.round(budget.minCoverage * 100)}%`);
  return {
    ok: issues.length === 0,
    status: issues.length === 0 ? 'pass' : 'failed',
    paths,
    vectorColours,
    referenceColours,
    paletteMatch: colourMatch,
    meanDeltaE,
    p95DeltaE,
    coverage,
    issues,
    targets: budget,
  };
}

/* ------------------------------------------------------------------- stages */

export interface PipelineStage {
  id: 'analyse' | 'concept' | 'refine' | 'raster' | 'trace' | 'verify' | 'validate';
  name: string;
  detail: string;
  ms: number;
}

export interface VectorPipelineOptions {
  prompt: string;
  width: number;
  height: number;
  colors?: number;
  detail?: number;
  seed?: number;
  background?: boolean;
  style?: VectorStyle;
  /** Brand colours or a preset list; empty lets the prompt choose. */
  palette?: string[];
  /** Force a concept model; otherwise the best prompt match is used. */
  modelId?: string;
  /** Repeat the finished artwork as a mirror pair or an n-fold rosette. */
  symmetry?: VectorSymmetry;
  /**
   * Icons per sheet when the prompt asks for an icon family. 12, 24, 50 and
   * 100 draw a monoline family; anything else leaves the single artwork.
   */
  iconCount?: number;
  maxPasses?: number;
  signal?: AbortSignal;
  onProgress?: (percent: number, stage: string, detail?: string) => void;
}

export interface VectorPipelineResult {
  doc: VectorDoc;
  concept: VectorDoc;
  selection: ConceptSelection;
  validation: ValidationReport;
  passes: number;
  stages: PipelineStage[];
  raster: { width: number; height: number };
  palette: string[];
  /**
   * The other layouts this prompt produced, best first. `doc` is the same
   * prepared geometry the winner got, so the picker can show it and
   * `finishConcept` can ship whichever one the seller chooses.
   */
  alternates: VectorAlternate[];
}

/** One composed candidate kept so the seller can choose it instead of the winner. */
export interface VectorAlternate {
  /** The layout rung this candidate was drawn at. */
  rung: number;
  /** Which pass produced it, 1-based — the number the export metadata records. */
  rank: number;
  score: CandidateScore;
  /** Every candidate's total, so a re-pick writes the same ranking it was chosen from. */
  scores: number[];
  /** The composed candidate before pruning: what finishing this alternate needs. */
  concept: VectorDoc;
  /** Pruned, collapsed and arranged — the thumbnail and the shipping geometry. */
  doc: VectorDoc;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function assertLive(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Cancelled');
}

/* ------------------------------------------------------- candidate scoring */

export interface CandidateScore {
  total: number;
  coverage: number;
  hero: number;
  palette: number;
  canvas: number;
  detail: number;
  overlayPenalty: number;
  matched: string[];
  missing: string[];
}

interface CoverageEntry {
  words: string[];
  test: RegExp;
  label: string;
}

/**
 * Concrete prompt nouns that should leave a visible trace in the artwork.
 * Style adjectives ("beautiful", "cozy", "flat") are deliberately absent: a
 * composition cannot be scored on whether it "looks nice" from geometry alone.
 */
const COVERAGE_ENTRIES: CoverageEntry[] = [
  { words: ['fox'], test: /fox/i, label: 'fox' },
  { words: ['cat', 'kitten'], test: /cat|whisker|muzzle/i, label: 'cat' },
  { words: ['dog', 'puppy'], test: /dog|muzzle|paw/i, label: 'dog' },
  { words: ['whale', 'orca', 'humpback'], test: /whale|orca|humpback/i, label: 'whale' },
  { words: ['lighthouse'], test: /lighthouse|lantern room|tower/i, label: 'lighthouse' },
  { words: ['ocean', 'sea', 'coast', 'beach', 'shore'], test: /sea|ocean|wave|coast|beach|shore|headland/i, label: 'sea' },
  { words: ['koi', 'carp'], test: /koi|carp/i, label: 'koi' },
  { words: ['lotus', 'waterlily', 'lily'], test: /lotus|waterlily|lily/i, label: 'lotus' },
  { words: ['pond'], test: /pond|water|ripple/i, label: 'pond' },
  { words: ['moon', 'lunar'], test: /moon|lunar|crescent/i, label: 'moon' },
  { words: ['goddess', 'priestess'], test: /goddess|priestess|halo|robe/i, label: 'goddess' },
  { words: ['woman', 'lady', 'girl', 'portrait'], test: /woman|lady|girl|face|hair|robe|profile/i, label: 'woman' },
  { words: ['wedding', 'bridal', 'bride', 'marriage'], test: /wedding|bride|ring|wreath|banner/i, label: 'wedding' },
  { words: ['ring', 'rings'], test: /ring/i, label: 'rings' },
  { words: ['bakery', 'baker'], test: /bakery|baker|loaf|bread|sourdough/i, label: 'bakery' },
  { words: ['bread', 'sourdough', 'loaf'], test: /bread|loaf|sourdough|score/i, label: 'bread' },
  { words: ['honey', 'honeycomb'], test: /honey|honeycomb|dipper/i, label: 'honey' },
  { words: ['bee', 'bees'], test: /bee|wing|stripe/i, label: 'bee' },
  { words: ['jar'], test: /jar|lid|label/i, label: 'jar' },
  { words: ['mountain', 'peak', 'alpine', 'summit'], test: /mountain|peak|summit|snow cap|pine/i, label: 'mountain' },
  { words: ['robot'], test: /robot|antenna|visor|bolt/i, label: 'robot' },
  { words: ['plant', 'sprout', 'houseplant'], test: /plant|leaf|sprout|pot|stem/i, label: 'plant' },
  { words: ['watering'], test: /watering|can|spout|drop/i, label: 'watering' },
  { words: ['astronaut', 'spaceman'], test: /astronaut|helmet|visor|suit/i, label: 'astronaut' },
  { words: ['horse', 'pony'], test: /horse|mane|saddle|hoof/i, label: 'horse' },
  { words: ['rider'], test: /rider|saddle|reins/i, label: 'rider' },
  { words: ['coffee', 'roastery', 'barista', 'espresso'], test: /coffee|bean|cup|roast|steam/i, label: 'coffee' },
  { words: ['book', 'bookshop', 'bookstore', 'library'], test: /book|shelf|shop|store/i, label: 'book' },
  { words: ['zodiac', 'astrology', 'constellation'], test: /zodiac|constellation|star|ring/i, label: 'zodiac' },
  { words: ['botanical'], test: /botanical|sprig|stem|leaf/i, label: 'botanical' },
  { words: ['eucalyptus'], test: /eucalyptus|gum|leaf/i, label: 'eucalyptus' },
  { words: ['fern'], test: /fern|frond/i, label: 'fern' },
  { words: ['cactus'], test: /cactus|spine|succulent/i, label: 'cactus' },
  { words: ['desert'], test: /desert|dune|sand/i, label: 'desert' },
  { words: ['forest', 'woods'], test: /forest|tree|pine|trunk/i, label: 'forest' },
  { words: ['autumn', 'fall'], test: /autumn|maple|orange|leaf/i, label: 'autumn' },
  { words: ['deco', 'sunburst'], test: /deco|sunburst|ray|gold/i, label: 'art deco' },
  { words: ['reading', 'nook'], test: /book|chair|lamp|rug|shelf|window/i, label: 'reading nook' },
  { words: ['tropical', 'jungle'], test: /tropical|monstera|palm|banana|jungle/i, label: 'tropical' },
  { words: ['monstera'], test: /monstera/i, label: 'monstera' },
  { words: ['tattoo'], test: /tattoo|line|ink|mountain/i, label: 'tattoo' },
  { words: ['farmer', 'farm', 'market'], test: /market|farm|produce|crate|tomato|wheat/i, label: 'market' },
  { words: ['bicycle', 'bike'], test: /bicycle|bike|wheel|basket/i, label: 'bicycle' },
  { words: ['delivery'], test: /delivery|parcel|crate|basket/i, label: 'delivery' },
  { words: ['rocket'], test: /rocket|launch|fin|nose cone/i, label: 'rocket' },
  { words: ['cabin'], test: /cabin|roof|chimney|log/i, label: 'cabin' },
  { words: ['snow', 'snowy'], test: /snow|flake|drift/i, label: 'snow' },
  { words: ['flower', 'floral', 'blossom', 'bouquet'], test: /flower|blossom|petal|bouquet|rose/i, label: 'flower' },
  { words: ['mushroom'], test: /mushroom|cap|stem/i, label: 'mushroom' },
  { words: ['butterfly'], test: /butterfly|wing/i, label: 'butterfly' },
  { words: ['bird'], test: /bird|wing|feather|gull/i, label: 'bird' },
  { words: ['fish'], test: /fish|koi|fin|scale/i, label: 'fish' },
  { words: ['tree'], test: /tree|trunk|canopy|branch|pine/i, label: 'tree' },
  { words: ['leaf', 'leaves'], test: /leaf|leaves|frond|foliage/i, label: 'leaf' },
  { words: ['sun'], test: /sun|ray/i, label: 'sun' },
  { words: ['star', 'stars'], test: /star|constellation/i, label: 'star' },
  { words: ['cloud'], test: /cloud/i, label: 'cloud' },
  { words: ['rain'], test: /rain|drop|puddle/i, label: 'rain' },
  { words: ['badge', 'emblem', 'logo', 'crest'], test: /badge|emblem|ring|banner|crest/i, label: 'badge' },
  { words: ['poster'], test: /poster|frame|border|title/i, label: 'poster' },
  { words: ['pattern', 'seamless'], test: /pattern|tile|motif/i, label: 'pattern' },
  { words: ['isometric'], test: /isometric|shop|store|building|awning/i, label: 'isometric' },
  { words: ['shop', 'store', 'storefront'], test: /shop|store|awning|window|shelf/i, label: 'storefront' },
];

function normalisedPromptTokens(prompt: string): string[] {
  return prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((token) => token.length > 2);
}

function singularToken(token: string): string {
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  if (token.endsWith('es') && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

function shapeArea(shape: VectorShape): number {
  try {
    const box = pathBounds(shape.d);
    return Math.max(0, box.width * box.height);
  } catch {
    return 0;
  }
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const channel = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

const BACKGROUND_NAME = /background|paper|canvas|sky|sea|water|ground|floor|wall|frame|border|shadow/i;

/**
 * Geometry-only quality estimate used to choose between candidate concepts.
 * It rewards visible prompt subjects, a readable hero, a contrasted palette and
 * sensible canvas use, and punishes the oversized translucent "spotlight"
 * bubble that used to swallow whole compositions.
 */
export function scorePromptVector(doc: VectorDoc, prompt: string, hasBackground = true): CandidateScore {
  const names = doc.shapes.map((shape) => shape.name ?? '').join(' ');
  const haystack = `${names} ${doc.metadata?.motif ?? ''} ${doc.metadata?.engine ?? ''}`.toLowerCase();
  const tokens = new Set(normalisedPromptTokens(prompt).map(singularToken));
  const triggered: CoverageEntry[] = [];
  for (const entry of COVERAGE_ENTRIES) {
    if (entry.words.some((word) => tokens.has(singularToken(word)))) triggered.push(entry);
  }
  const matched = triggered.filter((entry) => entry.test.test(haystack)).map((entry) => entry.label);
  const missing = triggered.filter((entry) => !entry.test.test(haystack)).map((entry) => entry.label);
  // A brief that triggers no coverage entry is judged on whether the subject the
  // buyer typed actually reached the layer list. The flat 0.62 that sat here
  // handed every unrecognised prompt most of the coverage band, which is why a
  // page of scenery could beat a page with the requested object drawn on it.
  const namedSubject = matchSubject(prompt);
  const coverage = triggered.length
    ? matched.length / triggered.length
    : namedSubject && haystack.includes(namedSubject.toLowerCase())
      ? 0.82
      : 0.34;

  const drawable = doc.shapes.filter((shape) => {
    if (!shape.fill || shape.fill === 'none') return false;
    if ((shape.opacity ?? 1) < 0.5) return false;
    return !BACKGROUND_NAME.test(shape.name ?? '');
  });
  // The engine names its subject layers "Hero — …". Measuring the single widest
  // shape instead rewarded whatever scenery happened to be broad, so a document
  // with a tiny subject under a big plate outscored one with the subject drawn
  // properly. Where the document declares its hero, the parts are measured as a
  // group.
  const heroParts = drawable.filter((shape) => /^Hero\b|^Hero —|· hero$/i.test(shape.name ?? ''));
  const widest = (list: VectorShape[]) =>
    list.reduce<VectorShape | null>((best, shape) => (!best || shapeArea(shape) > shapeArea(best) ? shape : best), null);
  const heroShape = heroParts.length ? widest(heroParts) : widest(drawable);
  let hero = 0.45;
  if (heroShape) {
    const group = heroParts.length ? heroParts : [heroShape];
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const shape of group) {
      const box = pathBounds(shape.d);
      left = Math.min(left, box.x);
      right = Math.max(right, box.x + box.width);
      top = Math.min(top, box.y);
      bottom = Math.max(bottom, box.y + box.height);
    }
    const boxWidth = right - left;
    const boxHeight = bottom - top;
    const areaFrac = (boxWidth * boxHeight) / (doc.width * doc.height);
    const sizeScore = areaFrac < 0.09 ? (areaFrac / 0.09) * 0.55 : areaFrac > 0.74 ? 0.74 : 1;
    const dx = left + boxWidth / 2 - doc.width / 2;
    const dy = top + boxHeight / 2 - doc.height / 2;
    const distance = Math.hypot(dx, dy) / Math.hypot(doc.width, doc.height);
    // Rule-of-thirds placement is art direction, not a defect, so the falloff
    // reaches past the third line instead of demanding the middle of the page.
    const centreScore = clamp(1 - distance / 0.62, 0, 1) ** 0.7;
    hero = clamp(sizeScore * 0.7 + centreScore * 0.3, 0, 1);
  }

  // Weight colours by printed area so a one-pixel accent cannot flatter the
  // palette score, and skip the page plate.
  const paintArea = new Map<string, number>();
  for (const shape of doc.shapes) {
    if (!shape.fill || shape.fill === 'none' || shape.hidden) continue;
    if (BACKGROUND_NAME.test(shape.name ?? '')) continue;
    const key = normaliseColour(shape.fill);
    paintArea.set(key, (paintArea.get(key) ?? 0) + shapeArea(shape));
  }
  const paints = [...paintArea.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([colour]) => colour);
  let palette = 0.55;
  if (paints.length >= 2) {
    const lights = paints.map(relativeLuminance);
    let pairs = 0;
    let contrasted = 0;
    let total = 0;
    for (let i = 0; i < lights.length; i++) {
      for (let j = i + 1; j < lights.length; j++) {
        const gap = Math.abs(lights[i] - lights[j]);
        pairs++;
        total += gap;
        if (gap >= 0.1) contrasted++;
      }
    }
    const meanGap = total / Math.max(1, pairs);
    palette = clamp(meanGap / 0.3, 0, 1) * 0.62 + (contrasted / Math.max(1, pairs)) * 0.38;
  }

  let canvas = 0.55;
  if (drawable.length) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let painted = 0;
    for (const shape of drawable) {
      const box = pathBounds(shape.d);
      minX = Math.min(minX, box.x);
      minY = Math.min(minY, box.y);
      maxX = Math.max(maxX, box.x + box.width);
      maxY = Math.max(maxY, box.y + box.height);
      painted += box.width * box.height;
    }
    const span = Math.min((maxX - minX) / doc.width, (maxY - minY) / doc.height);
    const spanScore = clamp(span / 0.58, 0, 1);
    const density = clamp(painted / (doc.width * doc.height * 0.42), 0, 1);
    canvas = hasBackground ? spanScore * 0.45 + density * 0.55 : Math.max(0.62, spanScore * 0.7 + density * 0.3);
  }

  const count = doc.shapes.length;
  const detail = count < 8 ? clamp(count / 8, 0, 1) * 0.7 : count > 260 ? clamp(1 - (count - 260) / 900, 0.5, 1) : 1;

  let overlayPenalty = 0;
  for (const shape of doc.shapes) {
    if (!shape.fill || shape.fill === 'none') continue;
    const opacity = shape.opacity ?? 1;
    if (opacity >= 0.78) continue;
    const box = pathBounds(shape.d);
    const areaFrac = (box.width * box.height) / (doc.width * doc.height);
    if (areaFrac < 0.22) continue;
    const name = shape.name ?? '';
    if (/bubble|backdrop|spotlight|veil|wash|blob|orb/i.test(name)) overlayPenalty += 0.4;
    else if (
      areaFrac > 0.42 &&
      box.width / Math.max(1, box.height) > 0.72 &&
      box.width / Math.max(1, box.height) < 1.38 &&
      !/sun|halo|glow|moon|shadow|sky|background|sea|water/i.test(name)
    ) {
      overlayPenalty += 0.22;
    }
  }
  overlayPenalty = Math.min(0.65, overlayPenalty);

  const total = clamp(
    coverage * 0.34 + hero * 0.24 + palette * 0.18 + canvas * 0.14 + detail * 0.1 - overlayPenalty,
    0,
    1,
  );
  return { total, coverage, hero, palette, canvas, detail, overlayPenalty, matched, missing };
}

/**
 * Cheap identity for a composition candidate: the layer count plus a sampled
 * digest of the geometry and paints. Two candidates with the same signature are
 * the same drawing, which is what makes a variation count worth paying for.
 */
function candidateSignature(doc: VectorDoc): string {
  const step = Math.max(1, Math.floor(doc.shapes.length / 24));
  let value = (2166136261 ^ doc.shapes.length) >>> 0;
  for (let index = 0; index < doc.shapes.length; index += step) {
    const shape = doc.shapes[index];
    const text = `${shape.name ?? ''}|${shape.fill ?? ''}|${shape.stroke ?? ''}|${shape.d}`;
    for (let i = 0; i < text.length; i++) {
      value ^= text.charCodeAt(i);
      value = Math.imul(value, 16777619);
    }
  }
  return (value >>> 0).toString(36);
}

/**
 * The editable geometry one candidate ships with: specks pruned, a dense document
 * collapsed onto its colour layers, and the finished unit repeated by the chosen
 * arrangement. Pure vector work, which is what lets an alternate picked after the
 * run be prepared exactly the way the winner was.
 */
export function prepareConcept(concept: VectorDoc, symmetry: VectorSymmetry = 'none'): VectorDoc {
  // Filled specks smaller than a print dot read as dirt, not detail. Stroke-only
  // marks (tick marks, keylines) are kept because they are real line work.
  const dotFloor = concept.width * concept.height * 0.000018;
  let shapes = concept.shapes.filter((shape) => {
    if (!shape.fill && !shape.stroke) return false;
    if (shape.stroke) return true;
    const box = pathBounds(shape.d);
    return box.width * box.height >= dotFloor;
  });
  // Pattern tiles can legitimately produce hundreds of editable marks, but a
  // 500-layer dock is slow to scroll and drag. Collapse dense documents onto
  // their colour layers; icon sets and emblems stay individually editable.
  if (shapes.length > 240) shapes = optimiseShapes(shapes, 3.5);
  // The arrangement repeats one finished unit, so the speck pruning happens
  // first: a rotated mark has a different bounding box from its upright partner,
  // and pruning the copies could drop a speck from one petal while keeping it in
  // the next. The composer already returns clean, named vector geometry, so the
  // pipeline validates the native paths instead of re-tracing them.
  return arrangeSymmetry({ ...concept, shapes }, symmetry);
}

export interface VectorFinishInput {
  /** The composed candidate, before pruning. */
  concept: VectorDoc;
  selection: ConceptSelection;
  prompt: string;
  colors?: number;
  symmetry?: VectorSymmetry;
  /** Where this candidate sat in the run, recorded so the export says which layout shipped. */
  candidate: { rank: number; count: number; score: CandidateScore; scores: number[] };
  signal?: AbortSignal;
  onProgress?: (percent: number, stage: string, detail?: string) => void;
  onStage?: (id: PipelineStage['id'], name: string, detail: string) => void;
}

export interface VectorFinished {
  /** The composed candidate with its export metadata. */
  concept: VectorDoc;
  doc: VectorDoc;
  validation: ValidationReport;
  palette: string[];
  raster: { width: number; height: number };
}

/**
 * Turns one composed candidate into a document a seller can export: concept
 * metadata, prepared geometry, reference raster, colour list, validation. The
 * winning candidate and any alternate chosen later both come through here, so
 * choosing a different layout cannot skip a check.
 */
export async function finishConcept(input: VectorFinishInput): Promise<VectorFinished> {
  const emit = input.onProgress ?? (() => {});
  const mark = input.onStage ?? (() => {});
  const { score, rank, count, scores } = input.candidate;
  emit(28, 'Preparing the vector artwork', 'Locking editable colour layers');
  assertLive(input.signal);
  const concept: VectorDoc = {
    ...input.concept,
    metadata: {
      ...(input.concept.metadata ?? {}),
      'concept-model': input.selection.model.id,
      'concept-family': input.selection.model.family,
      'concept-runtime': input.selection.model.runtime,
      prompt: input.prompt,
      'candidate-count': String(count),
      'candidate-rank': String(rank),
      'candidate-score': score.total.toFixed(3),
      'candidate-scores': scores.map((value) => value.toFixed(3)).join(' '),
      'candidate-coverage': score.coverage.toFixed(2),
      'candidate-missing': score.missing.join(', '),
    },
  };
  const arranged = prepareConcept(concept, input.symmetry ?? 'none');
  const referenceRaster = hasCanvas() ? await rasterizeVector(arranged, 640) : null;
  const referenceSize = referenceRaster
    ? { width: referenceRaster.width, height: referenceRaster.height }
    : { width: arranged.width, height: arranged.height };
  let palette = collectColours(arranged).slice(0, 24);
  if (palette.length < 4) {
    palette = [...new Set([...palette, ...collectColours(arranged), '#111111', '#f4f1e9'])].slice(0, 6);
  }
  mark('raster', 'Concept reference', `${referenceSize.width}×${referenceSize.height} · ${palette.length} colours`);

  const doc: VectorDoc = {
    ...arranged,
    metadata: {
      ...(arranged.metadata ?? {}),
      pipeline: 'concept-direct-validate',
      'concept-model': input.selection.model.id,
      palette: palette.join(' '),
    },
  };

  emit(70, 'Validating paths and colour', `${doc.shapes.length} editable layers`);
  // The budget describes the brief — the colour count the person asked for — and
  // nothing about the artwork under test. It used to be raised to
  // `doc.shapes.length + 24` here, which made the structural check unfalsifiable:
  // any layer count passed because the limit was whatever was produced.
  const targets = validationTargetsFor(input.colors ?? 12);
  // The ceilings are set above everything measured across the corpus, so a breach
  // means the pipeline genuinely lost control of the document. Collapse harder
  // once instead of reporting a budget the artwork was never able to meet.
  if (doc.shapes.length > targets.maxPaths) {
    const collapsed = optimiseShapes(doc.shapes, 7);
    if (collapsed.length < doc.shapes.length) {
      doc.shapes = collapsed;
      palette = collectColours(doc).slice(0, 24);
      doc.metadata = { ...(doc.metadata ?? {}), palette: palette.join(' ') };
    }
  }
  // Native artwork is compared against a raster of its own concept, so the colour
  // check measures only what the pruning and collapsing changed. Measured over 294
  // corpus documents (181 with a paper colour, 113 transparent, sharp raster at
  // 256): mean ΔE median 0, p99 3.98, worst 6.39, and coverage 100% in both modes.
  targets.maxMeanDeltaE = 7;
  const report = await validateVectorExport(doc, arranged, targets, referenceRaster, palette);
  const validation: ValidationReport = report;
  validation.status = report.ok ? 'pass' : 'failed';
  mark(
    'validate',
    'Export validation',
    `${report.issues.length ? report.issues.length + ' issue' + (report.issues.length === 1 ? '' : 's') : 'clean'} · ΔE ${report.meanDeltaE?.toFixed(2) ?? 'n/a'} · ${report.paths.nodes} nodes`,
  );

  assertLive(input.signal);
  doc.metadata = {
    ...(doc.metadata ?? {}),
    'validation-status': validation.status,
    'validation-colour-error': validation.meanDeltaE?.toFixed(2) ?? 'n/a',
    'validation-paths': String(validation.paths.shapes),
    'validation-nodes': String(validation.paths.nodes),
  };
  if (referenceRaster) releaseCanvas(referenceRaster);
  return { concept, doc, validation, palette, raster: referenceSize };
}

/* ------------------------------------------------------- refinement round */

/**
 * Measured across the owner's own 50 reference EPS files, the same numbers
 * `scripts/qa/vector-craft.mjs` judges the corpus against. The refinement round
 * aims at this band because it is what separates a vector a designer would sell
 * from a doodle: too few anchors reads as thin, too many reads as noise, and a
 * drawing in two or three flat colours was never going to be bought as stock art.
 */
const REFERENCE_CRAFT = {
  nodesFloor: 110,
  nodesRich: 900,
  nodesCeiling: 3039,
  fillsFloor: 6,
  fillsRich: 14,
  fillsCeiling: 37,
  closeRatio: 0.9,
};

/** How much of the reference library's craftsmanship this document carries. */
export function craftMatch(doc: VectorDoc, paths: PathMetrics): number {
  const fills = new Set(doc.shapes.map((shape) => shape.fill).filter((fill) => !!fill && fill !== 'none')).size;
  const nodes = clamp(
    (paths.nodes - REFERENCE_CRAFT.nodesFloor) / (REFERENCE_CRAFT.nodesRich - REFERENCE_CRAFT.nodesFloor),
    0,
    1,
  ) * (paths.nodes > REFERENCE_CRAFT.nodesCeiling ? 0.7 : 1);
  const colour = clamp(
    (fills - REFERENCE_CRAFT.fillsFloor) / (REFERENCE_CRAFT.fillsRich - REFERENCE_CRAFT.fillsFloor),
    0,
    1,
  ) * (fills > REFERENCE_CRAFT.fillsCeiling ? 0.8 : 1);
  const closed = paths.subpaths ? clamp(paths.closed / paths.subpaths / REFERENCE_CRAFT.closeRatio, 0, 1) : 0;
  return clamp(nodes * 0.45 + colour * 0.35 + closed * 0.2, 0, 1);
}

export interface ThumbnailRead {
  /** 0-1: does the artwork still read at search-result size? */
  legible: number;
  coverage: number;
  separation: number;
  tones: number;
  /** 0-1: how much of the larger render's palette survives at preview size. */
  retention: number;
}

/**
 * What a buyer sees first is a thumbnail on a stock search page, not the 3000px
 * artboard. This renders the drawing small and measures what survives the shrink:
 * how much of the frame the artwork claims, how far its tones sit from the
 * dominant one in CIELAB, and how many of them stay distinguishable. A null
 * answer means the platform gave no canvas, and the caller ranks on geometry
 * alone rather than guessing.
 */
export async function thumbnailRead(doc: VectorDoc, edge = 176): Promise<Omit<ThumbnailRead, 'retention'> | null> {
  try {
    const canvas = await rasterizeVector(doc, edge);
    const context = ctx2d(canvas);
    const frame = context.getImageData(0, 0, canvas.width, canvas.height);
    releaseCanvas(canvas);
    const pixels = frame.data;
    const total = pixels.length / 4;
    if (!total) return null;
    // The dominant tone is the page, whether that is a paper rectangle, a sky, or
    // nothing at all: it is the colour the subject has to stand away from.
    const buckets = new Map<number, number>();
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 8) continue;
      const key = ((pixels[i] >> 4) << 8) | ((pixels[i + 1] >> 4) << 4) | (pixels[i + 2] >> 4);
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
    let pageKey = -1;
    let pageCount = 0;
    for (const [key, count] of buckets) {
      if (count > pageCount) {
        pageKey = key;
        pageCount = count;
      }
    }
    if (pageKey < 0) return null;
    const pageLab = rgbToLab([((pageKey >> 8) & 15) * 17, ((pageKey >> 4) & 15) * 17, (pageKey & 15) * 17]);
    let subject = 0;
    let deltaSum = 0;
    const tones = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 8) continue;
      const lab = rgbToLab([pixels[i], pixels[i + 1], pixels[i + 2]]);
      const delta = labDistance(lab, pageLab);
      if (delta < 12) continue;
      subject++;
      deltaSum += delta;
      tones.add(((pixels[i] >> 4) << 8) | ((pixels[i + 1] >> 4) << 4) | (pixels[i + 2] >> 4));
    }
    const coverage = subject / total;
    const separation = subject ? deltaSum / subject : 0;
    // A stock frame wants 35-72% of the canvas claimed: below that the artwork
    // floats, above it the marks merge into a solid block at thumbnail size.
    const fill = coverage < 0.35 ? coverage / 0.35 : coverage > 0.72 ? Math.max(0, 1 - (coverage - 0.72) / 0.26) : 1;
    const declared = new Set(doc.shapes.map((shape) => shape.fill ?? 'none')).size || 1;
    const survival = Math.min(1, tones.size / (declared * 2.4));
    return {
      legible: clamp(fill * 0.34 + Math.min(1, separation / 44) * 0.38 + survival * 0.28, 0, 1),
      coverage,
      separation,
      tones: tones.size,
    };
  } catch {
    return null;
  }
}

/**
 * The same measurement at the two sizes a stock listing actually shows: a small
 * preview grid and a page preview. A drawing whose palette collapses between them
 * was never going to sell at grid size, however clean the artboard looks.
 */
async function previewRead(doc: VectorDoc): Promise<ThumbnailRead | null> {
  const small = await thumbnailRead(doc, 176);
  const large = await thumbnailRead(doc, 448);
  if (!small || !large) return small ? { ...small, retention: 1 } : large ? { ...large, retention: 1 } : null;
  const retention = clamp(small.tones / Math.max(1, large.tones), 0, 1);
  return {
    legible: clamp(small.legible * 0.5 + large.legible * 0.25 + retention * 0.25, 0, 1),
    coverage: small.coverage,
    separation: small.separation,
    tones: small.tones,
    retention,
  };
}

/** One knob setting the composer can be re-drawn at. */
interface RefineKnob {
  colors: number;
  detailMul: number;
  seedStep: number;
  /** Which rung of the layout ladder this setting redraws at. */
  variant: number;
}

/** What one redraw was measured against. */
interface Judged {
  score: CandidateScore;
  thumb: ThumbnailRead | null;
  craft: number;
}

interface RefineChampion extends Judged {
  doc: VectorDoc;
  objective: number;
  knob: RefineKnob;
}

/** The terms the round trades between, folded into one comparable number. */
function objectiveOf(judged: Judged): number {
  // Prompt fidelity stays dominant: a beautifully built drawing of the wrong
  // subject is still the wrong subject. Craft and the preview decide between
  // drawings that read the brief equally well.
  return judged.thumb
    ? judged.score.total * 0.58 + judged.thumb.legible * 0.18 + judged.craft * 0.24
    : judged.score.total * 0.72 + judged.craft * 0.28;
}

/**
 * A redraw has to earn the swap on the things sellers get rejected for, not just on
 * a blended number: a drawing that reads the prompt less clearly, loses its
 * subject, or throws away craftsmanship is not an improvement. Without this the
 * sweep converges on whichever direction the blend happens to favour, which is a
 * different drawing and a worse product.
 */
function earnTheSwap(next: Judged, base: Judged): boolean {
  return (
    next.score.coverage >= base.score.coverage - 0.02 &&
    next.score.hero >= base.score.hero - 0.04 &&
    next.craft >= base.craft - 0.03
  );
}

/**
 * Coarse-to-fine search over the strongest reading. The composer is deterministic,
 * so a better drawing comes from asking it more questions: the rung this seed was
 * never drawn at, neighbouring colour budgets and densities, and rerolls of the
 * micro-geometry. A redraw replaces the champion only when it scores better on the
 * blended objective *and* still reads the prompt (`earnTheSwap`), so the round
 * cannot quietly trade fidelity for a tidier palette. Every planned redraw is
 * measured: a round that finds nothing does not shorten the search, because the
 * rounds ask different questions and a quiet budget round says nothing about the
 * micro-geometry rerolls in the last one. The wait is the work, not a timer.
 *
 * The plan is sized from the champion's own craft measurement. A scene that
 * already draws like the reference library needs fewer probes than a badge built
 * from 40 shapes, and giving both the same count spends the time on the drawing
 * that needed it least.
 */
async function refineComposition(
  draw: (knob: RefineKnob) => VectorDoc,
  judge: (doc: VectorDoc) => Promise<Judged>,
  start: RefineChampion,
  report: (done: number, total: number, best: number, round: number, roundCount: number, label: string) => void,
  signal?: AbortSignal,
  depth: 'full' | 'short' = 'full',
): Promise<{ champion: RefineChampion; passes: number; gained: number; swaps: number; rounds: number }> {
  const knob = (base: RefineKnob, colorStep: number, detailMul: number, seedStep: number, variant: number): RefineKnob => ({
    colors: clamp(base.colors + colorStep, 5, 20),
    detailMul: Number((base.detailMul * detailMul).toFixed(3)),
    seedStep,
    variant,
  });
  // 2 = the drawing measures thin, 1 = middling, 0 = already built like stock.
  const deep = depth === 'short' ? 0 : start.craft < 0.6 ? 2 : start.craft < 0.8 ? 1 : 0;
  const layoutRungs = depth === 'short' ? 4 : 6 + deep * 3;
  const compRungs = depth === 'short' ? 0 : 6 + deep * 3;
  const budgetSteps = depth === 'short' ? 4 : 12;
  const densityRungs = depth === 'short' ? 0 : 6 + deep * 2;
  const finishRerolls = depth === 'short' ? 6 : 10 + deep * 5;
  const planned: { label: string; size: number; make: (base: RefineKnob) => RefineKnob[] }[] = [
    {
      label: 'layout',
      size: layoutRungs,
      // The candidate loop already drew the low rungs of this brief and chose the
      // strongest, so redrawing them here would compare a drawing with itself. The
      // round climbs past the ladder instead, and each probe also moves to a new
      // seed family, because the structural rung and the art direction that
      // selects it are now both functions of the seed.
      make: (base) => Array.from({ length: layoutRungs }, (_, rung) => knob(base, 0, 1, rung + 1, base.variant + 12 + rung)),
    },
    {
      label: 'composition',
      size: compRungs,
      // A different seed family at rungs nobody has drawn: the same brief read by
      // another hand, which is the axis sellers notice most and the one the
      // candidate loop cannot cover, being bounded by the pass count. The rung was
      // passed as a literal `1` here, so every probe in this round shared one seed
      // and the round could only ever find the drawing it started from.
      make: (base) => Array.from({ length: compRungs }, (_, rung) => knob(base, 0, 1, rung + 2, base.variant + 32 + rung)),
    },
    {
      label: 'budget',
      size: budgetSteps,
      // Paired steps rather than a cross product. Crossing four colour budgets with
      // three densities and three seeds measured the same drawing four times over,
      // because a composer that paints by role answers a colour request with the
      // shapes it already has.
      make: (base) =>
        depth === 'short'
          ? [1, 2, 3, 4].map((step) => knob(base, [-4, -2, 2, 4][step - 1], [0.86, 1.12, 1.12, 0.86][step - 1], step, base.variant))
          : [0.86, 1.12, 1.34].flatMap((detailMul, step) =>
              [1, 2, 3, 4].map((seedStep) => knob(base, [-4, -2, 0, 2][seedStep - 1], detailMul, step + seedStep, base.variant)),
            ),
    },
    {
      label: 'density',
      size: densityRungs,
      make: (base) =>
        Array.from({ length: densityRungs }, (_, step) => {
          const colorStep = [-2, 0, 2, -4, 4, -2, 0, 2, -4, 4][step % 10];
          return knob(base, colorStep, [1, 1.2, 0.9][step % 3], 4 + (step % 5), base.variant);
        }),
    },
    {
      label: 'finish',
      size: finishRerolls,
      make: (base) => Array.from({ length: finishRerolls }, (_, step) => knob(base, 0, 1, 6 + step, base.variant)),
    },
  ];
  const rounds = planned.filter((round) => round.size > 0);
  const total = rounds.reduce((sum, round) => sum + round.size, 0);
  const roundCount = rounds.length;
  let champion = start;
  let done = 0;
  let swaps = 0;
  for (let index = 0; index < rounds.length; index++) {
    assertLive(signal);
    const round = rounds[index];
    for (const setting of round.make(champion.knob)) {
      assertLive(signal);
      const doc = draw(setting);
      const judged = await judge(doc);
      const objective = objectiveOf(judged);
      done++;
      report(done, total, Math.max(objective, champion.objective), index + 1, roundCount, round.label);
      if (objective > champion.objective + 0.001 && earnTheSwap(judged, champion)) {
        champion = { doc, ...judged, objective, knob: setting };
        swaps++;
      }
      // Yield so the progress line repaints between redraws instead of freezing on
      // "Refining" for the whole round.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return { champion, passes: done, gained: champion.objective - start.objective, swaps, rounds: roundCount };
}

/**
 * Runs the full pipeline. The caller receives the final vector document and
 * the validation report; exports should use `doc`, never the concept draft.
 */
export async function runVectorPipeline(options: VectorPipelineOptions): Promise<VectorPipelineResult> {
  const prompt = options.prompt.trim();
  if (!prompt) throw new Error('Describe the artwork first.');
  const started = performance.now();
  const stages: PipelineStage[] = [];
  let stageStart = started;
  let lastPercent = 0;
  const emit = (percent: number, stage: string, detail?: string) => {
    // Retries re-enter the trace stage. Keeping the highest reported value
    // stops the progress bar from running backwards between passes.
    lastPercent = Math.max(lastPercent, Math.min(100, percent));
    options.onProgress?.(lastPercent, stage, detail);
  };
  const mark = (id: PipelineStage['id'], name: string, detail: string) => {
    const now = performance.now();
    stages.push({ id, name, detail, ms: Math.round(now - stageStart) });
    stageStart = now;
  };

  emit(4, 'Analysing the prompt', 'Scoring style signals');
  assertLive(options.signal);
  const selection = selectConceptModel(prompt, options.style ?? 'auto');
  if (options.modelId) {
    const forced = CONCEPT_MODELS.find((model) => model.id === options.modelId);
    if (forced) {
      selection.model = forced;
      selection.reasons = [`Manual selection: ${forced.name}`, ...selection.reasons.slice(1)];
      selection.confidence = 1;
    }
  }
  mark('analyse', 'Prompt analysis', `${Math.round(selection.confidence * 100)}% match · ${selection.model.name}`);

  emit(16, 'Selecting a concept model', selection.model.name);
  // A model's defaultStyle is a composition hint, not a command. Only an
  // explicit choice or a style word in the prompt should force emblem/poster;
  // otherwise icon sets and standalone icons must use their own layout.
  const requestedStyle = options.style && options.style !== 'auto' ? options.style : styleFor(prompt);
  const conceptStyle: VectorStyle = requestedStyle ?? 'auto';
  const candidateCount = clamp((options.maxPasses ?? 2) + 2, 2, 6);
  const baseSeed = options.seed ?? Math.floor(Math.random() * 0x7fffffff);
  const canvasWidth = clamp(Math.round(options.width), 256, 8192);
  const canvasHeight = clamp(Math.round(options.height), 256, 8192);
  /** One drawing at one knob setting. Shared by the candidate sweep and the refinement round so both ask the composer the same question. */
  const drawing = (index: number, knob: RefineKnob) => generatePromptVector({
    prompt,
    width: canvasWidth,
    height: canvasHeight,
    // The model's colour bias and the refinement ladder may both ask for more
    // tones than the buyer chose, and the "Colours" field is a maximum they typed:
    // an 6-colour giraffe was reaching the composer as an 8 because a ladder step
    // raised it after the bias had lowered it. Nothing downstream may exceed the
    // number on the label.
    colors: Math.min(Math.max(4, Math.round(options.colors ?? 12)), clamp(Math.round(knob.colors * selection.model.colorBias), 4, 24)),
    detail: clamp((options.detail ?? 1.4) * selection.model.detailBias * knob.detailMul, 0.4, 3.2),
    // Each candidate explores a different layout/palette variation. The
    // strongest composition is chosen, not merely the first one generated.
    // `variant` is what actually changes the layout: the seed alone left the
    // frame, the horizon and the tile pitch identical, so candidates 2 to N
    // were the same drawing and the extra passes bought nothing to choose from.
    seed: (baseSeed + index * 104729 + knob.seedStep * 7919) >>> 0,
    variant: knob.variant,
    background: options.background,
    style: conceptStyle,
    palette: options.palette,
    iconCount: options.iconCount,
  });
  const judge = async (doc: VectorDoc): Promise<Judged> => ({
    score: scorePromptVector(doc, prompt, options.background !== false),
    thumb: await previewRead(doc),
    craft: craftMatch(doc, measurePathComplexity(doc)),
  });
  const candidates: (Judged & { doc: VectorDoc; objective: number; index: number; rung: number; knob: RefineKnob })[] = [];
  const drawn = new Set<string>();
  for (let index = 0; index < candidateCount; index++) {
    assertLive(options.signal);
    const compose = (variant: number) =>
      drawing(index, { colors: options.colors ?? 12, detailMul: 1 + index * 0.045, seedStep: 0, variant });
    let candidate = compose(index);
    let rung = index;
    let signature = candidateSignature(candidate);
    // An alternate that is byte-identical to one already scored is not an
    // alternate, so it climbs one more rung of the layout ladder rather than
    // spending a pass that adds nothing to choose from.
    if (drawn.has(signature)) {
      const retry = compose(index + candidateCount);
      const retrySignature = candidateSignature(retry);
      if (!drawn.has(retrySignature)) {
        candidate = retry;
        rung = index + candidateCount;
        signature = retrySignature;
      }
    }
    drawn.add(signature);
    const judged = await judge(candidate);
    const objective = objectiveOf(judged);
    candidates.push({
      ...judged,
      doc: candidate,
      objective,
      index,
      rung,
      knob: { colors: options.colors ?? 12, detailMul: 1 + index * 0.045, seedStep: 0, variant: rung },
    });
    emit(
      16 + Math.round(((index + 1) / candidateCount) * 38),
      'Exploring compositions',
      `Candidate ${index + 1}/${candidateCount} · ${Math.round(judged.score.total * 100)}/100${judged.thumb ? ` · thumbnail ${Math.round(judged.thumb.legible * 100)}/100 · craft ${Math.round(judged.craft * 100)}/100` : ''}`,
    );
    // Yield so the progress inspector can paint between candidates instead of
    // jumping from "concept" to "validation" in one frame.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assertLive(options.signal);
  candidates.sort((a, b) => b.objective - a.objective || a.index - b.index);
  const picked = candidates[0];
  emit(56, 'Selecting the strongest composition', `${picked.score.matched.slice(0, 4).join(', ') || 'balanced layout'} · ${Math.round(picked.objective * 100)}/100`);
  const actualStyle = (picked.doc.metadata?.style as Exclude<VectorStyle, 'auto'> | undefined) ?? selection.style;
  selection.style = actualStyle;
  mark('concept', 'Concept visualisation', `${selection.model.family} profile · ${picked.doc.shapes.length} shapes · best of ${candidateCount}`);

  // Coarse-to-fine over the winner's own brief: the sweep redraws it at
  // neighbouring colour budgets, densities and micro-geometry rerolls, and the
  // drawing only changes if the new one is better on both axes the seller is
  // judged on — prompt fidelity and the thumbnail a buyer actually clicks.
  const conceptObjective = picked.objective;
  const refined = await refineComposition(
    (setting) => drawing(picked.index, setting),
    judge,
    { doc: picked.doc, score: picked.score, thumb: picked.thumb, craft: picked.craft, objective: picked.objective, knob: { ...picked.knob, variant: picked.rung } },
    (done, total, best, round, roundCount, label) =>
      emit(
        56 + Math.round((done / total) * 16),
        'Refining the composition',
        `Round ${round}/${roundCount} · ${label} · ${done}/${total} · best ${Math.round(best * 100)}/100`,
      ),
    options.signal,
  );
  let champion = refined.champion;
  let refinePasses = refined.passes;
  let refineSwaps = refined.swaps;
  let refineRounds = refined.rounds;
  let rivalNote = '';
  let rivalWon = false;
  /* Only the winner of the six readings used to be searched. The gap between two
   * unsearched drawings is not evidence that the better one stays better, so the
   * runner-up gets a shorter ladder of its own: the alternates the seller can pick
   * are then searched drawings too, and if one of them overtakes the winner it is
   * the one that ships. */
  const rival = candidates[1];
  if (rival) {
    const alt = await refineComposition(
      (setting) => drawing(rival.index, setting),
      judge,
      { doc: rival.doc, score: rival.score, thumb: rival.thumb, craft: rival.craft, objective: rival.objective, knob: { ...rival.knob, variant: rival.rung } },
      (done, total, best, round, roundCount, label) =>
        emit(
          72 + Math.round((done / total) * 6),
          'Refining the runner-up reading',
          `Round ${round}/${roundCount} · ${label} · ${done}/${total} · best ${Math.round(best * 100)}/100`,
        ),
      options.signal,
      'short',
    );
    refinePasses += alt.passes;
    refineSwaps += alt.swaps;
    rival.doc = alt.champion.doc;
    rival.score = alt.champion.score;
    rival.thumb = alt.champion.thumb;
    rival.craft = alt.champion.craft;
    rival.objective = alt.champion.objective;
    rival.knob = alt.champion.knob;
    if (alt.champion.objective > champion.objective + 0.004) {
      champion = alt.champion;
      rivalWon = true;
      rivalNote = ' · the runner-up reading won';
    }
  }
  const shipped = rivalWon ? rival : picked;
  /* The champion goes back into the candidate entry it was drawn from and the list
   * is re-ranked, because the alternates panel shows these entries to the seller:
   * if the runner-up reading won, the first alternate has to be the artwork that
   * ships rather than the one that lost. */
  shipped.doc = champion.doc;
  shipped.score = champion.score;
  shipped.thumb = champion.thumb;
  shipped.craft = champion.craft;
  shipped.objective = champion.objective;
  shipped.knob = champion.knob;
  candidates.sort((a, b) => b.objective - a.objective || a.index - b.index);
  const gained = champion.objective - conceptObjective;
  mark(
    'refine',
    'Refinement round',
    `${refinePasses} redraws · ${refineSwaps} adopted · ${refineRounds} rounds · ${gained >= 0 ? '+' : ''}${(gained * 100).toFixed(1)} pts${rivalNote}`,
  );

  const scores = candidates.map((entry) => entry.score.total);
  const symmetry = options.symmetry ?? 'none';
  // Every candidate is prepared the way the winner is, so the alternates a seller
  // chooses between show the artwork they would actually ship — pruned, collapsed
  // and arranged — rather than the raw composition, and picking one later cannot
  // skip a step the winner went through.
  const alternates: VectorAlternate[] = candidates.map((entry) => ({
    rung: entry.rung,
    rank: entry.index + 1,
    score: entry.score,
    scores,
    concept: entry.doc,
    doc: prepareConcept(entry.doc, symmetry),
  }));
  const finished = await finishConcept({
    concept: shipped.doc,
    selection,
    prompt,
    colors: options.colors,
    symmetry,
    candidate: { rank: shipped.index + 1, count: candidateCount, score: shipped.score, scores },
    signal: options.signal,
    // The finishing stages own the last 22% of the bar. Rescaling here keeps
    // finishConcept's own percentages readable on its own.
    onProgress: (percent, stage, detailText) => emit(78 + ((percent - 64) * 22) / 36, stage, detailText),
    onStage: mark,
  });
  const { concept, doc, validation, palette, raster: referenceSize } = finished;
  const passes = candidateCount;

  if (!doc || !validation) throw new Error('The vector pipeline produced no artwork.');
  /* What actually ships is the finished document, not the champion that won the
   * search — the finishing pass prunes, collapses and arranges it. Measure the
   * delivered file at preview and thumbnail size and put the answer in the file, so
   * a seller can see what the artwork they exported was proven to look like rather
   * than trusting that nothing in the finishing step broke it on the way out. */
  const delivered = await previewRead(doc);
  const deliveredCraft = craftMatch(doc, measurePathComplexity(doc));
  mark('verify', 'Verifying the delivered artwork', delivered
    ? `${doc.shapes.length} layers · thumbnail ${Math.round(delivered.legible * 100)}/100 · craft ${Math.round(deliveredCraft * 100)}/100`
    : `${doc.shapes.length} layers · no canvas to measure`);
  emit(96, delivered ? 'Verifying the delivered artwork' : 'Validating structure', delivered
    ? `Small-size check · ${Math.round(delivered.coverage * 100)}% of the frame claimed · ${delivered.tones} tones surviving`
    : 'Raster pass unavailable');
  // The refinement round is part of what shipped, so the file says so: an editor
  // can see how many redraws the winner survived and what its thumbnail measured.
  doc.metadata = {
    ...(doc.metadata ?? {}),
    'refine-redraws': String(refinePasses),
    'refine-swaps': String(refineSwaps),
    'refine-rounds': String(refineRounds),
    'refine-gain': (gained * 100).toFixed(1),
    'refine-depth': rivalWon ? 'runner-up won' : rival ? 'two readings searched' : 'one reading',
    'thumbnail-legibility': champion.thumb ? String(Math.round(champion.thumb.legible * 100)) : 'n/a',
    'delivered-legibility': delivered ? String(Math.round(delivered.legible * 100)) : 'n/a',
    'delivered-craft': String(Math.round(deliveredCraft * 100)),
    'delivered-tones': delivered ? String(delivered.tones) : 'n/a',
  };
  assertLive(options.signal);
  emit(100, validation.ok ? 'Validated vector ready' : 'Vector ready · review warnings');

  const result: VectorPipelineResult = {
    doc,
    concept,
    selection,
    validation,
    passes,
    stages,
    raster: referenceSize,
    palette,
    alternates,
  };
  return result;
}

export const CONCEPT_STYLES = STYLE_KEYS;
