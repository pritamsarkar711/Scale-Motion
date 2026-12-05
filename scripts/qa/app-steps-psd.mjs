// PNG to PSD, end to end inside the running desktop app.
//
//   node scripts/qa/app-drive.mjs scripts/qa/app-steps-psd.mjs
//
// The engine is injected into the renderer, so Chromium decodes the real fixtures
// and the page's own module writes the file. The bytes then come back here and are
// read the way a reader reads them: header, image resources, layer records, RLE
// planes, composite. "It opens" is not the contract - the layers have to rebuild
// the picture, at the right depth, with the source names on them.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Same points the page samples, as fractions so any size works. */
const SAMPLES = [
  [0.03, 0.03],
  [0.5, 0.03],
  [0.97, 0.5],
  [0.5, 0.5],
  [0.25, 0.75],
  [0.75, 0.97],
];

/* ---------------------------------------------------- the format, by hand */

function packbits(src) {
  const out = new Uint8Array(src.length);
  let n = 0;
  let i = 0;
  while (i < src.length) {
    const count = src[i++];
    if (count < 128) {
      out.set(src.subarray(i, i + count + 1), n);
      i += count + 1;
      n += count + 1;
    } else if (count > 128) {
      out.fill(src[i], n, n + 257 - count);
      i += 1;
      n += 257 - count;
    }
  }
  return out.subarray(0, n);
}

/** A single channel block: compression, declared size, RLE row table, rows. */
function readChannel(buf, at, rows, rowBytes) {
  const compression = buf.readUInt16BE(at);
  const declared = buf.readUInt32BE(at + 2);
  if (compression !== 0 && compression !== 1) return { compression, error: `compression ${compression}` };
  let o = at + 6;
  const sizes = [];
  if (compression === 1) {
    for (let r = 0; r < rows; r++) sizes.push(buf.readUInt16BE(o + r * 2));
    o += rows * 2;
  }
  const plane = new Uint8Array(rows * rowBytes);
  for (let r = 0; r < rows; r++) {
    if (compression === 1) {
      const row = packbits(buf.subarray(o, o + sizes[r]));
      plane.set(row.subarray(0, Math.min(rowBytes, row.length)), r * rowBytes);
      o += sizes[r];
    } else {
      plane.set(new Uint8Array(buf.subarray(o, o + rowBytes), 0, rowBytes), r * rowBytes);
      o += rowBytes;
    }
  }
  return { compression, plane, used: o - at, declared };
}

