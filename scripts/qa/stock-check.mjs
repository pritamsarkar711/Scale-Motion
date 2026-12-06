#!/usr/bin/env node
/**
 * The Technical Checker reads files the way a marketplace reviewer does.
 *
 * Both probes work on header bytes only: no pixel decode, no importer, no model,
 * no network. That is what makes a 40 MB TIFF cost milliseconds instead of a
 * spinner, and it is also what makes the result trustworthy in the QA harness -
 * an import pass that repairs or normalises a file hides the defect being checked.
 *
 * The fixtures below come from two directions. Half are written byte-for-byte from
 * the format specifications, so the true values are known without asking a library.
 * Half are real encoder output, because that is what contributors actually upload
 * and it is where assumptions about defaults (a 25 dpi pHYs block, 4:2:0 chroma,
 * a solid colour becoming a palette) get tested.
 *
 *   node scripts/qa/stock-check.mjs
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import sharp from 'sharp';
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFile(join(ROOT, path), 'utf8');
const failures = [];
const check = (name, condition, detail = '') => {
  if (condition) return;
  console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
  failures.push(name);
};

const dir = await mkdtemp(join(tmpdir(), 'sm-stock-'));
const outfile = join(dir, 'probes.mjs');
await build({
  stdin: {
    contents: `
      export { probeRaster, readIccProfile } from './src/lib/stockProbe';
      export { probeVector, probeSvg, probeEps, countPathAnchers, UNKNOWN } from './src/lib/vectorProbe';
      export { stockReport } from './src/lib/stockCheck';
    `,
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  outfile,
  logLevel: 'error',
});
const { probeRaster, probeVector, countPathAnchers, UNKNOWN, stockReport } = await import(pathToFileURL(outfile).href);

/* ------------------------------------------------------------------ builders */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? -0x30000df6 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buf) {
  let c = -1;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}
function chunk(type, payload) {
  const tag = Buffer.from(type, 'latin1');
  const head = Buffer.alloc(4);
  head.writeUInt32BE(payload.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, payload])), 0);
  return Buffer.concat([head, tag, payload, crc]);
}
/** PNG with the chunks in the order given, plus a real IEND unless told otherwise. */
function pngBuf({ width, height, bitDepth = 8, colourType = 2, interlace = 0, before = [], after = [], end = true }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colourType;
  ihdr[12] = interlace;
  const idat = chunk('IDAT', zlib.deflateSync(Buffer.from([0, 1, 2, 3, 4, 5, 6, 7])));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    ...before,
    idat,
    ...after,
    end ? chunk('IEND', Buffer.alloc(0)) : Buffer.alloc(0),
  ]);
}
/** An ICC profile whose header and description tag follow the spec layout. */
function iccBuf({ space = 'RGB ', name = 'sRGB IEC61966-2.1', pad = 0, flavour = 'desc' } = {}) {
  let payload;
  if (flavour === 'mluc') {
    const de = Buffer.from('Deutsch Name', 'utf16le').swap16();
    const en = Buffer.from(name, 'utf16le').swap16();
    payload = Buffer.concat([
      Buffer.from('mluc', 'latin1'),
      Buffer.alloc(4),
      u32be(2),
      u32be(12),
      Buffer.from('deDE', 'latin1'), u32be(de.length), u32be(40),
      Buffer.from('enUS', 'latin1'), u32be(en.length), u32be(40 + de.length),
      de,
      en,
    ]);
  } else {
    payload = Buffer.concat([
      Buffer.from('desc', 'latin1'),
      Buffer.alloc(4),
      u32be(name.length + 1),
      Buffer.from(name, 'latin1'),
      Buffer.from([0]),
    ]);
  }
  const total = 132 + 4 + 12 + payload.length + pad;
  const b = Buffer.alloc(total);
  b.writeUInt32BE(total, 0);
  b.write('mntr', 12, 'latin1');
  b.write(space, 16, 'latin1');
  b.write('XYZ ', 20, 'latin1');
  b.writeUInt32BE(1, 128);
  b.write('desc', 132, 'latin1');
  b.writeUInt32BE(148, 136);
  b.writeUInt32BE(payload.length, 140);
  payload.copy(b, 148);
  return b;
}
const TIFF_WIDTH = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
function tiffField(type, values) {
  if (Buffer.isBuffer(values)) return [values, values.length];
  if (type === 2) {
    const b = Buffer.from(String(values), 'latin1');
    return [b, b.length];
  }
  if (type === 5 || type === 10) {
    const b = Buffer.alloc(8 * values.length);
    values.forEach(([n, d], i) => {
      b.writeUInt32LE(n >>> 0, i * 8);
      b.writeUInt32LE(d >>> 0, i * 8 + 4);
    });
    return [b, values.length];
  }
  const width = TIFF_WIDTH[type];
  const b = Buffer.alloc(width * values.length);
  values.forEach((v, i) => {
    const o = i * width;
    if (type === 3) b.writeUInt16LE(v, o);
    else if (type === 9) b.writeInt32LE(v, o);
    else if (type === 1 || type === 7) b.writeUInt8(v, o);
    else b.writeUInt32LE(v >>> 0, o);
  });
  return [b, values.length];
}
/** Little endian TIFF: header, one IFD, its out-of-line values, pixel tail, optional page 2. */
function tiffBuf(entries, { tail = Buffer.alloc(8), page2 = null, version = 42 } = {}) {
  const items = entries.map(([tag, type, values]) => {
    const [buf, count] = tiffField(type, values);
    return { tag, type, buf, count };
  });
  const ifdSize = 2 + 12 * items.length + 4;
  let cursor = 8 + ifdSize;
  for (const item of items) {
    if (item.buf.length > 4) {
      item.at = cursor;
      cursor += item.buf.length;
    } else item.at = -1;
  }
  const tailAt = cursor;
  const ifd = Buffer.alloc(ifdSize);
  ifd.writeUInt16LE(items.length, 0);
  items.forEach((item, i) => {
    const e = 2 + 12 * i;
    ifd.writeUInt16LE(item.tag, e);
    ifd.writeUInt16LE(item.type, e + 2);
    ifd.writeUInt32LE(item.count, e + 4);
    if (item.at >= 0) ifd.writeUInt32LE(item.at, e + 8);
    else item.buf.copy(ifd, e + 8);
  });
  const header = Buffer.alloc(8);
  header.write('II', 0, 'latin1');
  header.writeUInt16LE(version, 2);
  header.writeUInt32LE(8, 4);
  const externals = Buffer.concat(items.filter((item) => item.at >= 0).map((item) => item.buf));
  const parts = [header, ifd, externals, Buffer.alloc(Math.max(0, tailAt - 8 - ifdSize - externals.length)), tail];
  if (page2) {
    const pageAt = parts.reduce((sum, p) => sum + p.length, 0);
    ifd.writeUInt32LE(pageAt, ifdSize - 4);
    parts.push(tiffBuf(page2, { tail: Buffer.alloc(0) }).subarray(8));
  }
  void tailAt;
  return Buffer.concat(parts);
}
function bmpBuf({ width, height, bitCount = 24, dpi = 100, declaredSize = null, compression = 0 }) {
  const rows = Math.ceil((width * bitCount) / 32) * 4 * height;
  const file = Buffer.alloc(54 + rows);
  file.write('BM', 0, 'latin1');
  file.writeUInt32LE(declaredSize ?? file.length, 2);
  file.writeUInt32LE(54, 10);
  file.writeUInt32LE(40, 14);
  file.writeInt32LE(width, 18);
  file.writeInt32LE(height, 22);
  file.writeUInt16LE(1, 26);
  file.writeUInt16LE(bitCount, 28);
  file.writeUInt32LE(compression, 30);
  file.writeUInt32LE(Math.round(dpi * 39.3701), 38);
  file.writeUInt32LE(Math.round(dpi * 39.3701), 42);
  return file;
}
function gifBuf({ width, height, frames = 1, loop = false, transparent = false, interlaced = false, bits = 7, trailer = true }) {
  const lsd = Buffer.alloc(7);
  lsd.writeUInt16LE(width, 0);
  lsd.writeUInt16LE(height, 2);
  lsd[4] = 0x80 | (bits << 4) | bits;
  const parts = [Buffer.from('GIF89a', 'latin1'), lsd, Buffer.alloc(3 * (2 << bits), 9)];
  if (loop) parts.push(Buffer.from([0x21, 0xff, 0x0b]), Buffer.from('NETSCAPE2.0', 'latin1'), Buffer.from([0x03, 0x01, 0x00, 0x00, 0x00]));
  for (let i = 0; i < frames; i += 1) {
    if (i === 0 && transparent) parts.push(Buffer.from([0x21, 0xf9, 0x04, 0x01, 0x0a, 0x00, 0x00, 0x00]));
    const desc = Buffer.alloc(9);
    desc.writeUInt16LE(width, 4);
    desc.writeUInt16LE(height, 6);
    desc[8] = interlaced ? 0x40 : 0x00;
    parts.push(Buffer.from([0x2c]), desc, Buffer.from([0x02, 0x02, 0x44, 0x00]));
  }
  if (trailer) parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}
