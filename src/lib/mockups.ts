import type { IconName } from '../components/Icons';
import type { Point, Quad } from '../engine/warp';

/**
 * The Mockup Generator's vocabulary and its geometry.
 *
 * A mockup fails when artwork is *pasted* onto a photo: a canvas transform is affine,
 * so a frame turned away from the camera would have to stay a parallelogram, and its
 * shadow falls the wrong way. Every scene here is built the way a camera sees it: the
 * product is a set of planes in world units, one pinhole projection turns them into a
 * picture, and the artwork goes through that same projection in `warp.ts`. Because the
 * projection is normalised and fitted to the sheet afterwards, a 1080 preview and a
 * 5400 export compose identically instead of drifting.
 *
 * Nothing in this file touches a canvas, so the QA harness can prove every scene,
 * material and size the page offers - and that no product can ever fall off the sheet.
 */

export type MockupSceneId =
  | 'frame' | 'canvas' | 'poster' | 'ledge'
  | 'phone' | 'tablet' | 'laptop'
  | 'mug' | 'tote' | 'card';

/** What the product is made of, which decides its materials and its shadow. */
export type MockupSurface = 'wall' | 'screen' | 'ceramic' | 'fabric' | 'paper';

export type Rgb = [number, number, number];

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

export interface MockupAspect {
  id: string;
  label: string;
  /** width / height of the design being placed. */
  ratio: number;
  note: string;
}

export interface MockupSize {
  id: string;
  label: string;
  /** Long edge in pixels. */
  edge: number;
  note: string;
}

export interface MockupRoom {
  id: string;
  name: string;
  surface: MockupSurface[];
  /** Backdrop at the lit side, then its shade away from the light. */
  wall: Rgb;
  shade: Rgb;
  /** Furniture plane under the product, where the scene has one. */
  floor: Rgb | null;
  /** Direction the light arrives from, radians in the wall plane. */
  light: number;
  warmth: Rgb;
  grain: number;
  note: string;
}

export interface MockupMaterial {
  id: string;
  name: string;
  surfaces: MockupSurface[];
  rgb: Rgb;
  /** 0 glossy, 1 matte: how far apart the facing sides of a product read. */
  rough: number;
  note: string;
}

export interface MockupScene {
  id: MockupSceneId;
  name: string;
  icon: IconName;
  surface: MockupSurface;
  note: string;
  /** Sheet the product is photographed on, so the crop suits the object. */
  sheet: string;
  aspects: string[];
  materials: string[];
  rooms: string[];
  /** Where the design's own proportions stop mattering: a screen is fixed. */
  lockedAspect: string | null;
  /** Half-angle in radians of the cylinder the art wraps, when there is one. */
  curve: number;
  /** Whether the product stands on furniture or hangs on a wall. */
  ground: boolean;
  distance: number;
  /** Ranges the seeded camera draws from, so every export is another photograph. */
  sway: [number, number];
  tilt: [number, number];
}

/** Seeded camera position. Every number here is a different photograph. */
export interface Camera {
  yaw: number;
  pitch: number;
  /** Where the product sits in the frame, as a fraction of the sheet. */
  centre: [number, number];
  distance: number;
  /** Tightness on top of the sheet's own margin. */
  zoom: number;
}

export interface PlaneItem {
  kind: 'plane';
  /** Screen-space corners after the fit, clockwise from top-left. */
  points: Point[];
  fill: Rgb;
  /** Second colour for a wash down the face. */
  to: Rgb | null;
  /** Ring: the face is drawn between `points` and this inner quad. */
  hole: Point[] | null;
  alpha: number;
  /** Corner rounding in output pixels, for device bodies and card stock. */
  radius: number;
  /** The design is placed on this face. */
  holdsArt: boolean;
  /** Side face of a stretched canvas, tinted from the artwork itself. */
  wrap: boolean;
  /** Rolled around a vertical axis, like a mug: the face is lit across, not down. */
  round: boolean;
  /** Half-angle of the cylinder the artwork wraps around on this face. */
  curve: number;
  /** How strongly the placed artwork is shaded by the face's own tilt. */
  strength: number;
  /** Artwork opacity on this face. */
  artOpacity: number;
  /** Drawn after the artwork: glass sheen, a fold, an edge highlight. */
  over: boolean;
  stroke: { colour: Rgb; width: number } | null;
  /** 0 backdrop, 1 shadow, 2 shell, 3 panel, 4 overlay. Painter order. */
  layer: number;
  /** What this face is, for the harness report. */
  role: string;
}

export interface ShadowItem {
  kind: 'shadow';
  points: Point[];
  /** Blur as a fraction of the product's screen height. */
  blur: number;
  ink: number;
  role: string;
}

export interface BandItem {
  kind: 'band';
  /** Screen-space polyline, for handles, rims and stitching. */
  points: Point[];
  width: number;
  colour: Rgb;
  alpha: number;
  role: string;
}

export type PlanItem = PlaneItem | ShadowItem | BandItem;

export interface ScenePlan {
  scene: MockupScene;
  room: MockupRoom;
  material: MockupMaterial;
  camera: Camera;
  aspect: MockupAspect;
  sheet: { width: number; height: number };
  items: PlanItem[];
  /** The face the design sits on, kept aside so the page can report on it. */
  art: PlaneItem;
  /** Where the furniture plane starts, in output pixels, or null for a wall. */
  floorAt: number | null;
  /** Whether glass is drawn over the artwork. */
  glass: boolean;
  /** Colour the artwork's edges are wrapped in, for a stretched canvas. */
  wrapColour: Rgb;
  /** Screen pixels per world unit at the product's centre. */
  unit: number;
}

/* ------------------------------------------------------------------ options */

export const MOCKUP_ASPECTS: MockupAspect[] = [
  { id: '1:1', label: 'Square', ratio: 1, note: 'Prints, stickers, icons' },
  { id: '4:5', label: '4:5', ratio: 4 / 5, note: 'Portrait that fits most feeds' },
  { id: '3:4', label: '3:4', ratio: 3 / 4, note: 'Classic print' },
  { id: '2:3', label: '2:3', ratio: 2 / 3, note: 'Gallery print' },
  { id: '4:3', label: '4:3', ratio: 4 / 3, note: 'Landscape, tablet' },
  { id: '16:9', label: '16:9', ratio: 16 / 9, note: 'Wallpaper, laptop' },
  { id: '9:16', label: '9:16', ratio: 9 / 16, note: 'Phone story' },
  { id: 'A4', label: 'A4 / A3', ratio: 1 / Math.SQRT2, note: 'Poster and card stock' },
  { id: '5:7', label: '5:7', ratio: 5 / 7, note: 'Greeting card' },
];

/** Long edges on offer; the page clamps these to what the plan allows. */
export const MOCKUP_SIZES: MockupSize[] = [
  { id: 'web', label: 'Web', edge: 1080, note: 'Fast, enough for a listing thumbnail' },
  { id: 'social', label: 'Social', edge: 1620, note: 'Feed size at double density' },
  { id: 'print', label: 'Print', edge: 2700, note: 'A print-ready long edge' },
  { id: 'large', label: 'Large', edge: 4050, note: 'Poster wall size' },
  { id: 'max', label: 'Maximum', edge: 5400, note: 'Framed showroom size' },
];

