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
  /**
   * Stroke terminations. The reference artwork sets these per stroked path
   * (`6 w 1 J 1 j`) rather than once for the page, because a hairline rule and
   * a rope want different ends. Absent means round, which is what every
   * generated artwork has used until now.
   */
  strokeLinecap?: 'butt' | 'round' | 'square';
  strokeLinejoin?: 'miter' | 'round' | 'bevel';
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
  /** Caveats a pass wants the user to see. Never written into an export. */
  notes?: string[];
  /** Set when a document has been through studio storage; absent in exports. */
  version?: number;
}

/* --------------------------------------------------------------- colours */

/**
 * The CSS colour names that generated and imported artwork realistically uses.
 * An unknown name is rejected rather than guessed, so a bad value cannot reach
 * an export as a corrupt or silently-black fill.
 */
const NAMED_COLOURS: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
  yellow: '#ffff00', orange: '#ffa500', purple: '#800080', pink: '#ffc0cb', brown: '#a52a2a',
  cyan: '#00ffff', magenta: '#ff00ff', lime: '#00ff00', navy: '#000080', teal: '#008080',
  gold: '#ffd700', silver: '#c0c0c0', cream: '#fffdd0', ivory: '#fffff0', beige: '#f5f5dc',
  coral: '#ff7f50', salmon: '#fa8072', khaki: '#f0e68c', maroon: '#800000', olive: '#808000',
  violet: '#ee82ee', indigo: '#4b0082', turquoise: '#40e0d0', tan: '#d2b48c', peach: '#ffe5b4',
  mint: '#98ff98', rose: '#ff007f', charcoal: '#36454f', grey: '#808080', gray: '#808080',
};

export interface ParsedColour {
  hex: string;
  alpha: number;
}

/**
 * Every colour in the app passes here: generators emit `#rrggbb`, imported SVG
 * brings names and `rgb()`/`rgba()`, and the Studio's text fields bring whatever
 * is typed. The three writers used to disagree about all of it — the SVG writer
 * interpolated the raw string, so anything a browser did not understand made a
 * corrupt file, while EPS and PDF quietly painted it black.
 */
export function parseColour(value: string | undefined | null): ParsedColour | null {
  const raw = (value ?? '').trim().toLowerCase();
  if (!raw || raw === 'none' || raw === 'transparent' || raw === 'currentcolor') return null;
  const body = raw.startsWith('#') ? raw.slice(1) : NAMED_COLOURS[raw]?.slice(1);
  if (body) {
    if (/^[0-9a-f]{3}$/.test(body)) return { hex: `#${body.split('').map((digit) => digit + digit).join('')}`, alpha: 1 };
    if (/^[0-9a-f]{6}$/.test(body)) return { hex: `#${body}`, alpha: 1 };
    // An 8-digit colour carries its own alpha, which SVG honours and EPS/PDF do not.
    if (/^[0-9a-f]{8}$/.test(body)) return { hex: `#${body.slice(0, 6)}`, alpha: Number.parseInt(body.slice(6, 8), 16) / 255 };
    return null;
  }
  const call = raw.match(/^rgba?\(([^)]+)\)$/);
  if (call) {
    const parts = call[1].split(/[,/\s]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const channel = (text: string) => (text.endsWith('%') ? (Number.parseFloat(text) / 100) * 255 : Number.parseFloat(text));
    const rgb = parts.slice(0, 3).map(channel);
    if (rgb.some((value) => !Number.isFinite(value))) return null;
    const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? Number.parseFloat(parts[3]) / 100 : Number.parseFloat(parts[3]);
    return {
      hex: `#${rgb.map((value) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0')).join('')}`,
      alpha: Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1,
    };
  }
  // Imported SVGs use hsl() often enough that dropping it would silently remove
  // colour from the artwork.
  const hsl = raw.match(/^hsla?\(([^)]+)\)$/);
  if (!hsl) return null;
  const parts = hsl[1].split(/[,/\s]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const hue = Number.parseFloat(parts[0]) / (parts[0].endsWith('turn') ? 1 : 360);
  const saturation = Number.parseFloat(parts[1]) / 100;
  const lightness = Number.parseFloat(parts[2]) / 100;
  if ([hue, saturation, lightness].some((value) => !Number.isFinite(value))) return null;
  const channel = (offset: number) => {
    const k = (offset + hue * 12) % 12;
    const a = saturation * Math.min(lightness, 1 - lightness);
    return lightness - a * Math.max(-1, Math.min(Math.min(k - 3, 9 - k, 1), 1));
  };
  const alpha = parts[3] === undefined ? 1 : parts[3].endsWith('%') ? Number.parseFloat(parts[3]) / 100 : Number.parseFloat(parts[3]);
  return {
    hex: `#${[channel(0), channel(8), channel(4)]
      .map((value) => Math.max(0, Math.min(255, Math.round(value * 255))).toString(16).padStart(2, '0'))
      .join('')}`,
    alpha: Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1,
  };
}

