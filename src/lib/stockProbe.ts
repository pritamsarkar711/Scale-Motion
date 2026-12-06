/**
 * Byte-level raster probe for the Technical Checker.
 *
 * Nothing here decodes pixels: every number is what the file's own container
 * header states, which is exactly what a marketplace bot reads before a human
 * sees the file. That keeps the check instant on a 60 MB TIFF, free of side
 * effects, and identical in the app and in the QA harness, because no DOM and no
 * network sits in the path.
 *
 * A field stays empty, false or null when the format does not carry it. The judge
 * in stockCheck.ts relies on that to tell "the file says no" apart from "the file
 * does not say".
 */

/* ------------------------------------------------------------------- readers */

function u8(b: Uint8Array, o: number): number {
  return o >= 0 && o < b.length ? b[o] : 0;
}

function u16be(b: Uint8Array, o: number): number {
  return (u8(b, o) << 8) | u8(b, o + 1);
}

function u16le(b: Uint8Array, o: number): number {
  return u8(b, o) | (u8(b, o + 1) << 8);
}

function u32be(b: Uint8Array, o: number): number {
  return ((u8(b, o) << 24) | (u8(b, o + 1) << 16) | (u8(b, o + 2) << 8) | u8(b, o + 3)) >>> 0;
}

function u32le(b: Uint8Array, o: number): number {
  return (u8(b, o) | (u8(b, o + 1) << 8) | (u8(b, o + 2) << 16) | (u8(b, o + 3) << 24)) >>> 0;
}

function i32le(b: Uint8Array, o: number): number {
  return u32le(b, o) | 0;
}

function text(b: Uint8Array, o: number, n: number): string {
  let out = '';
  for (let i = 0; i < n; i += 1) out += String.fromCharCode(u8(b, o + i));
  return out;
}

function at(b: Uint8Array, o: number, signature: string): boolean {
  if (o < 0 || o + signature.length > b.length) return false;
  for (let i = 0; i < signature.length; i += 1) if (u8(b, o + i) !== signature.charCodeAt(i)) return false;
  return true;
}

/* ---------------------------------------------------------------------- ICC */

export interface IccInfo {
  /** Colour space the profile is built for: RGB, CMYK, Grayscale, Lab. */
  space: string;
  /** Human-readable profile description, e.g. "sRGB IEC61966-2.1". */
  name: string;
}

const ICC_SPACES: Record<string, string> = {
  'RGB ': 'RGB',
  CMYK: 'CMYK',
  GRAY: 'Grayscale',
  'Lab ': 'Lab',
  'Luv ': 'Luv',
  YCbC: 'YCbCr',
};

/**
 * Reads the fixed header of an ICC profile plus its description tag.
 *
 * A buffer that does not line up with the specification returns null rather than
 * a plausible-looking guess, so an unreadable profile shows as "no profile
 * description" instead of silently claiming sRGB.
 */
export function readIccProfile(profile: Uint8Array): IccInfo | null {
  if (profile.length < 132) return null;
  const declared = u32be(profile, 0);
  if (declared < 128 || declared > profile.length + 1024) return null;
  const tagCount = u32be(profile, 128);
  if (tagCount > 256) return null;
  let name = '';
  for (let i = 0; i < tagCount; i += 1) {
    const entry = 132 + i * 12;
    if (entry + 12 > profile.length) break;
    const signature = text(profile, entry, 4);
    const offset = u32be(profile, entry + 4);
    const size = u32be(profile, entry + 8);
    if (offset + size > profile.length || size < 12) continue;
    // Every writer signs this tag "desc", but the payload is either the old ASCII
    // structure or the multilingual "mluc" that lcms and Adobe emit now, so the payload
    // type decides. Requiring the pair to match skips every v4 profile, which is most of
    // them, and the checker then claims a named profile is unnamed.
    const payload = text(profile, offset, 4);
    if (signature !== 'desc' && signature !== 'mluc') continue;
    if (payload === 'desc') {
      const length = u32be(profile, offset + 8);
      name = text(profile, offset + 12, Math.max(0, Math.min(length - 1, size - 12))).replace(/\0.*$/, '');
      break;
    }
    if (payload === 'mluc') {
      const records = u32be(profile, offset + 8);
      const recordSize = u32be(profile, offset + 12);
      if (records < 1 || recordSize < 12) break;
      let record = offset + 16;
      for (let r = 0; r < records; r += 1) {
        if (text(profile, offset + 16 + r * recordSize, 2) === 'en') {
          record = offset + 16 + r * recordSize;
          break;
        }
      }
      // strLength counts bytes of UTF-16 and strOffset counts from the start of the tag.
      const length = u32be(profile, record + 4);
      const start = offset + u32be(profile, record + 8);
      let out = '';
      for (let i = 0; i + 1 < length && start + i + 1 < profile.length; i += 2) out += String.fromCharCode(u16be(profile, start + i));
      name = out;
      break;
    }
  }
  const rawSpace = text(profile, 16, 4);
  return { space: ICC_SPACES[rawSpace] ?? rawSpace.trim(), name: name.trim() };
}