export const MOCKUP_ROOMS: MockupRoom[] = [
  {
    id: 'studio', name: 'Studio white', surface: ['wall', 'paper', 'screen', 'ceramic', 'fabric'],
    wall: [241, 239, 235], shade: [222, 218, 212], floor: [232, 228, 221],
    light: -0.42, warmth: [255, 252, 246], grain: 0.1,
    note: 'Even and colourless, what a listing page expects',
  },
  {
    id: 'plaster', name: 'Warm plaster', surface: ['wall', 'paper', 'ceramic'],
    wall: [226, 213, 196], shade: [196, 180, 160], floor: [186, 166, 143],
    light: -0.6, warmth: [255, 240, 216], grain: 0.18,
    note: 'Lived-in wall with a low warm sun',
  },
  {
    id: 'concrete', name: 'Grey concrete', surface: ['wall', 'paper', 'screen', 'fabric'],
    wall: [186, 186, 188], shade: [150, 151, 156], floor: [132, 133, 138],
    light: -0.2, warmth: [244, 247, 252], grain: 0.26,
    note: 'Industrial, and bold art stays loud on it',
  },
  {
    id: 'sage', name: 'Sage paint', surface: ['wall', 'paper', 'fabric', 'ceramic', 'screen'],
    wall: [196, 205, 188], shade: [166, 177, 159], floor: [201, 205, 194],
    light: -0.5, warmth: [252, 252, 244], grain: 0.14,
    note: 'Calm mid-tone that flatters most palettes',
  },
  {
    id: 'blush', name: 'Blush paint', surface: ['wall', 'paper', 'fabric', 'ceramic', 'screen'],
    wall: [231, 209, 202], shade: [204, 179, 172], floor: [222, 203, 196],
    light: -0.55, warmth: [255, 244, 236], grain: 0.12,
    note: 'Warm pink-grey, the lifestyle-shot default',
  },
  {
    id: 'charcoal', name: 'Charcoal', surface: ['wall', 'screen', 'ceramic', 'fabric'],
    wall: [78, 79, 82], shade: [46, 47, 50], floor: [58, 59, 62],
    light: -0.3, warmth: [236, 240, 248], grain: 0.2,
    note: 'Low key, so light artwork glows off it',
  },
  {
    id: 'oak', name: 'Oak table', surface: ['paper', 'ceramic', 'fabric', 'screen', 'wall'],
    wall: [214, 199, 176], shade: [183, 166, 141], floor: [172, 141, 104],
    light: -0.5, warmth: [255, 238, 210], grain: 0.2,
    note: 'Wood under the product, paint behind it',
  },
  {
    id: 'linen', name: 'Linen flat lay', surface: ['fabric', 'paper', 'ceramic'],
    wall: [235, 231, 224], shade: [214, 208, 198], floor: [228, 223, 214],
    light: -0.35, warmth: [255, 251, 242], grain: 0.24,
    note: 'Cloth background, camera close to level',
  },
];

export const MOCKUP_MATERIALS: MockupMaterial[] = [
  { id: 'oak', name: 'Light oak', surfaces: ['wall', 'paper'], rgb: [196, 164, 119], rough: 0.72, note: 'Warm moulding' },
  { id: 'walnut', name: 'Walnut', surfaces: ['wall', 'paper'], rgb: [110, 76, 55], rough: 0.66, note: 'Deep brown, classic gallery' },
  { id: 'ash', name: 'Pale ash', surfaces: ['wall', 'paper'], rgb: [214, 200, 178], rough: 0.78, note: 'Blonde wood' },
  { id: 'black', name: 'Black', surfaces: ['wall', 'paper', 'screen', 'ceramic', 'fabric'], rgb: [38, 38, 40], rough: 0.42, note: 'Thin modern moulding' },
  { id: 'white', name: 'White', surfaces: ['wall', 'paper', 'ceramic', 'screen'], rgb: [243, 241, 237], rough: 0.55, note: 'Scandi, nearly invisible' },
  { id: 'brass', name: 'Brushed brass', surfaces: ['wall', 'paper'], rgb: [176, 146, 84], rough: 0.3, note: 'Metal edge that catches light' },
  { id: 'silver', name: 'Silver', surfaces: ['screen'], rgb: [206, 209, 214], rough: 0.28, note: 'Aluminium body' },
  { id: 'graphite', name: 'Space graphite', surfaces: ['screen'], rgb: [92, 94, 98], rough: 0.34, note: 'Dark anodised metal' },
  { id: 'gold', name: 'Gold', surfaces: ['screen'], rgb: [212, 178, 122], rough: 0.24, note: 'Warm metal device' },
  { id: 'canvas', name: 'Natural canvas', surfaces: ['fabric', 'wall'], rgb: [225, 216, 198], rough: 0.88, note: 'Undyed cotton' },
  { id: 'charcoal-fabric', name: 'Charcoal cotton', surfaces: ['fabric'], rgb: [74, 74, 76], rough: 0.92, note: 'Dark fabric' },
  { id: 'sage-fabric', name: 'Sage cotton', surfaces: ['fabric'], rgb: [172, 184, 166], rough: 0.9, note: 'Muted green fabric' },
  { id: 'cream', name: 'Cream ceramic', surfaces: ['ceramic'], rgb: [240, 235, 226], rough: 0.22, note: 'Glazed mug' },
  { id: 'matte-black', name: 'Matte black', surfaces: ['ceramic', 'wall'], rgb: [46, 46, 48], rough: 0.8, note: 'Unglazed ceramic' },
  { id: 'kraft', name: 'Kraft paper', surfaces: ['paper'], rgb: [188, 158, 118], rough: 0.94, note: 'Recycled card stock' },
  { id: 'board', name: 'Mounted board', surfaces: ['wall', 'paper'], rgb: [236, 234, 229], rough: 0.85, note: 'Foam board, no glass' },
];

