#!/usr/bin/env node
/**
 * Seamless Pattern Generator contract.
 *
 * The page offers families, motifs, repeat scales and layout variants, and every one
 * of those choices has to be real: the composer must draw the motif the chip names,
 * land on the pitch the scale names, and ship a tile that joins. The tileability
 * question is the one this tool exists to answer, so it is checked with the same
 * proof the page shows the seller (`patternProof`), and the proof is tested against
 * hand-built tiles so a check that can never fail is caught here rather than in the
 * storefront.
 */
import { build } from 'esbuild';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'vector-audit');
const bundle = path.join(outDir, '.pattern.mjs');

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

const {
  generatePromptVector,
  motifBoxes,
  patternPrompt,
  repeatMarkup,
  seamReport,
  tilePhysical,
  toEps,
  toPdf,
  toSvg,
  PATTERN_EXPORTS,
  PATTERN_FAMILIES,
  PATTERN_PITCHES,
  PATTERN_REPEATS,
  PATTERN_SCALES,
  PATTERN_TILES,
  PATTERN_VARIANTS,
  TECH_RULES,
  familyById,
  motifOptions,
} = await import(pathToFileURL(bundle).href);

/** Every option the page can put in a request, in the order it shows them. */
const COMBOS = PATTERN_FAMILIES.flatMap((family) => ['', ...family.motifs].map((motif) => ({ family: family.id, motif })));

function draw(input) {
  const doc = generatePromptVector({
    prompt: patternPrompt(input),
    width: input.width ?? 1024,
    height: input.height ?? 1024,
    seed: input.seed ?? 7,
    variant: input.variant ?? 0,
    colors: input.colors ?? 12,
    style: 'pattern',
  });
  return { doc, report: seamReport(doc) };
}

const label = ({ family, motif }) => `${family}/${motif || 'any'}`;

/* ------------------------------------------------------------ catalogue shape */
{
  const seen = new Set();
  for (const family of PATTERN_FAMILIES) {
    pass(`${family.id} offers motifs`, family.motifs.length >= 6, String(family.motifs.length));
    for (const motif of family.motifs) {
      pass(`${family.id}/${motif} is not listed twice`, !seen.has(`${family.id}|${motif}`));
      seen.add(`${family.id}|${motif}`);
    }
    pass(`${family.id} family prompt mentions the family`, /floral|botanical|geometric|animal|sky|ocean/i.test(patternPrompt({ family: family.id, motif: family.motifs[0] })));
  }
  // A pitch the tile cannot divide still tiles — the wrap copies, not the grid,
  // carry the seam, and the runner sizes below prove a fractional cell is fine.
  // What matters is that the grid stays a repeat rather than one huge motif.
  for (const rung of PATTERN_PITCHES) {
    const [columns, rows] = rung.pitch;
    pass(`${rung.id} is a repeat rather than a single motif`, columns >= 3 && rows >= 4 && columns * rows >= 20, `${columns}x${rows}`);
    pass(`${rung.id} rows are even for the half-drop`, rows % 2 === 0, String(rows));
    pass(`${rung.id} names its scale in words`, rung.words.length > 0);
  }
  pass('auto is the first scale so the design chooses by default', PATTERN_SCALES[0].id === 'auto');
  pass('the catalogue is wide enough to sell from', COMBOS.length >= 70, `${COMBOS.length} family/motif options`);
}

/* ------------------------------------------------- every chip draws its name */
{
  let crossing = 0;
  let bare = 0;
  const misses = [];
  for (const combo of COMBOS) {
    const { doc, report } = draw(combo);
    if (doc.metadata?.style !== 'pattern') misses.push(`${label(combo)} routed to ${doc.metadata?.style}`);
    if (combo.motif && doc.metadata?.motif !== combo.motif) misses.push(`${label(combo)} drew ${doc.metadata?.motif}`);
    if (!report.tileable) misses.push(`${label(combo)} not tileable (${JSON.stringify(report)})`);
    crossing += report.crossing;
    if (report.edgeTouch < 4) bare++;
  }
  pass('every motif chip draws the motif it names', misses.length === 0, misses.slice(0, 3).join(' · '));
  pass('motifs are cut by the tile border', crossing / COMBOS.length >= 4, `${(crossing / COMBOS.length).toFixed(1)} straddling layers per tile`);
  console.log(`  · ${bare}/${COMBOS.length} tiles leave at least one edge bare (a banded look, not a broken join)`);
}

