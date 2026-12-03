/**
 * Vector document model and writers for SVG, EPS and Adobe Illustrator (PDF).
 *
 * Every generator in Scalmo emits this shape, so a single design can be
 * exported in three editable formats with identical geometry.
 */

export interface VectorPaint {
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
  fillRule?: 'nonzero' | 'evenodd';
}

export interface VectorShape extends VectorPaint {
  d: string;
  name?: string;
  /** Editor-only visibility. Hidden layers are omitted from every export. */
  hidden?: boolean;
  /** Editor-only lock. Prevents accidental canvas drags. */
  locked?: boolean;
  /**
   * Generation-only. Marks a plane that sits inside a larger shape of the same
   * figure — a belly shade, a muscle plane, a stripe. The contrast passes read
   * every shape against the page and keyline anything too pale, which turned
   * those internal planes into armour plating: a swan neck came out ringed like
   * a rope. Flagged shapes keep their tone and let the figure read as one.
   */
  noKeyline?: boolean;
}

export interface VectorDoc {
  width: number;
  height: number;
  background?: string;
  shapes: VectorShape[];
  title?: string;
  metadata?: Record<string, string>;
}

/* --------------------------------------------------------------- colours */

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value;
  return {
    r: parseInt(full.slice(0, 2), 16) / 255 || 0,
    g: parseInt(full.slice(2, 4), 16) / 255 || 0,
    b: parseInt(full.slice(4, 6), 16) / 255 || 0,
  };
}

function psColor(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  return `${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)}`;
}

/** Makes free text safe for a PostScript `(...)` string or DSC comment. */
function escapePsString(value: string): string {
  return value
    .replace(/[\r\n]+/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/([\\()])/g, '\\$1')
    .slice(0, 200);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ----------------------------------------------------------- path parsing */

export type PathCommand =
  | { op: 'M'; x: number; y: number }
  | { op: 'L'; x: number; y: number }
  | { op: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: 'Z' };

const NUMBER = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi;

/** Converts an SVG path (absolute or relative, incl. H/V/S/Q/T) to M/L/C/Z. */
/**
 * Converts an SVG elliptical arc into cubic segments. Four-segment arcs are
 * enough for a full circle and keep imported artwork visually exact.
 */
function arcToCubics(
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  rotation: number,
  large: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
): PathCommand[] {
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) {
    return [{ op: 'L', x: x2, y: y2 }];
  }
  const phi = (rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }
  const sign = large === sweep ? -1 : 1;
  const numerator = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const denominator = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coefficient = sign * Math.sqrt(Math.max(0, numerator / denominator));
  const cxp = (coefficient * rx * y1p) / ry;
  const cyp = (-coefficient * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const vectorAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const length = Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy));
    const angle = Math.acos(Math.max(-1, Math.min(1, dot / (length || 1))));
    return ux * vy - uy * vx < 0 ? -angle : angle;
  };
  const startAngle = vectorAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = vectorAngle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= Math.PI * 2;
  if (sweep && delta < 0) delta += Math.PI * 2;
  const segments = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 2)));
  const step = delta / segments;
  const point = (angle: number) => ({
    x: cx + rx * Math.cos(angle) * cos - ry * Math.sin(angle) * sin,
    y: cy + rx * Math.cos(angle) * sin + ry * Math.sin(angle) * cos,
  });
  const derivative = (angle: number) => ({
    x: -rx * Math.sin(angle) * cos - ry * Math.cos(angle) * sin,
    y: -rx * Math.sin(angle) * sin + ry * Math.cos(angle) * cos,
  });
  const out: PathCommand[] = [];
  for (let index = 0; index < segments; index++) {
    const a1 = startAngle + index * step;
    const a2 = a1 + step;
    const t = (4 / 3) * Math.tan((a2 - a1) / 4);
    const p1 = point(a1);
    const p2 = point(a2);
    const d1 = derivative(a1);
    const d2 = derivative(a2);
    out.push({
      op: 'C',
      x1: p1.x + t * d1.x,
      y1: p1.y + t * d1.y,
      x2: p2.x - t * d2.x,
      y2: p2.y - t * d2.y,
      x: p2.x,
      y: p2.y,
    });
  }
  return out;
}