export const MOCKUP_SCENES: MockupScene[] = [
  {
    id: 'frame', name: 'Framed print', icon: 'frame', surface: 'wall', sheet: '3:4',
    note: 'Moulding, mount and glass on a wall',
    aspects: ['1:1', '4:5', '3:4', '2:3', '4:3', '16:9', 'A4'],
    materials: ['oak', 'walnut', 'ash', 'black', 'white', 'brass'],
    rooms: ['studio', 'plaster', 'concrete', 'sage', 'blush', 'charcoal', 'oak'],
    lockedAspect: null, curve: 0, ground: false, distance: 5.2, sway: [-0.3, 0.3], tilt: [-0.08, 0.1],
  },
  {
    id: 'canvas', name: 'Stretched canvas', icon: 'image', surface: 'wall', sheet: '4:3',
    note: 'Frameless, with the wrap visible on the side',
    aspects: ['1:1', '4:5', '3:4', '2:3', '4:3', '16:9'],
    materials: ['board', 'black', 'white', 'canvas'],
    rooms: ['studio', 'plaster', 'concrete', 'sage', 'charcoal'],
    lockedAspect: null, curve: 0, ground: false, distance: 4.6, sway: [-0.38, 0.38], tilt: [-0.1, 0.12],
  },
  {
    id: 'poster', name: 'Poster on plaster', icon: 'poster', surface: 'paper', sheet: '3:4',
    note: 'Unframed paper with a tight shadow',
    aspects: ['A4', '2:3', '4:5', '3:4', '1:1'],
    materials: ['white', 'kraft', 'board'],
    rooms: ['studio', 'plaster', 'concrete', 'sage', 'blush'],
    lockedAspect: null, curve: 0, ground: false, distance: 5.6, sway: [-0.22, 0.22], tilt: [-0.06, 0.1],
  },
  {
    id: 'ledge', name: 'Picture ledge', icon: 'ledge', surface: 'wall', sheet: '4:3',
    note: 'Frames leaning on a shelf, the design in front',
    aspects: ['1:1', '3:4', '2:3', '4:5', '4:3'],
    materials: ['oak', 'white', 'black', 'walnut', 'ash'],
    rooms: ['studio', 'plaster', 'sage', 'blush', 'oak'],
    lockedAspect: null, curve: 0, ground: true, distance: 4.8, sway: [-0.34, 0.34], tilt: [0.06, 0.2],
  },
  {
    id: 'phone', name: 'Phone screen', icon: 'smartphone', surface: 'screen', sheet: '1:1',
    note: 'Floating device, screen glass and a soft drop',
    aspects: ['9:16', '4:5'],
    materials: ['graphite', 'silver', 'gold', 'black', 'white'],
    rooms: ['studio', 'concrete', 'sage', 'charcoal', 'blush'],
    lockedAspect: '9:16', curve: 0, ground: true, distance: 6.4, sway: [-0.36, 0.36], tilt: [-0.05, 0.16],
  },
  {
    id: 'tablet', name: 'Tablet', icon: 'tablet', surface: 'screen', sheet: '1:1',
    note: 'Propped tablet with an even bezel',
    aspects: ['4:3', '1:1', '3:4'],
    materials: ['graphite', 'silver', 'black'],
    rooms: ['studio', 'concrete', 'oak', 'charcoal'],
    lockedAspect: '4:3', curve: 0, ground: true, distance: 6.0, sway: [-0.34, 0.34], tilt: [0.04, 0.18],
  },
  {
    id: 'laptop', name: 'Laptop', icon: 'laptop', surface: 'screen', sheet: '4:3',
    note: 'Open lid with the deck in front of it',
    aspects: ['16:9', '4:3'],
    materials: ['graphite', 'silver', 'black'],
    rooms: ['studio', 'concrete', 'oak', 'charcoal'],
    lockedAspect: '16:9', curve: 0, ground: true, distance: 5.4, sway: [-0.3, 0.3], tilt: [0.08, 0.22],
  },
  {
    id: 'mug', name: 'Ceramic mug', icon: 'mug', surface: 'ceramic', sheet: '1:1',
    note: 'Cylindrical: the design wraps out at both edges',
    aspects: ['1:1', '4:5', '3:4', '4:3'],
    materials: ['cream', 'white', 'matte-black', 'black'],
    rooms: ['studio', 'plaster', 'oak', 'charcoal', 'linen'],
    lockedAspect: null, curve: 0.95, ground: true, distance: 5.0, sway: [-0.5, 0.5], tilt: [0.04, 0.2],
  },
  {
    id: 'tote', name: 'Canvas tote', icon: 'tote', surface: 'fabric', sheet: '1:1',
    note: 'Cotton bag with handles and a soft face',
    aspects: ['3:4', '4:5', '1:1', '4:3'],
    materials: ['canvas', 'charcoal-fabric', 'sage-fabric', 'black'],
    rooms: ['studio', 'linen', 'sage', 'concrete'],
    lockedAspect: null, curve: 0.34, ground: true, distance: 5.2, sway: [-0.26, 0.26], tilt: [0.02, 0.14],
  },
  {
    id: 'card', name: 'Folded card', icon: 'card', surface: 'paper', sheet: '1:1',
    note: 'Standing card, front face angled off the fold',
    aspects: ['5:7', 'A4', '1:1', '4:5'],
    materials: ['white', 'kraft', 'board'],
    rooms: ['studio', 'linen', 'oak', 'blush'],
    lockedAspect: null, curve: 0, ground: true, distance: 4.4, sway: [-0.28, 0.28], tilt: [0.08, 0.24],
  },
];

export const MOCKUP_EXPORTS = ['png', 'jpg'] as const;
export type MockupExportId = (typeof MOCKUP_EXPORTS)[number];

export function sceneById(id: MockupSceneId): MockupScene {
  const scene = MOCKUP_SCENES.find((entry) => entry.id === id);
  if (!scene) throw new Error(`No mockup scene ${id}`);
  return scene;
}

export function aspectById(id: string): MockupAspect {
  return MOCKUP_ASPECTS.find((entry) => entry.id === id) ?? MOCKUP_ASPECTS[0];
}

export function sizeById(id: string): MockupSize {
  return MOCKUP_SIZES.find((entry) => entry.id === id) ?? MOCKUP_SIZES[1];
}

export function roomById(id: string): MockupRoom {
  return MOCKUP_ROOMS.find((entry) => entry.id === id) ?? MOCKUP_ROOMS[0];
}

export function materialById(id: string): MockupMaterial {
  return MOCKUP_MATERIALS.find((entry) => entry.id === id) ?? MOCKUP_MATERIALS[0];
}

/** Only the materials that suit this product, in the order the page lists them. */
export function materialsFor(scene: MockupScene): MockupMaterial[] {
  return scene.materials.map(materialById).filter((material) => material.surfaces.includes(scene.surface));
}

export function roomsFor(scene: MockupScene): MockupRoom[] {
  return scene.rooms.map(roomById).filter((room) => room.surface.includes(scene.surface));
}

export function aspectsFor(scene: MockupScene): MockupAspect[] {
  return scene.aspects.map(aspectById);
}

/**
 * The shape rung closest to an artwork's own proportions. Distance is measured on the
 * logarithm of the ratio so a portrait and its mirror image count as equally near;
 * comparing the ratios themselves would quietly favour one of the two.
 */