/* ---------------------------------------------------------------- EXIF/TIFF */

interface IfdValue {
  count: number;
  values: number[];
  /** The field's own bytes, so blob tags such as an embedded profile stay readable. */
  raw: Uint8Array;
}

/** Width in bytes of one TIFF field of this type, or 0 for a type we ignore. */
function tiffTypeWidth(type: number): number {
  if (type === 1 || type === 2 || type === 6 || type === 7 || type === 13) return 1;
  if (type === 3 || type === 8 || type === 12) return 2;
  if (type === 4 || type === 9 || type === 11) return 4;
  if (type === 5 || type === 10) return 8;
  return 0;
}

interface Ifd {
  tags: Map<number, IfdValue>;
  /** Byte offset of the following IFD, or 0 when this is the last page. */
  next: number;
}

/**
 * Walks one IFD and returns its tags plus the pointer to the next page.
 *
 * Used for TIFF files themselves and for the EXIF block inside JPEG, since both
 * are the same structure. Rationals come back as the divided value because every
 * consumer here wants a number, not a fraction.
 */
function readIfd(bytes: Uint8Array, le: boolean, ifdOffset: number): Ifd | null {
  if (ifdOffset <= 0 || ifdOffset + 2 > bytes.length) return null;
  const count = le ? u16le(bytes, ifdOffset) : u16be(bytes, ifdOffset);
  if (count > 512) return null;
  const tags = new Map<number, IfdValue>();
  for (let i = 0; i < count; i += 1) {
    const entry = ifdOffset + 2 + i * 12;
    if (entry + 12 > bytes.length) break;
    const read16 = (o: number) => (le ? u16le(bytes, o) : u16be(bytes, o));
    const read32 = (o: number) => (le ? u32le(bytes, o) : u32be(bytes, o));
    const tag = read16(entry);
    const type = read16(entry + 2);
    const num = read32(entry + 4);
    const width = tiffTypeWidth(type);
    if (!width || !num || num > 1_048_576) continue;
    const total = width * num;
    const valueAt = total <= 4 ? entry + 8 : read32(entry + 8);
    if (valueAt <= 0 || valueAt + Math.min(total, 64) > bytes.length) continue;
    const values: number[] = [];
    for (let v = 0; v < Math.min(num, 8); v += 1) {
      const at2 = valueAt + v * width;
      if (at2 + width > bytes.length) break;
      if (type === 1 || type === 7) values.push(u8(bytes, at2));
      else if (type === 3 || type === 8 || type === 12) values.push(read16(at2));
      else if (type === 4 || type === 11 || type === 13) values.push(read32(at2));
      else if (type === 9) values.push(i32le(bytes, at2));
      else if (type === 5) values.push(read32(at2) / Math.max(1, read32(at2 + 4)));
      else if (type === 10) values.push((read32(at2) | 0) / (read32(at2 + 4) | 0 || 1));
      else if (type === 2) values.push(read32(at2));
    }
    tags.set(tag, { count: num, values, raw: bytes.subarray(valueAt, Math.min(valueAt + total, bytes.length)) });
  }
  const pointer = ifdOffset + 2 + count * 12;
  const next = pointer + 4 <= bytes.length ? (le ? u32le(bytes, pointer) : u32be(bytes, pointer)) : 0;
  return { tags, next: next > 0 && next < bytes.length ? next : 0 };
}

/* ------------------------------------------------------------------ deflate */

/**
 * Expands one zlib stream with the platform's own decompressor.
 *
 * Chromium ships DecompressionStream and so does Node, which keeps PNG's
 * compressed ICC profile readable on both sides without adding a dependency.
 */
