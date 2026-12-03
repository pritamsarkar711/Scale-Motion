// Does the raster decode shift colours? The same JPEG is painted twice: once
// through the engine's decodeImage options and once the way a plain <img> is
// drawn. The sampled RGB difference is what every traced vector inherits.

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const FILES = [
  join(homedir(), 'Pictures', 'Make_flat_Christmas_rat_vector_1248c26f_2K.jpg'),
  join(homedir(), 'Downloads', 'IMG_20220708_141721.jpg'),
].filter(existsSync);

if (!FILES.length) throw new Error('no probe images found');

export default async function steps(run) {
  const out = { samples: [] };
  for (const file of FILES) {
    const data = readFileSync(file).toString('base64');
    const result = await run(`
      const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (ch) => ch.charCodeAt(0));
      const blob = new Blob([bytes], { type: 'image/jpeg' });
      const grab = async (options) => {
        const bitmap = await createImageBitmap(blob, options);
        const canvas = document.createElement('canvas');
        canvas.width = 8;
        canvas.height = 8;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.imageSmoothingEnabled = false;
        context.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height, 0, 0, 8, 8);
        const pixels = context.getImageData(0, 0, 8, 8).data;
        bitmap.close();
        const sum = [0, 0, 0];
        for (let i = 0; i < pixels.length; i += 4) { sum[0] += pixels[i]; sum[1] += pixels[i + 1]; sum[2] += pixels[i + 2]; }
        const count = pixels.length / 4;
        return sum.map((value) => Math.round(value / count));
      };
      const engine = await grab({ imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const managed = await grab({});
      const noAlpha = await grab({ colorSpaceConversion: 'default' });
      return { file: ${JSON.stringify(file.split(/[\\/]/).pop())}, engine, managed, noAlpha, delta: engine.map((value, index) => value - managed[index]) };
    `);
    out.samples.push(result);
  }
  return out;
}