export function aspectForRatio(scene: MockupScene, ratio: number): MockupAspect {
  const list = aspectsFor(scene);
  let best = list[0];
  let nearest = Math.abs(Math.log(list[0].ratio / ratio));
  for (const entry of list.slice(1)) {
    const distance = Math.abs(Math.log(entry.ratio / ratio));
    if (distance < nearest) {
      best = entry;
      nearest = distance;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ camera */

const P = (x: number, y: number, z = 0): Point3 => ({ x, y, z });

/** A shape with long edge 1, at the given aspect ratio. */
function rectOf(ratio: number): { width: number; height: number } {
  return ratio >= 1 ? { width: 1, height: 1 / ratio } : { width: ratio, height: 1 };
}

/** The largest copy of `inner` that fits inside `outer`, without stretching. */
function fitInside(inner: { width: number; height: number }, outer: { width: number; height: number }) {
  const scale = Math.min(outer.width / inner.width, outer.height / inner.height);
  return { width: inner.width * scale, height: inner.height * scale };
}

function spin(point: Point3, camera: Camera): Point3 {
  const cosY = Math.cos(camera.yaw);
  const sinY = Math.sin(camera.yaw);
  const cosP = Math.cos(camera.pitch);
  const sinP = Math.sin(camera.pitch);
  const x = point.x * cosY + point.z * sinY;
  const toward = point.z * cosY - point.x * sinY;
  const y = point.y * cosP - toward * sinP;
  const depth = point.y * sinP + toward * cosP;
  return { x, y, z: depth };
}

/**
 * One pinhole at the origin looking along -z, the product standing `distance` away.
 * The output is normalised; `fitOf` decides how big it is on the sheet, which is what
 * keeps a preview and a 4K export composed the same way.
 */
function project(points: Point3[], camera: Camera): Point[] {
  return points.map((point) => {
    const turned = spin(point, camera);
    const depth = Math.max(0.35, camera.distance - turned.z);
    return [turned.x / depth, -turned.y / depth];
  });
}

interface Fit {
  scale: number;
  dx: number;
  dy: number;
  /** Screen pixels per world unit at the product's centre. */
  unit: number;
}

function fitOf(shapes: Point[][], width: number, height: number, camera: Camera): Fit {
  const box = boxOf(shapes.flat());
  const scale = Math.min((width * 0.84) / Math.max(1e-6, box.x1 - box.x0), (height * 0.84) / Math.max(1e-6, box.y1 - box.y0)) * camera.zoom;
  return {
    scale,
    dx: width * camera.centre[0] - ((box.x0 + box.x1) / 2) * scale,
    dy: height * camera.centre[1] - ((box.y0 + box.y1) / 2) * scale,
    unit: scale / camera.distance,
  };
}

function applyFit(fit: Fit, points: Point[]): Point[] {
  return points.map(([x, y]) => [x * fit.scale + fit.dx, y * fit.scale + fit.dy]);
}

export function boxOf(points: Point[]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  if (!Number.isFinite(x0)) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  return { x0, y0, x1, y1 };
}

/** The face as a warp target, in the order `warpInto` expects. */
export function artQuad(plan: ScenePlan): Quad {
  return plan.art.points as Quad;
}

/* ------------------------------------------------------------------- colour */

function clamp255(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [clamp255(a[0] + (b[0] - a[0]) * t), clamp255(a[1] + (b[1] - a[1]) * t), clamp255(a[2] + (b[2] - a[2]) * t)];
}

export function rgbHex(rgb: Rgb): string {
  return `#${rgb.map((channel) => clamp255(channel).toString(16).padStart(2, '0')).join('')}`;
}

/** The room's light as a world direction: from its side, and a little from the front. */
function lightVector(room: MockupRoom): Point3 {
  const x = Math.cos(room.light);
  const y = -Math.sin(room.light);
  const length = Math.hypot(x, y, 0.62);
  return P(x / length, y / length, 0.62 / length);
}

/**
 * A face's colour: its material lit by the room, softened by how matte it is, with
 * the side away from the light picking up the wall's own shade rather than grey.
 */
function faceColour(rgb: Rgb, normal: Point3, room: MockupRoom, material: MockupMaterial, light: Point3): Rgb {
  const facing = Math.max(-1, Math.min(1, normal.x * light.x + normal.y * light.y + normal.z * light.z));
  const contrast = 1.15 - material.rough * 0.6;
  const lift = (facing - 0.5) * contrast;
  const lit = lift >= 0 ? mixRgb(rgb, [255, 255, 255], Math.min(0.42, lift)) : mixRgb(rgb, room.shade, Math.min(0.75, -lift));
  return mixRgb(lit, room.warmth, 0.08 + 0.1 * Math.max(0, facing));
}

/* ------------------------------------------------------- world primitives */

/** A plane standing square to the camera: top-left, top-right, bottom-right, bottom-left. */
function rect(width: number, height: number, at: Point3 = P(0, 0, 0)): Point3[] {
  const half = width / 2;
  return [
    P(at.x - half, at.y + height / 2, at.z), P(at.x + half, at.y + height / 2, at.z),
    P(at.x + half, at.y - height / 2, at.z), P(at.x - half, at.y - height / 2, at.z),
  ];
}

/** A plane lying flat, for shelves, tables and floors. */
function flatTop(width: number, depth: number, at: Point3): Point3[] {
  const half = width / 2;
  return [
    P(at.x - half, at.y, at.z - depth / 2), P(at.x + half, at.y, at.z - depth / 2),
    P(at.x + half, at.y, at.z + depth / 2), P(at.x - half, at.y, at.z + depth / 2),
  ];
}

/** A circle standing in the wall plane. */
function ring(rx: number, ry: number, at: Point3 = P(0, 0, 0), steps = 28): Point3[] {
  const out: Point3[] = [];
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * Math.PI * 2;
    out.push(P(at.x + Math.sin(angle) * rx, at.y - Math.cos(angle) * ry, at.z));
  }
  return out;
}

interface Face3 {
  points: Point3[];
  normal: Point3;
  role: string;
}

/**
 * A box whose front face sits at `at` and which runs back into the wall by `depth`.
 * Everything built from flat panels is one of these, which is why the scenes below
 * stay short: six faces, each with the outward normal that decides its shade.
 */
function boxFaces(width: number, height: number, depth: number, at: Point3 = P(0, 0, 0)): Face3[] {
  const half = width / 2;
  const top = at.y + height / 2;
  const bottom = at.y - height / 2;
  const left = at.x - half;
  const right = at.x + half;
  const front = at.z;
  const back = at.z - depth;
  return [
    { points: rect(width, height, at), normal: P(0, 0, 1), role: 'front' },
    { points: rect(width, height, P(at.x, at.y, back)).slice().reverse(), normal: P(0, 0, -1), role: 'back' },
    { points: [P(left, top, front), P(left, top, back), P(left, bottom, back), P(left, bottom, front)], normal: P(-1, 0, 0), role: 'left' },
    { points: [P(right, top, front), P(right, top, back), P(right, bottom, back), P(right, bottom, front)], normal: P(1, 0, 0), role: 'right' },
    { points: [P(left, top, front), P(right, top, front), P(right, top, back), P(left, top, back)], normal: P(0, 1, 0), role: 'top' },
    { points: [P(left, bottom, front), P(right, bottom, front), P(right, bottom, back), P(left, bottom, back)], normal: P(0, -1, 0), role: 'bottom' },
  ];
}

/** Directions rotate about the origin; positions rotate about a pivot. */
function turnX(vector: Point3, angle: number): Point3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return P(vector.x, vector.y * cos - vector.z * sin, vector.y * sin + vector.z * cos);
}

function turnY(vector: Point3, angle: number): Point3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return P(vector.x * cos + vector.z * sin, vector.y, -vector.x * sin + vector.z * cos);
}

function rotateX(points: Point3[], angle: number, pivot: Point3): Point3[] {
  return points.map((point) => {
    const y = point.y - pivot.y;
    const z = point.z - pivot.z;
    return P(point.x, pivot.y + y * Math.cos(angle) - z * Math.sin(angle), pivot.z + y * Math.sin(angle) + z * Math.cos(angle));
  });
}

function rotateY(points: Point3[], angle: number, pivot: Point3): Point3[] {
  return points.map((point) => {
    const x = point.x - pivot.x;
    const z = point.z - pivot.z;
    return P(pivot.x + x * Math.cos(angle) + z * Math.sin(angle), point.y, pivot.z - x * Math.sin(angle) + z * Math.cos(angle));
  });
}

function move(points: Point3[], by: Point3): Point3[] {
  return points.map((point) => P(point.x + by.x, point.y + by.y, point.z + by.z));
}

/** A soft rectangle on the floor or the wall, which is what every shadow is. */
function patch(width: number, height: number, at: Point3, shear = 0): Point3[] {
  const half = width / 2;
  return [
    P(at.x - half + shear, at.y, at.z - height / 2), P(at.x + half + shear, at.y, at.z - height / 2),
    P(at.x + half, at.y, at.z + height / 2), P(at.x - half, at.y, at.z + height / 2),
  ];
}

/* --------------------------------------------------------------- the scenes */

interface BuildArgs {
  scene: MockupScene;
  room: MockupRoom;
  material: MockupMaterial;
  camera: Camera;
  light: Point3;
  /** The surface the design lands on, in world units with long edge 1. */
  art: { width: number; height: number };
  /** The design itself: the largest copy of it that fits `art`. */
  inner: { width: number; height: number };
}

interface Panel3 {
  points: Point3[];
  normal: Point3;
  colour: Rgb;
  role: string;
  to?: Rgb | null;
  hole?: Point3[] | null;
  alpha?: number;
  radius?: number;
  holdsArt?: boolean;
  over?: boolean;
  /** Rolled around a vertical axis: shaded across the face instead of down it. */
  round?: boolean;
  stroke?: { colour: Rgb; width: number } | null;
  /** Place the artwork on this panel instead of on the bare art face. */
  art?: { curve: number; strength: number; opacity: number };
}

interface Built {
  faces: Face3[];
  panels: Panel3[];
  bands: { points: Point3[]; width: number; colour: Rgb; alpha: number; role: string }[];
  shadows: { points: Point3[]; blur: number; ink: number; role: string }[];
  floor?: { points: Point3[]; colour: Rgb };
  glass?: boolean;
}