export function parsePath(d: string): PathCommand[] {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || [];
  const out: PathCommand[] = [];
  let i = 0;
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastControl: { x: number; y: number } | null = null;
  let command = '';

  const read = (): number => Number(tokens[i++]);
  const push = (c: PathCommand) => out.push(c);

  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) {
      command = tokens[i++];
    } else if (!command) {
      i++;
      continue;
    }
    const relative = command === command.toLowerCase();
    const upper = command.toUpperCase();
    const ox = relative ? cx : 0;
    const oy = relative ? cy : 0;

    switch (upper) {
      case 'M': {
        const x = read() + ox;
        const y = read() + oy;
        push({ op: 'M', x, y });
        cx = x;
        cy = y;
        startX = x;
        startY = y;
        command = relative ? 'l' : 'L';
        lastControl = null;
        break;
      }
      case 'L': {
        const x = read() + ox;
        const y = read() + oy;
        push({ op: 'L', x, y });
        cx = x;
        cy = y;
        lastControl = null;
        break;
      }
      case 'H': {
        const x = read() + ox;
        push({ op: 'L', x, y: cy });
        cx = x;
        lastControl = null;
        break;
      }
      case 'V': {
        const y = read() + oy;
        push({ op: 'L', x: cx, y });
        cy = y;
        lastControl = null;
        break;
      }
      case 'C': {
        const x1 = read() + ox;
        const y1 = read() + oy;
        const x2 = read() + ox;
        const y2 = read() + oy;
        const x = read() + ox;
        const y = read() + oy;
        push({ op: 'C', x1, y1, x2, y2, x, y });
        lastControl = { x: x2, y: y2 };
        cx = x;
        cy = y;
        break;
      }
      case 'S': {
        const x2 = read() + ox;
        const y2 = read() + oy;
        const x = read() + ox;
        const y = read() + oy;
        const x1 = lastControl ? 2 * cx - lastControl.x : cx;
        const y1 = lastControl ? 2 * cy - lastControl.y : cy;
        push({ op: 'C', x1, y1, x2, y2, x, y });
        lastControl = { x: x2, y: y2 };
        cx = x;
        cy = y;
        break;
      }
      case 'Q': {
        const qx = read() + ox;
        const qy = read() + oy;
        const x = read() + ox;
        const y = read() + oy;
        push({
          op: 'C',
          x1: cx + (2 / 3) * (qx - cx),
          y1: cy + (2 / 3) * (qy - cy),
          x2: x + (2 / 3) * (qx - x),
          y2: y + (2 / 3) * (qy - y),
          x,
          y,
        });
        lastControl = { x: qx, y: qy };
        cx = x;
        cy = y;
        break;
      }
      case 'T': {
        const x = read() + ox;
        const y = read() + oy;
        const qx: number = lastControl ? 2 * cx - lastControl.x : cx;
        const qy: number = lastControl ? 2 * cy - lastControl.y : cy;
        push({
          op: 'C',
          x1: cx + (2 / 3) * (qx - cx),
          y1: cy + (2 / 3) * (qy - cy),
          x2: x + (2 / 3) * (qx - x),
          y2: y + (2 / 3) * (qy - y),
          x,
          y,
        });
        lastControl = { x: qx, y: qy };
        cx = x;
        cy = y;
        break;
      }
      case 'Z': {
        push({ op: 'Z' });
        cx = startX;
        cy = startY;
        lastControl = null;
        break;
      }
      case 'A': {
        const rx = Math.abs(read());
        const ry = Math.abs(read());
        const rotation = read();
        const large = read() !== 0;
        const sweep = read() !== 0;
        const x = read() + ox;
        const y = read() + oy;
        for (const segment of arcToCubics(cx, cy, rx, ry, rotation, large, sweep, x, y)) {
          push(segment);
        }
        cx = x;
        cy = y;
        lastControl = null;
        break;
      }
      default:
        i++;
    }
  }
  void NUMBER;
  return out;
}

/* ------------------------------------------------------------------- SVG */

