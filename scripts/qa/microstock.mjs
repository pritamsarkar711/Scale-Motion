#!/usr/bin/env node
/**
 * Microstock acceptance checks.
 *
 * `inspectMetadata` has existed for a long time and the app never ran it, so its
 * six portal rules were both unseen by the seller and unmet by the generator:
 * local titles were sliced to 110 characters and AI titles to 120, against a rule
 * that fails anything over 100. This suite drives both engines with real reply
 * payloads and asserts that every result passes the checks it ships with, then
 * pins the UI wiring that finally shows them.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-qa-'));
const outfile = join(dir, 'microstock.mjs');

const failures = [];
const total = { checks: 0 };
const check = (name, condition, detail = '') => {
  total.checks++;
  if (condition) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
    failures.push(name);
  }
};

await build({
  stdin: {
    contents: `
      export {
        generateLocalMetadata,
        metadataFromReply,
        inspectMetadata,
        cleanKeywords,
        bestCategory,
        STOCK_CATEGORIES,
        KEYWORD_TARGET,
        TITLE_MIN,
        TITLE_MAX,
        DESCRIPTION_MIN,
        DESCRIPTION_MAX,
        LONG_TAIL_MIN,
      } from './src/engine/metadata';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'node20',
  outfile,
  logLevel: 'silent',
  define: { __APP_VERSION__: '"0.0.0-qa"' },
});

const engine = await import(pathToFileURL(outfile).href);
const {
  generateLocalMetadata,
  metadataFromReply,
  inspectMetadata,
  cleanKeywords,
  bestCategory,
  STOCK_CATEGORIES,
  KEYWORD_TARGET,
  TITLE_MIN,
  TITLE_MAX,
  DESCRIPTION_MIN,
  DESCRIPTION_MAX,
  LONG_TAIL_MIN,
} = engine;

/** Failing rule names for one result, so a broken case says which rule broke. */
const breaches = (meta) => inspectMetadata(meta).filter((entry) => !entry.ok).map((entry) => `${entry.label} ${entry.detail}`);

const analysis = (over = {}) => ({
  dominant: ['#c96f3a', '#1d2a24', '#f4efe3'],
  brightness: 0.55,
  saturation: 0.5,
  contrast: 0.5,
  orientation: 'square',
  tokens: ['coffee', 'cup', 'vintage', 'badge'],
  ...over,
});

/* ------------------------------------------------------------ the rule set */

const labels = inspectMetadata(generateLocalMetadata('a.jpg', analysis(), '')).map((entry) => entry.label);
check('the inspector reports six portal rules', labels.length === 6, labels.join(', '));
check(
  'every rule names what it measured',
  inspectMetadata(generateLocalMetadata('a.jpg', analysis(), '')).every((entry) => entry.detail.length > 0 && entry.label.length > 0),
);

/* ------------------------------------------------- the writer shares the window */

check(
  'the windows are the portal numbers, not drift',
  TITLE_MIN === 35 && TITLE_MAX === 100 && DESCRIPTION_MIN === 80 && DESCRIPTION_MAX === 240 && KEYWORD_TARGET === 50 && LONG_TAIL_MIN === 8,
  [TITLE_MIN, TITLE_MAX, DESCRIPTION_MIN, DESCRIPTION_MAX, KEYWORD_TARGET, LONG_TAIL_MIN].join('/'),
);

/**
 * Negative controls: each rule has to refuse a payload that breaks only it, or a
 * weakened rule would keep reporting the generator's own output as clean.
 */
