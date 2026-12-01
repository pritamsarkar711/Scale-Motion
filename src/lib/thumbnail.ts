/** Small local thumbnails for the upscale history. */
export function thumbnailFromCanvas(source: HTMLCanvasElement, maxWidth = 180, maxHeight = 112): string | undefined {
  try {
    const scale = Math.min(1, maxWidth / Math.max(1, source.width), maxHeight / Math.max(1, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.drawImage(source, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.62);
  } catch {
    return undefined;
  }
}
