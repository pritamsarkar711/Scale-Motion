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
 * partner for everything that crosses a border) and the rasterised repeat,
 * where the tile is compared with the same artwork tiled three cells each way.
 * Any border pixel the two disagree about is artwork the repeat does not
 * actually supply, which a gradient ratio cannot tell from an empty border.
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
const { generatePromptVector, toSvg, pathBounds, translatePath } = await import(pathToFileURL(bundle).href);

const SIZE = 1000;
const TILE_PROMPTS = [
  'tropical pattern with monstera leaves and hibiscus, seamless',
  'seamless floral pattern with wildflowers and bees',
  'geometric wallpaper pattern with triangles and circles, tileable',
  // Routes to the primitive tiling branch; the other geometric prompts fall
  // through to the drawn-motif one, so without this the branch goes untested.
  'minimal grid pattern wallpaper, repeatable',
  'mandala pattern background, seamless repeat',
  'henna paisley pattern, seamless wallpaper',
  'autumn leaves repeating pattern, tileable',
];

/**
 * Where a layer actually puts ink. A stroke centred on the tile edge paints on
 * both sides of it even when its path geometry lies entirely outside, so the
 * dead-layer hunt and the edge-content counts are judged on this extent rather
 * than the geometry the engine wraps on.
 */
function paintedExtent(shape, box) {
  const pad = shape.stroke && shape.stroke !== 'none' ? Math.max(0, shape.strokeWidth || 0) / 2 : 0;
  return { x: box.x - pad, y: box.y - pad, width: box.width + pad * 2, height: box.height + pad * 2 };
}

/**
 * Which whole-tile shifts a layer needs to stay continuous, one axis at a time.
 * A rule drawn across the entire tile has nothing to continue sideways, so only
 * the other axis counts — the same rule `wrapTileEdges` applies.
 */
function crossings(paint, width, height) {
  const axis = (start, span, size) => (span >= size ? 0 : start < 0 ? size : start + span > size ? -size : 0);
  return { dx: axis(paint.x, paint.width, width), dy: axis(paint.y, paint.height, height) };
}

/** Bounds of every shape, ignoring the full-bleed page plate. */
function boxes(doc) {
  return doc.shapes
    .map((shape) => ({ shape, box: pathBounds(shape.d || '') }))
    .filter(({ box }) => Number.isFinite(box.width) && box.width * box.height < doc.width * doc.height * 0.85)
    .map((entry) => ({ ...entry, paint: paintedExtent(entry.shape, entry.box) }));
}

/**
 * A repeat only continues if each tile receives what its neighbour loses, so
 * the tile is compared with the periodic design it is supposed to be a window
 * into: the document's own motifs, drawn once and repeated three cells each way
 * over the same plate. Where the two disagree about whether artwork is present
 * on the border, the repeat does not supply what the design says it should.
 *
 * A gradient ratio cannot say this. Measured against the shipped tiles, the
 * variants that break the repeat scored better: deleting the wrap copies leaves
 * the border empty, and an empty border has no pixel step at all.
 */
const STRIP = 40;

/**
 * One copy per motif, without the page plate. A wrapped duplicate is the same
 * path displaced by a whole tile, so the key holds the shape measured from its
 * own bounds origin together with where it sits inside one tile. Two cells that
 * repeat a shape stay distinct, while a motif and its edge partners collapse —
 * stacking the same paint twice would inflate a 14% glow to 28% and read as
 * artwork the tile lost.
 */