export async function inflateZlib(bytes: Uint8Array): Promise<Uint8Array | null> {
  const Stream = (globalThis as {
    DecompressionStream?: new (format: 'deflate' | 'deflate-raw' | 'gzip') => TransformStream<Uint8Array, Uint8Array>;
  }).DecompressionStream;
  if (typeof Stream !== 'function' || !bytes.length) return null;
  try {
    // A fresh buffer keeps the view type one BlobPart accepts regardless of where the
    // slice came from.
    const response = new Response(new Blob([new Uint8Array(bytes).buffer]).stream().pipeThrough(new Stream('deflate')));
    return new Uint8Array(await response.arrayBuffer());
  } catch {
    return null;
  }
}

/** Joins one payload that a container split across several markers. */
function concatParts(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/* --------------------------------------------------------------------- JPEG */

function jpegChroma(components: { id: number; sampling: number }[]): string {
  if (components.length !== 3) return '';
  const first = components[0]?.sampling ?? 0;
  const second = components[1]?.sampling ?? 0;
  const h = first >> 4;
  const v = first & 0xf;
  const h2 = second >> 4;
  const v2 = second & 0xf;
  if (h === 1 && v === 1 && h2 === 1 && v2 === 1) return '4:4:4';
  if (h === 2 && v === 2 && h2 === 1 && v2 === 1) return '4:2:0';
  if (h === 2 && v === 1 && h2 === 1 && v2 === 1) return '4:2:2';
  if (h === 1 && v === 2 && h2 === 1 && v2 === 1) return '4:4:0';
  if (h === 4 && v === 1 && h2 === 2 && v2 === 1) return '4:1:1';
  return '';
}

async function probeJpeg(b: Uint8Array): Promise<RasterInfo | null> {
  if (b.length < 4 || u8(b, 0) !== 0xff || u8(b, 1) !== 0xd8) return null;
  let offset = 2;
  let sof: { marker: number; payload: Uint8Array } | null = null;
  let jfif: Uint8Array | null = null;
  let adobe: Uint8Array | null = null;
  const iccParts: Uint8Array[] = [];
  let exif: Uint8Array | null = null;
  let hasXmp = false;
  let hasIptc = false;
  let comment = '';
  while (offset + 3 < b.length) {
    if (u8(b, offset) !== 0xff) {
      offset += 1;
      continue;
    }
    let marker = u8(b, offset + 1);
    let at2 = offset + 2;
    while (marker === 0xff && at2 < b.length) {
      marker = u8(b, at2);
      at2 += 1;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset = at2;
      continue;
    }
    // Scan data carries no further headers, so the walk stops at start-of-scan.
    if (marker === 0xda || marker === 0xd9) break;
    if (at2 + 2 > b.length) break;
    const length = u16be(b, at2);
    const end = at2 + length;
    if (length < 2 || end > b.length) break;
    const payload = b.subarray(at2 + 2, end);
    const frame = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
      || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
    if (frame) sof = { marker, payload };
    else if (marker === 0xe0 && at(payload, 0, 'JFIF\0')) jfif = payload;
    else if (marker === 0xe1 && at(payload, 0, 'Exif\0\0')) exif = payload.subarray(6);
    else if (marker === 0xe1 && at(payload, 0, 'http://ns.adobe.com/xap/1.0/')) hasXmp = true;
    else if (marker === 0xe2 && at(payload, 0, 'ICC_PROFILE\0')) iccParts.push(payload.subarray(14));
    else if (marker === 0xed && at(payload, 0, 'Photoshop 3.0\0')) hasIptc = true;
    else if (marker === 0xee && at(payload, 0, 'Adobe\0')) adobe = payload;
    else if (marker === 0xfe) comment = new TextDecoder('latin1').decode(payload).replace(/\0/g, ' ').trim().slice(0, 120);
    offset = end;
  }
  if (!sof) return null;
  const precision = u8(sof.payload, 0);
  const height = u16be(sof.payload, 1);
  const width = u16be(sof.payload, 3);
  const componentCount = u8(sof.payload, 5);
  const components: { id: number; sampling: number }[] = [];
  for (let i = 0; i < componentCount; i += 1) {
    const base = 6 + i * 3;
    if (base + 2 >= sof.payload.length) break;
    components.push({ id: u8(sof.payload, base), sampling: u8(sof.payload, base + 1) });
  }
  // APP14 Adobe: "Adobe\0" (6) + version (2) + two flag words (4) + transform (1).
  const transform = adobe && adobe.length > 12 ? u8(adobe, 12) : -1;
  const rgbIds = components.length === 3 && components.every((c, i) => c.id === i + 82);
  let colourSpace = 'Unknown';
  if (componentCount === 1) colourSpace = 'Grayscale';
  else if (componentCount === 3) colourSpace = rgbIds || transform === 2 ? 'RGB' : 'YCbCr';
  else if (componentCount === 4) colourSpace = transform === 0 || rgbIds ? 'CMYK' : 'YCCK';
  else if (componentCount > 4) colourSpace = 'Multichannel';

  let dpi: number | null = null;
  // JFIF: "JFIF\0" (5) + version (2) + units (1) + Xdensity (2) + Ydensity (2).
  if (jfif && jfif.length >= 10) {
    const unit = u8(jfif, 7);
    const density = u16be(jfif, 8);
    if (unit === 1 && density) dpi = density;
    else if (unit === 2 && density) dpi = Math.round(density * 2.54);
  }
  let orientation = 1;
  if (exif && exif.length > 8) {
    const le = at(exif, 0, 'II');
    const ifd = readIfd(exif, le, le ? u32le(exif, 4) : u32be(exif, 4));
    orientation = ifd?.tags.get(0x0112)?.values[0] ?? 1;
    // Many encoders write the resolution only into IFD0, leaving JFIF silent.
    const xRes = ifd?.tags.get(0x011a)?.values[0] ?? 0;
    const resUnit = ifd?.tags.get(0x0128)?.values[0] ?? 2;
    if (dpi === null && xRes) dpi = resUnit === 3 ? Math.round(xRes * 2.54) : resUnit === 2 ? Math.round(xRes) : null;
  }
  // A profile larger than one marker arrives as numbered APP2 segments, so the
  // segments are rejoined before the header is read.
  const icc = iccParts.length ? concatParts(iccParts) : null;
  let profile = '';
  if (icc) profile = readIccProfile(icc)?.name ?? '';

  return {
    kind: 'raster',
    format: 'jpeg',
    width,
    height,
    bitDepth: precision,
    channels: componentCount,
    colourSpace,
    profile,
    icc: Boolean(icc),
    dpi,
    alpha: false,
    animated: false,
    progressive: sof.marker === 0xc2,
    interlaced: false,
    truncated: !(b.length >= 2 && u8(b, b.length - 2) === 0xff && u8(b, b.length - 1) === 0xd9),
    orientation,
    chroma: jpegChroma(components),
    embedded: { xmp: hasXmp, iptc: hasIptc, exif: Boolean(exif), comment },
  };
}

/* ---------------------------------------------------------------------- PNG */

async function probePng(b: Uint8Array): Promise<RasterInfo | null> {
  if (!at(b, 0, '\x89PNG\r\n\x1a\n')) return null;
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colourType = -1;
  let interlace = 0;
  let iccName = '';
  let iccBytes: Uint8Array | null = null;
  let declaredSrgb = false;
  let phys: { unit: number; x: number } | null = null;
  let trns = false;
  let animated = false;
  let hasXmp = false;
  let hasExif = false;
  let sawIend = false;
  while (offset + 12 <= b.length) {
    const length = u32be(b, offset);
    const type = text(b, offset + 4, 4);
    const end = offset + 12 + length;
    if (length > b.length || end > b.length) break;
    const data = b.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR' && length >= 13) {
      width = u32be(data, 0);
      height = u32be(data, 4);
      bitDepth = u8(data, 8);
      colourType = u8(data, 9);
      interlace = u8(data, 12);
    } else if (type === 'iCCP') {
      const zero = data.indexOf(0);
      iccName = zero > 0 ? new TextDecoder('latin1').decode(data.subarray(0, zero)) : '';
      iccBytes = zero >= 0 && data.length > zero + 2 ? data.subarray(zero + 2) : null;
    } else if (type === 'sRGB') {
      declaredSrgb = true;
    } else if (type === 'pHYs' && length >= 9) {
      phys = { unit: u8(data, 8), x: u32be(data, 0) };
    } else if (type === 'tRNS') {
      trns = true;
    } else if (type === 'acTL') {
      animated = true;
    } else if (type === 'eXIf') {
      hasExif = true;
    } else if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
      const zero = data.indexOf(0);
      if (zero > 0 && new TextDecoder('latin1').decode(data.subarray(0, zero)).toLowerCase() === 'xml:com.adobe.xmp') hasXmp = true;
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }
    offset = end;
  }
  if (!width || !height) return null;

  const palette = colourType === 3;
  let colourSpace = palette ? 'Palette' : colourType === 0 || colourType === 4 ? 'Grayscale' : 'RGB';
  const expanded = iccBytes ? readIccProfile(await inflateZlib(iccBytes) ?? new Uint8Array()) : null;
  if (expanded?.space) colourSpace = expanded.space;
  let dpi: number | null = null;
  if (phys?.unit === 1 && phys.x) dpi = Math.round(phys.x / 39.3701);

  return {
    kind: 'raster',
    format: 'png',
    width,
    height,
    bitDepth,
    channels: colourType === 6 ? 4 : colourType === 4 ? 2 : palette ? 3 : colourType === 2 ? 3 : 1,
    colourSpace,
    profile: expanded?.name || (declaredSrgb ? 'sRGB' : iccName),
    icc: Boolean(iccBytes) || declaredSrgb,
    dpi,
    alpha: colourType === 6 || colourType === 4 || trns,
    animated,
    progressive: false,
    interlaced: interlace === 1,
    truncated: !sawIend,
    orientation: 1,
    chroma: '',
    embedded: { xmp: hasXmp, iptc: false, exif: hasExif, comment: '' },
  };
}

