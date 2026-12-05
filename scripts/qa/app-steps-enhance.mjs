// The Enhance tools measured through the real desktop page: a file is dropped on
// each tool exactly like a user would, the run button is pressed, and the finished
// output is read back out of the preview and measured (dimensions, alpha, edge
// energy) rather than trusted from a log line. A row fails when the output did not
// grow, came out softer than a plain browser resize of the same bytes, or left the
// canvas opaque where a cut-out was promised — so a pass means the pixels moved as
// advertised.
//
//   node scripts/qa/app-drive.mjs scripts/qa/app-steps-enhance.mjs [tool-filter]
//
// A machine with no user media gets fixtures built here instead of a silent skip:
// a sharp chart from `sharp`, a product on a studio backdrop, and a short WebM
// recorded from a canvas. Where the material came from is recorded in the report,
// because a generated clip is not a holiday photo and a quality claim should say
// which one it rests on.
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
const FIXTURE_DIR = join('scripts', 'qa', 'fixtures');

const IMAGES = PICTURE_DIRS.flatMap((dir) => scan(dir, IMAGE_EXT, 8));
const VIDEOS = VIDEO_DIRS.flatMap((dir) => scan(dir, VIDEO_EXT, 8));

const FLAT = pick(IMAGES, /vector|flat|illustration|logo|art/i);
const SOURCES = {
  flat: FLAT,
  photo: pick(IMAGES.filter((file) => file !== FLAT && /\.(jpg|jpeg)$/i.test(file)), /img_|pxl_|dsc_|dji|\d{8}/i),
  video: smallest(VIDEOS),
};

/**
 * A machine with no user media used to report every raster row as a pass, because
 * a missing file was indistinguishable from a tool that worked. The suite builds
 * its own material instead: a synthetic image with hard edges, fine texture and a
 * smooth gradient, and a short WebM recorded from a canvas. A generated clip is
 * not a holiday photo, so the row records where its input came from.
 */