function primitives(list, tileWidth, tileHeight) {
  const residue = (value, span) => (((value % span) + span) % span).toFixed(2);
  const seen = new Set();
  const motifs = [];
  for (const { shape, box } of list) {
    if (!shape.d) continue;
    const key = [
      shape.name || '',
      shape.fill || '',
      shape.stroke || '',
      shape.strokeWidth || 0,
      shape.opacity ?? 1,
      residue(box.x, tileWidth),
      residue(box.y, tileHeight),
      translatePath(shape.d, -box.x, -box.y),
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    motifs.push(shape);
  }
  return motifs;
}

/**
 * Motifs grouped with the copies the tile seam gave them.
 *
 * A wrap copy is the same path moved by exactly one tile, so the key is the path
 * measured from its own bounds origin plus where it sits inside one tile. Two
 * distinct motifs of the same shape at different positions stay apart; a motif
 * and its partner collapse. Grouped by paint as well, because the question is
 * whether one dot arrives at the seam in two colours.
 */
function seamGroups(doc) {
  const residue = (value, span) => (((value % span) + span) % span).toFixed(1);
  const groups = new Map();
  for (const shape of doc.shapes) {
    if (!shape.d) continue;
    const box = pathBounds(shape.d);
    if (box.width * box.height >= doc.width * doc.height * 0.85) continue;
    const local = translatePath(shape.d, -box.x, -box.y);
    const key = `${shape.name || ''}|${residue(box.x, doc.width)}|${residue(box.y, doc.height)}|${local}`;
    const paint = `${shape.fill}|${shape.stroke}|${shape.strokeWidth || 0}|${shape.opacity ?? 1}`;
    const entry = groups.get(key) || { paints: new Set(), copies: 0, name: shape.name || 'layer' };
    entry.copies++;
    entry.paints.add(paint);
    groups.set(key, entry);
  }
  return groups;
}

/**
 * Coverage, not colour: overlapping two translucent shapes gives the same
 * alpha whichever way round they are drawn (a + b - ab), but a different tint,
 * and the tile and the tiled design do not have to stack them in the same
 * order. Reading alpha is what makes the comparison about artwork being there
 * at all instead of about paint order.
 */
async function alphaPlate(doc) {
  const { data, info } = await sharp(Buffer.from(toSvg({ ...doc, background: undefined })))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { alpha: data, width: info.width, channels: info.channels };
}

async function continuationGap(doc) {
  const { width: w, height: h } = doc;
  // The tile as the seller receives it, plate aside so coverage means artwork;
  // against the same design repeated, which is what the plate hides at the join.
  const layers = boxes(doc).map(({ shape }) => shape);
  const motifs = primitives(boxes(doc), w, h);
  const tile = await alphaPlate({ ...doc, shapes: layers });
  const tiled = [];
  for (let row = -1; row <= 1; row++) {
    for (let column = -1; column <= 1; column++) {
      for (const shape of motifs) {
        tiled.push({ ...shape, d: shape.d ? translatePath(shape.d, column * w, row * h) : shape.d });
      }
    }
  }
  const lattice = await alphaPlate({ ...doc, shapes: tiled });

  // A repeat whose motifs line up in columns reads as a lattice, however
  // correctly it wraps, so the empty vertical gutters are counted as well.
  const columnPaint = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) columnPaint[x] += tile.alpha[(y * tile.width + x) * tile.channels + 3];
  }
  const paintMean = columnPaint.reduce((sum, value) => sum + value, 0) / w;
  let gutters = 0;
  for (let x = 0; x < w; x++) if (columnPaint[x] < paintMean * 0.15) gutters++;
  gutters /= w;
  // Whole-tile artwork density, from the same column profile: scale-invariant
  // checks cannot see motifs shrunk to pinpricks, and a border band cannot tell
  // a sparse tile from a dense one with the seam drawn.
  const density = paintMean / (h * 255);

  let holeInTile = 0;
  let holeInDesign = 0;
  let counted = 0;
  let total = 0;
  let stripDrawn = 0;
  const onArtwork = (value) => value > 60;
  for (let y = 0; y < h; y++) {
    const onBorderRow = y < STRIP || y >= h - STRIP;
    for (let x = 0; x < w; x++) {
      if (!(onBorderRow || x < STRIP || x >= w - STRIP)) continue; // only the band a neighbour completes
      const a = lattice.alpha[(y * lattice.width + x) * lattice.channels + 3];
      const b = tile.alpha[(y * tile.width + x) * tile.channels + 3];
      counted++;
      total += Math.abs(a - b);
      if (onArtwork(a) && !onArtwork(b)) holeInTile++; // the design puts artwork here that the tile leaves bare
      if (onArtwork(b) && !onArtwork(a)) holeInDesign++; // the tile paints something the design has no copy of
      if (onArtwork(b)) stripDrawn++;
    }
  }
  return {
    holeInTile: holeInTile / counted,
    holeInDesign: holeInDesign / counted,
    mean: total / counted,
    stripDrawn: stripDrawn / counted,
    density,
    gutters,
  };
}

let worstHoleInTile = 0;
let worstHoleInDesign = 0;
let worstMean = 0;
let deadTotal = 0;
let unpartneredTotal = 0;
let pairedTotal = 0;
let splitTotal = 0;

