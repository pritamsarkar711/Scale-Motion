/**
 * Metadata generation.
 *
 * Two engines share one output contract: a provider model (Gemini, NVIDIA,
 * OpenRouter, DeepSeek, GLM, Qwen) or the offline heuristic writer that works
 * with no key at all. Both results pass through the same normaliser and quality
 * inspector so the 50-keyword promise always holds.
 */
import {
  PROVIDER_BY_ID,
  runCompletion,
  type AiRequestImage,
  type ProviderConfig,
} from '../lib/providers';
import { ctx2d, makeCanvas } from './image';

export interface MetadataResult {
  title: string;
  category: string;
  description: string;
  keywords: string[];
  provider: string;
  model: string;
  engine: 'ai' | 'local';
  generatedAt: string;
}

export interface MetadataRequest {
  providerId: string;
  /** Resolved config for user-added providers. */
  providerConfig?: ProviderConfig;
  apiKey: string;
  model: string;
  filename: string;
  image?: { canvas: HTMLCanvasElement; mime: string };
  notes?: string;
  signal?: AbortSignal;
  /** Statistics collected from the source image, used by the offline writer. */
  analysis?: ImageAnalysis;
  /** A server owned Scalemo Pro. The provider key never reaches this device. */
  fullModel?: { id: string; name: string };
  /** Sends the prompt to the Scalemo Pro proxy; supplied by the app layer. */
  serverComplete?: (input: { system: string; user: string; image?: AiRequestImage }) => Promise<string>;
}

export interface ImageAnalysis {
  dominant: string[];
  brightness: number;
  saturation: number;
  contrast: number;
  orientation: 'landscape' | 'portrait' | 'square';
  tokens: string[];
}

export const STOCK_CATEGORIES = [
  'Abstract',
  'Backgrounds',
  'Nature',
  'Business',
  'Technology',
  'People',
  'Food and Drink',
  'Travel',
  'Education',
  'Holiday',
  'Illustration',
  'Textures',
  'Architecture',
  'Sport',
  'Health',
  'Music',
  'Fashion',
  'Transport',
  'Animals',
  'Industry',
  'Religion',
  'Seasonal',
  'Wedding',
  'Interior',
  'Beauty',
  'Science',
  'Finance',
  'Art',
];

export const SYSTEM_PROMPT = `You are a senior microstock metadata specialist. You write titles, descriptions and keywords that rank on Adobe Stock, Shutterstock, Magnific, Vecteezy and iStock while staying natural and human.

Rules:
- Describe only what is genuinely visible. Never invent places, brands, people or events.
- Title: one clear sentence, 60-100 characters, front-loaded with the main subject, no keyword stuffing, no "image of".
- Description: 2-3 sentences, 120-220 characters total, natural language, includes the use case and mood.
- Keywords: exactly 50 entries. Use lowercase. A realistic mix of 6-10 broad head terms, 25-30 specific short-tail terms and 12-18 long-tail phrases. Include concept, mood, colour, style, composition, season and use-case terms when they apply. No duplicates, no plurals of the same word, no brand names, no camera model jargon.
- Category: choose one from this list: ${STOCK_CATEGORIES.join(', ')}.
- Avoid generic AI phrasing such as "stunning", "breathtaking", "perfect for all your needs".
- Return ONLY a JSON object with keys: title, category, description, keywords (array of 50 strings). No markdown, no commentary.`;

function aspectOf(width: number, height: number): 'landscape' | 'portrait' | 'square' {
  if (Math.abs(width - height) / Math.max(width, height) < 0.04) return 'square';
  return width > height ? 'landscape' : 'portrait';
}

