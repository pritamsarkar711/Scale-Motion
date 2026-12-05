#!/usr/bin/env node
/**
 * Source hygiene audit.
 *
 * Enforces the visual contract: flat colour only, IBM Plex Sans, no emoji, no
 * forbidden iconography and no debug leftovers in shipping code.
 */
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SRC = join(ROOT, 'src');

const failures = [];
const notes = [];

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(path)));
    else if (/\.(ts|tsx|css|html)$/.test(entry.name)) out.push(path);
  }
  return out;
}

const files = await walk(SRC);
const contents = new Map();
for (const file of files) contents.set(file, await readFile(file, 'utf8'));

const fail = (message) => failures.push(message);

/* ------------------------------------------------------------- flat colour */
for (const [file, text] of contents) {
  const label = relative(ROOT, file);
  text.split('\n').forEach((line, index) => {
    if (/(?:linear|radial|conic)-gradient\s*\(/.test(line)) {
      fail(`${label}:${index + 1} uses a gradient: the design system is flat colour only`);
    }
    if (/@font-face/.test(line)) notes.push(`${label}:${index + 1} declares a font face`);
  });
}

/* ---------------------------------------------------------------- emoji free */
const EMOJI = /\p{Extended_Pictographic}/gu;
const LEGAL_GLYPHS = new Set(['©', '®', '™']);
for (const [file, text] of contents) {
  const marks = (text.match(EMOJI) ?? []).filter((glyph) => !LEGAL_GLYPHS.has(glyph));
  if (marks.length) fail(`${relative(ROOT, file)} contains an emoji or pictographic glyph`);
}

/* ------------------------------------------------------- forbidden metaphors */
const FORBIDDEN_ICONS = ['shield', 'sparkle', 'sparkles', 'warning', 'alert', 'bolt', 'lightning', 'flash', 'wand', 'magic'];
const FORBIDDEN_COMPONENTS = ['Shield', 'Sparkle', 'Sparkles', 'AlertTriangle', 'TriangleAlert', 'Bolt', 'Zap', 'Wand', 'WandSparkles', 'Siren'];
const icons = contents.get(join(SRC, 'components/Icons.tsx')) ?? '';
for (const name of FORBIDDEN_ICONS) {
  if (new RegExp(`^\\s*'?${name}'?\\s*:`, 'm').test(icons)) fail(`Icons.tsx still exports a forbidden icon: ${name}`);
}
for (const name of FORBIDDEN_COMPONENTS) {
  if (new RegExp(`\\b${name}\\b`).test(icons)) fail(`Icons.tsx imports a forbidden glyph: ${name}`);
}
const iconCount = (icons.match(/^\s{2}'?[a-z][a-z0-9-]*'?:\s*[A-Z]/gm) ?? []).length;
if (iconCount < 60) fail(`Icons.tsx exports only ${iconCount} glyphs`);
notes.push(`icon set size: ${iconCount} glyphs`);

/* ---------------------------------------------------------------- typography */
const css = contents.get(join(SRC, 'index.css')) ?? '';
if (!/--font:\s*'IBM Plex Sans'/.test(css)) fail('index.css does not set IBM Plex Sans as the base font');
const main = contents.get(join(SRC, 'main.tsx')) ?? '';
for (const weight of ['400', '500', '600']) {
  if (!main.includes(`ibm-plex-sans/latin-${weight}.css`)) fail(`main.tsx does not load IBM Plex Sans ${weight}`);
}
const ALLOWED_FAMILIES = [/\(--font(-mono)?\)/, /^inherit$/, /^('?IBM Plex Sans'?)(,.*)?$/, /^('?IBM Plex Mono'?)(,.*)?$/, /^(ui-monospace|monospace|'SFMono-Regular')(,.*)?$/];
for (const [file, text] of contents) {
  if (!/\.css$/.test(file)) continue;
  for (const match of text.matchAll(/font-family:\s*([^;]+);/g)) {
    const value = match[1].trim();
    if (!ALLOWED_FAMILIES.some((allowed) => allowed.test(value))) {
      fail(`${relative(ROOT, file)} sets a font family outside IBM Plex Sans: ${value}`);
    }
  }
}

/* --------------------------------------------------------------- subtle radii */
const RADIUS_EXEMPT = /switch|scrollbar|spinner|dot|avatar|toggle/;
for (const [file, text] of contents) {
  if (!/\.css$/.test(file)) continue;
  for (const block of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = block[1].trim();
    if (RADIUS_EXEMPT.test(selector)) continue;
    for (const match of block[2].matchAll(/border-radius:\s*([^;]+);/g)) {
      const value = match[1].trim();
      const px = value.match(/^(\d+(?:\.\d+)?)px$/);
      if (px && Number(px[1]) > 6) fail(`${relative(ROOT, file)} uses an oversized radius: ${value} (${selector.split('\n').pop()})`);
      if (/999/.test(value)) fail(`${relative(ROOT, file)} uses a pill radius: ${value}`);
    }
  }
}

/* ------------------------------------------------------------------ leftovers */
for (const [file, text] of contents) {
  const label = relative(ROOT, file);
  if (/console\.(log|debug)\(/.test(text)) fail(`${label} contains a console statement`);
  if (/\bTODO\b|\bFIXME\b|\bHACK\b/.test(text)) fail(`${label} contains an unfinished marker`);
  if (/lorem ipsum/i.test(text)) fail(`${label} contains placeholder copy`);
}

/* ------------------------------------------------------------ landing copy */
const landing = contents.get(join(SRC, 'pages/Landing.tsx')) ?? '';
if (!landing) fail('Landing.tsx is missing');
for (const word of ['GitHub', 'Windows Desktop Studio', 'Buy or renew', 'Open studio', 'Lifetime']) {
  if (new RegExp(word, 'i').test(landing)) fail(`Landing.tsx still mentions "${word}"`);
}
if (/to=["']\/app/.test(landing)) fail('Landing.tsx links into the desktop studio');
if (!/Download for Windows/.test(landing)) fail('Landing.tsx has no direct Windows download');
if (/one[ -](?:licence|license|windows)[^.]{0,16}pc|1 pc/i.test(landing)) fail('Landing.tsx brings back one-PC marketing copy');
const studioShell = contents.get(join(SRC, 'components/layout/AppShell.tsx')) ?? '';
for (const word of ['Studio preview', 'Browser preview', '>Site<']) {
  if (studioShell.includes(word)) fail(`AppShell.tsx still contains "${word}"`);
}

/* --------------------------------------------------------------- licence file */
try {
  const shipped = await readFile(join(ROOT, 'LICENSE'), 'utf8');
  const publicCopy = await readFile(join(ROOT, 'public/LICENSE.txt'), 'utf8');
  if (shipped !== publicCopy) fail('public/LICENSE.txt has drifted from LICENSE');
  if (!/Pritam Sarkar/.test(shipped)) fail('LICENSE does not name the author');
  notes.push('licence file: public/LICENSE.txt');
} catch (error) {
  fail(`LICENSE.txt is missing from the built site: ${error instanceof Error ? error.message : String(error)}`);
}

/* ------------------------------------------------------- shipped footprint */
// Vite bundles everything the renderer imports, so a package only needs to sit in
// `dependencies` if the Electron main process requires it at runtime. Anything else
// is copied into the asar twice: once bundled, once as node_modules.
try {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  // ag-psd is renderer-only, so it does not need to ship for the main process. It
  // stays a dependency because the PSD writer is imported by the page lazily and
  // must not be re-pinned as a build-time-only package.
  const allowlist = new Set(['electron-updater', 'fflate', 'ag-psd']);
  const shipped = Object.keys(pkg.dependencies ?? {});
  const unexpected = shipped.filter((name) => !allowlist.has(name));
  if (unexpected.length) {
    fail(`package.json ships ${unexpected.join(', ')} as a runtime dependency: move it to devDependencies or justify it in the allowlist`);
  }
  const bundled = Object.keys(pkg.devDependencies ?? {});
  for (const name of ['react', 'react-dom', 'onnxruntime-web', '@huggingface/transformers', 'sharp']) {
    if (!bundled.includes(name)) fail(`${name} is no longer a devDependency, so the renderer cannot bundle it`);
  }
  notes.push(`runtime dependencies: ${shipped.join(', ') || 'none'}`);
} catch (error) {
  fail(`package.json cannot be read: ${error instanceof Error ? error.message : String(error)}`);
}

/* The archive stays free of source maps and type declarations only while the
 * builder config keeps negating them; Node loads neither at runtime. */
try {
  const builder = await readFile(join(ROOT, 'electron-builder.yml'), 'utf8');
  if (!/^asar: true$/m.test(builder)) fail('electron-builder.yml no longer packs the app into an asar');
  for (const glob of ['!**/*.map', '!**/*.d.ts', '!**/*.d.mts', '!**/*.d.cts']) {
    if (!builder.includes(glob)) fail(`electron-builder.yml no longer excludes ${glob}`);
  }
  notes.push('asar: true, excludes *.map and *.d.{ts,mts,cts}');
} catch (error) {
  fail(`electron-builder.yml cannot be read: ${error instanceof Error ? error.message : String(error)}`);
}

/* ------------------------------------------------------------------- budget */
let bytes = 0;
for (const file of files) bytes += (await stat(file)).size;
notes.push(`src: ${files.length} files, ${(bytes / 1024).toFixed(0)} KB`);

/* -------------------------------------------------------------------- report */
for (const note of notes) console.log(`· ${note}`);
if (failures.length) {
  console.error(`\n${failures.length} audit failure(s):`);
  for (const failure of failures) console.error(`  ✗ ${failure}`);
  process.exit(1);
}
console.log('\n✓ audit clean');
