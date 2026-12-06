/**
 * Small geometry kit for the Vector Studio editor.
 *
 * Shapes are stored as SVG path data, so moving or resizing a layer rewrites
 * the path itself instead of adding a transform attribute. The exported SVG,
 * EPS and AI files therefore carry the edit with no editor-only syntax.
 */
import { parsePath, type PathCommand, type VectorDoc, type VectorShape } from './vector';

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function pointsFor(commands: PathCommand[]): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  let cx = 0;
  let cy = 0;
  for (const command of commands) {
    if (command.op === 'M' || command.op === 'L') {
      cx = command.x;
      cy = command.y;
      points.push({ x: cx, y: cy });
    } else if (command.op === 'C') {
      for (let step = 0; step <= 10; step++) {
        const t = step / 10;
        const mt = 1 - t;
        points.push({
          x: mt ** 3 * cx + 3 * mt ** 2 * t * command.x1 + 3 * mt * t ** 2 * command.x2 + t ** 3 * command.x,
          y: mt ** 3 * cy + 3 * mt ** 2 * t * command.y1 + 3 * mt * t ** 2 * command.y2 + t ** 3 * command.y,
        });
      }
      cx = command.x;
      cy = command.y;
    }
  }
  return points;
}

export function pathBounds(d: string): Bounds {
  const points = pointsFor(parsePath(d));
  if (!points.length) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}

export function commandsToPath(commands: PathCommand[]): string {
  const n = (value: number) => (Math.round(value * 100) / 100).toString();
  return commands
    .map((command) => {
      if (command.op === 'M') return `M${n(command.x)} ${n(command.y)}`;
      if (command.op === 'L') return `L${n(command.x)} ${n(command.y)}`;
      if (command.op === 'C') {
        return `C${n(command.x1)} ${n(command.y1)} ${n(command.x2)} ${n(command.y2)} ${n(command.x)} ${n(command.y)}`;
      }
      return 'Z';
    })
    .join(' ');
}

/* ------------------------------------------------------- element separation */

interface SubpathInfo {
  d: string;
  points: { x: number; y: number }[];
  bounds: Bounds;
  area: number;
  signedArea: number;
}

function boundsOfPoints(points: { x: number; y: number }[]): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}

function signedAreaOf(points: { x: number; y: number }[]): number {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

function pointInPolygon(point: { x: number; y: number }, polygon: { x: number; y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y)) {
      const x = ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y || 1e-9) + a.x;
      if (point.x < x) inside = !inside;
    }
  }
  return inside;
}

/** Splits a compound path into its independent M…Z subpaths without re-fitting. */
export function splitSubpaths(d: string): string[] {
  const commands = parsePath(d);
  const groups: PathCommand[][] = [];
  let current: PathCommand[] = [];
  for (const command of commands) {
    if (command.op === 'M' && current.length) {
      groups.push(current);
      current = [command];
    } else {
      current.push(command);
    }
  }
  if (current.length) groups.push(current);
  return groups.map(commandsToPath).filter((path) => /[LC]/i.test(path));
}

function subpathInfo(d: string): SubpathInfo {
  const points = pointsFor(parsePath(d));
  const signedArea = signedAreaOf(points);
  return {
    d,
    points,
    bounds: boundsOfPoints(points),
    area: Math.abs(signedArea),
    signedArea,
  };
}

function containsBounds(outer: Bounds, inner: Bounds, epsilon = 0.5): boolean {
  return (
    inner.x >= outer.x - epsilon &&
    inner.y >= outer.y - epsilon &&
    inner.x + inner.width <= outer.x + outer.width + epsilon &&
    inner.y + inner.height <= outer.y + outer.height + epsilon
  );
}

export interface SeparateElementOptions {
  /** Elements smaller than this share of the artboard fold into a details layer. */
  minAreaRatio?: number;
  /** Safety cap for one source layer. The largest elements win. */
  maxPerLayer?: number;
  /** Fold tiny islands into one details layer instead of leaving them loose. */
  foldSmall?: boolean;
  /** Add “part 2”, “part 3” to the generated layer names. */
  nameParts?: boolean;
}