function u16(value) {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(value, 0);
  return b;
}
function u16le(value) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(value, 0);
  return b;
}
function jpegMarker(mark, payload) {
  return Buffer.concat([Buffer.from([0xff, mark]), u16(payload.length + 2), payload]);
}
/** APP14 Adobe block: signature(6) version(2) flags(4) transform(1) components(1). */
function adobeApp14(transform, components) {
  return Buffer.concat([Buffer.from('Adobe\0', 'latin1'), u16(100), Buffer.alloc(4), Buffer.from([transform, components])]);
}
function jpegBuf({ width, height, precision = 8, components, progressive = false, scan = true, eoi = true, markers = [] }) {
  const ids = components === 1
    ? [[1, 0x11, 0]]
    : components === 3
      ? [[1, 0x22, 0], [2, 0x11, 1], [3, 0x11, 1]]
      : [[1, 0x21, 0], [2, 0x11, 1], [3, 0x11, 1], [4, 0x11, 1]];
  const sof = Buffer.alloc(6 + ids.length * 3);
  sof[0] = precision;
  sof.writeUInt16BE(height, 1);
  sof.writeUInt16BE(width, 3);
  sof[5] = components;
  ids.forEach(([id, sampling, tq], i) => {
    sof[6 + i * 3] = id;
    sof[6 + i * 3 + 1] = sampling;
    sof[6 + i * 3 + 2] = tq;
  });
  const parts = [
    Buffer.from([0xff, 0xd8]),
    ...markers,
    Buffer.from([0xff, progressive ? 0xc2 : 0xc0]),
    u16(sof.length + 2),
    sof,
  ];
  if (scan) parts.push(Buffer.from([0xff, 0xda]), u16(12), Buffer.from([components, 0, 0, 1, 1, 1, 2, 2, 1, 0, 63, 0]), Buffer.from([0x02, 0x80, 0x02]));
  if (eoi) parts.push(Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}
function u32le(value) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(value >>> 0, 0);
  return b;
}
function u32be(value) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(value >>> 0, 0);
  return b;
}
function webpBuf({ fourcc, payload, riffDeclared = null, truncateTo = null }) {
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), fourcc, u32le(payload.length), payload, payload.length % 2 ? Buffer.from([0]) : Buffer.alloc(0)]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(riffDeclared ?? body.length, 4);
  const out = Buffer.concat([head, body]);
  return truncateTo ? out.subarray(0, truncateTo) : out;
}
function isoBox(type, ...payload) {
  const body = Buffer.concat(payload.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(String(p), 'latin1'))));
  return Buffer.concat([u32be(8 + body.length), Buffer.from(type, 'latin1'), body]);
}
function heifBuf({ brand = 'avif', width = 1200, height = 800, channels = 3, depth = 8, matrix = 1, icc = null }) {
  const ispe = Buffer.concat([Buffer.alloc(4), u32be(width), u32be(height)]);
  const pixi = Buffer.concat([Buffer.alloc(4), Buffer.from([0, channels, depth])]);
  // colour_type(4) + primaries(2) + transfer(2) + matrix(2) + flags(1).
  const nclx = Buffer.concat([Buffer.from('nclx', 'latin1'), Buffer.from([0, 1, 0, 13, (matrix >> 8) & 0xff, matrix & 0xff, 0])]);
  const colr = icc
    ? Buffer.concat([Buffer.from(brand === 'avif' ? 'prof' : 'rICC', 'latin1'), icc])
    : nclx;
  const ftyp = isoBox('ftyp', brand, Buffer.alloc(4), brand);
  const meta = isoBox('meta', Buffer.alloc(4), isoBox('iprp', isoBox('ipco', isoBox('ispe', ispe), isoBox('pixi', pixi), isoBox('colr', colr))));
  return Buffer.concat([ftyp, isoBox('moov', Buffer.alloc(8)), meta]);
}
function psdBuf({ width, height, channels = 4, depth = 8, mode = 3, version = 1 }) {
  const b = Buffer.alloc(26);
  b.write('8BPS', 0, 'latin1');
  b.writeUInt16BE(version, 10);
  b.writeUInt16BE(channels, 12);
  b.writeUInt32BE(height, 14);
  b.writeUInt32BE(width, 18);
  b.writeUInt16BE(depth, 22);
  b.writeUInt16BE(mode, 24);
  return b;
}