/* --------------------------------------------------------------------- WebP */

async function probeWebp(b: Uint8Array): Promise<RasterInfo | null> {
  if (!at(b, 0, 'RIFF') || !at(b, 8, 'WEBP')) return null;
  let offset = 12;
  let width = 0;
  let height = 0;
  let alpha = false;
  let animated = false;
  let lossless = false;
  let bitDepth = 8;
  let icc: Uint8Array | null = null;
  let hasXmp = false;
  let hasExif = false;
  let sawVp8 = false;
  while (offset + 8 <= b.length) {
    const type = text(b, offset, 4);
    const size = u32le(b, offset + 4);
    const dataStart = offset + 8;
    const end = dataStart + size + (size % 2);
    if (size > b.length || end > b.length) break;
    const data = b.subarray(dataStart, dataStart + size);
    if (type === 'VP8 ' && size >= 12) {
      // Three frame tag bytes, the 9d 01 2a start code, then two 14 bit sizes.
      sawVp8 = true;
      width = (u8(data, 6) | (u8(data, 7) << 8)) & 0x3fff;
      height = (u8(data, 8) | (u8(data, 9) << 8)) & 0x3fff;
    } else if (type === 'VP8L' && size >= 5) {
      sawVp8 = true;
      lossless = true;
      // One 32 bit word holds the two 14 bit sizes, the alpha hint and the version.
      const header = u32le(data, 1);
      width = 1 + (header & 0x3fff);
      height = 1 + ((header >>> 14) & 0x3fff);
      alpha = ((header >>> 28) & 0x01) === 1;
      bitDepth = 8 << ((header >>> 29) & 0x07);
    } else if (type === 'VP8X' && size >= 10) {
      sawVp8 = true;
      const flags = u8(data, 0);
      alpha = (flags & 0x10) === 0x10;
      animated = (flags & 0x02) === 0x02;
      width = 1 + (u8(data, 4) | (u8(data, 5) << 8) | (u8(data, 6) << 16));
      height = 1 + (u8(data, 7) | (u8(data, 8) << 8) | (u8(data, 9) << 16));
    } else if (type === 'ICCP') {
      icc = data;
    } else if (type === 'XMP ') {
      hasXmp = true;
    } else if (type === 'EXIF') {
      hasExif = true;
    } else if (type === 'ANMF') {
      animated = true;
    }
    offset = end;
  }
  if (!sawVp8 || !width || !height) return null;
  const expanded = icc ? readIccProfile(icc) : null;
  return {
    kind: 'raster',
    format: 'webp',
    width,
    height,
    bitDepth,
    channels: alpha ? 4 : 3,
    colourSpace: expanded?.space ?? (lossless ? 'RGB' : 'YCbCr'),
    profile: expanded?.name ?? '',
    icc: Boolean(icc),
    dpi: null,
    alpha,
    animated,
    progressive: false,
    interlaced: false,
    // RIFF states its own length, so a short file is a known short file.
    truncated: u32le(b, 4) + 8 > b.length,
    orientation: 1,
    chroma: '',
    embedded: { xmp: hasXmp, iptc: false, exif: hasExif, comment: lossless ? 'lossless' : '' },
  };
}

