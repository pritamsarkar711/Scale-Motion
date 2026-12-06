// Why does the Line art preset erase a coloured illustration? The same file is
// traced twice, once with background removal on and once off, so the two
// suspects — the border pass and the two-colour cluster — can be told apart.
//
//   node scripts/qa/app-drive.mjs scripts/qa/app-steps-line.mjs

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const FILE = join(homedir(), 'Pictures', 'Make_flat_Christmas_rat_vector_36f4c2cc.jpg');
if (!existsSync(FILE)) throw new Error(`missing ${FILE}`);

const SUMMARY = `
  const preview = document.querySelector('.svg-preview');
  if (!preview) return { error: 'no preview' };
  const svg = preview.innerHTML;
  const groups = [...svg.matchAll(/<path[^>]*? d="([^"]*)"[^>]*? fill="([^"]*)"[^>]*?(?:\\/>|><\\/path>|><title>([^<]*)<\\/title><\\/path>)/g)];
  const area = (d) => {
    const nums = d.match(/-?[\\d.]+/g) || [];
    let a = Infinity, b = -Infinity, c = Infinity, e = -Infinity;
    for (let i = 0; i + 1 < nums.length; i += 2) { a = Math.min(a, +nums[i]); b = Math.max(b, +nums[i]); c = Math.min(c, +nums[i + 1]); e = Math.max(e, +nums[i + 1]); }
    return (b - a) * (e - c);
  };
  const viewBox = svg.match(/viewBox="0 0 ([\\d.]+) ([\\d.]+)"/);
  const canvas = Number(viewBox[1]) * Number(viewBox[2]);
  return {
    shapes: groups.length,
    fills: groups.map((g) => g[2]).filter((value, index, all) => all.indexOf(value) === index),
    biggest: groups.map((g) => ({ name: g[3] || 'unnamed', fill: g[2], share: Number((area(g[1]) / canvas).toFixed(4)) })).sort((x, y) => y.share - x.share).slice(0, 6),
  };
`;

async function trace(run, data) {
  return run(`
    const input = document.querySelector('input[type=file]');
    if (!input) return { error: 'no file input' };
    const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (ch) => ch.charCodeAt(0));
    const carrier = new DataTransfer();
    carrier.items.add(new File([bytes], 'line.jpg', { type: 'image/jpeg' }));
    input.files = carrier.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 800));
    const trigger = document.querySelector('button[aria-label="Vector preset"]');
    trigger.click();
    await new Promise((r) => setTimeout(r, 250));
    [...document.querySelectorAll('[data-index]')].find((el) => (el.textContent || '').trim().startsWith('Line art')).click();
    await new Promise((r) => setTimeout(r, 250));
    const button = [...document.querySelectorAll('button')].find((el) => /trace image/i.test(el.textContent || ''));
    button.click();
    const start = Date.now();
    while (Date.now() - start < 90000) {
      if (document.querySelector('.svg-preview')?.innerHTML.includes('<path')) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    ${SUMMARY}
  `);
}

export default async function steps(run) {
  const data = readFileSync(FILE).toString('base64');
  const report = {};
  report.withBorderRemoval = await trace(run, data);
  // Flip the Cleanup switch, which invalidates the document, then trace again.
  report.toggled = await run(`
    const label = [...document.querySelectorAll('label,div,span')].find((el) => (el.textContent || '').trim() === 'Remove background');
    const control = label?.closest('.card-body')?.querySelector('button[role=switch], input[type=checkbox]') || label?.querySelector('button[role=switch], input[type=checkbox]');
    if (!control) return 'no switch';
    control.click();
    await new Promise((r) => setTimeout(r, 400));
    return 'checked=' + String(control.getAttribute('aria-checked') ?? control.checked);
  `);
  report.withoutBorderRemoval = await trace(run, data);
  return report;
}