/**
 * The area under which a contour counts as dust rather than as an element.
 *
 * A floor measured against the artboard alone cannot tell a sheet of small logos
 * from the noise of a photograph: both are tiny next to the page, and applying it
 * to the first turns twelve marks a buyer wants to click into one details layer.
 * The size of the artwork in the file separates them: nothing here reaches the
 * page floor, so the file is small art and only true sub-pixel specks fold,
 * while a contour dwarfed by real artwork around it is noise. The background
 * plate is left out of that comparison, because a traced raster always carries
 * one full-page layer and it would make every mark on it look like dust.
 */
export function dustFloorArea(areas: number[], canvas: number, pageRatio: number): number {
  const page = Math.max(1, canvas);
  const floor = Math.max(0, pageRatio) * page;
  if (floor <= 0) return 0;
  const dust = Math.max(3, page / 120_000);
  const body = areas.filter((area) => area < page * 0.6);
  const large = body.filter((area) => area >= floor).sort((a, b) => a - b);
  const widest = body.reduce((best, area) => (area > best ? area : best), 0);
  const scale = large.length ? large[Math.floor(large.length / 2)] : widest;
  return Math.min(floor, Math.max(dust, scale * 0.25));
}

/**
 * Groups loose fragments by nearness instead of gluing them all into one layer.
 *
 * Anti-aliasing halos, inner shadows and the slivers a tracer leaves behind share
 * a colour with unrelated art elsewhere on the page. A single blob across the whole
 * canvas is what the buyer then sees in the dock and clicks by accident, so two
 * fragments only join a group once their boxes meet after each is grown by `margin`.
 */
function clusterByProximity<T extends { bounds: Bounds }>(parts: T[], margin: number): T[][] {
  if (parts.length < 2) return parts.length ? [parts] : [];
  // Quadratic in the fragment count, and a photographic trace can carry thousands.
  if (parts.length > 700) return [parts];
  const parent = parts.map((_, index) => index);
  const root = (index: number): number => {
    let at = index;
    while (parent[at] !== at) at = parent[at];
    return at;
  };
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i].bounds;
      const b = parts[j].bounds;
      if (a.x - margin > b.x + b.width + margin || b.x - margin > a.x + a.width + margin) continue;
      if (a.y - margin > b.y + b.height + margin || b.y - margin > a.y + a.height + margin) continue;
      const ra = root(i);
      const rb = root(j);
      if (ra !== rb) parent[rb] = ra;
    }
  }
  const groups = new Map<number, T[]>();
  parts.forEach((entry, index) => {
    const at = root(index);
    const group = groups.get(at);
    if (group) group.push(entry);
    else groups.set(at, [entry]);
  });
  return [...groups.values()].sort(
    (a, b) => a[0].bounds.y - b[0].bounds.y || a[0].bounds.x - b[0].bounds.x,
  );
}

/**
 * Turns one compound colour layer into independent, editable elements.
 *
 * A tracer emits every contour of a colour in one compound path, so a cup and
 * a ring of the same brown become a single layer. This groups each outer
 * contour with the holes it owns, yielding one shape per disconnected element
 * while preserving cut-outs and paint order. It is pure geometry, so it also
 * works for imported artwork.
 */
