// The Enhance tools measured through the real desktop page: genuine photos and
// a genuine clip are dropped into each tool exactly like a user would, the run
// button is pressed, and the finished output is read back out of the preview and
// measured (dimensions, alpha, sharpness) rather than trusted from a log line.
//
//   node scripts/qa/app-drive.mjs scripts/qa/app-steps-enhance.mjs [tool-filter]
//
// Only the built-in classical models are used so the run needs no weight
// download; nothing here clicks Save, because Save opens an OS dialog.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

const OUTPUT_DIR = join('vector-audit', 'enhance');
mkdirSync(OUTPUT_DIR, { recursive: true });

const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;

function scan(dir, ext, limit) {
  try {
    return readdirSync(dir)
      .filter((name) => ext.test(name))
      .map((name) => join(dir, name))
      .filter((file) => {
        try {
          return statSync(file).size > 2000;
        } catch {
          return false;
        }
      })
      .sort()
      .slice(0, limit);
  } catch {
    return [];
  }
}

function pick(files, prefer) {
  const hit = files.find((file) => prefer.test(file.split(/[\\/]/).pop()));
  return hit || files[0] || null;
}

function smallest(files) {
  return files
    .map((file) => ({ file, size: (() => { try { return statSync(file).size; } catch { return Infinity; } })() }))
    .sort((a, b) => a.size - b.size)[0]
    ?.file;
}

const home = homedir();
const PICTURE_DIRS = [join(home, 'Pictures'), join(home, 'Downloads'), join(home, 'Desktop')];
const VIDEO_DIRS = [
  join(home, 'Downloads', 'app'),
  join(home, 'Videos'),
  join(home, 'Pictures', 'Camera Roll'),
  join(home, 'Downloads'),
];

const IMAGES = PICTURE_DIRS.flatMap((dir) => scan(dir, IMAGE_EXT, 8));
const VIDEOS = VIDEO_DIRS.flatMap((dir) => scan(dir, VIDEO_EXT, 8));

const FLAT = pick(IMAGES, /vector|flat|illustration|logo|art/i);
const SOURCES = {
  flat: FLAT,
  photo: pick(IMAGES.filter((file) => file !== FLAT && /\.(jpg|jpeg)$/i.test(file)), /img_|pxl_|dsc_|dji|\d{8}/i),
  video: smallest(VIDEOS),
};

const ARGV_TOOL = process.argv[3];

const navTo = (route) => `
  if (!(document.querySelector('h1')?.textContent || '').trim()) { location.hash = '#/app/${route}'; }
  location.hash = '#/app/${route}';
  await new Promise((r) => setTimeout(r, 800));
  for (let i = 0; i < 30 && !(document.querySelector('h1')?.textContent || '').trim(); i += 1) {
    await new Promise((r) => setTimeout(r, 400));
  }
  return (document.querySelector('h1')?.textContent || '').trim();
`;

const clearPage = `
  const clear = [...document.querySelectorAll('button')].find((el) => (el.textContent || '').trim() === 'Clear');
  if (clear && !clear.disabled) { clear.click(); await new Promise((r) => setTimeout(r, 500)); return 'cleared'; }
  return clear ? 'clear disabled' : 'no clear button';
`;

async function dropFile(run, file, name) {
  const data = readFileSync(file).toString('base64');
  const type = /\.png$/i.test(name) ? 'image/png' : /\.webp$/i.test(name) ? 'image/webp' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : 'video/mp4';
  return run(`
    const input = document.querySelector('.dropzone input[type=file]') || document.querySelector('.drop-zone input[type=file]') || document.querySelector('input[type=file]');
    if (!input) return { error: 'no file input on ' + location.hash };
    const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (ch) => ch.charCodeAt(0));
    const file = new File([bytes], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} });
    const carrier = new DataTransfer();
    carrier.items.add(file);
    input.files = carrier.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setTimeout(r, 200));
      const px = [...document.querySelectorAll('span,div,p')].map((el) => (el.textContent || '').trim())
        .find((text) => /^\\d+\\s*[×x]\\s*\\d+/i.test(text) && text.length < 60);
      if (px || document.querySelector('video.preview-media, img.preview-media')) {
        return { loaded: true, info: px || null, bytes: bytes.length };
      }
    }
    return { loaded: false, body: (document.body.innerText || '').slice(0, 260) };
  `);
}