async function ensureFixtures(run) {
  const notes = [];
  if (!existsSync(FIXTURE_DIR)) mkdirSync(FIXTURE_DIR, { recursive: true });

  if ((!SOURCES.photo || !SOURCES.flat) && !existsSync(join(FIXTURE_DIR, 'synthetic-photo.jpg'))) {
    const w = 640;
    const h = 420;
    const raw = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 3;
        const block = (Math.floor(x / 24) + Math.floor(y / 24)) % 2;
        const base = block ? 208 : 30;
        const fine = (x + y) % 4 < 2 ? 24 : 0;
        const bar = x > w * 0.55 && x < w * 0.57 ? 70 : 0;
        raw[o] = Math.min(255, base + fine);
        raw[o + 1] = Math.min(255, Math.round(base * 0.82) + fine + Math.round((y / h) * 34));
        raw[o + 2] = Math.min(255, Math.round(base * 0.66) + bar);
      }
    }
    const base = sharp(raw, { raw: { width: w, height: h, channels: 3 } });
    writeFileSync(join(FIXTURE_DIR, 'synthetic-chart.png'), await base.clone().png().toBuffer());
    writeFileSync(join(FIXTURE_DIR, 'synthetic-photo.jpg'), await base.clone().jpeg({ quality: 88 }).toBuffer());
  }

  if (!existsSync(join(FIXTURE_DIR, 'synthetic-subject.png'))) {
    // A product-shaped subject on a plain studio backdrop is the one input the
    // built-in cut-out is allowed to solve, so the transparency assertion below
    // has something to be about. The busy fixtures cannot be: their borders are
    // textured, and the flood fill deliberately refuses to seed across an edge.
    const w = 640;
    const h = 420;
    const raw = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 3;
        const cx = x - w / 2;
        const cy = y - h / 2 - 6;
        const s = (Math.abs(cx) / 130) ** 4 + (Math.abs(cy) / 105) ** 4;
        if (s > 1) {
          const sweep = 250 - Math.round(((x / w - 0.5) ** 2 + (y / h - 0.5) ** 2) * 26);
          raw[o] = sweep - 2;
          raw[o + 1] = sweep - 1;
          raw[o + 2] = sweep;
        } else {
          const edge = s > 0.88 ? -46 : 0;
          const stripe = (x + y * 2) % 7 < 2 ? 18 : 0;
          raw[o] = Math.max(0, Math.min(255, 188 - Math.round((cy + 105) * 0.34) + edge + stripe));
          raw[o + 1] = Math.max(0, Math.min(255, 62 + Math.round((cx + 130) * 0.1) + edge));
          raw[o + 2] = Math.max(0, Math.min(255, 66 + Math.round((cy + 105) * 0.22) + edge + stripe));
        }
      }
    }
    writeFileSync(join(FIXTURE_DIR, 'synthetic-subject.png'), await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer());
  }

  if (!SOURCES.flat) SOURCES.flat = join(FIXTURE_DIR, 'synthetic-chart.png');
  if (!SOURCES.photo) SOURCES.photo = join(FIXTURE_DIR, 'synthetic-photo.jpg');
  SOURCES.subject = join(FIXTURE_DIR, 'synthetic-subject.png');
  SOURCES.syntheticImages = [SOURCES.flat, SOURCES.photo].every((file) => file && file.includes(FIXTURE_DIR));
  if (SOURCES.syntheticImages) notes.push('used synthetic raster fixtures (no user photos found)');

  if (!SOURCES.video) {
    const clip = join(FIXTURE_DIR, 'synthetic-clip.webm');
    if (!existsSync(clip)) {
      const base64 = await run(`
        const canvas = document.createElement('canvas');
        canvas.width = 320; canvas.height = 180;
        const ctx = canvas.getContext('2d');
        const draw = (t) => {
          ctx.fillStyle = '#101820'; ctx.fillRect(0, 0, 320, 180);
          for (let i = 0; i < 12; i++) {
            const x = (i * 26 + t * 40) % 340 - 10;
            ctx.fillStyle = i % 2 ? '#f2f4f6' : '#7fb2ff';
            ctx.fillRect(Math.round(x), 20 + ((i * 13) % 90), 9, 46);
          }
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
          ctx.beginPath();
          for (let x = 0; x <= 320; x += 4) ctx.lineTo(x, 140 + Math.sin((x + t * 120) / 14) * 16);
          ctx.stroke();
        };
        draw(0);
        const stream = canvas.captureStream(30);
        const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
        const chunks = [];
        recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
        recorder.start();
        const started = performance.now();
        while (performance.now() - started < 1100) {
          draw((performance.now() - started) / 1000);
          await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        recorder.stop();
        await stopped;
        const blob = new Blob(chunks, { type: 'video/webm' });
        const buffer = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < buffer.length; i += 0x8000) bin += String.fromCharCode.apply(null, buffer.subarray(i, i + 0x8000));
        return btoa(bin);
      `).catch((error) => {
        notes.push(`video fixture failed: ${String(error).slice(0, 120)}`);
        return null;
      });
      if (base64) writeFileSync(clip, Buffer.from(base64, 'base64'));
    }
    if (existsSync(clip)) {
      SOURCES.video = clip;
      SOURCES.syntheticVideo = true;
      notes.push('used a generated webm clip (no user video found)');
    }
  }
  return notes;
}

const ARGV_TOOL = process.argv[3];

/**
 * A packaged build starts signed out, and every tool page sits behind the
 * session gate, so the suite seeds the same local session object that
 * `scripts/qa/visual.mjs` seeds for the browser suite: Supabase's recovery only
 * needs the three token fields, and the entitlement falls back to the offline
 * licence when the cloud call fails. Nothing here touches a real account.
 */
const QA_USER = {
  id: 'qa-headless-reviewer',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'qa-headless@scalmo.local',
  email_confirmed_at: '2026-01-04T10:00:00.000Z',
  phone: '',
  confirmed_at: '2026-01-04T10:00:00.000Z',
  last_sign_in_at: new Date().toISOString(),
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: { full_name: 'QA Headless' },
  identities: [],
  created_at: '2026-01-04T10:00:00.000Z',
  updated_at: new Date().toISOString(),
  is_anonymous: false,
};