/* ------------------------------------------------ the scale ladder is a real */
for (const rung of PATTERN_PITCHES) {
  const { doc, report } = draw({ family: 'floral', motif: 'lavender', scale: rung.id });
  const want = `${rung.pitch[0]}x${rung.pitch[1]}`;
  pass(`scale ${rung.id} lays the grid it names`, doc.metadata?.tilePitch === want, `pitch ${doc.metadata?.tilePitch}`);
  pass(`scale ${rung.id} still tiles`, report.tileable);
}

/* ------------------------------------- the layout ladder changes the design */
{
  const marks = new Set();
  const pitches = new Set();
  let unbroken = true;
  for (let variant = 0; variant < 4; variant++) {
    const { doc, report } = draw({ family: 'botanical', motif: 'fern', variant });
    marks.add(toSvg(doc));
    pitches.add(doc.metadata?.tilePitch);
    unbroken = unbroken && report.tileable;
  }
  pass('the four layout candidates are four designs', marks.size === 4, `${marks.size} unique`);
  pass('the layout candidate ladder moves the grid', pitches.size >= 2, [...pitches].join(', '));
  pass('every layout candidate tiles', unbroken);
}

/* ------------------------- the seam defects this tool was built to prevent */
{
  // Each row below measured an unwrapped edge before the wrap pass ran last, after
  // the line-weight normalisation had re-quantised every keyline. Delete that final
  // pass in `generatePromptVector` and these go red again.
  const REGRESSIONS = [
    ['floral', 'lavender', 314],
    ['floral', 'jasmine', 108],
    ['floral', 'dandelion', 23],
    ['creature', 'fox', 7],
    ['creature', 'owl', 4],
    ['creature', 'bird', 91],
    ['botanical', 'vine', 55],
    ['botanical', 'eucalyptus', 314],
    ['ocean', 'wave', 12],
    ['sky', 'star', 77],
    ['geometric', 'hexagon', 66],
    ['geometric', 'mandala', 8],
  ];
  const geo = [];
  const ink = [];
  for (const [family, motif, seed] of REGRESSIONS) {
    const { report } = draw({ family, motif, seed });
    if (report.unpartnered) geo.push(`${family}/${motif}@${seed} ${report.unpartnered}`);
    if (report.overhang) ink.push(`${family}/${motif}@${seed} ${report.overhang}`);
  }
  pass('no motif crosses an edge without a partner', geo.length === 0, geo.join(', '));
  pass('no keyline hangs over a seam without a partner', ink.length === 0, ink.join(', '));
}

/* ------------------------------------------------------ rectangular repeats */
for (const [width, height] of [[1024, 1280], [1280, 1024], [1024, 1820], [1600, 900]]) {
  let tileable = true;
  for (const family of ['floral', 'geometric', 'creature']) {
    tileable = tileable && draw({ family, motif: 'flower', scale: 'medium', width, height }).report.tileable;
  }
  pass(`${width}x${height} tiles as a runner`, tileable);
}

/* --------------------------------------------- the proof can actually fail */
{
  const petal = (x, y) => `M${x} ${y - 40}C${x + 26} ${y - 20} ${x + 26} ${y + 20} ${x} ${y + 40}C${x - 26} ${y + 20} ${x - 26} ${y - 20} ${x} ${y - 40}Z`;
  const tile = (shapes) => ({ width: 400, height: 400, background: '#f4efe6', shapes });

  const broken = seamReport(tile([{ d: petal(-30, 200), fill: '#c26e32', name: 'Motif' }]));
  pass('a motif with no partner is refused', !broken.tileable && broken.unpartnered === 1, JSON.stringify(broken));

  const joined = seamReport(tile([
    { d: petal(-30, 200), fill: '#c26e32', name: 'Motif' },
    { d: petal(370, 200), fill: '#c26e32', name: 'Motif' },
  ]));
  pass('the same motif one tile further along is accepted', joined.tileable && joined.paired === 1, JSON.stringify(joined));

  const mismatch = seamReport(tile([
    { d: petal(-30, 200), fill: '#c26e32', name: 'Motif' },
    { d: petal(370, 200), fill: '#4fa365', name: 'Motif' },
  ]));
  pass('a seam pair painted two different ways is refused', !mismatch.tileable && mismatch.splitPaint === 1, JSON.stringify(mismatch));

  const keyline = seamReport(tile([{ d: 'M0 200H400', stroke: '#2f2a2c', strokeWidth: 24, name: 'Rule' }]));
  pass('a rule across the whole tile needs no sideways partner', keyline.tileable, JSON.stringify(keyline));

  const overhang = seamReport(tile([{ d: petal(392, 120), fill: 'none', stroke: '#2f2a2c', strokeWidth: 30, name: 'Ring' }]));
  pass('a stroke hanging past the seam without a partner is refused', !overhang.tileable && overhang.overhang >= 1, JSON.stringify(overhang));

  const plate = seamReport(tile([{ d: 'M0 0H400V400H0Z', fill: '#f4efe6', name: 'Page' }]));
  pass('the page plate is not counted as a motif', plate.layers === 0, String(plate.layers));

  const odd = seamReport({ ...tile([]), metadata: { tilePitch: '5x7' } });
  pass('an odd row count breaks the half-drop', !odd.tileable && !odd.halfDrop, JSON.stringify(odd));

  pass('motifBoxes measures paint as well as geometry', motifBoxes(tile([{ d: petal(200, 200), stroke: '#2f2a2c', strokeWidth: 40, fill: '#c26e32' }]))[0].paint.width > motifBoxes(tile([{ d: petal(200, 200), stroke: '#2f2a2c', strokeWidth: 40, fill: '#c26e32' }]))[0].box.width);
}

