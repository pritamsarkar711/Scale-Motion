#!/usr/bin/env node
/**
 * Vector Studio storage contract.
 *
 * The studio's autosave is the only copy of an edit until the person exports, so
 * it is judged on what happens when things go wrong: a half-written payload must
 * not be mistaken for a document, an unreadable session must not be overwritten by
 * the next save, and a window that closes mid-edit must not lose the last seconds.
 *
 *   node scripts/qa/studio.mjs
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const failures = [];
let total = 0;
const check = (name, condition, detail = '') => {
  total++;
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};

const dir = (await import('node:os')).tmpdir();
const outfile = join(dir, `sm-studio-${process.pid}.mjs`);
await build({
  stdin: {
    contents: `
      export * as store from './src/engine/studioStore';
      export * as library from './src/data/vectorElements';
      export * as geometry from './src/engine/vectorGeometry';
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
const { store, library, geometry } = await import(pathToFileURL(outfile).href);

const doc = {
  width: 1600,
  height: 1200,
  background: '#f5f1e7',
  title: 'Heron study',
  shapes: [
    { d: 'M10 10L90 10L90 90Z', fill: '#1f6b52', name: 'Body' },
    { d: 'M0 0L10 0', stroke: '#111312', strokeWidth: 3, opacity: 0.5, fillRule: 'evenodd', locked: true },
  ],
};

/* ------------------------------------------------------------- round trip */
const round = store.parseStudioDoc(store.serialiseStudioDoc(doc));
check('a saved session reads back', round.status === 'ok', round.status);
check('every layer survives', round.status === 'ok' && round.doc.shapes.length === 2, JSON.stringify(round.doc?.shapes?.length));
check('the payload is versioned', round.status === 'ok' && round.doc.version === store.STUDIO_VERSION, String(round.doc?.version));
check('the save time is reported', round.status === 'ok' && round.savedAt > 0, String(round?.savedAt));
// Field order is the reader's business, not the artwork's: compare the values.
const kept = round.status === 'ok' ? round.doc.shapes[1] : null;
check(
  'layer fields are preserved',
  kept && kept.d === doc.shapes[1].d && kept.stroke === doc.shapes[1].stroke && kept.strokeWidth === 3 && kept.opacity === 0.5 && kept.fillRule === 'evenodd' && kept.locked === true,
  JSON.stringify(kept),
);

// People already have an autosave written before the envelope existed.
const legacy = JSON.stringify(doc);
check('an unversioned session from an older build still opens', store.parseStudioDoc(legacy).status === 'ok', store.parseStudioDoc(legacy).status);

/* ---------------------------------------------------------------- salvage */
const partial = store.parseStudioDoc(JSON.stringify({ ...doc, shapes: [{ d: 'M0 0L5 5' }, {}, { fill: '#fff' }, null, 'x'] }));
check('a junk layer is skipped rather than fatal', partial.status === 'ok', partial.status);
check('the junk layers are counted', partial.droppedShapes === 4, String(partial?.droppedShapes));
check('the good layer survives the salvage', partial.status === 'ok' && partial.doc.shapes.length === 1);

const messy = store.parseStudioDoc(JSON.stringify({ width: 10, height: 10, shapes: [{ d: 'M0 0', opacity: 'quite', fillRule: 'sideways', strokeWidth: Number.NaN }] }));
check('bad optional values are dropped, the layer is kept', messy.status === 'ok' && messy.doc.shapes.length === 1 && messy.droppedShapes === 0, JSON.stringify(messy));
check('the bad values never reach the document', messy.status === 'ok' && messy.doc.shapes[0].opacity === undefined && messy.doc.shapes[0].fillRule === undefined, JSON.stringify(messy?.doc?.shapes?.[0]));

/* --------------------------------------------------------------- rejection */
const rejects = [
  ['not json at all', '{ "width": 10, '],
  ['json that is not an object', '"hello"'],
  ['a missing layer list', JSON.stringify({ width: 10, height: 10 })],
  ['a layer list that is not a list', JSON.stringify({ width: 10, height: 10, shapes: 'nope' })],
  ['an infinite canvas', JSON.stringify({ width: Number.MAX_VALUE, height: 10, shapes: [] })],
  ['a negative canvas', JSON.stringify({ width: -4, height: 10, shapes: [] })],
  ['a non-numeric canvas', JSON.stringify({ width: '1600', height: 10, shapes: [] })],
];
for (const [label, raw] of rejects) {
  const read = store.parseStudioDoc(raw);
  check(`a payload with ${label} is refused`, read.status === 'corrupt' && read.reason.length > 0, read.status);
}
const future = store.parseStudioDoc(JSON.stringify({ version: 99, savedAt: Date.now(), doc }));
check('a newer-version session is refused, not half-read', future.status === 'corrupt' && /newer/i.test(future.reason), JSON.stringify(future));
check('nothing at all reads as empty, not corrupt', store.parseStudioDoc(null).status === 'empty');

