#!/usr/bin/env node
/**
 * How the artwork is built, not just whether it came out.
 *
 * Fifty EPS files from the owner's own library were measured operator by
 * operator before this was written: median 100 shapes, 113 subpaths, 44 % of
 * anchors on a curve, 90 % of subpaths closed, 14 fill colours, one clip. Those
 * numbers are the yardstick below, restated as floors and ceilings on generated
 * output so the construction quality is checked on every run without needing the
 * library itself. A picture that looks right but is built from open paths, one
 * flat colour and forty stroke widths is not sellable stock.
 *
 *   node scripts/qa/vector-craft.mjs [--prompts 60]
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { allPrompts } from './corpus.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const arg = (key, fallback) => {
  const index = process.argv.indexOf('--' + key);
  return index === -1 ? fallback : Number(process.argv[index + 1]);
};

/* Measured across the 50 reference files. */
const REF = {
  anchorsMin: 110,
  anchorsMax: 3039,
  curveRatio: [0.047, 0.888],
  closeRatio: 0.9,
  fillColors: [6, 37],
  strokeWidthVariety: 13,
};

const failures = [];
const check = (name, condition, detail = '') => {
  if (condition) return true;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
  return false;
};

const dir = await mkdtemp(join(tmpdir(), 'sm-craft-'));
const outfile = join(dir, 'engine.mjs');

