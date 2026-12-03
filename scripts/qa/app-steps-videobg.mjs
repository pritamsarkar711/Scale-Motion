// Video Background Remover driven the way a person drives it: a real clip is
// dropped in, the model is installed through the picker's own Install button if
// it is missing, the run is started, and the finished clip is measured in the
// preview. Nothing here clicks Save, because Save opens an OS dialog.
//
//   node scripts/qa/app-drive.mjs scripts/qa/app-steps-videobg.mjs [model-name]

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;
const MODEL = process.argv[3] || 'ISNet Video Matte';

const DIRECTORIES = [
  join(homedir(), 'Downloads', 'app'),
  join(homedir(), 'Videos'),
  join(homedir(), 'Pictures', 'Camera Roll'),
  join(homedir(), 'Downloads'),
];

function videos() {
  return DIRECTORIES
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
    })
    .map((file) => ({ file, size: statSync(file).size }))
    .sort((a, b) => a.size - b.size);
}

const pick = `
  const trigger = document.querySelector('button.model-dropdown-trigger');
  if (!trigger) return 'no model dropdown';
  trigger.click();
  await new Promise((r) => setTimeout(r, 350));
  const options = [...document.querySelectorAll('[role=option]')];
  const hit = options.find((el) => (el.textContent || '').includes(${JSON.stringify(MODEL)}));
  if (!hit) { trigger.click(); return 'model not listed: ' + options.map((el) => (el.textContent || '').trim()).join('|'); }
  hit.click();
  await new Promise((r) => setTimeout(r, 400));
  return 'selected ' + (hit.textContent || '').trim();
`;

const installState = `
  const button = [...document.querySelectorAll('button')].find((el) => /^Install\\b/.test((el.textContent || '').trim()));
  if (button) { return { state: 'installable', label: button.textContent.trim() }; }
  const bar = document.querySelector('.model-install [role=progressbar]');
  if (bar) return { state: 'downloading', percent: Number(bar.getAttribute('aria-valuenow') || 0), detail: (document.querySelector('.model-install')?.textContent || '').trim().slice(0, 60) };
  const ready = Boolean(document.querySelector('.model-option.is-active .model-ready, .model-option.is-active svg.model-ready'));
  const run = [...document.querySelectorAll('button')].find((el) => /remove background|remove again/i.test((el.textContent || '').trim()));
  return { state: ready ? 'ready' : run && !run.disabled ? 'run-enabled' : 'waiting', runDisabled: run ? run.disabled : null };
`;

const clickInstall = `
  const button = [...document.querySelectorAll('button')].find((el) => /^Install\\b/.test((el.textContent || '').trim()));
  if (!button) return 'no install button';
  button.click();
  return 'install clicked: ' + button.textContent.trim();
`;

const setFps = `
  const group = [...document.querySelectorAll('[role=group]')].find((el) => {
    const id = el.getAttribute('aria-labelledby');
    return id && ((document.getElementById(id)?.textContent || '').trim() === 'Frame rate');
  });
  if (!group) return 'no frame rate group';
  const hit = [...group.querySelectorAll('button')].find((el) => (el.textContent || '').trim() === '24');
  if (!hit) return 'no 24 option';
  if (hit.disabled) return '24 disabled';
  hit.click();
  await new Promise((r) => setTimeout(r, 250));
  return 'fps 24';
`;

const pressRun = `
  const button = [...document.querySelectorAll('button')].find((el) => /remove background|remove again/i.test((el.textContent || '').trim()));
  if (!button) return { error: 'no run button' };
  if (button.disabled) return { error: 'run button disabled', hints: [...document.querySelectorAll('.tiny')].map((el) => (el.textContent || '').trim()).filter((text) => text && text.length < 90).slice(-4) };
  button.click();
  return { clicked: true };
`;

