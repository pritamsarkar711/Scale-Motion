/**
 * Structure probe for vector files, used by the Technical Checker.
 *
 * A marketplace reviews a vector by asking whether a buyer can edit it: are the
 * letters still outlined, is there a photograph glued inside the artwork, did the
 * author leave named layers or one anonymous blob, is the artboard where the file
 * says it is. Most of that is visible in the file's own text, so this probe reads
 * the markup, the PostScript operators and the PDF dictionaries directly.
 *
 * It deliberately avoids the DOM and the studio's importers. The same code has to
 * run inside the QA harness in plain Node, and an import pass that repairs or
 * normalises a file would hide exactly the problems being checked for.
 *
 * Some facts are simply not readable without decoding content streams: a PDF's
 * anchor points live inside Flate-compressed data. Those fields are set to UNKNOWN
 * rather than 0, so the judge can tell "the file is clean" apart from "the file
 * does not say", and never passes a file on a fact it could not see.
 */

/** The container does not expose this, so no verdict may be drawn from it. */
export const UNKNOWN = -1;

const UNIT_TO_PX: Record<string, number> = {
  px: 1,
  mm: 96 / 25.4,
  cm: 96 / 2.54,
  in: 96,
  pt: 96 / 72,
  pc: 96 / 16,
};

/** How many numbers one repeat of each path command consumes. */
const COMMAND_ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

const NUMBER_TOKEN = /[-+]?(?:\d*\.\d+|\d+(?:e[-+]?\d+)?)/gi;

export interface VectorInfo {
  kind: 'vector';
  format: 'svg' | 'eps' | 'ai' | 'pdf';
  /** What the header itself claims, shown to the user next to the checks. */
  container: string;
  width: number;
  height: number;
  unit: string;
  viewBox: boolean;
  /** True when the drawing does not start at the upper-left corner. */
  offsetOrigin: boolean;
  /** Painted path elements (SVG) or path constructions (PostScript). */
  paths: number;
  anchors: number;
  subpaths: number;
  /** Primitive shapes that are not paths, so an element count stays honest. */
  shapes: number;
  /** Paths with no anchor at all: the dust a buyer clicks into by accident. */
  emptyPaths: number;
  groups: number;
  /** Groups or objects carrying a readable name. */
  named: number;
  /** Named layer structures the file exposes to an editor. */
  layers: number;
  /** Live text: SVG text elements, or text-showing operators in PostScript. */
  text: number;
  /** Fonts the file asks the viewer to supply or carries with it. */
  fonts: number;
  /** Raster images inside the artwork. */
  images: number;
  filters: number;
  gradients: number;
  masks: number;
  clips: number;
  animated: number;
  scripts: number;
  external: number;
  styleBlocks: number;
  /** Distinct paint colours, where the container lists them. */
  colours: number;
  /** Colour-setting operations, for containers where colours are not enumerable. */
  paintOps: number;
  colourMode: 'rgb' | 'cmyk' | 'mixed' | 'unknown';
  opacity: number;
  truncated: boolean;
}

/**
 * Counts anchor points the way an editor would show them.
 *
 * Each group of a command's numbers ends at one anchor. Curves carry extra control
 * numbers before that anchor, and a command may repeat its group without naming
 * itself again (a polybezier), so the groups are what counts, not the letters.
 */
export function countPathAnchers(d: string): { anchors: number; subpaths: number } {
  let anchors = 0;
  let subpaths = 0;
  const tokens = d.split(/([MmLlHhVvCcSsQqTtAaZz])/g);
  for (let i = 1; i < tokens.length; i += 2) {
    const command = tokens[i];
    const numbers = (tokens[i + 1] ?? '').match(NUMBER_TOKEN) ?? [];
    const size = COMMAND_ARGS[command.toLowerCase()] ?? 2;
    const groups = size ? Math.ceil(numbers.length / size) : 0;
    if (command === 'M' || command === 'm') subpaths += groups;
    anchors += groups;
  }
  return { anchors, subpaths };
}

/* ---------------------------------------------------------------------- SVG */

function svgLength(value: string): { amount: number; unit: string } {
  const match = /^(-?[\d.]+)\s*(px|mm|cm|in|pt|pc|%)?$/i.exec(value.trim());
  if (!match) return { amount: 0, unit: '' };
  return { amount: Math.abs(Number(match[1]) || 0), unit: (match[2] ?? 'px').toLowerCase() };
}

/** Reads a leading attribute off the root element's opening tag. */
function attribute(tag: string, name: string): string {
  const pattern = new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i');
  return pattern.exec(tag)?.[1]?.trim() ?? '';
}