/* --------------------------------------------------------- what the page shows */
{
  const { doc } = draw({ family: 'floral', motif: 'lavender', scale: 'medium' });
  const markup = repeatMarkup(toSvg(doc), doc.width, doc.height, 'tile-1');
  pass('the repeat preview references the tile once', (markup.match(/<pattern/g) ?? []).length === 1 && markup.includes('url(#tile-1)'));
  pass('the repeat preview shows three cells each way', markup.includes('width="3072"') && markup.includes('height="3072"'), markup.slice(0, 120));

  const print = tilePhysical(1024, 1024, 300);
  pass('a 1024px repeat prints at 8.7cm', Math.abs(print.cm.width - 8.68) < 0.02 && Math.abs(print.in.width - 3.41) < 0.01, `${print.cm.width.toFixed(2)}cm`);
}

/* ------------------------------------------- the controls reach the artwork */
{
  const prompt = patternPrompt({ family: 'floral', motif: 'lavender', scale: 'medium' });
  const run = (extra) => {
    const doc = generatePromptVector({ prompt, width: 1024, height: 1024, seed: 7, colors: 12, style: 'pattern', ...extra });
    return { doc, report: seamReport(doc), fills: [...new Set(doc.shapes.map((shape) => shape.fill).filter(Boolean))] };
  };
  const auto = run({});
  const colourway = run({ palette: ['#ff0000', '#00ff00', '#0000ff'] });
  const bare = run({ background: false });
  const few = run({ colors: 4 });
  const many = run({ colors: 16 });
  pass('a colourway repaints the tile', colourway.fills.some((fill) => ['#ff0000', '#00ff00', '#0000ff'].includes(fill)) && colourway.fills.join() !== auto.fills.join(), colourway.fills.slice(0, 3).join(', '));
  pass('a colourway still tiles', colourway.report.tileable);
  pass('the ground switch removes the plate', !bare.doc.background && bare.doc.shapes.length < auto.doc.shapes.length, `${bare.doc.shapes.length} vs ${auto.doc.shapes.length} layers`);
  pass('the ground switch does not break the join', bare.report.tileable);
  pass('the colour count narrows the ramp', few.fills.length < many.fills.length, `${few.fills.length} vs ${many.fills.length}`);
  pass('a narrow ramp still tiles', few.report.tileable && many.report.tileable);
}