/** Everything a reader looks at, plus the pixels of every layer and the composite. */
export function inspect(buf) {
  let o = 0;
  const u16 = () => (o += 2, buf.readUInt16BE(o - 2));
  const i16 = () => (o += 2, buf.readInt16BE(o - 2));
  const u32 = () => (o += 4, buf.readUInt32BE(o - 4));

  const signature = buf.toString('ascii', 0, 4);
  o = 4;
  const version = u16();
  o += 6;
  const channels = u16();
  const height = u32();
  const width = u32();
  const depth = u16();
  const colorMode = u16();

  o += u32(); // colour mode data

  o += 4; // image resources length
  const resourceEnd = o + u32();
  const resources = [];
  while (o + 4 <= resourceEnd && buf.toString('ascii', o, o + 4) === '8BIM') {
    o += 4;
    const id = u16();
    const nameLength = buf[o++];
    // Pascal string in a resource is padded to an even count including its length byte.
    o += nameLength + ((nameLength + 1) % 2);
    const length = u32();
    resources.push(id);
    o += length + (length % 2);
  }
  o = resourceEnd;

  o += 4; // layer and mask info length
  const layerInfoLength = u32();
  const rawCount = i16();
  const count = Math.abs(rawCount);
  const records = [];
  for (let i = 0; i < count; i++) {
    const top = buf.readInt32BE(o);
    const left = buf.readInt32BE(o + 4);
    const bottom = buf.readInt32BE(o + 8);
    const right = buf.readInt32BE(o + 12);
    o += 16;
    const channelCount = u16();
    const ids = [];
    for (let c = 0; c < channelCount; c++) {
      ids.push(i16());
      u32();
    }
    const signature8bim = buf.toString('ascii', o, o + 4);
    o += 4;
    const blend = buf.toString('ascii', o, o + 4);
    o += 4;
    const opacity = buf[o++];
    const clip = buf[o++];
    const flags = buf[o++];
    o++;
    const extraLength = u32();
    const extraEnd = o + extraLength;
    o += u32(); // user mask
    o += u32(); // real-world blending ranges
    const nameLength = buf[o++];
    const pascalName = buf.toString('latin1', o, o + nameLength);
    // The length byte counts towards the four-byte alignment of the name field.
    o += nameLength + ((4 - ((nameLength + 1) % 4)) % 4);
    let unicodeName = '';
    while (o + 12 <= extraEnd && buf.toString('ascii', o, o + 4) === '8BIM') {
      const key = buf.toString('ascii', o + 4, o + 8);
      const length = buf.readUInt32BE(o + 8);
      if (key === 'luni') {
        const chars = buf.readUInt32BE(o + 12);
        unicodeName = buf.toString('utf16le', o + 16, o + 16 + chars * 2);
      }
      o += 12 + length + (length % 2);
    }
    o = extraEnd;
    records.push({
      index: i,
      name: unicodeName || pascalName,
      blend,
      opacity,
      clip,
      flags,
      signature8bim,
      rect: { top, left, bottom, right },
      ids,
      channels: {},
      lengthOk: true,
    });
  }

  // Layer pixel data follows the records, one block per channel in record order.
  const compression = new Set();
  for (const record of records) {
    const rows = record.rect.bottom - record.rect.top;
    const rowBytes = record.rect.right - record.rect.left;
    for (const id of record.ids) {
      const block = readChannel(buf, o, rows, rowBytes);
      if (block.error) {
        compression.add(block.error);
        continue;
      }
      compression.add(block.compression);
      // The size field either counts the two compression bytes or does not.
      record.lengthOk = record.lengthOk && (block.declared === block.used || block.declared === block.used - 2);
      record.channels[id] = block.plane;
      o += block.used;
    }
  }
  const maskLength = o + 4 <= buf.length ? buf.readUInt32BE(o) : 0;
  if (o + 4 + maskLength <= buf.length) o += 4 + maskLength; // global layer mask info

  let composite = {};
  if (o + 6 <= buf.length) {
    const compression16 = buf.readUInt16BE(o);
    if (compression16 === 1 || compression16 === 0) {
      let p = o + 2;
      const sizes = [];
      if (compression16 === 1) {
        for (let r = 0; r < height * channels; r++) sizes.push(buf.readUInt16BE(p + r * 2));
        p += height * channels * 2;
      }
      const planes = [];
      for (let c = 0; c < channels; c++) {
        const plane = new Uint8Array(height * width);
        for (let r = 0; r < height; r++) {
          if (compression16 === 1) {
            const row = packbits(buf.subarray(p, p + sizes[c * height + r]));
            plane.set(row.subarray(0, Math.min(width, row.length)), r * width);
            p += sizes[c * height + r];
          } else {
            plane.set(new Uint8Array(buf.subarray(p, p + width), 0, width), r * width);
            p += width;
          }
        }
        planes.push(plane);
      }
      const data = new Uint8ClampedArray(height * width * 4);
      for (let i = 0; i < height * width; i++) {
        data[i * 4] = planes[0] ? planes[0][i] : 0;
        data[i * 4 + 1] = planes[1] ? planes[1][i] : 0;
        data[i * 4 + 2] = planes[2] ? planes[2][i] : 0;
        data[i * 4 + 3] = planes[3] ? planes[3][i] : 255;
      }
      composite = { compression: compression16, data, consumed: p - o };
    }
  }

  return {
    signature,
    version,
    channels,
    width,
    height,
    depth,
    colorMode,
    resources,
    count,
    rawCount,
    records,
    compression: [...compression],
    composite,
    trailingBytes: buf.length - (composite.consumed ? o + composite.consumed : o),
  };
}

const pixelAt = (plane, width, fx, fy) => plane[Math.round(fy * (plane.length / width - 1)) * width + Math.round(fx * (width - 1))];

/* ------------------------------------------------------------------ report */

