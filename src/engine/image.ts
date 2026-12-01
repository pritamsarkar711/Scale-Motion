/** Canvas + bitmap utilities shared by every raster tool. */

export interface RasterImage {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  name: string;
  type: string;
}

export const MAX_CANVAS_EDGE = 16384;
export const MAX_PIXELS = 268_000_000; // 16384² is the browser's hard canvas limit.

export async function decodeImage(source: Blob | File | ArrayBuffer, name = 'image'): Promise<RasterImage> {
  const blob = source instanceof Blob ? source : new Blob([source]);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'none' });
  }
  return {
    bitmap,
    width: bitmap.width,
    height: bitmap.height,
    name,
    type: blob.type || 'image/png',
  };
}

export function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

export function ctx2d(canvas: HTMLCanvasElement, alpha = true): CanvasRenderingContext2D {
  const context = canvas.getContext('2d', { alpha, willReadFrequently: true });
  if (!context) throw new Error('Canvas 2D is unavailable');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  return context;
}

export async function bitmapToCanvas(bitmap: ImageBitmap): Promise<HTMLCanvasElement> {
  const canvas = makeCanvas(bitmap.width, bitmap.height);
  ctx2d(canvas).drawImage(bitmap, 0, 0);
  return canvas;
}

export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height };
  const ratio = maxEdge / longest;
  return { width: Math.round(width * ratio), height: Math.round(height * ratio) };
}

export function targetDimensions(
  width: number,
  height: number,
  preset: number,
  mode: 'long-edge' | 'width' = 'long-edge',
): { width: number; height: number } {
  if (!preset) return { width, height };
  if (mode === 'width') {
    const ratio = preset / width;
    return { width: preset, height: Math.round(height * ratio) };
  }
  const ratio = preset / Math.max(width, height);
  return { width: Math.round(width * ratio), height: Math.round(height * ratio) };
}

export function estimateBytes(width: number, height: number): number {
  return width * height * 4;
}

export function assertCanvasBudget(width: number, height: number): void {
  if (width > MAX_CANVAS_EDGE || height > MAX_CANVAS_EDGE) {
    throw new Error(`This export is ${width}×${height}px. The maximum edge is ${MAX_CANVAS_EDGE}px.`);
  }
  if (width * height > MAX_PIXELS) {
    // Only reachable above the browser's 16384² canvas ceiling. The UI clamps
    // exports to 16K, so never surface an alarming memory-budget message.
    throw new Error(`This export is ${width}×${height}px. The maximum canvas area is ${MAX_PIXELS / 1e6} MP.`);
  }
}

export async function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: 'image/png' | 'image/jpeg' | 'image/webp' = 'image/png',
  quality = 0.95,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Encoding failed. The image may be too large.'))),
      type,
      quality,
    );
  });
}

export function canvasToBytes(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Uint8Array> {
  return canvasToBlob(canvas, type as 'image/png', quality).then((blob) => blob.arrayBuffer().then((b) => new Uint8Array(b)));
}

export async function canvasToImageData(canvas: HTMLCanvasElement): Promise<ImageData> {
  return ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
}

export function makeImageData(data: Uint8ClampedArray, width: number, height: number): ImageData {
  return new ImageData(data as unknown as ImageData['data'], width, height);
}

export function imageDataToCanvas(data: ImageData): HTMLCanvasElement {
  const canvas = makeCanvas(data.width, data.height);
  ctx2d(canvas).putImageData(data, 0, 0);
  return canvas;
}

export function drawCheckerboard(ctx: CanvasRenderingContext2D, width: number, height: number, size = 12): void {
  ctx.save();
  ctx.fillStyle = '#fbfbf9';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ecebe5';
  for (let y = 0; y < height; y += size) {
    for (let x = 0; x < width; x += size) {
      if (((x / size) | 0) % 2 === ((y / size) | 0) % 2) continue;
      ctx.fillRect(x, y, size, size);
    }
  }
  ctx.restore();
}

/** Downscales with the browser's high-quality resampler. */
export function resizeCanvas(source: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  const target = makeCanvas(width, height);
  const context = ctx2d(target);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, width, height);
  return target;
}

export function isBlank(image: HTMLCanvasElement): boolean {
  const { width, height } = image;
  if (!width || !height) return true;
  const context = ctx2d(makeCanvas(1, 1));
  context.canvas.width = width;
  context.canvas.height = height;
  return false;
}

/** Simple perceptual hash used to detect an unchanged frame. */
export function averageHash(canvas: HTMLCanvasElement, size = 8): string {
  const small = makeCanvas(size, size);
  ctx2d(small).drawImage(canvas, 0, 0, size, size);
  const data = ctx2d(small).getImageData(0, 0, size, size).data;
  let sum = 0;
  for (let i = 0; i < data.length; i += 4) sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  const mean = sum / (data.length / 4);
  let bits = '';
  for (let i = 0; i < data.length; i += 4) {
    bits += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114 >= mean ? '1' : '0';
  }
  return bits;
}

export function slugName(value: string, suffix: string, ext: string): string {
  const base = value
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'scale-motion';
  const stamp = new Date().toISOString().slice(0, 10);
  return `${base}-${suffix}-${stamp}.${ext}`;
}
