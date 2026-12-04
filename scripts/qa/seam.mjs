#!/usr/bin/env node
/**
 * Seamless-tile checks.
 *
 * A wallpaper or fabric repeat is only usable if four copies of the tile join
 * without a visible line. The composers used to scatter motifs on a grid and
 * leave anything that crossed an edge hanging outside the artboard, so the
 * motifs vanished at the seam instead of continuing on the other side.
 *
 * Two levels are measured: the vector document (dead layers plus an edge
 * partner for everything that crosses a border) and the rasterised join, where
 * the pixel step across the seam is compared with a normal neighbouring-pixel
 * step inside the tile. A ratio near 1 means the join is invisible.
 */
import { build } from 'esbuild';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'vector-audit');
const bundle = path.join(outDir, '.seam.mjs');

const failures = [];
const pass = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `: ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

await mkdir(outDir, { recursive: true });
await build({
  entryPoints: [path.join(root, 'scripts/qa/gen-entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  outfile: bundle,
  logLevel: 'error',
});
const { generatePromptVector, toSvg, pathBounds } = await import(pathToFileURL(bundle).href);

const SIZE = 1000;
const RASTER = 420;
const TILE_PROMPTS = [
  'tropical pattern with monstera leaves and hibiscus, seamless',
  'seamless floral pattern with wildflowers and bees',
  'geometric wallpaper pattern with triangles and circles, tileable',
  'mandala pattern background, seamless repeat',
  'henna paisley pattern, seamless wallpaper',
  'autumn leaves repeating pattern, tileable',
];

/** Bounds of every shape, ignoring the full-bleed page plate. */
function boxes(doc) {
  return doc.shapes
    .map((shape) => ({ shape, box: pathBounds(shape.d || '') }))
    .filter(({ box }) => Number.isFinite(box.width) && box.width * box.height < doc.width * doc.height * 0.85);
}

/** Renders the tile twice side by side and stacked, then measures both joins. */
async function seamRatio(svg) {
  const tile = await sharp(Buffer.from(svg)).resize(RASTER, RASTER, { fit: 'fill' }).png().toBuffer();
  const wide = await sharp({ create: { width: RASTER * 2, height: RASTER, channels: 4, background: '#000' } })
    .composite([{ input: tile, left: 0, top: 0 }, { input: tile, left: RASTER, top: 0 }])
    .greyscale()
    .raw()
    .toBuffer();
  const tall = await sharp({ create: { width: RASTER, height: RASTER * 2, channels: 4, background: '#000' } })
    .composite([{ input: tile, left: 0, top: 0 }, { input: tile, left: 0, top: RASTER }])
    .greyscale()
    .raw()
    .toBuffer();

  const step = (buf, w, h, dx, dy, at) => {
    let total = 0;
    let count = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        if (at && !at(x, y)) continue;
        total += Math.abs(buf[y * w + x] - buf[ny * w + nx]);
        count++;
      }
    }
    return count ? total / count : 0;
  };

  // The join sits at column/row RASTER; the control is the same step taken
  // through the middle of the tile, away from any edge.
  const vertical = step(wide, RASTER * 2, RASTER, 1, 0, (x) => x === RASTER - 1);
  const horizontal = step(tall, RASTER, RASTER * 2, 0, 1, (x, y) => y === RASTER - 1);
  const interiorX = step(wide, RASTER * 2, RASTER, 1, 0, (x) => x > RASTER * 0.3 && x < RASTER * 0.7);
  const interiorY = step(tall, RASTER, RASTER * 2, 0, 1, (x, y) => y > RASTER * 0.3 && y < RASTER * 0.7);
  return {
    vertical: interiorX ? vertical / interiorX : 0,
    horizontal: interiorY ? horizontal / interiorY : 0,
    measurable: interiorX > 1 && interiorY > 1,
  };
}

let worstVertical = 0;
let worstHorizontal = 0;
let deadTotal = 0;
let unpartneredTotal = 0;

for (const prompt of TILE_PROMPTS) {
  const doc = generatePromptVector({ prompt, width: SIZE, height: SIZE, seed: 7, detail: 1.2 });
  const label = prompt.split(' ').slice(0, 3).join(' ');
  pass(`${label}: routed to the pattern composer`, doc.metadata?.style === 'pattern', String(doc.metadata?.style));

  const list = boxes(doc);
  const dead = list.filter(({ box }) => box.x > doc.width || box.y > doc.height || box.x + box.width < 0 || box.y + box.height < 0);
  const crosses = list.filter(({ box }) => box.x < 0 || box.y < 0 || box.x + box.width > doc.width || box.y + box.height > doc.height);

  // Every motif that leaves one edge has to re-enter from the opposite edge.
  let unpartnered = 0;
  for (const { shape, box } of crosses) {
    const dx = box.x < 0 ? doc.width : box.x + box.width > doc.width ? -doc.width : 0;
    const dy = box.y < 0 ? doc.height : box.y + box.height > doc.height ? -doc.height : 0;
    const found = doc.shapes.some((other) => {
      if (other === shape || (other.name || '') !== (shape.name || '')) return false;
      const ob = pathBounds(other.d || '');
      return Math.abs(ob.x - (box.x + dx)) < 1.5 && Math.abs(ob.y - (box.y + dy)) < 1.5;
    });
    if (!found) unpartnered++;
  }
  deadTotal += dead.length;
  unpartneredTotal += unpartnered;
  // How much of the perimeter carries motif content at all: a repeat where the
  // edges stay empty tiles as an obvious grid of isolated clusters.
  const reaches = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const { box } of list) {
    if (box.x <= 0) reaches.left++;
    if (box.x + box.width >= doc.width) reaches.right++;
    if (box.y <= 0) reaches.top++;
    if (box.y + box.height >= doc.height) reaches.bottom++;
  }
  const edgeTouch = Object.values(reaches).filter((count) => count > 0).length;
  console.log(`  · ${label}: ${doc.shapes.length} layers, ${crosses.length} crossing an edge, ${unpartnered} without a wrap, ${dead.length} wholly outside, ${edgeTouch}/4 edges used`);

  const ratios = await seamRatio(toSvg(doc));
  if (crosses.length) pass(`${label}: the join has content to measure`, ratios.measurable);
  if (ratios.measurable) {
    worstVertical = Math.max(worstVertical, ratios.vertical);
    worstHorizontal = Math.max(worstHorizontal, ratios.horizontal);
  }
  console.log(`  · ${label}: seam step x${ratios.vertical.toFixed(2)} horizontal, x${ratios.horizontal.toFixed(2)} vertical`);
}

pass('no pattern layer sits wholly outside the tile', deadTotal === 0, `${deadTotal} dead layers`);
pass('every motif crossing a tile edge re-enters from the opposite side', unpartneredTotal === 0, `${unpartneredTotal} unwrapped edge crossings`);
pass('the side-by-side join reads like the rest of the artwork', worstVertical <= 1.35, `worst seam is x${worstVertical.toFixed(2)} of a normal pixel step`);
pass('the stacked join reads like the rest of the artwork', worstHorizontal <= 1.35, `worst seam is x${worstHorizontal.toFixed(2)} of a normal pixel step`);

console.log(`\n${failures.length ? '✗' : '✓'} seamless-tile checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
if (failures.length) console.log('Failed checks:', failures.join(' | '));
if (failures.length) process.exitCode = 1;