function elementCounts(markup: string): Record<string, number> {
  const counts: Record<string, number> = Object.create(null);
  for (const match of markup.matchAll(/<([A-Za-z][\w:-]*)[\s/>]/g)) {
    const name = match[1].toLowerCase().replace(/^[\w-]+:/, '');
    counts[name] = (counts[name] ?? 0) + 1;
  }
  return counts;
}

export function probeSvg(markup: string): VectorInfo {
  // A review note or a packed script in CDATA is not artwork, so drop both first.
  const body = markup.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, ' ');
  const root = /<svg\b[\s\S]*?>/i.exec(body)?.[0] ?? '';
  const names = elementCounts(body);
  const widthAttr = svgLength(attribute(root, 'width'));
  const heightAttr = svgLength(attribute(root, 'height'));
  const viewBox = attribute(root, 'viewBox');
  const box = viewBox.trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box.every((n) => Number.isFinite(n));

  let anchors = 0;
  let subpaths = 0;
  let paths = 0;
  let emptyPaths = 0;
  for (const match of body.matchAll(/\sd\s*=\s*["']([^"']*)["']/g)) {
    const counted = countPathAnchers(match[1]);
    paths += 1;
    anchors += counted.anchors;
    subpaths += counted.subpaths;
    if (counted.anchors === 0) emptyPaths += 1;
  }
  const polygonAnchors = [...body.matchAll(/\spoints\s*=\s*["']([^"']*)["']/g)].reduce((sum, match) => {
    return sum + Math.floor(match[1].trim().split(/[\s,]+/).filter((n) => /^[-+.\d]+$/.test(n)).length / 2);
  }, 0);

  const colours = new Set<string>();
  for (const match of body.matchAll(/\s(?:fill|stroke)\s*=\s*["'](#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\)|[a-zA-Z]+)["']/g)) {
    const value = match[1].toLowerCase();
    if (value === 'none' || value === 'inherit' || value === 'currentcolor') continue;
    colours.add(value);
  }
  const deviceCmyk = (body.match(/device-cmyk/gi) ?? []).length;
  const groupTags = body.match(/<g\b[^>]*>/gi) ?? [];
  const namedGroups = groupTags.filter((tag) => /\s(?:id|data-name|inkscape:label)\s*=\s*["'][^"']{2,}["']/i.test(tag)).length;
  const layerMarks = (body.match(/data-name\s*=\s*["']Layer\s*\d|inkscape:groupmode\s*=\s*["']layer/gi) ?? []).length;
  const external = [...body.matchAll(/\s(?:xlink:href|href)\s*=\s*["']([^"']*)["']/g)]
    .filter((match) => !match[1].startsWith('#') && !/^data:/i.test(match[1])).length;

  const primitives = (names.rect ?? 0) + (names.circle ?? 0) + (names.ellipse ?? 0)
    + (names.polygon ?? 0) + (names.polyline ?? 0) + (names.line ?? 0);
  const shapeAnchors = (names.rect ?? 0) * 4 + (names.circle ?? 0) * 4 + (names.ellipse ?? 0) * 4 + (names.line ?? 0) * 2;

  return {
    kind: 'vector',
    format: 'svg',
    container: /inkscape|sodipodi|illustrator|photoshop|corel/i.test(body.slice(0, 4000)) ? 'SVG written by a design app' : 'SVG',
    width: widthAttr.amount ? widthAttr.amount * (UNIT_TO_PX[widthAttr.unit] ?? 1) : hasBox ? box[2] : 0,
    height: heightAttr.amount ? heightAttr.amount * (UNIT_TO_PX[heightAttr.unit] ?? 1) : hasBox ? box[3] : 0,
    unit: widthAttr.unit || heightAttr.unit || (hasBox ? 'px' : ''),
    viewBox: Boolean(viewBox),
    offsetOrigin: hasBox && (box[0] !== 0 || box[1] !== 0),
    paths,
    anchors: Math.round(anchors + polygonAnchors + shapeAnchors),
    subpaths: subpaths + (names.rect ?? 0) + (names.circle ?? 0) + (names.ellipse ?? 0),
    shapes: primitives,
    emptyPaths,
    groups: names.g ?? 0,
    named: namedGroups,
    layers: layerMarks,
    text: (names.text ?? 0) + (names.tspan ?? 0) + (names.textpath ?? 0),
    fonts: (names.font ?? 0) + (names['font-face'] ?? 0) + (body.match(/\sfont-family\s*=/gi) ?? []).length,
    images: names.image ?? 0,
    filters: names.filter ?? 0,
    gradients: (names.lineargradient ?? 0) + (names.radialgradient ?? 0),
    masks: names.mask ?? 0,
    clips: names.clippath ?? 0,
    animated: (names.animate ?? 0) + (names.animatemotion ?? 0) + (names.animatetransform ?? 0),
    scripts: names.script ?? 0,
    external,
    styleBlocks: names.style ?? 0,
    colours: colours.size,
    paintOps: colours.size,
    colourMode: deviceCmyk && colours.size ? 'mixed' : deviceCmyk ? 'cmyk' : colours.size ? 'rgb' : 'unknown',
    opacity: (body.match(/\s(?:fill-opacity|stroke-opacity|opacity)\s*=/gi) ?? []).length,
    truncated: !/<\/svg\s*>/i.test(body) && !/\/>\s*$/.test(body.trim()),
  };
}

/* ---------------------------------------------------------------------- EPS */

/**
 * Reads an Encapsulated PostScript file from its operators.
 *
 * PostScript art is plain text, so path construction, colour and font requests are
 * all visible. The header comments are stripped before the operator scan so a
 * `%%BeginPreview` block cannot be mistaken for artwork.
 */
/**
 * Counts path construction, colour requests and text draws by walking PostScript
 * tokens rather than lines.
 *
 * Illustrator writes one operator per line, but a minified or hand-edited EPS puts
 * `0 0 m 100 0 l 100 100 l f` on a single line, and a line-based scan reads that as
 * an empty drawing. Operands pile up in a stack and each operator consumes the group
 * it needs, which is how an interpreter would do it. Text inside string brackets is
 * never parsed, so `(frame) show` cannot be mistaken for artwork.
 */
function scanPostScript(body: string) {
  const counts = { anchors: 0, subpaths: 0, paths: 0, images: 0, rgbOps: 0, cmykOps: 0, textOps: 0 };
  const numbers: number[] = [];
  const isNumber = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
  const delimiter = /[\s()[\]{}/%<>,]/;
  let i = 0;
  while (i < body.length) {
    const char = body[i];
    if (char === '%') {
      while (i < body.length && body[i] !== '\n') i += 1;
      continue;
    }
    if (char === '(') {
      let depth = 1;
      i += 1;
      while (i < body.length && depth > 0) {
        if (body[i] === '\\') { i += 2; continue; }
        if (body[i] === '(') depth += 1;
        else if (body[i] === ')') depth -= 1;
        i += 1;
      }
      continue;
    }
    let end = i;
    while (end < body.length && !delimiter.test(body[end])) end += 1;
    const token = body.slice(i, end);
    i = end > i ? end : i + 1;
    if (!token) continue;
    if (isNumber.test(token)) {
      numbers.push(Number(token));
      continue;
    }
    const paint = token === 'f' || token === 'F' || token === 'f*' || token === 'b' || token === 'B' || token === 'b*'
      || token === 's' || token === 'S' || token === 'n' || token === 'W' || token === 'W*';
    if (paint || token === 'gs' || token === 'q' || token === 'Q') {
      numbers.length = 0;
      continue;
    }
    if (token === 'm') {
      counts.paths += 1;
      counts.subpaths += 1;
      counts.anchors += 1;
    } else if (token === 'l') {
      counts.anchors += Math.max(1, Math.floor(numbers.length / 2));
    } else if (token === 'c') {
      counts.anchors += Math.max(1, Math.floor(numbers.length / 6));
    } else if (token === 'v' || token === 'y') {
      counts.anchors += Math.max(1, Math.floor(numbers.length / 4));
    } else if (token === 're') {
      const boxes = Math.max(1, Math.floor(numbers.length / 4));
      counts.paths += boxes;
      counts.subpaths += boxes;
      counts.anchors += boxes * 4;
    } else if (token === 'image' || token === 'imagemask' || token === 'colorimage') {
      counts.images += 1;
    } else if (token === 'setrgbcolor' || token === 'DeviceRGB') {
      counts.rgbOps += 1;
    } else if (token === 'setcmykcolor' || token === 'DeviceCMYK') {
      counts.cmykOps += 1;
    } else if (token === 'Tj' || token === 'TJ' || token === 'show' || token === "'" || token === '"') {
      counts.textOps += 1;
    } else {
      continue;
    }
    numbers.length = 0;
  }
  return counts;
}

export function probeEps(markup: string, extension = ''): VectorInfo {
  const header = markup.slice(0, 2000);
  const creator = /%%Creator:\s*([^\r\n]*)/i.exec(header)?.[1]?.trim() ?? '';
  const level = Number(/%%LanguageLevel:\s*(\d)/i.exec(header)?.[1] ?? 0);
  const box = /%%BoundingBox:\s*(-?\d+)\s+(-?\d+)\s+(-?\d+)\s+(-?\d+)/i.exec(header);
  const width = box ? Math.abs(Number(box[3]) - Number(box[1])) : 0;
  const height = box ? Math.abs(Number(box[4]) - Number(box[2])) : 0;
  const binary = /[\x00-\x08]/.test(markup.slice(0, 4000));

  // Header comments describe a preview or a font request, not the artwork.
  const counts = scanPostScript(markup.replace(/%%[^\r\n]*/g, ' '));

  const fontNames = new Set(
    [...markup.matchAll(/%%\s*(?:Document(?:Needed|Processed)?|Include)Resources?\s*:\s*[^\r\n]*?\bfont\s+:?\s*([A-Za-z0-9+._-]+)/gi)]
      .map((match) => match[1]),
  );
  const fontOperators = (markup.match(/\b(?:definefont|findfont|setfont)\b/g) ?? []).length;

  return {
    kind: 'vector',
    // A PostScript body is an EPS whatever made it; the extension decides which
    // marketplace bucket the contributor is filling.
    format: extension === 'ai' ? 'ai' : 'eps',
    container: [creator || 'Encapsulated PostScript', level ? `PostScript Level ${level}` : '', binary ? 'binary encoded' : ''].filter(Boolean).join(' · '),
    width: Math.round(width * UNIT_TO_PX.pt),
    height: Math.round(height * UNIT_TO_PX.pt),
    unit: width || height ? 'pt' : '',
    viewBox: Boolean(box),
    offsetOrigin: box ? Number(box[1]) !== 0 || Number(box[2]) !== 0 : false,
    paths: counts.paths,
    anchors: counts.anchors,
    subpaths: counts.subpaths,
    shapes: 0,
    // PostScript states no path bounding box, so an empty-path claim would be a guess.
    emptyPaths: UNKNOWN,
    groups: (markup.match(/%%BeginDocument|%%BeginObject/gi) ?? []).length,
    named: UNKNOWN,
    layers: (markup.match(/%%BeginLayer|%%Page:\s/gi) ?? []).length,
    text: counts.textOps,
    fonts: fontNames.size || (fontOperators ? 1 : 0),
    images: counts.images,
    filters: (markup.match(/\.settransfer|\.dictsetpagedevice|DctDecode/gi) ?? []).length,
    gradients: (markup.match(/\bshfill\b|\/Shading\b/gi) ?? []).length,
    masks: UNKNOWN,
    clips: (markup.match(/\binitclip\b/gi) ?? []).length,
    animated: 0,
    scripts: 0,
    external: (markup.match(/%%IncludeFont:|%%DocumentNeededFile/gi) ?? []).length,
    styleBlocks: 0,
    colours: UNKNOWN,
    paintOps: counts.rgbOps + counts.cmykOps,
    colourMode: counts.cmykOps && counts.rgbOps ? 'mixed' : counts.cmykOps ? 'cmyk' : counts.rgbOps ? 'rgb' : 'unknown',
    opacity: (markup.match(/\.setopacity|setfillalpha|setstrokealpha/gi) ?? []).length,
    truncated: !/%%End\b|%%EOF/i.test(markup.slice(-2000)),
  };
}

/* ---------------------------------------------------------------------- PDF */

/**
 * Reads what a PDF's own dictionaries claim.
 *
 * Illustrator writes .ai as PDF and many "EPS" exports are PDFs, so this covers
 * both. Object dictionaries stay uncompressed even when the streams they point at
 * are Flate-encoded, so fonts, images and colour spaces are countable. Paths and
 * live text are not, because they live inside those streams.
 */
export function probePdf(bytes: Uint8Array, extension = ''): VectorInfo {
  const cap = 8_000_000;
  const head = latinText(bytes, 0, cap);
  const sample = bytes.length > cap ? head + latinText(bytes, bytes.length - 1_000_000, bytes.length) : head;
  const version = /%PDF-(\d\.\d)/.exec(head)?.[1] ?? '';
  const pages = (sample.match(/\/Type\s*\/Page[^sA]/g) ?? []).length;
  const fontEntries = (sample.match(/\/Type\s*\/Font\b/g) ?? []).length;
  const media = /\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/.exec(sample);
  const producer = /\/Producer\s*\(([^)]{0,90})\)/.exec(head)?.[1]?.trim() ?? '';
  const creator = /\/Creator\s*\(([^)]{0,90})\)/.exec(head)?.[1]?.trim() ?? '';
  const illustrator = /illustrator/i.test(producer) || /illustrator/i.test(creator) || sample.includes('/AIPr');
  const cmyk = sample.includes('/DeviceCMYK');
  const rgb = sample.includes('/DeviceRGB');

  return {
    kind: 'vector',
    // Same rule as EPS: Illustrator saves as PDF, so only the extension says what
    // the file is being submitted as. The header claim stays in `container`.
    format: extension === 'ai' ? 'ai' : 'pdf',
    container: [
      illustrator ? 'Adobe Illustrator document' : 'PDF',
      version ? `PDF ${version}` : '',
      pages > 1 ? `${pages} pages` : 'single page',
    ].filter(Boolean).join(' · '),
    width: media ? Math.round(Math.abs(Number(media[3]) - Number(media[1])) * UNIT_TO_PX.pt) : 0,
    height: media ? Math.round(Math.abs(Number(media[4]) - Number(media[2])) * UNIT_TO_PX.pt) : 0,
    unit: media ? 'pt' : '',
    viewBox: Boolean(media),
    offsetOrigin: media ? Number(media[1]) !== 0 || Number(media[2]) !== 0 : false,
    paths: UNKNOWN,
    anchors: UNKNOWN,
    subpaths: UNKNOWN,
    shapes: UNKNOWN,
    emptyPaths: UNKNOWN,
    groups: UNKNOWN,
    named: UNKNOWN,
    layers: (sample.match(/\/OCGs?\b|\/OCProperties/g) ?? []).length,
    text: UNKNOWN,
    fonts: fontEntries,
    images: (sample.match(/\/Subtype\s*\/Image\b/g) ?? []).length,
    filters: UNKNOWN,
    gradients: (sample.match(/\/ShadingType\b/g) ?? []).length,
    masks: (sample.match(/\/SMask\b|\/Mask\b/g) ?? []).length,
    clips: UNKNOWN,
    animated: 0,
    scripts: (sample.match(/\/JavaScript\b|\/OpenAction/g) ?? []).length,
    external: (sample.match(/\/URI\b|\/EmbeddedFile\b/g) ?? []).length,
    styleBlocks: 0,
    colours: UNKNOWN,
    paintOps: UNKNOWN,
    colourMode: cmyk && rgb ? 'mixed' : cmyk ? 'cmyk' : rgb ? 'rgb' : 'unknown',
    // /ExtGState objects are graphics states; the transparency itself is /CA and /ca.
    opacity: (sample.match(/\/C[aA]\s+[\d.]+/g) ?? []).length,
    truncated: !/%%EOF/.test(sample.slice(-2048)),
  };
}

/** Latin-1 text of a byte range, so a large file costs a scan instead of a copy. */
function latinText(bytes: Uint8Array, from: number, to: number): string {
  return new TextDecoder('latin1').decode(bytes.subarray(Math.max(0, from), Math.min(to, bytes.length)));
}

function hasPrefix(bytes: Uint8Array, signature: string): boolean {
  if (bytes.length < signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) if (bytes[i] !== signature.charCodeAt(i)) return false;
  return true;
}

/**
 * Picks the vector reader from the file's own header, not its extension.
 *
 * This matters more than it sounds: an .ai saved with "PDF compatible" turned on is
 * a PDF, and an .eps out of some exporters is PostScript wrapped around a binary
 * body. The extension is only consulted when the header says nothing.
 */
export function probeVector(bytes: Uint8Array, name: string): VectorInfo | null {
  const head = latinText(bytes, 0, 4000);
  const extension = (name.toLowerCase().split('.').pop() ?? '').trim();
  const xml = head.includes('<?xml') || /<svg[\s>]/i.test(head) || head.includes('<!DOCTYPE svg');
  const postScript = head.includes('PS-Adobe') || head.includes('%%Creator') || head.includes('%%BoundingBox');
  if (hasPrefix(bytes, '%PDF') || (extension === 'pdf' && head.includes('%PDF'))) return probePdf(bytes, extension);
  if (xml) {
    const markup = new TextDecoder('utf-8').decode(bytes.subarray(0, Math.min(bytes.length, 12_000_000)));
    if (markup.includes('<svg')) return probeSvg(markup);
  }
  if (postScript || ['eps', 'ai', 'ps'].includes(extension)) {
    return probeEps(new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 12_000_000))), extension);
  }
  return null;
}
