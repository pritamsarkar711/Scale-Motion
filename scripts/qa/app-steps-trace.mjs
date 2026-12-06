// Image to Vector measured through the real desktop page: every source image is
// dropped into the tool exactly like a user would, then the SVG that lands in
// Preview is counted, named and checked for geometry damage.
//
//   node scripts/qa/app-drive.mjs scripts/qa/app-steps-trace.mjs
//
// Sources come from the machine's own pictures folder when present so the test
// runs on real camera JPEG and PNG files rather than synthetic ramps.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

const OUTPUT_DIR = join('vector-audit', 'trace');
const IMAGE_EXT = /\.(jpe?g|png|webp)$/i;

/** Every real picture the machine has, in a stable order, capped per folder. */
function collect(dir, limit) {
  try {
    return readdirSync(dir)
      .filter((name) => IMAGE_EXT.test(name))
      .sort()
      .slice(0, limit)
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

const PRESETS = ['photo', 'balanced', 'logo', 'line', 'detailed'];

const CANDIDATES = [
  ...collect(join(homedir(), 'Downloads'), 2),
  ...collect(join(homedir(), 'Pictures'), 3),
  ...collect(join(homedir(), 'Pictures', 'Screenshots'), 2),
  join('public', 'app-art.webp'),
]
  .filter((file, index, all) => all.indexOf(file) === index)
  .flatMap((file, index) =>
    [index === 0 ? 'photo' : 'clean', PRESETS[index % PRESETS.length]]
      .filter((preset, position, list) => list.indexOf(preset) === position)
      .map((preset) => ({
        file,
        type: /\.png$/i.test(file) ? 'image/png' : /\.webp$/i.test(file) ? 'image/webp' : 'image/jpeg',
        preset,
      })),
  );

mkdirSync(OUTPUT_DIR, { recursive: true });

const sources = CANDIDATES.filter((entry) => existsSync(entry.file)).filter((entry) => !process.argv[3] || entry.file.includes(process.argv[3]));
if (!sources.length) throw new Error('no readable test images; expected a JPG or PNG under the Pictures folder');

const PRESET_LABELS = {
  logo: 'Logo',
  line: 'Line art',
  clean: 'Clean',
  product: 'Product cut-out',
  balanced: 'Balanced',
  detailed: 'Detailed',
  photo: 'Photo',
};

async function gotoTool(run) {
  return run(`
    const heading = () => (document.querySelector('h1')?.textContent || '').trim();
    const nav = () => [...document.querySelectorAll('a,button')].filter((el) => (el.textContent || '').trim().length > 2);
    if (!heading().includes('Image to Vector')) {
      location.hash = '#/app/image-to-vector';
      await new Promise((r) => setTimeout(r, 900));
    }
    let opened = false;
    for (let attempt = 0; attempt < 40 && !opened; attempt += 1) {
      if (heading().includes('Image to Vector')) { opened = true; break; }
      const hit = nav().find((el) => /image\\s*to\\s*vector/i.test((el.textContent || '').trim()));
      if (hit) { hit.click(); await new Promise((r) => setTimeout(r, 700)); continue; }
      await new Promise((r) => setTimeout(r, 700));
    }
    if (opened) return 'opened';
    return 'stuck: heading=' + JSON.stringify(heading()) + ' nav=' + nav().slice(0, 30).map((el) => (el.textContent || '').trim().slice(0, 22)).join('|') + ' body=' + JSON.stringify((document.body.innerText || '').slice(0, 200));
  `);
}

async function pickPreset(run, key) {
  return run(`
    const label = ${JSON.stringify(PRESET_LABELS[key])};
    const trigger = document.querySelector('button[aria-label="Vector preset"]');
    if (!trigger) return 'no preset control';
    const current = (trigger.querySelector('.icon-select-value')?.textContent || '').trim();
    if (current === label) return 'already ' + label;
    trigger.click();
    await new Promise((r) => setTimeout(r, 300));
    const option = [...document.querySelectorAll('[data-index]')].find((el) => (el.textContent || '').trim().startsWith(label));
    if (!option) { trigger.click(); return 'menu had no ' + label; }
    option.click();
    await new Promise((r) => setTimeout(r, 300));
    return 'set ' + label + ' (was ' + current + ')';
  `);
}

async function dropImage(run, entry, tag) {
  const data = readFileSync(entry.file).toString('base64');
  return run(`
    const clear = [...document.querySelectorAll('button')].find((el) => (el.textContent || '').trim() === 'Clear');
    if (clear) { clear.click(); await new Promise((r) => setTimeout(r, 350)); }
    let input = document.querySelector('input[type=file]');
    if (!input) {
      // A trace that ran away leaves the page mid-task; only a reload clears it.
      location.reload();
      await new Promise((r) => setTimeout(r, 4000));
      location.hash = '#/app/image-to-vector';
      await new Promise((r) => setTimeout(r, 1500));
      input = document.querySelector('input[type=file]');
      if (!input) return { error: 'no file input even after reload' };
    }
    const bytes = Uint8Array.from(atob(${JSON.stringify(data)}), (ch) => ch.charCodeAt(0));
    const file = new File([bytes], ${JSON.stringify(tag)}, { type: ${JSON.stringify(entry.type)} });
    const carrier = new DataTransfer();
    carrier.items.add(file);
    input.files = carrier.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 700));
    const size = [...document.querySelectorAll('span')].map((el) => (el.textContent || '').trim()).find((text) => /^\\d+×\\d+ px$/.test(text));
    return { loaded: Boolean(document.querySelector('.trace-stage, .svg-preview')), size: size || null };
  `);
}

async function traceAndWait(run, seconds) {
  return run(`
    const start = Date.now();
    const button = [...document.querySelectorAll('button')].find((el) => /trace image/i.test(el.textContent || ''));
    if (!button) return { error: 'no Trace image button; gate=' + (document.body.innerText.match(/upgrade|sign in|credit/i) || ['none'])[0] };
    if (button.disabled) return { error: 'Trace image button disabled' };
    button.click();
    let stage = '';
    while (Date.now() - start < ${seconds * 1000}) {
      const preview = document.querySelector('.svg-preview');
      if (preview && preview.innerHTML.includes('<path')) return { ms: Date.now() - start, svg: preview.innerHTML, stage };
      const stageText = (document.body.innerText || '').match(/Separating colours|Fitting curves|Finishing paths|Reading colours|Tracing contours|Merging colour layers|Separating elements/);
      if (stageText) stage = stageText[0];
      await new Promise((r) => setTimeout(r, 400));
    }
    const failing = [...document.querySelectorAll('.card-body,div')].map((el) => (el.textContent || '').trim()).find((text) => /could not|failed|error/i.test(text) && text.length < 200);
    return { error: 'timed out', stage, failing: failing || null, ms: Date.now() - start };
  `);
}

function measure(svgText, docWidth, docHeight) {
  const groups = [...svgText.matchAll(/<path id="shape-\d+" d="([^"]*)" fill="([^"]*)"([^>]*?)(?:\/>|><\/path>|><title>([^<]*)<\/title><\/path>)/g)];
  const paths = groups.map((match) => match[1]);
  const names = groups.map((match) => match[4] || '');
  const fills = groups.map((match) => match[2] || '');
  const nan = paths.filter((d) => /NaN|Infinity|undefined/.test(d)).length;
  const curved = paths.filter((d) => /[CcSsQqTt]/.test(d)).length;
  const subpaths = paths.map((d) => (d.match(/[Mm]/g) || []).length);
  const merged = subpaths.filter((count) => count > 40).length;
  const anchors = paths.map((d) => (d.match(/[MLC]/g) || []).length);
  const sorted = anchors.slice().sort((a, b) => a - b);
  const areas = paths.map((d) => {
    const nums = d.match(/-?\d+(?:\.\d+)?/g);
    if (!nums) return 0;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i + 1 < nums.length; i += 2) {
      const x = Number(nums[i]);
      const y = Number(nums[i + 1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    if (!Number.isFinite(minX)) return 0;
    return (maxX - minX) * (maxY - minY);
  });
  const canvas = Math.max(1, docWidth * docHeight);
  const tiny = areas.filter((area) => area < canvas * 0.000004).length;
  const small = areas.filter((area) => area < canvas * 0.00012).length;
  return {
    shapes: groups.length,
    named: names.filter((name) => name).length,
    uniqueNames: new Set(names.filter(Boolean)).size,
    colours: new Set(fills.filter(Boolean)).size,
    nan,
    curvedShare: groups.length ? Number((curved / groups.length).toFixed(3)) : 0,
    maxSubpaths: subpaths.length ? Math.max(...subpaths) : 0,
    merged,
    tiny,
    tinyShare: groups.length ? Number((tiny / groups.length).toFixed(3)) : 0,
    smallShare: groups.length ? Number((small / groups.length).toFixed(3)) : 0,
    anchorsTotal: anchors.reduce((sum, value) => sum + value, 0),
    anchorsMedian: sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0,
    jaggedShare: groups.length ? Number((anchors.filter((value) => value > 140).length / groups.length).toFixed(3)) : 0,
    generator: (svgText.match(/generator: ([^<]+)/) || ['', 'unknown'])[1],
    svgKB: Math.round(svgText.length / 1024),
  };
}

export default async function steps(run) {
  const nav = await gotoTool(run);
  const report = { nav, images: [] };
  if (!nav.startsWith('opened')) return report;
  for (const entry of sources) {
    const tag = `${entry.preset}-${entry.file.split(/[\\/]/).pop()}`;
    const row = { tag, preset: entry.preset };
    try {
      await sharp(entry.file, { failOn: 'none' }).rotate().resize(440, 440, { fit: 'inside' }).png().toFile(join(OUTPUT_DIR, `${tag}.source.png`));
      row.drop = await dropImage(run, entry, tag);
      if (row.drop.error) throw new Error(row.drop.error);
      row.presetResult = await pickPreset(run, entry.preset);
      const trace = await traceAndWait(run, 120);
      row.traceMs = trace.ms;
      if (trace.error) throw new Error(`${trace.error} ${trace.stage || ''} ${trace.failing || ''}`.trim());
      const viewBox = trace.svg.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/);
      Object.assign(row, measure(trace.svg, Number(viewBox?.[1] || 1000), Number(viewBox?.[2] || 1000)));
      writeFileSync(join(OUTPUT_DIR, `${tag}.svg`), trace.svg);
      await sharp(Buffer.from(trace.svg)).resize(440, 440, { fit: 'inside', background: { r: 255, g: 255, b: 255, alpha: 1 } }).png().toFile(join(OUTPUT_DIR, `${tag}.vector.png`));
    } catch (error) {
      row.error = String(error && error.message ? error.message : error).slice(0, 220);
    }
    report.images.push(row);
    console.log(JSON.stringify(row));
  }
  return report;
}