function verify(parsed, expected, label, out) {
  const push = (name, ok, detail = '') => out.push({ check: `${label}: ${name}`, pass: !!ok, detail: String(detail) });
  const size = (rect) => `${rect.right - rect.left}x${rect.bottom - rect.top}`;

  push('signature is 8BPS', parsed.signature === '8BPS', parsed.signature);
  push('a PSD, not a PSB', parsed.version === 1, `version ${parsed.version}`);
  push('8-bit RGB', parsed.depth === 8 && parsed.colorMode === 3, `${parsed.depth}-bit, mode ${parsed.colorMode}`);
  push('document is the widest image', parsed.width === expected.width && parsed.height === expected.height, `${parsed.width}x${parsed.height} vs ${expected.width}x${expected.height}`);
  push('carries the untagged-profile marker', parsed.resources.includes(1041), `resources ${parsed.resources.join(',') || 'none'}`);
  push('one layer per file', parsed.count === expected.layers.length, `${parsed.count} records, expected ${expected.layers.length}`);
  push('every plane is RLE', parsed.compression.length === 1 && parsed.compression[0] === 1, `ids ${parsed.compression.join(',')}`);
  push('channel size fields agree with the rows', parsed.records.every((r) => r.lengthOk), parsed.records.map((r) => r.lengthOk).join(','));
  push('the file ends with the composite', parsed.trailingBytes === 0, `${parsed.trailingBytes} bytes left over`);

  parsed.records.forEach((record, index) => {
    const want = expected.layers[index];
    if (!want) return;
    // A bottom layer without alpha is the record Photoshop turns into a background,
    // so the list order is the only thing keeping the first file underneath.
    push(`layer ${index} carries the source name`, record.name === want.name, `${record.name} vs ${want.name}`);
    push(`layer ${index} is normal at full opacity`, record.blend === 'norm' && record.opacity === 255, `${record.blend} ${record.opacity}`);
    push(`layer ${index} sits at the origin at its own size`, record.rect.left === 0 && record.rect.top === 0 && size(record.rect) === `${want.width}x${want.height}`, size(record.rect));
    if (record.name !== want.name) return;
    SAMPLES.forEach(([fx, fy], at) => {
      const rgb = [0, 1, 2].map((id) => pixelAt(record.channels[id], want.width, fx, fy));
      const a = record.channels[-1] ? pixelAt(record.channels[-1], want.width, fx, fy) : 255;
      const got = [...rgb, a];
      push(`layer ${index} pixel ${at} matches the canvas`, got.join() === want.grid[at].join(), `${got.join()} vs ${want.grid[at].join()}`);
    });
  });

  SAMPLES.forEach(([fx, fy], at) => {
    const want = expected.compositeGrid[at];
    if (!parsed.composite.data) {
      push(`composite pixel ${at}`, false, 'no interleaved image data');
      return;
    }
    const x = Math.round(fx * (parsed.width - 1));
    const y = Math.round(fy * (parsed.height - 1));
    const i = (y * parsed.width + x) * 4;
    const got = [parsed.composite.data[i], parsed.composite.data[i + 1], parsed.composite.data[i + 2], parsed.channels >= 4 ? parsed.composite.data[i + 3] : 255];
    push(`composite pixel ${at} matches the app preview`, got.join() === want.join(), `${got.join()} vs ${want.join()}`);
  });
}

/* ------------------------------------------------------------------- drive */

