/**
 * Vector importers for the Vector Studio.
 *
 * SVG is read with the browser's own parser, EPS through its path operators and
 * AI/PDF through uncompressed or Flate-compressed content streams. Every result
 * is a normal VectorDoc, so imported artwork uses the same editor and exporters
 * as generated art.
 */
import { inflateSync } from 'fflate';
import { parseColour, parsePath, type PathCommand, type VectorDoc, type VectorShape } from './vector';

const NUMBER = /-?\d*\.?\d+(?:e[-+]?\d+)?/gi;

interface Matrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

const IDENTITY: Matrix = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

function multiply(left: Matrix, right: Matrix): Matrix {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    e: left.a * right.e + left.c * right.f + left.e,
    f: left.b * right.e + left.d * right.f + left.f,
  };
}

function matrixFromTransform(value: string | null): Matrix {
  if (!value) return IDENTITY;
  let result = IDENTITY;
  const pattern = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value))) {
    const numbers = (match[2].match(NUMBER) || []).map(Number);
    let next = IDENTITY;
    if (match[1] === 'matrix' && numbers.length >= 6) {
      [next.a, next.b, next.c, next.d, next.e, next.f] = numbers;
    } else if (match[1] === 'translate') {
      next = { ...IDENTITY, e: numbers[0] || 0, f: numbers[1] || 0 };
    } else if (match[1] === 'scale') {
      next = { ...IDENTITY, a: numbers[0] ?? 1, d: numbers[1] ?? numbers[0] ?? 1 };
    } else if (match[1] === 'rotate') {
      const angle = ((numbers[0] || 0) * Math.PI) / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      next = { a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0 };
      if (numbers.length >= 3) {
        next = multiply(multiply({ ...IDENTITY, e: numbers[1], f: numbers[2] }, next), { ...IDENTITY, e: -numbers[1], f: -numbers[2] });
      }
    } else if (match[1] === 'skewX') {
      next = { ...IDENTITY, c: Math.tan(((numbers[0] || 0) * Math.PI) / 180) };
    } else if (match[1] === 'skewY') {
      next = { ...IDENTITY, b: Math.tan(((numbers[0] || 0) * Math.PI) / 180) };
    }
    result = multiply(result, next);
  }
  return result;
}

function apply(matrix: Matrix, x: number, y: number): { x: number; y: number } {
  return { x: matrix.a * x + matrix.c * y + matrix.e, y: matrix.b * x + matrix.d * y + matrix.f };
}

function commandsToPath(commands: PathCommand[], matrix: Matrix, flattenY: number | null): string {
  return commands
    .map((command) => {
      if (command.op === 'M') {
        const point = apply(matrix, command.x, flattenY === null ? command.y : flattenY - command.y);
        return `M${round(point.x)} ${round(point.y)}`;
      }
      if (command.op === 'L') {
        const point = apply(matrix, command.x, flattenY === null ? command.y : flattenY - command.y);
        return `L${round(point.x)} ${round(point.y)}`;
      }
      if (command.op === 'C') {
        const one = apply(matrix, command.x1, flattenY === null ? command.y1 : flattenY - command.y1);
        const two = apply(matrix, command.x2, flattenY === null ? command.y2 : flattenY - command.y2);
        const end = apply(matrix, command.x, flattenY === null ? command.y : flattenY - command.y);
        return `C${round(one.x)} ${round(one.y)} ${round(two.x)} ${round(two.y)} ${round(end.x)} ${round(end.y)}`;
      }
      return 'Z';
    })
    .join('');
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function styleOf(element: Element): Record<string, string> {
  const raw = `${element.getAttribute('style') || ''};${element.getAttribute('fill') ? `fill:${element.getAttribute('fill')};` : ''}${element.getAttribute('stroke') ? `stroke:${element.getAttribute('stroke')};` : ''}${element.getAttribute('stroke-width') ? `stroke-width:${element.getAttribute('stroke-width')};` : ''}${element.getAttribute('opacity') ? `opacity:${element.getAttribute('opacity')};` : ''}${element.getAttribute('fill-opacity') ? `fill-opacity:${element.getAttribute('fill-opacity')};` : ''}${element.getAttribute('stroke-opacity') ? `stroke-opacity:${element.getAttribute('stroke-opacity')};` : ''}${element.getAttribute('fill-rule') ? `fill-rule:${element.getAttribute('fill-rule')};` : ''}`;
  const result: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const index = part.indexOf(':');
    if (index > 0) result[part.slice(0, index).trim()] = part.slice(index + 1).trim();
  }
  return result;
}