/** A wall shadow sits behind the object and leans the way the light says. */
function wallShadow(args: BuildArgs, width: number, height: number, at: Point3) {
  const short = Math.min(args.art.width, args.art.height);
  const drift = short * 0.05;
  return {
    points: move(rect(width, height, at), P(-Math.cos(args.room.light) * drift, -drift * 0.5, -short * 0.07)),
    blur: 0.07,
    ink: 0.3,
    role: 'wall shadow',
  };
}

function buildFrame(args: BuildArgs): Built {
  const { art, material, room, light, camera } = args;
  const short = Math.min(art.width, art.height);
  const mould = short * 0.055;
  const mount = short * 0.1;
  const depth = short * 0.055;
  const centre = P(0, art.height / 2 + mould, 0);
  const outer = { width: art.width + mould * 2, height: art.height + mould * 2 };
  const reveal = args.inner;
  const inner = { width: reveal.width + mount * 2, height: reveal.height + mount * 2 };
  const glass = material.rough < 0.6;
  const turned = faceColour(material.rgb, spin(P(0, 0, 1), camera), room, material, light);
  return {
    faces: boxFaces(outer.width, outer.height, depth, centre),
    panels: [
      {
        points: rect(outer.width, outer.height, centre),
        normal: P(0, 0, 1),
        colour: turned,
        role: 'moulding',
        hole: rect(inner.width, inner.height, P(centre.x, centre.y, -depth * 0.15)),
        stroke: { colour: mixRgb(turned, [0, 0, 0], 0.4), width: short * 0.004 },
      },
      {
        points: rect(inner.width, inner.height, P(centre.x, centre.y, -depth * 0.15)),
        normal: P(0, 0, 1),
        colour: glass ? mixRgb([250, 249, 247], room.warmth, 0.2) : [246, 244, 240],
        role: 'mount',
        hole: rect(reveal.width, reveal.height, P(0, art.height / 2, -depth * 0.3)),
      },
      {
        points: rect(reveal.width, reveal.height, P(0, art.height / 2, -depth * 0.3)),
        normal: P(0, 0, 1),
        colour: [0, 0, 0],
        role: 'print',
        art: { curve: 0, strength: 0.5, opacity: 1 },
      },
    ],
    bands: [],
    shadows: [wallShadow(args, outer.width, outer.height, centre)],
    glass,
  };
}

function buildCanvas(args: BuildArgs): Built {
  const { art } = args;
  const short = Math.min(art.width, art.height);
  const depth = short * 0.1;
  const centre = P(0, art.height / 2, 0);
  const faces = boxFaces(art.width, art.height, depth, centre).filter((face) => face.role !== 'back');
  return {
    faces,
    panels: [
      {
        points: rect(art.width, art.height, P(0, art.height / 2, 0.0004)),
        normal: P(0, 0, 1),
        colour: [0, 0, 0],
        role: 'canvas-face',
        art: { curve: 0, strength: 0.36, opacity: 1 },
      },
    ],
    bands: [],
    shadows: [wallShadow(args, art.width, art.height, centre)],
    glass: false,
  };
}

function buildPoster(args: BuildArgs): Built {
  const { art, material, room, light, camera } = args;
  const short = Math.min(art.width, art.height);
  const sheet = { width: art.width + short * 0.03, height: art.height + short * 0.03 };
  const centre = P(0, sheet.height / 2, 0);
  const depth = short * 0.006;
  return {
    faces: boxFaces(sheet.width, sheet.height, depth, centre),
    panels: [
      {
        points: rect(art.width, art.height, P(0, art.height / 2 + short * 0.008, 0.0004)),
        normal: P(0, 0, 1),
        colour: [0, 0, 0],
        role: 'paper-face',
        art: { curve: 0, strength: 0.3, opacity: 1 },
      },
      {
        points: rect(sheet.width, sheet.height, centre),
        normal: P(0, 0, 1),
        colour: faceColour(material.rgb, spin(P(0, 0, 1), camera), room, material, light),
        role: 'paper-border',
        hole: rect(art.width, art.height, P(0, art.height / 2 + short * 0.008, 0.0005)),
      },
    ],
    bands: [],
    shadows: [
      wallShadow(args, sheet.width, sheet.height, centre),
      { points: move(rect(sheet.width * 0.9, short * 0.05, P(0, short * 0.01, depth * 0.4)), P(short * 0.02, -short * 0.01, 0)), blur: 0.02, ink: 0.1, role: 'curl' },
    ],
    glass: false,
  };
}

function buildLedge(args: BuildArgs): Built {
  const { art, material, room, light, camera } = args;
  const short = Math.min(art.width, art.height);
  const lean = 0.17;
  const mould = short * 0.05;
  const depth = short * 0.05;
  const shelf = { y: 0, depth: short * 0.34, width: short * 2.9 };
  const hinge = P(-short * 0.2, shelf.y, shelf.depth * 0.62 + depth);
  const outer = { width: art.width + mould * 2, height: art.height + mould * 2 };
  const blank = { width: outer.width * 0.74, height: outer.height * 0.74 };
  const blankHinge = P(short * 0.52, shelf.y, shelf.depth * 0.4);
  const frameColour = faceColour(material.rgb, spin(P(0, 0, 1), camera), room, material, light);
  const faces = [
    ...boxFaces(outer.width, outer.height, depth, P(hinge.x, outer.height / 2, hinge.z)).map((face) => ({
      ...face, points: rotateX(face.points, -lean, hinge), normal: turnX(face.normal, -lean),
    })),
    ...boxFaces(blank.width, blank.height, depth * 0.8, P(blankHinge.x, blank.height / 2, blankHinge.z)).map((face) => ({
      ...face, points: rotateX(face.points, -lean * 0.8, P(blankHinge.x, shelf.y, blankHinge.z)), normal: turnX(face.normal, -lean * 0.8),
    })),
  ];
  return {
    faces,
    panels: [
      {
        points: rotateX(rect(outer.width, outer.height, P(hinge.x, outer.height / 2, hinge.z + 0.0002)), -lean, hinge),
        normal: turnX(P(0, 0, 1), -lean),
        colour: frameColour,
        role: 'front-frame',
        hole: rotateX(rect(art.width, art.height, P(hinge.x, art.height / 2 + mould * 0.4, hinge.z - depth * 0.4)), -lean, hinge),
      },
      {
        points: rotateX(rect(args.inner.width * 0.94, args.inner.height * 0.94, P(hinge.x, art.height / 2 + mould * 0.4, hinge.z - depth * 0.4)), -lean, hinge),
        normal: turnX(P(0, 0, 1), -lean),
        colour: [0, 0, 0],
        role: 'ledge-print',
        art: { curve: 0, strength: 0.45, opacity: 1 },
      },
      {
        points: flatTop(shelf.width, shelf.depth, P(0, shelf.y, shelf.depth * 0.45)),
        normal: P(0, 1, 0),
        colour: faceColour(mixRgb(material.rgb, [168, 140, 106], 0.45), spin(P(0, 1, 0), camera), room, material, light),
        role: 'ledge-top',
      },
      {
        points: rect(shelf.width, short * 0.1, P(0, shelf.y - short * 0.05, shelf.depth * 0.45 + shelf.depth / 2)),
        normal: P(0, 0, 1),
        colour: mixRgb(material.rgb, [0, 0, 0], 0.34),
        role: 'ledge-edge',
      },
    ],
    bands: [],
    shadows: [
      { points: patch(outer.width * 1.15, shelf.depth * 0.9, P(hinge.x, 0.004, shelf.depth * 0.45), short * 0.1), blur: 0.05, ink: 0.34, role: 'frame contact' },
      { points: patch(blank.width * 1.2, shelf.depth * 0.7, P(blankHinge.x, 0.004, shelf.depth * 0.4), short * 0.08), blur: 0.05, ink: 0.24, role: 'blank contact' },
    ],
    floor: { points: flatTop(short * 8, short * 4, P(0, shelf.y - short * 0.14, shelf.depth * 0.45 + short * 0.6)), colour: room.floor ?? room.shade },
    glass: false,
  };
}