export function separateShapeElements(
  shape: VectorShape,
  width: number,
  height: number,
  options: SeparateElementOptions = {},
): VectorShape[] {
  if ((shape.d.match(/M/gi)?.length ?? 0) < 2) return [shape];
  const subpaths = splitSubpaths(shape.d);
  if (subpaths.length < 2) return [shape];

  const infos = subpaths.map(subpathInfo).filter((entry) => entry.points.length >= 3);
  if (infos.length < 2) return [shape];

  // The largest contour establishes winding for nonzero fills. Nesting depth
  // decides holes for even-odd paths, whose contours may all run the same way.
  const largest = infos.reduce((best, entry) => (entry.area > best.area ? entry : best), infos[0]);
  const outerSign = largest.signedArea >= 0 ? 1 : -1;
  const evenOdd = shape.fillRule === 'evenodd';
  // With no fill there are no cut-outs: every stroked contour is visible and
  // independent, so nested circles must not be grouped as a ring.
  const filled = Boolean(shape.fill && shape.fill !== 'none');
  const probes = infos.map((entry) => entry.points[Math.floor(entry.points.length / 2)] ?? entry.points[0]);
  const parents = infos.map((entry, index) => {
    const probe = probes[index];
    return infos
      .map((candidate, candidateIndex) => ({ candidate, candidateIndex }))
      .filter(({ candidate, candidateIndex }) => {
        if (candidateIndex === index || candidate.area <= entry.area) return false;
        return containsBounds(candidate.bounds, entry.bounds) && pointInPolygon(probe, candidate.points);
      })
      .map(({ candidateIndex }) => candidateIndex);
  });
  const depths = parents.map((list) => list.length);
  const holeFlags = infos.map((entry, index) => {
    if (!filled || depths[index] % 2 === 0) return false;
    return evenOdd || Math.sign(entry.signedArea) !== outerSign;
  });

  type Element = { outer: SubpathInfo; holes: SubpathInfo[]; area: number; order: number; nested: boolean };
  const elements: Element[] = [];
  const elementByInfo = new Map<number, Element>();
  infos.forEach((entry, index) => {
    if (holeFlags[index]) return;
    const element: Element = {
      outer: entry,
      holes: [],
      area: entry.area,
      order: index,
      // Inside another element cut-out: a mark floating in blank space rather
      // than a fragment clinging to ink.
      nested: parents[index].some((candidate) => holeFlags[candidate]),
    };
    elements.push(element);
    elementByInfo.set(index, element);
  });
  if (!elements.length) return [shape];

  infos.forEach((hole, index) => {
    if (!holeFlags[index]) return;
    const ownerIndex = parents[index]
      .filter((candidateIndex) => !holeFlags[candidateIndex])
      .sort((a, b) => depths[b] - depths[a] || infos[a].area - infos[b].area)[0];
    const owner = ownerIndex === undefined ? undefined : elementByInfo.get(ownerIndex);
    // A hole with no containing outer cannot be rendered as a useful element;
    // keeping it loose would turn the cut-out into a filled blob.
    if (!owner) return;
    owner.holes.push(hole);
    owner.area = Math.max(0, owner.area - hole.area);
  });
  if (elements.length < 2) return [shape];

  const floor = dustFloorArea(elements.map((element) => element.area), Math.max(1, width * height), options.minAreaRatio ?? 0);
  // A contour that floats in another element cut-out is deliberate artwork, so
  // it stays addressable even when it is small next to the page: a badge mark in
  // a ring and a dot inside a letter are the cases a buyer clicks. Photographic
  // noise is never enclosed by a hole, so it still folds.
  const keepApart = (element: Element) => element.nested && element.area >= Math.max(3, Math.max(1, width * height) / 120_000);
  const maxPerLayer = Math.max(1, Math.round(options.maxPerLayer ?? 64));
  // A caller that wants every contour addressable keeps the small ones out of the
  // fold; the cap below still bounds how many layers one source colour can add.
  const folding = options.foldSmall !== false;
  let major = folding ? elements.filter((element) => element.area >= floor || keepApart(element)) : elements.slice();
  if (major.length < 2) return [shape];

  const small = folding ? elements.filter((element) => element.area < floor && !keepApart(element)) : [];
  if (major.length > maxPerLayer) {
    const keep = new Set(major.slice().sort((a, b) => b.area - a.area).slice(0, maxPerLayer));
    small.push(...major.filter((element) => !keep.has(element)));
    major = major.filter((element) => keep.has(element));
  }
  major.sort((a, b) => a.order - b.order);

  // VTracer calls every path "Colour 1", which makes a 100-layer dock
  // impossible to scan. The measured fill is a truthful, distinct label.
  const base = shape.fill && shape.fill !== 'none' ? shape.fill.toUpperCase() : shape.name || 'Element';
  const pathOf = (element: Element) =>
    [element.outer.d, ...element.holes.slice().sort((a, b) => b.area - a.area).map((hole) => hole.d)].join(' ');
  const named = (index: number, suffix = '') =>
    options.nameParts === false ? `Element${suffix}` : `${base} · ${index + 1}${suffix}`;

  // Small fragments keep their own layer, but they keep the element they sit
  // inside as their parent rather than joining a page-wide blob. Both tracers
  // emit even-odd fills, so a fragment cannot simply be appended to the owning
  // path without turning that fragment into a hole. One click on the third icon
  // must never reach a speck of dust inside the ninth.
  const detailsOf: SubpathInfo[][] = major.map(() => []);
  const orphans: SubpathInfo[] = [];
  for (const element of small.slice().sort((a, b) => a.order - b.order)) {
    let best = -1;
    let bestArea = Infinity;
    major.forEach((owner, ownerIndex) => {
      if (owner.area >= element.area * 4 && containsBounds(owner.outer.bounds, element.outer.bounds, 1)) {
        if (owner.area < bestArea) {
          bestArea = owner.area;
          best = ownerIndex;
        }
      }
    });
    const parts = [element.outer, ...element.holes];
    if (best >= 0) detailsOf[best].push(...parts);
    else orphans.push(...parts);
  }

  const shapes: VectorShape[] = [];
  major.forEach((element, index) => {
    shapes.push({ ...shape, d: pathOf(element), name: named(index) });
    const own = detailsOf[index];
    if (own.length) {
      shapes.push({ ...shape, d: own.map((entry) => entry.d).join(' '), name: named(index, ' · details') });
    }
  });

  // Specks that belong to no element still land in details layers, where they can
  // be selected, hidden or edited — one layer per neighbourhood, so the halo of one
  // mark is not glued to the halo of the next. The margin grows until the group
  // count fits the budget this colour was allowed.
  if (orphans.length) {
    const detailsName = options.nameParts === false ? 'Element · details' : `${base} · details`;
    const budget = Math.max(1, Math.round(maxPerLayer / 2));
    const page = Math.sqrt(Math.max(1, width * height));
    let margin = Math.max(4, page * 0.01);
    let groups = clusterByProximity(orphans, margin);
    while (groups.length > budget && margin < page) {
      margin *= 2;
      groups = clusterByProximity(orphans, margin);
    }
    groups.forEach((group) => shapes.push({ ...shape, d: group.map((entry) => entry.d).join(' '), name: detailsName }));
  }
  return shapes;
}

