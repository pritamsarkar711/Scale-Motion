/**
 * PNG / JPG to PSD.
 *
 * The browser decodes the file, the pixels go to a canvas, and ag-psd writes the
 * layer records Photoshop reads. Nothing leaves the machine: no upload, no
 * provider, no key.
 */
import { initializeCanvas, writePsd, type Layer, type Psd } from 'ag-psd';
import { ctx2d, makeCanvas } from './image';

/**
 * Photoshop's channel compression ids. 1 is RLE: smaller than stored raw data for
 * artwork, and the only id every reader has ever accepted - the zip ids are still
 * refused by some software. ag-psd writes 1 for every channel as long as its zip
 * option stays off, which is what the write call below does.
 */
export const PSD_RLE_COMPRESSION = 1;

/** Layer pixels stay untrimmed so the document keeps one coordinate system. */
const WRITE_OPTIONS = { generateThumbnail: false, trimImageData: false };

export const PSD_MIME = 'image/vnd.adobe.photoshop';

const RASTER_INPUT = /^image\/(png|jpe?g)$/i;
const MAX_LAYER_NAME = 120;
/** The format's own ceiling: Photoshop refuses a PSD bigger than this per edge. */
const PSD_MAX_EDGE = 30000;

export interface PsdSource {
  name: string;
  canvas: HTMLCanvasElement;
}

let canvasReady = false;

/**
 * ag-psd makes its own canvases while it reads pixels back, so the browser shim is
 * installed once, at module level, before the first write. Calling it every run
 * would simply replace a working factory.
 */
function useBrowserCanvas(): void {
  if (canvasReady || typeof document === 'undefined') return;
  initializeCanvas(
    (width, height) => {
      const canvas = makeCanvas(width, height);
      return canvas;
    },
    (width, height) => new ImageData(width, height),
  );
  canvasReady = true;
}

/** Only formats whose pixels the browser hands over untouched. */
export function psdSupported(mime: string): boolean {
  return RASTER_INPUT.test(mime || '');
}

/** A PSD string record cannot carry separators or control characters. */
function layerName(value: string): string {
  return value.replace(/[\u0000-\u001f/\\]+/g, ' ').trim().slice(0, MAX_LAYER_NAME) || 'Layer';
}

/**
 * Writes one Photoshop document. The first image is the bottom of the stack:
 * ag-psd keeps `children` in Photoshop's own record order, which runs bottom to
 * top, so the layer list goes in the same order the composite was painted.
 */
export async function buildPsd(images: PsdSource[], opts: { flatten: boolean }): Promise<Blob> {
  if (!images.length) throw new Error('Add a PNG or JPG first.');
  useBrowserCanvas();

  const width = images.reduce((edge, image) => Math.max(edge, image.canvas.width), 0);
  const height = images.reduce((edge, image) => Math.max(edge, image.canvas.height), 0);
  if (width > PSD_MAX_EDGE || height > PSD_MAX_EDGE) {
    throw new Error(`A PSD stops at ${PSD_MAX_EDGE / 1000}k pixels on an edge - resize the largest image first.`);
  }
  const composite = makeCanvas(width, height);
  const context = ctx2d(composite);
  for (const image of images) context.drawImage(image.canvas, 0, 0);

  const stack: Layer[] = images.map((image) => ({
    name: layerName(image.name),
    canvas: image.canvas,
    blendMode: 'normal',
    opacity: 255,
  }));

  const doc: Psd = {
    width,
    height,
    // ag-psd writes an 8-bit RGB document and rejects any other depth.
    bitsPerChannel: 8,
    canvas: composite,
    children: opts.flatten
      ? [{ name: layerName(images[0].name), canvas: composite, blendMode: 'normal', opacity: 255 }]
      : stack,
    // The pixels came out of a browser canvas: sRGB, but no profile attached.
    imageResources: { iccUntaggedProfile: true },
  };

  // Yield once so the button's working state is painted before the encode blocks.
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const bytes = writePsd(doc, WRITE_OPTIONS);
  return new Blob([bytes], { type: PSD_MIME });
}
