/**
 * Ready-made vector elements for the Studio library.
 *
 * Each path is authored on a 0..100 grid. Clicking an element places a fresh,
 * fully editable path on the artboard; nothing is a bitmap and nothing depends
 * on a remote service.
 */
export type ElementCategory = 'Basic' | 'Symbols' | 'Nature' | 'Badges' | 'Frames';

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

export const VECTOR_ELEMENTS: VectorElement[] = [
  { id: 'circle', name: 'Circle', category: 'Basic', d: circle(50, 50, 44) },
  { id: 'square', name: 'Square', category: 'Basic', d: polygon([[8, 8], [92, 8], [92, 92], [8, 92]]) },
  { id: 'rounded', name: 'Rounded square', category: 'Basic', d: rounded(8, 8, 84, 84, 18) },
  { id: 'triangle', name: 'Triangle', category: 'Basic', d: triangle },
  { id: 'diamond', name: 'Diamond', category: 'Basic', d: diamond },
  { id: 'hexagon', name: 'Hexagon', category: 'Basic', d: hexagon },
  { id: 'octagon', name: 'Octagon', category: 'Basic', d: octagon },
  { id: 'star', name: 'Star', category: 'Symbols', d: star(50, 50, 46, 20, 5) },
  { id: 'sparkle', name: 'Sparkle', category: 'Symbols', d: sparkle },
  { id: 'heart', name: 'Heart', category: 'Symbols', d: heart },
  { id: 'plus', name: 'Plus', category: 'Symbols', d: plus },
  { id: 'cross', name: 'Cross', category: 'Symbols', d: cross },
  { id: 'check', name: 'Check', category: 'Symbols', d: check },
  { id: 'arrow', name: 'Arrow', category: 'Symbols', d: arrow },
  { id: 'chevron', name: 'Chevron', category: 'Symbols', d: chevron },
  { id: 'speech', name: 'Speech bubble', category: 'Symbols', d: speech },
  { id: 'bolt', name: 'Lightning', category: 'Symbols', d: bolt },
  { id: 'drop', name: 'Drop', category: 'Symbols', d: drop },
  { id: 'leaf', name: 'Leaf', category: 'Nature', d: leaf },
  { id: 'flower', name: 'Flower', category: 'Nature', d: flower },
  { id: 'sun', name: 'Sun', category: 'Nature', d: sun },
  { id: 'moon', name: 'Crescent', category: 'Nature', d: moonCrescent, fillRule: 'evenodd' },
  { id: 'cloud', name: 'Cloud', category: 'Nature', d: cloud },
  { id: 'wave', name: 'Wave', category: 'Nature', d: wave },
  { id: 'blob', name: 'Organic blob', category: 'Nature', d: blob },
  { id: 'zigzag', name: 'Zigzag', category: 'Nature', d: zigzag },
  { id: 'badge', name: 'Ribbon badge', category: 'Badges', d: badge, fillRule: 'evenodd' },
  { id: 'burst', name: 'Burst', category: 'Badges', d: burst },
  { id: 'shield', name: 'Shield', category: 'Badges', d: shield },
  { id: 'seal', name: 'Seal', category: 'Badges', d: star(50, 50, 44, 36, 24) },
  { id: 'ring', name: 'Ring', category: 'Frames', d: ring, fillRule: 'evenodd' },
  { id: 'frame', name: 'Frame', category: 'Frames', d: frame, fillRule: 'evenodd' },
  { id: 'arch', name: 'Arch', category: 'Frames', d: arch },
  { id: 'pill', name: 'Pill', category: 'Frames', d: rounded(6, 28, 88, 44, 22) },
];

export const ELEMENT_CATEGORIES: ElementCategory[] = ['Basic', 'Symbols', 'Nature', 'Badges', 'Frames'];
