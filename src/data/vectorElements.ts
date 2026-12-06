/**
 * Ready-made vector elements for the Studio library.
 *
 * Each path is authored on a 0..100 grid. Clicking an element places a fresh,
 * fully editable path on the artboard; nothing is a bitmap and nothing depends
 * on a remote service.
 */
export type ElementCategory = 'Basic' | 'Symbols' | 'Arrows' | 'Nature' | 'Badges' | 'Frames';

export interface VectorElement {
  id: string;
  name: string;
  category: ElementCategory;
  d: string;
  fillRule?: 'nonzero' | 'evenodd';
}

const n = (value: number) => Math.round(value * 100) / 100;

function circle(cx: number, cy: number, r: number): string {
  const k = 0.5522847498 * r;
  return `M${n(cx - r)} ${n(cy)}C${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)}C${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)}C${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)}C${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)}Z`;
}

function rounded(x: number, y: number, w: number, h: number, r: number): string {
  const radius = Math.min(r, w / 2, h / 2);
  const k = radius * 0.5522847;
  return `M${n(x + radius)} ${n(y)}L${n(x + w - radius)} ${n(y)}C${n(x + w - radius + k)} ${n(y)} ${n(x + w)} ${n(y + radius - k)} ${n(x + w)} ${n(y + radius)}L${n(x + w)} ${n(y + h - radius)}C${n(x + w)} ${n(y + h - radius + k)} ${n(x + w - radius + k)} ${n(y + h)} ${n(x + w - radius)} ${n(y + h)}L${n(x + radius)} ${n(y + h)}C${n(x + radius - k)} ${n(y + h)} ${n(x)} ${n(y + h - radius + k)} ${n(x)} ${n(y + h - radius)}L${n(x)} ${n(y + radius)}C${n(x)} ${n(y + radius - k)} ${n(x + radius - k)} ${n(y)} ${n(x + radius)} ${n(y)}Z`;
}