function buildDevice(args: BuildArgs, kind: 'phone' | 'tablet'): Built {
  const { art, material, room, light, camera } = args;
  const short = Math.min(art.width, art.height);
  const bezel = kind === 'phone' ? short * 0.032 : short * 0.058;
  const body = { width: art.width + bezel * 2, height: art.height + bezel * 2 };
  const depth = short * 0.05;
  const centre = P(0, body.height / 2, 0);
  const shell = faceColour(material.rgb, spin(P(0, 0, 1), camera), room, material, light);
  return {
    faces: boxFaces(body.width, body.height, depth, centre),
    panels: [
      {
        points: rect(body.width, body.height, centre),
        normal: P(0, 0, 1),
        colour: shell,
        role: 'device-body',
        radius: short * 0.1,
        hole: rect(art.width, art.height, P(0, body.height / 2, 0.0006)),
      },
      {
        // The glass keeps the screen's own shape. Without it a design that does not
        // fill a locked screen leaves the body colour showing through the opening,
        // which reads as a hole punched in the phone rather than as a dark screen.
        points: rect(art.width, art.height, P(0, body.height / 2, 0.0006)),
        normal: P(0, 0, 1),
        colour: [8, 9, 11],
        role: 'screen-glass',
      },
      {
        points: rect(args.inner.width, args.inner.height, P(0, body.height / 2, 0.0006)),
        normal: P(0, 0, 1),
        colour: [8, 9, 11],
        role: 'screen',
        art: { curve: 0, strength: 0.22, opacity: 1 },
      },
      {
        points: rect(art.width * 0.2, art.width * 0.055, P(0, body.height / 2 + art.height / 2 - art.width * 0.05, 0.0008)),
        normal: P(0, 0, 1),
        colour: [22, 23, 26],
        role: 'camera',
        radius: short * 0.02,
        over: true,
      },
      {
        points: rect(body.width * 0.9, body.height * 0.9, centre),
        normal: P(0, 0, 1),
        colour: [255, 255, 255],
        role: 'glass-sheen',
        hole: rect(body.width * 0.55, body.height * 0.55, P(-body.width * 0.12, centre.y + body.height * 0.12, 0)),
        alpha: 0.045,
        over: true,
      },
    ],
    bands: [],
    shadows: [{ points: patch(body.width * 2.1, short * 0.5, P(0, -short * 0.16, -short * 0.24)), blur: 0.16, ink: 0.22, role: 'drop' }],
    floor: room.floor ? { points: flatTop(short * 9, short * 5, P(0, -short * 0.2, short * 0.5)), colour: room.floor } : undefined,
    glass: true,
  };
}

function buildLaptop(args: BuildArgs): Built {
  const { art, material, room, light, camera } = args;
  const wide = Math.max(art.width, art.height);
  const bezel = wide * 0.026;
  const lid = { width: art.width + bezel * 2, height: art.height + bezel * 2 };
  const depth = wide * 0.028;
  const deck = { width: lid.width * 1.06, length: lid.width * 0.62 };
  const hinge = P(0, lid.height * 0.03, 0);
  const shell = faceColour(material.rgb, spin(P(0, 0, 1), camera), room, material, light);
  // The deck lies flat on the table with its far edge exactly on the hinge. Rotating an
  // upright slab instead left the lid and the deck a quarter of a body apart.
  const slab = wide * 0.02;
  const faces = [
    ...boxFaces(lid.width, lid.height, depth, P(0, lid.height / 2 + hinge.y, hinge.z)),
    ...boxFaces(deck.width, slab, deck.length, P(0, hinge.y - slab / 2, hinge.z + deck.length / 2)),
  ];
  return {
    faces,
    panels: [
      {
        points: rect(lid.width, lid.height, P(0, lid.height / 2 + hinge.y, hinge.z + 0.0002)),
        normal: P(0, 0, 1),
        colour: shell,
        role: 'lid',
        radius: wide * 0.012,
        hole: rect(art.width, art.height, P(0, lid.height / 2 + hinge.y, hinge.z + 0.0002)),
      },
      {
        points: rect(art.width, art.height, P(0, lid.height / 2 + hinge.y, hinge.z + 0.0004)),
        normal: P(0, 0, 1),
        colour: [8, 9, 11],
        role: 'display-glass',
      },
      {
        points: rect(args.inner.width, args.inner.height, P(0, lid.height / 2 + hinge.y, hinge.z + 0.0004)),
        normal: P(0, 0, 1),
        colour: [8, 9, 11],
        role: 'display',
        art: { curve: 0, strength: 0.24, opacity: 1 },
      },
      {
        points: patch(deck.width * 0.82, deck.length * 0.46, P(0, hinge.y + 0.0004, hinge.z + deck.length * 0.46)),
        normal: P(0, 1, 0),
        colour: mixRgb(shell, [24, 25, 28], 0.6),
        role: 'keyboard',
        radius: wide * 0.005,
      },
      {
        points: patch(deck.width * 0.26, deck.length * 0.16, P(0, hinge.y + 0.0004, hinge.z + deck.length * 0.82)),
        normal: P(0, 1, 0),
        colour: mixRgb(shell, [38, 40, 44], 0.4),
        role: 'trackpad',
        radius: wide * 0.005,
      },
    ],
    bands: [],
    shadows: [{ points: patch(deck.width * 1.7, deck.length * 0.9, P(0, hinge.y - slab - wide * 0.004, hinge.z + deck.length * 0.52), wide * 0.03), blur: 0.09, ink: 0.32, role: 'ground' }],
    floor: { points: flatTop(wide * 9, wide * 5, P(0, hinge.y - slab - wide * 0.002, hinge.z + deck.length * 0.5)), colour: room.floor ?? room.shade },
    glass: true,
  };
}

function buildMug(args: BuildArgs): Built {
  const { art, material, room, light, camera } = args;
  const short = Math.min(art.width, art.height);
  const body = { width: short * 1.02, height: short * 1.14 };
  const radius = body.width / 2;
  const centre = P(0, body.height / 2, 0);
  const shell = faceColour(material.rgb, spin(P(0, 0, 1), camera), room, material, light);
  // The print window belongs to the mug, not to the design: sizing it from the design's
  // long edge let a banner-shaped artwork hang off a narrow cup.
  const print = fitInside(args.inner, { width: body.width * 0.72, height: body.height * 0.56 });
  const rim = ring(radius, radius * 0.22, P(0, body.height, 0));
  const handle: Point3[] = [];
  for (let step = 0; step <= 16; step += 1) {
    // Wide enough that both ends land *inside* the body: a strap that stops short of the
    // silhouette reads as a separate object floating beside the mug.
    const angle = -1.5 + (step / 16) * 3;
    handle.push(P(radius - short * 0.05 + Math.cos(angle) * short * 0.19, body.height * 0.52 + Math.sin(angle) * short * 0.27, -short * 0.02));
  }
  return {
    faces: boxFaces(body.width, body.height, short * 0.12, centre),
    panels: [
      {
        points: rect(body.width, body.height, P(0, body.height / 2, 0.0002)),
        normal: P(0, 0, 1),
        colour: shell,
        role: 'mug-front',
        round: true,
        radius: short * 0.03,
      },
      {
        points: rect(print.width, print.height, P(-short * 0.04, body.height * 0.5, 0.0004)),
        normal: P(0, 0, 1),
        colour: [0, 0, 0],
        role: 'mug-print',
        art: { curve: args.scene.curve, strength: 0.8, opacity: 1 },
      },
      { points: rim, normal: P(0, 1, 0), colour: mixRgb(shell, [0, 0, 0], 0.34), role: 'rim' },
      { points: ring(radius * 0.84, radius * 0.17, P(0, body.height - short * 0.012, 0)), normal: P(0, 1, 0), colour: mixRgb(room.wall, shell, 0.5), role: 'inside' },
    ],
    bands: [{ points: handle, width: short * 0.07, colour: mixRgb(shell, [0, 0, 0], 0.08), alpha: 1, role: 'handle' }],
    shadows: [
      { points: patch(body.width * 1.6, short * 0.36, P(0, 0.004, -short * 0.02), short * 0.06), blur: 0.08, ink: 0.38, role: 'ground' },
      { points: move(ring(radius * 1.02, radius * 0.24, P(0, body.height, 0), 20), P(0, -short * 0.004, 0)), blur: 0.03, ink: 0.16, role: 'base' },
    ],
    floor: { points: flatTop(short * 9, short * 5, P(0, 0, short * 0.5)), colour: room.floor ?? room.shade },
    glass: material.rough < 0.4,
  };
}