export function analyseCanvas(canvas: HTMLCanvasElement, _filename = ''): ImageAnalysis {
  const small = makeCanvas(48, 48);
  const context = ctx2d(small);
  context.drawImage(canvas, 0, 0, 48, 48);
  const data = context.getImageData(0, 0, 48, 48).data;

  const buckets = new Map<string, number>();
  let brightness = 0;
  let saturation = 0;
  let minLuma = 255;
  let maxLuma = 0;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    brightness += luma;
    saturation += max === 0 ? 0 : (max - min) / max;
    minLuma = Math.min(minLuma, luma);
    maxLuma = Math.max(maxLuma, luma);
    const key = `${Math.round(r / 48) * 48},${Math.round(g / 48) * 48},${Math.round(b / 48) * 48}`;
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }

  const total = data.length / 4;
  const dominant = Array.from(buckets.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([key]) => {
      const [r, g, b] = key.split(',').map(Number);
      return `#${[r, g, b].map((v) => Math.min(255, v).toString(16).padStart(2, '0')).join('')}`;
    });

  // Never seed metadata from a file name. "Render_0042.jpg" says nothing
  // about the picture and used to leak straight into titles and keywords.
  const tokens: string[] = [];

  return {
    dominant,
    brightness: brightness / total / 255,
    saturation: saturation / total,
    contrast: (maxLuma - minLuma) / 255,
    orientation: aspectOf(canvas.width, canvas.height),
    tokens,
  };
}

function colourName(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 24) return max > 200 ? 'white' : max < 60 ? 'black' : 'grey';
  let hue = 0;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  hue = (hue * 60 + 360) % 360;
  if (hue < 15 || hue >= 345) return 'red';
  if (hue < 40) return 'orange';
  if (hue < 65) return 'yellow';
  if (hue < 160) return 'green';
  if (hue < 200) return 'teal';
  if (hue < 255) return 'blue';
  if (hue < 300) return 'purple';
  return 'pink';
}