const taskState = `
  const bar = document.querySelector('[role=progressbar]');
  const text = (document.body.innerText || '').replace(/\\s+/g, ' ');
  const frame = (text.match(/Frame \\d+ of \\d+/) || [''])[0];
  const clip = document.querySelector('video.preview-media');
  const save = [...document.querySelectorAll('button')].find((el) => /^Save MP4$/.test((el.textContent || '').trim()));
  return {
    percent: bar ? Number(bar.getAttribute('aria-valuenow') || 0) : null,
    frame,
    stage: (text.match(/Matting|Preparing|Tracking the subject|Done|Stopped|Cancelled/) || [''])[0],
    failed: /could not be finished|could not be opened/i.test(text),
    saveEnabled: save ? !save.disabled : null,
    video: clip ? { w: clip.videoWidth, h: clip.videoHeight, duration: Number((clip.duration || 0).toFixed(2)) } : null,
  };
`;

async function dropClip(run, file) {
  const data = readFileSync(file).toString('base64');
  return run(`
    const input = document.querySelector('.dropzone input[type=file]') || document.querySelector('input[type=file]');
    if (!input) return { error: 'no file input' };
    const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (ch) => ch.charCodeAt(0));
    const file = new File([bytes], ${JSON.stringify(file.split(/[\\/]/).pop())}, { type: 'video/mp4' });
    const carrier = new DataTransfer();
    carrier.items.add(file);
    input.files = carrier.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    for (let i = 0; i < 60; i += 1) {
      await new Promise((r) => setTimeout(r, 200));
      const clip = document.querySelector('video.preview-media');
      if (clip && clip.videoWidth) return { loaded: true, w: clip.videoWidth, h: clip.videoHeight, duration: Number((clip.duration || 0).toFixed(2)), bytes: bytes.length };
    }
    return { loaded: false, body: (document.body.innerText || '').slice(0, 260) };
  `);
}

export default async function videoBg(run, context) {
  const delay = context?.delay ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const list = videos();
  if (!list.length) throw new Error('no clip to test with; expected an mp4 under Downloads or Videos');
  const clip = list[0];
  const report = { clip: { file: clip.file.split(/[\\/]/).pop(), mb: Math.round((clip.size / 1e6) * 10) / 10 }, steps: [] };
  const log = (entry) => {
    report.steps.push(entry);
    console.log(JSON.stringify(entry));
  };

  log({ step: 'nav', heading: await run(`
    for (let i = 0; i < 40 && !(document.querySelector('h1')?.textContent || '').trim(); i += 1) {
      location.hash = '#/app/remove-bg-video';
      await new Promise((r) => setTimeout(r, 600));
    }
    const heading = (document.querySelector('h1')?.textContent || '').trim();
    return heading || 'blank: ' + (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 200);
  `) });

  log({ step: 'drop', ...(await dropClip(run, clip.file)) });
  log({ step: 'model', value: await run(pick) });

  let state = await run(installState);
  log({ step: 'install-state', ...state });
  if (state.state === 'installable') {
    log({ step: 'install-click', value: await run(clickInstall) });
    const started = Date.now();
    let polls = 0;
    while (Date.now() - started < 12 * 60 * 1000) {
      await delay(5000);
      state = await run(installState);
      polls += 1;
      if (polls % 6 === 0 || (state.state !== 'downloading' && state.state !== 'waiting')) log({ step: 'download', ms: Date.now() - started, ...state });
      if (state.state === 'ready' || state.state === 'run-enabled') break;
    }
    log({ step: 'install-final', ms: Date.now() - started, ...state });
  }
  if (state.state !== 'ready' && state.state !== 'run-enabled') throw new Error(`model never became ready: ${JSON.stringify(state)}`);

  log({ step: 'fps', value: await run(setFps) });
  log({ step: 'run', value: await run(pressRun) });

  const started = Date.now();
  let last = null;
  const marks = [];
  while (Date.now() - started < 40 * 60 * 1000) {
    await delay(4000);
    last = await run(taskState);
    if (last.percent !== null) marks.push({ ms: Math.round((Date.now() - started) / 1000), percent: last.percent, frame: last.frame });
    if (last.saveEnabled === true || last.failed || last.stage === 'Done') break;
  }
  report.marks = marks.filter((_, index) => index % 5 === 0 || index === marks.length - 1);
  report.final = last;
  report.wallMs = Date.now() - started;
  if (!last) throw new Error('the run never reported any state');
  if (last.failed) throw new Error('the clip could not be finished (see page events)');
  if (last.saveEnabled !== true) throw new Error(`no result after ${Math.round(report.wallMs / 1000)} s: ${JSON.stringify(last)}`);
  return report;
}
