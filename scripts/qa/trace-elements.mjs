#!/usr/bin/env node
/**
 * Element-detection checks for Image to Vector.
 *
 * The tool's promise is that a raster arrives as separate, editable artwork: a
 * buyer clicks the third icon and only the third icon moves. Nothing in the suite
 * proved that. `vector-fidelity.mjs` compares colours on files a human supplies,
 * and the app-driven probes only check that a trace finished, so a trace that
 * folded a third of the shapes into one details layer shipped green.
 *
 * Here the raster is generated from shapes whose count, size, colour and holes are
 * known first, traced by the wasm module with the shipped settings, put through the
 * page's own layer chain, and compared with the truth twice: once in pixels (is the
 * ink still there) and once in layers (can each element be clicked on its own). The
 * layer question is the one a colour score cannot ask — a single compound path
 * holds every dot in the file and is still the wrong answer.
 *
 * Four properties are held to, on fixtures that each break one of them:
 *
 *   · the routing gate sends flat multi-object art to the wasm tracer and a smooth
 *     gradient to the contour tracer, which is the only reason either is good;
 *   · every element the source drew ends in a layer of its own size, so a sheet of
 *     twelve 16 px marks arrives as twelve marks and not as two layers;
 *   · a mark floating inside another element's cut-out stays addressable, which is
 *     what a badge, a monogram or a letter counter looks like;
 *   · a details layer holds one element, so the anti-aliasing halo of one icon is
 *     not glued into one page-wide layer with the halo of the next.
 *
 * Compound fixtures hand the splitter a single path per colour the way the contour
 * tracer and an imported SVG do; the wasm module emits one path per mark, so those
 * fixtures are the only ones that exercise `separateShapeElements` itself.
 *
 *   node scripts/qa/trace-elements.mjs [--keep] [--fixture name]
 *
 * --keep writes the traced and separated SVGs to vector-audit/trace-elements.
 */
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { JSDOM } from 'jsdom';
import { loadVtracerGlue } from './vtracer-glue.mjs';

// The shipped SVG reader is the one in the engine, so the engine gets a real DOM
// to read through instead of a hand-rolled parser that could disagree with it.
globalThis.DOMParser = new JSDOM('<!doctype html><html><body></body></html>').window.DOMParser;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'vector-audit', 'trace-elements');
const bundle = path.join(outDir, '.trace-elements-bundle.mjs');
const argv = process.argv.slice(2);
const KEEP = argv.includes('--keep');
const ONLY = argv.includes('--fixture') ? argv[argv.indexOf('--fixture') + 1] : null;

/** The page's `clean` preset: 6 colours, detail 1.1, smoothing 0.68, curves on. */
const TRACE = { colours: 6, detail: 1.1, smoothing: 0.68, curves: true, smooth: true };
const SIZE = 1024;
const PAPER = '#ffffff';
const INKS = { ink: '#1b1d1b', red: '#e23b3b', blue: '#2f6df6', amber: '#f4b400', green: '#1f9d55' };

const failures = [];
const pass = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `: ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

const tag = (name, attrs) => `<${name} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')} />`;

const DOTS = [
  [110, 120], [300, 140], [520, 110], [760, 150], [930, 120],
  [140, 520], [430, 480], [700, 560], [900, 500], [250, 880],
  [560, 900], [830, 870],
];

/**
 * Each fixture lists the elements a buyer should be able to click. `hole` is a
 * patch of paper the element has to keep, carved out by drawing paper over it.
 */