/* ------------------------------------------------------------------ fixtures */

const fixtures = [];
function want(label, bytes, expect, name = label) {
  fixtures.push({ label, bytes: Buffer.from(bytes), expect, name });
}

/* ---- hand built rasters: every value here is written by this file ---- */

want('jpeg-jfif-300dpi', jpegBuf({
  width: 3000, height: 2000, components: 3,
  markers: [jpegMarker(0xe0, Buffer.concat([Buffer.from('JFIF\0', 'latin1'), Buffer.from([1, 1, 1]), u16(300), u16(300), Buffer.from([0, 0])]))],
}), {
  kind: 'raster', format: 'jpeg', width: 3000, height: 2000, bitDepth: 8, channels: 3,
  colourSpace: 'YCbCr', chroma: '4:2:0', dpi: 300, progressive: false, truncated: false, alpha: false,
});

want('jpeg-jfif-dpcm', jpegBuf({
  width: 1000, height: 800, components: 3,
  markers: [jpegMarker(0xe0, Buffer.concat([Buffer.from('JFIF\0', 'latin1'), Buffer.from([1, 1, 2]), u16(118), u16(118), Buffer.from([0, 0])]))],
}), { kind: 'raster', format: 'jpeg', dpi: 300 });

want('jpeg-rgb-adobe-transform', jpegBuf({
  width: 1400, height: 1000, components: 3,
  markers: [jpegMarker(0xee, adobeApp14(2, 3))],
}), { kind: 'raster', format: 'jpeg', channels: 3, colourSpace: 'RGB' });

want('jpeg-cmyk-adobe-transform-0', jpegBuf({
  width: 1400, height: 1000, components: 4,
  markers: [jpegMarker(0xee, adobeApp14(0, 4))],
}), { kind: 'raster', format: 'jpeg', channels: 4, colourSpace: 'CMYK' });

want('jpeg-ycck-adobe-transform-3', jpegBuf({
  width: 1400, height: 1000, components: 4,
  markers: [jpegMarker(0xee, adobeApp14(3, 4))],
}), { kind: 'raster', format: 'jpeg', channels: 4, colourSpace: 'YCCK' });

want('jpeg-grayscale', jpegBuf({ width: 1600, height: 1000, components: 1 }), {
  kind: 'raster', format: 'jpeg', width: 1600, height: 1000, channels: 1, colourSpace: 'Grayscale', chroma: '', truncated: false,
});

want('jpeg-cmyk-no-app14', jpegBuf({ width: 2000, height: 2000, components: 4 }), {
  kind: 'raster', format: 'jpeg', channels: 4, colourSpace: 'YCCK',
});

want('jpeg-12bit', jpegBuf({ width: 900, height: 600, components: 3, precision: 12 }), {
  kind: 'raster', format: 'jpeg', bitDepth: 12, channels: 3,
});