const base = generateLocalMetadata('a.jpg', analysis(), 'Pine forest ridge at dawn with low mist');
const failed = (over) => inspectMetadata({ ...base, ...over }).filter((entry) => !entry.ok).map((entry) => entry.label);
check('the untouched result fails nothing', failed({}).length === 0, failed({}).join(', '));
check('a forty nine keyword set is refused', failed({ keywords: base.keywords.slice(0, 49) }).join() === 'Keyword count', failed({ keywords: base.keywords.slice(0, 49) }).join());
check('a fifty one keyword set is refused', failed({ keywords: [...base.keywords, 'one more'] }).join() === 'Keyword count', failed({ keywords: [...base.keywords, 'one more'] }).join());
check('a thirty four character title is refused', failed({ title: 'a'.repeat(TITLE_MIN - 1) }).join() === 'Title length', failed({ title: 'a'.repeat(TITLE_MIN - 1) }).join());
check('a hundred and one character title is refused', failed({ title: 'b'.repeat(TITLE_MAX + 1) }).join() === 'Title length', failed({ title: 'b'.repeat(TITLE_MAX + 1) }).join());
check('a seventy nine character description is refused', failed({ description: 'c'.repeat(DESCRIPTION_MIN - 1) }).join() === 'Description', failed({ description: 'c'.repeat(DESCRIPTION_MIN - 1) }).join());
check('a two hundred and forty one character description is refused', failed({ description: 'd'.repeat(DESCRIPTION_MAX + 1) }).join() === 'Description', failed({ description: 'd'.repeat(DESCRIPTION_MAX + 1) }).join());
check('a single word keyword wall is refused', failed({ keywords: Array.from({ length: 50 }, (_, i) => `word${i}`) }).join() === 'Long-tail mix', failed({ keywords: Array.from({ length: 50 }, (_, i) => `word${i}`) }).join());
check('a repeated keyword is refused', failed({ keywords: [...base.keywords.slice(0, 49), base.keywords[0]] }).join() === 'No duplicates', failed({ keywords: [...base.keywords.slice(0, 49), base.keywords[0]] }).join());
check('an invented category is refused', failed({ category: 'Retro Sunset Vibes' }).join() === 'Category', failed({ category: 'Retro Sunset Vibes' }).join());

/* ------------------------------------------- the writer shares the window */