function polygon(points: [number, number][]): string {
  return `${points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${n(x)} ${n(y)}`).join('')}Z`;
}

function star(cx: number, cy: number, outer: number, inner: number, points = 5): string {
  const list: [number, number][] = [];
  for (let index = 0; index < points * 2; index++) {
    const radius = index % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (index / (points * 2)) * Math.PI * 2;
    list.push([cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius]);
  }
  return polygon(list);
}

function ellipse(cx: number, cy: number, rx: number, ry: number, rotation = 0): string {
  const steps = 28;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const points: [number, number][] = [];
  for (let index = 0; index < steps; index++) {
    const angle = (index / steps) * Math.PI * 2;
    const x = Math.cos(angle) * rx;
    const y = Math.sin(angle) * ry;
    points.push([cx + x * cos - y * sin, cy + x * sin + y * cos]);
  }
  return polygon(points);
}

const heart = `M50 88C42 79 8 57 8 34C8 17 29 10 50 28C71 10 92 17 92 34C92 57 58 79 50 88Z`;
const leaf = 'M14 84C14 44 42 16 86 14C88 56 64 86 24 88C18 88 14 87 14 84Z';
const shield = 'M50 6L88 20V48C88 72 70 87 50 95C30 87 12 72 12 48V20Z';
const drop = 'M50 6C50 6 84 46 84 64C84 82 69 95 50 95C31 95 16 82 16 64C16 46 50 6 50 6Z';
const sparkle = 'M50 4L59 38L94 50L59 62L50 96L41 62L6 50L41 38Z';
const bolt = 'M56 4L20 56H45L38 96L80 40H54Z';
const moonCrescent = `${circle(50, 50, 40)} ${circle(66, 34, 36)}`;
const ring = `${circle(50, 50, 42)} ${circle(50, 50, 30)}`;
const frame = `${polygon([[6, 6], [94, 6], [94, 94], [6, 94]])} ${polygon([[18, 18], [18, 82], [82, 82], [82, 18]])}`;
const check = 'M18 54L38 74L84 26L74 16L38 52L28 42Z';
const plus = 'M42 8H58V42H92V58H58V92H42V58H8V42H42Z';
const cross = 'M24 8L50 34L76 8L92 24L66 50L92 76L76 92L50 66L24 92L8 76L34 50L8 24Z';
const arrow = 'M6 42H58V22L94 50L58 78V58H6Z';
const chevron = 'M30 6L82 50L30 94L14 80L50 50L14 20Z';
const speech = `${rounded(6, 14, 88, 58, 14)}M30 70L22 94L48 70Z`;
const cloud = `${circle(34, 54, 20)} ${circle(54, 42, 24)} ${circle(74, 54, 18)} ${rounded(20, 54, 62, 28, 14)}`;
const flower = Array.from({ length: 8 }, (_, index) => ellipse(50, 30, 10, 24, (index / 8) * Math.PI * 2)).join(' ') + ' ' + circle(50, 50, 10);
const sun = circle(50, 50, 22) + ' ' + Array.from({ length: 12 }, (_, index) => {
  const angle = (index / 12) * Math.PI * 2;
  const x1 = 50 + Math.cos(angle) * 30;
  const y1 = 50 + Math.sin(angle) * 30;
  const x2 = 50 + Math.cos(angle - 0.16) * 44;
  const y2 = 50 + Math.sin(angle - 0.16) * 44;
  const x3 = 50 + Math.cos(angle + 0.16) * 44;
  const y3 = 50 + Math.sin(angle + 0.16) * 44;
  return polygon([[x1, y1], [x2, y2], [x3, y3]]);
}).join(' ');
const wave = 'M4 62C22 40 38 40 50 56C64 74 80 74 96 52V96H4Z';
const zigzag = 'M4 70L22 30L40 70L58 30L76 70L94 30V52L76 92L58 52L40 92L22 52L4 92Z';
const blob = 'M50 6C76 6 96 26 94 50C92 76 70 94 46 92C22 90 4 74 6 50C8 24 26 6 50 6Z';
const arch = 'M50 6C74 6 94 26 94 50V94H72V50C72 38 62 28 50 28C38 28 28 38 28 50V94H6V50C6 26 26 6 50 6Z';
const badge = `${circle(50, 50, 38)} ${polygon([[50, 4], [57, 16], [71, 12], [71, 27], [85, 31], [77, 44], [88, 53], [76, 62], [80, 77], [64, 79], [58, 92], [46, 84], [33, 92], [28, 78], [13, 75], [19, 61], [8, 50], [20, 40], [16, 25], [31, 26], [38, 12]])}`;
const burst = star(50, 50, 46, 33, 16);
const diamond = polygon([[50, 4], [94, 50], [50, 96], [6, 50]]);
const triangle = polygon([[50, 6], [94, 92], [6, 92]]);
const hexagon = polygon([[26, 8], [74, 8], [96, 50], [74, 92], [26, 92], [4, 50]]);
const octagon = polygon([[30, 4], [70, 4], [96, 30], [96, 70], [70, 96], [30, 96], [4, 70], [4, 30]]);
const pentagon = polygon(Array.from({ length: 5 }, (_, index) => {
  const angle = -Math.PI / 2 + (index / 5) * Math.PI * 2;
  return [50 + Math.cos(angle) * 46, 50 + Math.sin(angle) * 46] as [number, number];
}));
const line = polygon([[6, 46], [94, 46], [94, 54], [6, 54]]);
const rectangle = polygon([[6, 24], [94, 24], [94, 76], [6, 76]]);
const flatEllipse = ellipse(50, 50, 44, 30);
const arrowLeft = 'M94 42H42V22L6 50L42 78V58H94Z';
const arrowUp = 'M42 94V42H22L50 6L78 42H58V94Z';
const arrowDown = 'M42 6V58H22L50 94L78 58H58V6Z';
const tag = `${polygon([[6, 20], [58, 20], [94, 50], [58, 80], [6, 80]])} ${circle(24, 50, 7)}`;
const pin = 'M50 4C30 4 14 20 14 40C14 66 50 96 50 96C50 96 86 66 86 40C86 20 70 4 50 4Z';
const mountain = 'M4 88L30 38L46 60L62 26L96 88Z';
const tree = 'M50 4L76 34H60L84 62H16L40 34H24Z M44 62H56V94H44Z';
const waves = 'M4 54C16 38 28 38 40 54C52 70 64 70 76 54C84 43 92 41 96 44V64C90 61 84 64 78 72C66 88 54 88 42 72C32 58 24 58 16 70L4 82Z';
const fullMoon = circle(50, 50, 42);
const ribbon = 'M22 6H78V62L50 46L22 62Z M22 62L10 92L36 82Z M78 62L90 92L64 82Z';
const starburst8 = star(50, 50, 48, 32, 8);
const circleFrame = `${circle(50, 50, 44)} ${circle(50, 50, 34)}`;
const ticket = `${rounded(6, 26, 88, 48, 10)} ${circle(6, 50, 9)} ${circle(94, 50, 9)}`;
const corners = 'M6 6H40V14H14V40H6Z M60 6H94V40H86V14H60Z M6 60H14V86H40V94H6Z M86 60H94V94H60V86H86Z';
const stamp = `${rounded(8, 14, 84, 72, 8)} ${circle(50, 50, 18)}`;

export const VECTOR_ELEMENTS: VectorElement[] = [
  { id: 'circle', name: 'Circle', category: 'Basic', d: circle(50, 50, 44) },
  { id: 'square', name: 'Square', category: 'Basic', d: polygon([[8, 8], [92, 8], [92, 92], [8, 92]]) },
  { id: 'rounded', name: 'Rounded square', category: 'Basic', d: rounded(8, 8, 84, 84, 18) },
  { id: 'triangle', name: 'Triangle', category: 'Basic', d: triangle },
  { id: 'diamond', name: 'Diamond', category: 'Basic', d: diamond },
  { id: 'hexagon', name: 'Hexagon', category: 'Basic', d: hexagon },
  { id: 'octagon', name: 'Octagon', category: 'Basic', d: octagon },
  { id: 'pentagon', name: 'Pentagon', category: 'Basic', d: pentagon },
  { id: 'line', name: 'Line', category: 'Basic', d: line },
  { id: 'rectangle', name: 'Rectangle', category: 'Basic', d: rectangle },
  { id: 'ellipse', name: 'Ellipse', category: 'Basic', d: flatEllipse },
  { id: 'star', name: 'Star', category: 'Symbols', d: star(50, 50, 46, 20, 5) },
  { id: 'star-6', name: 'Star 6', category: 'Symbols', d: star(50, 50, 46, 24, 6) },
  { id: 'sparkle', name: 'Sparkle', category: 'Symbols', d: sparkle },
  { id: 'heart', name: 'Heart', category: 'Symbols', d: heart },
  { id: 'plus', name: 'Plus', category: 'Symbols', d: plus },
  { id: 'cross', name: 'Cross', category: 'Symbols', d: cross },
  { id: 'check', name: 'Check', category: 'Symbols', d: check },
  { id: 'pin', name: 'Map pin', category: 'Symbols', d: pin, fillRule: 'evenodd' },
  { id: 'chevron', name: 'Chevron', category: 'Symbols', d: chevron },
  { id: 'speech', name: 'Speech bubble', category: 'Symbols', d: speech },
  { id: 'bolt', name: 'Lightning', category: 'Symbols', d: bolt },
  { id: 'drop', name: 'Drop', category: 'Symbols', d: drop },
  { id: 'tag', name: 'Tag', category: 'Symbols', d: tag, fillRule: 'evenodd' },
  { id: 'arrow', name: 'Arrow right', category: 'Arrows', d: arrow },
  { id: 'arrow-left', name: 'Arrow left', category: 'Arrows', d: arrowLeft },
  { id: 'arrow-up', name: 'Arrow up', category: 'Arrows', d: arrowUp },
  { id: 'arrow-down', name: 'Arrow down', category: 'Arrows', d: arrowDown },
  { id: 'leaf', name: 'Leaf', category: 'Nature', d: leaf },
  { id: 'flower', name: 'Flower', category: 'Nature', d: flower },
  { id: 'sun', name: 'Sun', category: 'Nature', d: sun },
  { id: 'moon', name: 'Crescent', category: 'Nature', d: moonCrescent, fillRule: 'evenodd' },
  { id: 'cloud', name: 'Cloud', category: 'Nature', d: cloud },
  { id: 'wave', name: 'Wave', category: 'Nature', d: wave },
  { id: 'blob', name: 'Organic blob', category: 'Nature', d: blob },
  { id: 'zigzag', name: 'Zigzag', category: 'Nature', d: zigzag },
  { id: 'mountain', name: 'Mountain', category: 'Nature', d: mountain },
  { id: 'tree', name: 'Tree', category: 'Nature', d: tree },
  { id: 'waves', name: 'Waves', category: 'Nature', d: waves },
  { id: 'moon-full', name: 'Full moon', category: 'Nature', d: fullMoon },
  { id: 'badge', name: 'Ribbon badge', category: 'Badges', d: badge, fillRule: 'evenodd' },
  { id: 'burst', name: 'Burst', category: 'Badges', d: burst },
  { id: 'shield', name: 'Shield', category: 'Badges', d: shield },
  { id: 'seal', name: 'Seal', category: 'Badges', d: star(50, 50, 44, 36, 24) },
  { id: 'starburst', name: 'Starburst', category: 'Badges', d: starburst8 },
  { id: 'ribbon', name: 'Ribbon', category: 'Badges', d: ribbon },
  { id: 'name-badge', name: 'Name badge', category: 'Badges', d: rounded(14, 24, 72, 52, 8) },
  { id: 'ring', name: 'Ring', category: 'Frames', d: ring, fillRule: 'evenodd' },
  { id: 'frame', name: 'Frame', category: 'Frames', d: frame, fillRule: 'evenodd' },
  { id: 'arch', name: 'Arch', category: 'Frames', d: arch },
  { id: 'pill', name: 'Pill', category: 'Frames', d: rounded(6, 28, 88, 44, 22) },
  { id: 'circle-frame', name: 'Circle frame', category: 'Frames', d: circleFrame, fillRule: 'evenodd' },
  { id: 'ticket', name: 'Ticket', category: 'Frames', d: ticket, fillRule: 'evenodd' },
  { id: 'corners', name: 'Corners', category: 'Frames', d: corners },
  { id: 'stamp', name: 'Stamp', category: 'Frames', d: stamp, fillRule: 'evenodd' },
];

export const ELEMENT_CATEGORIES: ElementCategory[] = ['Basic', 'Symbols', 'Arrows', 'Nature', 'Badges', 'Frames'];

/* --------------------------------------------------- generated catalogue */

/**
 * Hash → 0..1. A generated variant has to look the same on every machine and on
 * every scroll, so the index alone decides the shape.
 */
function rand(index: number, salt: number): number {
  let x = (Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt + 7, 0x85ebca6b)) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 0x100000000;
}

/** A closed polygon whose radius is stated per point, so spikes are local. */
function radial(radii: number[], cx = 50, cy = 50, rotate = -Math.PI / 2): string {
  const count = radii.length;
  return polygon(
    radii.map((radius, index) => {
      const angle = rotate + (index / count) * Math.PI * 2;
      return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
    }),
  );
}

/** A circle whose radius follows a smooth function of the angle. */
function wavyCircle(lobes: number, base: number, amplitude: number, phase = 0, steps = Math.max(72, lobes * 8)): string {
  const radii: number[] = [];
  for (let index = 0; index < steps; index++) {
    const angle = (index / steps) * Math.PI * 2;
    radii.push(base + amplitude * Math.cos(lobes * angle + phase));
  }
  return radial(radii);
}

/** Closed Catmull-Rom curve through the points, emitted as cubic segments. */
function smoothLoop(points: [number, number][]): string {
  const count = points.length;
  let d = `M${n(points[0][0])} ${n(points[0][1])}`;
  for (let index = 0; index < count; index++) {
    const p0 = points[(index - 1 + count) % count];
    const p1 = points[index];
    const p2 = points[(index + 1) % count];
    const p3 = points[(index + 2) % count];
    d += `C${n(p1[0] + (p2[0] - p0[0]) / 6)} ${n(p1[1] + (p2[1] - p0[1]) / 6)} ${n(p2[0] - (p3[0] - p1[0]) / 6)} ${n(
      p2[1] - (p3[1] - p1[1]) / 6,
    )} ${n(p2[0])} ${n(p2[1])}`;
  }
  return `${d}Z`;
}

/** The band between two radii of a circle, used by arcs, rings and brackets. */
function annulus(cx: number, cy: number, inner: number, outer: number, from: number, to: number, steps = 48): string {
  const forward: [number, number][] = [];
  const back: [number, number][] = [];
  for (let index = 0; index <= steps; index++) {
    const angle = from + ((to - from) * index) / steps;
    forward.push([cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer]);
    back.unshift([cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner]);
  }
  return polygon([...forward, ...back]);
}

/** A triangle-ish ray, used by suns, bursts and arrow heads. */
function ray(angle: number, inner: number, outer: number, spread: number, cx = 50, cy = 50): string {
  return polygon([
    [cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner],
    [cx + Math.cos(angle - spread) * outer, cy + Math.sin(angle - spread) * outer],
    [cx + Math.cos(angle + spread) * outer, cy + Math.sin(angle + spread) * outer],
  ]);
}

/** A block arrow: shaft weight, head size and length are all parameters. */
function blockArrow(shaft: number, head: number, length: number): string {
  const cy = 50;
  const tip = 6 + length;
  const neck = tip - length * 0.3;
  return polygon([
    [6, cy - shaft],
    [neck, cy - shaft],
    [neck, cy - head],
    [tip, cy],
    [neck, cy + head],
    [neck, cy + shaft],
    [6, cy + shaft],
  ]);
}

/**
 * One library entry produced from an index instead of a stored file.
 *
 * A hand-drawn list stops at the number of shapes a person drew. A family is a
 * function, so `Star 14-point` and `Gear 37-tooth` exist the moment they are
 * asked for, and the panel only builds the tiles that are on screen.
 */
export interface ElementFamily {
  id: string;
  label: string;
  category: ElementCategory;
  /** How many variants this family can address. */
  count: number;
  /**
   * Turns the number a person types (“gear 24”) into the variant index. Only
   * families whose name carries one meaningful number can answer it.
   */
  indexFor?: (value: number) => number | null;
  build: (index: number) => { suffix: string; d: string; fillRule?: 'nonzero' | 'evenodd' };
}

/** A repeating grid of dots, squares or hexes inside the 0..100 tile. */
function lattice(cells: number, kind: number): { suffix: string; d: string } {
  const step = 84 / cells;
  const parts: string[] = [];
  for (let row = 0; row < cells; row++) {
    for (let column = 0; column < cells; column++) {
      const cx = 8 + step * (column + 0.5);
      const cy = 8 + step * (row + 0.5);
      if (kind === 0) parts.push(circle(cx, cy, step * 0.26));
      else if (kind === 1) parts.push(polygon([[cx - step * 0.3, cy - step * 0.3], [cx + step * 0.3, cy - step * 0.3], [cx + step * 0.3, cy + step * 0.3], [cx - step * 0.3, cy + step * 0.3]]));
      else parts.push(radial(Array.from({ length: 6 }, () => step * 0.32), cx, cy, 0));
    }
  }
  return { suffix: `${cells}×${cells}`, d: parts.join(' ') };
}

const FAMILY_DEFS: ElementFamily[] = [
  {
    id: 'polygon',
    label: 'Polygon',
    category: 'Basic',
    count: 94,
    // One axis of variation, and the number in the name is the side count, so
    // typing “polygon 9” lands on the nine-sided shape.
    indexFor: (value) => (value >= 3 && value <= 96 ? value - 3 : null),
    build: (index) => {
      const sides = 3 + index;
      return { suffix: `${sides} sides`, d: radial(Array.from({ length: sides }, () => 46)) };
    },
  },
  {
    id: 'rounded-rect',
    label: 'Rounded rectangle',
    category: 'Basic',
    count: 96,
    build: (index) => {
      const width = 44 + Math.floor(index / 8) * 6;
      const height = 26 + (index % 8) * 8;
      const radius = (index % 4) * 6;
      return { suffix: `${index + 1}`, d: rounded(50 - width / 2, 50 - height / 2, width, height, radius) };
    },
  },
  {
    id: 'oval',
    label: 'Oval',
    category: 'Basic',
    count: 40,
    indexFor: (value) => (value >= 6 && value <= 45 ? value - 6 : null),
    build: (index) => {
      const ry = 6 + index;
      return { suffix: `${ry} tall`, d: ellipse(50, 50, 46, ry) };
    },
  },
  {
    id: 'squircle',
    label: 'Squircle',
    category: 'Basic',
    count: 32,
    build: (index) => {
      const power = 2.4 + index * 0.24;
      const points: [number, number][] = [];
      for (let step = 0; step < 64; step++) {
        const angle = (step / 64) * Math.PI * 2;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        points.push([
          50 + 46 * Math.sign(cos) * Math.abs(cos) ** (2 / power),
          50 + 46 * Math.sign(sin) * Math.abs(sin) ** (2 / power),
        ]);
      }
      return { suffix: `${index + 1}`, d: polygon(points) };
    },
  },
  {
    id: 'bar',
    label: 'Bar',
    category: 'Basic',
    count: 36,
    build: (index) => {
      const thickness = 2 + Math.floor(index / 6) * 2;
      const length = 18 + (index % 6) * 6;
      return { suffix: `${index + 1}`, d: rounded(50 - length, 50 - thickness / 2, length * 2, thickness, thickness / 2) };
    },
  },
  {
    id: 'triangle',
    label: 'Triangle',
    category: 'Basic',
    count: 40,
    build: (index) => {
      const skew = -20 + Math.floor(index / 5) * 10;
      const base = 26 + (index % 5) * 7;
      return { suffix: `${index + 1}`, d: polygon([[50 + skew, 8], [50 + base, 92], [50 - base, 92]]) };
    },
  },
  {
    id: 'star',
    label: 'Star',
    category: 'Symbols',
    count: 38,
    indexFor: (value) => (value >= 3 && value <= 40 ? value - 3 : null),
    build: (index) => {
      const points = 3 + index;
      return { suffix: `${points}-point`, d: star(50, 50, 46, Math.max(10, 46 - 22 - points), points) };
    },
  },
  {
    id: 'cross',
    label: 'Cross',
    category: 'Symbols',
    count: 20,
    indexFor: (value) => (value >= 8 && value <= 46 ? (value - 8) / 2 : null),
    build: (index) => {
      const arm = 4 + index;
      const reach = 44;
      return {
        suffix: `${arm * 2} wide`,
        d: polygon([
          [50 - arm, 50 - reach],
          [50 + arm, 50 - reach],
          [50 + arm, 50 - arm],
          [50 + reach, 50 - arm],
          [50 + reach, 50 + arm],
          [50 + arm, 50 + arm],
          [50 + arm, 50 + reach],
          [50 - arm, 50 + reach],
          [50 - arm, 50 + arm],
          [50 - reach, 50 + arm],
          [50 - reach, 50 - arm],
          [50 - arm, 50 - arm],
        ]),
      };
    },
  },
  {
    id: 'heart',
    label: 'Heart',
    category: 'Symbols',
    count: 24,
    build: (index) => {
      const lobe = 11 + Math.floor(index / 4) * 2;
      const drop = 26 + (index % 4) * 6;
      return {
        suffix: `${index + 1}`,
        d: `${circle(50 - lobe * 0.9, 50 - drop * 0.42, lobe)} ${circle(50 + lobe * 0.9, 50 - drop * 0.42, lobe)} ${polygon([
          [50 - lobe * 1.72, 50 - drop * 0.1],
          [50 + lobe * 1.72, 50 - drop * 0.1],
          [50, 50 + drop],
        ])}`,
      };
    },
  },
  {
    id: 'drop',
    label: 'Drop',
    category: 'Symbols',
    count: 20,
    build: (index) => {
      const bulb = 14 + (index % 5) * 3;
      const taper = 28 + Math.floor(index / 5) * 6;
      return {
        suffix: `${index + 1}`,
        d: `${circle(50, 50 + taper * 0.3, bulb)} ${polygon([[50, 50 - taper], [50 - bulb * 0.7, 50 + taper * 0.24], [50 + bulb * 0.7, 50 + taper * 0.24]])}`,
      };
    },
  },
  {
    id: 'crescent',
    label: 'Crescent',
    category: 'Symbols',
    count: 40,
    build: (index) => {
      const angle = (Math.floor(index / 4) * Math.PI) / 5;
      const push = 12 + (index % 4) * 4;
      return {
        suffix: `${index + 1}`,
        fillRule: 'evenodd',
        d: `${circle(50, 50, 36)} ${circle(50 + Math.cos(angle) * push, 50 + Math.sin(angle) * push, 46 - push)}`,
      };
    },
  },
  {
    id: 'gem',
    label: 'Gem',
    category: 'Symbols',
    count: 28,
    build: (index) => {
      const table = 12 + (index % 7) * 3;
      const girdle = 28 + Math.floor(index / 7) * 5;
      const depth = 24 + (index % 4) * 5;
      return {
        suffix: `${index + 1}`,
        d: polygon([
          [50 - table, 50 - girdle * 0.5],
          [50 + table, 50 - girdle * 0.5],
          [50 + girdle, 50 + girdle * 0.1],
          [50, 50 + depth],
          [50 - girdle, 50 + girdle * 0.1],
        ]),
      };
    },
  },
  {
    id: 'spiral',
    label: 'Spiral',
    category: 'Symbols',
    count: 32,
    build: (index) => {
      const turns = 1.5 + Math.floor(index / 4) * 0.75;
      const weight = 3 + (index % 4) * 2;
      const steps = Math.round(turns * 34);
      const outer: [number, number][] = [];
      const inner: [number, number][] = [];
      for (let step = 0; step <= steps; step++) {
        const t = step / steps;
        const angle = t * turns * Math.PI * 2;
        const radius = 4 + t * 42;
        outer.push([50 + Math.cos(angle) * radius, 50 + Math.sin(angle) * radius]);
        inner.unshift([50 + Math.cos(angle) * Math.max(1.5, radius - weight), 50 + Math.sin(angle) * Math.max(1.5, radius - weight)]);
      }
      return { suffix: `${index + 1}`, d: polygon([...outer, ...inner]) };
    },
  },
  {
    id: 'zigzag',
    label: 'Zigzag',
    category: 'Symbols',
    count: 32,
    indexFor: (value) => (value >= 3 && value <= 34 ? value - 3 : null),
    build: (index) => {
      const teeth = 3 + index;
      const weight = 6 + (index % 4) * 3;
      const points: [number, number][] = [];
      for (let step = 0; step <= teeth; step++) {
        points.push([4 + (step / teeth) * 92, step % 2 ? 76 : 26]);
      }
      const back: [number, number][] = [];
      for (let step = points.length - 1; step >= 0; step--) back.push([points[step][0], points[step][1] + weight]);
      return { suffix: `${teeth} teeth`, d: `${points.map((point, step) => `${step ? 'L' : 'M'}${n(point[0])} ${n(point[1])}`).join('')}${back
        .map((point) => `L${n(point[0])} ${n(point[1])}`)
        .join('')}Z` };
    },
  },
  {
    id: 'wave',
    label: 'Wave band',
    category: 'Symbols',
    count: 30,
    build: (index) => {
      const cycles = 1 + Math.floor(index / 5);
      const amplitude = 6 + (index % 5) * 4;
      const points: [number, number][] = [];
      const back: [number, number][] = [];
      for (let step = 0; step <= 60; step++) {
        const x = (step / 60) * 100;
        const y = 44 + Math.sin((step / 60) * cycles * Math.PI * 2) * amplitude;
        points.push([x, y]);
        back.unshift([x, y + 12]);
      }
      return { suffix: `${index + 1}`, d: smoothLoop([...points, ...back]) };
    },
  },
  {
    id: 'flower',
    label: 'Flower',
    category: 'Nature',
    count: 21,
    indexFor: (value) => (value >= 4 && value <= 24 ? value - 4 : null),
    build: (index) => {
      const petals = 4 + index;
      const width = 7 + (index % 4) * 2;
      const length = 22;
      const parts: string[] = [];
      for (let petal = 0; petal < petals; petal++) {
        const angle = (petal / petals) * Math.PI * 2;
        parts.push(ellipse(50 + Math.cos(angle) * length, 50 + Math.sin(angle) * length, width, length, angle + Math.PI / 2));
      }
      parts.push(circle(50, 50, Math.max(5, width * 0.7)));
      return { suffix: `${petals} petals`, d: parts.join(' ') };
    },
  },
  {
    id: 'rays',
    label: 'Ray burst',
    category: 'Nature',
    count: 57,
    indexFor: (value) => (value >= 4 && value <= 60 ? value - 4 : null),
    build: (index) => {
      const rays = 4 + index;
      const parts: string[] = [];
      for (let step = 0; step < rays; step++) {
        parts.push(ray((step / rays) * Math.PI * 2, 24, 47, 0.16 + 6 / rays));
      }
      parts.push(circle(50, 50, 18));
      return { suffix: `${rays} rays`, d: parts.join(' ') };
    },
  },
  {
    id: 'rosette',
    label: 'Rosette',
    category: 'Nature',
    count: 24,
    indexFor: (value) => (value >= 5 && value <= 28 ? value - 5 : null),
    build: (index) => {
      const lobes = 5 + index;
      const offset = 10 + (index % 4) * 4;
      const parts: string[] = [];
      for (let lobe = 0; lobe < lobes; lobe++) {
        const angle = (lobe / lobes) * Math.PI * 2;
        parts.push(circle(50 + Math.cos(angle) * offset, 50 + Math.sin(angle) * offset, offset));
      }
      return { suffix: `${lobes} lobes`, d: parts.join(' ') };
    },
  },
  {
    id: 'leaf',
    label: 'Leaf shape',
    category: 'Nature',
    count: 64,
    build: (index) => {
      const length = 20 + Math.floor(index / 8) * 3;
      const width = 9 + (index % 8) * 3;
      const points: [number, number][] = [];
      for (let step = 0; step <= 16; step++) {
        const t = step / 16;
        points.push([50 - length + t * length * 2, 50 - Math.sin(t * Math.PI) * width]);
      }
      for (let step = 16; step >= 0; step--) {
        const t = step / 16;
        points.push([50 - length + t * length * 2, 50 + Math.sin(t * Math.PI) * width]);
      }
      return { suffix: `${index + 1}`, d: smoothLoop(points) };
    },
  },
  {
    id: 'blob',
    label: 'Blob',
    category: 'Nature',
    count: 65536,
    build: (index) => {
      const nodes = 6 + Math.floor(rand(index, 1) * 9);
      const points: [number, number][] = [];
      for (let node = 0; node < nodes; node++) {
        const angle = (node / nodes) * Math.PI * 2;
        const radius = 26 + rand(index, node + 2) * 20;
        points.push([50 + Math.cos(angle) * radius, 50 + Math.sin(angle) * radius]);
      }
      return { suffix: `${index + 1}`, d: smoothLoop(points) };
    },
  },
  {
    id: 'splat',
    label: 'Splat',
    category: 'Nature',
    count: 16384,
    build: (index) => {
      const spikes = 8 + Math.floor(rand(index, 3) * 16);
      const points: [number, number][] = [];
      for (let spike = 0; spike < spikes * 2; spike++) {
        const angle = (spike / (spikes * 2)) * Math.PI * 2;
        const radius = spike % 2 ? 14 + rand(index, spike + 4) * 12 : 30 + rand(index, spike + 40) * 15;
        points.push([50 + Math.cos(angle) * radius, 50 + Math.sin(angle) * radius]);
      }
      return { suffix: `${index + 1}`, d: smoothLoop(points) };
    },
  },
  {
    id: 'arrow-block',
    label: 'Block arrow',
    category: 'Arrows',
    count: 32,
    build: (index) => {
      const shaft = 6 + Math.floor(index / 8) * 4;
      const length = 42 + (index % 8) * 6;
      return { suffix: `${index + 1}`, d: blockArrow(shaft, shaft * 2.2, length) };
    },
  },
  {
    id: 'chevron-stack',
    label: 'Chevron stack',
    category: 'Arrows',
    count: 40,
    build: (index) => {
      const count = 2 + Math.floor(index / 8);
      const weight = 6 + (index % 8) * 2;
      const parts: string[] = [];
      for (let step = 0; step < count; step++) {
        const shift = step * (44 / count);
        parts.push(
          polygon([
            [10 + shift, 18],
            [32 + shift, 50],
            [10 + shift, 82],
            [10 + shift, 82 - weight],
            [32 + shift - weight, 50],
            [10 + shift, 18 + weight],
          ]),
        );
      }
      return { suffix: `${index + 1}`, d: parts.join(' ') };
    },
  },
  {
    id: 'radial-arrows',
    label: 'Radial arrows',
    category: 'Arrows',
    count: 10,
    indexFor: (value) => (value >= 3 && value <= 12 ? value - 3 : null),
    build: (index) => {
      const arms = 3 + index;
      const parts: string[] = [];
      for (let arm = 0; arm < arms; arm++) parts.push(ray((arm / arms) * Math.PI * 2 - Math.PI / 2, 8, 44, 0.2));
      return { suffix: `${arms} arms`, d: parts.join(' ') };
    },
  },
  {
    id: 'arc',
    label: 'Arc',
    category: 'Arrows',
    count: 12,
    indexFor: (value) => (value >= 60 && value <= 300 && (value - 60) % 20 === 0 ? (value - 60) / 20 : null),
    build: (index) => {
      const sweep = ((60 + index * 20) * Math.PI) / 180;
      const weight = 6 + (index % 4) * 4;
      const from = -Math.PI / 2 - sweep / 2;
      return { suffix: `${60 + index * 20}°`, d: annulus(50, 50, 46 - weight, 46, from, from + sweep) };
    },
  },
  {
    id: 'scallop',
    label: 'Scallop',
    category: 'Badges',
    count: 57,
    indexFor: (value) => (value >= 8 && value <= 64 ? value - 8 : null),
    build: (index) => {
      const lobes = 8 + index;
      return { suffix: `${lobes} lobes`, d: wavyCircle(lobes, 34, 10) };
    },
  },
  {
    id: 'seal-ticks',
    label: 'Seal ticks',
    category: 'Badges',
    count: 55,
    indexFor: (value) => (value >= 12 && value <= 66 ? value - 12 : null),
    build: (index) => {
      const ticks = 12 + index;
      const parts = [circle(50, 50, 30)];
      for (let tick = 0; tick < ticks; tick++) parts.push(ray((tick / ticks) * Math.PI * 2, 32, 45, 3.2 / ticks));
      return { suffix: `${ticks} ticks`, d: parts.join(' ') };
    },
  },
  {
    id: 'gear',
    label: 'Gear',
    category: 'Badges',
    count: 43,
    indexFor: (value) => (value >= 6 && value <= 48 ? value - 6 : null),
    build: (index) => {
      const teeth = 6 + index;
      const radii: number[] = [];
      for (let tooth = 0; tooth < teeth; tooth++) radii.push(30, 30, 45, 45);
      return { suffix: `${teeth} teeth`, fillRule: 'evenodd', d: `${radial(radii)} ${circle(50, 50, 12)}` };
    },
  },
  {
    id: 'shield',
    label: 'Shield',
    category: 'Badges',
    count: 30,
    build: (index) => {
      const shoulder = 22 + Math.floor(index / 5) * 4;
      const point = 30 + (index % 5) * 6;
      return {
        suffix: `${index + 1}`,
        d: `M50 8L${n(50 + shoulder)} ${n(20)}L${n(50 + shoulder)} ${n(44)}C${n(50 + shoulder)} ${n(64)} ${n(50 + shoulder * 0.45)} ${n(
          48 + point * 0.6,
        )} 50 ${n(50 + point)}C${n(50 - shoulder * 0.45)} ${n(48 + point * 0.6)} ${n(50 - shoulder)} ${n(64)} ${n(50 - shoulder)} ${n(44)}L${n(50 - shoulder)} ${n(20)}Z`,
      };
    },
  },
  {
    id: 'banner',
    label: 'Banner',
    category: 'Badges',
    count: 24,
    build: (index) => {
      const notch = 8 + (index % 6) * 4;
      const height = 24 + Math.floor(index / 6) * 6;
      return {
        suffix: `${index + 1}`,
        d: polygon([[6, 50 - height], [94, 50 - height], [94 - notch, 50], [94, 50 + height], [6, 50 + height], [6 + notch, 50]]),
      };
    },
  },
  {
    id: 'ring-band',
    label: 'Ring band',
    category: 'Frames',
    count: 30,
    build: (index) => {
      const outer = 46 - Math.floor(index / 5) * 3;
      const weight = 2 + (index % 5) * 3;
      return {
        suffix: `${index + 1}`,
        fillRule: 'evenodd',
        d: `${circle(50, 50, outer)} ${circle(50, 50, Math.max(4, outer - weight))}`,
      };
    },
  },
  {
    id: 'dot-ring',
    label: 'Dot ring',
    category: 'Frames',
    count: 60,
    indexFor: (value) => (value >= 4 && value <= 63 ? value - 4 : null),
    build: (index) => {
      const dots = 4 + index;
      const radius = Math.min(8, ((Math.PI * 38) / dots) * 0.72);
      const parts: string[] = [];
      for (let dot = 0; dot < dots; dot++) {
        const angle = (dot / dots) * Math.PI * 2;
        parts.push(circle(50 + Math.cos(angle) * 38, 50 + Math.sin(angle) * 38, radius));
      }
      return { suffix: `${dots} dots`, d: parts.join(' ') };
    },
  },
  {
    id: 'stamp-edge',
    label: 'Stamp edge',
    category: 'Frames',
    count: 56,
    indexFor: (value) => (value >= 8 && value <= 63 ? value - 8 : null),
    build: (index) => {
      const teeth = 8 + index;
      const parts = [circle(50, 50, 40)];
      for (let tooth = 0; tooth < teeth; tooth++) {
        const angle = (tooth / teeth) * Math.PI * 2;
        parts.push(circle(50 + Math.cos(angle) * 40, 50 + Math.sin(angle) * 40, 4));
      }
      return { suffix: `${teeth} perforations`, fillRule: 'evenodd', d: parts.join(' ') };
    },
  },
  {
    id: 'frame-box',
    label: 'Frame box',
    category: 'Frames',
    count: 40,
    build: (index) => {
      const inset = 3 + (index % 8) * 3;
      const radius = Math.floor(index / 8) * 8;
      return {
        suffix: `${index + 1}`,
        fillRule: 'evenodd',
        d: `${rounded(4, 4, 92, 92, radius)} ${rounded(4 + inset, 4 + inset, 92 - inset * 2, 92 - inset * 2, Math.max(0, radius - inset))}`,
      };
    },
  },
  {
    id: 'brackets',
    label: 'Corner brackets',
    category: 'Frames',
    count: 24,
    build: (index) => {
      const arm = 16 + Math.floor(index / 4) * 5;
      const weight = 4 + (index % 4) * 3;
      const inset = 6;
      return {
        suffix: `${index + 1}`,
        d: [
          polygon([[inset, inset], [inset + arm, inset], [inset + arm, inset + weight], [inset + weight, inset + weight], [inset + weight, inset + arm], [inset, inset + arm]]),
          polygon([[94 - inset, inset], [94 - inset, inset + arm], [94 - inset - weight, inset + arm], [94 - inset - weight, inset + weight], [94 - inset - arm, inset + weight], [94 - inset - arm, inset]]),
          polygon([[inset, 94 - inset], [inset + weight, 94 - inset], [inset + weight, 94 - inset - arm], [inset + arm, 94 - inset - arm], [inset + arm, 94 - inset - weight], [inset, 94 - inset - weight]]),
          polygon([[94 - inset, 94 - inset], [94 - inset - arm, 94 - inset], [94 - inset - arm, 94 - inset - weight], [94 - inset - weight, 94 - inset - weight], [94 - inset - weight, 94 - inset - arm], [94 - inset, 94 - inset - arm]]),
        ].join(' '),
      };
    },
  },
  {
    id: 'dot-grid',
    label: 'Dot grid',
    category: 'Frames',
    count: 11,
    indexFor: (value) => (value >= 3 && value <= 13 ? value - 3 : null),
    build: (index) => lattice(index + 3, 0),
  },
  {
    id: 'square-grid',
    label: 'Square grid',
    category: 'Frames',
    count: 11,
    indexFor: (value) => (value >= 3 && value <= 13 ? value - 3 : null),
    build: (index) => lattice(index + 3, 1),
  },
  {
    id: 'hex-grid',
    label: 'Hex grid',
    category: 'Frames',
    count: 11,
    indexFor: (value) => (value >= 3 && value <= 13 ? value - 3 : null),
    build: (index) => lattice(index + 3, 2),
  },
];

export const ELEMENT_FAMILIES: readonly ElementFamily[] = FAMILY_DEFS;

const generatedCache = new Map<string, Map<number, VectorElement>>();

/** Builds (and remembers) one generated variant. */
export function familyElement(family: ElementFamily, index: number): VectorElement {
  const byIndex = generatedCache.get(family.id) ?? new Map<number, VectorElement>();
  generatedCache.set(family.id, byIndex);
  const cached = byIndex.get(index);
  if (cached) return cached;
  const built = family.build(index);
  const element: VectorElement = {
    id: `${family.id}-${index}`,
    name: `${family.label} ${built.suffix}`,
    category: family.category,
    d: built.d,
    ...(built.fillRule ? { fillRule: built.fillRule } : {}),
  };
  byIndex.set(index, element);
  return element;
}

interface ElementSource {
  family?: ElementFamily;
  /** Set when a query pinned one variant, so the page starts there. */
  offset?: number;
  curated: VectorElement[];
  length: number;
}

/** Trailing digits in a query choose the variant: “star 14” is one shape. */
function variantIndex(query: string, family: ElementFamily): number | null {
  const match = /(\d+)\s*$/.exec(query);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isInteger(value) || value < 1) return null;
  const mapped = family.indexFor ? family.indexFor(value) : value - 1;
  if (mapped === null || mapped === undefined) return null;
  const index = Math.round(mapped);
  if (index < 0 || index >= family.count) return null;
  // Answer only when that number is genuinely the one in the variant's name, so
  // a family whose label carries no such number cannot be guessed into.
  return family.build(index).suffix.includes(String(value)) ? index : null;
}

function sourcesFor(category: ElementCategory | 'All', search: string): ElementSource[] {
  const query = search.trim().toLowerCase();
  const curated = VECTOR_ELEMENTS.filter(
    (entry) => (category === 'All' || entry.category === category) && (!query || entry.name.toLowerCase().includes(query)),
  );
  const sources: ElementSource[] = curated.length ? [{ curated, length: curated.length }] : [];
  for (const family of FAMILY_DEFS) {
    if (category !== 'All' && family.category !== category) continue;
    if (!query || family.label.toLowerCase().includes(query)) {
      sources.push({ family, curated: [], length: family.count });
      continue;
    }
    const stem = query.replace(/[\d\s-]+$/, '').trim();
    if (!stem || !family.label.toLowerCase().startsWith(stem)) continue;
    const single = variantIndex(query, family);
    if (single !== null) sources.push({ family, curated: [], length: 1, offset: single });
  }
  return sources;
}

export interface ElementPageOptions {
  category: ElementCategory | 'All';
  search: string;
  offset: number;
  limit: number;
}

export interface ElementPage {
  items: VectorElement[];
  total: number;
  hasMore: boolean;
}

/** How many shapes a category and query address, without building any. */
export function countElements(options: Pick<ElementPageOptions, 'category' | 'search'>): number {
  return sourcesFor(options.category, options.search).reduce((sum, source) => sum + source.length, 0);
}

/**
 * Reads one window out of the library.
 *
 * The panel asks for the rows near the scroll position, so the cost of a
 * catalogue this size stays the cost of the tiles a person can actually see.
 */
export function pageElements(options: ElementPageOptions): ElementPage {
  const limit = Math.max(1, Math.round(options.limit));
  const offset = Math.max(0, Math.round(options.offset));
  const sources = sourcesFor(options.category, options.search);
  const total = sources.reduce((sum, source) => sum + source.length, 0);
  const items: VectorElement[] = [];
  let skipped = 0;
  for (const source of sources) {
    if (items.length >= limit) break;
    if (skipped + source.length <= offset) {
      skipped += source.length;
      continue;
    }
    const from = Math.max(0, offset - skipped);
    const take = Math.min(source.length - from, limit - items.length);
    for (let step = 0; step < take; step++) {
      items.push(source.family ? familyElement(source.family, (source.offset ?? 0) + from + step) : source.curated[from + step]);
    }
    skipped += source.length;
  }
  return { items, total, hasMore: offset + items.length < total };
}