/**
 * One label scheme for every route, applied once a trace is finished.
 *
 * The vtracer module counts shapes, the element splitter prints the raw hex, and
 * the contour tracer counts colours, so a dock could show "Colour 16 · #ca00ca"
 * on an eight-colour artwork. A buyer reads these names in the studio list and
 * again in an Illustrator panel, so the number has to be the colour's rank in the
 * file and the piece of that colour has to follow it.
 */
export function nameColourLayers(shapes: VectorShape[]): VectorShape[] {
  const rank = new Map<string, number>();
  const pieces = new Map<string, number>();
  return shapes.map((shape) => {
    const paint = (shape.fill && shape.fill !== 'none' ? shape.fill : shape.stroke || '').toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(paint)) return shape;
    let colour = rank.get(paint);
    if (colour === undefined) {
      colour = rank.size + 1;
      rank.set(paint, colour);
    }
    const piece = (pieces.get(paint) ?? 0) + 1;
    pieces.set(paint, piece);
    const details = /\bdetails\b/i.test(shape.name ?? '') ? ' · details' : '';
    return { ...shape, name: `Colour ${colour} · ${paint}${piece > 1 ? ` · ${piece}` : ''}${details}` };
  });
}

/**
 * Applies element separation to every painted layer in a document. `maxExtra`
 * caps the number of added layers so a detailed trace stays editable and fast.
 */
