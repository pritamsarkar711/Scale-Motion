/**
 * Vector document model and writers for SVG, EPS and Adobe Illustrator (PDF).
 *
 * Every generator in Scale Motion emits this shape, so a single design can be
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
        // Arc conversion is intentionally approximated by a line: the built-in
        // generators never emit arcs, and traced paths never need them.
        i += 5;
        const x = read() + ox;
        const y = read() + oy;
        push({ op: 'L', x, y });
        cx = x;
        cy = y;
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
    .map((shape, index) => {
      const fill = shape.fill ?? 'none';
      const stroke = shape.stroke ? ` stroke="${shape.stroke}" stroke-width="${shape.strokeWidth ?? 1}" stroke-linejoin="round" stroke-linecap="round"` : '';
      const opacity = shape.opacity !== undefined && shape.opacity < 1 ? ` opacity="${shape.opacity.toFixed(3)}"` : '';
      const rule = shape.fillRule === 'evenodd' ? ' fill-rule="evenodd"' : '';
      const title = shape.name ? `<title>${escapeXml(shape.name)}</title>` : '';
      return `  <g id="shape-${index + 1}"${rule}>${title}\n    <path d="${shapeName(shape.d)}" fill="${fill}"${stroke}${opacity}/>\n  </g>`;
    })
    .join('\n');
  const meta = doc.metadata
    ? Object.entries(doc.metadata)
        .map(([key, value]) => `    <rdf:li>${escapeXml(key)}: ${escapeXml(value)}</rdf:li>`)
        .join('\n')
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}" version="1.1">
  <title>${escapeXml(doc.title || 'Scale Motion artwork')}</title>
  <desc>Original vector artwork generated with Scale Motion. Fully editable.</desc>
  ${doc.background ? `<rect width="${doc.width}" height="${doc.height}" fill="${doc.background}"/>` : ''}
${defs.join('\n')}
${body}
  <metadata>
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <rdf:Description>
      <dc:title>${escapeXml(doc.title || 'Scale Motion artwork')}</dc:title>
      <dc:creator>Scale Motion</dc:creator>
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

export function toEps(doc: VectorDoc): string {
  const header = `%!PS-Adobe-3.0 EPSF-3.0
%%BoundingBox: 0 0 ${Math.ceil(doc.width)} ${Math.ceil(doc.height)}
%%HiResBoundingBox: 0 0 ${doc.width.toFixed(3)} ${doc.height.toFixed(3)}
%%Creator: Scale Motion
%%Title: ${(doc.title || 'Scale Motion artwork').replace(/[\r\n]/g, ' ')}
%%CreationDate: ${new Date().toISOString()}
%%LanguageLevel: 2
%%Pages: 1
%%DocumentProcessColors: ${Array.from(new Set(doc.shapes.map((s) => s.fill).filter(Boolean)))
    .slice(0, 12)
    .map((hex) => `#${(hex as string).replace('#', '').toUpperCase()}`)
    .join(' ')}
%%EndComments
%%BeginProlog
/SMclosepath { closepath } bind def
%%EndProlog
%%Page: 1 1
gsave
${doc.background ? `${psColor(doc.background)} setrgbcolor 0 0 ${doc.width} ${doc.height} rectfill` : ''}
1 setlinejoin
1 setlinecap
`;

  const body = doc.shapes
    .map((shape) => {
      const commands = parsePath(shape.d);
      if (!commands.length) return '';
      const parts: string[] = ['newpath'];
      for (const command of commands) {
        if (command.op === 'M') parts.push(`${num(command.x)} ${num(shapeY(command.y, doc.height))} moveto`);
        else if (command.op === 'L') parts.push(`${num(command.x)} ${num(shapeY(command.y, doc.height))} lineto`);
        else if (command.op === 'C')
          parts.push(
            `${num(command.x1)} ${num(shapeY(command.y1, doc.height))} ${num(command.x2)} ${num(shapeY(command.y2, doc.height))} ${num(command.x)} ${num(shapeY(command.y, doc.height))} curveto`,
          );
        else parts.push('closepath');
      }
      const paint: string[] = [];
      if (shape.fill && shape.fill !== 'none') {
        paint.push(`${psColor(shape.fill)} setrgbcolor`);
        paint.push(shape.fillRule === 'evenodd' ? 'eofill' : 'fill');
      }
      if (shape.stroke) {
        paint.push(`${psColor(shape.stroke)} setrgbcolor`);
        paint.push(`${(shape.strokeWidth ?? 1).toFixed(3)} setlinewidth`);
        paint.push('stroke');
      }
      if (!paint.length) paint.push('clip');
      return `% ${shape.name || 'path'}\n${parts.join('\n')}\n${paint.join('\n')}\n`;
    })
    .join('\n');

  return `${header}${body}
grestore
showpage
%%Trailer
%%EOF
`;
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
  const content: string[] = ['q'];
  if (doc.background) {
    const { r, g, b } = hexToRgb(doc.background);
    content.push(`${r} ${g} ${b} rg 0 0 ${width} ${height} re f`);
  }
  for (const shape of doc.shapes) {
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
    if (shape.fill && shape.fill !== 'none') {
      const { r, g, b } = hexToRgb(shape.fill);
      content.push(`${r} ${g} ${b} rg`);
      path.push(shape.fillRule === 'evenodd' ? 'f*' : 'f');
      content.push(path.join(' '));
    }
    if (shape.stroke) {
      const { r, g, b } = hexToRgb(shape.stroke);
      content.push(`${r} ${g} ${b} RG ${(shape.strokeWidth ?? 1).toFixed(3)} w`);
      path.push('S');
      content.push(path.join(' '));
    }
  }
  content.push('Q');
  const stream = content.join('\n');

  const objects: string[] = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  objects.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /ProcSet [/PDF /Path] >> /Contents 4 0 R >>`,
  );
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  objects.push(
    `<< /Title (${pdfString(doc.title || 'Scale Motion artwork')}) /Creator (Scale Motion) /Producer (Scale Motion) /CreationDate (D:${pdfDate()}) >>`,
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