const bigProfile = iccBuf({ space: 'CMYK', name: 'Japan Color 2001 Coated', pad: 40 });
const half = Math.ceil(bigProfile.length / 2);
want('jpeg-icc-two-segments', jpegBuf({
  width: 1200, height: 800,
  components: 4,
  markers: [
    jpegMarker(0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0', 'latin1'), Buffer.from([1, 2]), bigProfile.subarray(0, half)])),
    jpegMarker(0xe2, Buffer.concat([Buffer.from('ICC_PROFILE\0', 'latin1'), Buffer.from([2, 2]), bigProfile.subarray(half)])),
  ],
}), { kind: 'raster', format: 'jpeg', icc: true, profile: 'Japan Color 2001 Coated', colourSpace: 'YCCK' });

want('jpeg-xmp-and-comment', jpegBuf({
  width: 800, height: 600,
  components: 3,
  markers: [
    jpegMarker(0xe1, Buffer.concat([Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'), Buffer.from('<x:xmpmeta/>', 'latin1')])),
    jpegMarker(0xfe, Buffer.from('made by hand', 'latin1')),
  ],
}), { kind: 'raster', embedded: { xmp: true, comment: 'made by hand' } });

want('jpeg-truncated', jpegBuf({ width: 800, height: 600, components: 3, eoi: false }), {
  kind: 'raster', format: 'jpeg', truncated: true, width: 800,
});

want('png-16bit-rgba-srgb', pngBuf({
  width: 2048, height: 1536, bitDepth: 16, colourType: 6,
  before: [chunk('sRGB', Buffer.from([0]))],
}), {
  kind: 'raster', format: 'png', width: 2048, height: 1536, bitDepth: 16, channels: 4,
  colourSpace: 'RGB', alpha: true, icc: true, profile: 'sRGB', dpi: null, truncated: false,
});

want('png-gray-palette-trns', pngBuf({
  width: 640, height: 480, bitDepth: 4, colourType: 3,
  before: [chunk('PLTE', Buffer.alloc(48)), chunk('tRNS', Buffer.from([0x80]))],
}), {
  kind: 'raster', format: 'png', bitDepth: 4, channels: 3, colourSpace: 'Palette', alpha: true, icc: false,
});

want('png-gray-16', pngBuf({ width: 300, height: 200, bitDepth: 16, colourType: 4 }), {
  kind: 'raster', format: 'png', channels: 2, colourSpace: 'Grayscale', bitDepth: 16, alpha: true,
});

want('png-interlaced-iccp', pngBuf({
  width: 1000, height: 700, colourType: 2, interlace: 1,
  before: [chunk('iCCP', Buffer.concat([Buffer.from('Profile 1', 'latin1'), Buffer.from([0, 0]), zlib.deflateSync(iccBuf({ space: 'RGB ', name: 'Adobe RGB (1998)' }))]))],
  after: [chunk('pHYs', Buffer.concat([u32be(11811), u32be(11811), Buffer.from([1])]))],
}), {
  kind: 'raster', format: 'png', interlaced: true, icc: true, profile: 'Adobe RGB (1998)', colourSpace: 'RGB', dpi: 300,
});

want('png-iCCP-mluc', pngBuf({
  width: 1000, height: 1000, colourType: 2,
  before: [chunk('iCCP', Buffer.concat([Buffer.from('profile', 'latin1'), Buffer.from([0, 0]), zlib.deflateSync(iccBuf({ space: 'RGB ', name: 'Display P3', flavour: 'mluc' }))]))],
}), { kind: 'raster', format: 'png', icc: true, profile: 'Display P3', colourSpace: 'RGB' });

want('png-xmp-exif-apng', pngBuf({
  width: 500, height: 400,
  before: [
    chunk('acTL', Buffer.alloc(8)),
    chunk('tEXt', Buffer.concat([Buffer.from('XML:com.adobe.xmp', 'latin1'), Buffer.from([0]), Buffer.from('<x:xmpmeta/>', 'latin1')])),
  ],
}), { kind: 'raster', format: 'png', animated: true, embedded: { xmp: true, exif: false } });

want('png-no-iend', pngBuf({ width: 500, height: 400, end: false }), { kind: 'raster', format: 'png', truncated: true });

want('webp-lossy', webpBuf({
  fourcc: Buffer.from('VP8 ', 'latin1'),
  payload: Buffer.concat([Buffer.from([0, 0, 0, 0x9d, 0x01, 0x2a]), u16le(1500), u16le(1000), Buffer.alloc(8)]),
}), { kind: 'raster', format: 'webp', width: 1500, height: 1000, alpha: false, truncated: false });

want('webp-lossless-alpha-16bit', webpBuf({
  fourcc: Buffer.from('VP8L', 'latin1'),
  payload: Buffer.concat([Buffer.from([0x2f]), (() => {
    const bits = (1023 & 0x3fff) | ((2047 & 0x3fff) << 14) | (1 << 28) | (1 << 29);
    return u32le(bits);
  })(), Buffer.alloc(6)]),
}), { kind: 'raster', format: 'webp', width: 1024, height: 2048, alpha: true, bitDepth: 16, channels: 4 });

want('webp-extended-animated', webpBuf({
  fourcc: Buffer.from('VP8X', 'latin1'),
  payload: Buffer.concat([Buffer.from([0x12, 0, 0, 0]), Buffer.from([0x47, 0x03, 0, 0x1f, 0x02, 0]), Buffer.alloc(4)]),
}), { kind: 'raster', format: 'webp', width: 840, height: 544, alpha: true, animated: true });

want('webp-short-file', webpBuf({
  fourcc: Buffer.from('VP8 ', 'latin1'),
  payload: Buffer.concat([Buffer.from([0, 0, 0, 0x9d, 0x01, 0x2a]), u16le(600), u16le(400), Buffer.alloc(8)]),
  riffDeclared: 400,
}), { kind: 'raster', format: 'webp', width: 600, height: 400, truncated: true });

want('gif-transparent-interlaced', gifBuf({ width: 320, height: 240, transparent: true, interlaced: true }), {
  kind: 'raster', format: 'gif', width: 320, height: 240, bitDepth: 8, colourSpace: 'Palette', alpha: true, interlaced: true, animated: false, truncated: false,
});

want('gif-animated', gifBuf({ width: 100, height: 80, frames: 3, loop: true }), {
  kind: 'raster', format: 'gif', animated: true, truncated: false,
});

want('gif-no-trailer', gifBuf({ width: 100, height: 80, trailer: false }), { kind: 'raster', format: 'gif', truncated: true });

want('bmp-32bit', bmpBuf({ width: 800, height: 600, bitCount: 32, dpi: 300 }), {
  kind: 'raster', format: 'bmp', width: 800, height: 600, bitDepth: 32, channels: 4, colourSpace: 'RGB', alpha: true, dpi: 300, truncated: false,
});

want('bmp-declares-more', Buffer.concat([bmpBuf({ width: 100, height: 100, declaredSize: 400_000 }), Buffer.alloc(100)]).subarray(0, 200), {
  kind: 'raster', format: 'bmp', truncated: true,
});

want('tiff-rgb-jpeg-ycc', tiffBuf([
  [256, 4, [4000]], [257, 4, [3000]], [258, 3, [8, 8, 8]], [259, 3, [7]], [262, 3, [6]],
  [273, 4, [0]], [277, 3, [3]], [278, 4, [1]], [279, 4, [8]], [282, 5, [[300, 1]]], [283, 5, [[300, 1]]],
  [296, 3, [2]], [274, 3, [6]], [339, 3, [1, 1, 1]],
]), {
  kind: 'raster', format: 'tiff', width: 4000, height: 3000, bitDepth: 8, channels: 3, colourSpace: 'YCbCr',
  dpi: 300, orientation: 6, alpha: false, icc: false, truncated: false,
});

want('tiff-cmyk-icc', tiffBuf([
  [256, 4, [2500]], [257, 4, [2500]], [258, 3, [8, 8, 8, 8]], [259, 3, [1]], [262, 3, [5]], [277, 3, [4]],
  [273, 4, [0]], [279, 4, [8]], [282, 5, [[72, 1]]], [283, 5, [[72, 1]]], [296, 3, [2]], [332, 3, [1]],
  [34675, 7, iccBuf({ space: 'CMYK', name: 'U.S. Web Coated (SWOP) v2' })],
]), {
  kind: 'raster', format: 'tiff', channels: 4, colourSpace: 'CMYK', dpi: 72, icc: true,
  profile: 'U.S. Web Coated (SWOP) v2',
});

want('tiff-16bit-rgba-cm-unit', tiffBuf([
  [256, 4, [1200]], [257, 4, [900]], [258, 3, [16, 16, 16, 16]], [259, 3, [1]], [262, 3, [2]], [277, 3, [4]],
  [273, 4, [0]], [279, 4, [8]], [338, 3, [3]], [339, 3, [3, 3, 3, 3]], [296, 3, [3]], [282, 5, [[118, 1]]],
]), {
  kind: 'raster', format: 'tiff', bitDepth: 16, channels: 4, colourSpace: 'RGB', alpha: true, dpi: 300,
});

want('tiff-two-pages', tiffBuf(
  [[256, 4, [600]], [257, 4, [400]], [258, 3, [8]], [262, 3, [1]], [277, 3, [1]], [273, 4, [0]], [279, 4, [8]]],
  { page2: [[256, 4, [600]], [257, 4, [400]], [258, 3, [8]], [262, 3, [1]], [277, 3, [1]], [273, 4, [0]], [279, 4, [8]]] },
), { kind: 'raster', format: 'tiff', colourSpace: 'Grayscale', channels: 1, animated: true, embedded: { comment: '2 pages' } });

want('tiff-strips-run-past-end', tiffBuf([
  [256, 4, [600]], [257, 4, [400]], [258, 3, [8, 8, 8]], [262, 3, [2]], [277, 3, [3]], [273, 4, [40]], [279, 4, [900]],
]), { kind: 'raster', format: 'tiff', truncated: true });

want('tiff-exif-and-xmp-tags', tiffBuf([
  [256, 4, [600]], [257, 4, [400]], [258, 3, [8, 8, 8]], [262, 3, [2]], [277, 3, [3]], [273, 4, [0]], [279, 4, [8]],
  [34665, 4, [0]], [700, 7, Buffer.from('<x:xmpmeta/>', 'latin1')], [33723, 7, Buffer.from([0x1c, 0x02, 0x00, 0x00])],
]), { kind: 'raster', embedded: { exif: true, xmp: true, iptc: true } });

want('bigtiff-is-not-tiff6', tiffBuf([[256, 4, [600]], [257, 4, [400]]], { version: 43 }), { kind: 'unknown' });

want('psd-rgb-8', psdBuf({ width: 2400, height: 1600, channels: 3, depth: 8, mode: 3 }), {
  kind: 'raster', format: 'psd', width: 2400, height: 1600, bitDepth: 8, channels: 3, colourSpace: 'RGB', alpha: false,
});

want('psd-cmyk-16', psdBuf({ width: 1200, height: 900, channels: 5, depth: 16, mode: 4 }), {
  kind: 'raster', format: 'psd', bitDepth: 16, channels: 5, colourSpace: 'CMYK', alpha: true,
});

want('avif-full-header', heifBuf({ brand: 'avif', width: 3000, height: 2000, channels: 4, depth: 12, matrix: 0 }), {
  kind: 'raster', format: 'avif', width: 3000, height: 2000, channels: 4, bitDepth: 12, colourSpace: 'RGB', alpha: true, truncated: false,
});

want('heic-with-profile', heifBuf({ brand: 'heic', width: 4032, height: 3024, icc: iccBuf({ space: 'RGB ', name: 'Display P3' }) }), {
  kind: 'raster', format: 'heif', width: 4032, height: 3024, icc: true, profile: 'Display P3',
});

want('not-a-picture', Buffer.from('#!/usr/bin/env node\nconsole.log(1)\n', 'latin1'), { kind: 'unknown' });

/* ---- real encoder output: this is what contributors actually upload ---- */

const solid = () => sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#3a7bd5' } });

want('encoder-jpeg', await solid().jpeg({ quality: 80 }).toBuffer(), {
  kind: 'raster', format: 'jpeg', width: 2400, height: 1600, channels: 3, colourSpace: 'YCbCr',
  chroma: '4:2:0', progressive: false, truncated: false, bitDepth: 8,
});
want('encoder-jpeg-srgb-metadata', await solid().withMetadata({ density: 300 }).jpeg({ quality: 90 }).toBuffer(), {
  kind: 'raster', format: 'jpeg', dpi: 300, width: 2400, icc: true, profile: 'sRGB',
});
want('encoder-jpeg-progressive', await solid().jpeg({ quality: 80, progressive: true }).toBuffer(), {
  kind: 'raster', progressive: true,
});
want('encoder-jpeg-444', await solid().jpeg({ quality: 90, chromaSubsampling: '4:4:4' }).toBuffer(), {
  kind: 'raster', chroma: '4:4:4',
});
want('encoder-png', await solid().png().toBuffer(), {
  kind: 'raster', format: 'png', colourSpace: 'RGB', channels: 3, bitDepth: 8, dpi: 25,
});
want('encoder-png-interlaced', await solid().png({ progressive: true }).toBuffer(), {
  kind: 'raster', interlaced: true,
});
want('encoder-png-alpha-icc', await sharp({ create: { width: 1200, height: 900, channels: 4, background: 'rgba(12,200,90,0.6)' } })
  .withMetadata({ density: 300 }).png().toBuffer(), {
  kind: 'raster', format: 'png', channels: 4, alpha: true, icc: true, profile: 'sRGB', dpi: 300, width: 1200, height: 900,
});
want('encoder-webp-lossy', await solid().webp({ quality: 70 }).toBuffer(), {
  kind: 'raster', format: 'webp', width: 2400, height: 1600, alpha: false, animated: false, truncated: false,
});
want('encoder-webp-lossless-alpha', await sharp({ create: { width: 800, height: 600, channels: 4, background: 'rgba(255,0,0,0.5)' } })
  .webp({ lossless: true }).toBuffer(), {
  kind: 'raster', format: 'webp', width: 800, height: 600, alpha: true, bitDepth: 8,
});
want('encoder-tiff-cmyk', await solid().toColorspace('cmyk').tiff({ compression: 'none' }).toBuffer(), {
  kind: 'raster', format: 'tiff', channels: 4, colourSpace: 'CMYK', bitDepth: 8, dpi: 25, truncated: false,
});
want('encoder-tiff-rgb', await solid().withMetadata({ density: 300 }).tiff().toBuffer(), {
  kind: 'raster', format: 'tiff', channels: 3, colourSpace: 'YCbCr', dpi: 300, icc: true, profile: 'sRGB',
});
want('encoder-gif', await solid().resize(120, 90).gif().toBuffer(), {
  kind: 'raster', format: 'gif', width: 120, height: 90, animated: false, truncated: false, colourSpace: 'Palette',
});
const gifFrames = [
  await solid().resize(120, 90).png().toBuffer(),
  await sharp({ create: { width: 120, height: 90, channels: 3, background: '#d53a3a' } }).png().toBuffer(),
];
// Sharp collapses these two still frames into one page, which is itself the reading
// the probe has to match: no loop block, so not animated.
want('encoder-gif-single-page', await sharp(gifFrames, { animated: true }).gif().toBuffer(), {
  kind: 'raster', format: 'gif', width: 120, height: 180, animated: false, alpha: true, truncated: false,
});

/* ---- vectors ---- */

const svgKitchen = `<svg xmlns="http://www.w3.org/2000/svg" width="210mm" height="297mm" viewBox="0 0 210 297">
  <style>.a{fill:#00ff00}</style>
  <script>document.write(1)</script>
  <g id="Layer 1" data-name="Layer 2">
    <path d="M10 10 L 20 20 C 30 30 40 40 50 50 Z M 5 5 h 10 v 10 z"/>
    <path d=""/>
    <polygon points="0,0 10,0 10,10"/>
    <rect x="1" y="2" width="3" height="4" fill="#ff0000"/>
    <circle cx="5" cy="5" r="5" stroke="url(#g)"/>
    <text x="0" y="0" font-family="Helvetica">hi</text>
    <image href="photo.png" width="10" height="10"/>
    <filter id="f"><feGaussianBlur/></filter>
    <linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient>
    <animate attributeName="x" from="0" to="1"/>
  </g>
</svg>`;
want('svg-kitchen-sink', Buffer.from(svgKitchen, 'utf8'), {
  kind: 'vector', format: 'svg', width: 793.7, height: 1122.5, unit: 'mm', viewBox: true,
  paths: 2, anchors: 17, subpaths: 4, shapes: 3, emptyPaths: 1, groups: 1, named: 1, layers: 1,
  text: 1, fonts: 1, images: 1, filters: 1, gradients: 1, animated: 1, scripts: 1, external: 1,
  styleBlocks: 1, colours: 1, paintOps: 1, colourMode: 'rgb', truncated: false,
}, 'sheet.svg');

const epsKitchen = `%!PS-Adobe-3.0 EPSF-3.0
%%Creator: Adobe Illustrator(R) 8.0
%%LanguageLevel: 2
%%BoundingBox: 12 34 512 434
%%BeginPreview: 100 100 1 1
%%EndPreview
%%DocumentNeededResources: font Helvetica
10 20 m
30 40 l
50 60 70 80 90 100 c
0 0 200 200 re
1 0 0 setrgbcolor
f
0 0 0 1 setcmykcolor
S
(Hello) show
[ (a) ] TJ
%%End
`;
want('eps-kitchen-sink', Buffer.from(epsKitchen, 'latin1'), {
  kind: 'vector', format: 'eps', width: 667, height: 533, unit: 'pt', viewBox: true, offsetOrigin: true,
  paths: 2, anchors: 7, subpaths: 2, text: 2, fonts: 1, paintOps: 2, colourMode: 'mixed',
  emptyPaths: UNKNOWN, named: UNKNOWN, colours: UNKNOWN, masks: UNKNOWN, truncated: false,
}, 'art.eps');

want('eps-submitted-as-ai', Buffer.from(epsKitchen, 'latin1'), { kind: 'vector', format: 'ai' }, 'art.ai');

// Minified PostScript packs several operators onto one line. A scan that takes one
// token per line calls this file an empty page.
const epsOneLine = `%!PS-Adobe-3.0 EPSF-3.0
%%BoundingBox: 0 0 100 100
0 0 m 100 0 l 100 100 l 0 100 l h 0 1 0 setrgbcolor (0 0 m 999 999 l frame) show f
%%End
`;
want('eps-one-line-operators', Buffer.from(epsOneLine, 'latin1'), {
  kind: 'vector', format: 'eps', paths: 1, anchors: 4, subpaths: 1, text: 1, paintOps: 1,
  colourMode: 'rgb', width: 133, height: 133,
}, 'tight.eps');

const pdfKitchen = `%PDF-1.6
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> /XObject << /Im1 6 0 R >> /ExtGState << /GS1 7 0 R >> /Pattern << /P1 8 0 R >> >> /Contents 5 0 R >> endobj
4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
5 0 obj << /Length 4 >> stream
q Q
endstream endobj
6 0 obj << /Type /XObject /Subtype /Image /Width 200 /Height 100 /ColorSpace /DeviceRGB >> endobj
7 0 obj << /Type /ExtGState /CA 0.5 >> endobj
8 0 obj << /Type /Pattern /PatternType 2 /Shading << /ShadingType 3 >> >> endobj
9 0 obj << /ColorSpace /DeviceCMYK >> endobj
%%EOF
`;
want('pdf-kitchen-sink', Buffer.from(pdfKitchen, 'latin1'), {
  kind: 'vector', format: 'pdf', width: 793, height: 1123, unit: 'pt', viewBox: true,
  fonts: 1, images: 1, gradients: 1, opacity: 1, colourMode: 'mixed', layers: 0,
  paths: UNKNOWN, anchors: UNKNOWN, text: UNKNOWN, filters: UNKNOWN, truncated: false,
}, 'art.pdf');

want('pdf-submitted-as-ai', Buffer.from(pdfKitchen, 'latin1'), { kind: 'vector', format: 'ai' }, 'art.ai');

/* ------------------------------------------------------------------- runner */

for (const fixture of fixtures) {
  // Raster detection is by header bytes only; the name never changes the answer.
  let got = await probeRaster(fixture.bytes);
  if (got.kind === 'unknown') got = probeVector(fixture.bytes, fixture.name) ?? got;
  const bad = [];
  for (const [key, expected] of Object.entries(fixture.expect)) {
    if (expected === undefined) continue;
    if (key === 'embedded') {
      for (const [inner, value] of Object.entries(expected)) {
        if (got.embedded?.[inner] !== value) bad.push(`embedded.${inner}: got ${JSON.stringify(got.embedded?.[inner])} want ${JSON.stringify(value)}`);
      }
      continue;
    }
    const actual = got?.[key];
    // Sub-pixel rounding is allowed (millimetres to px); a wrong field is not.
    const close = typeof expected === 'number' && typeof actual === 'number' && Math.abs(actual - expected) <= 0.55;
    if (!close && actual !== expected) bad.push(`${key}: got ${JSON.stringify(actual)} want ${JSON.stringify(expected)}`);
  }
  check(`the probe reads ${fixture.label} correctly`, bad.length === 0, `${bad.join('; ')} | actual ${JSON.stringify(got)}`);
}

/* ------------------------------------------------ how an editor counts paths */

const anchorCases = {
  'M10 10 L 20 20': 2,
  'M0 0 C 1 1 2 2 3 3 C 4 4 5 5 6 6': 3,
  'M0 0 h 10 v 10 h -10 z': 4,
  'M 0 0 l 1 1 2 2 3 3': 4,
  'M0 0 A 5 5 0 0 1 10 10 A 5 5 0 0 0 20 20': 3,
  'M0 0 Q 1 1 2 2 T 3 3': 3,
};
for (const [d, expected] of Object.entries(anchorCases)) {
  check(`anchors counted in "${d}"`, countPathAnchers(d).anchors === expected, String(countPathAnchers(d).anchors));
}

/* ------------------------------------------------------- how a verdict reads */

const byLabel = Object.fromEntries(fixtures.map((fixture) => [fixture.label, fixture]));
const verdict = async (label) => {
  const fixture = byLabel[label];
  let info = await probeRaster(fixture.bytes);
  if (info.kind === 'unknown') info = probeVector(fixture.bytes, fixture.name) ?? info;
  return stockReport(info, fixture.bytes, fixture.name);
};

const verdictLabels = [
  'jpeg-jfif-300dpi', 'jpeg-cmyk-no-app14', 'tiff-cmyk-icc', 'encoder-jpeg', 'encoder-png-alpha-icc',
  'not-a-picture', 'svg-kitchen-sink', 'eps-kitchen-sink', 'eps-one-line-operators', 'pdf-kitchen-sink',
];
for (const label of verdictLabels) {
  const report = await verdict(label);
  if (!report.readable) {
    check(`${label} refuses to grade an unreadable file`, report.checks.length === 1 && report.ready.length === 0);
    continue;
  }
  const flagged = report.fit.length - report.ready.length - report.blocked.length;
  check(`${label} grades all eight platforms`, report.fit.length === 8 && report.checks.length >= 11, `${report.fit.length} fits, ${report.checks.length} rows`);
  check(`${label} keeps ready and blocked apart`, report.ready.every((id) => !report.blocked.includes(id)));
  check(`${label} gives every refusal a reason`, report.fit.every((row) => row.state !== 'fail' || row.reasons.length > 0));
  check(`${label} never fails a platform over a density tag`, report.fit.every((row) => row.reasons.every((text) => !/\bdpi\b/i.test(text))));
  check(`${label} keeps reviewer-only rules out of the verdict`, report.fit.every((row) => row.notes.every((text) => !row.reasons.includes(text))));
  check(`${label} says what a header cannot prove`, report.caveats.length >= 3, String(report.caveats.length));
  const tallyText = report.headline.split(' \u00b7 ').pop();
  const tally = /^(\d+) of 8 platforms take it$/.exec(tallyText) ?? /^(\d+) clean, (\d+) flagged, (\d+) refused$/.exec(tallyText) ?? /^all 8 platforms take it$/.exec(tallyText);
  check(`${label} headline matches its own counts`, tally !== null && (report.blocked.length
    ? Number(tally[1]) === report.ready.length
    : tally[3] === undefined
      ? true
      : Number(tally[1]) === report.ready.length && Number(tally[2]) === flagged && Number(tally[3]) === report.blocked.length), tallyText);
}

const cmykReport = await verdict('tiff-cmyk-icc');
check('a CMYK photo fails the colour row rather than the size row', cmykReport.checks.some((row) => row.id === 'colour' && row.state === 'fail' && row.platforms.includes('adobe')));
check('a CMYK photo is refused by the platforms that state RGB only', cmykReport.blocked.includes('adobe') && cmykReport.blocked.includes('alamy'));

const tinyReport = await verdict('jpeg-jfif-dpcm');
check('a small JPEG is refused with its floor named', tinyReport.fit.some((row) => row.state === 'fail' && row.reasons.some((text) => /floor/.test(text))), JSON.stringify(tinyReport.fit.find((row) => row.id === 'adobe')?.reasons));

const oneLineReport = await verdict('eps-one-line-operators');
check('one-line PostScript is still graded as artwork', oneLineReport.checks.some((row) => row.id === 'paths' && row.state === 'pass'), JSON.stringify(oneLineReport.checks.find((row) => row.id === 'paths')));

/* ------------------------------------------------------ how the probes work */

const rasterSrc = await read('src/lib/stockProbe.ts');
const vectorSrc = await read('src/lib/vectorProbe.ts');

check('the probes decode no pixels', !/createElement|getContext|new Image|document\.|window\./.test(rasterSrc + vectorSrc));
check('the probes import nothing', !/^import .*from '(?!node:)/m.test(rasterSrc + vectorSrc), /^(import|export .*from)[^\n]*/m.exec(rasterSrc + vectorSrc)?.[0]);
check('a fact the container hides is UNKNOWN, never zero', UNKNOWN === -1 && /paths: UNKNOWN/.test(vectorSrc) && /anchors: UNKNOWN/.test(vectorSrc));
check('a vector format comes from the extension, not the creator', /format: extension === 'ai' \? 'ai' : 'eps'/.test(vectorSrc) && /format: extension === 'ai' \? 'ai' : 'pdf'/.test(vectorSrc));
check('an oversized PDF is scanned by slice, not copied', /const cap = /.test(vectorSrc) && /latinText\(bytes, bytes\.length - /.test(vectorSrc));
check('BigTIFF is refused instead of misread as TIFF 6', /!== 42/.test(rasterSrc));
check('a JPEG is only called RGB when APP14 says so', /u8\(adobe, 12\)/.test(rasterSrc));
check('an ICC profile split over APP2 segments is rejoined', /concatParts/.test(rasterSrc));

/* ----------------------------------------- how the checker page is assembled */

const pageSrc = await read('src/pages/tools/TechnicalChecker.tsx');
const styles = await read('src/index.css');

const used = [...new Set([...pageSrc.matchAll(/className=\{?["\x27\x60]([^"\x27\x60]+)["\x27\x60]/g)]
  .flatMap((match) => match[1].split(/\s+/))
  .filter((name) => /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)))];
for (const name of used) {
  check('.' + name + ' is styled', styles.includes('.' + name));
}

// The verdict column measures 380 px in the app, so a four-column tile grid left
// seven platform names cut off. auto-fill plus a 150 px floor is the measured
// minimum: the widest word mark needs 77 px and the tile furniture needs 70 px.
const fitGrid = styles.match(/\.fit-grid \{([^]*?)\n\}/)?.[1] ?? '';
check('platform tiles size themselves from the column, not a fixed count', /repeat\(auto-(fill|fit), minmax\(\d+px/.test(fitGrid), fitGrid.trim());
const floor = Number(fitGrid.match(/minmax\((\d+)px/)?.[1] ?? 0);
check('the tightest tile still fits a platform name', floor >= 150, String(floor));
check('a long name ellipsises instead of pushing tiles apart', /\.fit-tile \{[^]*?min-width: 0;/.test(styles) && /\.fit-tile \.platform-word \{[^]*?text-overflow: ellipsis;/.test(styles));
for (const state of ['pass', 'warn', 'fail', 'unknown']) {
  check('the ' + state + ' tile reads differently', styles.includes('.fit-tile.is-' + state + ' {'));
}

check('an unreadable file is named as one', pageSrc.includes("'not an image or a vector file'"));
check('the checker never leaves the machine', !/fetch\(|XMLHttpRequest|WebSocket|apiKey|api_key/i.test(pageSrc));
check('the stack is capped and an oversized file is skipped', /CHECK_STACK = (\d+)/.test(pageSrc) && pageSrc.includes('file.size <= CHECK_MAX'));

await rm(outfile, { force: true });
await rm(dir, { recursive: true, force: true });

console.log(`\n${failures.length ? '✗' : '✓'} stock probes ${failures.length ? `failed (${failures.length})` : `passed (${fixtures.length} fixtures)`}`);
if (failures.length) process.exitCode = 1;