export function separateDocElements(
  doc: VectorDoc,
  options: SeparateElementOptions & { maxExtra?: number } = {},
): VectorDoc {
  const maxExtra = Math.max(0, Math.round(options.maxExtra ?? 16));
  const perLayerCap = Math.max(1, Math.round(options.maxPerLayer ?? 64));
  let extra = 0;
  const shapes: VectorShape[] = [];
  for (const shape of doc.shapes) {
    const painted = Boolean(
      (shape.fill && shape.fill !== 'none') || (shape.stroke && shape.stroke !== 'none'),
    );
    const room = maxExtra - extra;
    if (!painted || room <= 0) {
      shapes.push(shape);
      continue;
    }
    // The budget trims how many elements one layer may contribute instead of
    // abandoning the whole separation: the surplus folds into that layer's own
    // details path, so the artwork is still one selectable unit per colour.
    const parts = separateShapeElements(shape, doc.width, doc.height, {
      ...options,
      maxPerLayer: Math.min(perLayerCap, room),
    });
    if (parts.length <= 1) {
      shapes.push(shape);
      continue;
    }
    shapes.push(...parts);
    extra += parts.length - 1;
  }
  return { ...doc, shapes };
}

/**
 * Collapses disconnected specks into details layers, one paint at a time.
 *
 * Tracing photographic or anti-aliased art emits hundreds of contours that are
 * individually invisible yet swamp the layer dock. They stay in the file, where
 * direct selection still reaches each one, but they stop being separate layers.
 * Anything above the area floor is left exactly as it was.
 *
 * One layer per paint glued the anti-aliasing halo of icon one to the halo of
 * icon sixteen on a sheet of marks: a page-wide layer that any stray click
 * selects. Fragments are grouped by neighbourhood instead, with the margin widened
 * until a paint fits its share of the layer budget, so a busy photograph still
 * folds down to a handful of layers.
 */
export function foldSpeckleLayers(
  doc: VectorDoc,
  options: { areaRatio?: number; minCount?: number; maxFoldedLayers?: number } = {},
): VectorDoc {
  const canvas = Math.max(1, doc.width * doc.height);
  // One bbox pass: the floor needs every extent before the first shape is judged,
  // and the folding needs the same boxes to tell near from far.
  const boxes = doc.shapes.map((shape) => pathBounds(shape.d));
  const extents = boxes.map((box) =>
    Number.isFinite(box.width) && Number.isFinite(box.height) ? box.width * box.height : 0,
  );
  const floor = dustFloorArea(extents, canvas, options.areaRatio ?? 0.0005);
  const minCount = Math.max(2, Math.round(options.minCount ?? 8));
  const kept: VectorShape[] = [];
  const specks: { shape: VectorShape; bounds: Bounds }[] = [];
  doc.shapes.forEach((shape, index) => {
    const paint = shape.fill && shape.fill !== 'none' ? shape.fill : shape.stroke && shape.stroke !== 'none' ? shape.stroke : '';
    if (!paint) {
      kept.push(shape);
      return;
    }
    const box = boxes[index];
    // A path the bounds reader cannot measure is not measured as dust either:
    // folding it would hide a shape whose size is unknown.
    if (!Number.isFinite(box.width) || !Number.isFinite(box.height) || extents[index] >= floor) {
      kept.push(shape);
      return;
    }
    specks.push({ shape, bounds: Number.isFinite(box.x) && Number.isFinite(box.y) ? box : { x: 0, y: 0, width: 0, height: 0 } });
  });
  if (specks.length < minCount) return doc;
  const keyOf = (shape: VectorShape) => {
    const paint = (shape.fill && shape.fill !== 'none' ? shape.fill : shape.stroke || '').toLowerCase();
    const quantised = /^#[0-9a-f]{6}$/.test(paint)
      ? [1, 3, 5].map((at) => Math.round(parseInt(paint.slice(at, at + 2), 16) / 24))
      : [paint];
    return `${quantised.join(',')}|${shape.stroke && shape.stroke !== 'none' ? shape.stroke : ''}|${(shape.opacity ?? 1).toFixed(2)}`;
  };
  const groups = new Map<string, { shape: VectorShape; bounds: Bounds }[]>();
  for (const speck of specks) {
    const key = keyOf(speck.shape);
    const list = groups.get(key);
    if (list) list.push(speck);
    else groups.set(key, [speck]);
  }
  const lists = [...groups.values()].sort((a, b) => b.length - a.length);
  const allowance = Math.max(
    1,
    Math.floor(Math.max(lists.length, Math.round(options.maxFoldedLayers ?? 24)) / lists.length),
  );
  const page = Math.sqrt(canvas);
  const folded: VectorShape[] = [];
  for (const list of lists) {
    const first = list[0].shape;
    const paint = (first.fill && first.fill !== 'none' ? first.fill : first.stroke || 'none').toUpperCase();
    let margin = Math.max(4, page * 0.01);
    let clusters = clusterByProximity(list, margin);
    while (clusters.length > allowance && margin < page * 4) {
      margin *= 2;
      clusters = clusterByProximity(list, margin);
    }
    for (const cluster of clusters) {
      folded.push({ ...first, d: cluster.map((entry) => entry.shape.d).join(' '), name: `${paint} · details` });
    }
  }
  return { ...doc, shapes: [...kept, ...folded] };
}