async function pickSegmented(run, field, label) {
  return run(`
    const field = ${JSON.stringify(field)};
    const label = ${JSON.stringify(label)};
    const matches = (el) => (el.textContent || '').replace(/\\s+/g, ' ').trim() === label;
    let scope = document;
    if (field) {
      const group = [...document.querySelectorAll('[role=group]')].find((el) => {
        const id = el.getAttribute('aria-labelledby');
        return id && ((document.getElementById(id)?.textContent || '').trim() === field);
      });
      if (group) scope = group;
    }
    const hit = [...scope.querySelectorAll('button')].find(matches);
    if (!hit) return 'no ' + label + ' control' + (field ? ' under ' + field : '');
    if (hit.disabled) return label + ' is disabled';
    if (hit.getAttribute('aria-pressed') === 'true') return 'already ' + label;
    hit.click();
    await new Promise((r) => setTimeout(r, 220));
    return 'set ' + label + (field ? ' (' + field + ')' : '');
  `);
}

async function pickModel(run, needle) {
  return run(`
    const trigger = document.querySelector('button.model-dropdown-trigger');
    if (!trigger) return 'no model dropdown';
    trigger.click();
    await new Promise((r) => setTimeout(r, 350));
    const options = [...document.querySelectorAll('.model-dropdown-option, [role=option]')];
    const hit = options.find((el) => new RegExp(${JSON.stringify(needle)}, 'i').test((el.textContent || '').trim()));
    if (!hit) { trigger.click(); return 'no model matching ' + ${JSON.stringify(needle)} + ' (' + options.map((el) => (el.textContent || '').trim().slice(0, 26)).join('|') + ')'; }
    const label = (hit.textContent || '').trim().slice(0, 40);
    hit.click();
    await new Promise((r) => setTimeout(r, 350));
    return 'model: ' + label;
  `);
}

async function pressRun(run, pattern) {
  return run(`
    const button = [...document.querySelectorAll('button')].find((el) => /${pattern}/i.test((el.textContent || '').trim()));
    if (!button) return { error: 'no run button matching ${pattern}' };
    if (button.disabled) {
      const hints = [...document.querySelectorAll('.tiny')].map((el) => (el.textContent || '').trim()).filter((text) => text && text.length < 90);
      return { error: 'run button disabled', hints: hints.slice(-4) };
    }
    button.click();
    return { clicked: true };
  `);
}

async function waitTask(run, seconds, doneExpression) {
  return run(`
    const start = Date.now();
    const seen = new Set();
    let progress = 0;
    const done = () => Boolean(${doneExpression});
    while (!done() && Date.now() - start < ${seconds * 1000}) {
      for (const el of document.querySelectorAll('.toast')) { const t = (el.textContent || '').trim(); if (t) seen.add(t); }
      const bar = document.querySelector('[role=progressbar]');
      if (bar) progress = Math.max(progress, Number(bar.getAttribute('aria-valuenow') || 0));
      const failed = [...document.querySelectorAll('.notice-danger, .notice')].map((el) => (el.textContent || '').trim()).find((text) => text && text.length < 200 && /could not|failed|error|stopped/i.test(text));
      if (failed) return { ok: false, failed, ms: Date.now() - start, toasts: [...seen] };
      const busy = Boolean(document.querySelector('.scan-overlay')) || Boolean(bar);
      if (!busy && Date.now() - start > 3500) return { ok: false, idle: true, ms: Date.now() - start, toasts: [...seen], body: (document.body.innerText || '').slice(0, 240) };
      await new Promise((r) => setTimeout(r, 350));
    }
    if (done()) return { ok: true, ms: Date.now() - start, progress, toasts: [...seen] };
    return { ok: false, timedOut: true, progress, ms: Date.now() - start, toasts: [...seen] };
  `);
}

// An <img> in the preview is the only proof that the tool produced something:
// its natural size says the resize happened, an alpha probe says the cut-out is
// really transparent, and an edge-energy number says the result is not a blur.
const MEASURE_IMAGE = `
  const shown = [...document.querySelectorAll('img.preview-media')].map((el) => el).find((el) => el.complete && el.naturalWidth > 0);
  if (!shown) return { error: 'no preview image' };
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(400, shown.naturalWidth);
  canvas.height = Math.max(1, Math.round(canvas.width * shown.naturalHeight / shown.naturalWidth));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(shown, 0, 0, canvas.width, canvas.height);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  let transparent = 0, opaque = 0, edge = 0, samples = 0, luma = 0;
  const prev = new Float32Array(canvas.width * 3);
  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      const i = (y * canvas.width + x) * 4;
      if (data[i + 3] < 128) transparent += 1; else opaque += 1;
      luma += (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114);
      samples += 1;
      if (x > 0) {
        const j = i - 4;
        const d = Math.abs(data[i] - prev[0]) + Math.abs(data[i + 1] - prev[1]) + Math.abs(data[i + 2] - prev[2]);
        edge += d > 42 ? 1 : 0;
      }
      prev[0] = data[i]; prev[1] = data[i + 1]; prev[2] = data[i + 2];
    }
  }
  return {
    natural: shown.naturalWidth + 'x' + shown.naturalHeight,
    nw: shown.naturalWidth, nh: shown.naturalHeight,
    transparentShare: Number((transparent / Math.max(1, samples)).toFixed(3)),
    meanLuma: Math.round(luma / Math.max(1, samples)),
    edgeShare: Number((edge / Math.max(1, samples)).toFixed(3)),
    src: (shown.getAttribute('src') || '').slice(0, 42),
  };
`;