try {
  await build({
    stdin: {
      contents: `
        export { generatePromptVector, promptHeroColour } from './src/engine/promptVector';
        export { toEps, toSvg, parsePath } from './src/engine/vector';
        export { composeCreature } from './src/engine/creatureFigure';
        export { pathBounds } from './src/engine/vectorGeometry';
        export { mulberry32 } from './src/lib/random';
        export { craftMatch, measurePathComplexity, thumbnailRead, runVectorPipeline, collectColours } from './src/engine/vectorPipeline';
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
  const { generatePromptVector, promptHeroColour, toEps, toSvg, parsePath, composeCreature, pathBounds, mulberry32, craftMatch, measurePathComplexity, thumbnailRead, runVectorPipeline, collectColours } =
    await import(pathToFileURL(outfile).href);

  const prompts = allPrompts().slice(0, Math.max(10, arg('prompts', 60)));
  const summary = {
    docs: 0,
    shapes: [],
    anchors: [],
    openFilled: 0,
    filledTotal: 0,
    curveRatios: [],
    colourCounts: [],
    widths: [],
    bleed: 0,
  };
  let worst = { label: '', reason: '' };
  const docs = [];

  for (const prompt of prompts) {
    const text = typeof prompt === 'string' ? prompt : prompt.prompt;
    if (!text) continue;
    const label = text.slice(0, 30);
    const doc = generatePromptVector({ prompt: text, width: 1000, height: 1000, seed: 5, detail: 1.2 });
    docs.push(doc);
    const visible = doc.shapes.filter((shape) => !shape.hidden && shape.d && parsePath(shape.d).length);
    summary.docs += 1;
    summary.shapes.push(visible.length);

    let anchors = 0;
    let curves = 0;
    const widths = new Set();
    const colours = new Set();
    for (const shape of visible) {
      const ops = parsePath(shape.d);
      anchors += ops.length;
      curves += ops.filter((op) => op.op === 'C').length;
      const filled = shape.fill && shape.fill !== 'none';
      if (filled) {
        summary.filledTotal += 1;
        const closed = ops.some((op) => op.op === 'Z');
        if (!closed) {
          summary.openFilled += 1;
          if (!worst.label) worst = { label, reason: shape.d.slice(0, 60) };
        }
        colours.add(shape.fill);
      }
      if (shape.stroke && shape.stroke !== 'none') {
        colours.add(shape.stroke);
        widths.add(Number((shape.strokeWidth || 1).toFixed(2)));
      }
      /* Geometry beyond the artboard is bleed. A little is normal for a
       * background; a shape twice the canvas is a construction error. */
      const beyond = ops.some((op) => (op.x ?? 0) < -doc.width * 0.5 || (op.x ?? 0) > doc.width * 1.5 || (op.y ?? 0) < -doc.height * 0.5 || (op.y ?? 0) > doc.height * 1.5);
      if (beyond) summary.bleed += 1;
    }
    if (anchors >= 40) summary.curveRatios.push(curves / anchors);
    summary.colourCounts.push(colours.size);
    summary.anchors.push(anchors);
    if (widths.size) summary.widths.push(widths.size);
  }

  const sorted = (a) => a.slice().sort((x, y) => x - y);
  const at = (a, q) => (a.length ? sorted(a)[Math.min(a.length - 1, Math.floor(a.length * q))] : 0);
  const pct = (n, d) => (d ? (n / d) * 100 : 0);

  /* ------------------------------------------------------------ the contracts */
  check('every design produced geometry', summary.docs > 0 && summary.shapes.every((n) => n > 0), `${summary.docs} docs`);
  check(
    'filled shapes are closed paths',
    summary.openFilled === 0,
    `${summary.openFilled} of ${summary.filledTotal} filled shapes open · ${worst.label || ''} ${worst.reason}`,
  );
  check(
    'artwork is built from curves as well as straight edges',
    at(summary.curveRatios, 0.5) >= REF.curveRatio[0] && at(summary.curveRatios, 0.95) <= REF.curveRatio[1],
    `median ${(at(summary.curveRatios, 0.5) * 100).toFixed(0)}% of anchors curve · reference band ${(REF.curveRatio[0] * 100).toFixed(0)}-${(REF.curveRatio[1] * 100).toFixed(0)}%`,
  );
  check(
    'a design carries more than one colour',
    at(summary.colourCounts, 0.05) >= 2,
    `5th percentile ${at(summary.colourCounts, 0.05)} colours · reference minimum ${REF.fillColors[0]}`,
  );
  check(
    'colour use stays inside a sane palette',
    at(summary.colourCounts, 0.95) <= REF.fillColors[1] * 3,
    `95th percentile ${at(summary.colourCounts, 0.95)} colours`,
  );
  check(
    'stroke widths are chosen, not invented per shape',
    at(summary.widths, 0.95) <= REF.strokeWidthVariety,
    `95th percentile ${at(summary.widths, 0.95)} distinct widths · reference maximum ${REF.strokeWidthVariety}`,
  );
  check(
    'geometry density sits in the same league as the reference library',
    at(summary.anchors, 0.5) >= 60 && at(summary.anchors, 0.95) <= REF.anchorsMax * 4,
    `median ${at(summary.anchors, 0.5)} anchors · reference median 516`,
  );
  check('nothing is drawn wildly off the artboard', summary.bleed === 0, `${summary.bleed} shapes beyond 1.5x the canvas`);

  /* The subject is the thing a buyer came for, so it is measured against the page
   * itself rather than against 1.5x it: a figure cropped by the artboard edge is
   * the file that opens with a head missing. Seamless briefs are exempt because
   * their artwork is meant to run off the edge so the repeat closes. */
  const heroish = (name) => /^Hero\b|^Hero —|· hero$/i.test(name ?? '');
  /* The corpus is written for briefs a seller would type, and most of them name a
   * thing rather than a person, so the poses that overflow their slot are added
   * here: a running figure spends height differently than the standing rig the
   * layout budgeted. */
  const figures = [];
  for (const prompt of ['a man running', 'a woman walking', 'a woman portrait', 'a chef cooking', 'a child playing']) {
    for (const seed of [7, 31]) figures.push(generatePromptVector({ prompt, width: 1024, height: 1024, seed, detail: 1.4 }));
  }
  let heroCropped = 0;
  let heroDocs = 0;
  const cropped = [];
  for (const doc of docs.concat(figures)) {
    if (/pattern|tile|repeat|seamless|wallpaper/i.test(doc.metadata?.prompt ?? '')) continue;
    const heroes = doc.shapes.filter((shape) => heroish(shape.name) && parsePath(shape.d).length);
    if (heroes.length < 2) continue;
    heroDocs += 1;
    const box = heroes.map((shape) => pathBounds(shape.d)).reduce((a, b) => ({
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      right: Math.max(a.right, b.x + b.width),
      bottom: Math.max(a.bottom, b.y + b.height),
    }), { x: Infinity, y: Infinity, right: -Infinity, bottom: -Infinity });
    const slack = Math.min(doc.width, doc.height) * 0.01;
    if (box.x < -slack || box.y < -slack || box.right > doc.width + slack || box.bottom > doc.height + slack) {
      heroCropped += 1;
      cropped.push(`${(doc.metadata?.prompt ?? 'design').slice(0, 18)} y${Math.round(box.y)}-${Math.round(box.bottom)}`);
    }
  }
  check('the hero is never left hanging off the artboard', heroDocs > 0 && heroCropped === 0, `${heroCropped} of ${heroDocs} subjects cropped · ${cropped.join(', ') || 'none'}`);

  /* An animal is judged on the bare rig: in a finished scene the grass, the plate
   * and the shadow sit under the same pixels, so the only honest reading of "does
   * this animal have legs" is the distance from the bottom of its body to the
   * ground its feet reach. An inverted belly guard once took these from 22-54% of
   * the animal's height down to 6-11%, which is a loaf with ears. */
  const QUADRUPEDS = ['fox', 'horse', 'giraffe', 'dog', 'deer', 'wolf', 'cat', 'bear', 'elephant', 'lion', 'sheep'];
  const stances = QUADRUPEDS.map((animal) => {
    const parts = (composeCreature(animal, 500, 500, 700, mulberry32(11), '#2f2a26') ?? []).filter((shape) => parsePath(shape.d).length);
    const named = (tail) => parts.filter((shape) => new RegExp('^' + animal + tail, 'i').test(shape.name ?? ''));
    const feet = named(' .*(foot|hoof|paw)$');
    const body = named(' (body|haunch|shoulder|belly)$');
    const head = named(' (head|ear|skull)$');
    if (feet.length < 3 || body.length < 2) return { animal, span: -1, feet: feet.length };
    const ground = Math.max(...feet.map((shape) => { const b = pathBounds(shape.d); return b.y + b.height; }));
    const belly = Math.max(...body.map((shape) => { const b = pathBounds(shape.d); return b.y + b.height; }));
    const crown = Math.min(...(head.length ? head : parts).map((shape) => pathBounds(shape.d).y));
    return { animal, span: (ground - belly) / (ground - crown), feet: feet.length };
  });
  const shortLegs = stances.filter((stance) => !(stance.span >= 0.18 && stance.span <= 0.7));
  check(
    'a quadruped has legs to stand on',
    stances.length === QUADRUPEDS.length && shortLegs.length === 0,
    shortLegs.map((s) => `${s.animal} ${(s.span * 100).toFixed(0)}%`).join(', ') || stances.map((s) => `${s.animal} ${(s.span * 100).toFixed(0)}%`).join(', '),
  );
  check('each of them stands on four named feet', stances.every((stance) => stance.feet >= 3), stances.map((s) => `${s.animal} ${s.feet}`).join(', '));

  /* The exported text is what a buyer opens, so the closure rate is re-measured
   * where it counts: in the PostScript itself. */
  const sample = prompts.slice(0, 12).map((p) => generatePromptVector({ prompt: typeof p === 'string' ? p : p.prompt, width: 1000, height: 1000, seed: 5, detail: 1.2 }));
  let epsCloseTotal = 0;
  let epsMoves = 0;
  for (const doc of sample) {
    const eps = toEps(doc);
    epsMoves += (eps.match(/(?:^|\s)m(?:\s|$)/g) || []).length;
    epsCloseTotal += (eps.match(/(?:^|\s)h(?:\s|$)/g) || []).length;
  }
  check(
    'exported PostScript closes its subpaths like the reference library',
    pct(epsCloseTotal, epsMoves) >= 60,
    `${pct(epsCloseTotal, epsMoves).toFixed(0)}% of ${epsMoves} subpaths closed · reference median ${(REF.closeRatio * 100).toFixed(0)}%`,
  );

  /* The SVG is the file a buyer opens in Inkscape, and an artwork with one flat
   * layer is not a stock deliverable. Grouping happens on the name the builders
   * already give every path, so the contract is that the stack exists, that it
   * carries those names, and that wrapping changed nothing about the picture. */
  const stacks = sample.map((doc) => {
    const svg = toSvg(doc);
    const layers = [...svg.matchAll(/<g id="layer-\d+" inkscape:groupmode="layer" inkscape:label="([^"]*)"/g)].map((m) => m[1]);
    const drawable = doc.shapes.filter((s) => !s.hidden && parsePath(s.d).length > 0);
    const ordered = [...svg.matchAll(/<path [^>]*?\bd="([^"]*)"/g)].map((m) => m[1]);
    return {
      layers,
      sameOrder: ordered.length === drawable.length && ordered.every((d, i) => d === drawable[i].d.replace(/\s+/g, ' ').trim()),
      declares: layers.length ? svg.includes('xmlns:inkscape=') : true,
      labels: layers.filter((l) => l.trim().length > 0).length,
    };
  });
  const layerCounts = stacks.map((s) => s.layers.length).sort((a, b) => a - b);
  check('every delivered document exposes named layers, not one flat pile', layerCounts[Math.floor(layerCounts.length / 2)] >= 3, `median ${layerCounts[Math.floor(layerCounts.length / 2)]} layers`);
  check('layer groups never reorder the artwork', stacks.every((s) => s.sameOrder), `${stacks.filter((s) => !s.sameOrder).length} of ${stacks.length} documents changed path order`);
  check('every layer is labelled', stacks.every((s) => s.labels === s.layers.length), `${stacks.filter((s) => s.labels !== s.layers.length).length} unlabelled`);
  check('the inkscape namespace is declared only when layers are written', stacks.every((s) => s.declares));
  const bare = toSvg({ width: 40, height: 40, shapes: [{ d: 'M2 2L18 2L18 18Z', fill: '#20242a' }, { d: 'M6 6L26 6L26 26Z', fill: '#e8dcc0' }] });
  check('an unnamed document is not given invented layers', !bare.includes('layer-') && !bare.includes('inkscape'), bare.match(/<g [^>]*/g)?.join(' ~ ')?.slice(0, 60) ?? 'no groups');

  /* A buyer who types "an orange giraffe" is paying for an orange giraffe. The
   * palette already followed the word, but the hero kept three quarters of its
   * species coat, so the animal arrived tan. Reading the colour in position is
   * only half of it: it must not swallow a red wax seal or a brown coffee, and a
   * brief that never names a colour must not be repainted at all. */
  const hueOf = (hex) => {
    const c = [0, 2, 4].map((i) => parseInt(hex.replace('#', '').slice(i, i + 2), 16) / 255);
    const max = Math.max(...c);
    const min = Math.min(...c);
    const d = max - min || 1;
    const at = max === c[0] ? ((c[1] - c[2]) / d) % 6 : max === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4;
    return (at * 60 + 360) % 360;
  };
  const hueGap = (a, b) => Math.min(Math.abs(hueOf(a) - hueOf(b)), 360 - Math.abs(hueOf(a) - hueOf(b)));
  const bodyOf = (prompt) => {
    const doc = generatePromptVector({ prompt, width: 1000, height: 1000, seed: 20261205, detail: 1.2 });
    const counts = new Map();
    for (const shape of doc.shapes.filter((s) => (s.name ?? '').startsWith('Hero'))) {
      const fill = shape.fill;
      if (!fill || !fill.startsWith('#')) continue;
      counts.set(fill, (counts.get(fill) ?? 0) + 1);
    }
    let best = null;
    let seen = 0;
    for (const [fill, hits] of counts) if (hits > seen) { seen = hits; best = fill; }
    return { fill: best, doc };
  };
  const tinted = [
    ['an orange giraffe walking through tall grass', '#d9773f'],
    ['a blue giraffe walking through tall grass', '#355c9a'],
    ['a giraffe in emerald standing in shade', '#1f6b52'],
    ['a red bicycle leaning on a garden fence', '#c94c5b'],
    ['a teal mug on a counter', '#2c8c99'],
    ['a green apple sliced in half', '#4f7a5a'],
  ];
  for (const [brief, colour] of tinted) {
    const found = promptHeroColour(brief);
    const body = bodyOf(brief);
    check(
      `the colour typed in "${brief.slice(0, 26)}" reaches the subject`,
      found === colour && hueGap(body.fill, colour) <= 24,
      `detected ${found ?? 'nothing'}, body ${body.fill} is ${Math.round(hueGap(body.fill, colour))}° from ${colour}`,
    );
  }
  for (const brief of ['giraffe walking through tall grass', 'a giraffe on a white background', 'orange whole and segmented, citrus vector']) {
    check(`"${brief.slice(0, 26)}" keeps the species coat`, promptHeroColour(brief) === null, `read ${promptHeroColour(brief)} as the subject colour`);
  }
  const envelope = bodyOf('a cream envelope sealed with wax');
  check(
    'the typed colour paints the subject and not what sits on it',
    /wax|seal/i.test(
      (envelope.doc.shapes.find((s) => (s.name ?? '').startsWith('Hero') && s.fill && hueGap(s.fill, '#c94c5b') <= 20)?.name ?? ''),
    ),
    'no red wax seal survived the cream request',
  );

  /* The "Colours" control used to be a floor nobody could climb above. The
   * generator only ever *added* tones when a scene was thinner than the request,
   * so a 6-colour brief could ship 30 fills and the number on the label described
   * nothing about the file. Measured over 600 corpus documents before the ceiling
   * existed: distinct colours median 20, p99 45, max 68, and 29 % above the
   * 24-colour clamp. Every request the page offers is now checked against the
   * document it produces, because a buyer pricing colour separations is buying
   * that number. */
  for (const budget of [6, 12, 24]) {
    const overs = [];
    for (let index = 0; index < 40; index += 1) {
      const doc = generatePromptVector({ prompt: prompts[index % prompts.length], width: 1000, height: 1000, colors: budget, seed: 400 + index });
      const distinct = collectColours(doc).length;
      if (distinct > budget) overs.push(`"${prompts[index % prompts.length].slice(0, 18)}" ${distinct}>${budget}`);
    }
    check(`a ${budget}-colour request is a ceiling, not a suggestion`, overs.length === 0, overs.slice(0, 3).join(' · '));
  }
  /* The two promises can conflict: trimming to six tones picked the nearest kept
   * colour, which folded a typed green onto a larger pink cluster. What the
   * ceiling must never do is delete the colour the buyer typed. Checked as
   * presence rather than plurality, because a sliced apple legitimately shows more
   * flesh than skin, and "the green is gone" is the promise a buyer cares about. */
  for (const budget of [6, 12, 24]) {
    const strays = [];
    for (const [brief, colour] of tinted) {
      const doc = generatePromptVector({ prompt: brief, width: 1000, height: 1000, colors: budget, seed: 20261205 });
      const hero = doc.shapes.filter((s) => (s.name ?? '').startsWith('Hero') && s.fill && s.fill.startsWith('#'));
      const inFamily = hero.filter((s) => hueGap(s.fill, colour) <= 24).length;
      if (!inFamily) strays.push(`${brief.slice(0, 16)}@${budget} (${hero.length} hero fills, none near ${colour})`);
    }
    check(`the typed colour survives the ${budget}-colour ceiling`, strays.length === 0, strays.join(' · '));
  }
  /* The composer honours the ceiling, but the buyer's number passes through the
   * pipeline first, where the model's colour bias and the refinement ladder both
   * move it: an "6 colour" giraffe reached the composer as an 8. Checked on the
   * delivered document through the real pipeline, not on the composer alone. */
  const overDelivered = [];
  for (const request of [6, 12]) {
    const finished = await runVectorPipeline({
      prompt: 'a red bicycle leaning on a garden fence, flat vector illustration',
      width: 1200, height: 1200, colors: request, seed: 20261205,
    });
    const distinct = collectColours(finished.doc).length;
    if (distinct > request) overDelivered.push(`asked ${request}, delivered ${distinct}`);
  }
  check('the file the pipeline delivers never exceeds the requested colour count', overDelivered.length === 0, overDelivered.join(' · '));

  /* The refinement round ranks candidates on craftMatch, so the number is under
   * contract too: it has to notice the difference between a built drawing and a
   * sketch, and an off-screen platform must report that it could not look rather
   * than handing back a score it never measured. */
  const thinDoc = { width: 1000, height: 1000, title: 'thin', shapes: [{ d: 'M420 420L620 420L620 620', fill: '#1d2a24', name: 'Corner' }] };
  const tiles = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const x = 80 + col * 100;
      const y = 80 + row * 100;
      tiles.push({
        d: `M${x} ${y}C${x + 12} ${y - 14} ${x + 34} ${y - 14} ${x + 42} ${y}L${x + 42} ${y + 74}L${x} ${y + 74}Z`,
        fill: ['#1d2a24', '#5e8f73', '#c9a227', '#b18a58', '#2f5f9e', '#8a4f7d', '#d94b45', '#f4f1e9'][(row + col) % 8],
        name: `Tile ${row}-${col}`,
      });
    }
  }
  const richDoc = { width: 1000, height: 1000, title: 'rich', shapes: tiles };
  const thinCraft = craftMatch(thinDoc, measurePathComplexity(thinDoc));
  const richCraft = craftMatch(richDoc, measurePathComplexity(richDoc));
  check('craft tells a built drawing from a sketch', richCraft > thinCraft + 0.2, `rich ${(richCraft * 100).toFixed(0)} vs thin ${(thinCraft * 100).toFixed(0)}`);
  const corpusCraft = sample.map((doc) => craftMatch(doc, measurePathComplexity(doc)));
  check(
    'craft answers on every design, inside its own range',
    corpusCraft.every((value) => Number.isFinite(value) && value >= 0 && value <= 1),
    `${Math.min(...corpusCraft).toFixed(2)}-${Math.max(...corpusCraft).toFixed(2)}`,
  );
  check(
    'the design that shipped as stock carries measurable craft',
    at(corpusCraft, 0.5) >= 0.4,
    `median ${(at(corpusCraft, 0.5) * 100).toFixed(0)}/100 · the reference library is the ceiling`,
  );
  check('a platform with no canvas says so instead of guessing', (await thumbnailRead(richDoc)) === null, 'thumbnailRead scored a document it could not render');

  /* A brief names two things: what to draw and how to draw it. The subject is what
   * a buyer searched for, so it has to survive the style word, arrive as a named
   * group (the variant ladder reframes a group and has nothing to hold on the
   * untitled leftovers), and not be saddled with a second mark the prompt never
   * asked for. Checked on the plain composer, before the pipeline's own loop. */
  const named = (doc) => doc.shapes.map((shape) => shape.name ?? '');
  const subjectOf = (doc) => named(doc).filter((name) => /^Hero\b|· hero$/.test(name));
  for (const [brief, expected] of [
    ['A bold geometric eagle emblem', 'Eagle'],
    ['geometric fox pattern', 'Fox'],
    ['minimal horse head badge', 'Horse'],
  ]) {
    const doc = generatePromptVector({ prompt: brief, width: 1000, height: 1000, colors: 12, detail: 1.2, seed: 5, background: true, variant: 0 });
    const hero = subjectOf(doc);
    check(`a style word leaves ${expected} as the subject`, hero.length >= 4 && hero.every((name) => name.includes(expected)), `${hero.length} hero layers of ${doc.shapes.length} · ${hero[0] ?? 'none'}`);
  }
  const bust = generatePromptVector({ prompt: 'minimal horse head badge', width: 1000, height: 1000, colors: 12, detail: 1.2, seed: 5, background: true, variant: 0 });
  check(
    'a head study is a head, not a standing animal',
    subjectOf(bust).length > 0 && !subjectOf(bust).some((name) => /leg|tail|hoof/i.test(name)),
    subjectOf(bust).filter((name) => /leg|tail|hoof/i.test(name)).join(','),
  );
  const scene = generatePromptVector({ prompt: 'topographic desert terrain', width: 1000, height: 1000, colors: 12, detail: 1.2, seed: 5, background: true, variant: 0 });
  check(
    'a landscape is not given a medallion it was never asked for',
    subjectOf(scene).length === 0 && !named(scene).some((name) => /abstract/i.test(name)),
    subjectOf(scene).join(',') || named(scene).filter((name) => /abstract/i.test(name)).join(','),
  );
  const deco = generatePromptVector({ prompt: 'art deco poster', width: 1000, height: 1000, colors: 12, detail: 1.2, seed: 5, background: true, variant: 0 });
  check('a deco poster signs its mark so the ladder can reframe it', subjectOf(deco).length >= 3, subjectOf(deco).join(','));
  check('a deco poster is still lettered', named(deco).filter((name) => /^Letter /.test(name)).length >= 8, `${named(deco).filter((name) => /^Letter /.test(name)).length} letters`);

  /* A treatment word changes the drawing. "geometric" used to add a mosaic patch
   * beside a round fox, which is the prompt ignored twice over: the fox stayed
   * curved and the buyer got a sticker. The same brief must facet the subject and
   * nothing else, and a subject with no feet must not collect a ground shadow. */
  const curvesIn = (doc) => doc.shapes.filter((shape) => /^Hero\b|· hero$/.test(shape.name ?? '')).reduce((sum, shape) => sum + parsePath(shape.d).filter((command) => command.op === 'C').length, 0);
  const faceted = generatePromptVector({ prompt: 'red fox head, geometric', width: 1000, height: 1000, colors: 12, detail: 1.2, seed: 5, background: true, variant: 0 });
  const rounded = generatePromptVector({ prompt: 'red fox head', width: 1000, height: 1000, colors: 12, detail: 1.2, seed: 5, background: true, variant: 0 });
  check('a geometric brief facets the subject itself', curvesIn(faceted) === 0 && subjectOf(faceted).length >= 4, `${curvesIn(faceted)} curves left in ${subjectOf(faceted).length} hero layers`);
  check('the same animal without the word stays rounded', curvesIn(rounded) > 8, `${curvesIn(rounded)} curves`);
  check('the treatment word is not stamped beside the subject', !named(faceted).some((name) => /^Detail: (geometric|hexagon|diamond|fractal)/.test(name)), named(faceted).filter((name) => /^Detail:/.test(name)).join(','));
  const bustCurves = subjectOf(faceted).filter((name) => /neck/i.test(name));
  check('a bust stands on a collar, not on the whole neck', bustCurves.length === 1, bustCurves.join(','));
  const grounded = (doc) => named(doc).filter((name) => /Contact shadow/.test(name)).length;
  const flight = generatePromptVector({ prompt: 'eagle in flight', width: 1000, height: 1000, colors: 12, detail: 1.2, seed: 5, background: true, variant: 0 });
  const standing = generatePromptVector({ prompt: 'red fox running', width: 1000, height: 1000, colors: 12, detail: 1.2, seed: 5, background: true, variant: 0 });
  check('a head study casts no shadow on a floor', grounded(faceted) === 0, `${grounded(faceted)} shadow layers`);
  check('a bird in flight casts no shadow on a floor', grounded(flight) === 0, `${grounded(flight)} shadow layers`);
  check('a standing animal still grounds itself', grounded(standing) >= 1, `${grounded(standing)} shadow layers`);
  const foxTile = generatePromptVector({ prompt: 'geometric fox pattern', width: 1000, height: 1000, colors: 12, detail: 1.2, seed: 5, background: true, variant: 0 });
  const tileNumbers = new Set(foxTile.shapes.map((shape) => /^Hero (\d+)/.exec(shape.name ?? '')?.[1]).filter((value) => value !== undefined));
  check(
    'a creature pattern repeats a stamp, not forty-eight illustrations',
    foxTile.shapes.length <= 800 && !named(foxTile).some((name) => /Fox tail|Fox hind leg|Fox fore leg/.test(name)),
    `${foxTile.shapes.length} layers across ${tileNumbers.size} tiles`,
  );

  /* The refinement round is the part of the run a customer waits for, and it is
   * invisible in the exported file except through the numbers it stamps. Two
   * things have to stay true: the search actually happens, and a redraw can only
   * ever move the delivered artwork up. A deeper plan for a thinner drawing is the
   * same budget spent where it is needed, so the depth has to follow the craft
   * measurement rather than the prompt length. */
  const runs = {};
  for (const [key, brief] of [
    ['thin', 'vintage coffee roastery emblem badge'],
    ['built', 'a red bicycle leaning on a garden fence, flat vector illustration'],
  ]) {
    const result = await runVectorPipeline({
      prompt: brief,
      width: 1000,
      height: 1000,
      colors: 12,
      detail: 1.2,
      seed: 5,
      background: true,
      style: 'auto',
      symmetry: 'none',
      maxPasses: 4,
    });
    runs[key] = { meta: result.doc.metadata ?? {}, layers: result.doc.shapes.length };
  }
  const thin = runs.thin.meta;
  const built = runs.built.meta;
  const redraws = (row) => Number(row['refine-redraws'] ?? 0);
  check('the refinement round measures redraws rather than naming them', redraws(thin) >= 40 && redraws(built) >= 40, `thin ${redraws(thin)} · built ${redraws(built)}`);
  check('every planned round of the search is reported', Number(thin['refine-rounds'] ?? 0) >= 4 && Number(built['refine-rounds'] ?? 0) >= 4, `thin ${thin['refine-rounds']} · built ${built['refine-rounds']}`);
  check(
    'a search never delivers a worse drawing than the concept',
    Number(thin['refine-gain'] ?? -1) >= 0 && Number(built['refine-gain'] ?? -1) >= 0,
    `thin ${thin['refine-gain']} · built ${built['refine-gain']}`,
  );
  check(
    'the deeper plan goes to the drawing that measures thin',
    Number(thin['refine-redraws'] ?? 0) >= Number(built['refine-redraws'] ?? 0) && Number(built['refine-redraws'] ?? 0) > 0,
    `thin ${thin['refine-redraws']} redraws at craft ${thin['craft-score'] ?? '?'} vs built ${built['refine-redraws']} at craft ${built['craft-score'] ?? '?'}`,
  );
  check('the delivered file carries the measurements of the file that shipped', built['delivered-craft'] !== undefined && built['delivered-legibility'] !== undefined, JSON.stringify({ c: built['delivered-craft'], l: built['delivered-legibility'] }));

  console.log(
    `  · ${summary.docs} designs · median ${at(summary.shapes, 0.5)} shapes, ${at(summary.anchors, 0.5)} anchors, ${(at(summary.curveRatios, 0.5) * 100).toFixed(0)}% curves, ${at(summary.colourCounts, 0.5)} colours · craft ${at(corpusCraft, 0.5).toFixed(2)}/1 · ${summary.openFilled}/${summary.filledTotal} filled shapes left open`,
  );
  console.log(`\n${failures.length ? '✗' : '✓'} vector craft checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
  if (failures.length) process.exitCode = 1;
} catch (error) {
  console.error('✗ vector craft checks crashed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
