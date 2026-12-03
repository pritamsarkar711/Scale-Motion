// Decides whether revoking a blob URL shortly after a media element starts
// loading aborts that load. That is what the output-folder auto-save does to a
// render result, so it explains a result player that stays empty.
export default async function steps(run) {
  return run(`
    async function bigPng() {
      const canvas = document.createElement('canvas');
      canvas.width = 1400;
      canvas.height = 1400;
      const ctx = canvas.getContext('2d');
      const image = ctx.createImageData(1400, 1400);
      for (let i = 0; i < image.data.length; i += 4) {
        image.data[i] = (i * 7) % 256;
        image.data[i + 1] = (i * 13) % 256;
        image.data[i + 2] = (i * 29) % 256;
        image.data[i + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
      return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
    }

    async function probe(delayMs) {
      const blob = await bigPng();
      const url = URL.createObjectURL(blob);
      const img = new Image();
      const outcome = await new Promise((resolve) => {
        let settled = false;
        const finish = (how) => {
          if (settled) return;
          settled = true;
          resolve({ how, bytes: blob.size, natural: img.naturalWidth });
        };
        img.onload = () => finish('load');
        img.onerror = () => finish('error');
        img.src = url;
        window.setTimeout(() => URL.revokeObjectURL(url), delayMs);
        window.setTimeout(() => finish('quiet'), 6000);
      });
      img.removeAttribute('src');
      return { revokeAfterMs: delayMs, ...outcome };
    }

    return { kept: await probe(6000), revokedAt30: await probe(30), revokedAt300: await probe(300) };
  `);
}
