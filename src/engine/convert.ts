/**
 * The pure half of the Image Converter: what may be queued, why a file failed,
 * and whether the bytes that came back are the format that was asked for.
 *
 * These live here rather than in the session so they can be checked without a
 * canvas, a file picker or a browser.
 */

/** Formats this build can both decode with createImageBitmap and name honestly. */
export const CONVERTIBLE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'];

/** The same list for an `<input accept>` / native dialog filter. */
export const CONVERT_ACCEPT = CONVERTIBLE_EXT.map((ext) => `.${ext}`).join(',');

/** Empty when the name has no extension at all — `split('.').pop()` would return the whole name. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/**
 * `isImageFile` in the platform layer is deliberately wide (it also lets TIFF and
 * BMP through) because other tools render what the browser can display. Dragging
 * never respects `accept`, so the converter needs its own gate: a file that cannot
 * be decoded should be refused by name instead of joining a queue that then reports
 * nothing about it.
 */
export function isConvertible(name: string, type?: string): boolean {
  const ext = extensionOf(name);
  if (ext) return CONVERTIBLE_EXT.includes(ext);
  return type ? CONVERTIBLE_EXT.some((entry) => `image/${entry === 'jpg' ? 'jpeg' : entry}` === type) : false;
}

/** Names the rejected files so a dropped folder of TIFFs does not vanish silently. */
export function rejectedMessage(names: string[], limit = 3): string {
  const shown = names.slice(0, limit).join(', ');
  const rest = names.length > limit ? ` and ${names.length - limit} more` : '';
  return `${names.length} file${names.length === 1 ? '' : 's'} skipped — ${shown}${rest} ${names.length === 1 ? 'is' : 'are'} not PNG, JPG, WebP, GIF, AVIF or BMP.`;
}

/**
 * A DOMException from createImageBitmap is the usual case here: the file is a
 * format Chromium has no decoder for, or it is truncated. Both deserve a sentence
 * a person can act on, not a stack line.
 */
export function failureReason(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/decod|decode|corrupt|invalid|unsupported|not an image|encode/i.test(message)) {
    return 'This format could not be decoded here.';
  }
  if (/out of memory|Cannot allocate|ArrayBufferView|memory/i.test(message)) return 'The image is too large to hold in memory.';
  return message ? `Failed: ${message.slice(0, 90)}` : 'Failed for an unknown reason.';
}

/**
 * `canvas.toBlob()` answers with PNG bytes whenever it does not recognise the
 * requested type, so a build without the WebP encoder would happily hand back a
 * PNG named `.webp`. An empty blob is the other silent success.
 */
export function encodeFailure(requestedMime: string, blob: { size: number; type: string }): string | null {
  if (!blob.size) return 'The encoder produced an empty file.';
  if (blob.type && blob.type !== requestedMime) {
    return `This build encoded it as ${blob.type} instead of ${requestedMime}.`;
  }
  return null;
}

/** Two sources can share a stem (`logo.png`, `logo.webp`); the outputs must not. */
export function uniqueName(taken: Set<string>, name: string): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let index = 2;
  while (taken.has(`${stem}-${index}${ext}`)) index++;
  return `${stem}-${index}${ext}`;
}
