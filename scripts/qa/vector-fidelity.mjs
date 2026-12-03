// How faithful is a vector to the raster it came from? Both are rendered to the
// same small grid and compared per pixel, so "prettier" cannot hide lost detail.
//
//   node scripts/qa/vector-fidelity.mjs <source image> <svg> [more svgs...]
//
// Reports RMSE (0-255 per channel) plus the share of pixels that drift by more
// than a visible amount.

import { readFileSync } from 'node:fs';
import sharp from 'sharp';

const [source, ...svgs] = process.argv.slice(2);
if (!source || !svgs.length) throw new Error('usage: vector-fidelity.mjs <image> <svg> [svg...]');

const EDGE = 480;
async function raster(input, isSvg) {
  const pipeline = isSvg
    ? sharp(Buffer.from(input), { density: 96 })
    : sharp(input, { failOn: 'none' }).rotate();
  const { data, info } = await pipeline
    .flatten({ background: '#ffffff' })
    .ensureAlpha()
    .resize({ width: EDGE, height: EDGE, fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

const reference = await raster(readFileSync(source), false);
// The vectors are scaled to a common size; letterboxing is ignored by comparing
// inside the overlap only.
for (const file of svgs) {
  const vector = await raster(readFileSync(file, 'utf8'), true);
  const width = Math.min(reference.width, vector.width);
  const height = Math.min(reference.height, vector.height);
  let sum = 0;
  let worst = 0;
  let pixels = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = (y * reference.width + x) * 4;
      const b = (y * vector.width + x) * 4;
      let channel = 0;
      for (let c = 0; c < 3; c += 1) channel += (reference.data[a + c] - vector.data[b + c]) ** 2;
      const error = Math.sqrt(channel / 3);
      sum += error * error;
      if (error > 28) worst += 1;
      pixels += 1;
    }
  }
  console.log(
    `${file.split(/[\\/]/).pop().padEnd(46)} rmse=${Math.sqrt(sum / pixels).toFixed(2)} drift=${((worst / pixels) * 100).toFixed(1)}%`,
  );
}
