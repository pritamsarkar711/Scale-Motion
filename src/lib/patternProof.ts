import { pathBounds, translatePath } from '../engine/vectorGeometry';
import type { VectorDoc } from '../engine/vector';

export interface MotifBox {
  d: string;
  name: string;
  /** Path geometry, which is what the wrap acts on. */
  box: { x: number; y: number; width: number; height: number };
  /** Including the stroke, because a line centred on the edge paints both sides. */
  paint: { x: number; y: number; width: number; height: number };
  /** Fill, keyline, weight and opacity as one comparable string. */
  tone: string;
}

export interface SeamReport {
  /** Motif layers, the page plate aside. */
  layers: number;
  /** Layers whose path geometry leaves the tile through an edge. */
  crossing: number;
  /** Crossing layers with no copy arriving from the opposite edge. */
  unpartnered: number;
  /** Layers whose stroke hangs over an edge without a partner. */
  overhang: number;
  /** Motifs the border cut in two, counted once per motif however many edges it spans. */
  paired: number;
  /** Seam pairs whose two halves arrived in different paint. */
  splitPaint: number;
  /**
   * How many of the four borders carry content. Fewer than four leaves the
   * repeat reading as bands, which is a look rather than a broken join.
   */
  edgeTouch: number;
  /** The grid the composer laid the motif on, e.g. "6x8". */
  pitch: string;
  /** A half-drop only stacks cleanly on an even row count. */
  halfDrop: boolean;
  /** The verdict a seller cares about. */
  tileable: boolean;
}

function paintedExtent(shape: { stroke?: string; strokeWidth?: number }, box: MotifBox['box']): MotifBox['box'] {
  const pad = shape.stroke && shape.stroke !== 'none' ? Math.max(0, shape.strokeWidth || 0) / 2 : 0;
  return { x: box.x - pad, y: box.y - pad, width: box.width + pad * 2, height: box.height + pad * 2 };
}

/**
 * Which whole-tile shifts a layer needs to stay continuous, one axis at a time.
 * A rule drawn across the entire tile has nothing to continue sideways.
 */
function crossings(paint: MotifBox['box'], width: number, height: number) {
  const axis = (start: number, span: number, size: number) =>
    (span >= size ? 0 : start < 0 ? size : start + span > size ? -size : 0);
  return { dx: axis(paint.x, paint.width, width), dy: axis(paint.y, paint.height, height) };
}

/**
 * A shape measured from its own bounds origin. Comparing motifs this way makes a
 * wrapped copy recognisable: it is the same path one tile further along, and the
 * two sit at different absolute coordinates.
 *
 * The numbers are kept rather than the path text because the engine rounds to
 * 1/100 and a path translated out and back drifts by a hundredth, which is not
 * the partner going missing.
 */
function localShape(d: string, box: MotifBox['box']) {
  const local = translatePath(d, -box.x, -box.y);
  return {
    commands: (local.match(/[A-Za-z]/g) ?? []).join(''),
    values: (local.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number),
  };
}

/** Same path to a hundredth of a unit, which is the engine's own rounding. */
function sameShape(a: ReturnType<typeof localShape>, b: ReturnType<typeof localShape>): boolean {
  if (a.commands !== b.commands || a.values.length !== b.values.length) return false;
  for (let index = 0; index < a.values.length; index += 1) {
    if (Math.abs(a.values[index] - b.values[index]) > 0.05) return false;
  }
  return true;
}

/**
 * Motifs of the same name and structure, so a partner search looks inside the
 * handful of layers that could be its copy instead of across the whole tile.
 * Size stays out of the key: a wrapped path is re-rounded, so its bounds can
 * land on the other side of a whole unit from the shape it came from.
 */
function motifKey(name: string, local: ReturnType<typeof localShape>) {
  return `${name}|${local.commands.length}`;
}

function indexMotifs(list: MotifBox[]) {
  const buckets = new Map<string, Array<MotifBox & { local: ReturnType<typeof localShape> }>>();
  for (const entry of list) {
    const local = localShape(entry.d, entry.box);
    const key = motifKey(entry.name, local);
    const bucket = buckets.get(key) ?? [];
    bucket.push({ ...entry, local });
    buckets.set(key, bucket);
  }
  return buckets;
}

/** Every motif on the tile, measured in geometry, in ink and in paint. */
export function motifBoxes(doc: VectorDoc): MotifBox[] {
  return doc.shapes
    .filter((shape) => Boolean(shape.d))
    .map((shape) => ({ shape, box: pathBounds(shape.d) }))
    .filter(({ box }) => Number.isFinite(box.width) && box.width * box.height < doc.width * doc.height * 0.85)
    .map(({ shape, box }) => ({
      d: shape.d,
      name: shape.name || '',
      box,
      paint: paintedExtent(shape, box),
      tone: [shape.fill ?? '', shape.stroke ?? '', shape.strokeWidth ?? 0, shape.opacity ?? 1].join('|'),
    }));
}