export function toSvg(doc: VectorDoc): string {
  const defs: string[] = [];
  const body = doc.shapes
    .filter((shape) => !shape.hidden)
    .map((shape, index) => {
      const fill = shape.fill ?? 'none';
      const stroke = shape.stroke ? ` stroke="${shape.stroke}" stroke-width="${shape.strokeWidth ?? 1}" stroke-linejoin="round" stroke-linecap="round"` : '';
      const opacity = shape.opacity !== undefined && shape.opacity < 1 ? ` opacity="${shape.opacity.toFixed(3)}"` : '';
      const rule = shape.fillRule === 'evenodd' ? ' fill-rule="evenodd"' : '';
      const title = shape.name ? `<title>${escapeXml(shape.name)}</title>` : '';
      return `  <g id="shape-${index + 1}"${rule}>${title}\n    <path d="${shapeName(shape.d)}" fill="${fill}"${stroke}${opacity}/>\n  </g>`;
    })
    .join('\n');
  const meta = Object.entries(doc.metadata ?? {})
    .map(([key, value]) => `      <dc:description>${escapeXml(`${key}: ${value}`)}</dc:description>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}" version="1.1">
  <title>${escapeXml(doc.title || 'Scalmo artwork')}</title>
  <desc>Original vector artwork generated with Scalmo. Fully editable.</desc>
  ${doc.background ? `<rect width="${doc.width}" height="${doc.height}" fill="${doc.background}"/>` : ''}
${defs.join('\n')}
${body}
  <metadata>
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <rdf:Description>
      <dc:title>${escapeXml(doc.title || 'Scalmo artwork')}</dc:title>
      <dc:creator>Scalmo</dc:creator>
${meta}
    </rdf:Description>
  </rdf:RDF>
  </metadata>
</svg>
`;
}

function shapeName(d: string): string {
  return d.replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------- EPS */

/** Blends a colour toward the paper at a given opacity (EPS has no alpha). */
function flattenHex(hex: string, backdrop: string, opacity: number): string {
  const { r, g, b } = hexToRgb(hex);
  const base = hexToRgb(backdrop);
  const alpha = Math.max(0, Math.min(1, opacity));
  // hexToRgb returns 0..1 channels (also used by the PDF writer); convert back
  // to an 8-bit hex colour only when building the PostScript literal.
  const channel = (top: number, bottom: number) => Math.round((top * alpha + bottom * (1 - alpha)) * 255);
  return `#${[channel(r, base.r), channel(g, base.g), channel(b, base.b)]
    .map((value) => Math.max(0, Math.min(255, value)).toString(16).padStart(2, '0'))
    .join('')}`;
}

export function toEps(doc: VectorDoc): string {
  // The title is the user's prompt, so it must not be able to inject DSC
  // comment syntax or break out of the %%Title parentheses.
  const title = escapePsString(doc.title || 'Scalmo artwork');
  // Level 2 declares no rectfill, so every rectangle is drawn as a path.
  const page = num(doc.width);
  const pageY = num(doc.height);
  // The structure mirrors the EPS files that Adobe Stock accepts: a short
  // operator prolog (roughly 40% smaller than long-form operators, and the
  // reason the reference files open instantly) plus one artboard clip, so
  // geometry that drifts past the page edge cannot print outside the box.
  const header = `%!PS-Adobe-3.0 EPSF-3.0
%%Creator: Scalmo Vector Engine
%%Title: (${title})
%%CreationDate: ${epsDate()}
%%BoundingBox: 0 0 ${Math.ceil(doc.width)} ${Math.ceil(doc.height)}
%%HiResBoundingBox: 0.0000 0.0000 ${doc.width.toFixed(4)} ${doc.height.toFixed(4)}
%%DocumentData: Clean7Bit
%%LanguageLevel: 2
%%Pages: 1
%%EndComments
%%BeginProlog
/SCdict 16 dict def
SCdict begin
/m {moveto} bind def
/l {lineto} bind def
/c {curveto} bind def
/h {closepath} bind def
/rg {setrgbcolor} bind def
/f {fill} bind def
/f* {eofill} bind def
/S {stroke} bind def
/w {setlinewidth} bind def
/J {setlinecap} bind def
/j {setlinejoin} bind def
/ML {setmiterlimit} bind def
/q {gsave} bind def
/Q {grestore} bind def
/W {clip newpath} bind def
end
%%EndProlog
%%Page: 1 1
SCdict begin
q
4 ML 1 J 1 j
0 0 m ${page} 0 l ${page} ${pageY} l 0 ${pageY} l h W
${doc.background ? `${psColor(doc.background)} rg\n0 0 m ${page} 0 l ${page} ${pageY} l 0 ${pageY} l h f` : ''}
`;

  const body = doc.shapes
    .filter((shape) => !shape.hidden)
    .map((shape) => {
      const commands = parsePath(shape.d);
      if (!commands.length) return '';
      const parts: string[] = [];
      for (const command of commands) {
        if (command.op === 'M') parts.push(`${num(command.x)} ${num(shapeY(command.y, doc.height))} m`);
        else if (command.op === 'L') parts.push(`${num(command.x)} ${num(shapeY(command.y, doc.height))} l`);
        else if (command.op === 'C')
          parts.push(
            `${num(command.x1)} ${num(shapeY(command.y1, doc.height))} ${num(command.x2)} ${num(shapeY(command.y2, doc.height))} ${num(command.x)} ${num(shapeY(command.y, doc.height))} c`,
          );
        else parts.push('h');
      }
      const paint: string[] = [];
      // PostScript Level 2/3 EPS has no portable alpha channel. Illustrator
      // flattens transparency when saving EPS, so do the same: blend against
      // the artboard paper (or white for transparent artboards). Without this
      // every 8% halo exported as a solid block and the EPS looked nothing
      // like the SVG/AI preview.
      const alpha = shape.opacity ?? 1;
      const paper = doc.background ?? '#ffffff';
      if (shape.fill && shape.fill !== 'none') {
        paint.push(`${psColor(alpha < 1 ? flattenHex(shape.fill, paper, alpha) : shape.fill)} rg`);
        paint.push(shape.fillRule === 'evenodd' ? 'f*' : 'f');
      }
      if (shape.stroke) {
        paint.push(`${psColor(alpha < 1 ? flattenHex(shape.stroke, paper, alpha) : shape.stroke)} rg`);
        paint.push(`${num(shape.strokeWidth ?? 1)} w`);
        paint.push('S');
      }
      // A path with no paint is a clipping path. Scope it, otherwise the clip
      // survives to the end of the page and hides every later element.
      const clipOnly = paint.length === 0;
      if (clipOnly) paint.push('W');
      return `% ${(shape.name || 'path').replace(/[\r\n]+/g, ' ')}\n${clipOnly ? 'q\n' : ''}newpath\n${parts.join('\n')}\n${paint.join('\n')}\n${clipOnly ? 'Q' : ''}`;
    })
    .join('\n');

  return `${header}${body}
Q
end
showpage
%%Trailer
%%EOF
`;
}

/** DSC wants `1999-01-15T12:00:00.00+00'00'`, not an ISO instant. */
function epsDate(): string {
  return `${new Date().toISOString().slice(0, 19)}.00+00'00'`;
}

function shapeY(y: number, height: number): number {
  return height - y;
}

function num(value: number): string {
  return Number.isFinite(value) ? value.toFixed(3).replace(/\.?0+$/, '') || '0' : '0';
}

/* ------------------------------------------------------------------- PDF */

/** Builds a single-page PDF (Illustrator-compatible, so it opens as .ai). */
export function toPdf(doc: VectorDoc): Uint8Array {
  const width = doc.width;
  const height = doc.height;
  const opacities = Array.from(
    new Set(
      doc.shapes
        .filter((shape) => !shape.hidden && (shape.opacity ?? 1) < 1)
        .map((shape) => Math.max(0.01, Math.min(1, Math.round((shape.opacity ?? 1) * 1000) / 1000))),
    ),
  ).sort((a, b) => a - b);
  const gsIndex = new Map<number, number>();
  opacities.forEach((value, index) => gsIndex.set(value, index + 1));
  const content: string[] = ['q'];
  if (doc.background) {
    const { r, g, b } = hexToRgb(doc.background);
    content.push(`${r} ${g} ${b} rg 0 0 ${width} ${height} re f`);
  }
  for (const shape of doc.shapes) {
    if (shape.hidden) continue;
    const commands = parsePath(shape.d);
    if (!commands.length) continue;
    const path: string[] = [];
    for (const command of commands) {
      if (command.op === 'M') path.push(`${num(command.x)} ${num(height - command.y)} m`);
      else if (command.op === 'L') path.push(`${num(command.x)} ${num(height - command.y)} l`);
      else if (command.op === 'C')
        path.push(
          `${num(command.x1)} ${num(height - command.y1)} ${num(command.x2)} ${num(height - command.y2)} ${num(command.x)} ${num(height - command.y)} c`,
        );
      else path.push('h');
    }
    const geometry = path.join(' ');
    const alpha = Math.max(0.01, Math.min(1, Math.round((shape.opacity ?? 1) * 1000) / 1000));
    content.push('q');
    if (alpha < 1) content.push(`/GS${gsIndex.get(alpha) ?? 1} gs`);
    if (shape.fill && shape.fill !== 'none') {
      const { r, g, b } = hexToRgb(shape.fill);
      content.push(`${r} ${g} ${b} rg`);
      content.push(`${geometry} ${shape.fillRule === 'evenodd' ? 'f*' : 'f'}`);
    }
    if (shape.stroke) {
      const { r, g, b } = hexToRgb(shape.stroke);
      content.push(`${r} ${g} ${b} RG ${(shape.strokeWidth ?? 1).toFixed(3)} w`);
      content.push(`${geometry} S`);
    }
    content.push('Q');
  }
  content.push('Q');
  const stream = content.join('\n');

  const objects: string[] = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  const gsResources = opacities.length
    ? ` /ExtGState << ${opacities.map((value, index) => `/GS${index + 1} << /Type /ExtGState /ca ${value} /CA ${value} >>`).join(' ')} >>`
    : '';
  objects.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /ProcSet [/PDF /Path]${gsResources} >> /Contents 4 0 R >>`,
  );
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  objects.push(
    `<< /Title (${pdfString(doc.title || 'Scalmo artwork')}) /Creator (Scalmo) /Producer (Scalmo) /CreationDate (D:${pdfDate()}) >>`,
  );

  let pdf = '%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) bytes[i] = pdf.charCodeAt(i) & 0xff;
  return bytes;
}

function pdfString(value: string): string {
  return value.replace(/[()\\]/g, (c) => `\\${c}`).replace(/[\r\n]/g, ' ');
}

function pdfDate(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/* ?url: EPS => plain text, SVG => string, AI => PDF bytes. */