/* ---------------------------------------------------------------------- GIF */

function probeGif(b: Uint8Array): RasterInfo | null {
  if (!at(b, 0, 'GIF8')) return null;
  const width = u16le(b, 6);
  const height = u16le(b, 8);
  const packed = u8(b, 10);
  const bits = (packed >> 4) & 0x07;
  let offset = (packed & 0x80) === 0x80 ? 13 + 3 * (2 << (packed & 0x07)) : 13;
  let frames = 0;
  let looped = false;
  let alpha = false;
  let interlaced = false;
  while (offset + 9 < b.length) {
    const block = u8(b, offset);
    if (block === 0x3b) break;
    if (block === 0x2c) {
      // Image descriptor: 8 coordinate bytes after the label, then a packed byte.
      frames += 1;
      const packed = u8(b, offset + 9);
      if ((packed & 0x40) === 0x40) interlaced = true;
      offset += 10;
      if ((packed & 0x80) === 0x80) offset += 3 * (2 << (packed & 0x07));
      offset += 1;
      while (offset < b.length && u8(b, offset) !== 0) offset += u8(b, offset) + 1;
      offset += 1;
      continue;
    }
    if (block === 0x21) {
      const label = u8(b, offset + 1);
      if (label === 0xff && b.length > offset + 15 && at(b, offset + 3, 'NETSC')) looped = true;
      // Graphic control extension, first bit of its packed field, is transparency.
      if (label === 0xf9 && (u8(b, offset + 3) & 0x01) === 0x01) alpha = true;
      offset += 2;
      while (offset < b.length && u8(b, offset) !== 0) offset += u8(b, offset) + 1;
      offset += 1;
      continue;
    }
    break;
  }
  if (!width || !height) return null;
  return {
    kind: 'raster',
    format: 'gif',
    width,
    height,
    bitDepth: bits + 1,
    channels: 3,
    colourSpace: 'Palette',
    profile: '',
    icc: false,
    dpi: null,
    alpha,
    animated: looped || frames > 1,
    progressive: false,
    interlaced,
    // The 0x3b trailer is the last byte of a GIF, which is the only completion the
    // container can be checked against without walking every pixel block.
    truncated: u8(b, b.length - 1) !== 0x3b,
    orientation: 1,
    chroma: '',
    embedded: { xmp: false, iptc: false, exif: false, comment: looped ? 'looping' : '' },
  };
}

