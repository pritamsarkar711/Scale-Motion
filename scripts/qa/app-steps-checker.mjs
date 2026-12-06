// Technical Checker, end to end inside the running desktop app.
//
//   node scripts/qa/app-drive.mjs scripts/qa/app-steps-checker.mjs
//
// Files are handed to the page the way the dropzone receives them (a DataTransfer
// on its own input), so nothing here bypasses the UI. The report is layout and
// copy measurement, not pixels: tiles must not collide, values must not be cut
// off, and the verdict column has to stay short enough to read in one screen.

const EPS = [
  '%!PS-Adobe-3.0 EPSF-3.0',
  '%%Creator: Scalmo Vector Studio',
  '%%BoundingBox: 0 0 3600 2400',
  '0 0 m 1200 900 l 2400 0 l h 0.1 0.4 0.9 setrgbcolor f',
  '%%End',
  '',
].join('\n');

const navTo = (route) => `
  location.hash = '#/app/${route}';
  for (let i = 0; i < 40 && !(document.querySelector('h1')?.textContent || '').trim(); i += 1) {
    await new Promise((r) => setTimeout(r, 200));
  }
  return (document.querySelector('h1')?.textContent || '').trim();
`;

/** A real JPEG at a chosen size, encoded by the renderer itself. */
const makeImage = (name, width, height) => `(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = ${width};
  canvas.height = ${height};
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  grad.addColorStop(0, '#2f6db3');
  grad.addColorStop(1, '#c8a24a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  return new File([blob], ${JSON.stringify(name)}, { type: 'image/jpeg' });
})()`;

export default async function steps(run) {
  const heading = await run(navTo('technical-checker'));

  const loaded = await run(`
    const files = [];
    files.push(${makeImage('large-photo.jpg', 4200, 3000)});
    files.push(${makeImage('tiny-photo.jpg', 400, 300)});
    files.push(new File([new TextEncoder().encode(${JSON.stringify(EPS)})], 'mark.eps', { type: 'application/postscript' }));
    files.push(new File([new TextEncoder().encode('just notes')], 'notes.txt', { type: 'text/plain' }));
    const opened = await Promise.all(files);
    const input = document.querySelector('.dropzone input[type=file]');
    if (!input) return { error: 'no dropzone input on ' + location.hash };
    const carrier = new DataTransfer();
    for (const file of opened) carrier.items.add(file);
    input.files = carrier.files;
    const started = performance.now();
    input.dispatchEvent(new Event('change', { bubbles: true }));
    for (let i = 0; i < 120 && document.querySelectorAll('.checker-row').length < opened.length; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
    }
    window.__checkerMs = Math.round(performance.now() - started);
    return {
      ms: window.__checkerMs,
      rows: [...document.querySelectorAll('.checker-row')].map((row) => (row.textContent || '').replace(/\\s+/g, ' ').trim()),
    };
  `);

  if (loaded.error) return { heading, ...loaded };

  const measured = await run(`
    const page = document.querySelector('.checker-page');
    const rects = [...page.querySelectorAll('.fit-tile')].map((el) => el.getBoundingClientRect());
    const clashes = [];
    for (let a = 0; a < rects.length; a += 1) {
      for (let b = a + 1; b < rects.length; b += 1) {
        const x = Math.min(rects[a].right, rects[b].right) - Math.max(rects[a].left, rects[b].left);
        const y = Math.min(rects[a].bottom, rects[b].bottom) - Math.max(rects[a].top, rects[b].top);
        if (x > 1 && y > 1) clashes.push([a, b, Math.round(x), Math.round(y)]);
      }
    }
    const clipped = [...page.querySelectorAll('*')]
      .filter((el) => el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible')
      .map((el) => el.className + ':' + (el.textContent || '').slice(0, 24) + ' in col ' + [...document.querySelectorAll('.tool-columns.swap > .stack')].indexOf(el.closest('.stack')) + ' @' + Math.round(el.getBoundingClientRect().width) + 'px');
    const tiles = [...page.querySelectorAll('.fit-tile:not(.is-static)')].map((tile) => ({
      state: [...tile.classList].find((name) => name.startsWith('is-')),
      name: (tile.textContent || '').trim(),
    }));
    const checks = [...page.querySelectorAll('.check-item')].map((row) => ({
      state: [...row.classList].find((name) => name.startsWith('is-')),
      text: (row.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 120),
    }));
    const aside = document.querySelectorAll('.tool-columns.swap > .stack')[1];
    return {
      tiles,
      clashes,
      clipped,
      checks,
      tilesCount: tiles.length,
      asidePx: Math.round(aside?.getBoundingClientRect().width ?? 0),
      tilePx: Math.round(document.querySelector('.fit-tile')?.getBoundingClientRect().width ?? 0),
      wordPx: Math.max(...[...page.querySelectorAll('.fit-tile .platform-word')].map((el) => Math.round(el.scrollWidth)), 0),
      words: (aside?.innerText || '').replace(/\\s+/g, ' ').trim().length,
      headline: (page.querySelector('.check-line')?.textContent || '').replace(/\\s+/g, ' ').trim(),
      caveats: [...page.querySelectorAll('.fit-line.is-note')].length,
    };
  `);

  const afterFail = await run(`
    const page = document.querySelector('.checker-page');
    const rows = [...page.querySelectorAll('.checker-row')];
    const refused = rows.find((row) => /refused/.test(row.textContent || ''));
    if (!refused) return { error: 'no refused row among ' + rows.length };
    refused.click();
    await new Promise((r) => setTimeout(r, 400));
    const tiles = [...page.querySelectorAll('.fit-tile:not(.is-static)')];
    const bad = tiles.find((tile) => tile.classList.contains('is-fail'));
    if (!bad) return { error: 'the refused file shows no failing platform' };
    bad.click();
    await new Promise((r) => setTimeout(r, 300));
    return {
      detail: (document.querySelector('.fit-detail')?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 240),
      lines: document.querySelectorAll('.fit-detail .fit-line').length,
      rows: [...page.querySelectorAll('.check-item.is-fail .check-line')].map((row) => (row.textContent || '').replace(/\\s+/g, ' ').trim()),
    };
  `);

  const problems = [];
  if (loaded.rows.length !== 4) problems.push(`${loaded.rows.length} rows for 4 files`);
  if (measured.tilesCount !== 8) problems.push(`${measured.tilesCount} platform tiles`);
  if (measured.clashes.length) problems.push(`tiles collide: ${JSON.stringify(measured.clashes)}`);
  if (measured.clipped.length) problems.push(`labels cut off: ${measured.clipped.join(' | ')}`);
  if (!afterFail.detail) problems.push('a refused platform shows no reason');
  if (measured.words > 1200) problems.push(`${measured.words} characters of prose in the verdict column`);
  if (problems.length) throw new Error('checker probe failed: ' + problems.join('; '));

  return { heading, loaded, measured, afterFail };
}