function colourValue(value: string | undefined, root: Element): string | undefined {
  if (!value || value === 'none' || value === 'transparent') return undefined;
  const gradient = value.match(/url\(#([^)]+)\)/);
  if (gradient) {
    const stops = Array.from(root.querySelectorAll('stop'));
    const first = stops.map((stop) => stop.getAttribute('stop-color')).find((colour) => colour && colour !== 'none');
    return parseColour(first ?? '')?.hex;
  }
  // Canonical hex, so the EPS and PDF writers see the colour the SVG had rather
  // than a name or rgb() form they cannot parse.
  return parseColour(value)?.hex;
}

function elementGeometry(element: Element): string | null {
  const tag = element.tagName.toLowerCase();
  const number = (name: string, fallback = 0) => Number(element.getAttribute(name) ?? fallback) || 0;
  if (tag === 'path') return element.getAttribute('d');
  if (tag === 'rect') {
    const x = number('x');
    const y = number('y');
    const w = number('width');
    const h = number('height');
    const r = Math.min(number('rx', number('ry')) || 0, w / 2, h / 2);
    if (r > 0) {
      return `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;
    }
    return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
  }
  if (tag === 'circle') {
    const cx = number('cx');
    const cy = number('cy');
    const r = number('r');
    return `M${cx - r} ${cy}A${r} ${r} 0 1 0 ${cx + r} ${cy}A${r} ${r} 0 1 0 ${cx - r} ${cy}Z`;
  }
  if (tag === 'ellipse') {
    const cx = number('cx');
    const cy = number('cy');
    const rx = number('rx');
    const ry = number('ry');
    return `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`;
  }
  if (tag === 'polygon' || tag === 'polyline') {
    const points = (element.getAttribute('points') || '').trim().replace(/,/g, ' ');
    if (!points) return null;
    return `M${points}${tag === 'polygon' ? 'Z' : ''}`;
  }
  if (tag === 'line') {
    return `M${number('x1')} ${number('y1')}L${number('x2')} ${number('y2')}`;
  }
  return null;
}

function walkSvg(
  node: Element,
  root: Element,
  parent: Matrix,
  inherited: Record<string, string>,
  output: VectorShape[],
) {
  if (node.tagName.toLowerCase() === 'defs') return;
  const own = styleOf(node);
  const style = { ...inherited, ...own };
  const local = matrixFromTransform(node.getAttribute('transform'));
  const matrix = multiply(parent, local);
  const geometry = elementGeometry(node);
  if (geometry) {
    const commands = parsePath(geometry);
    const fill = colourValue(style.fill, root) ?? '#111111';
    const stroke = colourValue(style.stroke, root);
    const opacity = Number(style.opacity ?? 1) * Number(style['fill-opacity'] ?? 1);
    const strokeOpacity = Number(style.opacity ?? 1) * Number(style['stroke-opacity'] ?? 1);
    const d = commandsToPath(commands, matrix, null);
    if (d) {
      const shape: VectorShape = {
        d,
        name: node.getAttribute('id') || node.tagName.toLowerCase(),
      };
      if (style.fill !== 'none') {
        shape.fill = fill;
        shape.opacity = opacity;
        shape.fillRule = style['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero';
      }
      if (stroke) {
        shape.stroke = stroke;
        shape.strokeWidth = Number(style['stroke-width'] ?? 1) || 1;
        shape.opacity = Math.min(shape.opacity ?? 1, strokeOpacity);
      }
      if (shape.fill || shape.stroke) output.push(shape);
    }
  }
  for (const child of Array.from(node.children)) walkSvg(child, root, matrix, style, output);
}

export function importSvg(text: string): VectorDoc {
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = parsed.documentElement;
  if (!root || root.tagName.toLowerCase() !== 'svg') throw new Error('That SVG could not be read.');
  const viewBox = (root.getAttribute('viewBox') || '').match(NUMBER)?.map(Number) ?? [];
  const widthAttr = Number((root.getAttribute('width') || '').replace(/[^\d.]/g, '')) || 0;
  const heightAttr = Number((root.getAttribute('height') || '').replace(/[^\d.]/g, '')) || 0;
  const width = viewBox[2] || widthAttr || 1000;
  const height = viewBox[3] || heightAttr || 1000;
  const offset = viewBox.length >= 4 ? multiply(IDENTITY, { ...IDENTITY, e: -viewBox[0], f: -viewBox[1] }) : IDENTITY;
  const shapes: VectorShape[] = [];
  const inherited = styleOf(root);
  for (const child of Array.from(root.children)) walkSvg(child, root, offset, inherited, shapes);
  if (!shapes.length) throw new Error('No editable paths were found in that SVG.');
  return {
    width,
    height,
    shapes,
    title: root.getAttribute('aria-label') || 'Imported SVG',
    metadata: { source: 'svg', imported: new Date().toISOString() },
  };
}

export function parseEps(text: string): VectorDoc {
  const bbox = text.match(/%%(?:HiRes)?BoundingBox:\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/);
  const llx = Number(bbox?.[1] ?? 0);
  const lly = Number(bbox?.[2] ?? 0);
  const urx = Number(bbox?.[3] ?? 612);
  const ury = Number(bbox?.[4] ?? 792);
  const width = Math.max(1, urx - llx);
  const height = Math.max(1, ury - lly);
  const clean = text.replace(/%[^\n]*/g, ' ');
  const tokens = clean.match(/[A-Za-z][A-Za-z0-9]*|-?\d*\.?\d+/g) || [];
  const stack: number[] = [];
  let commands: PathCommand[] = [];
  let fill = '#111111';
  let stroke: string | undefined;
  let strokeWidth = 1;
  let current: { x: number; y: number } | null = null;
  let start: { x: number; y: number } | null = null;
  const shapes: VectorShape[] = [];
  const matrix = { ...IDENTITY, e: -llx, f: -lly };

  const flush = (paint: 'fill' | 'stroke' | 'both') => {
    if (!commands.length) return;
    const d = commandsToPath(commands, matrix, height);
    if (d) {
      const shape: VectorShape = { d, name: 'Imported path' };
      if (paint !== 'stroke') shape.fill = fill;
      if (paint !== 'fill') {
        shape.stroke = stroke ?? fill;
        shape.strokeWidth = strokeWidth;
      }
      shapes.push(shape);
    }
    commands = [];
    current = null;
    start = null;
  };

  for (const token of tokens) {
    if (/^-?\d*\.?\d+$/.test(token)) {
      stack.push(Number(token));
      continue;
    }
    const take = (count: number) => stack.splice(Math.max(0, stack.length - count), count);
    switch (token) {
      case 'moveto': {
        const [x, y] = take(2);
        commands.push({ op: 'M', x, y });
        current = { x, y };
        start = { x, y };
        break;
      }
      case 'rmoveto': {
        const [dx, dy] = take(2);
        const x: number = (current?.x ?? 0) + dx;
        const y: number = (current?.y ?? 0) + dy;
        commands.push({ op: 'M', x, y });
        current = { x, y };
        start = { x, y };
        break;
      }
      case 'lineto': {
        const [x, y] = take(2);
        commands.push({ op: 'L', x, y });
        current = { x, y };
        break;
      }
      case 'rlineto': {
        const [dx, dy] = take(2);
        const x: number = (current?.x ?? 0) + dx;
        const y: number = (current?.y ?? 0) + dy;
        commands.push({ op: 'L', x, y });
        current = { x, y };
        break;
      }
      case 'curveto': {
        const [x1, y1, x2, y2, x, y] = take(6);
        commands.push({ op: 'C', x1, y1, x2, y2, x, y });
        current = { x, y };
        break;
      }
      case 'rcurveto': {
        const [dx1, dy1, dx2, dy2, dx, dy] = take(6);
        const x1: number = (current?.x ?? 0) + dx1;
        const y1: number = (current?.y ?? 0) + dy1;
        const x2: number = (current?.x ?? 0) + dx2;
        const y2: number = (current?.y ?? 0) + dy2;
        const x: number = (current?.x ?? 0) + dx;
        const y: number = (current?.y ?? 0) + dy;
        commands.push({ op: 'C', x1, y1, x2, y2, x, y });
        current = { x, y };
        break;
      }
      case 'closepath':
        commands.push({ op: 'Z' });
        if (start) current = start;
        break;
      case 'setrgbcolor': {
        const [r, g, b] = take(3);
        fill = `#${[r, g, b].map((value) => Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, '0')).join('')}`;
        break;
      }
      case 'setgray': {
        const [value] = take(1);
        const level = Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, '0');
        fill = `#${level}${level}${level}`;
        break;
      }
      case 'setcmykcolor': {
        const [c, m, y, k] = take(4);
        fill = cmykToHex([c, m, y, k]);
        break;
      }
      case 'setlinewidth':
        strokeWidth = take(1)[0] ?? 1;
        break;
      case 'setcolor':
      case 'setstrokecolor':
        stroke = fill;
        break;
      case 'fill':
      case 'eofill':
        flush('fill');
        break;
      case 'stroke':
        flush('stroke');
        break;
      case 'fillstroke':
      case 'eofillstroke':
        flush('both');
        break;
      case 'newpath':
        commands = [];
        current = null;
        start = null;
        break;
      case 'clipsave':
      case 'clip':
      case 'gsave':
      case 'grestore':
      case 'save':
      case 'restore':
        break;
      default:
        break;
    }
  }
  if (!shapes.length) {
    // Some EPS writers fill without an explicit paint word.
    flush('fill');
  }
  if (!shapes.length) throw new Error('No editable paths were found in that EPS.');
  return {
    width,
    height,
    shapes,
    title: 'Imported EPS',
    metadata: { source: 'eps', imported: new Date().toISOString() },
  };
}