const FIXTURES = [
  {
    name: 'sheet-16-icons',
    // The case the tool is sold for: sixteen marks, each one object. Every motif
    // sits well above the folding floor, so nothing here excuses a merge.
    elements: Array.from({ length: 16 }, (_, i) => {
      const x = 128 + (i % 4) * 256;
      const y = 128 + Math.floor(i / 4) * 256;
      return { box: { x: x - 52, y: y - 52, width: 104, height: 104 } };
    }),
    svg: () => Array.from({ length: 16 }, (_, i) => {
      const x = 128 + (i % 4) * 256;
      const y = 128 + Math.floor(i / 4) * 256;
      if (i % 3 === 0) return tag('circle', { cx: x, cy: y, r: 52, fill: INKS.ink });
      if (i % 3 === 1) return tag('rect', { x: x - 48, y: y - 48, width: 96, height: 96, rx: 12, fill: INKS.ink });
      return tag('polygon', { points: `${x},${y - 54} ${x + 50},${y + 44} ${x - 50},${y + 44}`, fill: INKS.ink });
    }).join(''),
  },
  {
    name: 'twelve-small-dots',
    // Twelve 12 px marks — 0.01% of the page each, so the area floor calls them
    // dust. A sheet of small logos is the same geometry, and losing them into one
    // details layer is exactly the "it missed elements" complaint.
    elements: DOTS.map(([x, y]) => ({ box: { x: x - 6, y: y - 6, width: 12, height: 12 } })),
    svg: () => DOTS.map(([x, y]) => tag('circle', { cx: x, cy: y, r: 6, fill: INKS.ink })).join(''),
  },
  {
    name: 'six-hairlines',
    // Four-pixel strokes: a pre-blur wider than the line wipes it out of the
    // raster before the tracer ever sees it, which is the "important parts
    // removed" complaint in its purest form.
    elements: Array.from({ length: 6 }, (_, i) => ({ box: { x: 120 + i * 150 - 2, y: 160, width: 4, height: 700 } })),
    svg: () => Array.from({ length: 6 }, (_, i) => tag('rect', { x: 120 + i * 150 - 2, y: 160, width: 4, height: 700, fill: INKS.ink })).join(''),
  },
  {
    name: 'ring-and-square',
    // One element with a genuine cut-out next to a plain one. Splitting a colour
    // layer into elements must not turn the ring's hole into a filled disc.
    elements: [
      { box: { x: 212, y: 212, width: 360, height: 360 }, hole: { x: 392, y: 392 } },
      { box: { x: 700, y: 700, width: 150, height: 150 } },
    ],
    svg: () => [
      tag('circle', { cx: 392, cy: 392, r: 180, fill: INKS.blue }),
      tag('circle', { cx: 392, cy: 392, r: 70, fill: PAPER }),
      tag('rect', { x: 700, y: 700, width: 150, height: 150, fill: INKS.blue }),
    ].join(''),
  },
  {
    name: 'three-colour-mark',
    elements: [
      { box: { x: 180, y: 380, width: 300, height: 300 }, colour: INKS.red },
      { box: { x: 540, y: 260, width: 240, height: 240 }, colour: INKS.amber },
      { box: { x: 420, y: 720, width: 260, height: 160 }, colour: INKS.green },
    ],
    svg: () => [
      tag('rect', { x: 180, y: 380, width: 300, height: 300, rx: 40, fill: INKS.red }),
      tag('circle', { cx: 660, cy: 380, r: 120, fill: INKS.amber }),
      tag('polygon', { points: '420,880 550,720 680,880', fill: INKS.green }),
    ].join(''),
  },
  {
    name: 'badge-with-details',
    // One big object carrying paper details of its own. Here folding small
    // fragments is correct, so the test is that the badge stays one layer, the
    // holes stay open, and nothing escapes into a page-wide blob.
    elements: [{ box: { x: 312, y: 312, width: 400, height: 400 } }],
    holes: [{ x: 452, y: 452 }, { x: 572, y: 452 }, { x: 512, y: 560 }],
    svg: () => [
      tag('circle', { cx: 512, cy: 512, r: 200, fill: INKS.red }),
      ...[[452, 452], [572, 452], [512, 560]].map(([x, y]) => tag('circle', { cx: x, cy: y, r: 14, fill: PAPER })),
      tag('rect', { x: 452, y: 610, width: 120, height: 16, fill: PAPER }),
    ].join(''),
  },
  {
    name: 'edge-touching-bars',
    // Art running off the canvas must come back as itself, not as part of a
    // details layer that also holds the opposite corner.
    elements: [
      { box: { x: 0, y: 460, width: 260, height: 100 } },
      { box: { x: 780, y: 120, width: 244, height: 90 } },
    ],
    svg: () => [
      tag('rect', { x: -40, y: 460, width: 300, height: 100, fill: INKS.blue }),
      tag('rect', { x: 780, y: 120, width: 300, height: 90, fill: INKS.blue }),
    ].join(''),
  },
  {
    name: 'gradient-blob',
    gate: false,
    elements: [],
    // No elements to click: a smooth ramp is the case the routing gate hands to
    // the contour tracer, because the wasm module collapses it into one wash.
    svg: () => `<defs><radialGradient id="g"><stop offset="0" stop-color="${INKS.blue}" /><stop offset="1" stop-color="${INKS.red}" /></radialGradient></defs>${tag('ellipse', { cx: 512, cy: 512, rx: 420, ry: 360, fill: 'url(#g)' })}`,
  },
];