const source = await readFile(new URL('../../src/engine/metadata.ts', import.meta.url), 'utf8');
check('the inspector reads its window from one place', /titleLength >= TITLE_MIN && titleLength <= TITLE_MAX/.test(source) && /descriptionLength >= DESCRIPTION_MIN && descriptionLength <= DESCRIPTION_MAX/.test(source));
check('the keyword promise is one constant', source.includes('keywordCount === KEYWORD_TARGET') && source.includes('output.slice(0, 50)') === false);
check('both writers use the shared fitter', (source.match(/fitLength\(/g) ?? []).length >= 4, `${(source.match(/fitLength\(/g) ?? []).length} call sites`);

/* --------------------------------------------------------- the local engine */

const localCases = [
  ['no notes at all', analysis(), ''],
  ['bright landscape, no notes', analysis({ brightness: 0.85, orientation: 'landscape' }), ''],
  ['dark portrait, no notes', analysis({ brightness: 0.12, saturation: 0.05, contrast: 0.85, orientation: 'portrait' }), ''],
  ['one word note', analysis(), 'Cat'],
  ['note that is only a filler clause', analysis(), 'this image shows'],
  ['note ending in a pictured clause', analysis(), 'A red bowl of fruit is pictured against a wall'],
  ['long note with a trailing clause', analysis(), 'An antique bicycle leaning against a weathered brick wall beneath a fading advertisement while pigeons gather near the kerb'],
  ['nature note', analysis(), 'Pine forest ridge at dawn with low mist'],
  ['technology note', analysis({ tokens: ['robot', 'circuit'] }), 'A robot arm assembling a circuit board'],
  ['people note', analysis(), 'Two colleagues reviewing a blueprint on site'],
  ['neutral grey palette', analysis({ dominant: ['#808080'], saturation: 0, brightness: 0.5 }), 'Concrete stairs'],
];

let localBreaches = 0;
for (const [label, stats, notes] of localCases) {
  const meta = generateLocalMetadata('photo.jpg', stats, notes);
  const bad = breaches(meta);
  if (bad.length) localBreaches++;
  check(`local: ${label} passes every portal rule`, bad.length === 0, bad.join(' | '));
}
check('local cases all pass', localBreaches === 0, `${localBreaches} of ${localCases.length} cases failed`);

const short = generateLocalMetadata('a.jpg', analysis(), 'Cat');
check('a one word note still clears the title floor', short.title.length >= TITLE_MIN, `${short.title.length}: ${short.title}`);
check('a topped up title stays one clause deep', (short.title.match(/,/g) ?? []).length <= 2, short.title);
check('the title is capitalised', /^[A-Z]/.test(short.title), short.title);

const filler = generateLocalMetadata('a.jpg', analysis(), 'this image shows');
check('a filler note falls back to a composed title', filler.title === 'Balanced orange abstract composition', filler.title);

const longNote = 'An enormous hand lettered vintage roastery badge with layered ribbon banners, a rope border, sunburst rays, a steaming cup, three wheat sheaves and a curved location tagline beneath it all';
const huge = generateLocalMetadata('a.jpg', analysis(), longNote);
check('a long caption is cut inside the ceiling', huge.title.length <= TITLE_MAX, `${huge.title.length}: ${huge.title}`);
check('a cut title keeps whole words of the caption', longNote.startsWith(huge.title), huge.title);
check('a cut title keeps the caption clause first', huge.title.startsWith('An enormous hand'), huge.title);

// The fitter walks back to the last space, so a ceiling that lands inside a word
// has to be visible: otherwise a mid-word cut stays a prefix and looks fine.
check('the ceiling falls inside a caption word', /[A-Za-z]/.test(longNote[TITLE_MAX]), JSON.stringify(longNote.slice(TITLE_MAX - 8, TITLE_MAX + 6)));
check('a cut title stops before the next word begins', !/[A-Za-z0-9]/.test(longNote[huge.title.length] ?? ' '), `${huge.title.length}: ${huge.title}`);

const lowerNote = generateLocalMetadata('a.jpg', analysis(), 'vintage brass key');
check('a lowercase note is capitalised before it ships', /^[A-Z]/.test(lowerNote.title) && lowerNote.title.startsWith('Vintage'), lowerNote.title);

const clauses = (value) => value.split(',').map((clause) => clause.trim().toLowerCase()).filter(Boolean);
const repeats = (value) => clauses(value).length !== new Set(clauses(value)).size;
check('a short note keeps the palette clause once', !repeats(short.description), short.description);

const bare = generateLocalMetadata('a.jpg', analysis(), '');
check('a note-less description names its lead colour once', (bare.description.toLowerCase().match(/orange/g) ?? []).length === 1, bare.description);
check('a top-up after a full stop starts a new sentence', /\.\s[A-Z]/.test(bare.description), bare.description);
const mono = generateLocalMetadata('a.jpg', analysis({ dominant: ['#808080'], saturation: 0, brightness: 0.5 }), '');
check('a single colour palette is still a sentence', /single value/.test(mono.description) && mono.description.length >= DESCRIPTION_MIN, mono.description);

/* ------------------------------------------------------------ the AI engine */

const giantTitle = 'X'.repeat(300);
const giantDescription = 'Y'.repeat(600);
const reply = (value) => JSON.stringify(value);
const fifty = (prefix) => Array.from({ length: 50 }, (_, index) => `${prefix} term ${index}`);

const aiCases = [
  [
    'a well formed reply',
    reply({
      title: 'Vintage coffee roastery emblem with a steam curl and a banner',
      category: 'Backgrounds',
      description: 'A vintage roastery badge drawn as an editable emblem on a warm cream paper ground with a deep ink ring and lettered banner shapes.',
      keywords: fifty('coffee'),
    }),
  ],
  ['a reply with two keywords', reply({ title: 'Coffee badge', category: 'Food and Drink', description: 'A coffee badge.', keywords: ['coffee', 'badge'] })],
  ['a reply with no keywords at all', reply({ title: 'Quiet studio still life', category: 'Business', description: 'Objects on a table.', keywords: [] })],
  ['a reply with single word keywords', reply({ title: 'Simple geometric mark for a modern studio identity', category: 'Abstract', description: 'A geometric mark built from clean arcs and a flat palette so it stays readable at icon sizes.', keywords: ['mark', 'logo', 'icon', 'brand', 'sign'] })],
  ['a reply packing keywords into one string', reply({ title: 'Botanical line art wreath with eucalyptus', category: 'Illustration', description: 'A botanical wreath drawn in one weight with open gaps so it prints cleanly on cream paper.', keywords: ['botanical, wreath, line art', 'leaf, eucalyptus, pod'] })],
  ['a reply with duplicated keywords', reply({ title: 'Minimal mountain line icon for an outdoor brand', category: 'Nature', description: 'A mountain line icon drawn with two strokes and a flat sky bar so it scales for signage.', keywords: Array.from({ length: 60 }, (_, i) => `nature ${i % 6}`) })],
  ['a reply with no title or description', reply({ category: 'Nature', keywords: fifty('forest') })],
  ['a reply that is entirely too long', reply({ title: giantTitle, category: 'Travel', description: giantDescription, keywords: Array.from({ length: 90 }, (_, i) => `travel term ${i} extra`) })],
  ['a reply with an invented category', reply({ title: 'Retro sunset sunburst with layered rays and an arc banner', category: 'Retro Sunset Vibes', description: 'A sunburst poster with strong contrast and copy space beneath the arc for a headline.', keywords: fifty('sun') })],
  ['a reply with a near-miss category', reply({ title: 'Morning workout session in a fully equipped gym', category: 'Fitness and Sport', description: 'A training scene shot wide with room for a headline and a bright even light.', keywords: fifty('gym') })],
  ['a reply with a plural category', reply({ title: 'Close up of roasted beans on a burlap sack', category: 'Foods and Drinks', description: 'Roasted coffee beans scattered across coarse burlap with warm side light.', keywords: fifty('bean') })],
  ['a reply whose category matches only its keywords', reply({ title: 'Automated assembly line inside a modern factory hall', category: 'Vibes', description: 'Robotic arms working a production line under high industrial ceilings.', keywords: fifty('technology') })],
];

let aiBreaches = 0;
for (const [label, raw] of aiCases) {
  const meta = metadataFromReply(raw, { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' });
  const bad = breaches(meta);
  if (bad.length) aiBreaches++;
  check(`ai: ${label} passes every portal rule`, bad.length === 0, bad.join(' | '));
}
check('ai cases all pass', aiBreaches === 0, `${aiBreaches} of ${aiCases.length} cases failed`);

const silent = metadataFromReply(reply({ category: 'Nature', keywords: fifty('forest') }), { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' });
check('a reply with no sentences says editorial once', (silent.description.match(/editorial/gi) ?? []).length === 1, silent.description);
check('a reply with no sentences still clears both floors', silent.title.length >= TITLE_MIN && silent.description.length >= DESCRIPTION_MIN, `${silent.title.length}/${silent.description.length}`);

const shipped = [
  ...localCases.map(([, stats, notes]) => generateLocalMetadata('photo.jpg', stats, notes)),
  ...aiCases.map(([, raw]) => metadataFromReply(raw, { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' })),
];
check(
  'no shipped text repeats a clause',
  shipped.every((meta) => !repeats(meta.title) && !repeats(meta.description)),
  shipped.find((meta) => repeats(meta.title) || repeats(meta.description))?.description.slice(0, 110),
);

/* ------------------------------------------- the fixtures must actually violate */

const oversized = metadataFromReply(aiCases[7][1], { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' });
check('the oversized reply really was oversized', giantTitle.length > TITLE_MAX * 2 && giantDescription.length > DESCRIPTION_MAX * 2, `${giantTitle.length}/${giantDescription.length}`);
check('the oversized keywords really were over the cap', JSON.parse(aiCases[7][1]).keywords.length > KEYWORD_TARGET * 1.5);
check('the oversized title was cut, not dropped', oversized.title.length >= TITLE_MIN && oversized.title.length <= TITLE_MAX, `${oversized.title.length}`);
check('the oversized description was cut, not dropped', oversized.description.length >= DESCRIPTION_MIN && oversized.description.length <= DESCRIPTION_MAX, `${oversized.description.length}`);

const thin = metadataFromReply(aiCases[1][1], { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' });
check('the thin reply started below the keyword floor', cleanKeywords(['coffee', 'badge'], []).length < KEYWORD_TARGET, `${cleanKeywords(['coffee', 'badge'], []).length} from the bare pair`);
check('a two keyword reply still reaches fifty', thin.keywords.length === KEYWORD_TARGET, `${thin.keywords.length}`);
check('padded keywords stay multi-word', thin.keywords.filter((word) => word.includes(' ')).length >= LONG_TAIL_MIN, `${thin.keywords.filter((word) => word.includes(' ')).length}`);

const dupes = metadataFromReply(aiCases[5][1], { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' });
check('the duplicated reply really carried repeats', new Set(JSON.parse(aiCases[5][1]).keywords).size < JSON.parse(aiCases[5][1]).keywords.length);
check('duplicates are gone by the time they ship', new Set(dupes.keywords).size === dupes.keywords.length, `${dupes.keywords.length} keywords`);

/* --------------------------------------------------------- category snapping */

const invented = metadataFromReply(aiCases[8][1], { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' });
check('an invented category is never shipped', STOCK_CATEGORIES.includes(invented.category), invented.category);
check('a near-miss category snaps to the real one', metadataFromReply(aiCases[9][1], { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' }).category === 'Sport', metadataFromReply(aiCases[9][1], { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' }).category);
check('a plural category snaps to the singular rule', metadataFromReply(aiCases[10][1], { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' }).category === 'Food and Drink', metadataFromReply(aiCases[10][1], { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' }).category);
check('keywords can carry the category choice', metadataFromReply(aiCases[11][1], { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' }).category === 'Technology', metadataFromReply(aiCases[11][1], { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' }).category);
const listed = metadataFromReply(aiCases[0][1], { filename: 'a.jpg', analysis: analysis(), label: 'gpt-test' });
check('a valid category is kept verbatim', listed.category === 'Backgrounds', listed.category);

/* --------------------------------------------- the matcher on its own terms */

check('the matcher stems a plural subject', bestCategory('Foods and Drinks', []) === 'Food and Drink', bestCategory('Foods and Drinks', []));
check('the matcher reads a connective as noise', bestCategory('Peace and Quiet', []) === '', bestCategory('Peace and Quiet', []));
check('the matcher needs real signal before it guesses', bestCategory('Retro Sunset Vibes', []) === '', bestCategory('Retro Sunset Vibes', []));
check('the matcher follows a repeated keyword', bestCategory('Vibes', Array.from({ length: 40 }, (_, i) => `technology panel ${i}`)) === 'Technology', bestCategory('Vibes', Array.from({ length: 40 }, (_, i) => `technology panel ${i}`)));
check('a passing mention does not outrank the category text', bestCategory('Sport and Fitness', ['technology panel', 'abstract shape']) === 'Sport', bestCategory('Sport and Fitness', ['technology panel', 'abstract shape']));
const junk = ['Vibes', 'Retro Sunset Vibes', '!!!', 'Mood Board 2024', 'dark academia aesthetic', ''];
check(
  'the matcher never invents a category for junk input',
  junk.every((value) => {
    const picked = bestCategory(value, ['moody dark academic library shelf']);
    return picked === '' || STOCK_CATEGORIES.includes(picked);
  }),
  junk.map((value) => `${value || '(empty)'}=${bestCategory(value, ['moody dark academic library shelf'])}`).join(' '),
);

/* --------------------------------------------------------- stays stable */

const twice = [generateLocalMetadata('a.jpg', analysis(), 'Pine forest ridge'), generateLocalMetadata('a.jpg', analysis(), 'Pine forest ridge')];
check(
  'the same image and note give the same submission text',
  twice[0].title === twice[1].title && twice[0].description === twice[1].description && twice[0].keywords.join('|') === twice[1].keywords.join('|'),
);

/* ------------------------------------------------------------ the ui wiring */

const page = await readFile(new URL('../../src/pages/tools/Metadata.tsx', import.meta.url), 'utf8');
check('the page runs the checks it always had', page.includes('inspectMetadata(result)'));
check('the checks survive a platform toggle', /useMemo\(\(\) => \(result \? inspectMetadata\(result\) : \[\]\), \[result\]\)/.test(page));
check('the checks are rendered, not just computed', page.includes('checks.map((entry)') && page.includes("entry.ok ? 'check_circle' : 'circle-x'"));
check('a failing rule is distinguishable', page.includes("entry.ok ? ' is-ok' : ' is-fail'"));
check('the row is announced with a count', page.includes('stock submission checks passed') && page.includes('stock submission checks to fix'));
check('the row only appears with a result', page.includes('{checks.length > 0 && (') && page.includes('{result && output && ('));

const css = await readFile(new URL('../../src/index.css', import.meta.url), 'utf8');
check('the check row has a style of its own', css.includes('.meta-checks {') && css.includes('.meta-check {'));
check('pass and failure read differently', css.includes('.meta-check.is-ok {') && css.includes('.meta-check.is-fail {'));
check('the tones come from the design tokens', /\.meta-check\.is-ok \{\s*\n?\s*background: var\(--ok-soft\);/.test(css) && css.includes('border-color: var(--line-strong)'));

await rm(dir, { recursive: true, force: true });
console.log(`\n${failures.length ? '✗' : '✓'} microstock submission ${failures.length ? `failed (${failures.length} of ${total.checks})` : `passed (${total.checks})`}`);
if (failures.length) process.exitCode = 1;
