/**
 * HTML rendering engine.
 *
 * The document is measured inside a sandboxed iframe (no scripts), then
 * rasterised through SVG `foreignObject` in horizontal bands. Tiling keeps
 * memory flat so 8K and 16K exports do not depend on one gigantic canvas
 * allocation. All CSS, images and webfonts are inlined so the output cannot
 * be tainted and looks identical on every machine.
 */
import plex400 from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff2?url';
import plex500 from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2?url';
import plex600 from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff2?url';
import { assertCanvasBudget, ctx2d, isBlank, makeCanvas, MAX_CANVAS_EDGE } from './image';
import { nextPaint } from '../lib/paint';

export interface HtmlMeasurement {
  /** Exact visible frame size, cropped to the document's content. */
  cssWidth: number;
  cssHeight: number;
  /** Layout viewport the document was measured at (kept for faithful rendering). */
  layoutWidth: number;
  layoutHeight: number;
  /** Offset of the visible frame inside the layout viewport. */
  offsetX: number;
  offsetY: number;
  aspect: number;
  aspectLabel: string;
  background: string;
  title: string;
  warnings: string[];
  /** True when the page has CSS/SMIL animation worth sampling per frame. */
  animated: boolean;
}

export interface HtmlRasterOptions {
  /** Long-edge target in pixels. */
  longEdge: number;
  background?: string;
  frameWidth?: number;
  frameHeight?: number;
  framePad?: number;
  frameTime?: number;
  onProgress?: (percent: number, detail?: string) => void;
  signal?: AbortSignal;
  /** Frame crop inside the layout viewport, supplied by measureHtml. */
  offsetX?: number;
  offsetY?: number;
  layoutWidth?: number;
  layoutHeight?: number;
  cssWidth?: number;
  cssHeight?: number;
}

const FONT_URLS = [plex400, plex500, plex600];
let fontCssCache: string | null = null;
const assetCache = new Map<string, string>();
const pendingAssets = new Map<string, Promise<string | null>>();
const ASSET_CACHE_BYTES = 64 * 1024 * 1024;
let assetCacheBytes = 0;

const BAND_PIXEL_LIMIT = 2048;

/**
 * A pasted document can reference a host that never answers. Without a deadline
 * the request stays pending, and because assembled documents are cached by
 * source, that one dead link measures and previews blank for the whole session.
 */
const ASSET_TIMEOUT_MS = 8000;

function fetchBounded(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), ASSET_TIMEOUT_MS);
  return fetch(url, { mode: 'cors', credentials: 'omit', signal: controller.signal }).finally(() =>
    window.clearTimeout(timer),
  );
}

let staticFrameCache: { key: string; canvas: HTMLCanvasElement } | null = null;

/** Drop the reusable static frame so a finished video encode releases its canvas. */
export function releaseHtmlRasterCache(): void {
  staticFrameCache = null;
}