/**
 * Compound colour layers: one path holding every mark of a colour, which is how
 * the contour tracer and an imported SVG deliver a sheet. The wasm module emits one
 * path per mark, so these are the only fixtures that exercise the element splitter.
 *
 *   node scripts/qa/trace-elements.mjs --fixture one-colour
 */
const MARKS = [
  { x: 120, y: 140, size: 110 },
  { x: 420, y: 118, size: 110 },
  { x: 762, y: 206, size: 110 },
  { x: 244, y: 616, size: 110 },
  { x: 686, y: 664, size: 110 },
];
const SMALL_MARKS = [
  { x: 120, y: 120, size: 16 }, { x: 300, y: 140, size: 16 }, { x: 520, y: 112, size: 16 },
  { x: 758, y: 148, size: 16 }, { x: 928, y: 118, size: 16 }, { x: 140, y: 516, size: 16 },
  { x: 428, y: 478, size: 16 }, { x: 700, y: 556, size: 16 }, { x: 898, y: 498, size: 16 },
  { x: 250, y: 878, size: 16 }, { x: 556, y: 898, size: 16 }, { x: 830, y: 866, size: 16 },
];
const outline = (x, y, size) => `M${x} ${y}H${x + size}V${y + size}H${x}Z`;

const marksSvg = (marks, paint) => marks.map((mark) => tag('rect', { x: mark.x, y: mark.y, width: mark.size, height: mark.size, fill: paint })).join('');
const marksPath = (marks) => marks.map((mark) => outline(mark.x, mark.y, mark.size)).join(' ');

const COMPOUND_FIXTURES = [
  {
    name: 'five-marks-in-one-colour-layer',
    svg: () => marksSvg(MARKS, INKS.ink),
    compound: () => [{ d: marksPath(MARKS), fill: INKS.ink, name: 'Colour 1', fillRule: 'evenodd' }],
    elements: MARKS.map((mark) => ({ box: { x: mark.x, y: mark.y, width: mark.size, height: mark.size } })),
  },
  {
    name: 'twelve-small-marks-in-one-colour-layer',
    svg: () => marksSvg(SMALL_MARKS, INKS.ink),
    compound: () => [{ d: marksPath(SMALL_MARKS), fill: INKS.ink, name: 'Colour 1', fillRule: 'evenodd' }],
    elements: SMALL_MARKS.map((mark) => ({ box: { x: mark.x, y: mark.y, width: mark.size, height: mark.size } })),
  },
  {
    name: 'ring-with-a-mark-in-the-hole',
    // Nesting three deep: the outer square, its cut-out, and a mark floating in the
    // cut-out. Getting this wrong turns the hole into a disc or loses the mark.
    svg: () => [
      tag('rect', { x: 300, y: 300, width: 320, height: 320, fill: INKS.blue }),
      tag('rect', { x: 440, y: 440, width: 80, height: 80, fill: PAPER }),
      tag('rect', { x: 472, y: 472, width: 16, height: 16, fill: INKS.blue }),
    ].join(''),
    compound: () => [{ d: `${outline(300, 300, 320)} ${outline(440, 440, 80)} ${outline(472, 472, 16)}`, fill: INKS.blue, name: 'Colour 1', fillRule: 'evenodd' }],
    elements: [
      { box: { x: 300, y: 300, width: 320, height: 320 } },
      // The mark floating in the cut-out has to be clickable on its own, so it may
      // not be folded into the square around it either.
      { box: { x: 472, y: 472, width: 16, height: 16 }, in: { x: 300, y: 300, width: 320, height: 320 } },
    ],
    holes: [{ x: 450, y: 512 }, { x: 512, y: 448 }],
  },
];

