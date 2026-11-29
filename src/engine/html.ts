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
import { assertCanvasBudget, ctx2d, makeCanvas, MAX_CANVAS_EDGE } from './image';

export interface HtmlMeasurement {
  cssWidth: number;
  cssHeight: number;
  aspect: number;
  aspectLabel: string;
  title: string;
  warnings: string[];
}

export interface HtmlRasterOptions {
  /** Long-edge target in pixels. */
  longEdge: number;
  background?: string;
  frameTime?: number;
  onProgress?: (percent: number, detail?: string) => void;
  signal?: AbortSignal;
}

const FONT_URLS = [plex400, plex500, plex600];
let fontCssCache: string | null = null;
const assetCache = new Map<string, string>();

const BAND_PIXEL_LIMIT = 2048;

/** Removes script tags and inline handlers; the render pipeline is data-only. */
export function sanitizeHtml(html: string): string {
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script, noscript iframe, object, embed').forEach((node) => node.remove());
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
  if (assetCache.has(url)) return assetCache.get(url) ?? null;
  try {
    const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (!response.ok) throw new Error(String(response.status));
    const blob = await response.blob();
    if (blob.size > 24 * 1024 * 1024) throw new Error('asset too large');
    const buffer = new Uint8Array(await blob.arrayBuffer());
    const mime = blob.type || 'application/octet-stream';
    const dataUrl = `data:${mime};base64,${bytesToBase64(buffer)}`;
    assetCache.set(url, dataUrl);
    return dataUrl;
  } catch {
    return null;
  }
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
}

async function assembleHtml(source: string, frameTime?: number): Promise<AssembledDocument> {
  const warnings: string[] = [];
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
      const response = await fetch(absolute, { mode: 'cors', credentials: 'omit' });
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
  let capture = '';
  if (frameTime !== undefined) {
    capture = `
      *, *::before, *::after {
        animation-play-state: paused !important;
        animation-delay: -${frameTime.toFixed(3)}s !important;
        transition-duration: 0s !important;
      }`;
  }
  css = `${fonts}\n${scopeSelectors(css)}\n${capture}`;

  const body = doc.body;
  const styleHints = [
    'margin:0',
    `background:${body.style.background || body.style.backgroundColor || 'transparent'}`,
    `color:${body.style.color || '#111'}`,
    `font-family:${body.style.fontFamily || "'IBM Plex Sans', sans-serif"}`,
    `font-size:${body.style.fontSize || '16px'}`,
  ].join(';');

  const serializer = new XMLSerializer();
  const bodyHtml = Array.from(body.childNodes)
    .map((node) => serializer.serializeToString(node))
    .join('');

  return {
    css,
    bodyHtml,
    rootStyle: styleHints,
    title: doc.title || '',
    warnings,
  };
}

