// Why is the Video BG Remover run button still disabled after the weights
// landed on disk? This dumps the parts of the page and storage that decide it.
//
//   node scripts/qa/app-drive.mjs scripts/qa/app-steps-videobg-state.mjs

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

export default async function state(run) {
  const clip = smallestClip();
  const report = {};
  report.stored = await run(`
    const keys = Object.keys(localStorage).filter((k) => /model/i.test(k));
    return keys.reduce((acc, k) => ({ ...acc, [k]: (localStorage.getItem(k) || '').slice(0, 300) }), {});
  `);
  report.heading = await run(`
    for (let i = 0; i < 30 && !(document.querySelector('h1')?.textContent || '').trim(); i += 1) {
      location.hash = '#/app/remove-bg-video';
      await new Promise((r) => setTimeout(r, 500));
    }
    return (document.querySelector('h1')?.textContent || '').trim();
  `);
  if (clip) {
    const data = readFileSync(clip).toString('base64');
    report.drop = await run(`
      const input = document.querySelector('.dropzone input[type=file]') || document.querySelector('input[type=file]');
      if (!input) return { error: 'no file input' };
      const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (ch) => ch.charCodeAt(0));
      const file = new File([bytes], 'clip.mp4', { type: 'video/mp4' });
      const carrier = new DataTransfer();
      carrier.items.add(file);
      input.files = carrier.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      for (let i = 0; i < 50; i += 1) {
        await new Promise((r) => setTimeout(r, 200));
        const video = document.querySelector('video.preview-media');
        if (video && video.videoWidth) return { loaded: true, w: video.videoWidth, h: video.videoHeight, duration: Number((video.duration || 0).toFixed(2)) };
      }
      return { loaded: false };
    `);
  }
  report.model = await run(`
    const trigger = document.querySelector('button.model-dropdown-trigger');
    if (!trigger) return { error: 'no model dropdown' };
    const closed = (trigger.textContent || '').replace(/\\s+/g, ' ').trim();
    trigger.click();
    await new Promise((r) => setTimeout(r, 400));
    const options = [...document.querySelectorAll('[role=option]')].map((el) => ({
      text: (el.textContent || '').replace(/\\s+/g, ' ').trim(),
      selected: el.getAttribute('aria-selected') === 'true',
      ready: Boolean(el.querySelector('.model-ready')),
    }));
    const install = [...document.querySelectorAll('button')].find((el) => /^Install\\b/.test((el.textContent || '').trim()));
    const installArea = (document.querySelector('.model-install')?.textContent || '').replace(/\\s+/g, ' ').trim();
    trigger.click();
    await new Promise((r) => setTimeout(r, 200));
    return { closed, options, installLabel: install ? install.textContent.trim() : null, installArea };
  `);
  report.controls = await run(`
    const buttons = [...document.querySelectorAll('button')].map((el) => ({ text: (el.textContent || '').replace(/\\s+/g, ' ').trim(), disabled: el.disabled })).filter((entry) => entry.text);
    const run = buttons.find((entry) => /remove background|remove again/i.test(entry.text));
    return {
      run,
      save: buttons.find((entry) => /^Save MP4$/.test(entry.text)),
      hints: [...document.querySelectorAll('.tiny')].map((el) => (el.textContent || '').trim()).filter((text) => text && text.length < 120),
      toasts: [...document.querySelectorAll('.toast')].map((el) => (el.textContent || '').trim()),
      hasVideo: Boolean(document.querySelector('video.preview-media')),
      cardTitles: [...document.querySelectorAll('.card-head')].map((el) => (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60)),
    };
  `);
  return report;
}