/**
 * A repeat only continues if each tile receives what its neighbour loses, so the
 * tile is read as a window into the periodic design: every motif that leaves one
 * edge must reappear, same shape and same paint, offset by exactly one tile.
 */
export function seamReport(doc: VectorDoc): SeamReport {
  const buckets = indexMotifs(motifBoxes(doc));
  const list = [...buckets.values()].flat();

  const partnered = (entry: MotifBox & { local: ReturnType<typeof localShape> }, dx: number, dy: number) =>
    (buckets.get(motifKey(entry.name, entry.local)) ?? []).some((other) => other !== entry
      && Math.abs(other.box.x - (entry.box.x + dx)) < 1.5
      && Math.abs(other.box.y - (entry.box.y + dy)) < 1.5
      && sameShape(entry.local, other.local));

  let crossing = 0;
  let unpartnered = 0;
  let overhang = 0;
  for (const entry of list) {
    // The wrap decides on path geometry, so a partner missing here is the tile
    // losing a motif outright.
    const geometry = crossings(entry.box, doc.width, doc.height);
    if (geometry.dx !== 0 || geometry.dy !== 0) {
      crossing += 1;
      if (!partnered(entry, geometry.dx, geometry.dy)) unpartnered += 1;
    }
    // A stroke centred on the border line paints past it, and the neighbour has
    // nothing to fill the gap with: the keyline stops short at the seam.
    const ink = crossings(entry.paint, doc.width, doc.height);
    if ((ink.dx !== 0 || ink.dy !== 0) && !partnered(entry, ink.dx, ink.dy)) overhang += 1;
  }

  // A motif and the copy the seam handed it: the same path sitting exactly one
  // tile further along. Two layers painted at the same spot are a redundant
  // layer, not a broken repeat, so a pair is read from its positions and the
  // count stays one per motif however many neighbours it was cut into.
  const shifts = [[doc.width, 0], [-doc.width, 0], [0, doc.height], [0, -doc.height]] as const;
  const counted = new Set<MotifBox>();
  let paired = 0;
  let splitPaint = 0;
  for (const entry of list) {
    if (counted.has(entry)) continue;
    const kin = buckets.get(motifKey(entry.name, entry.local)) ?? [];
    for (const [dx, dy] of shifts) {
      const partner = kin.find((other) => other !== entry && !counted.has(other)
        && Math.abs(other.box.x - (entry.box.x + dx)) <= 0.6
        && Math.abs(other.box.y - (entry.box.y + dy)) <= 0.6
        && sameShape(entry.local, other.local));
      if (!partner) continue;
      counted.add(entry);
      counted.add(partner);
      paired += 1;
      if (partner.tone !== entry.tone) splitPaint += 1;
      break;
    }
  }

  const reaches = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const { paint } of list) {
    if (paint.x <= 0) reaches.left += 1;
    if (paint.x + paint.width >= doc.width) reaches.right += 1;
    if (paint.y <= 0) reaches.top += 1;
    if (paint.y + paint.height >= doc.height) reaches.bottom += 1;
  }
  const edgeTouch = Object.values(reaches).filter((count) => count > 0).length;
  const pitch = doc.metadata?.tilePitch || '';
  const rows = Number(pitch.split('x')[1] || 0);

  return {
    layers: list.length,
    crossing,
    unpartnered,
    overhang,
    paired,
    splitPaint,
    edgeTouch,
    pitch,
    halfDrop: rows % 2 === 0,
    tileable: unpartnered === 0 && overhang === 0 && splitPaint === 0 && (rows === 0 || rows % 2 === 0),
  };
}

/** The inside of an SVG document, so it can be nested inside another SVG. */
function tileBody(markup: string): string {
  const declared = markup.replace(/^<\?xml[^>]*\?>\s*/, '');
  const open = declared.indexOf('<svg');
  if (open < 0) return declared.trim();
  const head = declared.indexOf('>', open);
  const close = declared.lastIndexOf('</svg>');
  if (head < 0 || close < head) return declared.trim();
  return declared.slice(head + 1, close).trim();
}

/**
 * The tile as an SVG <pattern>, so the preview shows the repeat the buyer sees
 * rather than one cell of it. The tile is drawn once and referenced by id.
 */
export function repeatMarkup(tileMarkup: string, width: number, height: number, id: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width * 3} ${height * 3}" width="${width * 3}" height="${height * 3}">`
    + `<defs><pattern id="${id}" patternUnits="userSpaceOnUse" width="${width}" height="${height}">${tileBody(tileMarkup)}</pattern></defs>`
    + `<rect width="${width * 3}" height="${height * 3}" fill="url(#${id})" /></svg>`;
}

/** Print size of one repeat at 300 dpi, which is how a seller quotes a surface. */
export function tilePhysical(width: number, height: number, dpi = 300) {
  const inch = (px: number) => px / dpi;
  return {
    cm: { width: inch(width) * 2.54, height: inch(height) * 2.54 },
    in: { width: inch(width), height: inch(height) },
  };
}