await mkdir(outDir, { recursive: true });
await build({
  entryPoints: [path.join(root, 'scripts/qa/trace-entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  outfile: bundle,
  logLevel: 'error',
});
const { pathBounds, rasterArtSignals, separateTraceElements, svgToVectorDoc, toSvg, traceLooksFaithful, vtracerConfig, vtracerSuits } =
  await import(pathToFileURL(bundle).href);
const glue = await loadVtracerGlue(root);

/** The raster the page hands the worker: white plate, capped edge, sub-pixel blur. */
async function rasterise(svg) {
  const doc = `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}"><rect width="${SIZE}" height="${SIZE}" fill="${PAPER}"/>${svg}</svg>`;
  const blur = Math.max(0, Math.min(3, 0.7 + TRACE.smoothing * 0.5));
  let pipeline = sharp(Buffer.from(doc)).flatten({ background: PAPER }).ensureAlpha();
  if (blur) pipeline = pipeline.blur({ sigma: blur });
  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  return { pixels: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height, png: await sharp(Buffer.from(doc)).flatten({ background: PAPER }).png().toBuffer() };
}

/** The 96 px probe `prefersVtracer` reads its signals from. */
async function probe(png) {
  const { data, info } = await sharp(png).resize({ width: 96, height: 96, fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height };
}

function inkMask(raw, channels) {
  const mask = new Uint8Array(Math.floor(raw.length / channels));
  for (let i = 0, p = 0; i < raw.length; i += channels, p += 1) {
    mask[p] = raw[i + 3] < 8 || (raw[i] > 244 && raw[i + 1] > 244 && raw[i + 2] > 244) ? 0 : 1;
  }
  return mask;
}

/** Grow a mask so anti-aliased edges and a blurred contour do not read as gaps. */
function dilate(mask, width, height, radius) {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let hit = 0;
      for (let dy = -radius; dy <= radius && !hit; dy++) {
        for (let dx = -radius; dx <= radius && !hit; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (mask[ny * width + nx]) hit = 1;
        }
      }
      out[y * width + x] = hit;
    }
  }
  return out;
}

function coverage(source, vector, width, height) {
  const softVector = dilate(vector, width, height, 2);
  const softSource = dilate(source, width, height, 2);
  let sourceInk = 0;
  let vectorInk = 0;
  let missed = 0;
  let invented = 0;
  for (let i = 0; i < source.length; i++) {
    if (source[i]) {
      sourceInk += 1;
      if (!softVector[i]) missed += 1;
    }
    if (vector[i]) {
      vectorInk += 1;
      if (!softSource[i]) invented += 1;
    }
  }
  return { sourceInk, vectorInk, missed: missed / Math.max(1, sourceInk), invented: invented / Math.max(1, vectorInk) };
}

/**
 * The engine's own path bounds. A hand-rolled bbox over the numbers in `d` reads
 * VTracer's relative curve commands as absolute positions, which made every
 * element look page-wide and every layer look merged.
 */
function boxOf(d) {
  return pathBounds(d);
}

/**
 * Is one ground-truth element its own selectable layer?
 *
 * A layer qualifies when it holds the element's centre and paints the colour the
 * source paints there. `isolated` asks that the layer not span the whole page, and
 * `ownLayer` asks that it be near the size of the element itself — a compound path
 * carrying the sheet also holds the centre, and clicking it selects everything,
 * which is the failure being looked for. `in` marks an element whose correct home
 * is a bigger element's details layer, where staying within that owner is right
 * rather than page-wide.
 */
function locate(layers, element, source, width) {
  const box = element.box;
  const scope = element.in ?? box;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const own = scope.width * scope.height;
  const wanted = inkColour(source, width, box);
  let covering = 0;
  let isolated = 0;
  let ownLayer = 0;
  for (const layer of layers) {
    const b = layer.box;
    if (cx < b.x - 2 || cy < b.y - 2 || cx > b.x + b.width + 2 || cy > b.y + b.height + 2) continue;
    // The background plate covers every centre too, and a layer of the wrong colour
    // is not the element that lives here.
    if (wanted && !near(layer.rgb, wanted)) continue;
    covering += 1;
    if (b.width * b.height <= own * 9) isolated += 1;
    if (b.width * b.height <= Math.max(1, box.width * box.height) * 4) ownLayer += 1;
  }
  return { covering, isolated: isolated > 0, ownLayer: ownLayer > 0 };
}

/**
 * The colour the source paints on an element, taken as the common ink tone inside
 * its box. Probing one pixel would read a ring's centre as paper and a badge's
 * centre as one of its own cut-outs.
 */
function inkColour(source, width, box) {
  const tally = new Map();
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const x1 = Math.min(width - 1, Math.round(box.x + box.width));
  const y1 = Math.min(width - 1, Math.round(box.y + box.height));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * width + x) * 4;
      if (source[i] > 244 && source[i + 1] > 244 && source[i + 2] > 244) continue;
      const key = [0, 1, 2].map((c) => Math.round(source[i + c] / 12) * 12).join(',');
      const hit = tally.get(key) ?? { count: 0, rgb: [source[i], source[i + 1], source[i + 2]] };
      hit.count += 1;
      tally.set(key, hit);
    }
  }
  let best = null;
  for (const hit of tally.values()) if (!best || hit.count > best.count) best = hit;
  return best ? best.rgb : null;
}

