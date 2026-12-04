#!/usr/bin/env node
/**
 * Palette controls.
 *
 * The Vector Generator reads colours out of the prompt and gives the person a
 * colour *count*. A seller matching a client's brand had no way to say "use
 * these three colours", and a palette they did type could leak: some scene
 * composers mix their own hard-coded sky and ground tones instead of painting
 * with the palette they were handed.
 *
 * This measures the colour decision headlessly: the parser, the authoring
 * normaliser, and two real generations of the same prompt and seed where only
 * the palette differs, so geometry staying put while the fills move is observed
 * rather than assumed.
 *
 *   node scripts/qa/palette.mjs
 */
import { build } from 'esbuild';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-palette-'));
const failures = [];
let total = 0;
const check = (name, condition, detail = '') => {
  total++;
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};

const OUTFILE = join(dir, 'engine.mjs');
await build({
  stdin: {
    contents: `
      export * from './src/engine/promptVector';
      export { parseColour, toSvg } from './src/engine/vector';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  define: { __APP_VERSION__: '"0.0.0-qa"', 'process.env.NODE_ENV': '"test"' },
  outfile: OUTFILE,
  logLevel: 'error',
});
const engine = await import(pathToFileURL(OUTFILE).href);

/* ------------------------------------------------------------- helpers */

const rgb = (hex) => {
  const body = hex.replace('#', '');
  const full = body.length === 3 ? body.split('').map((d) => d + d).join('') : body;
  return [0, 2, 4].map((i) => Number.parseInt(full.slice(i, i + 2), 16) / 255);
};
const lum = (hex) => {
  const [r, g, b] = rgb(hex);
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
};
const ratio = (a, b) => {
  const la = lum(a);
  const lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};
/** Hue in degrees, or null for a near-neutral colour that has no hue to match. */
const hue = (hex) => {
  const [r, g, b] = rgb(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 0.06) return null;
  const raw = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return (raw * 60 + 360) % 360;
};
/** Colourfulness on 0..1; a washed-out tone keeps a hue but stops being the brand colour. */
const chroma = (hex) => {
  const [r, g, b] = rgb(hex);
  return Math.max(r, g, b) - Math.min(r, g, b);
};
const hueGap = (a, b) => {
  const diff = Math.abs(a - b);
  return Math.min(diff, 360 - diff);
};

/* ------------------------------------------------------- the colour parser */

const typed = engine.parseColourList('#1D2A24, #F4EFE3 #5e8f73');
check('a typed list splits on commas and spaces', typed.colours.length === 3 && typed.rejected.length === 0, JSON.stringify(typed));
check('typed colours are lowercased', typed.colours[0] === '#1d2a24', typed.colours[0]);
check('shorthand hex expands', engine.parseColourList('#fff').colours[0] === '#ffffff');
check('rgb() form is accepted', engine.parseColourList('rgb(217, 119, 63)').colours[0] === '#d9773f', JSON.stringify(engine.parseColourList('rgb(217, 119, 63)')));
check('a colour with alpha keeps its hue and drops the alpha', engine.parseColourList('#d9773f80').colours[0] === '#d9773f');
const junk = engine.parseColourList('crimson-ish, #gg, none');
check('a value that is not a colour is refused', junk.colours.length === 0 && junk.rejected.length === 3, JSON.stringify(junk));
check('the refused values are named', junk.rejected.join(' ') === 'crimson-ish #gg none', junk.rejected.join(' '));

/* ------------------------------------------------------ the author tool */

check('no colours means no pinned palette', engine.authorPalette([]).length === 0);
check('garbage alone means no pinned palette', engine.authorPalette(['banana', '']).length === 0);

const unsorted = engine.authorPalette(['#5e8f73', '#f4efe3', '#1d2a24', '#d7c9a7', '#2f6b52']);
check('a pinned palette is always long enough for the composers', unsorted.length >= 4, String(unsorted.length));
check('the darkest colour becomes the ink', unsorted[0] === '#1d2a24', unsorted[0]);
check('the lightest becomes the paper', unsorted[1] === '#f4efe3', unsorted[1]);
check('ink and paper are separated enough to see the artwork', ratio(unsorted[0], unsorted[1]) > 4.5, String(ratio(unsorted[0], unsorted[1])));

const dupes = engine.authorPalette(['#d9773f', '#D9773F', '#d9773f']);
check('the same colour typed twice is used once', dupes.filter((c) => c === '#d9773f').length <= 1, JSON.stringify(dupes));

const allLight = engine.authorPalette(['#ffe8c2', '#fff1f2', '#f7f4ea']);
check('an all-light brand list still gets a dark ink', lum(allLight[0]) < 0.45, `${allLight[0]} l=${lum(allLight[0]).toFixed(2)}`);
check('an all-light brand list stays readable', ratio(allLight[0], allLight[1]) > 4.5, String(ratio(allLight[0], allLight[1])));
const allDark = engine.authorPalette(['#0b0f14', '#121821', '#0a0a0a']);
check('an all-dark brand list still gets a light paper', lum(allDark[1]) > 0.6, `${allDark[1]} l=${lum(allDark[1]).toFixed(2)}`);
check('an all-dark brand list stays readable', ratio(allDark[0], allDark[1]) > 4.5, String(ratio(allDark[0], allDark[1])));
const neutral = engine.authorPalette(['#333333', '#ffcc00']);
check(
  'a neutral beside a brand colour puts that colour in the accent slot',
  hue(neutral[2]) !== null && hueGap(hue(neutral[2]), hue('#ffcc00')) < 14 && chroma(neutral[2]) > 0.6,
  JSON.stringify(neutral),
);
const single = engine.authorPalette(['#e60000']);
check('one brand colour produces a readable pair', ratio(single[0], single[1]) > 4.5 && single.length >= 4, JSON.stringify(single));
check(
  'the brand colour itself is the first accent',
  hue(single[2]) !== null && hueGap(hue(single[2]), hue('#e60000')) < 12 && chroma(single[2]) > 0.6,
  JSON.stringify(single),
);

/* ----------------------------------------------------------- the presets */

const presets = engine.PALETTE_PRESETS;
check('every built-in palette is offered', presets.length === 11, String(presets.length));
check('presets carry readable names', presets.every((preset) => preset.label && preset.label[0] === preset.label[0].toUpperCase()), presets.map((p) => p.label).join('/'));
check('no preset leaks its internal key as a label', presets.every((preset) => preset.label !== preset.value || preset.label === 'Ink'), presets.filter((p) => p.label === p.value).map((p) => p.value).join(','));
check('presets are independent lists of real hex colours', presets.every((preset) => preset.colours.length === 5 && preset.colours.every((colour) => /^#[0-9a-f]{6}$/.test(colour))) && new Set(presets.map((preset) => preset.colours.join(' '))).size === presets.length);
check('every preset authors into a usable palette', presets.every((preset) => {
  const authored = engine.authorPalette(preset.colours);
  return authored.length >= 4 && ratio(authored[0], authored[1]) > 4.5 && lum(authored[0]) < lum(authored[1]);
}));

/* ------------------------------------------------------- real generations */

const PROMPTS = [
  'a savanna at dusk with acacia trees and a lion',
  'a vintage coffee roastery emblem, roasted-bean brown and cream',
  'seamless wildflower pattern for wallpaper',
];
const OCEAN = presets.find((preset) => preset.value === 'ocean').colours;
const SUNSET = presets.find((preset) => preset.value === 'sunset').colours;
const paintOf = (doc) => doc.shapes.map((shape) => (shape.fill && shape.fill.startsWith('#') ? shape.fill : shape.stroke)).filter(Boolean);

let oceanSample = null;
for (const prompt of PROMPTS) {
  const label = prompt.slice(0, 26);
  const base = { width: 1024, height: 1024, colors: 12, detail: 1.4, seed: 4242, background: true, style: 'auto' };
  const ocean = engine.generatePromptVector({ ...base, prompt, palette: OCEAN });
  oceanSample = ocean;
  const sunset = engine.generatePromptVector({ ...base, prompt, palette: SUNSET });
  const authoredOcean = engine.authorPalette(OCEAN);
  const authoredSunset = engine.authorPalette(SUNSET);

  check(`${label}: the pinned palette is what the document reports`, ocean.metadata.palette === authoredOcean.join(' '), ocean.metadata.palette);
  check(`${label}: pinning is recorded`, ocean.metadata['palette-pinned'] === '1');
  check(`${label}: the same seed keeps the same geometry`, ocean.shapes.length === sunset.shapes.length, `${ocean.shapes.length} vs ${sunset.shapes.length}`);
  check(
    `${label}: the paint actually changes`,
    new Set(paintOf(ocean)).size > 1 && JSON.stringify([...new Set(paintOf(ocean))].sort()) !== JSON.stringify([...new Set(paintOf(sunset))].sort()),
    `${new Set(paintOf(ocean)).size} colours`,
  );
  check(`${label}: the paper plate is the pinned light`, paintOf(ocean)[0] === authoredOcean[1] || paintOf(ocean).includes(authoredOcean[1]), paintOf(ocean)[0]);

  // Every shape, including the sky or plate behind it, is repainted: a pinned
  // palette the scene builders keep for themselves is not a pin.
  const accents = authoredOcean.slice(2);
  const strays = [...new Set(paintOf(ocean))].filter((colour) => {
    const value = hue(colour);
    if (value === null) return false;
    return !accents.some((accent) => hueGap(value, hue(accent)) <= 55) && colour !== authoredOcean[0] && colour !== authoredOcean[1];
  });
  check(`${label}: nothing is painted outside the pinned hue families`, strays.length === 0, strays.join(' '));
}

// A brand list whose hues are far apart is the case a colour control has to get
// right: a pin that collapsed every shape onto the nearest single accent would
// satisfy the containment check above while throwing half the client's colours
// away. The ocean/sunset presets are near-monochrome, so they cannot show this.
const SPREAD = ['#0b1f3a', '#f7f2e7', '#e63946', '#f4a261', '#2a9d8f'];
const spreadAuthored = engine.authorPalette(SPREAD);
const spreadAccents = spreadAuthored.slice(2);
for (const prompt of [PROMPTS[1], PROMPTS[2]]) {
  const doc = engine.generatePromptVector({ prompt, width: 1024, height: 1024, colors: 12, detail: 1.4, seed: 4242, background: true, style: 'auto', palette: SPREAD });
  const paints = [...new Set(paintOf(doc))];
  // The pale paper tint and the deep ink are neutral ends of the brand list, not
  // accents; counting them would let a single-accent pin look like a spread one.
  const accented = paints.filter((colour) => colour !== spreadAuthored[0] && colour !== spreadAuthored[1]);
  const families = new Set(
    accented
      .map((colour) => {
        const value = hue(colour);
        if (value === null) return null;
        const index = spreadAccents.findIndex((accent) => hueGap(value, hue(accent)) <= 30);
        return index < 0 ? null : index;
      })
      .filter((index) => index !== null),
  );
  check(`${prompt.slice(0, 22)}: keeps more than one brand hue`, families.size >= 2, `${families.size} of ${spreadAccents.length}: ${accented.join(' ')}`);
  check(`${prompt.slice(0, 22)}: keeps the brand ink and paper`, paints.includes(spreadAuthored[0]) || paints.includes(spreadAuthored[1]), paints.join(' '));
}

const auto = engine.generatePromptVector({ prompt: PROMPTS[1], width: 1024, height: 1024, colors: 12, detail: 1.4, seed: 4242, background: true });check('a run with no palette still derives one', auto.metadata.palette.split(' ').length >= 3 && auto.metadata['palette-pinned'] === undefined, auto.metadata.palette);
check('an unpinned run is reproducible', JSON.stringify(paintOf(engine.generatePromptVector({ prompt: PROMPTS[1], width: 1024, height: 1024, colors: 12, detail: 1.4, seed: 4242, background: true }))) === JSON.stringify(paintOf(auto)));

/* --------------------------------------------------------------- wiring */

const svg = engine.toSvg(oceanSample);
check(
  'the pinned palette is recorded in the exported SVG',
  svg.includes(`<dc:description>palette: ${engine.authorPalette(OCEAN).join(' ')}</dc:description>`)
    && svg.includes('<dc:description>palette-pinned: 1</dc:description>'),
  svg.match(/<dc:description>[^<]*/g)?.join(' | ') ?? 'no palette entry',
);

const [page, pipeline, docs] = await Promise.all([
  readFile(new URL('../../src/pages/tools/VectorGenerator.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../../src/engine/vectorPipeline.ts', import.meta.url), 'utf8'),
  readFile(new URL('../../docs/vector-pipeline.md', import.meta.url), 'utf8'),
]);
check('the page offers auto, the presets and a custom entry', page.includes("value: 'auto', label: 'Auto from prompt'") && page.includes('...PALETTE_PRESETS.map') && page.includes("value: 'custom'"));
check('custom colours are typed as hex and named when refused', page.includes('parseColourList(brandColours)') && page.includes('Not a colour:'));
check('the chosen palette reaches the pipeline', page.includes('palette: chosenPalette(paletteId, brandColours)'));
check('a preset id reads its colours and a custom id reads the box', page.includes("if (paletteId === 'custom') return parseColourList(brandColours).colours;") && page.includes("PALETTE_PRESETS.find((preset) => preset.value === paletteId)"));
check('a custom list with nothing usable cannot run', page.includes("typedColours.colours.length === 0"));
check('the palette survives a reload', page.includes('if (saved.paletteId') && page.includes('if (saved.brandColours)'));
check('the pipeline forwards the palette to every candidate', pipeline.includes('palette: options.palette'));
check('the dead trace-edge option is gone', !pipeline.includes('traceEdge') && !page.includes('traceEdge:'));
check('the docs no longer claim the concept raster uses it', !docs.includes('rasterizeVector(doc, traceEdge)'));

await rm(dir, { recursive: true, force: true });
console.log(`\n${failures.length ? '✗' : '✓'} palette controls ${failures.length ? `failed (${failures.length} of ${total})` : `passed (${total})`}`);
if (failures.length) process.exitCode = 1;