/* --------------------------------------------------------------------- TIFF */

const TIFF_COLOURS: Record<number, string> = {
  0: 'Grayscale',
  1: 'Grayscale',
  2: 'RGB',
  3: 'Palette',
  5: 'CMYK',
  6: 'YCbCr',
  7: 'Lab',
  8: 'Multichannel',
};

function probeTiff(b: Uint8Array): RasterInfo | null {
  const le = at(b, 0, 'II');
  if (!le && !at(b, 0, 'MM')) return null;
  // BigTIFF (version 43) uses 8 byte offsets and 8 byte entry counts, so reading it
  // with the TIFF 6 walk would invent nonsense instead of admitting it cannot look.
  if ((le ? u16le(b, 2) : u16be(b, 2)) !== 42) return null;
  const ifd = readIfd(b, le, le ? u32le(b, 4) : u32be(b, 4));
  if (!ifd) return null;
  const pick = (tag: number) => ifd.tags.get(tag)?.values ?? [];
  const width = pick(256)[0] ?? 0;
  const height = pick(257)[0] ?? 0;
  if (!width || !height) return null;
  const bits = pick(258);
  const photometric = pick(262)[0] ?? -1;
  const samples = pick(277)[0] ?? Math.max(1, bits.length);
  const extra = pick(338);
  const resolution = pick(282)[0] ?? 0;
  const unit = pick(296)[0] ?? 2;
  const iccTag = ifd.tags.get(34675);
  let pages = 1;
  if (le ? u32le(b, 4) : u32be(b, 4)) {
    let next = ifd.next;
    while (next > 0 && pages < 8) {
      const page = readIfd(b, le, next);
      if (!page) break;
      pages += 1;
      next = page.next;
    }
  }
  const iccProfile = iccTag ? readIccProfile(iccTag.raw)?.name ?? '' : '';
  // Strips are addressed by offset, so the end of the last one is the length the
  // file itself promises; that is the only truncation a header can prove here.
  const stripEnd = pick(273).reduce((max, start, i) => Math.max(max, start + (pick(279)[i] ?? 0)), 0);
  return {
    kind: 'raster',
    format: 'tiff',
    width,
    height,
    bitDepth: bits.length ? Math.max(...bits) : 8,
    channels: samples,
    // Tag 5 is CMYK in the Adobe/libtiff convention every exporter uses and Lab in
    // TIFF 6.0, so the sample count decides.
    colourSpace: photometric === 5 && samples !== 4 ? 'Lab' : TIFF_COLOURS[photometric] ?? 'Unknown',
    profile: iccProfile || (iccTag ? `${iccTag.count} byte profile in tag 34675` : ''),
    icc: Boolean(iccTag),
    // Unit 2 counts dots per inch, unit 3 dots per centimetre.
    dpi: resolution ? (unit === 3 ? Math.round(resolution * 2.54) : unit === 2 ? Math.round(resolution) : null) : null,
    alpha: extra.length > 0,
    animated: pages > 1,
    progressive: false,
    interlaced: (pick(34377)[0] ?? 1) === 2,
    truncated: stripEnd > b.length,
    orientation: pick(274)[0] ?? 1,
    chroma: '',
    embedded: {
      xmp: ifd.tags.has(700),
      iptc: ifd.tags.has(33723),
      // Tag 34665 is the EXIF sub-IFD pointer; its absence means no EXIF at all.
      exif: ifd.tags.has(34665),
      comment: pages > 1 ? `${pages} pages` : '',
    },
  };
}