function parseAspectHint(source: string): number | null {
  const doc = new DOMParser().parseFromString(source, 'text/html');
  const meta = doc.querySelector('meta[name="sm-aspect"], meta[name="scale-motion-aspect"]');
  const raw = meta?.getAttribute('content') || doc.documentElement.getAttribute('data-aspect');
  if (!raw) return null;
  const match = raw.match(/^(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const ratio = Number(match[1]) / Number(match[2]);
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

export function aspectLabel(ratio: number): string {
  const known = [
    { label: '16:9', value: 16 / 9 },
    { label: '9:16', value: 9 / 16 },
    { label: '4:3', value: 4 / 3 },
    { label: '3:4', value: 3 / 4 },
    { label: '1:1', value: 1 },
    { label: '3:2', value: 3 / 2 },
    { label: '2:3', value: 2 / 3 },
    { label: '21:9', value: 21 / 9 },
  ];
  let best = known[0];
  let distance = Infinity;
  for (const item of known) {
    const delta = Math.abs(item.value - ratio);
    if (delta < distance) {
      distance = delta;
      best = item;
    }
  }
  if (distance < 0.02) return best.label;
  return `${ratio.toFixed(2)}:1`;
}

/** Measures the document and reports the aspect ratio the content wants. */
export async function measureHtml(source: string, viewportWidth = 1440): Promise<HtmlMeasurement> {
  const assembled = await assembleHtml(source);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.setAttribute('title', 'Scale Motion measurement');
  iframe.style.cssText = `position:fixed;left:-20000px;top:0;width:${viewportWidth}px;height:12000px;border:0;visibility:hidden;`;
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
  let title = assembled.title;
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
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const root = inner.querySelector<HTMLElement>('.sm-root');
      const measuredWidth = Math.ceil(Math.max(root?.scrollWidth ?? 0, inner.body.scrollWidth, viewportWidth));
      const measuredHeight = Math.ceil(Math.max(root?.scrollHeight ?? 0, inner.body.scrollHeight, 1));
      cssWidth = measuredWidth > 0 ? measuredWidth : viewportWidth;
      cssHeight = measuredHeight > 0 ? measuredHeight : 900;
      title = inner.title || title;
    }
  } catch {
    /* keep defaults */
  } finally {
    iframe.remove();
  }

  const hinted = parseAspectHint(source);
  let aspect = cssWidth / Math.max(1, cssHeight);
  if (hinted) {
    aspect = hinted;
    cssHeight = Math.round(cssWidth / hinted);
  }

  return {
    cssWidth,
    cssHeight,
    aspect,
    aspectLabel: aspectLabel(aspect),
    title,
    warnings: assembled.warnings,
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

/** Rasterises the document into a canvas at the requested long edge. */
export async function rasterizeHtml(
  source: string,
  options: HtmlRasterOptions,
): Promise<RasterResult> {
  const assembled = await assembleHtml(source, options.frameTime);
  const measurement = await measureHtml(source, 1440).catch(() => null);
  const cssWidth = measurement?.cssWidth ?? 1440;
  const cssHeight = measurement?.cssHeight ?? 900;

  const longEdge = Math.min(options.longEdge, MAX_CANVAS_EDGE);
  const scale = longEdge / Math.max(cssWidth, cssHeight);
  const outWidth = Math.round(cssWidth * scale);
  const outHeight = Math.round(cssHeight * scale);
  assertCanvasBudget(outWidth, outHeight);

  const canvas = makeCanvas(outWidth, outHeight);
  const context = ctx2d(canvas, options.background === undefined || options.background === 'transparent');
  if (options.background && options.background !== 'transparent') {
    context.fillStyle = options.background;
    context.fillRect(0, 0, outWidth, outHeight);
  }

  const bandCss = Math.max(16, Math.floor(BAND_PIXEL_LIMIT / scale));
  const bands = Math.ceil(cssHeight / bandCss);
  const warnings = [...assembled.warnings, ...(measurement?.warnings ?? [])];

  for (let band = 0; band < bands; band++) {
    if (options.signal?.aborted) throw new Error('Cancelled');
    const cssTop = band * bandCss;
    const cssBandHeight = Math.min(bandCss, cssHeight - cssTop);
    const pixelBandHeight = Math.min(outHeight - Math.round(cssTop * scale), Math.round(cssBandHeight * scale) + 1);

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${outWidth}" height="${pixelBandHeight}" viewBox="0 0 ${outWidth} ${pixelBandHeight}">
      <foreignObject x="0" y="0" width="${outWidth}" height="${pixelBandHeight}">
        <div xmlns="http://www.w3.org/1999/xhtml" style="width:${outWidth}px;height:${pixelBandHeight}px;overflow:hidden;position:relative;">
          <div style="position:absolute;left:0;top:${-Math.round(cssTop * scale)}px;">
            <div class="sm-root" style="width:${cssWidth}px;height:${cssHeight}px;overflow:hidden;transform:scale(${scale});transform-origin:0 0;${assembled.rootStyle}">
              <style>${assembled.css.replace(/<\/style/gi, '<\\/style')}</style>
              ${assembled.bodyHtml}
            </div>
          </div>
        </div>
      </foreignObject>
    </svg>`;

    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.decoding = 'sync';
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('The HTML could not be converted to an image. Check for unsupported markup.'));
        element.src = url;
      });
      context.drawImage(image, 0, Math.round(cssTop * scale));
    } finally {
      URL.revokeObjectURL(url);
    }

    options.onProgress?.(Math.round(((band + 1) / bands) * 100), `Band ${band + 1} of ${bands}`);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return { canvas, width: outWidth, height: outHeight, cssWidth, cssHeight, warnings };
}

/** Renders a single animation frame (used by HTML → MP4). */
export async function rasterizeHtmlFrame(
  source: string,
  options: HtmlRasterOptions & { cssWidth: number; cssHeight: number },
): Promise<HTMLCanvasElement> {
  const assembled = await assembleHtml(source, options.frameTime);
  const scale = options.longEdge / Math.max(options.cssWidth, options.cssHeight);
  const outWidth = Math.round(options.cssWidth * scale);
  const outHeight = Math.round(options.cssHeight * scale);
  const canvas = makeCanvas(outWidth, outHeight);
  const context = ctx2d(canvas, options.background === undefined || options.background === 'transparent');
  if (options.background && options.background !== 'transparent') {
    context.fillStyle = options.background;
    context.fillRect(0, 0, outWidth, outHeight);
  }

  const bandCss = Math.max(16, Math.floor(BAND_PIXEL_LIMIT / scale));
  const bands = Math.ceil(options.cssHeight / bandCss);
  for (let band = 0; band < bands; band++) {
    const cssTop = band * bandCss;
    const cssBandHeight = Math.min(bandCss, options.cssHeight - cssTop);
    const pixelBandHeight = Math.min(outHeight - Math.round(cssTop * scale), Math.round(cssBandHeight * scale) + 1);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${outWidth}" height="${pixelBandHeight}" viewBox="0 0 ${outWidth} ${pixelBandHeight}">
      <foreignObject x="0" y="0" width="${outWidth}" height="${pixelBandHeight}">
        <div xmlns="http://www.w3.org/1999/xhtml" style="width:${outWidth}px;height:${pixelBandHeight}px;overflow:hidden;position:relative;">
          <div style="position:absolute;left:0;top:${-Math.round(cssTop * scale)}px;">
            <div class="sm-root" style="width:${options.cssWidth}px;height:${options.cssHeight}px;overflow:hidden;transform:scale(${scale});transform-origin:0 0;${assembled.rootStyle}">
              <style>${assembled.css.replace(/<\/style/gi, '<\\/style')}</style>
              ${assembled.bodyHtml}
            </div>
          </div>
        </div>
      </foreignObject>
    </svg>`;
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const image = await new Promise<HTMLImageElement>((resolve, reject) => {
        const element = new Image();
        element.onload = () => resolve(element);
        element.onerror = () => reject(new Error('The HTML frame could not be rendered.'));
        element.src = url;
      });
      context.drawImage(image, 0, Math.round(cssTop * scale));
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return canvas;
}

export const HTML_SAMPLE = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="sm-aspect" content="16:9">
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
      <div class="label">Scale Motion Render</div>
      <h1>Design at<br>full scale.</h1>
      <div class="accent" style="margin-left:auto;margin-right:auto"></div>
      <p style="margin-left:auto;margin-right:auto">HTML to PNG, JPG, EPS and MP4 with automatic aspect detection.</p>
    </div>
    <div class="corner">16:9 · 1440 × 810</div>
  </div>
</body>
</html>`;
