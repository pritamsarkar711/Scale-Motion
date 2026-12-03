// Reproduction notes for the two reported Render bugs, executed inside the
// packaged-style desktop app (file:// origin).

const FRAGMENT =
  "<div style='width:640px;height:360px;background:#1f6feb;color:#fff;font:700 44px sans-serif'>Pasted card</div>";

const HOLDING =
  "<img src='http://10.255.255.1/dead.png' style='width:400px;height:240px'>" +
  "<div style='width:640px;height:360px;background:#111111;color:#ffffff'>Held reference</div>";

export default async function steps(run, { delay }) {
  const out = {};
  const phase = async (name, fn) => {
    try {
      out[name] = await fn();
    } catch (error) {
      out[name] = { failed: String(error && error.message || error).slice(0, 160) };
    }
  };

  const paste = (value) =>
    run(`
      const ta = document.querySelector('textarea');
      if (!ta) return 'no textarea on screen';
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, ${JSON.stringify(value)});
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return ta.value.length;
    `);

  const runState = () =>
    run(`
      const render = [...document.querySelectorAll('button')].find((b) => /Render MP4/.test(b.textContent));
      const notice = [...document.querySelectorAll('.notice')].map((n) => n.textContent.trim());
      return {
        hasTextarea: Boolean(document.querySelector('textarea')),
        hasRender: Boolean(render),
        renderDisabled: render ? render.disabled : null,
        notice,
        busy: /Rendering|Preparing|Laying out/.test(document.body.innerText),
      };
    `);

  await phase('origin', () => run('return { href: String(location.href), file: location.protocol === "file:" };'));

  await phase('navigate', async () => {
    await run('location.hash = "#/app/html-renderer/mp4"; return 1;');
    await delay(5000);
    return runState();
  });

  await phase('pasteFragment', async () => {
    await paste(FRAGMENT);
    await delay(5000);
    return runState();
  });

  await phase('preview', async () => {
    await run(`
      const preview = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Preview');
      if (!preview) return 'no preview toggle';
      preview.click();
      return 1;
    `);
    await delay(2500);
    return run(`
      const host = document.querySelector('.html-frame');
      const frame = document.querySelector('.html-frame-inner iframe');
      const stage = document.querySelector('.html-frame-stage');
      let painted = frame ? 'empty document' : 'no iframe';
      if (frame) {
        try {
          const inner = frame.contentDocument;
          painted = inner ? String(inner.body.innerText || inner.body.innerHTML).slice(0, 60) : 'inaccessible';
        } catch (error) { painted = 'blocked: ' + error.name; }
      }
      return {
        srcKind: frame ? (frame.getAttribute('srcdoc') ? 'srcdoc' : frame.getAttribute('src') ? 'blob' : 'none') : 'none',
        stage: stage ? [stage.clientWidth, stage.clientHeight] : null,
        hostText: host ? host.innerText.trim().slice(0, 40) : null,
        painted,
      };
    `);
  });

  await phase('holdingDocument', async () => {
    const before = Date.now();
    await paste(HOLDING);
    let state = null;
    for (let attempt = 0; attempt < 40; attempt++) {
      await delay(1000);
      state = await runState();
      if (state.renderDisabled === false) break;
    }
    return { waitedMs: Date.now() - before, ...state };
  });

  return out;
}