/* ---------------------------------------------------------------------- BMP */

function probeBmp(b: Uint8Array): RasterInfo | null {
  if (!at(b, 0, 'BM')) return null;
  const width = Math.abs(i32le(b, 18));
  const height = Math.abs(i32le(b, 22));
  if (!width || !height) return null;
  const header = u32le(b, 14);
  const bitCount = u16le(b, 28);
  const compression = u32le(b, 30);
  const perMeter = u32le(b, 38);
  const declared = u32le(b, 2);
  return {
    kind: 'raster',
    format: 'bmp',
    width,
    height,
    bitDepth: bitCount,
    channels: bitCount >= 32 ? 4 : bitCount >= 24 ? 3 : 1,
    colourSpace: bitCount <= 8 ? 'Palette' : 'RGB',
    profile: '',
    icc: false,
    dpi: perMeter ? Math.round(perMeter / 39.3701) : null,
    alpha: bitCount === 32,
    animated: false,
    progressive: false,
    interlaced: false,
    // bfSize is the size the file promises, so a shorter file is the missing one.
    truncated: declared > 0 && b.length < declared,
    orientation: 1,
    chroma: '',
    embedded: {
      xmp: false,
      iptc: false,
      exif: false,
      comment: compression ? `compression ${compression}` : header === 12 ? 'old 12 byte DIB header' : '',
    },
  };
}

/* ---------------------------------------------------------------------- PSD */

const PSD_MODES: Record<number, string> = {
  0: 'Bitmap',
  1: 'Grayscale',
  2: 'Indexed',
  3: 'RGB',
  4: 'CMYK',
  7: 'Multichannel',
  8: 'Duotone',
  9: 'Lab',
};

function probePsd(b: Uint8Array): RasterInfo | null {
  // Signature(4) + reserved(6) + version(2) + channels(2) + rows(4) + columns(4)
  // + depth(2) + colour mode(2).
  if (!at(b, 0, '8BPS') || b.length < 26) return null;
  const version = u16be(b, 10);
  const channels = u16be(b, 12);
  const height = u32be(b, 14);
  const width = u32be(b, 18);
  const depth = u16be(b, 22);
  const mode = u16be(b, 24);
  const rgbBase = mode === 4 ? 4 : mode === 1 || mode === 0 ? 1 : 3;
  return {
    kind: 'raster',
    format: 'psd',
    width,
    height,
    bitDepth: depth,
    channels,
    colourSpace: PSD_MODES[mode] ?? 'Unknown',
    profile: '',
    icc: false,
    dpi: null,
    alpha: channels > rgbBase,
    animated: false,
    progressive: false,
    interlaced: false,
    truncated: false,
    orientation: 1,
    chroma: '',
    embedded: {
      xmp: false,
      iptc: false,
      exif: false,
      comment: version === 2 ? 'large document format' : version === 1 ? '' : `psd version ${version}`,
    },
  };
}