function titleCase(value: string): string {
  return value.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export const KEYWORD_TARGET = 50;
export const TITLE_MIN = 35;
export const TITLE_MAX = 100;
export const DESCRIPTION_MIN = 80;
export const DESCRIPTION_MAX = 240;
export const LONG_TAIL_MIN = 8;

/** Half the words of a clause still have to be news, or it repeats the sentence. */
function addsSignal(text: string, part: string): boolean {
  const seen = new Set(categoryWords(text));
  const words = categoryWords(part);
  return words.length > 0 && words.filter((word) => !seen.has(word)).length >= Math.ceil(words.length / 2);
}

/**
 * Brings a sentence into the window stock portals ask for: cut at a word
 * boundary rather than mid-phrase, then top it up with factual clauses until it
 * clears the floor. A clause only earns its place when it says something the
 * sentence has not said already, so the top-up cannot re-state the palette or
 * the framing it is describing. Both writers use it so `inspectMetadata` can
 * only report a breach the generator genuinely could not have avoided.
 */
function fitLength(text: string, min: number, max: number, parts: string[]): string {
  const cut = (value: string) => {
    if (value.length <= max) return value;
    const head = value.slice(0, max);
    const boundary = head.lastIndexOf(' ');
    return (boundary > max * 0.55 ? head.slice(0, boundary) : head).replace(/[.,;:\s]+$/, '');
  };
  let out = cut(text.replace(/\s+/g, ' ').trim());
  for (const rawPart of parts) {
    if (out.length >= min) break;
    const part = rawPart.replace(/\s+/g, ' ').trim().replace(/[.,;]+$/, '');
    if (!addsSignal(out, part)) continue;
    const stops = /[.]$/.test(out);
    const head = out.replace(/[.\s]+$/, '');
    const clause = stops ? part.replace(/^./, (letter) => letter.toUpperCase()) : part;
    out = cut(head ? `${head}${stops ? '. ' : ', '}${clause}` : part);
  }
  return out;
}

/** Words that appear inside category names but say nothing about the subject. */
const CATEGORY_CONNECTIVES = new Set(['and', 'for', 'the', 'with']);

function categoryWords(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .split(' ')
    .filter((word) => word.length > 2 && !CATEGORY_CONNECTIVES.has(word))
    .map((word) => word.replace(/s$/, ''));
}

/**
 * Nearest portal category to whatever free text a model returned. The model's own
 * category string counts triple and its keywords count once each, because the
 * generic keyword pool mentions half the taxonomy; without that weighting the
 * first entry in the list wins every tie, which is 'Abstract'.
 */
export function bestCategory(raw: string, keywords: string[]): string {
  const rawWords = new Set(categoryWords(raw));
  const counts = new Map<string, number>();
  for (const keyword of keywords) {
    for (const word of categoryWords(keyword)) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  let best = '';
  let bestScore = 0;
  for (const category of STOCK_CATEGORIES) {
    let score = 0;
    for (const word of categoryWords(category)) {
      if (rawWords.has(word)) score += 3;
      score += counts.get(word) ?? 0;
    }
    if (score > bestScore) {
      bestScore = score;
      best = category;
    }
  }
  return best;
}

export function cleanKeywords(list: unknown, fallback: string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  const push = (raw: string) => {
    const keyword = raw
      .toLowerCase()
      .replace(/[#*"“”]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/^[,\s]+|[,\s]+$/g, '')
      .trim();
    if (!keyword || keyword.length < 2 || keyword.length > 48) return;
    const singular = keyword.replace(/s$/, '');
    if (seen.has(keyword) || seen.has(singular)) return;
    seen.add(keyword);
    seen.add(singular);
    output.push(keyword);
  };
  if (Array.isArray(list)) {
    for (const item of list) {
      if (typeof item !== 'string') continue;
      // A model occasionally returns several keywords in one comma-separated
      // string. Stock portals treat each IPTC dataset as one term, so split it.
      for (const part of item.split(',')) push(part);
    }
  }
  for (const item of fallback) {
    if (output.length >= KEYWORD_TARGET) break;
    push(item);
  }
  // Stock portals expect a full keyword set. Pad with natural two-word
  // phrases built from the real terms rather than filler noise.
  if (output.length < KEYWORD_TARGET) {
    const qualifiers = ['design', 'background', 'concept', 'art', 'image', 'template', 'style', 'texture', 'composition', 'detail', 'pattern', 'graphic'];
    const bases = [...output].filter((word) => word.split(' ').length === 1).slice(0, 40);
    outer: for (const base of bases) {
      for (const qualifier of qualifiers) {
        if (output.length >= KEYWORD_TARGET) break outer;
        push(`${base} ${qualifier}`);
      }
    }
  }
  return output.slice(0, KEYWORD_TARGET);
}

function expandKeywords(seed: string[], analysis: ImageAnalysis, category: string): string[] {
  const colors = analysis.dominant.map(colourName);
  const mood = analysis.brightness > 0.7 ? ['bright', 'airy', 'clean', 'light'] : analysis.brightness < 0.3 ? ['dark', 'moody', 'dramatic'] : ['balanced', 'neutral'];
  const saturationWord = analysis.saturation > 0.45 ? ['vivid', 'colorful'] : ['muted', 'subtle'];
  const contrastWord = analysis.contrast > 0.6 ? ['high contrast'] : ['soft'];
  const orientation = analysis.orientation === 'portrait' ? ['vertical'] : analysis.orientation === 'landscape' ? ['horizontal'] : ['square'];
  const useCase = [
    'background',
    'backdrop',
    'design element',
    'copy space',
    'template',
    'banner',
    'wallpaper',
    'presentation',
    'marketing',
    'advertising',
    'social media',
    'web design',
    'negative space',
    'flat lay',
    'color palette',
    'stock image',
    'commercial use',
    'minimal composition',
    'modern design',
    'social media post',
    'design template',
    'digital art',
    'marketing background',
    'editorial layout',
  ];
  const quality = ['high resolution', 'professional', 'modern', 'minimal', 'premium', 'editorial', 'commercial'];
  const pool = [
    ...seed,
    category.toLowerCase(),
    ...colors,
    ...mood,
    ...saturationWord,
    ...contrastWord,
    ...orientation,
    ...useCase,
    ...quality,
    'abstract',
    'creative',
    'concept',
    'visual',
    'layout',
    'graphic',
    'art',
    'style',
    'space',
    'surface',
    'texture',
    'pattern',
    'shape',
    'form',
    'composition',
    'digital',
    'design',
    'stock',
    'trendy',
    'elegant',
    'simple',
  ];
  return Array.from(new Set(pool));
}

export function generateLocalMetadata(_filename: string, analysis: ImageAnalysis, notes = ''): MetadataResult {
  const colors = analysis.dominant.map(colourName);
  const primary = colors[0] || 'neutral';
  const cleanCaption = notes
    .replace(/\s+/g, ' ')
    .replace(/^(this (image|picture|photograph|illustration) (shows|features|depicts)|the image (shows|features|depicts)|i see|it is|this is)(\s|$)/i, '')
    .replace(/[.!?]+$/, '')
    .trim();
  const subject = cleanCaption || `${primary} tones`;
  // "A red bicycle … is pictured against a wall" makes a clumsy title. Keep the
  // subject clause; the description still carries the full sentence.
  const titleSource = cleanCaption
    .replace(/\s+(?:is|are|was|were)\s+(?:pictured|shown|seen|displayed|standing|leaning|sitting|placed|positioned|set|located)\b.*$/i, '')
    .replace(/\s+against\s+.*$/i, '')
    .trim() || cleanCaption;
  const moodWord = analysis.brightness > 0.7 ? 'Bright' : analysis.brightness < 0.3 ? 'Dark' : 'Balanced';
  const lower = subject.toLowerCase();
  const categoryHint = /bicycle|bike|car|motorcycle|scooter|train|bus|aircraft|airplane|boat|ship|road|street|traffic/.test(lower)
    ? 'Transport'
    : /food|coffee|dish|meal|fruit|bowl|cake|bread|drink|wine/.test(lower)
      ? 'Food and Drink'
      : /tech|computer|code|data|circuit|laptop|phone|robot/.test(lower)
        ? 'Technology'
        : /people|portrait|woman|man|person|team|child|girl|boy|crowd/.test(lower)
          ? 'People'
          : /leaf|tree|forest|flower|mountain|sky|sea|ocean|sun|cloud|landscape|beach|river/.test(lower)
            ? 'Nature'
            : /building|architecture|interior|room|house|window|door|bridge/.test(lower)
              ? 'Architecture'
              : /background|texture|abstract|pattern|gradient|shape/.test(lower)
                ? 'Backgrounds'
                : 'Abstract';
  const uniqueColors = Array.from(new Set(colors)).slice(0, 3);
  const paletteLabel = uniqueColors.join(', ').replace(/^./, (letter) => letter.toUpperCase());
  const others = uniqueColors.slice(1);
  const otherList = others.length > 1 ? `${others.slice(0, -1).join(', ')} and ${others[others.length - 1]}` : others[0] ?? '';
  const contrastWord = analysis.contrast > 0.6 ? 'strong' : 'soft';
  const caption = cleanCaption ? `${cleanCaption.charAt(0).toUpperCase()}${cleanCaption.slice(1)}.` : '';
  const title = fitLength(titleSource, TITLE_MIN, TITLE_MAX, [
    titleSource
      ? `${moodWord.toLowerCase()} ${primary} ${categoryHint.toLowerCase()} composition`
      : `${moodWord} ${primary} ${categoryHint.toLowerCase()} composition`,
    `${analysis.orientation} framing with copy space`,
    'for editorial and commercial use',
  ]).replace(/^./, (letter) => letter.toUpperCase());
  const description = fitLength(
    caption
      ? `${caption} ${paletteLabel} palette, ${analysis.orientation} composition${analysis.contrast > 0.6 ? ', strong contrast' : ''}.`
      : others.length
        ? `${titleCase(primary)} palette over ${otherList}, ${analysis.orientation} framing with ${contrastWord} contrast.`
        : `${titleCase(primary)} palette held in a single value, ${analysis.orientation} framing with ${contrastWord} contrast.`,
    DESCRIPTION_MIN,
    DESCRIPTION_MAX,
    [
      `${paletteLabel} palette`,
      `suitable for ${categoryHint.toLowerCase()} use`,
      `${contrastWord} contrast`,
      `${analysis.orientation} composition`,
      'generated artwork for editorial and commercial layouts',
    ],
  );
  const stop = new Set(['the', 'and', 'with', 'this', 'that', 'from', 'against', 'pictured', 'image', 'photo', 'picture', 'shows', 'showing', 'into', 'over', 'under', 'very', 'while', 'there', 'their', 'which', 'have', 'been', 'also']);
  const captionWords = subject
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 && !stop.has(word));
  const keywords = cleanKeywords(
    expandKeywords([...captionWords, primary, ...colors], analysis, categoryHint),
    expandKeywords([], analysis, categoryHint),
  );

  return {
    title,
    category: categoryHint,
    description,
    keywords,
    provider: 'Squlmo',
    model: 'offline visual writer',
    engine: 'local',
    generatedAt: new Date().toISOString(),
  };
}

export function extractJson(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```json/gi, '```').replace(/```/g, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  const slice = cleaned.slice(start, end + 1);
  try {
    return JSON.parse(slice) as Record<string, unknown>;
  } catch {
    try {
      return JSON.parse(slice.replace(/,\s*([}\]])/g, '$1')) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
}

export function canvasToJpegBase64(canvas: HTMLCanvasElement, maxEdge = 1280, quality = 0.86): { base64: string; mime: string } {
  const ratio = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
  const scaled = makeCanvas(Math.round(canvas.width * ratio), Math.round(canvas.height * ratio));
  const context = ctx2d(scaled, false);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, scaled.width, scaled.height);
  context.drawImage(canvas, 0, 0, scaled.width, scaled.height);
  const dataUrl = scaled.toDataURL('image/jpeg', quality);
  return { base64: dataUrl.split(',')[1], mime: 'image/jpeg' };
}

export function metadataFromReply(
  raw: string,
  options: { filename: string; analysis: ImageAnalysis; label: string; provider?: string },
): MetadataResult {
  const parsed = extractJson(raw);
  if (!parsed) throw new Error('Metadata reply invalid.');
  const title = String(parsed.title ?? '').replace(/\s+/g, ' ').trim();
  const description = String(parsed.description ?? '').replace(/\s+/g, ' ').trim();
  const categoryRaw = String(parsed.category ?? '').trim();
  const pool = expandKeywords(options.analysis.tokens, options.analysis, categoryRaw || 'Abstract');
  // The reply's own keywords carry more signal than a guessed category, so they
  // get a vote. They are cleaned once here and reused, so the fallback pool below
  // cannot change what the model actually listed.
  const authored = cleanKeywords(parsed.keywords, []);
  // A model can invent a category the portal taxonomy does not offer. Snap it to
  // the nearest real one instead of shipping text the uploader has to redo.
  const category = STOCK_CATEGORIES.find((c) => c.toLowerCase() === categoryRaw.toLowerCase()) ?? (bestCategory(categoryRaw, [...authored, ...pool]) || 'Abstract');
  const keywords = cleanKeywords(parsed.keywords, [category.toLowerCase(), ...pool]);
  const fittedTitle = fitLength(title || `${titleCase(category)} composition with copy space`, TITLE_MIN, TITLE_MAX, [
    `${titleCase(category)} composition with copy space`,
    'for editorial and commercial use',
  ]);
  return {
    title: fittedTitle,
    category,
    // Built from the reply title, never from `fittedTitle`: the title is already
    // topped up with the editorial clause and repeating it reads like filler.
    description: fitLength(description || `${title ? `${title} is a ` : ''}${titleCase(category)} visual composed for editorial and commercial use, sized for print, web and social layouts.`, DESCRIPTION_MIN, DESCRIPTION_MAX, [
      `${category} artwork`,
      'generated for editorial and commercial layouts',
    ]),
    keywords,
    provider: options.provider ?? 'Scalmo',
    model: options.label,
    engine: 'ai',
    generatedAt: new Date().toISOString(),
  };
}

export async function generateMetadata(request: MetadataRequest): Promise<MetadataResult> {
  const provider = request.providerConfig ?? PROVIDER_BY_ID[request.providerId];
  const analysis = request.analysis ?? (request.image ? analyseCanvas(request.image.canvas, request.filename) : null);

  if (!analysis) throw new Error('Add an image first.');
  if (request.fullModel && !request.serverComplete) throw new Error('Scalemo connection unavailable.');
  if (!request.fullModel && (!provider || (!request.apiKey.trim() && !provider.keyOptional))) {
    return generateLocalMetadata(request.filename, analysis, request.notes);
  }

  const image: AiRequestImage | undefined = request.image ? canvasToJpegBase64(request.image.canvas) : undefined;
  const user = [
    request.notes?.trim() ? `Creator notes: ${request.notes.trim()}` : '',
    image ? 'An image is attached. Base every field only on what is visible; ignore any file name.' : 'No image is attached. Base every field on the creator notes.',
    'Write the JSON now.',
  ]
    .filter(Boolean)
    .join('\n');

  const raw = request.fullModel && request.serverComplete
    ? await request.serverComplete({ system: SYSTEM_PROMPT, user, image })
    : await runCompletion({
        provider: provider as NonNullable<typeof provider>,
        apiKey: request.apiKey,
        model: request.model,
        system: SYSTEM_PROMPT,
        user,
        image,
        maxTokens: 2600,
        temperature: 0.65,
        signal: request.signal,
      });

  return metadataFromReply(raw, {
    filename: request.filename,
    analysis,
    label: request.fullModel ? request.fullModel.name : request.model,
    provider: request.fullModel ? 'Scalmo' : provider?.name ?? 'Scalmo',
  });
}

export interface QualityCheck {
  label: string;
  ok: boolean;
  detail: string;
}

export function inspectMetadata(result: MetadataResult): QualityCheck[] {
  const keywordCount = result.keywords.length;
  const titleLength = result.title.length;
  const descriptionLength = result.description.length;
  const longTail = result.keywords.filter((k) => k.includes(' ')).length;
  const duplicates = result.keywords.length - new Set(result.keywords).size;
  return [
    {
      label: 'Keyword count',
      ok: keywordCount === KEYWORD_TARGET,
      detail: `${keywordCount}/${KEYWORD_TARGET}`,
    },
    {
      label: 'Title length',
      ok: titleLength >= TITLE_MIN && titleLength <= TITLE_MAX,
      detail: `${titleLength} characters`,
    },
    {
      label: 'Description',
      ok: descriptionLength >= DESCRIPTION_MIN && descriptionLength <= DESCRIPTION_MAX,
      detail: `${descriptionLength} characters`,
    },
    {
      label: 'Long-tail mix',
      ok: longTail >= LONG_TAIL_MIN,
      detail: `${longTail} multi-word phrases`,
    },
    {
      label: 'No duplicates',
      ok: duplicates <= 0,
      detail: duplicates === 0 ? 'clean' : `${duplicates} duplicates`,
    },
    {
      label: 'Category',
      ok: STOCK_CATEGORIES.includes(result.category),
      detail: result.category,
    },
  ];
}

/** Flat CSV of the metadata, ready for a spreadsheet. */
export function metadataCsv(result: MetadataResult): string {
  const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const rows = ['Field,Value'];
  if (result.title) rows.push(`Title,${escape(result.title)}`);
  rows.push(
    `Category,${escape(result.category)}`,
    `Description,${escape(result.description)}`,
    `Keywords,${escape(result.keywords.join(', '))}`,
    `Provider,${escape(result.provider)}`,
  );
  if (result.model) rows.push(`Model,${escape(result.model)}`);
  rows.push(`Generated,${escape(result.generatedAt)}`);
  return rows.join('\n');
}

export function providerSupportsVision(providerId: string, modelId: string): boolean {
  const provider = PROVIDER_BY_ID[providerId] as ProviderConfig | undefined;
  if (!provider) return false;
  return provider.curated.find((m) => m.id === modelId)?.vision ?? provider.vision;
}