/* ------------------------------------- the artboard ladder is a real choice */
{
  const megapixels = (edge) => (edge * edge) / 1_000_000;
  const lanes = Object.entries(TECH_RULES).filter(([, rule]) => rule.vector && (rule.vector.minMP || rule.vector.maxMP));
  for (const edge of PATTERN_TILES) {
    const { report } = draw({ family: 'geometric', motif: 'hexagon', scale: 'medium', width: edge, height: edge });
    pass(`${edge}px artboard tiles`, report.tileable, JSON.stringify(report));
  }
  pass('the ladder is wide enough to cover a phone wall to a banner', PATTERN_TILES[0] <= 1024 && PATTERN_TILES.at(-1) >= 4096, PATTERN_TILES.join(', '));
  pass('the ladder stays under the browser canvas ceiling', PATTERN_TILES.every((edge) => edge <= 16384 && megapixels(edge) <= 268));
  // The page default is a marketplace decision, not a taste decision: it has to be
  // the rung that clears every stated vector floor and stays under every ceiling.
  const fits = (edge) => lanes.every(([, rule]) => megapixels(edge) >= (rule.vector.minMP ?? 0) && megapixels(edge) <= (rule.vector.maxMP ?? Infinity));
  const rung = PATTERN_TILES.find(fits);
  pass('a rung fits every published vector lane', rung !== undefined, lanes.map(([id, rule]) => `${id} ${rule.vector.minMP ?? 0}-${rule.vector.maxMP ?? '∞'}MP`).join(' · '));
  pass('the smallest fitting rung is the one the page sells', rung !== undefined && PATTERN_TILES.filter(fits)[0] === rung, `first fit is ${rung}px`);

  const page = await readFile(path.join(root, 'src/pages/tools/SeamlessPatterns.tsx'), 'utf8');

  pass('the page defaults to that artboard', rung !== undefined && new RegExp(`tile: ${rung},`).test(page), `page must default to ${rung}px`);
  pass('the page drives its controls from the shared tables rather than its own lists', ['PATTERN_TILES', 'PATTERN_EXPORTS', 'PATTERN_REPEATS', 'PATTERN_SCALES', 'PATTERN_FAMILIES', 'familyById', 'motifOptions', 'patternPrompt'].every((name) => page.includes(name)));
  pass('the page asks the composer for the pattern lane', /style: 'pattern'/.test(page));
  pass('the page measures its own output', page.includes('seamReport(') && page.includes('tilePhysical(') && page.includes('repeatMarkup('));
  pass('the page ships a button for every format', ['SVG', 'EPS', 'AI', 'PNG', 'Sheet', 'All files'].every((name) => page.includes(`>${name}<`)));
  pass('the page keeps the layout count from the shared table', page.includes('PATTERN_VARIANTS') && PATTERN_VARIANTS >= 2);
  pass('choosing a layout keeps the other layouts on screen', page.includes('layouts.key === layoutKey') && !/setLayouts\(\[\]\)/.test(page));
  pass('the repeat sheet ladder counts cells the page can build', PATTERN_REPEATS.every((rung2) => Number.isInteger(Number(rung2.id)) && rung2.n >= 1 && rung2.n <= 4), PATTERN_REPEATS.map((r) => r.id).join(', '));
  pass('the page gates the raster ladder by the plan rather than guessing', page.includes('limits.image') && page.includes('planLimits'));
  pass('the family names the page lists are the families the composer knows', PATTERN_FAMILIES.every((family) => familyById(family.id).id === family.id && motifOptions(family.id).length === family.motifs.length + 1));
}

/* ------------------------------------------------------- what the seller gets */
{
  const { doc } = draw({ family: 'geometric', motif: 'hexagon', scale: 'fine' });
  const svg = toSvg(doc);
  const eps = toEps(doc);
  const pdf = toPdf(doc);
  pass('the SVG carries no broken numbers', !/NaN|undefined/.test(svg));
  pass('the SVG keeps the tile at its own size', svg.includes(`width="${doc.width}"`) && svg.includes(`viewBox="0 0 ${doc.width} ${doc.height}"`));
  pass('the SVG records the motif', svg.includes('<dc:description>motif: hexagon'), 'no motif metadata');
  pass('the EPS is PostScript', eps.startsWith('%!PS-Adobe') && !/NaN|undefined/.test(eps));
  pass('the AI container is a PDF', String.fromCharCode(...pdf.slice(0, 5)) === '%PDF-' && !pdf.includes(0xff));
  const drawable = doc.shapes.filter((shape) => !shape.hidden && /[A-Za-z]/.test(shape.d || ''));
  pass('every drawn layer survives the export', (svg.match(/<path/g) ?? []).length === drawable.length, `${(svg.match(/<path/g) ?? []).length} of ${drawable.length}`);

  const bytes = new TextEncoder().encode(svg).length;
  pass('a pattern tile stays a small file', bytes < 4_000_000, `${(bytes / 1024).toFixed(0)} KB of SVG`);
  console.log(`  · fine hexagon repeat: ${doc.shapes.length} layers, ${(bytes / 1024).toFixed(0)} KB SVG`);
}

console.log(`\n${failures.length ? '✗' : '✓'} pattern checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
if (failures.length) console.log('Failed checks:', failures.join(' | '));
if (failures.length) process.exitCode = 1;