async function signIn(run) {
  const before = await run(`return { hash: location.hash, heading: (document.querySelector('h1')?.textContent || '').trim() };`);
  if (!/auth/i.test(before?.hash || '')) return { signedIn: true, at: before?.hash };
  await run(`
    localStorage.setItem('scale-motion.auth', JSON.stringify({
      access_token: 'headless-qa-access',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: 4102444800,
      refresh_token: 'headless-qa-refresh',
      user: ${JSON.stringify(QA_USER)},
    }));
    localStorage.setItem('scale-motion.license.v1', JSON.stringify({
      key: 'SCALMO-QA-HEADLESS',
      payload: { email: 'qa-headless@scalmo.local', plan: 'pro' },
    }));
    localStorage.setItem('scale-motion.scalmo.entitlement.v1', JSON.stringify({
      plan: 'LF',
      key: 'SCALMO-QA-HEADLESS',
      email: 'qa-headless@scalmo.local',
      expiresAt: null,
      admin: false,
      checkedAt: new Date().toISOString(),
    }));
    localStorage.setItem('scale-motion.settings.v1', JSON.stringify({
      onboardingDone: true,
      defaultExportDir: 'ask',
      jpegQuality: 95,
      analyticsOptOut: true,
      providers: {},
      customProviders: [],
    }));
    localStorage.setItem('scale-motion.models-prompt-dismissed.v1', 'true');
    location.hash = '#/app/media-upscaler/image';
    location.reload();
    return 1;
  `);
  const after = await run(`
    for (let i = 0; i < 40; i += 1) {
      const heading = (document.querySelector('h1')?.textContent || '').trim();
      if (heading && !/sign in|create account/i.test(heading)) return { heading, hash: location.hash };
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    return { heading: (document.querySelector('h1')?.textContent || '').trim(), hash: location.hash, stuck: true };
  `);
  if (after?.stuck) throw new Error(`could not reach a tool page after seeding the session: ${JSON.stringify(after)}`);
  return { signedIn: true, ...after };
}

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
    // Kept so the finished preview can be compared against a plain resize of the
    // same bytes at the same size, which is the only in-page quality reference
    // that does not depend on how the preview was downscaled for display.
    window.__qaSource = { base64: ${JSON.stringify(data)}, type: ${JSON.stringify(type)} };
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

// Edge energy read off a *downscaled* preview measures the downscaler, not the
// resampler, so it cannot tell a Lanczos pass from a soft one. This compares the
// finished pixels against a browser stretch of the same source bytes at the same
// final size, sampled from one fixed native-pixel window on both sides. Equal
// density means the ratio is the filter: below one, the shipped path is softer
// than what any <img> resize would have produced.
const QUALITY_PROBE = `
  const shown = [...document.querySelectorAll('img.preview-media')].find((el) => el.complete && el.naturalWidth > 0);
  if (!shown) return { error: 'no preview image' };
  if (!window.__qaSource) return { error: 'source bytes were not stashed for this drop' };
  const cw = Math.min(320, shown.naturalWidth);
  const ch = Math.min(320, shown.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const grad = () => {
    const data = ctx.getImageData(0, 0, cw, ch).data;
    let total = 0, n = 0;
    for (let y = 1; y < ch - 1; y += 1) {
      for (let x = 1; x < cw - 1; x += 1) {
        const i = (y * cw + x) * 4;
        for (let c = 0; c < 3; c += 1) {
          total += Math.abs(data[i + c] - data[i + c - 4]) + Math.abs(data[i + c] - data[i + c + cw * 4]);
        }
        n += 1;
      }
    }
    return Number((total / Math.max(1, n)).toFixed(4));
  };
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(window.__qaSource.base64), (c) => c.charCodeAt(0))], { type: window.__qaSource.type }));
  const sw = Math.max(1, Math.round(cw * bitmap.width / shown.naturalWidth));
  const sh = Math.max(1, Math.round(ch * bitmap.height / shown.naturalHeight));
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, sw, sh, 0, 0, cw, ch);
  const stretchGrad = grad();
  ctx.clearRect(0, 0, cw, ch);
  ctx.drawImage(shown, 0, 0, cw, ch, 0, 0, cw, ch);
  const resultGrad = grad();
  bitmap.close();
  return { window: cw + 'x' + ch, sourceCrop: sw + 'x' + sh, resultGrad, stretchGrad, ratio: Number((resultGrad / Math.max(0.0001, stretchGrad)).toFixed(3)) };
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

// The converter keeps no per-row status element worth selecting, so completion is
// read from the text it renders: a "Done · 78.0 KB" line per input plus the byte
// total in the header.
const SNAPSHOT_LINES = `
  const lines = (document.body.innerText || '').split('\\n').map((t) => t.trim()).filter(Boolean);
  const done = lines.filter((t) => /^Done\\b/.test(t) && /\\d+(?:\\.\\d+)?\\s*[KM]?B\\b/.test(t));
  const summary = (document.body.innerText.match(/\\d[\\d.]*\\s*[KM]?B\\s*→\\s*\\d[\\d.]*\\s*[KM]?B/) || [''])[0];
