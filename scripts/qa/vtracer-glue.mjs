// One wasm loader for every Node-side trace probe: the vendored worker glue, with
// the bundler's wasm-URL import replaced by the file on disk.
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function loadVtracerGlue(root) {
  const source = readFileSync(join(root, 'src/engine/vtracer/worker.js'), 'utf8').replace(
    /^import wasmUrl from .*$/m,
    'const wasmUrl = undefined;',
  );
  globalThis.self ??= globalThis;
  const entry = join(tmpdir(), 'scalmo-vtracer-glue.mjs');
  writeFileSync(entry, `${source}\nexport { __wbg_init, convert_pixels };\n`);
  const glue = await import(pathToFileURL(entry).href);
  await glue.__wbg_init({ module_or_path: readFileSync(join(root, 'src/engine/vtracer/vtracer_bg.wasm')) });
  return glue;
}