const MEASURE_VIDEO = `
  const clip = document.querySelector('video.preview-media');
  if (!clip) return { error: 'no preview video' };
  await new Promise((resolve) => {
    if (clip.readyState >= 1) resolve();
    else { clip.onloadedmetadata = resolve; setTimeout(resolve, 4000); }
  });
  return { natural: clip.videoWidth + 'x' + clip.videoHeight, vw: clip.videoWidth, vh: clip.videoHeight, duration: Number((clip.duration || 0).toFixed(2)) };
`;

async function probeImageSource(file) {
  const bytes = statSync(file).size;
  if (VIDEO_EXT.test(file)) return { bytes };
  // sharp's metadata() describes the stored pixels; EXIF rotation only shows up
  // once the pipeline has run, so the honest "before" size comes from the info
  // of an actual encode. Without this the app looks like it rotated a photo.
  const { info } = await sharp(file, { failOn: 'none' }).rotate().toBuffer({ resolveWithObject: true });
  return { bytes, w: info.width, h: info.height, channels: info.channels, hasAlpha: Boolean(info.hasAlpha) };
}

async function snapshotPreviewPng(run, tag) {
  return run(`
    const shown = document.querySelector('img.preview-media, video.preview-media');
    if (!shown) return null;
    const canvas = document.createElement('canvas');
    const w = Math.min(360, shown.naturalWidth || shown.videoWidth || 360);
    const h = Math.max(1, Math.round(w * (shown.naturalHeight || shown.videoHeight || 360) / (shown.naturalWidth || shown.videoWidth || 360)));
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(shown, 0, 0, w, h);
    return canvas.toDataURL('image/png').slice('data:image/png;base64,'.length);
  `).then((base64) => {
    if (!base64) return null;
    const out = join(OUTPUT_DIR, `${tag}.png`);
    writeFileSync(out, Buffer.from(base64, 'base64'));
    return out;
  });
}

const TESTS = [
  {
    tool: 'image-converter',
    route: 'image-converter',
    kind: 'convert',
    formats: ['WebP', 'JPG', 'PNG'],
    files: () => [SOURCES.flat, SOURCES.photo].filter(Boolean),
  },
  {
    tool: 'upscale-image',
    route: 'upscale-image',
    tag: 'upscale-image-flat',
    kind: 'image',
    file: () => SOURCES.flat,
    model: 'Lanczos',
    steps: [['Scale mode', 'By factor'], [null, '2×']],
    run: 'upscale (image|again)',
    done: "document.querySelector('.upscale-done')",
    tab: 'Result',
    seconds: 240,
  },
  {
    tool: 'upscale-image',
    route: 'upscale-image',
    tag: 'upscale-image-photo',
    kind: 'image',
    file: () => SOURCES.photo,
    model: 'Lanczos',
    steps: [['Scale mode', 'By size']],
    run: 'upscale (image|again)',
    done: "document.querySelector('.upscale-done')",
    tab: 'Result',
    seconds: 240,
  },
  {
    tool: 'remove-bg-image',
    route: 'remove-bg-image',
    kind: 'image',
    file: () => SOURCES.photo,
    model: 'Cut-out',
    steps: [['Background', 'Transparent']],
    run: 'remove (background|again)',
    done: "[...document.querySelectorAll('button')].some((el) => /^Save /.test((el.textContent || '').trim()) && !el.disabled)",
    tab: 'Subject',
    seconds: 240,
  },
  {
    tool: 'upscale-video',
    route: 'upscale-video',
    kind: 'video',
    file: () => SOURCES.video,
    model: 'Lanczos',
    run: 'upscale (video|again)',
    done: "document.querySelector('.upscale-done')",
    seconds: 420,
  },
];