/* ----------------------------------------------------- HEIF / AVIF (ftyp) */

const FTYP_BRANDS = /^(hei[cf]|mif1|msf1|avif|avis|isom|iso2)$/;

function probeHeif(b: Uint8Array): RasterInfo | null {
  if (text(b, 4, 4) !== 'ftyp') return null;
  const brand = text(b, 8, 4).trim();
  if (!FTYP_BRANDS.test(brand)) return null;
  let width = 0;
  let height = 0;
  let channels = 3;
  let bitDepth = 8;
  let colourSpace = 'YCbCr';
  let profile = '';
  let guard = 0;
  const scan = (start: number, end: number) => {
    let offset = start;
    while (offset + 8 <= end && guard < 3000) {
      guard += 1;
      const size = u32be(b, offset);
      const type = text(b, offset + 4, 4);
      const boxEnd = size >= 8 ? Math.min(offset + size, end) : end;
      if (boxEnd <= offset + 8) break;
      if (type === 'ispe' && boxEnd - offset >= 20) {
        width = u32be(b, offset + 12);
        height = u32be(b, offset + 16);
      } else if (type === 'pixi' && boxEnd - offset >= 15) {
        channels = u8(b, offset + 13) || channels;
        bitDepth = u8(b, offset + 14) || bitDepth;
      } else if (type === 'colr' && boxEnd - offset >= 18) {
        const kind = text(b, offset + 8, 4);
        // Matrix coefficients of zero mean the samples are already RGB.
        if (kind === 'nclx') colourSpace = u16be(b, offset + 16) === 0 ? 'RGB' : 'YCbCr';
        else if (kind === 'rICC' || kind === 'prof') profile = readIccProfile(b.subarray(offset + 12, boxEnd))?.name ?? '';
      }
      // meta and iinf carry a version and flags field before their children; the
      // property boxes do not, so treating them alike loses the first box header.
      if (['moov', 'meta', 'iprp', 'ipco', 'iinf'].includes(type)) scan(offset + (type === 'meta' || type === 'iinf' ? 12 : 8), boxEnd);
      offset = boxEnd;
    }
  };
  scan(0, b.length);
  return {
    kind: 'raster',
    format: brand === 'avif' || brand === 'avis' ? 'avif' : 'heif',
    width,
    height,
    bitDepth,
    channels,
    colourSpace,
    profile,
    icc: Boolean(profile),
    dpi: null,
    alpha: channels >= 4,
    animated: false,
    progressive: false,
    interlaced: false,
    truncated: !width,
    orientation: 1,
    chroma: '',
    embedded: { xmp: false, iptc: false, exif: false, comment: `brand ${brand}` },
  };
}

/* ----------------------------------------------------------------- results */

export interface RasterInfo {
  kind: 'raster';
  format: 'jpeg' | 'png' | 'webp' | 'gif' | 'tiff' | 'bmp' | 'heif' | 'avif' | 'psd';
  width: number;
  height: number;
  bitDepth: number;
  channels: number;
  colourSpace: string;
  profile: string;
  icc: boolean;
  dpi: number | null;
  alpha: boolean;
  animated: boolean;
  progressive: boolean;
  interlaced: boolean;
  /** The container ends before its own end marker, so pixels or metadata are missing. */
  truncated: boolean;
  orientation: number;
  chroma: string;
  embedded: { xmp: boolean; iptc: boolean; exif: boolean; comment: string };
}

export interface UnknownMedia {
  kind: 'unknown';
  format: 'unknown';
  /** First readable label of what the header actually looked like. */
  signature: string;
}

/**
 * Reads a raster header, or reports that the file is not a picture container.
 *
 * The caller uses that "unknown" answer to try the vector probe, because market
 * places hand over .ai files that are really EPS and .eps files that are really
 * PDFs.
 */
export async function probeRaster(b: Uint8Array): Promise<RasterInfo | UnknownMedia> {
  if (b.length >= 4) {
    const found = (await probeJpeg(b)) ?? (await probePng(b)) ?? (await probeWebp(b)) ?? probeGif(b)
      ?? probeTiff(b) ?? probeBmp(b) ?? probePsd(b) ?? (b.length >= 12 ? probeHeif(b) : null);
    if (found) return found;
  }
  const printable = text(b, 0, 16).replace(/[^\x20-\x7e]/g, '.');
  return { kind: 'unknown', format: 'unknown', signature: printable.trim() || 'unreadable header' };
}