/* ------------------------------------------------------------- quarantine */
const memory = (values = {}) => {
  const map = new Map(Object.entries(values));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    dump: map,
  };
};
const corruptStore = memory({ [store.AUTOSAVE_KEY]: 'garbage{' });
const moved = store.quarantine(corruptStore);
check('an unreadable session is moved aside', moved.moved === true, JSON.stringify(moved));
check('the unreadable bytes are kept verbatim', store.recoveryText(corruptStore) === 'garbage{', String(store.recoveryText(corruptStore)));
check('the live slot is cleared so the fresh canvas can save', corruptStore.getItem(store.AUTOSAVE_KEY) === null);

const fullStore = memory({ [store.AUTOSAVE_KEY]: 'garbage{' });
fullStore.setItem = () => {
  throw new Error('QuotaExceededError');
};
const stuck = store.quarantine(fullStore);
check('a storage failure is reported, not swallowed', stuck.moved === false, JSON.stringify(stuck));
check('a failed move leaves the original readable', fullStore.getItem(store.AUTOSAVE_KEY) === 'garbage{');
check('an empty store has nothing to move', store.quarantine(memory()).moved === false);
check('recovery text is null when nothing was kept', store.recoveryText(memory()) === null);

/* -------------------------------------------------------------- the wiring */
const studio = await readFile(join(ROOT, 'src/pages/tools/VectorStudio.tsx'), 'utf8');
check('the shallow document check is gone', !/function isVectorDoc/.test(studio));
check('closing the window flushes the edit', /addEventListener\('pagehide'/.test(studio));
check('hiding the tab flushes too', /visibilitychange/.test(studio) && /visibilityState === 'hidden'/.test(studio));
check('the autosave is written through the versioned envelope', /serialiseStudioDoc\(docRef\.current\)/.test(studio));
// The hand-off used to be deleted before it was parsed, destroying it on failure.
const stagedBlock = studio.slice(studio.indexOf("getItem('scalmo:vector-doc')"), studio.indexOf("getItem('scalmo:vector')"));
check(
  'the hand-off is only consumed once it parses',
  stagedBlock.indexOf('removeItem') > stagedBlock.indexOf('parseStudioDoc') && /if \(read\.status === 'ok'\)/.test(stagedBlock),
  stagedBlock.slice(0, 160),
);
check('a kept session is offered back to the person', /recoveryText\(localStorage\)/.test(studio));

/* ------------------------------------------------- element library scale */

// Fifty-five hand-drawn shapes was the whole library, so a search for
// “gear 24” or “star 14” returned nothing. The catalogue is now functions.
const allShapes = library.countElements({ category: 'All', search: '' });
check('the library is parametric rather than a fixed list', library.ELEMENT_FAMILIES.length >= 30 && allShapes > 50000, `${library.ELEMENT_FAMILIES.length} families, ${allShapes} shapes`);
check('the hand-drawn shapes still lead the first page', library.pageElements({ category: 'All', search: '', offset: 0, limit: 6 }).items[0]?.name === 'Circle');

const surface = library.pageElements({ category: 'All', search: '', offset: 0, limit: 21 });
const deep = library.pageElements({ category: 'Nature', search: '', offset: 60000, limit: 21 });
check('a page is read at any depth without loading the rest', surface.items.length === 21 && deep.items.length === 21 && surface.total === allShapes, JSON.stringify([surface.items.length, deep.items.length, surface.total]));
check('a deep page still names distinct shapes', new Set(deep.items.map((entry) => entry.id)).size === deep.items.length && deep.items.every((entry) => entry.category === 'Nature'));

const badGeometry = [];
const badNames = [];
for (const family of library.ELEMENT_FAMILIES) {
  const names = new Set();
  for (const index of family.count <= 128 ? [...Array(family.count).keys()] : [0, 1, Math.floor(family.count / 2), family.count - 1]) {
    const element = library.familyElement(family, index);
    const box = geometry.pathBounds(element.d);
    if (!Number.isFinite(box.x) || box.width < 2 || box.height < 2 || box.x < -6 || box.y < -6 || box.x + box.width > 106 || box.y + box.height > 106) {
      badGeometry.push(`${family.label} #${index} ${JSON.stringify(box)}`);
    }
    if (!/Z$/.test(element.d)) badGeometry.push(`${family.label} #${index} is not closed`);
    if (names.has(element.name)) badNames.push(`${family.label} twice: ${element.name}`);
    names.add(element.name);
  }
}
check('every generated variant stays on its tile and closes its path', badGeometry.length === 0, badGeometry.slice(0, 3).join(' | '));
check('no family repeats a name', badNames.length === 0, badNames.slice(0, 3).join(' | '));

// The number a person types is the number in the shape name, not a row offset.
const named = ['gear 24', 'star 14', 'polygon 9', 'scallop 32', 'dot ring 8', 'arc 140', 'blob 9000']
  .map((query) => library.pageElements({ category: 'All', search: query, offset: 0, limit: 1 }).items[0]?.name);
check(
  'a number in the search finds the shape it names',
  named[0] === 'Gear 24 teeth' && named[1] === 'Star 14-point' && named[2] === 'Polygon 9 sides' && named[3] === 'Scallop 32 lobes' && named[4] === 'Dot ring 8 dots' && named[5] === 'Arc 140°' && named[6] === 'Blob 9000',
  JSON.stringify(named),
);
check('a search that matches nothing returns nothing', library.countElements({ category: 'All', search: 'zzz' }) === 0);
check('a narrower search narrows the library', library.countElements({ category: 'All', search: 'star 14' }) < library.countElements({ category: 'All', search: 'star' }));

check('the panel reads the library in windows', /pageElements\(\{ category, search: elementSearch, offset: firstRow \* perRow/.test(studio) && /countElements\(\{ category, search: elementSearch \}\)/.test(studio));
check('the panel no longer maps the curated list as the whole library', !/VECTOR_ELEMENTS/.test(studio));

/* ------------------------------------------------------- cost of opening */

// Opening the studio used to clone every saved document off IndexedDB just to
// draw a list, and parse path data for every off-screen layer thumbnail. Both
// are paid per row now, and only for rows a person can actually see.
const filesStore = await readFile(join(ROOT, 'src/lib/vectorStore.ts'), 'utf8');
check('listing a design does not read its artwork', /FILE_DOCS/.test(filesStore) && /export async function getFileDoc/.test(filesStore));
check('a list row carries what a row renders', /layers: doc\.shapes\.length/.test(filesStore) && !/updatedAt: new Date\(\)\.toISOString\(\),\s*doc,/.test(filesStore));
check('the v1 upgrade moves artwork across without dropping it', /objectStore\(FILE_DOCS\)\.put\(\{ id: row\.id, doc: row\.doc \}\)/.test(filesStore) && /cursor\.update\(/.test(filesStore));
check('deleting a design clears both halves', /trim\.objectStore\(FILE_DOCS\)\.delete\(row\.id\)/.test(filesStore) && /tx\.objectStore\(FILE_DOCS\)\.delete\(fileId\)/.test(filesStore));

check('thumbnails wait for the row to be seen', /function useReveal/.test(studio) && /if \(!shown\) return '0 0 1 1'/.test(studio));
check('a file preview is read only when it scrolls near', /if \(!shown \|\| svg !== null\) return;/.test(studio) && /<FileThumb entry=\{entry\} \/>/.test(studio));
check('no preview builds a document that is not listed', !/MiniArt/.test(studio));

/* --------------------------------------------------------- the save row */

// The format picker is full width by default. Left in the page head it took the
// whole row, so Clear/Import/Folder sat on one line and Download fell below
// them. Saving is one group in the toolbar now, and the group cannot split.
const styles = await readFile(join(ROOT, 'src/index.css'), 'utf8');
const exportAt = studio.indexOf('studio-toolgroup studio-export');
const exportGroup = studio.slice(exportAt, exportAt + 760);
const headActions = studio.slice(studio.indexOf('actions={'), exportAt);
check('the save controls are one group on the toolbar', exportAt > 0 && /format/.test(exportGroup) && /void save\(\)/.test(exportGroup) && /saveToLibrary\(\)/.test(exportGroup), exportGroup.slice(0, 120));
check('the page head carries no export control', !/IconSelect/.test(headActions) && !/icon="download"/.test(headActions), headActions.slice(-160));
check('the save group never wraps inside itself', /\.studio-export\s*\{[^}]*flex: 0 0 auto/.test(styles) && !/\.studio-export\s*\{[^}]*flex-wrap: wrap/.test(styles));
check('the format picker fits the 28px toolbar', /\.studio-export \.icon-select-trigger\s*\{[^}]*height: 28px/.test(styles) && /\.studio-export \.icon-select\s*\{\s*width: auto/.test(styles));

console.log(`\n${failures.length ? '✗' : '✓'} studio storage checks ${failures.length ? `failed (${failures.length} of ${total})` : `passed (${total})`}`);
if (failures.length) process.exitCode = 1;