/** The canonical `#rrggbb` a writer should paint, or the fallback when it is not a colour. */
export function colorHex(value: string | undefined | null, fallback = '#000000'): string {
  return parseColour(value)?.hex ?? fallback;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const body = colorHex(hex).slice(1);
  return {
    r: Number.parseInt(body.slice(0, 2), 16) / 255,
    g: Number.parseInt(body.slice(2, 4), 16) / 255,
    b: Number.parseInt(body.slice(4, 6), 16) / 255,
  };
}

function psColor(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  return `${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)}`;
}

/**
 * Line terminations, in the numeric form PostScript and PDF both want. The
 * same table drives the SVG writer, so a shape cannot look different in the
 * three exports.
 */
const PS_LINECAP: Record<NonNullable<VectorPaint['strokeLinecap']>, number> = { butt: 0, round: 1, square: 2 };
const PS_LINEJOIN: Record<NonNullable<VectorPaint['strokeLinejoin']>, number> = { miter: 0, round: 1, bevel: 2 };

/**
 * SVG attribute text for the terminations. Round stays the default because
 * that is what every artwork generated before per-shape control existed
 * looked like; omitting the attribute when unset keeps files byte-identical.
 */
function svgCap(shape: VectorPaint): string {
  return shape.strokeLinecap ? ` stroke-linecap="${shape.strokeLinecap}"` : '';
}
function svgJoin(shape: VectorPaint): string {
  return shape.strokeLinejoin ? ` stroke-linejoin="${shape.strokeLinejoin}"` : '';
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

/**
 * ASCII text for a Clean7Bit EPS body.
 *
 * Object names and path comments reach the buyer's layer panel as text, so the
 * punctuation a prompt really uses is folded to its ASCII shape instead of being
 * deleted: "Renard — géométrique" becomes "Renard - geometrique" rather than
 * gluing the words together. Anything left outside printable 7-bit cannot exist in
 * a file that declares Clean7Bit, so it goes.
 */
export function epsName(value: string | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036F]/g, '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019\u201A\u201B\u02BC\u02B9]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F\u00AB\u00BB\u300C\u300D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000]/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The layer a path belongs to, taken from the name the builders give it.
 *
 * Every shape carries a part name ("Sun ray", "Hero — Giraffe body", "Tile
 * frame 2"), and the leading token is the thing a buyer would name a layer
 * after. Grouping on it turns a flat pile of two hundred paths into the stack a
 * stock file is expected to have: Background, the scenery groups, the hero, the
 * scatter. A path with no name keeps the previous layer, because the builders
 * emit those as details of whatever they drew just before.
 */
function layerLabel(name: string | undefined, previous: string): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return previous;
  const head = trimmed.split(/\s+/)[0].replace(/[:—-]+$/, '');
  return head || previous;
}

/**
 * The layer stack, in paint order, shared by all three writers.
 *
 * Paint order is document order, so shapes are only ever grouped with the
 * shapes they already sit against: runs of one layer name, never a re-sort.
 * Merging two runs of the same name would change what covers what, and a stock
 * file has to look the same in every format. An icon sheet paints tile,
 * subject, tile, subject, so repeated runs of one name are numbered rather than
 * shown as a list of identical rows.
 */
type LayerRun = { label: string; title: string; shapes: VectorShape[] };

function layerRuns(shapes: VectorShape[]): LayerRun[] {
  const runs: LayerRun[] = [];
  const seen = new Map<string, number>();
  let key = '';
  for (const shape of shapes) {
    const label = layerLabel(shape.name, key);
    if (!runs.length || runs[runs.length - 1].label !== label) {
      const hits = (seen.get(label) ?? 0) + 1;
      seen.set(label, hits);
      runs.push({ label, title: label && hits > 1 ? `${label} ${hits}` : label, shapes: [] });
    }
    runs[runs.length - 1].shapes.push(shape);
    key = label;
  }
  return runs;
}

export function toSvg(doc: VectorDoc): string {
  const defs: string[] = [];
  // The three writers agree on what is drawable: EPS and PDF skip a path with no
  // commands, so the SVG must too, and its attributes are escaped because an
  // imported or hand-edited document can carry text no path should contain.
  const drawable = doc.shapes.filter((shape) => !shape.hidden && parsePath(shape.d).length > 0);
  const runs = layerRuns(drawable);
  // A document whose paths are all unnamed (a trace, an import) gets no layer
  // element invented for it - the flat list is the honest markup.
  const layered = runs.filter((run) => run.label);
  const grouped = layered.length === runs.length && runs.length > 1;
  const pathMarkup = (shape: VectorShape, indent: string, id: number): string => {
    const fillPaint = parseColour(shape.fill);
    const strokePaint = parseColour(shape.stroke);
    const fill = fillPaint ? fillPaint.hex : 'none';
    const fillAlpha = fillPaint && fillPaint.alpha < 1 ? ` fill-opacity="${fillPaint.alpha.toFixed(3)}"` : '';
    const strokeAlpha = strokePaint && strokePaint.alpha < 1 ? ` stroke-opacity="${strokePaint.alpha.toFixed(3)}"` : '';
    const stroke = strokePaint
      ? ` stroke="${strokePaint.hex}" stroke-width="${shape.strokeWidth ?? 1}"${strokeAlpha}${svgJoin(shape)}${svgCap(shape)}`
      : '';
    const opacity = shape.opacity !== undefined && shape.opacity < 1 ? ` opacity="${shape.opacity.toFixed(3)}"` : '';
    const rule = shape.fillRule === 'evenodd' ? ' fill-rule="evenodd"' : '';
    const attrs = `id="shape-${id}" d="${escapeXml(shapeName(shape.d))}" fill="${fill}"${fillAlpha}${stroke}${opacity}${rule}`;
    // Illustrator and Inkscape both read an element's own <title> as the name of
    // the object it draws, so the name lives on the path instead of in a wrapper
    // group of its own. A group per path made Illustrator import twice as many
    // items as the artwork has shapes, which is what made exported files read as
    // clutter in the layers panel.
    return shape.name
      ? `${indent}<path ${attrs}><title>${escapeXml(shape.name)}</title></path>`
      : `${indent}<path ${attrs}/>`;
  };
  let ordinal = 0;
  const body = grouped
    ? layered
        .map((run, i) => {
          const markup = run.shapes.map((shape) => pathMarkup(shape, '    ', (ordinal += 1))).join('\n');
          return `  <g id="layer-${i + 1}" inkscape:groupmode="layer" inkscape:label="${escapeXml(run.title)}">\n${markup}\n  </g>`;
        })
        .join('\n')
    : drawable.map((shape) => pathMarkup(shape, '  ', (ordinal += 1))).join('\n');
  const ns = grouped ? ' xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"' : '';
  const meta = Object.entries(doc.metadata ?? {})
    .map(([key, value]) => `      <dc:description>${escapeXml(`${key}: ${value}`)}</dc:description>`)
    .join('\n');
  const page = parseColour(doc.background);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"${ns} width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}" version="1.1">
  <title>${escapeXml(doc.title || 'Scalmo artwork')}</title>
  <desc>Original vector artwork generated with Scalmo. Fully editable. Colours are sRGB, the default colour space of SVG.</desc>
  <metadata>
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <rdf:Description>
      <dc:title>${escapeXml(doc.title || 'Scalmo artwork')}</dc:title>
      <dc:creator>Scalmo</dc:creator>
${meta}
    </rdf:Description>
  </rdf:RDF>
  </metadata>
  ${page ? `<rect width="${doc.width}" height="${doc.height}" fill="${page.hex}"${page.alpha < 1 ? ` fill-opacity="${page.alpha.toFixed(3)}"` : ''}/>` : ''}
${defs.join('\n')}
${body}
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
  const background = parseColour(doc.background);
  // PostScript has no alpha, so a translucent artboard is flattened onto white
  // here exactly as the shape paints below are flattened onto the paper.
  const paper = background ? (background.alpha < 1 ? flattenHex(background.hex, '#ffffff', background.alpha) : background.hex) : '#ffffff';
  // The structure mirrors the EPS files that Adobe Stock accepts: a short
  // operator prolog (roughly 40% smaller than long-form operators, and the
  // reason the reference files open instantly) plus one artboard clip, so
  // geometry that drifts past the page edge cannot print outside the box.
  const header = `%!PS-Adobe-3.0 EPSF-3.0
%%Creator: Scalmo Vector Engine
%%For: (Colour space: sRGB IEC61966-2.1. Convert to the target printing profile in the editor.)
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
/RG {setrgbcolor} bind def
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
%%BeginPageSetup
%%PageBoundingBox: 0 0 ${Math.ceil(doc.width)} ${Math.ceil(doc.height)}
%%EndPageSetup
%%EndPageComments
SCdict begin
q
4 ML 1 J 1 j
0 0 m ${page} 0 l ${page} ${pageY} l 0 ${pageY} l h W
${background ? `${psColor(paper)} rg\n0 0 m ${page} 0 l ${page} ${pageY} l 0 ${pageY} l h f` : ''}
`;

  const body = layerRuns(doc.shapes.filter((shape) => !shape.hidden && parsePath(shape.d).length > 0))
    .map((run) => {
      const paths = run.shapes
        .map((shape) => {
          const commands = parsePath(shape.d);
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
          const fillPaint = parseColour(shape.fill);
          const strokePaint = parseColour(shape.stroke);
          if (fillPaint) {
            const blend = alpha * fillPaint.alpha;
            paint.push(`${psColor(blend < 1 ? flattenHex(fillPaint.hex, paper, blend) : fillPaint.hex)} rg`);
            paint.push(shape.fillRule === 'evenodd' ? 'f*' : 'f');
          }
          if (strokePaint) {
            const blend = alpha * strokePaint.alpha;
            // `RG`, not `rg`. In PostScript `setrgbcolor` through `rg` sets the
            // *fill* colour space's current colour; `S` strokes with the *stroke*
            // colour, which only `RG` (or `K`/`SO`) selects. Emitting `rg` here
            // made every stroked line fall back to the interpreter's default
            // stroke colour, so a keyline exported black whatever the SVG showed.
            // The PDF/AI writer below has always used `RG`; this brings EPS into
            // line with it. The reference files reuse `rg`, but their prolog never
            // binds `RG` at all, so they carry the same defect rather than a rule.
            paint.push(`${psColor(blend < 1 ? flattenHex(strokePaint.hex, paper, blend) : strokePaint.hex)} RG`);
            paint.push(`${num(shape.strokeWidth ?? 1)} w`);
            // Per-path terminations, as the references do them. The page default is
            // round, so only an explicit override is written.
            if (shape.strokeLinecap) paint.push(`${PS_LINECAP[shape.strokeLinecap]} J`);
            if (shape.strokeLinejoin) paint.push(`${PS_LINEJOIN[shape.strokeLinejoin]} j`);
            paint.push('S');
          }
          // A path with no paint is a clipping path. Scope it, otherwise the clip
          // survives to the end of the page and hides every later element.
          const clipOnly = paint.length === 0;
          if (clipOnly) paint.push('W');
          // DSC objects are the only structure an EPS can carry, so the object
          // boundary names the layer and this comment names the element inside it.
          // Without the comment a buyer who renames paths in Illustrator loses the
          // names on the round trip; the header declares Clean7Bit, so both are
          // reduced to printable ASCII.
          const named = epsName(shape.name) || 'path';
          return `% ${named}\n${clipOnly ? 'q\n' : ''}newpath\n${parts.join('\n')}\n${paint.join('\n')}\n${clipOnly ? 'Q' : ''}`;
        })
        .join('\n');
      // The layer name becomes a DSC object boundary rather than a bare comment,
      // which is the one piece of structure Illustrator honours on EPS import:
      // without it the file arrives as a flat pile of paths and the buyer has to
      // rebuild the stack by hand. The header declares Clean7Bit, so the label is
      // reduced to printable ASCII.
      const label = epsName(run.title).replace(/['"]/g, '').trim();
      const open = label ? `%%BeginObject: '${label}'\n` : '';
      const close = label ? '%%EndObject\n' : '';
      return `${open}${paths}\n${close}`;
    })
    .join('\n');

  return `${header}${body}
Q
end
showpage
%%PageTrailer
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
  // A colour can carry its own alpha, so the shape's transparency is its opacity
  // multiplied by the faintest paint on it; PDF applies one graphics state per shape.
  const shapeAlpha = (shape: VectorShape) => {
    const paints = [parseColour(shape.fill), parseColour(shape.stroke)].filter((paint): paint is ParsedColour => paint !== null);
    const paintAlpha = paints.length ? Math.min(...paints.map((paint) => paint.alpha)) : 1;
    return Math.max(0.01, Math.min(1, Math.round((shape.opacity ?? 1) * paintAlpha * 1000) / 1000));
  };
  const opacities = Array.from(
    new Set(
      doc.shapes
        .filter((shape) => !shape.hidden)
        .map(shapeAlpha)
        .filter((value) => value < 1),
    ),
  ).sort((a, b) => a - b);
  const gsIndex = new Map<number, number>();
  opacities.forEach((value, index) => gsIndex.set(value, index + 1));
  const drawable = doc.shapes.filter((shape) => !shape.hidden && parsePath(shape.d).length > 0);
  const runs = layerRuns(drawable);
  // Objects 1-6 are the catalog, pages, page, content, info and colour space, so
  // the optional-content dictionaries start at 7.
  const ocgBase = 7;
  const layered = runs.length > 1 && runs.every((run) => run.label);
  // `/CS CS` as well as `/CS cs`. `SC` picks the colour of the *stroke* space,
  // which stayed the default DeviceRGB while fills resolved in the calibrated
  // space, so a stroke and the fill beside it were interpreted as two different
  // colours by a colour-managed reader.
  const content: string[] = ['q', '/CS cs', '/CS CS'];
  const pageColour = parseColour(doc.background);
  if (pageColour) {
    const { r, g, b } = hexToRgb(pageColour.alpha < 1 ? flattenHex(pageColour.hex, '#ffffff', pageColour.alpha) : pageColour.hex);
    content.push(`${r} ${g} ${b} sc 0 0 ${width} ${height} re f`);
  }
  const shapeOps = (shape: VectorShape): string[] => {
    const commands = parsePath(shape.d);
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
    const alpha = shapeAlpha(shape);
    const out: string[] = ['q'];
    if (alpha < 1) out.push(`/GS${gsIndex.get(alpha) ?? 1} gs`);
    const fillPaint = parseColour(shape.fill);
    const strokePaint = parseColour(shape.stroke);
    let painted = false;
    if (fillPaint) {
      const { r, g, b } = hexToRgb(fillPaint.hex);
      out.push(`${r} ${g} ${b} sc`);
      out.push(`${geometry} ${shape.fillRule === 'evenodd' ? 'f*' : 'f'}`);
      painted = true;
    }
    if (strokePaint) {
      const { r, g, b } = hexToRgb(strokePaint.hex);
      out.push(`${r} ${g} ${b} SC ${(shape.strokeWidth ?? 1).toFixed(3)} w ${PS_LINECAP[shape.strokeLinecap ?? 'round']} J ${PS_LINEJOIN[shape.strokeLinejoin ?? 'round']} j`);
      out.push(`${geometry} S`);
      painted = true;
    }
    // An unpainted path has to end with `n`, or the next shape's `m` continues
    // this one and the two merge into a single figure.
    if (!painted) out.push(`${geometry} n`);
    out.push('Q');
    return out;
  };
  for (const [index, run] of runs.entries()) {
    if (layered) content.push(`/OC /Oc${index + 1} BDC`);
    for (const shape of run.shapes) content.push(...shapeOps(shape));
    if (layered) content.push('EMC');
  }
  content.push('Q');
  const stream = content.join('\n');

  const objects: string[] = [];
  const layerRefs = layered ? runs.map((_, index) => `${ocgBase + index} 0 R`) : [];
  // Optional content groups are how a PDF carries a layer panel, and Illustrator
  // imports them as layers. A single content stream with no marked content was
  // the reason an exported .ai opened as one flattened page while the SVG beside
  // it had a named stack.
  objects.push(
    `<< /Type /Catalog /Pages 2 0 R${layered ? ` /OCProperties << /OCGs [${layerRefs.join(' ')}] /D << /ON [${layerRefs.join(' ')}] /Order [${layerRefs.join(' ')}] >> >>` : ''} >>`,
  );
  objects.push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  const gsResources = opacities.length
    ? ` /ExtGState << ${opacities.map((value, index) => `/GS${index + 1} << /Type /ExtGState /ca ${value} /CA ${value} >>`).join(' ')} >>`
    : '';
  const properties = layered
    ? ` /Properties << /OC << ${runs.map((_, index) => `/Oc${index + 1} ${ocgBase + index} 0 R`).join(' ')} >> >>`
    : '';
  // sRGB primaries and D65 white point, expressed as a calibrated RGB space so
  // a colour-managed reader (Acrobat, Illustrator) knows what the numbers mean.
  // PDF has no way to state the sRGB transfer curve exactly, so the standard
  // gamma-2.2 approximation is used; a full OutputIntent needs an embedded ICC
  // stream, which this writer does not carry.
  const colourSpace =
    '<< /CalRGB << /WhitePoint [0.9505 1.0000 1.0890] /BlackPoint [0 0 0] /Gamma [2.2000 2.2000 2.2000]' +
    ' /Matrix [0.4124 0.2126 0.0193 0.3576 0.7152 0.1192 0.1805 0.0722 0.9505] >> >>';
  objects.push(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /ProcSet [/PDF /Path] /ColorSpace << /CS 6 0 R >>${gsResources}${properties} >>${layered ? ' /MarkInfo << /Marked true >>' : ''} /Contents 4 0 R >>`,
  );
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  objects.push(
    `<< /Title ${pdfString(doc.title || 'Scalmo artwork')} /Creator (Scalmo) /Producer (Scalmo) /CreationDate (D:${pdfDate()}) >>`,
  );
  objects.push(colourSpace);
  for (const run of runs) {
    objects.push(`<< /Type /OCG /Name ${pdfString(run.title)} /Intent /Design >>`);
  }

  let pdf = '%PDF-1.5\n%\u00E2\u00E3\u00CF\u00D3\n';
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

/**
 * A PDF text string, delimiters included. Printable Latin-1 goes out as a
 * literal; anything else is written UTF-16BE with a byte-order mark. The title
 * and the layer names come from the buyer's prompt, and an em dash or an
 * accented letter pushed through the byte-oriented assembly (`charCodeAt & 0xff`)
 * landed in the document properties as mojibake.
 */
function pdfString(value: string): string {
  const clean = value.replace(/[\r\n]+/g, ' ').slice(0, 200);
  if (/^[\x20-\x7E\xA0-\u00FF]*$/.test(clean)) return `(${clean.replace(/[()\\]/g, (c) => `\\${c}`)})`;
  const units: string[] = ['FEFF'];
  for (const char of clean) {
    const point = char.codePointAt(0) ?? 0;
    if (point > 0xffff) {
      const pair = point - 0x10000;
      units.push((0xd800 + (pair >> 10)).toString(16).padStart(4, '0'), (0xdc00 + (pair & 0x3ff)).toString(16).padStart(4, '0'));
    } else {
      units.push(point.toString(16).padStart(4, '0'));
    }
  }
  return `<${units.join('')}>`;
}

function pdfDate(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

/* ?url: EPS => plain text, SVG => string, AI => PDF bytes. */