function hexToRgb(hex) {
  const clean = (hex || '').replace('#', '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  return [0, 2, 4].map((at) => parseInt(clean.slice(at, at + 2), 16));
}

/** Traced fills are cluster averages, so the match is perceptual, not literal. */
function near(a, b) {
  if (!a || !b) return false;
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2) <= 64;
}

let worstMissing = 0;
let mergedTotal = 0;
let elementsTotal = 0;
let spreadTotal = 0;

for (const fixture of [...FIXTURES, ...COMPOUND_FIXTURES]) {
  if (ONLY && !fixture.name.includes(ONLY)) continue;
  const svg = fixture.svg();
  const raster = await rasterise(svg);
  if (!fixture.compound) {
    const small = await probe(raster.png);
    const signals = rasterArtSignals(small.data, small.width, small.height);
    const routed = vtracerSuits(signals);
    const wantRouted = fixture.gate !== false;
    pass(`${fixture.name}: sent to the ${wantRouted ? 'wasm' : 'contour'} tracer`, routed === wantRouted, `flat ${(signals.flatShare * 100).toFixed(0)}%, dominant ${(signals.topShare * 100).toFixed(0)}%, palette ${signals.palette}`);
    if (!wantRouted) continue;
  }

  const traced = fixture.compound
    ? {
      width: SIZE,
      height: SIZE,
      title: 'Compound colour layers',
      shapes: [{ d: `M0 0H${SIZE}V${SIZE}H0Z`, fill: PAPER, name: 'Background' }, ...fixture.compound()],
    }
    : svgToVectorDoc(
      glue.convert_pixels(
        raster.pixels,
        raster.width,
        raster.height,
        vtracerConfig(raster.width, raster.height, {
          colors: TRACE.colours,
          detail: TRACE.detail,
          smoothing: TRACE.smoothing,
          speckle: TRACE.smooth ? 2 : 0,
          mode: TRACE.curves ? 'spline' : 'polygon',
        }),
        null,
      ),
    );
  const separated = separateTraceElements(traced, TRACE.colours);
  const layers = separated.shapes
    .filter((s) => s.fill && s.fill !== 'none' && s.fill.toLowerCase() !== PAPER)
    .map((s) => ({ ...s, box: boxOf(s.d), rgb: hexToRgb(s.fill) }));
  const details = separated.shapes.filter((s) => /details/i.test(s.name || ''));

  const rendered = await sharp(Buffer.from(toSvg({ ...separated, background: undefined })))
    .flatten({ background: PAPER })
    .resize({ width: SIZE, height: SIZE, fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const paint = coverage(
    inkMask(raster.pixels, 4),
    inkMask(rendered.data, rendered.info.channels),
    SIZE,
    SIZE,
  );
  worstMissing = Math.max(worstMissing, paint.missed);
  elementsTotal += fixture.elements.length;
  const merged = [];
  const lost = [];
  const shared = [];
  for (const element of fixture.elements) {
    const where = locate(layers, element, raster.pixels, SIZE);
    if (!where.covering) lost.push(element.box);
    else if (!where.isolated) merged.push(element.box);
    else if (!where.ownLayer) shared.push(element.box);
  }
  mergedTotal += merged.length + shared.length;
  console.log(`  · ${fixture.name}: ${separated.shapes.length} layers (${layers.length} inked, ${details.length} details), ${paint.sourceInk / (SIZE * SIZE) * 100 || 0}% of the page is source ink, ${traceLooksFaithful(paint.sourceInk / (SIZE * SIZE), paint.vectorInk / (SIZE * SIZE)) ? 'faithful' : 'unfaithful'} ink share ${((paint.vectorInk / Math.max(1, paint.sourceInk)) * 100).toFixed(0)}%, ${(paint.missed * 100).toFixed(1)}% of the ink missing, ${(paint.invented * 100).toFixed(1)}% invented, ${merged.length} merged, ${shared.length} shared, ${lost.length} absent`);

  if (KEEP) {
    await writeFile(path.join(outDir, `${fixture.name}.source.png`), raster.png);
    await writeFile(path.join(outDir, `${fixture.name}.separated.svg`), toSvg(separated));
  }

  if (fixture.elements.length) {
    pass(`${fixture.name}: every element keeps its own layer`, merged.length === 0 && lost.length === 0 && shared.length === 0, `${merged.length} merged into a page-wide layer, ${shared.length} left inside a bigger element, ${lost.length} absent of ${fixture.elements.length}`);
  }

  const holes = [...fixture.elements.filter((e) => e.hole).map((e) => e.hole), ...(fixture.holes ?? [])];
  for (const hole of holes) {
    const px = (Math.round(hole.y) * rendered.info.width + Math.round(hole.x)) * rendered.info.channels;
    const open = rendered.data[px] > 244 && rendered.data[px + 1] > 244 && rendered.data[px + 2] > 244;
    pass(`${fixture.name}: the cut-out at ${hole.x},${hole.y} stays open`, open, 'the trace filled it in');
  }

  // A details layer belongs to one element. One click on the third icon must never
  // reach a speck inside the ninth, so a details layer holding the centres of two
  // separate elements is a blob, whatever it is named.
  if (fixture.elements.length > 1) {
    const spread = details.map((layer) => {
      const box = boxOf(layer.d);
      return {
        name: layer.name,
        box,
        count: fixture.elements.filter((element) => {
          const cx = element.box.x + element.box.width / 2;
          const cy = element.box.y + element.box.height / 2;
          return cx >= box.x - 2 && cx <= box.x + box.width + 2 && cy >= box.y - 2 && cy <= box.y + box.height + 2;
        }).length,
      };
    }).filter((entry) => entry.count > 1);
    spreadTotal += spread.length;
    pass(`${fixture.name}: details layers stay with one element`, spread.length === 0, `${spread.map((l) => `${l.name} ${Math.round(l.box.width)}x${Math.round(l.box.height)}@${Math.round(l.box.x)},${Math.round(l.box.y)} holds ${l.count}`).join(' | ')}`);
  }
}

pass('no traced element is folded into a layer of another element', mergedTotal === 0, `${mergedTotal} of ${elementsTotal} elements lost their own layer`);
pass('the trace never loses a tenth of the paint', worstMissing <= 0.1, `${(worstMissing * 100).toFixed(1)}% of the source ink missing on the worst fixture`);

console.log(`\n${failures.length ? '✗' : '✓'} trace-element checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
if (failures.length) console.log('Failed checks:', failures.join(' | '));
if (failures.length) process.exitCode = 1;
