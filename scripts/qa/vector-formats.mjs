#!/usr/bin/env node
/**
 * One design, three formats.
 *
 * The merged Vector Generator exports a single document as SVG, EPS and AI, so
 * the three writers have to agree on geometry, artboard and colour. This bundles
 * the engine with esbuild and inspects the serialised files in Node: no
 * Electron, no browser, no model, no network.
 *
 *   node scripts/qa/vector-formats.mjs [--prompts 8]
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const arg = (key, fallback) => {
  const index = process.argv.indexOf('--' + key);
  return index === -1 ? fallback : Number(process.argv[index + 1]);
};

const PROMPTS = [
  'A vintage coffee roastery emblem, roasted-bean brown and cream, circular badge',
  'Minimal line-art mountain and sun, sage green on off-white, flat icon',
  'A celestial astrology badge, navy and gold, fine orbit rings and stars',
  'Flat botanical wreath of monstera leaves, terracotta and teal',
  'Isometric delivery box with motion arrows, bold primary colours',
  'Retro ribbon banner with laurel leaves, red white and navy',
  'Topographic terrain contour poster, warm desert palette',
  'Friendly fox head logo mark, orange and cream, geometric facets',
];

const failures = [];
const check = (name, condition, detail = '') => {
  if (condition) return true;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
  return false;
};

const dir = await mkdtemp(join(tmpdir(), 'sm-formats-'));
const outfile = join(dir, 'engine.mjs');

try {
  await build({
    stdin: {
      contents: `
        export { generatePromptVector } from './src/engine/promptVector';
        export { toSvg, toEps, toPdf, parsePath, hexToRgb } from './src/engine/vector';
      `,
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    outfile,
    logLevel: 'error',
  });
  const engine = await import(pathToFileURL(outfile).href);
  const { generatePromptVector, toSvg, toEps, toPdf, parsePath, hexToRgb } = engine;

  /** PostScript colours are four-decimal floats; the test rebuilds them the same way. */
  const psColor = (hex) => {
    const { r, g, b } = hexToRgb(hex);
    return `${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)}`;
  };
  /** The PDF writer emits the raw floats instead of rounding them. */
  const pdfColor = (hex) => {
    const { r, g, b } = hexToRgb(hex);
    return `${r} ${g} ${b}`;
  };

  const prompts = PROMPTS.slice(0, Math.max(1, arg('prompts', PROMPTS.length)));
  let checked = 0;

  for (const prompt of prompts) {
    const label = prompt.slice(0, 34);
    const doc = generatePromptVector({ prompt, width: 1000, height: 1000, seed: 7, detail: 1.4 });
    const svg = toSvg(doc);
    const eps = toEps(doc);
    const aiBytes = toPdf(doc);
    const ai = Buffer.from(aiBytes).toString('latin1');
    checked += 1;

    /* ------------------------------------------------ one design in every file */
    const visible = doc.shapes.filter((shape) => !shape.hidden);
    const drawable = visible.filter((shape) => parsePath(shape.d).length);
    const expectedOps = drawable.reduce((total, shape) => total + parsePath(shape.d).length, 0);
    check(`${label}: artwork was produced`, drawable.length > 3, `${drawable.length} paths`);

    const svgPaths = [...svg.matchAll(/<path[^>]*\sd="([^"]*)"/g)];
    const svgOps = svgPaths.reduce((total, match) => total + parsePath(match[1]).length, 0);
    check(`${label}: SVG carries every path`, svgPaths.length === drawable.length, `${svgPaths.length} vs ${drawable.length}`);
    check(`${label}: SVG geometry matches the document`, svgOps === expectedOps, `${svgOps} vs ${expectedOps} ops`);

    // Each EPS path is one command per line ending in m/l/c/h. The artboard clip
    // and paper fill sit on their own lines and do not end in a bare command.
    const epsOps = eps
      .split('\n')
      .filter((line) => /(?:^|\s)([mlch])$/.test(line) && !/(?:^|\s)(W|f|f\*|S)$/.test(line))
      .length;
    check(`${label}: EPS carries the same geometry`, epsOps === expectedOps, `${epsOps} vs ${expectedOps} ops`);

    // The PDF content stream wraps every shape in q/Q and paints its geometry
    // once, reusing the same path for a stroke when a shape has both. Walking it
    // shape by shape avoids double-counting and proves nothing was dropped.
    const stream = ai.slice(ai.indexOf('stream\n') + 7, ai.lastIndexOf('\nendstream'));
    let group = null;
    let aiGroups = 0;
    let aiOps = 0;
    for (const line of stream.split('\n')) {
      const text = line.trim();
      if (text === 'q') {
        group = { ops: 0, counted: false };
        aiGroups += 1;
        continue;
      }
      if (text === 'Q') {
        if (group) aiOps += group.ops;
        group = null;
        continue;
      }
      if (!group || group.counted) continue;
      if (/(?:^|\s)(f|f\*|S)$/.test(text) && !/\bre\b/.test(text)) {
        const tokens = text.split(/\s+/);
        tokens.pop();
        group.ops = tokens.filter((token) => /^[mlch]$/.test(token)).length;
        group.counted = true;
      }
    }
    aiGroups -= 1; // the page-level q/Q around the whole stream
    check(`${label}: AI paints every shape`, aiGroups === drawable.length, `${aiGroups} vs ${drawable.length} groups`);
    check(`${label}: AI carries the same geometry`, aiOps === expectedOps, `${aiOps} vs ${expectedOps} ops`);

    /* ------------------------------------------------------------- artboard */
    const [svgW, svgH] = [...svg.matchAll(/\s(width|height)="(\d+)"/g)].map((m) => Number(m[2]));
    check(`${label}: SVG artboard matches the document`, svgW === doc.width && svgH === doc.height, `${svgW}x${svgH}`);
    const epsBox = eps.match(/%%HiResBoundingBox: 0\.0000 0\.0000 ([\d.]+) ([\d.]+)/);
    check(`${label}: EPS artboard matches the document`, Boolean(epsBox) && Number(epsBox[1]) === doc.width && Number(epsBox[2]) === doc.height, epsBox?.[0] ?? 'missing');
    const mediaBox = ai.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
    check(`${label}: AI artboard matches the document`, Boolean(mediaBox) && Number(mediaBox[1]) === doc.width && Number(mediaBox[2]) === doc.height, mediaBox?.[0] ?? 'missing');

    /* ---------------------------------------------------------- colour parity
     * EPS sets colour with `rg` for fills and strokes alike. The PDF writer uses
     * `rg` for fills and the stroke-colour operator `RG`, so each is read back
     * from its own operator.
     */
    const opaque = (shape) => (shape.opacity ?? 1) >= 1;
    const opaqueFills = new Set(drawable.filter((s) => s.fill && s.fill !== 'none' && opaque(s)).map((s) => s.fill));
    const opaqueStrokes = new Set(drawable.filter((s) => s.stroke && opaque(s)).map((s) => s.stroke));
    const epsColors = new Set([...eps.matchAll(/^([\d.]+ [\d.]+ [\d.]+) rg$/gm)].map((m) => m[1]));
    const pdfFills = new Set([...stream.matchAll(/([\d.]+ [\d.]+ [\d.]+) rg/g)].map((m) => m[1]));
    const pdfStrokes = new Set([...stream.matchAll(/([\d.]+ [\d.]+ [\d.]+) RG/g)].map((m) => m[1]));
    for (const hex of opaqueFills) {
      check(`${label}: ${hex} survives the EPS export`, epsColors.has(psColor(hex)), psColor(hex));
      check(`${label}: ${hex} survives the AI export`, pdfFills.has(pdfColor(hex)), pdfColor(hex));
    }
    for (const hex of opaqueStrokes) {
      check(`${label}: ${hex} stroke survives the EPS export`, epsColors.has(psColor(hex)), psColor(hex));
      check(`${label}: ${hex} stroke survives the AI export`, pdfStrokes.has(pdfColor(hex)), pdfColor(hex));
    }
    check(
      `${label}: artwork uses more than one colour`,
      new Set([...opaqueFills, ...opaqueStrokes]).size >= 2,
      `${new Set([...opaqueFills, ...opaqueStrokes]).size} colours`,
    );

    /* ------------------------------------------------- container integrity */
    check(`${label}: SVG is a declared XML document`, svg.startsWith('<?xml') && svg.includes('<svg') && svg.trimEnd().endsWith('</svg>'));
    check(`${label}: EPS declares a DSC prolog`, eps.startsWith('%!PS-Adobe-3.0 EPSF-3.0') && eps.includes('%%EndProlog') && eps.trimEnd().endsWith('%%EOF'));
    check(`${label}: AI is a real PDF container`, ai.startsWith('%PDF-1.') && ai.includes('/Type /Page') && ai.includes('startxref') && ai.trimEnd().endsWith('%%EOF'));
    // The whole point of the "do not rename it" rule: an .ai must not be SVG text.
    check(`${label}: AI is not a renamed SVG`, !ai.includes('<svg') && !ai.includes('xmlns') && !ai.includes('%!PS-Adobe'));

    for (const [name, text] of [['SVG', svg], ['EPS', eps], ['AI', ai]]) {
      check(`${label}: ${name} has no broken coordinates`, !/NaN|Infinity/.test(text), (text.match(/NaN|Infinity/) || [''])[0]);
    }

    /* ------------------------------------------ no sneaky raster fallbacks */
    check(`${label}: SVG embeds no bitmap`, !/<image/.test(svg));
    check(`${label}: EPS draws paths not pixels`, !/currentfile|readstring|readhexstring|colorimage|%%BeginPreview/.test(eps));
    check(`${label}: AI draws paths not pixels`, !/\/Subtype\s*\/Image|\/DCTDecode|\/JPXDecode|\/ImageMask/.test(ai));
    check(`${label}: AI declares path operators only`, /\/ProcSet \[\/PDF \/Path\]/.test(ai));
    console.log(`  ✓ ${label}… · ${drawable.length} paths · ${new Set([...opaqueFills, ...opaqueStrokes]).size} colours`);
  }

  /* ------------------------------------------------- determinism per design */
  const first = generatePromptVector({ prompt: PROMPTS[0], width: 1000, height: 1000, seed: 7, detail: 1.4 });
  const again = generatePromptVector({ prompt: PROMPTS[0], width: 1000, height: 1000, seed: 7, detail: 1.4 });
  check('a repeated seed rebuilds the same artwork', toSvg(first) === toSvg(again));
  check('one document exports identical EPS twice', toEps(first) === toEps(again));

  console.log(`\n${failures.length ? '✗' : '✓'} vector format checks ${failures.length ? `failed (${failures.length})` : 'passed'} · ${checked} designs × 3 formats`);
  if (failures.length) process.exitCode = 1;
} catch (error) {
  console.error('✗ vector format checks crashed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
