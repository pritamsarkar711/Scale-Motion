#!/usr/bin/env node
/**
 * HTML render-path tests.
 *
 * The renderer assembles a self-contained document before it draws anything, so
 * this suite checks that stage in jsdom: scripts removed, stylesheets, images and
 * fonts inlined, selectors scoped to the render root, and every skipped asset
 * reported instead of failing quietly. Rasterising runs against a software canvas
 * that reports a chosen pixel pattern, so an empty render is caught here too.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';
import { JSDOM, VirtualConsole } from 'jsdom';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-qa-html-'));
const outfile = join(dir, 'html.mjs');

const failures = [];
const check = (name, condition, detail = '') => {
  if (condition) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
    failures.push(name);
  }
};

try {
  await build({
    stdin: {
      contents: `
        export { sanitizeHtml, buildHtmlPreview, measureHtml, rasterizeHtml, rasterizeHtmlFrame, HTML_SAMPLE } from './src/engine/html';
        export { isBlank } from './src/engine/image';
        export { nextPaint } from './src/lib/paint';
      `,
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    outfile,
    logLevel: 'silent',
    plugins: [
      {
        name: 'assets',
        setup(b) {
          b.onResolve({ filter: /\.(css|woff2?)$|\?(url|worker&inline)$/ }, (a) => ({ path: a.path, namespace: 'asset' }));
          b.onLoad({ filter: /.*/, namespace: 'asset' }, () => ({
            contents: 'export default "data:application/octet-stream;base64,"',
            loader: 'js',
          }));
        },
      },
    ],
  });

  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole(),
  });
  const { window } = dom;
  // jsdom's own timer host is not started for a script-less window, and its
  // setTimeout then recurses. The engine only needs a window timer, so hand it
  // Node's and leave the globals alone.
  window.setTimeout = (handler, ms, ...args) => setTimeout(handler, ms, ...args);
  window.setInterval = (handler, ms, ...args) => setInterval(handler, ms, ...args);
  window.clearTimeout = (id) => clearTimeout(id);
  window.clearInterval = (id) => clearInterval(id);
  const globals = {
    window,
    document: window.document,
    navigator: window.navigator,
    location: window.location,
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    Event: window.Event,
    DOMParser: window.DOMParser,
    XMLSerializer: window.XMLSerializer,
    getComputedStyle: window.getComputedStyle,
    requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 16),
    cancelAnimationFrame: (id) => clearTimeout(id),
  };
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  const PNG = Uint8Array.from(atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  ), (char) => char.charCodeAt(0));

  const routes = {
    'http://localhost/theme.css': () => new Response('body{background:#123456;color:#fed}', { status: 200 }),
    'http://localhost/pic.png': () => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } }),
    'http://localhost/gone.css': () => new Response('nope', { status: 404 }),
    'http://localhost/gone.png': () => new Response('', { status: 404 }),
  };
  const requested = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    requested.push(url);
    const route = routes[url];
    return route ? route() : new Response('', { status: 404 });
  };

  const engine = await import(pathToFileURL(outfile).href);

  /* ------------------------------------------------------------ sanitisation */
  const dirty = '<p onclick="steal()">Keep</p><script>document.write(1)<\/script><object data="x"></object>';
  const clean = engine.sanitizeHtml(dirty);
  check('scripts are removed', !/document\.write/.test(clean) && !/<script/i.test(clean), clean.slice(0, 120));
  check('inline handlers are removed', !/onclick/i.test(clean));
  check('markup survives sanitising', clean.includes('Keep') && !clean.includes('<object'));

  /* A frame is the one tag that both survives to the preview and cannot reach the
   * export: the preview fetches it live from this machine and leaves a hole in the
   * crop, and the export shows nothing. A refresh meta reloads the preview onto
   * another site. */
  const framed = engine.sanitizeHtml('<div>Art</div><iframe src="http://localhost/gone.css"></iframe><frameset></frameset><meta http-equiv="refresh" content="0;url=http://localhost/">');
  check('frames never reach the preview', !/<iframe|<frame\b/i.test(framed), framed.slice(0, 160));
  check('a refresh meta tag is removed', !/http-equiv/i.test(framed), framed.slice(0, 160));
  check('real content survives frame removal', framed.includes('Art'));
  const framedMeasure = await engine.measureHtml('<html><body><div style="width:300px;height:200px;background:#333"></div><iframe src="http://localhost/gone.css"></iframe></body></html>');
  check('a document with a frame says so', framedMeasure.warnings.some((w) => /Frames are removed/i.test(w)), framedMeasure.warnings.join(' | '));
  const escapedFrame = await engine.measureHtml('<pre><code>&lt;iframe src="x"&gt;&lt;/iframe&gt;</code></pre>');
  check('a code sample is not accused of embedding a frame', !escapedFrame.warnings.some((w) => /Frames are removed/i.test(w)), escapedFrame.warnings.join(' | '));

  /* --------------------------------------------------------------- assembly */
  const styled = `<!doctype html><html><head><title>Card</title><style>
      body{background:#0b1d33;color:#ffffff}
      .card{padding:24px;border-radius:12px}
      .fade{animation:fade 2s infinite}
      @keyframes fade{from{opacity:0}to{opacity:1}}
    </style><link rel="stylesheet" href="theme.css"></head>
    <body><div class="card fade">Hello <img src="pic.png" alt=""></div>
    <img src="gone.png" alt="missing"><script>buildPage()</script></body></html>`;

  const preview = await engine.buildHtmlPreview(styled);
  check('the preview wraps content in the render root', preview.includes('class="sm-root"'));
  check('inline styles are kept', preview.includes('.card{padding:24px'));
  check('linked stylesheets are inlined', preview.includes('#123456'), String(preview.length));
  check('body selectors are scoped to the root', !/body\s*\{\s*background:#0b1d33/i.test(preview) && /\.sm-root\s*\{\s*background:#0b1d33/i.test(preview));
  check('images become data URLs', preview.includes('data:image/png;base64,'));
  check('script source never reaches the preview', !preview.includes('buildPage'));

  const measured = await engine.measureHtml(styled);
  check('a stripped script is reported to the user', measured.warnings.some((w) => /Scripts are removed/i.test(w)), measured.warnings.join(' | '));
  check('a missing image is reported, not swallowed', measured.warnings.some((w) => /image could not be inlined/i.test(w)), measured.warnings.join(' | '));
  check('animated documents are detected', measured.animated === true);

  const brokenSheet = await engine.measureHtml('<html><head><link rel="stylesheet" href="gone.css"></head><body><p>Text</p></body></html>');
  check('a dead stylesheet is reported', brokenSheet.warnings.some((w) => /stylesheet could not be inlined/i.test(w)), brokenSheet.warnings.join(' | '));
  check('measurement still returns a frame', brokenSheet.cssWidth > 0 && brokenSheet.cssHeight > 0, `${brokenSheet.cssWidth}x${brokenSheet.cssHeight}`);
  check('a plain document is not called animated', brokenSheet.animated === false);

  const staticPage = await engine.measureHtml('<html><body><div style="width:400px;height:200px">Still</div></body></html>');
  check('a static page has no animation warning path', staticPage.warnings.length === 0, staticPage.warnings.join(' | '));

  const escaped = '<pre><code>&lt;script&gt;alert(1)&lt;/script&gt;</code></pre>';
  const escapedMeasure = await engine.measureHtml(escaped);
  check('a code sample is not accused of using scripts', !escapedMeasure.warnings.some((w) => /Scripts are removed/i.test(w)), escapedMeasure.warnings.join(' | '));
  check('escaped markup still renders as text', (await engine.buildHtmlPreview(escaped)).includes('alert(1)'));

  const sample = await engine.measureHtml(engine.HTML_SAMPLE);
  check('the bundled sample previews', (await engine.buildHtmlPreview(engine.HTML_SAMPLE)).includes('class="sm-root"'));
  check('the bundled sample has no warnings', sample.warnings.length === 0, sample.warnings.join(' | '));
  check('the bundled sample carries a title', sample.title.length > 0, sample.title);

  check('assets are fetched once per document', requested.filter((url) => url.endsWith('theme.css')).length === 1, String(requested.length));

  /* A hidden, occluded or minimised window stops firing animation frames
   * entirely, so a render pipeline that hands its progress to the compositor
   * sits on "Measuring" with the render button disabled and nothing to explain
   * it. The fix lives in nextPaint, and jsdom cannot prove it through
   * measureHtml: a srcdoc iframe never navigates here, so the paint stage of
   * the measurement is never reached and the call returns regardless. Both ends
   * are checked instead — the primitive under a dead frame loop, and a source
   * contract that keeps the engine from awaiting a frame it may never get. The
   * end-to-end path is proven in the running app, not here. */
  const { nextPaint } = engine;
  const realRaf = globalThis.requestAnimationFrame;
  const within = (promise, ms) =>
    Promise.race([promise.then(() => true), new Promise((resolve) => setTimeout(() => resolve(false), ms))]);

  globalThis.requestAnimationFrame = () => {};
  let deadPaint = null;
  try {
    deadPaint = await within(nextPaint(300), 2000);
  } finally {
    globalThis.requestAnimationFrame = realRaf;
  }
  check('a paint yield returns when the window never paints', deadPaint === true, deadPaint === true ? '' : 'nextPaint hung with no rAF callbacks');
  check('a paint yield still waits for a live frame', (await within(nextPaint(2000), 2000)) === true);

  const engineFiles = [];
  const walk = (rel) => {
    for (const entry of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (/\.tsx?$/.test(entry.name)) engineFiles.push(child);
    }
  };
  walk('src/engine');
  for (const rel of engineFiles) {
    const text = readFileSync(join(ROOT, rel), 'utf8');
    check(`${rel} never awaits a paint frame`, !/requestAnimationFrame\s*\(/.test(text), 'use nextPaint, which has a deadline');
  }
  const paintLib = readFileSync(join(ROOT, 'src/lib/paint.ts'), 'utf8');
  check('the paint yield is bounded by a deadline', /setTimeout\(done,\s*timeout\)/.test(paintLib) && /export function nextPaint\(\s*timeout/.test(paintLib), 'a capped timer, not rAF alone');
  check('the HTML measurement uses it', /await nextPaint\(/.test(readFileSync(join(ROOT, 'src/engine/html.ts'), 'utf8')));

  /* --------------------------------------------------------------- rasterising
   * A software canvas stands in for Chromium: it reports whatever the mode says,
   * so the suite can prove a flat render is announced and a drawn one is not. */
  let rasterMode = 'uniform';
  class FakeImage {
    constructor() {
      this.width = 16;
      this.height = 16;
      this.naturalWidth = 16;
      this.naturalHeight = 16;
      this.complete = false;
    }
    set src(value) {
      this._src = value;
      setTimeout(() => {
        this.complete = true;
        if (this.onload) this.onload();
      }, 0);
    }
    get src() {
      return this._src;
    }
    removeAttribute() {
      this.complete = false;
    }
    addEventListener() {}
  }
  window.Image = FakeImage;
  globalThis.Image = FakeImage;
  window.HTMLCanvasElement.prototype.getContext = function getContext() {
    const canvas = this;
    return {
      canvas,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      fillStyle: '#000000',
      strokeStyle: '#000000',
      lineWidth: 1,
      globalAlpha: 1,
      fillRect() {},
      clearRect() {},
      strokeRect() {},
      drawImage() {},
      save() {},
      restore() {},
      translate() {},
      scale() {},
      setTransform() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      getImageData(x, y, w, h) {
        const data = new Uint8ClampedArray(w * h * 4);
        if (rasterMode === 'varied') {
          for (let i = 0; i < data.length; i += 4) {
            data[i] = (i / 4) % 251;
            data[i + 3] = 255;
          }
        } else {
          data.fill(255);
        }
        return { data, width: w, height: h };
      },
    };
  };
  globalThis.HTMLCanvasElement = window.HTMLCanvasElement;

  const blankCanvas = window.document.createElement('canvas');
  blankCanvas.width = 0;
  check('a canvas with no edges is blank', engine.isBlank(blankCanvas) === true);
  blankCanvas.width = 8;
  check('a flat canvas is blank', engine.isBlank(blankCanvas) === true);
  rasterMode = 'varied';
  check('a canvas with pixels is not blank', engine.isBlank(blankCanvas) === false);
  rasterMode = 'uniform';

  const rasterDoc = '<html><body><div style="width:400px;height:300px">Card</div></body></html>';
  const rasterOptions = {
    longEdge: 320,
    cssWidth: 400,
    cssHeight: 300,
    layoutWidth: 400,
    layoutHeight: 300,
    offsetX: 0,
    offsetY: 0,
  };
  const flat = await engine.rasterizeHtml(rasterDoc, rasterOptions);
  check('the raster keeps the requested long edge', flat.width === 320 && flat.height === 240, `${flat.width}x${flat.height}`);
  check('a flat raster says so instead of shipping', flat.warnings.some((w) => /flat colour/i.test(w)), flat.warnings.join(' | '));
  rasterMode = 'varied';
  const drawn = await engine.rasterizeHtml(rasterDoc, rasterOptions);
  check('a raster with content is not called flat', !drawn.warnings.some((w) => /flat colour/i.test(w)), drawn.warnings.join(' | '));

  /* ------------------------------------------------------- sizing and memory
   * The long edge has to bound the export, not its width. A 500×2000 page asked
   * for at 1000 px came out 1000×4000: four times the pixels the setting
   * describes, and past the browser's canvas ceiling on a tall page at 8K. A
   * framed render used to allocate the document canvas *and* the framed canvas,
   * which is a second full-size buffer at exactly the moment the export is
   * largest. */
  const createdCanvases = [];
  const realCreate = window.document.createElement.bind(window.document);
  window.document.createElement = (tag, ...rest) => {
    const element = realCreate(tag, ...rest);
    if (String(tag).toLowerCase() === 'canvas') createdCanvases.push(element);
    return element;
  };
  const canvasPixels = () => createdCanvases.reduce((sum, canvas) => sum + (canvas.width || 0) * (canvas.height || 0), 0);

  const portrait = { longEdge: 1000, cssWidth: 500, cssHeight: 2000, layoutWidth: 500, layoutHeight: 2000, offsetX: 0, offsetY: 0 };
  createdCanvases.length = 0;
  const tall = await engine.rasterizeHtml(rasterDoc, portrait);
  check('a portrait page is bounded by its long edge', tall.width === 250 && tall.height === 1000, `${tall.width}x${tall.height}`);
  check('a portrait export allocates one canvas', canvasPixels() <= tall.width * tall.height * 1.25, `${canvasPixels()} px allocated for ${tall.width * tall.height} px`);

  createdCanvases.length = 0;
  const landscape = await engine.rasterizeHtml(rasterDoc, { ...rasterOptions, longEdge: 1920, cssWidth: 1440, cssHeight: 810, layoutWidth: 1440, layoutHeight: 810 });
  check('a landscape page keeps the size it already had', landscape.width === 1920 && landscape.height === 1080, `${landscape.width}x${landscape.height}`);
  check('a landscape export allocates one canvas', canvasPixels() <= landscape.width * landscape.height * 1.25, `${canvasPixels()} px allocated for ${landscape.width * landscape.height} px`);

  createdCanvases.length = 0;
  const framedRaster = await engine.rasterizeHtml(rasterDoc, { ...portrait, frameWidth: 9, frameHeight: 16 });
  check('a frame still decides the ratio', framedRaster.width === 563 && framedRaster.height === 1000, `${framedRaster.width}x${framedRaster.height}`);
  check('a framed export allocates one canvas', canvasPixels() <= framedRaster.width * framedRaster.height * 1.25, `${canvasPixels()} px allocated for ${framedRaster.width * framedRaster.height} px`);

  /* The encoder asks for one canvas per frame and writes it straight to the
   * muxer, so a second buffer here is paid 30 to 60 times a second. Batch mode
   * sizes the writer from the document itself, which only matches if the frame
   * is bounded by the same long edge. */
  createdCanvases.length = 0;
  const videoFrame = await engine.rasterizeHtmlFrame(rasterDoc, { ...portrait, frameWidth: 9, frameHeight: 16 });
  check('a video frame keeps the geometry the writer was sized for', videoFrame.width === 563 && videoFrame.height === 1000, `${videoFrame.width}x${videoFrame.height}`);
  check('a video frame allocates one canvas', canvasPixels() <= videoFrame.width * videoFrame.height * 1.25, `${canvasPixels()} px allocated for ${videoFrame.width * videoFrame.height} px`);

  /* The colour probe is read once per element while the backdrop is detected.
   * Building a canvas each time cost 4,004 canvases on a 4,000-box page. */
  const many = `<html><body>${Array.from({ length: 120 }, (_x, i) => `<div style="width:60px;height:20px;background:hsl(${i} 60% 60%)"></div>`).join('')}</body></html>`;
  createdCanvases.length = 0;
  await engine.measureHtml(many, 1200);
  check('measuring a busy page builds no canvas per element', createdCanvases.length <= 4, `${createdCanvases.length} canvases for 120 elements`);
  window.document.createElement = realCreate;

  console.log(`\n${failures.length ? '✗' : '✓'} html render checks ${failures.length ? `failed (${failures.length})` : 'passed'}`);
  if (failures.length) process.exitCode = 1;
} catch (error) {
  console.error('✗ html render checks crashed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