export default async function steps(run) {
  const bundle = await build({
    stdin: {
      contents:
        "export { buildPsd, psdSupported, PSD_MIME, PSD_RLE_COMPRESSION } from './src/engine/psd';" +
        "export { makeCanvas, ctx2d } from './src/engine/image';",
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    globalName: '__smPsd',
    platform: 'browser',
    target: 'es2022',
    logLevel: 'error',
    write: false,
  });

  const files = ['synthetic-chart.png', 'synthetic-photo.jpg'].map((name) => ({
    name,
    type: name.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
    b64: fs.readFileSync(path.join(ROOT, 'scripts/qa/fixtures', name)).toString('base64'),
  }));

  const injected = await run(`
    ${bundle.outputFiles[0].text};
    window.__smPsd = __smPsd;
    return { keys: Object.keys(__smPsd), mime: __smPsd.PSD_MIME, rle: __smPsd.PSD_RLE_COMPRESSION };
  `);

  const page = await run(`
    const SAMPLES = ${JSON.stringify(SAMPLES)};
    const toBytes = (b64) => { const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return u8; };
    const grid = (canvas) => {
      const context = canvas.getContext('2d', { willReadFrequently: true });
      return SAMPLES.map(([fx, fy]) => {
        const x = Math.round(fx * (canvas.width - 1));
        const y = Math.round(fy * (canvas.height - 1));
        const d = context.getImageData(x, y, 1, 1).data;
        return [d[0], d[1], d[2], d[3]];
      });
    };
    const toB64 = async (blob) => {
      const u8 = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
      return { b64: btoa(bin), bytes: u8.length, type: blob.type };
    };

    const sources = [];
    for (const file of ${JSON.stringify(files)}) {
      const bitmap = await createImageBitmap(new Blob([toBytes(file.b64)], { type: file.type }));
      const canvas = window.__smPsd.makeCanvas(bitmap.width, bitmap.height);
      window.__smPsd.ctx2d(canvas).drawImage(bitmap, 0, 0);
      bitmap.close();
      sources.push({ name: file.name, canvas });
    }

    const width = sources.reduce((edge, source) => Math.max(edge, source.canvas.width), 0);
    const height = sources.reduce((edge, source) => Math.max(edge, source.canvas.height), 0);
    const preview = window.__smPsd.makeCanvas(width, height);
    for (const source of sources) window.__smPsd.ctx2d(preview).drawImage(source.canvas, 0, 0);

    const layered = await window.__smPsd.buildPsd(sources, { flatten: false });
    const merged = await window.__smPsd.buildPsd(sources, { flatten: true });
    // The ceiling is checked before a single pixel is touched, so a plain object
    // stands in for a canvas the browser would refuse to allocate.
    const oversized = await window.__smPsd
      .buildPsd([{ name: 'huge.png', canvas: { width: 30001, height: 8 } }], { flatten: false })
      .then(() => 'no throw', (error) => error.message);

    return {
      injected,
      oversized,
      expected: {
        width,
        height,
        compositeGrid: grid(preview),
        layers: sources.map((source) => ({
          name: source.name,
          width: source.canvas.width,
          height: source.canvas.height,
          grid: grid(source.canvas),
        })),
      },
      layered: await toB64(layered),
      merged: await toB64(merged),
    };
  `);

  const results = [];
  const layered = inspect(Buffer.from(page.layered.b64, 'base64'));
  verify(layered, page.expected, 'layered', results);
  const merged = inspect(Buffer.from(page.merged.b64, 'base64'));
  verify(
    merged,
    {
      width: page.expected.width,
      height: page.expected.height,
      compositeGrid: page.expected.compositeGrid,
      layers: [{ ...page.expected.layers[0], width: page.expected.width, height: page.expected.height, grid: page.expected.compositeGrid }],
    },
    'flattened',
    results,
  );

  const agpsd = await import(pathToFileURL(path.join(ROOT, 'node_modules/ag-psd/dist/index.js')).href);
  const back = agpsd.readPsd(Buffer.from(page.layered.b64, 'base64'), {
    skipCompositeImageData: true,
    skipLayerImageData: true,
    skipThumbnail: true,
  });

  return {
    injected: page.injected,
    oversizedGuard: page.oversized,
    sizes: { layered: page.layered.bytes, merged: page.merged.bytes, type: page.layered.type },
    structure: {
      document: `${layered.width}x${layered.height} ${layered.depth}-bit mode ${layered.colorMode} channels ${layered.channels}`,
      records: layered.records.map((r) => `${r.name} ${r.rect.right}x${r.rect.bottom} ids=${r.ids.join('/')} flags=${r.flags}`),
      compression: layered.compression,
      resources: layered.resources,
      flattenedRecords: merged.records.map((r) => `${r.name} ${r.rect.right}x${r.rect.bottom}`),
      readBack: back.children.map((child) => `${child.name} opacity=${child.opacity}`),
    },
    checks: results.length,
    failures: results.filter((row) => !row.pass),
  };
}
