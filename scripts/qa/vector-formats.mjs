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
        export { toSvg, toEps, toPdf, parsePath, hexToRgb, parseColour } from './src/engine/vector';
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
  const { generatePromptVector, toSvg, toEps, toPdf, parsePath, hexToRgb, parseColour } = engine;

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
     * PostScript keeps fill and stroke colour separate: `rg` selects the fill
     * colour, `RG` the stroke colour, and `S` paints with the latter. The PDF
     * writer has always used both. The EPS writer used to paint strokes with
     * `rg`, which a strict interpreter renders in the default stroke colour —
     * every keyline exported black whatever the SVG showed — so each format is
     * now read back from its own operator and the split itself is asserted.
     */
    const opaque = (shape) => (shape.opacity ?? 1) >= 1;
    const opaqueFills = new Set(drawable.filter((s) => s.fill && s.fill !== 'none' && opaque(s)).map((s) => s.fill));
    const opaqueStrokes = new Set(drawable.filter((s) => s.stroke && opaque(s)).map((s) => s.stroke));
    const epsFills = new Set([...eps.matchAll(/^([\d.]+ [\d.]+ [\d.]+) rg$/gm)].map((m) => m[1]));
    const epsStrokes = new Set([...eps.matchAll(/^([\d.]+ [\d.]+ [\d.]+) RG$/gm)].map((m) => m[1]));
    const epsColors = new Set([...epsFills, ...epsStrokes]);
    const pdfFills = new Set([...stream.matchAll(/([\d.]+ [\d.]+ [\d.]+) sc/g)].map((m) => m[1]));
    const pdfStrokes = new Set([...stream.matchAll(/([\d.]+ [\d.]+ [\d.]+) SC/g)].map((m) => m[1]));
    for (const hex of opaqueFills) {
      check(`${label}: ${hex} survives the EPS export`, epsColors.has(psColor(hex)), psColor(hex));
      check(`${label}: ${hex} survives the AI export`, pdfFills.has(pdfColor(hex)), pdfColor(hex));
    }
    for (const hex of opaqueStrokes) {
      check(`${label}: ${hex} stroke survives the EPS export`, epsStrokes.has(psColor(hex)), psColor(hex));
      check(`${label}: ${hex} stroke survives the AI export`, pdfStrokes.has(pdfColor(hex)), pdfColor(hex));
    }
    if (opaqueStrokes.size) {
      check(
        `${label}: EPS strokes are painted through the stroke-colour operator`,
        ![...eps.matchAll(/^([\d.]+ [\d.]+ [\d.]+) rg\n[\d.]+ w\n/gm)].length,
        'no `rg` directly above a `w`',
      );
    }
    check(
      `${label}: artwork uses more than one colour`,
      new Set([...opaqueFills, ...opaqueStrokes]).size >= 2,
      `${new Set([...opaqueFills, ...opaqueStrokes]).size} colours`,
    );
    // A colour the parser rejects silently disappears from the export, so the
    // generator itself must never produce one. "none" is the document's own word
    // for no paint and is legitimately unpaintable.
    const declared = new Set([...drawable.map((s) => s.fill), ...drawable.map((s) => s.stroke), doc.background].filter(Boolean));
    const dropped = [...declared].filter((value) => value !== 'none' && !parseColour(value));
    check(`${label}: every colour in the document survives export`, dropped.length === 0, dropped.join(', '));

    /* ------------------------------------------------- container integrity */
    check(`${label}: SVG is a declared XML document`, svg.startsWith('<?xml') && svg.includes('<svg') && svg.trimEnd().endsWith('</svg>'));
    check(`${label}: EPS declares a DSC prolog`, eps.startsWith('%!PS-Adobe-3.0 EPSF-3.0') && eps.includes('%%EndProlog') && eps.trimEnd().endsWith('%%EOF'));
    check(`${label}: AI is a real PDF container`, ai.startsWith('%PDF-1.') && ai.includes('/Type /Page') && ai.includes('startxref') && ai.trimEnd().endsWith('%%EOF'));
    // The whole point of the "do not rename it" rule: an .ai must not be SVG text.
    check(`${label}: AI is not a renamed SVG`, !ai.includes('<svg') && !ai.includes('xmlns') && !ai.includes('%!PS-Adobe'));

    /* ------------------------------------------------------ colour space */
    // A number on its own is not a colour. PDF can bind its RGB values to the
    // sRGB primaries inside the file; PostScript and SVG have no compact way to
    // say the same thing, so the declaration rides in the DSC header and the
    // document description instead.
    check(
      `${label}: AI states the sRGB primaries`,
      ai.includes('/CalRGB') && ai.includes('/WhitePoint [0.9505 1.0000 1.0890]') && ai.includes('/Matrix [0.4124 0.2126 0.0193 0.3576 0.7152 0.1192 0.1805 0.0722 0.9505]'),
      'CalRGB with the D65 white point and sRGB matrix',
    );
    check(
      `${label}: AI paints in that space, not raw DeviceRGB`,
      /^q\n\/CS cs/.test(stream) && !/(^|\s)(rg|RG)(\s|$)/.test(stream),
      'only cs with sc/SC',
    );
    check(`${label}: EPS names its colour space`, /^%%For: \(Colour space: sRGB/m.test(eps), 'DSC header');
    check(`${label}: SVG names its colour space`, /<desc>[^<]*sRGB/.test(svg), 'document description');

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

  /* ------------------------------------------------------- colour integrity
   * Generated artwork uses canonical hex, but an imported SVG brings colour names
   * and functional notation, and the Studio's text fields bring whatever someone
   * types. One parser now decides what a colour is, so the three writers agree and
   * a non-colour cannot inject markup into an SVG or operators into PostScript.
   */
  const paintDoc = (fill, extra = {}) => ({
    width: 100,
    height: 100,
    background: '#ffffff',
    shapes: [{ d: 'M10 10H90V90H10Z', fill, stroke: 'none', strokeWidth: 2, ...extra }],
  });
  const aiStream = (doc) => {
    const text = Buffer.from(toPdf(doc)).toString('latin1');
    return text.slice(text.indexOf('stream\n') + 7, text.lastIndexOf('\nendstream'));
  };

  for (const [value, hex] of [
    ['#f80', '#ff8800'],
    ['rgb(255, 136, 0)', '#ff8800'],
    ['hsl(32, 100%, 50%)', '#ff8800'],
    ['NAVY', '#000080'],
    ['#FF8800FF', '#ff8800'],
  ]) {
    const label2 = `colour "${value}"`;
    const parsed = parseColour(value);
    check(`${label2} parses to ${hex}`, parsed?.hex === hex, parsed ? parsed.hex : 'rejected');
    if (!parsed) continue;
    const svg = toSvg(paintDoc(value));
    check(`${label2} is canonical in the SVG`, svg.includes(`fill="${hex}"`), svg.match(/fill="[^"]*"/)?.[0] ?? 'no fill');
    check(`${label2} is the same colour in the EPS`, toEps(paintDoc(value)).includes(`${psColor(hex)} rg`), psColor(hex));
    check(`${label2} is the same colour in the AI`, aiStream(paintDoc(value)).includes(`${pdfColor(hex)} sc`), pdfColor(hex));
  }

  for (const value of ['#ff8800" onload="alert(1)', 'red; <image href="/e.svg"/>', 'url(#grad) /EndFlate', '0 0 0 rg (pwn) show', '#ggzzzz', 'rgba(NaN,0,0)', 'not-a-colour']) {
    const label2 = `value ${JSON.stringify(value)}`;
    check(`${label2} is rejected as a colour`, parseColour(value) === null, parseColour(value)?.hex);
    const svg = toSvg(paintDoc(value));
    const eps = toEps(paintDoc(value));
    const ai = aiStream(paintDoc(value));
    check(`${label2} cannot reach the SVG`, svg.includes('fill="none"') && !/onload|<image/.test(svg));
    check(`${label2} cannot reach the EPS`, !eps.slice(eps.indexOf('%%EndProlog')).includes('pwn') && !eps.includes('<image'));
    check(`${label2} cannot reach the AI`, !ai.includes('pwn') && !ai.includes('/EndFlate'));
  }

  // EPS and PDF have no portable per-colour alpha, so a translucent paint has to
  // behave like Illustrator's own export: blended onto the paper, never ignored.
  const halfTone = parseColour('#ff880080');
  check('an 8-digit colour keeps its hue and reports its alpha', halfTone?.hex === '#ff8800' && Math.abs(halfTone.alpha - 128 / 255) < 1e-6, JSON.stringify(halfTone));
  const fadeSvg = toSvg(paintDoc('#ff880080'));
  check('the SVG keeps transparency as a real alpha', fadeSvg.includes('fill="#ff8800"') && fadeSvg.includes('fill-opacity="0.502"'));
  const fadeEps = toEps(paintDoc('#ff880080'));
  check('the EPS flattens the tint instead of painting it solid', !fadeEps.includes(`${psColor('#ff8800')} rg`), psColor('#ff8800'));
  const fadeAi = aiStream(paintDoc('#ff880080'));
  check('the AI keeps transparency in a graphics state', fadeAi.includes('/GS1 gs') && /\/GS1 << \/Type \/ExtGState \/ca 0\.502 \/CA 0\.502 >>/.test(Buffer.from(toPdf(paintDoc('#ff880080'))).toString('latin1')));
  const wash = toEps({ ...paintDoc('#222222'), background: '#ff880080' });
  check('a translucent artboard is flattened the same way shapes are', !wash.includes(`${psColor('#ff8800')} rg`));

  // The Studio writes "none" for no paint. A truthiness test used to read that as
  // a colour and keyline every fill-only shape in black.
  const fillOnly = paintDoc('#222222');
  check('a "none" stroke paints no outline in the SVG', !toSvg(fillOnly).includes('stroke="#'));
  check('a "none" stroke paints no outline in the EPS', !/\nS\n/.test(toEps(fillOnly)));
  check('a "none" stroke paints no outline in the AI', !/(?:^|\n)S(?:\n|$)/.test(aiStream(fillOnly)) && !aiStream(fillOnly).includes(' RG '));

  // The colour fields are not the only free text in a document. Path data is
  // written into an XML attribute, and EPS/PDF have their own quoting rules.
  const smuggled = paintDoc('#ff8800', { d: 'M10 10H90V90H10Z" onload="alert(1)' });
  const smuggledSvg = toSvg(smuggled);
  check('path text cannot break out of its SVG attribute', !smuggledSvg.includes('onload="') && smuggledSvg.includes('&quot; onload=&quot;alert'));
  check('path text cannot inject PostScript', !toEps(smuggled).includes('alert') && !aiStream(smuggled).includes('alert'));

  // All three writers have to agree on what is drawable, or an empty layer shows
  // up as a stray path in one format and not the others.
  const hollow = paintDoc('#ff8800', { d: 'garbage' });
  check(
    'a shape with no geometry is dropped from every format',
    !toSvg(hollow).includes('<path') && !toEps(hollow).includes(psColor('#ff8800')) && !aiStream(hollow).includes(pdfColor('#ff8800')),
  );
  console.log('  ✓ colour contract · 5 spellings agree · 7 non-colours rejected · alpha flattened for EPS');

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
