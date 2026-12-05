#!/usr/bin/env node
/**
 * Image Converter contract.
 *
 * The tray used to swallow every problem: `catch { skipped++ }` produced one
 * toast with no file name, the picker promised five formats while the shared
 * image gate let BMP/TIFF/SVG through, and `canvas.toBlob()` silently returns
 * PNG bytes for a type it cannot encode. This checks the pure helpers that now
 * decide those outcomes, then the source wiring that has to use them.
 *
 *   node scripts/qa/convert.mjs
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const failures = [];
const check = (name, condition, detail = '') => {
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};

const dir = await import('node:os').then((os) => os.tmpdir());
const outfile = join(dir, `sm-convert-${process.pid}.mjs`);
await build({
  stdin: { contents: `export * from './src/engine/convert';`, resolveDir: ROOT, loader: 'ts' },
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  outfile,
  logLevel: 'error',
});
const convert = await import(pathToFileURL(outfile).href);

/* ------------------------------------------------------------ what may queue */
check(
  'the picker, the drop filter and the gate read one list',
  convert.CONVERT_ACCEPT.split(',').every((token) => convert.CONVERTIBLE_EXT.includes(token.replace(/^\./, ''))),
  `${convert.CONVERT_ACCEPT} vs ${convert.CONVERTIBLE_EXT.join(',')}`,
);
check('a named extension queues', convert.isConvertible('photo.PNG') && convert.isConvertible('photo.jpeg'));
check('a typed file with no extension queues', convert.isConvertible('upload', 'image/webp'));
// The platform gate is wider than this tool: it also admits BMP/TIFF/SVG.
check('formats the app cannot decode are refused', !convert.isConvertible('scan.tif') && !convert.isConvertible('scan.tiff') && !convert.isConvertible('logo.svg'));
check('an unknown type without an extension is refused', !convert.isConvertible('blob', 'image/heic'));

/* -------------------------------------------------------- refusing politely */
const refusal = convert.rejectedMessage(['a.tif', 'b.tif', 'c.tif', 'd.svg']);
check('a refusal counts the files', /4 files skipped/.test(refusal), refusal);
check('a refusal names the files it dropped', /a\.tif/.test(refusal) && /and 1 more/.test(refusal), refusal);
check('a refusal states what it does accept', /PNG, JPG, WebP, GIF, AVIF or BMP/.test(refusal), refusal);
check('a single refusal reads as one file', convert.rejectedMessage(['a.tif']).startsWith('1 file skipped'), convert.rejectedMessage(['a.tif']));

/* ------------------------------------------------------- why a file failed */
check(
  'a decode failure becomes a sentence about the format',
  convert.failureReason(new Error('The image could not be decoded.')).includes('could not be decoded'),
  convert.failureReason(new Error('The image could not be decoded.')),
);
check('a memory failure is not reported as a format problem', /memory/i.test(convert.failureReason(new Error('Cannot allocate memory'))), convert.failureReason(new Error('Cannot allocate memory')));
check('an unrecognised error still says something', convert.failureReason(new Error('boom')).includes('boom'), convert.failureReason(new Error('boom')));
check('a missing reason is not an empty row', convert.failureReason(undefined).length > 0, String(convert.failureReason(undefined)));

/* ------------------------------------------------- bytes that were written */
// canvas.toBlob answers with PNG whenever it does not know the requested type,
// which would otherwise put PNG bytes in a file named .webp.
check('a fallback-encoded blob is rejected', /instead of image\/webp/.test(convert.encodeFailure('image/webp', { size: 900, type: 'image/png' }) ?? ''), String(convert.encodeFailure('image/webp', { size: 900, type: 'image/png' })));
check('an empty blob is rejected', /empty/.test(convert.encodeFailure('image/png', { size: 0, type: 'image/png' }) ?? ''), String(convert.encodeFailure('image/png', { size: 0, type: 'image/png' })));
check('the right bytes in the right size pass', convert.encodeFailure('image/webp', { size: 900, type: 'image/webp' }) === null);

/* ---------------------------------------------------------- output naming */
const taken = new Set(['logo-converted.png']);
check('a colliding output name is not reused', convert.uniqueName(taken, 'logo-converted.png') === 'logo-converted-2.png', convert.uniqueName(taken, 'logo-converted.png'));
check('a second collision keeps counting', convert.uniqueName(new Set(['a.png', 'a-2.png']), 'a.png') === 'a-3.png');
check('a free name is left alone', convert.uniqueName(taken, 'badge-converted.png') === 'badge-converted.png');

/* ---------------------------------------------------------------- wiring */
const session = await readFile(join(ROOT, 'src/state/converterSession.ts'), 'utf8');
const page = await readFile(join(ROOT, 'src/pages/tools/ImageConverter.tsx'), 'utf8');
check('the session no longer counts failures without naming them', !/catch\s*\{\s*skipped\+\+/.test(session));
check('every failure writes a note on its own row', /state: 'failed', note/.test(session) || /note,/.test(session));
check('the tray shows the per-file note', /item\.note/.test(page) || /BatchQueue/.test(page));
check('the converter uses the shared batch tray', /<BatchQueue/.test(page), 'page renders its own list');
check('quality is adjustable where it is applied', /QualityControl/.test(page));
check('JPG transparency loss is disclosed', /JPG cannot hold transparency/.test(page));
check('the file dialog and the gate share CONVERT_ACCEPT', /accept=\{CONVERT_ACCEPT\}/.test(page));

const { rm } = await import('node:fs/promises');
await rm(outfile, { force: true });

console.log(`\n${failures.length ? '✗' : '✓'} converter checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
if (failures.length) process.exitCode = 1;
