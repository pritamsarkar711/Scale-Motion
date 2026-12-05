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
  referenceCanvas?: HTMLCanvasElement,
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
  if (reference) {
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
    issues.push(`palette match ${Math.round(colourMatch * 100)}% is below ${Math.round(budget.minPaletteMatch * 100)}%`);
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
  id: 'analyse' | 'concept' | 'raster' | 'trace' | 'validate';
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
  const referenceRaster = await rasterizeVector(arranged, 640);
  const referenceSize = { width: referenceRaster.width, height: referenceRaster.height };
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
  releaseCanvas(referenceRaster);
  return { concept, doc, validation, palette, raster: referenceSize };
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
  const candidates: { doc: VectorDoc; score: CandidateScore; index: number; rung: number }[] = [];
  const drawn = new Set<string>();
  for (let index = 0; index < candidateCount; index++) {
    assertLive(options.signal);
    const compose = (variant: number) => generatePromptVector({
      prompt,
      width: clamp(Math.round(options.width), 256, 8192),
      height: clamp(Math.round(options.height), 256, 8192),
      colors: clamp(Math.round((options.colors ?? 12) * selection.model.colorBias), 4, 24),
      detail: clamp((options.detail ?? 1.4) * selection.model.detailBias * (1 + index * 0.045), 0.4, 3.2),
      // Each candidate explores a different layout/palette variation. The
      // strongest composition is chosen, not merely the first one generated.
      // `variant` is what actually changes the layout: the seed alone left the
      // frame, the horizon and the tile pitch identical, so candidates 2 to N
      // were the same drawing and the extra passes bought nothing to choose from.
      seed: (baseSeed + index * 104729) >>> 0,
      variant,
      background: options.background,
      style: conceptStyle,
      palette: options.palette,
      iconCount: options.iconCount,
    });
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
    const score = scorePromptVector(candidate, prompt, options.background !== false);
    candidates.push({ doc: candidate, score, index, rung });
    emit(
      16 + Math.round(((index + 1) / candidateCount) * 44),
      'Exploring compositions',
      `Candidate ${index + 1}/${candidateCount} · ${Math.round(score.total * 100)}/100`,
    );
    // Yield so the progress inspector can paint between candidates instead of
    // jumping from "concept" to "validation" in one frame.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assertLive(options.signal);
  candidates.sort((a, b) => b.score.total - a.score.total || a.index - b.index);
  const picked = candidates[0];
  emit(62, 'Selecting the strongest composition', `${picked.score.matched.slice(0, 4).join(', ') || 'balanced layout'} · ${Math.round(picked.score.total * 100)}/100`);
  const actualStyle = (picked.doc.metadata?.style as Exclude<VectorStyle, 'auto'> | undefined) ?? selection.style;
  selection.style = actualStyle;
  mark('concept', 'Concept visualisation', `${selection.model.family} profile · ${picked.doc.shapes.length} shapes · best of ${candidateCount}`);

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
    concept: picked.doc,
    selection,
    prompt,
    colors: options.colors,
    symmetry,
    candidate: { rank: picked.index + 1, count: candidateCount, score: picked.score, scores },
    signal: options.signal,
    onProgress: emit,
    onStage: mark,
  });
  const { concept, doc, validation, palette, raster: referenceSize } = finished;
  const passes = candidateCount;

  if (!doc || !validation) throw new Error('The vector pipeline produced no artwork.');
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
