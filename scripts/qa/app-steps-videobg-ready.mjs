// Does the run button enable the moment an install completes, without the user
// having to leave the page? The weights are already on disk here, so the
// install short-circuits and the test is about the reactive readiness path.
//
//   node scripts/qa/app-drive.mjs scripts/qa/app-steps-videobg-ready.mjs

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;

function smallestClip() {
  const files = [join(homedir(), 'Downloads', 'app'), join(homedir(), 'Downloads'), join(homedir(), 'Videos')]
    .flatMap((dir) => {
      try {
        return readdirSync(dir).filter((name) => VIDEO_EXT.test(name)).map((name) => join(dir, name));
      } catch {
        return [];
      }
    })
    .filter((file) => {
      try {
        return statSync(file).size > 20_000;
      } catch {
        return false;
      }
    });
  return files.sort((a, b) => statSync(a).size - statSync(b).size)[0] || null;
}

async function waitH1(run, wants) {
  for (let i = 0; i < 40; i += 1) {
    const heading = await run(`return (document.querySelector('h1')?.textContent || '').trim();`);
    if (heading === wants) return heading;
    await run(`location.hash = '#/app/remove-bg-video'; return 1;`);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`page never reached ${wants}`);
}

export default async function ready(run) {
  const steps = [];
  const log = (entry) => steps.push(entry);
  const clip = smallestClip();
  if (!clip) throw new Error('no clip to test with');
  await run(`location.hash = '#/app/remove-bg-video'; return 1;`);
  await waitH1(run, 'Video BG Remover');

  log({ step: 'wipe', value: await run(`localStorage.setItem('scale-motion.models-installed.v1', '{}'); setTimeout(() => location.reload(), 60); return 'cleared and reloading';`) });
  await new Promise((r) => setTimeout(r, 2500));
  log({ step: 'reload', value: await waitH1(run, 'Video BG Remover') });

  const data = readFileSync(clip).toString('base64');
  log({
    step: 'drop',
    value: await run(`
      const input = document.querySelector('.dropzone input[type=file]') || document.querySelector('input[type=file]');
      if (!input) return { error: 'no file input' };
      const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (ch) => ch.charCodeAt(0));
      const file = new File([bytes], 'clip.mp4', { type: 'video/mp4' });
      const carrier = new DataTransfer();
      carrier.items.add(file);
      input.files = carrier.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      for (let i = 0; i < 60; i += 1) {
        await new Promise((r) => setTimeout(r, 200));
        const video = document.querySelector('video.preview-media');
        if (video && video.videoWidth) return { loaded: true, w: video.videoWidth, h: video.videoHeight };
      }
      return { loaded: false };
    `),
  });

  log({
    step: 'before',
    value: await run(`
      const run = [...document.querySelectorAll('button')].find((el) => /remove background|remove again/i.test((el.textContent || '').trim()));
      const stored = localStorage.getItem('scale-motion.models-installed.v1');
      return { disabled: run ? run.disabled : null, stored };
    `),
  });

  const install = await run(`
    const trigger = document.querySelector('button.model-dropdown-trigger');
    trigger.click();
    await new Promise((r) => setTimeout(r, 400));
    const option = [...document.querySelectorAll('[role=option]')].find((el) => /isnet/i.test(el.textContent || ''));
    option?.click();
    await new Promise((r) => setTimeout(r, 400));
    const button = [...document.querySelectorAll('button')].find((el) => /^Install\\b/.test((el.textContent || '').trim()));
    if (!button) return { error: 'no install button', trigger: (trigger.textContent || '').trim() };
    const label = button.textContent.trim();
    button.click();
    return { label };
  `);
  log({ step: 'install', value: install });

  const started = Date.now();
  for (let i = 0; i < 300; i += 1) {
    const state = await run(`
      const run = [...document.querySelectorAll('button')].find((el) => /remove background|remove again/i.test((el.textContent || '').trim()));
      const stored = localStorage.getItem('scale-motion.models-installed.v1') || '';
      const bar = document.querySelector('[role=progressbar]');
      return { disabled: run ? run.disabled : null, installed: stored.includes('video-isnet'), percent: bar ? bar.getAttribute('aria-valuenow') : null };
    `);
    if (!state.disabled) {
      log({ step: 'enabled', ms: Date.now() - started, value: state });
      return { enabledAfterMs: Date.now() - started, install, state, steps };
    }
    if (i % 30 === 29) log({ step: 'waiting', ms: Date.now() - started, value: state });
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { enabledAfterMs: null, install, steps, error: 'run button never enabled after install' };
}
