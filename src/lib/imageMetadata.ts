/**
 * Real, standards-based metadata embedding for stock images.
 *
 * JPEG: XMP in APP1 plus IPTC IIM in a Photoshop APP13 resource.
 * PNG:  an XMP iTXt packet plus readable Title/Description/Keywords iTXt chunks.
 * WebP: an XMP RIFF chunk.
 *
 * The original pixels are never re-encoded. Existing EXIF and colour profiles
 * are preserved, while old XMP/IPTC text blocks are replaced so a re-save can
 * never accumulate duplicate keywords.
 */

export interface EmbeddableMetadata {
  title: string;
  description: string;
  keywords: string[];
  categories?: string[];
}

export interface ReadMetadata extends EmbeddableMetadata {
  categories: string[];
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

const XMP_APP1_HEADER = encoder.encode('http://ns.adobe.com/xap/1.0/\0');
const PHOTOSHOP_HEADER = encoder.encode('Photoshop 3.0\0');
const PNG_SIGNATURE = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

export function supportsMetadataEmbedding(name: string): boolean {
  return /\.(jpe?g|png|webp)$/i.test(name);
}

export function metadataFormat(name: string): 'jpeg' | 'png' | 'webp' | null {
  if (/\.(jpe?g)$/i.test(name)) return 'jpeg';
  if (/\.png$/i.test(name)) return 'png';
  if (/\.webp$/i.test(name)) return 'webp';
  return null;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function cleanText(value: string, limit: number): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, limit);
}

function cleanKeywords(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = cleanText(raw, 64).toLowerCase();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
    if (out.length >= 50) break;
  }
  return out;
}

function normalise(metadata: EmbeddableMetadata): EmbeddableMetadata {
  return {
    title: cleanText(metadata.title, 200),
    description: cleanText(metadata.description, 2000),
    keywords: cleanKeywords(metadata.keywords),
    categories: (metadata.categories ?? []).map((category) => cleanText(category, 64)).filter(Boolean).slice(0, 2),
  };
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlUnescape(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}

function escapeXmlText(value: string): string {
  return value.replace(/]]>/g, ']]&gt;');
}

export function buildXmp(metadata: EmbeddableMetadata): Uint8Array {
  const data = normalise(metadata);
  const title = data.title ? `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXmlText(xmlEscape(data.title))}</rdf:li></rdf:Alt></dc:title>` : '';
  const description = data.description
    ? `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXmlText(xmlEscape(data.description))}</rdf:li></rdf:Alt></dc:description>`
    : '';
  const subject = data.keywords.length
    ? `<dc:subject><rdf:Bag>${data.keywords.map((keyword) => `<rdf:li>${escapeXmlText(xmlEscape(keyword))}</rdf:li>`).join('')}</rdf:Bag></dc:subject>`
    : '';
  const category = data.categories?.[0] ? `<photoshop:Category>${escapeXmlText(xmlEscape(data.categories[0]))}</photoshop:Category>` : '';
  const supplemental = data.categories?.[1]
    ? `<photoshop:SupplementalCategories><rdf:Bag>${data.categories.slice(1).map((value) => `<rdf:li>${escapeXmlText(xmlEscape(value))}</rdf:li>`).join('')}</rdf:Bag></photoshop:SupplementalCategories>`
    : '';
  const xml = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
${title}${description}${subject}${category}${supplemental}<xmp:CreatorTool>Scalmo</xmp:CreatorTool>
</rdf:Description>
</rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  return encoder.encode(xml);
}

/* ---------------------------------------------------------------------- IPTC */

function u16(value: number): Uint8Array {
  return Uint8Array.of((value >>> 8) & 0xff, value & 0xff);
}