function buildTote(args: BuildArgs): Built {
  const { art, material, room, light, camera } = args;
  const short = Math.min(art.width, art.height);
  const bag = { width: short * 1.42, height: short * 1.62 };
  const centre = P(0, bag.height / 2, 0);
  const shell = faceColour(material.rgb, spin(P(0, 0, 1), camera), room, material, light);
  const print = fitInside(args.inner, { width: bag.width * 0.66, height: bag.height * 0.6 });
  const handle = (side: number): Point3[] => {
    const out: Point3[] = [];
    for (let step = 0; step <= 12; step += 1) {
      const t = step / 12;
      out.push(P(side * (bag.width * 0.24 + Math.sin(t * Math.PI) * short * 0.05), bag.height - short * 0.02 + Math.sin(t * Math.PI) * short * 0.44, -short * 0.03));
    }
    return out;
  };
  return {
    faces: boxFaces(bag.width, bag.height, short * 0.18, centre),
    panels: [
      {
        points: rect(bag.width, bag.height, P(0, bag.height / 2, 0.0002)),
        normal: P(0, 0, 1),
        colour: shell,
        role: 'bag-front',
        to: mixRgb(shell, [0, 0, 0], 0.12),
        radius: short * 0.02,
      },
      {
        points: rect(print.width, print.height, P(0, bag.height * 0.46, 0.0004)),
        normal: P(0, 0, 1),
        colour: [0, 0, 0],
        role: 'tote-print',
        art: { curve: args.scene.curve, strength: 0.5, opacity: 1 },
      },
      {
        points: rect(bag.width, short * 0.05, P(0, bag.height - short * 0.025, 0.0004)),
        normal: P(0, 0, 1),
        colour: mixRgb(shell, [0, 0, 0], 0.24),
        role: 'hem',
      },
    ],
    bands: [
      { points: handle(-1), width: short * 0.05, colour: mixRgb(shell, [0, 0, 0], 0.12), alpha: 1, role: 'handle' },
      { points: handle(1), width: short * 0.05, colour: mixRgb(shell, [0, 0, 0], 0.12), alpha: 1, role: 'handle' },
    ],
    shadows: [{ points: patch(bag.width * 1.5, short * 0.42, P(0, 0.004, -short * 0.04), short * 0.05), blur: 0.09, ink: 0.34, role: 'ground' }],
    floor: { points: flatTop(short * 9, short * 5, P(0, 0, short * 0.5)), colour: room.floor ?? room.shade },
    glass: false,
  };
}

function buildCard(args: BuildArgs): Built {
  const { art, material, room, light, camera } = args;
  const short = Math.min(art.width, art.height);
  const card = { width: art.width, height: art.height };
  const fold = 0.3;
  const depth = short * 0.012;
  const shell = faceColour(material.rgb, spin(P(0, 0, 1), camera), room, material, light);
  const front = boxFaces(card.width, card.height, depth, P(-card.width / 2, card.height / 2, 0))
    .map((face) => ({ ...face, points: rotateY(face.points, -fold, P(0, 0, 0)), normal: turnY(face.normal, -fold) }));
  const back = boxFaces(card.width, card.height, depth, P(card.width / 2, card.height / 2, 0))
    .map((face) => ({ ...face, points: rotateY(face.points, fold, P(0, 0, 0)), normal: turnY(face.normal, fold) }));
  return {
    faces: [...back, ...front],
    panels: [
      {
        points: rotateY(rect(card.width, card.height, P(-card.width / 2, card.height / 2, 0.0004)), -fold, P(0, 0, 0)),
        normal: turnY(P(0, 0, 1), -fold),
        colour: shell,
        role: 'card-front',
        radius: short * 0.006,
      },
      {
        points: rotateY(rect(args.inner.width * 0.8, args.inner.height * 0.8, P(-card.width / 2, card.height / 2, 0.0006)), -fold, P(0, 0, 0)),
        normal: turnY(P(0, 0, 1), -fold),
        colour: [0, 0, 0],
        role: 'card-print',
        art: { curve: 0, strength: 0.34, opacity: 1 },
      },
    ],
    bands: [{
      points: rotateY([P(0, card.height, 0.0008), P(0, 0, 0.0008)], -fold, P(0, 0, 0)),
      width: short * 0.008, colour: mixRgb(shell, [0, 0, 0], 0.2), alpha: 1, role: 'fold',
    }],
    shadows: [
      { points: patch(card.width * 2.4, short * 0.5, P(0, 0.004, -short * 0.08), short * 0.05), blur: 0.07, ink: 0.3, role: 'ground' },
      { points: patch(card.width * 0.9, short * 0.16, P(-card.width * 0.5, 0.006, short * 0.02)), blur: 0.03, ink: 0.18, role: 'lean' },
    ],
    floor: { points: flatTop(short * 9, short * 5, P(0, 0, short * 0.5)), colour: room.floor ?? room.shade },
    glass: false,
  };
}

type Builder = (args: BuildArgs) => Built;

const BUILDERS: Record<MockupSceneId, Builder> = {
  frame: buildFrame,
  canvas: buildCanvas,
  poster: buildPoster,
  ledge: buildLedge,
  phone: (args) => buildDevice(args, 'phone'),
  tablet: (args) => buildDevice(args, 'tablet'),
  laptop: buildLaptop,
  mug: buildMug,
  tote: buildTote,
  card: buildCard,
};

/* ------------------------------------------------------------- the assembly */

/**
 * A seeded camera for a scene: the same seed always photographs the same way, and
 * neighbouring seeds move the product enough that two exports never match.
 */
export function cameraFor(scene: MockupScene, random: () => number): Camera {
  const between = (from: number, to: number) => from + random() * (to - from);
  const lean = between(0.4, 1);
  return {
    yaw: between(scene.sway[0], scene.sway[1]) * lean,
    pitch: between(scene.tilt[0], scene.tilt[1]),
    centre: [0.5 + between(-0.05, 0.05), scene.ground ? 0.44 + between(-0.04, 0.05) : 0.48 + between(-0.05, 0.05)],
    distance: scene.distance * between(0.9, 1.15),
    zoom: between(0.95, 1.02),
  };
}

/**
 * Two panels that lie on the same surface are not separated along the view axis, so
 * their projected depth is decided by where their centres happen to fall: a tote print
 * a little below the middle of its bag ends up *behind* the bag itself once the camera
 * tilts, and the shell repaints the design. Anything this close to coplanar is painted
 * in the order it was written instead.
 */