export default async function enhance(run) {
  const chosen = TESTS.filter((test) => !ARGV_TOOL || test.tool.includes(ARGV_TOOL));
  const report = { sources: SOURCES, runs: [] };
  for (const test of chosen) {
    const row = { tool: test.tag || test.tool };
    const started = Date.now();
    try {
      if (test.kind === 'convert') {
        const files = test.files();
        if (!files.length) throw new Error('no images to convert');
        row.heading = await run(navTo(test.route));
        row.input = [];
        for (const file of files) row.input.push({ file: file.split(/[\\/]/).pop(), ...(await probeImageSource(file)) });
        const added = [];
        for (const file of files) {
          added.push(await dropFile(run, file, file.split(/[\\/]/).pop()));
        }
        row.drop = added;
        for (const format of test.formats) {
          const picked = await pickSegmented(run, null, format);
          const press = await pressRun(run, 'convert');
          if (press.error) throw new Error(`${format}: ${press.error} ${JSON.stringify(press.hints || '')}`);
          const task = await run(`
            const start = Date.now();
            while (Date.now() - start < 120000) {
              const rows = [...document.querySelectorAll('.row-item')].map((el) => (el.textContent || '').replace(/\\s+/g, ' ').trim());
              const done = rows.filter((text) => /\\d+\\s*[×x]\\s*\\d+/i.test(text) && /KB|MB|B\\b/.test(text));
              if (done.length && /Converted/.test(document.body.innerText || '')) {
                return { ok: true, ms: Date.now() - start, summary: (document.body.innerText.match(/\\d[\\d.]*\\s*[KM]?B\\s*→\\s*\\d[\\d.]*\\s*[KM]?B/) || [''])[0], items: done.slice(0, 6) };
              }
              const failed = [...document.querySelectorAll('.toast')].map((el) => (el.textContent || '').trim()).find((text) => /could not|failed|error/i.test(text));
              if (failed && Date.now() - start > 2500) return { ok: false, failed, ms: Date.now() - start };
              await new Promise((r) => setTimeout(r, 350));
            }
            return { ok: false, timedOut: true, ms: Date.now() - start, body: (document.body.innerText || '').slice(0, 220) };
          `);
          row[format.toLowerCase()] = { pick: picked, ms: task.ms, ok: task.ok, fail: task.failed || task.timedOut || null, summary: task.summary, items: task.items };
          if (!task.ok) throw new Error(`${format} convert failed: ${JSON.stringify(task)}`.slice(0, 300));
        }
      } else {
        const file = test.file();
        if (!file) throw new Error(`missing test file for ${row.tool}`);
        const tag = row.tool;
        row.heading = await run(navTo(test.route));
        row.clear = await run(clearPage);
        row.input = { file: file.split(/[\\/]/).pop(), ...(await probeImageSource(file)) };
        row.drop = await dropFile(run, file, file.split(/[\\/]/).pop());
        if (row.drop.error || row.drop.loaded === false) throw new Error(`drop: ${JSON.stringify(row.drop)}`.slice(0, 240));
        if (test.model) row.model = await pickModel(run, test.model);
        row.prefs = [];
        for (const [field, label] of test.steps || []) row.prefs.push(await pickSegmented(run, field, label));
        if (test.kind === 'video') row.pre = await run(MEASURE_VIDEO);
        const press = await pressRun(run, test.run);
        if (press.error) throw new Error(`${press.error} ${JSON.stringify(press.hints || '')}`);
        const task = await waitTask(run, test.seconds || 200, test.done);
        row.task = { ok: task.ok, ms: task.ms, progress: task.progress, fail: task.failed || task.idle || task.timedOut || null, toasts: task.toasts?.slice(0, 4) };
        if (test.kind === 'image') {
          row.view = await run(`
            const tab = [...document.querySelectorAll('button')].find((el) => (el.textContent || '').trim() === ${JSON.stringify(test.tab || 'Result')});
            if (!tab) return 'no ' + ${JSON.stringify(test.tab || 'Result')} + ' tab';
            if (tab.disabled) return ${JSON.stringify(test.tab || 'Result')} + ' tab disabled';
            tab.click();
            await new Promise((r) => setTimeout(r, 450));
            return 'showing ' + tab.textContent.trim();
          `);
          row.out = await run(MEASURE_IMAGE);
          row.shot = await snapshotPreviewPng(run, tag);
        } else {
          row.out = await run(MEASURE_VIDEO);
        }
        if (!task.ok) throw new Error(`task did not finish: ${JSON.stringify({ ...task, toasts: task.toasts?.slice(0, 3) })}`.slice(0, 320));
      }
    } catch (error) {
      row.error = String(error && error.message ? error.message : error).slice(0, 400);
    }
    row.wallMs = Date.now() - started;
    report.runs.push(row);
    console.log(JSON.stringify(row));
  }
  return report;
}