`;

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
    assertDetail: true,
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
    assertDetail: true,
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
    // A studio-backdrop fixture, on purpose: the built-in cut-out seeds a flood
    // fill from the border and stops at a strong edge, so it is only expected to
    // solve a plain backdrop. A busy photo genuinely has no answer here, and a
    // row that asserted transparency on one would only prove the fixture wrong.
    file: () => SOURCES.subject,
    model: 'Cut-out',
    steps: [['Background', 'Transparent']],
    assertMatte: true,
    run: 'remove (background|again)',
    done: "[...document.querySelectorAll('button')].some((el) => /^Save /.test((el.textContent || '').trim()) && !el.disabled)",
    tab: 'Subject',
    seconds: 240,
  },
  {
    tool: 'remove-bg-image',
    route: 'remove-bg-image',
    tag: 'remove-bg-image-busy',
    kind: 'image',
    // The mirror of the row above: on a border the fill cannot seed, the tool is
    // allowed to fail but not to pretend. A pass here means the page said so.
    file: () => SOURCES.photo,
    model: 'Cut-out',
    steps: [['Background', 'Transparent']],
    expectNoBackdrop: true,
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
  const notes = await ensureFixtures(run);
  const auth = await signIn(run);
  const chosen = TESTS.filter((test) => !ARGV_TOOL || test.tool.includes(ARGV_TOOL));
  const report = { auth, sources: SOURCES, notes, runs: [] };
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
          const before = await run(`${SNAPSHOT_LINES} return JSON.stringify({ done, summary });`);
          const press = await pressRun(run, 'convert');
          if (press.error) throw new Error(`${format}: ${press.error} ${JSON.stringify(press.hints || '')}`);
          const task = await run(`
            const wanted = ${files.length};
            const start = Date.now();
            while (Date.now() - start < 120000) {
              ${SNAPSHOT_LINES}
              // Rows from the previous format also read "Done", so a pass has to
              // show a finished list that differs from the one taken before press.
              if (done.length >= wanted && summary && JSON.stringify({ done, summary }) !== ${JSON.stringify(before)}) {
                return { ok: true, ms: Date.now() - start, summary, items: done.slice(0, 6) };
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
        if (test.assertDetail || test.assertMatte) row.pre = await run(MEASURE_IMAGE);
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
        // The tool is allowed to fail its own measurement: a run that reports
        // success while the preview still shows the input size is a bug, not a
        // pass, and that is exactly what this suite used to record.
        if (test.assertDetail) {
          if (!row.out || row.out.error) throw new Error(`no measurable output: ${JSON.stringify(row.out)}`);
          if (!(row.out.nw > row.pre.nw)) throw new Error(`output did not grow: ${row.pre.natural} -> ${row.out.natural}`);
          if (Math.abs(row.out.meanLuma - row.pre.meanLuma) > 12) throw new Error(`brightness drifted: ${row.pre.meanLuma} -> ${row.out.meanLuma}`);
          row.quality = await run(QUALITY_PROBE);
          if (row.quality.error) throw new Error(`quality probe: ${row.quality.error}`);
          if (!(row.quality.ratio >= 0.9)) throw new Error(`output softer than a browser stretch: ${JSON.stringify(row.quality)}`);
        }
        if (test.assertMatte) {
          if (!row.out || row.out.error) throw new Error(`no measurable cut-out: ${JSON.stringify(row.out)}`);
          if (!(row.out.transparentShare > 0.4)) throw new Error(`backdrop left opaque: ${JSON.stringify(row.out)}`);
          if (!(row.out.nw > 0 && (1 - row.out.transparentShare) > 0.05)) throw new Error(`subject erased too: ${JSON.stringify(row.out)}`);
        }
        if (test.expectNoBackdrop) {
          if (!row.out || row.out.error) throw new Error(`no measurable cut-out: ${JSON.stringify(row.out)}`);
          row.backdropWarning = await run(`
            return {
              shown: /no clear backdrop was found/i.test(document.body.innerText || ''),
              body: (document.body.innerText || '').split('\\n').map((t) => t.trim()).filter((t) => /backdrop/i.test(t)).slice(0, 3),
            };
          `);
          if (!row.backdropWarning.shown) throw new Error(`silent no-op: ${JSON.stringify({ out: row.out, ...row.backdropWarning })}`);
        }
        if (test.kind === 'video') {
          if (!row.out || row.out.error) throw new Error(`no measurable clip: ${JSON.stringify(row.out)}`);
          if (!(row.out.vw > row.pre.vw)) throw new Error(`clip did not grow: ${row.pre.natural} -> ${row.out.natural}`);
          if (Math.abs(row.out.duration - row.pre.duration) > 0.6) throw new Error(`clip length changed: ${row.pre.duration}s -> ${row.out.duration}s`);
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