export function translatePath(d: string, dx: number, dy: number): string {

  return commandsToPath(
    parsePath(d).map((command) => {
      if (command.op === 'M' || command.op === 'L') return { ...command, x: command.x + dx, y: command.y + dy };
      if (command.op === 'C') {
        return {
          ...command,
          x: command.x + dx,
          y: command.y + dy,
          x1: command.x1 + dx,
          y1: command.y1 + dy,
          x2: command.x2 + dx,
          y2: command.y2 + dy,
        };
      }
      return command;
    }),
  );
}

export function scalePath(
  d: string,
  sx: number,
  sy: number,
  originX: number,
  originY: number,
): string {
  const x = (value: number) => originX + (value - originX) * sx;
  const y = (value: number) => originY + (value - originY) * sy;
  return commandsToPath(
    parsePath(d).map((command) => {
      if (command.op === 'M' || command.op === 'L') return { ...command, x: x(command.x), y: y(command.y) };
      if (command.op === 'C') {
        return {
          ...command,
          x: x(command.x),
          y: y(command.y),
          x1: x(command.x1),
          y1: y(command.y1),
          x2: x(command.x2),
          y2: y(command.y2),
        };
      }
      return command;
    }),
  );
}

export function rotatePath(d: string, angle: number, cx: number, cy: number): string {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const point = (px: number, py: number) => ({
    x: cx + (px - cx) * cos - (py - cy) * sin,
    y: cy + (px - cx) * sin + (py - cy) * cos,
  });
  return commandsToPath(
    parsePath(d).map((command) => {
      if (command.op === 'M' || command.op === 'L') {
        const next = point(command.x, command.y);
        return { ...command, x: next.x, y: next.y };
      }
      if (command.op === 'C') {
        const a = point(command.x1, command.y1);
        const b = point(command.x2, command.y2);
        const c = point(command.x, command.y);
        return { ...command, x1: a.x, y1: a.y, x2: b.x, y2: b.y, x: c.x, y: c.y };
      }
      return command;
    }),
  );
}

/** Places a 0..100 element path on the artboard at a chosen size. */
export function placeLibraryPath(d: string, cx: number, cy: number, size: number): string {
  const bounds = pathBounds(d);
  const factor = size / Math.max(1, Math.max(bounds.width, bounds.height));
  const scaled = scalePath(d, factor, factor, 0, 0);
  const placed = pathBounds(scaled);
  return translatePath(scaled, cx - placed.width / 2 - placed.x, cy - placed.height / 2 - placed.y);
}
