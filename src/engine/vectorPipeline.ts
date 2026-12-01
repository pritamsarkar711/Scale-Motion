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
import { generatePromptVector, styleFor, type VectorStyle } from './promptVector';
import { paletteFromCanvas, vectorizeCanvas } from './vectorize';
import { hexToRgb, parsePath, toSvg, type VectorDoc, type VectorShape } from './vector';
import { separateDocElements } from './vectorGeometry';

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
    if (commands.length < 4) tinyShapes++;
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

export function validationTargetsFor(colours: number): ValidationTargets {
  const count = Math.max(4, Math.min(32, colours));
  return {
    maxPaths: Math.max(16, count * 7),
    maxSubpaths: Math.max(64, count * 260),
    maxNodes: Math.max(2400, count * 900),
    maxNodesPerPath: 1400,
    maxMeanDeltaE: 4.5,
    minPaletteMatch: 0.9,
    minCoverage: 0.95,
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
  /** Force a concept model; otherwise the best prompt match is used. */
  modelId?: string;
  maxPasses?: number;
  /** Long edge of the concept raster and trace. Lower uses less memory. */
  traceEdge?: number;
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
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function assertLive(signal?: AbortSignal) {
  if (signal?.aborted) throw new Error('Cancelled');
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
  const conceptStyle = (options.style && options.style !== 'auto' ? options.style : selection.style) as VectorStyle;
  const concept = generatePromptVector({
    prompt,
    width: clamp(Math.round(options.width), 256, 8192),
    height: clamp(Math.round(options.height), 256, 8192),
    colors: clamp(Math.round((options.colors ?? 12) * selection.model.colorBias), 4, 24),
    detail: clamp((options.detail ?? 1.4) * selection.model.detailBias, 0.4, 3.2),
    seed: options.seed,
    background: options.background,
    style: conceptStyle,
  });
  concept.metadata = {
    ...(concept.metadata ?? {}),
    'concept-model': selection.model.id,
    'concept-family': selection.model.family,
    'concept-runtime': selection.model.runtime,
    prompt,
  };
  mark('concept', 'Concept visualisation', `${selection.model.family} profile · ${concept.shapes.length} shapes`);

  emit(28, 'Rasterising the concept', 'Locking the colour palette');
  assertLive(options.signal);
  // 1 600 px is the sweet spot for poster/emblem concepts: enough sub-pixel
  // detail for crisp curves without the multi-megapixel buffers that make
  // large exports hitch. The memory profile can lower or raise this.
  const traceEdge = clamp(Math.round(options.traceEdge ?? 1600), 900, 2400);
  const conceptRaster = await rasterizeVector(concept, traceEdge);
  // Raw document fills miss tones produced by semi-transparent concept shapes.
  // Sampling the rendered raster keeps a low-contrast cup, reflection or grain
  // as a real colour layer instead of collapsing it into the backdrop.
  const rawColours = collectColours(concept);
  const paletteCap = clamp(Math.round(options.colors ?? 12), 4, 24);
  const paletteSize = Math.min(paletteCap, clamp(rawColours.length + 4, 4, 24));
  const palette = paletteFromCanvas(conceptRaster, paletteSize).slice(0, 24);
  // Render the validation reference once; retries reuse it instead of
  // re-rasterising the concept for every pass.
  const referenceRaster = await rasterizeVector(concept, 512);
  mark('raster', 'Concept raster', `${conceptRaster.width}×${conceptRaster.height} · ${palette.length} colours`);

  let detail = 1.85;
  let minArea = 5;
  let passes = 0;
  let doc: VectorDoc | null = null;
  let validation: ValidationReport | null = null;
  const maxPasses = clamp(options.maxPasses ?? 3, 1, 5);

  for (let pass = 1; pass <= maxPasses; pass++) {
    assertLive(options.signal);
    passes = pass;
    emit(34 + pass * 8, pass === 1 ? 'Tracing clean vector paths' : `Refining paths · pass ${pass}`, `detail ${detail.toFixed(2)}`);
    const traced = await vectorizeCanvas(conceptRaster, {
      colors: palette.length,
      palette,
      maxEdge: traceEdge,
      detail,
      minArea,
      curves: true,
      smooth: true,
      // Two Chaikin passes keep hand-drawn and organic edges fluid while
      // corner detection still protects badges, type and geometric marks.
      smoothing: 0.64,
      outputWidth: concept.width,
      signal: options.signal,
      onProgress: (percent) => emit(34 + pass * 8 + Math.round(percent * 0.26), 'Tracing clean vector paths', `${percent}%`),
    });
    const merged = mergeShapesByPaint({
      ...traced,
      background: undefined,
      title: prompt.slice(0, 90),
      metadata: {
        ...(traced.metadata ?? {}),
        pipeline: 'concept-trace-validate',
        'concept-model': selection.model.id,
        'trace-pass': String(pass),
        palette: palette.join(' '),
      },
    });
    const cleaned = separateDocElements(merged, {
      // Split only elements that read as independent objects; specks and
      // texture stay together so the layer list remains usable.
      minAreaRatio: 0.0035,
      maxPerLayer: 8,
      maxExtra: 12,
      foldSmall: true,
    });
    cleaned.metadata = {
      ...(cleaned.metadata ?? {}),
      elements: String(cleaned.shapes.length),
      'raw-shapes': String(traced.shapes.length),
    };
    mark('trace', 'High-precision trace', `pass ${pass} · ${cleaned.shapes.length} layers · ${traced.shapes.length} raw shapes`);
    const targets = validationTargetsFor(Math.max(palette.length, options.colors ?? 12));
    emit(76 + pass, 'Validating paths and colour', `pass ${pass} · ${cleaned.shapes.length} layers`);
    const report = await validateVectorExport(cleaned, concept, targets, referenceRaster, palette);
    doc = cleaned;
    validation = report;
    if (report.ok) {
      validation.status = pass === 1 ? 'pass' : 'adjusted';
      mark('validate', 'Export validation', `pass ${pass} · ΔE ${report.meanDeltaE?.toFixed(2) ?? 'n/a'} · ${report.paths.nodes} nodes`);
      break;
    }
    const tooComplex =
      report.paths.nodes > targets.maxNodes ||
      report.paths.shapes > targets.maxPaths ||
      report.paths.subpaths > targets.maxSubpaths;
    if (pass < maxPasses) {
      emit(80 + pass * 2, `Validation pass ${pass} needs refinement`, report.issues[0]);
      if (tooComplex) {
        detail = Math.max(0.75, detail - 0.4);
        minArea = Math.round(minArea * 1.9);
      } else {
        detail = Math.min(3.2, detail + 0.35);
        minArea = Math.max(3, Math.round(minArea * 0.7));
      }
    } else {
      validation.status = 'failed';
      mark('validate', 'Export validation', `${report.issues.length} issue${report.issues.length === 1 ? '' : 's'} after ${passes} passes`);
    }
  }

  if (!doc || !validation) throw new Error('The vector pipeline produced no artwork.');
  assertLive(options.signal);
  if (validation.ok) {
    // The success mark is recorded inside the loop; a failed run gets its mark
    // there too, so only the total remains here.
  }
  doc.metadata = {
    ...(doc.metadata ?? {}),
    'validation-status': validation.status,
    'validation-colour-error': validation.meanDeltaE?.toFixed(2) ?? 'n/a',
    'validation-paths': String(validation.paths.shapes),
    'validation-nodes': String(validation.paths.nodes),
  };
  emit(100, validation.ok ? 'Validated vector ready' : 'Vector ready · review warnings');

  const result: VectorPipelineResult = {
    doc,
    concept,
    selection,
    validation,
    passes,
    stages,
    raster: { width: conceptRaster.width, height: conceptRaster.height },
    palette,
  };
  releaseCanvas(conceptRaster, referenceRaster);
  return result;
}

export const CONCEPT_STYLES = STYLE_KEYS;