function cmykToHex(values: number[]): string {
  const [c = 0, m = 0, y = 0, k = 0] = values;
  return `#${[c, m, y]
    .map((channel) => Math.round(255 * (1 - Math.min(1, channel)) * (1 - Math.min(1, k))).toString(16).padStart(2, '0'))
    .join('')}`;
}

export function parsePdf(bytes: Uint8Array): VectorDoc {
  const latin = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('');
  const media = latin.match(/\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/);
  const width = Math.max(1, Number(media?.[3] ?? 612) - Number(media?.[1] ?? 0));
  const height = Math.max(1, Number(media?.[4] ?? 792) - Number(media?.[2] ?? 0));
  const chunks: string[] = [];
  const pattern = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(latin))) {
    const start = match.index + match[0].length;
    const end = latin.indexOf('endstream', start);
    if (end < 0) continue;
    const raw = latin.slice(start, end).replace(/\r?\n$/, '');
    const dictionaryStart = latin.lastIndexOf('<<', match.index);
    const dictionary = dictionaryStart >= 0 ? latin.slice(dictionaryStart, match.index) : '';
    if (!/FlateDecode/.test(dictionary)) {
      // Plain (uncompressed) content stream: never feed it to inflate. Some
      // raw streams happen to start with bytes that "inflate" into a truncated
      // document, which silently drops most of the artwork.
      chunks.push(raw);
      continue;
    }
    const source = new Uint8Array(raw.length);
    for (let index = 0; index < raw.length; index++) source[index] = raw.charCodeAt(index) & 0xff;
    try {
      const inflated = inflateSync(source);
      chunks.push(Array.from(inflated, (byte) => String.fromCharCode(byte)).join(''));
    } catch {
      chunks.push(raw);
    }
  }
  if (!chunks.length) throw new Error('That Illustrator file has no readable content.');
  const shapes: VectorShape[] = [];
  for (const chunk of chunks) {
    if (!/(?:^|\s)(?:m|l|c|re|rg|k)(?:\s|$)/.test(chunk)) continue;
    const tokens = chunk.match(/[A-Za-z'"*]+|-?\d*\.?\d+/g) || [];
    const stack: number[] = [];
    let commands: PathCommand[] = [];
    let fill = '#111111';
    let stroke: string | undefined;
    let strokeWidth = 1;
    let matrix: Matrix = IDENTITY;
    let current: { x: number; y: number } | null = null;
    let start: { x: number; y: number } | null = null;
    const point = (x: number, y: number) => apply(matrix, x, y);
    const flush = (paint: 'fill' | 'stroke') => {
      if (!commands.length) return;
      // PDF paths are already in PDF user space. Do not flip here: the whole
      // document is flipped once below, otherwise every shape lands at 2×H.
      const d = commandsToPath(commands, IDENTITY, null);
      if (d) {
        const shape: VectorShape = { d, name: 'Imported path' };
        if (paint === 'fill') {
          shape.fill = fill;
          shape.fillRule = 'evenodd';
        } else {
          shape.stroke = stroke ?? fill;
          shape.strokeWidth = strokeWidth;
        }
        shapes.push(shape);
      }
      commands = [];
      current = null;
      start = null;
    };
    const take = (count: number) => stack.splice(Math.max(0, stack.length - count), count);
    for (const token of tokens) {
      if (/^-?\d*\.?\d+$/.test(token)) {
        stack.push(Number(token));
        continue;
      }
      switch (token) {
        case 'm': {
          const [x, y] = take(2);
          const mapped = point(x, y);
          commands.push({ op: 'M', x: mapped.x, y: mapped.y });
          current = { x, y };
          start = { x, y };
          break;
        }
        case 'l': {
          const [x, y] = take(2);
          const mapped = point(x, y);
          commands.push({ op: 'L', x: mapped.x, y: mapped.y });
          current = { x, y };
          break;
        }
        case 'c': {
          const [x1, y1, x2, y2, x, y] = take(6);
          const one = point(x1, y1);
          const two = point(x2, y2);
          const end = point(x, y);
          commands.push({ op: 'C', x1: one.x, y1: one.y, x2: two.x, y2: two.y, x: end.x, y: end.y });
          current = { x, y };
          break;
        }
        case 'v':
        case 'y': {
          const [x1, y1, x, y] = take(4);
          const one = point(x1, y1);
          const end = point(x, y);
          commands.push({ op: 'C', x1: one.x, y1: one.y, x2: end.x, y2: end.y, x: end.x, y: end.y });
          current = { x, y };
          break;
        }
        case 're': {
          const [x, y, w, h] = take(4);
          const a = point(x, y);
          const b = point(x, y + h);
          const c = point(x + w, y + h);
          const d = point(x + w, y);
          commands.push({ op: 'M', x: a.x, y: a.y }, { op: 'L', x: b.x, y: b.y }, { op: 'L', x: c.x, y: c.y }, { op: 'L', x: d.x, y: d.y }, { op: 'Z' });
          current = start = { x, y };
          break;
        }
        case 'h':
          commands.push({ op: 'Z' });
          if (start) current = start;
          break;
        case 'rg': {
          const [r, g, b] = take(3);
          fill = `#${[r, g, b].map((value) => Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, '0')).join('')}`;
          break;
        }
        case 'g': {
          const [value] = take(1);
          const level = Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, '0');
          fill = `#${level}${level}${level}`;
          break;
        }
        case 'k': {
          fill = cmykToHex(take(4));
          break;
        }
        case 'sc':
        case 'scn': {
          const values = take(Math.min(4, stack.length));
          if (values.length === 3) fill = cmykToHex([values[0], values[1], values[2], 0]);
          else if (values.length === 4) fill = cmykToHex(values);
          else if (values.length === 1) {
            const level = Math.round(Math.max(0, Math.min(1, values[0])) * 255).toString(16).padStart(2, '0');
            fill = `#${level}${level}${level}`;
          }
          break;
        }
        case 'w':
          strokeWidth = take(1)[0] ?? 1;
          break;
        case 'cm': {
          const [a, b, c, d, e, f] = take(6);
          matrix = multiply(matrix, { a, b, c, d, e, f });
          break;
        }
        case 'f':
        case 'F':
        case 'f*':
          flush('fill');
          break;
        case 'S':
        case 's':
          flush('stroke');
          break;
        case 'B':
        case 'B*':
        case 'b':
        case 'b*':
          flush('fill');
          break;
        case 'n':
          commands = [];
          current = null;
          start = null;
          break;
        default:
          break;
      }
    }
    void current;
  }
  const flipped = shapes.map((shape) => ({ ...shape, d: commandsToPath(parsePath(shape.d), IDENTITY, height) }));
  if (!flipped.length) throw new Error('No editable paths were found in that Illustrator file.');
  return {
    width,
    height,
    shapes: flipped,
    title: 'Imported Illustrator artwork',
    metadata: { source: 'ai', imported: new Date().toISOString() },
  };
}

export async function importVectorFile(file: File): Promise<VectorDoc> {
  const extension = (file.name.split('.').pop() || '').toLowerCase();
  if (extension === 'svg') return importSvg(await file.text());
  if (extension === 'eps' || extension === 'ps') return parseEps(await file.text());
  if (extension === 'ai' || extension === 'pdf') return parsePdf(new Uint8Array(await file.arrayBuffer()));
  throw new Error('Use an SVG, EPS, AI or PDF file.');
}