const PLANE_TILT = 0.004;
const PLANE_RISE = 0.0015;

function planeKey(normal: Point3, points: Point3[]): string {
  const rise = points.reduce((sum, point) => sum + point.x * normal.x + point.y * normal.y + point.z * normal.z, 0) / points.length;
  return `${Math.round(normal.x / PLANE_TILT)} ${Math.round(normal.y / PLANE_TILT)} ${Math.round(normal.z / PLANE_TILT)} ${Math.round(rise / PLANE_RISE)}`;
}

/** Painter order: backdrop, shadow, shell, panel, then whatever lies over the art. */
function layerOf(item: PlanItem): number {
  if (item.kind === 'shadow') return 1;
  if (item.kind === 'band') return 3;
  return item.layer;
}

/**
 * The whole picture as a draw list in output pixels: shadows first, then the product
 * far side to near side, then anything that belongs over the artwork.
 */
export function planScene(input: {
  scene: MockupSceneId;
  aspect?: string;
  room: string;
  material: string;
  camera: Camera;
  width: number;
  height: number;
}): ScenePlan {
  const scene = sceneById(input.scene);
  const aspect = aspectById(input.aspect ?? scene.sheet);
  const room = roomById(input.room);
  const material = materialById(input.material);
  const camera = input.camera;
  const light = lightVector(room);
  const design = rectOf(aspect.ratio);
  const face = scene.lockedAspect ? rectOf(aspectById(scene.lockedAspect).ratio) : design;
  const built = BUILDERS[scene.id]({ scene, room, material, camera, light, art: face, inner: fitInside(design, face) });

  const entries: { item: PlanItem; depth: number; plane: string | null }[] = [];
  const subjects: Point[][] = [];
  const meanZ = (points: Point3[]) => points.reduce((sum, point) => sum + spin(point, camera).z, 0) / Math.max(1, points.length);

  // The backdrop is drawn but never framed: a floor plane runs past the sheet on
  // purpose, and letting it into the fit is what turns a mug into a dot.
  const add = (item: PlanItem, depth: number, framed = true, plane: string | null = null) => {
    entries.push({ item, depth, plane });
    if (!framed) return;
    subjects.push(item.points);
    if (item.kind === 'plane' && item.hole) subjects.push(item.hole);
  };

  for (const floor of built.floor ? [built.floor] : []) {
    add({
      kind: 'plane', points: project(floor.points, camera), fill: floor.colour, to: null, hole: null,
      alpha: 1, radius: 0, holdsArt: false, wrap: false, round: false, curve: 0, strength: 0, artOpacity: 1,
      over: false, stroke: null, layer: 0, role: 'floor',
    }, -1e4, false);
  }

  for (const shadow of built.shadows) {
    add({ kind: 'shadow', points: project(shadow.points, camera), blur: shadow.blur, ink: shadow.ink, role: shadow.role }, -1e3 + entries.length, false);
  }

  for (const face of built.faces) {
    if (face.role === 'back') continue;
    const normal = spin(face.normal, camera);
    if (normal.z <= 0.004 && face.role !== 'front') continue;
    add({
      kind: 'plane', points: project(face.points, camera),
      fill: faceColour(material.rgb, normal, room, material, light),
      to: null, hole: null, alpha: 1, radius: 0, holdsArt: false,
      wrap: scene.id === 'canvas', round: false, curve: 0, strength: 0, artOpacity: 1, over: false, stroke: null,
      layer: 2, role: face.role,
    }, meanZ(face.points), true, planeKey(face.normal, face.points));
  }

  for (const panel of built.panels) {
    const normal = spin(panel.normal, camera);
    if (normal.z <= 0 && !panel.over) continue;
    add({
      kind: 'plane', points: project(panel.points, camera), fill: panel.colour, to: panel.to ?? null,
      hole: panel.hole ? project(panel.hole, camera) : null, alpha: panel.alpha ?? 1,
      radius: panel.radius ?? 0, holdsArt: Boolean(panel.art), wrap: false, round: Boolean(panel.round),
      curve: panel.art?.curve ?? 0, strength: panel.art?.strength ?? 0, artOpacity: panel.art?.opacity ?? 1,
      over: Boolean(panel.over), stroke: panel.stroke ?? null,
      layer: panel.over ? 4 : 3, role: panel.role,
    }, meanZ(panel.points) + 0.0005, true, planeKey(panel.normal, panel.points));
  }

  for (const band of built.bands) {
    add({ kind: 'band', points: project(band.points, camera), width: band.width, colour: band.colour, alpha: band.alpha, role: band.role }, meanZ(band.points) + 0.002);
  }

  const fit = fitOf(subjects, input.width, input.height, camera);
  const holder = entries.find((entry) => entry.item.kind === 'plane' && entry.item.holdsArt);
  if (!holder) throw new Error(`Scene ${scene.id} places its artwork nowhere`);

  for (const entry of entries) {
    entry.item.points = applyFit(fit, entry.item.points);
    const item = entry.item;
    if (item.kind === 'plane') {
      if (item.hole) item.hole = applyFit(fit, item.hole);
      item.radius *= fit.unit;
      if (item.stroke) item.stroke = { colour: item.stroke.colour, width: Math.max(1, item.stroke.width * fit.unit) };
    }
    if (item.kind === 'band') item.width = Math.max(1, item.width * fit.unit);
  }

  const surface = new Map<string, number>();
  for (const entry of entries) {
    if (entry.plane && !surface.has(entry.plane)) surface.set(entry.plane, entry.depth);
  }
  const depthOf = (entry: { plane: string | null; depth: number }) => (entry.plane ? surface.get(entry.plane) ?? entry.depth : entry.depth);
  const items = entries
    .map((entry, order) => ({ entry, order }))
    .sort((a, b) => (layerOf(a.entry.item) - layerOf(b.entry.item)) || (depthOf(a.entry) - depthOf(b.entry)) || (a.order - b.order))
    .map((each) => each.entry.item);
  const floorBox = built.floor ? boxOf(applyFit(fit, project(built.floor.points, camera))) : null;

  return {
    scene, room, material, camera, aspect,
    sheet: { width: input.width, height: input.height },
    items,
    art: holder.item as PlaneItem,
    floorAt: floorBox ? Math.round(floorBox.y0) : null,
    glass: Boolean(built.glass),
    wrapColour: mixRgb(room.wall, material.rgb, 0.45),
    unit: fit.unit,
  };
}

/**
 * The photograph's own shape: the sheet the product is composed on, at the chosen
 * long edge. Kept separate from the design's aspect because a framed print on a
 * portrait wall is still a portrait picture.
 */
export function sheetFor(scene: MockupScene, sizeId: string): { width: number; height: number } {
  const edge = sizeById(sizeId).edge;
  const ratio = aspectById(scene.sheet).ratio;
  return ratio >= 1
    ? { width: edge, height: Math.round(edge / ratio) }
    : { width: Math.round(edge * ratio), height: edge };
}

/**
 * How large the design actually appears inside the render. Reported in inches at a
 * chosen pixel density, measured off the projected face rather than guessed from the
 * export size, which is the number a seller can act on.
 */
export function faceReach(plan: ScenePlan, ppi = 300): { width: number; height: number; share: number } {
  const box = boxOf(plan.art.points);
  const width = Math.round(((box.x1 - box.x0) / ppi) * 10) / 10;
  const height = Math.round(((box.y1 - box.y0) / ppi) * 10) / 10;
  const share = Math.round(((box.x1 - box.x0) * (box.y1 - box.y0)) / (plan.sheet.width * plan.sheet.height) * 100);
  return { width, height, share };
}