for (const prompt of TILE_PROMPTS) {
  const doc = generatePromptVector({ prompt, width: SIZE, height: SIZE, seed: 7, detail: 1.2 });
  const label = prompt.split(' ').slice(0, 3).join(' ');
  pass(`${label}: routed to the pattern composer`, doc.metadata?.style === 'pattern', String(doc.metadata?.style));
  // The half-drop alternates by row, so an odd row count puts two shifted rows
  // (or two straight ones) next to each other across the stacked seam. The
  // artwork still tiles perfectly, which is exactly why it needs asserting here.
  const pitch = String(doc.metadata?.tilePitch || '').split('x').map(Number);
  pass(`${label}: the half-drop alternates evenly across the stacked seam`, pitch.length === 2 && pitch[1] % 2 === 0, `tile pitch ${doc.metadata?.tilePitch || 'not recorded'}`);

  const list = boxes(doc);
  const outside = (b) => b.x > doc.width || b.y > doc.height || b.x + b.width < 0 || b.y + b.height < 0;
  // Dead means no ink anywhere, so the stroke counts here even though the
  // engine's own wrap test reads geometry (see wrapTileEdges).
  const dead = list.filter(({ paint }) => outside(paint));
  const crosses = list.filter(({ box }) => {
    const { dx, dy } = crossings(box, doc.width, doc.height);
    return dx !== 0 || dy !== 0;
  });

  // Every motif that leaves one edge has to re-enter from the opposite edge.
  let unpartnered = 0;
  for (const { shape, box } of crosses) {
    const { dx, dy } = crossings(box, doc.width, doc.height);
    const found = doc.shapes.some((other) => {
      if (other === shape || (other.name || '') !== (shape.name || '')) return false;
      const ob = pathBounds(other.d || '');
      return Math.abs(ob.x - (box.x + dx)) < 1.5 && Math.abs(ob.y - (box.y + dy)) < 1.5;
    });
    if (!found) unpartnered++;
  }
  deadTotal += dead.length;
  unpartneredTotal += unpartnered;
  const groups = seamGroups(doc);
  const splitGroups = [...groups.values()].filter((entry) => entry.copies > 1 && entry.paints.size > 1);
  const pairedCount = [...groups.values()].filter((entry) => entry.copies > 1).length;
  pairedTotal += pairedCount;
  splitTotal += splitGroups.length;
  // How much of the perimeter carries motif content at all: a repeat where the
  // edges stay empty tiles as an obvious grid of isolated clusters.
  const reaches = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const { paint } of list) {
    if (paint.x <= 0) reaches.left++;
    if (paint.x + paint.width >= doc.width) reaches.right++;
    if (paint.y <= 0) reaches.top++;
    if (paint.y + paint.height >= doc.height) reaches.bottom++;
  }
  const edgeTouch = Object.values(reaches).filter((count) => count > 0).length;
  console.log(`  · ${label}: ${doc.shapes.length} layers, ${crosses.length} crossing an edge, ${unpartnered} without a wrap, ${dead.length} wholly outside, ${edgeTouch}/4 edges used, ${splitGroups.length}/${pairedCount} seam copies split across two paints`);

  // The colour-budget pass used to spend ramp tones shape by shape, which read a
  // motif and its seam partner as two dots and tinted only the second one.
  pass(`${label}: a motif keeps one paint across its seam copies`, splitGroups.length === 0, `${splitGroups.slice(0, 2).map((entry) => entry.name).join(', ')} two-toned`);

  // A repeat whose border stays flat tiles seamlessly but reads as a lattice of
  // isolated clusters, so edge content is asserted, not just reported.
  pass(`${label}: motifs are cut by the tile border`, crosses.length >= 4, `${crosses.length} straddling layers`);
  pass(`${label}: every edge carries content`, edgeTouch === 4, `${edgeTouch}/4 edges used`);

  const gap = await continuationGap(doc);
  // The comparison is only meaningful if the border holds artwork; an empty
  // border agrees with everything, which is how the old metric passed.
  pass(`${label}: the border strip holds artwork`, gap.stripDrawn >= 0.2, `${(gap.stripDrawn * 100).toFixed(1)}% of the strip is drawn`);
  worstHoleInTile = Math.max(worstHoleInTile, gap.holeInTile);
  worstHoleInDesign = Math.max(worstHoleInDesign, gap.holeInDesign);
  worstMean = Math.max(worstMean, gap.mean);
  pass(`${label}: the repeat is not mostly paper`, gap.density >= 0.1, `${(gap.density * 100).toFixed(1)}% of the tile carries artwork`);
  pass(`${label}: the repeat is not a lattice of columns`, gap.gutters <= 0.35, `${(gap.gutters * 100).toFixed(1)}% of the columns are empty`);
  console.log(`  · ${label}: ${(gap.holeInTile * 100).toFixed(2)}% of the strip is artwork the tile never shows, ${(gap.holeInDesign * 100).toFixed(2)}% the reverse, mean step ${gap.mean.toFixed(1)}, ${(gap.gutters * 100).toFixed(1)}% empty columns, ${(gap.density * 100).toFixed(1)}% ink`);
}

pass('no pattern layer sits wholly outside the tile', deadTotal === 0, `${deadTotal} dead layers`);
pass('every motif crossing a tile edge re-enters from the opposite side', unpartneredTotal === 0, `${unpartneredTotal} unwrapped edge crossings`);
pass('no seam-paired motif is painted in two tones', pairedTotal > 20 && splitTotal === 0, `${splitTotal} of ${pairedTotal} seam-paired motifs split`);
pass('the repeat supplies every border pixel its design promises', worstHoleInTile <= 0.002, `${(worstHoleInTile * 100).toFixed(2)}% of the strip is only in the neighbour`);
pass('the tile holds no artwork the repeat cannot place', worstHoleInDesign <= 0.002, `${(worstHoleInDesign * 100).toFixed(2)}% of the strip is only in the tile`);
pass('the tile and its repeat cover the border the same way', worstMean <= 6, `mean coverage step ${worstMean.toFixed(1)} of 255`);

console.log(`\n${failures.length ? '✗' : '✓'} seamless-tile checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
if (failures.length) console.log('Failed checks:', failures.join(' | '));
if (failures.length) process.exitCode = 1;
