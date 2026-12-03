// Decides, inside the running desktop app, whether a blob-url iframe paints and
// whether revoking a media blob URL while it loads empties the element. Both
// are the mechanisms behind "HTML to MP4 produces no video" and a blank Preview.

const DOC =
  '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
  "<div style='width:300px;height:160px;background:#c00;color:#fff'>blob marker</div></body></html>";

export default async function steps(run) {
  return run(`
    function frame(mode) {
      return new Promise((resolve) => {
        const el = document.createElement('iframe');
        el.setAttribute('sandbox', 'allow-same-origin');
        el.style.cssText = 'position:fixed;left:-6000px;top:0;width:600px;height:400px;border:0;';
        let settled = false;
        const finish = (how) => {
          if (settled) return;
          settled = true;
          let text = '';
          try { text = el.contentDocument ? el.contentDocument.body.innerText.trim().slice(0, 30) : 'no doc'; }
          catch (error) { text = 'blocked ' + error.name; }
          resolve({ mode, how, text });
          el.remove();
        };
        el.addEventListener('load', () => finish('load'), { once: true });
        el.addEventListener('error', () => finish('error'), { once: true });
        window.setTimeout(() => finish('timeout'), 5000);
        const parts = ${JSON.stringify([DOC])};
        const url = URL.createObjectURL(new Blob(parts, { type: 'text/html' }));
        if (mode === 'blob') el.src = url; else el.srcdoc = parts[0];
        document.body.appendChild(el);
      });
    }

    function videoProbe(early) {
      return new Promise((resolve) => {
        const blob = new Blob(['definitely not an mp4'], { type: 'video/mp4' });
        const url = URL.createObjectURL(blob);
        const el = document.createElement('video');
        el.src = url;
        let settled = false;
        const finish = (how) => {
          if (settled) return;
          settled = true;
          resolve({ early, how, code: el.error ? el.error.code : null });
          el.removeAttribute('src');
          el.load();
        };
        el.onerror = () => finish('error');
        window.setTimeout(() => finish('quiet'), 3000);
        if (early) URL.revokeObjectURL(url);
        else window.setTimeout(() => URL.revokeObjectURL(url), 3100);
      });
    }

    return {
      frames: [await frame('blob'), await frame('srcdoc')],
      videos: [await videoProbe(true), await videoProbe(false)],
    };
  `);
}
