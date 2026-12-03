// Weights on disk but the stored "installed" list is gone - a cleared cache, or a
// session killed mid-download. The tool should open ready to run.
//
//   node scripts/qa/app-drive.mjs scripts/qa/app-steps-videobg-reconcile.mjs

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

async function waitH1(run) {
  for (let i = 0; i < 40; i += 1) {
    const heading = await run(`return (document.querySelector('h1')?.textContent || '').trim();`);
    if (heading === 'Video BG Remover') return heading;
    await run(`location.hash = '#/app/remove-bg-video'; return 1;`);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('page never reached Video BG Remover');
}

export default async function reconcile(run) {
  const clip = smallestClip();
  if (!clip) throw new Error('no clip to test with');
  const steps = [];
  const log = (entry) => {
    steps.push(entry);
    console.log(JSON.stringify(entry));
  };

  await run(`location.hash = '#/app/remove-bg-video'; return 1;`);
  log({ step: 'nav', value: await waitH1(run) });
  log({
    step: 'wipe',
    value: await run(`
      const had = localStorage.getItem('scale-motion.models-installed.v1');
      localStorage.setItem('scale-motion.models-installed.v1', '{}');
      setTimeout(() => location.reload(), 60);
      return { had: (had || '').slice(0, 120) };
    `),
  });
  await new Promise((r) => setTimeout(r, 2500));
  log({ step: 'reload', value: await waitH1(run) });

  const data = readFileSync(clip).toString('base64');
  log({
    step: 'drop',
    value: await run(`
      const input = document.querySelector('.dropzone input[type=file]') || document.querySelector('input[type=file]');
      if (!input) return { error: 'no file input' };
      const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (ch) => ch.charCodeAt(0));
      const carrier = new DataTransfer();
      carrier.items.add(new File([bytes], 'clip.mp4', { type: 'video/mp4' }));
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
    step: 'state',
    value: await run(`
      const run = [...document.querySelectorAll('button')].find((el) => /remove background|remove again/i.test((el.textContent || '').trim()));
      const trigger = document.querySelector('button.model-dropdown-trigger');
      trigger.click();
      await new Promise((r) => setTimeout(r, 400));
      const active = [...document.querySelectorAll('[role=option]')].find((el) => el.getAttribute('aria-selected') === 'true');
      const ready = Boolean(active && active.querySelector('.model-ready'));
      trigger.click();
      return {
        runDisabled: run ? run.disabled : null,
        model: (active?.textContent || '').replace(/\\s+/g, ' ').trim(),
        readyIcon: ready,
        stored: (localStorage.getItem('scale-motion.models-installed.v1') || '').slice(0, 160),
        installButtonShown: [...document.querySelectorAll('button')].some((el) => /^Install\\b/.test((el.textContent || '').trim())),
      };
    `),
  });
  return { steps };
}