function hashText(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${text.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

/** Removes script tags and inline handlers; the render pipeline is data-only. */
export function sanitizeHtml(html: string): string {
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    // A frame never reaches a rasterised page, but it does fetch its source the
    // moment the preview mounts, so a pasted document could send requests from
    // this machine and then show a hole where the frame was.
    doc.querySelectorAll('script, noscript iframe, iframe, frame, object, embed').forEach((node) => node.remove());
    doc.querySelectorAll('meta[http-equiv]').forEach((node) => {
      if (/refresh/i.test(node.getAttribute('http-equiv') || '')) node.remove();
    });
    doc.querySelectorAll('*').forEach((node) => {
      for (const attr of Array.from(node.attributes)) {
        if (/^on/i.test(attr.name)) node.removeAttribute(attr.name);
      }
    });
    return '<!doctype html>' + doc.documentElement.outerHTML;
  } catch {
    return html;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function urlToDataUrl(url: string): Promise<string | null> {
  if (url.startsWith('data:')) return url;
  const cached = assetCache.get(url);
  if (cached !== undefined) return cached;
  const running = pendingAssets.get(url);
  if (running) return running;

  const task = (async (): Promise<string | null> => {
    try {
      const response = await fetchBounded(url);
      if (!response.ok) throw new Error(String(response.status));
      const blob = await response.blob();
      if (blob.size > 24 * 1024 * 1024) throw new Error('asset too large');
      const buffer = new Uint8Array(await blob.arrayBuffer());
      const mime = blob.type || 'application/octet-stream';
      const dataUrl = `data:${mime};base64,${bytesToBase64(buffer)}`;
      // A 500-file batch can reference hundreds of unique images. Keep a
      // bounded FIFO so decoded data URLs cannot grow without limit.
      if (dataUrl.length * 2 <= ASSET_CACHE_BYTES) {
        assetCache.set(url, dataUrl);
        assetCacheBytes += dataUrl.length * 2;
        while (assetCacheBytes > ASSET_CACHE_BYTES && assetCache.size > 1) {
          const oldest = assetCache.keys().next().value as string;
          const value = assetCache.get(oldest) ?? '';
          assetCache.delete(oldest);
          assetCacheBytes -= value.length * 2;
        }
      }
      return dataUrl;
    } catch {
      return null;
    } finally {
      pendingAssets.delete(url);
    }
  })();
  pendingAssets.set(url, task);
  return task;
}

async function fontFaceCss(): Promise<string> {
  if (fontCssCache) return fontCssCache;
  const faces = await Promise.all(
    FONT_URLS.map(async (url, index) => {
      const data = await urlToDataUrl(new URL(url, location.href).href);
      if (!data) return '';
      const weight = [400, 500, 600][index];
      return `@font-face{font-family:'IBM Plex Sans';font-style:normal;font-weight:${weight};font-display:block;src:url(${data}) format('woff2');}`;
    }),
  );
  fontCssCache = faces.filter(Boolean).join('\n');
  return fontCssCache;
}

/** Converts every url(...) inside CSS text into an inline data URL. */
async function inlineCssUrls(css: string, baseUrl: string): Promise<string> {
  const matches = Array.from(css.matchAll(/url\((['"]?)([^'")]+)\1\)/g));
  let output = css;
  for (const match of matches) {
    const raw = match[2].trim();
    if (!raw || raw.startsWith('data:') || raw.startsWith('#')) continue;
    let absolute: string;
    try {
      absolute = new URL(raw, baseUrl).href;
    } catch {
      continue;
    }
    const data = await urlToDataUrl(absolute);
    if (!data) continue;
    output = output.split(match[0]).join(`url("${data}")`);
  }
  return output;
}

function scopeSelectors(css: string): string {
  return css
    .replace(/(^|[\s,{}>+~])html(?=[\s,{.#:[>+~]|$])/g, '$1.sm-root')
    .replace(/(^|[\s,{}>+~])body(?=[\s,{.#:[>+~]|$])/g, '$1.sm-root')
    .replace(/:root\b/g, '.sm-root');
}

interface AssembledDocument {
  css: string;
  bodyHtml: string;
  rootStyle: string;
  title: string;
  warnings: string[];
  animated: boolean;
}

function documentHasAnimation(css: string, bodyHtml: string): boolean {
  return /@keyframes\b|animation(?:-name)?\s*:/i.test(css) || /animation(?:-name)?\s*:/i.test(bodyHtml) || /<animate(?:Transform|Motion)?\b/i.test(bodyHtml);
}

async function assembleBase(source: string): Promise<AssembledDocument> {
  const warnings: string[] = [];
  // Escaped markup in code samples reads as &lt;script&gt;, so this only fires
  // on a document that really asks for script or an inline handler.
  if (/<script[\s>]/i.test(source) || /\son[a-z]{2,}\s*=\s*["']/i.test(source)) {
    warnings.push('Scripts are removed before rendering, so anything this page builds with JavaScript is missing.');
  }
  if (/<iframe[\s>]/i.test(source) || /<frame[\s>]/i.test(source)) {
    warnings.push('Frames are removed before rendering, so anything this page shows inside one is missing.');
  }
  const doc = new DOMParser().parseFromString(sanitizeHtml(source), 'text/html');
  const base = doc.querySelector('base')?.getAttribute('href') || location.href;

  let css = '';
  for (const style of Array.from(doc.querySelectorAll('style'))) {
    css += `\n${await inlineCssUrls(style.textContent || '', base)}`;
  }
  for (const link of Array.from(doc.querySelectorAll('link[rel~="stylesheet"]'))) {
    const href = link.getAttribute('href');
    if (!href) continue;
    try {
      const absolute = new URL(href, base).href;
      const response = await fetchBounded(absolute);
      if (!response.ok) throw new Error(String(response.status));
      const text = await response.text();
      css += `\n${await inlineCssUrls(text, absolute)}`;
    } catch {
      warnings.push(`A stylesheet could not be inlined: ${href}`);
    }
  }

  for (const node of Array.from(doc.body.querySelectorAll('img[src]'))) {
    const src = node.getAttribute('src') || '';
    if (!src || src.startsWith('data:')) continue;
    let absolute: string;
    try {
      absolute = new URL(src, base).href;
    } catch {
      continue;
    }
    const data = await urlToDataUrl(absolute);
    if (data) node.setAttribute('src', data);
    else {
      node.remove();
      warnings.push(`An image could not be inlined: ${src.slice(0, 80)}`);
    }
  }
  for (const node of Array.from(doc.body.querySelectorAll('[style*="url("]'))) {
    const style = node.getAttribute('style') || '';
    node.setAttribute('style', await inlineCssUrls(style, base));
  }

  const fonts = await fontFaceCss();
  const baseRoot = `.sm-root{color:#111;font-family:'IBM Plex Sans',sans-serif;font-size:16px;}`;
  css = `${fonts}\n${baseRoot}\n${scopeSelectors(css)}`;

  const body = doc.body;
  const styleHints = ['margin:0'];
  const background = body.style.background || body.style.backgroundColor;
  if (background) styleHints.push(`background:${background}`);
  if (body.style.color) styleHints.push(`color:${body.style.color}`);
  if (body.style.fontFamily) styleHints.push(`font-family:${body.style.fontFamily}`);
  if (body.style.fontSize) styleHints.push(`font-size:${body.style.fontSize}`);
  const rootHints = styleHints
    .join(';')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;');

  const serializer = new XMLSerializer();
  const bodyHtml = Array.from(body.childNodes)
    .map((node) => serializer.serializeToString(node))
    .join('');

  return {
    css,
    bodyHtml,
    rootStyle: rootHints,
    title: doc.title || '',
    warnings,
    animated: documentHasAnimation(css, bodyHtml),
  };
}

const baseCache = new Map<string, Promise<AssembledDocument>>();
const BASE_CACHE_LIMIT = 6;

/**
 * The base document is cached by source: animation frames only swap the
 * capture CSS, so images, styles and fonts are inlined exactly once per file.
 * Batch renders alternate documents, so keep a few entries instead of one.
 */
async function assembleHtml(source: string, frameTime?: number): Promise<AssembledDocument> {
  let basePromise = baseCache.get(source);
  if (!basePromise) {
    basePromise = assembleBase(source).catch((error: unknown) => {
      baseCache.delete(source);
      throw error;
    });
    baseCache.set(source, basePromise);
    while (baseCache.size > BASE_CACHE_LIMIT) {
      const oldest = baseCache.keys().next().value;
      if (oldest === undefined) break;
      baseCache.delete(oldest);
    }
  }
  const base = await basePromise;
  if (frameTime === undefined || !base.animated) return base;
  const capture = `
    *, *::before, *::after {
      animation-play-state: paused !important;
      animation-delay: -${frameTime.toFixed(3)}s !important;
      transition-duration: 0s !important;
    }`;
  return { ...base, css: `${base.css}\n${capture}` };
}

const ASPECT_LABELS: [number, number][] = [
  [16, 9],
  [9, 16],
  [4, 3],
  [3, 4],
  [1, 1],
  [3, 2],
  [2, 3],
  [21, 9],
  [4, 5],
  [5, 4],
];

function aspectLabel(aspect: number): string {
  const match = ASPECT_LABELS.find(([w, h]) => Math.abs(aspect - w / h) < 0.015);
  if (match) return `${match[0]}:${match[1]}`;
  return `${aspect.toFixed(2)}:1`;
}

/**
 * Every colour string the measurement reads used to get its own canvas, which
 * is one per element: a 4,000-box page allocated 4,004 canvases while being
 * measured. One 1×1 probe resolves them all.
 */
let colourProbe: CanvasRenderingContext2D | null | undefined;

function cssColor(value: string): string {
  if (!value || value === 'transparent') return '';
  try {
    if (colourProbe === undefined) {
      const probe = document.createElement('canvas');
      probe.width = 1;
      probe.height = 1;
      colourProbe = probe.getContext('2d');
    }
    const probe = colourProbe;
    if (!probe) return value;
    probe.fillStyle = '#ffffff';
    probe.fillStyle = value;
    const resolved = probe.fillStyle;
    if (/^rgba\([^)]*,\s*0(?:\.0+)?\)$/.test(resolved)) return '';
    return resolved;
  } catch {
    return value;
  }
}

/** Detects the painted backdrop so the renderer never asks for a background. */
function detectBackground(inner: Document, root: HTMLElement): string {
  const view = inner.defaultView;
  if (!view) return '#ffffff';
  const rootRect = root.getBoundingClientRect();
  const rootArea = Math.max(1, rootRect.width * rootRect.height);
  const candidates: HTMLElement[] = [root, ...Array.from(root.querySelectorAll<HTMLElement>('*')), inner.body, inner.documentElement].filter(Boolean);
  let detected = '';
  for (const element of candidates) {
    const style = view.getComputedStyle(element);
    const color = cssColor(style.backgroundColor);
    if (!color) continue;
    const rect = element.getBoundingClientRect();
    const covers = element === root || (rect.width * rect.height >= rootArea * 0.55 && rect.width >= rootRect.width * 0.55);
    if (covers) detected = color;
  }
  return detected || '#ffffff';
}

/** A self-contained preview document that matches the measured/rasterised DOM. */
export async function buildHtmlPreview(source: string): Promise<string> {
  const assembled = await assembleHtml(source);
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;background:transparent;overflow:hidden;}
    ${assembled.css}
  </style></head><body><div class="sm-root" style="${assembled.rootStyle}">${assembled.bodyHtml}</div></body></html>`;
}

export async function measureHtml(source: string, viewportWidth = 1440): Promise<HtmlMeasurement> {
  const assembled = await assembleHtml(source);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.setAttribute('title', 'Scalmo measurement');
  iframe.style.cssText = `position:fixed;left:-20000px;top:0;width:${viewportWidth}px;height:900px;border:0;visibility:hidden;`;
  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;padding:0;}
    ${assembled.css}
  </style></head><body><div class="sm-root" style="${assembled.rootStyle}">${assembled.bodyHtml}</div></body></html>`;
  iframe.srcdoc = doc;
  document.body.appendChild(iframe);

  await new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, 4000);
    iframe.addEventListener('load', () => {
      window.clearTimeout(timer);
      resolve();
    }, { once: true });
  });

  let cssWidth = viewportWidth;
  let cssHeight = 900;
  let layoutWidth = viewportWidth;
  let layoutHeight = 900;
  let offsetX = 0;
  let offsetY = 0;
  let title = assembled.title;
  let background = '#ffffff';
  try {
    const inner = iframe.contentDocument;
    if (inner) {
      await document.fonts.ready.catch(() => undefined);
      const images = Array.from(inner.images);
      await Promise.all(
        images.map(
          (img) =>
            new Promise<void>((resolve) => {
              if (img.complete) resolve();
              else {
                img.addEventListener('load', () => resolve(), { once: true });
                img.addEventListener('error', () => resolve(), { once: true });
                window.setTimeout(resolve, 3000);
              }
            }),
        ),
      );
      await nextPaint(500);
      const root = inner.querySelector<HTMLElement>('.sm-root');
      if (root) {
        const rootStyle = inner.defaultView?.getComputedStyle(root);
        const rootRectNow = root.getBoundingClientRect();
        const rootHasOwnBox = rootRectNow.width < viewportWidth - 1;
        const rootHasArt =
          !!rootStyle && rootStyle.backgroundImage !== 'none' && rootStyle.backgroundImage !== '';
        const rootIsOnlyContent = !root.firstElementChild;

        let minX = Number.POSITIVE_INFINITY;
        let minY = Number.POSITIVE_INFINITY;
        let maxX = 0;
        let maxY = 0;
        const consider = (element: HTMLElement) => {
          const rect = element.getBoundingClientRect();
          if (rect.width < 1 || rect.height < 1) return;
          minX = Math.min(minX, rect.left);
          minY = Math.min(minY, rect.top);
          maxX = Math.max(maxX, rect.right);
          maxY = Math.max(maxY, rect.bottom);
        };
        if (rootHasOwnBox || rootHasArt || rootIsOnlyContent) consider(root);
        for (const element of Array.from(root.querySelectorAll<HTMLElement>('*'))) {
          const style = inner.defaultView?.getComputedStyle(element);
          if (!style || style.display === 'none' || style.visibility === 'hidden') continue;
          consider(element);
        }
        if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
          consider(root);
        }

        const rootRect = rootRectNow;
        layoutWidth = Math.ceil(
          Math.max(
            viewportWidth,
            inner.documentElement.scrollWidth,
            inner.body.scrollWidth,
            rootRect.right,
            Number.isFinite(maxX) ? maxX : 0,
          ),
        );
        layoutHeight = Math.ceil(
          Math.max(
            900,
            root.scrollHeight,
            inner.documentElement.scrollHeight,
            inner.body.scrollHeight,
            rootRect.bottom,
            Number.isFinite(maxY) ? maxY : 0,
          ),
        );
        offsetX = Math.max(0, Math.floor(Number.isFinite(minX) ? minX : 0));
        offsetY = Math.max(0, Math.floor(Number.isFinite(minY) ? minY : 0));
        cssWidth = Math.max(1, Math.ceil((Number.isFinite(maxX) ? maxX : rootRect.width) - offsetX));
        cssHeight = Math.max(1, Math.ceil((Number.isFinite(maxY) ? maxY : rootRect.height) - offsetY));
        background = detectBackground(inner, root);
        title = inner.title || title;
      }
    }
  } catch {
    /* keep fallbacks */
  } finally {
    iframe.remove();
  }

  const aspect = cssWidth / Math.max(1, cssHeight);
  return {
    cssWidth,
    cssHeight,
    layoutWidth,
    layoutHeight,
    offsetX,
    offsetY,
    aspect,
    aspectLabel: aspectLabel(aspect),
    background,
    title,
    warnings: assembled.warnings,
    animated: assembled.animated,
  };
}

export interface RasterResult {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  cssWidth: number;
  cssHeight: number;
  warnings: string[];
}

/**
 * SVG images loaded from a blob: URL are treated as cross-origin by Chromium,
 * which taints the destination canvas and makes toBlob()/VideoFrame throw
 * "Canvas may not be exported". A data: URL is same-origin, so the exact same
 * foreignObject document can be drawn and exported safely.
 */
function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Decodes one rasterised band. A stalled SVG decode must reject rather than
 * hang, otherwise a render never finishes and the run stays at 0%.
 */
function loadRaster(url: string, failure: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    const timer = window.setTimeout(() => {
      element.onload = null;
      element.onerror = null;
      reject(new Error(failure));
    }, 20000);
    element.onload = () => {
      window.clearTimeout(timer);
      resolve(element);
    };
    element.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error(failure));
    };
    element.src = url;
  });
}

interface OutputSize {
  width: number;
  height: number;
}

/**
 * The chosen long edge bounds the export. Applying it to the width instead
 * turned a 1425×4800 page asked for at 1920 px into a 1920×6467 file (12.4 MP
 * against the 3.7 MP the setting describes), and any portrait page above about
 * 2200 px into a canvas the browser refuses to allocate. Landscape output is
 * unchanged; a frame option still wins over the document shape.
 */
function outputSize(cssWidth: number, cssHeight: number, longEdge: number, frame?: { width: number; height: number }): OutputSize {
  if (frame) {
    const ratio = frame.width / frame.height;
    return ratio < 1
      ? { width: Math.max(1, Math.round(longEdge * ratio)), height: Math.max(1, Math.round(longEdge)) }
      : { width: Math.max(1, Math.round(longEdge)), height: Math.max(1, Math.round(longEdge / ratio)) };
  }
  const scale = longEdge / Math.max(1, cssWidth, cssHeight);
  return { width: Math.max(1, Math.round(cssWidth * scale)), height: Math.max(1, Math.round(cssHeight * scale)) };
}

/** Rasterises the document into a canvas at the requested long edge. */
export async function rasterizeHtml(
  source: string,
  options: HtmlRasterOptions,
): Promise<RasterResult> {
  const assembled = await assembleHtml(source, options.frameTime);
  const preMeasured =
    options.cssWidth !== undefined &&
    options.cssHeight !== undefined &&
    options.layoutWidth !== undefined &&
    options.layoutHeight !== undefined;
  const measurement = preMeasured ? null : await measureHtml(source, 1440).catch(() => null);
  const cssWidth = options.cssWidth ?? measurement?.cssWidth ?? 1440;
  const cssHeight = options.cssHeight ?? measurement?.cssHeight ?? 900;
  const layoutWidth = options.layoutWidth ?? measurement?.layoutWidth ?? cssWidth;
  const layoutHeight = options.layoutHeight ?? measurement?.layoutHeight ?? cssHeight;
  const offsetX = options.offsetX ?? measurement?.offsetX ?? 0;
  const offsetY = options.offsetY ?? measurement?.offsetY ?? 0;

  options.onProgress?.(2, 'Preparing the document');
  const longEdge = Math.min(options.longEdge, MAX_CANVAS_EDGE);
  const frame = options.frameWidth && options.frameHeight ? { width: options.frameWidth, height: options.frameHeight } : undefined;
  const { width: outWidth, height: outHeight } = outputSize(cssWidth, cssHeight, longEdge, frame);
  const pad = frame ? Math.min(outWidth, outHeight) * (options.framePad ?? 0.045) : 0;
  const scale = Math.min((outWidth - pad * 2) / cssWidth, (outHeight - pad * 2) / cssHeight);
  const docWidth = Math.max(1, Math.round(cssWidth * scale));
  const docHeight = Math.max(1, Math.round(cssHeight * scale));
  assertCanvasBudget(outWidth, outHeight);

  // One canvas instead of two: the bands land where they will be read, so the
  // framed path no longer holds a full-size document canvas while it composites
  // a second one. That is 531 MB down to 265 MB at a framed 16K 16:9 export.
  const canvas = makeCanvas(outWidth, outHeight);
  const background = options.background ?? measurement?.background ?? '#ffffff';
  const context = ctx2d(canvas, false);
  context.fillStyle = background;
  context.fillRect(0, 0, outWidth, outHeight);
  const drawX = Math.round((outWidth - docWidth) / 2);
  const drawY = Math.round((outHeight - docHeight) / 2);

  const bandCss = Math.max(16, Math.floor(BAND_PIXEL_LIMIT / scale));
  const bands = Math.ceil(cssHeight / bandCss);
  const warnings = [...assembled.warnings, ...(measurement?.warnings ?? [])];
  options.onProgress?.(5, 'Laying out the document');

  for (let band = 0; band < bands; band++) {
    if (options.signal?.aborted) throw new Error('Cancelled');
    const cssTop = band * bandCss;
    const cssBandHeight = Math.min(bandCss, cssHeight - cssTop);
    const pixelBandHeight = Math.min(docHeight - Math.round(cssTop * scale), Math.round(cssBandHeight * scale) + 1);

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${docWidth}" height="${pixelBandHeight}" viewBox="0 0 ${docWidth} ${pixelBandHeight}">
      <foreignObject x="0" y="0" width="${docWidth}" height="${pixelBandHeight}">
        <div xmlns="http://www.w3.org/1999/xhtml" style="width:${docWidth}px;height:${pixelBandHeight}px;overflow:hidden;position:relative;">
          <div style="position:absolute;left:${-Math.round(offsetX * scale)}px;top:${-Math.round((offsetY + cssTop) * scale)}px;">
            <div class="sm-root" style="width:${layoutWidth}px;height:${layoutHeight}px;overflow:hidden;transform:scale(${scale});transform-origin:0 0;${assembled.rootStyle}">
              <style>${assembled.css.replace(/<\/style/gi, '<\\/style')}</style>
              ${assembled.bodyHtml}
            </div>
          </div>
        </div>
      </foreignObject>
    </svg>`;

    const url = svgDataUrl(svg);
    const image = await loadRaster(url, 'The HTML could not be converted to an image. Check for unsupported markup.');
    context.drawImage(image, drawX, drawY + Math.round(cssTop * scale));
    image.removeAttribute('src');
    if (options.signal?.aborted) throw new Error('Cancelled');

    options.onProgress?.(12 + Math.round(((band + 1) / bands) * 80), `Band ${band + 1} of ${bands}`);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  options.onProgress?.(100, 'Complete');
  if (isBlank(canvas)) {
    warnings.push('The export came out as one flat colour, so nothing reached the canvas. Content built by scripts or fetched at runtime does not render here.');
  }
  return { canvas, width: outWidth, height: outHeight, cssWidth, cssHeight, warnings };
}

/** Renders a single animation frame (used by HTML → MP4). */
export async function rasterizeHtmlFrame(
  source: string,
  options: HtmlRasterOptions & { cssWidth: number; cssHeight: number },
): Promise<HTMLCanvasElement> {
  const assembled = await assembleHtml(source, options.frameTime);
  const layoutWidth = options.layoutWidth ?? options.cssWidth;
  const layoutHeight = options.layoutHeight ?? options.cssHeight;
  const offsetX = options.offsetX ?? 0;
  const offsetY = options.offsetY ?? 0;
  const frame = options.frameWidth && options.frameHeight ? { width: options.frameWidth, height: options.frameHeight } : undefined;
  const longEdge = Math.min(options.longEdge, MAX_CANVAS_EDGE);
  const { width: outWidth, height: outHeight } = outputSize(options.cssWidth, options.cssHeight, longEdge, frame);
  assertCanvasBudget(outWidth, outHeight);
  const pad = frame ? Math.min(outWidth, outHeight) * (options.framePad ?? 0.045) : 0;
  const scale = Math.min((outWidth - pad * 2) / options.cssWidth, (outHeight - pad * 2) / options.cssHeight);
  const docWidth = Math.max(1, Math.round(options.cssWidth * scale));
  const docHeight = Math.max(1, Math.round(options.cssHeight * scale));
  const cacheKey = [
    hashText(source),
    options.cssWidth,
    options.cssHeight,
    layoutWidth,
    layoutHeight,
    offsetX,
    offsetY,
    longEdge,
    docWidth,
    docHeight,
    options.frameWidth ?? 0,
    options.frameHeight ?? 0,
    options.framePad ?? 0.045,
    options.background ?? '',
  ].join('|');
  if (!assembled.animated && staticFrameCache?.key === cacheKey) return staticFrameCache.canvas;
  const canvas = makeCanvas(outWidth, outHeight);
  const background = options.background ?? '#ffffff';
  const context = ctx2d(canvas, false);
  context.fillStyle = background;
  context.fillRect(0, 0, outWidth, outHeight);
  const drawX = Math.round((outWidth - docWidth) / 2);
  const drawY = Math.round((outHeight - docHeight) / 2);

  const bandCss = Math.max(16, Math.floor(BAND_PIXEL_LIMIT / scale));
  const bands = Math.ceil(options.cssHeight / bandCss);
  for (let band = 0; band < bands; band++) {
    if (options.signal?.aborted) throw new Error('Cancelled');
    const cssTop = band * bandCss;
    const cssBandHeight = Math.min(bandCss, options.cssHeight - cssTop);
    const pixelBandHeight = Math.min(docHeight - Math.round(cssTop * scale), Math.round(cssBandHeight * scale) + 1);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${docWidth}" height="${pixelBandHeight}" viewBox="0 0 ${docWidth} ${pixelBandHeight}">
      <foreignObject x="0" y="0" width="${docWidth}" height="${pixelBandHeight}">
        <div xmlns="http://www.w3.org/1999/xhtml" style="width:${docWidth}px;height:${pixelBandHeight}px;overflow:hidden;position:relative;">
          <div style="position:absolute;left:${-Math.round(offsetX * scale)}px;top:${-Math.round((offsetY + cssTop) * scale)}px;">
            <div class="sm-root" style="width:${layoutWidth}px;height:${layoutHeight}px;overflow:hidden;transform:scale(${scale});transform-origin:0 0;${assembled.rootStyle}">
              <style>${assembled.css.replace(/<\/style/gi, '<\\/style')}</style>
              ${assembled.bodyHtml}
            </div>
          </div>
        </div>
      </foreignObject>
    </svg>`;
    const url = svgDataUrl(svg);
    const image = await loadRaster(url, 'The HTML frame could not be rendered.');
    context.drawImage(image, drawX, drawY + Math.round(cssTop * scale));
    image.removeAttribute('src');
    if (options.signal?.aborted) throw new Error('Cancelled');
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (!assembled.animated && outWidth * outHeight <= 20_000_000) staticFrameCache = { key: cacheKey, canvas };
  return canvas;
}

export const HTML_SAMPLE = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Design at full scale</title>
<style>
  html, body { margin: 0; }
  .stage {
    width: 1440px; height: 810px; position: relative; overflow: hidden;
    background: #0e1113; color: #f5f4ef;
    font-family: 'IBM Plex Sans', system-ui, sans-serif;
    display: grid; place-items: center;
  }
  .frame { position: absolute; inset: 48px; border: 1px solid #2c3134; }
  .label { font-size: 12px; letter-spacing: 0.32em; text-transform: uppercase; color: #8f979c; }
  h1 { font-size: 92px; line-height: 0.95; letter-spacing: -0.03em; margin: 18px 0 0; font-weight: 600; }
  .accent { width: 120px; height: 3px; background: #7fb8a5; margin: 28px 0; }
  p { font-size: 17px; color: #a8b0b5; max-width: 52ch; }
  .corner { position: absolute; right: 48px; bottom: 48px; font-size: 12px; letter-spacing: 0.2em; color: #6f777c; }
</style>
</head>
<body>
  <div class="stage">
    <div class="frame"></div>
    <div style="text-align:center">
      <div class="label">Scalmo Render</div>
      <h1>Design at<br>full scale.</h1>
      <div class="accent" style="margin-left:auto;margin-right:auto"></div>
      <p style="margin-left:auto;margin-right:auto">HTML to PNG, JPG, EPS and MP4.</p>
    </div>
    <div class="corner">16:9 · 1440 × 810</div>
  </div>
</body>
</html>`;