function u32(value: number): Uint8Array {
  return Uint8Array.of((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

function iptcDataset(record: number, dataset: number, value: string): Uint8Array {
  const bytes = encoder.encode(value.slice(0, 65535));
  return concat([Uint8Array.of(0x1c, record, dataset), u16(bytes.length), bytes]);
}

function buildIptc(metadata: EmbeddableMetadata): Uint8Array {
  const data = normalise(metadata);
  const parts: Uint8Array[] = [iptcDataset(1, 90, '\x1b%G')];
  if (data.title) {
    parts.push(iptcDataset(2, 5, data.title));
    parts.push(iptcDataset(2, 105, data.title));
  }
  if (data.description) parts.push(iptcDataset(2, 120, data.description));
  for (const keyword of data.keywords) parts.push(iptcDataset(2, 25, keyword));
  for (const category of data.categories ?? []) parts.push(iptcDataset(2, 20, category));
  return concat(parts);
}

function photoshopResource(id: number, data: Uint8Array): Uint8Array {
  const pad = data.length % 2 ? Uint8Array.of(0) : new Uint8Array();
  return concat([
    encoder.encode('8BIM'),
    u16(id),
    Uint8Array.of(0, 0),
    u32(data.length),
    data,
    pad,
  ]);
}

function buildApp13(metadata: EmbeddableMetadata): Uint8Array {
  const payload = concat([PHOTOSHOP_HEADER, photoshopResource(0x0404, buildIptc(metadata))]);
  return concat([Uint8Array.of(0xff, 0xed), u16(payload.length + 2), payload]);
}

function buildApp1(metadata: EmbeddableMetadata): Uint8Array {
  const payload = concat([XMP_APP1_HEADER, buildXmp(metadata)]);
  return concat([Uint8Array.of(0xff, 0xe1), u16(payload.length + 2), payload]);
}

/* ---------------------------------------------------------------------- JPEG */

function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) if (bytes[i] !== prefix[i]) return false;
  return true;
}

/** Removes the old 0x0404 IPTC resource while keeping paths and profiles. */
function stripIptcResource(payload: Uint8Array): Uint8Array | null | undefined {
  if (!startsWith(payload, PHOTOSHOP_HEADER)) return undefined;
  const parts: Uint8Array[] = [PHOTOSHOP_HEADER];
  let offset = PHOTOSHOP_HEADER.length;
  let removed = false;
  while (offset + 12 <= payload.length && startsWith(payload.subarray(offset), encoder.encode('8BIM'))) {
    const start = offset;
    const id = (payload[offset + 4] << 8) | payload[offset + 5];
    offset += 6;
    const nameLength = payload[offset];
    const nameBlock = 1 + nameLength;
    offset += nameBlock + (nameBlock % 2);
    if (offset + 4 > payload.length) break;
    const size = (payload[offset] << 24) | (payload[offset + 1] << 16) | (payload[offset + 2] << 8) | payload[offset + 3];
    offset += 4;
    const dataEnd = offset + size + (size % 2);
    if (dataEnd > payload.length) break;
    if (id === 0x0404) removed = true;
    else parts.push(payload.subarray(start, dataEnd));
    offset = dataEnd;
  }
  if (!removed) return payload;
  return parts.length > 1 ? concat(parts) : null;
}

function embedJpeg(source: Uint8Array, metadata: EmbeddableMetadata): Uint8Array {
  if (source.length < 4 || source[0] !== 0xff || source[1] !== 0xd8) throw new Error('Not a JPEG file.');
  const pieces: Uint8Array[] = [source.subarray(0, 2)];
  let offset = 2;
  let done = false;
  while (offset + 1 < source.length) {
    if (source[offset] !== 0xff) break;
    const marker = source[offset + 1];
    if (marker === 0xda || marker === 0xd9) {
      pieces.push(buildApp1(metadata), buildApp13(metadata), source.subarray(offset));
      done = true;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      pieces.push(source.subarray(offset, offset + 2));
      offset += 2;
      continue;
    }
    if (offset + 3 >= source.length) break;
    const length = (source[offset + 2] << 8) | source[offset + 3];
    if (length < 2 || offset + 2 + length > source.length) break;
    const end = offset + 2 + length;
    const payload = source.subarray(offset + 4, end);
    const payloadText = marker === 0xe1 && startsWith(payload, XMP_APP1_HEADER);
    const photoshop = marker === 0xed ? stripIptcResource(payload) : undefined;
    if (payloadText || photoshop === null) {
      // Old XMP and IPTC-only APP13 blocks are dropped and replaced below.
    } else if (photoshop !== undefined) {
      if (photoshop.length > PHOTOSHOP_HEADER.length) {
        pieces.push(concat([Uint8Array.of(0xff, 0xed), u16(photoshop.length + 2), photoshop]));
      }
    } else {
      pieces.push(source.subarray(offset, end));
    }
    offset = end;
  }
  if (!done) pieces.push(buildApp1(metadata), buildApp13(metadata), source.subarray(Math.min(offset, source.length)));
  return concat(pieces);
}

/* ----------------------------------------------------------------------- PNG */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function uint32be(value: number): Uint8Array {
  return Uint8Array.of((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = encoder.encode(type);
  return concat([uint32be(data.length), typeBytes, data, uint32be(crc32(concat([typeBytes, data])))]);
}

function pngText(keyword: string, value: string): Uint8Array {
  // Uncompressed iTXt with an empty language tag and translated keyword.
  const data = concat([
    encoder.encode(keyword),
    Uint8Array.of(0, 0, 0, 0, 0),
    encoder.encode(value),
  ]);
  return pngChunk('iTXt', data);
}

function isRemovablePngText(type: string, data: Uint8Array): boolean {
  if (type !== 'tEXt' && type !== 'iTXt' && type !== 'zTXt') return false;
  const zero = data.indexOf(0);
  const keyword = decoder.decode(data.subarray(0, zero < 0 ? data.length : zero)).toLowerCase();
  return ['xml:com.adobe.xmp', 'title', 'description', 'keywords', 'category'].includes(keyword);
}

function embedPng(source: Uint8Array, metadata: EmbeddableMetadata): Uint8Array {
  if (!startsWith(source, PNG_SIGNATURE)) throw new Error('Not a PNG file.');
  const pieces: Uint8Array[] = [PNG_SIGNATURE];
  const metadataChunks = [
    pngText('XML:com.adobe.xmp', decoder.decode(buildXmp(metadata))),
    pngText('Title', metadata.title),
    pngText('Description', metadata.description),
    pngText('Keywords', metadata.keywords.join(', ')),
  ];
  let offset = 8;
  let inserted = false;
  while (offset + 12 <= source.length) {
    const length = (source[offset] << 24) | (source[offset + 1] << 16) | (source[offset + 2] << 8) | source[offset + 3];
    const type = decoder.decode(source.subarray(offset + 4, offset + 8));
    const end = offset + 12 + length;
    if (length < 0 || end > source.length) break;
    const data = source.subarray(offset + 8, offset + 8 + length);
    const keep = !isRemovablePngText(type, data);
    if (keep) pieces.push(source.subarray(offset, end));
    if (type === 'IHDR' && !inserted) {
      pieces.push(...metadataChunks);
      inserted = true;
    }
    offset = end;
  }
  if (!inserted) pieces.splice(1, 0, ...metadataChunks);
  return concat(pieces);
}

/* ---------------------------------------------------------------------- WebP */

function embedWebp(source: Uint8Array, metadata: EmbeddableMetadata): Uint8Array {
  if (source.length < 12 || decoder.decode(source.subarray(0, 4)) !== 'RIFF' || decoder.decode(source.subarray(8, 12)) !== 'WEBP') {
    throw new Error('Not a WebP file.');
  }
  const body: Uint8Array[] = [];
  let offset = 12;
  while (offset + 8 <= source.length) {
    const type = decoder.decode(source.subarray(offset, offset + 4));
    const size = source[offset + 4] | (source[offset + 5] << 8) | (source[offset + 6] << 16) | (source[offset + 7] << 24);
    const end = offset + 8 + size + (size % 2);
    if (end > source.length) break;
    if (type !== 'XMP ') body.push(source.subarray(offset, end));
    offset = end;
  }
  const xmp = buildXmp(metadata);
  const chunk = concat([
    encoder.encode('XMP '),
    Uint8Array.of(xmp.length & 0xff, (xmp.length >>> 8) & 0xff, (xmp.length >>> 16) & 0xff, (xmp.length >>> 24) & 0xff),
    xmp,
    xmp.length % 2 ? Uint8Array.of(0) : new Uint8Array(),
  ]);
  const payload = concat([encoder.encode('WEBP'), ...body, chunk]);
  const out = concat([encoder.encode('RIFF'), Uint8Array.of(payload.length & 0xff, (payload.length >>> 8) & 0xff, (payload.length >>> 16) & 0xff, (payload.length >>> 24) & 0xff), payload]);
  return out;
}

export function embedImageMetadata(source: Uint8Array, name: string, metadata: EmbeddableMetadata): Uint8Array {
  const format = metadataFormat(name);
  const data = normalise(metadata);
  if (format === 'jpeg') return embedJpeg(source, data);
  if (format === 'png') return embedPng(source, data);
  if (format === 'webp') return embedWebp(source, data);
  throw new Error('Metadata embedding supports JPG, PNG and WebP.');
}

/* --------------------------------------------------------------------- reader */

function xmpTag(xml: string, tag: string): string {
  const pattern = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
  const body = pattern.exec(xml)?.[1] ?? '';
  const item = /<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/i.exec(body)?.[1] ?? body;
  return xmlUnescape(item.trim());
}

function xmpBag(xml: string, tag: string): string[] {
  const pattern = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
  const body = pattern.exec(xml)?.[1] ?? '';
  return [...body.matchAll(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/gi)].map((match) => xmlUnescape(match[1].trim())).filter(Boolean);
}

function readXmp(xml: string): ReadMetadata {
  const category = xmpTag(xml, 'photoshop:Category');
  const supplemental = xmpBag(xml, 'photoshop:SupplementalCategories');
  return {
    title: xmpTag(xml, 'dc:title'),
    description: xmpTag(xml, 'dc:description'),
    keywords: xmpBag(xml, 'dc:subject'),
    categories: [category, ...supplemental].filter(Boolean),
  };
}

function readIptc(bytes: Uint8Array): Partial<ReadMetadata> {
  const result: Partial<ReadMetadata> = { keywords: [], categories: [] };
  let offset = 0;
  while (offset + 5 <= bytes.length) {
    if (bytes[offset] !== 0x1c) {
      offset += 1;
      continue;
    }
    const record = bytes[offset + 1];
    const dataset = bytes[offset + 2];
    const length = (bytes[offset + 3] << 8) | bytes[offset + 4];
    const end = offset + 5 + length;
    if (end > bytes.length) break;
    const value = decoder.decode(bytes.subarray(offset + 5, end));
    if (record === 2) {
      if ((dataset === 5 || dataset === 105) && !result.title) result.title = value;
      if (dataset === 120) result.description = value;
      if (dataset === 25) result.keywords?.push(value);
      if (dataset === 20) result.categories?.push(value);
    }
    offset = end;
  }
  return result;
}

function readJpeg(source: Uint8Array): ReadMetadata {
  const empty: ReadMetadata = { title: '', description: '', keywords: [], categories: [] };
  let offset = 2;
  let xmp = '';
  let iptc: Partial<ReadMetadata> = {};
  while (offset + 1 < source.length) {
    if (source[offset] !== 0xff) break;
    const marker = source[offset + 1];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    if (offset + 3 >= source.length) break;
    const length = (source[offset + 2] << 8) | source[offset + 3];
    if (length < 2 || offset + 2 + length > source.length) break;
    const end = offset + 2 + length;
    const payload = source.subarray(offset + 4, end);
    if (marker === 0xe1 && startsWith(payload, XMP_APP1_HEADER)) {
      xmp = decoder.decode(payload.subarray(XMP_APP1_HEADER.length));
    } else if (marker === 0xed && startsWith(payload, PHOTOSHOP_HEADER)) {
      let cursor = PHOTOSHOP_HEADER.length;
      while (cursor + 12 <= payload.length && startsWith(payload.subarray(cursor), encoder.encode('8BIM'))) {
        const id = (payload[cursor + 4] << 8) | payload[cursor + 5];
        let nameOffset = cursor + 6;
        const nameLength = payload[nameOffset];
        nameOffset += 1 + nameLength;
        if ((1 + nameLength) % 2) nameOffset += 1;
        const size = (payload[nameOffset] << 24) | (payload[nameOffset + 1] << 16) | (payload[nameOffset + 2] << 8) | payload[nameOffset + 3];
        const dataStart = nameOffset + 4;
        if (dataStart + size > payload.length) break;
        if (id === 0x0404) iptc = readIptc(payload.subarray(dataStart, dataStart + size));
        cursor = dataStart + size + (size % 2);
      }
    }
    offset = end;
  }
  if (xmp) return mergeRead(empty, readXmp(xmp), iptc);
  return mergeRead(empty, {}, iptc);
}

function mergeRead(base: ReadMetadata, primary: Partial<ReadMetadata>, fallback: Partial<ReadMetadata>): ReadMetadata {
  const keywords = primary.keywords?.length ? primary.keywords : fallback.keywords ?? [];
  const categories = primary.categories?.length ? primary.categories : fallback.categories ?? [];
  return {
    title: primary.title || fallback.title || base.title,
    description: primary.description || fallback.description || base.description,
    keywords: keywords.filter(Boolean),
    categories: categories.filter(Boolean),
  };
}

function readPng(source: Uint8Array): ReadMetadata {
  const result: ReadMetadata = { title: '', description: '', keywords: [], categories: [] };
  let offset = 8;
  let xmp = '';
  while (offset + 12 <= source.length) {
    const length = (source[offset] << 24) | (source[offset + 1] << 16) | (source[offset + 2] << 8) | source[offset + 3];
    const type = decoder.decode(source.subarray(offset + 4, offset + 8));
    const end = offset + 12 + length;
    if (length < 0 || end > source.length) break;
    const data = source.subarray(offset + 8, offset + 8 + length);
    if (type === 'iTXt' || type === 'tEXt') {
      const zero = data.indexOf(0);
      const keyword = decoder.decode(data.subarray(0, zero < 0 ? data.length : zero));
      let value = '';
      if (type === 'tEXt') {
        value = decoder.decode(data.subarray(zero + 1));
      } else if (data[zero + 1] === 0) {
        // Uncompressed iTXt: skip compression flag/method, language and translated keyword.
        let cursor = zero + 3;
        cursor = data.indexOf(0, cursor) + 1;
        cursor = data.indexOf(0, cursor) + 1;
        value = decoder.decode(data.subarray(cursor));
      }
      const lower = keyword.toLowerCase();
      if (lower === 'xml:com.adobe.xmp') xmp = value;
      else if (lower === 'title') result.title = value;
      else if (lower === 'description') result.description = value;
      else if (lower === 'keywords') result.keywords = value.split(',').map((item) => item.trim()).filter(Boolean);
    }
    offset = end;
  }
  return xmp ? mergeRead(result, readXmp(xmp), result) : result;
}

function readWebp(source: Uint8Array): ReadMetadata {
  const empty: ReadMetadata = { title: '', description: '', keywords: [], categories: [] };
  let offset = 12;
  while (offset + 8 <= source.length) {
    const type = decoder.decode(source.subarray(offset, offset + 4));
    const size = source[offset + 4] | (source[offset + 5] << 8) | (source[offset + 6] << 16) | (source[offset + 7] << 24);
    const end = offset + 8 + size;
    if (size < 0 || end > source.length) break;
    if (type === 'XMP ') return readXmp(decoder.decode(source.subarray(offset + 8, end)));
    offset = end + (size % 2);
  }
  return empty;
}

export function readImageMetadata(source: Uint8Array): ReadMetadata {
  if (source.length > 3 && source[0] === 0xff && source[1] === 0xd8) return readJpeg(source);
  if (startsWith(source, PNG_SIGNATURE)) return readPng(source);
  if (source.length > 12 && decoder.decode(source.subarray(0, 4)) === 'RIFF' && decoder.decode(source.subarray(8, 12)) === 'WEBP') return readWebp(source);
  return { title: '', description: '', keywords: [], categories: [] };
}
