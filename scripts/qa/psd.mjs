#!/usr/bin/env node
/**
 * PNG to PSD contract.
 *
 * The writer has exactly one chance to be boring: a Photoshop file that opens
 * with the source names on the layers, at RLE, from pixels that never left the
 * machine. Every one of those is easy to lose by accident - an unguarded canvas
 * shim, a layer list left in top-to-bottom order, a zip option, a name that
 * carried its extension into the file - so this checks them in the source, and
 * the pure helpers in the built module.
 *
 *   node scripts/qa/psd.mjs
 */
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFile(join(ROOT, path), 'utf8');
const failures = [];
const check = (name, condition, detail = '') => {
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};

const engine = await read('src/engine/psd.ts');
const page = await read('src/pages/tools/PngToPsd.tsx');
const tools = await read('src/lib/tools.ts');
const app = await read('src/App.tsx');
const pkg = JSON.parse(await read('package.json'));

/* ------------------------------------------------------- the writer imports */

check('the writer is the only PSD code in the app', /from 'ag-psd'/.test(engine));
check('the canvas shim is installed', /initializeCanvas\(/.test(engine));
// Two harnesses import this module without a document, so the shim has to stay
// behind the guard and be applied once instead of on every write.
check('the shim waits for a browser', /typeof document === 'undefined'/.test(engine));
check('the shim is applied once', /canvasReady/.test(engine) && /if \(canvasReady/.test(engine));
check('the shim is the only ag-psd import surface', !/from 'ag-psd\/[^']+'/.test(engine));

/* ------------------------------------------------------------ the document */

check('layers are 8-bit RGB', /bitsPerChannel: 8/.test(engine) && !/channelDepth/.test(engine));
check('one layer per image', /images\.map\(\(image\) => \(\{/.test(engine));
check('the layer carries the source name', /name: layerName\(image\.name\)/.test(engine));
check('the flattened layer carries the base name', /name: layerName\(images\[0\]\.name\)/.test(engine));
check('a name is cleaned for a PSD string record', /function layerName/.test(engine) && /\[\\u0000-\\u001f/.test(engine));
check('the canvas is the pixel source', /canvas: image\.canvas/.test(engine));
check('the canvas is not re-encoded', !/toDataURL|canvasToBlob|toBlob/.test(engine));
check('every layer reads as normal at full opacity', /blendMode: 'normal'/.test(engine) && /opacity: 255/.test(engine));
// ag-psd keeps `children` in Photoshop's record order, which runs bottom to top,
// so the list is the drawing order. A reversed list puts the last file under the
// first one and the layers no longer rebuild the composite we embedded.
check('the first image stays at the bottom', !/\.reverse\(\)/.test(engine) && /\n\s+: stack,/.test(engine) && /for \(const image of images\) context\.drawImage/.test(engine));
check('the merged image is one layer', /opts\.flatten/.test(engine));
check('the document is the size of the widest image', /Math\.max\(edge, image\.canvas\.width\)/.test(engine) && /Math\.max\(edge, image\.canvas\.height\)/.test(engine));
check('a document past the format ceiling is refused', /PSD_MAX_EDGE/.test(engine) && /width > PSD_MAX_EDGE \|\| height > PSD_MAX_EDGE/.test(engine));
check('the pixels are declared untagged, not profiled', /iccUntaggedProfile: true/.test(engine) && !/iccProfile:/.test(engine));
check('an empty stack is refused instead of written', /if \(!images\.length\) throw/.test(engine));
check('the answer is a Blob of PSD bytes', /new Blob\(\[bytes\], \{ type: PSD_MIME \}\)/.test(engine) && /image\/vnd\.adobe\.photoshop/.test(engine));

/* ------------------------------------------------------- RLE, not anything */

check('RLE is the compression on record', /export const PSD_RLE_COMPRESSION = 1/.test(engine));
// `compress: true` switches ag-psd to zip (id 2), which smaller readers refuse.
check('the zip option is never asked for', !/compress:\s*true/.test(engine) && !/\bcompress:/.test(engine));
check('layer pixels are written untrimmed', /trimImageData: false/.test(engine));
check('the write call carries the options', /writePsd\(doc, WRITE_OPTIONS\)/.test(engine));

/* --------------------------------------------------- nothing leaves the PC */

check('the writer never reaches for the network', !/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/.test(engine));
check('the writer has no remote import', !/\bimport\s*\(|https?:\/\//.test(engine));

/* --------------------------------------------------------- accepted inputs */

const dir = await tmpdir();
const outfile = join(dir, `sm-psd-${process.pid}.mjs`);
await build({
  stdin: { contents: `export * from './src/engine/psd';`, resolveDir: ROOT, loader: 'ts' },
  bundle: true,
  format: 'esm',
  // ag-psd keeps a `require('util')` in two debug paths, so the harness bundles
  // for node; the app itself gets the module through Vite.
  platform: 'node',
  target: 'node20',
  outfile,
  logLevel: 'error',
});
const psd = await import(pathToFileURL(outfile).href);

check('the module loads without a document', typeof psd.buildPsd === 'function' && typeof psd.psdSupported === 'function');
check('PNG and JPG are accepted', psd.psdSupported('image/png') && psd.psdSupported('image/jpeg') && psd.psdSupported('image/jpg'));
check('the mime test is case-proof', psd.psdSupported('IMAGE/PNG'));
check('anything else is refused', !psd.psdSupported('image/webp') && !psd.psdSupported('image/svg+xml') && !psd.psdSupported('image/tiff') && !psd.psdSupported(''));
check('an empty stack throws instead of writing a file', await psd.buildPsd([], { flatten: false }).then(() => false, (error) => /Add a/.test(error.message)));
check('the RLE id is what the writer documents', psd.PSD_RLE_COMPRESSION === 1);
check('the file type is the registered PSD mime', psd.PSD_MIME === 'image/vnd.adobe.photoshop');

/* --------------------------------------------------------------- the page */

check('the page registers no new icon', /icon="layers"/.test(page) && /'png-to-psd'/.test(tools));
check('the tool is in the registry with a short note', /id: 'png-to-psd'/.test(tools) && /route: '\/app\/png-to-psd'/.test(tools));
check('the page is mounted on its own route', app.includes("path=\"png-to-psd\"") && app.includes("import('./pages/tools/PngToPsd')"));
check('the stack takes many files', /multiple/.test(page) && /accept=\{PSD_ACCEPT\}/.test(page) && /\.png,\.jpg,\.jpeg/.test(page));
check('the stack is capped so memory is too', /const PSD_MAX = \d+/.test(page) && /PSD_MAX - current\.length/.test(page));
check('a refused file is named as a refusal', /skipped: PNG and JPG only/.test(page));
check('flatten is one switch and nothing else', (page.match(/<Switch/g) ?? []).length === 1 && /Layers per file/.test(page) && /Flatten into one/.test(page));
check('the run control is Convert', /label="Convert"/.test(page) && /onRun=\{convert\}/.test(page));
check('the stack can be removed file by file', /aria-label=\{`Remove \$\{item\.name\}`\}/.test(page) && /icon="trash"/.test(page));
check('a saved file is announced once', (page.match(/toast\.ok\(`Saved /g) ?? []).length === 1);
check('the save follows the chosen folder', /currentOutputFolder\(\)/.test(page) && /saveBlobToFolder\(/.test(page) && /<OutputFolderField/.test(page));
check('canvases are released after the write', /releaseCanvas\(\.\.\.made\)/.test(page));
check('the page head stays bare', /<PageHead[\s\S]{0,120}\/>/.test(page) && !/sub=/.test(page));
check('the page explains nothing about the format', !/What is|Photoshop (version|reads|will)|layer comp|no upload/i.test(page));
check('the page carries no long muted sentences', (page.match(/className="(?:tiny|small) muted"[^>]*>[A-Za-z][^<{]{45,}/g) ?? []).length === 0);

/* ---------------------------------------------------------- the harnesses */

const deep = await read('scripts/qa/deep.mjs');
const registry = await read('scripts/qa/registry.mjs');
const render = await read('scripts/qa/render.mjs');
check('deep renders the page', deep.includes('PngToPsd') && deep.includes("export { default as PngToPsd }"));
check('the registry counts the new tool', registry.includes('TOOLS.length === 13') && registry.includes("tool.id === 'png-to-psd'"));
check('the layout contract covers the page', /'PngToPsd'/.test(render));
check('the suite runs this file', pkg.scripts.test.includes('node scripts/qa/psd.mjs'));

/* -------------------------------------------------------- the shipped byte */

check('ag-psd is a runtime dependency at 31.0.1', (pkg.dependencies?.['ag-psd'] ?? '').replace(/^[\^~]/, '') === '31.0.1');
check('no other dependency arrived with it', Object.keys(pkg.dependencies).sort().join() === 'ag-psd,electron-updater,fflate', Object.keys(pkg.dependencies).join());

const { rm } = await import('node:fs/promises');
await rm(outfile, { force: true });

console.log(`\n${failures.length ? '✗' : '✓'} psd writer checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
if (failures.length) process.exitCode = 1;
