/**
 * Local prompt-to-vector engine.
 *
 * The prompt is parsed into a subject, a palette and a composition. Geometry is
 * drawn locally with cubic paths, so the EPS/SVG/AI generators work offline and
 * no third-party image service can silently replace the requested subject.
 */
import { mulberry32, type Rng } from '../lib/random';
import { parseColour, type VectorDoc, type VectorShape } from './vector';
import { pathBounds, rotatePath, scalePath, translatePath } from './vectorGeometry';
import { SUBJECT_SPECS, matchSubject, type SubjectSpec } from './subjectSpecs';
import { composePerson, isPortraitPrompt, personLead, personNamed } from './personFigure';
import { composeCreature, creatureKind } from './creatureFigure';

export type VectorStyle =
  | 'auto'
  | 'emblem'
  | 'botanical'
  | 'isometric'
  | 'celestial'
  | 'ribbon'
  | 'terrain'
  | 'poster'
  | 'pattern';

/**
 * How the artwork is repeated around the artboard. `mirror` is a left/right
 * pair, `radial-n` is n-fold rotational repetition. Applied by `arrangeSymmetry`
 * once the winning document exists, not while the composition is being built.
 */
export type VectorSymmetry = 'none' | 'mirror' | 'radial-3' | 'radial-4' | 'radial-6' | 'radial-8';

export const SYMMETRY_OPTIONS: { value: VectorSymmetry; label: string }[] = [
  { value: 'none', label: 'Single artwork' },
  { value: 'mirror', label: 'Mirror pair' },
  { value: 'radial-3', label: 'Radial 3' },
  { value: 'radial-4', label: 'Radial 4' },
  { value: 'radial-6', label: 'Radial 6' },
  { value: 'radial-8', label: 'Radial 8' },
];

export interface PromptVectorOptions {
  prompt: string;
  width: number;
  height: number;
  colors?: number;
  detail?: number;
  seed?: number;
  background?: boolean;
  style?: VectorStyle;
  /** Brand HEX values or a `PALETTE_PRESETS` list, in any order. Empty keeps the prompt palette. */
  palette?: string[];
  /**
   * Which alternate to draw. The composers pick a frame, a horizon and a tile
   * pitch from the seed; `variant` steps that ladder, so candidate 0 is the
   * layout the seed chose and each later candidate is a different one rather
   * than the same artwork redrawn. Omitted or 0 keeps the base layout.
   */
  variant?: number;
}

interface Point {
  x: number;
  y: number;
}

type Motif = 'person' | 'cat' | 'dog' | 'fox' | 'bird' | 'flower' | 'leaf' | 'monstera' | 'eucalyptus' | 'mountain' | 'wave' | 'tree' | 'city' | 'house' | 'rocket' | 'car' | 'boat' | 'plane' | 'coffee' | 'camera' | 'fish' | 'whale' | 'butterfly' | 'heart' | 'star' | 'sun' | 'bottle' | 'music' | 'robot' | 'book' | 'balloon' | 'cactus' | 'carrot' | 'wheat' | 'cloud' | 'rain' | 'snow' | 'cart' | 'bag' | 'truck' | 'wallet' | 'chat' | 'bell' | 'dumbbell' | 'bicycle' | 'surfboard' | 'rollingpin' | 'bee' | 'palm' | 'lotus' | 'cocoa' | 'razor' | 'comb' | 'headphones' | 'globe' | 'pin' | 'lightning' | 'plate' | 'fork' | 'knife' | 'glass' | 'pepper' | 'pencil' | 'cheese' | 'mask' | 'castle' | 'rooster' | 'meditation' | 'atom' | 'compass' | 'bear' | 'elephant' | 'penguin' | 'camel' | 'volcano' | 'anchor' | 'telephone' | 'turbine' | 'train' | 'subway' | 'skier' | 'climber' | 'sandal' | 'workbench' | 'pizza' | 'sushi' | 'icecream' | 'recordplayer' | 'controller' | 'brunch' | 'dinosaur' | 'reindeer' | 'horse' | 'croissant' | 'abstract' | 'owl' | 'hummingbird' | 'eagle' | 'sunflower' | 'hibiscus' | 'mushroom' | 'fern' | 'coral' | 'moon' | 'clock' | 'calendar' | 'umbrella' | 'lamp' | 'armchair' | 'scissors' | 'palette' | 'microscope' | 'telescope' | 'key' | 'envelope' | 'teapot' | 'basket' | 'laurel' | 'sunburst' | 'face' | 'lighthouse' | 'beer' | 'jar' | 'planet' | 'flask' | 'notebook' | 'cutlery' | 'pumpkin' | 'pine tree' | 'holly' | 'ornament' | 'starfruit' | 'cherry blossom' | 'sakura' | 'bamboo' | 'vine' | 'ivy' | 'magnolia' | 'orchid' | 'lavender' | 'dahlia' | 'poppy' | 'jasmine' | 'dandelion' | 'acorn' | 'walnut' | 'olive branch' | 'lemon' | 'lime' | 'strawberry' | 'blueberry' | 'watermelon' | 'avocado' | 'tomato' | 'eggplant' | 'broccoli' | 'spinach' | 'ginger' | 'vanilla' | 'cinnamon' | 'turmeric' | 'chef' | 'pirate' | 'knight' | 'samurai' | 'wizard' | 'viking' | 'mermaid' | 'unicorn' | 'dragon' | 'phoenix' | 'centaur' | 'mandala' | 'geometric' | 'hexagon' | 'triangle cluster' | 'circle pack' | 'diamond' | 'zigzag border' | 'fractal' | 'rune' | 'tattoo design' | 'henna' | 'knotwork' | 'celtic knot' | 'tapestry' | 'embroidery' | 'origami' | 'paper crane' | 'lantern float' | 'fireworks';

const TAU = Math.PI * 2;

function n(value: number): string {
  return (Math.round(value * 100) / 100).toString();
}

function circle(cx: number, cy: number, r: number): string {
  const k = 0.5522847498 * r;
  return `M${n(cx - r)} ${n(cy)}C${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)}C${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)}C${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)}C${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)}Z`;
}

function ellipse(cx: number, cy: number, rx: number, ry: number, rotation = 0): string {
  const k = 0.5522847498;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const p = (x: number, y: number) => `${n(cx + x * cos - y * sin)} ${n(cy + x * sin + y * cos)}`;
  // Four tangent-continuous cubics. The 36-segment polygon this replaces left
  // visible facets on every body part, shadow and petal in the artwork and
  // made each shape carry eight times as many anchors as a professional file.
  return `M${p(rx, 0)}C${p(rx, ry * k)} ${p(rx * k, ry)} ${p(0, ry)}C${p(-rx * k, ry)} ${p(-rx, ry * k)} ${p(-rx, 0)}C${p(-rx, -ry * k)} ${p(-rx * k, -ry)} ${p(0, -ry)}C${p(rx * k, -ry)} ${p(rx, -ry * k)} ${p(rx, 0)}Z`;
}

function poly(points: { x: number; y: number }[]): string {
  return `${points.map((point, index) => `${index === 0 ? 'M' : 'L'}${n(point.x)} ${n(point.y)}`).join(' ')}Z`;
}

/**
 * Catmull-Rom spline through the given anchors, emitted as cubic segments so
 * organic bodies keep tangent continuity instead of the faceted joins a `poly`
 * outline produces. `tension` of 1 reproduces the uniform spline; lower values
 * flatten the curve toward the chords.
 */
function curvePath(points: { x: number; y: number }[], closed = true, tension = 1): string {
  if (points.length < 2) return points.length ? `M${n(points[0].x)} ${n(points[0].y)}Z` : '';
  const at = (index: number) =>
    points[closed ? (index + points.length) % points.length : Math.max(0, Math.min(points.length - 1, index))];
  const k = tension / 6;
  const segments = closed ? points.length : points.length - 1;
  let d = `M${n(points[0].x)} ${n(points[0].y)}`;
  for (let index = 0; index < segments; index++) {
    const p0 = at(index - 1);
    const p1 = at(index);
    const p2 = at(index + 1);
    const p3 = at(index + 2);
    d += `C${n(p1.x + (p2.x - p0.x) * k)} ${n(p1.y + (p2.y - p0.y) * k)} ${n(p2.x - (p3.x - p1.x) * k)} ${n(p2.y - (p3.y - p1.y) * k)} ${n(p2.x)} ${n(p2.y)}`;
  }
  return `${d}${closed ? 'Z' : ''}`;
}

function rounded(x: number, y: number, w: number, h: number, radius: number): string {
  const r = Math.min(radius, w / 2, h / 2);
  const k = r * 0.5522847;
  return `M${n(x + r)} ${n(y)}L${n(x + w - r)} ${n(y)}C${n(x + w - r + k)} ${n(y)} ${n(x + w)} ${n(y + r - k)} ${n(x + w)} ${n(y + r)}L${n(x + w)} ${n(y + h - r)}C${n(x + w)} ${n(y + h - r + k)} ${n(x + w - r + k)} ${n(y + h)} ${n(x + w - r)} ${n(y + h)}L${n(x + r)} ${n(y + h)}C${n(x + r - k)} ${n(y + h)} ${n(x)} ${n(y + h - r + k)} ${n(x)} ${n(y + h - r)}L${n(x)} ${n(y + r)}C${n(x)} ${n(y + r - k)} ${n(x + r - k)} ${n(y)} ${n(x + r)} ${n(y)}Z`;
}

function star(cx: number, cy: number, outer: number, inner: number, points = 5): string {
  const path: { x: number; y: number }[] = [];
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i / (points * 2)) * TAU;
    path.push({ x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
  }
  return poly(path);
}

function heart(cx: number, cy: number, size: number): string {
  return `M${n(cx)} ${n(cy + size * 0.34)}C${n(cx - size * 0.72)} ${n(cy - size * 0.1)} ${n(cx - size * 0.5)} ${n(cy - size * 0.62)} ${n(cx - size * 0.16)} ${n(cy - size * 0.52)}C${n(cx - size * 0.05)} ${n(cy - size * 0.48)} ${n(cx)} ${n(cy - size * 0.38)} ${n(cx)} ${n(cy - size * 0.3)}C${n(cx)} ${n(cy - size * 0.38)} ${n(cx + size * 0.05)} ${n(cy - size * 0.48)} ${n(cx + size * 0.16)} ${n(cy - size * 0.52)}C${n(cx + size * 0.5)} ${n(cy - size * 0.62)} ${n(cx + size * 0.72)} ${n(cy - size * 0.1)} ${n(cx)} ${n(cy + size * 0.34)}Z`;
}

const PALETTES: Record<string, string[]> = {
  ink: ['#151a18', '#f6f2e8', '#2f6b52', '#cfe0d5', '#8a9a91'],
  sage: ['#1d2a24', '#f4efe3', '#5e8f73', '#d7c9a7', '#2f6b52'],
  sunset: ['#2b1b2e', '#ffe8c2', '#ef7c4d', '#c94c5b', '#7a3d68'],
  ocean: ['#071d2b', '#e8f4f2', '#2c8c99', '#7cc6bd', '#123f56'],
  forest: ['#10241b', '#eef0df', '#3f6b45', '#a7b98a', '#d3a54d'],
  mono: ['#111312', '#f4f1e9', '#6d716c', '#c8c6bf', '#2b2f2c'],
  candy: ['#291b33', '#fff1f2', '#f27a9b', '#8f6cf2', '#ffc857'],
  earth: ['#2c2119', '#f1e7d6', '#a7653d', '#d8b07a', '#5f6b4d'],
  space: ['#090d1c', '#eef1ff', '#5b6cff', '#c26bff', '#f3b34c'],
  sunflower: ['#3a2a16', '#fdf3d8', '#e8b23a', '#d9773f', '#5b4636'],
  honey: ['#2c2119', '#fbf3da', '#e8b23a', '#b46a3c', '#7a8b5a'],
};

const PALETTE_LABELS: Record<string, string> = {
  ink: 'Ink',
  sage: 'Sage',
  sunset: 'Sunset',
  ocean: 'Ocean',
  forest: 'Forest',
  mono: 'Monochrome',
  candy: 'Candy',
  earth: 'Earth',
  space: 'Space',
  sunflower: 'Sunflower',
  honey: 'Honey',
};

/** The colour stories the generator can be told to use instead of reading the prompt. */
export const PALETTE_PRESETS: { value: string; label: string; colours: string[] }[] = Object.keys(PALETTES).map(
  (key) => ({ value: key, label: PALETTE_LABELS[key] ?? key, colours: [...PALETTES[key]] }),
);

const COLORS: { names: string[]; color: string }[] = [
  { names: ['red', 'crimson', 'ruby', 'scarlet', 'cherry', 'cardinal', 'vermilion'], color: '#c94c5b' },
  { names: ['orange', 'amber', 'terracotta', 'rust', 'burnt orange', 'copper', 'pumpkin'], color: '#d9773f' },
  { names: ['yellow', 'gold', 'mustard', 'butter', 'honey', 'saffron', 'brass', 'champagne', 'ochre'], color: '#d9ad3f' },
  { names: ['green', 'sage', 'olive', 'moss', 'matcha'], color: '#4f7a5a' },
  { names: ['teal', 'turquoise', 'cyan'], color: '#2c8c99' },
  { names: ['blue', 'cobalt', 'sapphire', 'electric blue'], color: '#355c9a' },
  { names: ['purple', 'violet', 'plum', 'amethyst'], color: '#74508f' },
  { names: ['pink', 'rose', 'blush', 'fuchsia', 'magenta'], color: '#d37893' },
  { names: ['brown', 'coffee', 'wood', 'chocolate', 'cocoa', 'kraft', 'caramel', 'sepia'], color: '#8a5a3b' },
  { names: ['black', 'monochrome', 'noir', 'charcoal', 'ink', 'onyx'], color: '#191b19' },
  { names: ['coral', 'salmon', 'peach'], color: '#e2725b' },
  { names: ['navy', 'indigo', 'denim'], color: '#1f3a5f' },
  { names: ['cream', 'ivory', 'beige', 'oat', 'parchment'], color: '#efe6d2' },
  { names: ['burgundy', 'maroon', 'wine'], color: '#6b1f2a' },
  { names: ['emerald', 'jade', 'mint'], color: '#1f6b52' },
  { names: ['lilac', 'lavender', 'mauve'], color: '#b39ddb' },
  { names: ['sky', 'azure', 'cerulean'], color: '#7ec8e3' },
  { names: ['white', 'snow', 'chalk'], color: '#f7f4ea' },
];

const SUBJECTS: { motif: Motif; words: string[] }[] = [
  { motif: 'owl', words: ['owl', 'owls', 'hoot'] },
  { motif: 'hummingbird', words: ['hummingbird', 'humming bird', 'colibri'] },
  { motif: 'eagle', words: ['eagle', 'hawk', 'falcon', 'raptor'] },
  { motif: 'sunflower', words: ['sunflower', 'sun flower', 'helianthus'] },
  { motif: 'hibiscus', words: ['hibiscus', 'hollyhock'] },
  { motif: 'mushroom', words: ['mushroom', 'mushrooms', 'toadstool', 'fungi', 'fungus'] },
  { motif: 'fern', words: ['fern', 'ferns', 'frond', 'fronds'] },
  { motif: 'eucalyptus', words: ['eucalyptus', 'eucalypt', 'gum leaves', 'gum tree'] },
  { motif: 'monstera', words: ['monstera', 'split leaf', 'swiss cheese plant'] },
  { motif: 'coral', words: ['coral', 'reef', 'anemone'] },
  { motif: 'moon', words: ['moon', 'crescent', 'lunar', 'moonlight'] },
  { motif: 'clock', words: ['clock', 'watch', 'timepiece', 'hour'] },
  { motif: 'calendar', words: ['calendar', 'planner', 'schedule', 'agenda'] },
  { motif: 'umbrella', words: ['umbrella', 'parasol', 'raincoat'] },
  { motif: 'lamp', words: ['lamp', 'lantern', 'lighting', 'table light'] },
  { motif: 'armchair', words: ['armchair', 'chair', 'sofa', 'couch', 'furniture'] },
  { motif: 'scissors', words: ['scissors', 'scissor', 'shears', 'tailor'] },
  { motif: 'palette', words: ['palette', 'paint palette', 'paintbrush', 'art supply', 'artist'] },
  { motif: 'microscope', words: ['microscope', 'microbiology', 'laboratory', 'lab coat'] },
  { motif: 'telescope', words: ['telescope', 'stargazing', 'astronomy', 'observatory'] },
  { motif: 'key', words: ['key', 'keys', 'keyhole', 'unlock'] },
  { motif: 'envelope', words: ['envelope', 'letter', 'mail', 'email', 'postcard'] },
  { motif: 'teapot', words: ['teapot', 'tea pot', 'kettle', 'teacup'] },
  { motif: 'basket', words: ['basket', 'picnic', 'hamper'] },
  { motif: 'laurel', words: ['laurel', 'wreath', 'olive branch', 'victory'] },
  { motif: 'sunburst', words: ['sunburst', 'sun burst', 'rays', 'art deco sun'] },
  { motif: 'face', words: ['deco face', 'abstract face', 'face study', 'visage'] },
  { motif: 'lighthouse', words: ['lighthouse', 'light house', 'beacon'] },
  { motif: 'beer', words: ['beer', 'ale', 'brewery', 'pint', 'pub', 'lager'] },
  { motif: 'jar', words: ['jar', 'honey jar', 'honey pot', 'preserve', 'jam'] },
  { motif: 'planet', words: ['planet', 'saturn', 'jupiter', 'world globe', 'ringed planet'] },
  { motif: 'cat', words: ['cat', 'kitten', 'feline', 'tiger', 'lion', 'leopard', 'panther'] },
  { motif: 'dog', words: ['dog', 'puppy', 'canine', 'wolf', 'husky', 'groomer', 'grooming'] },
  { motif: 'fox', words: ['fox', 'vixen'] },
  { motif: 'bird', words: ['bird', 'parrot', 'crow', 'swan', 'flamingo', 'peacock', 'sparrow', 'robin'] },
  { motif: 'flower', words: ['flower', 'rose', 'blossom', 'daisy', 'floral', 'botanical', 'bloom', 'bouquet', 'peony', 'tulip', 'garden', 'rooftop', 'terrace', 'patio'] },
  { motif: 'leaf', words: ['leaf', 'plant', 'fern', 'oak', 'maple', 'foliage', 'branch', 'monstera', 'tropical', 'jungle'] },
  { motif: 'tree', words: ['tree', 'forest', 'woods', 'autumn', 'trail', 'orchard'] },
  { motif: 'mountain', words: ['mountain', 'hill', 'peak', 'alps', 'himalaya'] },
  { motif: 'wave', words: ['wave', 'ocean wave', 'sea', 'beach', 'coast', 'tide', 'seascape'] },
  { motif: 'city', words: ['city', 'skyline', 'building', 'architecture', 'town', 'street'] },
  { motif: 'house', words: ['house', 'home', 'cottage', 'cabin', 'hut', 'villa'] },
  { motif: 'boat', words: ['boat', 'ship', 'sail', 'yacht', 'canoe', 'harbour', 'harbor', 'ferry', 'rowboat', 'kayak', 'punt', 'speedboat', 'tugboat'] },
  { motif: 'plane', words: ['plane', 'airplane', 'aircraft', 'jet', 'flight', 'airline'] },
  { motif: 'bottle', words: ['bottle', 'perfume', 'wine bottle', 'cosmetic', 'skincare', 'serum', 'vase', 'pottery', 'ceramic'] },
  { motif: 'flask', words: ['flask', 'erlenmeyer', 'chemistry', 'test tube', 'beaker', 'lab glass'] },
  { motif: 'music', words: ['music', 'guitar', 'note', 'song', 'concert', 'sound', 'audio'] },
  { motif: 'robot', words: ['robot', 'android', 'machine', 'bot', 'automation'] },
  { motif: 'book', words: ['book', 'bookstore', 'bookshop', 'library', 'read', 'publish', 'novel'] },
  { motif: 'notebook', words: ['notebook', 'journal', 'stationery', 'notepad', 'planner', 'sketchbook'] },
  { motif: 'pencil', words: ['pencil', 'pen', 'stationery', 'calligraphy', 'writing'] },
  { motif: 'cheese', words: ['cheese', 'dairy', 'cheddar', 'gouda'] },
  { motif: 'mask', words: ['theatre', 'theater', 'drama', 'comedy', 'tragedy', 'masquerade'] },
  { motif: 'castle', words: ['castle', 'fortress', 'palace', 'medieval', 'keep', 'citadel'] },
  { motif: 'rooster', words: ['rooster', 'chicken', 'hen', 'poultry', 'cock'] },
  { motif: 'meditation', words: ['meditation', 'meditating', 'yoga', 'meditate', 'mindfulness', 'zen'] },
  { motif: 'atom', words: ['atom', 'molecule', 'physics', 'science', 'laboratory'] },
  { motif: 'compass', words: ['compass', 'navigation', 'bearing', 'nautical'] },
  { motif: 'bear', words: ['bear', 'grizzly', 'panda', 'polar bear'] },
  { motif: 'dinosaur', words: ['dinosaur', 'dino', 't-rex', 'trex', 'stegosaurus', 'jurassic'] },
  { motif: 'reindeer', words: ['reindeer', 'caribou', 'stag', 'moose'] },
  { motif: 'horse', words: ['horse', 'pony', 'stallion', 'mare', 'equestrian', 'cowboy', 'jockey'] },
  { motif: 'elephant', words: ['elephant', 'tusker', 'pachyderm', 'african elephant'] },
  { motif: 'penguin', words: ['penguin', 'penguins', 'emperor penguin', 'rookery'] },
  { motif: 'camel', words: ['camel', 'camels', 'dromedary', 'caravan'] },
  { motif: 'volcano', words: ['volcano', 'volcanic', 'eruption', 'erupting', 'lava'] },
  { motif: 'anchor', words: ['anchor', 'anchored', 'mooring', 'shipwreck'] },
  { motif: 'telephone', words: ['telephone', 'phone', 'rotary', 'switchboard', 'handset'] },
  { motif: 'turbine', words: ['turbine', 'turbines', 'windmill', 'wind farm'] },
  { motif: 'train', words: ['train', 'locomotive', 'steam engine', 'railway', 'viaduct', 'boxcar'] },
  { motif: 'subway', words: ['subway', 'metro', 'underground', 'transit', 'tram'] },
  { motif: 'skier', words: ['skier', 'skiing', 'ski', 'piste', 'snowboarder'] },
  { motif: 'climber', words: ['climber', 'climbing', 'bouldering', 'mountaineer', 'granite wall'] },
  { motif: 'sandal', words: ['sandal', 'flip flop', 'footwear', 'espadrille'] },
  { motif: 'workbench', words: ['workbench', 'woodworking', 'carpentry', 'carpenter', 'hand tool', 'workshop', 'toolbox'] },
  { motif: 'pizza', words: ['pizza', 'pepperoni', 'margherita'] },
  { motif: 'sushi', words: ['sushi', 'maki', 'nigiri', 'sashimi', 'uramaki', 'poke bowl'] },
  { motif: 'icecream', words: ['ice cream', 'gelato', 'icecream', 'popsicle', 'scoop'] },
  { motif: 'recordplayer', words: ['record player', 'vinyl', 'turntable', 'gramophone', 'dj booth'] },
  { motif: 'controller', words: ['game controller', 'controller', 'joystick', 'gamepad', 'video game', 'arcade'] },
  { motif: 'brunch', words: ['brunch', 'breakfast', 'flat lay', 'flatlay', 'fried egg', 'pancake', 'waffle', 'toast', 'table spread'] },
  { motif: 'croissant', words: ['croissant', 'pastry', 'bakery', 'baguette', 'bread'] },
  { motif: 'rocket', words: ['rocket', 'astronaut', 'cosmos', 'launch', 'spacecraft'] },
  { motif: 'car', words: ['car', 'vehicle', 'auto', 'sedan', 'road'] },
  { motif: 'coffee', words: ['coffee', 'cup', 'tea', 'cafe', 'mug', 'bean', 'beans', 'roast', 'roasted', 'espresso', 'barista'] },
  { motif: 'camera', words: ['camera', 'photo', 'lens', 'film'] },
  { motif: 'fish', words: ['fish', 'shark', 'aquarium', 'trout', 'salmon', 'koi', 'goldfish', 'carp'] },
  { motif: 'whale', words: ['whale', 'dolphin', 'orca', 'narwhal'] },
  { motif: 'butterfly', words: ['butterfly', 'moth', 'insect'] },
  { motif: 'heart', words: ['heart', 'love', 'romance', 'valentine'] },
  { motif: 'star', words: ['star', 'celestial', 'galaxy', 'moon', 'comet', 'constellation'] },
  { motif: 'sun', words: ['sun', 'sunrise', 'sunset', 'solar', 'summer'] },
  { motif: 'balloon', words: ['balloon', 'aerostat', 'airship', 'dirigible'] },
  { motif: 'cactus', words: ['cactus', 'cacti', 'succulent', 'saguaro', 'agave'] },
  { motif: 'carrot', words: ['carrot', 'vegetable', 'produce', 'farmers market', 'harvest', 'veggie'] },
  { motif: 'pepper', words: ['chili', 'chilli', 'pepper', 'sriracha', 'hot sauce', 'capsicum'] },
  { motif: 'wheat', words: ['wheat', 'grain', 'barley', 'rye', 'cereal', 'bakery', 'bread', 'croissant', 'baguette', 'pretzel', 'sourdough', 'pastry'] },
  { motif: 'cloud', words: ['cloud', 'cloudy', 'overcast'] },
  { motif: 'rain', words: ['rain', 'rainy', 'storm', 'drizzle'] },
  { motif: 'snow', words: ['snow', 'snowflake', 'winter', 'frost'] },
  { motif: 'cart', words: ['cart', 'shopping cart', 'basket'] },
  { motif: 'bag', words: ['shopping bag', 'tote', 'bag'] },
  { motif: 'truck', words: ['truck', 'delivery', 'shipping', 'van'] },
  { motif: 'wallet', words: ['wallet', 'payment', 'credit card'] },
  { motif: 'chat', words: ['chat', 'message', 'conversation', 'comment'] },
  { motif: 'bell', words: ['bell', 'notification'] },
  { motif: 'dumbbell', words: ['dumbbell', 'barbell', 'weight', 'weights', 'fitness'] },
  { motif: 'bicycle', words: ['bicycle', 'bike', 'cycling'] },
  { motif: 'surfboard', words: ['surfboard', 'surf', 'surfing'] },
  { motif: 'rollingpin', words: ['rolling pin', 'bake', 'baking', 'pastry'] },
  { motif: 'bee', words: ['bee', 'honey', 'honeybee'] },
  { motif: 'palm', words: ['palm', 'palm tree'] },
  { motif: 'lotus', words: ['lotus', 'water lily'] },
  { motif: 'cocoa', words: ['cocoa', 'chocolate', 'cacao'] },
  { motif: 'razor', words: ['razor', 'shave', 'barber', 'barbershop'] },
  { motif: 'comb', words: ['comb', 'hair'] },
  { motif: 'headphones', words: ['headphone', 'headphones', 'earbuds'] },
  { motif: 'globe', words: ['globe', 'world', 'earth', 'international'] },
  { motif: 'pin', words: ['location pin', 'map pin', 'pin', 'location', 'marker'] },
  { motif: 'lightning', words: ['lightning', 'bolt', 'thunder', 'energy', 'power'] },
  { motif: 'plate', words: ['plate', 'dish', 'menu'] },
  { motif: 'cutlery', words: ['fork and knife', 'knife and fork', 'cutlery', 'silverware', 'flatware'] },
  { motif: 'fork', words: ['fork', 'utensil'] },
  { motif: 'knife', words: ['knife', 'blade', 'chef knife', 'kitchen knife'] },
  { motif: 'glass', words: ['glass', 'wine glass', 'wineglass', 'wine goblet', 'goblet', 'cocktail', 'drink'] },
  // Seasonal & Holiday
  { motif: 'pumpkin', words: ['halloween', 'pumpkin', 'jack o lantern', 'scarecrow', 'fall', 'autumn harvest', 'october'] },
  { motif: 'pine tree', words: ['pine', 'evergreen', 'conifer', 'christmas tree', 'fir', 'spruce', 'holiday', 'christmas forest', 'yule', 'winter wonderland'] },
  { motif: 'holly', words: ['holly', 'mistletoe', 'berry branch', 'christmas greenery', 'festive wreath'] },
  { motif: 'ornament', words: ['ornament', 'bauble', 'tinsel', 'gingerbread house', 'santa', 'snowman', 'elf'] },
  // Japanese & Eastern Botanical
  { motif: 'cherry blossom', words: ['sakura', 'cherry blossom', 'flowering cherry', 'japan floral'] },
  { motif: 'bamboo', words: ['bamboo', 'shoot', 'asia garden', 'zen bamboo'] },
  { motif: 'vine', words: ['vine', 'grape vine', 'wisteria', 'ivy trail', 'climbing plant', 'vineyard'] },
  { motif: 'ivy', words: ['ivy', 'pothos', 'english ivy', 'trailing foliage'] },
  { motif: 'magnolia', words: ['magnolia', 'tulip tree', 'southern magnolia', 'magnolia leaf'] },
  { motif: 'orchid', words: ['orchid', 'phalaenopsis', 'cattleya', 'exotic flower', 'tropical bloom'] },
  { motif: 'lavender', words: ['lavender', 'lilac bush', 'provence', 'herb garden'] },
  { motif: 'dahlia', words: ['dahlia', 'anemone flower', 'gerbera', 'garden flower'] },
  { motif: 'poppy', words: ['poppy', 'red poppy', 'field of flowers', 'remembrance'] },
  { motif: 'jasmine', words: ['jasmine', 'star jasmine', 'night blooming', 'aromatic flower'] },
  { motif: 'dandelion', words: ['dandelion', 'puff', 'wish', 'meadow'] },
  // Produce & Food
  { motif: 'lemon', words: ['lemon', 'citrus', 'limoncello', ' Meyer lemon', 'citrus slice'] },
  { motif: 'lime', words: ['lime', 'key lime', 'citrus wheel', 'tart'] },
  { motif: 'strawberry', words: ['strawberry', 'berry basket', 'summer fruit', 'jam making'] },
  { motif: 'blueberry', words: ['blueberry', 'berries', 'foraged berries', 'mixed berries'] },
  { motif: 'watermelon', words: ['watermelon', 'summer picnic', 'melon slice'] },
  { motif: 'avocado', words: ['avocado', 'guacamole', 'superfood', 'health food'] },
  { motif: 'tomato', words: ['tomato', 'heirloom tomato', 'vine tomato', 'cherry tomato'] },
  { motif: 'eggplant', words: ['eggplant', 'aubergine', 'mediterranean vegetable'] },
  { motif: 'broccoli', words: ['broccoli', 'brussels sprout', 'kale', 'leafy green'] },
  { motif: 'spinach', words: ['spinach', 'arugula', 'lettuce head', 'green leaf'] },
  { motif: 'ginger', words: ['ginger', 'ginger root', 'fresh ginger', 'asian ingredient'] },
  { motif: 'vanilla', words: ['vanilla', 'vanilla bean', 'dessert ingredient', 'flavour'] },
  { motif: 'cinnamon', words: ['cinnamon', 'cassia', 'spice bundle', 'warm spice', 'cooking spice'] },
  { motif: 'turmeric', words: ['turmeric', 'golden root', 'curry powder', 'golden milk'] },
  // Characters & Figures
  { motif: 'chef', words: ['chef', 'cook', 'baker figure', 'pastry chef', 'restaurant staff'] },
  { motif: 'pirate', words: ['pirate', 'corsair', 'ship captain', 'treasure'] },
  { motif: 'knight', words: ['knight', 'crusader', 'paladin', 'armour', 'sword fight'] },
  { motif: 'samurai', words: ['samurai', 'warrior', 'bushido', 'katana'] },
  { motif: 'wizard', words: ['wizard', 'mage', 'sorcerer', 'witch', 'magic wand'] },
  { motif: 'viking', words: ['viking', 'norse', 'shield wall', 'longship'] },
  { motif: 'mermaid', words: ['mermaid', 'sea maiden', 'triton', 'aquatic nymph'] },
  { motif: 'unicorn', words: ['unicorn', 'mythic horse', 'magical creature', 'sparkle'] },
  { motif: 'dragon', words: ['dragon', 'wyrm', 'fire breather', 'eastern dragon', 'winged serpent'] },
  { motif: 'phoenix', words: ['phoenix', 'rising bird', 'immortal flame', 'rebirth'] },
  { motif: 'centaur', words: ['centaur', 'minotaur', 'mythological hybrid'] },
  // Decorative Patterns
  { motif: 'mandala', words: ['mandala', 'lotus mandala', 'spiritual pattern', 'zentangle'] },
  { motif: 'geometric', words: ['geometric', 'tessellation', 'mosaic', 'geometric pattern', 'geometry art', 'abstract shapes'] },
  { motif: 'hexagon', words: ['hexagon', 'honeycomb', 'bee cell', 'structural grid'] },
  { motif: 'diamond', words: ['diamond', 'rhombus', 'jewel cut', 'gem shape'] },
  { motif: 'zigzag border', words: ['zigzag', 'chevron border', 'stepped edge', 'arrow band'] },
  { motif: 'fractal', words: ['fractal', 'self-similar', 'recursive art', 'sierpinski'] },
  { motif: 'rune', words: ['rune', 'nordic symbol', 'ancient script', 'pagan mark'] },
  { motif: 'tattoo design', words: ['tattoo', 'flash tattoo', 'traditional tattoo', 'new school tattoo'] },
  { motif: 'henna', words: ['henna', 'mehndi', 'indian mehndi', 'body art'] },
  { motif: 'knotwork', words: ['knotwork', 'interlace', 'decorative knot', 'braided art'] },
  { motif: 'celtic knot', words: ['celtic knot', 'irish knot', 'tribal knot', 'dara knot'] },
  { motif: 'tapestry', words: ['tapestry', 'weaving', 'textile pattern', 'wall hanging'] },
  { motif: 'embroidery', words: ['embroidery', 'cross stitch', 'crewel work', 'needle art'] },
  { motif: 'origami', words: ['origami', 'folding art', 'paper folding', 'kirigami'] },
  { motif: 'paper crane', words: ['paper crane', 'origami bird', 'peace symbol'] },
  { motif: 'lantern float', words: ['lantern float', 'sky lantern', 'floating lantern', 'loy krathong'] },
  { motif: 'fireworks', words: ['fireworks', 'firework display', 'celebration sparks', 'burst light'] },
];

function keyword(text: string, words: string[]): boolean {
  return words.some((word) => new RegExp(`(^|[^a-z])${word}(s|es)?([^a-z]|$)`, 'i').test(text));
}

/** Earliest matching word, preferring the longest word at that position. */
function matchInfo(text: string, words: string[]): { index: number; length: number } | null {
  let best: { index: number; length: number } | null = null;
  for (const word of words) {
    const match = new RegExp(`(^|[^a-z])${word}(s|es)?([^a-z]|$)`, 'i').exec(text);
    if (!match) continue;
    if (!best || match.index < best.index || (match.index === best.index && word.length > best.length)) {
      best = { index: match.index, length: word.length };
    }
  }
  return best;
}

function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

/**
 * One choice from a short list of art-direction options, fixed by the seed.
 *
 * The composers place a badge frame, a horizon or a tile grid the same way for
 * every candidate, so six explorations of one prompt were the same drawing six
 * times. Each pick is a value a designer would genuinely choose (the frame is
 * one of the four the branch draws well), and it is a pure function of the
 * seed, so a prompt + seed pair still rebuilds exactly one artwork.
 */
function layoutPick(seed: number, salt: number, options: number, variant = 0): number {
  return hash(`${seed >>> 0}:${salt}:${variant}`) % options;
}

const PALETTE_COMBOS: { words: string[]; palette: string[] }[] = [
  { words: ['sage', 'cream', 'botanical', 'eucalyptus', 'olive'], palette: ['#26362d', '#f5f1e6', '#7e9b82', '#c9d4b7', '#b18a58'] },
  { words: ['earth', 'terracotta', 'desert', 'clay', 'sand', 'dune'], palette: PALETTES.earth },
  { words: ['space', 'cosmos', 'galaxy', 'astronaut', 'night'], palette: PALETTES.space },
  { words: ['ocean', 'sea', 'beach', 'coast', 'wave'], palette: PALETTES.ocean },
  { words: ['forest', 'tree', 'jungle', 'leaf', 'nature'], palette: PALETTES.forest },
  { words: ['volcano', 'lava', 'eruption', 'erupting', 'magma', 'ember'], palette: PALETTES.sunset },
  { words: ['sunflower', 'marigold'], palette: PALETTES.sunflower },
  { words: ['bee', 'honey', 'honeycomb', 'beekeeping'], palette: PALETTES.honey },
  { words: ['golden hour'], palette: PALETTES.sunset },
  { words: ['sunset', 'sunrise', 'dusk'], palette: PALETTES.sunset },
  { words: ['pastel', 'candy', 'playful', 'pink'], palette: PALETTES.candy },
  { words: ['minimal', 'monochrome', 'black', 'white', 'noir'], palette: PALETTES.mono },
  { words: ['retro', 'vintage', 'festival', 'heritage'], palette: PALETTES.earth },
  { words: ['premium', 'luxury', 'award', 'elegant'], palette: ['#241a20', '#f6efe2', '#9a2f45', '#c9a45c', '#5f6b4d'] },
  { words: ['primary colors', 'primary colours', 'bauhaus'], palette: ['#17181a', '#f5f0e4', '#d94b45', '#e6b73c', '#2f5f9e'] },
  // Professional & Commercial Palettes
  { words: ['corporate', 'business', 'professional', 'enterprise', 'startup'], palette: ['#1a2332', '#f0f2f5', '#2563eb', '#60a5fa', '#1e40af'] },
  { words: ['healthcare', 'medical', 'wellness', 'clinic', 'hospital'], palette: ['#0f172a', '#f0fdf4', '#14b8a6', '#5eead4', '#0e7490'] },
  { words: ['finance', 'banking', 'investment', 'wealth', 'fintech'], palette: ['#0c1222', '#f5f5f5', '#1e3a5f', '#4a90d9', '#c9a84c'] },
  { words: ['food service', 'restaurant', 'cafe', 'culinary', 'gastro', 'food', 'meal', 'cuisine', 'pizza', 'sushi', 'brunch', 'breakfast', 'platter', 'kitchen'], palette: ['#2d1b0e', '#faf3eb', '#c0392b', '#e67e22', '#f39c12'] },
  { words: ['fitness', 'gym', 'sport', 'athletic', 'training'], palette: ['#111111', '#f5f5f5', '#e74c3c', '#3498db', '#2ecc71'] },
  { words: ['tech', 'digital', 'software', 'innovation', 'ai'], palette: ['#0d1117', '#f0f6fc', '#58a6ff', '#bc8cff', '#3fb950'] },
  { words: ['education', 'school', 'university', 'learning', 'academic'], palette: ['#1a1a2e', '#fefef5', '#2c3e50', '#e74c3c', '#f1c40f'] },
  { words: ['travel', 'wanderlust', 'adventure', 'tourism', 'explore'], palette: ['#0b1a2b', '#f0f4f8', '#1abc9c', '#3498db', '#e67e22'] },
  { words: ['spa', 'relax', 'calm', 'meditation zen', 'serenity'], palette: ['#f5efe6', '#d4c5a9', '#8fbc8f', '#b8d4c7', '#6b8e7b'] },
  { words: ['yoga', 'pilates', 'mindfulness retreat', 'holistic'], palette: ['#f8f4f0', '#c9b99a', '#d4a373', '#ccd5ae', '#e9edc9'] },
  { words: ['wedding invite', 'bride groom', 'romantic wedding', 'marriage ceremony'], palette: ['#faf8f5', '#d4af37', '#c9b99a', '#f0e6d2', '#8b6f47'] },
  { words: ['halloween decor', 'spooky season', 'autumn halloween', 'pumpkin patch'], palette: ['#1a0a00', '#ff6600', '#ff9900', '#333333', '#cc3300'] },
  { words: ['christmas gift', 'holiday market', 'winter celebration', 'xmas'], palette: ['#1a3c1a', '#c41e3a', '#ffffff', '#d4af37', '#2d5a2d'] },
  { words: ['valentine love', 'romance day', 'valentines decoration', 'hearts theme'], palette: ['#fff0f3', '#e8b4c8', '#c9184a', '#ff758f', '#ff4d6d'] },
  { words: ['eastern new year', 'lunar new year', 'chinese zodiac', 'spring festival'], palette: ['#8b0000', '#ffd700', '#ff4500', '#1a0a00', '#dc143c'] },
  { words: ['tropical resort', 'paradise beach', 'caribbean vacation'], palette: ['#006994', '#40e0d0', '#ffd700', '#ff6347', '#228b22'] },
  { words: ['art deco gatsby', 'roaring twenties', 'flapper era', 'great gatsby'], palette: ['#1c1c1c', '#d4af37', '#f5e6c8', '#0a0a0a', '#b8860b'] },
  { words: ['watercolour wash', 'hand painted look', 'wet on wet'], palette: ['#faf8f5', '#e8d5c4', '#a8d0e6', '#f6eac8', '#cdb4db'] },
  { words: ['bold graphic', 'pop art', 'high contrast', 'street art'], palette: ['#111111', '#ffffff', '#ff0066', '#00ff88', '#ffcc00'] },
  { words: ['neutral earthy', 'warm beige', 'organic material', 'natural tone'], palette: ['#f5f0e8', '#d4c5b0', '#a68b6c', '#704214', '#3e2723'] },
];

function firstIndex(text: string, words: string[]): number {
  let earliest = -1;
  for (const word of words) {
    const match = new RegExp(`(^|[^a-z])${word}(s|es)?([^a-z]|$)`, 'i').exec(text);
    if (match && (earliest < 0 || match.index < earliest)) earliest = match.index;
  }
  return earliest;
}

/** sRGB channels of a hex colour in 0..1, accepting the 3-digit shorthand. */
function hexRgb(hex: string): number[] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((value) => value + value).join('') : clean;
  return [0, 2, 4].map((index) => parseInt(full.slice(index, index + 2), 16) / 255);
}

function luminance(hex: string): number {
  const channels = hexRgb(hex);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

/** WCAG-style relative luminance contrast between two hex colours. */
function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function paletteFor(prompt: string, seed: number): string[] {
  // Explicit colour words always beat mood presets. A prompt that says
  // "brown and cream" must not inherit the sage palette just because the word
  // "cream" happens to appear in a preset's keyword list.
  const chosen = COLORS.map((entry) => ({ ...entry, index: firstIndex(prompt, entry.names) }))
    .filter((entry) => entry.index >= 0)
    .sort((a, b) => a.index - b.index);

  if (chosen.length) {
    // A lone neutral ("scarlet and cream") must not become a cream-on-cream
    // artwork just because one word was outside the colour table. Pick the
    // first chromatic colour as the ink and keep the light tone as paper.
    const vivid = chosen.find((entry) => luminance(entry.color) <= 0.72 && entry.color !== '#191b19');
    const primary = vivid?.color ?? chosen.find((entry) => luminance(entry.color) <= 0.72)?.color ?? '#c94c5b';
    const lightEntry = chosen.find((entry) => luminance(entry.color) > 0.72);
    const light = lightEntry?.color ?? '#f7f3e8';
    const primaryIsLight = luminance(primary) > 0.72;
    const dark = mixHex(primary, '#111310', primaryIsLight ? 0.72 : 0.58);
    const secondary = chosen[1]?.color ?? mixHex(primary, '#ffffff', primaryIsLight ? 0.18 : 0.5);
    const third = chosen[2]?.color ?? mixHex(secondary, '#111310', 0.28);
    return [dark, primaryIsLight ? '#fdfaf1' : light, primary, secondary, third];
  }

  for (const combo of PALETTE_COMBOS) {
    if (keyword(prompt, combo.words)) return combo.palette;
  }
  // Mono is an explicit choice, never the fallback for a colourful brief.
  const keys = Object.keys(PALETTES).filter((key) => key !== 'mono');
  return PALETTES[keys[seed % keys.length]];
}

/** Splits a typed colour list, naming anything that is not a colour instead of dropping it. */
export function parseColourList(input: string): { colours: string[]; rejected: string[] } {
  const colours: string[] = [];
  const rejected: string[] = [];
  // Breaking on every comma and space would cut `rgb(17, 17, 17)` in half, so
  // separators inside a function call are left alone.
  const parts: string[] = [];
  let token = '';
  let depth = 0;
  for (const char of input) {
    if (char === '(') depth += 1;
    else if (char === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (char === ',' || char === ' ' || char === '\n' || char === '\t')) {
      if (token) parts.push(token);
      token = '';
      continue;
    }
    token += char;
  }
  if (token) parts.push(token);
  for (const part of parts) {
    const parsed = parseColour(part);
    if (parsed) colours.push(parsed.hex.toLowerCase());
    else rejected.push(part);
  }
  return { colours, rejected };
}

/**
 * Turns colours a person supplied into the shape the composer works with:
 * [ink, paper, ...accents]. A brand list arrives in any order and cannot be
 * trusted to contain a dark/light pair, so ink and paper are chosen by measured
 * luminance and the missing end is mixed in rather than painting the artwork in
 * its own background.
 */
export function authorPalette(requested: string[]): string[] {
  const seen: string[] = [];
  for (const value of requested) {
    const parsed = parseColour(value);
    if (!parsed) continue;
    const hex = parsed.hex.toLowerCase();
    if (!seen.includes(hex)) seen.push(hex);
  }
  if (!seen.length) return [];
  const ordered = [...seen].sort((a, b) => luminance(a) - luminance(b));
  let ink = ordered[0];
  let paper = ordered[ordered.length - 1];
  // A brand list has to end up with both a plate and a ground. The dark side is
  // always reachable by deepening, but the light side is not: an all-dark list
  // would otherwise paint the artwork on itself, so the paper is lifted toward
  // cream first and the rounds below finish separating the pair.
  if (luminance(paper) < 0.7) paper = mixHex(paper, '#fdfaf1', 0.72);
  // Each round pushes both ends further, so contrast only grows and the loop
  // cannot trade a readable pair for a worse one.
  for (let round = 0; round < 6 && contrastRatio(ink, paper) < 4.5; round++) {
    ink = mixHex(ink, '#0d100e', 0.3);
    paper = mixHex(paper, '#fdfaf1', 0.3);
  }
  const chroma = (hex: string) => {
    const channels = hexRgb(hex);
    return Math.max(...channels) - Math.min(...channels);
  };
  const richest = [...seen].sort((a, b) => chroma(b) - chroma(a))[0];
  const middles = ordered.slice(1, ordered.length - 1);
  const accents = (middles.length ? middles : [richest]).map((colour) => vivid(colour, 0.3));
  const base = [ink, paper, ...accents.filter((colour) => colour !== ink && colour !== paper)];
  // Composers index palette[2] and palette[3] for halos, tile ink and secondary
  // marks, so even a one-colour brand list has to reach four entries.
  while (base.length < 4) base.push(vivid(mixHex(ink, paper, base.length * 0.2 + 0.15), 0.34));
  return base;
}

function colorDistance(a: string, b: string): number {
  const parse = (value: string) => {
    const clean = value.replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    return [0, 2, 4].map((index) => parseInt(full.slice(index, index + 2), 16));
  };
  const ca = parse(a);
  const cb = parse(b);
  return (ca[0] - cb[0]) ** 2 * 0.3 + (ca[1] - cb[1]) ** 2 * 0.59 + (ca[2] - cb[2]) ** 2 * 0.11;
}

/**
 * Six-step tonal ramp for one accent, deep to pale. Flat professional artwork
 * separates form with value steps inside a hue, not with extra hues.
 */
function rampOf(base: string): string[] {
  const rich = vivid(base, 0.42);
  return [
    mixHex(base, '#0d100e', 0.58),
    mixHex(base, '#0d100e', 0.28),
    rich,
    mixHex(rich, '#ffffff', 0.26),
    mixHex(rich, '#ffffff', 0.52),
    mixHex(rich, '#ffffff', 0.76),
  ];
}

/**
 * Pushes a colour away from its own grey mean. The mood palettes are tasteful
 * on a swatch and lifeless as fills; premium flat illustration is saturated
 * mid-value with a deliberate dark/light pair on either side.
 */
function vivid(hex: string, amount: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const channels = [0, 2, 4].map((index) => parseInt(full.slice(index, index + 2), 16));
  const mean = (channels[0] + channels[1] + channels[2]) / 3;
  const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
  return `#${channels.map((channel) => clamp(channel + (channel - mean) * amount).toString(16).padStart(2, '0')).join('')}`;
}

/** Hue/chroma distance with lightness ignored, so a shade matches its own family. */
function hueDistance(a: string, b: string): number {
  const parse = (value: string) => {
    const clean = value.replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    return [0, 2, 4].map((index) => parseInt(full.slice(index, index + 2), 16) / 255);
  };
  const norm = (rgb: number[]) => {
    const sum = rgb[0] + rgb[1] + rgb[2] || 1;
    return rgb.map((channel) => channel / sum);
  };
  const ca = norm(parse(a));
  const cb = norm(parse(b));
  return ca.reduce((score, channel, index) => score + (channel - cb[index]) ** 2 * (index === 1 ? 1.4 : 1), 0);
}

/**
 * Re-colours shapes toward `palette`. Built-in motif inks are only nudged so a
 * species colour (monarch orange, peacock teal) survives; a pinned brand palette
 * snaps onto the ramp instead, because the person asked for these colours.
 */
function harmonise(shapes: VectorShape[], palette: string[], pin = false): VectorShape[] {
  const accents = palette.slice(2, 8).filter(Boolean);
  const ramps = accents.map(rampOf);
  const remap = (colour: string | undefined): string | undefined => {
    if (!colour || colour === 'none' || !colour.startsWith('#')) return colour;
    const light = luminance(colour);
    if (light > 0.86) return palette[1];
    if (light < 0.12) return palette[0];
    let bestFamily = 0;
    let bestScore = Infinity;
    ramps.forEach((ramp, index) => {
      const score = hueDistance(colour, ramp[2]);
      if (score < bestScore) {
        bestScore = score;
        bestFamily = index;
      }
    });
    const ramp = ramps[bestFamily];
    let best = ramp[2];
    let bestGap = Infinity;
    for (const step of ramp) {
      const gap = Math.abs(luminance(step) - light);
      if (gap < bestGap) {
        bestGap = gap;
        best = step;
      }
    }
    // A saturated, recognisable species colour (monarch orange, hedgehog
    // brown, peacock teal) is what makes an illustration readable as that
    // subject, so it stays itself and is only nudged toward the nearest
    // palette family. A true grey has no hue to lose: snapping an elephant's
    // neutral skin onto a green ramp turns it into a different animal.
    const channels = [0, 2, 4].map((index) => parseInt(colour.replace('#', '').padEnd(6, '0').slice(index, index + 2), 16) / 255);
    const chroma = Math.max(...channels) - Math.min(...channels);
    if (chroma <= 0.05) return colour;
    return chroma > 0.1 && !pin ? mixHex(colour, best, 0.26) : best;
  };
  return shapes.map((shape) => ({
    ...shape,
    fill: remap(shape.fill),
    stroke: remap(shape.stroke),
  }));
}

/** Keeps pale artwork from disappearing into a pale canvas. */
function ensureContrast(shapes: VectorShape[], palette: string[], background: string | undefined): VectorShape[] {
  if (!background) return shapes;
  const onLight = luminance(background) > 0.55;
  const replacement = onLight ? palette[0] : palette[1];
  // Tonal plates are meant to sit quietly behind the artwork. Keylining a
  // backdrop disc or a ground band put a heavy ring around half the catalogue.
  const plate = /background|sky|water|deep water|sea|dune|hill|ridge|cloud|glow|halo|backdrop|shadow|plinth|texture|grain|frame|keyline|contour|nebula|light ray|rain|snow|fog|mist|sand|ground|floor|wall|rug|table|window view|space|lunar|sun|orbit|band|wash|speck|field|meadow|bank|street/i;
  return shapes.map((shape) => {
    const next = { ...shape };
    if (next.noKeyline || next.name === 'Background') return next;
    if ((next.opacity ?? 1) < 0.85 || plate.test(next.name ?? '')) return next;
    // A cloud is a merged puff silhouette. Rescue-contouring every subpath
    // turned it into a tangle of overlapping rings. Suns, glows and beams are
    // intentionally soft and should not acquire a hard keyline on pale paper.
    if (/cloud|fog|mist|sun|halo|glow|beam|light ray/i.test(next.name ?? '')) return next;
    if (next.fill && next.fill !== 'none' && (colorDistance(next.fill, background) < 420 || contrastRatio(next.fill, background) < 2.05)) {
      // Keep the requested tint but give it a contour. Recolouring every pale
      // panel to the ink turned balloon gores and pencil bodies into black
      // blobs; an outline protects contrast and preserves the colour story.
      // Very transparent halos are meant to sit just above the paper; forcing
      // ink into them turned pattern sheets into heavy grey polka dots.
      if ((next.opacity ?? 1) >= 0.3) {
        const box = pathBounds(next.d);
        next.stroke = replacement;
        // Scale the rescue contour with the shape: a 2 px hairline vanished
        // when a 3000 px sheet was viewed as a thumbnail.
        next.strokeWidth = Math.max(next.strokeWidth ?? 0, Math.min(14, Math.max(2, Math.min(box.width, box.height) * 0.045)));
      }
    }
    if (next.stroke && next.stroke !== 'none' && (colorDistance(next.stroke, background) < 260 || contrastRatio(next.stroke, background) < 1.7)) next.stroke = replacement;
    return next;
  });
}

function motifsFor(prompt: string): Motif[] {
  return SUBJECTS.map((entry) => ({ motif: entry.motif, match: matchInfo(prompt, entry.words) }))
    .filter((entry) => entry.match !== null)
    .sort((a, b) => (a.match as { index: number; length: number }).index - (b.match as { index: number; length: number }).index
      || (b.match as { index: number; length: number }).length - (a.match as { index: number; length: number }).length)
    .filter((entry, index, all) => all.findIndex((candidate) => candidate.motif === entry.motif) === index)
    .map((entry) => entry.motif);
}

/**
 * Curated motifs that work as backdrop or garnish. They are drawn well but they
 * are scenery; a prompt that also names an animal, fish or produce item should
 * lead with that subject instead.
 */
const PROP_MOTIFS = new Set<string>([
  'bag', 'basket', 'cart', 'plate', 'glass', 'jar', 'notebook', 'envelope', 'pin', 'palette', 'comb', 'fork', 'knife', 'scissors',
  'wheat', 'cinnamon', 'vanilla', 'ginger', 'turmeric', 'lemon', 'lime',
  'flower', 'monstera', 'eucalyptus', 'fern', 'vine', 'ivy', 'palm', 'bamboo', 'lotus', 'laurel', 'holly', 'dandelion', 'lavender',
  'orchid', 'poppy', 'dahlia', 'jasmine', 'magnolia', 'hibiscus', 'sunflower', 'sakura', 'cherry blossom', 'coral',
  'geometric', 'hexagon', 'diamond', 'fractal', 'knotwork', 'celtic knot', 'henna', 'mandala', 'ornament', 'tapestry', 'embroidery',
  'origami', 'zigzag border', 'rune', 'tattoo design', 'sunburst', 'lightning', 'volcano', 'aurora', 'fireworks', 'rainforest',
  'savanna', 'pine tree', 'umbrella', 'cloud',
]);

function motifFor(prompt: string): Motif {
  // A bakery prompt usually lists flour, wheat and a rolling pin around the
  // actual product. The croissant/bread is the hero; the ingredients are props.
  if (keyword(prompt, ['bakery', 'bakehouse', 'patisserie', 'pastry shop', 'sourdough', 'artisan bread'])) {
    if (keyword(prompt, ['croissant', 'pastry', 'pain au chocolat'])) return 'croissant';
    if (keyword(prompt, ['bread', 'loaf', 'sourdough', 'baguette'])) return 'croissant';
  }
  // "Farmers market with carrots, tomatoes and a basket" reads as a basket of
  // produce, not a single carrot floating in a badge.
  if (keyword(prompt, ['market', 'farmer', 'farmers', 'produce', 'harvest', 'greengrocer']) && keyword(prompt, ['basket', 'crate', 'stall'])) return 'basket';
  // "Astronaut riding a horse" is a rider, not a rocket: when the prompt names
  // an equestrian subject, let the mount carry the composition.
  if (keyword(prompt, ['horse', 'pony', 'stallion', 'mare', 'equestrian', 'cowboy', 'jockey'])) return 'horse';
  const found = motifsFor(prompt);
  // A scene can name both a setting and a cast ("ocean wave with a whale",
  // "fox in an autumn forest"). The concrete subject must lead; otherwise the
  // wave or the forest becomes the hero and the animal disappears.
  const concrete = found.find((entry) => !SCENERY_MOTIFS.has(entry));
  // A named person is the subject. Without this rule "doctor with a
  // stethoscope" fell through to the prop and "cyclist" to the bicycle, leaving
  // the human out of the picture entirely. A creature named ahead of the person
  // still leads, which keeps "horse and rider" about the horse.
  if (personNamed(prompt)) {
    if (!concrete || PROP_MOTIFS.has(concrete) || SCENERY_MOTIFS.has(concrete)) return 'person';
    const rival = matchInfo(prompt, SUBJECTS.find((entry) => entry.motif === concrete)?.words ?? []);
    const at = personLead(prompt);
    if (at >= 0 && (rival?.index ?? Infinity) >= at) return 'person';
  }
  // The same eviction happens to animals: "lion in the savanna" and "koala on a
  // eucalyptus branch" named a grassland or a leaf, so the scene was drawn and
  // the animal was left out. A species the creature rig can build leads unless
  // the chosen motif already is an animal.
  if (!personNamed(prompt)) {
    const creature = creatureKind(prompt);
    if (creature && (!concrete || creatureKind(String(concrete)) === null)) return creature.key as Motif;
  }
  // Settings and props are named all the time ("chameleon on a branch", "cobra
  // rising from a basket"), so a green sprig or a wicker tray must not evict the
  // animal the buyer actually searched for. The subject table only loses to a
  // curated motif when that motif is the very same subject or appears first.
  const archetype = matchSubject(prompt);
  if (archetype && archetype !== concrete) {
    const stated = concrete ? matchInfo(prompt, SUBJECTS.find((entry) => entry.motif === concrete)?.words ?? []) : null;
    const named = matchInfo(prompt, [archetype]);
    // A garnish word is allowed to lead even when it comes first ("sunflower
    // field" is about the flower), so a prop only yields with a small grace.
    const grace = concrete && PROP_MOTIFS.has(concrete) ? 6 : 0;
    if (!concrete || (named?.index ?? 0) <= (stated?.index ?? Infinity) + grace) return archetype as Motif;
  }
  if (concrete) return concrete;
  if (found.length) return found[0];
  if (keyword(prompt, ['sunburst', 'art deco', 'deco sun'])) return 'sunburst';
  if (keyword(prompt, ['mandala', 'ornament', 'rangoli', 'kaleidoscope'])) return 'abstract';
  return 'abstract';
}

/**
 * Reads a composition request from the prompt itself. This keeps "logo",
 * "isometric", "celestial" and "botanical" prompts on the layout the words ask
 * for instead of always falling back to a centred silhouette.
 */
/**
 * A style word that comes after the subject it describes is naming a part, not
 * a layout: "gift box with a ribbon and bow" wants a box, "award ribbon" wants
 * the mark. Without this the container evicted the object the buyer typed.
 */
function styleLeads(prompt: string, words: string[]): boolean {
  const subject = matchSubject(prompt);
  if (!subject) return true;
  const at = matchInfo(prompt, [subject])?.index ?? Infinity;
  const style = matchInfo(prompt, words)?.index ?? Infinity;
  return style <= at;
}

export function styleFor(prompt: string): Exclude<VectorStyle, 'auto'> | null {
  // A ribbon/award prompt that also says "badge" is still a ribbon mark; the
  // more specific construction wins over the generic emblem container.
  if (keyword(prompt, ['ribbon', 'silk', 'flowing', 'streamer', 'banner', 'award']) && styleLeads(prompt, ['ribbon', 'silk', 'flowing', 'streamer', 'banner', 'award'])) return 'ribbon';
  if (keyword(prompt, ['logo', 'badge', 'emblem', 'crest', 'stamp', 'monogram', 'seal'])) return 'emblem';
  if (keyword(prompt, ['isometric', 'voxel', 'block city', '3d grid'])) return 'isometric';
  if (keyword(prompt, ['celestial', 'galaxy', 'cosmic', 'astrology', 'zodiac', 'constellation', 'nebula', 'orbit'])) return 'celestial';
  // "jaguar head with rosette pattern" is a portrait whose coat is described,
  // not a wallpaper request.
  if (
    !/(^|[^a-z])(head|portrait|bust|close ??up|face|headshot)([^a-z]|$)/i.test(prompt) &&
    keyword(prompt, ['pattern', 'seamless', 'wallpaper', 'repeat', 'tileable'])
  )
    return 'pattern';
  // A scenery word sets the layout only while nothing living is the subject:
  // "koala on a eucalyptus branch" is a portrait of a koala, not a herbarium
  // plate, and forcing the plate left the animal out of the artwork entirely.
  const subject = personNamed(prompt) || creatureKind(prompt) !== null;
  if (!subject && keyword(prompt, ['botanical', 'foliage', 'eucalyptus', 'fern', 'wreath', 'floral arrangement', 'wildflower', 'wildflowers'])) return 'botanical';
  if (!subject && keyword(prompt, ['terrain', 'topographic', 'topography', 'landscape', 'desert', 'dune', 'savanna', 'valley'])) return 'terrain';
  if (keyword(prompt, ['art deco', 'deco', 'swiss poster', 'editorial poster', 'typographic poster', 'bauhaus', 'abstract geometric poster', 'psychedelic', 'festival poster', 'poster'])) return 'poster';
  return null;
}

function silhouette(motif: Motif, cx: number, cy: number, size: number, rng: Rng, withRider = false): VectorShape[] {
  const h = size;
  const w = size;
  switch (motif) {
    case 'cat':
      return [
        { d: `M${n(cx + w * 0.24)} ${n(cy + h * 0.42)}C${n(cx + w * 0.56)} ${n(cy + h * 0.46)} ${n(cx + w * 0.54)} ${n(cy + h * 0.06)} ${n(cx + w * 0.34)} ${n(cy + h * 0.1)}`, stroke: '#1b1d1b', strokeWidth: Math.max(3, w * 0.06), name: 'Cat tail' },
        { d: `M${n(cx - w * 0.28)} ${n(cy + h * 0.46)}C${n(cx - w * 0.34)} ${n(cy + h * 0.16)} ${n(cx - w * 0.24)} ${n(cy - h * 0.02)} ${n(cx)} ${n(cy - h * 0.02)}C${n(cx + w * 0.24)} ${n(cy - h * 0.02)} ${n(cx + w * 0.34)} ${n(cy + h * 0.16)} ${n(cx + w * 0.28)} ${n(cy + h * 0.46)}Z`, fill: '#1b1d1b', name: 'Cat body' },
        { d: ellipse(cx - w * 0.14, cy + h * 0.33, w * 0.17, h * 0.13), fill: '#1b1d1b', name: 'Cat haunch' },
        { d: ellipse(cx, cy - h * 0.19, w * 0.21, h * 0.18), fill: '#1b1d1b', name: 'Cat head' },
        { d: poly([{ x: cx - w * 0.21, y: cy - h * 0.26 }, { x: cx - w * 0.16, y: cy - h * 0.48 }, { x: cx - w * 0.02, y: cy - h * 0.31 }]), fill: '#1b1d1b', name: 'Cat ear left' },
        { d: poly([{ x: cx + w * 0.21, y: cy - h * 0.26 }, { x: cx + w * 0.16, y: cy - h * 0.48 }, { x: cx + w * 0.02, y: cy - h * 0.31 }]), fill: '#1b1d1b', name: 'Cat ear right' },
        { d: poly([{ x: cx - w * 0.17, y: cy - h * 0.3 }, { x: cx - w * 0.15, y: cy - h * 0.42 }, { x: cx - w * 0.07, y: cy - h * 0.32 }]), fill: '#d37893', opacity: 0.7, name: 'Cat inner ear' },
        { d: poly([{ x: cx + w * 0.17, y: cy - h * 0.3 }, { x: cx + w * 0.15, y: cy - h * 0.42 }, { x: cx + w * 0.07, y: cy - h * 0.32 }]), fill: '#d37893', opacity: 0.7, name: 'Cat inner ear' },
        { d: ellipse(cx, cy + h * 0.15, w * 0.1, h * 0.15), fill: '#f6f2e8', opacity: 0.92, name: 'Cat chest' },
        { d: `${ellipse(cx - w * 0.075, cy - h * 0.21, w * 0.038, h * 0.045)} ${ellipse(cx + w * 0.075, cy - h * 0.21, w * 0.038, h * 0.045)}`, fill: '#a8c46f', name: 'Cat eyes' },
        { d: `${ellipse(cx - w * 0.075, cy - h * 0.21, w * 0.014, h * 0.038)} ${ellipse(cx + w * 0.075, cy - h * 0.21, w * 0.014, h * 0.038)}`, fill: '#1b1d1b', name: 'Cat pupils' },
        { d: poly([{ x: cx - w * 0.025, y: cy - h * 0.14 }, { x: cx + w * 0.025, y: cy - h * 0.14 }, { x: cx, y: cy - h * 0.1 }]), fill: '#d37893', name: 'Cat nose' },
        { d: `M${n(cx)} ${n(cy - h * 0.1)}V${n(cy - h * 0.06)}M${n(cx)} ${n(cy - h * 0.06)}C${n(cx - w * 0.03)} ${n(cy - h * 0.02)} ${n(cx - w * 0.06)} ${n(cy - h * 0.02)} ${n(cx - w * 0.08)} ${n(cy - h * 0.04)}M${n(cx)} ${n(cy - h * 0.06)}C${n(cx + w * 0.03)} ${n(cy - h * 0.02)} ${n(cx + w * 0.06)} ${n(cy - h * 0.02)} ${n(cx + w * 0.08)} ${n(cy - h * 0.04)}`, stroke: '#1b1d1b', strokeWidth: Math.max(1.2, w * 0.012), name: 'Cat muzzle' },
        { d: `M${n(cx - w * 0.1)} ${n(cy - h * 0.13)}L${n(cx - w * 0.27)} ${n(cy - h * 0.16)}M${n(cx - w * 0.1)} ${n(cy - h * 0.1)}L${n(cx - w * 0.27)} ${n(cy - h * 0.08)}M${n(cx + w * 0.1)} ${n(cy - h * 0.13)}L${n(cx + w * 0.27)} ${n(cy - h * 0.16)}M${n(cx + w * 0.1)} ${n(cy - h * 0.1)}L${n(cx + w * 0.27)} ${n(cy - h * 0.08)}`, stroke: '#f6f2e8', strokeWidth: Math.max(1, w * 0.009), opacity: 0.75, name: 'Cat whiskers' },
        { d: `${ellipse(cx - w * 0.13, cy + h * 0.45, w * 0.1, h * 0.035)} ${ellipse(cx + w * 0.13, cy + h * 0.45, w * 0.1, h * 0.035)}`, fill: '#f6f2e8', opacity: 0.9, name: 'Cat paws' },
      ];
    case 'fox':
      return [
        { d: `M${n(cx - w * 0.18)} ${n(cy + h * 0.22)}C${n(cx - w * 0.46)} ${n(cy + h * 0.14)} ${n(cx - w * 0.52)} ${n(cy - h * 0.16)} ${n(cx - w * 0.34)} ${n(cy - h * 0.16)}C${n(cx - w * 0.24)} ${n(cy - h * 0.1)} ${n(cx - w * 0.2)} ${n(cy + h * 0.02)} ${n(cx - w * 0.12)} ${n(cy + h * 0.12)}Z`, fill: '#d9ad3f', name: 'Fox tail' },
        { d: `M${n(cx - w * 0.34)} ${n(cy - h * 0.16)}C${n(cx - w * 0.42)} ${n(cy - h * 0.22)} ${n(cx - w * 0.44)} ${n(cy - h * 0.06)} ${n(cx - w * 0.36)} ${n(cy + h * 0.0)}C${n(cx - w * 0.31)} ${n(cy - h * 0.04)} ${n(cx - w * 0.31)} ${n(cy - h * 0.1)} ${n(cx - w * 0.34)} ${n(cy - h * 0.16)}Z`, fill: '#f6f2e8', name: 'Fox tail tip' },
        { d: ellipse(cx - w * 0.02, cy + h * 0.14, w * 0.27, h * 0.15, -0.04), fill: '#c96f2e', name: 'Fox body' },
        { d: `M${n(cx - w * 0.2)} ${n(cy + h * 0.2)}L${n(cx - w * 0.22)} ${n(cy + h * 0.4)}M${n(cx - w * 0.07)} ${n(cy + h * 0.22)}L${n(cx - w * 0.06)} ${n(cy + h * 0.4)}M${n(cx + w * 0.1)} ${n(cy + h * 0.22)}L${n(cx + w * 0.11)} ${n(cy + h * 0.4)}M${n(cx + w * 0.22)} ${n(cy + h * 0.2)}L${n(cx + w * 0.25)} ${n(cy + h * 0.38)}`, stroke: '#7b4a2f', strokeWidth: Math.max(3, w * 0.045), name: 'Fox legs' },
        { d: `${rounded(cx - w * 0.255, cy + h * 0.37, w * 0.08, h * 0.045, h * 0.02)} ${rounded(cx - w * 0.095, cy + h * 0.37, w * 0.08, h * 0.045, h * 0.02)} ${rounded(cx + w * 0.075, cy + h * 0.37, w * 0.08, h * 0.045, h * 0.02)} ${rounded(cx + w * 0.215, cy + h * 0.36, w * 0.08, h * 0.045, h * 0.02)}`, fill: '#2c2119', name: 'Fox paws' },
        { d: `M${n(cx + w * 0.16)} ${n(cy - h * 0.02)}C${n(cx + w * 0.16)} ${n(cy - h * 0.18)} ${n(cx + w * 0.26)} ${n(cy - h * 0.28)} ${n(cx + w * 0.36)} ${n(cy - h * 0.22)}C${n(cx + w * 0.44)} ${n(cy - h * 0.16)} ${n(cx + w * 0.44)} ${n(cy - h * 0.02)} ${n(cx + w * 0.34)} ${n(cy + h * 0.04)}C${n(cx + w * 0.28)} ${n(cy + h * 0.06)} ${n(cx + w * 0.2)} ${n(cy + h * 0.04)} ${n(cx + w * 0.16)} ${n(cy - h * 0.02)}Z`, fill: '#c96f2e', name: 'Fox head' },
        { d: poly([{ x: cx + w * 0.2, y: cy - h * 0.16 }, { x: cx + w * 0.19, y: cy - h * 0.38 }, { x: cx + w * 0.31, y: cy - h * 0.22 }]), fill: '#c96f2e', name: 'Fox ear left' },
        { d: poly([{ x: cx + w * 0.33, y: cy - h * 0.22 }, { x: cx + w * 0.43, y: cy - h * 0.36 }, { x: cx + w * 0.43, y: cy - h * 0.14 }]), fill: '#c96f2e', name: 'Fox ear right' },
        { d: poly([{ x: cx + w * 0.22, y: cy - h * 0.18 }, { x: cx + w * 0.215, y: cy - h * 0.31 }, { x: cx + w * 0.28, y: cy - h * 0.22 }]), fill: '#f6f2e8', opacity: 0.85, name: 'Fox inner ear' },
        { d: `M${n(cx + w * 0.28)} ${n(cy - h * 0.1)}C${n(cx + w * 0.36)} ${n(cy - h * 0.08)} ${n(cx + w * 0.44)} ${n(cy - h * 0.08)} ${n(cx + w * 0.47)} ${n(cy - h * 0.04)}C${n(cx + w * 0.42)} ${n(cy + h * 0.02)} ${n(cx + w * 0.34)} ${n(cy + h * 0.03)} ${n(cx + w * 0.29)} ${n(cy + h * 0.0)}Z`, fill: '#f6f2e8', name: 'Fox muzzle' },
        { d: `M${n(cx + w * 0.16)} ${n(cy + h * 0.16)}C${n(cx + w * 0.22)} ${n(cy + h * 0.2)} ${n(cx + w * 0.28)} ${n(cy + h * 0.2)} ${n(cx + w * 0.32)} ${n(cy + h * 0.16)}C${n(cx + w * 0.3)} ${n(cy + h * 0.08)} ${n(cx + w * 0.22)} ${n(cy + h * 0.08)} ${n(cx + w * 0.16)} ${n(cy + h * 0.16)}Z`, fill: '#f6f2e8', opacity: 0.92, name: 'Fox chest' },
        { d: circle(cx + w * 0.31, cy - h * 0.14, w * 0.022), fill: '#2c2119', name: 'Fox eye' },
        { d: circle(cx + w * 0.455, cy - h * 0.045, w * 0.018), fill: '#2c2119', name: 'Fox nose' },
      ];
    case 'bird':
      return [
        { d: `${ellipse(cx, cy + h * 0.1, w * 0.27, h * 0.19, -0.16)}`, fill: '#1b1d1b' },
        { d: `${circle(cx + w * 0.2, cy - h * 0.12, w * 0.12)}`, fill: '#1b1d1b' },
        { d: poly([{ x: cx + w * 0.3, y: cy - h * 0.12 }, { x: cx + w * 0.47, y: cy - h * 0.08 }, { x: cx + w * 0.3, y: cy - h * 0.04 }]), fill: '#d9ad3f' },
        { d: `M${n(cx - w * 0.08)} ${n(cy)}C${n(cx - w * 0.36)} ${n(cy - h * 0.26)} ${n(cx - w * 0.5)} ${n(cy + h * 0.08)} ${n(cx - w * 0.18)} ${n(cy + h * 0.2)}Z`, fill: '#2f6b52' },
        { d: `${circle(cx + w * 0.23, cy - h * 0.15, w * 0.018)}`, fill: '#f6f2e8' },
      ];
    case 'flower':
      return ([
        ...Array.from({ length: 8 }, (_, index) => ({
          d: ellipse(cx, cy - h * 0.22, w * 0.1, h * 0.24, (index / 8) * TAU),
          fill: index % 2 ? '#d37893' : '#8f6cf2',
          name: `Petal ${index + 1}`,
        })),
        { d: circle(cx, cy, w * 0.13), fill: '#d9ad3f', name: 'Flower centre' },
        { d: `M${n(cx)} ${n(cy + h * 0.1)}C${n(cx - w * 0.08)} ${n(cy + h * 0.45)} ${n(cx + w * 0.05)} ${n(cy + h * 0.65)} ${n(cx - w * 0.03)} ${n(cy + h * 1.0)}`, stroke: '#2f6b52', strokeWidth: Math.max(2, w * 0.035), name: 'Stem' },
      ]);
    case 'leaf':
      return ([
        ...Array.from({ length: 7 }, (_, index) => {
          const x = cx + (index - 3) * w * 0.15;
          const y = cy + (index % 2 ? h * 0.08 : -h * 0.04);
          return { d: ellipse(x, y, w * 0.06, h * 0.28, (index - 3) * 0.22), fill: index % 2 ? '#4f7a5a' : '#a7b98a', name: `Leaf ${index + 1}` };
        }),
        { d: `M${n(cx)} ${n(cy + h * 0.1)}L${n(cx)} ${n(cy + h * 0.98)}`, stroke: '#2f6b52', strokeWidth: Math.max(2, w * 0.03), name: 'Stem' },
      ]);
    case 'mountain':
      return [
        { d: poly([{ x: cx - w * 0.5, y: cy + h * 0.4 }, { x: cx - w * 0.18, y: cy - h * 0.34 }, { x: cx + w * 0.1, y: cy + h * 0.4 }]), fill: '#355c9a' },
        { d: poly([{ x: cx - w * 0.12, y: cy + h * 0.4 }, { x: cx + w * 0.2, y: cy - h * 0.18 }, { x: cx + w * 0.5, y: cy + h * 0.4 }]), fill: '#2c8c99' },
        { d: poly([{ x: cx - w * 0.27, y: cy - h * 0.12 }, { x: cx - w * 0.18, y: cy - h * 0.34 }, { x: cx - w * 0.1, y: cy - h * 0.1 }]), fill: '#f6f2e8' },
      ];
    case 'wave':
      return Array.from({ length: 5 }, (_, index) => ({
        d: `M${n(cx - w * 0.55)} ${n(cy + h * (0.15 + index * 0.13))}C${n(cx - w * 0.2)} ${n(cy + h * (0.02 + index * 0.13))} ${n(cx + w * 0.15)} ${n(cy + h * (0.3 + index * 0.13))} ${n(cx + w * 0.55)} ${n(cy + h * (0.12 + index * 0.13))}`,
        stroke: index % 2 ? '#7cc6bd' : '#2c8c99',
        strokeWidth: Math.max(3, w * 0.035),
        name: `Wave ${index + 1}`,
      }));
    case 'tree':
      return [
        { d: `${rounded(cx - w * 0.055, cy - h * 0.05, w * 0.11, h * 0.5, w * 0.03)}`, fill: '#8a5a3b' },
        { d: `${circle(cx, cy - h * 0.18, w * 0.24)} ${circle(cx - w * 0.17, cy + h * 0.02, w * 0.18)} ${circle(cx + w * 0.17, cy + h * 0.02, w * 0.18)}`, fill: '#3f6b45', fillRule: 'nonzero' },
      ];
    case 'city': {
      const city: VectorShape[] = [];
      for (let index = 0; index < 6; index++) {
        const width = w * (0.09 + rng() * 0.08);
        const height = h * (0.22 + rng() * 0.4);
        const x = cx - w * 0.45 + index * w * 0.15;
        const top = cy + h * 0.4 - height;
        city.push({ d: rounded(x, top, width, height, w * 0.015), fill: index % 2 ? '#355c9a' : '#2f6b52', name: `Building ${index + 1}` });
        for (let row = 0; row < 3; row++) {
          city.push({ d: rounded(x + width * 0.26, top + height * (0.18 + row * 0.24), width * 0.16, height * 0.06, 1), fill: '#f3b34c', opacity: 0.85 });
        }
      }
      return city;
    }
    case 'rocket':
      return [
        { d: `M${n(cx)} ${n(cy - h * 0.46)}C${n(cx + w * 0.16)} ${n(cy - h * 0.2)} ${n(cx + w * 0.16)} ${n(cy + h * 0.18)} ${n(cx + w * 0.1)} ${n(cy + h * 0.3)}L${n(cx - w * 0.1)} ${n(cy + h * 0.3)}C${n(cx - w * 0.16)} ${n(cy + h * 0.18)} ${n(cx - w * 0.16)} ${n(cy - h * 0.2)} ${n(cx)} ${n(cy - h * 0.46)}Z`, fill: '#eef1ff' },
        { d: poly([{ x: cx - w * 0.1, y: cy + h * 0.18 }, { x: cx - w * 0.28, y: cy + h * 0.36 }, { x: cx - w * 0.1, y: cy + h * 0.32 }]), fill: '#c94c5b' },
        { d: poly([{ x: cx + w * 0.1, y: cy + h * 0.18 }, { x: cx + w * 0.28, y: cy + h * 0.36 }, { x: cx + w * 0.1, y: cy + h * 0.32 }]), fill: '#c94c5b' },
        { d: circle(cx, cy - h * 0.04, w * 0.065), fill: '#2c8c99' },
        { d: `M${n(cx - w * 0.05)} ${n(cy + h * 0.3)}C${n(cx - w * 0.09)} ${n(cy + h * 0.46)} ${n(cx)} ${n(cy + h * 0.52)} ${n(cx)} ${n(cy + h * 0.62)}C${n(cx)} ${n(cy + h * 0.52)} ${n(cx + w * 0.09)} ${n(cy + h * 0.46)} ${n(cx + w * 0.05)} ${n(cy + h * 0.3)}Z`, fill: '#f3b34c' },
      ];
    case 'car':
      return [
        { d: rounded(cx - w * 0.4, cy, w * 0.8, h * 0.22, h * 0.06), fill: '#c94c5b' },
        { d: poly([{ x: cx - w * 0.22, y: cy }, { x: cx - w * 0.1, y: cy - h * 0.2 }, { x: cx + w * 0.14, y: cy - h * 0.2 }, { x: cx + w * 0.26, y: cy }]), fill: '#eef1ff' },
        { d: `${circle(cx - w * 0.22, cy + h * 0.23, w * 0.09)} ${circle(cx + w * 0.22, cy + h * 0.23, w * 0.09)}`, fill: '#191b19' },
      ];
    case 'coffee':
      return [
        { d: ellipse(cx, cy + h * 0.3, w * 0.36, h * 0.07), fill: '#c9a45c', opacity: 0.75, name: 'Coffee saucer' },
        { d: ellipse(cx, cy + h * 0.27, w * 0.28, h * 0.05), fill: '#f6efe2', name: 'Coffee saucer top' },
        { d: `M${n(cx - w * 0.22)} ${n(cy - h * 0.06)}L${n(cx - w * 0.16)} ${n(cy + h * 0.24)}C${n(cx - w * 0.15)} ${n(cy + h * 0.29)} ${n(cx - w * 0.1)} ${n(cy + h * 0.3)} ${n(cx)} ${n(cy + h * 0.3)}C${n(cx + w * 0.1)} ${n(cy + h * 0.3)} ${n(cx + w * 0.15)} ${n(cy + h * 0.29)} ${n(cx + w * 0.16)} ${n(cy + h * 0.24)}L${n(cx + w * 0.22)} ${n(cy - h * 0.06)}Z`, fill: '#f6efe2', stroke: '#5b4636', strokeWidth: Math.max(2, w * 0.016), name: 'Coffee cup' },
        { d: ring(cx + w * 0.27, cy + h * 0.06, w * 0.11, w * 0.065), fill: '#f6efe2', fillRule: 'evenodd', stroke: '#5b4636', strokeWidth: Math.max(2, w * 0.014), name: 'Coffee handle' },
        { d: ellipse(cx, cy - h * 0.06, w * 0.22, h * 0.045), fill: '#8a5a3b', name: 'Coffee surface' },
        { d: ellipse(cx - w * 0.02, cy - h * 0.065, w * 0.12, h * 0.022), fill: '#c9a45c', opacity: 0.8, name: 'Coffee crema' },
        { d: `M${n(cx - w * 0.06)} ${n(cy - h * 0.02)}C${n(cx + w * 0.02)} ${n(cy - h * 0.04)} ${n(cx + w * 0.06)} ${n(cy + h * 0.02)} ${n(cx + w * 0.12)} ${n(cy + h * 0.0)}`, stroke: '#f6efe2', strokeWidth: Math.max(1.5, w * 0.012), opacity: 0.7, name: 'Coffee foam' },
        { d: `M${n(cx - w * 0.09)} ${n(cy - h * 0.22)}C${n(cx - w * 0.17)} ${n(cy - h * 0.38)} ${n(cx - w * 0.01)} ${n(cy - h * 0.42)} ${n(cx - w * 0.09)} ${n(cy - h * 0.58)}M${n(cx + w * 0.04)} ${n(cy - h * 0.22)}C${n(cx - w * 0.03)} ${n(cy - h * 0.34)} ${n(cx + w * 0.1)} ${n(cy - h * 0.4)} ${n(cx + w * 0.04)} ${n(cy - h * 0.54)}`, stroke: '#c8c6bf', strokeWidth: Math.max(2, w * 0.018), opacity: 0.75, name: 'Coffee steam' },
        { d: `M${n(cx - w * 0.13)} ${n(cy + h * 0.08)}C${n(cx - w * 0.06)} ${n(cy + h * 0.12)} ${n(cx + w * 0.06)} ${n(cy + h * 0.12)} ${n(cx + w * 0.13)} ${n(cy + h * 0.08)}`, stroke: '#c9a45c', strokeWidth: Math.max(1.5, w * 0.012), opacity: 0.65, name: 'Coffee cup band' },
      ];
    case 'camera':
      return [
        { d: rounded(cx - w * 0.4, cy - h * 0.22, w * 0.8, h * 0.46, w * 0.05), fill: '#191b19' },
        { d: rounded(cx - w * 0.14, cy - h * 0.3, w * 0.28, h * 0.12, w * 0.02), fill: '#191b19' },
        { d: circle(cx, cy + h * 0.01, w * 0.17), fill: '#2c8c99' },
        { d: circle(cx, cy + h * 0.01, w * 0.09), fill: '#071d2b' },
        { d: circle(cx + w * 0.29, cy - h * 0.12, w * 0.035), fill: '#d9ad3f' },
      ];
    case 'fish':
      return [
        { d: ellipse(cx, cy, w * 0.3, h * 0.18), fill: '#2c8c99' },
        { d: poly([{ x: cx - w * 0.28, y: cy }, { x: cx - w * 0.48, y: cy - h * 0.18 }, { x: cx - w * 0.48, y: cy + h * 0.18 }]), fill: '#7cc6bd' },
        { d: circle(cx + w * 0.17, cy - h * 0.04, w * 0.025), fill: '#f6f2e8' },
      ];
    case 'whale':
      return [
        { d: `M${n(cx + w * 0.34)} ${n(cy - h * 0.02)}C${n(cx + w * 0.34)} ${n(cy - h * 0.2)} ${n(cx + w * 0.16)} ${n(cy - h * 0.26)} ${n(cx - w * 0.06)} ${n(cy - h * 0.22)}C${n(cx - w * 0.26)} ${n(cy - h * 0.18)} ${n(cx - w * 0.38)} ${n(cy - h * 0.04)} ${n(cx - w * 0.42)} ${n(cy + h * 0.02)}C${n(cx - w * 0.3)} ${n(cy + h * 0.2)} ${n(cx - w * 0.04)} ${n(cy + h * 0.28)} ${n(cx + w * 0.16)} ${n(cy + h * 0.22)}C${n(cx + w * 0.28)} ${n(cy + h * 0.18)} ${n(cx + w * 0.35)} ${n(cy + h * 0.1)} ${n(cx + w * 0.34)} ${n(cy - h * 0.02)}Z`, fill: '#2c8c99', name: 'Whale body' },
        { d: `M${n(cx - w * 0.36)} ${n(cy - h * 0.02)}C${n(cx - w * 0.5)} ${n(cy - h * 0.2)} ${n(cx - w * 0.56)} ${n(cy - h * 0.16)} ${n(cx - w * 0.5)} ${n(cy - h * 0.02)}C${n(cx - w * 0.56)} ${n(cy + h * 0.14)} ${n(cx - w * 0.48)} ${n(cy + h * 0.18)} ${n(cx - w * 0.36)} ${n(cy + h * 0.06)}Z`, fill: '#7cc6bd', name: 'Whale tail' },
        { d: `M${n(cx - w * 0.24)} ${n(cy + h * 0.14)}C${n(cx - w * 0.08)} ${n(cy + h * 0.26)} ${n(cx + w * 0.18)} ${n(cy + h * 0.24)} ${n(cx + w * 0.3)} ${n(cy + h * 0.1)}C${n(cx + w * 0.16)} ${n(cy + h * 0.16)} ${n(cx - w * 0.08)} ${n(cy + h * 0.18)} ${n(cx - w * 0.24)} ${n(cy + h * 0.14)}Z`, fill: '#e8f4f2', opacity: 0.82, name: 'Whale belly' },
        { d: `M${n(cx + w * 0.02)} ${n(cy + h * 0.12)}C${n(cx - w * 0.08)} ${n(cy + h * 0.26)} ${n(cx - w * 0.22)} ${n(cy + h * 0.24)} ${n(cx - w * 0.28)} ${n(cy + h * 0.32)}C${n(cx - w * 0.1)} ${n(cy + h * 0.38)} ${n(cx + w * 0.1)} ${n(cy + h * 0.3)} ${n(cx + w * 0.12)} ${n(cy + h * 0.18)}Z`, fill: '#123f56', name: 'Whale flipper' },
        { d: `M${n(cx + w * 0.08)} ${n(cy - h * 0.16)}C${n(cx + w * 0.2)} ${n(cy - h * 0.16)} ${n(cx + w * 0.3)} ${n(cy - h * 0.12)} ${n(cx + w * 0.33)} ${n(cy - h * 0.04)}`, stroke: '#123f56', strokeWidth: Math.max(2, w * 0.018), opacity: 0.6, name: 'Whale mouth' },
        { d: `M${n(cx + w * 0.16)} ${n(cy - h * 0.06)}C${n(cx + w * 0.24)} ${n(cy + h * 0.02)} ${n(cx + w * 0.14)} ${n(cy + h * 0.1)} ${n(cx + w * 0.02)} ${n(cy + h * 0.12)}`, stroke: '#e8f4f2', strokeWidth: Math.max(1.5, w * 0.014), opacity: 0.5, name: 'Whale chin line' },
        { d: circle(cx + w * 0.24, cy - h * 0.08, Math.max(3.6, w * 0.025)), fill: '#f6f2e8', name: 'Whale eye' },
        { d: circle(cx + w * 0.245, cy - h * 0.085, Math.max(2, w * 0.011)), fill: '#123f56', name: 'Whale pupil' },
        { d: `M${n(cx + w * 0.02)} ${n(cy - h * 0.24)}C${n(cx - w * 0.02)} ${n(cy - h * 0.38)} ${n(cx + w * 0.08)} ${n(cy - h * 0.42)} ${n(cx + w * 0.04)} ${n(cy - h * 0.54)}M${n(cx + w * 0.12)} ${n(cy - h * 0.23)}C${n(cx + w * 0.09)} ${n(cy - h * 0.34)} ${n(cx + w * 0.18)} ${n(cy - h * 0.38)} ${n(cx + w * 0.15)} ${n(cy - h * 0.46)}`, stroke: '#7cc6bd', strokeWidth: Math.max(2, w * 0.02), opacity: 0.85, name: 'Whale spout' },
        { d: `${circle(cx - w * 0.18, cy - h * 0.02, w * 0.014)} ${circle(cx - w * 0.1, cy - h * 0.06, w * 0.011)}`, fill: '#e8f4f2', opacity: 0.5, name: 'Whale barnacle' },
      ];
    case 'butterfly':
      return [
        { d: `${ellipse(cx - w * 0.16, cy - h * 0.08, w * 0.2, h * 0.26, -0.45)} ${ellipse(cx + w * 0.16, cy - h * 0.08, w * 0.2, h * 0.26, 0.45)}`, fill: '#8f6cf2' },
        { d: `${ellipse(cx - w * 0.13, cy + h * 0.19, w * 0.14, h * 0.17, 0.35)} ${ellipse(cx + w * 0.13, cy + h * 0.19, w * 0.14, h * 0.17, -0.35)}`, fill: '#f27a9b' },
        { d: `M${n(cx)} ${n(cy - h * 0.28)}L${n(cx)} ${n(cy + h * 0.36)}`, stroke: '#191b19', strokeWidth: Math.max(3, w * 0.03) },
      ];
    case 'dog':
      return [
        { d: ellipse(cx - w * 0.04, cy + h * 0.12, w * 0.28, h * 0.16, -0.06), fill: '#1b1d1b' },
        { d: circle(cx + w * 0.2, cy - h * 0.13, w * 0.14), fill: '#1b1d1b' },
        { d: poly([{ x: cx + w * 0.1, y: cy - h * 0.22 }, { x: cx + w * 0.06, y: cy - h * 0.04 }, { x: cx + w * 0.16, y: cy - h * 0.08 }]), fill: '#1b1d1b' },
        { d: poly([{ x: cx + w * 0.31, y: cy - h * 0.24 }, { x: cx + w * 0.4, y: cy - h * 0.08 }, { x: cx + w * 0.32, y: cy - h * 0.04 }]), fill: '#1b1d1b' },
        { d: ellipse(cx + w * 0.32, cy - h * 0.08, w * 0.1, h * 0.055), fill: '#1b1d1b' },
        { d: circle(cx + w * 0.16, cy - h * 0.16, w * 0.022), fill: '#f6f2e8' },
        { d: circle(cx + w * 0.38, cy - h * 0.09, w * 0.018), fill: '#f6f2e8' },
        { d: `M${n(cx + w * 0.26)} ${n(cy + h * 0.24)}L${n(cx + w * 0.26)} ${n(cy + h * 0.42)}M${n(cx - w * 0.18)} ${n(cy + h * 0.26)}L${n(cx - w * 0.18)} ${n(cy + h * 0.42)}`, stroke: '#1b1d1b', strokeWidth: Math.max(3, w * 0.05) },
        { d: `M${n(cx - w * 0.28)} ${n(cy)}C${n(cx - w * 0.46)} ${n(cy - h * 0.06)} ${n(cx - w * 0.44)} ${n(cy - h * 0.22)} ${n(cx - w * 0.34)} ${n(cy - h * 0.24)}`, stroke: '#1b1d1b', strokeWidth: Math.max(3, w * 0.045) },
      ];
    case 'house':
      return [
        { d: rounded(cx - w * 0.3, cy - h * 0.02, w * 0.6, h * 0.42, w * 0.02), fill: '#1b1d1b' },
        { d: poly([{ x: cx - w * 0.4, y: cy - h * 0.02 }, { x: cx, y: cy - h * 0.38 }, { x: cx + w * 0.4, y: cy - h * 0.02 }]), fill: '#2f6b52' },
        { d: rounded(cx - w * 0.09, cy + h * 0.14, w * 0.18, h * 0.26, w * 0.01), fill: '#8a5a3b' },
        { d: rounded(cx + w * 0.11, cy + h * 0.06, w * 0.13, h * 0.12, w * 0.01), fill: '#d9ad3f' },
        { d: rounded(cx - w * 0.24, cy + h * 0.06, w * 0.1, h * 0.1, w * 0.01), fill: '#d9ad3f' },
      ];
    case 'boat':
      return [
        { d: `M${n(cx - w * 0.46)} ${n(cy + h * 0.2)}L${n(cx + w * 0.46)} ${n(cy + h * 0.2)}L${n(cx + w * 0.3)} ${n(cy + h * 0.36)}L${n(cx - w * 0.3)} ${n(cy + h * 0.36)}Z`, fill: '#1b1d1b' },
        { d: `M${n(cx)} ${n(cy + h * 0.18)}L${n(cx)} ${n(cy - h * 0.42)}`, stroke: '#8a5a3b', strokeWidth: Math.max(3, w * 0.035) },
        { d: poly([{ x: cx + w * 0.02, y: cy - h * 0.4 }, { x: cx + w * 0.34, y: cy + h * 0.1 }, { x: cx + w * 0.02, y: cy + h * 0.1 }]), fill: '#f6f2e8' },
        { d: poly([{ x: cx - w * 0.02, y: cy - h * 0.3 }, { x: cx - w * 0.28, y: cy + h * 0.1 }, { x: cx - w * 0.02, y: cy + h * 0.1 }]), fill: '#c94c5b' },
      ];
    case 'plane':
      return [
        { d: ellipse(cx, cy, w * 0.44, h * 0.085), fill: '#eef1ff' },
        { d: poly([{ x: cx - w * 0.04, y: cy }, { x: cx + w * 0.24, y: cy - h * 0.3 }, { x: cx + w * 0.32, y: cy - h * 0.3 }, { x: cx + w * 0.06, y: cy }]), fill: '#2c8c99' },
        { d: poly([{ x: cx - w * 0.06, y: cy }, { x: cx - w * 0.28, y: cy + h * 0.26 }, { x: cx - w * 0.36, y: cy + h * 0.26 }, { x: cx - w * 0.08, y: cy }]), fill: '#2c8c99' },
        { d: poly([{ x: cx - w * 0.28, y: cy + h * 0.04 }, { x: cx - w * 0.42, y: cy - h * 0.16 }, { x: cx - w * 0.36, y: cy - h * 0.16 }, { x: cx - w * 0.2, y: cy + h * 0.04 }]), fill: '#c94c5b' },
        { d: circle(cx + w * 0.26, cy - h * 0.02, w * 0.018), fill: '#071d2b' },
      ];
    case 'flask':
      return [
        { d: `M${n(cx - w * 0.11)} ${n(cy - h * 0.44)}H${n(cx + w * 0.11)}V${n(cy - h * 0.36)}H${n(cx + w * 0.075)}V${n(cy - h * 0.22)}H${n(cx - w * 0.075)}V${n(cy - h * 0.36)}H${n(cx - w * 0.11)}Z`, fill: '#cfe0d5', stroke: '#2f6b52', strokeWidth: Math.max(2.5, w * 0.02), name: 'Flask neck' },
        { d: `M${n(cx - w * 0.075)} ${n(cy - h * 0.22)}L${n(cx - w * 0.34)} ${n(cy + h * 0.3)}C${n(cx - w * 0.38)} ${n(cy + h * 0.4)} ${n(cx - w * 0.3)} ${n(cy + h * 0.4)} ${n(cx - w * 0.24)} ${n(cy + h * 0.4)}H${n(cx + w * 0.24)}C${n(cx + w * 0.3)} ${n(cy + h * 0.4)} ${n(cx + w * 0.38)} ${n(cy + h * 0.4)} ${n(cx + w * 0.34)} ${n(cy + h * 0.3)}L${n(cx + w * 0.075)} ${n(cy - h * 0.22)}Z`, fill: '#eef4f6', stroke: '#2f6b52', strokeWidth: Math.max(2.5, w * 0.02), name: 'Flask body' },
        { d: `M${n(cx - w * 0.21)} ${n(cy + h * 0.16)}H${n(cx + w * 0.21)}L${n(cx + w * 0.27)} ${n(cy + h * 0.3)}C${n(cx + w * 0.29)} ${n(cy + h * 0.36)} ${n(cx + w * 0.25)} ${n(cy + h * 0.37)} ${n(cx + w * 0.21)} ${n(cy + h * 0.37)}H${n(cx - w * 0.21)}C${n(cx - w * 0.25)} ${n(cy + h * 0.37)} ${n(cx - w * 0.29)} ${n(cy + h * 0.36)} ${n(cx - w * 0.27)} ${n(cy + h * 0.3)}Z`, fill: '#2f6b52', opacity: 0.85, name: 'Flask liquid' },
        { d: `M${n(cx - w * 0.27)} ${n(cy + h * 0.1)}H${n(cx - w * 0.21)}M${n(cx - w * 0.3)} ${n(cy + h * 0.18)}H${n(cx - w * 0.23)}M${n(cx - w * 0.33)} ${n(cy + h * 0.26)}H${n(cx - w * 0.25)}`, stroke: '#2f6b52', strokeWidth: Math.max(1.5, w * 0.012), opacity: 0.6, name: 'Flask measure' },
        { d: `${circle(cx - w * 0.08, cy + h * 0.29, w * 0.022)} ${circle(cx + w * 0.08, cy + h * 0.24, w * 0.016)} ${circle(cx + w * 0.16, cy + h * 0.32, w * 0.012)}`, fill: '#d7c9a7', opacity: 0.8, name: 'Flask bubble' },
      ];
    case 'bottle':
      return [
        { d: rounded(cx - w * 0.13, cy - h * 0.02, w * 0.26, h * 0.44, w * 0.05), fill: '#2f6b52' },
        { d: poly([{ x: cx - w * 0.13, y: cy - h * 0.02 }, { x: cx - w * 0.06, y: cy - h * 0.18 }, { x: cx + w * 0.06, y: cy - h * 0.18 }, { x: cx + w * 0.13, y: cy - h * 0.02 }]), fill: '#2f6b52' },
        { d: rounded(cx - w * 0.06, cy - h * 0.32, w * 0.12, h * 0.16, w * 0.015), fill: '#2f6b52' },
        { d: rounded(cx - w * 0.075, cy - h * 0.4, w * 0.15, h * 0.08, w * 0.012), fill: '#8a5a3b' },
        { d: rounded(cx - w * 0.09, cy + h * 0.08, w * 0.18, h * 0.2, w * 0.01), fill: '#f6f2e8' },
        { d: circle(cx, cy + h * 0.18, w * 0.034), fill: '#d9ad3f' },
      ];
    case 'music':
      return [
        { d: ellipse(cx - w * 0.1, cy + h * 0.3, w * 0.12, h * 0.08, -0.35), fill: '#1b1d1b' },
        { d: `M${n(cx + w * 0.01)} ${n(cy + h * 0.28)}L${n(cx + w * 0.01)} ${n(cy - h * 0.32)}`, stroke: '#1b1d1b', strokeWidth: Math.max(3, w * 0.04) },
        { d: `M${n(cx + w * 0.01)} ${n(cy - h * 0.32)}C${n(cx + w * 0.2)} ${n(cy - h * 0.26)} ${n(cx + w * 0.28)} ${n(cy - h * 0.14)} ${n(cx + w * 0.22)} ${n(cy + h * 0.02)}C${n(cx + w * 0.24)} ${n(cy - h * 0.12)} ${n(cx + w * 0.12)} ${n(cy - h * 0.18)} ${n(cx + w * 0.01)} ${n(cy - h * 0.18)}Z`, fill: '#1b1d1b' },
        { d: ellipse(cx - w * 0.28, cy + h * 0.14, w * 0.08, h * 0.055, -0.35), fill: '#c94c5b' },
        { d: `M${n(cx - w * 0.2)} ${n(cy + h * 0.12)}L${n(cx - w * 0.2)} ${n(cy - h * 0.28)}`, stroke: '#c94c5b', strokeWidth: Math.max(2, w * 0.03) },
      ];
    case 'robot':
      return [
        { d: `M${n(cx)} ${n(cy - h * 0.34)}V${n(cy - h * 0.44)}`, stroke: '#5b4636', strokeWidth: Math.max(2, w * 0.022), name: 'Robot antenna' },
        { d: circle(cx, cy - h * 0.47, w * 0.035), fill: '#d9ad3f', name: 'Robot antenna light' },
        { d: rounded(cx - w * 0.22, cy - h * 0.36, w * 0.44, h * 0.3, w * 0.11), fill: '#e8e3d8', stroke: '#5b4636', strokeWidth: Math.max(2, w * 0.018), name: 'Robot head' },
        { d: rounded(cx - w * 0.165, cy - h * 0.3, w * 0.33, h * 0.15, w * 0.065), fill: '#243038', name: 'Robot visor' },
        { d: `${circle(cx - w * 0.075, cy - h * 0.225, w * 0.035)} ${circle(cx + w * 0.075, cy - h * 0.225, w * 0.035)}`, fill: '#7cc6bd', name: 'Robot eyes' },
        { d: `${circle(cx - w * 0.085, cy - h * 0.235, w * 0.012)} ${circle(cx + w * 0.065, cy - h * 0.235, w * 0.012)}`, fill: '#f6f2e8', name: 'Robot eye glint' },
        { d: rounded(cx - w * 0.055, cy - h * 0.14, w * 0.11, h * 0.025, w * 0.012), fill: '#d9ad3f', name: 'Robot mouth' },
        { d: `${circle(cx - w * 0.235, cy - h * 0.2, w * 0.035)} ${circle(cx + w * 0.235, cy - h * 0.2, w * 0.035)}`, fill: '#c9a45c', stroke: '#5b4636', strokeWidth: Math.max(1.5, w * 0.012), name: 'Robot ear' },
        { d: rounded(cx - w * 0.2, cy - h * 0.04, w * 0.4, h * 0.32, w * 0.07), fill: '#2c8c99', stroke: '#243038', strokeWidth: Math.max(2, w * 0.018), name: 'Robot body' },
        { d: rounded(cx - w * 0.12, cy + h * 0.02, w * 0.24, h * 0.13, w * 0.025), fill: '#e8e3d8', name: 'Robot chest panel' },
        { d: circle(cx - w * 0.06, cy + h * 0.085, w * 0.022), fill: '#d9ad3f', name: 'Robot button' },
        { d: circle(cx, cy + h * 0.085, w * 0.022), fill: '#c94c5b', name: 'Robot button' },
        { d: circle(cx + w * 0.06, cy + h * 0.085, w * 0.022), fill: '#4f7a5a', name: 'Robot button' },
        { d: `M${n(cx - w * 0.2)} ${n(cy + h * 0.04)}C${n(cx - w * 0.31)} ${n(cy + h * 0.06)} ${n(cx - w * 0.33)} ${n(cy + h * 0.16)} ${n(cx - w * 0.31)} ${n(cy + h * 0.22)}`, stroke: '#243038', strokeWidth: Math.max(3, w * 0.045), name: 'Robot arm left' },
        { d: `M${n(cx + w * 0.2)} ${n(cy + h * 0.04)}C${n(cx + w * 0.31)} ${n(cy + h * 0.06)} ${n(cx + w * 0.33)} ${n(cy + h * 0.16)} ${n(cx + w * 0.31)} ${n(cy + h * 0.22)}`, stroke: '#243038', strokeWidth: Math.max(3, w * 0.045), name: 'Robot arm right' },
        { d: `${circle(cx - w * 0.31, cy + h * 0.24, w * 0.045)} ${circle(cx + w * 0.31, cy + h * 0.24, w * 0.045)}`, fill: '#c9a45c', stroke: '#243038', strokeWidth: Math.max(1.5, w * 0.012), name: 'Robot hand' },
        { d: `${rounded(cx - w * 0.12, cy + h * 0.26, w * 0.09, h * 0.16, w * 0.03)} ${rounded(cx + w * 0.03, cy + h * 0.26, w * 0.09, h * 0.16, w * 0.03)}`, fill: '#243038', name: 'Robot legs' },
        { d: `${rounded(cx - w * 0.16, cy + h * 0.4, w * 0.14, h * 0.055, w * 0.025)} ${rounded(cx + w * 0.02, cy + h * 0.4, w * 0.14, h * 0.055, w * 0.025)}`, fill: '#c9a45c', name: 'Robot feet' },
      ];
    case 'notebook':
      return [
        { d: rounded(cx - w * 0.3, cy - h * 0.36, w * 0.6, h * 0.72, w * 0.035), fill: '#2c2119', name: 'Notebook back' },
        { d: rounded(cx - w * 0.24, cy - h * 0.32, w * 0.54, h * 0.68, w * 0.025), fill: '#f6f2e8', name: 'Notebook pages' },
        { d: rounded(cx - w * 0.3, cy - h * 0.34, w * 0.52, h * 0.68, w * 0.03), fill: '#3f6b45', name: 'Notebook cover' },
        { d: `M${n(cx - w * 0.24)} ${n(cy - h * 0.26)}V${n(cy + h * 0.28)}`, stroke: '#d3a54d', strokeWidth: Math.max(2, w * 0.016), opacity: 0.8, name: 'Notebook stitching' },
        ...Array.from({ length: 7 }, (_, index) => ({
          d: ring(cx - w * 0.3, cy - h * 0.27 + index * h * 0.09, w * 0.055, w * 0.024),
          fill: '#c9d4dc',
          fillRule: 'evenodd' as const,
          name: 'Spiral ring',
        })),
        { d: rounded(cx - w * 0.12, cy - h * 0.1, w * 0.28, h * 0.22, w * 0.015), fill: '#f6f2e8', name: 'Notebook label' },
        { d: `M${n(cx - w * 0.06)} ${n(cy - h * 0.02)}H${n(cx + w * 0.1)}M${n(cx - w * 0.06)} ${n(cy + h * 0.04)}H${n(cx + w * 0.06)}`, stroke: '#876c70', strokeWidth: Math.max(1.5, w * 0.012), name: 'Notebook rule' },
        { d: `M${n(cx + w * 0.14)} ${n(cy - h * 0.34)}V${n(cy + h * 0.34)}`, stroke: '#d3a54d', strokeWidth: Math.max(3, w * 0.022), name: 'Notebook band' },
      ];
    case 'book':
      return [
        { d: poly([{ x: cx - w * 0.34, y: cy - h * 0.26 }, { x: cx - w * 0.06, y: cy - h * 0.18 }, { x: cx - w * 0.06, y: cy + h * 0.32 }, { x: cx - w * 0.34, y: cy + h * 0.24 }]), fill: '#8a5a3b' },
        { d: poly([{ x: cx + w * 0.34, y: cy - h * 0.26 }, { x: cx + w * 0.06, y: cy - h * 0.18 }, { x: cx + w * 0.06, y: cy + h * 0.32 }, { x: cx + w * 0.34, y: cy + h * 0.24 }]), fill: '#f6f2e8' },
        { d: `M${n(cx)} ${n(cy - h * 0.18)}L${n(cx)} ${n(cy + h * 0.32)}`, stroke: '#1b1d1b', strokeWidth: Math.max(2, w * 0.022) },
        { d: `M${n(cx - w * 0.27)} ${n(cy - h * 0.12)}L${n(cx - w * 0.13)} ${n(cy - h * 0.08)}M${n(cx - w * 0.27)} ${n(cy - h * 0.02)}L${n(cx - w * 0.13)} ${n(cy + h * 0.02)}`, stroke: '#d9ad3f', strokeWidth: Math.max(2, w * 0.018) },
      ];
    case 'balloon':
      return [
        { d: `M${n(cx)} ${n(cy - h * 0.52)}C${n(cx + w * 0.34)} ${n(cy - h * 0.52)} ${n(cx + w * 0.38)} ${n(cy - h * 0.02)} ${n(cx + w * 0.18)} ${n(cy + h * 0.16)}C${n(cx + w * 0.11)} ${n(cy + h * 0.22)} ${n(cx + w * 0.08)} ${n(cy + h * 0.28)} ${n(cx + w * 0.07)} ${n(cy + h * 0.32)}L${n(cx - w * 0.07)} ${n(cy + h * 0.32)}C${n(cx - w * 0.08)} ${n(cy + h * 0.28)} ${n(cx - w * 0.11)} ${n(cy + h * 0.22)} ${n(cx - w * 0.18)} ${n(cy + h * 0.16)}C${n(cx - w * 0.38)} ${n(cy - h * 0.02)} ${n(cx - w * 0.34)} ${n(cy - h * 0.52)} ${n(cx)} ${n(cy - h * 0.52)}Z`, fill: '#d9773f', name: 'Balloon envelope' },
        { d: ellipse(cx, cy - h * 0.2, w * 0.1, h * 0.29), fill: '#f6f2e8', opacity: 0.8, name: 'Balloon panel' },
        { d: ellipse(cx - w * 0.22, cy - h * 0.17, w * 0.07, h * 0.24, -0.14), fill: '#d9ad3f', opacity: 0.9, name: 'Balloon stripe' },
        { d: ellipse(cx + w * 0.22, cy - h * 0.17, w * 0.07, h * 0.24, 0.14), fill: '#4f7a5a', opacity: 0.9, name: 'Balloon stripe' },
        { d: `M${n(cx - w * 0.07)} ${n(cy + h * 0.33)}L${n(cx - w * 0.055)} ${n(cy + h * 0.39)}M${n(cx + w * 0.07)} ${n(cy + h * 0.33)}L${n(cx + w * 0.055)} ${n(cy + h * 0.39)}`, stroke: '#2c2119', strokeWidth: Math.max(1, w * 0.012), name: 'Rigging' },
        { d: rounded(cx - w * 0.07, cy + h * 0.38, w * 0.14, h * 0.1, w * 0.02), fill: '#a7653d', name: 'Basket' },
        { d: `M${n(cx - w * 0.045)} ${n(cy + h * 0.41)}H${n(cx + w * 0.045)}`, stroke: '#f6f2e8', strokeWidth: Math.max(1, w * 0.01), opacity: 0.7, name: 'Basket band' },
      ];
    case 'cactus':
      return [
        { d: rounded(cx - w * 0.08, cy - h * 0.34, w * 0.16, h * 0.48, w * 0.08), fill: '#4f7a5a', name: 'Cactus body' },
        { d: rounded(cx - w * 0.3, cy - h * 0.16, w * 0.13, h * 0.2, w * 0.065), fill: '#3f6b45', name: 'Cactus arm left' },
        { d: rounded(cx - w * 0.3, cy + h * 0.0, w * 0.24, h * 0.1, w * 0.05), fill: '#3f6b45', name: 'Cactus elbow left' },
        { d: rounded(cx + w * 0.17, cy - h * 0.24, w * 0.13, h * 0.2, w * 0.065), fill: '#3f6b45', name: 'Cactus arm right' },
        { d: rounded(cx + w * 0.06, cy - h * 0.08, w * 0.24, h * 0.1, w * 0.05), fill: '#3f6b45', name: 'Cactus elbow right' },
        { d: poly([{ x: cx - w * 0.16, y: cy + h * 0.12 }, { x: cx + w * 0.16, y: cy + h * 0.12 }, { x: cx + w * 0.11, y: cy + h * 0.3 }, { x: cx - w * 0.11, y: cy + h * 0.3 }]), fill: '#a7653d', name: 'Cactus pot' },
        { d: circle(cx, cy - h * 0.37, w * 0.055), fill: '#d37893', name: 'Cactus flower' },
      ];
    case 'carrot':
      return [
        { d: `M${n(cx)} ${n(cy + h * 0.5)}L${n(cx - w * 0.16)} ${n(cy - h * 0.14)}Q${n(cx)} ${n(cy - h * 0.24)} ${n(cx + w * 0.16)} ${n(cy - h * 0.14)}Z`, fill: '#d9773f', name: 'Carrot root' },
        { d: leaf(cx - w * 0.03, cy - h * 0.16, w * 0.2, w * 0.055, -1.9), fill: '#4f7a5a', name: 'Carrot leaf' },
        { d: leaf(cx + w * 0.03, cy - h * 0.16, w * 0.22, w * 0.06, -1.2), fill: '#3f6b45', name: 'Carrot leaf' },
        { d: leaf(cx, cy - h * 0.17, w * 0.18, w * 0.05, -1.55), fill: '#7e9b82', name: 'Carrot leaf' },
        { d: `M${n(cx - w * 0.09)} ${n(cy + h * 0.08)}L${n(cx + w * 0.02)} ${n(cy + h * 0.04)}M${n(cx - w * 0.06)} ${n(cy + h * 0.22)}L${n(cx + w * 0.03)} ${n(cy + h * 0.19)}`, stroke: '#8a5a3b', strokeWidth: Math.max(1, w * 0.012), opacity: 0.55, name: 'Carrot line' },
      ];
    case 'atom':
      return [
        { d: ellipse(cx, cy, w * 0.44, h * 0.17, -0.5), stroke: '#2c8c99', strokeWidth: Math.max(2, w * 0.02), name: 'Atom orbit' },
        { d: ellipse(cx, cy, w * 0.44, h * 0.17, 0.6), stroke: '#74508f', strokeWidth: Math.max(2, w * 0.02), name: 'Atom orbit' },
        { d: ellipse(cx, cy, w * 0.17, h * 0.44, 0.1), stroke: '#2c8c99', strokeWidth: Math.max(2, w * 0.02), name: 'Atom orbit' },
        { d: circle(cx, cy, w * 0.12), fill: '#d9ad3f', name: 'Atom nucleus' },
        { d: circle(cx + w * 0.38, cy - h * 0.1, w * 0.045), fill: '#e2725b', name: 'Electron' },
        { d: circle(cx - w * 0.32, cy + h * 0.22, w * 0.04), fill: '#e2725b', name: 'Electron' },
        { d: circle(cx + w * 0.08, cy + h * 0.4, w * 0.035), fill: '#e2725b', name: 'Electron' },
      ];
    case 'compass':
      return [
        { d: ring(cx, cy, w * 0.44, w * 0.39), fill: '#c9a45c', fillRule: 'evenodd', name: 'Compass ring' },
        { d: star(cx, cy, w * 0.3, w * 0.09, 8), fill: '#e8cfa8', name: 'Compass rose' },
        { d: star(cx, cy, w * 0.3, w * 0.05, 4), fill: '#c94c5b', name: 'Compass north' },
        { d: circle(cx, cy, w * 0.045), fill: '#2c2119', name: 'Compass pin' },
        ...Array.from({ length: 8 }, (_, index) => {
          const angle = (index / 8) * TAU;
          return { d: `M${n(cx + Math.cos(angle) * w * 0.32)} ${n(cy + Math.sin(angle) * w * 0.32)}L${n(cx + Math.cos(angle) * w * 0.37)} ${n(cy + Math.sin(angle) * w * 0.37)}`, stroke: '#2c2119', strokeWidth: Math.max(1.5, w * 0.014), name: 'Compass tick' };
        }),
      ];
    case 'bear':
      return [
        { d: ellipse(cx, cy + h * 0.1, w * 0.32, h * 0.3), fill: '#e8e3d8', name: 'Bear body' },
        { d: circle(cx + w * 0.05, cy - h * 0.22, w * 0.22), fill: '#e8e3d8', name: 'Bear head' },
        { d: `${circle(cx - w * 0.1, cy - h * 0.38, w * 0.08)} ${circle(cx + w * 0.2, cy - h * 0.38, w * 0.08)}`, fill: '#d6d0c2', name: 'Bear ears' },
        { d: ellipse(cx + w * 0.11, cy - h * 0.17, w * 0.09, h * 0.06), fill: '#3a3731', name: 'Bear muzzle' },
        { d: `${circle(cx + w * 0.01, cy - h * 0.26, w * 0.022)} ${circle(cx + w * 0.15, cy - h * 0.26, w * 0.022)}`, fill: '#2c2119', name: 'Bear eyes' },
        { d: ellipse(cx - w * 0.2, cy + h * 0.34, w * 0.11, h * 0.055), fill: '#3a3731', name: 'Bear paw' },
        { d: ellipse(cx + w * 0.1, cy + h * 0.36, w * 0.11, h * 0.055), fill: '#3a3731', name: 'Bear paw' },
      ];
    case 'elephant':
      return [
        { d: `M${n(cx - w * 0.34)} ${n(cy - h * 0.06)}C${n(cx - w * 0.44)} ${n(cy + h * 0.08)} ${n(cx - w * 0.42)} ${n(cy + h * 0.24)} ${n(cx - w * 0.37)} ${n(cy + h * 0.33)}`, stroke: '#4c4a45', strokeWidth: Math.max(3, w * 0.035), name: 'Elephant tail' },
        { d: rounded(cx - w * 0.28, cy + h * 0.16, w * 0.12, h * 0.3, w * 0.035), fill: '#6e6b65', name: 'Elephant far hind leg' },
        { d: rounded(cx + w * 0.16, cy + h * 0.16, w * 0.11, h * 0.3, w * 0.035), fill: '#6e6b65', name: 'Elephant far front leg' },
        { d: ellipse(cx - w * 0.05, cy + h * 0.02, w * 0.34, h * 0.25), fill: '#8f8c86', name: 'Elephant body' },
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.08)}C${n(cx - w * 0.16)} ${n(cy - h * 0.3)} ${n(cx + w * 0.1)} ${n(cy - h * 0.3)} ${n(cx + w * 0.24)} ${n(cy - h * 0.12)}Z`, fill: '#8f8c86', name: 'Elephant back' },
        { d: rounded(cx - w * 0.14, cy + h * 0.18, w * 0.13, h * 0.28, w * 0.035), fill: '#8f8c86', name: 'Elephant near hind leg' },
        { d: rounded(cx + w * 0.02, cy + h * 0.18, w * 0.12, h * 0.28, w * 0.035), fill: '#8f8c86', name: 'Elephant near front leg' },
        { d: circle(cx + w * 0.3, cy - h * 0.04, w * 0.16), fill: '#8f8c86', name: 'Elephant head' },
        { d: `M${n(cx + w * 0.33)} ${n(cy - h * 0.02)}C${n(cx + w * 0.48)} ${n(cy + h * 0.06)} ${n(cx + w * 0.52)} ${n(cy + h * 0.24)} ${n(cx + w * 0.44)} ${n(cy + h * 0.4)}C${n(cx + w * 0.42)} ${n(cy + h * 0.45)} ${n(cx + w * 0.37)} ${n(cy + h * 0.43)} ${n(cx + w * 0.39)} ${n(cy + h * 0.36)}C${n(cx + w * 0.44)} ${n(cy + h * 0.22)} ${n(cx + w * 0.4)} ${n(cy + h * 0.07)} ${n(cx + w * 0.27)} ${n(cy + h * 0.04)}Z`, fill: '#8f8c86', name: 'Elephant trunk' },
        { d: ellipse(cx + w * 0.22, cy - h * 0.06, w * 0.13, h * 0.17), fill: '#7a776f', name: 'Elephant ear' },
        { d: `M${n(cx + w * 0.33)} ${n(cy + h * 0.12)}C${n(cx + w * 0.41)} ${n(cy + h * 0.15)} ${n(cx + w * 0.46)} ${n(cy + h * 0.12)} ${n(cx + w * 0.48)} ${n(cy + h * 0.07)}C${n(cx + w * 0.45)} ${n(cy + h * 0.14)} ${n(cx + w * 0.39)} ${n(cy + h * 0.19)} ${n(cx + w * 0.32)} ${n(cy + h * 0.18)}Z`, fill: '#efe9dd', name: 'Elephant tusk' },
        { d: circle(cx + w * 0.33, cy - h * 0.1, w * 0.018), fill: '#2c2119', name: 'Elephant eye' },
      ];
    case 'croissant':
      return [
        { d: `M${n(cx - w * 0.44)} ${n(cy + h * 0.18)}C${n(cx - w * 0.4)} ${n(cy - h * 0.34)} ${n(cx + w * 0.4)} ${n(cy - h * 0.34)} ${n(cx + w * 0.44)} ${n(cy + h * 0.18)}C${n(cx + w * 0.2)} ${n(cy + h * 0.02)} ${n(cx - w * 0.2)} ${n(cy + h * 0.02)} ${n(cx - w * 0.44)} ${n(cy + h * 0.18)}Z`, fill: '#d9ad3f', name: 'Croissant body' },
        ...[-0.24, -0.08, 0.08, 0.24].map((offset) => ({
          d: `M${n(cx + w * offset)} ${n(cy - h * 0.18)}Q${n(cx + w * (offset + 0.04))} ${n(cy - h * 0.02)} ${n(cx + w * offset)} ${n(cy + h * 0.12)}`,
          stroke: '#b8892c',
          strokeWidth: Math.max(2, w * 0.018),
          opacity: 0.55,
          name: 'Croissant fold',
        })),
        { d: `M${n(cx - w * 0.44)} ${n(cy + h * 0.18)}C${n(cx - w * 0.4)} ${n(cy - h * 0.34)} ${n(cx + w * 0.4)} ${n(cy - h * 0.34)} ${n(cx + w * 0.44)} ${n(cy + h * 0.18)}`, stroke: '#a7653d', strokeWidth: Math.max(2, w * 0.022), name: 'Croissant crust' },
      ];
    case 'reindeer':
      return [
        { d: ellipse(cx, cy + h * 0.12, w * 0.3, h * 0.15), fill: '#8a5a3b', name: 'Reindeer body' },
        { d: ellipse(cx + w * 0.24, cy - h * 0.14, w * 0.12, h * 0.1, 0.2), fill: '#a7653d', name: 'Reindeer head' },
        { d: `M${n(cx + w * 0.16)} ${n(cy - h * 0.04)}L${n(cx + w * 0.22)} ${n(cy - h * 0.28)}`, stroke: '#7b4a2f', strokeWidth: Math.max(2, w * 0.03), name: 'Reindeer neck' },
        { d: `M${n(cx + w * 0.26)} ${n(cy - h * 0.22)}L${n(cx + w * 0.22)} ${n(cy - h * 0.4)}M${n(cx + w * 0.22)} ${n(cy - h * 0.4)}L${n(cx + w * 0.14)} ${n(cy - h * 0.46)}M${n(cx + w * 0.22)} ${n(cy - h * 0.4)}L${n(cx + w * 0.3)} ${n(cy - h * 0.46)}`, stroke: '#6b4a31', strokeWidth: Math.max(2, w * 0.022), name: 'Reindeer antler' },
        { d: `M${n(cx - w * 0.18)} ${n(cy + h * 0.24)}V${n(cy + h * 0.42)}M${n(cx + w * 0.12)} ${n(cy + h * 0.24)}V${n(cy + h * 0.42)}`, stroke: '#7b4a2f', strokeWidth: Math.max(2, w * 0.024), name: 'Reindeer leg' },
        { d: `M${n(cx - w * 0.3)} ${n(cy + h * 0.08)}L${n(cx - w * 0.4)} ${n(cy - h * 0.04)}`, stroke: '#8a5a3b', strokeWidth: Math.max(2, w * 0.02), name: 'Reindeer tail' },
        { d: circle(cx + w * 0.28, cy - h * 0.16, w * 0.018), fill: '#2c2119', name: 'Reindeer eye' },
      ];
    case 'horse':
      return [
        { d: ellipse(cx - w * 0.02, cy + h * 0.14, w * 0.3, h * 0.15), fill: '#8a5a3b', name: 'Horse body' },
        { d: `M${n(cx + w * 0.2)} ${n(cy + h * 0.06)}C${n(cx + w * 0.29)} ${n(cy - h * 0.08)} ${n(cx + w * 0.26)} ${n(cy - h * 0.2)} ${n(cx + w * 0.36)} ${n(cy - h * 0.3)}L${n(cx + w * 0.44)} ${n(cy - h * 0.19)}C${n(cx + w * 0.36)} ${n(cy - h * 0.08)} ${n(cx + w * 0.34)} ${n(cy + h * 0.02)} ${n(cx + w * 0.3)} ${n(cy + h * 0.12)}Z`, fill: '#a7653d', name: 'Horse neck' },
        { d: ellipse(cx + w * 0.4, cy - h * 0.33, w * 0.11, h * 0.07, 0.38), fill: '#8a5a3b', name: 'Horse head' },
        { d: ellipse(cx + w * 0.47, cy - h * 0.27, w * 0.07, h * 0.045, 0.38), fill: '#7b4a2f', name: 'Horse muzzle' },
        { d: poly([{ x: cx + w * 0.35, y: cy - h * 0.4 }, { x: cx + w * 0.37, y: cy - h * 0.5 }, { x: cx + w * 0.41, y: cy - h * 0.4 }]), fill: '#7b4a2f', name: 'Horse ear' },
        { d: `M${n(cx + w * 0.25)} ${n(cy - h * 0.3)}C${n(cx + w * 0.17)} ${n(cy - h * 0.34)} ${n(cx + w * 0.14)} ${n(cy - h * 0.22)} ${n(cx + w * 0.13)} ${n(cy - h * 0.08)}`, stroke: '#4a3122', strokeWidth: Math.max(3, w * 0.045), name: 'Horse mane' },
        { d: `M${n(cx - w * 0.28)} ${n(cy + h * 0.02)}C${n(cx - w * 0.43)} ${n(cy + h * 0.08)} ${n(cx - w * 0.44)} ${n(cy + h * 0.26)} ${n(cx - w * 0.5)} ${n(cy + h * 0.34)}`, stroke: '#4a3122', strokeWidth: Math.max(4, w * 0.055), name: 'Horse tail' },
        { d: `M${n(cx - w * 0.2)} ${n(cy + h * 0.24)}L${n(cx - w * 0.23)} ${n(cy + h * 0.46)}M${n(cx - w * 0.06)} ${n(cy + h * 0.24)}L${n(cx - w * 0.04)} ${n(cy + h * 0.46)}M${n(cx + w * 0.1)} ${n(cy + h * 0.24)}L${n(cx + w * 0.07)} ${n(cy + h * 0.46)}M${n(cx + w * 0.24)} ${n(cy + h * 0.24)}L${n(cx + w * 0.27)} ${n(cy + h * 0.46)}`, stroke: '#7b4a2f', strokeWidth: Math.max(4, w * 0.05), name: 'Horse legs' },
        { d: `${rounded(cx - w * 0.27, cy + h * 0.42, w * 0.08, h * 0.05, h * 0.02)} ${rounded(cx - w * 0.08, cy + h * 0.42, w * 0.08, h * 0.05, h * 0.02)} ${rounded(cx + w * 0.03, cy + h * 0.42, w * 0.08, h * 0.05, h * 0.02)} ${rounded(cx + w * 0.23, cy + h * 0.42, w * 0.08, h * 0.05, h * 0.02)}`, fill: '#2c2119', name: 'Horse hooves' },
        { d: circle(cx + w * 0.42, cy - h * 0.35, w * 0.018), fill: '#2c2119', name: 'Horse eye' },
        ...(withRider
          ? [
              { d: ellipse(cx, cy + h * 0.49, w * 0.4, h * 0.035), fill: '#2c2119', opacity: 0.14, name: 'Horse shadow' },
              { d: rounded(cx - w * 0.16, cy - h * 0.02, w * 0.34, h * 0.11, w * 0.03), fill: '#c94c5b', name: 'Rider saddle blanket' },
              { d: rounded(cx - w * 0.08, cy - h * 0.3, w * 0.17, h * 0.28, w * 0.06), fill: '#f6efe2', name: 'Rider suit' },
              { d: rounded(cx - w * 0.13, cy - h * 0.18, w * 0.09, h * 0.16, w * 0.035), fill: '#d9ad3f', name: 'Rider backpack' },
              { d: circle(cx + w * 0.005, cy - h * 0.38, w * 0.085), fill: '#f6efe2', stroke: '#2c2119', strokeWidth: Math.max(2, w * 0.018), name: 'Rider helmet' },
              { d: rounded(cx - w * 0.045, cy - h * 0.405, w * 0.1, h * 0.055, w * 0.02), fill: '#2c8c99', name: 'Rider visor' },
              { d: `M${n(cx + w * 0.06)} ${n(cy - h * 0.24)}C${n(cx + w * 0.16)} ${n(cy - h * 0.2)} ${n(cx + w * 0.2)} ${n(cy - h * 0.12)} ${n(cx + w * 0.24)} ${n(cy - h * 0.08)}`, stroke: '#f6efe2', strokeWidth: Math.max(4, w * 0.045), name: 'Rider arm' },
              { d: `M${n(cx - w * 0.02)} ${n(cy - h * 0.04)}C${n(cx - w * 0.06)} ${n(cy + h * 0.1)} ${n(cx - w * 0.1)} ${n(cy + h * 0.16)} ${n(cx - w * 0.12)} ${n(cy + h * 0.22)}`, stroke: '#2c2119', strokeWidth: Math.max(4, w * 0.045), name: 'Rider leg' },
              { d: rounded(cx - w * 0.17, cy + h * 0.2, w * 0.09, h * 0.045, w * 0.02), fill: '#2c2119', name: 'Rider boot' },
            ]
          : []),
      ];
    case 'dinosaur':
      return [
        { d: ellipse(cx + w * 0.02, cy + h * 0.12, w * 0.28, h * 0.16, -0.08), fill: '#4f7a5a', name: 'Dinosaur body' },
        { d: `M${n(cx + w * 0.18)} ${n(cy + h * 0.04)}C${n(cx + w * 0.28)} ${n(cy - h * 0.14)} ${n(cx + w * 0.24)} ${n(cy - h * 0.3)} ${n(cx + w * 0.32)} ${n(cy - h * 0.4)}L${n(cx + w * 0.4)} ${n(cy - h * 0.38)}C${n(cx + w * 0.36)} ${n(cy - h * 0.22)} ${n(cx + w * 0.4)} ${n(cy - h * 0.08)} ${n(cx + w * 0.32)} ${n(cy + h * 0.04)}Z`, fill: '#5e8f73', name: 'Dinosaur neck' },
        { d: circle(cx + w * 0.37, cy - h * 0.42, w * 0.09), fill: '#5e8f73', name: 'Dinosaur head' },
        { d: circle(cx + w * 0.4, cy - h * 0.45, w * 0.018), fill: '#2c2119', name: 'Dinosaur eye' },
        { d: `M${n(cx - w * 0.16)} ${n(cy + h * 0.1)}C${n(cx - w * 0.34)} ${n(cy + h * 0.02)} ${n(cx - w * 0.42)} ${n(cy + h * 0.2)} ${n(cx - w * 0.5)} ${n(cy + h * 0.14)}`, stroke: '#4f7a5a', strokeWidth: Math.max(4, w * 0.055), name: 'Dinosaur tail' },
        { d: `M${n(cx - w * 0.1)} ${n(cy + h * 0.24)}V${n(cy + h * 0.42)}M${n(cx + w * 0.1)} ${n(cy + h * 0.24)}V${n(cy + h * 0.42)}`, stroke: '#4f7a5a', strokeWidth: Math.max(3, w * 0.04), name: 'Dinosaur legs' },
        { d: `M${n(cx - w * 0.16)} ${n(cy + h * 0.02)}L${n(cx - w * 0.12)} ${n(cy - h * 0.08)}L${n(cx - w * 0.06)} ${n(cy + h * 0.0)}L${n(cx)} ${n(cy - h * 0.1)}L${n(cx + w * 0.06)} ${n(cy + h * 0.0)}`, fill: '#d9ad3f', name: 'Dinosaur spikes' },
      ];
    case 'rooster':
      return [
        { d: ellipse(cx - w * 0.04, cy + h * 0.08, w * 0.25, h * 0.19), fill: '#a7653d', name: 'Rooster body' },
        { d: leaf(cx - w * 0.2, cy - h * 0.02, w * 0.34, w * 0.09, 2.8), fill: '#2f6b52', name: 'Rooster tail' },
        { d: leaf(cx - w * 0.22, cy + h * 0.06, w * 0.3, w * 0.08, 2.4), fill: '#c94c5b', name: 'Rooster tail' },
        { d: leaf(cx - w * 0.18, cy + h * 0.13, w * 0.26, w * 0.07, 2.0), fill: '#d9ad3f', name: 'Rooster tail' },
        { d: circle(cx + w * 0.17, cy - h * 0.12, w * 0.14), fill: '#c94c5b', name: 'Rooster head' },
        { d: `${circle(cx + w * 0.12, cy - h * 0.25, w * 0.045)} ${circle(cx + w * 0.18, cy - h * 0.26, w * 0.05)} ${circle(cx + w * 0.23, cy - h * 0.23, w * 0.04)}`, fill: '#d9ad3f', name: 'Rooster comb' },
        { d: poly([{ x: cx + w * 0.29, y: cy - h * 0.15 }, { x: cx + w * 0.4, y: cy - h * 0.1 }, { x: cx + w * 0.29, y: cy - h * 0.06 }]), fill: '#d9ad3f', name: 'Rooster beak' },
        { d: ellipse(cx + w * 0.3, cy - h * 0.03, w * 0.035, h * 0.055), fill: '#c94c5b', name: 'Rooster wattle' },
        { d: circle(cx + w * 0.21, cy - h * 0.15, w * 0.018), fill: '#2c2119', name: 'Rooster eye' },
        { d: `M${n(cx - w * 0.08)} ${n(cy + h * 0.26)}V${n(cy + h * 0.42)}M${n(cx + w * 0.08)} ${n(cy + h * 0.26)}V${n(cy + h * 0.42)}`, stroke: '#d9ad3f', strokeWidth: Math.max(2.5, w * 0.025), name: 'Rooster legs' },
      ];
    case 'meditation':
      return [
        { d: ring(cx, cy - h * 0.04, w * 0.38, w * 0.355), fill: '#d9ad3f', fillRule: 'evenodd', opacity: 0.55, name: 'Meditation halo' },
        { d: circle(cx, cy - h * 0.3, w * 0.11), fill: '#8a5a3b', name: 'Meditation head' },
        { d: `M${n(cx - w * 0.17)} ${n(cy + h * 0.14)}C${n(cx - w * 0.15)} ${n(cy - h * 0.14)} ${n(cx + w * 0.15)} ${n(cy - h * 0.14)} ${n(cx + w * 0.17)} ${n(cy + h * 0.14)}Z`, fill: '#74508f', name: 'Meditation torso' },
        { d: `M${n(cx - w * 0.3)} ${n(cy + h * 0.24)}C${n(cx - w * 0.12)} ${n(cy + h * 0.08)} ${n(cx + w * 0.12)} ${n(cy + h * 0.08)} ${n(cx + w * 0.3)} ${n(cy + h * 0.24)}C${n(cx + w * 0.16)} ${n(cy + h * 0.34)} ${n(cx - w * 0.16)} ${n(cy + h * 0.34)} ${n(cx - w * 0.3)} ${n(cy + h * 0.24)}Z`, fill: '#5b3f6e', name: 'Meditation legs' },
        { d: `M${n(cx - w * 0.14)} ${n(cy - h * 0.06)}C${n(cx - w * 0.28)} ${n(cy + h * 0.04)} ${n(cx - w * 0.3)} ${n(cy + h * 0.18)} ${n(cx - w * 0.2)} ${n(cy + h * 0.2)}M${n(cx + w * 0.14)} ${n(cy - h * 0.06)}C${n(cx + w * 0.28)} ${n(cy + h * 0.04)} ${n(cx + w * 0.3)} ${n(cy + h * 0.18)} ${n(cx + w * 0.2)} ${n(cy + h * 0.2)}`, stroke: '#8a5a3b', strokeWidth: Math.max(2.5, w * 0.03), name: 'Meditation arms' },
        { d: `M${n(cx - w * 0.11)} ${n(cy - h * 0.39)}C${n(cx - w * 0.3)} ${n(cy - h * 0.6)} ${n(cx + w * 0.3)} ${n(cy - h * 0.6)} ${n(cx + w * 0.11)} ${n(cy - h * 0.39)}`, stroke: '#d9ad3f', strokeWidth: Math.max(2, w * 0.022), opacity: 0.7, name: 'Meditation sun' },
      ];
    case 'pepper':
      return [
        { d: `M${n(cx - w * 0.12)} ${n(cy - h * 0.3)}C${n(cx + w * 0.2)} ${n(cy - h * 0.3)} ${n(cx + w * 0.26)} ${n(cy + h * 0.12)} ${n(cx + w * 0.04)} ${n(cy + h * 0.46)}C${n(cx - w * 0.2)} ${n(cy + h * 0.4)} ${n(cx - w * 0.28)} ${n(cy - h * 0.04)} ${n(cx - w * 0.12)} ${n(cy - h * 0.3)}Z`, fill: '#c94c5b', name: 'Pepper' },
        { d: `M${n(cx - w * 0.04)} ${n(cy - h * 0.32)}C${n(cx - w * 0.06)} ${n(cy - h * 0.43)} ${n(cx + w * 0.04)} ${n(cy - h * 0.44)} ${n(cx + w * 0.03)} ${n(cy - h * 0.34)}`, stroke: '#4f7a5a', strokeWidth: Math.max(3, w * 0.035), name: 'Pepper stem' },
        { d: leaf(cx + w * 0.1, cy - h * 0.38, w * 0.24, w * 0.07, -0.25), fill: '#4f7a5a', name: 'Pepper leaf' },
        { d: `M${n(cx - w * 0.05)} ${n(cy - h * 0.18)}C${n(cx - w * 0.02)} ${n(cy + h * 0.02)} ${n(cx - w * 0.02)} ${n(cy + h * 0.2)} ${n(cx - w * 0.04)} ${n(cy + h * 0.36)}`, stroke: '#f6e8d8', strokeWidth: Math.max(2, w * 0.02), opacity: 0.45, name: 'Pepper highlight' },
      ];
    case 'pencil':
      return [
        { d: rounded(cx - w * 0.11, cy - h * 0.4, w * 0.22, h * 0.62, w * 0.03), fill: '#d9ad3f', name: 'Pencil body' },
        { d: rounded(cx - w * 0.11, cy - h * 0.4, w * 0.22, h * 0.1, w * 0.025), fill: '#d37893', name: 'Pencil eraser' },
        { d: `M${n(cx - w * 0.11)} ${n(cy - h * 0.3)}H${n(cx + w * 0.11)}`, stroke: '#b8a06a', strokeWidth: Math.max(2, w * 0.022), name: 'Pencil ferrule' },
        { d: poly([{ x: cx - w * 0.11, y: cy + h * 0.22 }, { x: cx + w * 0.11, y: cy + h * 0.22 }, { x: cx, y: cy + h * 0.46 }]), fill: '#e8cfa8', name: 'Pencil wood' },
        { d: poly([{ x: cx - w * 0.035, y: cy + h * 0.39 }, { x: cx + w * 0.035, y: cy + h * 0.39 }, { x: cx, y: cy + h * 0.46 }]), fill: '#2c2119', name: 'Pencil lead' },
        { d: `M${n(cx - w * 0.02)} ${n(cy - h * 0.26)}V${n(cy + h * 0.18)}`, stroke: '#f6e8d8', strokeWidth: Math.max(1.5, w * 0.018), opacity: 0.45, name: 'Pencil highlight' },
      ];
    case 'cheese':
      return [
        { d: poly([{ x: cx - w * 0.42, y: cy + h * 0.28 }, { x: cx + w * 0.1, y: cy + h * 0.28 }, { x: cx + w * 0.42, y: cy - h * 0.18 }, { x: cx + w * 0.14, y: cy - h * 0.3 }, { x: cx - w * 0.28, y: cy - h * 0.06 }]), fill: '#d9ad3f', name: 'Cheese wedge' },
        { d: circle(cx - w * 0.12, cy + h * 0.08, w * 0.06), fill: '#b8892c', name: 'Cheese hole' },
        { d: circle(cx + w * 0.12, cy + h * 0.12, w * 0.045), fill: '#b8892c', name: 'Cheese hole' },
        { d: circle(cx + w * 0.2, cy - h * 0.12, w * 0.035), fill: '#b8892c', name: 'Cheese hole' },
        { d: `M${n(cx + w * 0.1)} ${n(cy + h * 0.28)}L${n(cx + w * 0.42)} ${n(cy - h * 0.18)}`, stroke: '#f6e8d8', strokeWidth: Math.max(2, w * 0.022), opacity: 0.55, name: 'Cheese rind' },
      ];
    case 'mask':
      return [
        { d: `${rounded(cx - w * 0.42, cy - h * 0.26, w * 0.8, h * 0.4, h * 0.2)} ${circle(cx - w * 0.18, cy - h * 0.06, w * 0.09)} ${circle(cx + w * 0.18, cy - h * 0.06, w * 0.09)}`, fill: '#f6efe2', fillRule: 'evenodd', name: 'Theatre mask' },
        { d: `M${n(cx - w * 0.2)} ${n(cy + h * 0.09)}Q${n(cx)} ${n(cy + h * 0.24)} ${n(cx + w * 0.2)} ${n(cy + h * 0.09)}`, stroke: '#c94c5b', strokeWidth: Math.max(2.5, w * 0.03), name: 'Mask smile' },
        { d: `M${n(cx - w * 0.32)} ${n(cy - h * 0.2)}Q${n(cx)} ${n(cy - h * 0.4)} ${n(cx + w * 0.32)} ${n(cy - h * 0.2)}`, stroke: '#d9ad3f', strokeWidth: Math.max(2, w * 0.024), opacity: 0.8, name: 'Mask brow' },
        { d: ellipse(cx - w * 0.45, cy - h * 0.05, w * 0.06, h * 0.11, 0.2), fill: '#d9ad3f', name: 'Mask ribbon' },
        { d: ellipse(cx + w * 0.45, cy - h * 0.05, w * 0.06, h * 0.11, -0.2), fill: '#d9ad3f', name: 'Mask ribbon' },
      ];
    case 'castle':
      return [
        { d: poly([{ x: cx - w * 0.4, y: cy + h * 0.4 }, { x: cx - w * 0.4, y: cy - h * 0.06 }, { x: cx + w * 0.4, y: cy - h * 0.06 }, { x: cx + w * 0.4, y: cy + h * 0.4 }]), fill: '#b8a7c9', name: 'Castle wall' },
        { d: rounded(cx - w * 0.46, cy - h * 0.34, w * 0.16, h * 0.56, w * 0.02), fill: '#9d89b3', name: 'Castle tower left' },
        { d: rounded(cx + w * 0.3, cy - h * 0.34, w * 0.16, h * 0.56, w * 0.02), fill: '#9d89b3', name: 'Castle tower right' },
        { d: rounded(cx - w * 0.11, cy - h * 0.34, w * 0.22, h * 0.5, w * 0.02), fill: '#c4b6d4', name: 'Castle keep' },
        { d: `${poly([{ x: cx - w * 0.48, y: cy - h * 0.34 }, { x: cx - w * 0.42, y: cy - h * 0.46 }, { x: cx - w * 0.34, y: cy - h * 0.34 }])} ${poly([{ x: cx + w * 0.34, y: cy - h * 0.34 }, { x: cx + w * 0.42, y: cy - h * 0.46 }, { x: cx + w * 0.48, y: cy - h * 0.34 }])} ${poly([{ x: cx - w * 0.11, y: cy - h * 0.34 }, { x: cx, y: cy - h * 0.52 }, { x: cx + w * 0.11, y: cy - h * 0.34 }])}`, fill: '#6b5a7d', name: 'Castle roofs' },
        { d: `M${n(cx - w * 0.07)} ${n(cy + h * 0.4)}V${n(cy + h * 0.18)}A${n(w * 0.07)} ${n(h * 0.09)} 0 0 1 ${n(cx + w * 0.07)} ${n(cy + h * 0.18)}V${n(cy + h * 0.4)}Z`, fill: '#5b4636', name: 'Castle gate' },
        { d: `M${n(cx - w * 0.3)} ${n(cy + h * 0.1)}H${n(cx - w * 0.2)}V${n(cy + h * 0.2)}H${n(cx - w * 0.3)}Z`, fill: '#5b4636', opacity: 0.8, name: 'Castle window' },
        { d: `M${n(cx + w * 0.2)} ${n(cy + h * 0.1)}H${n(cx + w * 0.3)}V${n(cy + h * 0.2)}H${n(cx + w * 0.2)}Z`, fill: '#5b4636', opacity: 0.8, name: 'Castle window' },
      ];
    case 'wheat': {
      // Fat, clearly separated kernels with fine awns. The old angled pairs
      // touched at the stem and read as a stack of chevrons.
      const gold = '#d9ad3f';
      const goldDeep = '#b8862f';
      const stemTop = cy - h * 0.4;
      const grains: VectorShape[] = [];
      for (let index = 0; index < 7; index++) {
        const y = cy - h * 0.25 + index * h * 0.082;
        for (const dir of [-1, 1] as const) {
          const gx = cx + dir * w * 0.062;
          const gy = y + (index % 2 === 0 ? (dir < 0 ? 0 : h * 0.018) : dir < 0 ? h * 0.018 : 0);
          grains.push({ d: ellipse(gx, gy, w * 0.05, h * 0.03, dir * 0.6), fill: index % 3 === 0 ? goldDeep : gold, name: 'Wheat grain' });
          grains.push({
            d: `M${n(gx + dir * w * 0.032)} ${n(gy - h * 0.018)}L${n(gx + dir * w * 0.085)} ${n(gy - h * 0.1)}`,
            stroke: '#a7653d',
            strokeWidth: Math.max(0.9, w * 0.009),
            name: 'Wheat awn',
          });
        }
      }
      return [
        { d: `M${n(cx)} ${n(cy + h * 0.5)}L${n(cx)} ${n(stemTop)}`, stroke: '#a7653d', strokeWidth: Math.max(2, w * 0.02), name: 'Wheat stem' },
        { d: leaf(cx - w * 0.02, cy + h * 0.22, w * 0.2, w * 0.055, 2.55), fill: '#7e9b82', name: 'Wheat leaf' },
        ...grains,
        { d: ellipse(cx, stemTop, w * 0.035, h * 0.06), fill: gold, name: 'Wheat tip' },
        { d: `M${n(cx)} ${n(stemTop - h * 0.05)}L${n(cx)} ${n(stemTop - h * 0.12)}`, stroke: '#a7653d', strokeWidth: Math.max(1, w * 0.01), name: 'Wheat awn' },
      ];
    }
    case 'cloud':
      return [
        { d: `${circle(cx - w * 0.17, cy + h * 0.02, w * 0.14)} ${circle(cx, cy - h * 0.08, w * 0.18)} ${circle(cx + w * 0.18, cy + h * 0.02, w * 0.13)} ${rounded(cx - w * 0.28, cy, w * 0.56, h * 0.15, h * 0.075)}`, fill: '#eef4f6', name: 'Cloud' },
        { d: rounded(cx - w * 0.24, cy + h * 0.1, w * 0.48, h * 0.045, h * 0.02), fill: '#c9dde3', opacity: 0.75, name: 'Cloud base' },
      ];
    case 'rain':
      return [
        { d: `${circle(cx - w * 0.17, cy - h * 0.12, w * 0.14)} ${circle(cx, cy - h * 0.22, w * 0.18)} ${circle(cx + w * 0.18, cy - h * 0.12, w * 0.13)} ${rounded(cx - w * 0.28, cy - h * 0.1, w * 0.56, h * 0.15, h * 0.075)}`, fill: '#7e9bb5', name: 'Rain cloud' },
        ...Array.from({ length: 4 }, (_, index) => ({
          d: `M${n(cx - w * 0.2 + index * w * 0.13)} ${n(cy + h * 0.12)}L${n(cx - w * 0.24 + index * w * 0.13)} ${n(cy + h * 0.3)}`,
          stroke: '#3f7f9a',
          strokeWidth: Math.max(2, w * 0.026),
          name: 'Rain drop',
        })),
      ];
    case 'snow':
      return [
        ...Array.from({ length: 3 }, (_, index) => {
          const angle = (index / 3) * Math.PI;
          return {
            d: `M${n(cx - Math.cos(angle) * w * 0.3)} ${n(cy - Math.sin(angle) * w * 0.3)}L${n(cx + Math.cos(angle) * w * 0.3)} ${n(cy + Math.sin(angle) * w * 0.3)}`,
            stroke: '#5b8fa8',
            strokeWidth: Math.max(2, w * 0.022),
            name: 'Snow crystal',
          };
        }),
        ...Array.from({ length: 6 }, (_, index) => {
          const angle = (index / 6) * TAU;
          const x = cx + Math.cos(angle) * w * 0.22;
          const y = cy + Math.sin(angle) * w * 0.22;
          return {
            d: `M${n(cx + Math.cos(angle) * w * 0.16)} ${n(cy + Math.sin(angle) * w * 0.16)}L${n(x)} ${n(y)}M${n(x)} ${n(y)}L${n(x - Math.sin(angle) * w * 0.05)} ${n(y + Math.cos(angle) * w * 0.05)}`,
            stroke: '#5b8fa8',
            strokeWidth: Math.max(1.4, w * 0.014),
            name: 'Snow branch',
          };
        }),
      ];
    case 'cart':
      return [
        { d: poly([{ x: cx - w * 0.26, y: cy - h * 0.14 }, { x: cx + w * 0.2, y: cy - h * 0.14 }, { x: cx + w * 0.14, y: cy + h * 0.12 }, { x: cx - w * 0.2, y: cy + h * 0.12 }]), fill: '#355c9a', name: 'Cart basket' },
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.22)}L${n(cx - w * 0.25)} ${n(cy - h * 0.14)}`, stroke: '#355c9a', strokeWidth: Math.max(2, w * 0.024), name: 'Cart handle' },
        { d: circle(cx - w * 0.13, cy + h * 0.22, w * 0.045), fill: '#1f3a5f', name: 'Cart wheel' },
        { d: circle(cx + w * 0.1, cy + h * 0.22, w * 0.045), fill: '#1f3a5f', name: 'Cart wheel' },
        { d: `M${n(cx - w * 0.13)} ${n(cy - h * 0.02)}H${n(cx + w * 0.12)}`, stroke: '#f6f2e8', strokeWidth: Math.max(2, w * 0.022), opacity: 0.75, name: 'Cart stripe' },
      ];
    case 'bag':
      return [
        { d: rounded(cx - w * 0.24, cy - h * 0.14, w * 0.48, h * 0.5, w * 0.045), fill: '#c94c5b', name: 'Shopping bag' },
        { d: `M${n(cx - w * 0.12)} ${n(cy - h * 0.14)}C${n(cx - w * 0.12)} ${n(cy - h * 0.38)} ${n(cx + w * 0.12)} ${n(cy - h * 0.38)} ${n(cx + w * 0.12)} ${n(cy - h * 0.14)}`, stroke: '#8a2f3c', strokeWidth: Math.max(2, w * 0.026), name: 'Bag handle' },
        { d: circle(cx, cy + h * 0.08, w * 0.035), fill: '#f6efe2', opacity: 0.7, name: 'Bag mark' },
      ];
    case 'wallet':
      return [
        { d: rounded(cx - w * 0.26, cy - h * 0.16, w * 0.52, h * 0.34, w * 0.035), fill: '#2f6b52', name: 'Wallet' },
        { d: `M${n(cx - w * 0.26)} ${n(cy + h * 0.02)}H${n(cx + w * 0.26)}`, stroke: '#1d3f31', strokeWidth: Math.max(1.5, w * 0.014), opacity: 0.6, name: 'Wallet fold' },
        { d: rounded(cx + w * 0.04, cy - h * 0.02, w * 0.22, h * 0.14, w * 0.025), fill: '#d9ad3f', name: 'Wallet clasp' },
        { d: circle(cx + w * 0.15, cy + h * 0.05, w * 0.022), fill: '#1d3f31', name: 'Wallet button' },
      ];
    case 'chat':
      return [
        { d: `${rounded(cx - w * 0.3, cy - h * 0.24, w * 0.6, h * 0.4, w * 0.1)}`, fill: '#74508f', name: 'Chat bubble' },
        { d: poly([{ x: cx - w * 0.12, y: cy + h * 0.14 }, { x: cx - w * 0.2, y: cy + h * 0.3 }, { x: cx + w * 0.02, y: cy + h * 0.15 }]), fill: '#74508f', name: 'Chat tail' },
        ...[-0.1, 0, 0.1].map((x) => ({ d: circle(cx + w * x, cy - h * 0.04, w * 0.03), fill: '#f6efe2', name: 'Chat dot' })),
      ];
    case 'bell':
      return [
        { d: `M${n(cx - w * 0.24)} ${n(cy + h * 0.12)}C${n(cx - w * 0.22)} ${n(cy - h * 0.1)} ${n(cx - w * 0.14)} ${n(cy - h * 0.3)} ${n(cx)} ${n(cy - h * 0.3)}C${n(cx + w * 0.14)} ${n(cy - h * 0.3)} ${n(cx + w * 0.22)} ${n(cy - h * 0.1)} ${n(cx + w * 0.24)} ${n(cy + h * 0.12)}Z`, fill: '#d9ad3f', name: 'Bell' },
        { d: rounded(cx - w * 0.26, cy + h * 0.1, w * 0.52, h * 0.06, h * 0.03), fill: '#a87a20', name: 'Bell rim' },
        { d: circle(cx, cy + h * 0.23, w * 0.05), fill: '#a87a20', name: 'Bell clapper' },
        { d: circle(cx, cy - h * 0.36, w * 0.035), fill: '#a87a20', name: 'Bell loop' },
      ];
    case 'dumbbell':
      return [
        { d: rounded(cx - w * 0.34, cy - h * 0.1, w * 0.12, h * 0.2, w * 0.026), fill: '#1a1d22', name: 'Dumbbell weight' },
        { d: rounded(cx + w * 0.22, cy - h * 0.1, w * 0.12, h * 0.2, w * 0.026), fill: '#1a1d22', name: 'Dumbbell weight' },
        { d: rounded(cx - w * 0.24, cy - h * 0.055, w * 0.07, h * 0.11, w * 0.02), fill: '#5c6168', name: 'Dumbbell collar' },
        { d: rounded(cx + w * 0.17, cy - h * 0.055, w * 0.07, h * 0.11, w * 0.02), fill: '#5c6168', name: 'Dumbbell collar' },
        { d: rounded(cx - w * 0.17, cy - h * 0.026, w * 0.34, h * 0.052, h * 0.026), fill: '#8b9098', name: 'Dumbbell bar' },
      ];
    case 'bicycle':
      return [
        { d: circle(cx - w * 0.26, cy + h * 0.16, w * 0.13), stroke: '#2c3a4a', strokeWidth: Math.max(2, w * 0.024), name: 'Bicycle wheel' },
        { d: circle(cx + w * 0.26, cy + h * 0.16, w * 0.13), stroke: '#2c3a4a', strokeWidth: Math.max(2, w * 0.024), name: 'Bicycle wheel' },
        { d: `M${n(cx - w * 0.26)} ${n(cy + h * 0.16)}L${n(cx - w * 0.05)} ${n(cy - h * 0.12)}L${n(cx + w * 0.16)} ${n(cy - h * 0.08)}L${n(cx + w * 0.26)} ${n(cy + h * 0.16)}M${n(cx - w * 0.05)} ${n(cy - h * 0.12)}L${n(cx - w * 0.08)} ${n(cy + h * 0.16)}M${n(cx - w * 0.08)} ${n(cy + h * 0.16)}L${n(cx + w * 0.16)} ${n(cy - h * 0.08)}`, stroke: '#c94c5b', strokeWidth: Math.max(2, w * 0.024), name: 'Bicycle frame' },
        { d: rounded(cx - w * 0.13, cy - h * 0.19, w * 0.14, h * 0.045, h * 0.02), fill: '#2c3a4a', name: 'Bicycle seat' },
        { d: `M${n(cx + w * 0.12)} ${n(cy - h * 0.12)}L${n(cx + w * 0.22)} ${n(cy - h * 0.2)}M${n(cx + w * 0.17)} ${n(cy - h * 0.2)}H${n(cx + w * 0.27)}`, stroke: '#2c3a4a', strokeWidth: Math.max(2, w * 0.022), name: 'Bicycle handlebar' },
      ];
    case 'surfboard':
      return [
        { d: `M${n(cx)} ${n(cy - h * 0.48)}C${n(cx + w * 0.2)} ${n(cy - h * 0.24)} ${n(cx + w * 0.2)} ${n(cy + h * 0.22)} ${n(cx)} ${n(cy + h * 0.48)}C${n(cx - w * 0.2)} ${n(cy + h * 0.22)} ${n(cx - w * 0.2)} ${n(cy - h * 0.24)} ${n(cx)} ${n(cy - h * 0.48)}Z`, fill: '#e8cfa8', name: 'Surfboard' },
        { d: `M${n(cx)} ${n(cy - h * 0.42)}V${n(cy + h * 0.42)}`, stroke: '#c94c5b', strokeWidth: Math.max(2, w * 0.026), name: 'Surfboard stripe' },
        { d: `M${n(cx - w * 0.18)} ${n(cy + h * 0.04)}C${n(cx - w * 0.06)} ${n(cy + h * 0.0)} ${n(cx + w * 0.06)} ${n(cy + h * 0.1)} ${n(cx + w * 0.18)} ${n(cy + h * 0.06)}`, stroke: '#2c8c99', strokeWidth: Math.max(2, w * 0.02), opacity: 0.85, name: 'Surfboard wave' },
      ];
    case 'rollingpin':
      return [
        { d: rounded(cx - w * 0.34, cy - h * 0.1, w * 0.5, h * 0.2, h * 0.06), fill: '#d8b07a', name: 'Rolling pin' },
        { d: rounded(cx - w * 0.42, cy - h * 0.035, w * 0.08, h * 0.07, h * 0.03), fill: '#8a5a3b', name: 'Rolling pin handle' },
        { d: rounded(cx + w * 0.16, cy - h * 0.035, w * 0.08, h * 0.07, h * 0.03), fill: '#8a5a3b', name: 'Rolling pin handle' },
        { d: `M${n(cx - w * 0.24)} ${n(cy - h * 0.1)}V${n(cy + h * 0.1)}M${n(cx - w * 0.12)} ${n(cy - h * 0.1)}V${n(cy + h * 0.1)}M${n(cx)} ${n(cy - h * 0.1)}V${n(cy + h * 0.1)}`, stroke: '#a87a4f', strokeWidth: Math.max(1, w * 0.011), opacity: 0.5, name: 'Rolling pin grain' },
      ];
    case 'bee':
      return [
        { d: poly([{ x: cx + w * 0.31, y: cy + h * 0.02 }, { x: cx + w * 0.4, y: cy + h * 0.06 }, { x: cx + w * 0.31, y: cy + h * 0.09 }]), fill: '#2c2119', name: 'Bee stinger' },
        { d: ellipse(cx + w * 0.04, cy + h * 0.04, w * 0.29, h * 0.18, -0.06), fill: '#e8b23a', stroke: '#2c2119', strokeWidth: Math.max(2.5, w * 0.02), name: 'Bee body' },
        { d: `M${n(cx - w * 0.03)} ${n(cy - h * 0.12)}C${n(cx - w * 0.01)} ${n(cy - h * 0.02)} ${n(cx - w * 0.01)} ${n(cy + h * 0.09)} ${n(cx - w * 0.02)} ${n(cy + h * 0.2)}M${n(cx + w * 0.09)} ${n(cy - h * 0.13)}C${n(cx + w * 0.1)} ${n(cy - h * 0.02)} ${n(cx + w * 0.1)} ${n(cy + h * 0.09)} ${n(cx + w * 0.09)} ${n(cy + h * 0.2)}`, stroke: '#2c2119', strokeWidth: Math.max(3, w * 0.032), name: 'Bee stripe' },
        { d: `M${n(cx + w * 0.15)} ${n(cy - h * 0.12)}C${n(cx + w * 0.17)} ${n(cy - h * 0.02)} ${n(cx + w * 0.17)} ${n(cy + h * 0.08)} ${n(cx + w * 0.15)} ${n(cy + h * 0.18)}`, stroke: '#2c2119', strokeWidth: Math.max(2.4, w * 0.024), name: 'Bee stripe' },
        { d: ellipse(cx - w * 0.08, cy - h * 0.17, w * 0.18, h * 0.1, -0.42), fill: '#c9d4dc', stroke: '#2c2119', strokeWidth: Math.max(2, w * 0.016), opacity: 0.95, name: 'Bee wing' },
        { d: ellipse(cx + w * 0.08, cy - h * 0.2, w * 0.15, h * 0.085, 0.38), fill: '#c9d4dc', stroke: '#2c2119', strokeWidth: Math.max(2, w * 0.016), opacity: 0.9, name: 'Bee wing' },
        { d: circle(cx - w * 0.26, cy + h * 0.02, w * 0.065), fill: '#2c2119', name: 'Bee head' },
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.04)}C${n(cx - w * 0.36)} ${n(cy - h * 0.12)} ${n(cx - w * 0.38)} ${n(cy - h * 0.14)} ${n(cx - w * 0.4)} ${n(cy - h * 0.1)}M${n(cx - w * 0.29)} ${n(cy + h * 0.04)}C${n(cx - w * 0.34)} ${n(cy + h * 0.12)} ${n(cx - w * 0.32)} ${n(cy + h * 0.18)} ${n(cx - w * 0.36)} ${n(cy + h * 0.2)}`, stroke: '#2c2119', strokeWidth: Math.max(1.8, w * 0.016), name: 'Bee antenna' },
        { d: `M${n(cx + w * 0.06)} ${n(cy + h * 0.2)}L${n(cx + w * 0.04)} ${n(cy + h * 0.28)}M${n(cx + w * 0.16)} ${n(cy + h * 0.18)}L${n(cx + w * 0.18)} ${n(cy + h * 0.27)}`, stroke: '#2c2119', strokeWidth: Math.max(1.8, w * 0.015), name: 'Bee leg' },
      ];
    case 'palm':
      return [
        { d: `M${n(cx)} ${n(cy + h * 0.48)}C${n(cx - w * 0.04)} ${n(cy + h * 0.16)} ${n(cx + w * 0.02)} ${n(cy - h * 0.1)} ${n(cx + w * 0.02)} ${n(cy - h * 0.26)}`, stroke: '#8a5a3b', strokeWidth: Math.max(3, w * 0.045), name: 'Palm trunk' },
        ...Array.from({ length: 6 }, (_, index) => {
          const angle = -Math.PI * 0.9 + (index / 5) * Math.PI * 0.8;
          return {
            d: leaf(cx + w * 0.02, cy - h * 0.26, w * 0.36, w * 0.09, angle),
            fill: index % 2 ? '#3f6b45' : '#5e8f73',
            name: 'Palm frond',
          };
        }),
        { d: circle(cx - w * 0.02, cy - h * 0.24, w * 0.045), fill: '#a7653d', name: 'Coconut' },
        { d: circle(cx + w * 0.07, cy - h * 0.21, w * 0.04), fill: '#8a5a3b', name: 'Coconut' },
      ];
    case 'cocoa':
      return [
        { d: ellipse(cx, cy + h * 0.02, w * 0.19, h * 0.32, -0.3), fill: '#8a4a2f', name: 'Cocoa pod' },
        { d: `M${n(cx - w * 0.1)} ${n(cy - h * 0.2)}C${n(cx - w * 0.14)} ${n(cy)} ${n(cx - w * 0.08)} ${n(cy + h * 0.18)} ${n(cx + w * 0.02)} ${n(cy + h * 0.3)}M${n(cx - w * 0.02)} ${n(cy - h * 0.27)}C${n(cx - w * 0.04)} ${n(cy)} ${n(cx + w * 0.02)} ${n(cy + h * 0.2)} ${n(cx + w * 0.12)} ${n(cy + h * 0.27)}`, stroke: '#5e2f1e', strokeWidth: Math.max(1.4, w * 0.014), opacity: 0.6, name: 'Cocoa ridge' },
        { d: leaf(cx + w * 0.18, cy - h * 0.18, w * 0.32, w * 0.075, -0.8), fill: '#3f6b45', name: 'Cocoa leaf' },
        { d: leaf(cx + w * 0.22, cy + h * 0.02, w * 0.28, w * 0.065, -0.2), fill: '#5e8f73', name: 'Cocoa leaf' },
      ];
    case 'razor':
      return [
        { d: rounded(cx - w * 0.055, cy - h * 0.02, w * 0.11, h * 0.4, w * 0.045), fill: '#2c3a4a', name: 'Razor handle' },
        { d: rounded(cx - w * 0.17, cy - h * 0.24, w * 0.34, h * 0.12, w * 0.035), fill: '#c9a45c', name: 'Razor head' },
        { d: `M${n(cx - w * 0.13)} ${n(cy - h * 0.18)}H${n(cx + w * 0.13)}M${n(cx - w * 0.13)} ${n(cy - h * 0.15)}H${n(cx + w * 0.13)}`, stroke: '#6b5228', strokeWidth: Math.max(1, w * 0.01), opacity: 0.7, name: 'Razor blade' },
      ];
    case 'comb':
      return [
        { d: rounded(cx - w * 0.28, cy - h * 0.04, w * 0.56, h * 0.12, w * 0.03), fill: '#2c3a4a', name: 'Comb spine' },
        ...Array.from({ length: 9 }, (_, index) => ({
          d: `M${n(cx - w * 0.24 + index * w * 0.06)} ${n(cy + h * 0.08)}V${n(cy + h * 0.28)}`,
          stroke: '#2c3a4a',
          strokeWidth: Math.max(2, w * 0.022),
          name: 'Comb tooth',
        })),
      ];
    case 'headphones':
      return [
        { d: `M${n(cx - w * 0.3)} ${n(cy + h * 0.06)}V${n(cy - h * 0.06)}C${n(cx - w * 0.28)} ${n(cy - h * 0.34)} ${n(cx + w * 0.28)} ${n(cy - h * 0.34)} ${n(cx + w * 0.3)} ${n(cy - h * 0.06)}V${n(cy + h * 0.06)}`, stroke: '#1f3a5f', strokeWidth: Math.max(3, w * 0.042), name: 'Headphone band' },
        { d: rounded(cx - w * 0.38, cy - h * 0.03, w * 0.14, h * 0.26, w * 0.06), fill: '#5b6cff', name: 'Headphone cup' },
        { d: rounded(cx + w * 0.24, cy - h * 0.03, w * 0.14, h * 0.26, w * 0.06), fill: '#5b6cff', name: 'Headphone cup' },
        { d: rounded(cx - w * 0.34, cy + h * 0.01, w * 0.06, h * 0.18, w * 0.03), fill: '#2c3a4a', opacity: 0.55, name: 'Headphone cushion' },
        { d: rounded(cx + w * 0.28, cy + h * 0.01, w * 0.06, h * 0.18, w * 0.03), fill: '#2c3a4a', opacity: 0.55, name: 'Headphone cushion' },
      ];
    case 'globe':
      return [
        { d: circle(cx, cy, w * 0.32), fill: '#2c8c99', name: 'Globe' },
        { d: ellipse(cx, cy, w * 0.13, h * 0.32), stroke: '#e8f4f2', strokeWidth: Math.max(1.4, w * 0.014), opacity: 0.8, name: 'Globe meridian' },
        { d: ellipse(cx, cy, w * 0.26, h * 0.1), stroke: '#e8f4f2', strokeWidth: Math.max(1.4, w * 0.014), opacity: 0.8, name: 'Globe parallel' },
        { d: `M${n(cx - w * 0.32)} ${n(cy)}H${n(cx + w * 0.32)}M${n(cx)} ${n(cy - h * 0.32)}V${n(cy + h * 0.32)}`, stroke: '#e8f4f2', strokeWidth: Math.max(1.2, w * 0.01), opacity: 0.5, name: 'Globe axis' },
      ];
    case 'pin':
      return [
        { d: `M${n(cx)} ${n(cy + h * 0.42)}C${n(cx - w * 0.34)} ${n(cy + h * 0.02)} ${n(cx - w * 0.28)} ${n(cy - h * 0.3)} ${n(cx)} ${n(cy - h * 0.3)}C${n(cx + w * 0.28)} ${n(cy - h * 0.3)} ${n(cx + w * 0.34)} ${n(cy + h * 0.02)} ${n(cx)} ${n(cy + h * 0.42)}Z`, fill: '#e2725b', name: 'Location pin' },
        { d: circle(cx, cy - h * 0.09, w * 0.09), fill: '#f6efe2', name: 'Pin hole' },
      ];
    case 'lightning':
      return [
        { d: poly([{ x: cx + w * 0.1, y: cy - h * 0.42 }, { x: cx - w * 0.22, y: cy + h * 0.04 }, { x: cx - w * 0.02, y: cy + h * 0.04 }, { x: cx - w * 0.1, y: cy + h * 0.42 }, { x: cx + w * 0.24, y: cy - h * 0.08 }, { x: cx + w * 0.02, y: cy - h * 0.08 }]), fill: '#e8b23a', name: 'Lightning bolt' },
      ];
    case 'plate':
      return [
        { d: circle(cx, cy, w * 0.34), fill: '#f6efe2', name: 'Plate' },
        { d: circle(cx, cy, w * 0.34), stroke: '#c9a45c', strokeWidth: Math.max(2, w * 0.02), opacity: 0.9, name: 'Plate rim' },
        { d: circle(cx, cy, w * 0.2), stroke: '#c9a45c', strokeWidth: Math.max(1.2, w * 0.012), opacity: 0.55, name: 'Plate well' },
      ];
    case 'cutlery':
      return [
        { d: `M${n(cx - w * 0.16)} ${n(cy - h * 0.3)}V${n(cy + h * 0.36)}`, stroke: '#2c2a26', strokeWidth: Math.max(2, w * 0.026), name: 'Fork handle' },
        { d: `M${n(cx - w * 0.26)} ${n(cy - h * 0.42)}V${n(cy - h * 0.16)}M${n(cx - w * 0.19)} ${n(cy - h * 0.42)}V${n(cy - h * 0.15)}M${n(cx - w * 0.12)} ${n(cy - h * 0.42)}V${n(cy - h * 0.16)}`, stroke: '#2c2a26', strokeWidth: Math.max(2, w * 0.02), name: 'Fork tine' },
        { d: `M${n(cx - w * 0.28)} ${n(cy - h * 0.15)}H${n(cx - w * 0.1)}`, stroke: '#2c2a26', strokeWidth: Math.max(2, w * 0.022), name: 'Fork neck' },
        { d: `M${n(cx + w * 0.13)} ${n(cy - h * 0.44)}C${n(cx + w * 0.24)} ${n(cy - h * 0.26)} ${n(cx + w * 0.26)} ${n(cy - h * 0.04)} ${n(cx + w * 0.22)} ${n(cy + h * 0.06)}H${n(cx + w * 0.08)}V${n(cy + h * 0.06)}C${n(cx + w * 0.06)} ${n(cy - h * 0.16)} ${n(cx + w * 0.09)} ${n(cy - h * 0.32)} ${n(cx + w * 0.13)} ${n(cy - h * 0.44)}Z`, fill: '#c9d4dc', stroke: '#2c2a26', strokeWidth: Math.max(2, w * 0.018), name: 'Knife blade' },
        { d: rounded(cx + w * 0.08, cy + h * 0.04, w * 0.12, h * 0.32, h * 0.035), fill: '#5b4636', name: 'Knife handle' },
        { d: `${circle(cx + w * 0.14, cy + h * 0.14, w * 0.012)} ${circle(cx + w * 0.14, cy + h * 0.27, w * 0.012)}`, fill: '#d9ad3f', name: 'Knife rivet' },
      ];
    case 'fork':
      return [
        { d: `M${n(cx - w * 0.08)} ${n(cy - h * 0.34)}V${n(cy + h * 0.34)}`, stroke: '#2c2a26', strokeWidth: Math.max(2, w * 0.024), name: 'Fork handle' },
        ...[-0.1, -0.033, 0.033, 0.1].map((offset) => ({
          d: `M${n(cx + w * offset)} ${n(cy - h * 0.4)}V${n(cy - h * 0.16)}`,
          stroke: '#2c2a26',
          strokeWidth: Math.max(2, w * 0.018),
          name: 'Fork tine',
        })),
        { d: `M${n(cx - w * 0.12)} ${n(cy - h * 0.16)}H${n(cx + w * 0.12)}`, stroke: '#2c2a26', strokeWidth: Math.max(2, w * 0.022), name: 'Fork neck' },
      ];
    case 'knife':
      return [
        { d: `M${n(cx - w * 0.02)} ${n(cy - h * 0.44)}C${n(cx + w * 0.13)} ${n(cy - h * 0.26)} ${n(cx + w * 0.16)} ${n(cy - h * 0.02)} ${n(cx + w * 0.1)} ${n(cy + h * 0.08)}H${n(cx - w * 0.03)}V${n(cy + h * 0.08)}C${n(cx - w * 0.07)} ${n(cy + h * 0.02)} ${n(cx - w * 0.05)} ${n(cy - h * 0.24)} ${n(cx - w * 0.02)} ${n(cy - h * 0.44)}Z`, fill: '#c9d4dc', stroke: '#2c2a26', strokeWidth: Math.max(2, w * 0.018), name: 'Chef knife blade' },
        { d: rounded(cx - w * 0.055, cy + h * 0.06, w * 0.11, h * 0.34, h * 0.035), fill: '#5b4636', name: 'Chef knife handle' },
        { d: `${circle(cx, cy + h * 0.16, w * 0.012)} ${circle(cx, cy + h * 0.28, w * 0.012)}`, fill: '#d9ad3f', name: 'Chef knife rivet' },
        { d: `M${n(cx - w * 0.07)} ${n(cy + h * 0.04)}H${n(cx + w * 0.11)}`, stroke: '#8a9a91', strokeWidth: Math.max(3, w * 0.03), name: 'Chef knife bolster' },
      ];
    case 'glass':
      return [
        { d: `M${n(cx - w * 0.2)} ${n(cy - h * 0.36)}H${n(cx + w * 0.2)}L${n(cx + w * 0.13)} ${n(cy + h * 0.02)}C${n(cx + w * 0.1)} ${n(cy + h * 0.16)} ${n(cx + w * 0.04)} ${n(cy + h * 0.2)} ${n(cx)} ${n(cy + h * 0.2)}C${n(cx - w * 0.04)} ${n(cy + h * 0.2)} ${n(cx - w * 0.1)} ${n(cy + h * 0.16)} ${n(cx - w * 0.13)} ${n(cy + h * 0.02)}Z`, fill: '#c9a45c', opacity: 0.32, name: 'Glass bowl' },
        { d: `M${n(cx - w * 0.2)} ${n(cy - h * 0.36)}H${n(cx + w * 0.2)}L${n(cx + w * 0.13)} ${n(cy + h * 0.02)}C${n(cx + w * 0.1)} ${n(cy + h * 0.16)} ${n(cx + w * 0.04)} ${n(cy + h * 0.2)} ${n(cx)} ${n(cy + h * 0.2)}C${n(cx - w * 0.04)} ${n(cy + h * 0.2)} ${n(cx - w * 0.1)} ${n(cy + h * 0.16)} ${n(cx - w * 0.13)} ${n(cy + h * 0.02)}Z`, stroke: '#c9a45c', strokeWidth: Math.max(2, w * 0.018), name: 'Glass rim' },
        { d: `M${n(cx)} ${n(cy + h * 0.2)}V${n(cy + h * 0.4)}M${n(cx - w * 0.12)} ${n(cy + h * 0.4)}H${n(cx + w * 0.12)}`, stroke: '#c9a45c', strokeWidth: Math.max(2, w * 0.018), name: 'Glass stem' },
      ];
    case 'heart':
      return [{ d: heart(cx, cy, size * 1.15), fill: '#c94c5b' }];
    case 'star':
      return [{ d: star(cx, cy, size * 0.5, size * 0.21), fill: '#d9ad3f' }];
    case 'sun':
      return [
        { d: circle(cx, cy, w * 0.27), fill: '#d9ad3f' },
        ...Array.from({ length: 12 }, (_, index) => {
          const angle = (index / 12) * TAU;
          return {
            d: `M${n(cx + Math.cos(angle) * w * 0.34)} ${n(cy + Math.sin(angle) * w * 0.34)}L${n(cx + Math.cos(angle) * w * 0.46)} ${n(cy + Math.sin(angle) * w * 0.46)}`,
            stroke: '#d9ad3f',
            strokeWidth: Math.max(3, w * 0.03),
          };
        }),
      ];

    case 'owl':
      return [
        { d: ellipse(cx, cy + h * 0.14, w * 0.27, h * 0.28), fill: '#3a3731', name: 'Owl body' },
        { d: circle(cx, cy - h * 0.18, w * 0.22), fill: '#3a3731', name: 'Owl head' },
        { d: poly([{ x: cx - w * 0.21, y: cy - h * 0.28 }, { x: cx - w * 0.24, y: cy - h * 0.48 }, { x: cx - w * 0.08, y: cy - h * 0.33 }]), fill: '#3a3731', name: 'Owl ear' },
        { d: poly([{ x: cx + w * 0.21, y: cy - h * 0.28 }, { x: cx + w * 0.24, y: cy - h * 0.48 }, { x: cx + w * 0.08, y: cy - h * 0.33 }]), fill: '#3a3731', name: 'Owl ear' },
        { d: `${circle(cx - w * 0.085, cy - h * 0.2, w * 0.07)} ${circle(cx + w * 0.085, cy - h * 0.2, w * 0.07)}`, fill: '#f6efe2', name: 'Owl eyes' },
        { d: `${circle(cx - w * 0.085, cy - h * 0.2, w * 0.032)} ${circle(cx + w * 0.085, cy - h * 0.2, w * 0.032)}`, fill: '#2c2119', name: 'Owl pupils' },
        { d: poly([{ x: cx - w * 0.035, y: cy - h * 0.13 }, { x: cx, y: cy - h * 0.05 }, { x: cx + w * 0.035, y: cy - h * 0.13 }]), fill: '#d9ad3f', name: 'Owl beak' },
        { d: ellipse(cx, cy + h * 0.17, w * 0.16, h * 0.18), fill: '#c9bda6', opacity: 0.75, name: 'Owl chest' },
        { d: `M${n(cx - w * 0.25)} ${n(cy + h * 0.06)}C${n(cx - w * 0.34)} ${n(cy + h * 0.2)} ${n(cx - w * 0.3)} ${n(cy + h * 0.36)} ${n(cx - w * 0.18)} ${n(cy + h * 0.4)}M${n(cx + w * 0.25)} ${n(cy + h * 0.06)}C${n(cx + w * 0.34)} ${n(cy + h * 0.2)} ${n(cx + w * 0.3)} ${n(cy + h * 0.36)} ${n(cx + w * 0.18)} ${n(cy + h * 0.4)}`, stroke: '#2c2119', strokeWidth: Math.max(2, w * 0.025), name: 'Owl wings' },
        { d: `M${n(cx - w * 0.1)} ${n(cy + h * 0.4)}L${n(cx - w * 0.12)} ${n(cy + h * 0.46)}M${n(cx + w * 0.1)} ${n(cy + h * 0.4)}L${n(cx + w * 0.12)} ${n(cy + h * 0.46)}`, stroke: '#d9ad3f', strokeWidth: Math.max(2, w * 0.024), name: 'Owl feet' },
      ];
    case 'hummingbird':
      return [
        { d: ellipse(cx - w * 0.02, cy + h * 0.08, w * 0.25, h * 0.13, -0.22), fill: '#2f6b52', name: 'Hummingbird body' },
        { d: circle(cx + w * 0.2, cy - h * 0.03, w * 0.1), fill: '#4f7a5a', name: 'Hummingbird head' },
        { d: `M${n(cx + w * 0.28)} ${n(cy - h * 0.04)}L${n(cx + w * 0.58)} ${n(cy - h * 0.09)}L${n(cx + w * 0.29)} ${n(cy + h * 0.01)}Z`, fill: '#2c2119', name: 'Hummingbird beak' },
        { d: ellipse(cx - w * 0.19, cy - h * 0.16, w * 0.26, h * 0.075, -0.85), fill: '#7cc6bd', name: 'Hummingbird wing' },
        { d: ellipse(cx - w * 0.05, cy - h * 0.14, w * 0.2, h * 0.06, -0.45), fill: '#a7b98a', name: 'Hummingbird wing' },
        { d: poly([{ x: cx - w * 0.24, y: cy + h * 0.12 }, { x: cx - w * 0.5, y: cy + h * 0.24 }, { x: cx - w * 0.44, y: cy + h * 0.02 }, { x: cx - w * 0.22, y: cy + h * 0.02 }]), fill: '#3f6b45', name: 'Hummingbird tail' },
        { d: circle(cx + w * 0.24, cy - h * 0.06, w * 0.015), fill: '#f6f2e8', name: 'Hummingbird eye' },
        { d: `M${n(cx - w * 0.06)} ${n(cy + h * 0.16)}C${n(cx - w * 0.02)} ${n(cy + h * 0.26)} ${n(cx - w * 0.08)} ${n(cy + h * 0.3)} ${n(cx - w * 0.04)} ${n(cy + h * 0.38)}`, stroke: '#8a5a3b', strokeWidth: Math.max(2, w * 0.022), name: 'Hummingbird feet' },
      ];
    case 'eagle':
      return [
        { d: poly([{ x: cx - w * 0.06, y: cy + h * 0.34 }, { x: cx - w * 0.18, y: cy + h * 0.06 }, { x: cx - w * 0.5, y: cy - h * 0.16 }, { x: cx - w * 0.3, y: cy + h * 0.01 }, { x: cx - w * 0.44, y: cy + h * 0.02 }, { x: cx - w * 0.18, y: cy + h * 0.2 }, { x: cx - w * 0.16, y: cy + h * 0.38 }]), fill: '#5b4636', name: 'Eagle wing' },
        { d: poly([{ x: cx + w * 0.06, y: cy + h * 0.34 }, { x: cx + w * 0.18, y: cy + h * 0.06 }, { x: cx + w * 0.5, y: cy - h * 0.16 }, { x: cx + w * 0.3, y: cy + h * 0.01 }, { x: cx + w * 0.44, y: cy + h * 0.02 }, { x: cx + w * 0.18, y: cy + h * 0.2 }, { x: cx + w * 0.16, y: cy + h * 0.38 }]), fill: '#5b4636', name: 'Eagle wing' },
        { d: ellipse(cx, cy + h * 0.1, w * 0.16, h * 0.24), fill: '#8a5a3b', name: 'Eagle body' },
        { d: circle(cx, cy - h * 0.2, w * 0.13), fill: '#f6efe2', name: 'Eagle head' },
        { d: poly([{ x: cx + w * 0.08, y: cy - h * 0.21 }, { x: cx + w * 0.23, y: cy - h * 0.16 }, { x: cx + w * 0.08, y: cy - h * 0.11 }]), fill: '#d9ad3f', name: 'Eagle beak' },
        { d: poly([{ x: cx - w * 0.08, y: cy + h * 0.3 }, { x: cx, y: cy + h * 0.46 }, { x: cx + w * 0.08, y: cy + h * 0.3 }]), fill: '#f6efe2', name: 'Eagle tail' },
        { d: circle(cx + w * 0.045, cy - h * 0.23, w * 0.018), fill: '#2c2119', name: 'Eagle eye' },
      ];
    case 'sunflower':
      return [
        ...Array.from({ length: 16 }, (_, index) => {
          const angle = (index / 16) * TAU;
          return {
            d: ellipse(cx + Math.cos(angle) * w * 0.21, cy - h * 0.08 + Math.sin(angle) * w * 0.21, w * 0.075, h * 0.2, angle),
            fill: index % 2 ? '#d9ad3f' : '#e8b23a',
            name: `Sunflower petal ${index + 1}`,
          };
        }),
        { d: circle(cx, cy - h * 0.08, w * 0.16), fill: '#5b4636', name: 'Sunflower centre' },
        { d: Array.from({ length: 12 }, (_, index) => circle(cx + Math.cos(index * 2.4) * w * 0.1, cy - h * 0.08 + Math.sin(index * 2.4) * w * 0.1, w * 0.014)).join(' '), fill: '#2c2119', name: 'Sunflower seeds' },
        { d: `M${n(cx)} ${n(cy + h * 0.12)}C${n(cx - w * 0.04)} ${n(cy + h * 0.45)} ${n(cx + w * 0.04)} ${n(cy + h * 0.66)} ${n(cx)} ${n(cy + h * 0.92)}`, stroke: '#2f6b52', strokeWidth: Math.max(3, w * 0.045), name: 'Sunflower stem' },
        { d: leaf(cx - w * 0.04, cy + h * 0.45, w * 0.3, w * 0.09, 2.6), fill: '#4f7a5a', name: 'Sunflower leaf' },
        { d: leaf(cx + w * 0.02, cy + h * 0.62, w * 0.26, w * 0.08, 0.5), fill: '#3f6b45', name: 'Sunflower leaf' },
      ];
    case 'hibiscus': {
      const flowerY = cy - h * 0.1;
      const petal = (angle: number, reach: number, halfWidth: number, fill: string, name: string): VectorShape => {
        const bx = cx + Math.cos(angle) * w * 0.05;
        const by = flowerY + Math.sin(angle) * w * 0.05;
        const tx = cx + Math.cos(angle) * reach;
        const ty = flowerY + Math.sin(angle) * reach;
        const px = -Math.sin(angle) * halfWidth;
        const py = Math.cos(angle) * halfWidth;
        return {
          d: `M${n(bx)} ${n(by)}C${n(bx + px)} ${n(by + py)} ${n(tx + px * 0.45)} ${n(ty + py * 0.45)} ${n(tx)} ${n(ty)}C${n(tx - px * 0.45)} ${n(ty - py * 0.45)} ${n(bx - px)} ${n(by - py)} ${n(bx)} ${n(by)}Z`,
          fill,
          name,
        };
      };
      return [
        // Five broad outer petals with visible gaps, then a lighter inner ring.
        ...Array.from({ length: 5 }, (_, index) => {
          const angle = (index / 5) * TAU - Math.PI / 2;
          return petal(angle, w * 0.38, w * 0.15, index % 2 ? '#d3546e' : '#e2725b', `Hibiscus petal ${index + 1}`);
        }),
        ...Array.from({ length: 5 }, (_, index) => {
          const angle = ((index + 0.5) / 5) * TAU - Math.PI / 2;
          return petal(angle, w * 0.24, w * 0.095, index % 2 ? '#e88a9a' : '#f0a08a', 'Hibiscus inner petal');
        }),
        { d: circle(cx, flowerY, w * 0.06), fill: '#6b1f2a', name: 'Hibiscus centre' },
        { d: `M${n(cx)} ${n(flowerY)}C${n(cx + w * 0.06)} ${n(flowerY - h * 0.15)} ${n(cx + w * 0.13)} ${n(flowerY - h * 0.2)} ${n(cx + w * 0.18)} ${n(flowerY - h * 0.26)}`, stroke: '#d9ad3f', strokeWidth: Math.max(2, w * 0.018), name: 'Hibiscus stamen' },
        { d: `${circle(cx + w * 0.18, flowerY - h * 0.26, w * 0.028)} ${circle(cx + w * 0.23, flowerY - h * 0.22, w * 0.02)}`, fill: '#e8b23a', name: 'Hibiscus anther' },
        { d: `M${n(cx)} ${n(flowerY + h * 0.12)}V${n(cy + h * 0.9)}`, stroke: '#2f6b52', strokeWidth: Math.max(3, w * 0.04), name: 'Hibiscus stem' },
        { d: leaf(cx - w * 0.03, cy + h * 0.42, w * 0.28, w * 0.09, 2.5), fill: '#4f7a5a', name: 'Hibiscus leaf' },
      ];
    }
    case 'mushroom':
      return [
        { d: rounded(cx - w * 0.12, cy + h * 0.06, w * 0.24, h * 0.34, w * 0.08), fill: '#efe6d2', name: 'Mushroom stem' },
        { d: `M${n(cx - w * 0.42)} ${n(cy + h * 0.1)}C${n(cx - w * 0.4)} ${n(cy - h * 0.38)} ${n(cx + w * 0.4)} ${n(cy - h * 0.38)} ${n(cx + w * 0.42)} ${n(cy + h * 0.1)}C${n(cx + w * 0.2)} ${n(cy + h * 0.2)} ${n(cx - w * 0.2)} ${n(cy + h * 0.2)} ${n(cx - w * 0.42)} ${n(cy + h * 0.1)}Z`, fill: '#c94c5b', name: 'Mushroom cap' },
        { d: `${circle(cx - w * 0.18, cy - h * 0.06, w * 0.05)} ${circle(cx + w * 0.12, cy - h * 0.14, w * 0.04)} ${circle(cx + w * 0.24, cy + h * 0.02, w * 0.03)}`, fill: '#f6efe2', opacity: 0.9, name: 'Mushroom spots' },
        { d: `M${n(cx - w * 0.16)} ${n(cy + h * 0.4)}C${n(cx - w * 0.22)} ${n(cy + h * 0.3)} ${n(cx - w * 0.22)} ${n(cy + h * 0.36)} ${n(cx - w * 0.26)} ${n(cy + h * 0.4)}M${n(cx + w * 0.16)} ${n(cy + h * 0.4)}C${n(cx + w * 0.22)} ${n(cy + h * 0.3)} ${n(cx + w * 0.22)} ${n(cy + h * 0.36)} ${n(cx + w * 0.26)} ${n(cy + h * 0.4)}`, stroke: '#3f6b45', strokeWidth: Math.max(2, w * 0.02), name: 'Mushroom grass' },
      ];
    case 'fern':
      return [
        { d: `M${n(cx)} ${n(cy + h * 0.46)}C${n(cx - w * 0.08)} ${n(cy + h * 0.16)} ${n(cx + w * 0.1)} ${n(cy - h * 0.16)} ${n(cx + w * 0.02)} ${n(cy - h * 0.46)}`, stroke: '#2f6b52', strokeWidth: Math.max(3, w * 0.035), name: 'Fern rachis' },
        ...Array.from({ length: 8 }, (_, index) => {
          const t = 0.08 + index * 0.1;
          const y = cy + h * 0.46 - t * h * 0.9;
          const x = cx + Math.sin(t * 3) * w * 0.03;
          const size = w * (0.24 - index * 0.018);
          return [
            { d: leaf(x, y, size, w * 0.045, -0.35), fill: index % 2 ? '#4f7a5a' : '#3f6b45', name: 'Fern pinna' },
            { d: leaf(x, y + h * 0.015, size * 0.92, w * 0.042, Math.PI + 0.35), fill: index % 2 ? '#5e8f73' : '#4f7a5a', name: 'Fern pinna' },
          ];
        }).flat(),
        { d: `M${n(cx - w * 0.26)} ${n(cy + h * 0.46)}H${n(cx + w * 0.26)}`, stroke: '#2f6b52', strokeWidth: Math.max(2, w * 0.02), opacity: 0.6, name: 'Fern base' },
      ];
    case 'eucalyptus':
      return [
        { d: `M${n(cx)} ${n(cy + h * 0.46)}C${n(cx - w * 0.08)} ${n(cy + h * 0.12)} ${n(cx + w * 0.1)} ${n(cy - h * 0.2)} ${n(cx + w * 0.02)} ${n(cy - h * 0.44)}`, stroke: '#6f7f6a', strokeWidth: Math.max(3, w * 0.03), name: 'Eucalyptus stem' },
        ...Array.from({ length: 7 }, (_, index) => {
          const t = index / 6;
          const y = cy + h * (0.34 - t * 0.72);
          const x = cx + Math.sin(t * 2.6) * w * 0.05;
          const radius = w * (0.105 - index * 0.008);
          return [
            { d: ellipse(x - w * 0.1, y, radius, radius * 0.58, -0.55), fill: index % 3 === 0 ? '#8aa08a' : '#a7b98a', name: 'Eucalyptus leaf' },
            { d: ellipse(x + w * 0.1, y + h * 0.025, radius, radius * 0.58, 0.55), fill: index % 3 === 1 ? '#8aa08a' : '#b7c4a0', name: 'Eucalyptus leaf' },
            { d: `M${n(x)} ${n(y)}L${n(x - w * 0.04)} ${n(y - h * 0.01)}M${n(x)} ${n(y + h * 0.025)}L${n(x + w * 0.04)} ${n(y + h * 0.015)}`, stroke: '#6f7f6a', strokeWidth: Math.max(1, w * 0.008), opacity: 0.65, name: 'Eucalyptus leaf stem' },
          ];
        }).flat(),
        { d: `${circle(cx - w * 0.06, cy + h * 0.4, w * 0.025)} ${circle(cx + w * 0.05, cy + h * 0.34, w * 0.02)}`, fill: '#c9a45c', name: 'Eucalyptus seed pod' },
      ];
    case 'monstera':
      return [
        {
          d: `M${n(cx)} ${n(cy + h * 0.44)}C${n(cx - w * 0.16)} ${n(cy + h * 0.32)} ${n(cx - w * 0.34)} ${n(cy + h * 0.18)} ${n(cx - w * 0.38)} ${n(cy + h * 0.0)}L${n(cx - w * 0.24)} ${n(cy + h * 0.02)}C${n(cx - w * 0.4)} ${n(cy - h * 0.12)} ${n(cx - w * 0.36)} ${n(cy - h * 0.3)} ${n(cx - w * 0.2)} ${n(cy - h * 0.36)}L${n(cx - w * 0.16)} ${n(cy - h * 0.22)}C${n(cx - w * 0.24)} ${n(cy - h * 0.4)} ${n(cx - w * 0.12)} ${n(cy - h * 0.5)} ${n(cx)} ${n(cy - h * 0.5)}C${n(cx + w * 0.12)} ${n(cy - h * 0.5)} ${n(cx + w * 0.24)} ${n(cy - h * 0.4)} ${n(cx + w * 0.16)} ${n(cy - h * 0.22)}L${n(cx + w * 0.2)} ${n(cy - h * 0.36)}C${n(cx + w * 0.36)} ${n(cy - h * 0.3)} ${n(cx + w * 0.4)} ${n(cy - h * 0.12)} ${n(cx + w * 0.24)} ${n(cy + h * 0.02)}L${n(cx + w * 0.38)} ${n(cy + h * 0.0)}C${n(cx + w * 0.34)} ${n(cy + h * 0.18)} ${n(cx + w * 0.16)} ${n(cy + h * 0.32)} ${n(cx)} ${n(cy + h * 0.44)}Z`,
          fill: '#2f6b52',
          name: 'Monstera leaf',
        },
        { d: `M${n(cx)} ${n(cy + h * 0.4)}V${n(cy - h * 0.44)}`, stroke: '#8aa08a', strokeWidth: Math.max(2, w * 0.018), opacity: 0.8, name: 'Monstera midrib' },
        { d: `M${n(cx)} ${n(cy + h * 0.24)}L${n(cx - w * 0.26)} ${n(cy + h * 0.06)}M${n(cx)} ${n(cy + h * 0.1)}L${n(cx - w * 0.3)} ${n(cy - h * 0.1)}M${n(cx)} ${n(cy - h * 0.06)}L${n(cx - w * 0.18)} ${n(cy - h * 0.3)}M${n(cx)} ${n(cy + h * 0.24)}L${n(cx + w * 0.26)} ${n(cy + h * 0.06)}M${n(cx)} ${n(cy + h * 0.1)}L${n(cx + w * 0.3)} ${n(cy - h * 0.1)}M${n(cx)} ${n(cy - h * 0.06)}L${n(cx + w * 0.18)} ${n(cy - h * 0.3)}`, stroke: '#8aa08a', strokeWidth: Math.max(1.2, w * 0.01), opacity: 0.55, name: 'Monstera vein' },
        { d: `M${n(cx)} ${n(cy + h * 0.44)}L${n(cx - w * 0.03)} ${n(cy + h * 0.52)}`, stroke: '#6f7f6a', strokeWidth: Math.max(3, w * 0.03), name: 'Monstera stem' },
      ];
    case 'coral':
      return [
        { d: `M${n(cx - w * 0.32)} ${n(cy + h * 0.42)}C${n(cx - w * 0.3)} ${n(cy + h * 0.06)} ${n(cx - w * 0.18)} ${n(cy - h * 0.18)} ${n(cx - w * 0.1)} ${n(cy - h * 0.4)}M${n(cx - w * 0.03)} ${n(cy + h * 0.42)}C${n(cx - w * 0.02)} ${n(cy + h * 0.1)} ${n(cx + w * 0.12)} ${n(cy - h * 0.08)} ${n(cx + w * 0.06)} ${n(cy - h * 0.46)}M${n(cx + w * 0.22)} ${n(cy + h * 0.42)}C${n(cx + w * 0.2)} ${n(cy + h * 0.16)} ${n(cx + w * 0.32)} ${n(cy - h * 0.02)} ${n(cx + w * 0.36)} ${n(cy - h * 0.24)}`, stroke: '#d37893', strokeWidth: Math.max(5, w * 0.075), name: 'Coral branch' },
        { d: `M${n(cx - w * 0.19)} ${n(cy + h * 0.08)}C${n(cx - w * 0.34)} ${n(cy - h * 0.02)} ${n(cx - w * 0.34)} ${n(cy - h * 0.2)} ${n(cx - w * 0.38)} ${n(cy - h * 0.28)}M${n(cx + w * 0.14)} ${n(cy + h * 0.02)}C${n(cx + w * 0.28)} ${n(cy - h * 0.08)} ${n(cx + w * 0.24)} ${n(cy - h * 0.3)} ${n(cx + w * 0.3)} ${n(cy - h * 0.34)}`, stroke: '#e2725b', strokeWidth: Math.max(4, w * 0.06), name: 'Coral branch' },
        { d: `${circle(cx - w * 0.38, cy - h * 0.3, w * 0.035)} ${circle(cx + w * 0.3, cy - h * 0.36, w * 0.03)} ${circle(cx + w * 0.06, cy - h * 0.48, w * 0.032)}`, fill: '#f6efe2', name: 'Coral tips' },
        { d: `M${n(cx - w * 0.42)} ${n(cy + h * 0.44)}H${n(cx + w * 0.42)}`, stroke: '#c9a45c', strokeWidth: Math.max(3, w * 0.03), name: 'Coral sand' },
      ];
    case 'moon':
      return [
        { d: `${circle(cx, cy, w * 0.4)} ${circle(cx + w * 0.16, cy - h * 0.1, w * 0.34)}`, fill: '#e8b23a', fillRule: 'evenodd', name: 'Crescent moon' },
        { d: star(cx - w * 0.22, cy - h * 0.28, w * 0.055, w * 0.02, 4), fill: '#f6efe2', name: 'Moon star' },
        { d: star(cx + w * 0.2, cy + h * 0.22, w * 0.04, w * 0.015, 4), fill: '#f6efe2', opacity: 0.8, name: 'Moon star' },
      ];
    case 'clock':
      return [
        { d: circle(cx, cy, w * 0.4), fill: '#f6efe2', stroke: '#2c2119', strokeWidth: Math.max(4, w * 0.035), name: 'Clock face' },
        { d: ring(cx, cy, w * 0.34, w * 0.315), fill: '#c9a45c', fillRule: 'evenodd', opacity: 0.65, name: 'Clock ring' },
        ...Array.from({ length: 12 }, (_, index) => {
          const angle = (index / 12) * TAU;
          const inner = w * (index % 3 === 0 ? 0.23 : 0.25);
          const outer = w * 0.31;
          return {
            d: `M${n(cx + Math.cos(angle) * inner)} ${n(cy + Math.sin(angle) * inner)}L${n(cx + Math.cos(angle) * outer)} ${n(cy + Math.sin(angle) * outer)}`,
            stroke: '#2c2119',
            strokeWidth: Math.max(1.5, w * (index % 3 === 0 ? 0.018 : 0.01)),
            name: 'Clock tick',
          };
        }),
        { d: `M${n(cx)} ${n(cy)}V${n(cy - h * 0.22)}M${n(cx)} ${n(cy)}L${n(cx + w * 0.16)} ${n(cy + h * 0.08)}`, stroke: '#2c2119', strokeWidth: Math.max(3, w * 0.028), name: 'Clock hands' },
        { d: circle(cx, cy, w * 0.035), fill: '#c94c5b', name: 'Clock pin' },
      ];
    case 'calendar':
      return [
        { d: rounded(cx - w * 0.36, cy - h * 0.3, w * 0.72, h * 0.68, w * 0.07), fill: '#f6efe2', stroke: '#2c2119', strokeWidth: Math.max(3, w * 0.028), name: 'Calendar page' },
        { d: rounded(cx - w * 0.36, cy - h * 0.3, w * 0.72, h * 0.18, w * 0.07), fill: '#c94c5b', name: 'Calendar header' },
        { d: `M${n(cx - w * 0.22)} ${n(cy - h * 0.36)}V${n(cy - h * 0.24)}M${n(cx + w * 0.22)} ${n(cy - h * 0.36)}V${n(cy - h * 0.24)}`, stroke: '#2c2119', strokeWidth: Math.max(3, w * 0.03), name: 'Calendar rings' },
        { d: Array.from({ length: 12 }, (_, index) => {
          const column = index % 4;
          const row = Math.floor(index / 4);
          return circle(cx - w * 0.22 + column * w * 0.147, cy - h * 0.02 + row * h * 0.15, w * 0.035);
        }).join(' '), fill: '#2f6b52', opacity: 0.75, name: 'Calendar days' },
      ];
    case 'umbrella':
      return [
        { d: `M${n(cx - w * 0.46)} ${n(cy - h * 0.02)}C${n(cx - w * 0.42)} ${n(cy - h * 0.5)} ${n(cx + w * 0.42)} ${n(cy - h * 0.5)} ${n(cx + w * 0.46)} ${n(cy - h * 0.02)}C${n(cx + w * 0.34)} ${n(cy - h * 0.12)} ${n(cx + w * 0.24)} ${n(cy + h * 0.04)} ${n(cx + w * 0.12)} ${n(cy - h * 0.02)}C${n(cx)} ${n(cy - h * 0.12)} ${n(cx - w * 0.12)} ${n(cy + h * 0.04)} ${n(cx - w * 0.24)} ${n(cy - h * 0.02)}C${n(cx - w * 0.34)} ${n(cy - h * 0.1)} ${n(cx - w * 0.4)} ${n(cy - h * 0.02)} ${n(cx - w * 0.46)} ${n(cy - h * 0.02)}Z`, fill: '#c94c5b', name: 'Umbrella canopy' },
        { d: `M${n(cx)} ${n(cy - h * 0.02)}V${n(cy + h * 0.38)}C${n(cx)} ${n(cy + h * 0.5)} ${n(cx - w * 0.14)} ${n(cy + h * 0.5)} ${n(cx - w * 0.14)} ${n(cy + h * 0.38)}`, stroke: '#2c2119', strokeWidth: Math.max(3, w * 0.03), name: 'Umbrella shaft' },
        { d: `M${n(cx)} ${n(cy - h * 0.44)}V${n(cy - h * 0.24)}`, stroke: '#2c2119', strokeWidth: Math.max(3, w * 0.028), name: 'Umbrella tip' },
        { d: `${circle(cx - w * 0.36, cy + h * 0.28, w * 0.03)} ${circle(cx + w * 0.38, cy + h * 0.22, w * 0.025)}`, fill: '#7cc6bd', name: 'Raindrop' },
      ];
    case 'lamp':
      return [
        { d: poly([{ x: cx - w * 0.26, y: cy - h * 0.3 }, { x: cx + w * 0.26, y: cy - h * 0.3 }, { x: cx + w * 0.38, y: cy + h * 0.02 }, { x: cx - w * 0.38, y: cy + h * 0.02 }]), fill: '#d9ad3f', name: 'Lamp shade' },
        { d: ellipse(cx, cy + h * 0.18, w * 0.3, h * 0.12), fill: '#f3b34c', opacity: 0.25, name: 'Lamp glow' },
        { d: `M${n(cx)} ${n(cy + h * 0.02)}V${n(cy + h * 0.34)}`, stroke: '#2c2119', strokeWidth: Math.max(3, w * 0.025), name: 'Lamp stem' },
        { d: rounded(cx - w * 0.22, cy + h * 0.32, w * 0.44, h * 0.08, h * 0.035), fill: '#5b4636', name: 'Lamp base' },
        { d: `M${n(cx - w * 0.14)} ${n(cy - h * 0.38)}H${n(cx + w * 0.14)}`, stroke: '#5b4636', strokeWidth: Math.max(2, w * 0.02), name: 'Lamp cap' },
      ];
    case 'armchair':
      return [
        { d: rounded(cx - w * 0.27, cy - h * 0.36, w * 0.54, h * 0.58, w * 0.1), fill: '#4f7a5a', name: 'Armchair back' },
        { d: rounded(cx - w * 0.21, cy - h * 0.3, w * 0.42, h * 0.4, w * 0.08), fill: '#5e8f73', name: 'Armchair back cushion' },
        { d: `${circle(cx - w * 0.09, cy - h * 0.16, w * 0.012)} ${circle(cx + w * 0.09, cy - h * 0.16, w * 0.012)} ${circle(cx, cy - h * 0.07, w * 0.012)}`, fill: '#3f6b45', opacity: 0.7, name: 'Armchair tuft' },
        { d: rounded(cx - w * 0.34, cy + h * 0.04, w * 0.68, h * 0.23, w * 0.08), fill: '#3f6b45', name: 'Armchair seat' },
        { d: rounded(cx - w * 0.29, cy + h * 0.06, w * 0.58, h * 0.12, w * 0.05), fill: '#5e8f73', name: 'Armchair seat cushion' },
        { d: `${rounded(cx - w * 0.45, cy - h * 0.12, w * 0.14, h * 0.36, w * 0.065)} ${rounded(cx + w * 0.31, cy - h * 0.12, w * 0.14, h * 0.36, w * 0.065)}`, fill: '#3f6b45', name: 'Armchair arms' },
        { d: `${rounded(cx - w * 0.44, cy - h * 0.09, w * 0.12, h * 0.05, w * 0.025)} ${rounded(cx + w * 0.32, cy - h * 0.09, w * 0.12, h * 0.05, w * 0.025)}`, fill: '#5e8f73', name: 'Armchair arm rest' },
        { d: rounded(cx - w * 0.18, cy + h * 0.2, w * 0.36, h * 0.04, w * 0.02), fill: '#2c2119', opacity: 0.22, name: 'Armchair shadow' },
        { d: `M${n(cx - w * 0.24)} ${n(cy + h * 0.26)}V${n(cy + h * 0.42)}M${n(cx + w * 0.24)} ${n(cy + h * 0.26)}V${n(cy + h * 0.42)}`, stroke: '#8a5a3b', strokeWidth: Math.max(3, w * 0.028), name: 'Armchair legs' },
        { d: `${rounded(cx - w * 0.27, cy + h * 0.4, w * 0.07, h * 0.035, h * 0.015)} ${rounded(cx + w * 0.2, cy + h * 0.4, w * 0.07, h * 0.035, h * 0.015)}`, fill: '#2c2119', name: 'Armchair feet' },
        { d: rounded(cx + w * 0.16, cy - h * 0.02, w * 0.18, h * 0.2, w * 0.04), fill: '#d9ad3f', opacity: 0.9, name: 'Armchair cushion' },
      ];
    case 'scissors':
      return [
        { d: poly([{ x: cx - w * 0.3, y: cy - h * 0.04 }, { x: cx + w * 0.14, y: cy - h * 0.3 }, { x: cx + w * 0.19, y: cy - h * 0.22 }, { x: cx - w * 0.22, y: cy + h * 0.08 }]), fill: '#c9d4dc', name: 'Scissor blade' },
        { d: poly([{ x: cx + w * 0.3, y: cy - h * 0.04 }, { x: cx - w * 0.14, y: cy - h * 0.3 }, { x: cx - w * 0.19, y: cy - h * 0.22 }, { x: cx + w * 0.22, y: cy + h * 0.08 }]), fill: '#f6efe2', name: 'Scissor blade' },
        { d: `${ring(cx - w * 0.17, cy + h * 0.28, w * 0.12, w * 0.075)} ${ring(cx + w * 0.17, cy + h * 0.28, w * 0.12, w * 0.075)}`, fill: '#2c2119', fillRule: 'evenodd', name: 'Scissor handles' },
        { d: circle(cx, cy - h * 0.01, w * 0.035), fill: '#d9ad3f', stroke: '#2c2119', strokeWidth: Math.max(1.5, w * 0.012), name: 'Scissor pivot' },
      ];
    case 'palette':
      return [
        { d: `${rounded(cx - w * 0.42, cy - h * 0.3, w * 0.84, h * 0.66, w * 0.25)} ${circle(cx + w * 0.12, cy + h * 0.12, w * 0.13)}`, fill: '#e8d5a8', fillRule: 'evenodd', stroke: '#8a5a3b', strokeWidth: Math.max(2.5, w * 0.02), name: 'Paint palette' },
        { d: `${circle(cx - w * 0.2, cy - h * 0.08, w * 0.07)} ${circle(cx + w * 0.04, cy - h * 0.14, w * 0.065)} ${circle(cx + w * 0.24, cy - h * 0.06, w * 0.06)} ${circle(cx - w * 0.12, cy + h * 0.14, w * 0.055)}`, fill: '#c94c5b', name: 'Palette paint' },
        { d: circle(cx + w * 0.04, cy - h * 0.14, w * 0.03), fill: '#d9ad3f', name: 'Palette paint' },
        { d: circle(cx + w * 0.24, cy - h * 0.06, w * 0.028), fill: '#2f6b52', name: 'Palette paint' },
        { d: `M${n(cx - w * 0.44)} ${n(cy + h * 0.3)}L${n(cx + w * 0.2)} ${n(cy + h * 0.42)}`, stroke: '#8a5a3b', strokeWidth: Math.max(3, w * 0.03), name: 'Paintbrush' },
        { d: poly([{ x: cx + w * 0.2, y: cy + h * 0.42 }, { x: cx + w * 0.36, y: cy + h * 0.46 }, { x: cx + w * 0.22, y: cy + h * 0.3 }]), fill: '#2c2119', name: 'Paintbrush tip' },
      ];
    case 'microscope':
      return [
        { d: rounded(cx - w * 0.36, cy + h * 0.34, w * 0.72, h * 0.11, w * 0.04), fill: '#2c2119', name: 'Microscope base' },
        { d: circle(cx - w * 0.02, cy + h * 0.29, w * 0.09), fill: '#7cc6bd', opacity: 0.55, name: 'Microscope light' },
        { d: `M${n(cx + w * 0.2)} ${n(cy + h * 0.33)}C${n(cx + w * 0.38)} ${n(cy + h * 0.14)} ${n(cx + w * 0.36)} ${n(cy - h * 0.12)} ${n(cx + w * 0.14)} ${n(cy - h * 0.28)}`, stroke: '#5b4636', strokeWidth: Math.max(9, w * 0.1), name: 'Microscope arm' },
        { d: rounded(cx - w * 0.06, cy + h * 0.1, w * 0.58, h * 0.065, w * 0.02), fill: '#2c2119', name: 'Microscope stage' },
        { d: `M${n(cx - w * 0.24)} ${n(cy + h * 0.08)}V${n(cy + h * 0.04)}M${n(cx + w * 0.18)} ${n(cy + h * 0.08)}V${n(cy + h * 0.04)}`, stroke: '#c9a45c', strokeWidth: Math.max(2.5, w * 0.022), name: 'Microscope clip' },
        { d: circle(cx - w * 0.03, cy + h * 0.13, w * 0.055), fill: '#7cc6bd', opacity: 0.8, name: 'Microscope slide' },
        { d: rounded(cx - w * 0.1, cy - h * 0.24, w * 0.2, h * 0.33, w * 0.035), fill: '#c9a45c', stroke: '#2c2119', strokeWidth: Math.max(2, w * 0.016), name: 'Microscope tube' },
        { d: rounded(cx - w * 0.145, cy - h * 0.34, w * 0.29, h * 0.11, w * 0.03), fill: '#2c2119', name: 'Microscope eyepiece' },
        { d: circle(cx, cy - h * 0.285, w * 0.045), fill: '#7cc6bd', opacity: 0.9, name: 'Microscope eyepiece lens' },
        { d: poly([{ x: cx - w * 0.055, y: cy + h * 0.07 }, { x: cx - w * 0.02, y: cy + h * 0.14 }, { x: cx + w * 0.02, y: cy + h * 0.14 }, { x: cx + w * 0.055, y: cy + h * 0.07 }]), fill: '#2c2119', name: 'Microscope objective' },
        { d: circle(cx, cy + h * 0.14, w * 0.045), fill: '#c9d4dc', stroke: '#2c2119', strokeWidth: Math.max(1.5, w * 0.012), name: 'Microscope objective lens' },
        { d: `${circle(cx + w * 0.26, cy + h * 0.03, w * 0.075)} ${circle(cx + w * 0.26, cy + h * 0.03, w * 0.045)}`, fill: '#c9a45c', fillRule: 'evenodd', stroke: '#2c2119', strokeWidth: Math.max(1.8, w * 0.014), name: 'Microscope focus knob' },
      ];
    case 'telescope':
      return [
        { d: `M${n(cx - w * 0.2)} ${n(cy + h * 0.02)}L${n(cx + w * 0.28)} ${n(cy - h * 0.28)}`, stroke: '#2c8c99', strokeWidth: Math.max(12, w * 0.16), name: 'Telescope tube' },
        { d: `${circle(cx + w * 0.31, cy - h * 0.31, w * 0.075)} ${circle(cx - w * 0.23, cy + h * 0.04, w * 0.055)}`, fill: '#e8f4f2', stroke: '#071d2b', strokeWidth: Math.max(2, w * 0.015), name: 'Telescope lens' },
        { d: `M${n(cx - w * 0.05)} ${n(cy + h * 0.06)}L${n(cx - w * 0.24)} ${n(cy + h * 0.42)}M${n(cx - w * 0.05)} ${n(cy + h * 0.06)}L${n(cx + w * 0.1)} ${n(cy + h * 0.42)}M${n(cx - w * 0.05)} ${n(cy + h * 0.06)}L${n(cx + w * 0.02)} ${n(cy + h * 0.4)}`, stroke: '#5b4636', strokeWidth: Math.max(3, w * 0.03), name: 'Telescope tripod' },
        { d: `M${n(cx - w * 0.05)} ${n(cy + h * 0.06)}V${n(cy + h * 0.16)}`, stroke: '#c9a45c', strokeWidth: Math.max(4, w * 0.04), name: 'Telescope mount' },
        { d: `${star(cx - w * 0.34, cy - h * 0.34, w * 0.035, w * 0.012, 4)} ${star(cx + w * 0.12, cy - h * 0.42, w * 0.025, w * 0.01, 4)}`, fill: '#d9ad3f', name: 'Telescope stars' },
      ];
    case 'key':
      return [
        { d: ring(cx - w * 0.28, cy - h * 0.12, w * 0.2, w * 0.11), fill: '#d9ad3f', fillRule: 'evenodd', name: 'Key bow' },
        { d: rounded(cx - w * 0.1, cy - h * 0.17, w * 0.5, h * 0.1, h * 0.04), fill: '#d9ad3f', name: 'Key shaft' },
        { d: `M${n(cx + w * 0.26)} ${n(cy - h * 0.07)}V${n(cy + h * 0.12)}H${n(cx + w * 0.34)}V${n(cy + h * 0.02)}H${n(cx + w * 0.4)}V${n(cy - h * 0.07)}`, stroke: '#d9ad3f', strokeWidth: Math.max(4, w * 0.045), name: 'Key teeth' },
        { d: circle(cx - w * 0.28, cy - h * 0.12, w * 0.055), fill: '#2c2119', name: 'Key hole' },
      ];
    case 'envelope':
      return [
        { d: rounded(cx - w * 0.42, cy - h * 0.28, w * 0.84, h * 0.56, w * 0.03), fill: '#f6efe2', stroke: '#5b4636', strokeWidth: Math.max(2.5, w * 0.02), name: 'Envelope' },
        { d: `M${n(cx - w * 0.42)} ${n(cy - h * 0.26)}L${n(cx)} ${n(cy + h * 0.08)}L${n(cx + w * 0.42)} ${n(cy - h * 0.26)}`, stroke: '#5b4636', strokeWidth: Math.max(2.5, w * 0.022), name: 'Envelope flap' },
        { d: circle(cx, cy + h * 0.06, w * 0.07), fill: '#c94c5b', name: 'Wax seal' },
        { d: star(cx, cy + h * 0.06, w * 0.04, w * 0.016, 5), fill: '#f6efe2', name: 'Seal star' },
      ];
    case 'teapot':
      return [
        { d: ellipse(cx, cy + h * 0.1, w * 0.3, h * 0.24), fill: '#c9d4b7', name: 'Teapot body' },
        { d: ring(cx + w * 0.28, cy + h * 0.08, w * 0.16, w * 0.105), fill: '#c9d4b7', fillRule: 'evenodd', name: 'Teapot handle' },
        { d: `M${n(cx - w * 0.25)} ${n(cy + h * 0.02)}C${n(cx - w * 0.42)} ${n(cy + h * 0.0)} ${n(cx - w * 0.44)} ${n(cy - h * 0.12)} ${n(cx - w * 0.3)} ${n(cy - h * 0.1)}L${n(cx - w * 0.18)} ${n(cy - h * 0.04)}`, fill: '#c9d4b7', name: 'Teapot spout' },
        { d: rounded(cx - w * 0.14, cy - h * 0.22, w * 0.28, h * 0.1, h * 0.04), fill: '#8a9a91', name: 'Teapot lid' },
        { d: circle(cx, cy - h * 0.26, w * 0.035), fill: '#d9ad3f', name: 'Teapot knob' },
        { d: `M${n(cx - w * 0.08)} ${n(cy - h * 0.4)}C${n(cx - w * 0.16)} ${n(cy - h * 0.52)} ${n(cx + w * 0.0)} ${n(cy - h * 0.56)} ${n(cx - w * 0.06)} ${n(cy - h * 0.68)}M${n(cx + w * 0.06)} ${n(cy - h * 0.38)}C${n(cx)} ${n(cy - h * 0.5)} ${n(cx + w * 0.12)} ${n(cy - h * 0.52)} ${n(cx + w * 0.06)} ${n(cy - h * 0.62)}`, stroke: '#c8c6bf', strokeWidth: Math.max(2, w * 0.02), opacity: 0.8, name: 'Teapot steam' },
      ];
    case 'basket':
      return [
        { d: poly([{ x: cx - w * 0.4, y: cy - h * 0.04 }, { x: cx + w * 0.4, y: cy - h * 0.04 }, { x: cx + w * 0.29, y: cy + h * 0.38 }, { x: cx - w * 0.29, y: cy + h * 0.38 }]), fill: '#c9a45c', name: 'Basket body' },
        { d: rounded(cx - w * 0.42, cy - h * 0.1, w * 0.84, h * 0.12, h * 0.05), fill: '#a7653d', name: 'Basket rim' },
        { d: `M${n(cx - w * 0.3)} ${n(cy + h * 0.06)}H${n(cx + w * 0.3)}M${n(cx - w * 0.26)} ${n(cy + h * 0.2)}H${n(cx + w * 0.26)}M${n(cx - w * 0.22)} ${n(cy + h * 0.34)}H${n(cx + w * 0.22)}`, stroke: '#8a5a3b', strokeWidth: Math.max(1.8, w * 0.018), opacity: 0.7, name: 'Basket weave' },
        { d: `M${n(cx - w * 0.22)} ${n(cy + h * 0.38)}L${n(cx - w * 0.16)} ${n(cy - h * 0.06)}M${n(cx)} ${n(cy + h * 0.38)}V${n(cy - h * 0.06)}M${n(cx + w * 0.22)} ${n(cy + h * 0.38)}L${n(cx + w * 0.16)} ${n(cy - h * 0.06)}`, stroke: '#8a5a3b', strokeWidth: Math.max(1.5, w * 0.015), opacity: 0.45, name: 'Basket weave' },
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.06)}C${n(cx - w * 0.3)} ${n(cy - h * 0.5)} ${n(cx + w * 0.3)} ${n(cy - h * 0.5)} ${n(cx + w * 0.3)} ${n(cy - h * 0.06)}`, stroke: '#a7653d', strokeWidth: Math.max(3, w * 0.032), name: 'Basket handle' },
      ];
    case 'laurel':
      return [
        { d: `M${n(cx - w * 0.06)} ${n(cy + h * 0.42)}C${n(cx - w * 0.42)} ${n(cy + h * 0.22)} ${n(cx - w * 0.46)} ${n(cy - h * 0.16)} ${n(cx - w * 0.24)} ${n(cy - h * 0.42)}`, stroke: '#2f6b52', strokeWidth: Math.max(2.5, w * 0.024), name: 'Laurel branch' },
        { d: `M${n(cx + w * 0.06)} ${n(cy + h * 0.42)}C${n(cx + w * 0.42)} ${n(cy + h * 0.22)} ${n(cx + w * 0.46)} ${n(cy - h * 0.16)} ${n(cx + w * 0.24)} ${n(cy - h * 0.42)}`, stroke: '#2f6b52', strokeWidth: Math.max(2.5, w * 0.024), name: 'Laurel branch' },
        ...Array.from({ length: 7 }, (_, index) => {
          const t = 0.08 + index * 0.13;
          const y = cy + h * 0.42 - t * h * 0.84;
          const spread = w * (0.2 + Math.sin(t * Math.PI) * 0.12);
          return [
            { d: leaf(cx - spread, y, w * 0.14, w * 0.05, 2.7 - t), fill: index % 2 ? '#4f7a5a' : '#3f6b45', name: 'Laurel leaf' },
            { d: leaf(cx + spread, y, w * 0.14, w * 0.05, 0.45 + t), fill: index % 2 ? '#4f7a5a' : '#3f6b45', name: 'Laurel leaf' },
          ];
        }).flat(),
        { d: star(cx, cy - h * 0.02, w * 0.1, w * 0.04, 5), fill: '#d9ad3f', name: 'Laurel star' },
      ];
    case 'sunburst':
      return [
        { d: circle(cx, cy, w * 0.24), fill: '#d9ad3f', name: 'Sunburst core' },
        { d: circle(cx, cy, w * 0.18), fill: '#f3b34c', name: 'Sunburst inner' },
        ...Array.from({ length: 24 }, (_, index) => {
          const angle = (index / 24) * TAU;
          const inner = w * 0.28;
          const outer = w * (index % 2 ? 0.37 : 0.46);
          return {
            d: `M${n(cx + Math.cos(angle) * inner)} ${n(cy + Math.sin(angle) * inner)}L${n(cx + Math.cos(angle) * outer)} ${n(cy + Math.sin(angle) * outer)}`,
            stroke: index % 2 ? '#c9a45c' : '#d9ad3f',
            strokeWidth: Math.max(2, w * (index % 2 ? 0.014 : 0.024)),
            name: 'Sunburst ray',
          };
        }),
        { d: circle(cx, cy, w * 0.1), fill: '#f6efe2', opacity: 0.55, name: 'Sunburst glow' },
      ];
    case 'face':
      return [
        { d: ellipse(cx, cy - h * 0.02, w * 0.25, h * 0.32), fill: '#e8cfa8', stroke: '#2c2119', strokeWidth: Math.max(2.5, w * 0.022), name: 'Face' },
        { d: `M${n(cx - w * 0.26)} ${n(cy - h * 0.1)}C${n(cx - w * 0.3)} ${n(cy - h * 0.46)} ${n(cx + w * 0.3)} ${n(cy - h * 0.46)} ${n(cx + w * 0.26)} ${n(cy - h * 0.1)}C${n(cx + w * 0.16)} ${n(cy - h * 0.34)} ${n(cx - w * 0.16)} ${n(cy - h * 0.34)} ${n(cx - w * 0.26)} ${n(cy - h * 0.1)}Z`, fill: '#5b4636', name: 'Face hair' },
        { d: `${circle(cx - w * 0.09, cy - h * 0.04, w * 0.022)} ${circle(cx + w * 0.09, cy - h * 0.04, w * 0.022)}`, fill: '#2c2119', name: 'Face eyes' },
        { d: `M${n(cx)} ${n(cy - h * 0.02)}C${n(cx + w * 0.03)} ${n(cy + h * 0.1)} ${n(cx - w * 0.02)} ${n(cy + h * 0.12)} ${n(cx - w * 0.04)} ${n(cy + h * 0.13)}`, stroke: '#8a5a3b', strokeWidth: Math.max(2, w * 0.018), name: 'Face nose' },
        { d: `M${n(cx - w * 0.08)} ${n(cy + h * 0.2)}C${n(cx - w * 0.03)} ${n(cy + h * 0.25)} ${n(cx + w * 0.04)} ${n(cy + h * 0.25)} ${n(cx + w * 0.09)} ${n(cy + h * 0.2)}`, stroke: '#c94c5b', strokeWidth: Math.max(2, w * 0.018), name: 'Face lips' },
        { d: `M${n(cx - w * 0.36)} ${n(cy + h * 0.4)}C${n(cx - w * 0.3)} ${n(cy + h * 0.24)} ${n(cx + w * 0.3)} ${n(cy + h * 0.24)} ${n(cx + w * 0.36)} ${n(cy + h * 0.4)}Z`, fill: '#4f7a5a', name: 'Face shoulders' },
      ];
    case 'lighthouse':
      return [
        { d: poly([{ x: cx - w * 0.18, y: cy + h * 0.4 }, { x: cx + w * 0.18, y: cy + h * 0.4 }, { x: cx + w * 0.12, y: cy - h * 0.22 }, { x: cx - w * 0.12, y: cy - h * 0.22 }]), fill: '#f6efe2', stroke: '#2c2119', strokeWidth: Math.max(2.5, w * 0.022), name: 'Lighthouse tower' },
        { d: `${poly([{ x: cx - w * 0.155, y: cy + h * 0.14 }, { x: cx + w * 0.155, y: cy + h * 0.14 }, { x: cx + w * 0.147, y: cy + h * 0.23 }, { x: cx - w * 0.147, y: cy + h * 0.23 }])} ${poly([{ x: cx - w * 0.135, y: cy - h * 0.08 }, { x: cx + w * 0.135, y: cy - h * 0.08 }, { x: cx + w * 0.128, y: cy - h * 0.0 }, { x: cx - w * 0.128, y: cy - h * 0.0 }])}`, fill: '#c94c5b', name: 'Lighthouse stripe' },
        { d: rounded(cx - w * 0.15, cy - h * 0.32, w * 0.3, h * 0.12, w * 0.02), fill: '#2c2119', name: 'Lighthouse lantern' },
        { d: poly([{ x: cx - w * 0.18, y: cy - h * 0.32 }, { x: cx, y: cy - h * 0.44 }, { x: cx + w * 0.18, y: cy - h * 0.32 }]), fill: '#c94c5b', name: 'Lighthouse roof' },
        { d: `M${n(cx - w * 0.15)} ${n(cy - h * 0.26)}L${n(cx - w * 0.46)} ${n(cy - h * 0.36)}M${n(cx + w * 0.15)} ${n(cy - h * 0.26)}L${n(cx + w * 0.46)} ${n(cy - h * 0.36)}`, stroke: '#f3b34c', strokeWidth: Math.max(3, w * 0.028), opacity: 0.7, name: 'Lighthouse beam' },
        { d: `M${n(cx - w * 0.42)} ${n(cy + h * 0.42)}C${n(cx - w * 0.2)} ${n(cy + h * 0.34)} ${n(cx)} ${n(cy + h * 0.48)} ${n(cx + w * 0.12)} ${n(cy + h * 0.4)}C${n(cx + w * 0.26)} ${n(cy + h * 0.34)} ${n(cx + w * 0.36)} ${n(cy + h * 0.42)} ${n(cx + w * 0.46)} ${n(cy + h * 0.38)}`, stroke: '#2c8c99', strokeWidth: Math.max(4, w * 0.045), name: 'Lighthouse waves' },
      ];
    case 'beer':
      return [
        { d: rounded(cx - w * 0.26, cy - h * 0.2, w * 0.44, h * 0.56, w * 0.03), fill: '#d9ad3f', name: 'Beer glass' },
        { d: ring(cx + w * 0.25, cy + h * 0.02, w * 0.16, w * 0.115), fill: '#d9ad3f', fillRule: 'evenodd', name: 'Beer handle' },
        { d: `${circle(cx - w * 0.17, cy - h * 0.22, w * 0.09)} ${circle(cx - w * 0.02, cy - h * 0.25, w * 0.1)} ${circle(cx + w * 0.12, cy - h * 0.22, w * 0.08)}`, fill: '#f6efe2', name: 'Beer foam' },
        { d: rounded(cx - w * 0.22, cy - h * 0.12, w * 0.36, h * 0.16, w * 0.02), fill: '#f6efe2', opacity: 0.75, name: 'Beer foam' },
        { d: `${circle(cx - w * 0.12, cy + h * 0.08, w * 0.025)} ${circle(cx - w * 0.02, cy + h * 0.18, w * 0.02)} ${circle(cx + w * 0.08, cy + h * 0.05, w * 0.022)}`, fill: '#f6efe2', opacity: 0.75, name: 'Beer bubble' },
      ];
    case 'planet':
      return [
        { d: circle(cx, cy, w * 0.3), fill: '#2c8c99', name: 'Planet' },
        { d: ellipse(cx, cy, w * 0.48, w * 0.12, -0.22), stroke: '#d9ad3f', strokeWidth: Math.max(4, w * 0.035), name: 'Planet ring' },
        { d: `M${n(cx - w * 0.2)} ${n(cy - h * 0.08)}C${n(cx - w * 0.06)} ${n(cy - h * 0.02)} ${n(cx + w * 0.06)} ${n(cy - h * 0.02)} ${n(cx + w * 0.2)} ${n(cy - h * 0.08)}`, stroke: '#7cc6bd', strokeWidth: Math.max(3, w * 0.03), opacity: 0.7, name: 'Planet band' },
        { d: circle(cx - w * 0.09, cy - h * 0.06, w * 0.055), fill: '#123f56', opacity: 0.55, name: 'Planet shadow' },
        { d: `${star(cx - w * 0.4, cy - h * 0.36, w * 0.04, w * 0.015, 4)} ${star(cx + w * 0.42, cy + h * 0.3, w * 0.03, w * 0.012, 4)}`, fill: '#f6efe2', name: 'Planet star' },
      ];
    case 'jar':
      return [
        { d: rounded(cx - w * 0.28, cy - h * 0.18, w * 0.56, h * 0.6, w * 0.09), fill: '#e8b23a', name: 'Jar body' },
        { d: rounded(cx - w * 0.24, cy - h * 0.24, w * 0.48, h * 0.12, w * 0.03), fill: '#f6c85a', name: 'Jar honey' },
        { d: rounded(cx - w * 0.3, cy - h * 0.34, w * 0.6, h * 0.16, w * 0.045), fill: '#5b4636', name: 'Jar lid' },
        { d: rounded(cx - w * 0.24, cy - h * 0.32, w * 0.48, h * 0.08, w * 0.03), fill: '#8a5a3b', name: 'Jar lid band' },
        { d: rounded(cx - w * 0.2, cy + h * 0.0, w * 0.4, h * 0.25, w * 0.025), fill: '#f6efe2', name: 'Jar label' },
        { d: rounded(cx - w * 0.14, cy + h * 0.04, w * 0.28, h * 0.17, w * 0.02), fill: '#f1e3c4', name: 'Jar label inner' },
        { d: `M${n(cx - w * 0.1)} ${n(cy + h * 0.11)}H${n(cx + w * 0.1)}M${n(cx - w * 0.07)} ${n(cy + h * 0.16)}H${n(cx + w * 0.07)}`, stroke: '#8a5a3b', strokeWidth: Math.max(1.5, w * 0.014), name: 'Jar label rule' },
        { d: `M${n(cx + w * 0.05)} ${n(cy - h * 0.02)}C${n(cx + w * 0.02)} ${n(cy + h * 0.03)} ${n(cx + w * 0.08)} ${n(cy + h * 0.05)} ${n(cx + w * 0.05)} ${n(cy + h * 0.09)}`, stroke: '#c98a1e', strokeWidth: Math.max(2, w * 0.016), opacity: 0.8, name: 'Jar honey drip' },
        { d: `M${n(cx + w * 0.3)} ${n(cy - h * 0.42)}L${n(cx + w * 0.36)} ${n(cy - h * 0.02)}`, stroke: '#a7653d', strokeWidth: Math.max(2, w * 0.022), name: 'Honey dipper handle' },
        { d: `${ellipse(cx + w * 0.345, cy + h * 0.02, w * 0.045, w * 0.025, 0.1)} ${ellipse(cx + w * 0.35, cy + h * 0.06, w * 0.04, w * 0.022, -0.1)}`, fill: '#d9ad3f', name: 'Honey dipper' },
        { d: ellipse(cx, cy + h * 0.36, w * 0.24, h * 0.06), fill: '#c9a45c', opacity: 0.5, name: 'Jar shadow' },
        { d: `M${n(cx - w * 0.18)} ${n(cy - h * 0.2)}L${n(cx - w * 0.14)} ${n(cy - h * 0.3)}L${n(cx - w * 0.1)} ${n(cy - h * 0.2)}Z`, fill: '#2c2119', opacity: 0.2, name: 'Jar highlight' },
      ];
    case 'lavender':
      return [
        ...[[-0.16, 0.14, -0.12], [0.02, 0.0, 0], [0.18, 0.12, 0.14]].map(([ox, lean, tilt], stalk) => {
          const topY = cy - h * (0.4 - stalk * 0.03);
          const baseY = cy + h * 0.44;
          return {
            d: `M${n(cx + w * ox)} ${n(baseY)}C${n(cx + w * (ox + lean))} ${n(cy + h * 0.1)} ${n(cx + w * (ox + tilt))} ${n(cy - h * 0.1)} ${n(cx + w * (ox + tilt))} ${n(topY + h * 0.12)}`,
            stroke: '#5f8f3f',
            strokeWidth: Math.max(3, w * 0.024),
            name: 'Lavender stem',
          };
        }),
        ...Array.from({ length: 8 }, (_, index) => {
          const y = cy - h * 0.4 + index * h * 0.065;
          const spread = w * (0.02 + index * 0.004);
          return [
            { d: ellipse(cx - spread, y, w * 0.035, h * 0.03, -0.4), fill: index < 6 ? '#7a6bb5' : '#9a8cc8', name: 'Lavender bud' },
            { d: ellipse(cx + spread, y, w * 0.035, h * 0.03, 0.4), fill: index < 6 ? '#8a7bc4' : '#9a8cc8', name: 'Lavender bud' },
          ];
        }).flat(),
        { d: `M${n(cx + w * 0.02)} ${n(cy - h * 0.44)}V${n(cy - h * 0.34)}`, stroke: '#6b9b5a', strokeWidth: Math.max(2.5, w * 0.02), name: 'Lavender tip' },
        ...[[-0.06, 0.26], [0.08, 0.3]].map(([ox, oy]) => ({
          d: `M${n(cx + w * ox)} ${n(cy + h * oy)}L${n(cx + w * (ox - 0.02))} ${n(cy + h * (oy - 0.16))}`,
          stroke: '#8fae7a',
          strokeWidth: Math.max(2, w * 0.014),
          name: 'Lavender leaf',
        })),
        { d: ellipse(cx, cy + h * 0.48, w * 0.3, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Lavender shadow' },
      ];
    case 'dahlia':
      return [
        ...Array.from({ length: 14 }, (_, index) => {
          const angle = (index / 14) * TAU;
          return {
            d: poly([
              { x: cx, y: cy },
              { x: cx + Math.cos(angle - 0.16) * w * 0.24, y: cy + Math.sin(angle - 0.16) * h * 0.24 },
              { x: cx + Math.cos(angle) * w * 0.44, y: cy + Math.sin(angle) * h * 0.44 },
              { x: cx + Math.cos(angle + 0.16) * w * 0.24, y: cy + Math.sin(angle + 0.16) * h * 0.24 },
            ]),
            fill: index % 2 ? '#a8324f' : '#c0392b',
            name: 'Dahlia outer petal',
          };
        }),
        ...Array.from({ length: 10 }, (_, index) => {
          const angle = (index / 10) * TAU + 0.31;
          return {
            d: poly([
              { x: cx, y: cy },
              { x: cx + Math.cos(angle - 0.2) * w * 0.14, y: cy + Math.sin(angle - 0.2) * h * 0.14 },
              { x: cx + Math.cos(angle) * w * 0.28, y: cy + Math.sin(angle) * h * 0.28 },
              { x: cx + Math.cos(angle + 0.2) * w * 0.14, y: cy + Math.sin(angle + 0.2) * h * 0.14 },
            ]),
            fill: '#e2556b',
            name: 'Dahlia inner petal',
          };
        }),
        { d: circle(cx, cy, w * 0.09), fill: '#d9ad3f', name: 'Dahlia centre' },
        { d: ring(cx, cy, w * 0.09, w * 0.06), stroke: '#f6d98a', strokeWidth: Math.max(2, w * 0.014), name: 'Dahlia eye' },
        { d: `M${n(cx)} ${n(cy + h * 0.44)}C${n(cx + w * 0.04)} ${n(cy + h * 0.6)} ${n(cx - w * 0.02)} ${n(cy + h * 0.72)} ${n(cx + w * 0.02)} ${n(cy + h * 0.84)}`, stroke: '#5f8f3f', strokeWidth: Math.max(3.5, w * 0.028), name: 'Dahlia stem' },
        { d: leaf(cx - w * 0.2, cy + h * 0.62, w * 0.22, w * 0.09, Math.PI + 0.6), fill: '#4f7a5a', name: 'Dahlia leaf' },
      ];
    case 'poppy':
      return [
        ...[-2.9, -2.1, -1.05, -0.25].map((angle, index) => ({
          d: curvePath([
            { x: cx, y: cy + h * 0.04 },
            { x: cx + Math.cos(angle - 0.5) * w * 0.26, y: cy + h * 0.04 + Math.sin(angle - 0.5) * h * 0.26 },
            { x: cx + Math.cos(angle) * w * 0.42, y: cy + h * 0.04 + Math.sin(angle) * h * 0.42 },
            { x: cx + Math.cos(angle + 0.5) * w * 0.26, y: cy + h * 0.04 + Math.sin(angle + 0.5) * h * 0.26 },
          ]),
          fill: index % 2 ? '#c0392b' : '#d94a3d',
          name: 'Poppy petal',
        })),
        { d: curvePath([
          { x: cx - w * 0.12, y: cy + h * 0.12 },
          { x: cx - w * 0.02, y: cy + h * 0.02 },
          { x: cx + w * 0.12, y: cy + h * 0.1 },
          { x: cx + w * 0.04, y: cy + h * 0.2 },
        ]), fill: '#e8707a', opacity: 0.7, name: 'Poppy petal crease' },
        ...Array.from({ length: 12 }, (_, index) => {
          const angle = (index / 12) * TAU;
          return {
            d: `M${n(cx + Math.cos(angle) * w * 0.05)} ${n(cy + h * 0.02 + Math.sin(angle) * h * 0.05)}L${n(cx + Math.cos(angle) * w * 0.11)} ${n(cy + h * 0.02 + Math.sin(angle) * h * 0.11)}`,
            stroke: '#2c2119',
            strokeWidth: Math.max(1.8, w * 0.013),
            name: 'Poppy stamen',
          };
        }),
        { d: circle(cx, cy + h * 0.02, w * 0.05), fill: '#1b1d1b', name: 'Poppy centre' },
        { d: `M${n(cx)} ${n(cy + h * 0.14)}C${n(cx + w * 0.04)} ${n(cy + h * 0.4)} ${n(cx - w * 0.04)} ${n(cy + h * 0.6)} ${n(cx)} ${n(cy + h * 0.86)}`, stroke: '#5f8f3f', strokeWidth: Math.max(3.5, w * 0.03), name: 'Poppy stem' },
        { d: leaf(cx - w * 0.18, cy + h * 0.56, w * 0.24, w * 0.08, Math.PI + 0.5), fill: '#4f7a5a', name: 'Poppy leaf' },
      ];
    case 'jasmine':
      return [
        { d: `M${n(cx - w * 0.3)} ${n(cy + h * 0.44)}C${n(cx - w * 0.16)} ${n(cy + h * 0.16)} ${n(cx - w * 0.28)} ${n(cy - h * 0.1)} ${n(cx - w * 0.06)} ${n(cy - h * 0.26)}C${n(cx + w * 0.12)} ${n(cy - h * 0.4)} ${n(cx + w * 0.1)} ${n(cy - h * 0.06)} ${n(cx + w * 0.26)} ${n(cy + h * 0.1)}`, stroke: '#5f6b4d', strokeWidth: Math.max(3, w * 0.024), name: 'Jasmine vine' },
        ...[[-0.06, -0.26, 0.17], [0.22, 0.02, 0.14], [-0.24, 0.06, 0.13]].flatMap(([ox, oy, size], bloom) => [
          ...Array.from({ length: 5 }, (_, petal) => {
            const angle = (petal / 5) * TAU + bloom * 0.4;
            return {
              d: ellipse(cx + w * ox + Math.cos(angle) * w * size * 0.62, cy + h * oy + Math.sin(angle) * h * size * 0.62, w * size * 0.42, h * size * 0.28, angle),
              fill: '#f6f2e8',
              name: 'Jasmine petal',
            };
          }),
          { d: circle(cx + w * ox, cy + h * oy, w * size * 0.28), fill: '#f0dcae', name: 'Jasmine centre' },
        ]),
        { d: ellipse(cx + w * 0.36, cy - h * 0.2, w * 0.05, h * 0.07, 0.4), fill: '#e8e2d2', name: 'Jasmine bud' },
        { d: ellipse(cx - w * 0.36, cy - h * 0.14, w * 0.045, h * 0.06, -0.5), fill: '#dfe8c8', name: 'Jasmine bud' },
        { d: `${leaf(cx + w * 0.1, cy + h * 0.24, w * 0.2, w * 0.1, 0.4)} ${leaf(cx - w * 0.16, cy - h * 0.02, w * 0.18, w * 0.09, Math.PI - 0.5)}`, fill: '#4f7a5a', name: 'Jasmine leaf' },
        { d: `M${n(cx - w * 0.36)} ${n(cy + h * 0.34)}C${n(cx - w * 0.2)} ${n(cy + h * 0.42)} ${n(cx - w * 0.04)} ${n(cy + h * 0.34)} ${n(cx + w * 0.1)} ${n(cy + h * 0.44)}`, stroke: '#6b9b5a', strokeWidth: Math.max(2.5, w * 0.02), name: 'Jasmine ground' },
      ];
    case 'watermelon': {
      const wx = cx + w * 0.16;
      const baseY = cy + h * 0.06;
      const arc = (radius: number, from = 0, to = Math.PI) =>
        Array.from({ length: 13 }, (_, index) => {
          const angle = from + ((to - from) * index) / 12;
          return { x: wx + Math.cos(angle) * w * radius, y: baseY + Math.sin(angle) * h * radius };
        });
      return [
        { d: ellipse(cx - w * 0.26, cy - h * 0.06, w * 0.24, h * 0.2), fill: '#2f6b52', name: 'Whole watermelon' },
        ...[-0.12, -0.04, 0.04, 0.12].map((ox) => ({
          d: `M${n(cx - w * 0.26 + w * ox)} ${n(cy - h * 0.24)}C${n(cx - w * 0.26 + w * (ox + 0.02))} ${n(cy - h * 0.1)} ${n(cx - w * 0.26 + w * (ox - 0.02))} ${n(cy)} ${n(cx - w * 0.26 + w * ox)} ${n(cy + h * 0.12)}`,
          stroke: '#1b3a2c',
          strokeWidth: Math.max(2.5, w * 0.018),
          opacity: 0.75,
          name: 'Watermelon stripe',
        })),
        { d: poly([...arc(0.36), ...arc(0.29).reverse()]), fill: '#3a7457', name: 'Watermelon rind' },
        { d: poly([...arc(0.29), ...arc(0.25).reverse()]), fill: '#dfe8c8', name: 'Watermelon white band' },
        { d: poly(arc(0.25)), fill: '#d94a5a', name: 'Watermelon flesh' },
        ...[[-0.14, 0.1], [-0.05, 0.19], [0.06, 0.12], [0.15, 0.06], [0, 0.04], [-0.09, 0.22], [0.1, 0.2]].map(([ox, oy]) => ({
          d: ellipse(wx + w * ox, baseY + h * oy, Math.max(3, w * 0.018), Math.max(3, h * 0.026), 0.3),
          fill: '#2c2119',
          name: 'Watermelon seed',
        })),
        { d: `M${n(wx - w * 0.2)} ${n(baseY - h * 0.02)}L${n(wx + w * 0.2)} ${n(baseY - h * 0.02)}`, stroke: '#a8324f', strokeWidth: Math.max(2.5, w * 0.018), name: 'Watermelon cut' },
        { d: ellipse(cx, cy + h * 0.42, w * 0.4, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Watermelon shadow' },
      ];
    }
    case 'broccoli':
      return [
        { d: curvePath([
          { x: cx - w * 0.1, y: cy + h * 0.1 },
          { x: cx - w * 0.12, y: cy + h * 0.34 },
          { x: cx + w * 0.12, y: cy + h * 0.34 },
          { x: cx + w * 0.1, y: cy + h * 0.06 },
        ]), fill: '#cfe0b4', name: 'Broccoli stalk' },
        { d: `M${n(cx - w * 0.06)} ${n(cy + h * 0.14)}C${n(cx - w * 0.02)} ${n(cy + h * 0.24)} ${n(cx - w * 0.06)} ${n(cy + h * 0.3)} ${n(cx - w * 0.02)} ${n(cy + h * 0.34)}M${n(cx + w * 0.05)} ${n(cy + h * 0.12)}C${n(cx + w * 0.02)} ${n(cy + h * 0.22)} ${n(cx + w * 0.07)} ${n(cy + h * 0.28)} ${n(cx + w * 0.03)} ${n(cy + h * 0.34)}`, stroke: '#a8c08a', strokeWidth: Math.max(2, w * 0.014), name: 'Broccoli stalk fibre' },
        ...[[-0.26, -0.02, 0.13], [-0.1, -0.14, 0.15], [0.08, -0.16, 0.16], [0.26, -0.04, 0.13], [0, -0.02, 0.17], [-0.18, 0.06, 0.11], [0.18, 0.06, 0.11]].map(([ox, oy, r]) => ({
          d: circle(cx + w * ox, cy + h * oy, w * r),
          fill: '#3a7457',
          name: 'Broccoli floret',
        })),
        ...Array.from({ length: 22 }, (_, index) => {
          const angle = (index / 22) * TAU;
          const radius = w * (0.12 + (index % 3) * 0.06);
          return {
            d: circle(cx + Math.cos(angle) * radius, cy - h * 0.06 + Math.sin(angle) * radius * 0.62, w * 0.032),
            fill: index % 2 ? '#4f8f63' : '#2f6b52',
            name: 'Broccoli bud',
          };
        }),
        { d: `M${n(cx - w * 0.34)} ${n(cy + h * 0.16)}C${n(cx - w * 0.44)} ${n(cy + h * 0.06)} ${n(cx - w * 0.4)} ${n(cy - h * 0.06)} ${n(cx - w * 0.3)} ${n(cy - h * 0.04)}C${n(cx - w * 0.24)} ${n(cy + h * 0.04)} ${n(cx - w * 0.26)} ${n(cy + h * 0.14)} ${n(cx - w * 0.34)} ${n(cy + h * 0.16)}Z`, fill: '#6b9b5a', name: 'Broccoli leaf' },
        { d: ellipse(cx, cy + h * 0.42, w * 0.26, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Broccoli shadow' },
      ];
    case 'cinnamon': {
      const quill = (px: number, py: number, tilt: number, length: number, tone: string): VectorShape[] => {
        const dx = Math.cos(tilt) * length;
        const dy = Math.sin(tilt) * length;
        const half = w * 0.055;
        const nx = -Math.sin(tilt) * half;
        const ny = Math.cos(tilt) * half;
        return [
          { d: poly([{ x: px - nx, y: py - ny }, { x: px + dx - nx, y: py + dy - ny }, { x: px + dx + nx, y: py + dy + ny }, { x: px + nx, y: py + ny }]), fill: tone, name: 'Cinnamon quill' },
          { d: `M${n(px + dx * 0.2 - nx)} ${n(py + dy * 0.2 - ny)}L${n(px + dx * 0.8 - nx)} ${n(py + dy * 0.8 - ny)}`, stroke: '#6b4a31', strokeWidth: Math.max(2, w * 0.014), opacity: 0.6, name: 'Cinnamon quill seam' },
          { d: ellipse(px + dx, py + dy, half, half * 1.15, tilt), fill: '#8a5a3b', name: 'Cinnamon quill end' },
          { d: ellipse(px + dx, py + dy, half * 0.62, half * 0.78, tilt), fill: '#4a3122', name: 'Cinnamon roll hollow' },
          { d: ellipse(px + dx, py + dy, half * 0.3, half * 0.4, tilt), fill: '#8a5a3b', name: 'Cinnamon inner curl' },
        ];
      };
      return [
        { d: `M${n(cx - w * 0.34)} ${n(cy + h * 0.3)}C${n(cx - w * 0.14)} ${n(cy + h * 0.22)} ${n(cx + w * 0.1)} ${n(cy + h * 0.36)} ${n(cx + w * 0.32)} ${n(cy + h * 0.26)}`, stroke: '#c98a1e', strokeWidth: Math.max(6, w * 0.05), opacity: 0.8, name: 'Ground cinnamon' },
        ...quill(cx - w * 0.36, cy + h * 0.06, -0.12, w * 0.66, '#a7653d'),
        ...quill(cx - w * 0.32, cy - h * 0.08, -0.2, w * 0.6, '#b47a4a'),
        ...quill(cx - w * 0.28, cy - h * 0.22, -0.1, w * 0.54, '#8a5a3b'),
        { d: poly([{ x: cx + w * 0.1, y: cy + h * 0.4 }, { x: cx + w * 0.3, y: cy + h * 0.34 }, { x: cx + w * 0.32, y: cy + h * 0.42 }, { x: cx + w * 0.12, y: cy + h * 0.46 }]), fill: '#a7653d', name: 'Cinnamon shard' },
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.32)}C${n(cx - w * 0.2)} ${n(cy - h * 0.4)} ${n(cx - w * 0.06)} ${n(cy - h * 0.34)} ${n(cx + w * 0.02)} ${n(cy - h * 0.42)}`, stroke: '#d9ad3f', strokeWidth: Math.max(3, w * 0.024), opacity: 0.7, name: 'Cinnamon dust' },
        { d: ellipse(cx, cy + h * 0.5, w * 0.4, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Cinnamon shadow' },
      ];
    }
    case 'samurai':
      return [
        { d: curvePath([
          { x: cx - w * 0.16, y: cy - h * 0.26 },
          { x: cx - w * 0.12, y: cy - h * 0.42 },
          { x: cx + w * 0.12, y: cy - h * 0.42 },
          { x: cx + w * 0.16, y: cy - h * 0.26 },
        ]), fill: '#2c2119', name: 'Kabuto dome' },
        { d: `M${n(cx - w * 0.26)} ${n(cy - h * 0.24)}C${n(cx - w * 0.14)} ${n(cy - h * 0.34)} ${n(cx + w * 0.14)} ${n(cy - h * 0.34)} ${n(cx + w * 0.26)} ${n(cy - h * 0.24)}L${n(cx + w * 0.2)} ${n(cy - h * 0.14)}L${n(cx - w * 0.2)} ${n(cy - h * 0.14)}Z`, fill: '#3a2f28', name: 'Shikoro guard' },
        { d: `M${n(cx)} ${n(cy - h * 0.42)}C${n(cx - w * 0.14)} ${n(cy - h * 0.56)} ${n(cx + w * 0.14)} ${n(cy - h * 0.56)} ${n(cx)} ${n(cy - h * 0.42)}Z`, fill: '#d9ad3f', name: 'Maedate crest' },
        { d: ellipse(cx, cy - h * 0.2, w * 0.11, h * 0.1), fill: '#8a5a3b', name: 'Menpo mask' },
        { d: `M${n(cx - w * 0.07)} ${n(cy - h * 0.22)}H${n(cx - w * 0.01)}M${n(cx + w * 0.01)} ${n(cy - h * 0.22)}H${n(cx + w * 0.07)}`, stroke: '#1b1d1b', strokeWidth: Math.max(3, w * 0.024), name: 'Mask eye slit' },
        { d: poly([{ x: cx - w * 0.18, y: cy + h * 0.18 }, { x: cx - w * 0.14, y: cy - h * 0.12 }, { x: cx + w * 0.14, y: cy - h * 0.12 }, { x: cx + w * 0.18, y: cy + h * 0.18 }]), fill: '#2f4f6b', name: 'Do cuirass' },
        ...[0, 1, 2, 3].map((row) => ({
          d: `M${n(cx - w * 0.15)} ${n(cy - h * 0.06 + row * h * 0.06)}H${n(cx + w * 0.15)}`,
          stroke: row % 2 ? '#c0392b' : '#d9ad3f',
          strokeWidth: Math.max(2.5, w * 0.018),
          name: 'Armour lacing',
        })),
        { d: poly([{ x: cx - w * 0.32, y: cy - h * 0.1 }, { x: cx - w * 0.18, y: cy - h * 0.14 }, { x: cx - w * 0.18, y: cy + h * 0.06 }, { x: cx - w * 0.32, y: cy + h * 0.02 }]), fill: '#3a7457', name: 'Sode shoulder plate' },
        { d: poly([{ x: cx + w * 0.32, y: cy - h * 0.1 }, { x: cx + w * 0.18, y: cy - h * 0.14 }, { x: cx + w * 0.18, y: cy + h * 0.06 }, { x: cx + w * 0.32, y: cy + h * 0.02 }]), fill: '#3a7457', name: 'Sode shoulder plate' },
        { d: poly([{ x: cx - w * 0.14, y: cy + h * 0.44 }, { x: cx - w * 0.02, y: cy + h * 0.44 }, { x: cx + w * 0.02, y: cy + h * 0.18 }, { x: cx - w * 0.14, y: cy + h * 0.18 }]), fill: '#2c2119', name: 'Hakama' },
        { d: `M${n(cx + w * 0.36)} ${n(cy + h * 0.36)}L${n(cx + w * 0.2)} ${n(cy - h * 0.3)}`, stroke: '#c8cfd8', strokeWidth: Math.max(3.5, w * 0.028), name: 'Katana blade' },
        { d: `M${n(cx + w * 0.24)} ${n(cy - h * 0.12)}L${n(cx + w * 0.3)} ${n(cy - h * 0.16)}M${n(cx + w * 0.28)} ${n(cy + h * 0.02)}V${n(cy + h * 0.16)}`, stroke: '#8a5a3b', strokeWidth: Math.max(3, w * 0.024), name: 'Katana hilt' },
      ];
    case 'viking':
      return [
        { d: curvePath([
          { x: cx - w * 0.14, y: cy - h * 0.24 },
          { x: cx - w * 0.12, y: cy - h * 0.4 },
          { x: cx + w * 0.12, y: cy - h * 0.4 },
          { x: cx + w * 0.14, y: cy - h * 0.24 },
        ]), fill: '#8a98a8', name: 'Viking helm' },
        { d: `M${n(cx)} ${n(cy - h * 0.4)}V${n(cy - h * 0.2)}M${n(cx - w * 0.13)} ${n(cy - h * 0.26)}H${n(cx + w * 0.13)}`, stroke: '#6b7885', strokeWidth: Math.max(3, w * 0.022), name: 'Helm ridge' },
        { d: ellipse(cx, cy - h * 0.16, w * 0.12, h * 0.11), fill: '#e8b48a', name: 'Viking face' },
        { d: `M${n(cx - w * 0.12)} ${n(cy - h * 0.1)}C${n(cx - w * 0.1)} ${n(cy + h * 0.14)} ${n(cx + w * 0.1)} ${n(cy + h * 0.14)} ${n(cx + w * 0.12)} ${n(cy - h * 0.1)}Z`, fill: '#a7653d', name: 'Viking beard' },
        { d: `M${n(cx - w * 0.08)} ${n(cy - h * 0.02)}C${n(cx - w * 0.04)} ${n(cy + h * 0.06)} ${n(cx + w * 0.04)} ${n(cy + h * 0.06)} ${n(cx + w * 0.08)} ${n(cy - h * 0.02)}`, stroke: '#8a5a3b', strokeWidth: Math.max(2, w * 0.014), opacity: 0.7, name: 'Beard braid' },
        { d: `M${n(cx - w * 0.06)} ${n(cy - h * 0.18)}H${n(cx - w * 0.01)}M${n(cx + w * 0.01)} ${n(cy - h * 0.18)}H${n(cx + w * 0.06)}`, stroke: '#2c2119', strokeWidth: Math.max(2.5, w * 0.018), name: 'Viking eye' },
        { d: poly([{ x: cx - w * 0.16, y: cy + h * 0.44 }, { x: cx - w * 0.12, y: cy + h * 0.1 }, { x: cx + w * 0.12, y: cy + h * 0.1 }, { x: cx + w * 0.16, y: cy + h * 0.44 }]), fill: '#5b6672', name: 'Viking tunic' },
        { d: `M${n(cx - w * 0.14)} ${n(cy + h * 0.2)}L${n(cx + w * 0.14)} ${n(cy + h * 0.3)}M${n(cx + w * 0.14)} ${n(cy + h * 0.2)}L${n(cx - w * 0.14)} ${n(cy + h * 0.3)}`, stroke: '#8a5a3b', strokeWidth: Math.max(3.5, w * 0.026), name: 'Leather strap' },
        { d: circle(cx - w * 0.34, cy + h * 0.06, w * 0.24), fill: '#3f5f6b', name: 'Round shield' },
        { d: circle(cx - w * 0.34, cy + h * 0.06, w * 0.21), stroke: '#8a98a8', strokeWidth: Math.max(3, w * 0.024), name: 'Shield rim' },
        { d: circle(cx - w * 0.34, cy + h * 0.06, w * 0.07), fill: '#c8cfd8', name: 'Shield boss' },
        ...[0, 1, 2, 3, 4, 5].map((index) => {
          const angle = (index / 6) * TAU;
          return {
            d: circle(cx - w * 0.34 + Math.cos(angle) * w * 0.19, cy + h * 0.06 + Math.sin(angle) * h * 0.19, w * 0.014),
            fill: '#e8e2d2',
            name: 'Shield rivet',
          };
        }),
        { d: `M${n(cx + w * 0.4)} ${n(cy + h * 0.4)}V${n(cy - h * 0.36)}`, stroke: '#8a5a3b', strokeWidth: Math.max(4, w * 0.03), name: 'Axe haft' },
        { d: poly([{ x: cx + w * 0.4, y: cy - h * 0.34 }, { x: cx + w * 0.24, y: cy - h * 0.26 }, { x: cx + w * 0.24, y: cy - h * 0.04 }, { x: cx + w * 0.4, y: cy - h * 0.12 }]), fill: '#c8cfd8', name: 'Axe head' },
      ];
    case 'phoenix':
      return [
        { d: curvePath([
          { x: cx - w * 0.02, y: cy - h * 0.14 },
          { x: cx + w * 0.1, y: cy - h * 0.06 },
          { x: cx + w * 0.08, y: cy + h * 0.2 },
          { x: cx - w * 0.06, y: cy + h * 0.22 },
          { x: cx - w * 0.1, y: cy - h * 0.04 },
        ]), fill: '#c0392b', name: 'Phoenix body' },
        { d: curvePath([
          { x: cx - w * 0.02, y: cy - h * 0.18 },
          { x: cx + w * 0.08, y: cy - h * 0.3 },
          { x: cx + w * 0.2, y: cy - h * 0.32 },
          { x: cx + w * 0.14, y: cy - h * 0.2 },
        ]), fill: '#e67e22', name: 'Phoenix neck' },
        { d: circle(cx + w * 0.18, cy - h * 0.3, w * 0.05), fill: '#f0913f', name: 'Phoenix head' },
        { d: poly([{ x: cx + w * 0.22, y: cy - h * 0.31 }, { x: cx + w * 0.3, y: cy - h * 0.28 }, { x: cx + w * 0.22, y: cy - h * 0.26 }]), fill: '#d9ad3f', name: 'Phoenix beak' },
        { d: `${poly([{ x: cx + w * 0.16, y: cy - h * 0.34 }, { x: cx + w * 0.22, y: cy - h * 0.48 }, { x: cx + w * 0.24, y: cy - h * 0.34 }])} ${poly([{ x: cx + w * 0.12, y: cy - h * 0.34 }, { x: cx + w * 0.12, y: cy - h * 0.46 }, { x: cx + w * 0.18, y: cy - h * 0.34 }])}`, fill: '#c0392b', name: 'Phoenix crest' },
        ...[0, 1, 2, 3].map((index) => ({
          d: curvePath([
            { x: cx - w * 0.04, y: cy - h * 0.08 },
            { x: cx - w * (0.24 + index * 0.05), y: cy - h * (0.3 - index * 0.06) },
            { x: cx - w * (0.4 + index * 0.04), y: cy - h * (0.34 - index * 0.08) },
            { x: cx - w * (0.22 + index * 0.05), y: cy - h * (0.14 - index * 0.04) },
          ]),
          fill: index % 2 ? '#e8703a' : '#d9ad3f',
          opacity: 0.92,
          name: 'Phoenix wing feather',
        })),
        ...[0, 1, 2, 3, 4].map((index) => {
          const spread = (index - 2) * 0.34;
          return {
            d: curvePath([
              { x: cx - w * 0.04, y: cy + h * 0.14 },
              { x: cx - w * (0.14 + Math.abs(spread) * 0.2), y: cy + h * (0.34 + spread * 0.1) },
              { x: cx - w * (0.3 + Math.abs(spread) * 0.24), y: cy + h * (0.44 + spread * 0.16) },
              { x: cx - w * (0.12 + Math.abs(spread) * 0.2), y: cy + h * (0.42 + spread * 0.1) },
            ]),
            fill: index % 2 ? '#c0392b' : '#e67e22',
            name: 'Phoenix tail feather',
          };
        }),
        { d: circle(cx + w * 0.19, cy - h * 0.31, w * 0.012), fill: '#1b1d1b', name: 'Phoenix eye' },
        { d: `M${n(cx + w * 0.02)} ${n(cy + h * 0.34)}L${n(cx + w * 0.06)} ${n(cy + h * 0.44)}M${n(cx - w * 0.04)} ${n(cy + h * 0.34)}L${n(cx - w * 0.02)} ${n(cy + h * 0.44)}`, stroke: '#8a5a3b', strokeWidth: Math.max(2.5, w * 0.018), name: 'Phoenix talon' },
      ];
    case 'centaur':
      return [
        { d: curvePath([
          { x: cx - w * 0.26, y: cy + h * 0.06 },
          { x: cx - w * 0.3, y: cy + h * 0.26 },
          { x: cx + w * 0.14, y: cy + h * 0.3 },
          { x: cx + w * 0.18, y: cy + h * 0.08 },
          { x: cx - w * 0.04, y: cy + h * 0.0 },
        ]), fill: '#a7653d', name: 'Centaur barrel' },
        ...[[-0.26, 0.44, -0.04], [-0.16, 0.44, 0.02], [0.06, 0.44, -0.02], [0.16, 0.44, 0.04]].map(([ox, leg, bend], index) => ({
          d: poly([
            { x: cx + w * ox, y: cy + h * 0.22 },
            { x: cx + w * (ox + bend), y: cy + h * (index % 2 ? 0.34 : 0.3) },
            { x: cx + w * (ox + bend * 2), y: cy + h * leg },
            { x: cx + w * (ox + bend * 2 + 0.03), y: cy + h * leg },
          ]),
          fill: '#8a5a3b',
          name: 'Centaur leg',
        })),
        { d: `M${n(cx - w * 0.3)} ${n(cy + h * 0.08)}C${n(cx - w * 0.42)} ${n(cy + h * 0.16)} ${n(cx - w * 0.4)} ${n(cy + h * 0.34)} ${n(cx - w * 0.32)} ${n(cy + h * 0.42)}`, stroke: '#6b4a31', strokeWidth: Math.max(4, w * 0.032), name: 'Centaur tail' },
        { d: curvePath([
          { x: cx + w * 0.1, y: cy + h * 0.1 },
          { x: cx + w * 0.06, y: cy - h * 0.14 },
          { x: cx + w * 0.2, y: cy - h * 0.18 },
          { x: cx + w * 0.24, y: cy + h * 0.06 },
        ]), fill: '#c98a5a', name: 'Centaur torso' },
        { d: circle(cx + w * 0.16, cy - h * 0.26, w * 0.08), fill: '#e8b48a', name: 'Centaur head' },
        { d: `M${n(cx + w * 0.1)} ${n(cy - h * 0.32)}C${n(cx + w * 0.08)} ${n(cy - h * 0.42)} ${n(cx + w * 0.26)} ${n(cy - h * 0.42)} ${n(cx + w * 0.24)} ${n(cy - h * 0.3)}`, fill: '#4a3122', name: 'Centaur hair' },
        { d: `M${n(cx + w * 0.12)} ${n(cy - h * 0.12)}L${n(cx - w * 0.06)} ${n(cy - h * 0.24)}M${n(cx + w * 0.2)} ${n(cy - h * 0.12)}L${n(cx + w * 0.38)} ${n(cy - h * 0.22)}`, stroke: '#c98a5a', strokeWidth: Math.max(5, w * 0.04), name: 'Centaur arm' },
        { d: `M${n(cx - w * 0.04)} ${n(cy - h * 0.38)}C${n(cx + w * 0.16)} ${n(cy - h * 0.26)} ${n(cx + w * 0.16)} ${n(cy - h * 0.02)} ${n(cx - w * 0.04)} ${n(cy + h * 0.08)}`, stroke: '#8a5a3b', strokeWidth: Math.max(3, w * 0.024), name: 'Bow' },
        { d: `M${n(cx - w * 0.04)} ${n(cy - h * 0.38)}L${n(cx - w * 0.04)} ${n(cy + h * 0.08)}`, stroke: '#e8e2d2', strokeWidth: Math.max(1.6, w * 0.012), name: 'Bowstring' },
      ];
    case 'tattoo design':
      return [
        { d: curvePath([
          { x: cx, y: cy - h * 0.3 },
          { x: cx + w * 0.18, y: cy - h * 0.12 },
          { x: cx + w * 0.1, y: cy + h * 0.14 },
          { x: cx, y: cy + h * 0.24 },
          { x: cx - w * 0.1, y: cy + h * 0.14 },
          { x: cx - w * 0.18, y: cy - h * 0.12 },
        ]), fill: '#c0392b', name: 'Tattoo heart' },
        { d: `M${n(cx - w * 0.1)} ${n(cy - h * 0.14)}C${n(cx - w * 0.04)} ${n(cy - h * 0.2)} ${n(cx + w * 0.02)} ${n(cy - h * 0.16)} ${n(cx + w * 0.04)} ${n(cy - h * 0.06)}`, stroke: '#e8707a', strokeWidth: Math.max(2.5, w * 0.02), opacity: 0.7, name: 'Heart shine' },
        { d: poly([{ x: cx + w * 0.26, y: cy - h * 0.42 }, { x: cx + w * 0.32, y: cy - h * 0.36 }, { x: cx - w * 0.22, y: cy + h * 0.4 }, { x: cx - w * 0.28, y: cy + h * 0.34 }]), fill: '#c8cfd8', name: 'Dagger blade' },
        { d: `M${n(cx - w * 0.16)} ${n(cy + h * 0.2)}L${n(cx - w * 0.3)} ${n(cy + h * 0.1)}M${n(cx - w * 0.2)} ${n(cy + h * 0.3)}L${n(cx - w * 0.34)} ${n(cy + h * 0.22)}`, stroke: '#8a98a8', strokeWidth: Math.max(4, w * 0.032), name: 'Dagger guard' },
        { d: rounded(cx - w * 0.4, cy + h * 0.3, w * 0.14, h * 0.06, w * 0.02), fill: '#2c2119', name: 'Dagger pommel' },
        { d: poly([{ x: cx - w * 0.36, y: cy - h * 0.06 }, { x: cx + w * 0.36, y: cy - h * 0.14 }, { x: cx + w * 0.36, y: cy + h * 0.02 }, { x: cx - w * 0.36, y: cy + h * 0.1 }]), fill: '#e8dcc8', name: 'Banner' },
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.02)}H${n(cx + w * 0.3)}`, stroke: '#2c2119', strokeWidth: Math.max(3, w * 0.022), name: 'Banner rule' },
        ...[[-0.44, -0.3], [0.44, -0.26], [-0.42, 0.28]].map(([ox, oy]) => ({
          d: `M${n(cx + w * ox)} ${n(cy + h * oy)}C${n(cx + w * (ox + (ox < 0 ? 0.12 : -0.12)))} ${n(cy + h * (oy - 0.06))} ${n(cx + w * (ox + (ox < 0 ? 0.2 : -0.2)))} ${n(cy + h * (oy + 0.04))} ${n(cx + w * (ox + (ox < 0 ? 0.1 : -0.1)))} ${n(cy + h * (oy + 0.1))}`,
          stroke: '#2f6b52',
          strokeWidth: Math.max(3, w * 0.024),
          name: 'Tattoo flourish',
        })),
        ...[0, 1, 2, 3, 4, 5].map((index) => {
          const angle = (index / 6) * TAU;
          return {
            d: circle(cx + Math.cos(angle) * w * 0.46, cy + Math.sin(angle) * h * 0.46, w * 0.014),
            fill: '#1b1d1b',
            name: 'Dot work',
          };
        }),
      ];
    case 'henna':
      return [
        { d: curvePath([
          { x: cx - w * 0.18, y: cy + h * 0.46 },
          { x: cx - w * 0.22, y: cy + h * 0.1 },
          { x: cx - w * 0.16, y: cy - h * 0.16 },
          { x: cx + w * 0.16, y: cy - h * 0.2 },
          { x: cx + w * 0.22, y: cy + h * 0.08 },
          { x: cx + w * 0.18, y: cy + h * 0.46 },
        ]), fill: '#e8c8a8', name: 'Hand' },
        ...[[-0.14, -0.34], [-0.05, -0.38], [0.04, -0.38], [0.13, -0.34]].map(([ox, oy]) => ({
          d: rounded(cx + w * ox, cy + h * oy, w * 0.07, h * 0.24, w * 0.035),
          fill: '#e8c8a8',
          name: 'Finger',
        })),
        { d: curvePath([
          { x: cx - w * 0.22, y: cy + h * 0.06 },
          { x: cx - w * 0.36, y: cy - h * 0.02 },
          { x: cx - w * 0.34, y: cy + h * 0.14 },
          { x: cx - w * 0.2, y: cy + h * 0.16 },
        ]), fill: '#e8c8a8', name: 'Thumb' },
        { d: ring(cx, cy + h * 0.06, w * 0.16, w * 0.13), fill: '#a7653d', name: 'Henna mandala' },
        ...Array.from({ length: 12 }, (_, index) => {
          const angle = (index / 12) * TAU;
          return {
            d: ellipse(cx + Math.cos(angle) * w * 0.22, cy + h * 0.06 + Math.sin(angle) * h * 0.22, w * 0.04, h * 0.025, angle),
            fill: '#8a5a3b',
            name: 'Henna petal',
          };
        }),
        ...Array.from({ length: 20 }, (_, index) => {
          const angle = (index / 20) * TAU;
          return {
            d: circle(cx + Math.cos(angle) * w * 0.3, cy + h * 0.06 + Math.sin(angle) * h * 0.3, Math.max(3.2, w * 0.012)),
            fill: '#6b4a31',
            name: 'Henna dot',
          };
        }),
        { d: `M${n(cx - w * 0.1)} ${n(cy + h * 0.32)}C${n(cx)} ${n(cy + h * 0.24)} ${n(cx + w * 0.1)} ${n(cy + h * 0.36)} ${n(cx + w * 0.04)} ${n(cy + h * 0.42)}C${n(cx - w * 0.02)} ${n(cy + h * 0.38)} ${n(cx + w * 0.02)} ${n(cy + h * 0.3)} ${n(cx - w * 0.06)} ${n(cy + h * 0.3)}`, fill: '#8a5a3b', name: 'Henna paisley' },
      ];
    case 'knotwork':
      return [
        ...[0, 1, 2, 3].map((index) => {
          const angle = (index / 4) * TAU + 0.785;
          const bx = cx + Math.cos(angle) * w * 0.18;
          const by = cy + Math.sin(angle) * h * 0.18;
          return {
            d: `M${n(bx - w * 0.2)} ${n(by)}C${n(bx - w * 0.2)} ${n(by - h * 0.2)} ${n(bx + w * 0.2)} ${n(by - h * 0.2)} ${n(bx + w * 0.2)} ${n(by)}C${n(bx + w * 0.2)} ${n(by + h * 0.2)} ${n(bx - w * 0.2)} ${n(by + h * 0.2)} ${n(bx - w * 0.2)} ${n(by)}Z`,
            stroke: index % 2 ? '#c0392b' : '#2f6b52',
            strokeWidth: Math.max(6, w * 0.05),
            name: 'Knot loop',
          };
        }),
        { d: `M${n(cx - w * 0.44)} ${n(cy)}C${n(cx - w * 0.2)} ${n(cy - h * 0.3)} ${n(cx + w * 0.2)} ${n(cy + h * 0.3)} ${n(cx + w * 0.44)} ${n(cy)}`, stroke: '#d9ad3f', strokeWidth: Math.max(6, w * 0.045), name: 'Knot band' },
        { d: `M${n(cx - w * 0.44)} ${n(cy)}C${n(cx - w * 0.2)} ${n(cy + h * 0.3)} ${n(cx + w * 0.2)} ${n(cy - h * 0.3)} ${n(cx + w * 0.44)} ${n(cy)}`, stroke: '#e8dcc8', strokeWidth: Math.max(6, w * 0.045), name: 'Knot band' },
        ...[[-0.3, 0.06], [0, -0.06], [0.3, 0.06]].map(([ox, oy]) => ({
          d: circle(cx + w * ox, cy + h * oy, w * 0.045),
          fill: '#1b1d1b',
          opacity: 0.85,
          name: 'Knot crossing',
        })),
        { d: ring(cx, cy, w * 0.46, w * 0.44), stroke: '#8a5a3b', strokeWidth: Math.max(3.5, w * 0.026), name: 'Knot frame' },
      ];
    case 'origami':
      return [
        { d: poly([{ x: cx - w * 0.36, y: cy + h * 0.1 }, { x: cx, y: cy - h * 0.3 }, { x: cx + w * 0.1, y: cy + h * 0.12 }]), fill: '#f2dfe4', name: 'Origami fold' },
        { d: poly([{ x: cx + w * 0.36, y: cy + h * 0.1 }, { x: cx, y: cy - h * 0.3 }, { x: cx - w * 0.1, y: cy + h * 0.12 }]), fill: '#e2c8d8', name: 'Origami fold' },
        { d: poly([{ x: cx - w * 0.1, y: cy + h * 0.12 }, { x: cx + w * 0.1, y: cy + h * 0.12 }, { x: cx, y: cy + h * 0.42 }]), fill: '#cfe0d8', name: 'Origami base' },
        { d: poly([{ x: cx, y: cy - h * 0.3 }, { x: cx + w * 0.26, y: cy - h * 0.44 }, { x: cx + w * 0.34, y: cy - h * 0.28 }]), fill: '#f6f2e8', name: 'Origami wing' },
        { d: poly([{ x: cx, y: cy - h * 0.3 }, { x: cx - w * 0.26, y: cy - h * 0.44 }, { x: cx - w * 0.34, y: cy - h * 0.28 }]), fill: '#e8dcc8', name: 'Origami wing' },
        { d: `M${n(cx)} ${n(cy - h * 0.3)}L${n(cx - w * 0.02)} ${n(cy + h * 0.12)}M${n(cx)} ${n(cy - h * 0.3)}L${n(cx + w * 0.02)} ${n(cy + h * 0.12)}M${n(cx - w * 0.1)} ${n(cy + h * 0.12)}H${n(cx + w * 0.1)}`, stroke: '#a8b0b8', strokeWidth: Math.max(1.6, w * 0.012), name: 'Crease' },
        ...[[-0.24, 0.3], [0.24, 0.32]].map(([ox, oy]) => ({
          d: poly([{ x: cx + w * ox, y: cy + h * oy }, { x: cx + w * (ox + 0.1), y: cy + h * (oy - 0.1) }, { x: cx + w * (ox + 0.1), y: cy + h * (oy + 0.06) }]),
          fill: '#d9ad3f',
          opacity: 0.85,
          name: 'Origami accent',
        })),
        { d: `M${n(cx - w * 0.4)} ${n(cy + h * 0.46)}H${n(cx + w * 0.4)}`, stroke: '#c9b896', strokeWidth: Math.max(2.5, w * 0.018), name: 'Origami surface' },
      ];
    case 'paper crane':
      return [
        { d: poly([{ x: cx - w * 0.28, y: cy + h * 0.02 }, { x: cx + w * 0.04, y: cy - h * 0.16 }, { x: cx + w * 0.28, y: cy + h * 0.08 }, { x: cx - w * 0.04, y: cy + h * 0.24 }]), fill: '#f2dfe4', name: 'Crane body' },
        { d: poly([{ x: cx - w * 0.28, y: cy + h * 0.02 }, { x: cx + w * 0.04, y: cy - h * 0.16 }, { x: cx - w * 0.02, y: cy - h * 0.5 }]), fill: '#e2c8d2', name: 'Crane wing' },
        { d: poly([{ x: cx + w * 0.04, y: cy - h * 0.16 }, { x: cx + w * 0.28, y: cy + h * 0.08 }, { x: cx + w * 0.4, y: cy - h * 0.42 }]), fill: '#f6f2e8', name: 'Crane wing' },
        { d: poly([{ x: cx + w * 0.28, y: cy + h * 0.08 }, { x: cx + w * 0.46, y: cy + h * 0.3 }, { x: cx + w * 0.36, y: cy + h * 0.34 }]), fill: '#e8dcc8', name: 'Crane tail' },
        { d: poly([{ x: cx - w * 0.28, y: cy + h * 0.02 }, { x: cx - w * 0.46, y: cy - h * 0.28 }, { x: cx - w * 0.4, y: cy - h * 0.32 }, { x: cx - w * 0.2, y: cy + h * 0.06 }]), fill: '#d9c8d8', name: 'Crane neck' },
        { d: poly([{ x: cx - w * 0.46, y: cy - h * 0.28 }, { x: cx - w * 0.56, y: cy - h * 0.3 }, { x: cx - w * 0.46, y: cy - h * 0.22 }]), fill: '#c0392b', name: 'Crane head' },
        { d: `M${n(cx - w * 0.28)} ${n(cy + h * 0.02)}L${n(cx + w * 0.28)} ${n(cy + h * 0.08)}`, stroke: '#a8b0b8', strokeWidth: Math.max(1.8, w * 0.013), name: 'Crane crease' },
        { d: `M${n(cx - w * 0.1)} ${n(cy + h * 0.3)}L${n(cx - w * 0.06)} ${n(cy + h * 0.44)}M${n(cx + w * 0.06)} ${n(cy + h * 0.32)}L${n(cx + w * 0.1)} ${n(cy + h * 0.44)}`, stroke: '#8a98a8', strokeWidth: Math.max(2, w * 0.014), name: 'Crane stand' },
      ];
    case 'pine tree':
      return [
        ...[0, 1, 2].map((tier) => {
          const spread = w * (0.34 - tier * 0.08);
          const base = cy + h * (0.16 - tier * 0.17);
          return {
            d: poly([
              { x: cx - spread, y: base },
              { x: cx - spread * 0.5, y: base - h * 0.07 },
              { x: cx - spread * 0.24, y: base - h * 0.02 },
              { x: cx, y: base - h * 0.3 },
              { x: cx + spread * 0.24, y: base - h * 0.02 },
              { x: cx + spread * 0.5, y: base - h * 0.07 },
              { x: cx + spread, y: base },
            ]),
            fill: tier === 1 ? '#2f6b52' : '#3a7457',
            name: 'Pine tier',
          };
        }),
        { d: `M${n(cx - w * 0.13)} ${n(cy - h * 0.19)}L${n(cx)} ${n(cy - h * 0.32)}L${n(cx + w * 0.13)} ${n(cy - h * 0.19)}`, stroke: '#cfe0d8', strokeWidth: Math.max(2.5, w * 0.018), opacity: 0.6, name: 'Pine snow line' },
        { d: rounded(cx - w * 0.05, cy + h * 0.16, w * 0.1, h * 0.2, w * 0.02), fill: '#6b4a31', name: 'Pine trunk' },
        { d: `M${n(cx - w * 0.02)} ${n(cy + h * 0.18)}V${n(cy + h * 0.34)}M${n(cx + w * 0.02)} ${n(cy + h * 0.2)}V${n(cy + h * 0.34)}`, stroke: '#4a3122', strokeWidth: Math.max(1.6, w * 0.012), opacity: 0.6, name: 'Pine bark' },
        { d: `M${n(cx - w * 0.16)} ${n(cy + h * 0.36)}L${n(cx - w * 0.06)} ${n(cy + h * 0.3)}M${n(cx + w * 0.16)} ${n(cy + h * 0.36)}L${n(cx + w * 0.06)} ${n(cy + h * 0.3)}`, stroke: '#5f6b4d', strokeWidth: Math.max(3, w * 0.024), name: 'Pine root flare' },
        { d: ellipse(cx, cy + h * 0.42, w * 0.3, h * 0.05), fill: '#2c2119', opacity: 0.14, name: 'Pine shadow' },
      ];
    case 'holly':
      return [
        { d: `M${n(cx - w * 0.02)} ${n(cy + h * 0.42)}C${n(cx - w * 0.04)} ${n(cy + h * 0.14)} ${n(cx + w * 0.04)} ${n(cy - h * 0.12)} ${n(cx - w * 0.02)} ${n(cy - h * 0.4)}`, stroke: '#5f6b4d', strokeWidth: Math.max(3.5, w * 0.028), name: 'Holly stem' },
        ...[[-0.22, -0.18, -0.5], [0.24, 0.02, 0.5], [-0.2, 0.22, -0.3]].map(([ox, oy, rot], index) => ({
          d: poly(Array.from({ length: 13 }, (_, point) => {
            const along = (point / 12 - 0.5) * w * 0.42;
            const bulge = Math.sin((point / 12) * Math.PI) * w * 0.15 * (point % 2 ? 1.25 : 0.6);
            const cos = Math.cos(rot);
            const sin = Math.sin(rot);
            return { x: cx + w * ox + along * cos - bulge * sin, y: cy + h * oy + along * sin + bulge * cos };
          }).concat(Array.from({ length: 13 }, (_, point) => {
            const along = (0.5 - point / 12) * w * 0.42;
            const bulge = Math.sin((point / 12) * Math.PI) * w * 0.15 * (point % 2 ? 1.25 : 0.6);
            const cos = Math.cos(rot);
            const sin = Math.sin(rot);
            return { x: cx + w * ox + along * cos + bulge * sin, y: cy + h * oy + along * sin - bulge * cos };
          }))),
          fill: index === 1 ? '#2f6b52' : '#3a7457',
          name: 'Holly leaf',
        })),
        ...[[-0.22, -0.18, -0.5], [0.24, 0.02, 0.5]].map(([ox, oy, rot]) => ({
          d: `M${n(cx + w * ox)} ${n(cy + h * oy)}L${n(cx + w * ox - Math.cos(rot) * w * 0.2)} ${n(cy + h * oy - Math.sin(rot) * h * 0.2)}`,
          stroke: '#cfe0d8',
          strokeWidth: Math.max(1.8, w * 0.013),
          opacity: 0.7,
          name: 'Holly midrib',
        })),
        ...[[-0.02, -0.06], [0.06, 0.02], [-0.06, 0.04]].map(([ox, oy]) => ({
          d: circle(cx + w * ox, cy + h * oy, w * 0.045),
          fill: '#c0392b',
          name: 'Holly berry',
        })),
        { d: circle(cx - w * 0.05, cy - h * 0.08, w * 0.014), fill: '#f0a3aa', opacity: 0.8, name: 'Holly berry highlight' },
      ];
    case 'ornament':
      return [
        { d: `M${n(cx)} ${n(cy - h * 0.46)}C${n(cx + w * 0.1)} ${n(cy - h * 0.4)} ${n(cx + w * 0.06)} ${n(cy - h * 0.32)} ${n(cx)} ${n(cy - h * 0.3)}`, stroke: '#8a98a8', strokeWidth: Math.max(3, w * 0.024), name: 'Ornament loop' },
        { d: rounded(cx - w * 0.07, cy - h * 0.34, w * 0.14, h * 0.07, w * 0.02), fill: '#d9ad3f', name: 'Ornament cap' },
        { d: circle(cx, cy + h * 0.06, w * 0.3), fill: '#c0392b', name: 'Ornament bauble' },
        { d: `M${n(cx - w * 0.26)} ${n(cy - h * 0.06)}C${n(cx - w * 0.1)} ${n(cy + h * 0.04)} ${n(cx + w * 0.1)} ${n(cy - h * 0.12)} ${n(cx + w * 0.26)} ${n(cy + h * 0.02)}`, stroke: '#d9ad3f', strokeWidth: Math.max(4, w * 0.032), name: 'Ornament ribbon' },
        { d: `M${n(cx - w * 0.18)} ${n(cy - h * 0.1)}C${n(cx - w * 0.26)} ${n(cy + h * 0.02)} ${n(cx - w * 0.2)} ${n(cy + h * 0.18)} ${n(cx - w * 0.08)} ${n(cy + h * 0.26)}`, stroke: '#e8707a', strokeWidth: Math.max(3.5, w * 0.028), opacity: 0.65, name: 'Ornament highlight' },
        ...[0, 1, 2, 3, 4].map((index) => ({
          d: circle(cx - w * 0.12 + index * w * 0.06, cy + h * (0.14 + (index % 2) * 0.06), w * 0.016),
          fill: '#f6f2e8',
          opacity: 0.8,
          name: 'Ornament sequin',
        })),
        { d: `M${n(cx + w * 0.3)} ${n(cy - h * 0.3)}C${n(cx + w * 0.42)} ${n(cy - h * 0.24)} ${n(cx + w * 0.38)} ${n(cy - h * 0.08)} ${n(cx + w * 0.48)} ${n(cy - h * 0.02)}`, stroke: '#5f8f3f', strokeWidth: Math.max(3, w * 0.024), name: 'Pine sprig' },
        { d: ellipse(cx, cy + h * 0.4, w * 0.26, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Ornament shadow' },
      ];
    case 'bamboo':
      return [
        ...[[-0.22, -0.06, 0.9], [0.02, 0.0, 1], [0.24, -0.04, 0.82]].flatMap(([ox, lean, scale], stalk) => {
          const top = cy - h * (0.44 * scale);
          const bottom = cy + h * 0.42;
          const segments = 4;
          return [
            ...Array.from({ length: segments }, (_, index) => {
              const y0 = top + ((bottom - top) * index) / segments + h * 0.008;
              const y1 = top + ((bottom - top) * (index + 1)) / segments - h * 0.008;
              const x = cx + w * ox + lean * (y0 - cy) * 0.06;
              return {
                d: rounded(x - w * 0.045, y0, w * 0.09, y1 - y0, w * 0.02),
                fill: index % 2 ? '#6b9b5a' : '#7fa86b',
                name: 'Bamboo culm',
              };
            }),
            { d: `M${n(cx + w * ox - w * 0.05)} ${n((top + bottom) / 2)}H${n(cx + w * ox + w * 0.05)}`, stroke: '#4f7a5a', strokeWidth: Math.max(2.5, w * 0.018), name: 'Bamboo node' },
            { d: leaf(cx + w * ox + w * 0.16, top + h * 0.1, w * 0.22, w * 0.06, 0.5), fill: stalk % 2 ? '#4f7a5a' : '#6b9b5a', name: 'Bamboo leaf' },
            { d: leaf(cx + w * ox - w * 0.16, top + h * 0.2, w * 0.22, w * 0.06, Math.PI - 0.5), fill: '#5f8f3f', name: 'Bamboo leaf' },
          ];
        }),
        { d: ellipse(cx, cy + h * 0.46, w * 0.34, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Bamboo shadow' },
      ];
    case 'fireworks':
      return [
        ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((index) => {
          const angle = (index / 12) * TAU;
          return {
            d: `M${n(cx + Math.cos(angle) * w * 0.08)} ${n(cy - h * 0.1 + Math.sin(angle) * h * 0.08)}Q${n(cx + Math.cos(angle + 0.2) * w * 0.24)} ${n(cy - h * 0.1 + Math.sin(angle + 0.2) * h * 0.24)} ${n(cx + Math.cos(angle) * w * 0.36)} ${n(cy - h * 0.1 + Math.sin(angle) * h * 0.36)}`,
            stroke: index % 3 === 0 ? '#e67e22' : index % 3 === 1 ? '#d9ad3f' : '#c0392b',
            strokeWidth: Math.max(3, w * 0.024),
            name: 'Firework burst stroke',
          };
        }),
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((index) => {
          const angle = (index / 8) * TAU + 0.4;
          return {
            d: circle(cx + Math.cos(angle) * w * 0.4, cy - h * 0.1 + Math.sin(angle) * h * 0.4, w * 0.022),
            fill: '#f6f2e8',
            name: 'Firework spark',
          };
        }),
        { d: circle(cx, cy - h * 0.1, w * 0.06), fill: '#f6d98a', name: 'Firework core' },
        ...[[-0.34, 0.3], [0.3, 0.36]].map(([ox, oy]) => ({
          d: `M${n(cx + w * ox)} ${n(cy + h * oy)}L${n(cx + w * (ox + 0.04))} ${n(cy + h * (oy - 0.1))}L${n(cx + w * (ox + 0.08))} ${n(cy + h * oy)}`,
          stroke: '#8a98a8',
          strokeWidth: Math.max(2.5, w * 0.018),
          opacity: 0.7,
          name: 'Firework trail',
        })),
        ...[[-0.42, -0.36], [0.44, -0.3], [-0.28, -0.44]].map(([ox, oy]) => ({
          d: star(cx + w * ox, cy + h * oy, w * 0.03, w * 0.01, 4),
          fill: '#d9ad3f',
          name: 'Firework glitter',
        })),
      ];
    case 'lotus':
      return [
        ...[-1.1, -0.55, 0, 0.55, 1.1].map((angle) => ({
          d: curvePath([
            { x: cx, y: cy + h * 0.16 },
            { x: cx + Math.sin(angle) * w * 0.3 - w * 0.06, y: cy + h * 0.16 + Math.cos(angle) * -h * 0.24 },
            { x: cx + Math.sin(angle) * w * 0.34, y: cy + h * 0.16 - Math.cos(angle) * h * 0.42 },
            { x: cx + Math.sin(angle) * w * 0.3 + w * 0.06, y: cy + h * 0.16 - Math.cos(angle) * h * 0.24 },
          ]),
          fill: '#f2dfe4',
          name: 'Lotus petal',
        })),
        ...[-1.5, -0.75, 0.75, 1.5].map((angle) => ({
          d: curvePath([
            { x: cx, y: cy + h * 0.18 },
            { x: cx + Math.sin(angle) * w * 0.34, y: cy + h * 0.06 },
            { x: cx + Math.sin(angle) * w * 0.44, y: cy + h * 0.14 },
            { x: cx + Math.sin(angle) * w * 0.3, y: cy + h * 0.24 },
          ]),
          fill: '#e2c8d8',
          name: 'Lotus outer petal',
        })),
        { d: ellipse(cx, cy + h * 0.22, w * 0.12, h * 0.06), fill: '#d9ad3f', name: 'Lotus seed pod' },
        ...[-0.05, 0, 0.05].map((ox) => ({
          d: circle(cx + w * ox, cy + h * 0.2, w * 0.014),
          fill: '#8a5a3b',
          name: 'Lotus seed',
        })),
        { d: `M${n(cx)} ${n(cy + h * 0.28)}C${n(cx + w * 0.04)} ${n(cy + h * 0.42)} ${n(cx - w * 0.04)} ${n(cy + h * 0.5)} ${n(cx)} ${n(cy + h * 0.62)}`, stroke: '#5f8f3f', strokeWidth: Math.max(3.5, w * 0.028), name: 'Lotus stem' },
        { d: ellipse(cx + w * 0.3, cy + h * 0.44, w * 0.2, h * 0.05), fill: '#4f7a5a', opacity: 0.8, name: 'Lotus pad' },
      ];
    case 'truck':
      return [
        { d: rounded(cx - w * 0.46, cy - h * 0.26, w * 0.5, h * 0.4, w * 0.02), fill: '#e8e2d2', name: 'Truck cargo box' },
        { d: `M${n(cx - w * 0.44)} ${n(cy - h * 0.06)}H${n(cx + w * 0.02)}M${n(cx - w * 0.44)} ${n(cy + h * 0.08)}H${n(cx + w * 0.02)}`, stroke: '#c9b896', strokeWidth: Math.max(2, w * 0.014), name: 'Truck panel line' },
        { d: curvePath([
          { x: cx + w * 0.04, y: cy + h * 0.14 },
          { x: cx + w * 0.04, y: cy - h * 0.18 },
          { x: cx + w * 0.2, y: cy - h * 0.18 },
          { x: cx + w * 0.3, y: cy - h * 0.02 },
          { x: cx + w * 0.44, y: cy + h * 0.02 },
          { x: cx + w * 0.44, y: cy + h * 0.14 },
        ]), fill: '#c0392b', name: 'Truck cab' },
        { d: poly([{ x: cx + w * 0.1, y: cy - h * 0.14 }, { x: cx + w * 0.22, y: cy - h * 0.14 }, { x: cx + w * 0.28, y: cy - h * 0.02 }, { x: cx + w * 0.1, y: cy - h * 0.02 }]), fill: '#a8d0e0', name: 'Truck windscreen' },
        { d: rounded(cx - w * 0.02, cy - h * 0.14, w * 0.06, h * 0.1, w * 0.01), fill: '#8a5a3b', opacity: 0.7, name: 'Truck door' },
        { d: rounded(cx - w * 0.48, cy + h * 0.14, w * 0.94, h * 0.06, w * 0.01), fill: '#2c2119', name: 'Truck chassis' },
        ...[[-0.34, 0.08], [-0.14, 0.08], [0.3, 0.08]].map(([ox]) => ({
          d: `${circle(cx + w * ox, cy + h * 0.24, w * 0.09)} ${circle(cx + w * ox, cy + h * 0.24, w * 0.035)}`,
          fill: '#1b1d1b',
          name: 'Truck wheel',
        })),
        { d: rounded(cx - w * 0.06, cy - h * 0.34, w * 0.03, h * 0.1, w * 0.008), fill: '#8a98a8', name: 'Truck exhaust' },
        { d: circle(cx + w * 0.42, cy + h * 0.06, w * 0.025), fill: '#f6d98a', name: 'Truck headlamp' },
      ];
    case 'mandala':
      return [
        { d: ring(cx, cy, w * 0.46, w * 0.42), fill: '#f6f2e8', opacity: 0.5, name: 'Mandala ground' },
        ...Array.from({ length: 16 }, (_, index) => {
          const angle = (index / 16) * TAU;
          return {
            d: ellipse(cx + Math.cos(angle) * w * 0.32, cy + Math.sin(angle) * h * 0.32, w * 0.08, h * 0.045, angle),
            fill: index % 2 ? '#c0392b' : '#d9ad3f',
            name: 'Mandala outer petal',
          };
        }),
        { d: ring(cx, cy, w * 0.28, w * 0.25), stroke: '#1b1d1b', strokeWidth: Math.max(2, w * 0.014), opacity: 0.5, name: 'Mandala ring' },
        ...Array.from({ length: 12 }, (_, index) => {
          const angle = (index / 12) * TAU + 0.26;
          return {
            d: curvePath([
              { x: cx + Math.cos(angle) * w * 0.06, y: cy + Math.sin(angle) * h * 0.06 },
              { x: cx + Math.cos(angle - 0.3) * w * 0.19, y: cy + Math.sin(angle - 0.3) * h * 0.19 },
              { x: cx + Math.cos(angle) * w * 0.24, y: cy + Math.sin(angle) * h * 0.24 },
              { x: cx + Math.cos(angle + 0.3) * w * 0.19, y: cy + Math.sin(angle + 0.3) * h * 0.19 },
            ], true),
            fill: '#2f6b52',
            opacity: 0.9,
            name: 'Mandala petal',
          };
        }),
        ...Array.from({ length: 24 }, (_, index) => {
          const angle = (index / 24) * TAU;
          return {
            d: circle(cx + Math.cos(angle) * w * 0.38, cy + Math.sin(angle) * h * 0.38, w * 0.016),
            fill: '#1b1d1b',
            opacity: 0.7,
            name: 'Mandala dot',
          };
        }),
        { d: ring(cx, cy, w * 0.12, w * 0.09), fill: '#e67e22', name: 'Mandala inner ring' },
        { d: star(cx, cy, w * 0.09, w * 0.04, 8), fill: '#d9ad3f', name: 'Mandala star' },
        { d: circle(cx, cy, w * 0.035), fill: '#1b1d1b', name: 'Mandala centre' },
      ];
    case 'geometric':
      return [
        ...Array.from({ length: 5 }, (_, row) =>
          Array.from({ length: 5 }, (_, col) => {
            const gx = cx + (col - 2) * w * 0.19;
            const gy = cy + (row - 2) * h * 0.19;
            const up = (row + col) % 2 === 0;
            return {
              d: poly(up
                ? [{ x: gx - w * 0.09, y: gy + h * 0.08 }, { x: gx + w * 0.09, y: gy + h * 0.08 }, { x: gx, y: gy - h * 0.08 }]
                : [{ x: gx - w * 0.09, y: gy - h * 0.08 }, { x: gx + w * 0.09, y: gy - h * 0.08 }, { x: gx, y: gy + h * 0.08 }]),
              fill: (row * 5 + col) % 3 === 0 ? '#2f6b52' : (row + col) % 2 === 0 ? '#d9ad3f' : '#c0392b',
              opacity: 0.92,
              name: 'Geometric tile',
            };
          }),
        ).flat(),
        ...Array.from({ length: 4 }, (_, index) => {
          const offset = w * (0.09 + index * 0.09);
          return {
            d: poly([
              { x: cx - offset, y: cy - offset },
              { x: cx + offset, y: cy - offset },
              { x: cx + offset, y: cy + offset },
              { x: cx - offset, y: cy + offset },
            ]),
            stroke: '#1b1d1b',
            strokeWidth: Math.max(2, w * 0.012),
            opacity: 0.45,
            name: 'Geometric frame',
          };
        }),
        { d: poly([{ x: cx, y: cy - h * 0.44 }, { x: cx + w * 0.44, y: cy }, { x: cx, y: cy + h * 0.44 }, { x: cx - w * 0.44, y: cy }]), stroke: '#e67e22', strokeWidth: Math.max(3, w * 0.02), name: 'Geometric diamond' },
      ];
    case 'hexagon':
      return [
        { d: star(cx, cy, w * 0.44, w * 0.44, 6), fill: '#2f6b52', name: 'Hexagon outer' },
        { d: star(cx, cy, w * 0.36, w * 0.36, 6), fill: '#f6f2e8', name: 'Hexagon field' },
        ...[0, 1, 2, 3, 4, 5].map((index) => {
          const angle = (index / 6) * TAU;
          return {
            d: poly([
              { x: cx + Math.cos(angle) * w * 0.14, y: cy + Math.sin(angle) * h * 0.14 },
              { x: cx + Math.cos(angle + 1.047) * w * 0.14, y: cy + Math.sin(angle + 1.047) * h * 0.14 },
              { x: cx + Math.cos(angle + 1.047) * w * 0.26, y: cy + Math.sin(angle + 1.047) * h * 0.26 },
              { x: cx + Math.cos(angle) * w * 0.26, y: cy + Math.sin(angle) * h * 0.26 },
            ]),
            fill: index % 2 ? '#d9ad3f' : '#e67e22',
            opacity: 0.9,
            name: 'Hexagon facet',
          };
        }),
        { d: star(cx, cy, w * 0.13, w * 0.13, 6), fill: '#1b1d1b', opacity: 0.85, name: 'Hexagon core' },
        { d: star(cx, cy, w * 0.06, w * 0.06, 6), fill: '#f6f2e8', name: 'Hexagon centre' },
        ...[0, 1, 2, 3, 4, 5].map((index) => {
          const angle = (index / 6) * TAU + 0.523;
          return {
            d: `M${n(cx + Math.cos(angle) * w * 0.36)} ${n(cy + Math.sin(angle) * h * 0.36)}L${n(cx + Math.cos(angle) * w * 0.44)} ${n(cy + Math.sin(angle) * h * 0.44)}`,
            stroke: '#1b1d1b',
            strokeWidth: Math.max(2.5, w * 0.018),
            name: 'Hexagon spoke',
          };
        }),
      ];
    case 'diamond':
      return [
        { d: poly([{ x: cx - w * 0.3, y: cy - h * 0.14 }, { x: cx + w * 0.3, y: cy - h * 0.14 }, { x: cx + w * 0.34, y: cy - h * 0.02 }, { x: cx, y: cy + h * 0.44 }, { x: cx - w * 0.34, y: cy - h * 0.02 }]), fill: '#7fb4c8', name: 'Diamond body' },
        { d: poly([{ x: cx - w * 0.16, y: cy - h * 0.14 }, { x: cx + w * 0.16, y: cy - h * 0.14 }, { x: cx + w * 0.18, y: cy - h * 0.04 }, { x: cx, y: cy + h * 0.3 }, { x: cx - w * 0.18, y: cy - h * 0.04 }]), fill: '#cfe8f0', name: 'Diamond table' },
        { d: poly([{ x: cx - w * 0.3, y: cy - h * 0.14 }, { x: cx - w * 0.16, y: cy - h * 0.14 }, { x: cx - w * 0.18, y: cy - h * 0.04 }, { x: cx - w * 0.34, y: cy - h * 0.02 }]), fill: '#a8d0e0', name: 'Diamond left facet' },
        { d: poly([{ x: cx + w * 0.16, y: cy - h * 0.14 }, { x: cx + w * 0.3, y: cy - h * 0.14 }, { x: cx + w * 0.34, y: cy - h * 0.02 }, { x: cx + w * 0.18, y: cy - h * 0.04 }]), fill: '#8ec0d4', name: 'Diamond right facet' },
        { d: poly([{ x: cx - w * 0.18, y: cy - h * 0.04 }, { x: cx, y: cy - h * 0.02 }, { x: cx, y: cy + h * 0.3 }]), fill: '#b8dcea', name: 'Diamond pavilion facet' },
        { d: poly([{ x: cx, y: cy - h * 0.02 }, { x: cx + w * 0.18, y: cy - h * 0.04 }, { x: cx, y: cy + h * 0.3 }]), fill: '#9acadb', name: 'Diamond pavilion facet' },
        { d: `M${n(cx - w * 0.34)} ${n(cy - h * 0.02)}H${n(cx + w * 0.34)}M${n(cx - w * 0.3)} ${n(cy - h * 0.14)}L${n(cx - w * 0.18)} ${n(cy - h * 0.04)}M${n(cx + w * 0.3)} ${n(cy - h * 0.14)}L${n(cx + w * 0.18)} ${n(cy - h * 0.04)}M${n(cx)} ${n(cy - h * 0.02)}V${n(cy + h * 0.3)}`, stroke: '#1b1d1b', strokeWidth: Math.max(1.8, w * 0.012), opacity: 0.4, name: 'Diamond edge' },
        { d: `M${n(cx - w * 0.44)} ${n(cy - h * 0.3)}L${n(cx - w * 0.4)} ${n(cy - h * 0.22)}L${n(cx - w * 0.48)} ${n(cy - h * 0.2)}L${n(cx - w * 0.42)} ${n(cy - h * 0.14)}M${n(cx + w * 0.42)} ${n(cy + h * 0.14)}L${n(cx + w * 0.46)} ${n(cy + h * 0.22)}L${n(cx + w * 0.4)} ${n(cy + h * 0.24)}`, stroke: '#d9ad3f', strokeWidth: Math.max(2.5, w * 0.018), name: 'Diamond sparkle' },
      ];
    case 'fractal': {
      const tri = (ax: number, ay: number, scale: number, depth: number, tone: string): VectorShape[] => {
        if (depth === 0) {
          return [{
            d: poly([{ x: ax, y: ay }, { x: ax + scale, y: ay }, { x: ax + scale * 0.5, y: ay - scale * 0.866 }]),
            fill: tone,
            name: 'Fractal cell',
          }];
        }
        return [
          ...tri(ax, ay, scale, 0, tone),
          ...tri(ax + scale * 0.25, ay - scale * 0.433, scale * 0.5, depth - 1, tone),
          ...tri(ax + scale * 0.5, ay, scale * 0.5, depth - 1, '#2f6b52'),
        ];
      };
      return [
        ...tri(cx - w * 0.4, cy + h * 0.34, w * 0.8, 3, '#d9ad3f'),
        { d: circle(cx, cy + h * 0.06, w * 0.44), stroke: '#1b1d1b', strokeWidth: Math.max(2.5, w * 0.018), opacity: 0.5, name: 'Fractal boundary' },
        ...Array.from({ length: 8 }, (_, index) => {
          const angle = (index / 8) * TAU;
          return {
            d: `M${n(cx + Math.cos(angle) * w * 0.46)} ${n(cy + Math.sin(angle) * h * 0.46)}L${n(cx + Math.cos(angle) * w * 0.52)} ${n(cy + Math.sin(angle) * h * 0.52)}`,
            stroke: '#c0392b',
            strokeWidth: Math.max(2.5, w * 0.018),
            name: 'Fractal ray',
          };
        }),
      ];
    }
    case 'rune':
      return [
        { d: circle(cx, cy, w * 0.44), fill: '#e8e2d2', opacity: 0.6, name: 'Rune stone' },
        { d: circle(cx, cy, w * 0.44), stroke: '#1b1d1b', strokeWidth: Math.max(3.5, w * 0.028), name: 'Rune border' },
        { d: circle(cx, cy, w * 0.36), stroke: '#1b1d1b', strokeWidth: Math.max(1.8, w * 0.013), opacity: 0.5, name: 'Rune inner border' },
        { d: `M${n(cx)} ${n(cy - h * 0.26)}V${n(cy + h * 0.26)}`, stroke: '#2c2119', strokeWidth: Math.max(4, w * 0.032), name: 'Rune stave' },
        { d: `M${n(cx)} ${n(cy - h * 0.18)}L${n(cx + w * 0.18)} ${n(cy - h * 0.04)}M${n(cx)} ${n(cy + h * 0.02)}L${n(cx - w * 0.18)} ${n(cy + h * 0.16)}M${n(cx)} ${n(cy - h * 0.02)}L${n(cx - w * 0.16)} ${n(cy - h * 0.14)}`, stroke: '#2c2119', strokeWidth: Math.max(3.5, w * 0.028), name: 'Rune branch' },
        ...Array.from({ length: 6 }, (_, index) => {
          const angle = (index / 6) * TAU - 1.57;
          return {
            d: poly([
              { x: cx + Math.cos(angle) * w * 0.3, y: cy + Math.sin(angle) * h * 0.3 },
              { x: cx + Math.cos(angle + 0.2) * w * 0.33, y: cy + Math.sin(angle + 0.2) * h * 0.33 },
              { x: cx + Math.cos(angle) * w * 0.35, y: cy + Math.sin(angle) * h * 0.35 },
            ]),
            fill: '#c0392b',
            opacity: 0.8,
            name: 'Rune mark',
          };
        }),
        ...Array.from({ length: 12 }, (_, index) => {
          const angle = (index / 12) * TAU;
          return {
            d: circle(cx + Math.cos(angle) * w * 0.4, cy + Math.sin(angle) * h * 0.4, w * 0.014),
            fill: '#1b1d1b',
            opacity: 0.7,
            name: 'Rune dot',
          };
        }),
      ];
    case 'tapestry':
      return [
        { d: `M${n(cx - w * 0.34)} ${n(cy - h * 0.4)}H${n(cx + w * 0.34)}M${n(cx - w * 0.3)} ${n(cy - h * 0.4)}V${n(cy + h * 0.34)}M${n(cx + w * 0.3)} ${n(cy - h * 0.4)}V${n(cy + h * 0.34)}`, stroke: '#8a5a3b', strokeWidth: Math.max(4, w * 0.03), name: 'Loom frame' },
        { d: rounded(cx - w * 0.3, cy - h * 0.36, w * 0.6, h * 0.66, w * 0.01), fill: '#e8dcc8', name: 'Tapestry ground' },
        ...Array.from({ length: 9 }, (_, index) => ({
          d: `M${n(cx - w * 0.28 + index * w * 0.07)} ${n(cy - h * 0.36)}V${n(cy + h * 0.3)}`,
          stroke: '#c9b896',
          strokeWidth: Math.max(1.4, w * 0.01),
          opacity: 0.5,
          name: 'Warp thread',
        })),
        ...Array.from({ length: 5 }, (_, row) =>
          Array.from({ length: 7 }, (_, col) => ({
            d: poly([
              { x: cx - w * 0.24 + col * w * 0.07, y: cy - h * 0.28 + row * h * 0.12 },
              { x: cx - w * 0.205 + col * w * 0.07, y: cy - h * 0.33 + row * h * 0.12 },
              { x: cx - w * 0.17 + col * w * 0.07, y: cy - h * 0.28 + row * h * 0.12 },
              { x: cx - w * 0.205 + col * w * 0.07, y: cy - h * 0.23 + row * h * 0.12 },
            ]),
            fill: (row + col) % 2 ? '#c0392b' : '#2f6b52',
            opacity: 0.9,
            name: 'Tapestry motif',
          })),
        ).flat(),
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.06)}H${n(cx + w * 0.3)}M${n(cx - w * 0.3)} ${n(cy + h * 0.18)}H${n(cx + w * 0.3)}`, stroke: '#d9ad3f', strokeWidth: Math.max(3, w * 0.022), name: 'Tapestry band' },
        ...Array.from({ length: 11 }, (_, index) => ({
          d: `M${n(cx - w * 0.28 + index * w * 0.056)} ${n(cy + h * 0.3)}v${n(h * 0.09)}`,
          stroke: '#a7653d',
          strokeWidth: Math.max(2, w * 0.014),
          name: 'Tapestry fringe',
        })),
      ];
    case 'embroidery':
      return [
        { d: ring(cx, cy, w * 0.42, w * 0.36), fill: '#f6f2e8', name: 'Embroidery hoop outer' },
        { d: ring(cx, cy, w * 0.36, w * 0.31), fill: '#e8dcc8', name: 'Embroidery fabric' },
        { d: rounded(cx - w * 0.05, cy - h * 0.46, w * 0.1, h * 0.08, w * 0.02), fill: '#a7653d', name: 'Hoop screw' },
        { d: `M${n(cx)} ${n(cy - h * 0.4)}V${n(cy - h * 0.34)}`, stroke: '#8a5a3b', strokeWidth: Math.max(3, w * 0.024), name: 'Hoop hardware' },
        ...Array.from({ length: 5 }, (_, row) =>
          Array.from({ length: 5 }, (_, col) => {
            const sx = cx - w * 0.2 + col * w * 0.1;
            const sy = cy - h * 0.18 + row * h * 0.09;
            return {
              d: `M${n(sx - w * 0.03)} ${n(sy - h * 0.03)}L${n(sx + w * 0.03)} ${n(sy + h * 0.03)}M${n(sx + w * 0.03)} ${n(sy - h * 0.03)}L${n(sx - w * 0.03)} ${n(sy + h * 0.03)}`,
              stroke: (row + col) % 2 ? '#c0392b' : '#2f6b52',
              strokeWidth: Math.max(2.5, w * 0.018),
              name: 'Cross stitch',
            };
          }),
        ).flat(),
        { d: `M${n(cx - w * 0.24)} ${n(cy + h * 0.26)}C${n(cx - w * 0.06)} ${n(cy + h * 0.16)} ${n(cx + w * 0.1)} ${n(cy + h * 0.34)} ${n(cx + w * 0.26)} ${n(cy + h * 0.2)}`, stroke: '#e67e22', strokeWidth: Math.max(2.5, w * 0.018), name: 'Thread' },
        { d: `M${n(cx + w * 0.26)} ${n(cy + h * 0.2)}L${n(cx + w * 0.38)} ${n(cy + h * 0.06)}`, stroke: '#c8cfd8', strokeWidth: Math.max(3, w * 0.022), name: 'Needle' },
        { d: `M${n(cx + w * 0.36)} ${n(cy + h * 0.1)}C${n(cx + w * 0.4)} ${n(cy + h * 0.12)} ${n(cx + w * 0.4)} ${n(cy + h * 0.16)} ${n(cx + w * 0.36)} ${n(cy + h * 0.16)}`, stroke: '#e67e22', strokeWidth: Math.max(1.8, w * 0.013), name: 'Needle eye thread' },
      ];
    case 'zigzag border':
      return [
        { d: poly(Array.from({ length: 13 }, (_, index) => ({ x: cx - w * 0.48 + index * w * 0.08, y: cy - h * (index % 2 ? 0.1 : 0.24) }))), stroke: '#c0392b', strokeWidth: Math.max(4, w * 0.032), name: 'Zigzag row' },
        { d: poly(Array.from({ length: 13 }, (_, index) => ({ x: cx - w * 0.48 + index * w * 0.08, y: cy + h * (index % 2 ? 0.1 : -0.04) }))), stroke: '#2f6b52', strokeWidth: Math.max(4, w * 0.032), name: 'Zigzag row' },
        { d: poly(Array.from({ length: 13 }, (_, index) => ({ x: cx - w * 0.48 + index * w * 0.08, y: cy + h * (index % 2 ? 0.26 : 0.12) }))), stroke: '#d9ad3f', strokeWidth: Math.max(4, w * 0.032), name: 'Zigzag row' },
        ...Array.from({ length: 12 }, (_, index) => ({
          d: poly([
            { x: cx - w * 0.48 + index * w * 0.08, y: cy - h * 0.24 },
            { x: cx - w * 0.44 + index * w * 0.08, y: cy - h * 0.1 },
            { x: cx - w * 0.4 + index * w * 0.08, y: cy - h * 0.24 },
          ]),
          fill: index % 2 ? '#e67e22' : '#1b1d1b',
          opacity: 0.7,
          name: 'Zigzag tooth',
        })),
        { d: `M${n(cx - w * 0.48)} ${n(cy + h * 0.4)}H${n(cx + w * 0.48)}M${n(cx - w * 0.48)} ${n(cy - h * 0.4)}H${n(cx + w * 0.48)}`, stroke: '#1b1d1b', strokeWidth: Math.max(2.5, w * 0.018), opacity: 0.6, name: 'Zigzag rule' },
      ];
    case 'lantern float':
      return [
        { d: ellipse(cx, cy + h * 0.28, w * 0.44, h * 0.06), fill: '#2f6b52', opacity: 0.25, name: 'Water ripple' },
        { d: ellipse(cx, cy + h * 0.28, w * 0.3, h * 0.04), stroke: '#7fb4c8', strokeWidth: Math.max(2, w * 0.014), opacity: 0.6, name: 'Water ripple' },
        ...[0, 1, 2, 3, 4, 5].map((index) => {
          const angle = (index / 6) * TAU;
          return {
            d: ellipse(cx + Math.cos(angle) * w * 0.12, cy + h * 0.06 + Math.sin(angle) * h * 0.05, w * 0.14, h * 0.08, angle),
            fill: '#e8c8d2',
            name: 'Lotus petal',
          };
        }),
        { d: ellipse(cx, cy + h * 0.06, w * 0.16, h * 0.1), fill: '#f6f2e8', name: 'Lantern cup' },
        { d: rounded(cx - w * 0.03, cy - h * 0.12, w * 0.06, h * 0.14, w * 0.02), fill: '#f0dcae', name: 'Candle' },
        { d: curvePath([
          { x: cx, y: cy - h * 0.3 },
          { x: cx + w * 0.05, y: cy - h * 0.18 },
          { x: cx, y: cy - h * 0.12 },
          { x: cx - w * 0.05, y: cy - h * 0.18 },
        ]), fill: '#f39c12', name: 'Flame' },
        { d: circle(cx, cy - h * 0.2, w * 0.14), fill: '#f6d98a', opacity: 0.35, name: 'Lantern glow' },
        { d: ellipse(cx - w * 0.34, cy + h * 0.2, w * 0.12, h * 0.07, -0.2), fill: '#e2c8e8', opacity: 0.85, name: 'Floating lantern' },
        { d: ellipse(cx + w * 0.36, cy + h * 0.14, w * 0.1, h * 0.06, 0.2), fill: '#f2dfe4', opacity: 0.85, name: 'Floating lantern' },
        { d: `M${n(cx - w * 0.34)} ${n(cy + h * 0.12)}V${n(cy + h * 0.02)}M${n(cx + w * 0.36)} ${n(cy + h * 0.08)}V${n(cy - h * 0.02)}`, stroke: '#f39c12', strokeWidth: Math.max(2.5, w * 0.018), name: 'Floating flame' },
      ];
    case 'vine':
      return [
        { d: `M${n(cx - w * 0.34)} ${n(cy + h * 0.4)}C${n(cx - w * 0.2)} ${n(cy + h * 0.14)} ${n(cx - w * 0.36)} ${n(cy - h * 0.08)} ${n(cx - w * 0.16)} ${n(cy - h * 0.24)}C${n(cx + w * 0.02)} ${n(cy - h * 0.38)} ${n(cx - w * 0.06)} ${n(cy - h * 0.1)},${n(cx + w * 0.14)} ${n(cy + h * 0.02)}C${n(cx + w * 0.3)} ${n(cy + h * 0.12)} ${n(cx + w * 0.24)} ${n(cy - h * 0.08)} ${n(cx + w * 0.34)} ${n(cy - h * 0.18)}`, stroke: '#6b4a31', strokeWidth: Math.max(4, w * 0.032), name: 'Vine stem' },
        ...[[-0.3, -0.02], [-0.12, -0.28], [0.06, -0.1], [0.2, 0.12], [0.32, -0.24], [-0.22, 0.28]].map(([ox, oy], index) => ({
          d: leaf(cx + w * ox, cy + h * oy, w * 0.2, w * 0.12, index * 0.9),
          fill: index % 2 ? '#4f7a5a' : '#6b9b5a',
          name: 'Vine leaf',
        })),
        { d: `M${n(cx + w * 0.14)} ${n(cy + h * 0.02)}C${n(cx + w * 0.2)} ${n(cy + h * 0.1)} ${n(cx + w * 0.14)} ${n(cy + h * 0.18)} ${n(cx + w * 0.06)} ${n(cy + h * 0.16)}`, stroke: '#8a9b5a', strokeWidth: Math.max(2.5, w * 0.02), name: 'Vine tendril' },
        ...[[0, 0], [-0.06, 0.06], [0.06, 0.06], [0, 0.13], [-0.03, 0.2]].map(([ox, oy]) => ({
          d: circle(cx + w * (0.24 + ox), cy + h * (-0.04 + oy), w * 0.05),
          fill: '#5b3a70',
          name: 'Grape',
        })),
      ];
    case 'ivy':
      return [
        { d: `M${n(cx - w * 0.02)} ${n(cy - h * 0.44)}C${n(cx - w * 0.1)} ${n(cy - h * 0.16)} ${n(cx + w * 0.06)} ${n(cy + h * 0.06)} ${n(cx - w * 0.04)} ${n(cy + h * 0.32)}`, stroke: '#5f6b4d', strokeWidth: Math.max(3.5, w * 0.028), name: 'Ivy stem' },
        ...[[-0.16, -0.3, -0.4], [0.16, -0.1, 0.4], [-0.18, 0.1, -0.3], [0.18, 0.26, 0.34], [-0.06, 0.4, 0.1]].map(([ox, oy, rot], index) => ({
          d: poly([
            { x: cx + w * ox, y: cy + h * oy },
            { x: cx + w * ox + Math.cos(rot - 2.4) * w * 0.16, y: cy + h * oy + Math.sin(rot - 2.4) * h * 0.16 },
            { x: cx + w * ox + Math.cos(rot - 1.6) * w * 0.2, y: cy + h * oy + Math.sin(rot - 1.6) * h * 0.2 },
            { x: cx + w * ox + Math.cos(rot - 0.8) * w * 0.16, y: cy + h * oy + Math.sin(rot - 0.8) * h * 0.16 },
            { x: cx + w * ox + Math.cos(rot) * w * 0.1, y: cy + h * oy + Math.sin(rot) * h * 0.1 },
          ]),
          fill: index % 2 ? '#3f6b45' : '#4f7a5a',
          name: 'Ivy leaf',
        })),
        ...[[-0.16, -0.3], [0.16, -0.1], [-0.18, 0.1]].map(([ox, oy]) => ({
          d: `M${n(cx + w * ox)} ${n(cy + h * oy)}L${n(cx + w * (ox * 0.4))} ${n(cy + h * (oy * 0.4))}`,
          stroke: '#cfe0b4',
          strokeWidth: Math.max(1.6, w * 0.012),
          opacity: 0.65,
          name: 'Ivy vein',
        })),
      ];
    case 'magnolia':
      return [
        ...[-1.9, -1.1, -0.35, 0.45, 1.2].map((angle) => ({
          d: curvePath([
            { x: cx, y: cy + h * 0.1 },
            { x: cx + Math.cos(angle - 0.42) * w * 0.2, y: cy + h * 0.1 + Math.sin(angle - 0.42) * h * 0.2 },
            { x: cx + Math.cos(angle) * w * 0.44, y: cy + h * 0.1 + Math.sin(angle) * h * 0.44 },
            { x: cx + Math.cos(angle + 0.42) * w * 0.2, y: cy + h * 0.1 + Math.sin(angle + 0.42) * h * 0.2 },
          ]),
          fill: '#f2dfe4',
          name: 'Magnolia petal',
        })),
        { d: curvePath([
          { x: cx - w * 0.14, y: cy + h * 0.02 },
          { x: cx, y: cy - h * 0.3 },
          { x: cx + w * 0.14, y: cy + h * 0.02 },
          { x: cx, y: cy + h * 0.16 },
        ]), fill: '#e8c8d2', name: 'Magnolia inner petal' },
        { d: ellipse(cx, cy + h * 0.06, w * 0.07, h * 0.06), fill: '#d9ad3f', name: 'Magnolia centre' },
        ...[-0.04, 0.04].map((ox) => ({
          d: circle(cx + w * ox, cy + h * 0.0, w * 0.016),
          fill: '#a7653d',
          name: 'Magnolia stamen',
        })),
        { d: `M${n(cx)} ${n(cy + h * 0.14)}V${n(cy + h * 0.46)}`, stroke: '#5f6b4d', strokeWidth: Math.max(4, w * 0.03), name: 'Magnolia stem' },
        { d: leaf(cx + w * 0.2, cy + h * 0.32, w * 0.26, w * 0.1, 0.4), fill: '#4f7a5a', name: 'Magnolia leaf' },
      ];
    case 'orchid':
      return [
        ...[-2.6, -0.55].map((angle) => ({
          d: ellipse(cx + Math.cos(angle) * w * 0.2, cy + h * 0.04 + Math.sin(angle) * h * 0.2, w * 0.14, h * 0.08, angle),
          fill: '#e2c8e8',
          name: 'Orchid sepal',
        })),
        ...[-2.1, -1.05, -0.05].map((angle) => ({
          d: ellipse(cx + Math.cos(angle) * w * 0.19, cy + h * 0.0 + Math.sin(angle) * h * 0.19, w * 0.13, h * 0.09, angle),
          fill: '#f0dcf2',
          name: 'Orchid petal',
        })),
        { d: curvePath([
          { x: cx - w * 0.02, y: cy + h * 0.1 },
          { x: cx - w * 0.12, y: cy + h * 0.2 },
          { x: cx - w * 0.04, y: cy + h * 0.32 },
          { x: cx + w * 0.06, y: cy + h * 0.28 },
          { x: cx + w * 0.1, y: cy + h * 0.14 },
        ]), fill: '#c06a9a', name: 'Orchid lip' },
        { d: circle(cx, cy + h * 0.06, w * 0.045), fill: '#f6f2e8', name: 'Orchid column' },
        { d: circle(cx, cy + h * 0.02, w * 0.02), fill: '#d9ad3f', name: 'Orchid centre' },
        { d: `M${n(cx + w * 0.04)} ${n(cy + h * 0.3)}C${n(cx + w * 0.14)} ${n(cy + h * 0.5)} ${n(cx - w * 0.06)} ${n(cy + h * 0.6)} ${n(cx - w * 0.02)} ${n(cy + h * 0.8)}`, stroke: '#5f8f3f', strokeWidth: Math.max(3.5, w * 0.028), name: 'Orchid stem' },
        { d: ellipse(cx + w * 0.18, cy + h * 0.5, w * 0.05, h * 0.07, 0.4), fill: '#cfe0b4', name: 'Orchid bud' },
      ];
    case 'dandelion':
      return [
        { d: `M${n(cx)} ${n(cy + h * 0.1)}V${n(cy + h * 0.5)}`, stroke: '#5f8f3f', strokeWidth: Math.max(3.5, w * 0.028), name: 'Dandelion stem' },
        ...Array.from({ length: 26 }, (_, index) => {
          const angle = (index / 26) * TAU;
          return {
            d: `M${n(cx)} ${n(cy - h * 0.05)}L${n(cx + Math.cos(angle) * w * 0.3)} ${n(cy - h * 0.05 + Math.sin(angle) * h * 0.3)}`,
            stroke: '#e8e2d2',
            strokeWidth: Math.max(1.6, w * 0.011),
            opacity: 0.85,
            name: 'Dandelion filament',
          };
        }),
        ...Array.from({ length: 26 }, (_, index) => {
          const angle = (index / 26) * TAU;
          return {
            d: circle(cx + Math.cos(angle) * w * 0.31, cy - h * 0.05 + Math.sin(angle) * h * 0.31, w * 0.022),
            fill: '#f6f2e8',
            name: 'Dandelion seed',
          };
        }),
        { d: circle(cx, cy - h * 0.05, w * 0.05), fill: '#d9ad3f', name: 'Dandelion centre' },
        { d: poly([{ x: cx + w * 0.42, y: cy - h * 0.3 }, { x: cx + w * 0.5, y: cy - h * 0.36 }, { x: cx + w * 0.48, y: cy - h * 0.22 }]), fill: '#e8e2d2', opacity: 0.8, name: 'Dandelion seed in flight' },
        { d: `M${n(cx + w * 0.42)} ${n(cy - h * 0.3)}L${n(cx + w * 0.38)} ${n(cy - h * 0.22)}`, stroke: '#cfc8b4', strokeWidth: Math.max(1.6, w * 0.012), name: 'Dandelion parachute' },
      ];
    case 'chef':
      return [
        { d: `M${n(cx - w * 0.2)} ${n(cy - h * 0.3)}C${n(cx - w * 0.26)} ${n(cy - h * 0.46)} ${n(cx - w * 0.06)} ${n(cy - h * 0.52)} ${n(cx)} ${n(cy - h * 0.44)}C${n(cx + w * 0.06)} ${n(cy - h * 0.52)} ${n(cx + w * 0.26)} ${n(cy - h * 0.46)} ${n(cx + w * 0.2)} ${n(cy - h * 0.3)}Z`, fill: '#f6f2e8', name: 'Chef toque' },
        { d: rounded(cx - w * 0.2, cy - h * 0.32, w * 0.4, h * 0.09, w * 0.03), fill: '#e8e2d2', name: 'Chef toque band' },
        { d: ellipse(cx, cy - h * 0.1, w * 0.16, h * 0.16), fill: '#e8b48a', name: 'Chef face' },
        { d: `${circle(cx - w * 0.06, cy - h * 0.12, w * 0.016)} ${circle(cx + w * 0.06, cy - h * 0.12, w * 0.016)}`, fill: '#2c2119', name: 'Chef eye' },
        { d: `M${n(cx - w * 0.05)} ${n(cy - h * 0.02)}C${n(cx - w * 0.02)} ${n(cy + h * 0.01)} ${n(cx + w * 0.02)} ${n(cy + h * 0.01)} ${n(cx + w * 0.05)} ${n(cy - h * 0.02)}`, stroke: '#a7653d', strokeWidth: Math.max(2.5, w * 0.02), name: 'Chef smile' },
        { d: `M${n(cx - w * 0.14)} ${n(cy + h * 0.0)}C${n(cx - w * 0.06)} ${n(cy - h * 0.02)} ${n(cx + w * 0.06)} ${n(cy - h * 0.02)} ${n(cx + w * 0.14)} ${n(cy + h * 0.0)}L${n(cx + w * 0.12)} ${n(cy + h * 0.05)}C${n(cx + w * 0.04)} ${n(cy + h * 0.02)} ${n(cx - w * 0.04)} ${n(cy + h * 0.02)} ${n(cx - w * 0.12)} ${n(cy + h * 0.05)}Z`, fill: '#8a5a3b', name: 'Chef moustache' },
        { d: poly([{ x: cx - w * 0.28, y: cy + h * 0.46 }, { x: cx - w * 0.22, y: cy + h * 0.16 }, { x: cx + w * 0.22, y: cy + h * 0.16 }, { x: cx + w * 0.28, y: cy + h * 0.46 }]), fill: '#f6f2e8', name: 'Chef jacket' },
        { d: poly([{ x: cx - w * 0.14, y: cy + h * 0.16 }, { x: cx + w * 0.14, y: cy + h * 0.16 }, { x: cx + w * 0.1, y: cy + h * 0.26 }, { x: cx - w * 0.1, y: cy + h * 0.26 }]), fill: '#c94c5b', name: 'Chef neckerchief' },
        { d: `M${n(cx)} ${n(cy + h * 0.26)}V${n(cy + h * 0.46)}`, stroke: '#d8d2c4', strokeWidth: Math.max(2, w * 0.016), name: 'Chef jacket seam' },
        ...[0.3, 0.38].map((oy) => ({
          d: circle(cx + w * 0.08, cy + h * oy, w * 0.018),
          fill: '#2c2119',
          name: 'Chef button',
        })),
        { d: `M${n(cx - w * 0.36)} ${n(cy + h * 0.44)}V${n(cy + h * 0.1)}M${n(cx - w * 0.4)} ${n(cy + h * 0.12)}C${n(cx - w * 0.4)} ${n(cy + h * 0.0)} ${n(cx - w * 0.32)} ${n(cy + h * 0.0)} ${n(cx - w * 0.32)} ${n(cy + h * 0.12)}`, stroke: '#8a98a8', strokeWidth: Math.max(3.5, w * 0.028), name: 'Chef spoon' },
      ];
    case 'knight':
      return [
        { d: curvePath([
          { x: cx - w * 0.16, y: cy - h * 0.38 },
          { x: cx + w * 0.16, y: cy - h * 0.38 },
          { x: cx + w * 0.18, y: cy - h * 0.08 },
          { x: cx, y: cy + h * 0.02 },
          { x: cx - w * 0.18, y: cy - h * 0.08 },
        ]), fill: '#8a98a8', name: 'Knight helm' },
        { d: `M${n(cx - w * 0.16)} ${n(cy - h * 0.28)}H${n(cx + w * 0.16)}`, stroke: '#2c2119', strokeWidth: Math.max(3, w * 0.024), name: 'Knight helm band' },
        { d: rounded(cx - w * 0.11, cy - h * 0.22, w * 0.22, h * 0.05, w * 0.02), fill: '#1b1d1b', name: 'Knight visor slit' },
        { d: rounded(cx - w * 0.02, cy - h * 0.16, w * 0.04, h * 0.16, w * 0.02), fill: '#1b1d1b', opacity: 0.7, name: 'Knight nasal' },
        { d: `M${n(cx)} ${n(cy - h * 0.4)}C${n(cx - w * 0.06)} ${n(cy - h * 0.56)} ${n(cx + w * 0.14)} ${n(cy - h * 0.6)} ${n(cx + w * 0.2)} ${n(cy - h * 0.46)}`, stroke: '#c94c5b', strokeWidth: Math.max(5, w * 0.04), name: 'Knight plume' },
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.02)}C${n(cx - w * 0.3)} ${n(cy - h * 0.16)} ${n(cx + w * 0.3)} ${n(cy - h * 0.16)} ${n(cx + w * 0.3)} ${n(cy - h * 0.02)}`, fill: '#6b7885', name: 'Knight pauldron' },
        { d: poly([{ x: cx - w * 0.24, y: cy + h * 0.44 }, { x: cx - w * 0.2, y: cy + h * 0.0 }, { x: cx + w * 0.2, y: cy + h * 0.0 }, { x: cx + w * 0.24, y: cy + h * 0.44 }]), fill: '#5b6672', name: 'Knight cuirass' },
        { d: `M${n(cx)} ${n(cy + h * 0.04)}V${n(cy + h * 0.42)}`, stroke: '#8a98a8', strokeWidth: Math.max(2.5, w * 0.02), name: 'Knight ridge' },
        { d: `M${n(cx + w * 0.34)} ${n(cy + h * 0.4)}V${n(cy - h * 0.36)}M${n(cx + w * 0.28)} ${n(cy - h * 0.06)}H${n(cx + w * 0.4)}`, stroke: '#c8cfd8', strokeWidth: Math.max(4, w * 0.032), name: 'Knight sword' },
        { d: `M${n(cx + w * 0.34)} ${n(cy - h * 0.36)}L${n(cx + w * 0.38)} ${n(cy - h * 0.5)}L${n(cx + w * 0.3)} ${n(cy - h * 0.44)}Z`, fill: '#e2e8ee', name: 'Knight sword tip' },
        { d: curvePath([
          { x: cx - w * 0.44, y: cy - h * 0.12 },
          { x: cx - w * 0.24, y: cy - h * 0.12 },
          { x: cx - w * 0.24, y: cy + h * 0.12 },
          { x: cx - w * 0.34, y: cy + h * 0.28 },
          { x: cx - w * 0.44, y: cy + h * 0.12 },
        ]), fill: '#3f5f6b', name: 'Knight shield' },
        { d: `M${n(cx - w * 0.34)} ${n(cy - h * 0.06)}V${n(cy + h * 0.16)}M${n(cx - w * 0.42)} ${n(cy + h * 0.0)}H${n(cx - w * 0.26)}`, stroke: '#e8e2d2', strokeWidth: Math.max(3, w * 0.024), name: 'Knight shield cross' },
      ];
    case 'pumpkin':
      return [
        { d: `M${n(cx + w * 0.03)} ${n(cy - h * 0.3)}C${n(cx - w * 0.02)} ${n(cy - h * 0.42)} ${n(cx + w * 0.14)} ${n(cy - h * 0.44)} ${n(cx + w * 0.16)} ${n(cy - h * 0.32)}`, stroke: '#7b4a2f', strokeWidth: Math.max(3, w * 0.022), name: 'Pumpkin tendril' },
        { d: rounded(cx - w * 0.045, cy - h * 0.38, w * 0.09, h * 0.12, w * 0.03), fill: '#5f6b4d', name: 'Pumpkin stem' },
        { d: ellipse(cx, cy + h * 0.42, w * 0.26, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Pumpkin shadow' },
        { d: ellipse(cx - w * 0.21, cy + h * 0.06, w * 0.13, h * 0.25), fill: '#d9773f', name: 'Pumpkin rib' },
        { d: ellipse(cx + w * 0.21, cy + h * 0.06, w * 0.13, h * 0.25), fill: '#d9773f', name: 'Pumpkin rib' },
        { d: ellipse(cx - w * 0.1, cy + h * 0.06, w * 0.15, h * 0.29), fill: '#e8873a', name: 'Pumpkin rib' },
        { d: ellipse(cx + w * 0.1, cy + h * 0.06, w * 0.15, h * 0.29), fill: '#e8873a', name: 'Pumpkin rib' },
        { d: ellipse(cx, cy + h * 0.06, w * 0.16, h * 0.31), fill: '#f0913f', name: 'Pumpkin centre rib' },
        { d: `M${n(cx - w * 0.09)} ${n(cy - h * 0.18)}C${n(cx - w * 0.13)} ${n(cy)} ${n(cx - w * 0.13)} ${n(cy + h * 0.16)} ${n(cx - w * 0.08)} ${n(cy + h * 0.3)}M${n(cx + w * 0.09)} ${n(cy - h * 0.18)}C${n(cx + w * 0.13)} ${n(cy)} ${n(cx + w * 0.13)} ${n(cy + h * 0.16)} ${n(cx + w * 0.08)} ${n(cy + h * 0.3)}`, stroke: '#b45a2a', strokeWidth: Math.max(2, w * 0.014), opacity: 0.55, name: 'Pumpkin rib line' },
        { d: leaf(cx + w * 0.32, cy - h * 0.18, w * 0.22, w * 0.1, -0.5), fill: '#4f7a5a', name: 'Pumpkin leaf' },
      ];
    case 'lemon':
      return [
        { d: curvePath([
          { x: cx - w * 0.3, y: cy - h * 0.06 },
          { x: cx - w * 0.18, y: cy - h * 0.24 },
          { x: cx + w * 0.04, y: cy - h * 0.26 },
          { x: cx + w * 0.24, y: cy - h * 0.14 },
          { x: cx + w * 0.3, y: cy + h * 0.02 },
          { x: cx + w * 0.16, y: cy + h * 0.2 },
          { x: cx - w * 0.06, y: cy + h * 0.22 },
          { x: cx - w * 0.24, y: cy + h * 0.1 },
        ]), fill: '#e8c33a', name: 'Lemon body' },
        { d: `${ellipse(cx - w * 0.31, cy - h * 0.02, w * 0.035, h * 0.028, 0.4)} ${ellipse(cx + w * 0.31, cy - h * 0.06, w * 0.035, h * 0.028, 0.4)}`, fill: '#d9ad3f', name: 'Lemon tip' },
        { d: `M${n(cx - w * 0.12)} ${n(cy - h * 0.18)}C${n(cx - w * 0.02)} ${n(cy - h * 0.24)} ${n(cx + w * 0.1)} ${n(cy - h * 0.22)} ${n(cx + w * 0.18)} ${n(cy - h * 0.14)}`, stroke: '#f7e08a', strokeWidth: Math.max(3, w * 0.026), opacity: 0.7, name: 'Lemon highlight' },
        { d: leaf(cx - w * 0.02, cy - h * 0.34, w * 0.24, w * 0.11, -0.9), fill: '#4f7a5a', name: 'Lemon leaf' },
        { d: `M${n(cx - w * 0.04)} ${n(cy - h * 0.34)}L${n(cx - w * 0.16)} ${n(cy - h * 0.3)}`, stroke: '#5f6b4d', strokeWidth: Math.max(2, w * 0.016), name: 'Lemon leaf vein' },
        { d: circle(cx + w * 0.3, cy + h * 0.28, w * 0.16), fill: '#f6e07a', name: 'Lemon slice' },
        { d: circle(cx + w * 0.3, cy + h * 0.28, w * 0.13), stroke: '#e8c33a', strokeWidth: Math.max(3, w * 0.024), name: 'Lemon slice rind' },
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((index) => {
          const angle = (index / 8) * TAU;
          return {
            d: poly([{ x: cx + w * 0.3, y: cy + h * 0.28 }, { x: cx + w * 0.3 + Math.cos(angle - 0.3) * w * 0.11, y: cy + h * 0.28 + Math.sin(angle - 0.3) * h * 0.11 }, { x: cx + w * 0.3 + Math.cos(angle + 0.3) * w * 0.11, y: cy + h * 0.28 + Math.sin(angle + 0.3) * h * 0.11 }]),
            fill: '#fdf0b0',
            opacity: 0.85,
            name: 'Lemon segment',
          };
        }),
      ];
    case 'lime':
      return [
        { d: circle(cx - w * 0.14, cy + h * 0.04, w * 0.26), fill: '#5f8f3f', name: 'Lime body' },
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.1)}C${n(cx - w * 0.2)} ${n(cy - h * 0.22)} ${n(cx - w * 0.04)} ${n(cy - h * 0.22)} ${n(cx + w * 0.04)} ${n(cy - h * 0.14)}`, stroke: '#8fbf5f', strokeWidth: Math.max(3, w * 0.026), opacity: 0.65, name: 'Lime highlight' },
        { d: circle(cx - w * 0.14, cy - h * 0.22, w * 0.03), fill: '#3f6b2f', name: 'Lime stem end' },
        { d: leaf(cx + w * 0.02, cy - h * 0.34, w * 0.22, w * 0.1, -0.8), fill: '#4f7a5a', name: 'Lime leaf' },
        { d: circle(cx + w * 0.26, cy + h * 0.18, w * 0.2), fill: '#cfe08a', name: 'Lime wheel' },
        { d: circle(cx + w * 0.26, cy + h * 0.18, w * 0.17), stroke: '#5f8f3f', strokeWidth: Math.max(3, w * 0.024), name: 'Lime wheel rind' },
        ...[0, 1, 2, 3, 4, 5, 6, 7].map((index) => {
          const angle = (index / 8) * TAU + 0.2;
          return {
            d: poly([{ x: cx + w * 0.26, y: cy + h * 0.18 }, { x: cx + w * 0.26 + Math.cos(angle - 0.28) * w * 0.14, y: cy + h * 0.18 + Math.sin(angle - 0.28) * h * 0.14 }, { x: cx + w * 0.26 + Math.cos(angle + 0.28) * w * 0.14, y: cy + h * 0.18 + Math.sin(angle + 0.28) * h * 0.14 }]),
            fill: '#e8f2b4',
            opacity: 0.9,
            name: 'Lime segment',
          };
        }),
        { d: ellipse(cx, cy + h * 0.42, w * 0.3, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Lime shadow' },
      ];
    case 'strawberry':
      return [
        { d: curvePath([
          { x: cx, y: cy + h * 0.42 },
          { x: cx - w * 0.2, y: cy + h * 0.24 },
          { x: cx - w * 0.28, y: cy - h * 0.04 },
          { x: cx - w * 0.16, y: cy - h * 0.22 },
          { x: cx, y: cy - h * 0.26 },
          { x: cx + w * 0.16, y: cy - h * 0.22 },
          { x: cx + w * 0.28, y: cy - h * 0.04 },
          { x: cx + w * 0.2, y: cy + h * 0.24 },
        ]), fill: '#c94c5b', name: 'Strawberry body' },
        ...[[-0.14, -0.06], [-0.02, -0.12], [0.12, -0.04], [-0.18, 0.1], [-0.05, 0.06], [0.09, 0.12], [-0.1, 0.24], [0.04, 0.26], [0.16, 0.22]].map(([ox, oy]) => ({
          d: ellipse(cx + w * ox, cy + h * oy, w * 0.018, h * 0.026, 0.4),
          fill: '#f6e07a',
          name: 'Strawberry seed',
        })),
        { d: `M${n(cx - w * 0.1)} ${n(cy - h * 0.3)}C${n(cx - w * 0.02)} ${n(cy - h * 0.2)} ${n(cx + w * 0.02)} ${n(cy - h * 0.2)} ${n(cx + w * 0.1)} ${n(cy - h * 0.3)}L${n(cx + w * 0.04)} ${n(cy - h * 0.22)}L${n(cx - w * 0.04)} ${n(cy - h * 0.22)}Z`, fill: '#4f7a5a', name: 'Strawberry calyx' },
        { d: `${poly([{ x: cx - w * 0.24, y: cy - h * 0.24 }, { x: cx - w * 0.06, y: cy - h * 0.18 }, { x: cx - w * 0.2, y: cy - h * 0.12 }])} ${poly([{ x: cx + w * 0.24, y: cy - h * 0.24 }, { x: cx + w * 0.06, y: cy - h * 0.18 }, { x: cx + w * 0.2, y: cy - h * 0.12 }])}`, fill: '#5f8f3f', name: 'Strawberry leaf' },
        { d: `M${n(cx)} ${n(cy - h * 0.28)}V${n(cy - h * 0.42)}`, stroke: '#5f6b4d', strokeWidth: Math.max(3, w * 0.024), name: 'Strawberry stem' },
        { d: `M${n(cx - w * 0.16)} ${n(cy - h * 0.1)}C${n(cx - w * 0.2)} ${n(cy + h * 0.02)} ${n(cx - w * 0.16)} ${n(cy + h * 0.14)} ${n(cx - w * 0.08)} ${n(cy + h * 0.22)}`, stroke: '#e8707a', strokeWidth: Math.max(3, w * 0.024), opacity: 0.6, name: 'Strawberry highlight' },
      ];
    case 'blueberry':
      return [
        { d: circle(cx - w * 0.18, cy + h * 0.12, w * 0.19), fill: '#3f4f8f', name: 'Blueberry' },
        { d: circle(cx + w * 0.16, cy + h * 0.02, w * 0.21), fill: '#4a5aa0', name: 'Blueberry' },
        { d: circle(cx + w * 0.02, cy - h * 0.22, w * 0.16), fill: '#5566b0', name: 'Blueberry' },
        ...[[-0.18, 0.0, 0.06], [0.16, -0.1, 0.07], [0.02, -0.3, 0.05]].map(([ox, oy, r]) => ({
          d: star(cx + w * ox, cy + h * oy, w * r, w * r * 0.42, 5),
          fill: '#2c3566',
          name: 'Blueberry crown',
        })),
        ...[[-0.26, 0.06], [0.08, -0.04], [-0.04, -0.28]].map(([ox, oy]) => ({
          d: ellipse(cx + w * ox, cy + h * oy, w * 0.05, h * 0.035, -0.6),
          fill: '#c8cfe8',
          opacity: 0.45,
          name: 'Blueberry bloom',
        })),
        { d: leaf(cx + w * 0.32, cy - h * 0.28, w * 0.24, w * 0.1, -0.7), fill: '#4f7a5a', name: 'Blueberry leaf' },
        { d: ellipse(cx, cy + h * 0.4, w * 0.34, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Blueberry shadow' },
      ];
    case 'avocado':
      return [
        { d: curvePath([
          { x: cx - w * 0.02, y: cy - h * 0.44 },
          { x: cx + w * 0.14, y: cy - h * 0.3 },
          { x: cx + w * 0.24, y: cy - h * 0.02 },
          { x: cx + w * 0.2, y: cy + h * 0.28 },
          { x: cx - w * 0.02, y: cy + h * 0.42 },
          { x: cx - w * 0.24, y: cy + h * 0.28 },
          { x: cx - w * 0.28, y: cy - h * 0.02 },
          { x: cx - w * 0.16, y: cy - h * 0.3 },
        ]), fill: '#3f5f3a', name: 'Avocado skin' },
        { d: curvePath([
          { x: cx - w * 0.02, y: cy - h * 0.36 },
          { x: cx + w * 0.16, y: cy - h * 0.04 },
          { x: cx + w * 0.13, y: cy + h * 0.24 },
          { x: cx - w * 0.02, y: cy + h * 0.34 },
          { x: cx - w * 0.18, y: cy + h * 0.22 },
          { x: cx - w * 0.2, y: cy - h * 0.06 },
        ]), fill: '#e8dc9a', name: 'Avocado flesh' },
        { d: circle(cx - w * 0.01, cy + h * 0.08, w * 0.13), fill: '#a7653d', name: 'Avocado pit' },
        { d: circle(cx - w * 0.04, cy + h * 0.05, w * 0.045), fill: '#c98a5a', opacity: 0.7, name: 'Avocado pit highlight' },
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.2)}C${n(cx - w * 0.42)} ${n(cy - h * 0.3)} ${n(cx - w * 0.34)} ${n(cy - h * 0.44)} ${n(cx - w * 0.2)} ${n(cy - h * 0.4)}`, stroke: '#4f7a5a', strokeWidth: Math.max(3, w * 0.026), name: 'Avocado tendril' },
        { d: `M${n(cx + w * 0.1)} ${n(cy - h * 0.24)}C${n(cx + w * 0.16)} ${n(cy - h * 0.06)} ${n(cx + w * 0.14)} ${n(cy + h * 0.12)} ${n(cx + w * 0.06)} ${n(cy + h * 0.22)}`, stroke: '#c9b86a', strokeWidth: Math.max(2, w * 0.014), opacity: 0.6, name: 'Avocado flesh line' },
      ];
    case 'tomato':
      return [
        { d: ellipse(cx, cy + h * 0.08, w * 0.34, h * 0.3), fill: '#c94c5b', name: 'Tomato body' },
        { d: `M${n(cx - w * 0.3)} ${n(cy + h * 0.06)}C${n(cx - w * 0.2)} ${n(cy - h * 0.16)} ${n(cx + w * 0.2)} ${n(cy - h * 0.16)} ${n(cx + w * 0.3)} ${n(cy + h * 0.06)}`, stroke: '#e8707a', strokeWidth: Math.max(3, w * 0.026), opacity: 0.55, name: 'Tomato shoulder' },
        { d: `M${n(cx - w * 0.2)} ${n(cy - h * 0.14)}C${n(cx - w * 0.24)} ${n(cy - h * 0.02)} ${n(cx - w * 0.18)} ${n(cy + h * 0.1)} ${n(cx - w * 0.08)} ${n(cy + h * 0.16)}`, stroke: '#f0a3aa', strokeWidth: Math.max(3, w * 0.024), opacity: 0.6, name: 'Tomato highlight' },
        ...[0, 1, 2, 3, 4].map((index) => {
          const angle = -Math.PI / 2 + (index / 5) * TAU;
          return {
            d: poly([{ x: cx, y: cy - h * 0.18 }, { x: cx + Math.cos(angle) * w * 0.2, y: cy - h * 0.18 + Math.sin(angle) * h * 0.13 }, { x: cx + Math.cos(angle + 0.5) * w * 0.1, y: cy - h * 0.18 + Math.sin(angle + 0.5) * h * 0.07 }]),
            fill: '#4f7a5a',
            name: 'Tomato calyx leaf',
          };
        }),
        { d: `M${n(cx)} ${n(cy - h * 0.2)}V${n(cy - h * 0.36)}`, stroke: '#5f6b4d', strokeWidth: Math.max(3.5, w * 0.028), name: 'Tomato stem' },
        { d: ellipse(cx, cy + h * 0.42, w * 0.28, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Tomato shadow' },
      ];
    case 'eggplant':
      return [
        { d: curvePath([
          { x: cx + w * 0.26, y: cy - h * 0.3 },
          { x: cx + w * 0.34, y: cy - h * 0.02 },
          { x: cx + w * 0.16, y: cy + h * 0.3 },
          { x: cx - w * 0.14, y: cy + h * 0.38 },
          { x: cx - w * 0.32, y: cy + h * 0.2 },
          { x: cx - w * 0.26, y: cy - h * 0.02 },
          { x: cx - w * 0.06, y: cy - h * 0.16 },
        ]), fill: '#5b3a70', name: 'Eggplant body' },
        { d: `M${n(cx - w * 0.2)} ${n(cy + h * 0.04)}C${n(cx - w * 0.16)} ${n(cy + h * 0.24)} ${n(cx)} ${n(cy + h * 0.34)} ${n(cx + w * 0.14)} ${n(cy + h * 0.28)}`, stroke: '#8a5fa0', strokeWidth: Math.max(3, w * 0.026), opacity: 0.6, name: 'Eggplant highlight' },
        { d: `M${n(cx - w * 0.04)} ${n(cy - h * 0.2)}C${n(cx - w * 0.2)} ${n(cy - h * 0.22)} ${n(cx - w * 0.24)} ${n(cy - h * 0.06)} ${n(cx - w * 0.14)} ${n(cy + h * 0.02)}C${n(cx - w * 0.02)} ${n(cy - h * 0.02)} ${n(cx + w * 0.1)} ${n(cy - h * 0.06)} ${n(cx + w * 0.18)} ${n(cy - h * 0.16)}Z`, fill: '#4f7a5a', name: 'Eggplant cap' },
        { d: `${poly([{ x: cx + w * 0.14, y: cy - h * 0.18 }, { x: cx + w * 0.3, y: cy - h * 0.26 }, { x: cx + w * 0.22, y: cy - h * 0.08 }])} ${poly([{ x: cx - w * 0.12, y: cy - h * 0.16 }, { x: cx - w * 0.26, y: cy - h * 0.24 }, { x: cx - w * 0.2, y: cy - h * 0.04 }])}`, fill: '#5f8f3f', name: 'Eggplant sepal' },
        { d: `M${n(cx + w * 0.02)} ${n(cy - h * 0.22)}C${n(cx + w * 0.06)} ${n(cy - h * 0.34)} ${n(cx + w * 0.16)} ${n(cy - h * 0.38)} ${n(cx + w * 0.22)} ${n(cy - h * 0.34)}`, stroke: '#5f6b4d', strokeWidth: Math.max(3.5, w * 0.03), name: 'Eggplant stem' },
      ];
    case 'spinach':
      return [
        { d: `M${n(cx - w * 0.02)} ${n(cy + h * 0.42)}C${n(cx - w * 0.06)} ${n(cy + h * 0.14)} ${n(cx - w * 0.16)} ${n(cy - h * 0.04)} ${n(cx - w * 0.28)} ${n(cy - h * 0.2)}`, stroke: '#5f8f3f', strokeWidth: Math.max(3.5, w * 0.028), name: 'Spinach stem' },
        { d: `M${n(cx - w * 0.02)} ${n(cy + h * 0.42)}C${n(cx + w * 0.02)} ${n(cy + h * 0.12)} ${n(cx + w * 0.12)} ${n(cy - h * 0.06)} ${n(cx + w * 0.22)} ${n(cy - h * 0.24)}`, stroke: '#5f8f3f', strokeWidth: Math.max(3.5, w * 0.028), name: 'Spinach stem' },
        { d: curvePath([
          { x: cx - w * 0.3, y: cy - h * 0.22 },
          { x: cx - w * 0.42, y: cy - h * 0.36 },
          { x: cx - w * 0.26, y: cy - h * 0.46 },
          { x: cx - w * 0.1, y: cy - h * 0.36 },
          { x: cx - w * 0.14, y: cy - h * 0.2 },
        ]), fill: '#3f6b45', name: 'Spinach leaf' },
        { d: curvePath([
          { x: cx + w * 0.24, y: cy - h * 0.26 },
          { x: cx + w * 0.12, y: cy - h * 0.42 },
          { x: cx + w * 0.3, y: cy - h * 0.5 },
          { x: cx + w * 0.44, y: cy - h * 0.34 },
          { x: cx + w * 0.38, y: cy - h * 0.18 },
        ]), fill: '#4f7a5a', name: 'Spinach leaf' },
        { d: curvePath([
          { x: cx, y: cy + h * 0.06 },
          { x: cx - w * 0.16, y: cy - h * 0.04 },
          { x: cx - w * 0.1, y: cy - h * 0.22 },
          { x: cx + w * 0.08, y: cy - h * 0.2 },
          { x: cx + w * 0.14, y: cy - h * 0.02 },
        ]), fill: '#6b9b5a', name: 'Spinach leaf' },
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.24)}L${n(cx - w * 0.22)} ${n(cy - h * 0.4)}M${n(cx + w * 0.24)} ${n(cy - h * 0.26)}L${n(cx + w * 0.32)} ${n(cy - h * 0.44)}M${n(cx)} ${n(cy + h * 0.04)}L${n(cx - w * 0.02)} ${n(cy - h * 0.18)}`, stroke: '#dfe8c8', strokeWidth: Math.max(1.8, w * 0.014), opacity: 0.7, name: 'Spinach vein' },
      ];
    case 'ginger':
      return [
        { d: curvePath([
          { x: cx - w * 0.16, y: cy - h * 0.04 },
          { x: cx - w * 0.06, y: cy - h * 0.18 },
          { x: cx + w * 0.1, y: cy - h * 0.16 },
          { x: cx + w * 0.2, y: cy - h * 0.02 },
          { x: cx + w * 0.14, y: cy + h * 0.16 },
          { x: cx - w * 0.06, y: cy + h * 0.2 },
          { x: cx - w * 0.2, y: cy + h * 0.08 },
        ]), fill: '#d8b07a', name: 'Ginger crown' },
        ...[[-0.3, -0.16, -0.6, 0.16], [0.06, -0.34, 0.2, 0.15], [0.3, 0.06, 0.7, 0.14], [-0.14, 0.26, -0.9, 0.12]].map(([ox, oy, rot, r]) => ({
          d: ellipse(cx + w * ox, cy + h * oy, w * (r + 0.06), w * r, rot),
          fill: '#d8b07a',
          name: 'Ginger finger',
        })),
        ...[[-0.3, -0.16, -0.6], [0.06, -0.34, 0.2], [0.3, 0.06, 0.7]].map(([ox, oy, rot]) => ({
          d: `M${n(cx + w * ox - Math.cos(rot) * w * 0.12)} ${n(cy + h * oy - Math.sin(rot) * h * 0.12)}L${n(cx + w * ox + Math.cos(rot) * w * 0.12)} ${n(cy + h * oy + Math.sin(rot) * h * 0.12)}`,
          stroke: '#a7653d',
          strokeWidth: Math.max(2, w * 0.014),
          opacity: 0.5,
          name: 'Ginger skin ring',
        })),
        { d: ellipse(cx + w * 0.02, cy + h * 0.02, w * 0.1, h * 0.1, 0.2), fill: '#f0dcae', name: 'Ginger cut face' },
        { d: ellipse(cx + w * 0.02, cy + h * 0.02, w * 0.065, h * 0.065, 0.2), stroke: '#c98a1e', strokeWidth: Math.max(2, w * 0.014), opacity: 0.7, name: 'Ginger cut ring' },
        { d: `M${n(cx - w * 0.06)} ${n(cy - h * 0.14)}C${n(cx - w * 0.02)} ${n(cy - h * 0.2)} ${n(cx + w * 0.04)} ${n(cy - h * 0.2)} ${n(cx + w * 0.08)} ${n(cy - h * 0.16)}`, stroke: '#b46a3c', strokeWidth: Math.max(1.8, w * 0.012), opacity: 0.6, name: 'Ginger ridge' },
        { d: ellipse(cx, cy + h * 0.36, w * 0.34, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Ginger shadow' },
      ];
    case 'turmeric':
      return [
        { d: ellipse(cx - w * 0.02, cy + h * 0.06, w * 0.16, w * 0.12, 0.1), fill: '#c98a1e', name: 'Turmeric base' },
        ...[[-0.3, -0.22, -0.7], [0.02, -0.34, 0.05], [0.3, -0.18, 0.7], [0.24, 0.2, 1.1]].map(([ox, oy, rot]) => ({
          d: ellipse(cx + w * ox, cy + h * oy, w * 0.19, w * 0.055, rot),
          fill: '#d99a26',
          name: 'Turmeric finger',
        })),
        ...[[-0.3, -0.22, -0.7], [0.02, -0.34, 0.05], [0.3, -0.18, 0.7]].map(([ox, oy, rot]) => ({
          d: `M${n(cx + w * ox - Math.cos(rot) * w * 0.14)} ${n(cy + h * oy - Math.sin(rot) * h * 0.14)}L${n(cx + w * ox + Math.cos(rot) * w * 0.14)} ${n(cy + h * oy + Math.sin(rot) * h * 0.14)}`,
          stroke: '#8a5a1e',
          strokeWidth: Math.max(1.8, w * 0.012),
          opacity: 0.5,
          name: 'Turmeric skin ring',
        })),
        { d: circle(cx + w * 0.3, cy + h * 0.3, w * 0.13), fill: '#f0b32a', name: 'Turmeric slice' },
        { d: circle(cx + w * 0.3, cy + h * 0.3, w * 0.09), stroke: '#c0392b', strokeWidth: Math.max(2.5, w * 0.018), opacity: 0.7, name: 'Turmeric slice ring' },
        { d: circle(cx + w * 0.3, cy + h * 0.3, w * 0.035), fill: '#e8a020', name: 'Turmeric slice core' },
        { d: `M${n(cx - w * 0.34)} ${n(cy + h * 0.36)}C${n(cx - w * 0.22)} ${n(cy + h * 0.28)} ${n(cx - w * 0.1)} ${n(cy + h * 0.42)} ${n(cx + w * 0.02)} ${n(cy + h * 0.34)}`, stroke: '#e8a020', strokeWidth: Math.max(5, w * 0.04), opacity: 0.8, name: 'Ground turmeric' },
        { d: `M${n(cx - w * 0.16)} ${n(cy - h * 0.3)}L${n(cx - w * 0.24)} ${n(cy - h * 0.44)}M${n(cx + w * 0.1)} ${n(cy - h * 0.4)}L${n(cx + w * 0.14)} ${n(cy - h * 0.52)}`, stroke: '#5f8f3f', strokeWidth: Math.max(3, w * 0.024), name: 'Turmeric shoot' },
      ];
    case 'vanilla':
      return [
        { d: `M${n(cx - w * 0.06)} ${n(cy - h * 0.4)}C${n(cx + w * 0.14)} ${n(cy - h * 0.24)} ${n(cx + w * 0.16)} ${n(cy + h * 0.1)} ${n(cx + w * 0.02)} ${n(cy + h * 0.42)}`, stroke: '#4a3122', strokeWidth: Math.max(6, w * 0.05), name: 'Vanilla pod' },
        { d: `M${n(cx - w * 0.16)} ${n(cy - h * 0.36)}C${n(cx + w * 0.02)} ${n(cy - h * 0.18)} ${n(cx + w * 0.04)} ${n(cy + h * 0.14)} ${n(cx - w * 0.08)} ${n(cy + h * 0.4)}`, stroke: '#6b4a31', strokeWidth: Math.max(6, w * 0.05), name: 'Vanilla pod' },
        { d: `M${n(cx - w * 0.26)} ${n(cy - h * 0.3)}C${n(cx - w * 0.12)} ${n(cy - h * 0.12)} ${n(cx - w * 0.12)} ${n(cy + h * 0.16)} ${n(cx - w * 0.22)} ${n(cy + h * 0.36)}`, stroke: '#8a5a3b', strokeWidth: Math.max(5, w * 0.04), name: 'Vanilla pod' },
        { d: `M${n(cx - w * 0.06)} ${n(cy - h * 0.42)}C${n(cx - w * 0.16)} ${n(cy - h * 0.5)} ${n(cx - w * 0.3)} ${n(cy - h * 0.46)} ${n(cx - w * 0.34)} ${n(cy - h * 0.34)}`, stroke: '#5f6b4d', strokeWidth: Math.max(3, w * 0.024), name: 'Vanilla stem' },
        { d: leaf(cx + w * 0.24, cy - h * 0.3, w * 0.26, w * 0.1, -0.5), fill: '#4f7a5a', name: 'Vanilla leaf' },
        ...Array.from({ length: 5 }, (_, petal) => {
          const angle = (petal / 5) * TAU - 1.57;
          return {
            d: ellipse(cx + w * 0.24 + Math.cos(angle) * w * 0.05, cy + h * 0.16 + Math.sin(angle) * h * 0.05, w * 0.038, h * 0.022, angle),
            fill: '#f6f2e8',
            name: 'Vanilla flower petal',
          };
        }),
        { d: circle(cx + w * 0.24, cy + h * 0.16, w * 0.022), fill: '#d9ad3f', name: 'Vanilla flower centre' },
        { d: `M${n(cx + w * 0.1)} ${n(cy + h * 0.44)}C${n(cx + w * 0.2)} ${n(cy + h * 0.4)} ${n(cx + w * 0.3)} ${n(cy + h * 0.44)} ${n(cx + w * 0.36)} ${n(cy + h * 0.4)}`, stroke: '#c98a1e', strokeWidth: Math.max(2, w * 0.016), opacity: 0.7, name: 'Vanilla seeds' },
      ];
    case 'pizza':
      return [
        { d: circle(cx, cy, w * 0.44), fill: '#e8b23a', name: 'Pizza crust' },
        { d: `M${n(cx - w * 0.3)} ${n(cy - h * 0.28)}C${n(cx - w * 0.22)} ${n(cy - h * 0.36)} ${n(cx - w * 0.06)} ${n(cy - h * 0.37)} ${n(cx + w * 0.02)} ${n(cy - h * 0.34)}`, stroke: '#c98a1e', strokeWidth: Math.max(2.5, w * 0.02), opacity: 0.7, name: 'Pizza crust bubble' },
        { d: `M${n(cx + w * 0.2)} ${n(cy + h * 0.28)}C${n(cx + w * 0.34)} ${n(cy + h * 0.2)} ${n(cx + w * 0.4)} ${n(cy + h * 0.04)} ${n(cx + w * 0.37)} ${n(cy - h * 0.06)}`, stroke: '#c98a1e', strokeWidth: Math.max(2.5, w * 0.02), opacity: 0.7, name: 'Pizza crust bubble' },
        { d: circle(cx, cy, w * 0.35), fill: '#c94c5b', name: 'Pizza sauce' },
        { d: `${circle(cx - w * 0.12, cy - h * 0.1, w * 0.085)} ${circle(cx + w * 0.14, cy - h * 0.06, w * 0.075)} ${circle(cx + w * 0.02, cy + h * 0.14, w * 0.085)} ${circle(cx - w * 0.16, cy + h * 0.12, w * 0.065)}`, fill: '#f6efe2', opacity: 0.85, name: 'Mozzarella' },
        ...[0, 1, 2, 3, 4, 5].map((index) => {
          const angle = (index / 6) * TAU + 0.4;
          return {
            d: circle(cx + Math.cos(angle) * w * 0.22, cy + Math.sin(angle) * h * 0.22, w * 0.055),
            fill: '#b4342f',
            name: 'Pepperoni',
          };
        }),
        ...[0, 1, 2, 3, 4].map((index) => {
          const angle = (index / 5) * TAU - 0.9;
          return {
            d: ellipse(cx + Math.cos(angle) * w * 0.15, cy + Math.sin(angle) * h * 0.15, w * 0.05, h * 0.028, angle),
            fill: '#4f7a5a',
            name: 'Basil leaf',
          };
        }),
        { d: `M${n(cx - w * 0.33)} ${n(cy)}H${n(cx + w * 0.33)}M${n(cx)} ${n(cy - h * 0.33)}V${n(cy + h * 0.33)}M${n(cx - w * 0.24)} ${n(cy - h * 0.24)}L${n(cx + w * 0.24)} ${n(cy + h * 0.24)}M${n(cx + w * 0.24)} ${n(cy - h * 0.24)}L${n(cx - w * 0.24)} ${n(cy + h * 0.24)}`, stroke: '#2c2119', strokeWidth: Math.max(1.5, w * 0.011), opacity: 0.22, name: 'Pizza slice cut' },
      ];
    case 'sushi':
      return [
        { d: rounded(cx - w * 0.46, cy - h * 0.22, w * 0.92, h * 0.44, w * 0.05), fill: '#3a3731', name: 'Sushi slate board' },
        { d: rounded(cx - w * 0.42, cy - h * 0.18, w * 0.84, h * 0.36, w * 0.04), fill: '#4c4a45', name: 'Sushi slate face' },
        ...[-0.3, -0.12, 0.06].map((offset) => ({
          d: circle(cx + w * offset, cy - h * 0.04, w * 0.085),
          fill: '#1b1d1b',
          name: 'Maki nori',
        })),
        ...[-0.3, -0.12, 0.06].map((offset) => ({
          d: circle(cx + w * offset, cy - h * 0.04, w * 0.065),
          fill: '#f6f2e8',
          name: 'Maki rice',
        })),
        ...[-0.3, -0.12, 0.06].map((offset) => ({
          d: circle(cx + w * offset, cy - h * 0.04, w * 0.028),
          fill: '#e2725b',
          name: 'Maki filling',
        })),
        { d: ellipse(cx + w * 0.28, cy + h * 0.08, w * 0.13, h * 0.055), fill: '#f6f2e8', name: 'Nigiri rice' },
        { d: `M${n(cx + w * 0.16)} ${n(cy + h * 0.02)}C${n(cx + w * 0.22)} ${n(cy - h * 0.06)} ${n(cx + w * 0.36)} ${n(cy - h * 0.06)} ${n(cx + w * 0.41)} ${n(cy + h * 0.0)}C${n(cx + w * 0.36)} ${n(cy + h * 0.06)} ${n(cx + w * 0.22)} ${n(cy + h * 0.06)} ${n(cx + w * 0.16)} ${n(cy + h * 0.02)}Z`, fill: '#e2725b', name: 'Nigiri salmon' },
        { d: rounded(cx + w * 0.24, cy - h * 0.01, w * 0.09, h * 0.045, h * 0.02), fill: '#1b1d1b', name: 'Nigiri nori band' },
        { d: `M${n(cx - w * 0.38)} ${n(cy - h * 0.14)}L${n(cx + w * 0.06)} ${n(cy - h * 0.11)}M${n(cx - w * 0.38)} ${n(cy - h * 0.09)}L${n(cx + w * 0.06)} ${n(cy - h * 0.06)}`, stroke: '#a7653d', strokeWidth: Math.max(2.5, w * 0.018), name: 'Chopstick' },
        { d: ellipse(cx - w * 0.34, cy + h * 0.11, w * 0.045, h * 0.03), fill: '#7ea86a', name: 'Wasabi' },
        { d: `M${n(cx - w * 0.16)} ${n(cy + h * 0.14)}C${n(cx - w * 0.1)} ${n(cy + h * 0.08)} ${n(cx - w * 0.02)} ${n(cy + h * 0.12)} ${n(cx + w * 0.02)} ${n(cy + h * 0.08)}`, stroke: '#f0a3b4', strokeWidth: Math.max(4, w * 0.035), name: 'Pickled ginger' },
      ];
    case 'icecream':
      return [
        { d: poly([{ x: cx - w * 0.17, y: cy - h * 0.02 }, { x: cx + w * 0.17, y: cy - h * 0.02 }, { x: cx, y: cy + h * 0.46 }]), fill: '#d9ad3f', name: 'Ice cream cone' },
        ...[0.22, 0.46, 0.7].map((along) => ({
          d: `M${n(cx - w * 0.17 * (1 - along))} ${n(cy - h * 0.02 + h * 0.48 * along)}L${n(cx + w * 0.17 * (1 - along))} ${n(cy - h * 0.02 + h * 0.48 * along)}`,
          stroke: '#b8892c',
          strokeWidth: Math.max(2, w * 0.016),
          opacity: 0.7,
          name: 'Cone waffle line',
        })),
        ...[-0.14, 0, 0.14].map((offset) => ({
          d: `M${n(cx + w * offset)} ${n(cy - h * 0.02)}L${n(cx + w * offset * 0.3)} ${n(cy + h * 0.4)}`,
          stroke: '#b8892c',
          strokeWidth: Math.max(2, w * 0.016),
          opacity: 0.7,
          name: 'Cone waffle line',
        })),
        { d: circle(cx - w * 0.15, cy - h * 0.12, w * 0.14), fill: '#d37893', name: 'Ice cream scoop' },
        { d: circle(cx + w * 0.15, cy - h * 0.12, w * 0.14), fill: '#7ec8e3', name: 'Ice cream scoop' },
        { d: circle(cx, cy - h * 0.26, w * 0.15), fill: '#f6efe2', name: 'Ice cream scoop' },
        { d: `M${n(cx - w * 0.2)} ${n(cy - h * 0.06)}C${n(cx - w * 0.24)} ${n(cy + h * 0.02)} ${n(cx - w * 0.16)} ${n(cy + h * 0.04)} ${n(cx - w * 0.14)} ${n(cy - h * 0.04)}`, fill: '#d37893', opacity: 0.85, name: 'Ice cream drip' },
        { d: `${rounded(cx - w * 0.06, cy - h * 0.44, w * 0.02, h * 0.025, w * 0.008)} ${rounded(cx + w * 0.04, cy - h * 0.4, w * 0.02, h * 0.025, w * 0.008)} ${rounded(cx - w * 0.16, cy - h * 0.3, w * 0.02, h * 0.025, w * 0.008)}`, fill: '#c94c5b', name: 'Sprinkle' },
        { d: circle(cx, cy - h * 0.42, w * 0.05), fill: '#c94c5b', name: 'Cherry' },
        { d: `M${n(cx)} ${n(cy - h * 0.46)}C${n(cx + w * 0.02)} ${n(cy - h * 0.52)} ${n(cx + w * 0.08)} ${n(cy - h * 0.52)} ${n(cx + w * 0.1)} ${n(cy - h * 0.48)}`, stroke: '#4f7a5a', strokeWidth: Math.max(2.5, w * 0.018), name: 'Cherry stem' },
      ];
    case 'recordplayer':
      return [
        { d: rounded(cx - w * 0.48, cy - h * 0.26, w * 0.15, h * 0.42, w * 0.03), fill: '#4c4a45', name: 'Speaker' },
        { d: rounded(cx + w * 0.33, cy - h * 0.26, w * 0.15, h * 0.42, w * 0.03), fill: '#4c4a45', name: 'Speaker' },
        { d: `${circle(cx - w * 0.405, cy + h * 0.08, w * 0.05)} ${circle(cx + w * 0.405, cy + h * 0.08, w * 0.05)}`, fill: '#2c2119', name: 'Woofer' },
        { d: `${circle(cx - w * 0.405, cy - h * 0.14, w * 0.026)} ${circle(cx + w * 0.405, cy - h * 0.14, w * 0.026)}`, fill: '#8f8c86', name: 'Tweeter' },
        { d: rounded(cx - w * 0.28, cy - h * 0.3, w * 0.56, h * 0.6, w * 0.04), fill: '#8a5a3b', name: 'Turntable plinth' },
        { d: circle(cx - w * 0.05, cy + h * 0.02, w * 0.2), fill: '#2c2119', name: 'Turntable platter' },
        { d: circle(cx - w * 0.05, cy + h * 0.02, w * 0.18), fill: '#1b1d1b', name: 'Vinyl record' },
        { d: `${circle(cx - w * 0.05, cy + h * 0.02, w * 0.145)} ${circle(cx - w * 0.05, cy + h * 0.02, w * 0.115)}`, stroke: '#3a3731', strokeWidth: Math.max(1.5, w * 0.011), name: 'Vinyl groove' },
        { d: circle(cx - w * 0.05, cy + h * 0.02, w * 0.06), fill: '#d9ad3f', name: 'Record label' },
        { d: circle(cx - w * 0.05, cy + h * 0.02, w * 0.012), fill: '#f6f2e8', name: 'Record spindle' },
        { d: `M${n(cx + w * 0.2)} ${n(cy - h * 0.22)}L${n(cx + w * 0.02)} ${n(cy - h * 0.02)}L${n(cx - w * 0.06)} ${n(cy + h * 0.04)}`, stroke: '#c8c6bf', strokeWidth: Math.max(3.5, w * 0.026), name: 'Tonearm' },
        { d: circle(cx + w * 0.2, cy - h * 0.22, w * 0.028), fill: '#6d716c', name: 'Tonearm pivot' },
        { d: rounded(cx - w * 0.1, cy + h * 0.0, w * 0.06, h * 0.045, w * 0.015), fill: '#2c2119', name: 'Cartridge' },
        { d: `${rounded(cx + w * 0.14, cy + h * 0.16, w * 0.09, h * 0.05, w * 0.02)} ${rounded(cx + w * 0.14, cy + h * 0.24, w * 0.09, h * 0.05, w * 0.02)}`, fill: '#6d716c', name: 'Turntable control' },
      ];
    case 'controller':
      return [
        { d: `M${n(cx + w * 0.02)} ${n(cy - h * 0.26)}C${n(cx + w * 0.16)} ${n(cy - h * 0.4)} ${n(cx + w * 0.3)} ${n(cy - h * 0.34)} ${n(cx + w * 0.34)} ${n(cy - h * 0.2)}`, stroke: '#3a3731', strokeWidth: Math.max(2.5, w * 0.02), name: 'Controller cable' },
        { d: curvePath([
          { x: cx - w * 0.44, y: cy - h * 0.04 },
          { x: cx - w * 0.3, y: cy - h * 0.24 },
          { x: cx + w * 0.3, y: cy - h * 0.24 },
          { x: cx + w * 0.44, y: cy - h * 0.04 },
          { x: cx + w * 0.34, y: cy + h * 0.24 },
          { x: cx + w * 0.14, y: cy + h * 0.26 },
          { x: cx, y: cy + h * 0.12 },
          { x: cx - w * 0.14, y: cy + h * 0.26 },
          { x: cx - w * 0.34, y: cy + h * 0.24 },
        ]), fill: '#2c8c99', name: 'Controller body' },
        { d: ellipse(cx - w * 0.34, cy + h * 0.12, w * 0.1, h * 0.16, 0.42), fill: '#246b76', name: 'Controller left grip' },
        { d: ellipse(cx + w * 0.34, cy + h * 0.12, w * 0.1, h * 0.16, -0.42), fill: '#246b76', name: 'Controller right grip' },
        { d: `${rounded(cx - w * 0.045, cy - h * 0.14, w * 0.09, h * 0.24, w * 0.02)} ${rounded(cx - w * 0.12, cy - h * 0.045, w * 0.24, h * 0.09, w * 0.02)}`, fill: '#1b1d1b', name: 'Controller d-pad' },
        { d: `${circle(cx + w * 0.16, cy - h * 0.1, w * 0.045)} ${circle(cx + w * 0.26, cy - h * 0.02, w * 0.045)}`, fill: '#c94c5b', name: 'Controller button' },
        { d: `${circle(cx + w * 0.16, cy + h * 0.04, w * 0.045)} ${circle(cx + w * 0.26, cy - h * 0.18, w * 0.045)}`, fill: '#d9ad3f', name: 'Controller button' },
        { d: circle(cx - w * 0.2, cy + h * 0.02, w * 0.075), fill: '#1b1d1b', name: 'Controller joystick base' },
        { d: circle(cx - w * 0.2, cy + h * 0.02, w * 0.045), fill: '#3a3731', name: 'Controller joystick' },
        { d: `${rounded(cx - w * 0.05, cy + h * 0.12, w * 0.04, h * 0.02, h * 0.01)} ${rounded(cx + w * 0.01, cy + h * 0.12, w * 0.04, h * 0.02, h * 0.01)}`, fill: '#f6f2e8', opacity: 0.8, name: 'Controller menu pill' },
      ];
    case 'brunch':
      return [
        { d: circle(cx, cy, w * 0.42), fill: '#f6f2e8', name: 'Brunch plate' },
        { d: circle(cx, cy, w * 0.35), fill: '#faf3eb', name: 'Brunch plate well' },
        { d: `${ellipse(cx - w * 0.12, cy - h * 0.06, w * 0.13, h * 0.1, -0.2)} ${ellipse(cx + w * 0.1, cy + h * 0.08, w * 0.12, h * 0.09, 0.3)}`, fill: '#ffffff', name: 'Fried egg white' },
        { d: `${circle(cx - w * 0.12, cy - h * 0.06, w * 0.05)} ${circle(cx + w * 0.1, cy + h * 0.08, w * 0.045)}`, fill: '#e8b23a', name: 'Egg yolk' },
        { d: `M${n(cx + w * 0.02)} ${n(cy - h * 0.16)}C${n(cx + w * 0.18)} ${n(cy - h * 0.22)} ${n(cx + w * 0.24)} ${n(cy - h * 0.06)} ${n(cx + w * 0.1)} ${n(cy - h * 0.02)}C${n(cx + w * 0.04)} ${n(cy - h * 0.02)} ${n(cx)} ${n(cy - h * 0.08)} ${n(cx + w * 0.02)} ${n(cy - h * 0.16)}Z`, fill: '#d9ad3f', name: 'Croissant' },
        { d: circle(cx - w * 0.22, cy + h * 0.18, w * 0.075), fill: '#8a5a3b', name: 'Coffee' },
        { d: circle(cx - w * 0.22, cy + h * 0.18, w * 0.055), fill: '#3a2418', name: 'Coffee surface' },
        { d: `M${n(cx - w * 0.145)} ${n(cy + h * 0.16)}C${n(cx - w * 0.1)} ${n(cy + h * 0.14)} ${n(cx - w * 0.1)} ${n(cy + h * 0.22)} ${n(cx - w * 0.145)} ${n(cy + h * 0.2)}`, stroke: '#8a5a3b', strokeWidth: Math.max(3, w * 0.022), name: 'Coffee handle' },
        { d: circle(cx + w * 0.24, cy + h * 0.16, w * 0.06), fill: '#e8b23a', name: 'Juice' },
        { d: `M${n(cx + w * 0.26)} ${n(cy + h * 0.12)}L${n(cx + w * 0.31)} ${n(cy - h * 0.02)}`, stroke: '#c94c5b', strokeWidth: Math.max(2.5, w * 0.018), name: 'Straw' },
        { d: `M${n(cx - w * 0.02)} ${n(cy - h * 0.02)}L${n(cx + w * 0.22)} ${n(cy - h * 0.12)}M${n(cx + w * 0.22)} ${n(cy - h * 0.12)}L${n(cx + w * 0.26)} ${n(cy - h * 0.2)}`, stroke: '#8f8c86', strokeWidth: Math.max(3, w * 0.02), name: 'Table knife' },
        { d: `M${n(cx - w * 0.24)} ${n(cy - h * 0.16)}L${n(cx - w * 0.02)} ${n(cy - h * 0.24)}M${n(cx - w * 0.06)} ${n(cy - h * 0.2)}L${n(cx - w * 0.02)} ${n(cy - h * 0.24)}M${n(cx - w * 0.1)} ${n(cy - h * 0.22)}L${n(cx - w * 0.08)} ${n(cy - h * 0.28)}M${n(cx - w * 0.14)} ${n(cy - h * 0.24)}L${n(cx - w * 0.13)} ${n(cy - h * 0.3)}`, stroke: '#8f8c86', strokeWidth: Math.max(2.5, w * 0.018), name: 'Table fork' },
        { d: `${circle(cx + w * 0.02, cy + h * 0.2, w * 0.014)} ${circle(cx - w * 0.06, cy + h * 0.02, w * 0.012)} ${circle(cx + w * 0.16, cy + h * 0.02, w * 0.012)}`, fill: '#4f7a5a', name: 'Herb fleck' },
      ];
    case 'train':
      return [
        { d: rounded(cx - w * 0.48, cy + h * 0.3, w * 0.96, h * 0.035, h * 0.017), fill: '#3a3731', name: 'Train rail' },
        { d: poly([{ x: cx - w * 0.36, y: cy + h * 0.08 }, { x: cx - w * 0.47, y: cy + h * 0.28 }, { x: cx - w * 0.27, y: cy + h * 0.28 }]), fill: '#c94c5b', name: 'Train cowcatcher' },
        { d: rounded(cx + w * 0.1, cy - h * 0.22, w * 0.3, h * 0.38, w * 0.04), fill: '#2c2119', name: 'Train cab' },
        { d: rounded(cx + w * 0.16, cy - h * 0.15, w * 0.18, h * 0.13, w * 0.025), fill: '#7ec8e3', name: 'Train cab window' },
        { d: rounded(cx - w * 0.36, cy - h * 0.06, w * 0.52, h * 0.24, w * 0.11), fill: '#6e6b65', name: 'Train boiler' },
        { d: circle(cx - w * 0.35, cy + h * 0.06, w * 0.115), fill: '#4c4a45', name: 'Train smokebox' },
        { d: circle(cx - w * 0.35, cy + h * 0.06, w * 0.055), fill: '#d6d0c2', name: 'Train smokebox door' },
        { d: poly([{ x: cx - w * 0.245, y: cy - h * 0.06 }, { x: cx - w * 0.155, y: cy - h * 0.06 }, { x: cx - w * 0.125, y: cy - h * 0.26 }, { x: cx - w * 0.275, y: cy - h * 0.26 }]), fill: '#2c2119', name: 'Train chimney' },
        { d: ellipse(cx + w * 0.0, cy - h * 0.06, w * 0.065, h * 0.065), fill: '#c9a45c', name: 'Train steam dome' },
        { d: `M${n(cx - w * 0.2)} ${n(cy - h * 0.3)}C${n(cx - w * 0.34)} ${n(cy - h * 0.34)} ${n(cx - w * 0.3)} ${n(cy - h * 0.46)} ${n(cx - w * 0.18)} ${n(cy - h * 0.42)}`, stroke: '#d6d0c2', strokeWidth: Math.max(4, w * 0.05), opacity: 0.8, name: 'Train smoke' },
        { d: `${circle(cx - w * 0.1, cy - h * 0.42, w * 0.06)} ${circle(cx + w * 0.02, cy - h * 0.46, w * 0.04)}`, fill: '#e8e3d8', opacity: 0.7, name: 'Train smoke' },
        { d: `${circle(cx - w * 0.2, cy + h * 0.22, w * 0.085)} ${circle(cx + w * 0.0, cy + h * 0.22, w * 0.105)} ${circle(cx + w * 0.24, cy + h * 0.22, w * 0.105)}`, fill: '#2c2119', name: 'Train wheel' },
        { d: `${circle(cx - w * 0.2, cy + h * 0.22, w * 0.03)} ${circle(cx + w * 0.0, cy + h * 0.22, w * 0.035)} ${circle(cx + w * 0.24, cy + h * 0.22, w * 0.035)}`, fill: '#d6d0c2', name: 'Train wheel hub' },
        { d: `M${n(cx - w * 0.2)} ${n(cy + h * 0.22)}H${n(cx + w * 0.24)}`, stroke: '#8f8c86', strokeWidth: Math.max(3, w * 0.022), name: 'Train coupling rod' },
      ];
    case 'subway':
      return [
        { d: rounded(cx - w * 0.46, cy + h * 0.28, w * 0.92, h * 0.03, h * 0.015), fill: '#3a3731', name: 'Subway rail' },
        { d: rounded(cx - w * 0.42, cy - h * 0.26, w * 0.84, h * 0.1, w * 0.05), fill: '#4c4a45', name: 'Subway roof' },
        { d: rounded(cx - w * 0.44, cy - h * 0.18, w * 0.88, h * 0.44, w * 0.1), fill: '#c94c5b', name: 'Subway car' },
        { d: rounded(cx - w * 0.36, cy - h * 0.11, w * 0.22, h * 0.15, w * 0.03), fill: '#7ec8e3', name: 'Subway window' },
        { d: rounded(cx - w * 0.08, cy - h * 0.11, w * 0.22, h * 0.15, w * 0.03), fill: '#7ec8e3', name: 'Subway window' },
        { d: rounded(cx + w * 0.2, cy - h * 0.11, w * 0.18, h * 0.15, w * 0.03), fill: '#7ec8e3', name: 'Subway window' },
        { d: `${rounded(cx - w * 0.16, cy + h * 0.06, w * 0.12, h * 0.18, w * 0.025)} ${rounded(cx + w * 0.02, cy + h * 0.06, w * 0.12, h * 0.18, w * 0.025)}`, fill: '#2c2119', opacity: 0.75, name: 'Subway door' },
        { d: rounded(cx - w * 0.44, cy + h * 0.06, w * 0.1, h * 0.12, w * 0.035), fill: '#f6f2e8', name: 'Subway headlight' },
        { d: rounded(cx - w * 0.3, cy - h * 0.24, w * 0.16, h * 0.08, w * 0.02), fill: '#d9ad3f', name: 'Subway route sign' },
        { d: `${rounded(cx - w * 0.34, cy + h * 0.24, w * 0.22, h * 0.06, w * 0.03)} ${rounded(cx + w * 0.12, cy + h * 0.24, w * 0.22, h * 0.06, w * 0.03)}`, fill: '#2c2119', name: 'Subway bogie' },
        { d: `M${n(cx - w * 0.3)} ${n(cy + h * 0.34)}H${n(cx - w * 0.1)}M${n(cx + w * 0.1)} ${n(cy + h * 0.34)}H${n(cx + w * 0.3)}`, stroke: '#8f8c86', strokeWidth: Math.max(3, w * 0.02), name: 'Subway sleeper' },
      ];
    case 'skier':
      return [
        { d: `M${n(cx - w * 0.44)} ${n(cy + h * 0.36)}L${n(cx + w * 0.22)} ${n(cy + h * 0.24)}`, stroke: '#2c2119', strokeWidth: Math.max(5, w * 0.045), name: 'Skier far ski' },
        { d: `M${n(cx - w * 0.4)} ${n(cy + h * 0.28)}L${n(cx + w * 0.26)} ${n(cy + h * 0.16)}`, stroke: '#2c2119', strokeWidth: Math.max(5, w * 0.045), name: 'Skier near ski' },
        { d: `M${n(cx - w * 0.44)} ${n(cy + h * 0.36)}C${n(cx - w * 0.5)} ${n(cy + h * 0.32)} ${n(cx - w * 0.5)} ${n(cy + h * 0.26)} ${n(cx - w * 0.46)} ${n(cy + h * 0.24)}`, stroke: '#2c2119', strokeWidth: Math.max(4, w * 0.035), name: 'Skier ski tip' },
        { d: `M${n(cx - w * 0.4)} ${n(cy + h * 0.28)}C${n(cx - w * 0.46)} ${n(cy + h * 0.24)} ${n(cx - w * 0.46)} ${n(cy + h * 0.18)} ${n(cx - w * 0.42)} ${n(cy + h * 0.16)}`, stroke: '#2c2119', strokeWidth: Math.max(4, w * 0.035), name: 'Skier ski tip' },
        { d: `M${n(cx + w * 0.16)} ${n(cy - h * 0.02)}L${n(cx + w * 0.26)} ${n(cy + h * 0.3)}M${n(cx - w * 0.04)} ${n(cy - h * 0.1)}L${n(cx - w * 0.12)} ${n(cy + h * 0.24)}`, stroke: '#8f8c86', strokeWidth: Math.max(2.5, w * 0.016), name: 'Skier pole' },
        { d: `${ellipse(cx + w * 0.26, cy + h * 0.28, w * 0.025, h * 0.012)} ${ellipse(cx - w * 0.12, cy + h * 0.22, w * 0.025, h * 0.012)}`, fill: '#2c2119', name: 'Skier pole basket' },
        { d: `M${n(cx + w * 0.04)} ${n(cy + h * 0.02)}C${n(cx - w * 0.02)} ${n(cy + h * 0.12)} ${n(cx - w * 0.06)} ${n(cy + h * 0.18)} ${n(cx - w * 0.08)} ${n(cy + h * 0.24)}M${n(cx + w * 0.08)} ${n(cy + h * 0.0)}C${n(cx + w * 0.08)} ${n(cy + h * 0.12)} ${n(cx + w * 0.06)} ${n(cy + h * 0.18)} ${n(cx + w * 0.04)} ${n(cy + h * 0.26)}`, stroke: '#2c8c99', strokeWidth: Math.max(6, w * 0.07), name: 'Skier leg' },
        { d: `${rounded(cx - w * 0.13, cy + h * 0.22, w * 0.09, h * 0.055, w * 0.02)} ${rounded(cx + w * 0.0, cy + h * 0.24, w * 0.09, h * 0.055, w * 0.02)}`, fill: '#1b1d1b', name: 'Skier boot' },
        { d: `M${n(cx + w * 0.08)} ${n(cy + h * 0.02)}L${n(cx - w * 0.06)} ${n(cy - h * 0.2)}`, stroke: '#c94c5b', strokeWidth: Math.max(9, w * 0.11), name: 'Skier suit' },
        { d: `M${n(cx - w * 0.02)} ${n(cy - h * 0.16)}L${n(cx + w * 0.16)} ${n(cy - h * 0.04)}M${n(cx - w * 0.04)} ${n(cy - h * 0.14)}L${n(cx - w * 0.18)} ${n(cy - h * 0.06)}`, stroke: '#c94c5b', strokeWidth: Math.max(4, w * 0.045), name: 'Skier arm' },
        { d: circle(cx - w * 0.1, cy - h * 0.28, w * 0.085), fill: '#f6efe2', name: 'Skier head' },
        { d: `M${n(cx - w * 0.2)} ${n(cy - h * 0.29)}C${n(cx - w * 0.19)} ${n(cy - h * 0.42)} ${n(cx - w * 0.01)} ${n(cy - h * 0.42)} ${n(cx)} ${n(cy - h * 0.29)}Z`, fill: '#2f6b52', name: 'Skier helmet' },
        { d: rounded(cx - w * 0.19, cy - h * 0.31, w * 0.17, h * 0.06, h * 0.03), fill: '#1b1d1b', name: 'Skier goggles' },
        { d: `${circle(cx + w * 0.2, cy + h * 0.34, w * 0.07)} ${circle(cx + w * 0.32, cy + h * 0.28, w * 0.05)} ${circle(cx + w * 0.28, cy + h * 0.4, w * 0.04)}`, fill: '#f6f2e8', opacity: 0.85, name: 'Skier snow spray' },
      ];
    case 'climber':
      return [
        { d: poly([{ x: cx + w * 0.14, y: cy + h * 0.48 }, { x: cx + w * 0.1, y: cy - h * 0.14 }, { x: cx + w * 0.3, y: cy - h * 0.48 }, { x: cx + w * 0.5, y: cy - h * 0.48 }, { x: cx + w * 0.5, y: cy + h * 0.48 }]), fill: '#8a7f86', name: 'Climber rock wall' },
        { d: `M${n(cx + w * 0.24)} ${n(cy - h * 0.3)}L${n(cx + w * 0.34)} ${n(cy - h * 0.12)}L${n(cx + w * 0.28)} ${n(cy + h * 0.06)}M${n(cx + w * 0.4)} ${n(cy + h * 0.02)}L${n(cx + w * 0.46)} ${n(cy + h * 0.2)}`, stroke: '#5f5661', strokeWidth: Math.max(3, w * 0.022), opacity: 0.7, name: 'Climber crack' },
        { d: `${ellipse(cx + w * 0.2, cy - h * 0.4, w * 0.035, h * 0.02)} ${ellipse(cx + w * 0.36, cy - h * 0.2, w * 0.03, h * 0.018)} ${ellipse(cx + w * 0.26, cy + h * 0.14, w * 0.035, h * 0.02)} ${ellipse(cx + w * 0.42, cy + h * 0.34, w * 0.03, h * 0.018)}`, fill: '#d9ad3f', name: 'Climber hold' },
        { d: `M${n(cx - w * 0.02)} ${n(cy + h * 0.06)}C${n(cx - w * 0.16)} ${n(cy + h * 0.16)} ${n(cx - w * 0.28)} ${n(cy + h * 0.3)} ${n(cx - w * 0.34)} ${n(cy + h * 0.46)}`, stroke: '#e8b23a', strokeWidth: Math.max(3, w * 0.026), name: 'Climber rope' },
        { d: `M${n(cx + w * 0.02)} ${n(cy + h * 0.02)}L${n(cx - w * 0.06)} ${n(cy + h * 0.2)}L${n(cx + w * 0.06)} ${n(cy + h * 0.3)}M${n(cx + w * 0.06)} ${n(cy + h * 0.0)}L${n(cx + w * 0.2)} ${n(cy + h * 0.1)}L${n(cx + w * 0.24)} ${n(cy + h * 0.26)}`, stroke: '#2c8c99', strokeWidth: Math.max(6, w * 0.06), name: 'Climber leg' },
        { d: `${rounded(cx - w * 0.1, cy + h * 0.18, w * 0.08, h * 0.045, w * 0.02)} ${rounded(cx + w * 0.2, cy + h * 0.24, w * 0.08, h * 0.045, w * 0.02)}`, fill: '#c94c5b', name: 'Climber shoe' },
        { d: `M${n(cx + w * 0.04)} ${n(cy - h * 0.02)}L${n(cx - w * 0.02)} ${n(cy - h * 0.22)}`, stroke: '#c94c5b', strokeWidth: Math.max(8, w * 0.095), name: 'Climber shirt' },
        { d: rounded(cx - w * 0.04, cy - h * 0.06, w * 0.12, h * 0.06, w * 0.025), fill: '#2c2119', name: 'Climber harness' },
        { d: circle(cx + w * 0.06, cy - h * 0.02, w * 0.022), fill: '#d9ad3f', name: 'Climber carabiner' },
        { d: `M${n(cx - w * 0.04)} ${n(cy - h * 0.18)}L${n(cx - w * 0.2)} ${n(cy - h * 0.3)}M${n(cx)} ${n(cy - h * 0.2)}L${n(cx + w * 0.18)} ${n(cy - h * 0.4)}`, stroke: '#f6efe2', strokeWidth: Math.max(4, w * 0.045), name: 'Climber arm' },
        { d: circle(cx - w * 0.06, cy - h * 0.3, w * 0.075), fill: '#f6efe2', name: 'Climber head' },
        { d: `M${n(cx - w * 0.145)} ${n(cy - h * 0.31)}C${n(cx - w * 0.14)} ${n(cy - h * 0.43)} ${n(cx + w * 0.02)} ${n(cy - h * 0.43)} ${n(cx + w * 0.025)} ${n(cy - h * 0.31)}Z`, fill: '#2f6b52', name: 'Climber helmet' },
        { d: circle(cx - w * 0.085, cy - h * 0.29, w * 0.014), fill: '#2c2119', name: 'Climber eye' },
      ];
    case 'workbench':
      return [
        { d: rounded(cx - w * 0.36, cy - h * 0.42, w * 0.72, h * 0.035, h * 0.017), fill: '#7b4a2f', name: 'Workbench tool rail' },
        { d: `M${n(cx - w * 0.26)} ${n(cy - h * 0.38)}L${n(cx - w * 0.26)} ${n(cy - h * 0.26)}`, stroke: '#4c4a45', strokeWidth: Math.max(3, w * 0.024), name: 'Workbench hammer handle' },
        { d: rounded(cx - w * 0.34, cy - h * 0.28, w * 0.16, h * 0.06, w * 0.02), fill: '#4c4a45', name: 'Workbench hammer head' },
        { d: `M${n(cx - w * 0.28)} ${n(cy - h * 0.22)}C${n(cx - w * 0.24)} ${n(cy - h * 0.16)} ${n(cx - w * 0.3)} ${n(cy - h * 0.14)} ${n(cx - w * 0.32)} ${n(cy - h * 0.19)}`, stroke: '#4c4a45', strokeWidth: Math.max(3, w * 0.022), name: 'Workbench hammer claw' },
        { d: poly([{ x: cx + w * 0.02, y: cy - h * 0.38 }, { x: cx + w * 0.24, y: cy - h * 0.3 }, { x: cx + w * 0.02, y: cy - h * 0.26 }]), fill: '#a8b3bb', name: 'Workbench saw blade' },
        { d: `M${n(cx - w * 0.02)} ${n(cy - h * 0.32)}C${n(cx - w * 0.1)} ${n(cy - h * 0.24)} ${n(cx - w * 0.04)} ${n(cy - h * 0.18)} ${n(cx + w * 0.02)} ${n(cy - h * 0.26)}`, stroke: '#8a5a3b', strokeWidth: Math.max(4, w * 0.035), name: 'Workbench saw handle' },
        { d: rounded(cx - w * 0.46, cy - h * 0.08, w * 0.92, h * 0.1, w * 0.03), fill: '#a7653d', name: 'Workbench top' },
        { d: rounded(cx - w * 0.4, cy + h * 0.02, w * 0.8, h * 0.05, w * 0.02), fill: '#8a5a3b', name: 'Workbench apron' },
        { d: poly([{ x: cx - w * 0.5, y: cy - h * 0.14 }, { x: cx - w * 0.36, y: cy - h * 0.14 }, { x: cx - w * 0.36, y: cy - h * 0.02 }, { x: cx - w * 0.5, y: cy - h * 0.02 }]), fill: '#4c4a45', name: 'Workbench vise' },
        { d: circle(cx - w * 0.43, cy + h * 0.0, w * 0.028), fill: '#8f8c86', name: 'Workbench vise screw' },
        { d: `${rounded(cx - w * 0.36, cy + h * 0.07, w * 0.08, h * 0.36, w * 0.02)} ${rounded(cx + w * 0.28, cy + h * 0.07, w * 0.08, h * 0.36, w * 0.02)}`, fill: '#8a5a3b', name: 'Workbench leg' },
        { d: rounded(cx - w * 0.3, cy + h * 0.28, w * 0.56, h * 0.04, w * 0.02), fill: '#7b4a2f', name: 'Workbench stretcher' },
        { d: `M${n(cx - w * 0.1)} ${n(cy - h * 0.04)}C${n(cx)} ${n(cy - h * 0.1)} ${n(cx + w * 0.1)} ${n(cy - h * 0.02)} ${n(cx + w * 0.2)} ${n(cy - h * 0.06)}`, stroke: '#d8b07a', strokeWidth: Math.max(2.5, w * 0.018), opacity: 0.8, name: 'Workbench wood shaving' },
      ];
    case 'sandal': {
      const foot = (fx: number, fy: number, tilt: number): VectorShape[] => {
        const cos = Math.cos(tilt);
        const sin = Math.sin(tilt);
        const at = (dx: number, dy: number) => ({ x: fx + dx * cos - dy * sin, y: fy + dx * sin + dy * cos });
        const sole = curvePath([
          at(0, -h * 0.3),
          at(w * 0.1, -h * 0.19),
          at(w * 0.072, h * 0.02),
          at(w * 0.085, h * 0.22),
          at(0, h * 0.3),
          at(-w * 0.085, h * 0.22),
          at(-w * 0.072, h * 0.02),
          at(-w * 0.1, -h * 0.19),
        ]);
        return [
          { d: `M${n(at(-w * 0.07, h * 0.26).x)} ${n(at(-w * 0.07, h * 0.26).y)}L${n(at(w * 0.07, h * 0.26).x)} ${n(at(w * 0.07, h * 0.26).y)}`, stroke: '#7b4a2f', strokeWidth: Math.max(3, w * 0.022), opacity: 0.6, name: 'Sandal heel edge' },
          { d: sole, fill: '#e8b23a', name: 'Sandal sole' },
          { d: curvePath([at(-w * 0.075, -h * 0.22), at(0, -h * 0.27), at(w * 0.075, -h * 0.22)], false), stroke: '#b46a3c', strokeWidth: Math.max(2.5, w * 0.018), name: 'Sandal toe band' },
          { d: `M${n(at(-w * 0.09, -h * 0.1).x)} ${n(at(-w * 0.09, -h * 0.1).y)}L${n(at(w * 0.09, -h * 0.02).x)} ${n(at(w * 0.09, -h * 0.02).y)}`, stroke: '#c94c5b', strokeWidth: Math.max(5, w * 0.038), name: 'Sandal strap' },
          { d: `M${n(at(w * 0.09, -h * 0.12).x)} ${n(at(w * 0.09, -h * 0.12).y)}L${n(at(-w * 0.09, -h * 0.04).x)} ${n(at(-w * 0.09, -h * 0.04).y)}`, stroke: '#c94c5b', strokeWidth: Math.max(5, w * 0.038), name: 'Sandal strap' },
          { d: `M${n(at(0, -h * 0.24).x)} ${n(at(0, -h * 0.24).y)}L${n(at(0, h * 0.04).x)} ${n(at(0, h * 0.04).y)}`, stroke: '#2c2119', strokeWidth: Math.max(3, w * 0.02), opacity: 0.65, name: 'Sandal thong' },
          { d: circle(at(w * 0.085, h * 0.0).x, at(w * 0.085, h * 0.0).y, w * 0.018), fill: '#2c2119', name: 'Sandal buckle' },
        ];
      };
      return [
        { d: `M${n(cx - w * 0.44)} ${n(cy + h * 0.34)}C${n(cx - w * 0.18)} ${n(cy + h * 0.44)} ${n(cx + w * 0.2)} ${n(cy + h * 0.44)} ${n(cx + w * 0.44)} ${n(cy + h * 0.34)}`, stroke: '#c9a45c', strokeWidth: Math.max(3, w * 0.02), opacity: 0.5, name: 'Sandal sand' },
        ...foot(cx - w * 0.17, cy + h * 0.0, -0.1),
        ...foot(cx + w * 0.17, cy + h * 0.0, 0.1),
        { d: `M${n(cx + w * 0.36)} ${n(cy - h * 0.32)}C${n(cx + w * 0.47)} ${n(cy - h * 0.37)} ${n(cx + w * 0.5)} ${n(cy - h * 0.24)} ${n(cx + w * 0.4)} ${n(cy - h * 0.19)}C${n(cx + w * 0.37)} ${n(cy - h * 0.15)} ${n(cx + w * 0.32)} ${n(cy - h * 0.26)} ${n(cx + w * 0.36)} ${n(cy - h * 0.32)}Z`, fill: '#d37893', name: 'Seashell' },
        { d: `M${n(cx + w * 0.38)} ${n(cy - h * 0.3)}L${n(cx + w * 0.42)} ${n(cy - h * 0.22)}M${n(cx + w * 0.41)} ${n(cy - h * 0.32)}L${n(cx + w * 0.44)} ${n(cy - h * 0.23)}M${n(cx + w * 0.44)} ${n(cy - h * 0.31)}L${n(cx + w * 0.45)} ${n(cy - h * 0.23)}`, stroke: '#8a5a3b', strokeWidth: Math.max(1.5, w * 0.011), opacity: 0.7, name: 'Seashell ridge' },
        { d: star(cx - w * 0.4, cy - h * 0.28, w * 0.08, w * 0.036, 5), fill: '#c94c5b', opacity: 0.9, name: 'Starfish' },
      ];
    }
    case 'penguin':
      return [
        { d: ellipse(cx, cy + h * 0.47, w * 0.3, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Penguin shadow' },
        { d: ellipse(cx - w * 0.13, cy + h * 0.43, w * 0.1, h * 0.04), fill: '#d9ad3f', name: 'Penguin far foot' },
        { d: ellipse(cx + w * 0.13, cy + h * 0.43, w * 0.1, h * 0.04), fill: '#d9ad3f', name: 'Penguin near foot' },
        { d: ellipse(cx - w * 0.27, cy + h * 0.05, w * 0.055, h * 0.19, 0.18), fill: '#2b2f2b', name: 'Penguin far flipper' },
        { d: ellipse(cx + w * 0.27, cy + h * 0.05, w * 0.055, h * 0.19, -0.18), fill: '#2b2f2b', name: 'Penguin near flipper' },
        { d: ellipse(cx, cy + h * 0.1, w * 0.25, h * 0.34), fill: '#1b1d1b', name: 'Penguin body' },
        { d: ellipse(cx, cy + h * 0.14, w * 0.17, h * 0.27), fill: '#f6f2e8', name: 'Penguin belly' },
        { d: circle(cx, cy - h * 0.28, w * 0.17), fill: '#1b1d1b', name: 'Penguin head' },
        { d: ellipse(cx + w * 0.02, cy - h * 0.25, w * 0.11, h * 0.085), fill: '#f6f2e8', opacity: 0.92, name: 'Penguin face' },
        { d: poly([{ x: cx + w * 0.05, y: cy - h * 0.25 }, { x: cx + w * 0.19, y: cy - h * 0.21 }, { x: cx + w * 0.05, y: cy - h * 0.17 }]), fill: '#d9ad3f', name: 'Penguin beak' },
        { d: `${circle(cx - w * 0.05, cy - h * 0.32, w * 0.026)} ${circle(cx + w * 0.07, cy - h * 0.32, w * 0.026)}`, fill: '#1b1d1b', name: 'Penguin eye' },
        { d: ellipse(cx + w * 0.38, cy + h * 0.29, w * 0.075, h * 0.11), fill: '#3a3731', name: 'Penguin chick body' },
        { d: ellipse(cx + w * 0.38, cy + h * 0.31, w * 0.05, h * 0.07), fill: '#e8e3d8', name: 'Penguin chick belly' },
        { d: circle(cx + w * 0.38, cy + h * 0.15, w * 0.052), fill: '#3a3731', name: 'Penguin chick head' },
        { d: poly([{ x: cx + w * 0.41, y: cy + h * 0.14 }, { x: cx + w * 0.47, y: cy + h * 0.16 }, { x: cx + w * 0.41, y: cy + h * 0.18 }]), fill: '#d9ad3f', name: 'Penguin chick beak' },
      ];
    case 'camel':
      return [
        { d: ellipse(cx, cy + h * 0.48, w * 0.32, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Camel shadow' },
        { d: rounded(cx - w * 0.22, cy + h * 0.08, w * 0.065, h * 0.38, w * 0.03), fill: '#a7653d', name: 'Camel far hind leg' },
        { d: rounded(cx + w * 0.11, cy + h * 0.08, w * 0.065, h * 0.38, w * 0.03), fill: '#a7653d', name: 'Camel far front leg' },
        { d: `M${n(cx - w * 0.29)} ${n(cy - h * 0.02)}C${n(cx - w * 0.42)} ${n(cy + h * 0.06)} ${n(cx - w * 0.4)} ${n(cy + h * 0.2)} ${n(cx - w * 0.34)} ${n(cy + h * 0.27)}`, stroke: '#8a5a3b', strokeWidth: Math.max(3, w * 0.024), name: 'Camel tail' },
        { d: ellipse(cx - w * 0.05, cy + h * 0.02, w * 0.27, h * 0.13), fill: '#c9975a', name: 'Camel body' },
        { d: `M${n(cx - w * 0.22)} ${n(cy - h * 0.02)}C${n(cx - w * 0.2)} ${n(cy - h * 0.26)} ${n(cx - w * 0.04)} ${n(cy - h * 0.26)} ${n(cx - w * 0.02)} ${n(cy - h * 0.02)}Z`, fill: '#c9975a', name: 'Camel hind hump' },
        { d: `M${n(cx + w * 0.02)} ${n(cy - h * 0.02)}C${n(cx + w * 0.04)} ${n(cy - h * 0.24)} ${n(cx + w * 0.19)} ${n(cy - h * 0.24)} ${n(cx + w * 0.21)} ${n(cy - h * 0.02)}Z`, fill: '#c9975a', name: 'Camel front hump' },
        { d: poly([{ x: cx + w * 0.15, y: cy + h * 0.05 }, { x: cx + w * 0.27, y: cy - h * 0.01 }, { x: cx + w * 0.35, y: cy - h * 0.33 }, { x: cx + w * 0.27, y: cy - h * 0.3 }]), fill: '#c9975a', name: 'Camel neck' },
        { d: `M${n(cx + w * 0.26)} ${n(cy - h * 0.3)}C${n(cx + w * 0.2)} ${n(cy - h * 0.22)} ${n(cx + w * 0.18)} ${n(cy - h * 0.1)} ${n(cx + w * 0.17)} ${n(cy + h * 0.02)}`, stroke: '#8a5a3b', strokeWidth: Math.max(3, w * 0.028), name: 'Camel mane' },
        { d: ellipse(cx + w * 0.34, cy - h * 0.37, w * 0.085, h * 0.052, 0.32), fill: '#c9975a', name: 'Camel head' },
        { d: `M${n(cx + w * 0.4)} ${n(cy - h * 0.4)}C${n(cx + w * 0.49)} ${n(cy - h * 0.38)} ${n(cx + w * 0.48)} ${n(cy - h * 0.3)} ${n(cx + w * 0.41)} ${n(cy - h * 0.31)}Z`, fill: '#b8823f', name: 'Camel muzzle' },
        { d: poly([{ x: cx + w * 0.29, y: cy - h * 0.42 }, { x: cx + w * 0.3, y: cy - h * 0.5 }, { x: cx + w * 0.35, y: cy - h * 0.42 }]), fill: '#b8823f', name: 'Camel ear' },
        { d: circle(cx + w * 0.35, cy - h * 0.39, w * 0.015), fill: '#2c2119', name: 'Camel eye' },
        { d: rounded(cx - w * 0.16, cy + h * 0.14, w * 0.075, h * 0.33, w * 0.035), fill: '#c9975a', name: 'Camel near hind leg' },
        { d: rounded(cx + w * 0.16, cy + h * 0.14, w * 0.075, h * 0.33, w * 0.035), fill: '#c9975a', name: 'Camel near front leg' },
        { d: `${rounded(cx - w * 0.175, cy + h * 0.43, w * 0.095, h * 0.05, h * 0.022)} ${rounded(cx + w * 0.145, cy + h * 0.43, w * 0.095, h * 0.05, h * 0.022)}`, fill: '#7b4a2f', name: 'Camel hoof' },
        { d: rounded(cx - w * 0.13, cy - h * 0.13, w * 0.26, h * 0.08, w * 0.03), fill: '#c94c5b', opacity: 0.85, name: 'Camel saddle blanket' },
        { d: `M${n(cx - w * 0.01)} ${n(cy - h * 0.17)}V${n(cy + h * 0.04)}M${n(cx - w * 0.11)} ${n(cy - h * 0.06)}H${n(cx + w * 0.09)}`, stroke: '#8a5a3b', strokeWidth: Math.max(2, w * 0.015), name: 'Camel saddle girth' },
      ];
    case 'volcano':
      return [
        { d: poly([{ x: cx - w * 0.5, y: cy + h * 0.44 }, { x: cx - w * 0.19, y: cy + h * 0.04 }, { x: cx + w * 0.19, y: cy + h * 0.04 }, { x: cx + w * 0.5, y: cy + h * 0.44 }]), fill: '#6b5568', opacity: 0.5, name: 'Volcano far slope' },
        { d: poly([{ x: cx - w * 0.46, y: cy + h * 0.44 }, { x: cx - w * 0.15, y: cy - h * 0.14 }, { x: cx + w * 0.15, y: cy - h * 0.14 }, { x: cx + w * 0.46, y: cy + h * 0.44 }]), fill: '#4a3a4a', name: 'Volcano cone' },
        { d: `M${n(cx - w * 0.46)} ${n(cy + h * 0.44)}C${n(cx - w * 0.2)} ${n(cy + h * 0.3)} ${n(cx + w * 0.2)} ${n(cy + h * 0.3)} ${n(cx + w * 0.46)} ${n(cy + h * 0.44)}Z`, fill: '#3a2e3c', name: 'Volcano foot' },
        { d: ellipse(cx, cy - h * 0.14, w * 0.15, h * 0.038), fill: '#241d26', name: 'Volcano crater' },
        { d: ellipse(cx, cy - h * 0.15, w * 0.11, h * 0.026), fill: '#e8703a', name: 'Volcano lava pool' },
        { d: `M${n(cx - w * 0.06)} ${n(cy - h * 0.13)}C${n(cx - w * 0.13)} ${n(cy - h * 0.02)} ${n(cx - w * 0.16)} ${n(cy + h * 0.08)} ${n(cx - w * 0.21)} ${n(cy + h * 0.24)}`, stroke: '#e8703a', strokeWidth: Math.max(4, w * 0.034), name: 'Volcano lava flow' },
        { d: `M${n(cx + w * 0.05)} ${n(cy - h * 0.13)}C${n(cx + w * 0.11)} ${n(cy - h * 0.01)} ${n(cx + w * 0.16)} ${n(cy + h * 0.1)} ${n(cx + w * 0.2)} ${n(cy + h * 0.3)}`, stroke: '#d9ad3f', strokeWidth: Math.max(4, w * 0.028), name: 'Volcano lava flow' },
        { d: `${circle(cx - w * 0.04, cy - h * 0.26, w * 0.085)} ${circle(cx + w * 0.09, cy - h * 0.34, w * 0.07)} ${circle(cx - w * 0.12, cy - h * 0.4, w * 0.06)}`, fill: '#8f8c86', opacity: 0.55, name: 'Volcano smoke' },
        { d: `${circle(cx + w * 0.22, cy - h * 0.2, w * 0.018)} ${circle(cx - w * 0.24, cy - h * 0.16, w * 0.014)} ${circle(cx + w * 0.02, cy - h * 0.44, w * 0.016)}`, fill: '#e8703a', name: 'Volcano ember' },
      ];
    case 'anchor':
      return [
        { d: ring(cx, cy - h * 0.37, w * 0.075, w * 0.043), fill: '#2c2119', fillRule: 'evenodd', name: 'Anchor ring' },
        { d: rounded(cx - w * 0.022, cy - h * 0.31, w * 0.044, h * 0.56, w * 0.02), fill: '#2c2119', name: 'Anchor shank' },
        { d: rounded(cx - w * 0.17, cy - h * 0.22, w * 0.34, h * 0.045, h * 0.022), fill: '#2c2119', name: 'Anchor stock' },
        { d: `M${n(cx)} ${n(cy + h * 0.18)}C${n(cx - w * 0.25)} ${n(cy + h * 0.18)} ${n(cx - w * 0.33)} ${n(cy + h * 0.04)} ${n(cx - w * 0.3)} ${n(cy - h * 0.07)}`, stroke: '#2c2119', strokeWidth: Math.max(5, w * 0.05), name: 'Anchor arm' },
        { d: `M${n(cx)} ${n(cy + h * 0.18)}C${n(cx + w * 0.25)} ${n(cy + h * 0.18)} ${n(cx + w * 0.33)} ${n(cy + h * 0.04)} ${n(cx + w * 0.3)} ${n(cy - h * 0.07)}`, stroke: '#2c2119', strokeWidth: Math.max(5, w * 0.05), name: 'Anchor arm' },
        { d: poly([{ x: cx - w * 0.37, y: cy - h * 0.05 }, { x: cx - w * 0.29, y: cy - h * 0.2 }, { x: cx - w * 0.23, y: cy - h * 0.04 }]), fill: '#2c2119', name: 'Anchor fluke' },
        { d: poly([{ x: cx + w * 0.37, y: cy - h * 0.05 }, { x: cx + w * 0.29, y: cy - h * 0.2 }, { x: cx + w * 0.23, y: cy - h * 0.04 }]), fill: '#2c2119', name: 'Anchor fluke' },
        { d: poly([{ x: cx - w * 0.05, y: cy + h * 0.16 }, { x: cx + w * 0.05, y: cy + h * 0.16 }, { x: cx, y: cy + h * 0.28 }]), fill: '#2c2119', name: 'Anchor crown' },
        { d: `M${n(cx - w * 0.4)} ${n(cy + h * 0.3)}C${n(cx - w * 0.14)} ${n(cy + h * 0.42)} ${n(cx + w * 0.16)} ${n(cy + h * 0.32)} ${n(cx + w * 0.4)} ${n(cy + h * 0.42)}`, stroke: '#b8823f', strokeWidth: Math.max(3, w * 0.026), name: 'Anchor rope' },
        { d: `M${n(cx - w * 0.07)} ${n(cy + h * 0.02)}L${n(cx + w * 0.07)} ${n(cy + h * 0.06)}M${n(cx - w * 0.07)} ${n(cy + h * 0.08)}L${n(cx + w * 0.07)} ${n(cy + h * 0.12)}`, stroke: '#c9975a', strokeWidth: Math.max(3, w * 0.024), name: 'Anchor rope wrap' },
        { d: star(cx + w * 0.33, cy + h * 0.2, w * 0.1, w * 0.045, 5), fill: '#c94c5b', name: 'Starfish' },
        { d: star(cx - w * 0.34, cy + h * 0.14, w * 0.07, w * 0.032, 5), fill: '#d9ad3f', opacity: 0.85, name: 'Starfish' },
      ];
    case 'telephone':
      return [
        { d: ellipse(cx, cy + h * 0.44, w * 0.34, h * 0.04), fill: '#2c2119', opacity: 0.12, name: 'Telephone shadow' },
        { d: rounded(cx - w * 0.34, cy - h * 0.04, w * 0.68, h * 0.42, w * 0.07), fill: '#1b1d1b', name: 'Telephone base' },
        { d: rounded(cx - w * 0.3, cy - h * 0.12, w * 0.08, h * 0.12, w * 0.03), fill: '#2b2f2b', name: 'Telephone cradle' },
        { d: rounded(cx + w * 0.22, cy - h * 0.12, w * 0.08, h * 0.12, w * 0.03), fill: '#2b2f2b', name: 'Telephone cradle' },
        { d: rounded(cx - w * 0.25, cy - h * 0.22, w * 0.5, h * 0.09, h * 0.045), fill: '#2c2f2c', name: 'Telephone handset' },
        { d: `${ellipse(cx - w * 0.29, cy - h * 0.18, w * 0.085, h * 0.075)} ${ellipse(cx + w * 0.29, cy - h * 0.18, w * 0.085, h * 0.075)}`, fill: '#1b1d1b', name: 'Telephone earpiece' },
        { d: circle(cx, cy + h * 0.16, w * 0.16), fill: '#f6f2e8', name: 'Telephone dial' },
        { d: circle(cx, cy + h * 0.16, w * 0.055), fill: '#1b1d1b', name: 'Telephone dial center' },
        ...Array.from({ length: 9 }, (_, index) => {
          const angle = -1.2 - (index / 8) * 3.0;
          return {
            d: circle(cx + Math.cos(angle) * w * 0.115, cy + h * 0.16 + Math.sin(angle) * h * 0.115, w * 0.021),
            fill: '#2c2119',
            name: 'Telephone finger hole',
          };
        }),
        { d: `M${n(cx + w * 0.34)} ${n(cy + h * 0.3)}C${n(cx + w * 0.48)} ${n(cy + h * 0.34)} ${n(cx + w * 0.44)} ${n(cy + h * 0.46)} ${n(cx + w * 0.3)} ${n(cy + h * 0.44)}`, stroke: '#3a3731', strokeWidth: Math.max(2.5, w * 0.02), name: 'Telephone cord' },
      ];
    case 'turbine': {
      const rotor = (bx: number, by: number, scale: number, spin: number, tone: string): VectorShape[] => {
        const reach = w * 0.28 * scale;
        return [0, 1, 2].map((index) => {
          const angle = spin + (index * TAU) / 3;
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          const point = (along: number, side: number) => ({
            x: bx + cos * reach * along - sin * side,
            y: by + sin * reach * along + cos * side,
          });
          return {
            d: poly([point(0.06, w * 0.05 * scale), point(1, w * 0.013 * scale), point(1, -w * 0.013 * scale), point(0.06, -w * 0.05 * scale)]),
            fill: tone,
            name: 'Turbine blade',
          };
        });
      };
      return [
        { d: `M${n(cx - w * 0.5)} ${n(cy + h * 0.46)}C${n(cx - w * 0.18)} ${n(cy + h * 0.28)} ${n(cx + w * 0.22)} ${n(cy + h * 0.28)} ${n(cx + w * 0.5)} ${n(cy + h * 0.46)}Z`, fill: '#4f7a4a', opacity: 0.55, name: 'Turbine hill' },
        { d: poly([{ x: cx - w * 0.085, y: cy + h * 0.42 }, { x: cx - w * 0.055, y: cy + h * 0.42 }, { x: cx - w * 0.038, y: cy + h * 0.02 }, { x: cx - w * 0.052, y: cy + h * 0.02 }]), fill: '#d6d0c2', name: 'Turbine far tower' },
        ...rotor(cx - w * 0.045, cy, 0.42, 0.5, '#d6d0c2'),
        { d: poly([{ x: cx - w * 0.055, y: cy + h * 0.44 }, { x: cx + w * 0.055, y: cy + h * 0.44 }, { x: cx + w * 0.019, y: cy - h * 0.18 }, { x: cx - w * 0.019, y: cy - h * 0.18 }]), fill: '#f6f2e8', name: 'Turbine tower' },
        ...rotor(cx, cy - h * 0.2, 1, -0.35, '#f6f2e8'),
        { d: rounded(cx - w * 0.055, cy - h * 0.25, w * 0.11, h * 0.06, w * 0.03), fill: '#d6d0c2', name: 'Turbine nacelle' },
        { d: circle(cx, cy - h * 0.2, w * 0.038), fill: '#2c2119', name: 'Turbine hub' },
      ];
    }
    default: {
      const spec = SUBJECT_SPECS[motif];
      if (spec) return buildSubject(spec, String(motif), cx, cy, size, rng);
      // Unknown subjects still deserve a deliberate mark. Three abstract
      // constructions, chosen deterministically from the seed, stop unrelated
      // prompts from producing the same circle-and-cone placeholder.
      const variant = Math.floor(rng() * 3);
      if (variant === 1) {
        return [
          { d: ring(cx, cy, w * 0.42, w * 0.375), fill: '#2f6b52', fillRule: 'evenodd' },
          { d: `M${n(cx - w * 0.26)} ${n(cy + h * 0.18)}C${n(cx - w * 0.1)} ${n(cy - h * 0.22)} ${n(cx + w * 0.24)} ${n(cy - h * 0.2)} ${n(cx + w * 0.3)} ${n(cy + h * 0.12)}`, stroke: '#d9ad3f', strokeWidth: Math.max(4, w * 0.05), name: 'Abstract arc' },
          { d: circle(cx + w * 0.1, cy - h * 0.04, w * 0.14), fill: '#c94c5b' },
          { d: circle(cx + w * 0.1, cy - h * 0.04, w * 0.055), fill: '#f6f2e8' },
        ];
      }
      if (variant === 2) {
        return [
          ...Array.from({ length: 6 }, (_, index) => ({
            d: ellipse(cx + Math.cos((index / 6) * TAU) * w * 0.2, cy + Math.sin((index / 6) * TAU) * h * 0.2, w * 0.16, h * 0.09, (index / 6) * TAU),
            fill: index % 2 ? '#2f6b52' : '#d9ad3f',
            opacity: 0.85,
            name: 'Abstract petal',
          })),
          { d: circle(cx, cy, w * 0.11), fill: '#1b1d1b' },
        ];
      }
      return [
        { d: circle(cx - w * 0.13, cy - h * 0.14, w * 0.28), fill: '#2f6b52' },
        { d: circle(cx + w * 0.2, cy + h * 0.08, w * 0.19), fill: '#d9ad3f', opacity: 0.9 },
        { d: circle(cx + w * 0.2, cy + h * 0.08, w * 0.1), fill: '#f6f2e8' },
        { d: rounded(cx - w * 0.42, cy + h * 0.2, w * 0.56, h * 0.035, h * 0.017), fill: '#1b1d1b' },
        { d: poly([{ x: cx + w * 0.03, y: cy + h * 0.34 }, { x: cx + w * 0.22, y: cy + h * 0.14 }, { x: cx + w * 0.3, y: cy + h * 0.34 }]), fill: '#c94c5b' },
      ];
    }
  }
}

function ring(cx: number, cy: number, outer: number, inner: number): string {
  return `${circle(cx, cy, outer)} ${circle(cx, cy, inner)}`;
}

function drawTile(motif: Motif, cx: number, cy: number, size: number, color: string, rng: Rng): VectorShape[] {
  return silhouette(motif, cx, cy, size, rng)
    .filter((shape) => !/stem/i.test(shape.name ?? ''))
    .filter((shape) => Boolean(shape.fill || shape.stroke))
    .map((shape) => ({
      ...shape,
      // Stroke-only rays must stay stroke-only. Giving them a fill produced
      // invisible two-point "shapes" and bloated every pattern layer.
      // Wings are cream on cream in a pattern cell; paint them with the tile
      // colour so the bee reads as a bee instead of a striped fish.
      fill: shape.fill
        ? (shape.fill === '#1b1d1b' || shape.fill === '#191b19' || /wing/i.test(shape.name ?? '') ? color : shape.fill)
        : undefined,
    }));
}


function mixHex(a: string, b: string, amount: number): string {
  const parse = (value: string) => {
    const clean = value.replace('#', '');
    return [0, 2, 4].map((index) => parseInt(clean.slice(index, index + 2), 16));
  };
  const ca = parse(a);
  const cb = parse(b);
  return `#${ca.map((channel, index) => Math.round(channel + (cb[index] - channel) * amount).toString(16).padStart(2, '0')).join('')}`;
}

function leaf(cx: number, cy: number, length: number, width: number, angle: number): string {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const tipX = cx + cos * length;
  const tipY = cy + sin * length;
  const sideX = -sin * width;
  const sideY = cos * width;
  return `M${n(cx)} ${n(cy)}C${n(cx + cos * length * 0.28 + sideX)} ${n(cy + sin * length * 0.28 + sideY)} ${n(tipX + sideX * 0.35)} ${n(tipY + sideY * 0.35)} ${n(tipX)} ${n(tipY)}C${n(tipX - sideX * 0.35)} ${n(tipY - sideY * 0.35)} ${n(cx + cos * length * 0.28 - sideX)} ${n(cy + sin * length * 0.28 - sideY)} ${n(cx)} ${n(cy)}Z`;
}

function ribbon(cx: number, y: number, width: number, height: number, phase: number): string {
  const left = cx - width / 2;
  const right = cx + width / 2;
  return `M${n(left)} ${n(y)}C${n(left + width * 0.18)} ${n(y + Math.sin(phase) * height)} ${n(left + width * 0.34)} ${n(y - Math.cos(phase) * height)} ${n(cx)} ${n(y + Math.sin(phase * 0.7) * height * 0.4)}C${n(right - width * 0.34)} ${n(y + Math.cos(phase) * height)} ${n(right - width * 0.18)} ${n(y - Math.sin(phase) * height)} ${n(right)} ${n(y)}L${n(right)} ${n(y + height * 0.16)}C${n(right - width * 0.2)} ${n(y + height * 0.16 + Math.sin(phase) * height)} ${n(left + width * 0.2)} ${n(y + height * 0.16 - Math.cos(phase) * height)} ${n(left)} ${n(y + height * 0.16)}Z`;
}

function cube(cx: number, cy: number, size: number, top: string, left: string, right: string): VectorShape[] {
  const h = size * 0.5;
  const w = size * 0.86;
  return [
    { d: poly([{ x: cx, y: cy - h }, { x: cx + w / 2, y: cy - h / 2 }, { x: cx, y: cy }, { x: cx - w / 2, y: cy - h / 2 }]), fill: top, name: 'Top face' },
    { d: poly([{ x: cx - w / 2, y: cy - h / 2 }, { x: cx, y: cy }, { x: cx, y: cy + h }, { x: cx - w / 2, y: cy + h / 2 }]), fill: left, name: 'Left face' },
    { d: poly([{ x: cx + w / 2, y: cy - h / 2 }, { x: cx, y: cy }, { x: cx, y: cy + h }, { x: cx + w / 2, y: cy + h / 2 }]), fill: right, name: 'Right face' },
  ];
}

function isoBuilding(
  cx: number,
  baseY: number,
  width: number,
  height: number,
  depth: number,
  top: string,
  left: string,
  right: string,
): VectorShape[] {
  const topY = baseY - height;
  return [
    { d: poly([{ x: cx - width / 2, y: topY }, { x: cx, y: topY + depth / 2 }, { x: cx + width / 2, y: topY }, { x: cx, y: topY - depth / 2 }]), fill: top, name: 'Roof' },
    { d: poly([{ x: cx - width / 2, y: topY }, { x: cx, y: topY + depth / 2 }, { x: cx, y: baseY + depth / 2 }, { x: cx - width / 2, y: baseY }]), fill: left, name: 'Facade left' },
    { d: poly([{ x: cx + width / 2, y: topY }, { x: cx, y: topY + depth / 2 }, { x: cx, y: baseY + depth / 2 }, { x: cx + width / 2, y: baseY }]), fill: right, name: 'Facade right' },
  ];
}

/**
 * Clean line-art landscape. Filled terrain shapes become a knot of crossing
 * contours when merely stroked, so line-art requests get a dedicated reduced
 * composition: sun, a handful of ridge lines and a few birds.
 */
function composeLineArtLandscape(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  if (background) shapes.push({ d: `M0 0H${n(width)}V${n(height)}H0Z`, fill: background, name: 'Background' });
  const ink = palette[0];
  const sunX = width * (0.66 + rng() * 0.12);
  const sunY = height * (0.2 + rng() * 0.08);
  const sunR = size * (0.085 + rng() * 0.025);
  shapes.push({ d: `M${n(sunX - sunR)} ${n(sunY)}a${n(sunR)} ${n(sunR)} 0 1 0 ${n(sunR * 2)} 0a${n(sunR)} ${n(sunR)} 0 1 0 ${n(-sunR * 2)} 0`, stroke: ink, fill: 'none', strokeWidth: Math.max(3, size * 0.006), name: 'Sun' });
  const ridges = 5;
  for (let ridge = 0; ridge < ridges; ridge++) {
    const base = height * (0.5 + ridge * 0.075);
    const amp = size * (0.035 + rng() * 0.035);
    const steps = 8 + ridge * 2;
    const points: { x: number; y: number }[] = [];
    for (let step = 0; step <= steps; step++) {
      const x = (step / steps) * width;
      const isPeak = step % 2 === 1;
      const heightAt = isPeak ? amp * (0.7 + Math.abs(Math.sin(step * 1.7 + ridge + seed * 0.0001)) * 0.55) : amp * 0.1;
      points.push({ x, y: base - heightAt });
    }
    shapes.push({
      d: points.map((point, index) => `${index === 0 ? 'M' : 'L'}${n(point.x)} ${n(point.y)}`).join(' '),
      stroke: ink,
      fill: 'none',
      strokeWidth: Math.max(3, size * (0.0055 - ridge * 0.0005)),
      name: `Ridge ${ridge + 1}`,
    });
  }
  for (let bird = 0; bird < 3; bird++) {
    const bx = width * (0.2 + rng() * 0.25);
    const by = height * (0.16 + rng() * 0.14);
    const span = size * 0.022;
    shapes.push({
      d: `M${n(bx - span)} ${n(by)}Q${n(bx - span * 0.45)} ${n(by - span * 0.55)} ${n(bx)} ${n(by)}Q${n(bx + span * 0.45)} ${n(by - span * 0.55)} ${n(bx + span)} ${n(by)}`,
      stroke: ink,
      fill: 'none',
      strokeWidth: Math.max(2, size * 0.004),
      name: 'Bird',
    });
  }
  return {
    width,
    height,
    background,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo vector composer', style: 'line art', palette: palette.join(' '), seed: String(seed), colors: String(palette.length), shapes: String(shapes.length) },
  };
}

function pickBotanicalMotif(prompt: string): Motif {
  const found = motifsFor(prompt);
  // "Botanical eucalyptus and fern" contains the generic word botanical, which
  // maps to flower. A herbarium plate must follow the named specimen instead.
  const order: Motif[] = ['monstera', 'eucalyptus', 'fern', 'mushroom', 'sunflower', 'hibiscus', 'palm', 'leaf', 'flower'];
  return order.find((entry) => found.includes(entry)) ?? 'flower';
}

/**
 * Herbarium-style botanical plate. A large specimen, a quiet sage halo, a
 * grounded stem line and a specimen label replace the old scatter of generic
 * daisies. Each named plant gets its own silhouette and supporting sprigs.
 */
function composeBotanicalStudy(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  detail: number,
  background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const paper = background ?? palette[1];
  if (background) addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, background, 'Background');
  addShape(shapes, circle(width * 0.5, height * 0.43, size * 0.36), palette[2], 'Botanical halo', 0.1);
  addShape(shapes, circle(width * 0.5, height * 0.43, size * 0.29), palette[3], 'Botanical halo inner', 0.08);
  for (let contour = 0; contour < 6 + Math.round(detail * 2); contour++) {
    const y = height * (0.12 + contour * 0.1);
    addStroke(shapes, `M0 ${n(y)}C${n(width * 0.24)} ${n(y - size * 0.012)} ${n(width * 0.68)} ${n(y + size * 0.016)} ${n(width)} ${n(y - size * 0.004)}`, palette[1], Math.max(1, size * 0.001), 'Paper contour', 0.16);
  }
  const motif = pickBotanicalMotif(prompt);
  const specimen = (x: number, y: number, scale: number, kind: Motif = motif) =>
    harmonise(silhouette(kind, width * x, height * y, size * scale, rng), palette);
  if (motif === 'fern') {
    for (const frond of [
      { x: 0.35, y: 0.58, scale: 0.5 },
      { x: 0.51, y: 0.5, scale: 0.6 },
      { x: 0.68, y: 0.6, scale: 0.46 },
    ]) {
      addStroke(shapes, `M${n(width * frond.x)} ${n(height * 0.86)}C${n(width * (frond.x - 0.02))} ${n(height * 0.7)} ${n(width * (frond.x + 0.03))} ${n(height * 0.48)} ${n(width * frond.x)} ${n(height * 0.2)}`, palette[2], Math.max(2, size * 0.004), 'Fern stem', 0.7);
      shapes.push(...specimen(frond.x, frond.y, frond.scale));
    }
    // A mixed herbarium plate still names both specimens in the prompt.
    if (keyword(prompt, ['eucalyptus'])) {
      addStroke(shapes, `M${n(width * 0.8)} ${n(height * 0.86)}C${n(width * 0.79)} ${n(height * 0.62)} ${n(width * 0.83)} ${n(height * 0.38)} ${n(width * 0.8)} ${n(height * 0.18)}`, '#6f7f6a', Math.max(2, size * 0.004), 'Eucalyptus branch', 0.8);
      shapes.push(...specimen(0.8, 0.52, 0.32, 'eucalyptus'));
    }
  } else if (motif === 'eucalyptus') {
    for (const branch of [
      { x: 0.38, y: 0.5, scale: 0.54 },
      { x: 0.65, y: 0.55, scale: 0.46 },
    ]) {
      addStroke(shapes, `M${n(width * branch.x)} ${n(height * 0.86)}C${n(width * (branch.x - 0.03))} ${n(height * 0.62)} ${n(width * (branch.x + 0.04))} ${n(height * 0.36)} ${n(width * branch.x)} ${n(height * 0.14)}`, '#6f7f6a', Math.max(2, size * 0.004), 'Eucalyptus branch', 0.8);
      shapes.push(...specimen(branch.x, branch.y, branch.scale));
    }
    for (let pod = 0; pod < 5; pod++) {
      addShape(shapes, circle(width * (0.28 + pod * 0.1), height * (0.78 + (pod % 2) * 0.025), size * 0.012), palette[4], 'Seed pod', 0.8);
      addShape(shapes, circle(width * (0.28 + pod * 0.1), height * (0.78 + (pod % 2) * 0.025), size * 0.005), palette[0], 'Seed pod centre', 0.5);
    }
    if (keyword(prompt, ['fern'])) {
      addStroke(shapes, `M${n(width * 0.82)} ${n(height * 0.86)}C${n(width * 0.8)} ${n(height * 0.66)} ${n(width * 0.84)} ${n(height * 0.42)} ${n(width * 0.82)} ${n(height * 0.2)}`, palette[2], Math.max(2, size * 0.004), 'Fern stem', 0.7);
      shapes.push(...specimen(0.82, 0.55, 0.32, 'fern'));
    }
  } else if (motif === 'monstera') {
    for (const leafSpec of [
      { x: 0.34, y: 0.54, scale: 0.5 },
      { x: 0.52, y: 0.43, scale: 0.58 },
      { x: 0.7, y: 0.57, scale: 0.44 },
    ]) {
      addStroke(shapes, `M${n(width * leafSpec.x)} ${n(height * 0.86)}C${n(width * (leafSpec.x - 0.02))} ${n(height * 0.66)} ${n(width * (leafSpec.x + 0.02))} ${n(height * 0.44)} ${n(width * leafSpec.x)} ${n(height * 0.2)}`, palette[2], Math.max(3, size * 0.006), 'Monstera stem', 0.85);
      shapes.push(...specimen(leafSpec.x, leafSpec.y, leafSpec.scale));
    }
  } else if (motif === 'mushroom') {
    for (const mushroom of [
      { x: 0.36, y: 0.7, scale: 0.32 },
      { x: 0.54, y: 0.6, scale: 0.4 },
      { x: 0.7, y: 0.73, scale: 0.24 },
    ]) {
      shapes.push(...specimen(mushroom.x, mushroom.y, mushroom.scale));
    }
    for (let moss = 0; moss < 18; moss++) {
      const x = width * (0.24 + rng() * 0.52);
      const y = height * (0.84 + rng() * 0.04);
      addShape(shapes, circle(x, y, size * (0.008 + rng() * 0.008)), moss % 2 ? palette[2] : palette[4], 'Moss', 0.55);
    }
  } else if (motif === 'sunflower' || motif === 'hibiscus') {
    shapes.push(...specimen(0.5, 0.4, 0.58));
    for (const bud of [
      { x: 0.31, y: 0.6, scale: 0.2 },
      { x: 0.72, y: 0.56, scale: 0.18 },
    ]) {
      addStroke(shapes, `M${n(width * bud.x)} ${n(height * 0.84)}C${n(width * (bud.x - 0.02))} ${n(height * 0.7)} ${n(width * (bud.x + 0.02))} ${n(height * 0.62)} ${n(width * bud.x)} ${n(height * 0.52)}`, palette[2], Math.max(2, size * 0.004), 'Bud stem', 0.8);
      shapes.push(...specimen(bud.x, bud.y, bud.scale));
    }
  } else {
    const stems = 3;
    for (let stem = 0; stem < stems; stem++) {
      const x = width * (0.34 + stem * 0.16);
      const top = height * (0.28 + (stem % 2) * 0.06);
      const sway = size * (stem % 2 ? -0.035 : 0.035);
      addStroke(shapes, `M${n(x)} ${n(height * 0.86)}C${n(x - sway)} ${n(height * 0.62)} ${n(x + sway)} ${n(height * 0.44)} ${n(x + sway * 0.5)} ${n(top + size * 0.1)}`, palette[2], Math.max(2, size * 0.004), 'Stem', 0.9);
      for (let leafIndex = 0; leafIndex < 5; leafIndex++) {
        const t = 0.2 + leafIndex * 0.12;
        const lx = x + Math.sin(t * 4 + stem) * size * 0.04;
        const ly = height * (0.84 - t * 0.58);
        addShape(shapes, leaf(lx, ly, size * (0.07 + rng() * 0.03), size * 0.022, (leafIndex % 2 ? -1 : 1) * 0.7), leafIndex % 2 ? palette[4] : palette[2], 'Leaf', 0.85);
      }
      const bloom = 9;
      for (let petal = 0; petal < bloom; petal++) {
        const angle = (petal / bloom) * TAU;
        addShape(shapes, ellipse(x + sway * 0.5 + Math.cos(angle) * size * 0.05, top + Math.sin(angle) * size * 0.05, size * 0.05, size * 0.02, angle), petal % 2 ? palette[3] : palette[4], 'Petal', 0.9);
      }
      addShape(shapes, circle(x + sway * 0.5, top, size * 0.026), palette[0], 'Seed head');
    }
  }
  // Specimen label and grounding rule.
  addStroke(shapes, `M${n(width * 0.2)} ${n(height * 0.9)}H${n(width * 0.8)}`, palette[0], Math.max(1, size * 0.0016), 'Specimen rule', 0.45);
  addShape(shapes, rounded(width * 0.38, height * 0.915, width * 0.24, height * 0.022, height * 0.006), palette[1], 'Specimen label');
  addStroke(shapes, rounded(width * 0.38, height * 0.915, width * 0.24, height * 0.022, height * 0.006), palette[0], Math.max(1, size * 0.0014), 'Specimen label keyline', 0.35);
  for (let line = 0; line < 2; line++) {
    addStroke(shapes, `M${n(width * 0.42)} ${n(height * (0.923 + line * 0.006))}H${n(width * 0.58)}`, palette[0], Math.max(0.8, size * 0.001), 'Specimen label rule', 0.5);
  }
  addShape(shapes, circle(width * 0.34, height * 0.925, size * 0.007), palette[2], 'Specimen dot', 0.6);
  for (let grass = 0; grass < 12; grass++) {
    const x = width * (0.22 + rng() * 0.56);
    const base = height * 0.87;
    addStroke(shapes, `M${n(x)} ${n(base)}Q${n(x - size * 0.006)} ${n(base - size * 0.02)} ${n(x - size * 0.002)} ${n(base - size * 0.038)}`, palette[2], Math.max(1, size * 0.0015), 'Grass blade', 0.5);
  }
  const margin = size * 0.045;
  addStroke(shapes, `M${n(margin)} ${n(margin)}H${n(width - margin)}V${n(height - margin)}H${n(margin)}Z`, palette[0], Math.max(1, size * 0.0014), 'Botanical frame', 0.32);
  addStroke(shapes, `M${n(margin * 1.5)} ${n(margin * 1.5)}H${n(width - margin * 1.5)}V${n(height - margin * 1.5)}H${n(margin * 1.5)}Z`, palette[0], Math.max(0.7, size * 0.0008), 'Botanical frame inner', 0.16);
  return fitArtwork({
    width,
    height,
    background: paper,
    shapes: ensureContrast(shapes, palette, background),
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo botanical plate', motif, style: 'botanical', palette: palette.join(' '), seed: String(seed) },
  });
}

type Glyph = number[][][];

const GLYPHS: Record<string, Glyph> = {
  A: [[[0, 1], [0.5, 0], [1, 1]], [[0.18, 0.62], [0.82, 0.62]]],
  B: [[[0, 1], [0, 0]], [[0, 0], [0.62, 0], [0.82, 0.16], [0.62, 0.44], [0, 0.44]], [[0, 0.44], [0.68, 0.44], [0.9, 0.62], [0.68, 1], [0, 1]]],
  C: [[[0.95, 0.14], [0.7, 0], [0.3, 0], [0.05, 0.2], [0.05, 0.8], [0.3, 1], [0.7, 1], [0.95, 0.86]]],
  D: [[[0, 0], [0, 1]], [[0, 0], [0.55, 0], [0.9, 0.24], [0.9, 0.76], [0.55, 1], [0, 1]]],
  E: [[[1, 0], [0, 0], [0, 1], [1, 1]], [[0, 0.5], [0.75, 0.5]]],
  F: [[[1, 0], [0, 0], [0, 1]], [[0, 0.5], [0.75, 0.5]]],
  G: [[[0.95, 0.14], [0.7, 0], [0.3, 0], [0.05, 0.2], [0.05, 0.8], [0.3, 1], [0.7, 1], [0.95, 0.86], [0.95, 0.55], [0.55, 0.55]]],
  H: [[[0, 0], [0, 1]], [[1, 0], [1, 1]], [[0, 0.5], [1, 0.5]]],
  I: [[[0.2, 0], [0.8, 0]], [[0.5, 0], [0.5, 1]], [[0.2, 1], [0.8, 1]]],
  J: [[[0.2, 0], [0.9, 0]], [[0.75, 0], [0.75, 0.75], [0.55, 1], [0.25, 1], [0.05, 0.8]]],
  K: [[[0, 0], [0, 1]], [[1, 0], [0.05, 0.55]], [[0.25, 0.42], [1, 1]]],
  L: [[[0, 0], [0, 1], [1, 1]]],
  M: [[[0, 1], [0, 0], [0.5, 0.6], [1, 0], [1, 1]]],
  N: [[[0, 1], [0, 0], [1, 1], [1, 0]]],
  O: [[[0.3, 0], [0.7, 0], [1, 0.25], [1, 0.75], [0.7, 1], [0.3, 1], [0, 0.75], [0, 0.25], [0.3, 0]]],
  P: [[[0, 1], [0, 0], [0.65, 0], [0.9, 0.18], [0.65, 0.48], [0, 0.48]]],
  Q: [[[0.3, 0], [0.7, 0], [1, 0.25], [1, 0.75], [0.7, 1], [0.3, 1], [0, 0.75], [0, 0.25], [0.3, 0]], [[0.6, 0.75], [1, 1.05]]],
  R: [[[0, 1], [0, 0], [0.65, 0], [0.9, 0.18], [0.65, 0.48], [0, 0.48]], [[0.35, 0.48], [1, 1]]],
  S: [[[0.95, 0.12], [0.7, 0], [0.3, 0], [0.05, 0.2], [0.05, 0.4], [0.3, 0.5], [0.7, 0.5], [0.95, 0.6], [0.95, 0.8], [0.7, 1], [0.3, 1], [0.05, 0.88]]],
  T: [[[0, 0], [1, 0]], [[0.5, 0], [0.5, 1]]],
  U: [[[0, 0], [0, 0.75], [0.25, 1], [0.75, 1], [1, 0.75], [1, 0]]],
  V: [[[0, 0], [0.5, 1], [1, 0]]],
  W: [[[0, 0], [0.2, 1], [0.5, 0.45], [0.8, 1], [1, 0]]],
  X: [[[0, 0], [1, 1]], [[1, 0], [0, 1]]],
  Y: [[[0, 0], [0.5, 0.5], [1, 0]], [[0.5, 0.5], [0.5, 1]]],
  Z: [[[0, 0], [1, 0], [0, 1], [1, 1]]],
  '0': [[[0.3, 0], [0.7, 0], [1, 0.25], [1, 0.75], [0.7, 1], [0.3, 1], [0, 0.75], [0, 0.25], [0.3, 0]]],
  '1': [[[0.2, 0.2], [0.5, 0], [0.5, 1]], [[0.2, 1], [0.8, 1]]],
  '2': [[[0.05, 0.2], [0.3, 0], [0.7, 0], [0.95, 0.22], [0.95, 0.4], [0.05, 1], [1, 1]]],
  '3': [[[0.05, 0], [0.9, 0], [0.5, 0.4], [0.85, 0.52], [0.9, 0.8], [0.6, 1], [0.3, 1], [0.05, 0.86]]],
  '4': [[[0.7, 1], [0.7, 0], [0.05, 0.7], [1, 0.7]]],
  '5': [[[0.95, 0], [0.15, 0], [0.1, 0.45], [0.6, 0.45], [0.9, 0.6], [0.9, 0.85], [0.6, 1], [0.3, 1], [0.05, 0.85]]],
  '6': [[[0.9, 0.05], [0.6, 0], [0.3, 0], [0.05, 0.3], [0.05, 0.8], [0.3, 1], [0.65, 1], [0.9, 0.75], [0.9, 0.6], [0.65, 0.45], [0.3, 0.45], [0.05, 0.6]]],
  '7': [[[0, 0], [1, 0], [0.35, 1]]],
  '8': [[[0.3, 0.45], [0.05, 0.25], [0.05, 0.1], [0.3, 0], [0.7, 0], [0.95, 0.1], [0.95, 0.25], [0.7, 0.45], [0.3, 0.45], [0.05, 0.6], [0.05, 0.85], [0.3, 1], [0.7, 1], [0.95, 0.85], [0.95, 0.6], [0.7, 0.45]]],
  '9': [[[0.95, 0.4], [0.7, 0.55], [0.3, 0.55], [0.05, 0.4], [0.05, 0.15], [0.3, 0], [0.65, 0], [0.9, 0.2], [0.9, 0.8], [0.7, 1], [0.4, 1], [0.1, 0.95]]],
};

function wordWidth(text: string, height: number, gap = 0.18): number {
  const charW = height * 0.62;
  let width = 0;
  for (const char of text.toUpperCase()) width += char === ' ' ? charW * 0.55 : charW + height * gap;
  return Math.max(0, width - height * gap);
}

/** Geometric wordmark built from strokes so the artwork stays text-free. */
function drawWord(
  shapes: VectorShape[],
  text: string,
  x: number,
  y: number,
  height: number,
  color: string,
  weight: number,
  gap = 0.18,
  opacity = 0.95,
): number {
  const charW = height * 0.62;
  let cursor = x;
  for (const char of text.toUpperCase()) {
    if (char === ' ') {
      cursor += charW * 0.55;
      continue;
    }
    const glyph = GLYPHS[char];
    if (!glyph) {
      cursor += charW + height * gap;
      continue;
    }
    for (const line of glyph) {
      const d = line.map(([gx, gy], index) => `${index === 0 ? 'M' : 'L'}${n(cursor + gx * charW)} ${n(y + gy * height)}`).join(' ');
      addStroke(shapes, d, color, weight, `Letter ${char}`, opacity);
    }
    cursor += charW + height * gap;
  }
  return cursor - x - height * gap;
}

/** Twelve simplified zodiac marks, drawn as strokes around a wheel. */
function zodiacGlyph(index: number, cx: number, cy: number, radius: number, color: string): VectorShape[] {
  const p = (x: number, y: number) => `${n(cx + x * radius)} ${n(cy + y * radius)}`;
  const paths: string[] = [];
  switch (index % 12) {
    case 0:
      paths.push(`M${p(-0.5, 0.42)}C${p(-0.55, -0.18)} ${p(-0.18, -0.48)} ${p(0, -0.05)}C${p(0.18, -0.48)} ${p(0.55, -0.18)} ${p(0.5, 0.42)}`);
      break;
    case 1:
      paths.push(`M${p(-0.34, -0.12)}C${p(-0.48, -0.5)} ${p(-0.18, -0.62)} ${p(0, -0.38)}C${p(0.18, -0.62)} ${p(0.48, -0.5)} ${p(0.34, -0.12)}`);
      paths.push(`M${p(-0.3, 0.18)}a${n(radius * 0.3)} ${n(radius * 0.3)} 0 1 0 ${n(radius * 0.6)} 0a${n(radius * 0.3)} ${n(radius * 0.3)} 0 1 0 ${n(-radius * 0.6)} 0`);
      break;
    case 2:
      paths.push(`M${p(-0.3, -0.5)}L${p(-0.3, 0.5)}M${p(0.3, -0.5)}L${p(0.3, 0.5)}M${p(-0.48, -0.3)}L${p(0.48, -0.3)}M${p(-0.48, 0.3)}L${p(0.48, 0.3)}`);
      break;
    case 3:
      paths.push(`M${p(-0.42, -0.1)}a${n(radius * 0.2)} ${n(radius * 0.2)} 0 1 1 ${n(radius * 0.3)} ${n(radius * 0.1)}M${p(0.42, 0.1)}a${n(radius * 0.2)} ${n(radius * 0.2)} 0 1 1 ${n(-radius * 0.3)} ${n(-radius * 0.1)}`);
      break;
    case 4:
      paths.push(`M${p(-0.2, 0.16)}a${n(radius * 0.22)} ${n(radius * 0.22)} 0 1 0 ${n(radius * 0.32)} ${n(-radius * 0.2)}C${p(0.28, -0.48)} ${p(0.48, -0.12)} ${p(0.34, 0.42)}`);
      break;
    case 5:
      paths.push(`M${p(-0.5, -0.42)}L${p(-0.5, 0.42)}M${p(-0.5, -0.18)}L${p(-0.05, 0.42)}M${p(-0.05, -0.42)}L${p(-0.05, 0.42)}M${p(-0.05, -0.18)}L${p(0.42, 0.42)}M${p(0.42, -0.42)}L${p(0.42, 0.42)}M${p(0.42, -0.42)}a${n(radius * 0.2)} ${n(radius * 0.2)} 0 1 1 ${n(-radius * 0.28)} ${n(radius * 0.2)}`);
      break;
    case 6:
      paths.push(`M${p(-0.48, 0.34)}L${p(0.48, 0.34)}M${p(-0.42, 0.08)}C${p(-0.3, -0.46)} ${p(0.3, -0.46)} ${p(0.42, 0.08)}`);
      break;
    case 7:
      paths.push(`M${p(-0.5, -0.38)}L${p(-0.5, 0.38)}M${p(-0.5, -0.05)}L${p(-0.05, 0.38)}M${p(-0.05, -0.38)}L${p(-0.05, 0.38)}M${p(-0.05, -0.05)}L${p(0.38, 0.38)}M${p(0.38, 0.38)}L${p(0.38, 0.02)}M${p(0.2, 0.2)}L${p(0.38, 0.38)}L${p(0.18, 0.38)}`);
      break;
    case 8:
      paths.push(`M${p(-0.42, 0.42)}L${p(0.38, -0.42)}M${p(0.38, -0.42)}L${p(0.08, -0.42)}M${p(0.38, -0.42)}L${p(0.38, -0.12)}M${p(-0.3, -0.08)}L${p(0.12, 0.34)}`);
      break;
    case 9:
      paths.push(`M${p(-0.42, -0.36)}L${p(-0.16, 0.38)}L${p(0.14, -0.36)}M${p(0.14, -0.12)}C${p(0.5, -0.2)} ${p(0.5, 0.3)} ${p(0.16, 0.36)}`);
      break;
    case 10:
      paths.push(`M${p(-0.46, -0.18)}L${p(-0.3, -0.32)}L${p(-0.14, -0.18)}L${p(0.02, -0.32)}L${p(0.18, -0.18)}L${p(0.34, -0.32)}M${p(-0.34, 0.18)}L${p(-0.18, 0.04)}L${p(-0.02, 0.18)}L${p(0.14, 0.04)}L${p(0.3, 0.18)}L${p(0.46, 0.04)}`);
      break;
    default:
      paths.push(`M${p(-0.36, -0.46)}C${p(0.06, -0.2)} ${p(0.06, 0.2)} ${p(-0.36, 0.46)}M${p(0.36, -0.46)}C${p(-0.06, -0.2)} ${p(-0.06, 0.2)} ${p(0.36, 0.46)}M${p(-0.44, 0)}L${p(0.44, 0)}`);
      break;
  }
  return paths.map((d) => ({ d, stroke: color, strokeWidth: Math.max(1.8, radius * 0.16), fill: 'none', name: 'Zodiac glyph' }));
}

/**
 * A real zodiac wheel: twelve signs, a moon-phase ring, constellation clusters
 * and a central sun/moon. The old celestial branch drew a gold disc with dots,
 * which read as an abstract planet rather than a zodiac chart.
 */
function composeZodiacWheel(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  detail: number,
  background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const cx = width / 2;
  const cy = height / 2;
  const navy = background ?? palette[0];
  const gold = palette[4];
  const cream = palette[1];
  const mid = palette[3];
  addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, navy, 'Night sky');
  for (let starIndex = 0; starIndex < 90 + Math.round(detail * 20); starIndex++) {
    const angle = rng() * TAU;
    const distance = size * (0.47 + rng() * 0.12);
    const x = cx + Math.cos(angle) * distance;
    const y = cy + Math.sin(angle) * distance * 0.92;
    addShape(shapes, star(x, y, size * (0.002 + rng() * 0.004), size * 0.001, 4), starIndex % 4 ? cream : gold, 'Star', 0.35 + rng() * 0.5);
  }
  const outer = size * 0.445;
  shapes.push({ d: ring(cx, cy, outer, outer - size * 0.009), fill: gold, fillRule: 'evenodd', opacity: 0.9, name: 'Zodiac outer ring' });
  shapes.push({ d: ring(cx, cy, outer - size * 0.022, outer - size * 0.026), fill: cream, fillRule: 'evenodd', opacity: 0.55, name: 'Zodiac fine ring' });
  shapes.push({ d: ring(cx, cy, outer - size * 0.07, outer - size * 0.075), fill: mid, fillRule: 'evenodd', opacity: 0.65, name: 'Zodiac inner ring' });
  for (let sign = 0; sign < 12; sign++) {
    const angle = (sign / 12) * TAU - Math.PI / 2;
    const inner = outer - size * 0.07;
    const outerEdge = outer - size * 0.022;
    addStroke(shapes, `M${n(cx + Math.cos(angle) * inner)} ${n(cy + Math.sin(angle) * inner)}L${n(cx + Math.cos(angle) * outerEdge)} ${n(cy + Math.sin(angle) * outerEdge)}`, gold, Math.max(1.5, size * 0.0025), 'Zodiac spoke', 0.8);
    const glyphAngle = angle + Math.PI / 12;
    shapes.push(...zodiacGlyph(sign, cx + Math.cos(glyphAngle) * (outer - size * 0.045), cy + Math.sin(glyphAngle) * (outer - size * 0.045), size * 0.026, cream));
    addShape(shapes, circle(cx + Math.cos(angle) * (outer - size * 0.012), cy + Math.sin(angle) * (outer - size * 0.012), size * 0.006), gold, 'Zodiac stud');
  }
  // Moon phases between the glyph ring and the constellations.
  const phaseRadius = size * 0.305;
  for (let phase = 0; phase < 8; phase++) {
    const angle = (phase / 8) * TAU - Math.PI / 2;
    const px = cx + Math.cos(angle) * phaseRadius;
    const py = cy + Math.sin(angle) * phaseRadius;
    addShape(shapes, circle(px, py, size * 0.023), cream, 'Moon phase', 0.92);
    if (phase !== 0 && phase !== 4) {
      const offset = size * 0.014 * (phase < 4 ? 1 : -1);
      addShape(shapes, circle(px + offset, py, size * 0.021), navy, 'Moon shadow', 0.9);
    }
    if (phase === 2 || phase === 6) addShape(shapes, circle(px + (phase === 2 ? size * 0.01 : -size * 0.01), py, size * 0.019), cream, 'Moon sliver', 0.9);
  }
  // Constellation clusters in the open field.
  const clusters = [
    { x: -0.18, y: -0.1, scale: 0.11 },
    { x: 0.19, y: 0.04, scale: 0.13 },
    { x: 0.02, y: 0.2, scale: 0.09 },
  ];
  for (const cluster of clusters) {
    const points = Array.from({ length: 5 }, (_, index) => {
      const angle = (index / 5) * TAU + cluster.scale * 10;
      return { x: cx + cluster.x * size + Math.cos(angle) * cluster.scale * size, y: cy + cluster.y * size + Math.sin(angle) * cluster.scale * size * 0.8 };
    });
    for (let index = 0; index < points.length; index++) {
      const next = points[(index + 1) % points.length];
      addStroke(shapes, `M${n(points[index].x)} ${n(points[index].y)}L${n(next.x)} ${n(next.y)}`, cream, Math.max(0.8, size * 0.001), 'Constellation line', 0.32);
      addShape(shapes, circle(points[index].x, points[index].y, size * (0.004 + (index % 2) * 0.002)), cream, 'Constellation star', 0.85);
    }
  }
  addShape(shapes, circle(cx, cy, size * 0.2), gold, 'Zodiac core', 0.08);
  addShape(shapes, circle(cx, cy, size * 0.14), gold, 'Zodiac core ring', 0.12);
  addShape(shapes, circle(cx, cy, size * 0.088), gold, 'Zodiac sun');
  addShape(shapes, circle(cx - size * 0.018, cy - size * 0.018, size * 0.072), '#f6d27a', 'Zodiac sun light', 0.65);
  addShape(shapes, circle(cx + size * 0.03, cy - size * 0.03, size * 0.055), navy, 'Zodiac crescent cut', 0.9);
  for (let ray = 0; ray < 16; ray++) {
    const angle = (ray / 16) * TAU;
    addStroke(shapes, `M${n(cx + Math.cos(angle) * size * 0.1)} ${n(cy + Math.sin(angle) * size * 0.1)}L${n(cx + Math.cos(angle) * size * (ray % 2 ? 0.125 : 0.145))} ${n(cy + Math.sin(angle) * size * (ray % 2 ? 0.125 : 0.145))}`, gold, Math.max(1.5, size * 0.003), 'Zodiac ray', 0.7);
  }
  for (let corner = 0; corner < 4; corner++) {
    const angle = (corner / 4) * TAU + Math.PI / 4;
    const x = cx + Math.cos(angle) * size * 0.485;
    const y = cy + Math.sin(angle) * size * 0.485;
    addShape(shapes, star(x, y, size * 0.02, size * 0.007, 4), gold, 'Compass star');
  }
  shapes.push({ d: ring(cx, cy, size * 0.5, size * 0.49), fill: gold, fillRule: 'evenodd', opacity: 0.45, name: 'Zodiac border' });
  return {
    width,
    height,
    background: navy,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo zodiac composer', style: 'celestial', motif: 'star', palette: palette.join(' '), seed: String(seed) },
  };
}

/** Point on an isometric facade. u runs across the face, v down it. */
function isoFacePoint(
  side: 'left' | 'right',
  cx: number,
  topY: number,
  width: number,
  height: number,
  depth: number,
  u: number,
  v: number,
): Point {
  if (side === 'left') {
    return {
      x: cx - width / 2 + u * (width / 2),
      y: topY + v * height + u * (depth / 2),
    };
  }
  return {
    x: cx + u * (width / 2),
    y: topY + v * height + (1 - u) * (depth / 2),
  };
}

function isoFaceQuad(
  side: 'left' | 'right',
  cx: number,
  topY: number,
  width: number,
  height: number,
  depth: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
): string {
  return poly([
    isoFacePoint(side, cx, topY, width, height, depth, u0, v0),
    isoFacePoint(side, cx, topY, width, height, depth, u1, v0),
    isoFacePoint(side, cx, topY, width, height, depth, u1, v1),
    isoFacePoint(side, cx, topY, width, height, depth, u0, v1),
  ]);
}

/**
 * Isometric bookshop on a rainy street. The old isometric branch produced a
 * field of coloured blocks; this composes an actual storefront with a lit shop
 * window, awning, sign, cobbles, puddles, rain and street furniture.
 */
function composeIsometricStorefront(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  detail: number,
  background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const cx = width * 0.5;
  const baseY = height * 0.7;
  const bw = size * 0.6;
  const bh = size * 0.42;
  const depth = size * 0.24;
  const topY = baseY - bh;
  const sky = background ?? mixHex(palette[0], palette[2], 0.22);
  const stone = mixHex(palette[0], palette[2], 0.55);
  const stoneDark = mixHex(palette[0], palette[2], 0.35);
  const wallLeft = mixHex(palette[1], palette[3], 0.3);
  const wallRight = mixHex(palette[2], palette[0], 0.28);
  const roof = palette[4];
  const warm = '#f6c85a';
  const deep = palette[0];
  addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, sky, 'Rainy sky');
  // Two soft rain clouds, drawn as separate puffs. A single multi-subpath
  // cloud picked up rescue contours on every internal edge and read as scribble.
  for (let cloud = 0; cloud < 2; cloud++) {
    const cloudX = width * (0.2 + cloud * 0.46);
    const cloudY = height * (0.11 + (cloud % 2) * 0.05);
    const cloudColour = mixHex(sky, palette[0], 0.3);
    for (let puff = 0; puff < 4; puff++) {
      addShape(shapes, ellipse(cloudX + (puff - 1.5) * size * 0.055, cloudY - Math.sin((puff / 3) * Math.PI) * size * 0.025, size * (0.06 + (puff % 2) * 0.018), size * 0.045), cloudColour, 'Rain cloud', 0.62);
    }
  }
  addShape(
    shapes,
    poly([
      { x: cx, y: baseY - depth / 2 },
      { x: cx + size * 0.66, y: baseY + size * 0.18 },
      { x: cx, y: baseY + size * 0.44 },
      { x: cx - size * 0.66, y: baseY + size * 0.18 },
    ]),
    stone,
    'Cobblestone street',
  );
  for (let tile = 1; tile < 7; tile++) {
    const t = tile / 7;
    addStroke(shapes, `M${n(cx - size * 0.66 + t * size * 0.66)} ${n(baseY + size * 0.18 + t * size * 0.26)}L${n(cx + t * size * 0.66)} ${n(baseY + size * 0.18 - t * size * 0.18 + t * size * 0.44)}`, stoneDark, Math.max(0.8, size * 0.0012), 'Cobble seam', 0.35);
    addStroke(shapes, `M${n(cx + size * 0.66 - t * size * 0.66)} ${n(baseY + size * 0.18 + t * size * 0.26)}L${n(cx - t * size * 0.66)} ${n(baseY + size * 0.18 - t * size * 0.18 + t * size * 0.44)}`, stoneDark, Math.max(0.8, size * 0.0012), 'Cobble seam', 0.35);
  }
  // Warm light spills from the shop across the wet cobbles.
  addShape(shapes, ellipse(cx - size * 0.08, baseY + size * 0.1, size * 0.22, size * 0.06), warm, 'Shop light on street', 0.18);
  shapes.push(...isoBuilding(cx, baseY, bw, bh, depth, roof, wallLeft, wallRight));
  addStroke(shapes, `M${n(cx - bw / 2)} ${n(topY)}L${n(cx)} ${n(topY + depth / 2)}L${n(cx + bw / 2)} ${n(topY)}`, mixHex(roof, deep, 0.35), Math.max(2, size * 0.004), 'Roof ridge', 0.8);
  addStroke(shapes, `M${n(cx)} ${n(topY + depth / 2)}V${n(baseY + depth / 2)}`, mixHex(deep, wallLeft, 0.2), Math.max(2, size * 0.0035), 'Corner trim', 0.7);
  // Chimney and smoke.
  const chimneyX = cx - bw * 0.22;
  const chimneyY = topY - depth * 0.16;
  addShape(shapes, poly([{ x: chimneyX - size * 0.035, y: chimneyY }, { x: chimneyX + size * 0.01, y: chimneyY - size * 0.012 }, { x: chimneyX + size * 0.01, y: chimneyY - size * 0.1 }, { x: chimneyX - size * 0.035, y: chimneyY - size * 0.088 }]), deep, 'Chimney');
  for (let puff = 0; puff < 3; puff++) {
    addShape(shapes, circle(chimneyX + size * 0.02 + puff * size * 0.025, chimneyY - size * (0.12 + puff * 0.035), size * (0.018 + puff * 0.006)), mixHex(palette[1], sky, 0.3), 'Chimney smoke', 0.3 - puff * 0.06);
  }
  // Shop window on the left facade: two shelves packed with books.
  addShape(shapes, isoFaceQuad('left', cx, topY, bw, bh, depth, 0.06, 0.31, 0.94, 0.74), warm, 'Bookshop window');
  addStroke(shapes, isoFaceQuad('left', cx, topY, bw, bh, depth, 0.06, 0.31, 0.94, 0.74), deep, Math.max(2, size * 0.004), 'Window frame', 0.9);
  addStroke(shapes, `M${n(isoFacePoint('left', cx, topY, bw, bh, depth, 0.5, 0.31).x)} ${n(isoFacePoint('left', cx, topY, bw, bh, depth, 0.5, 0.31).y)}L${n(isoFacePoint('left', cx, topY, bw, bh, depth, 0.5, 0.74).x)} ${n(isoFacePoint('left', cx, topY, bw, bh, depth, 0.5, 0.74).y)}`, deep, Math.max(1.5, size * 0.0025), 'Window mullion', 0.75);
  for (const shelf of [0, 1]) {
    const shelfBottom = 0.5 + shelf * 0.2;
    for (let book = 0; book < 9; book++) {
      const u = 0.075 + book * 0.1;
      const top = shelfBottom - 0.13 * (0.55 + ((book * 7 + shelf * 3) % 5) / 8);
      const colors = [palette[3], palette[2], palette[4], palette[1], mixHex(palette[2], palette[4], 0.5)];
      addShape(shapes, isoFaceQuad('left', cx, topY, bw, bh, depth, u, top, u + 0.075, shelfBottom), colors[(book + shelf) % colors.length], 'Book in window', 0.95);
      addStroke(shapes, `M${n(isoFacePoint('left', cx, topY, bw, bh, depth, u + 0.037, top + 0.02).x)} ${n(isoFacePoint('left', cx, topY, bw, bh, depth, u + 0.037, top + 0.02).y)}V${n(isoFacePoint('left', cx, topY, bw, bh, depth, u + 0.037, shelfBottom - 0.02).y)}`, deep, Math.max(0.7, size * 0.001), 'Book spine', 0.35);
    }
    addStroke(shapes, `M${n(isoFacePoint('left', cx, topY, bw, bh, depth, 0.06, shelfBottom).x)} ${n(isoFacePoint('left', cx, topY, bw, bh, depth, 0.06, shelfBottom).y)}L${n(isoFacePoint('left', cx, topY, bw, bh, depth, 0.94, shelfBottom).x)} ${n(isoFacePoint('left', cx, topY, bw, bh, depth, 0.94, shelfBottom).y)}`, deep, Math.max(1.2, size * 0.002), 'Window shelf', 0.7);
  }
  // A lit reading nook in the window.
  addShape(shapes, ellipse(isoFacePoint('left', cx, topY, bw, bh, depth, 0.76, 0.62).x, isoFacePoint('left', cx, topY, bw, bh, depth, 0.76, 0.62).y, size * 0.02, size * 0.025), warm, 'Window lamp glow', 0.6);
  // Awning with alternating stripes and a scalloped edge. The canopy sits
  // above the window; previously its scallops covered the top shelf of books.
  const awningTop = 0.19;
  const awningBottom = 0.268;
  for (let stripe = 0; stripe < 8; stripe++) {
    const u0 = 0.02 + stripe * 0.12;
    const u1 = u0 + 0.12;
    addShape(shapes, isoFaceQuad('left', cx, topY, bw, bh, depth, u0, awningTop, u1, awningBottom), stripe % 2 ? palette[1] : palette[2], 'Awning stripe');
    const left = isoFacePoint('left', cx, topY, bw, bh, depth, u0, awningBottom);
    const right = isoFacePoint('left', cx, topY, bw, bh, depth, u1, awningBottom);
    const dip = size * 0.022;
    addShape(
      shapes,
      `M${n(left.x)} ${n(left.y)}C${n(left.x + (right.x - left.x) * 0.16)} ${n(left.y + dip)} ${n(right.x - (right.x - left.x) * 0.16)} ${n(right.y + dip)} ${n(right.x)} ${n(right.y)}Z`,
      stripe % 2 ? palette[1] : palette[2],
      'Awning scallop',
    );
  }
  addStroke(shapes, isoFaceQuad('left', cx, topY, bw, bh, depth, 0.02, awningBottom, 0.98, awningBottom), deep, Math.max(1.2, size * 0.002), 'Awning edge', 0.55);
  // Sign board with a geometric BOOKS wordmark.
  addShape(shapes, isoFaceQuad('left', cx, topY, bw, bh, depth, 0.16, 0.055, 0.84, 0.17), deep, 'Shop sign');
  addShape(shapes, isoFaceQuad('left', cx, topY, bw, bh, depth, 0.18, 0.07, 0.82, 0.155), palette[1], 'Shop sign face');
  const signCenter = isoFacePoint('left', cx, topY, bw, bh, depth, 0.5, 0.112);
  const signTextHeight = size * 0.017;
  const signTextWidth = wordWidth('BOOKS', signTextHeight, 0.26);
  drawWord(shapes, 'BOOKS', signCenter.x - signTextWidth / 2, signCenter.y - signTextHeight / 2, signTextHeight, deep, Math.max(1.6, size * 0.0028), 0.26, 0.95);
  // Perpendicular hanging sign at the corner.
  const hangY = topY + bh * 0.46;
  addStroke(shapes, `M${n(cx + size * 0.012)} ${n(hangY - size * 0.07)}V${n(hangY)}`, deep, Math.max(1.2, size * 0.002), 'Sign chain', 0.8);
  addShape(shapes, poly([{ x: cx + size * 0.012, y: hangY }, { x: cx + size * 0.12, y: hangY - size * 0.018 }, { x: cx + size * 0.12, y: hangY + size * 0.052 }, { x: cx + size * 0.012, y: hangY + size * 0.07 }]), deep, 'Hanging sign');
  addShape(shapes, poly([{ x: cx + size * 0.026, y: hangY + size * 0.01 }, { x: cx + size * 0.106, y: hangY - size * 0.003 }, { x: cx + size * 0.106, y: hangY + size * 0.038 }, { x: cx + size * 0.026, y: hangY + size * 0.052 }]), palette[1], 'Hanging sign face');
  addShape(shapes, rounded(cx + size * 0.045, hangY + size * 0.008, size * 0.04, size * 0.026, size * 0.003), palette[2], 'Hanging book icon');
  // Door and second window on the right facade.
  addShape(shapes, isoFaceQuad('right', cx, topY, bw, bh, depth, 0.56, 0.52, 0.86, 1), deep, 'Shop door');
  addShape(shapes, isoFaceQuad('right', cx, topY, bw, bh, depth, 0.6, 0.56, 0.82, 0.72), warm, 'Door window', 0.85);
  addShape(shapes, isoFaceQuad('right', cx, topY, bw, bh, depth, 0.14, 0.28, 0.46, 0.56), warm, 'Side window', 0.8);
  addStroke(shapes, isoFaceQuad('right', cx, topY, bw, bh, depth, 0.14, 0.28, 0.46, 0.56), deep, Math.max(1.5, size * 0.0025), 'Side window frame', 0.8);
  addShape(shapes, circle(isoFacePoint('right', cx, topY, bw, bh, depth, 0.8, 0.78).x, isoFacePoint('right', cx, topY, bw, bh, depth, 0.8, 0.78).y, size * 0.007), palette[4], 'Door handle');
  // Ivy along the corner.
  for (let ivy = 0; ivy < 9; ivy++) {
    const p = isoFacePoint('left', cx, topY, bw, bh, depth, 0.98, 0.1 + ivy * 0.09);
    addShape(shapes, leaf(p.x, p.y, size * 0.035, size * 0.014, ivy % 2 ? -0.8 : 2.2), palette[2], 'Ivy leaf', 0.85);
  }
  // Street furniture.
  const lampX = width * 0.17;
  const lampBase = height * 0.84;
  addStroke(shapes, `M${n(lampX)} ${n(lampBase)}V${n(lampBase - size * 0.3)}`, deep, Math.max(3, size * 0.005), 'Streetlamp post');
  addShape(shapes, poly([{ x: lampX - size * 0.035, y: lampBase - size * 0.3 }, { x: lampX + size * 0.035, y: lampBase - size * 0.3 }, { x: lampX + size * 0.025, y: lampBase - size * 0.36 }, { x: lampX - size * 0.025, y: lampBase - size * 0.36 }]), deep, 'Streetlamp head');
  addShape(shapes, circle(lampX, lampBase - size * 0.325, size * 0.026), warm, 'Streetlamp light');
  addShape(shapes, circle(lampX, lampBase - size * 0.325, size * 0.085), warm, 'Streetlamp glow', 0.12);
  // A single planter at the near corner; the second one used to stand in
  // front of the shop door and read as a bush growing indoors.
  const plant = { x: 0.36, y: 0.8 };
  addShape(shapes, rounded(width * plant.x - size * 0.035, height * plant.y, size * 0.07, size * 0.055, size * 0.008), palette[2], 'Planter');
  for (let leafIndex = 0; leafIndex < 5; leafIndex++) {
    addShape(shapes, leaf(width * plant.x, height * plant.y - leafIndex * size * 0.012, size * 0.06, size * 0.022, -1.2 + leafIndex * 0.55), leafIndex % 2 ? mixHex(palette[2], '#4f7a5a', 0.6) : mixHex(palette[2], '#7e9b82', 0.5), 'Planter leaf');
  }
  // A-frame chalkboard on the pavement.
  const boardX = width * 0.29;
  const boardY = height * 0.79;
  const boardW = size * 0.11;
  const boardH = size * 0.16;
  addShape(shapes, poly([{ x: boardX - boardW * 0.5, y: boardY }, { x: boardX + boardW * 0.4, y: boardY - boardH * 0.12 }, { x: boardX + boardW * 0.5, y: boardY + boardH }, { x: boardX - boardW * 0.4, y: boardY + boardH * 0.9 }]), palette[1], 'Chalkboard frame');
  addShape(shapes, poly([{ x: boardX - boardW * 0.4, y: boardY + boardH * 0.06 }, { x: boardX + boardW * 0.32, y: boardY - boardH * 0.04 }, { x: boardX + boardW * 0.4, y: boardY + boardH * 0.86 }, { x: boardX - boardW * 0.32, y: boardY + boardH * 0.78 }]), '#243b3a', 'Chalkboard');
  const openHeight = size * 0.022;
  const openWidth = wordWidth('OPEN', openHeight, 0.22);
  drawWord(shapes, 'OPEN', boardX - openWidth / 2, boardY + boardH * 0.34, openHeight, palette[1], Math.max(1, size * 0.0018), 0.22, 0.9);
  addStroke(shapes, `M${n(boardX - boardW * 0.24)} ${n(boardY + boardH * 0.62)}H${n(boardX + boardW * 0.22)}`, palette[1], Math.max(0.8, size * 0.0012), 'Chalk line', 0.55);
  // Delivery bicycle with a book basket, drawn directly so it stays legible
  // against the wet teal street.
  const bikeX = width * 0.79;
  const bikeY = height * 0.83;
  const bikeS = size * 0.2;
  const wheelR = bikeS * 0.15;
  const rearX = bikeX - bikeS * 0.24;
  const frontX = bikeX + bikeS * 0.24;
  for (const wheel of [rearX, frontX]) {
    addStroke(shapes, circle(wheel, bikeY - wheelR * 0.55, wheelR), palette[1], Math.max(2, bikeS * 0.018), 'Bicycle wheel');
    for (let spoke = 0; spoke < 6; spoke++) {
      const angle = (spoke / 6) * TAU;
      addStroke(shapes, `M${n(wheel)} ${n(bikeY - wheelR * 0.55)}L${n(wheel + Math.cos(angle) * wheelR)} ${n(bikeY - wheelR * 0.55 + Math.sin(angle) * wheelR)}`, palette[1], Math.max(0.7, bikeS * 0.006), 'Bicycle spoke', 0.45);
    }
  }
  addStroke(shapes, `M${n(rearX)} ${n(bikeY - wheelR * 0.55)}L${n(bikeX - bikeS * 0.04)} ${n(bikeY - bikeS * 0.24)}L${n(bikeX + bikeS * 0.1)} ${n(bikeY - bikeS * 0.24)}L${n(frontX)} ${n(bikeY - wheelR * 0.55)}M${n(bikeX - bikeS * 0.04)} ${n(bikeY - bikeS * 0.24)}L${n(bikeX - bikeS * 0.1)} ${n(bikeY - bikeS * 0.08)}L${n(rearX)} ${n(bikeY - wheelR * 0.55)}M${n(bikeX + bikeS * 0.1)} ${n(bikeY - bikeS * 0.24)}L${n(bikeX + bikeS * 0.16)} ${n(bikeY - bikeS * 0.36)}`, palette[1], Math.max(2, bikeS * 0.02), 'Bicycle frame');
  addStroke(shapes, `M${n(bikeX - bikeS * 0.13)} ${n(bikeY - bikeS * 0.08)}L${n(bikeX + bikeS * 0.02)} ${n(bikeY - bikeS * 0.08)}`, palette[1], Math.max(2, bikeS * 0.02), 'Bicycle chainstay');
  addShape(shapes, rounded(bikeX - bikeS * 0.12, bikeY - bikeS * 0.3, bikeS * 0.1, bikeS * 0.035, bikeS * 0.01), '#2c2119', 'Bicycle saddle');
  addStroke(shapes, `M${n(bikeX + bikeS * 0.1)} ${n(bikeY - bikeS * 0.24)}L${n(bikeX + bikeS * 0.14)} ${n(bikeY - bikeS * 0.38)}L${n(bikeX + bikeS * 0.22)} ${n(bikeY - bikeS * 0.38)}`, palette[1], Math.max(2, bikeS * 0.016), 'Bicycle handlebar');
  addShape(shapes, rounded(bikeX + bikeS * 0.15, bikeY - bikeS * 0.44, bikeS * 0.14, bikeS * 0.1, bikeS * 0.012), '#b8862f', 'Bicycle basket');
  addStroke(shapes, rounded(bikeX + bikeS * 0.15, bikeY - bikeS * 0.44, bikeS * 0.14, bikeS * 0.1, bikeS * 0.012), palette[1], Math.max(1.2, bikeS * 0.012), 'Bicycle basket rim', 0.8);
  for (let book = 0; book < 3; book++) {
    addShape(shapes, rounded(bikeX + bikeS * (0.17 + book * 0.035), bikeY - bikeS * (0.5 - book * 0.006), bikeS * 0.028, bikeS * 0.07, bikeS * 0.004), [palette[2], palette[3], palette[4]][book], 'Book in basket');
  }
  for (let puddle = 0; puddle < 4; puddle++) {
    const px = width * (0.3 + puddle * 0.14);
    const py = height * (0.82 + (puddle % 2) * 0.035);
    addShape(shapes, ellipse(px, py, size * (0.055 + puddle * 0.006), size * 0.012), mixHex(stone, sky, 0.4), 'Puddle', 0.5);
    addStroke(shapes, ellipse(px, py, size * (0.04 + puddle * 0.004), size * 0.008), palette[1], Math.max(0.8, size * 0.001), 'Puddle ripple', 0.35);
  }
  for (let drop = 0; drop < 40 + Math.round(detail * 14); drop++) {
    const x = rng() * width;
    const y = rng() * height * 0.86;
    const len = size * (0.018 + rng() * 0.026);
    addStroke(shapes, `M${n(x)} ${n(y)}L${n(x - len * 0.28)} ${n(y + len)}`, palette[1], Math.max(0.9, size * 0.0014), 'Rain', 0.28 + rng() * 0.24);
  }
  return {
    width,
    height,
    background: sky,
    shapes: ensureContrast(outlineScene(shapes, width, height, palette, sky), palette, sky),
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo isometric composer', style: 'isometric', motif: 'book', palette: palette.join(' '), seed: String(seed) },
  };
}

/** Stylised art-deco profile bust facing left. */
function decoProfilePath(cx: number, cy: number, w: number, h: number): string {
  const p = (x: number, y: number) => `${n(cx + x * w)} ${n(cy + y * h)}`;
  return `M${p(0.04, -0.5)}C${p(-0.12, -0.5)} ${p(-0.22, -0.36)} ${p(-0.22, -0.18)}C${p(-0.22, -0.08)} ${p(-0.26, -0.03)} ${p(-0.28, 0.02)}C${p(-0.3, 0.06)} ${p(-0.25, 0.08)} ${p(-0.24, 0.1)}C${p(-0.27, 0.13)} ${p(-0.23, 0.15)} ${p(-0.24, 0.18)}C${p(-0.25, 0.23)} ${p(-0.19, 0.27)} ${p(-0.12, 0.28)}C${p(-0.08, 0.29)} ${p(-0.07, 0.34)} ${p(-0.06, 0.38)}L${p(-0.38, 0.5)}L${p(0.4, 0.5)}L${p(0.34, 0.42)}C${p(0.22, 0.38)} ${p(0.14, 0.34)} ${p(0.12, 0.28)}C${p(0.12, 0.18)} ${p(0.22, 0.06)} ${p(0.23, -0.12)}C${p(0.24, -0.32)} ${p(0.18, -0.48)} ${p(0.04, -0.5)}Z`;
}

/**
 * Art-deco poster with a profile bust, sunburst, stepped skyline and a
 * geometric title plaque. The old branch drew a black circle with a star,
 * which had none of the movement's signature glamour.
 */
function composeArtDecoPoster(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  detail: number,
  background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const cx = width / 2;
  const deep = background && luminance(background) < 0.3 ? background : luminance(palette[0]) < 0.3 ? palette[0] : mixHex(palette[0], '#0d1b1e', 0.66);
  const goldHue = hueOf(palette[4]);
  const gold = goldHue >= 26 && goldHue <= 64 && luminance(palette[4]) > 0.35 ? palette[4] : '#d9ad3f';
  const cream = luminance(palette[1]) > 0.66 ? palette[1] : '#f3e7cf';
  const jade = mixHex(palette[2], '#1f4a3d', 0.5);
  addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, deep, 'Deco night');
  // Wide tonal bands keep the large dark field from going flat.
  for (let band = 0; band < 5; band++) {
    addShape(shapes, `M0 ${n(height * (0.16 + band * 0.15))}H${n(width)}V${n(height * (0.21 + band * 0.15))}H0Z`, band % 2 ? gold : cream, `Deco band ${band + 1}`, 0.025);
  }
  const burstX = cx;
  const burstY = height * 0.46;
  const rayCount = 40 + Math.round(detail * 8);
  for (let ray = 0; ray < rayCount; ray++) {
    const angle = (ray / rayCount) * TAU;
    const inner = size * 0.17;
    const outer = size * (ray % 2 ? 0.49 : 0.53);
    addStroke(
      shapes,
      `M${n(burstX + Math.cos(angle) * inner)} ${n(burstY + Math.sin(angle) * inner)}L${n(burstX + Math.cos(angle) * outer)} ${n(burstY + Math.sin(angle) * outer)}`,
      gold,
      Math.max(1, size * (ray % 2 ? 0.0022 : 0.0042)),
      'Deco sunray',
      ray % 2 ? 0.2 : 0.34,
    );
  }
  addShape(shapes, circle(burstX, burstY, size * 0.31), gold, 'Deco disc', 0.12);
  shapes.push({ d: ring(burstX, burstY, size * 0.31, size * 0.304), fill: gold, fillRule: 'evenodd', opacity: 0.55, name: 'Deco disc ring' });
  shapes.push({ d: ring(burstX, burstY, size * 0.255, size * 0.251), fill: cream, fillRule: 'evenodd', opacity: 0.3, name: 'Deco disc inner ring' });
  // Stepped skyscrapers at the base.
  for (const side of [-1, 1] as const) {
    const baseX = side < 0 ? width * 0.015 : width * 0.825;
    const baseW = width * 0.16;
    const peak = height * (side < 0 ? 0.6 : 0.56);
    const tower = mixHex(gold, deep, 0.62);
    addShape(
      shapes,
      poly([
        { x: baseX, y: height * 0.92 },
        { x: baseX + baseW, y: height * 0.92 },
        { x: baseX + baseW, y: peak + height * 0.055 },
        { x: baseX + baseW * 0.8, y: peak + height * 0.055 },
        { x: baseX + baseW * 0.8, y: peak },
        { x: baseX + baseW * 0.2, y: peak },
        { x: baseX + baseW * 0.2, y: peak + height * 0.055 },
        { x: baseX, y: peak + height * 0.055 },
      ]),
      tower,
      'Deco skyline',
    );
    for (let floor = 0; floor < 6; floor++) {
      const y = peak + height * 0.07 + floor * height * 0.035;
      addStroke(shapes, `M${n(baseX + baseW * 0.12)} ${n(y)}H${n(baseX + baseW * 0.88)}`, gold, Math.max(1, size * 0.0016), 'Deco window band', 0.35);
    }
    for (let spire = 0; spire < 2; spire++) {
      addStroke(shapes, `M${n(baseX + baseW * (0.35 + spire * 0.3))} ${n(peak)}V${n(peak - height * 0.05)}`, gold, Math.max(1, size * 0.002), 'Deco spire', 0.6);
    }
  }
  // A low fan anchors the bust.
  for (let ray = 0; ray < 15; ray++) {
    const angle = Math.PI + (ray / 14) * Math.PI;
    addStroke(
      shapes,
      `M${n(cx)} ${n(height * 0.95)}L${n(cx + Math.cos(angle) * size * 0.4)} ${n(height * 0.95 + Math.sin(angle) * size * 0.4)}`,
      ray % 2 ? gold : cream,
      Math.max(1, size * 0.002),
      'Deco fan',
      0.16,
    );
  }
  // Profile bust: hair halo, cream face, jade gown, jewellery.
  const bx = cx + size * 0.012;
  const by = height * 0.48;
  const bw = size * 0.4;
  const bh = size * 0.56;
  addShape(shapes, ellipse(bx + bw * 0.05, by - bh * 0.08, bw * 0.31, bh * 0.4), mixHex(gold, deep, 0.28), 'Deco hair');
  addShape(shapes, decoProfilePath(bx, by, bw, bh), cream, 'Deco profile');
  addStroke(shapes, `M${n(bx - bw * 0.2)} ${n(by - bh * 0.33)}C${n(bx - bw * 0.05)} ${n(by - bh * 0.5)} ${n(bx + bw * 0.16)} ${n(by - bh * 0.47)} ${n(bx + bw * 0.24)} ${n(by - bh * 0.28)}`, gold, Math.max(2, size * 0.0045), 'Deco headband', 0.85);
  addStroke(shapes, `M${n(bx - bw * 0.16)} ${n(by - bh * 0.1)}C${n(bx - bw * 0.11)} ${n(by - bh * 0.135)} ${n(bx - bw * 0.05)} ${n(by - bh * 0.135)} ${n(bx - bw * 0.015)} ${n(by - bh * 0.1)}`, deep, Math.max(1.6, size * 0.003), 'Deco eye', 0.9);
  addStroke(shapes, `M${n(bx - bw * 0.17)} ${n(by - bh * 0.175)}C${n(bx - bw * 0.11)} ${n(by - bh * 0.2)} ${n(bx - bw * 0.05)} ${n(by - bh * 0.2)} ${n(bx - bw * 0.01)} ${n(by - bh * 0.18)}`, deep, Math.max(1.4, size * 0.0024), 'Deco brow', 0.75);
  addStroke(shapes, `M${n(bx - bw * 0.25)} ${n(by + bh * 0.12)}C${n(bx - bw * 0.21)} ${n(by + bh * 0.145)} ${n(bx - bw * 0.16)} ${n(by + bh * 0.145)} ${n(bx - bw * 0.13)} ${n(by + bh * 0.12)}`, '#b4475a', Math.max(2, size * 0.0042), 'Deco lips', 0.95);
  addStroke(shapes, `M${n(bx - bw * 0.04)} ${n(by + bh * 0.08)}V${n(by + bh * 0.18)}`, gold, Math.max(1.4, size * 0.0024), 'Deco earring chain', 0.85);
  addShape(shapes, circle(bx - bw * 0.04, by + bh * 0.19, size * 0.011), gold, 'Deco earring');
  addShape(shapes, circle(bx - bw * 0.04, by + bh * 0.225, size * 0.007), cream, 'Deco earring drop');
  addShape(
    shapes,
    `M${n(bx - bw * 0.38)} ${n(by + bh * 0.5)}L${n(bx - bw * 0.31)} ${n(by + bh * 0.41)}C${n(bx - bw * 0.18)} ${n(by + bh * 0.36)} ${n(bx + bw * 0.17)} ${n(by + bh * 0.36)} ${n(bx + bw * 0.33)} ${n(by + bh * 0.43)}L${n(bx + bw * 0.4)} ${n(by + bh * 0.5)}Z`,
    jade,
    'Deco gown',
  );
  addStroke(shapes, `M${n(bx - bw * 0.2)} ${n(by + bh * 0.4)}C${n(bx - bw * 0.08)} ${n(by + bh * 0.45)} ${n(bx + bw * 0.12)} ${n(by + bh * 0.45)} ${n(bx + bw * 0.22)} ${n(by + bh * 0.4)}`, gold, Math.max(1.6, size * 0.0028), 'Deco neckline', 0.8);
  for (let bead = 0; bead < 5; bead++) {
    const t = bead / 4;
    addShape(shapes, circle(bx - bw * 0.12 + t * bw * 0.24, by + bh * 0.435 + Math.sin(t * Math.PI) * bh * 0.035, size * 0.0045), gold, 'Deco necklace bead', 0.9);
  }
  // Frame and title plaque.
  const margin = size * 0.045;
  addStroke(shapes, `M${n(margin)} ${n(margin)}H${n(width - margin)}V${n(height - margin)}H${n(margin)}Z`, gold, Math.max(2, size * 0.0032), 'Deco frame', 0.8);
  addStroke(shapes, `M${n(margin * 1.35)} ${n(margin * 1.35)}H${n(width - margin * 1.35)}V${n(height - margin * 1.35)}H${n(margin * 1.35)}Z`, gold, Math.max(0.8, size * 0.001), 'Deco frame inner', 0.32);
  const corners: Array<[number, number, number, number]> = [
    [margin, margin, 1, 1],
    [width - margin, margin, -1, 1],
    [margin, height - margin, 1, -1],
    [width - margin, height - margin, -1, -1],
  ];
  for (const [x, y, sx, sy] of corners) {
    addStroke(shapes, `M${n(x + sx * size * 0.07)} ${n(y)}H${n(x)}V${n(y + sy * size * 0.07)}`, gold, Math.max(1.4, size * 0.0024), 'Deco corner', 0.7);
    addStroke(shapes, `M${n(x + sx * size * 0.042)} ${n(y + sy * size * 0.014)}H${n(x + sx * size * 0.014)}V${n(y + sy * size * 0.042)}`, gold, Math.max(1, size * 0.0014), 'Deco corner inner', 0.5);
  }
  const titleHeight = size * 0.042;
  const titleWidth = wordWidth('ART DECO', titleHeight, 0.32);
  addShape(shapes, rounded(cx - titleWidth * 0.62, height * 0.056, titleWidth * 1.24, titleHeight * 1.5, size * 0.006), deep, 'Deco title plaque', 0.86);
  addStroke(shapes, `M${n(cx - titleWidth * 0.58)} ${n(height * 0.059)}H${n(cx + titleWidth * 0.58)}M${n(cx - titleWidth * 0.58)} ${n(height * 0.059 + titleHeight * 1.47)}H${n(cx + titleWidth * 0.58)}`, gold, Math.max(0.8, size * 0.0012), 'Deco title rule', 0.55);
  drawWord(shapes, 'ART DECO', cx - titleWidth / 2, height * 0.077, titleHeight, gold, Math.max(1.6, size * 0.0032), 0.32);
  for (const side of [-1, 1] as const) {
    addShape(shapes, star(cx + side * (titleWidth * 0.68), height * 0.086, size * 0.012, size * 0.004, 4), gold, 'Deco diamond');
  }
  const yearHeight = size * 0.02;
  const yearWidth = wordWidth('1925', yearHeight, 0.3);
  drawWord(shapes, '1925', cx - yearWidth / 2, height * 0.9, yearHeight, gold, Math.max(1, size * 0.0016), 0.3, 0.75);
  addStroke(shapes, `M${n(cx - size * 0.07)} ${n(height * 0.885)}H${n(cx + size * 0.07)}`, gold, Math.max(0.8, size * 0.0012), 'Deco year rule', 0.4);
  return {
    width,
    height,
    background: deep,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo art deco composer', style: 'poster', motif: 'face', palette: palette.join(' '), seed: String(seed) },
  };
}

/** Rustic produce poster for farmers-market prompts. */
function composeFarmersMarketPoster(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  detail: number,
  background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const cx = width / 2;
  const paper = background && luminance(background) > 0.68 ? background : luminance(palette[1]) > 0.68 ? palette[1] : '#f7f0dd';
  const green = mixHex(palette[2], '#274a34', 0.55);
  const greenDeep = mixHex(green, '#13261c', 0.35);
  const gold = '#e0a93f';
  const cream = '#fbf4e2';
  const sky = mixHex(palette[3], '#dfe9d5', 0.55);
  addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, paper, 'Paper');
  const archLeft = width * 0.19;
  const archRight = width * 0.81;
  const archBottom = height * 0.75;
  const archTop = height * 0.17;
  const archR = (archRight - archLeft) / 2;
  const arch = `M${n(archLeft)} ${n(archBottom)}V${n(archTop + archR)}A${n(archR)} ${n(archR)} 0 0 1 ${n(archRight)} ${n(archTop + archR)}V${n(archBottom)}Z`;
  addShape(shapes, arch, sky, 'Arch sky');
  // Sun and field bands inside the arch.
  addShape(shapes, circle(cx, height * 0.31, size * 0.078), gold, 'Market sun');
  addShape(shapes, circle(cx, height * 0.31, size * 0.095), gold, 'Market sun halo', 0.16);
  for (let ray = 0; ray < 16; ray++) {
    const angle = (ray / 16) * TAU;
    addStroke(
      shapes,
      `M${n(cx + Math.cos(angle) * size * 0.1)} ${n(height * 0.31 + Math.sin(angle) * size * 0.1)}L${n(cx + Math.cos(angle) * size * (ray % 2 ? 0.118 : 0.132))} ${n(height * 0.31 + Math.sin(angle) * size * (ray % 2 ? 0.118 : 0.132))}`,
      gold,
      Math.max(1.2, size * 0.0026),
      'Market sun ray',
      0.7,
    );
  }
  const fieldBand = (baseY: number, amp: number, color: string, opacity = 1) => {
    let d = `M${n(archLeft)} ${n(archBottom)}V${n(baseY)}`;
    let prevX = archLeft;
    let prevY = baseY;
    for (let step = 1; step <= 8; step++) {
      const x = archLeft + (step / 8) * (archRight - archLeft);
      const y = baseY - Math.sin(step * 1.45) * amp - (step % 2 ? amp * 0.35 : 0);
      d += `C${n(prevX + (x - prevX) * 0.4)} ${n(prevY)} ${n(prevX + (x - prevX) * 0.6)} ${n(y)} ${n(x)} ${n(y)}`;
      prevX = x;
      prevY = y;
    }
    d += `V${n(archBottom)}Z`;
    addShape(shapes, d, color, 'Market field', opacity);
  };
  fieldBand(height * 0.53, size * 0.03, mixHex(green, sky, 0.55));
  fieldBand(height * 0.62, size * 0.04, green);
  fieldBand(height * 0.7, size * 0.035, greenDeep);
  // A few field rows for texture.
  for (let row = 0; row < 4; row++) {
    const y = height * (0.6 + row * 0.032);
    for (let step = 0; step < 7; step++) {
      const x = archLeft + ((step + 0.5) / 7) * (archRight - archLeft) + (row % 2 ? width * 0.015 : 0);
      addStroke(shapes, `M${n(x)} ${n(y)}l${n(-size * 0.012)} ${n(size * 0.02)}`, cream, Math.max(1, size * 0.0016), 'Field row', 0.35);
    }
  }
  addStroke(shapes, arch, green, Math.max(4, size * 0.007), 'Arch frame', 0.95);
  addStroke(shapes, `M${n(archLeft + size * 0.014)} ${n(archBottom - size * 0.012)}V${n(archTop + archR)}A${n(archR - size * 0.014)} ${n(archR - size * 0.014)} 0 0 1 ${n(archRight - size * 0.014)} ${n(archTop + archR)}V${n(archBottom - size * 0.012)}`, gold, Math.max(1, size * 0.0016), 'Arch gold line', 0.7);
  // Gingham strip.
  const stripTop = height * 0.86;
  const stripBottom = height * 0.94;
  addShape(shapes, `M0 ${n(stripTop)}H${n(width)}V${n(stripBottom)}H0Z`, cream, 'Gingham base');
  const squares = 10 + Math.round(detail * 3);
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < squares; column++) {
      if ((row + column) % 2 === 0) continue;
      const x = (column / squares) * width;
      const y = stripTop + (row / 3) * (stripBottom - stripTop);
      addShape(shapes, `M${n(x)} ${n(y)}H${n(x + width / squares)}V${n(y + (stripBottom - stripTop) / 3)}H${n(x)}Z`, green, 'Gingham check', 0.22);
    }
  }
  addStroke(shapes, `M0 ${n(stripTop)}H${n(width)}M0 ${n(stripBottom)}H${n(width)}`, green, Math.max(1, size * 0.0018), 'Gingham rule', 0.5);
  // Crate.
  const crateW = width * 0.44;
  const crateH = height * 0.15;
  const crateX = cx - crateW / 2;
  const crateY = height * 0.6;
  addShape(shapes, `M${n(crateX)} ${n(crateY)}H${n(crateX + crateW)}V${n(crateY + crateH)}H${n(crateX)}Z`, '#a7653d', 'Produce crate');
  addShape(shapes, `M${n(crateX - size * 0.012)} ${n(crateY - size * 0.014)}H${n(crateX + crateW + size * 0.012)}V${n(crateY + size * 0.026)}H${n(crateX - size * 0.012)}Z`, '#8a5a3b', 'Crate rim');
  addShape(shapes, `M${n(crateX)} ${n(crateY + crateH * 0.92)}H${n(crateX + crateW)}V${n(crateY + crateH)}H${n(crateX)}Z`, '#7a4a2f', 'Crate foot');
  for (let slat = 1; slat < 6; slat++) {
    const x = crateX + (slat / 6) * crateW;
    addStroke(shapes, `M${n(x)} ${n(crateY + size * 0.018)}V${n(crateY + crateH * 0.92)}`, '#7a4a2f', Math.max(1, size * 0.0022), 'Crate slat', 0.7);
  }
  for (let plank = 1; plank < 3; plank++) {
    const y = crateY + (plank / 3) * crateH;
    addStroke(shapes, `M${n(crateX)} ${n(y)}H${n(crateX + crateW)}`, '#7a4a2f', Math.max(1, size * 0.002), 'Crate plank', 0.55);
  }
  addStroke(shapes, `M${n(crateX)} ${n(crateY)}H${n(crateX + crateW)}V${n(crateY + crateH)}H${n(crateX)}Z`, greenDeep, Math.max(2, size * 0.0032), 'Crate outline', 0.8);
  for (const handle of [-1, 1] as const) {
    const hx = handle < 0 ? crateX - size * 0.008 : crateX + crateW - size * 0.012;
    addShape(shapes, rounded(hx, crateY + crateH * 0.3, size * 0.02, crateH * 0.34, size * 0.006), '#7a4a2f', 'Crate handle');
    addShape(shapes, rounded(hx + size * 0.005, crateY + crateH * 0.36, size * 0.01, crateH * 0.22, size * 0.004), cream, 'Crate handle cut', 0.25);
  }
  // Produce spilling over the rim.
  const produceY = crateY - size * 0.005;
  for (const carrot of [
    { x: 0.37, y: 0.535, scale: 0.135 },
    { x: 0.43, y: 0.515, scale: 0.15 },
    { x: 0.49, y: 0.54, scale: 0.13 },
  ]) {
    shapes.push(...silhouette('carrot', width * carrot.x, height * carrot.y, size * carrot.scale, rng));
  }
  const tomato = (x: number, y: number, radius: number) => {
    addShape(shapes, circle(x, y, radius), '#c94c3f', 'Tomato');
    addStroke(shapes, circle(x, y, radius), '#7d2f28', Math.max(1.2, size * 0.0018), 'Tomato outline', 0.55);
    addShape(shapes, circle(x - radius * 0.32, y - radius * 0.34, radius * 0.26), '#e2725b', 'Tomato highlight', 0.7);
    addShape(shapes, star(x, y - radius * 0.9, radius * 0.46, radius * 0.15, 5), '#3f6b45', 'Tomato calyx');
    addStroke(shapes, `M${n(x)} ${n(y - radius * 0.9)}V${n(y - radius * 1.3)}`, '#2f6b52', Math.max(1.2, size * 0.002), 'Tomato stem');
  };
  tomato(width * 0.535, produceY - size * 0.042, size * 0.05);
  tomato(width * 0.625, produceY - size * 0.038, size * 0.045);
  tomato(width * 0.578, produceY - size * 0.108, size * 0.039);
  const greens = (x: number, y: number, radius: number) => {
    for (let leafIndex = 0; leafIndex < 6; leafIndex++) {
      const angle = -1.9 + leafIndex * 0.42;
      addShape(shapes, leaf(x + Math.cos(angle) * radius * 0.3, y + Math.sin(angle) * radius * 0.25, radius * 0.95, radius * 0.36, angle), leafIndex % 2 ? '#4f7a5a' : '#2f6b52', 'Leafy greens');
    }
    addShape(shapes, circle(x, y + radius * 0.12, radius * 0.4), '#7e9b82', 'Greens heart');
  };
  greens(width * 0.69, produceY - size * 0.055, size * 0.085);
  greens(width * 0.755, produceY - size * 0.035, size * 0.065);
  // Wheat flanking the arch.
  shapes.push(...silhouette('wheat', width * 0.135, height * 0.73, size * 0.22, rng));
  shapes.push(...silhouette('wheat', width * 0.865, height * 0.74, size * 0.2, rng));
  // Wildflower clusters replace the old pointed sprigs, which read as arrows.
  for (const flower of [
    { x: 0.1, y: 0.79, scale: 0.045 },
    { x: 0.9, y: 0.8, scale: 0.04 },
  ]) {
    const fx = width * flower.x;
    const fy = height * flower.y;
    const fr = size * flower.scale;
    addStroke(shapes, `M${n(fx)} ${n(fy + fr * 0.4)}V${n(fy + fr * 2.2)}`, green, Math.max(1.4, size * 0.0022), 'Wildflower stem', 0.8);
    for (let petal = 0; petal < 6; petal++) {
      const angle = (petal / 6) * TAU;
      addShape(shapes, ellipse(fx + Math.cos(angle) * fr * 0.55, fy + Math.sin(angle) * fr * 0.55, fr * 0.42, fr * 0.22, angle), petal % 2 ? '#d37893' : '#e8b23a', 'Wildflower petal', 0.95);
    }
    addShape(shapes, circle(fx, fy, fr * 0.32), greenDeep, 'Wildflower centre');
    addShape(shapes, leaf(fx - fr * 0.6, fy + fr * 1.2, fr * 1.4, fr * 0.4, 2.5), green, 'Wildflower leaf');
  }
  // Hanging price tag.
  addStroke(shapes, `M${n(crateX + crateW * 0.88)} ${n(crateY + size * 0.02)}L${n(crateX + crateW * 0.95)} ${n(crateY - size * 0.06)}`, greenDeep, Math.max(1, size * 0.0018), 'Tag string', 0.8);
  addShape(shapes, rounded(crateX + crateW * 0.9, crateY - size * 0.025, size * 0.09, size * 0.058, size * 0.006), cream, 'Price tag');
  addStroke(shapes, rounded(crateX + crateW * 0.9, crateY - size * 0.025, size * 0.09, size * 0.058, size * 0.006), greenDeep, Math.max(1.4, size * 0.0024), 'Price tag border', 0.9);
  addShape(shapes, circle(crateX + crateW * 0.908, crateY - size * 0.012, size * 0.004), greenDeep, 'Tag hole');
  const tagHeight = size * 0.016;
  const tagWidth = wordWidth('LOCAL', tagHeight, 0.2);
  drawWord(shapes, 'LOCAL', crateX + crateW * 0.9 + size * 0.045 - tagWidth / 2, crateY + size * 0.002, tagHeight, greenDeep, Math.max(1, size * 0.0016), 0.2);
  addStroke(shapes, `M${n(crateX + crateW * 0.918)} ${n(crateY + size * 0.024)}H${n(crateX + crateW * 0.968)}`, greenDeep, Math.max(0.8, size * 0.0012), 'Tag line', 0.4);
  // Ribbon banner.
  const bannerY = height * 0.075;
  const bannerH = height * 0.068;
  addShape(shapes, poly([{ x: width * 0.1, y: bannerY }, { x: width * 0.9, y: bannerY }, { x: width * 0.86, y: bannerY + bannerH }, { x: width * 0.14, y: bannerY + bannerH }]), greenDeep, 'Banner');
  addShape(shapes, poly([{ x: width * 0.1, y: bannerY }, { x: width * 0.04, y: bannerY + bannerH * 0.2 }, { x: width * 0.07, y: bannerY + bannerH * 0.55 }, { x: width * 0.04, y: bannerY + bannerH * 0.9 }, { x: width * 0.1, y: bannerY + bannerH }]), green, 'Banner tail');
  addShape(shapes, poly([{ x: width * 0.9, y: bannerY }, { x: width * 0.96, y: bannerY + bannerH * 0.2 }, { x: width * 0.93, y: bannerY + bannerH * 0.55 }, { x: width * 0.96, y: bannerY + bannerH * 0.9 }, { x: width * 0.9, y: bannerY + bannerH }]), green, 'Banner tail');
  addStroke(shapes, `M${n(width * 0.13)} ${n(bannerY + size * 0.006)}H${n(width * 0.87)}M${n(width * 0.13)} ${n(bannerY + bannerH - size * 0.006)}H${n(width * 0.87)}`, gold, Math.max(1, size * 0.0016), 'Banner rule', 0.7);
  const bannerTextHeight = size * 0.03;
  const bannerTextWidth = wordWidth('FARMERS MARKET', bannerTextHeight, 0.22);
  drawWord(shapes, 'FARMERS MARKET', cx - bannerTextWidth / 2, bannerY + bannerH * 0.33, bannerTextHeight, cream, Math.max(1.6, size * 0.0028), 0.22);
  const freshHeight = size * 0.023;
  const freshWidth = wordWidth('FRESH LOCAL', freshHeight, 0.24);
  drawWord(shapes, 'FRESH LOCAL', cx - freshWidth / 2, height * 0.8, freshHeight, greenDeep, Math.max(1.4, size * 0.0024), 0.24);
  for (const side of [-1, 1] as const) {
    addShape(shapes, star(cx + side * (freshWidth * 0.62), height * 0.812, size * 0.009, size * 0.0035, 4), gold, 'Market star');
  }
  // Bees.
  for (const bee of [
    { x: 0.15, y: 0.28 },
    { x: 0.84, y: 0.35 },
  ]) {
    addShape(shapes, ellipse(width * bee.x, height * bee.y, size * 0.017, size * 0.011), '#e8b23a', 'Bee');
    addShape(shapes, circle(width * bee.x - size * 0.013, height * bee.y - size * 0.002, size * 0.006), '#2c2119', 'Bee head');
    addShape(shapes, ellipse(width * bee.x - size * 0.003, height * bee.y, size * 0.0035, size * 0.009), '#2c2119', 'Bee band');
    addShape(shapes, ellipse(width * bee.x + size * 0.006, height * bee.y, size * 0.003, size * 0.008), '#2c2119', 'Bee band');
    addShape(shapes, ellipse(width * bee.x - size * 0.006, height * bee.y - size * 0.012, size * 0.009, size * 0.006, -0.5), cream, 'Bee wing', 0.8);
    addShape(shapes, ellipse(width * bee.x + size * 0.008, height * bee.y - size * 0.01, size * 0.008, size * 0.005, 0.5), cream, 'Bee wing', 0.8);
  }
  addStroke(shapes, `M${n(size * 0.035)} ${n(size * 0.035)}H${n(width - size * 0.035)}V${n(height - size * 0.035)}H${n(size * 0.035)}Z`, green, Math.max(2, size * 0.0028), 'Poster frame', 0.8);
  return {
    width,
    height,
    background: paper,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo farmers market composer', style: 'poster', motif: 'carrot', palette: palette.join(' '), seed: String(seed) },
  };
}

/** Lush tropical repeat with large monstera, palm, hibiscus and fern motifs. */
function composeTropicalPattern(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  detail: number,
  background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const deep = background && luminance(background) < 0.3 ? background : mixHex(palette[0], '#0c2f23', 0.62);
  // The row count drives three alternating decorations below — the half-drop,
  // the sprig parity and the banana-leaf triple — whose periods are 2 and 3, so
  // the count has to be a multiple of both. Five rows made each of them restart
  // out of phase at the stacked seam, which reads as a band every second repeat.
  const columns = 4;
  const rows = 6;
  const cellW = width / columns;
  const cellH = height / rows;
  addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, deep, 'Jungle ground');
  for (let blob = 0; blob < 7; blob++) {
    addShape(shapes, circle(width * ((blob * 0.37) % 1), height * ((blob * 0.61) % 1), Math.min(cellW, cellH) * (0.5 + (blob % 3) * 0.16)), blob % 2 ? '#1f4a3d' : '#2f6b52', 'Jungle depth', 0.14);
  }
  const motifs: Motif[] = ['monstera', 'palm', 'hibiscus', 'fern'];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const motif = motifs[(row * 2 + column) % motifs.length];
      const x = (column + 0.5) * cellW + (row % 2 ? cellW * 0.5 : 0);
      const y = (row + 0.5) * cellH;
      const scale = Math.min(cellW, cellH) * (motif === 'hibiscus' ? 0.8 : 1.02) * (0.92 + ((row + column) % 3) * 0.09);
      const angle = ((((row % 3) * 2 + column * 2) % 5) - 2) * 0.22;
      // A large, low-contrast leaf behind each motif closes the gaps and makes
      // the repeat read as dense jungle rather than scattered clip-art.
      const backdrop = silhouette('monstera', x - cellW * 0.24, y + cellH * 0.06, scale * 1.3, rng).map((shape) => ({
        ...shape,
        d: rotatePath(shape.d, angle + 0.7, x - cellW * 0.24, y + cellH * 0.06),
        opacity: 0.3,
      }));
      shapes.push(...backdrop);
      const motifShapes = silhouette(motif, x, y, scale, rng).map((shape) => ({
        ...shape,
        d: rotatePath(shape.d, angle, x, y),
      }));
      shapes.push(...motifShapes);
      if ((row * 2 + column) % 3 === 0) {
        const bx = x + cellW * 0.3;
        const by = y - cellH * 0.18;
        addShape(shapes, leaf(bx, by, cellW * 1.05, cellW * 0.17, -0.9 + angle), '#3f6b45', 'Banana leaf');
        addShape(shapes, leaf(bx, by, cellW * 0.92, cellW * 0.055, -0.9 + angle), '#7e9b82', 'Banana rib', 0.7);
      }
      // A small secondary sprig fills the gaps between the large leaves.
      if ((row + column) % 2 === 0) {
        const sprig = silhouette('leaf', x + cellW * 0.3, y - cellH * 0.28, scale * 0.42, rng).map((shape) => ({
          ...shape,
          d: rotatePath(shape.d, angle + 1.2, x + cellW * 0.3, y - cellH * 0.28),
          fill: shape.fill ? (shape.fill === '#2f6b52' ? '#7e9b82' : shape.fill) : shape.fill,
          opacity: 0.85,
        }));
        shapes.push(...sprig);
      }
      if ((row + column) % 3 === 0) {
        addShape(shapes, circle(x + cellW * 0.34, y + cellH * 0.3, scale * 0.028), '#e8b23a', 'Golden berry', 0.9);
        addShape(shapes, circle(x - cellW * 0.32, y - cellH * 0.3, scale * 0.02), '#f3d9a4', 'Seed', 0.8);
      }
    }
  }
  // Fine gold pin-dots give the repeat a printed textile finish.
  for (let dot = 0; dot < 26 + Math.round(detail * 10); dot++) {
    addShape(shapes, circle(width * ((dot * 0.271) % 1), height * ((dot * 0.619) % 1), Math.max(1.2, Math.min(width, height) * 0.0022)), dot % 3 ? '#e8b23a' : '#f3d9a4', 'Pin dot', 0.45);
  }
  return {
    width,
    height,
    background: deep,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo tropical pattern composer', style: 'pattern', motif: 'monstera', palette: palette.join(' '), seed: String(seed), tilePitch: `${columns}x${rows}` },
  };
}

/** Front-facing celestial goddess framed by a crescent moon and star field. */
function composeCelestialGoddess(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  detail: number,
  background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const cx = width / 2;
  const night = background && luminance(background) < 0.34 ? background : mixHex(palette[0], '#0a1230', 0.6);
  const gold = '#e8c26a';
  const cream = '#f6e8d2';
  const hair = mixHex('#3a3f6e', palette[0], 0.28);
  const robe = mixHex(palette[2], '#20384a', 0.42);
  const robeLight = mixHex(robe, '#8a8fc0', 0.28);
  const headY = height * 0.4;
  addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, night, 'Night sky');
  for (let index = 0; index < 90 + Math.round(detail * 24); index++) {
    const x = rng() * width;
    const y = rng() * height;
    const r = size * (0.002 + rng() * 0.006);
    addShape(shapes, star(x, y, r * 2.3, r, index % 5 === 0 ? 4 : 5), index % 7 === 0 ? gold : cream, 'Star', 0.25 + rng() * 0.65);
  }
  // Halo and crescent moon behind the head.
  addShape(shapes, circle(cx, headY, size * 0.31), gold, 'Moon halo', 0.07);
  shapes.push({ d: ring(cx, headY, size * 0.285, size * 0.278), fill: gold, fillRule: 'evenodd', opacity: 0.55, name: 'Halo ring' });
  shapes.push({ d: ring(cx, headY, size * 0.24, size * 0.235), fill: gold, fillRule: 'evenodd', opacity: 0.3, name: 'Halo inner ring' });
  addShape(shapes, circle(cx + size * 0.035, headY - size * 0.19, size * 0.085), gold, 'Crescent moon');
  addShape(shapes, circle(cx + size * 0.067, headY - size * 0.2, size * 0.082), night, 'Crescent cut');
  // A second, smaller crescent beside the head makes the lunar identity clear
  // even where the hair overlaps the large halo moon.
  addShape(shapes, circle(cx + size * 0.185, headY - size * 0.08, size * 0.048), gold, 'Moon companion');
  addShape(shapes, circle(cx + size * 0.203, headY - size * 0.086, size * 0.046), night, 'Moon companion cut');
  // Two constellation groups in the upper corners.
  const constellation = (points: Array<[number, number]>) => {
    points.forEach(([px, py], index) => {
      const x = width * px;
      const y = height * py;
      addShape(shapes, star(x, y, size * 0.012, size * 0.005, 4), cream, 'Constellation star', 0.9);
      if (index > 0) {
        const [qx, qy] = points[index - 1];
        addStroke(shapes, `M${n(width * qx)} ${n(height * qy)}L${n(x)} ${n(y)}`, gold, Math.max(0.8, size * 0.0012), 'Constellation line', 0.45);
      }
    });
  };
  constellation([[0.08, 0.18], [0.14, 0.1], [0.21, 0.16], [0.27, 0.08], [0.33, 0.17]]);
  constellation([[0.68, 0.12], [0.74, 0.06], [0.81, 0.14], [0.89, 0.09]]);
  // Hair mass and side locks.
  addShape(shapes, rounded(cx - size * 0.15, headY - size * 0.135, size * 0.3, size * 0.36, size * 0.15), hair, 'Hair');
  addShape(shapes, ellipse(cx - size * 0.135, headY + size * 0.13, size * 0.075, size * 0.16, -0.16), hair, 'Hair lock');
  addShape(shapes, ellipse(cx + size * 0.135, headY + size * 0.13, size * 0.075, size * 0.16, 0.16), hair, 'Hair lock');
  // Robe and neck.
  const shoulderY = height * 0.56;
  addShape(shapes, `M${n(cx - size * 0.075)} ${n(shoulderY)}C${n(cx - size * 0.17)} ${n(shoulderY + height * 0.02)} ${n(cx - size * 0.31)} ${n(height * 0.68)} ${n(cx - size * 0.37)} ${n(height)}L${n(cx + size * 0.37)} ${n(height)}C${n(cx + size * 0.31)} ${n(height * 0.68)} ${n(cx + size * 0.17)} ${n(shoulderY + height * 0.02)} ${n(cx + size * 0.075)} ${n(shoulderY)}Z`, robe, 'Robe');
  addStroke(shapes, `M${n(cx - size * 0.075)} ${n(shoulderY + size * 0.02)}C${n(cx - size * 0.02)} ${n(shoulderY + size * 0.07)} ${n(cx + size * 0.02)} ${n(shoulderY + size * 0.07)} ${n(cx + size * 0.075)} ${n(shoulderY + size * 0.02)}`, gold, Math.max(1.5, size * 0.003), 'Robe neckline', 0.8);
  // Long hair falling over the shoulders frames the face and separates the
  // hair mass from the night sky.
  addShape(shapes, ellipse(cx - size * 0.155, shoulderY + size * 0.075, size * 0.055, size * 0.18, -0.12), hair, 'Hair lock');
  addShape(shapes, ellipse(cx + size * 0.155, shoulderY + size * 0.075, size * 0.055, size * 0.18, 0.12), hair, 'Hair lock');
  for (const side of [-1, 1] as const) {
    for (let strand = 0; strand < 3; strand++) {
      addStroke(
        shapes,
        `M${n(cx + side * size * (0.15 + strand * 0.014))} ${n(headY + size * 0.18)}C${n(cx + side * size * (0.18 + strand * 0.012))} ${n(shoulderY + size * 0.02)} ${n(cx + side * size * (0.15 + strand * 0.01))} ${n(shoulderY + size * 0.12)} ${n(cx + side * size * (0.17 + strand * 0.008))} ${n(shoulderY + size * 0.2)}`,
        gold,
        Math.max(0.8, size * 0.0013),
        'Hair strand',
        0.4,
      );
    }
  }
  // Arms and hands cradling a small moon.
  addStroke(shapes, `M${n(cx - size * 0.135)} ${n(shoulderY + size * 0.045)}C${n(cx - size * 0.155)} ${n(shoulderY + size * 0.13)} ${n(cx - size * 0.1)} ${n(shoulderY + size * 0.2)} ${n(cx - size * 0.042)} ${n(shoulderY + size * 0.238)}`, robeLight, Math.max(4, size * 0.042), 'Arm');
  addStroke(shapes, `M${n(cx + size * 0.135)} ${n(shoulderY + size * 0.045)}C${n(cx + size * 0.155)} ${n(shoulderY + size * 0.13)} ${n(cx + size * 0.1)} ${n(shoulderY + size * 0.2)} ${n(cx + size * 0.042)} ${n(shoulderY + size * 0.238)}`, robeLight, Math.max(4, size * 0.042), 'Arm');
  addShape(shapes, circle(cx - size * 0.035, shoulderY + size * 0.245, size * 0.03), cream, 'Hand');
  addShape(shapes, circle(cx + size * 0.035, shoulderY + size * 0.245, size * 0.03), cream, 'Hand');
  addShape(shapes, circle(cx, shoulderY + size * 0.225, size * 0.036), gold, 'Moon orb');
  addShape(shapes, circle(cx + size * 0.014, shoulderY + size * 0.219, size * 0.032), robeLight, 'Moon orb cut');
  addShape(shapes, rounded(cx - size * 0.033, headY + size * 0.075, size * 0.066, size * 0.11, size * 0.02), cream, 'Neck');
  // Face.
  addShape(shapes, ellipse(cx, headY, size * 0.079, size * 0.098), cream, 'Face');
  addShape(shapes, ellipse(cx - size * 0.081, headY + size * 0.012, size * 0.013, size * 0.02), cream, 'Ear');
  addShape(shapes, ellipse(cx + size * 0.081, headY + size * 0.012, size * 0.013, size * 0.02), cream, 'Ear');
  const ink = '#3a2a2a';
  for (const side of [-1, 1] as const) {
    const eyeX = cx + side * size * 0.034;
    addStroke(shapes, `M${n(eyeX - size * 0.019)} ${n(headY - size * 0.002)}Q${n(eyeX)} ${n(headY + size * 0.012)} ${n(eyeX + size * 0.019)} ${n(headY - size * 0.002)}`, ink, Math.max(1.4, size * 0.0026), 'Closed eye');
    addStroke(shapes, `M${n(eyeX - size * 0.022)} ${n(headY - size * 0.034)}Q${n(eyeX)} ${n(headY - size * 0.044)} ${n(eyeX + size * 0.022)} ${n(headY - size * 0.034)}`, hair, Math.max(1.2, size * 0.0022), 'Brow', 0.8);
    for (let lash = -1; lash <= 1; lash++) {
      addStroke(shapes, `M${n(eyeX + lash * size * 0.012)} ${n(headY + size * 0.008)}L${n(eyeX + lash * size * 0.017)} ${n(headY + size * 0.017)}`, ink, Math.max(1, size * 0.0016), 'Lash', 0.7);
    }
  }
  addStroke(shapes, `M${n(cx)} ${n(headY + size * 0.008)}L${n(cx - size * 0.005)} ${n(headY + size * 0.042)}Q${n(cx + size * 0.006)} ${n(headY + size * 0.05)} ${n(cx + size * 0.015)} ${n(headY + size * 0.044)}`, ink, Math.max(1.1, size * 0.002), 'Nose', 0.75);
  addStroke(shapes, `M${n(cx - size * 0.024)} ${n(headY + size * 0.069)}Q${n(cx)} ${n(headY + size * 0.061)} ${n(cx + size * 0.024)} ${n(headY + size * 0.069)}Q${n(cx)} ${n(headY + size * 0.085)} ${n(cx - size * 0.024)} ${n(headY + size * 0.069)}Z`, '#b8656b', Math.max(1, size * 0.0018), 'Lips');
  addShape(shapes, ellipse(cx - size * 0.052, headY + size * 0.052, size * 0.016, size * 0.009), '#e8a0a0', 'Blush', 0.35);
  addShape(shapes, ellipse(cx + size * 0.052, headY + size * 0.052, size * 0.016, size * 0.009), '#e8a0a0', 'Blush', 0.35);
  for (const side of [-1, 1] as const) {
    addShape(shapes, circle(cx + side * size * 0.084, headY + size * 0.072, size * 0.009), gold, 'Earring');
  }
  // Crescent crown.
  addShape(shapes, circle(cx, headY - size * 0.088, size * 0.033), gold, 'Crown crescent');
  addShape(shapes, circle(cx + size * 0.012, headY - size * 0.09, size * 0.031), hair, 'Crown cut');
  for (const [ox, oy, r] of [[-0.06, -0.075, 0.006], [0.062, -0.078, 0.005], [0, -0.135, 0.007]] as const) {
    addShape(shapes, star(cx + size * ox, headY + size * oy, size * r * 2.2, size * r, 4), gold, 'Crown star');
  }
  // Necklace and robe embroidery.
  addStroke(shapes, `M${n(cx - size * 0.055)} ${n(shoulderY + size * 0.055)}Q${n(cx)} ${n(shoulderY + size * 0.105)} ${n(cx + size * 0.055)} ${n(shoulderY + size * 0.055)}`, gold, Math.max(1.2, size * 0.0022), 'Necklace', 0.85);
  addShape(shapes, circle(cx, shoulderY + size * 0.098, size * 0.012), gold, 'Moon pendant');
  for (const side of [-1, 1] as const) {
    addStroke(shapes, `M${n(cx + side * size * 0.09)} ${n(shoulderY + size * 0.06)}C${n(cx + side * size * 0.14)} ${n(shoulderY + size * 0.16)} ${n(cx + side * size * 0.17)} ${n(height * 0.82)} ${n(cx + side * size * 0.2)} ${n(height)}`, gold, Math.max(1, size * 0.0018), 'Robe trim', 0.55);
  }
  for (let dot = 0; dot < 9; dot++) {
    const x = cx + (((dot * 37) % 23) - 11) * size * 0.016;
    const y = height * (0.74 + ((dot * 13) % 19) * 0.012);
    addShape(shapes, star(x, y, size * 0.007, size * 0.003, 4), gold, 'Robe star', 0.7);
  }
  // Hair strands.
  for (const side of [-1, 1] as const) {
    for (let strand = 0; strand < 4; strand++) {
      addStroke(
        shapes,
        `M${n(cx + side * size * (0.11 + strand * 0.012))} ${n(headY - size * 0.09)}C${n(cx + side * size * (0.16 + strand * 0.012))} ${n(headY + size * 0.05)} ${n(cx + side * size * (0.16 + strand * 0.01))} ${n(headY + size * 0.2)} ${n(cx + side * size * (0.2 + strand * 0.008))} ${n(shoulderY + size * 0.1)}`,
        gold,
        Math.max(0.8, size * 0.0013),
        'Hair strand',
        0.35,
      );
    }
  }
  return {
    width,
    height,
    background: night,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo celestial goddess composer', style: 'celestial', motif: 'goddess', palette: palette.join(' '), seed: String(seed) },
  };
}

/** Koi pond with lily pads, lotus blossoms and rippling water. */
function composeKoiPond(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  detail: number,
  background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const water = background && luminance(background) < 0.5 ? background : mixHex(palette[0], '#0d3b46', 0.55);
  const deep = mixHex(water, '#082832', 0.45);
  const light = mixHex(palette[2], '#7fc7c9', 0.55);
  const padColours = ['#3f6b45', '#4f7a5a', '#2f6b52', '#6d8f6a'];
  addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, water, 'Pond water');
  for (let ray = 0; ray < 7; ray++) {
    const x = width * (0.12 + ray * 0.13);
    addShape(shapes, poly([{ x, y: 0 }, { x: x + width * 0.05, y: 0 }, { x: x + width * 0.16, y: height }, { x: x - width * 0.03, y: height }]), light, 'Water light', 0.05);
  }
  for (let ring = 0; ring < 12 + Math.round(detail * 4); ring++) {
    const rx = size * (0.06 + rng() * 0.24);
    addStroke(shapes, ellipse(width * (0.1 + rng() * 0.8), height * (0.12 + rng() * 0.76), rx, rx * (0.2 + rng() * 0.12), -0.2 + rng() * 0.4), light, Math.max(0.8, size * 0.0014), 'Ripple', 0.16);
  }
  const pad = (x: number, y: number, radius: number, colour: string) => {
    addShape(shapes, circle(x, y, radius), colour, 'Lily pad');
    addShape(shapes, poly([{ x, y }, { x: x + radius * 1.12, y: y - radius * 0.14 }, { x: x + radius * 1.12, y: y + radius * 0.14 }]), water, 'Lily pad notch');
    for (let vein = 0; vein < 7; vein++) {
      const angle = -0.4 + (vein / 6) * (TAU - 0.6);
      addStroke(shapes, `M${n(x)} ${n(y)}L${n(x + Math.cos(angle) * radius * 0.86)} ${n(y + Math.sin(angle) * radius * 0.86)}`, deep, Math.max(0.7, size * 0.001), 'Lily vein', 0.35);
    }
  };
  const lotus = (x: number, y: number, radius: number, outer: string, inner: string) => {
    addStroke(shapes, `M${n(x)} ${n(y + radius * 0.3)}V${n(y + radius * 1.9)}`, '#2f6b52', Math.max(2, size * 0.0026), 'Lotus stem', 0.8);
    for (let petal = 0; petal < 7; petal++) {
      const angle = (petal / 7) * TAU - Math.PI / 2;
      addShape(shapes, ellipse(x + Math.cos(angle) * radius * 0.42, y + Math.sin(angle) * radius * 0.32, radius * 0.44, radius * 0.2, angle), petal % 2 ? outer : inner, 'Lotus petal', 0.95);
    }
    for (let petal = 0; petal < 5; petal++) {
      const angle = ((petal + 0.5) / 5) * TAU - Math.PI / 2;
      addShape(shapes, ellipse(x + Math.cos(angle) * radius * 0.24, y + Math.sin(angle) * radius * 0.18, radius * 0.28, radius * 0.14, angle), '#f3d9a4', 'Lotus inner petal', 0.9);
    }
    addShape(shapes, circle(x, y, radius * 0.18), '#e8b23a', 'Lotus heart');
    for (let dot = 0; dot < 6; dot++) {
      const angle = (dot / 6) * TAU;
      addShape(shapes, circle(x + Math.cos(angle) * radius * 0.24, y + Math.sin(angle) * radius * 0.18, Math.max(1.8, radius * 0.05)), '#b8862f', 'Lotus stamen');
    }
  };
  pad(width * 0.16, height * 0.24, size * 0.085, padColours[0]);
  pad(width * 0.82, height * 0.2, size * 0.075, padColours[1]);
  pad(width * 0.1, height * 0.72, size * 0.1, padColours[2]);
  pad(width * 0.87, height * 0.76, size * 0.08, padColours[3]);
  pad(width * 0.58, height * 0.9, size * 0.11, padColours[0]);
  pad(width * 0.34, height * 0.12, size * 0.055, padColours[2]);
  lotus(width * 0.16, height * 0.2, size * 0.085, '#e88a9a', '#f0b0b8');
  lotus(width * 0.83, height * 0.72, size * 0.075, '#d3546e', '#e88a9a');
  lotus(width * 0.34, height * 0.09, size * 0.05, '#e8b4b8', '#f3d9a4');
  const koi = (x: number, y: number, scale: number, dir: 1 | -1, body: string, patch: string) => {
    const length = scale * 0.52;
    const half = scale * 0.17;
    const head = x + dir * length * 0.45;
    const tail = x - dir * length * 0.55;
    addShape(shapes, poly([{ x: tail, y }, { x: tail - dir * length * 0.2, y: y - half * 0.7 }, { x: tail - dir * length * 0.12, y }, { x: tail - dir * length * 0.2, y: y + half * 0.7 }]), patch, 'Koi tail');
    const bodyPath = `M${n(head)} ${n(y)}C${n(head)} ${n(y - half)} ${n(x + dir * length * 0.1)} ${n(y - half * 1.15)} ${n(tail)} ${n(y - half * 0.36)}C${n(tail - dir * length * 0.05)} ${n(y)} ${n(tail - dir * length * 0.05)} ${n(y)} ${n(tail)} ${n(y + half * 0.36)}C${n(x + dir * length * 0.1)} ${n(y + half * 1.15)} ${n(head)} ${n(y + half)} ${n(head)} ${n(y)}Z`;
    addShape(shapes, bodyPath, body, 'Koi body');
    addStroke(shapes, bodyPath, '#17343c', Math.max(1.4, size * 0.0024), 'Koi outline', 0.65);
    addShape(shapes, ellipse(x + dir * length * 0.14, y - half * 0.28, scale * 0.13, scale * 0.065, dir * 0.18), patch, 'Koi patch');
    addShape(shapes, ellipse(x - dir * length * 0.14, y + half * 0.2, scale * 0.1, scale * 0.055, -dir * 0.16), patch, 'Koi patch');
    addShape(shapes, poly([{ x: x + dir * length * 0.06, y: y + half * 0.5 }, { x: x + dir * length * 0.18, y: y + half * 1.05 }, { x: x - dir * length * 0.04, y: y + half * 0.58 }]), patch, 'Koi fin');
    addShape(shapes, poly([{ x: x - dir * length * 0.02, y: y - half * 0.5 }, { x: x + dir * length * 0.08, y: y - half * 0.98 }, { x: x - dir * length * 0.12, y: y - half * 0.55 }]), patch, 'Koi fin');
    addStroke(shapes, `M${n(head + dir * scale * 0.012)} ${n(y + half * 0.12)}Q${n(head - dir * scale * 0.02)} ${n(y + half * 0.2)} ${n(head - dir * scale * 0.01)} ${n(y + half * 0.3)}`, '#17343c', Math.max(1, size * 0.0016), 'Koi mouth', 0.7);
    addStroke(shapes, `M${n(head - dir * scale * 0.01)} ${n(y + half * 0.3)}Q${n(head + dir * scale * 0.03)} ${n(y + half * 0.38)} ${n(head + dir * scale * 0.05)} ${n(y + half * 0.32)}`, '#17343c', Math.max(0.8, size * 0.0012), 'Koi barbel', 0.55);
    addShape(shapes, circle(head - dir * length * 0.07, y - half * 0.18, scale * 0.018), '#1c2a2e', 'Koi eye');
    addShape(shapes, circle(head - dir * length * 0.062, y - half * 0.2, scale * 0.006), '#f6e8d2', 'Koi glint');
    for (let scaleRow = 0; scaleRow < 3; scaleRow++) {
      for (let scaleCol = 0; scaleCol < 3; scaleCol++) {
        const sx = x + dir * (scaleCol - 1) * length * 0.13;
        const sy = y + (scaleRow - 1) * half * 0.34;
        addStroke(shapes, `M${n(sx - scale * 0.022)} ${n(sy)}Q${n(sx)} ${n(sy + scale * 0.03)} ${n(sx + scale * 0.022)} ${n(sy)}`, deep, Math.max(0.6, size * 0.0009), 'Koi scale', 0.25);
      }
    }
    addStroke(shapes, ellipse(x, y, length * 0.62, half * 1.2, 0), light, Math.max(0.8, size * 0.0012), 'Koi ripple', 0.22);
  };
  koi(width * 0.55, height * 0.55, size * 0.44, 1, '#f0e6d2', '#e07a4a');
  koi(width * 0.32, height * 0.38, size * 0.3, -1, '#f6e8d2', '#c94c3f');
  for (let bubble = 0; bubble < 16; bubble++) {
    addStroke(shapes, circle(width * (0.1 + rng() * 0.8), height * (0.1 + rng() * 0.8), size * (0.004 + rng() * 0.012)), light, Math.max(0.7, size * 0.0011), 'Bubble', 0.4);
  }
  return {
    width,
    height,
    background: water,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo koi pond composer', style: 'poster', motif: 'koi', palette: palette.join(' '), seed: String(seed) },
  };
}

/** Elegant floral wedding crest with interlocking rings and a ribbon banner. */
function composeWeddingCrest(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  detail: number,
  _background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const cx = width / 2;
  const paper = luminance(palette[1]) > 0.6 ? palette[1] : '#f8f0e7';
  const blush = '#e8b4b8';
  const rose = '#c97b84';
  const sage = '#7e9b82';
  const sageDeep = '#4f7a5a';
  const gold = '#c9a24a';
  addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, paper, 'Paper');
  addStroke(shapes, `M${n(size * 0.06)} ${n(size * 0.06)}H${n(width - size * 0.06)}V${n(height - size * 0.06)}H${n(size * 0.06)}Z`, gold, Math.max(1.4, size * 0.0024), 'Crest border', 0.7);
  addStroke(shapes, `M${n(size * 0.085)} ${n(size * 0.085)}H${n(width - size * 0.085)}V${n(height - size * 0.085)}H${n(size * 0.085)}Z`, blush, Math.max(0.9, size * 0.0014), 'Crest inner border', 0.5);
  const wreathY = height * 0.43;
  const wreathR = size * 0.26;
  const leafCount = 24;
  for (let index = 0; index < leafCount; index++) {
    const angle = (index / leafCount) * TAU;
    const x = cx + Math.cos(angle) * wreathR;
    const y = wreathY + Math.sin(angle) * wreathR;
    addShape(shapes, leaf(x, y, size * 0.115, size * 0.045, angle + Math.PI / 2), index % 2 ? sage : sageDeep, 'Wreath leaf', 0.95);
    addStroke(shapes, `M${n(cx + Math.cos(angle) * wreathR * 0.92)} ${n(wreathY + Math.sin(angle) * wreathR * 0.92)}L${n(x + Math.cos(angle) * size * 0.03)} ${n(y + Math.sin(angle) * size * 0.03)}`, sageDeep, Math.max(0.8, size * 0.0012), 'Leaf vein', 0.45);
  }
  const roseAt = (x: number, y: number, radius: number, tone: string) => {
    for (let petal = 0; petal < 6; petal++) {
      const angle = (petal / 6) * TAU;
      addShape(shapes, ellipse(x + Math.cos(angle) * radius * 0.35, y + Math.sin(angle) * radius * 0.35, radius * 0.5, radius * 0.3, angle), tone, 'Rose petal');
    }
    addShape(shapes, circle(x, y, radius * 0.44), blush, 'Rose centre');
    addShape(shapes, circle(x, y, radius * 0.24), rose, 'Rose heart');
    addStroke(shapes, `M${n(x - radius * 0.3)} ${n(y)}Q${n(x)} ${n(y - radius * 0.3)} ${n(x + radius * 0.3)} ${n(y)}`, '#f3d9a4', Math.max(0.8, size * 0.0012), 'Rose swirl', 0.6);
  };
  for (let index = 0; index < 6; index++) {
    const angle = (index / 6) * TAU - Math.PI / 2;
    roseAt(cx + Math.cos(angle) * wreathR * 1.02, wreathY + Math.sin(angle) * wreathR * 1.02, size * 0.055, index % 2 ? '#e8b4b8' : '#d99aa2');
  }
  // Interlocking rings.
  const ringY = wreathY + size * 0.01;
  addStroke(shapes, circle(cx - size * 0.045, ringY, size * 0.085), gold, Math.max(2.4, size * 0.005), 'Wedding ring');
  addStroke(shapes, circle(cx + size * 0.045, ringY, size * 0.085), gold, Math.max(2.4, size * 0.005), 'Wedding ring');
  addShape(shapes, circle(cx - size * 0.045, ringY - size * 0.075, size * 0.016), '#f3d9a4', 'Ring diamond');
  addShape(shapes, star(cx - size * 0.045, ringY - size * 0.075, size * 0.026, size * 0.011, 4), '#f8f0e7', 'Diamond sparkle');
  // Sprigs and dots around the rings.
  for (const side of [-1, 1] as const) {
    addShape(shapes, leaf(cx + side * size * 0.13, ringY + size * 0.01, size * 0.1, size * 0.035, side < 0 ? -2.4 : -0.7), sage, 'Ring sprig');
    addShape(shapes, leaf(cx + side * size * 0.16, ringY - size * 0.02, size * 0.08, size * 0.028, side < 0 ? -2.1 : -1), sageDeep, 'Ring sprig');
  }
  // Ribbon banner.
  const bannerY = height * 0.75;
  const bannerH = height * 0.075;
  addShape(shapes, poly([{ x: width * 0.17, y: bannerY }, { x: width * 0.83, y: bannerY }, { x: width * 0.8, y: bannerY + bannerH }, { x: width * 0.2, y: bannerY + bannerH }]), rose, 'Banner');
  addShape(shapes, poly([{ x: width * 0.17, y: bannerY }, { x: width * 0.1, y: bannerY + bannerH * 0.25 }, { x: width * 0.13, y: bannerY + bannerH * 0.55 }, { x: width * 0.1, y: bannerY + bannerH * 0.85 }, { x: width * 0.17, y: bannerY + bannerH }]), '#b06a72', 'Banner tail');
  addShape(shapes, poly([{ x: width * 0.83, y: bannerY }, { x: width * 0.9, y: bannerY + bannerH * 0.25 }, { x: width * 0.87, y: bannerY + bannerH * 0.55 }, { x: width * 0.9, y: bannerY + bannerH * 0.85 }, { x: width * 0.83, y: bannerY + bannerH }]), '#b06a72', 'Banner tail');
  addStroke(shapes, `M${n(width * 0.2)} ${n(bannerY + size * 0.007)}H${n(width * 0.8)}M${n(width * 0.2)} ${n(bannerY + bannerH - size * 0.007)}H${n(width * 0.8)}`, gold, Math.max(1, size * 0.0016), 'Banner rule', 0.7);
  const bannerText = keyword(prompt, ['wedding', 'bridal', 'bride', 'marriage']) ? 'WEDDING' : 'FOREVER';
  const bannerHeight = size * 0.026;
  const bannerWidth = wordWidth(bannerText, bannerHeight, 0.22);
  drawWord(shapes, bannerText, cx - bannerWidth / 2, bannerY + bannerH * 0.32, bannerHeight, '#f8f0e7', Math.max(1.4, size * 0.0024), 0.22);
  // Scattered petals and stars.
  for (let dot = 0; dot < 18 + Math.round(detail * 6); dot++) {
    const x = width * (0.08 + rng() * 0.84);
    const y = height * (0.1 + rng() * 0.62);
    if (Math.hypot(x - cx, y - wreathY) < wreathR * 0.92) continue;
    addShape(shapes, ellipse(x, y, size * (0.006 + rng() * 0.006), size * 0.003, rng() * TAU), dot % 3 ? blush : gold, 'Petal confetti', 0.6);
  }
  return {
    width,
    height,
    background: paper,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo wedding crest composer', style: 'emblem', motif: 'wedding', palette: palette.join(' '), seed: String(seed) },
  };
}

/** Round bakery badge with a scored loaf, wheat and a rolling pin. */
function composeBakeryBadge(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  _detail: number,
  _background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const cx = width / 2;
  const cy = height * 0.46;
  const radius = size * 0.33;
  const paper = luminance(palette[1]) > 0.6 ? palette[1] : '#f6ead6';
  const crust = '#b9743f';
  const crustDark = '#7a4a2f';
  const crumb = '#e8c48a';
  const gold = '#d9ad3f';
  addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, paper, 'Paper');
  addShape(shapes, circle(cx, cy, radius * 1.08), crustDark, 'Badge shadow', 0.1);
  addShape(shapes, circle(cx, cy, radius), '#4a3227', 'Badge ring');
  addShape(shapes, circle(cx, cy, radius * 0.94), gold, 'Badge gold ring');
  addShape(shapes, circle(cx, cy, radius * 0.89), paper, 'Badge face');
  addShape(shapes, circle(cx, cy, radius * 0.82), gold, 'Badge inner halo', 0.16);
  // Rolling pin behind the loaf.
  addShape(shapes, rounded(cx - size * 0.19, cy - size * 0.115, size * 0.38, size * 0.055, size * 0.02), '#c98a4b', 'Rolling pin');
  addStroke(shapes, rounded(cx - size * 0.19, cy - size * 0.115, size * 0.38, size * 0.055, size * 0.02), crustDark, Math.max(1.4, size * 0.0024), 'Rolling pin edge', 0.7);
  for (const side of [-1, 1] as const) {
    addShape(shapes, rounded(cx + side * size * 0.21 - size * 0.025, cy - size * 0.103, size * 0.05, size * 0.031, size * 0.012), '#a7653d', 'Rolling pin handle');
  }
  // Wheat stalks flank the loaf.
  shapes.push(...silhouette('wheat', cx - size * 0.17, cy + size * 0.035, size * 0.24, rng));
  shapes.push(...silhouette('wheat', cx + size * 0.17, cy + size * 0.035, size * 0.24, rng));
  // Scored sourdough loaf.
  const loafW = size * 0.27;
  const loafH = size * 0.15;
  const loafY = cy + size * 0.02;
  addShape(shapes, `M${n(cx - loafW * 0.5)} ${n(loafY + loafH * 0.4)}C${n(cx - loafW * 0.55)} ${n(loafY - loafH * 0.55)} ${n(cx + loafW * 0.55)} ${n(loafY - loafH * 0.55)} ${n(cx + loafW * 0.5)} ${n(loafY + loafH * 0.4)}C${n(cx + loafW * 0.28)} ${n(loafY + loafH * 0.62)} ${n(cx - loafW * 0.28)} ${n(loafY + loafH * 0.62)} ${n(cx - loafW * 0.5)} ${n(loafY + loafH * 0.4)}Z`, crust, 'Sourdough loaf');
  addStroke(shapes, `M${n(cx - loafW * 0.5)} ${n(loafY + loafH * 0.4)}C${n(cx - loafW * 0.55)} ${n(loafY - loafH * 0.55)} ${n(cx + loafW * 0.55)} ${n(loafY - loafH * 0.55)} ${n(cx + loafW * 0.5)} ${n(loafY + loafH * 0.4)}`, crustDark, Math.max(1.6, size * 0.0028), 'Loaf outline', 0.75);
  addShape(shapes, `M${n(cx - loafW * 0.42)} ${n(loafY + loafH * 0.34)}C${n(cx - loafW * 0.36)} ${n(loafY - loafH * 0.2)} ${n(cx + loafW * 0.36)} ${n(loafY - loafH * 0.2)} ${n(cx + loafW * 0.42)} ${n(loafY + loafH * 0.34)}C${n(cx + loafW * 0.2)} ${n(loafY + loafH * 0.5)} ${n(cx - loafW * 0.2)} ${n(loafY + loafH * 0.5)} ${n(cx - loafW * 0.42)} ${n(loafY + loafH * 0.34)}Z`, crumb, 'Loaf top', 0.55);
  for (let score = 0; score < 3; score++) {
    const offset = (score - 1) * loafW * 0.17;
    addStroke(shapes, `M${n(cx + offset - loafW * 0.1)} ${n(loafY - loafH * 0.16)}Q${n(cx + offset)} ${n(loafY + loafH * 0.02)} ${n(cx + offset + loafW * 0.1)} ${n(loafY - loafH * 0.16)}`, crustDark, Math.max(1.2, size * 0.002), 'Bread score', 0.7);
  }
  for (let seedDot = 0; seedDot < 9; seedDot++) {
    const sx = cx + (((seedDot * 7) % 11) - 5) * size * 0.014;
    const sy = loafY - loafH * 0.2 + ((seedDot * 5) % 7) * size * 0.006;
    addShape(shapes, ellipse(sx, sy, size * 0.0035, size * 0.0022, 0.4), '#f3d9a4', 'Sesame seed', 0.85);
  }
  // Banner inside the badge.
  const bannerY = cy + size * 0.16;
  const bannerW = size * 0.34;
  const bannerH = size * 0.065;
  addShape(shapes, poly([{ x: cx - bannerW * 0.5, y: bannerY }, { x: cx + bannerW * 0.5, y: bannerY }, { x: cx + bannerW * 0.42, y: bannerY + bannerH }, { x: cx - bannerW * 0.42, y: bannerY + bannerH }]), crustDark, 'Badge banner');
  addShape(shapes, poly([{ x: cx - bannerW * 0.5, y: bannerY }, { x: cx - bannerW * 0.6, y: bannerY + bannerH * 0.3 }, { x: cx - bannerW * 0.56, y: bannerY + bannerH * 0.6 }, { x: cx - bannerW * 0.6, y: bannerY + bannerH * 0.9 }, { x: cx - bannerW * 0.42, y: bannerY + bannerH }]), '#5e3724', 'Banner tail');
  addShape(shapes, poly([{ x: cx + bannerW * 0.5, y: bannerY }, { x: cx + bannerW * 0.6, y: bannerY + bannerH * 0.3 }, { x: cx + bannerW * 0.56, y: bannerY + bannerH * 0.6 }, { x: cx + bannerW * 0.6, y: bannerY + bannerH * 0.9 }, { x: cx + bannerW * 0.42, y: bannerY + bannerH }]), '#5e3724', 'Banner tail');
  const word = keyword(prompt, ['sourdough']) ? 'SOURDOUGH' : 'BAKERY';
  const wordHeight = size * (word.length > 6 ? 0.019 : 0.024);
  const wordW = wordWidth(word, wordHeight, 0.2);
  drawWord(shapes, word, cx - wordW / 2, bannerY + bannerH * 0.34, wordHeight, paper, Math.max(1.2, size * 0.002), 0.2);
  const subHeight = size * 0.014;
  const subW = wordWidth('FRESH DAILY', subHeight, 0.2);
  drawWord(shapes, 'FRESH DAILY', cx - subW / 2, cy + radius * 0.79, subHeight, crustDark, Math.max(1, size * 0.0016), 0.2, 0.9);
  // Decorative dots around the ring.
  for (let dot = 0; dot < 24; dot++) {
    const angle = (dot / 24) * TAU;
    addShape(shapes, circle(cx + Math.cos(angle) * radius * 0.865, cy + Math.sin(angle) * radius * 0.865, size * 0.0035), dot % 3 ? gold : crustDark, 'Badge dot', 0.8);
  }
  for (const side of [-1, 1] as const) {
    addShape(shapes, star(cx + side * size * 0.115, cy - size * 0.155, size * 0.013, size * 0.005, 4), gold, 'Badge star');
  }
  return {
    width,
    height,
    background: paper,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo bakery badge composer', style: 'emblem', motif: 'bakery', palette: palette.join(' '), seed: String(seed) },
  };
}

/** Geometric mountain badge with layered peaks, snow caps and a summit banner. */
function composeMountainEmblem(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  _rng: Rng,
  _detail: number,
  _background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const cx = width / 2;
  const cy = height * 0.46;
  const radius = size * 0.33;
  const paper = luminance(palette[1]) > 0.6 ? palette[1] : '#f4efe3';
  const pine = '#2f5a4a';
  const pineDeep = '#1f3f36';
  const gold = '#e0b04a';
  const sky = mixHex(paper, '#cfe0dc', 0.55);
  addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, paper, 'Paper');
  addShape(shapes, circle(cx, cy, radius * 1.07), pineDeep, 'Badge shadow', 0.12);
  addShape(shapes, circle(cx, cy, radius), pineDeep, 'Badge ring');
  addShape(shapes, circle(cx, cy, radius * 0.95), gold, 'Badge gold ring');
  addShape(shapes, circle(cx, cy, radius * 0.9), sky, 'Badge sky');
  // Sun with geometric rays.
  const sunY = cy - radius * 0.34;
  addShape(shapes, circle(cx + radius * 0.06, sunY, radius * 0.16), gold, 'Sun');
  for (let ray = 0; ray < 16; ray++) {
    const angle = (ray / 16) * TAU;
    addStroke(shapes, `M${n(cx + radius * 0.06 + Math.cos(angle) * radius * 0.21)} ${n(sunY + Math.sin(angle) * radius * 0.21)}L${n(cx + radius * 0.06 + Math.cos(angle) * radius * 0.27)} ${n(sunY + Math.sin(angle) * radius * 0.27)}`, gold, Math.max(1, size * 0.0018), 'Sun ray', 0.7);
  }
  // Three overlapping peaks.
  const peak = (px: number, top: number, halfWidth: number, base: number, colour: string, snow: boolean) => {
    addShape(shapes, poly([{ x: cx + px, y: top }, { x: cx + px + halfWidth, y: base }, { x: cx + px - halfWidth, y: base }]), colour, 'Mountain peak');
    if (snow) {
      const snowH = (base - top) * 0.32;
      addShape(shapes, poly([{ x: cx + px, y: top }, { x: cx + px + halfWidth * 0.34, y: top + snowH }, { x: cx + px + halfWidth * 0.12, y: top + snowH * 0.72 }, { x: cx + px - halfWidth * 0.1, y: top + snowH }, { x: cx + px - halfWidth * 0.32, y: top + snowH * 0.7 }]), '#f4efe3', 'Snow cap');
    }
  };
  peak(-radius * 0.18, cy - radius * 0.05, radius * 0.36, cy + radius * 0.34, mixHex(pine, sky, 0.45), true);
  peak(radius * 0.22, cy - radius * 0.16, radius * 0.32, cy + radius * 0.34, pine, true);
  peak(-radius * 0.02, cy + radius * 0.04, radius * 0.24, cy + radius * 0.34, pineDeep, false);
  // Pine silhouettes at the base.
  for (const tree of [
    { x: -0.5, scale: 0.09 },
    { x: -0.38, scale: 0.07 },
    { x: 0.48, scale: 0.085 },
    { x: 0.58, scale: 0.065 },
  ]) {
    const tx = cx + radius * tree.x;
    const ty = cy + radius * 0.3;
    for (let tier = 0; tier < 3; tier++) {
      addShape(shapes, poly([{ x: tx, y: ty - radius * tree.scale * (0.9 + tier * 0.32) }, { x: tx + radius * tree.scale * (0.55 - tier * 0.1), y: ty - radius * tree.scale * (0.2 + tier * 0.1) }, { x: tx - radius * tree.scale * (0.55 - tier * 0.1), y: ty - radius * tree.scale * (0.2 + tier * 0.1) }]), tier % 2 ? pine : pineDeep, 'Pine tree');
    }
  }
  // Stars.
  for (let dot = 0; dot < 12; dot++) {
    const angle = (dot / 12) * TAU;
    addShape(shapes, star(cx + Math.cos(angle) * radius * 0.7, cy - radius * 0.45 + Math.sin(angle) * radius * 0.16, size * 0.008, size * 0.003, 4), gold, 'Sky star', 0.7);
  }
  // Banner across the lower badge.
  const bannerY = cy + radius * 0.36;
  const bannerW = radius * 1.25;
  const bannerH = radius * 0.2;
  addShape(shapes, poly([{ x: cx - bannerW * 0.5, y: bannerY }, { x: cx + bannerW * 0.5, y: bannerY }, { x: cx + bannerW * 0.42, y: bannerY + bannerH }, { x: cx - bannerW * 0.42, y: bannerY + bannerH }]), pineDeep, 'Summit banner');
  addShape(shapes, poly([{ x: cx - bannerW * 0.5, y: bannerY }, { x: cx - bannerW * 0.6, y: bannerY + bannerH * 0.28 }, { x: cx - bannerW * 0.55, y: bannerY + bannerH * 0.58 }, { x: cx - bannerW * 0.6, y: bannerY + bannerH * 0.9 }, { x: cx - bannerW * 0.42, y: bannerY + bannerH }]), pine, 'Banner tail');
  addShape(shapes, poly([{ x: cx + bannerW * 0.5, y: bannerY }, { x: cx + bannerW * 0.6, y: bannerY + bannerH * 0.28 }, { x: cx + bannerW * 0.55, y: bannerY + bannerH * 0.58 }, { x: cx + bannerW * 0.6, y: bannerY + bannerH * 0.9 }, { x: cx + bannerW * 0.42, y: bannerY + bannerH }]), pine, 'Banner tail');
  const word = keyword(prompt, ['summit', 'peak', 'alpine']) ? 'SUMMIT' : 'WILD';
  const wordHeight = size * 0.023;
  const wordW = wordWidth(word, wordHeight, 0.24);
  drawWord(shapes, word, cx - wordW / 2, bannerY + bannerH * 0.32, wordHeight, paper, Math.max(1.3, size * 0.0022), 0.24);
  for (const side of [-1, 1] as const) {
    addShape(shapes, star(cx + side * radius * 0.44, bannerY + bannerH * 0.5, size * 0.009, size * 0.0035, 4), gold, 'Banner star');
  }
  return {
    width,
    height,
    background: paper,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo mountain emblem composer', style: 'emblem', motif: 'mountain', palette: palette.join(' '), seed: String(seed) },
  };
}

/** Warm honey poster with a big jar, honeycomb and wildflowers. */
function composeHoneyPoster(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  _detail: number,
  _background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const cx = width / 2;
  const paper = luminance(palette[1]) > 0.6 ? palette[1] : '#f6e7c8';
  const honey = '#d99a3e';
  const honeyDeep = '#b8742c';
  const amber = '#e8b23a';
  const leafGreen = '#4f7a5a';
  const leafDeep = '#2f6b52';
  const ink = '#4a3227';
  addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, paper, 'Paper');
  // Sun and halo.
  addShape(shapes, circle(width * 0.5, height * 0.19, size * 0.15), amber, 'Sun halo', 0.12);
  addShape(shapes, circle(width * 0.5, height * 0.19, size * 0.085), amber, 'Sun');
  for (let ray = 0; ray < 18; ray++) {
    const angle = (ray / 18) * TAU;
    addStroke(shapes, `M${n(width * 0.5 + Math.cos(angle) * size * 0.105)} ${n(height * 0.19 + Math.sin(angle) * size * 0.105)}L${n(width * 0.5 + Math.cos(angle) * size * 0.135)} ${n(height * 0.19 + Math.sin(angle) * size * 0.135)}`, amber, Math.max(1, size * 0.0018), 'Sun ray', 0.65);
  }
  // Faint honeycomb field.
  const hex = (hx: number, hy: number, r: number) =>
    poly(Array.from({ length: 6 }, (_, index) => ({ x: hx + Math.cos(Math.PI / 6 + (index / 6) * TAU) * r, y: hy + Math.sin(Math.PI / 6 + (index / 6) * TAU) * r })));
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 6; col++) {
      const hx = width * (0.14 + col * 0.145 + (row % 2) * 0.07);
      const hy = height * (0.32 + row * 0.12);
      addShape(shapes, hex(hx, hy, size * 0.055), honey, 'Honeycomb', 0.08);
      addStroke(shapes, hex(hx, hy, size * 0.055), honeyDeep, Math.max(0.8, size * 0.0012), 'Honeycomb edge', 0.18);
    }
  }
  // Jar.
  const jarX = cx;
  const jarW = size * 0.3;
  const jarTop = height * 0.53;
  const jarBottom = height * 0.83;
  addShape(shapes, rounded(jarX - jarW * 0.5, jarTop, jarW, jarBottom - jarTop, size * 0.035), honey, 'Honey jar');
  addShape(shapes, rounded(jarX - jarW * 0.46, jarTop + size * 0.02, jarW * 0.92, jarBottom - jarTop - size * 0.04, size * 0.03), amber, 'Honey glow', 0.4);
  addStroke(shapes, rounded(jarX - jarW * 0.5, jarTop, jarW, jarBottom - jarTop, size * 0.035), ink, Math.max(2, size * 0.0034), 'Jar outline', 0.85);
  addShape(shapes, rounded(jarX - jarW * 0.36, jarTop - size * 0.045, jarW * 0.72, size * 0.06, size * 0.012), ink, 'Jar lid');
  addShape(shapes, rounded(jarX - jarW * 0.32, jarTop - size * 0.04, jarW * 0.64, size * 0.02, size * 0.008), honeyDeep, 'Lid band');
  addShape(shapes, rounded(jarX - jarW * 0.34, jarTop + size * 0.03, jarW * 0.12, jarBottom - jarTop - size * 0.09, size * 0.03), paper, 'Glass highlight', 0.32);
  // Label.
  const labelW = jarW * 0.64;
  const labelH = size * 0.12;
  const labelY = jarTop + size * 0.11;
  addShape(shapes, rounded(jarX - labelW * 0.5, labelY, labelW, labelH, size * 0.012), paper, 'Jar label');
  addStroke(shapes, rounded(jarX - labelW * 0.5, labelY, labelW, labelH, size * 0.012), honeyDeep, Math.max(1.2, size * 0.002), 'Label border', 0.8);
  const honeyHeight = size * 0.032;
  const honeyWidth = wordWidth('HONEY', honeyHeight, 0.24);
  drawWord(shapes, 'HONEY', jarX - honeyWidth / 2, labelY + size * 0.022, honeyHeight, ink, Math.max(1.6, size * 0.0028), 0.24);
  const subHeight = size * 0.013;
  const subWidth = wordWidth('WILD FLOWER', subHeight, 0.22);
  drawWord(shapes, 'WILD FLOWER', jarX - subWidth / 2, labelY + size * 0.072, subHeight, honeyDeep, Math.max(1, size * 0.0016), 0.22, 0.9);
  addShape(shapes, star(jarX, labelY + size * 0.062, size * 0.008, size * 0.003, 4), honeyDeep, 'Label star');
  // Honey dipper leaning out of the jar, with a grooved head.
  addStroke(shapes, `M${n(jarX + jarW * 0.26)} ${n(jarTop + size * 0.04)}L${n(jarX + jarW * 0.42)} ${n(jarTop - size * 0.13)}`, ink, Math.max(2.2, size * 0.0035), 'Dipper handle');
  const dipperX = jarX + jarW * 0.42;
  const dipperY = jarTop - size * 0.16;
  const dipperAngle = -0.32;
  const dipperW = size * 0.046;
  const dipperH = size * 0.105;
  const dipperHead = rounded(dipperX - dipperW * 0.5, dipperY - dipperH * 0.5, dipperW, dipperH, dipperW * 0.45);
  addShape(shapes, rotatePath(dipperHead, dipperAngle, dipperX, dipperY), honeyDeep, 'Dipper head');
  for (let ridge = 0; ridge < 4; ridge++) {
    const ridgeY = dipperY - dipperH * 0.3 + ridge * dipperH * 0.2;
    addStroke(shapes, rotatePath(`M${n(dipperX - dipperW * 0.5)} ${n(ridgeY)}H${n(dipperX + dipperW * 0.5)}`, dipperAngle, dipperX, dipperY), ink, Math.max(1, size * 0.0016), 'Dipper groove', 0.55);
  }
  addShape(shapes, ellipse(jarX + jarW * 0.16, jarTop + size * 0.07, size * 0.016, size * 0.026), amber, 'Honey drip');
  addShape(shapes, ellipse(jarX, jarBottom + size * 0.012, jarW * 0.58, size * 0.025), ink, 'Jar shadow', 0.14);
  // Wheat and wildflowers at the sides.
  shapes.push(...silhouette('wheat', width * 0.13, height * 0.8, size * 0.24, rng));
  shapes.push(...silhouette('wheat', width * 0.87, height * 0.8, size * 0.24, rng));
  const flower = (x: number, y: number, radius: number) => {
    addStroke(shapes, `M${n(x)} ${n(y + radius * 0.5)}V${n(y + radius * 2.4)}`, leafDeep, Math.max(1.4, size * 0.0022), 'Flower stem', 0.8);
    for (let petal = 0; petal < 7; petal++) {
      const angle = (petal / 7) * TAU;
      addShape(shapes, ellipse(x + Math.cos(angle) * radius * 0.55, y + Math.sin(angle) * radius * 0.55, radius * 0.42, radius * 0.2, angle), petal % 2 ? '#d37893' : paper, 'Wildflower petal');
    }
    addShape(shapes, circle(x, y, radius * 0.3), amber, 'Flower centre');
    addShape(shapes, leaf(x - radius * 0.5, y + radius * 1.3, radius * 1.5, radius * 0.4, 2.5), leafGreen, 'Flower leaf');
  };
  flower(width * 0.08, height * 0.78, size * 0.05);
  flower(width * 0.92, height * 0.8, size * 0.045);
  flower(width * 0.17, height * 0.88, size * 0.035);
  flower(width * 0.83, height * 0.89, size * 0.032);
  // Bees.
  for (const bee of [
    { x: 0.22, y: 0.3 },
    { x: 0.79, y: 0.27 },
    { x: 0.72, y: 0.42 },
  ]) {
    const bx = width * bee.x;
    const by = height * bee.y;
    addShape(shapes, ellipse(bx, by, size * 0.022, size * 0.014), amber, 'Bee');
    addShape(shapes, circle(bx - size * 0.017, by - size * 0.002, size * 0.008), ink, 'Bee head');
    addShape(shapes, ellipse(bx - size * 0.004, by, size * 0.0045, size * 0.012), ink, 'Bee band');
    addShape(shapes, ellipse(bx + size * 0.007, by, size * 0.004, size * 0.011), ink, 'Bee band');
    addShape(shapes, ellipse(bx - size * 0.006, by - size * 0.016, size * 0.011, size * 0.007, -0.5), paper, 'Bee wing', 0.8);
    addShape(shapes, ellipse(bx + size * 0.009, by - size * 0.014, size * 0.01, size * 0.006, 0.5), paper, 'Bee wing', 0.8);
  }
  // Fine frame.
  addStroke(shapes, `M${n(size * 0.045)} ${n(size * 0.045)}H${n(width - size * 0.045)}V${n(height - size * 0.045)}H${n(size * 0.045)}Z`, honeyDeep, Math.max(1.4, size * 0.0022), 'Poster frame', 0.55);
  return {
    width,
    height,
    background: paper,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo honey poster composer', style: 'poster', motif: 'honey', palette: palette.join(' '), seed: String(seed) },
  };
}

/** Coastal poster with a striped lighthouse, headland and breaching whale. */
function composeCoastPoster(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  _detail: number,
  background: string | undefined,
  seed: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const sky = background && luminance(background) > 0.55 ? background : mixHex(palette[1], '#d8ecef', 0.55);
  const sea = mixHex(palette[0], '#2f7f8f', 0.55);
  const seaDeep = mixHex(sea, '#123f4d', 0.5);
  const seaLight = mixHex(sea, '#9fd6d2', 0.55);
  const cream = '#f6efdd';
  const coral = '#d96b5a';
  const gold = '#f2c14e';
  const grass = '#5d8a63';
  const cliff = mixHex(palette[0], '#3d4a4a', 0.35);
  addShape(shapes, `M0 0H${n(width)}V${n(height * 0.58)}H0Z`, sky, 'Coastal sky');
  addShape(shapes, `M0 ${n(height * 0.42)}H${n(width)}V${n(height * 0.58)}H0Z`, mixHex(sky, '#f6d9a8', 0.35), 'Horizon glow', 0.5);
  // Sun.
  addShape(shapes, circle(width * 0.78, height * 0.17, size * 0.115), gold, 'Sun halo', 0.12);
  addShape(shapes, circle(width * 0.78, height * 0.17, size * 0.068), gold, 'Sun');
  // Clouds.
  for (let cloud = 0; cloud < 2; cloud++) {
    const cloudX = width * (0.12 + cloud * 0.28);
    const cloudY = height * (0.12 + (cloud % 2) * 0.05);
    for (let puff = 0; puff < 4; puff++) {
      addShape(shapes, ellipse(cloudX + (puff - 1.5) * size * 0.045, cloudY - Math.sin((puff / 3) * Math.PI) * size * 0.022, size * (0.05 + (puff % 2) * 0.015), size * 0.035), cream, 'Cloud', 0.75);
    }
  }
  // Sea bands.
  addShape(shapes, `M0 ${n(height * 0.55)}H${n(width)}V${n(height)}H0Z`, sea, 'Sea');
  for (let band = 0; band < 4; band++) {
    const y = height * (0.62 + band * 0.085);
    const colour = band % 2 ? seaDeep : seaLight;
    addShape(
      shapes,
      `M0 ${n(y)}C${n(width * 0.18)} ${n(y - height * 0.025)} ${n(width * 0.34)} ${n(y + height * 0.02)} ${n(width * 0.52)} ${n(y - height * 0.012)}C${n(width * 0.7)} ${n(y - height * 0.04)} ${n(width * 0.86)} ${n(y + height * 0.02)} ${n(width)} ${n(y - height * 0.008)}V${n(y + height * 0.05)}H0Z`,
      colour,
      'Wave band',
      band === 0 ? 0.4 : 0.28,
    );
  }
  for (let crest = 0; crest < 14; crest++) {
    const cx = width * (0.04 + rng() * 0.92);
    const cy = height * (0.6 + rng() * 0.34);
    addStroke(shapes, `M${n(cx - size * 0.025)} ${n(cy)}Q${n(cx)} ${n(cy - size * 0.012)} ${n(cx + size * 0.025)} ${n(cy)}`, cream, Math.max(1, size * 0.0016), 'Wave crest', 0.5);
  }
  // Headland.
  addShape(shapes, `M0 ${n(height * 0.56)}H${n(width * 0.3)}L${n(width * 0.34)} ${n(height * 0.62)}L${n(width * 0.3)} ${n(height * 0.7)}L${n(width * 0.33)} ${n(height * 0.8)}L${n(width * 0.28)} ${n(height)}H0Z`, cliff, 'Headland');
  addShape(shapes, `M0 ${n(height * 0.56)}H${n(width * 0.3)}L${n(width * 0.32)} ${n(height * 0.6)}H0Z`, grass, 'Headland grass');
  addShape(shapes, `M${n(width * 0.04)} ${n(height * 0.78)}C${n(width * 0.1)} ${n(height * 0.74)} ${n(width * 0.2)} ${n(height * 0.82)} ${n(width * 0.27)} ${n(height * 0.78)}V${n(height)}H${n(width * 0.04)}Z`, mixHex(cliff, '#1f2f33', 0.35), 'Cliff shadow', 0.55);
  // Lighthouse.
  const lightX = width * 0.17;
  const baseY = height * 0.66;
  const topY = height * 0.35;
  const towerBase = size * 0.085;
  const towerTop = size * 0.052;
  addShape(shapes, poly([{ x: lightX - towerBase * 0.5, y: baseY }, { x: lightX - towerTop * 0.5, y: topY }, { x: lightX + towerTop * 0.5, y: topY }, { x: lightX + towerBase * 0.5, y: baseY }]), cream, 'Lighthouse tower');
  addStroke(shapes, poly([{ x: lightX - towerBase * 0.5, y: baseY }, { x: lightX - towerTop * 0.5, y: topY }, { x: lightX + towerTop * 0.5, y: topY }, { x: lightX + towerBase * 0.5, y: baseY }]), mixHex(coral, '#5a2f2a', 0.4), Math.max(1.6, size * 0.0026), 'Tower outline', 0.75);
  for (let stripe = 0; stripe < 3; stripe++) {
    const y0 = topY + (baseY - topY) * (0.18 + stripe * 0.24);
    const y1 = y0 + (baseY - topY) * 0.11;
    const halfAt = (y: number) => (towerTop * 0.5 + (towerBase * 0.5 - towerTop * 0.5) * ((y - topY) / (baseY - topY)));
    addShape(shapes, poly([{ x: lightX - halfAt(y0), y: y0 }, { x: lightX + halfAt(y0), y: y0 }, { x: lightX + halfAt(y1), y: y1 }, { x: lightX - halfAt(y1), y: y1 }]), coral, 'Tower stripe');
  }
  // Gallery and lantern.
  addShape(shapes, rounded(lightX - towerTop * 0.72, topY - size * 0.016, towerTop * 1.44, size * 0.022, size * 0.005), mixHex(cliff, '#1f2f33', 0.4), 'Gallery');
  addShape(shapes, rounded(lightX - towerTop * 0.42, topY - size * 0.062, towerTop * 0.84, size * 0.05, size * 0.006), cream, 'Lantern room');
  addShape(shapes, rounded(lightX - towerTop * 0.32, topY - size * 0.054, towerTop * 0.64, size * 0.034, size * 0.004), gold, 'Lantern light');
  addShape(shapes, poly([{ x: lightX - towerTop * 0.52, y: topY - size * 0.062 }, { x: lightX, y: topY - size * 0.1 }, { x: lightX + towerTop * 0.52, y: topY - size * 0.062 }]), coral, 'Lighthouse roof');
  addShape(shapes, poly([{ x: lightX, y: topY - size * 0.1 }, { x: lightX + size * 0.02, y: topY - size * 0.16 }, { x: lightX - size * 0.02, y: topY - size * 0.16 }]), mixHex(coral, '#5a2f2a', 0.3), 'Roof finial');
  // Light beams.
  for (const direction of [-1, 1] as const) {
    addShape(shapes, poly([{ x: lightX, y: topY - size * 0.045 }, { x: lightX + direction * size * 0.2, y: topY - size * 0.085 }, { x: lightX + direction * size * 0.2, y: topY - size * 0.005 }]), gold, 'Light beam', 0.14);
  }
  // Door and windows.
  addShape(shapes, rounded(lightX - size * 0.014, baseY - size * 0.06, size * 0.028, size * 0.06, size * 0.008), mixHex(cliff, '#1f2f33', 0.35), 'Lighthouse door');
  for (let window = 0; window < 2; window++) {
    addShape(shapes, rounded(lightX - size * 0.007, topY + size * 0.055 + window * size * 0.075, size * 0.014, size * 0.026, size * 0.004), seaDeep, 'Lighthouse window');
  }
  // Whale.
  const whaleX = width * 0.68;
  const whaleY = height * 0.73;
  const whaleW = size * 0.42;
  const whaleH = size * 0.14;
  const tailX = whaleX - whaleW * 0.46;
  addShape(shapes, poly([{ x: tailX, y: whaleY - whaleH * 0.2 }, { x: tailX - whaleW * 0.2, y: whaleY - whaleH * 1.15 }, { x: tailX - whaleW * 0.1, y: whaleY }, { x: tailX - whaleW * 0.2, y: whaleY + whaleH * 1.15 }, { x: tailX, y: whaleY + whaleH * 0.2 }]), mixHex(palette[2], '#2c8c99', 0.55), 'Whale tail');
  addShape(shapes, ellipse(whaleX, whaleY, whaleW * 0.42, whaleH * 0.62, -0.04), mixHex(palette[2], '#2c8c99', 0.55), 'Whale body');
  addShape(shapes, ellipse(whaleX - whaleW * 0.02, whaleY + whaleH * 0.22, whaleW * 0.3, whaleH * 0.3, -0.03), mixHex(palette[2], '#a8d4cf', 0.6), 'Whale belly', 0.8);
  addShape(shapes, ellipse(whaleX + whaleW * 0.02, whaleY + whaleH * 0.3, whaleW * 0.14, whaleH * 0.38, 0.7), mixHex(palette[2], '#2c8c99', 0.45), 'Whale fin');
  addShape(shapes, circle(whaleX + whaleW * 0.27, whaleY - whaleH * 0.12, whaleH * 0.075), '#1c2a2e', 'Whale eye');
  addShape(shapes, circle(whaleX + whaleW * 0.285, whaleY - whaleH * 0.145, whaleH * 0.025), cream, 'Whale glint');
  addStroke(shapes, `M${n(whaleX + whaleW * 0.39)} ${n(whaleY + whaleH * 0.12)}Q${n(whaleX + whaleW * 0.3)} ${n(whaleY + whaleH * 0.24)} ${n(whaleX + whaleW * 0.22)} ${n(whaleY + whaleH * 0.14)}`, '#1c2a2e', Math.max(1.4, size * 0.0022), 'Whale mouth', 0.65);
  // Spout.
  addShape(shapes, ellipse(whaleX + whaleW * 0.13, whaleY - whaleH * 0.62, whaleW * 0.06, whaleH * 0.16), cream, 'Spout', 0.55);
  for (let jet = 0; jet < 5; jet++) {
    const angle = -1.9 + jet * 0.35;
    addStroke(shapes, `M${n(whaleX + whaleW * 0.13)} ${n(whaleY - whaleH * 0.56)}Q${n(whaleX + whaleW * 0.13 + Math.cos(angle) * size * 0.05)} ${n(whaleY - whaleH * 0.8)} ${n(whaleX + whaleW * 0.13 + Math.cos(angle) * size * 0.09)} ${n(whaleY - whaleH * 0.92)}`, cream, Math.max(1.6, size * 0.003), 'Spout jet', 0.75);
    addShape(shapes, circle(whaleX + whaleW * 0.13 + Math.cos(angle) * size * 0.095, whaleY - whaleH * 0.95 + Math.sin(angle) * size * 0.02, size * 0.006), cream, 'Spout drop', 0.8);
  }
  // Sailboat.
  addShape(shapes, poly([{ x: width * 0.9, y: height * 0.6 }, { x: width * 0.9, y: height * 0.53 }, { x: width * 0.945, y: height * 0.6 }]), cream, 'Sail');
  addShape(shapes, poly([{ x: width * 0.885, y: height * 0.605 }, { x: width * 0.955, y: height * 0.605 }, { x: width * 0.94, y: height * 0.62 }, { x: width * 0.9, y: height * 0.62 }]), coral, 'Boat hull');
  addStroke(shapes, `M${n(width * 0.9)} ${n(height * 0.53)}V${n(height * 0.605)}`, mixHex(coral, '#5a2f2a', 0.4), Math.max(1, size * 0.0016), 'Mast');
  // Gulls. A bird the rig can build is drawn as that bird; the arcs are only
  // for atmosphere when nothing specific was asked for.
  const skyBird = creatureKind(prompt);
  if (skyBird && !keyword(prompt, ['whale'])) {
    addSubject(shapes, 'bird', width * 0.46, height * 0.2, size * 0.24, palette, rng, 'Hero', false, prompt);
  }
  for (const gull of [{ x: 0.42, y: 0.16, s: 0.02 }, { x: 0.48, y: 0.12, s: 0.016 }, { x: 0.55, y: 0.18, s: 0.014 }]) {
    addStroke(shapes, `M${n(width * gull.x - size * gull.s)} ${n(height * gull.y)}Q${n(width * gull.x - size * gull.s * 0.4)} ${n(height * gull.y - size * gull.s * 0.7)} ${n(width * gull.x)} ${n(height * gull.y)}Q${n(width * gull.x + size * gull.s * 0.4)} ${n(height * gull.y - size * gull.s * 0.7)} ${n(width * gull.x + size * gull.s)} ${n(height * gull.y)}`, seaDeep, Math.max(1, size * 0.0016), 'Gull', 0.55);
  }
  // Foreground ripples.
  for (let ripple = 0; ripple < 4; ripple++) {
    const rx = size * (0.08 + ripple * 0.025);
    addStroke(shapes, ellipse(width * (0.55 + ripple * 0.1), height * (0.88 + (ripple % 2) * 0.03), rx, rx * 0.18), cream, Math.max(0.8, size * 0.0012), 'Foreground ripple', 0.3);
  }
  return {
    width,
    height,
    background: sky,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo coast poster composer', style: 'poster', motif: 'lighthouse', palette: palette.join(' '), seed: String(seed) },
  };
}

/** Cozy café or restaurant interior: shelves, counter, table setting. */
function composeFoodScene(
  prompt: string, width: number, height: number, palette: string[], _rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const c = sceneColours(prompt, palette, background);
  const sizes: VectorShape[] = [];
  const paper = c.paper;
  const wallColor = mixHex(c.primary, '#000000', 0.15);
  addShape(sizes, `M0 0H${n(width)}V${n(height * 0.55)}H0Z`, wallColor, 'Wall');
  addShape(sizes, `M0 ${n(height * 0.55)}H${n(width)}V${n(height)}H0Z`, mixHex(c.ground, '#ffffff', 0.3), 'Floor');
  // Window / picture frame on wall
  addShape(sizes, rounded(width * 0.2, height * 0.12, width * 0.18, height * 0.22, width * 0.008), paper, 'Window frame', 0.5);
  addShape(sizes, rounded(width * 0.208, height * 0.131, width * 0.164, height * 0.198, width * 0.005), c.accent, 'Window glass', 0.4);
  addStroke(sizes, `M${n(width * 0.29)} ${n(height * 0.12)}V${n(height * 0.34)}M${n(width * 0.2)} ${n(height * 0.23)}H${n(width * 0.38)}`, c.deep, Math.max(1.5, size * 0.002), 'Window mullion', 0.6);
  // Wall shelf
  addShape(sizes, `M${n(width * 0.55)} ${n(height * 0.18)}H${n(width * 0.85)}V${n(height * 0.19)}H${n(width * 0.55)}Z`, c.mid, 'Shelf board', 0.6);
  // Bottles/jars on shelf
  for (let i = 0; i < 3; i++) {
    const bx = width * (0.58 + i * 0.1);
    const bw = size * 0.03;
    const bh = size * (0.08 + i * 0.02);
    addShape(sizes, `M${n(bx - bw / 2)} ${n(height * 0.18 - bh)}H${n(bx + bw / 2)}V${n(height * 0.18)}H${n(bx - bw / 2)}Z`, palette[3 + i % 2], 'Bottle');
  }
  // Hanging pendant lights
  for (let j = 0; j < 3; j++) {
    const lx = width * (0.2 + j * 0.3);
    const drop = height * (0.06 + j * 0.02);
    addStroke(sizes, `M${n(lx)} ${n(height * 0.08)}V${n(height * 0.08 + drop)}`, c.deep, Math.max(1, size * 0.001), 'Light wire');
    addShape(sizes, circle(lx, height * 0.08 + drop + size * 0.02, size * 0.025), c.accent, 'Pendant bulb');
  }
  // Counter/desk
  const counterY = height * 0.68;
  addShape(sizes, `M${n(width * 0.1)} ${n(counterY)}H${n(width * 0.9)}V${n(counterY + size * 0.05)}H${n(width * 0.1)}Z`, c.mid, 'Counter front', 0.7);
  // Coffee cup on counter
  addShape(sizes, ellipse(width * 0.5, counterY - size * 0.015, size * 0.035, size * 0.008), c.paper, 'Saucer');
  addShape(sizes, `M${n(width * 0.5 - size * 0.025)} ${n(counterY - size * 0.06)}V${n(counterY - size * 0.015)}H${n(width * 0.5 + size * 0.025)}V${n(counterY - size * 0.03)}C${n(width * 0.5 + size * 0.025)} ${n(counterY - size * 0.045)} ${n(width * 0.5 - size * 0.025)} ${n(counterY - size * 0.045)} ${n(width * 0.5 - size * 0.025)} ${n(counterY - size * 0.06)}Z`, c.primary, 'Coffee cup');
  addStroke(sizes, `M${n(width * 0.525)} ${n(counterY - size * 0.055)}Q${n(width * 0.56)} ${n(counterY - size * 0.07)} ${n(width * 0.54)} ${n(counterY - size * 0.08)}`, paper, Math.max(1, size * 0.002), 'Steam wisp', 0.5);
  addStroke(sizes, `M${n(width * 0.51)} ${n(counterY - size * 0.05)}Q${n(width * 0.54)} ${n(counterY - size * 0.065)} ${n(width * 0.52)} ${n(counterY - size * 0.075)}`, paper, Math.max(1, size * 0.0015), 'Steam wisp', 0.4);
  // Plant on counter
  const px = width * 0.78;
  addShape(sizes, rounded(px - size * 0.025, counterY - size * 0.035, size * 0.05, size * 0.035, size * 0.005), c.accent, 'Plant pot');
  for (let leaf = 0; leaf < 4; leaf++) {
    const la = -Math.PI / 2 + leaf * 0.4 - 0.6;
    addShape(sizes, ellipse(px + Math.cos(la) * size * 0.04, counterY - size * 0.035 + Math.sin(la) * size * 0.03, size * 0.035, size * 0.018, la), c.primary, 'Leaf');
  }
  // Menu board on wall
  addShape(sizes, rounded(width * 0.65, height * 0.1, width * 0.16, height * 0.14, width * 0.004), mixHex(c.deep, '#ffffff', 0.1), 'Menu board', 0.5);
  for (let line = 0; line < 3; line++) {
    addStroke(sizes, `M${n(width * 0.68)} ${n(height * (0.13 + line * 0.035))}H${n(width * (0.68 + 0.08 * (1 - line * 0.3)))}`, paper, Math.max(0.8, size * 0.0015), 'Menu text', 0.5);
  }
  return fitArtwork({ width, height, background, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo food scene composer', style: 'illustration', motif: 'cafe', palette: palette.join(' '), seed: String(seed) } });
}

/** Food product illustration: fruits, vegetables, prepared dish arranged on surface. */
function composeFoodProduct(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const c = sceneColours(prompt, palette, background);
  const sizes: VectorShape[] = [];
  if (background) addShape(sizes, `M0 0H${n(width)}V${n(height)}H0Z`, background, 'Background');
  // Surface plate
  addShape(sizes, ellipse(width * 0.5, height * 0.52, size * 0.35, size * 0.12), c.paper, 'Plate');
  addShape(sizes, ellipse(width * 0.5, height * 0.52, size * 0.28, size * 0.09), mixHex(c.paper, '#000000', 0.05), 'Plate rim');
  // Main hero fruit/food item (center of plate)
  addSubject(sizes, motifFor(prompt), width * 0.5, height * 0.44, size * 0.28, palette, rng, 'Main dish');
  // Supporting items around the plate
  const props: Motif[] = ['leaf', 'flower', 'mushroom', 'bamboo'];
  for (let i = 0; i < 3; i++) {
    const ax = width * (0.2 + i * 0.3);
    const ay = height * (0.72 + (i % 2) * 0.06);
    const ps = size * (0.06 + rng() * 0.05);
    addSubject(sizes, props[i % props.length], ax, ay, ps, palette, rng, `Prop ${i + 1}`);
  }
  // Small scattered elements
  for (let s = 0; s < 8; s++) {
    const sx = width * (0.3 + rng() * 0.4);
    const sy = height * (0.35 + rng() * 0.1);
    addShape(sizes, circle(sx, sy, size * 0.006), palette[2 + s % 3], 'Sprinkle');
  }
  return fitArtwork({ width, height, background, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo food product composer', style: 'illustration', motif: motifFor(prompt), palette: palette.join(' '), seed: String(seed) } });
}

/** Majestic dragon soaring over mountains or perched on cliff. */
function composeDragonScene(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const c = sceneColours(prompt, palette, background);
  const sizes: VectorShape[] = [];
  const ink = palette[0];
  const bodyColor = palette[2];
  const fireColor = palette[3];
  const bg = background || palette[0];
  addShape(sizes, `M0 0H${n(width)}V${n(height)}H0Z`, bg, 'Dark sky');
  // Mountains below
  addShape(sizes, poly([
    { x: 0, y: height * 0.75 }, { x: width * 0.15, y: height * 0.45 },
    { x: width * 0.3, y: height * 0.6 }, { x: width * 0.45, y: height * 0.35 },
    { x: width * 0.6, y: height * 0.55 }, { x: width * 0.75, y: height * 0.4 },
    { x: width, y: height * 0.55 }, { x: width, y: height * 0.75 },
  ]), mixHex(bodyColor, ink, 0.4), 'Mountains');
  addShape(sizes, poly([
    { x: 0, y: height * 0.82 }, { x: width * 0.2, y: height * 0.65 },
    { x: width * 0.4, y: height * 0.72 }, { x: width * 0.6, y: height * 0.6 },
    { x: width * 0.8, y: height * 0.68 }, { x: width, y: height * 0.78 },
    { x: width, y: height * 0.82 },
  ]), mixHex(bodyColor, ink, 0.5), 'Distant ridges');
  // Snow caps
  addShape(sizes, poly([{ x: width * 0.15, y: height * 0.45 }, { x: width * 0.12, y: height * 0.5 }, { x: width * 0.18, y: height * 0.5 }]), c.paper, 'Snow cap', 0.6);
  addShape(sizes, poly([{ x: width * 0.45, y: height * 0.35 }, { x: width * 0.42, y: height * 0.4 }, { x: width * 0.48, y: height * 0.4 }]), c.paper, 'Snow cap', 0.6);
  addShape(sizes, poly([{ x: width * 0.75, y: height * 0.4 }, { x: width * 0.72, y: height * 0.45 }, { x: width * 0.78, y: height * 0.45 }]), c.paper, 'Snow cap', 0.6);
  // Dragon body (serpentine shape)
  const dx = width * 0.5;
  const dy = height * 0.42;
  addShape(sizes, curvePath([
    { x: dx - size * 0.2, y: dy + size * 0.1 },
    { x: dx - size * 0.1, y: dy - size * 0.05 },
    { x: dx, y: dy - size * 0.15 },
    { x: dx + size * 0.08, y: dy - size * 0.05 },
    { x: dx + size * 0.18, y: dy + size * 0.1 },
  ], true, 0.4), bodyColor, 'Dragon body');
  // Wings
  const wingAngle = 0.6 + rng() * 0.3;
  addShape(sizes, poly([
    { x: dx - size * 0.12, y: dy - size * 0.05 },
    { x: dx - size * 0.15 - Math.cos(wingAngle) * size * 0.25, y: dy - size * 0.05 - Math.sin(wingAngle) * size * 0.25 },
    { x: dx - size * 0.05 - Math.cos(wingAngle) * size * 0.18, y: dy - size * 0.05 - Math.sin(wingAngle) * size * 0.12 },
    { x: dx, y: dy - size * 0.05 },
  ]), mixHex(bodyColor, ink, 0.2), 'Left wing', 0.8);
  addShape(sizes, poly([
    { x: dx + size * 0.12, y: dy - size * 0.05 },
    { x: dx + size * 0.15 + Math.cos(wingAngle) * size * 0.25, y: dy - size * 0.05 - Math.sin(wingAngle) * size * 0.25 },
    { x: dx + size * 0.05 + Math.cos(wingAngle) * size * 0.18, y: dy - size * 0.05 - Math.sin(wingAngle) * size * 0.12 },
    { x: dx, y: dy - size * 0.05 },
  ]), mixHex(bodyColor, ink, 0.2), 'Right wing', 0.8);
  // Head
  addShape(sizes, ellipse(dx + size * 0.18, dy + size * 0.1, size * 0.05, size * 0.035, 0.3), bodyColor, 'Dragon head');
  // Eye
  addShape(sizes, circle(dx + size * 0.2, dy + size * 0.09, size * 0.008), fireColor, 'Dragon eye');
  // Fire breath
  addShape(sizes, circle(dx + size * 0.25, dy + size * 0.1, size * 0.03), fireColor, 'Fire burst', 0.7);
  addShape(sizes, circle(dx + size * 0.29, dy + size * 0.1, size * 0.02), mixHex(fireColor, '#ff0000', 0.2), 'Fire trail', 0.5);
  // Tail curl
  addStroke(sizes, `M${n(dx - size * 0.2)} ${n(dy + size * 0.1)}C${n(dx - size * 0.28)} ${n(dy + size * 0.2)} ${n(dx - size * 0.22)} ${n(dy + size * 0.28)} ${n(dx - size * 0.12)} ${n(dy + size * 0.24)}`, bodyColor, Math.max(2, size * 0.003), 'Tail curl');
  // Floating embers
  for (let e = 0; e < 5; e++) {
    addShape(sizes, circle(width * (0.4 + rng() * 0.2), height * (0.5 + rng() * 0.2), size * 0.005), fireColor, 'Ember', 0.6);
  }
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo dragon composer', style: 'illustration', motif: 'dragon', palette: palette.join(' '), seed: String(seed) } });
}

/** Majestic unicorn in enchanted forest. */
function composeUnicornScene(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const golden = palette[3];
  const bg = background || palette[0];
  addShape(sizes, `M0 0H${n(width)}V${n(height)}H0Z`, bg, 'Enchanted sky');
  // Sparkle stars everywhere
  for (let sparkle = 0; sparkle < 15; sparkle++) {
    const sx = width * (0.05 + rng() * 0.9);
    const sy = height * (0.05 + rng() * 0.6);
    const sr = size * 0.005 + rng() * size * 0.008;
    addShape(sizes, star(sx, sy, sr, sr * 0.4, 4), golden, 'Sparkle star', 0.6);
  }
  // Enchanted forest trees
  addTree(sizes, width * 0.15, height * 0.68, size * 0.15, palette[2], palette[4]);
  addTree(sizes, width * 0.85, height * 0.7, size * 0.14, palette[2], mixHex(palette[4], '#000000', 0.1));
  addTree(sizes, width * 0.3, height * 0.72, size * 0.1, mixHex(palette[2], '#000000', 0.15), mixHex(palette[4], '#000000', 0.15));
  // Ground meadow
  addShape(sizes, `M0 ${n(height * 0.72)}C${n(width * 0.3)} ${n(height * 0.69)} ${n(width * 0.7)} ${n(height * 0.73)} ${n(width)} ${n(height * 0.71)}V${n(height)}H0Z`, mixHex(palette[2], '#000000', 0.08), 'Meadow', 0.7);
  // Flowers on ground
  for (let f = 0; f < 10; f++) {
    const fx = width * (0.1 + rng() * 0.8);
    const fy = height * (0.76 + rng() * 0.15);
    addFlower(sizes, fx, fy, size * 0.02, palette[3 + f % 3], rng, 5);
  }
  // Rainbow arc
  addShape(sizes, ellipse(width * 0.5, height * 0.95, size * 0.35, size * 0.08, 0), mixHex(golden, '#ff0000', 0.5), 'Rainbow base', 0.3);
  for (let ring = 0; ring < 5; ring++) {
    const rr = size * (0.32 - ring * 0.018);
    const rc = ['#c0392b', '#e67e22', '#f1c40f', '#2ecc71', '#3498db'][ring];
    addShape(sizes, ellipse(width * 0.5, height * 0.95, rr, rr * 0.22, 0), rc, `Rainbow ring ${ring + 1}`, 0.4);
  }
  // Unicorn subject
  addSubject(sizes, 'unicorn', width * 0.5, height * 0.52, size * 0.3, palette, rng, 'Hero', false, prompt);
  // Horseshoe iron sparkles trailing behind
  for (let h = 0; h < 4; h++) {
    addShape(sizes, star(width * (0.35 + h * 0.06), height * (0.6 - h * 0.02), size * 0.008, size * 0.003, 4), golden, 'Trail sparkle', 0.5);
  }
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo unicorn composer', style: 'illustration', motif: 'unicorn', palette: palette.join(' '), seed: String(seed) } });
}

/** Ethereal arctic/northern lights scene. */
function composeArcticScene(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const iceBlue = palette[2];
  const auroraGreen = palette[3];
  const deepNavy = palette[0];
  const bg = background || deepNavy;
  addShape(sizes, `M0 0H${n(width)}V${n(height)}H0Z`, mixHex(deepNavy, '#0a1628', 0.5), 'Arctic sky');
  // Aurora borealis bands
  for (let band = 0; band < 3; band++) {
    const baseY = height * (0.15 + band * 0.08);
    const color = mixHex(auroraGreen, band === 0 ? '#00ffcc' : '#0088ff', band * 0.25);
    addShape(sizes, `M0 ${n(baseY - size * 0.03)}C${n(width * 0.15)} ${n(baseY - size * 0.08 - band * size * 0.02)} ${n(width * 0.35)} ${n(baseY + size * 0.05 - band * size * 0.01)} ${n(width * 0.5)} ${n(baseY - size * 0.04 + band * size * 0.01)}C${n(width * 0.65)} ${n(baseY + size * 0.03 + band * size * 0.02)} ${n(width * 0.8)} ${n(baseY - size * 0.06 - band * size * 0.01)} ${n(width)} ${n(baseY - size * 0.02 + band * size * 0.02)}V${n(baseY + size * 0.05)}H0Z`, color, 'Aurora band', 0.4);
  }
  // Stars
  for (let star = 0; star < 25; star++) {
    addShape(sizes, circle(width * (0.03 + rng() * 0.94), height * (0.02 + rng() * 0.4), size * 0.003 + rng() * size * 0.005), palette[4], 'Star', 0.7);
  }
  // Ice-covered mountains
  addMountainRange(sizes, width, height * 0.6, height * 0.25, mixHex(iceBlue, '#ffffff', 0.2), rng, 'Ice ridge', '#e8f4f2');
  // Snow/ice ground
  addShape(sizes, `M0 ${n(height * 0.7)}C${n(width * 0.2)} ${n(height * 0.68)} ${n(width * 0.5)} ${n(height * 0.72)} ${n(width * 0.7)} ${n(height * 0.69)}C${n(width * 0.85)} ${n(height * 0.68)} ${n(width * 0.95)} ${n(height * 0.7)} ${n(width)} ${n(height * 0.69)}V${n(height)}H0Z`, mixHex(iceBlue, '#ffffff', 0.3), 'Ice field', 0.8);
  // Polar bear silhouette
  if (keyword(prompt, ['polar bear'])) {
    addSubject(sizes, 'bear', width * 0.45, height * 0.6, size * 0.5, palette, rng, 'Hero', false, prompt);
  }
  // Ice crystals in foreground
  for (let crystal = 0; crystal < 6; crystal++) {
    const cx2 = width * (0.1 + rng() * 0.8);
    const cy2 = height * (0.8 + rng() * 0.15);
    addShape(sizes, star(cx2, cy2, size * 0.015, size * 0.005, 6), mixHex('#ffffff', iceBlue, 0.3), 'Ice crystal', 0.6);
  }
  // Northern lights reflection on ice
  addShape(sizes, ellipse(width * 0.5, height * 0.75, size * 0.3, size * 0.02), mixHex(auroraGreen, '#ffffff', 0.15), 'Aurora reflection', 0.3);
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo arctic composer', style: 'illustration', motif: 'aurora', palette: palette.join(' '), seed: String(seed) } });
}

/** African savanna landscape with baobab/acacia trees. */
function composeSavannaScene(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const sunset = PALETTES.sunset;
  const sky = mixHex(sunset[1], '#ff4500', 0.3);
  const groundColor = mixHex(sunset[3], '#8B4513', 0.3);
  const bg = background || sky;
  addShape(sizes, `M0 0H${n(width)}V${n(height * 0.65)}H0Z`, sky, 'Savanna sky');
  // Setting sun
  addShape(sizes, circle(width * 0.65, height * 0.35, size * 0.1), sunset[2], 'Setting sun');
  addShape(sizes, circle(width * 0.65, height * 0.35, size * 0.15), mixHex(sunset[2], '#ff0000', 0.2), 'Sun glow', 0.3);
  // Distant hills
  addShape(sizes, `M0 ${n(height * 0.58)}C${n(width * 0.2)} ${n(height * 0.55)} ${n(width * 0.5)} ${n(height * 0.6)} ${n(width)} ${n(height * 0.57)}V${n(height * 0.65)}H0Z`, mixHex(groundColor, '#000000', 0.1), 'Distant hills', 0.6);
  // Acacia tree (flat-topped)
  addAcaciaTree(sizes, width * 0.25, height * 0.68, size * 0.12, mixHex(groundColor, '#000000', 0.2));
  addAcaciaTree(sizes, width * 0.72, height * 0.67, size * 0.09, mixHex(groundColor, '#000000', 0.25));
  // Baobab tree (thick trunk, sparse crown)
  addBaobabTree(sizes, width * 0.5, height * 0.66, size * 0.1, mixHex(groundColor, '#000000', 0.15));
  // Grassland
  addShape(sizes, `M0 ${n(height * 0.65)}C${n(width * 0.3)} ${n(height * 0.63)} ${n(width * 0.7)} ${n(height * 0.66)} ${n(width)} ${n(height * 0.64)}V${n(height)}H0Z`, groundColor, 'Grassland', 0.7);
  // Grazing animals
  if (keyword(prompt, ['lion']) || keyword(prompt, ['wildlife']) || keyword(prompt, ['safari'])) {
    addSubject(sizes, 'cat', width * 0.42, height * 0.58, size * 0.55, palette, rng, 'Hero', false, prompt);
  } else {
    addSubject(sizes, 'elephant', width * 0.58, height * 0.58, size * 0.52, palette, rng, 'Hero', false, prompt);
  }
  // Birds in sky
  for (const bird of [{ x: 0.35, y: 0.18 }, { x: 0.42, y: 0.15 }, { x: 0.48, y: 0.2 }]) {
    addStroke(sizes, `M${n(width * bird.x - size * 0.02)} ${n(height * bird.y)}Q${n(width * bird.x)} ${n(height * bird.y - size * 0.01)} ${n(width * bird.x + size * 0.02)} ${n(height * bird.y)}`, mixHex(sky, '#000000', 0.3), Math.max(1, size * 0.0015), 'Bird', 0.5);
  }
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo savanna composer', style: 'illustration', motif: 'savanna', palette: palette.join(' '), seed: String(seed) } });
}

/** Lush rainforest canopy with hanging vines and tropical flora. */
function composeRainforestScene(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const deepGreen = palette[0];
  const lightGreen = palette[2];
  const floralAccent = palette[3];
  const bg = background || deepGreen;
  addShape(sizes, `M0 0H${n(width)}V${n(height)}H0Z`, mixHex(deepGreen, '#0a2a0a', 0.3), 'Deep jungle');
  // Canopy layer (top)
  for (let canopy = 0; canopy < 5; canopy++) {
    const cx2 = width * (0.05 + canopy * 0.22);
    addShape(sizes, ellipse(cx2, height * 0.12 + canopy * size * 0.01, size * 0.15 + rng() * size * 0.05, size * 0.06), mixHex(lightGreen, deepGreen, canopy * 0.1), 'Canopy leaf mass', 0.6);
  }
  // Hanging vines from top
  for (let vine = 0; vine < 6; vine++) {
    const vx = width * (0.08 + vine * 0.17);
    addStroke(sizes, `M${n(vx)} ${n(height * 0.05)}Q${n(vx + size * (vine % 2 === 0 ? -1 : 1) * 0.03)} ${n(height * 0.3)} ${n(vx + size * 0.01)} ${n(height * 0.45 + vine * size * 0.02)}`, mixHex(lightGreen, deepGreen, 0.2), Math.max(1.5, size * 0.0025), 'Vine', 0.5);
  }
  // Large leaves/tropical plants mid-layer
  for (let leafGroup = 0; leafGroup < 4; leafGroup++) {
    const lx = width * (0.15 + leafGroup * 0.25);
    const ly = height * (0.45 + leafGroup * 0.05);
    for (let leaf = 0; leaf < 3; leaf++) {
      const la = -Math.PI / 2 + leaf * 0.5 - 0.5 + leafGroup * 0.1;
      addShape(sizes, ellipse(lx + Math.cos(la) * size * 0.06, ly + Math.sin(la) * size * 0.04, size * 0.06, size * 0.025, la), mixHex(lightGreen, deepGreen, leaf * 0.15), 'Tropical leaf');
    }
  }
  // Tropical flowers
  for (let flw = 0; flw < 5; flw++) {
    const fx = width * (0.15 + rng() * 0.7);
    const fy = height * (0.55 + rng() * 0.3);
    addFlower(sizes, fx, fy, size * 0.03, floralAccent, rng, 6);
  }
  // The bird the prompt names, or a hummingbird by default; the canopy is only
  // a setting until something lives in it.
  addSubject(sizes, keyword(prompt, ['parrot', 'macaw', 'toucan', 'cockatoo']) ? 'bird' : 'hummingbird', width * 0.46, height * 0.42, size * 0.44, palette, rng, 'Hero', false, prompt);
  // Mist layer
  addShape(sizes, `M0 ${n(height * 0.7)}C${n(width * 0.2)} ${n(height * 0.69)} ${n(width * 0.5)} ${n(height * 0.71)} ${n(width * 0.8)} ${n(height * 0.7)}C${n(width * 0.9)} ${n(height * 0.695)} ${n(width)} ${n(height * 0.7)} ${n(width)} ${n(height * 0.7)}V${n(height)}H0Z`, mixHex(deepGreen, '#ffffff', 0.15), 'Jungle mist', 0.3);
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo rainforest composer', style: 'illustration', motif: 'rainforest', palette: palette.join(' '), seed: String(seed) } });
}

/** Serene Japanese garden with cherry blossoms, torii gate, and koi pond. */
function composeJapaneseScene(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const sakura = palette[3];
  const stone = palette[4];
  const bg = background || palette[1];
  addShape(sizes, `M0 0H${n(width)}V${n(height * 0.6)}H0Z`, mixHex(bg, '#fff5f5', 0.2), 'Pale sky');
  // Cherry blossom petals falling
  for (let petal = 0; petal < 15; petal++) {
    const px = width * (0.05 + rng() * 0.9);
    const py = height * (0.1 + rng() * 0.7);
    addShape(sizes, ellipse(px, py, size * 0.012, size * 0.008, rng() * TAU), sakura, 'Cherry petal', 0.6);
  }
  // Large cherry blossom tree
  addCherryBlossomTree(sizes, width * 0.3, height * 0.55, size * 0.2, palette, rng);
  // Torii gate
  addShape(sizes, `M${n(width * 0.65)} ${n(height * 0.3)}V${n(height * 0.72)}M${n(width * 0.82)} ${n(height * 0.3)}V${n(height * 0.72)}`, palette[0], 'Torii pillars');
  addShape(sizes, `M${n(width * 0.62)} ${n(height * 0.32)}H${n(width * 0.85)}`, palette[0], 'Torii top beam');
  addShape(sizes, `M${n(width * 0.63)} ${n(height * 0.38)}H${n(width * 0.84)}`, mixHex(palette[0], '#8b0000', 0.3), 'Torii lower beam');
  // Stone path
  addShape(sizes, `M${n(width * 0.5)} ${n(height * 0.72)}L${n(width * 0.6)} ${n(height * 0.75)}L${n(width * 0.9)} ${n(height * 0.73)}`, stone, 'Stone path');
  // Stone lantern
  addShape(sizes, rounded(width * 0.88, height * 0.65, size * 0.06, size * 0.08, size * 0.005), stone, 'Stone lantern base', 0.7);
  addShape(sizes, rounded(width * 0.88, height * 0.6, size * 0.07, size * 0.04, size * 0.008), mixHex(stone, '#ffffff', 0.1), 'Stone lantern top', 0.7);
  // Koi pond
  addShape(sizes, ellipse(width * 0.2, height * 0.82, size * 0.15, size * 0.05), mixHex(palette[2], '#ffffff', 0.1), 'Koi pond water', 0.7);
  addSubject(sizes, 'fish', width * 0.18, height * 0.82, size * 0.04, palette, rng, 'Koi fish');
  addSubject(sizes, 'fish', width * 0.25, height * 0.81, size * 0.035, palette, rng, 'Koi fish');
  // Bamboo cluster
  for (let stalk = 0; stalk < 4; stalk++) {
    const bx = width * (0.88 + stalk * 0.01);
    addStroke(sizes, `M${n(bx)} ${n(height * 0.9)}V${n(height * 0.35)}`, mixHex(palette[2], '#000000', 0.1), Math.max(1.5, size * 0.002), 'Bamboo stalk', 0.6);
    // Leaves at nodes
    for (let node = 0; node < 3; node++) {
      const ny = height * (0.5 + node * 0.13);
      addShape(sizes, ellipse(bx + size * 0.02, ny, size * 0.04, size * 0.008, -0.3), palette[2], 'Bamboo leaf', 0.5);
    }
  }
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo japanese garden composer', style: 'illustration', motif: 'sakura', palette: palette.join(' '), seed: String(seed) } });
}

/** Zen mandala pattern radiating from center. */
function composeMandalaPattern(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const ink = palette[0];
  const bg = background || palette[1];
  addShape(sizes, `M0 0H${n(width)}V${n(height)}H0Z`, bg, 'Background');
  const cx = width / 2;
  const cy = height / 2;
  const rings = 5 + Math.floor(rng() * 3);
  // Concentric decorative rings
  for (let ring = rings; ring >= 0; ring--) {
    const radius = size * 0.05 + ring * size * 0.06;
    const petals = 6 + ring * 3;
    const color = palette[(ring % 3) + 2];
    for (let petal = 0; petal < petals; petal++) {
      const angle = (petal / petals) * TAU + ring * 0.05;
      const px = cx + Math.cos(angle) * radius * 0.7;
      const py = cy + Math.sin(angle) * radius * 0.7;
      const petalSize = size * (0.03 + (rings - ring) * 0.005);
      if (ring === 0) {
        addShape(sizes, circle(px, py, petalSize * 0.6), color, 'Center dot');
      } else {
        addShape(sizes, ellipse(px, py, petalSize, petalSize * 0.4, angle), color, 'Mandala petal', 0.7);
      }
    }
    // Ring outline
    addShape(sizes, circle(cx, cy, radius), ink, `Ring ${rings - ring}`, ring % 2 === 0 ? 0.5 : 0.3);
  }
  // Outer border circles
  addShape(sizes, circle(cx, cy, size * 0.38), mixHex(ink, palette[2], 0.5), 'Outer border', 0.6);
  addShape(sizes, circle(cx, cy, size * 0.4), ink, 'Border line');
  // Corner accents
  for (let corner = 0; corner < 4; corner++) {
    const ca = corner * Math.PI / 2;
    addShape(sizes, star(cx + Math.cos(ca) * size * 0.34, cy + Math.sin(ca) * size * 0.34, size * 0.03, size * 0.01, 6), palette[(corner + 2) % 5], 'Corner accent', 0.5);
  }
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo mandala composer', style: 'pattern', motif: 'mandala', palette: palette.join(' '), seed: String(seed) } });
}

/** Modern geometric art composition with interlocking shapes. */
function composeGeometricPattern(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const bg = background || palette[1];
  addShape(sizes, `M0 0H${n(width)}V${n(height)}H0Z`, bg, 'Background');
  const cx = width / 2;
  const cy = height / 2;
  // Central focal point with layered hexagons/polygons
  for (let layer = 4; layer >= 0; layer--) {
    const scaleF = 0.15 + layer * 0.06;
    const sides = 3 + layer;
    const r = size * scaleF;
    const rotation = layer * 0.2;
    addPolygon(sizes, cx, cy, r, sides, palette[layer % palette.length], 0.5 + layer * 0.1, rotation);
  }
  // Surrounding triangle clusters
  for (let tri = 0; tri < 12; tri++) {
    const angle = (tri / 12) * TAU;
    const dist = size * 0.22 + rng() * size * 0.08;
    const tx = cx + Math.cos(angle) * dist;
    const ty = cy + Math.sin(angle) * dist;
    const ts = size * (0.04 + rng() * 0.04);
    addTriangle(sizes, tx, ty, ts, palette[(tri % 4) + 2], 0.5, angle + rng() * 0.5);
  }
  // Diamond accents
  for (let dia = 0; dia < 8; dia++) {
    const angle = (dia / 8) * TAU + Math.PI / 8;
    const dist = size * 0.35 + rng() * size * 0.05;
    addShape(sizes, diamond(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist, size * 0.03, size * 0.02), palette[dia % 5], 'Diamond', 0.4);
  }
  // Circular border
  addShape(sizes, circle(cx, cy, size * 0.42), palette[0], 'Circle border', 0.5);
  addShape(sizes, circle(cx, cy, size * 0.45), mixHex(palette[0], palette[2], 0.3), 'Outer circle', 0.3);
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo geometric composer', style: 'pattern', motif: 'geometric', palette: palette.join(' '), seed: String(seed) } });
}

/** Henna/mehndi design with intricate swirling patterns. */
function composeHennaPattern(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const henna = palette[0];
  const bg = background || palette[1];
  addShape(sizes, `M0 0H${n(width)}V${n(height)}H0Z`, bg, 'Background');
  const cx = width / 2;
  const cy = height / 2;
  // Center lotus
  addLotus(sizes, cx, cy, size * 0.12, henna, rng, 8);
  // Concentric swirl rings
  for (let ring = 1; ring <= 4; ring++) {
    const r = size * (0.08 + ring * 0.055);
    const dots = 12 + ring * 4;
    for (let dot = 0; dot < dots; dot++) {
      const angle = (dot / dots) * TAU;
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;
      const ds = size * 0.006 + ring * size * 0.002;
      if (dot % 3 === 0) {
        addShape(sizes, circle(x, y, ds), henna, 'Dot', 0.7);
      } else {
        addStroke(sizes, `M${n(x - ds)} ${n(y)}L${n(x + ds)} ${n(y)}`, henna, Math.max(0.8, size * 0.0015), 'Dash', 0.5);
      }
    }
    // Connecting curves between rings
    for (let c = 0; c < dots / 2; c++) {
      const a1 = (c / (dots / 2)) * TAU;
      const a2 = ((c + 1) / (dots / 2)) * TAU;
      addStroke(sizes, `M${n(cx + Math.cos(a1) * r)} ${n(cy + Math.sin(a1) * r)}Q${n(cx + Math.cos((a1 + a2) / 2) * (r + size * 0.02))} ${n(cy + Math.sin((a1 + a2) / 2) * (r + size * 0.02))} ${n(cx + Math.cos(a2) * r)} ${n(cy + Math.sin(a2) * r)}`, henna, Math.max(1, size * 0.0018), 'Swirl', 0.5);
    }
  }
  // Petal arms radiating outward
  for (let arm = 0; arm < 8; arm++) {
    const angle = (arm / 8) * TAU;
    const innerR = size * 0.28;
    const outerR = size * 0.38;
    addStroke(sizes, `M${n(cx + Math.cos(angle) * innerR)} ${n(cy + Math.sin(angle) * innerR)}Q${n(cx + Math.cos(angle + 0.15) * (innerR + outerR) / 2)} ${n(cy + Math.sin(angle + 0.15) * (innerR + outerR) / 2)} ${n(cx + Math.cos(angle) * outerR)} ${n(cy + Math.sin(angle) * outerR)}`, henna, Math.max(1.5, size * 0.0025), 'Arm spiral', 0.6);
  }
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo henna composer', style: 'pattern', motif: 'henna', palette: palette.join(' '), seed: String(seed) } });
}

/** Celtic knotwork interlacing pattern. */
function composeCelticKnotPrompt(
  prompt: string, width: number, height: number, palette: string[], _rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const ink = palette[0];
  const bg = background || palette[1];
  addShape(sizes, `M0 0H${n(width)}V${n(height)}H0Z`, bg, 'Background');
  const cx = width / 2;
  const cy = height / 2;
  const ropeW = size * 0.012;
  // Interlaced knot circles
  for (let ring = 3; ring >= 0; ring--) {
    const r = size * (0.06 + ring * 0.05);
    const count = 3 + ring;
    for (let seg = 0; seg < count; seg++) {
      const angle1 = (seg / count) * TAU;
      const angle2 = ((seg + 1) / count) * TAU;
      const x1 = cx + Math.cos(angle1) * r;
      const y1 = cy + Math.sin(angle1) * r;
      const x2 = cx + Math.cos(angle2) * r;
      const y2 = cy + Math.sin(angle2) * r;
      const crvX = cx + Math.cos((angle1 + angle2) / 2) * (r + size * 0.04);
      const crvY = cy + Math.sin((angle1 + angle2) / 2) * (r + size * 0.04);
      addStroke(sizes, `M${n(x1)} ${n(y1)}Q${n(crvX)} ${n(crvY)} ${n(x2)} ${n(y2)}`, ink, Math.max(ropeW, size * 0.002), 'Knot segment', 0.8);
    }
  }
  // Central Dara knot
  addDaraKnot(sizes, cx, cy, size * 0.06, ink);
  // Corner knots
  for (let corner = 0; corner < 4; corner++) {
    const ca = corner * Math.PI / 2 + Math.PI / 4;
    addDaraKnot(sizes, cx + Math.cos(ca) * size * 0.32, cy + Math.sin(ca) * size * 0.32, size * 0.03, mixHex(ink, palette[2], 0.3));
  }
  // Outer square border with knot details
  const borderInset = size * 0.05;
  addShape(sizes, `M${n(borderInset)} ${n(borderInset)}H${n(width - borderInset)}V${n(height - borderInset)}H${n(borderInset)}Z`, mixHex(ink, palette[2], 0.4), 'Square border', 0.5);
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo celtic knot composer', style: 'pattern', motif: 'celtic knot', palette: palette.join(' '), seed: String(seed) } });
}

/** Spectacular fireworks display against night sky. */
function composeFireworksNight(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const dark = palette[0];
  const gold = palette[3];
  const bg = background || dark;
  addShape(sizes, `M0 0H${n(width)}V${n(height)}H0Z`, mixHex(dark, '#0a0a2e', 0.8), 'Night sky');
  // City skyline silhouette at bottom
  addSkyline(sizes, width, height, height * 0.55, { ...sceneColours(prompt, palette, bg), primary: dark, accent: 'none' }, rng);
  // Multiple fireworks bursts
  const positions = [
    { x: 0.25, y: 0.2 }, { x: 0.55, y: 0.15 }, { x: 0.8, y: 0.25 },
    { x: 0.35, y: 0.35 }, { x: 0.7, y: 0.3 },
  ];
  for (let fw = 0; fw < positions.length; fw++) {
    const fx = width * positions[fw].x;
    const fy = height * positions[fw].y;
    const rays = 12 + Math.floor(rng() * 8);
    const burstR = size * (0.08 + rng() * 0.06);
    for (let ray = 0; ray < rays; ray++) {
      const angle = (ray / rays) * TAU;
      const len = burstR * (0.6 + rng() * 0.4);
      addStroke(sizes, `M${n(fx)} ${n(fy)}L${n(fx + Math.cos(angle) * len)} ${n(fy + Math.sin(angle) * len)}`, palette[(ray % 3) + 2], Math.max(1, size * 0.002), `Firework ray ${ray}`, 0.7);
    }
    // Center glow
    addShape(sizes, circle(fx, fy, burstR * 0.15), '#ffffff', 'Firework center', 0.8);
    addShape(sizes, circle(fx, fy, burstR * 0.3), mixHex(gold, '#ffffff', 0.15), 'Firework glow', 0.3);
    // Falling sparks
    for (let spark = 0; spark < 6; spark++) {
      const sa = (spark / 6) * TAU + rng();
      const sd = burstR * 0.4 + rng() * burstR * 0.3;
      addShape(sizes, circle(fx + Math.cos(sa) * sd, fy + Math.sin(sa) * sd + burstR * 0.1, size * 0.003), palette[(spark % 3) + 2], 'Fallen spark', 0.4);
    }
  }
  // Reflections on water surface (if any)
  addShape(sizes, `M0 ${n(height * 0.82)}H${n(width)}V${n(height)}H0Z`, mixHex(dark, '#1a1a3e', 0.5), 'Water', 0.6);
  // Water reflections of fireworks
  for (let rw = 0; rw < positions.length; rw++) {
    const rx = width * positions[rw].x;
    addStroke(sizes, `M${n(rx)} ${n(height * 0.83)}V${n(height * 0.92)}`, mixHex(gold, '#ffffff', 0.15), Math.max(1.5, size * 0.002), 'Water reflection', 0.3);
  }
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo fireworks composer', style: 'illustration', motif: 'fireworks', palette: palette.join(' '), seed: String(seed) } });
}

/** Festival of floating lanterns over water. */
function composeLanternFestival(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const dark = palette[0];
  const warm = palette[3];
  const bg = background || dark;
  addShape(sizes, `M0 0H${n(width)}V${n(height)}H0Z`, mixHex(dark, '#0a1a2e', 0.6), 'Evening sky');
  // Moon
  addShape(sizes, circle(width * 0.8, height * 0.12, size * 0.08), mixHex(warm, '#ffffff', 0.4), 'Moon');
  addShape(sizes, circle(width * 0.8, height * 0.12, size * 0.12), mixHex(warm, '#ffffff', 0.08), 'Moon halo', 0.3);
  // Lanterns floating upward
  for (let l = 0; l < 8; l++) {
    const lx = width * (0.1 + rng() * 0.8);
    const ly = height * (0.2 + rng() * 0.45);
    const lw = size * (0.04 + rng() * 0.03);
    const lh = lw * 1.4;
    const opacity = 0.4 + rng() * 0.4;
    const lanternColor = l % 3 === 0 ? warm : mixHex(warm, palette[l % 3] || palette[2], 0.3);
    // Lantern body
    addShape(sizes, rounded(lx - lw / 2, ly - lh / 2, lw, lh, lw * 0.15), lanternColor, 'Lantern', opacity);
    // Top/bottom caps
    addShape(sizes, rounded(lx - lw * 0.3, ly - lh / 2 - lh * 0.04, lw * 0.6, lh * 0.04, lw * 0.02), mixHex(dark, '#ffffff', 0.3), 'Lantern top', opacity * 0.7);
    addShape(sizes, rounded(lx - lw * 0.2, ly + lh / 2, lw * 0.4, lh * 0.04, lw * 0.02), mixHex(dark, '#ffffff', 0.3), 'Lantern base', opacity * 0.7);
    // Glow beneath each lantern
    addShape(sizes, ellipse(lx, ly + lh * 0.4, lw * 0.8, lh * 0.1, 0), mixHex(lanternColor, '#ffffff', 0.1), 'Lantern glow', opacity * 0.3);
  }
  // Water surface at bottom
  addShape(sizes, `M0 ${n(height * 0.8)}C${n(width * 0.2)} ${n(height * 0.79)} ${n(width * 0.5)} ${n(height * 0.81)} ${n(width)} ${n(height * 0.8)}V${n(height)}H0Z`, mixHex(dark, '#0a2a4e', 0.6), 'Water', 0.7);
  // Water reflections
  for (let refl = 0; refl < 5; refl++) {
    const rx = width * (0.15 + rng() * 0.7);
    addStroke(sizes, `M${n(rx)} ${n(height * 0.82)}V${n(height * 0.95)}`, mixHex(warm, '#ffffff', 0.1), Math.max(1, size * 0.002), 'Water reflection', 0.3);
  }
  // Shore vegetation
  addTree(sizes, width * 0.08, height * 0.78, size * 0.1, mixHex(dark, '#1a3a2a', 0.3), mixHex(dark, '#1a3a2a', 0.4));
  addTree(sizes, width * 0.92, height * 0.77, size * 0.09, mixHex(dark, '#1a3a2a', 0.3), mixHex(dark, '#1a3a2a', 0.4));
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo lantern festival composer', style: 'illustration', motif: 'lantern float', palette: palette.join(' '), seed: String(seed) } });
}

/** Winter Christmas market scene with decorated trees and stalls. */
function composeChristmasMarket(
  prompt: string, width: number, height: number, palette: string[], rng: Rng, _detail: number, background: string | undefined, seed: number,
): VectorDoc {
  const size = Math.min(width, height);
  const sizes: VectorShape[] = [];
  const red = palette[1];
  const green = palette[2];
  const gold = palette[3];
  const bg = background || palette[0];
  addShape(sizes, `M0 0H${n(width)}V${n(height * 0.65)}H0Z`, mixHex(bg, '#1a2a3a', 0.5), 'Winter sky');
  // Snowflakes
  for (let flake = 0; flake < 20; flake++) {
    addShape(sizes, star(width * (0.02 + rng() * 0.96), height * (0.05 + rng() * 0.5), size * 0.004, size * 0.0015, 6), '#ffffff', 'Snowflake', 0.5);
  }
  // Large Christmas tree
  addShape(sizes, poly([
    { x: width * 0.5, y: height * 0.1 },
    { x: width * 0.35, y: height * 0.35 }, { x: width * 0.42, y: height * 0.3 },
    { x: width * 0.3, y: height * 0.55 }, { x: width * 0.38, y: height * 0.5 },
    { x: width * 0.28, y: height * 0.7 }, { x: width * 0.5, y: height * 0.65 },
    { x: width * 0.72, y: height * 0.7 }, { x: width * 0.62, y: height * 0.5 },
    { x: width * 0.7, y: height * 0.55 }, { x: width * 0.58, y: height * 0.3 },
    { x: width * 0.65, y: height * 0.35 },
  ]), green, 'Christmas tree');
  // Tree star
  addShape(sizes, star(width * 0.5, height * 0.08, size * 0.025, size * 0.01, 5), gold, 'Tree star');
  // Tree ornaments
  for (let orn = 0; orn < 8; orn++) {
    const ox = width * (0.32 + orn * 0.06 + rng() * 0.02);
    const oy = height * (0.2 + orn * 0.07);
    addShape(sizes, circle(ox, oy, size * 0.012), palette[(orn % 3) + 2], `Ornament ${orn + 1}`);
  }
  // Market stalls
  for (let stall = 0; stall < 3; stall++) {
    const sx = width * (0.15 + stall * 0.3);
    addShape(sizes, `M${n(sx - size * 0.08)} ${n(height * 0.75)}V${n(height * 0.65)}H${n(sx + size * 0.08)}V${n(height * 0.75)}`, mixHex(green, '#000000', 0.2), 'Stall body');
    // Awning stripes
    for (let stripe = 0; stripe < 4; stripe++) {
      addShape(sizes, `M${n(sx - size * 0.08 + stripe * size * 0.04)} ${n(height * 0.63)}H${n(sx - size * 0.04 + stripe * size * 0.04)}V${n(height * 0.66)}H${n(sx - size * 0.08 + stripe * size * 0.04)}Z`, stripe % 2 === 0 ? red : '#ffffff', 'Awning stripe', 0.7);
    }
  }
  // Snowy ground
  addShape(sizes, `M0 ${n(height * 0.75)}C${n(width * 0.3)} ${n(height * 0.73)} ${n(width * 0.7)} ${n(height * 0.76)} ${n(width)} ${n(height * 0.74)}V${n(height)}H0Z`, '#f0f0f0', 'Snow ground', 0.8);
  // Festive lights garlands
  for (let garland = 0; garland < 3; garland++) {
    const gx = width * (0.05 + garland * 0.35);
    addStroke(sizes, `M${n(gx)} ${n(height * 0.64)}Q${n(gx + width * 0.17)} ${n(height * 0.67)} ${n(gx + width * 0.35)} ${n(height * 0.64)}`, mixHex(gold, '#ffffff', 0.2), Math.max(1, size * 0.001), 'Garland wire', 0.5);
    for (let bulb = 0; bulb < 5; bulb++) {
      const bx = gx + bulb * width * 0.07;
      addShape(sizes, circle(bx, height * 0.66 + bulb * size * 0.003, size * 0.006), palette[(garland + bulb) % 4 + 1], 'Bulb', 0.6);
    }
  }
  // Children/silhouettes walking
  addSubject(sizes, 'person', width * 0.35, height * 0.74, size * 0.13, palette, rng, 'Person');
  addSubject(sizes, 'person', width * 0.62, height * 0.73, size * 0.11, palette, rng, 'Person');
  return fitArtwork({ width, height, background: bg, shapes: sizes, title: prompt.slice(0, 90), metadata: { engine: 'Scalmo christmas market composer', style: 'illustration', motif: 'ornament', palette: palette.join(' '), seed: String(seed) } });
}

function composeStyle(
  style: Exclude<VectorStyle, 'auto'>,
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  detail: number,
  background: string | undefined,
  seed: number,
  variant: number,
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const cx = width / 2;
  const cy = height / 2;
  // The repeat grid a pattern was drawn on, recorded so the seamless-tile check
  // can assert the property a picture cannot show: two shifted rows meeting at
  // the stacked seam.
  let patternPitch: [number, number] | null = null;
  if (background) shapes.push({ d: `M0 0H${n(width)}V${n(height)}H0Z`, fill: background, name: 'Background' });
  const ink = palette[0];
  const paper = palette[1];

  // Dedicated semantic composers for layouts that a scatter of primitives
  // cannot express: a zodiac chart, a shop front, a deco portrait, a produce
  // poster and a tropical repeat.
  if (style === 'celestial' && keyword(prompt, ['zodiac', 'twelve signs', 'star wheel', 'astrology wheel', 'zodiac wheel'])) {
    return composeZodiacWheel(prompt, width, height, palette, rng, detail, background, seed);
  }
  if (style === 'isometric' && keyword(prompt, ['bookshop', 'bookstore', 'book store', 'shop', 'storefront', 'store', 'cafe', 'florist', 'boutique'])) {
    return composeIsometricStorefront(prompt, width, height, palette, rng, detail, background, seed);
  }
  if (style === 'poster' && keyword(prompt, ['art deco', 'deco'])) {
    return composeArtDecoPoster(prompt, width, height, palette, detail, background, seed);
  }
  if (style === 'poster' && keyword(prompt, ['farmers market', "farmer's market", 'market poster', 'produce market'])) {
    return composeFarmersMarketPoster(prompt, width, height, palette, rng, detail, background, seed);
  }
  if (style === 'pattern' && keyword(prompt, ['tropical', 'monstera', 'palm', 'hibiscus', 'jungle', 'banana leaf'])) {
    return composeTropicalPattern(prompt, width, height, palette, rng, detail, background, seed);
  }

  if (style === 'emblem') {
    const radius = size * 0.34;
    const celestial = keyword(prompt, ['celestial', 'astrology', 'zodiac', 'orbit', 'constellation', 'galaxy', 'cosmic', 'stars', 'star', 'eclipse']);
    const frameKind = celestial ? 'ring' : (['ring', 'stamp', 'shield', 'arch'] as const)[layoutPick(seed, 1, 4, variant)];
    if (frameKind === 'ring') {
      shapes.push({ d: circle(cx, cy, radius), fill: palette[2], opacity: 0.08, name: 'Halo' });
      shapes.push({ d: ring(cx, cy, radius, radius * 0.965), fill: palette[2], fillRule: 'evenodd', name: 'Outer ring' });
      shapes.push({ d: ring(cx, cy, radius * 0.9, radius * 0.875), fill: palette[4], fillRule: 'evenodd', name: 'Inner ring' });
      // Clock-like tick rings turned every third badge into a watch face.
      // Orbit ticks belong on celestial marks; a plain emblem keeps clean rings.
      const ticks = celestial ? 36 + Math.round(detail * 14) : 0;
      for (let index = 0; index < ticks; index++) {
        const angle = (index / ticks) * TAU;
        const inner = radius * (index % 3 === 0 ? 0.76 : 0.8);
        const outer = radius * (index % 3 === 0 ? 0.84 : 0.82);
        shapes.push({
          d: `M${n(cx + Math.cos(angle) * inner)} ${n(cy + Math.sin(angle) * inner)}L${n(cx + Math.cos(angle) * outer)} ${n(cy + Math.sin(angle) * outer)}`,
          stroke: index % 3 === 0 ? palette[1] : palette[4],
          strokeWidth: Math.max(1, size * 0.0022),
          opacity: index % 3 === 0 ? 0.8 : 0.45,
          name: 'Tick mark',
        });
      }
    } else if (frameKind === 'stamp') {
      const side = radius * 1.86;
      shapes.push({ d: rounded(cx - side / 2, cy - side / 2, side, side, side * 0.1), fill: palette[2], opacity: 0.1, name: 'Stamp halo' });
      shapes.push({ d: rounded(cx - side / 2, cy - side / 2, side, side, side * 0.1), stroke: palette[2], strokeWidth: Math.max(4, size * 0.006), name: 'Stamp border' });
      shapes.push({ d: rounded(cx - side * 0.41, cy - side * 0.41, side * 0.82, side * 0.82, side * 0.06), stroke: palette[4], strokeWidth: Math.max(1.4, size * 0.002), opacity: 0.65, name: 'Stamp inner' });
    } else if (frameKind === 'shield') {
      const w = radius * 1.72;
      const top = cy - radius * 1.02;
      const bottom = cy + radius * 1.16;
      const d = `M${n(cx - w / 2)} ${n(top)}H${n(cx + w / 2)}V${n(top + radius * 0.7)}C${n(cx + w / 2)} ${n(top + radius * 1.25)} ${n(cx + w * 0.2)} ${n(bottom - radius * 0.08)} ${n(cx)} ${n(bottom)}C${n(cx - w * 0.2)} ${n(bottom - radius * 0.08)} ${n(cx - w / 2)} ${n(top + radius * 1.25)} ${n(cx - w / 2)} ${n(top + radius * 0.7)}Z`;
      shapes.push({ d, fill: palette[2], opacity: 0.12, name: 'Shield halo' });
      shapes.push({ d, stroke: palette[2], strokeWidth: Math.max(4, size * 0.006), name: 'Shield border' });
    } else {
      const w = radius * 1.78;
      const d = `M${n(cx - w / 2)} ${n(cy + radius * 0.92)}V${n(cy - radius * 0.25)}A${n(w / 2)} ${n(radius * 0.95)} 0 0 1 ${n(cx + w / 2)} ${n(cy - radius * 0.25)}V${n(cy + radius * 0.92)}Z`;
      shapes.push({ d, fill: palette[2], opacity: 0.1, name: 'Arch halo' });
      shapes.push({ d, stroke: palette[2], strokeWidth: Math.max(4, size * 0.006), name: 'Arch border' });
      shapes.push({ d: `M${n(cx - w * 0.39)} ${n(cy + radius * 0.75)}H${n(cx + w * 0.39)}`, stroke: palette[4], strokeWidth: Math.max(2, size * 0.0024), opacity: 0.6, name: 'Arch rule' });
    }
    const glyph = motifsFor(prompt)[0] ?? 'abstract';
    if (celestial) {
      // Orbit paths sit behind the glyph so a "celestial badge" really shows
      // the rings and stars the prompt asks for rather than a star in a circle.
      for (let orbit = 0; orbit < 3; orbit++) {
        shapes.push({
          d: ellipse(cx, cy, radius * (0.68 + orbit * 0.13), radius * (0.28 + orbit * 0.1), -0.36 + orbit * 0.18),
          stroke: palette[4],
          strokeWidth: Math.max(1, size * 0.0018),
          opacity: 0.55,
          name: 'Orbit',
        });
      }
      for (let index = 0; index < 18; index++) {
        const angle = rng() * TAU;
        const distance = radius * (0.7 + rng() * 0.46);
        shapes.push({
          d: star(cx + Math.cos(angle) * distance, cy + Math.sin(angle) * distance, size * (0.006 + rng() * 0.009), size * 0.0025, 4),
          fill: index % 3 === 0 ? palette[4] : palette[1],
          opacity: 0.55 + rng() * 0.35,
          name: 'Star',
        });
      }
    }
    // A mark that fills the frame and one that leaves a wide margin are both
    // finished badges, so each candidate is allowed to pick one.
    const heroScale = glyph === 'abstract' ? 0.34 : [0.44, 0.4, 0.47][layoutPick(seed, 2, 3, variant)];
    const hero = harmonise(silhouette(glyph === 'star' && !celestial ? 'star' : glyph, cx, cy + size * 0.005, size * heroScale, rng), palette);
    shapes.push(...hero);
    const covered = glyph === 'cutlery' ? ['fork', 'knife'] : glyph === 'flask' ? ['bottle'] : [];
    // One supporting motif instead of two changes how much of the frame the mark
    // has to itself, which is the difference between a busy badge and a calm one.
    const supporting = motifsFor(prompt)
      .filter((entry) => entry !== glyph && entry !== 'abstract' && !covered.includes(entry))
      .slice(0, [1, 2, 2][layoutPick(seed, 23, 3, variant)]);
    supporting.forEach((entry, index) => {
      const spread = supporting.length === 1 ? 0 : 1;
      const px = cx + (index === 0 ? -1 : 1) * radius * 0.46 * spread;
      const py = cy + radius * [0.47, 0.36, 0.56][layoutPick(seed, 3, 3, variant)];
      shapes.push(...harmonise(silhouette(entry, px, py, size * [0.15, 0.13, 0.17][layoutPick(seed, 17, 3, variant)], rng), palette));
    });
    if (glyph === 'coffee' && keyword(prompt, ['bean', 'beans', 'roast', 'roasted', 'espresso', 'barista'])) {
      // A roastery badge should show its beans, not just a cup and a dial.
      const beans = [
        { x: -0.17, y: 0.19, tilt: -0.32 },
        { x: 0, y: 0.27, tilt: 0.04 },
        { x: 0.17, y: 0.19, tilt: 0.32 },
      ];
      for (const bean of beans) {
        const bx = cx + size * bean.x;
        const by = cy + size * bean.y;
        const beanRadius = size * 0.038;
        const tilt = bean.tilt;
        shapes.push({ d: ellipse(bx, by, beanRadius * 0.72, beanRadius * 1.08, tilt), fill: palette[1], name: 'Coffee bean' });
        const tx = Math.cos(tilt + Math.PI / 2) * beanRadius * 0.86;
        const ty = Math.sin(tilt + Math.PI / 2) * beanRadius * 0.86;
        shapes.push({
          d: `M${n(bx - tx)} ${n(by - ty)}Q${n(bx + Math.cos(tilt) * beanRadius * 0.38)} ${n(by + Math.sin(tilt) * beanRadius * 0.38)} ${n(bx + tx)} ${n(by + ty)}`,
          stroke: palette[4],
          strokeWidth: Math.max(1.2, size * 0.0024),
          name: 'Bean crease',
        });
      }
    }
    shapes.push({ d: circle(cx, cy - radius * 0.56, radius * 0.028), fill: palette[1], opacity: 0.9, name: 'Centre mark' });
  }

  if (style === 'botanical') {
    return composeBotanicalStudy(prompt, width, height, palette, rng, detail, background, seed);
  }

  if (style === 'isometric') {
    const city = keyword(prompt, ['city', 'skyline', 'building', 'town', 'street', 'district', 'architecture']);
    const columns = city ? 5 : 4 + Math.round(detail * 2);
    const rows = city ? 4 : 3 + Math.round(detail);
    const cell = (size * 0.88) / Math.max(columns + rows * 0.4, 6);
    const startX = cx - ((columns - 1) * cell) / 2;
    const startY = cy - ((rows + columns) * cell * 0.16);
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const x = startX + (column - row) * cell * 0.58;
        const baseY = startY + (column + row) * cell * 0.33;
        const blockWidth = cell * (0.72 + rng() * 0.22);
        const depth = blockWidth * 0.5;
        if (city) {
          const height = cell * (0.9 + rng() * 2.1) * (1 - row * 0.08);
          shapes.push(...isoBuilding(x, baseY, blockWidth, height, depth, palette[3], mixHex(palette[2], ink, 0.08), mixHex(palette[2], ink, 0.3)));
          const windows = 2 + Math.round(rng() * 3);
          for (let window = 0; window < windows; window++) {
            const wy = baseY - height + depth * 0.4 + window * (height * 0.16);
            if (wy > baseY - depth * 0.2) break;
            shapes.push({
              d: poly([
                { x: x + blockWidth * 0.06, y: wy },
                { x: x + blockWidth * 0.22, y: wy + depth * 0.11 },
                { x: x + blockWidth * 0.22, y: wy + depth * 0.19 },
                { x: x + blockWidth * 0.06, y: wy + depth * 0.08 },
              ]),
              fill: palette[1],
              opacity: 0.62,
              name: 'Window',
            });
          }
          if (height > cell * 2.1) {
            shapes.push({ d: `M${n(x)} ${n(baseY - height - depth * 0.5)}L${n(x)} ${n(baseY - height - depth * 0.5 - cell * 0.3)}`, stroke: palette[4], strokeWidth: Math.max(1, size * 0.0014), opacity: 0.8, name: 'Antenna' });
          }
        } else {
          const offset = Math.round(rng() * 2);
          shapes.push({ d: ellipse(x, baseY + cell * 0.28, cell * 0.42, cell * 0.16), fill: ink, opacity: 0.16, name: 'Ground shadow' });
          shapes.push(...cube(x, baseY - offset * cell * 0.08, cell * (0.78 + rng() * 0.2), palette[3], mixHex(palette[2], ink, 0.18), mixHex(palette[2], paper, 0.18)).map((shape) => ({ ...shape, name: `Block ${row + 1}-${column + 1}` })));
        }
      }
    }
    for (let line = 0; line < 22; line++) {
      const y = height * (line / 22);
      shapes.push({ d: `M0 ${n(y)}L${n(width)} ${n(y + size * 0.12)}`, stroke: palette[1], strokeWidth: Math.max(0.7, size * 0.0007), opacity: 0.12 });
    }
  }

  if (style === 'celestial') {
    const orbit = size * 0.39;
    const zodiac = keyword(prompt, ['zodiac', 'constellation wheel', 'star wheel', 'twelve signs']);
    if (zodiac) {
      shapes.push({ d: ring(cx, cy, size * 0.44, size * 0.418), fill: palette[4], fillRule: 'evenodd', name: 'Zodiac ring' });
      shapes.push({ d: ring(cx, cy, size * 0.405, size * 0.4), fill: palette[3], fillRule: 'evenodd', opacity: 0.7, name: 'Zodiac inner ring' });
      for (let sign = 0; sign < 12; sign++) {
        const angle = (sign / 12) * TAU - Math.PI / 2;
        const inner = size * 0.35;
        const outer = size * 0.395;
        shapes.push({
          d: `M${n(cx + Math.cos(angle) * inner)} ${n(cy + Math.sin(angle) * inner)}L${n(cx + Math.cos(angle) * outer)} ${n(cy + Math.sin(angle) * outer)}`,
          stroke: palette[4],
          strokeWidth: Math.max(2, size * 0.004),
          name: 'Zodiac spoke',
        });
        for (let dot = 0; dot < 3; dot++) {
          const dotAngle = angle + (dot - 1) * 0.05;
          shapes.push({ d: circle(cx + Math.cos(dotAngle) * size * 0.3, cy + Math.sin(dotAngle) * size * 0.3, size * (0.006 + dot * 0.002)), fill: dot === 1 ? palette[4] : palette[1], name: 'Constellation star' });
        }
      }
      shapes.push({ d: circle(cx, cy, size * 0.15), fill: palette[2], opacity: 0.2, name: 'Zodiac core' });
      shapes.push({ d: circle(cx, cy, size * 0.075), fill: palette[4], name: 'Zodiac sun' });
    }
    for (let ringIndex = 0; ringIndex < 3 + Math.round(detail); ringIndex++) {
      const rx = orbit * (0.5 + ringIndex * 0.18);
      const ry = rx * (0.34 + rng() * 0.12);
      shapes.push({ d: ellipse(cx, cy, rx, ry, -0.32), stroke: palette[3], strokeWidth: Math.max(1, size * 0.0014), opacity: 0.36, name: 'Orbit' });
    }
    const sun = palette[4];
    shapes.push({ d: circle(cx, cy, size * 0.16), fill: sun, name: 'Star core' });
    shapes.push({ d: circle(cx, cy, size * 0.24), fill: sun, opacity: 0.12, name: 'Corona' });
    const planets = 5 + Math.round(detail * 3);
    for (let index = 0; index < planets; index++) {
      const angle = rng() * TAU;
      const distance = size * (0.2 + rng() * 0.28);
      const px = cx + Math.cos(angle) * distance;
      const py = cy + Math.sin(angle) * distance * 0.55;
      const radius = size * (0.012 + rng() * 0.035);
      shapes.push({ d: circle(px, py, radius), fill: palette[2 + (index % 3)], name: 'Planet' });
      shapes.push({ d: circle(px - radius * 0.3, py - radius * 0.3, radius * 0.32), fill: paper, opacity: 0.32 });
    }
    for (let index = 0; index < 50 + Math.round(detail * 26); index++) {
      shapes.push({
        d: star(rng() * width, rng() * height, size * (0.002 + rng() * 0.007), size * 0.0013, 4),
        fill: rng() > 0.45 ? paper : palette[3],
        opacity: 0.35 + rng() * 0.5,
      });
    }
  }

  if (style === 'ribbon') {
    const medal = size * 0.2;
    const medalY = height * 0.42;
    // Tails sit behind the medal and read as one clean award mark.
    shapes.push({
      d: poly([
        { x: cx - medal * 0.55, y: medalY + medal * 0.68 },
        { x: cx - medal * 0.2, y: medalY + medal * 0.72 },
        { x: cx - medal * 0.32, y: height * 0.94 },
        { x: cx - medal * 0.94, y: height * 0.82 },
      ]),
      fill: palette[2],
      name: 'Ribbon tail left',
    });
    shapes.push({
      d: poly([
        { x: cx + medal * 0.55, y: medalY + medal * 0.68 },
        { x: cx + medal * 0.2, y: medalY + medal * 0.72 },
        { x: cx + medal * 0.32, y: height * 0.94 },
        { x: cx + medal * 0.94, y: height * 0.82 },
      ]),
      fill: mixHex(palette[2], palette[0], 0.18),
      name: 'Ribbon tail right',
    });
    shapes.push({ d: circle(cx, medalY, medal), fill: palette[4], name: 'Medal rim' });
    shapes.push({ d: circle(cx, medalY, medal * 0.86), fill: palette[1], name: 'Medal face' });
    shapes.push({ d: circle(cx, medalY, medal * 0.74), fill: 'none', stroke: palette[2], strokeWidth: Math.max(1.5, size * 0.003), opacity: 0.55, name: 'Medal ring' });
    shapes.push({ d: star(cx, medalY, medal * 0.46, medal * 0.2), fill: palette[2], name: 'Medal star' });
    for (let leafIndex = 0; leafIndex < 2; leafIndex++) {
      const dir = leafIndex ? 1 : -1;
      for (let index = 0; index < 5; index++) {
        const angle = (-Math.PI / 2) + dir * (0.42 + index * 0.2);
        const px = cx + Math.cos(angle) * medal * 0.6;
        const py = medalY + Math.sin(angle) * medal * 0.6;
        shapes.push({
          d: leaf(px, py, medal * 0.2, medal * 0.06, angle + dir * 0.5),
          fill: palette[2],
          opacity: 0.72,
          name: 'Laurel leaf',
        });
      }
    }
  }

  if (style === 'terrain') {
    // Where the light sits and how high the ground is decide the whole mood of a
    // landscape, so they are the picks a candidate is allowed to change.
    const horizon = height * [0.56, 0.5, 0.62][layoutPick(seed, 4, 3, variant)];
    const sky = mixHex(palette[1], palette[3], 0.1);
    shapes.push({ d: `M0 0H${n(width)}V${n(horizon)}H0Z`, fill: sky, name: 'Sky' });
    const sunX = width * [0.72, 0.28, 0.5][layoutPick(seed, 5, 3, variant)];
    const sunY = height * [0.22, 0.3, 0.16][layoutPick(seed, 6, 3, variant)];
    const sunR = size * 0.105;
    shapes.push({ d: circle(sunX, sunY, sunR * 2.1), fill: palette[2], opacity: 0.12, name: 'Sun halo' });
    shapes.push({ d: circle(sunX, sunY, sunR), fill: palette[4], name: 'Sun' });
    const ridgeColours = [
      mixHex(palette[3], palette[1], 0.38),
      mixHex(palette[3], palette[0], 0.08),
      mixHex(palette[2], palette[0], 0.18),
      mixHex(palette[2], palette[0], 0.36),
    ];
    const ridges = 4;
    // The same ridge line read from a different point of the range: the profile
    // is shifted along its own length rather than redrawn, so the silhouettes
    // stay as believable as the one the branch was already drawing.
    const ridgePhase = layoutPick(seed, 7, 9, variant) * 0.7;
    for (let ridge = 0; ridge < ridges; ridge++) {
      const base = horizon + (ridge / ridges) * height * 0.13;
      const amplitude = height * (0.1 - ridge * 0.012);
      const points: Point[] = [];
      const steps = 12;
      for (let step = 0; step <= steps; step++) {
        const x = (step / steps) * width;
        const taper = 0.68 + 0.32 * Math.sin((step / steps) * Math.PI);
        const profile =
          Math.sin(step * 0.62 + ridge * 1.9 + ridgePhase) * 0.55 +
          Math.sin(step * 1.37 + ridge * 0.8 + ridgePhase * 1.6) * 0.28 +
          Math.cos(step * 0.21 + ridgePhase * 0.4) * 0.17;
        points.push({ x, y: base - amplitude * taper * (0.45 + profile * 0.55) });
      }
      let path = `M${n(points[0].x)} ${n(points[0].y)}`;
      for (let index = 1; index < points.length; index++) {
        const previous = points[index - 1];
        const point = points[index];
        const dx = (point.x - previous.x) / 3;
        path += `C${n(previous.x + dx)} ${n(previous.y)} ${n(point.x - dx)} ${n(point.y)} ${n(point.x)} ${n(point.y)}`;
      }
      path += `L${n(width)} ${n(height)}L0 ${n(height)}Z`;
      shapes.push({ d: path, fill: ridgeColours[ridge], name: `Ridge ${ridge + 1}` });
      // One soft highlight follows each crest; stacked contour noise used to
      // read as torn paper, so the ridge itself carries the form.
      const crest = points
        .map((point, index) => `${index === 0 ? 'M' : 'L'}${n(point.x)} ${n(point.y + height * 0.012)}`)
        .join(' ');
      shapes.push({
        d: crest,
        stroke: mixHex(ridgeColours[ridge], palette[1], 0.5),
        strokeWidth: Math.max(0.8, size * 0.0012),
        opacity: 0.4,
        name: 'Ridge light',
      });
    }
    for (let bird = 0; bird < 5; bird++) {
      const bx = width * (0.18 + rng() * 0.42);
      const by = height * (0.15 + rng() * 0.16);
      const span = size * (0.012 + rng() * 0.012);
      shapes.push({
        d: `M${n(bx - span)} ${n(by)}Q${n(bx - span * 0.4)} ${n(by - span * 0.7)} ${n(bx)} ${n(by)}Q${n(bx + span * 0.4)} ${n(by - span * 0.7)} ${n(bx + span)} ${n(by)}`,
        stroke: palette[0],
        strokeWidth: Math.max(1, size * 0.0015),
        opacity: 0.5,
        name: 'Bird',
      });
    }
  }

  if (style === 'poster') {
    const margin = size * 0.075;
    const deco = keyword(prompt, ['art deco', 'deco']);
    const ribbonPrompt = keyword(prompt, ['ribbon', 'silk', 'flowing', 'streamer', 'banner']);
    const geometric = keyword(prompt, ['geometric', 'bauhaus', 'swiss', 'grid', 'modular']);
    const psychedelic = keyword(prompt, ['psychedelic', 'swirling', 'swirl', 'trippy']);
    if (psychedelic) {
      for (let band = 5; band >= 1; band--) {
        const points: string[] = [];
        const base = size * (0.075 + band * 0.055);
        for (let step = 0; step <= 72; step++) {
          const angle = (step / 72) * TAU;
          const radius = base + Math.sin(angle * 5 + band * 0.7) * size * 0.022;
          points.push(`${step === 0 ? 'M' : 'L'}${n(cx + Math.cos(angle) * radius)} ${n(cy + Math.sin(angle) * radius * 0.82)}`);
        }
        shapes.push({ d: points.join(' '), stroke: palette[2 + ((band - 1) % 3)], strokeWidth: Math.max(6, size * 0.018), opacity: 0.9, name: `Swirl ${band}` });
      }
      shapes.push({ d: circle(cx, cy, size * 0.13), fill: palette[4], name: 'Sun core' });
      shapes.push({ d: circle(cx, cy, size * 0.2), fill: palette[4], opacity: 0.16, name: 'Sun halo' });
      for (let ray = 0; ray < 16; ray++) {
        const angle = (ray / 16) * TAU;
        shapes.push({ d: `M${n(cx + Math.cos(angle) * size * 0.24)} ${n(cy + Math.sin(angle) * size * 0.2)}L${n(cx + Math.cos(angle) * size * 0.3)} ${n(cy + Math.sin(angle) * size * 0.25)}`, stroke: palette[3], strokeWidth: Math.max(2, size * 0.005), opacity: 0.7, name: 'Sun ray' });
      }
    } else if (deco) {
      // A deco fan anchors the composition and reads instantly as a poster.
      for (let ray = 0; ray < 17; ray++) {
        const angle = Math.PI + (ray / 16) * Math.PI;
        shapes.push({
          d: `M${n(cx)} ${n(height * 0.9)}L${n(cx + Math.cos(angle) * size * 0.62)} ${n(height * 0.9 + Math.sin(angle) * size * 0.62)}`,
          stroke: palette[4],
          strokeWidth: Math.max(1, size * 0.002),
          opacity: 0.3,
          name: 'Deco ray',
        });
      }
      shapes.push({ d: `M${n(cx - size * 0.26)} ${n(height * 0.63)}A${n(size * 0.26)} ${n(size * 0.26)} 0 0 1 ${n(cx + size * 0.26)} ${n(height * 0.63)}`, stroke: palette[2], strokeWidth: Math.max(3, size * 0.005), opacity: 0.9, name: 'Deco arch' });
    }
    if (deco) {
      shapes.push({ d: circle(cx, height * 0.34, size * 0.14), fill: palette[3], name: 'Deco sun' });
      shapes.push({ d: star(cx, height * 0.34, size * 0.075, size * 0.03, 8), fill: palette[1], name: 'Deco star' });
    } else if (ribbonPrompt) {
      const bands = 7 + Math.round(detail * 3);
      for (let band = bands - 1; band >= 0; band--) {
        const y = height * (0.16 + (band / bands) * 0.62);
        shapes.push({
          d: ribbon(cx + Math.sin(band * 1.7) * size * 0.1, y, width * (0.66 + rng() * 0.26), size * (0.065 + rng() * 0.045), band * 0.8 + rng()),
          fill: palette[2 + (band % 3)],
          opacity: 0.55 + (band / bands) * 0.4,
          name: 'Ribbon',
        });
      }
      shapes.push({ d: circle(cx, height * 0.47, size * 0.17), fill: palette[1], opacity: 0.14, name: 'Halo' });
      shapes.push({ d: circle(cx, height * 0.47, size * 0.1), fill: palette[4], opacity: 0.32, name: 'Medallion' });
    } else if (geometric) {
      const primary = palette[2];
      const secondary = palette[3];
      const accent = palette[4];
      shapes.push({ d: circle(width * 0.31, height * 0.33, size * 0.19), fill: primary, name: 'Circle' });
      shapes.push({ d: `M${n(width * 0.62)} ${n(height * 0.28)}A${n(size * 0.21)} ${n(size * 0.21)} 0 0 1 ${n(width * 0.62)} ${n(height * 0.7)}Z`, fill: secondary, name: 'Half circle' });
      shapes.push({ d: `M${n(margin * 1.6)} ${n(height * 0.64)}H${n(margin * 1.6 + size * 0.055)}V${n(height * 0.88)}H${n(margin * 1.6)}Z`, fill: accent, name: 'Bar' });
      shapes.push({ d: `M${n(width * 0.34)} ${n(height * 0.71)}H${n(width * 0.55)}V${n(height * 0.88)}H${n(width * 0.34)}Z`, fill: palette[0], name: 'Bar' });
      shapes.push({ d: poly([{ x: width * 0.72, y: height * 0.78 }, { x: width * 0.8, y: height * 0.56 }, { x: width * 0.88, y: height * 0.78 }]), fill: accent, name: 'Triangle' });
      shapes.push({ d: circle(width * 0.31, height * 0.33, size * 0.11), fill: palette[1], opacity: 0.9, name: 'Circle cut' });
      shapes.push({ d: circle(width * 0.31, height * 0.33, size * 0.055), fill: palette[0], name: 'Circle dot' });
      for (let line = 0; line < 3; line++) {
        shapes.push({
          d: `M${n(margin * 1.6)} ${n(height * (0.13 + line * 0.028))}H${n(width - margin * 1.6)}`,
          stroke: palette[0],
          strokeWidth: Math.max(1, size * 0.0016),
          opacity: 0.7,
          name: 'Rule',
        });
      }
    } else if (!psychedelic) {
      // Editorial poster: artwork sits on a deliberate arch and ground band,
      // with the prompt's subject as the hero. Random floating primitives read
      // as unfinished, so every element has an anchored role.
      const glyph = motifsFor(prompt)[0] ?? 'mountain';
      const archTop = height * 0.2;
      const archRadius = size * [0.34, 0.3, 0.38][layoutPick(seed, 8, 3, variant)];
      // The sun sits off the centre line in two of the three layouts, which is
      // what separates a composed poster from a symmetric sticker.
      const sunShift = [-1, 0, 1][layoutPick(seed, 9, 3, variant)] * size * 0.15;
      const sunRadius = archRadius * [0.5, 0.42, 0.58][layoutPick(seed, 10, 3, variant)];
      const heroY = height * [0.49, 0.45, 0.53][layoutPick(seed, 11, 3, variant)];
      shapes.push({
        d: `M${n(cx - archRadius)} ${n(height * 0.7)}A${n(archRadius)} ${n(archRadius)} 0 0 1 ${n(cx + archRadius)} ${n(height * 0.7)}Z`,
        fill: palette[3],
        opacity: 0.16,
        name: 'Arch',
      });
      shapes.push({
        d: circle(cx + sunShift, archTop + archRadius * 0.55, sunRadius),
        fill: palette[4],
        opacity: 0.9,
        name: 'Sun',
      });
      shapes.push({
        d: `M${n(margin)} ${n(height * 0.72)}H${n(width - margin)}V${n(height * 0.86)}H${n(margin)}Z`,
        fill: palette[2],
        name: 'Ground band',
      });
      shapes.push({
        d: `M${n(margin)} ${n(height * 0.72)}H${n(width - margin)}`,
        stroke: palette[0],
        strokeWidth: Math.max(1.2, size * 0.0024),
        opacity: 0.5,
        name: 'Horizon',
      });
      shapes.push(
        ...harmonise(
          silhouette(glyph === 'abstract' ? 'mountain' : glyph, cx, heroY, size * [0.42, 0.38, 0.46][layoutPick(seed, 12, 3, variant)], rng),
          palette,
        ).map((shape) => ({ ...shape, name: `${shape.name ?? 'Subject'} · hero` })),
      );
      // A slim baseline mark and three small stars finish the poster without
      // pretending to be typography.
      shapes.push({
        d: `M${n(margin * 2)} ${n(height * 0.9)}H${n(width - margin * 2)}`,
        stroke: palette[1],
        strokeWidth: Math.max(2, size * 0.004),
        opacity: 0.72,
        name: 'Baseline',
      });
      for (let index = 0; index < 3; index++) {
        shapes.push({
          d: star(width * 0.5 + (index - 1) * size * 0.055, height * 0.815, size * 0.011, size * 0.0045, 4),
          fill: palette[1],
          name: 'Poster star',
        });
      }
    }
    for (let line = 0; line < 10; line++) {
      const y = margin + (line / 9) * (height - margin * 2);
      shapes.push({ d: `M${n(margin)} ${n(y)}H${n(width - margin)}`, stroke: palette[1], strokeWidth: Math.max(0.6, size * 0.0008), opacity: 0.14 });
    }
    shapes.push({ d: `M${n(margin)} ${n(margin)}H${n(width - margin)}V${n(height - margin)}H${n(margin)}Z`, stroke: palette[0], strokeWidth: Math.max(2, size * 0.003), opacity: 0.72, name: 'Frame' });
  }

  if (style === 'pattern') {
    // Scale and grid pitch are the two things a seller swaps between repeats of
    // the same design, so they are the choices a candidate gets to make. Every
    // pitch below still divides the tile evenly, which is what keeps the repeat
    // seamless — and the row count is always even, because the half-drop below
    // alternates by row, so an odd number of rows would put two shifted rows (or
    // two straight rows) next to each other across the stacked seam.
    const [columns, rows] = (
      [
        [5, 6],
        [4, 6],
        [6, 8],
        [5, 8],
      ] as const
    )[layoutPick(seed, 13, 4, variant)];
    patternPitch = [columns, rows];
    const cellW = width / columns;
    const cellH = height / rows;
    const kindOffset = layoutPick(seed, 14, 5, variant);
    const fillOffset = layoutPick(seed, 15, 3, variant);
    const parity = layoutPick(seed, 16, 2, variant);
    const geometric = keyword(prompt, ['geometric', 'bauhaus', 'grid', 'modular', 'minimal']);
    const tileMotif = motifsFor(prompt)[0] ?? motifFor(prompt);
    // Motifs parked in the middle of their cells repeat as an obvious lattice of
    // clusters with flat bands along the seam. Anchoring a cell on its lattice
    // line puts the outer ring half outside the tile — which wrapTileEdges
    // completes from the opposite side — and dropping every other row by half a
    // cell breaks the columns so neighbouring motifs interlock instead.
    const cellSpot = (row: number, column: number) => ({
      x: (column + ((row + parity) % 2 ? 0.5 : 0)) * cellW,
      y: row * cellH,
    });
    // A "fox pattern" must be a pattern of foxes. The tile table has no
    // anatomy, so a named animal fell through to the flower or leaf tiling.
    const animalTile = creatureKind(prompt) !== null && personNamed(prompt) === false;
    if (geometric && !animalTile && (tileMotif === 'abstract' || tileMotif === 'flower' || tileMotif === 'leaf')) {
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const { x, y } = cellSpot(row, column);
          const r = Math.min(cellW, cellH) * 0.42;
          const kind = (row * 2 + column * 3 + kindOffset) % 5;
          const fill = palette[2 + ((row + column + fillOffset) % 3)];
          if (kind === 0) {
            shapes.push({ d: circle(x, y, r), fill, name: 'Circle' });
          } else if (kind === 1) {
            shapes.push({ d: poly([{ x, y: y - r }, { x: x + r, y: y + r }, { x: x - r, y: y + r }]), fill, name: 'Triangle' });
          } else if (kind === 2) {
            shapes.push({ d: rounded(x - r, y - r, r * 2, r * 2, r * 0.16), fill, name: 'Square' });
          } else if (kind === 3) {
            shapes.push({ d: poly([{ x, y: y - r }, { x: x + r, y }, { x, y: y + r }, { x: x - r, y }]), fill, name: 'Diamond' });
          } else {
            // The arc is drawn from its flat edge, so lift that edge by half the
            // radius: every other primitive here straddles its lattice point, and
            // a bowl sitting entirely above the top line falls outside the tile.
            shapes.push({ d: `M${n(x - r)} ${n(y + r / 2)}A${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y + r / 2)}Z`, fill, name: 'Half circle' });
          }
          if ((row + column + kindOffset) % 4 === 0) {
            shapes.push({ d: circle(x, y, r * 0.16), fill: palette[1], name: 'Dot' });
          }
        }
      }
    } else if (animalTile || (tileMotif !== 'abstract' && tileMotif !== 'flower' && tileMotif !== 'leaf')) {
      const tile = Math.min(cellW, cellH) * 0.88;
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const { x, y } = cellSpot(row, column);
          const rig = animalTile ? composeCreature(prompt, x, y, tile * 1.1, rng, palette[1]) : null;
          shapes.push(
            ...(rig
              ? rig.map((shape) => ({ ...shape, name: `Hero ${row * columns + column + 1} — ${shape.name}` }))
              : harmonise(drawTile(tileMotif, x, y - tile * 0.04, tile, palette[2 + ((row + column + fillOffset) % 3)], rng), palette)),
          );
        }
      }
    } else if (tileMotif === 'leaf') {
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const { x, y } = cellSpot(row, column);
          const tile = Math.min(cellW, cellH);
          const flip = (row + column + parity) % 2 === 0 ? 1 : -1;
          shapes.push({ d: `M${n(x)} ${n(y + tile * 0.34)}L${n(x + flip * tile * 0.03)} ${n(y - tile * 0.3)}`, stroke: palette[2], strokeWidth: Math.max(2, tile * 0.025), opacity: 0.85, name: 'Leaf stem' });
          for (let index = 0; index < 3; index++) {
            const ly = y + tile * 0.18 - index * tile * 0.18;
            shapes.push({
              d: leaf(x + flip * tile * 0.025, ly, tile * 0.28, tile * 0.105, flip > 0 ? -0.75 - index * 0.12 : Math.PI + 0.75 + index * 0.12),
              fill: index % 2 ? palette[2] : palette[4],
              opacity: 0.9,
              name: 'Monstera leaf',
            });
            shapes.push({
              d: leaf(x + flip * tile * 0.025, ly + tile * 0.05, tile * 0.24, tile * 0.09, flip > 0 ? Math.PI + 0.7 : -0.7),
              fill: index % 2 ? palette[4] : palette[2],
              opacity: 0.72,
              name: 'Leaf',
            });
          }
          shapes.push({ d: circle(x, y + tile * 0.36, tile * 0.035), fill: palette[3], name: 'Berry' });
        }
      }
    } else {
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const { x, y } = cellSpot(row, column);
          const angle = ((row + column + parity) % 2 === 0 ? 0.35 : -0.35) + rng() * 0.18;
          const tile = Math.min(cellW, cellH);
          for (let petal = 0; petal < 6; petal++) {
            shapes.push({
              d: leaf(x, y, tile * 0.4, tile * 0.14, angle + (petal / 6) * TAU),
              fill: palette[2 + ((row + column + petal + fillOffset) % 3)],
              opacity: 0.85,
              name: 'Petal',
            });
          }
          shapes.push({ d: circle(x, y, tile * 0.065), fill: palette[4], name: 'Flower centre' });
        }
      }
    }
    // Half a step inside so no rule sits on the border line: the spacing stays
    // even across the stacked seam (the gap from the last rule to the next
    // tile's first is the same 1/8), and a stroke centred on the seam is what a
    // geometry-only wrap test cannot see a partner for.
    for (let line = 0; line < 8; line++) {
      shapes.push({ d: `M0 ${n(((line + 0.5) / 8) * height)}H${n(width)}`, stroke: palette[1], strokeWidth: Math.max(0.6, size * 0.0007), opacity: 0.12 });
    }
  }

  if (style === 'ribbon' || style === 'poster') {
    const margin = size * 0.055;
    shapes.push({ d: `M${n(margin)} ${n(margin)}H${n(width - margin)}V${n(height - margin)}H${n(margin)}Z`, stroke: palette[0], strokeWidth: Math.max(0.9, size * 0.0012), opacity: 0.28, name: 'Keyline' });
  }

  return {
    width,
    height,
    background,
    shapes: ensureContrast(shapes, palette, background),
    title: prompt.slice(0, 90),
    metadata: {
      engine: 'Scalmo vector composer',
      style,
      palette: palette.join(' '),
      seed: String(seed),
      colors: String(palette.length),
      shapes: String(shapes.length),
      ...(patternPitch ? { tilePitch: patternPitch.join('x') } : {}),
    },
  };
}

/** Gallery-style eucalyptus line art: clean stems and leaf outlines, no fill. */
function composeLineArtBranches(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  seed: number,
  background: string | undefined,
): VectorDoc {
  const shapes: VectorShape[] = [];
  if (background) shapes.push({ d: `M0 0H${n(width)}V${n(height)}H0Z`, fill: background, name: 'Background' });
  const size = Math.min(width, height);
  const ink = palette[0];
  const stroke = Math.max(2, size * 0.0045);
  const branches = [
    { x: 0.3, sway: 0.07, top: 0.2, leaves: 7 },
    { x: 0.52, sway: -0.05, top: 0.13, leaves: 8 },
    { x: 0.72, sway: 0.06, top: 0.26, leaves: 6 },
  ];
  for (const [branchIndex, branch] of branches.entries()) {
    const x = width * branch.x;
    const top = height * branch.top;
    const sway = size * branch.sway;
    shapes.push({
      d: `M${n(x)} ${n(height * 0.93)}C${n(x - sway)} ${n(height * 0.62)} ${n(x + sway)} ${n(height * 0.4)} ${n(x + sway * 0.3)} ${n(top)}`,
      stroke: ink,
      strokeWidth: stroke,
      opacity: 0.9,
      name: `Stem ${branchIndex + 1}`,
    });
    for (let index = 0; index < branch.leaves; index++) {
      const t = 0.14 + (index / branch.leaves) * 0.72;
      const ly = height * 0.93 - (height * 0.93 - top) * t;
      const lx = x + Math.sin(t * 4 + branchIndex) * size * 0.03;
      const dir = index % 2 === 0 ? -1 : 1;
      const angle = dir > 0 ? -0.35 : Math.PI + 0.35;
      const length = size * (0.1 + ((index + branchIndex) % 3) * 0.014);
      shapes.push({
        d: leaf(lx, ly, length, size * 0.036, angle),
        stroke: ink,
        strokeWidth: stroke * 0.8,
        opacity: 0.88,
        name: 'Eucalyptus leaf',
      });
      shapes.push({
        d: `M${n(lx)} ${n(ly)}L${n(lx + Math.cos(angle) * length)} ${n(ly + Math.sin(angle) * length)}`,
        stroke: ink,
        strokeWidth: stroke * 0.45,
        opacity: 0.5,
        name: 'Leaf vein',
      });
    }
  }
  shapes.push({
    d: `M${n(width * 0.16)} ${n(height * 0.94)}H${n(width * 0.84)}`,
    stroke: ink,
    strokeWidth: stroke * 0.7,
    opacity: 0.3,
    name: 'Ground line',
  });
  return {
    width,
    height,
    background,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo vector composer', style: 'line art', seed: String(seed), palette: palette.join(' ') },
  };
}

/* ------------------------------------------------------------ story scenes */

type StorySetting =
  | 'space'
  | 'underwater'
  | 'forest'
  | 'desert'
  | 'mountain'
  | 'coast'
  | 'cabin'
  | 'city'
  | 'interior'
  | 'garden'
  | 'abstract';

interface SceneColours {
  ink: string;
  paper: string;
  primary: string;
  secondary: string;
  accent: string;
  deep: string;
  mid: string;
  soft: string;
  sky: string;
  sky2: string;
  ground: string;
  ground2: string;
  night: boolean;
}

const SCENERY_MOTIFS = new Set<Motif>([
  'mountain',
  'wave',
  'city',
  'tree',
  'leaf',
  'cloud',
  'rain',
  'snow',
  'sun',
  'star',
  'moon',
  'abstract',
]);

function storySetting(prompt: string): StorySetting {
  if (keyword(prompt, ['space', 'galaxy', 'cosmos', 'cosmic', 'astronaut', 'rocket', 'planet', 'saturn', 'nebula', 'starship', 'lunar'])) return 'space';
  // A sea creature named alongside water belongs in the sea, not on a studio
  // stage; without this it only becomes 'underwater' when the customer happens
  // to type "reef" or "underwater".
  if (
    keyword(prompt, ['whale', 'dolphin', 'shark', 'octopus', 'jellyfish', 'seahorse', 'squid', 'crab', 'lobster', 'manta', 'stingray', 'nautilus', 'coral', 'fish', 'turtle', 'otter', 'seal', 'walrus', 'urchin', 'anemone']) &&
    keyword(prompt, ['sea', 'ocean', 'underwater', 'under the sea', 'deep', 'reef', 'aquatic', 'kelp'])
  )
    return 'underwater';
  if (keyword(prompt, ['underwater', 'ocean floor', 'reef', 'coral reef', 'aquarium', 'koi', 'seaweed', 'submarine', 'pond'])) return 'underwater';
  if (keyword(prompt, ['cabin', 'cottage', 'chalet', 'lodge', 'snowy forest', 'snow forest', 'snowy cabin'])) return 'cabin';
  if (keyword(prompt, ['bookshop', 'storefront', 'city', 'street', 'skyline', 'downtown', 'urban', 'shop front', 'market', 'delivery service'])) return 'city';
  if (keyword(prompt, ['cozy', 'reading nook', 'living room', 'interior', 'cafe interior', 'coffee shop interior', 'kitchen', 'bakery interior', 'bookshelf', 'armchair', 'window seat', 'potted', 'houseplant', 'monstera', 'desk', 'workspace'])) return 'interior';
  if (keyword(prompt, ['desert', 'dune', 'sahara', 'cactus', 'terracotta'])) return 'desert';
  if (keyword(prompt, ['coast', 'beach', 'lighthouse', 'harbor', 'harbour', 'seaside', 'shore'])) return 'coast';
  if (keyword(prompt, ['forest', 'woodland', 'woods', 'jungle', 'autumn forest', 'pine forest', 'fox', 'mushroom'])) return 'forest';
  if (keyword(prompt, ['mountain', 'alpine', 'peak', 'himalaya', 'valley', 'hiking'])) return 'mountain';
  if (keyword(prompt, ['garden', 'honey', 'bee', 'wildflower', 'meadow', 'greenhouse', 'floral', 'wedding', 'peony', 'spring'])) return 'garden';
  return 'abstract';
}

function sceneColours(prompt: string, palette: string[], background: string | undefined): SceneColours {
  const ink = palette[0];
  const paper = palette[1];
  const primary = palette[2];
  let secondary = palette[3];
  const accent = palette[4];
  const night = keyword(prompt, ['night', 'midnight', 'dark', 'space', 'galaxy', 'cosmic', 'starry', 'moonlit', 'evening']) || (background ? luminance(background) < 0.3 : false);
  // Snow is a colour instruction as much as a subject one: a warm palette makes
  // a winter scene read as autumn, so the whole ground stack goes cool.
  const winter = keyword(prompt, ['snow', 'snowy', 'winter', 'frost', 'frozen', 'ice', 'icy', 'glacier', 'blizzard', 'iceberg', 'arctic', 'polar', 'ski', 'sledding']);
  const cool = '#a9c4d6';
  let sky = background ?? (night ? mixHex(ink, primary, 0.22) : mixHex(paper, primary, 0.08));
  let deep = mixHex(primary, ink, night ? 0.72 : 0.55);
  let mid = mixHex(primary, paper, night ? 0.22 : 0.42);
  let soft = mixHex(primary, paper, night ? 0.38 : 0.74);
  let ground = night ? mixHex(ink, primary, 0.3) : mixHex(primary, ink, 0.34);
  let ground2 = night ? mixHex(ink, primary, 0.16) : mixHex(primary, paper, 0.26);
  if (winter && !night) {
    sky = mixHex(paper, cool, 0.34);
    deep = mixHex(primary, cool, 0.42);
    mid = mixHex(primary, cool, 0.62);
    soft = mixHex(primary, paper, 0.72);
    ground = mixHex(paper, cool, 0.2);
    ground2 = mixHex(paper, cool, 0.07);
    secondary = mixHex(secondary, cool, 0.42);
  }
  return {
    ink,
    paper,
    primary,
    secondary,
    accent,
    deep,
    mid,
    soft,
    sky,
    sky2: night ? mixHex(ink, secondary, 0.18) : mixHex(paper, secondary, 0.22),
    ground,
    ground2,
    night,
  };
}

// ---------------------------------------------------------------------------
// Parametric named subjects
//
// subjectSpecs.ts names the thing a customer typed; the builders below draw it.
// Everything is expressed in unit fractions around the slot centre so a spec
// row stays readable, and every element is pushed as its own named shape —
// ear, muzzle, flank, tail — because a buyer has to be able to select and
// recolour one part without breaking the rest.
// ---------------------------------------------------------------------------

type SubjCtx = {
  out: VectorShape[];
  label: string;
  cx: number;
  cy: number;
  u: number;
  rng: Rng;
  tone: string;
  accent: string;
};

const X = (c: SubjCtx, f: number) => c.cx + f * c.u;
const Y = (c: SubjCtx, f: number) => c.cy + f * c.u;
const subjPut = (c: SubjCtx, part: string, d: string, fill: string, opacity?: number) =>
  addShape(c.out, d, fill, `${c.label} ${part}`, opacity);
const subjInk = (c: SubjCtx, part: string, d: string, width: number, color?: string, opacity?: number) =>
  addStroke(c.out, d, color ?? shade(c.tone, -0.5), Math.max(1.1, width * c.u), `${c.label} ${part}`, opacity);
const subjTok = (value: string | number | boolean | undefined, fallback: string): string =>
  typeof value === 'string' ? value : fallback;
const subjNum = (value: string | number | boolean | undefined, fallback: number): number =>
  typeof value === 'number' ? value : fallback;
const subjFlag = (value: string | number | boolean | undefined): boolean => value === true;
const shade = (hex: string, amount: number) => mixHex(hex, amount < 0 ? '#0f0f0f' : '#ffffff', Math.abs(amount));
const subjTint = (c: SubjCtx, amount: number) => shade(c.tone, amount);

function subjectTitle(key: string): string {
  return key.replace(/(^|[\s-])\w/g, (m) => m.toUpperCase());
}

/** Four tapered limbs plus paws; `hidden` pairs sit behind the body. */
function subjectLegs(c: SubjCtx, length: number, hips: number[], tone = c.tone) {
  if (length <= 0) return;
  hips.forEach((hip, index) => {
    const far = index % 2 === 0;
    const top = Y(c, 0.06);
    const foot = Y(c, 0.06 + length);
    // Short legs belong to heavy animals, so they read as columns with toes,
    // not as the thin limbs of a gazelle.
    const chunky = length <= 0.17;
    const half = (chunky ? 0.068 : 0.05) * (far ? 0.85 : 1);
    const bend = (hip > 0 ? -1 : 1) * 0.02;
    const mid = top + (foot - top) * 0.5;
    const ankle = (chunky ? 0.036 : 0.024) * (far ? 0.85 : 1);
    subjPut(
      c,
      `${hip > 0 ? 'hind' : 'front'} leg ${far ? 'far' : 'near'}`,
      curvePath([
        { x: X(c, hip - half), y: top - c.u * 0.03 },
        { x: X(c, hip + half), y: top - c.u * 0.03 },
        { x: X(c, hip + half * 0.7 + bend), y: mid },
        { x: X(c, hip + ankle), y: foot },
        { x: X(c, hip - ankle), y: foot },
        { x: X(c, hip - half * 0.55 + bend), y: mid },
      ]),
      far ? shade(tone, -0.16) : tone
    );
    subjPut(
      c,
      `${hip > 0 ? 'hind' : 'front'} paw`,
      rounded(X(c, hip) - c.u * (chunky ? 0.07 : 0.055) + bend * c.u * 0.4, foot - c.u * 0.008, c.u * (chunky ? 0.14 : 0.11), c.u * (chunky ? 0.05 : 0.042), c.u * 0.02),
      shade(tone, far ? -0.22 : -0.1)
    );
    if (chunky) {
      for (let toe = 0; toe < 3; toe++)
        subjPut(c, `${hip > 0 ? 'hind' : 'front'} toe ${toe + 1}`, circle(X(c, hip) + bend * c.u * 0.4 - c.u * 0.042 + toe * c.u * 0.042, foot + c.u * 0.034, c.u * 0.013), shade(tone, far ? -0.3 : 0.16), far ? 0.9 : 1);
    }
  });
}

/** Top light and a cool contact shadow inside one mass, so silhouettes read round. */
function subjectVolume(c: SubjCtx, x: number, y: number, rx: number, ry: number) {
  subjPut(c, 'back light', ellipse(X(c, x - rx * 0.05), Y(c, y - ry * 0.56), c.u * rx * 0.66, c.u * ry * 0.24, -0.05), shade(c.tone, 0.2), 0.7);
  subjPut(c, 'under shade', ellipse(X(c, x), Y(c, y + ry * 0.6), c.u * rx * 0.72, c.u * ry * 0.22), mixHex(c.tone, '#26313f', 0.36), 0.55);
}

function subjectEye(c: SubjCtx, x: number, y: number, r = 0.028) {
  subjPut(c, 'eye white', ellipse(X(c, x), Y(c, y), c.u * (r + 0.014), c.u * (r + 0.018)), '#f7f4ea');
  subjPut(c, 'eye', circle(X(c, x), Y(c, y), c.u * r), shade(c.tone, -0.62));
  subjPut(c, 'eye glint', circle(X(c, x) - c.u * r * 0.34, Y(c, y) - c.u * r * 0.36, c.u * r * 0.3), '#fdfbf3');
}

/** Spots, stripes and bands drawn inside the mass the caller hands back. */
function subjectPattern(c: SubjCtx, kind: string, box: { x: number; y: number; rx: number; ry: number }, count: number) {
  if (kind === 'none') return;
  const color = kind === 'spot' || kind === 'dot' || kind === 'patch' ? shade(c.tone, -0.28) : c.accent;
  if (kind === 'spike') {
    const quills = Math.max(9, count * 3);
    for (let index = 0; index < quills; index++) {
      const t = -0.8 + (index / (quills - 1)) * 1.6;
      const x = box.x + box.rx * t * 1.15;
      const back = box.y - box.ry * (1.05 - t * t * 0.85);
      subjPut(
        c,
        'quill',
        poly([
          { x: X(c, x - 0.03), y: Y(c, back + 0.08) },
          { x: X(c, x + t * 0.035), y: Y(c, back - 0.13) },
          { x: X(c, x + 0.03), y: Y(c, back + 0.08) },
        ]),
        index % 2 ? shade(c.tone, -0.24) : mixHex(c.tone, c.accent, 0.5),
        0.95
      );
    }
    return;
  }
  if (kind === 'stripe' || kind === 'bar' || kind === 'ring' || kind === 'zigzag') {
    for (let index = 0; index < count; index++) {
      const t = -0.7 + (index / Math.max(1, count - 1)) * 1.4;
      const x = box.x + box.rx * t * 0.86;
      const sway = kind === 'zigzag' ? (index % 2 ? 0.05 : -0.05) : 0;
      subjPut(
        c,
        'stripe',
        poly([
          { x: X(c, x - 0.035), y: Y(c, box.y - box.ry * 0.72 + sway) },
          { x: X(c, x + 0.035), y: Y(c, box.y - box.ry * 0.72 - sway) },
          { x: X(c, x + 0.03), y: Y(c, box.y + box.ry * 0.72) },
          { x: X(c, x - 0.03), y: Y(c, box.y + box.ry * 0.72) },
        ]),
        color,
        0.85
      );
    }
    return;
  }
  if (kind === 'net' || kind === 'grid' || kind === 'diamond') {
    const lean = box.rx * 0.3;
    const step = (box.rx * 0.7) / Math.max(2, count);
    for (let index = 0; index <= count; index++) {
      const off = -box.rx * 0.35 + index * step;
      subjInk(c, 'pattern rule', `M${n(X(c, box.x + off - lean))} ${n(Y(c, box.y - box.ry * 0.5))}L${n(X(c, box.x + off + lean))} ${n(Y(c, box.y + box.ry * 0.5))}M${n(X(c, box.x + off + lean))} ${n(Y(c, box.y - box.ry * 0.5))}L${n(X(c, box.x + off - lean))} ${n(Y(c, box.y + box.ry * 0.5))}`, 0.018, color, 0.8);
    }
    return;
  }
  for (let index = 0; index < count * 2; index++) {
    const angle = c.rng() * TAU;
    const radius = Math.sqrt(c.rng());
    subjPut(
      c,
      kind === 'patch' ? 'patch' : 'spot',
      ellipse(
        X(c, box.x + Math.cos(angle) * box.rx * radius * 0.72),
        Y(c, box.y + Math.sin(angle) * box.ry * radius * 0.72),
        c.u * (0.026 + c.rng() * 0.03),
        c.u * (0.022 + c.rng() * 0.026),
        angle
      ),
      color,
      kind === 'patch' ? 0.9 : 0.7
    );
  }
}

function buildMammalSubject(c: SubjCtx, s: SubjectSpec) {
  const legKind = subjTok(s.legs, 'short');
  const legLen = legKind === 'long' ? 0.36 : legKind === 'stumpy' ? 0.14 : legKind === 'none' ? 0 : 0.24;
  const long = subjTok(s.neck, 'short') === 'long';
  const headX = long ? 0.52 : 0.4;
  const headY = long ? -0.52 : -0.28;
  const pattern = subjTok(s.pattern, 'none');
  subjectLegs(c, legLen, [-0.34, -0.22, 0.18, 0.3], subjTint(c, 0.04));
  subjPut(
    c,
    'body',
    curvePath([
      { x: X(c, -0.46), y: Y(c, -0.08) },
      { x: X(c, -0.32), y: Y(c, -0.28) },
      { x: X(c, 0.04), y: Y(c, long ? -0.28 : -0.32) },
      { x: X(c, 0.32), y: Y(c, -0.2) },
      { x: X(c, 0.4), y: Y(c, 0.02) },
      { x: X(c, 0.16), y: Y(c, 0.14) },
      { x: X(c, -0.26), y: Y(c, 0.14) },
    ]),
    c.tone
  );
  subjectVolume(c, -0.05, -0.08, 0.44, 0.24);
  subjPut(c, 'haunch', ellipse(X(c, -0.26), Y(c, -0.04), c.u * 0.19, c.u * 0.18), subjTint(c, 0.09), 0.92);
  subjPut(c, 'belly', ellipse(X(c, -0.02), Y(c, 0.1), c.u * 0.28, c.u * 0.08), shade(c.tone, 0.2), 0.8);
  if (long) {
    subjPut(
      c,
      'neck',
      poly([
        { x: X(c, 0.24), y: Y(c, -0.28) },
        { x: X(c, headX - 0.06), y: Y(c, headY + 0.04) },
        { x: X(c, headX + 0.06), y: Y(c, headY + 0.14) },
        { x: X(c, 0.4), y: Y(c, -0.08) },
      ]),
      c.tone
    );
  }
  if (subjFlag(s.mane)) {
    subjPut(
      c,
      'mane',
      curvePath([
        { x: X(c, headX + 0.12), y: Y(c, headY - 0.2) },
        { x: X(c, headX - 0.1), y: Y(c, headY - 0.3) },
        { x: X(c, headX - 0.3), y: Y(c, headY - 0.04) },
        { x: X(c, headX - 0.26), y: Y(c, headY + 0.34) },
        { x: X(c, headX + 0.06), y: Y(c, headY + 0.24) },
      ]),
      c.accent,
      0.92
    );
  }
  subjPut(c, 'head', ellipse(X(c, headX), Y(c, headY), c.u * 0.17, c.u * 0.15, long ? -0.4 : -0.1), c.tone);
  const snout = subjTok(s.snout, 'short');
  const snoutLen = snout === 'long' ? 0.3 : snout === 'broad' ? 0.22 : snout === 'flat' ? 0.16 : 0.2;
  const snoutRise = snout === 'flat' ? 0.02 : 0.06;
  subjPut(
    c,
    'muzzle',
    curvePath([
      { x: X(c, headX + 0.02), y: Y(c, headY + 0.06 - snoutRise) },
      { x: X(c, headX + snoutLen), y: Y(c, headY + 0.04) },
      { x: X(c, headX + snoutLen * 0.96), y: Y(c, headY + 0.14) },
      { x: X(c, headX + 0.04), y: Y(c, headY + 0.16) },
    ]),
    shade(c.tone, 0.14)
  );
  subjPut(c, 'nose', ellipse(X(c, headX + snoutLen * 0.9), Y(c, headY + 0.06), c.u * 0.032, c.u * 0.024), shade(c.tone, -0.6));
  if (subjFlag(s.tusks)) {
    [0.02, 0.08].forEach((offset, index) =>
      subjPut(
        c,
        `tusk ${index ? 'far' : 'near'}`,
        poly([
          { x: X(c, headX + snoutLen * 0.7 + offset), y: Y(c, headY + 0.1) },
          { x: X(c, headX + snoutLen * 0.7 + offset * 0.4), y: Y(c, headY + 0.36) },
          { x: X(c, headX + snoutLen * 0.7 + offset - 0.02), y: Y(c, headY + 0.34) },
        ]),
        '#f3ead6'
      )
    );
  }
  if (subjFlag(s.beard)) subjPut(c, 'beard', poly([{ x: X(c, headX + 0.02), y: Y(c, headY + 0.16) }, { x: X(c, headX - 0.02), y: Y(c, headY + 0.36) }, { x: X(c, headX + 0.08), y: Y(c, headY + 0.18) }]), shade(c.tone, 0.24));
  const ears = subjTok(s.ears, 'round');
  if (ears !== 'none') {
    const earH = ears === 'tall' || ears === 'large' ? 0.36 : ears === 'tiny' ? 0.08 : 0.2;
    const earW = ears === 'flop' ? 0.1 : ears === 'large' ? 0.24 : 0.11;
    [-0.06, 0.08].forEach((offset, index) => {
      const ex = X(c, headX + offset);
      const ey = Y(c, headY - 0.12);
      subjPut(
        c,
        `ear ${index ? 'far' : 'near'}`,
        ears === 'flop'
          ? curvePath([
              { x: ex, y: ey },
              { x: ex - c.u * 0.04, y: ey + c.u * earH * 0.9 },
              { x: ex + c.u * earW * 0.7, y: ey + c.u * earH * 0.7 },
              { x: ex + c.u * earW * 0.5, y: ey - c.u * 0.02 },
            ])
          : ears === 'point' || ears === 'tall'
            ? poly([{ x: ex - c.u * earW * 0.5, y: ey + c.u * 0.02 }, { x: ex + c.u * earW * 0.35, y: ey - c.u * earH }, { x: ex + c.u * earW * 0.6, y: ey + c.u * 0.04 }])
            : ellipse(ex, ey - c.u * earH * 0.5, c.u * earW * 0.6, c.u * earH * 0.55),
        index ? shade(c.tone, -0.12) : c.tone
      );
      if (ears !== 'tiny') {
        subjPut(
          c,
          `inner ear ${index ? 'far' : 'near'}`,
          ellipse(ex + c.u * 0.005, ey - c.u * earH * 0.45, c.u * earW * 0.3, c.u * earH * 0.3),
          c.accent,
          0.7
        );
      }
    });
  }
  const horns = subjTok(s.horns, 'none');
  if (horns !== 'none') {
    for (let side = 0; side < (horns === 'single' ? 1 : 2); side++) {
      const base = { x: X(c, headX - 0.02 + side * 0.07), y: Y(c, headY - 0.14) };
      const dir = horns === 'single' ? -0.1 : side ? 0.34 : -0.2;
      subjPut(
        c,
        horns === 'antler' ? 'antler' : 'horn',
        horns === 'antler'
          ? `M${n(base.x)} ${n(base.y)}L${n(base.x + c.u * dir)} ${n(base.y - c.u * 0.3)}M${n(base.x + c.u * dir * 0.6)} ${n(base.y - c.u * 0.18)}L${n(base.x + c.u * dir * 1.5)} ${n(base.y - c.u * 0.34)}M${n(base.x + c.u * dir * 0.3)} ${n(base.y - c.u * 0.08)}L${n(base.x - c.u * 0.12)} ${n(base.y - c.u * 0.26)}`
          : poly([
              base,
              { x: base.x + c.u * dir * 0.6, y: base.y - c.u * (horns === 'spiral' ? 0.16 : 0.22) },
              { x: base.x + c.u * dir * (horns === 'spiral' ? 1.1 : 0.8), y: base.y - c.u * (horns === 'spiral' ? 0.02 : 0.34) },
              { x: base.x + c.u * dir * 0.34, y: base.y - c.u * 0.04 },
            ]),
        horns === 'antler' ? shade(c.tone, -0.5) : '#e6d8b4',
        horns === 'antler' ? undefined : 0.96
      );
      if (horns === 'antler') subjInk(c, 'antler', `M${n(base.x)} ${n(base.y)}L${n(base.x + c.u * dir)} ${n(base.y - c.u * 0.3)}`, 0.05, '#e6d8b4');
    }
  }
  subjectEye(c, headX + 0.06, headY - 0.02);
  const tail = subjTok(s.tail, 'thin');
  if (tail !== 'none') {
    const tx = X(c, -0.46);
    const ty = Y(c, -0.1);
    if (tail === 'bush' || tail === 'feather') {
      subjPut(
        c,
        'tail',
        curvePath([
          { x: tx + c.u * 0.06, y: ty },
          { x: tx - c.u * 0.3, y: ty - c.u * 0.18 },
          { x: tx - c.u * 0.42, y: ty + c.u * 0.16 },
          { x: tx - c.u * 0.14, y: ty + c.u * 0.24 },
        ]),
        shade(c.tone, 0.12)
      );
    } else if (tail === 'ring' || tail === 'flat') {
      subjPut(c, 'tail', poly([{ x: tx + c.u * 0.04, y: ty }, { x: tx - c.u * 0.36, y: ty - c.u * 0.06 }, { x: tx - c.u * 0.4, y: ty + c.u * 0.14 }, { x: tx + c.u * 0.02, y: ty + c.u * 0.12 }]), tail === 'flat' ? shade(c.tone, -0.2) : c.tone);
      if (tail === 'ring') for (let band = 1; band < 4; band++) subjPut(c, 'tail band', ellipse(tx - c.u * 0.1 * band, ty + c.u * 0.04, c.u * 0.028, c.u * 0.1), c.accent, 0.75);
    } else if (tail === 'tuft' || tail === 'curl') {
      subjPut(c, 'tail', tail === 'curl' ? `M${n(tx)} ${n(ty)}C${n(tx - c.u * 0.22)} ${n(ty - c.u * 0.1)} ${n(tx - c.u * 0.2)} ${n(ty + c.u * 0.24)} ${n(tx - c.u * 0.04)} ${n(ty + c.u * 0.12)}` : `M${n(tx)} ${n(ty)}C${n(tx - c.u * 0.16)} ${n(ty - c.u * 0.06)} ${n(tx - c.u * 0.24)} ${n(ty + c.u * 0.08)} ${n(tx - c.u * 0.3)} ${n(ty + c.u * 0.2)}`, c.tone, 0.9);
      if (tail !== 'curl') subjPut(c, 'tail tuft', circle(tx - c.u * 0.32, ty + c.u * 0.22, c.u * 0.06), shade(c.tone, -0.2));
    } else {
            subjInk(c, 'tail', `M${n(tx)} ${n(ty)}C${n(tx - c.u * 0.18)} ${n(ty - c.u * 0.04)} ${n(tx - c.u * 0.24)} ${n(ty + c.u * 0.12)} ${n(tx - c.u * 0.28)} ${n(ty + c.u * 0.22)}`, 0.055, c.tone);
    }
  }
  if (pattern !== 'none') subjectPattern(c, pattern, { x: -0.06, y: -0.1, rx: 0.3, ry: 0.18 }, 5);
  subjInk(c, 'mouth', `M${n(X(c, headX + snoutLen * 0.6))} ${n(Y(c, headY + 0.12))}C${n(X(c, headX + snoutLen * 0.4))} ${n(Y(c, headY + 0.18))} ${n(X(c, headX + 0.1))} ${n(Y(c, headY + 0.18))} ${n(X(c, headX + 0.04))} ${n(Y(c, headY + 0.14))}`, 0.022);
}

function buildBirdSubject(c: SubjCtx, s: SubjectSpec) {
  const stance = subjTok(s.stance, 'stand');
  const long = subjTok(s.neck, 'short') === 'long';
  const wade = stance === 'wade';
  const bodyY = wade ? -0.06 : 0.02;
  if (stance !== 'perch') {
    const legTop = Y(c, bodyY + 0.18);
    const legBottom = Y(c, bodyY + (wade ? 0.62 : 0.34));
    [-0.08, 0.06].forEach((hip, index) => {
      subjInk(c, `leg ${index ? 'far' : 'near'}`, `M${n(X(c, hip))} ${n(legTop)}L${n(X(c, hip + 0.02))} ${n(legBottom)}M${n(X(c, hip + 0.02))} ${n(legBottom)}L${n(X(c, hip + 0.12))} ${n(legBottom)}M${n(X(c, hip + 0.02))} ${n(legBottom)}L${n(X(c, hip - 0.06))} ${n(legBottom)}`, 0.026, shade(c.tone, -0.3));
    });
  } else {
    subjInk(c, 'leg', `M${n(X(c, -0.02))} ${n(Y(c, bodyY + 0.18))}L${n(X(c, 0.02))} ${n(Y(c, bodyY + 0.3))}M${n(X(c, 0.02))} ${n(Y(c, bodyY + 0.3))}L${n(X(c, 0.12))} ${n(Y(c, bodyY + 0.32))}`, 0.024, shade(c.tone, -0.3));
    subjInk(c, 'branch', `M${n(X(c, -0.5))} ${n(Y(c, bodyY + 0.33))}L${n(X(c, 0.5))} ${n(Y(c, bodyY + 0.3))}`, 0.045, '#8a6a44');
  }
  subjPut(
    c,
    'body',
    curvePath([
      { x: X(c, -0.42), y: Y(c, bodyY - 0.04) },
      { x: X(c, -0.16), y: Y(c, bodyY - 0.28) },
      { x: X(c, 0.16), y: Y(c, bodyY - 0.24) },
      { x: X(c, 0.32), y: Y(c, bodyY + 0.02) },
      { x: X(c, 0.1), y: Y(c, bodyY + 0.22) },
      { x: X(c, -0.22), y: Y(c, bodyY + 0.2) },
    ]),
    c.tone
  );
  subjectVolume(c, -0.04, bodyY - 0.02, 0.34, 0.24);
  subjPut(c, 'breast', ellipse(X(c, 0.14), Y(c, bodyY + 0.04), c.u * 0.15, c.u * 0.14), shade(c.tone, 0.18), 0.9);
  const tail = subjTok(s.tailShape, 'short');
  if (tail !== 'short') {
    const tx = X(c, -0.38);
    const ty = Y(c, bodyY - 0.06);
    if (tail === 'fan') {
      const count = 9;
      subjPut(c, 'fan shadow', ellipse(tx - c.u * 0.08, ty - c.u * 0.2, c.u * 0.46, c.u * 0.4), shade(c.tone, -0.3), 0.45);
      for (let index = 0; index < count; index++) {
        const ang = -2.72 + (index / (count - 1)) * 2.32;
        const len = c.u * (0.6 - Math.abs(ang + 1.56) * 0.1);
        const tipX = tx + Math.cos(ang) * len;
        const tipY = ty + Math.sin(ang) * len;
        subjInk(c, 'tail shaft', `M${n(tx)} ${n(ty)}L${n(tipX)} ${n(tipY)}`, 0.016, shade(c.tone, -0.12));
        subjPut(c, 'tail feather', ellipse((tx + tipX) / 2, (ty + tipY) / 2, len * 0.34, c.u * 0.055, ang), index % 2 ? shade(c.accent, 0.12) : c.accent, 0.72);
        subjPut(c, 'ocellus halo', ellipse(tipX, tipY, c.u * 0.078, c.u * 0.094, ang), shade(c.tone, 0.14));
        subjPut(c, 'ocellus', ellipse(tipX, tipY, c.u * 0.048, c.u * 0.058, ang), c.accent);
        subjPut(c, 'ocellus centre', circle(tipX, tipY, c.u * 0.022), shade(c.tone, -0.52));
      }
    } else if (tail === 'fork') {
      [0.12, -0.1].forEach((off, index) => subjPut(c, `tail ${index ? 'upper' : 'lower'}`, poly([{ x: tx, y: ty }, { x: tx - c.u * 0.46, y: ty - c.u * (0.16 + off) }, { x: tx - c.u * 0.4, y: ty - c.u * off }]), shade(c.tone, -0.08)));
    } else {
      subjPut(c, 'tail', poly([{ x: tx, y: ty - c.u * 0.06 }, { x: tx - c.u * 0.46, y: ty - c.u * 0.02 }, { x: tx - c.u * 0.44, y: ty + c.u * 0.08 }, { x: tx, y: ty + c.u * 0.1 }]), shade(c.tone, -0.06));
    }
  } else subjPut(c, 'tail', poly([{ x: X(c, -0.38), y: Y(c, bodyY - 0.08) }, { x: X(c, -0.52), y: Y(c, bodyY + 0.02) }, { x: X(c, -0.34), y: Y(c, bodyY + 0.1) }]), shade(c.tone, -0.1));
  const wings = subjTok(s.wings, 'fold');
  if (wings !== 'none') {
    if (wings === 'spread') {
      [1, -1].forEach((dir) =>
        subjPut(
          c,
          dir > 0 ? 'wing upper' : 'wing lower',
          curvePath([
            { x: X(c, -0.02), y: Y(c, bodyY - 0.04) },
            { x: X(c, -0.24), y: Y(c, bodyY - 0.3 * dir) },
            { x: X(c, -0.52), y: Y(c, bodyY - 0.5 * dir) },
            { x: X(c, -0.46), y: Y(c, bodyY - 0.16 * dir) },
            { x: X(c, -0.14), y: Y(c, bodyY + 0.04) },
          ]),
          shade(c.tone, dir > 0 ? 0.06 : -0.1)
        )
      );
      subjInk(c, 'wing feather', `M${n(X(c, -0.2))} ${n(Y(c, bodyY - 0.1))}L${n(X(c, -0.5))} ${n(Y(c, bodyY - 0.44))}M${n(X(c, -0.24))} ${n(Y(c, bodyY))}L${n(X(c, -0.54))} ${n(Y(c, bodyY - 0.2))}`, 0.02, shade(c.tone, -0.4));
    } else {
      subjPut(
        c,
        'wing',
        curvePath([
          { x: X(c, -0.24), y: Y(c, bodyY - 0.1) },
          { x: X(c, 0.08), y: Y(c, bodyY - 0.16) },
          { x: X(c, 0.06), y: Y(c, bodyY + 0.12) },
          { x: X(c, -0.22), y: Y(c, bodyY + 0.12) },
        ]),
        c.accent,
        0.9
      );
      subjInk(c, 'wing feather', `M${n(X(c, -0.18))} ${n(Y(c, bodyY - 0.02))}C${n(X(c, -0.04))} ${n(Y(c, bodyY - 0.06))} ${n(X(c, 0.04))} ${n(Y(c, bodyY + 0.02))} ${n(X(c, 0.02))} ${n(Y(c, bodyY + 0.1))}`, 0.02, shade(c.tone, -0.4));
    }
  }
  const headX = long ? 0.42 : 0.34;
  const headY = long ? bodyY - 0.62 : bodyY - 0.26;
  if (long) subjPut(c, 'neck', poly([{ x: X(c, 0.22), y: Y(c, bodyY - 0.16) }, { x: X(c, headX - 0.05), y: Y(c, headY + 0.12) }, { x: X(c, headX + 0.05), y: Y(c, headY + 0.16) }, { x: X(c, 0.3), y: Y(c, bodyY - 0.02) }]), c.tone);
  subjPut(c, 'head', circle(X(c, headX), Y(c, headY), c.u * 0.13), c.tone);
  const beak = subjTok(s.beak, 'short');
  const bl = beak === 'long' ? 0.4 : beak === 'needle' ? 0.36 : beak === 'hook' ? 0.2 : beak === 'flat' ? 0.2 : 0.14;
  const bw = beak === 'flat' ? 0.07 : beak === 'needle' ? 0.022 : 0.05;
  subjPut(
    c,
    'beak',
    beak === 'hook'
      ? curvePath([
          { x: X(c, headX + 0.08), y: Y(c, headY - 0.06) },
          { x: X(c, headX + bl), y: Y(c, headY - 0.02) },
          { x: X(c, headX + bl * 0.8), y: Y(c, headY + 0.12) },
          { x: X(c, headX + bl * 0.3), y: Y(c, headY + 0.04) },
        ])
      : poly([
          { x: X(c, headX + 0.06), y: Y(c, headY - bw) },
          { x: X(c, headX + bl), y: Y(c, headY + (beak === 'flat' ? 0.02 : 0.01)) },
          { x: X(c, headX + 0.06), y: Y(c, headY + bw) },
        ]),
    c.accent
  );
  const crest = subjTok(s.crest, 'none');
  if (crest === 'comb') {
    for (let index = 0; index < 3; index++) subjPut(c, 'comb', poly([{ x: X(c, headX - 0.08 + index * 0.06), y: Y(c, headY - 0.1) }, { x: X(c, headX - 0.05 + index * 0.06), y: Y(c, headY - 0.2 - (index === 1 ? 0.03 : 0)) }, { x: X(c, headX - 0.02 + index * 0.06), y: Y(c, headY - 0.1) }]), '#d8452f');
  } else if (crest === 'plume') {
    for (let index = 0; index < 4; index++) subjPut(c, 'crest plume', poly([{ x: X(c, headX - 0.04), y: Y(c, headY - 0.1) }, { x: X(c, headX - 0.14 - index * 0.03), y: Y(c, headY - 0.3 - index * 0.04) }]), c.accent);
  } else if (crest === 'fan') {
    for (let index = 0; index < 6; index++) {
      const angle = -2.4 + index * 0.3;
      subjPut(c, 'crest fan', poly([{ x: X(c, headX - 0.02), y: Y(c, headY - 0.08) }, { x: X(c, headX - 0.02) + Math.cos(angle) * c.u * 0.22, y: Y(c, headY - 0.08) + Math.sin(angle) * c.u * 0.22 }]), c.accent);
    }
  } else if (crest === 'wattle') subjPut(c, 'wattle', ellipse(X(c, headX + 0.1), Y(c, headY + 0.16), c.u * 0.05, c.u * 0.08), '#d8452f', 0.9);
  if (subjFlag(s.wattle)) subjPut(c, 'wattle', ellipse(X(c, headX + 0.12), Y(c, headY + 0.18), c.u * 0.045, c.u * 0.075), '#d8452f', 0.9);
  const ears = subjTok(s.ears, 'none');
  if (ears === 'tall') {
    [-0.08, 0.08].forEach((off) => subjPut(c, 'ear tuft', poly([{ x: X(c, headX + off), y: Y(c, headY - 0.08) }, { x: X(c, headX + off * 1.6), y: Y(c, headY - 0.26) }, { x: X(c, headX + off + 0.04), y: Y(c, headY - 0.06) }]), shade(c.tone, -0.16)));
  }
  subjectEye(c, headX + 0.04, headY - 0.03, 0.026);
  if (subjFlag(s.mane)) subjPut(c, 'ruff', curvePath([{ x: X(c, headX - 0.2), y: Y(c, headY) }, { x: X(c, headX - 0.06), y: Y(c, headY + 0.3) }, { x: X(c, headX + 0.16), y: Y(c, headY + 0.16) }]), c.accent, 0.8);
  subjectPattern(c, subjTok(s.pattern, 'none'), { x: -0.04, y: bodyY - 0.04, rx: 0.2, ry: 0.14 }, 4);
}

function buildSeaSubject(c: SubjCtx, s: SubjectSpec) {
  const form = subjTok(s.form, 'fish');
  if (form === 'ray') {
    subjPut(c, 'wing', curvePath([{ x: X(c, 0), y: Y(c, -0.36) }, { x: X(c, 0.5), y: Y(c, -0.06) }, { x: X(c, 0.16), y: Y(c, 0.26) }, { x: X(c, -0.16), y: Y(c, 0.26) }, { x: X(c, -0.5), y: Y(c, -0.06) }]), c.tone);
    subjPut(c, 'body', ellipse(X(c, 0), Y(c, -0.04), c.u * 0.16, c.u * 0.22), shade(c.tone, 0.16));
        subjInk(c, 'tail', `M${n(X(c, 0))} ${n(Y(c, 0.2))}L${n(X(c, 0.02))} ${n(Y(c, 0.74))}`, 0.03);
    [0.28, -0.28].forEach((off) => subjPut(c, 'cephalic fin', poly([{ x: X(c, off * 0.3), y: Y(c, -0.3) }, { x: X(c, off), y: Y(c, -0.46) }, { x: X(c, off * 0.6), y: Y(c, -0.2) }]), shade(c.tone, -0.1)));
    [0.08, -0.08].forEach((off) => subjPut(c, 'eye', circle(X(c, off), Y(c, -0.18), c.u * 0.026), shade(c.tone, -0.6)));
    subjectPattern(c, subjTok(s.pattern, 'spot'), { x: 0, y: -0.04, rx: 0.28, ry: 0.14 }, 4);
    return;
  }
  if (form === 'turtle') {
    [0.3, -0.3].forEach((off, index) =>
      subjPut(c, index ? 'flipper lower' : 'flipper upper', curvePath([{ x: X(c, off * 0.4), y: Y(c, -0.1) }, { x: X(c, off), y: Y(c, -0.34 + index * 0.5) }, { x: X(c, off * 0.62), y: Y(c, -0.02 + index * 0.44) }]), shade(c.tone, -0.1))
    );
    subjPut(c, 'head', ellipse(X(c, 0.4), Y(c, -0.02), c.u * 0.12, c.u * 0.1), c.tone);
    subjectEye(c, 0.44, -0.05, 0.022);
    subjPut(c, 'shell', ellipse(X(c, -0.02), Y(c, -0.02), c.u * 0.4, c.u * 0.3), c.accent);
    subjPut(c, 'shell rim', ellipse(X(c, -0.02), Y(c, -0.02), c.u * 0.4, c.u * 0.3), 'none');
    c.out.pop();
    subjInk(c, 'shell edge', ellipse(X(c, -0.02), Y(c, -0.02), c.u * 0.4, c.u * 0.3), 0.03);
    for (let index = 0; index < 6; index++) {
      const angle = (index / 6) * TAU;
      subjInk(c, 'shell scute', `M${n(X(c, -0.02))} ${n(Y(c, -0.02))}L${n(X(c, -0.02 + Math.cos(angle) * 0.36))} ${n(Y(c, -0.02 + Math.sin(angle) * 0.27))}`, 0.022, shade(c.tone, -0.3));
    }
    subjPut(c, 'shell centre', circle(X(c, -0.02), Y(c, -0.02), c.u * 0.1), shade(c.accent, -0.14));
    subjPut(c, 'tail', poly([{ x: X(c, -0.38), y: Y(c, 0.06) }, { x: X(c, -0.52), y: Y(c, 0.12) }, { x: X(c, -0.36), y: Y(c, 0.16) }]), c.tone);
    return;
  }
  if (form === 'seal') {
    subjPut(c, 'flipper', curvePath([{ x: X(c, 0.02), y: Y(c, 0.1) }, { x: X(c, 0.22), y: Y(c, 0.36) }, { x: X(c, -0.06), y: Y(c, 0.28) }]), shade(c.tone, -0.12));
    subjPut(c, 'body', curvePath([{ x: X(c, -0.5), y: Y(c, 0.12) }, { x: X(c, -0.3), y: Y(c, -0.18) }, { x: X(c, 0.06), y: Y(c, -0.22) }, { x: X(c, 0.34), y: Y(c, -0.06) }, { x: X(c, 0.2), y: Y(c, 0.24) }, { x: X(c, -0.24), y: Y(c, 0.26) }]), c.tone);
    subjPut(c, 'head', circle(X(c, 0.34), Y(c, -0.16), c.u * 0.15), c.tone);
    subjPut(c, 'muzzle', ellipse(X(c, 0.46), Y(c, -0.1), c.u * 0.09, c.u * 0.06), shade(c.tone, 0.16));
    subjPut(c, 'nose', circle(X(c, 0.52), Y(c, -0.12), c.u * 0.026), shade(c.tone, -0.6));
    subjectEye(c, 0.38, -0.22, 0.028);
    subjInk(c, 'whiskers', `M${n(X(c, 0.46))} ${n(Y(c, -0.08))}L${n(X(c, 0.62))} ${n(Y(c, -0.02))}M${n(X(c, 0.46))} ${n(Y(c, -0.06))}L${n(X(c, 0.62))} ${n(Y(c, 0.02))}M${n(X(c, 0.46))} ${n(Y(c, -0.1))}L${n(X(c, 0.62))} ${n(Y(c, -0.12))}`, 0.014, shade(c.tone, -0.4));
    [1, -1].forEach((dir) => subjPut(c, dir > 0 ? 'rear flipper' : 'tail fin', poly([{ x: X(c, -0.46), y: Y(c, 0.12) }, { x: X(c, -0.62), y: Y(c, 0.12 + dir * 0.14) }, { x: X(c, -0.42), y: Y(c, 0.2) }]), shade(c.tone, -0.08)));
    if (subjFlag(s.tusks)) [0.46, 0.52].forEach((off) => subjPut(c, 'tusk', poly([{ x: X(c, off), y: Y(c, -0.04) }, { x: X(c, off + 0.02), y: Y(c, 0.2) }, { x: X(c, off - 0.02), y: Y(c, -0.04) }]), '#f3ead6'));
    return;
  }
  if (form === 'horse') {
    const spine: [number, number, number][] = [
      [-0.02, -0.44, 0.085],
      [0.1, -0.26, 0.12],
      [0.14, -0.05, 0.15],
      [0.04, 0.14, 0.12],
      [-0.14, 0.24, 0.085],
      [-0.26, 0.15, 0.055],
      [-0.22, 0.03, 0.04],
      [-0.11, 0.05, 0.028],
    ];
    const plate = (side: number, scale = 1) =>
      spine.map(([px, py, half], index) => {
        const prev = spine[Math.max(0, index - 1)];
        const next = spine[Math.min(spine.length - 1, index + 1)];
        const dx = next[0] - prev[0];
        const dy = next[1] - prev[1];
        const len = Math.hypot(dx, dy) || 1;
        return { x: X(c, px - (dy / len) * half * side * scale), y: Y(c, py + (dx / len) * half * side * scale) };
      });
    const front = plate(1);
    const back = plate(-1);
    subjPut(c, 'body', curvePath(front.concat(back.slice().reverse()), true), c.tone);
    subjPut(c, 'belly ridge', curvePath(front.concat(plate(1, 0.45).reverse()), true), shade(c.tone, 0.32), 0.9);
    for (let index = 1; index < spine.length - 1; index++)
      subjInk(c, 'body plate', `M${n(front[index].x)} ${n(front[index].y)}L${n(back[index].x)} ${n(back[index].y)}`, 0.016, shade(c.tone, -0.3));
    subjPut(c, 'head', poly([
      { x: X(c, -0.16), y: Y(c, -0.4) },
      { x: X(c, -0.06), y: Y(c, -0.56) },
      { x: X(c, 0.1), y: Y(c, -0.5) },
      { x: X(c, 0.08), y: Y(c, -0.33) },
    ]), c.tone);
    subjPut(c, 'coronet', poly([
      { x: X(c, -0.07), y: Y(c, -0.55) },
      { x: X(c, 0.01), y: Y(c, -0.7) },
      { x: X(c, 0.1), y: Y(c, -0.5) },
    ]), shade(c.tone, -0.14));
    subjPut(c, 'snout', poly([
      { x: X(c, -0.15), y: Y(c, -0.47) },
      { x: X(c, -0.46), y: Y(c, -0.4) },
      { x: X(c, -0.46), y: Y(c, -0.35) },
      { x: X(c, -0.14), y: Y(c, -0.39) },
    ]), shade(c.tone, 0.18));
    subjInk(c, 'mouth line', `M${n(X(c, -0.46))} ${n(Y(c, -0.37))}L${n(X(c, -0.3))} ${n(Y(c, -0.33))}`, 0.014, shade(c.tone, -0.34));
    subjectEye(c, -0.05, -0.46, 0.03);
    subjPut(c, 'dorsal fin', curvePath([
      { x: X(c, 0.2), y: Y(c, -0.16) },
      { x: X(c, 0.44), y: Y(c, -0.05) },
      { x: X(c, 0.19), y: Y(c, 0.07) },
    ]), c.accent, 0.9);
    for (let index = 0; index < 3; index++)
      subjInk(c, 'fin ray', `M${n(X(c, 0.21))} ${n(Y(c, -0.12 + index * 0.07))}L${n(X(c, 0.39))} ${n(Y(c, -0.1 + index * 0.07))}`, 0.013, shade(c.accent, -0.26));
    subjPut(c, 'pectoral fin', curvePath([
      { x: X(c, 0.05), y: Y(c, -0.27) },
      { x: X(c, -0.14), y: Y(c, -0.19) },
      { x: X(c, 0.05), y: Y(c, -0.12) },
    ]), shade(c.accent, 0.16), 0.85);
    subjInk(c, 'tail grip', `M${n(X(c, -0.27))} ${n(Y(c, 0.13))}C${n(X(c, -0.34))} ${n(Y(c, 0.02))} ${n(X(c, -0.24))} ${n(Y(c, -0.04))} ${n(X(c, -0.16))} ${n(Y(c, 0.02))}`, 0.02, shade(c.tone, -0.24));
    return;
  }
  if (form === 'eel') {
    const points: { x: number; y: number }[] = [];
    for (let index = 0; index <= 12; index++) {
      const t = index / 12;
      points.push({ x: X(c, -0.62 + t * 1.24), y: Y(c, Math.sin(t * 5) * 0.22 - t * 0.06) });
    }
    subjPut(c, 'body', curvePath(points.concat(points.slice().reverse().map((p, i) => ({ x: p.x, y: p.y + c.u * (0.16 - i * 0.012) })))), c.tone);
    subjPut(c, 'head', ellipse(points[12].x, points[12].y, c.u * 0.1, c.u * 0.08), c.tone);
    subjectEye(c, 0.58, Math.sin(5) * 0.22 - 0.08, 0.022);
    subjPut(c, 'dorsal fin', poly(points.slice(2, 10).map((p) => ({ x: p.x, y: p.y - c.u * 0.1 }))), c.accent, 0.85);
    subjInk(c, 'mouth', `M${n(X(c, 0.62))} ${n(Y(c, Math.sin(5) * 0.22 - 0.04))}L${n(X(c, 0.72))} ${n(Y(c, Math.sin(5) * 0.22 - 0.02))}`, 0.02);
    subjectPattern(c, subjTok(s.pattern, 'spot'), { x: 0, y: 0, rx: 0.5, ry: 0.16 }, 4);
    return;
  }
  if (form === 'whale') {
    subjPut(c, 'body', curvePath([{ x: X(c, -0.56), y: Y(c, 0.04) }, { x: X(c, -0.3), y: Y(c, -0.26) }, { x: X(c, 0.14), y: Y(c, -0.24) }, { x: X(c, 0.48), y: Y(c, -0.02) }, { x: X(c, 0.2), y: Y(c, 0.24) }, { x: X(c, -0.32), y: Y(c, 0.22) }]), c.tone);
    subjPut(c, 'belly', curvePath([{ x: X(c, -0.34), y: Y(c, 0.16) }, { x: X(c, 0.1), y: Y(c, 0.06) }, { x: X(c, 0.44), y: Y(c, 0) }, { x: X(c, 0.16), y: Y(c, 0.24) }, { x: X(c, -0.3), y: Y(c, 0.24) }]), shade(c.tone, 0.3));
    for (let index = 0; index < 5; index++) subjInk(c, 'throat groove', `M${n(X(c, 0.1 + index * 0.07))} ${n(Y(c, -0.04))}L${n(X(c, 0.02 + index * 0.07))} ${n(Y(c, 0.2))}`, 0.014, shade(c.tone, -0.3));
    subjPut(c, 'fluke', poly([{ x: X(c, -0.54), y: Y(c, 0.02) }, { x: X(c, -0.78), y: Y(c, -0.2) }, { x: X(c, -0.6), y: Y(c, 0.08) }, { x: X(c, -0.78), y: Y(c, 0.26) }]), shade(c.tone, -0.1));
    subjPut(c, 'flipper', curvePath([{ x: X(c, 0.06), y: Y(c, 0.06) }, { x: X(c, -0.1), y: Y(c, 0.4) }, { x: X(c, 0.14), y: Y(c, 0.24) }]), shade(c.tone, -0.12));
    const fins = subjTok(s.fins, 'dorsal');
    if (fins === 'dorsal' || fins === 'sail') subjPut(c, 'dorsal fin', poly([{ x: X(c, -0.04), y: Y(c, -0.24) }, { x: X(c, -0.16), y: Y(c, fins === 'sail' ? -0.56 : -0.42) }, { x: X(c, 0.08), y: Y(c, -0.24) }]), shade(c.tone, -0.14));
    subjectEye(c, 0.3, -0.1, 0.026);
    subjPut(c, 'blowhole', ellipse(X(c, 0.22), Y(c, -0.22), c.u * 0.03, c.u * 0.016), shade(c.tone, -0.4));
    subjInk(c, 'spout', `M${n(X(c, 0.22))} ${n(Y(c, -0.26))}C${n(X(c, 0.14))} ${n(Y(c, -0.5))} ${n(X(c, 0.3))} ${n(Y(c, -0.56))} ${n(X(c, 0.26))} ${n(Y(c, -0.72))}M${n(X(c, 0.22))} ${n(Y(c, -0.26))}C${n(X(c, 0.3))} ${n(Y(c, -0.48))} ${n(X(c, 0.16))} ${n(Y(c, -0.6))} ${n(X(c, 0.2))} ${n(Y(c, -0.7))}`, 0.022, '#cfe4ea');
    subjectPattern(c, subjTok(s.pattern, 'none'), { x: -0.1, y: -0.06, rx: 0.3, ry: 0.14 }, 4);
    if (subjFlag(s.horns !== 'none')) subjPut(c, 'tusk', poly([{ x: X(c, 0.46), y: Y(c, -0.06) }, { x: X(c, 0.8), y: Y(c, -0.42) }, { x: X(c, 0.5), y: Y(c, 0.02) }]), '#f3ead6');
    return;
  }
  const round = subjTok(s.shape, 'fish') === 'round';
  if (round) subjPut(c, 'body', circle(X(c, -0.02), Y(c, -0.02), c.u * 0.34), c.tone);
  else
    subjPut(
      c,
      'body',
      curvePath([
        { x: X(c, -0.42), y: Y(c, 0) },
        { x: X(c, -0.2), y: Y(c, -0.24) },
        { x: X(c, 0.16), y: Y(c, -0.2) },
        { x: X(c, 0.42), y: Y(c, 0) },
        { x: X(c, 0.16), y: Y(c, 0.2) },
        { x: X(c, -0.2), y: Y(c, 0.24) },
      ]),
      c.tone
    );
  subjPut(c, 'belly', ellipse(X(c, 0.02), Y(c, 0.1), c.u * 0.28, c.u * 0.09), shade(c.tone, 0.22), 0.85);
  subjPut(c, 'tail fin', poly([{ x: X(c, -0.4), y: Y(c, 0) }, { x: X(c, -0.66), y: Y(c, -0.24) }, { x: X(c, -0.52), y: Y(c, 0) }, { x: X(c, -0.66), y: Y(c, 0.24) }]), c.accent);
  const fins = subjTok(s.fins, 'dorsal');
  if (fins !== 'none')
    subjPut(
      c,
      fins === 'sail' ? 'sail fin' : 'dorsal fin',
      curvePath([
        { x: X(c, -0.18), y: Y(c, -0.2) },
        { x: X(c, -0.02), y: Y(c, fins === 'sail' ? -0.58 : -0.42) },
        { x: X(c, 0.16), y: Y(c, fins === 'sail' ? -0.5 : -0.36) },
        { x: X(c, 0.1), y: Y(c, -0.18) },
      ]),
      c.accent
    );
  if (fins === 'wing') [1, -1].forEach((dir) => subjPut(c, 'pectoral fin', poly([{ x: X(c, 0.1), y: Y(c, dir * 0.06) }, { x: X(c, -0.16), y: Y(c, dir * 0.44) }, { x: X(c, 0.14), y: Y(c, dir * 0.2) }]), shade(c.tone, -0.1)));
  else subjPut(c, 'pectoral fin', curvePath([{ x: X(c, 0.08), y: Y(c, 0.06) }, { x: X(c, -0.08), y: Y(c, 0.3) }, { x: X(c, 0.12), y: Y(c, 0.18) }]), shade(c.tone, -0.08));
  subjInk(c, 'gill', `M${n(X(c, 0.18))} ${n(Y(c, -0.14))}C${n(X(c, 0.1))} ${n(Y(c, -0.02))} ${n(X(c, 0.1))} ${n(Y(c, 0.06))} ${n(X(c, 0.18))} ${n(Y(c, 0.14))}`, 0.022, shade(c.tone, -0.3));
  subjPut(c, 'mouth', poly([{ x: X(c, 0.4), y: Y(c, -0.02) }, { x: X(c, 0.5), y: Y(c, 0.04) }, { x: X(c, 0.38), y: Y(c, 0.08) }]), shade(c.tone, -0.2));
  subjectEye(c, 0.3, -0.06, 0.032);
  subjectPattern(c, subjTok(s.pattern, 'none'), { x: -0.06, y: 0, rx: 0.28, ry: 0.16 }, 4);
  if (subjTok(s.crown, 'none') === 'tuft') subjPut(c, 'whisker barbel', `M${n(X(c, 0.42))} ${n(Y(c, 0.04))}C${n(X(c, 0.58))} ${n(Y(c, 0.12))} ${n(X(c, 0.5))} ${n(Y(c, 0.26))} ${n(X(c, 0.62))} ${n(Y(c, 0.3))}`, undefined as unknown as string);
}

function buildCrustaceanSubject(c: SubjCtx, s: SubjectSpec) {
  const wide = subjTok(s.shape, 'wide') === 'wide';
  const bodyY = wide ? 0.02 : -0.02;
  const count = subjNum(s.legCount, wide ? 6 : 4);
  for (let index = 0; index < count; index++) {
    const side = index % 2 ? 1 : -1;
    const t = Math.floor(index / 2) / Math.max(1, count / 2 - 1);
    const hipX = X(c, wide ? -0.1 + t * 0.3 : 0.18 - t * 0.44);
    const hipY = Y(c, bodyY + side * (wide ? 0.14 : 0.08));
    subjInk(c, `leg ${side > 0 ? 'right' : 'left'}`, `M${n(hipX)} ${n(hipY)}L${n(hipX - c.u * 0.14)} ${n(hipY + side * c.u * 0.24)}L${n(hipX - c.u * 0.2)} ${n(hipY + side * c.u * 0.36)}`, 0.026, shade(c.tone, -0.35));
  }
  if (wide) {
    subjPut(c, 'carapace', ellipse(X(c, 0), Y(c, bodyY), c.u * 0.44, c.u * 0.26), c.tone);
    subjPut(c, 'shell highlight', ellipse(X(c, -0.06), Y(c, bodyY - 0.08), c.u * 0.22, c.u * 0.1), shade(c.tone, 0.2), 0.8);
    subjInk(c, 'carapace seam', `M${n(X(c, -0.2))} ${n(Y(c, bodyY - 0.04))}C${n(X(c, 0))} ${n(Y(c, bodyY - 0.16))} ${n(X(c, 0.1))} ${n(Y(c, bodyY - 0.14))} ${n(X(c, 0.24))} ${n(Y(c, bodyY - 0.02))}`, 0.02);
    subjPut(c, 'left claw', curvePath([{ x: X(c, -0.36), y: Y(c, bodyY - 0.06) }, { x: X(c, -0.62), y: Y(c, bodyY - 0.22) }, { x: X(c, -0.68), y: Y(c, bodyY + 0.02) }, { x: X(c, -0.42), y: Y(c, bodyY + 0.06) }]), shade(c.tone, -0.08));
    subjPut(c, 'right claw', curvePath([{ x: X(c, 0.36), y: Y(c, bodyY - 0.06) }, { x: X(c, 0.62), y: Y(c, bodyY - 0.22) }, { x: X(c, 0.68), y: Y(c, bodyY + 0.02) }, { x: X(c, 0.42), y: Y(c, bodyY + 0.06) }]), shade(c.tone, -0.08));
    if (subjFlag(s.claws)) [1, -1].forEach((dir) => subjInk(c, 'claw gap', `M${n(X(c, dir * 0.64))} ${n(Y(c, bodyY - 0.16))}L${n(X(c, dir * 0.44))} ${n(Y(c, bodyY - 0.02))}`, 0.03, shade(c.tone, -0.5)));
    [0.1, -0.1].forEach((off) => {
      subjPut(c, 'eye stalk', poly([{ x: X(c, off), y: Y(c, bodyY - 0.16) }, { x: X(c, off), y: Y(c, bodyY - 0.32) }]), shade(c.tone, -0.2));
      subjPut(c, 'eye', circle(X(c, off), Y(c, bodyY - 0.34), c.u * 0.045), '#f7f4ea');
      subjPut(c, 'pupil', circle(X(c, off), Y(c, bodyY - 0.35), c.u * 0.022), shade(c.tone, -0.7));
    });
    subjInk(c, 'antennae', `M${n(X(c, 0.02))} ${n(Y(c, bodyY - 0.2))}C${n(X(c, -0.3))} ${n(Y(c, bodyY - 0.5))} ${n(X(c, 0.1))} ${n(Y(c, bodyY - 0.6))} ${n(X(c, 0.34))} ${n(Y(c, bodyY - 0.44))}`, 0.02);
    subjPut(c, 'mouth plate', poly([{ x: X(c, -0.1), y: Y(c, bodyY + 0.06) }, { x: X(c, 0.1), y: Y(c, bodyY + 0.06) }, { x: X(c, 0.06), y: Y(c, bodyY + 0.16) }, { x: X(c, -0.06), y: Y(c, bodyY + 0.16) }]), shade(c.tone, -0.16));
    return;
  }
  subjPut(
    c,
    'carapace',
    curvePath([
      { x: X(c, 0.34), y: Y(c, bodyY - 0.14) },
      { x: X(c, 0.5), y: Y(c, bodyY - 0.02) },
      { x: X(c, 0.24), y: Y(c, bodyY + 0.16) },
      { x: X(c, -0.1), y: Y(c, bodyY + 0.12) },
      { x: X(c, -0.12), y: Y(c, bodyY - 0.12) },
    ]),
    c.tone
  );
  subjPut(c, 'rostrum', poly([{ x: X(c, 0.36), y: Y(c, bodyY - 0.12) }, { x: X(c, 0.62), y: Y(c, bodyY - 0.24) }, { x: X(c, 0.4), y: Y(c, bodyY - 0.02) }]), shade(c.tone, -0.1));
  for (let index = 0; index < 4; index++) subjPut(c, `tail segment ${index + 1}`, poly([{ x: X(c, -0.1 - index * 0.11), y: Y(c, bodyY - 0.1 + index * 0.05) }, { x: X(c, -0.06 - index * 0.11), y: Y(c, bodyY + 0.1 + index * 0.05) }, { x: X(c, -0.2 - index * 0.11), y: Y(c, bodyY + 0.08 + index * 0.05) }]), index % 2 ? shade(c.tone, 0.1) : c.tone);
  subjPut(c, 'tail fan', poly([{ x: X(c, -0.5), y: Y(c, bodyY + 0.16) }, { x: X(c, -0.72), y: Y(c, bodyY + 0.04) }, { x: X(c, -0.68), y: Y(c, bodyY + 0.26) }]), c.accent);
  subjPut(c, 'head', ellipse(X(c, 0.4), Y(c, bodyY - 0.06), c.u * 0.1, c.u * 0.08), shade(c.tone, 0.06));
  subjectEye(c, 0.44, bodyY - 0.12, 0.026);
  if (subjFlag(s.claws))
    [1, -1].forEach((dir) => {
      subjPut(c, dir > 0 ? 'claw arm' : 'claw arm far', poly([{ x: X(c, 0.3), y: Y(c, bodyY + 0.06) }, { x: X(c, 0.5), y: Y(c, bodyY + 0.2 + dir * 0.06) }, { x: X(c, 0.44), y: Y(c, bodyY + 0.26 + dir * 0.06) }, { x: X(c, 0.24), y: Y(c, bodyY + 0.12) }]), shade(c.tone, -0.06));
      subjPut(c, dir > 0 ? 'pincer' : 'pincer far', poly([{ x: X(c, 0.5), y: Y(c, bodyY + 0.24 + dir * 0.04) }, { x: X(c, 0.72), y: Y(c, bodyY + 0.18 + dir * 0.06) }, { x: X(c, 0.66), y: Y(c, bodyY + 0.32 + dir * 0.04) }]), shade(c.tone, 0.08));
    });
  subjInk(c, 'antennae', `M${n(X(c, 0.46))} ${n(Y(c, bodyY - 0.04))}C${n(X(c, 0.72))} ${n(Y(c, bodyY - 0.24))} ${n(X(c, 0.66))} ${n(Y(c, bodyY + 0.2))} ${n(X(c, 0.9))} ${n(Y(c, bodyY + 0.1))}`, 0.02);
  subjInk(c, 'shell ridge', `M${n(X(c, 0.2))} ${n(Y(c, bodyY - 0.12))}C${n(X(c, 0.06))} ${n(Y(c, bodyY - 0.02))} ${n(X(c, 0.06))} ${n(Y(c, bodyY + 0.06))} ${n(X(c, 0.2))} ${n(Y(c, bodyY + 0.14))}`, 0.02);
  if (subjTok(s.shell, 'none') === 'spiral') subjPut(c, 'shell', curvePath([{ x: X(c, -0.1), y: Y(c, -0.3) }, { x: X(c, 0.24), y: Y(c, -0.36) }, { x: X(c, 0.28), y: Y(c, -0.04) }, { x: X(c, -0.06), y: Y(c, 0.02) }]), c.accent, 0.92);
}

function buildMolluscSubject(c: SubjCtx, s: SubjectSpec) {
  const shell = subjTok(s.shell, 'bivalve');
  const tentacles = subjNum(s.tentacles, 0);
  const shape = subjTok(s.shape, 'none');
  if (shell === 'bivalve') {
    [1, -1].forEach((dir) =>
      subjPut(
        c,
        dir > 0 ? 'shell upper' : 'shell lower',
        curvePath([
          { x: X(c, -0.44), y: Y(c, 0.02) },
          { x: X(c, -0.1), y: Y(c, -0.28 * Math.abs(dir) - 0.06 * (dir < 0 ? -1 : 0)) },
          { x: X(c, 0.36), y: Y(c, dir > 0 ? -0.16 : 0.16) },
          { x: X(c, 0.42), y: Y(c, 0.02) },
        ]),
        dir > 0 ? c.tone : shade(c.tone, -0.14)
      )
    );
    for (let index = 0; index < 7; index++) {
      const t = index / 6;
      subjInk(c, 'shell rib', `M${n(X(c, -0.42 + t * 0.1))} ${n(Y(c, 0.02))}L${n(X(c, -0.3 + t * 0.68))} ${n(Y(c, -0.24 + t * 0.08))}`, 0.018, shade(c.tone, -0.3));
    }
    subjPut(c, 'hinge', ellipse(X(c, -0.44), Y(c, 0.02), c.u * 0.05, c.u * 0.04), shade(c.tone, -0.2));
    subjPut(c, 'mantle', ellipse(X(c, 0.04), Y(c, 0.04), c.u * 0.3, c.u * 0.06), c.accent, 0.85);
    subjPut(c, 'pearl', circle(X(c, 0.1), Y(c, -0.02), c.u * 0.09), '#f7f3e8');
    subjPut(c, 'pearl shine', circle(X(c, 0.07), Y(c, -0.05), c.u * 0.03), '#ffffff', 0.8);
    return;
  }
  if (shell === 'spiral') {
    const pts: { x: number; y: number }[] = [];
    for (let index = 0; index <= 40; index++) {
      const t = index / 40;
      const angle = t * TAU * 2.6;
      const radius = 0.06 + t * 0.42;
      pts.push({ x: X(c, Math.cos(angle) * radius), y: Y(c, Math.sin(angle) * radius * 0.86) });
    }
    subjPut(c, 'shell', curvePath(pts.concat(pts.slice().reverse().map((p, i) => ({ x: p.x, y: p.y + c.u * (0.02 + i * 0.012) }))), true), c.tone);
    subjInk(c, 'shell spiral', pts.map((p, i) => `${i ? 'L' : 'M'}${n(p.x)} ${n(p.y)}`).join(''), 0.022, shade(c.tone, -0.35));
    subjPut(c, 'opening', curvePath([{ x: X(c, 0.3), y: Y(c, -0.2) }, { x: X(c, 0.5), y: Y(c, -0.02) }, { x: X(c, 0.32), y: Y(c, 0.2) }, { x: X(c, 0.2), y: Y(c, 0) }]), c.accent);
    subjPut(c, 'body', ellipse(X(c, 0.32), Y(c, 0.14), c.u * 0.14, c.u * 0.08), shade(c.tone, 0.2));
    subjInk(c, 'eyestalk', `M${n(X(c, 0.42))} ${n(Y(c, 0.1))}L${n(X(c, 0.52))} ${n(Y(c, -0.02))}`, 0.026);
    subjectEye(c, 0.54, -0.04, 0.026);
    return;
  }
  if (shell === 'segments') {
    for (let index = 0; index < 6; index++) subjPut(c, `segment ${index + 1}`, ellipse(X(c, 0.34 - index * 0.14), Y(c, -0.02 + Math.sin(index * 0.5) * 0.04), c.u * (0.15 - index * 0.012), c.u * (0.12 - index * 0.01), index * 0.04), index % 2 ? shade(c.tone, 0.1) : c.tone);
    subjPut(c, 'head', circle(X(c, 0.44), Y(c, -0.04), c.u * 0.1), shade(c.tone, 0.14));
    subjectEye(c, 0.48, -0.08, 0.024);
    if (subjFlag(s.tusks)) subjPut(c, 'tusk', poly([{ x: X(c, 0.5), y: Y(c, 0.02) }, { x: X(c, 0.62), y: Y(c, 0.16) }, { x: X(c, 0.52), y: Y(c, 0.06) }]), '#f3ead6');
    return;
  }
  if (shape === 'star') {
    subjPut(c, 'body', star(X(c, 0), Y(c, 0), c.u * 0.46, c.u * 0.19, 5), c.tone);
    subjPut(c, 'centre', circle(X(c, 0), Y(c, 0), c.u * 0.1), shade(c.tone, 0.2));
    for (let index = 0; index < 5; index++) {
      const angle = -Math.PI / 2 + (index / 5) * TAU;
      subjInk(c, 'arm groove', `M${n(X(c, 0))} ${n(Y(c, 0))}L${n(X(c, Math.cos(angle) * 0.4))} ${n(Y(c, Math.sin(angle) * 0.4))}`, 0.02, shade(c.tone, -0.3));
      for (let dot = 1; dot < 4; dot++) subjPut(c, 'tube foot', circle(X(c, Math.cos(angle) * dot * 0.1), Y(c, Math.sin(angle) * dot * 0.1), c.u * 0.022), c.accent, 0.8);
    }
    return;
  }
  if (shape === 'oblong') {
    subjPut(c, 'body', curvePath([{ x: X(c, -0.46), y: Y(c, 0.02) }, { x: X(c, -0.24), y: Y(c, -0.18) }, { x: X(c, 0.24), y: Y(c, -0.16) }, { x: X(c, 0.46), y: Y(c, 0.04) }, { x: X(c, 0.18), y: Y(c, 0.18) }, { x: X(c, -0.24), y: Y(c, 0.18) }]), c.tone);
    for (let index = 0; index < 5; index++) subjInk(c, 'spine', `M${n(X(c, -0.3 + index * 0.15))} ${n(Y(c, -0.16))}L${n(X(c, -0.32 + index * 0.15))} ${n(Y(c, -0.3))}`, 0.022);
    subjectEye(c, 0.38, 0.02, 0.022);
    subjInk(c, 'tube feet', `M${n(X(c, -0.3))} ${n(Y(c, 0.18))}L${n(X(c, -0.3))} ${n(Y(c, 0.3))}M${n(X(c, -0.1))} ${n(Y(c, 0.18))}L${n(X(c, -0.1))} ${n(Y(c, 0.3))}M${n(X(c, 0.1))} ${n(Y(c, 0.18))}L${n(X(c, 0.1))} ${n(Y(c, 0.3))}M${n(X(c, 0.3))} ${n(Y(c, 0.18))}L${n(X(c, 0.3))} ${n(Y(c, 0.3))}`, 0.02);
    return;
  }
  if (shell === 'none' && (shape === 'round' || shape === 'cone')) {
    const arms = Math.max(6, subjNum(s.tentacles, 8));
    const squid = shape === 'cone';
    if (squid) {
      subjPut(c, 'mantle', curvePath([
        { x: X(c, 0), y: Y(c, -0.62) },
        { x: X(c, 0.2), y: Y(c, -0.3) },
        { x: X(c, 0.17), y: Y(c, 0.04) },
        { x: X(c, -0.17), y: Y(c, 0.04) },
        { x: X(c, -0.2), y: Y(c, -0.3) },
      ]), c.tone);
      [1, -1].forEach((dir) => subjPut(c, dir > 0 ? 'fin right' : 'fin left', curvePath([
        { x: X(c, dir * 0.16), y: Y(c, -0.5) },
        { x: X(c, dir * 0.5), y: Y(c, -0.4) },
        { x: X(c, dir * 0.16), y: Y(c, -0.2) },
      ]), c.accent, 0.9));
      subjPut(c, 'head', ellipse(X(c, 0), Y(c, 0.1), c.u * 0.19, c.u * 0.14), shade(c.tone, 0.12));
      [0.11, -0.11].forEach((off) => {
        subjPut(c, 'eye white', ellipse(X(c, off), Y(c, 0.1), c.u * 0.07, c.u * 0.055), '#f7f3e8');
        subjPut(c, 'pupil', circle(X(c, off), Y(c, 0.11), c.u * 0.028), shade(c.tone, -0.66));
      });
      for (let index = 0; index < arms; index++) {
        const t = (index / (arms - 1)) * 2 - 1;
        const sway = t * 0.34 + (index % 2 ? 0.05 : -0.05);
        subjInk(c, 'arm', `M${n(X(c, t * 0.12))} ${n(Y(c, 0.2))}C${n(X(c, t * 0.26))} ${n(Y(c, 0.42))} ${n(X(c, sway))} ${n(Y(c, 0.56))} ${n(X(c, sway * 1.2))} ${n(Y(c, 0.74))}`, 0.036, index % 2 ? shade(c.tone, 0.14) : c.tone);
      }
      [0.24, -0.24].forEach((off) => subjInk(c, 'feeding tentacle', `M${n(X(c, off * 0.4))} ${n(Y(c, 0.2))}C${n(X(c, off))} ${n(Y(c, 0.5))} ${n(X(c, off * 1.2))} ${n(Y(c, 0.7))} ${n(X(c, off * 0.7))} ${n(Y(c, 0.94))}`, 0.024, shade(c.tone, -0.12)));
      return;
    }
    subjPut(c, 'mantle', curvePath([
      { x: X(c, -0.36), y: Y(c, -0.02) },
      { x: X(c, -0.34), y: Y(c, -0.38) },
      { x: X(c, 0), y: Y(c, -0.62) },
      { x: X(c, 0.34), y: Y(c, -0.38) },
      { x: X(c, 0.36), y: Y(c, -0.02) },
    ]), c.tone);
    subjPut(c, 'mantle shade', ellipse(X(c, 0), Y(c, -0.3), c.u * 0.2, c.u * 0.16), shade(c.tone, 0.18), 0.6);
    subjPut(c, 'head', ellipse(X(c, 0), Y(c, 0.04), c.u * 0.34, c.u * 0.2), shade(c.tone, -0.06));
    [0.17, -0.17].forEach((off) => {
      subjPut(c, 'eye white', ellipse(X(c, off), Y(c, -0.02), c.u * 0.1, c.u * 0.075), '#f7f3e8');
      subjPut(c, 'pupil', circle(X(c, off), Y(c, -0.01), c.u * 0.038), shade(c.tone, -0.66));
    });
    subjPut(c, 'web', curvePath([
      { x: X(c, -0.3), y: Y(c, 0.16) },
      { x: X(c, -0.12), y: Y(c, 0.34) },
      { x: X(c, 0.12), y: Y(c, 0.34) },
      { x: X(c, 0.3), y: Y(c, 0.16) },
    ]), shade(c.tone, -0.14), 0.6);
    for (let index = 0; index < arms; index++) {
      const t = (index / (arms - 1)) * 2 - 1;
      const sway = t * (0.36 + Math.abs(t) * 0.2) + (index % 2 ? 0.04 : -0.04);
      const a = { x: t * 0.26, y: 0.16 };
      const b = { x: t * 0.34 + sway * 0.3, y: 0.44 };
      const mid = { x: sway, y: 0.6 };
      const tip = { x: sway * 0.7 + t * 0.1, y: 0.86 };
      const bezier = (p: number) => {
        const q = 1 - p;
        return {
          x: q * q * q * a.x + 3 * q * q * p * b.x + 3 * q * p * p * mid.x + p * p * p * tip.x,
          y: q * q * q * a.y + 3 * q * q * p * b.y + 3 * q * p * p * mid.y + p * p * p * tip.y,
        };
      };
      // Tapered filled arm: offset the spine sideways by a width that narrows
      // to the tip, which is what a stroke of constant weight cannot do.
      const half = 0.034 - Math.abs(t) * 0.008;
      const edge = (side: number) => {
        const pts: { x: number; y: number }[] = [];
        for (let k = 0; k <= 4; k++) {
          const p = k / 4;
          const at = bezier(p);
          const ahead = bezier(Math.min(1, p + 0.04));
          const dx = ahead.x - at.x;
          const dy = ahead.y - at.y;
          const len = Math.hypot(dx, dy) || 1;
          const w = half * (1 - p * 0.86);
          pts.push({ x: X(c, at.x - (dy / len) * w * side), y: Y(c, at.y + (dx / len) * w * side) });
        }
        return pts;
      };
      subjPut(c, 'arm', curvePath(edge(1).concat(edge(-1).reverse())), index % 2 ? shade(c.tone, 0.14) : c.tone);
      for (let dot = 1; dot < 4; dot++) {
        const at = bezier(dot / 4);
        subjPut(c, 'sucker', circle(X(c, at.x), Y(c, at.y), c.u * (0.024 - dot * 0.004)), c.accent, 0.85);
      }
    }
    return;
  }
  const domed = shell === 'domed';
  subjPut(c, 'bell', curvePath([{ x: X(c, -0.4), y: Y(c, domed ? 0.1 : -0.04) }, { x: X(c, -0.34), y: Y(c, -0.34) }, { x: X(c, 0), y: Y(c, domed ? -0.5 : -0.44) }, { x: X(c, 0.34), y: Y(c, -0.34) }, { x: X(c, 0.4), y: Y(c, domed ? 0.1 : -0.04) }]), c.tone);
  subjPut(c, 'bell frill', ellipse(X(c, 0), Y(c, domed ? 0.1 : -0.04), c.u * 0.4, c.u * 0.07), c.accent, 0.9);
  for (let index = 0; index < 4; index++) subjInk(c, 'bell ray', `M${n(X(c, -0.24 + index * 0.16))} ${n(Y(c, -0.08))}C${n(X(c, -0.2 + index * 0.16))} ${n(Y(c, -0.3))} ${n(X(c, -0.28 + index * 0.16))} ${n(Y(c, -0.36))} ${n(X(c, -0.24 + index * 0.16))} ${n(Y(c, -0.46))}`, 0.018, shade(c.tone, -0.3));
  for (let index = 0; index < Math.max(4, tentacles); index++) {
    const t = -0.34 + (index / Math.max(1, Math.max(4, tentacles) - 1)) * 0.68;
        subjInk(c, 'tentacle', `M${n(X(c, t))} ${n(Y(c, domed ? 0.14 : 0))}C${n(X(c, t - 0.06))} ${n(Y(c, 0.36))} ${n(X(c, t + 0.08))} ${n(Y(c, 0.52))} ${n(X(c, t))} ${n(Y(c, 0.74))}`, 0.026, index % 2 ? c.accent : shade(c.tone, 0.1));
  }
  if (domed) for (let index = 0; index < 8; index++) subjPut(c, 'spine', poly([{ x: X(c, Math.cos(index / 8 * TAU) * 0.36), y: Y(c, Math.sin(index / 8 * TAU) * 0.3) }, { x: X(c, Math.cos(index / 8 * TAU) * 0.5), y: Y(c, Math.sin(index / 8 * TAU) * 0.44) }]), shade(c.tone, -0.2));
}

function buildReptileSubject(c: SubjCtx, s: SubjectSpec) {
  const legless = subjTok(s.legs, 'short') === 'none';
  const broad = subjTok(s.snout, 'short') === 'broad';
  if (legless) {
    const spine: { x: number; y: number }[] = [];
    for (let index = 0; index <= 16; index++) {
      const t = index / 16;
      spine.push({ x: X(c, -0.66 + t * 1.32), y: Y(c, Math.sin(t * 6.6) * (0.3 - t * 0.08)) });
    }
    spine.forEach((point, index) => {
      const next = spine[index + 1] ?? point;
      const thick = (0.085 - index * 0.004) * c.u;
      subjPut(c, index === 0 ? 'coil' : `coil ${index}`, ellipse((point.x + next.x) / 2, (point.y + next.y) / 2, Math.max(c.u * 0.045, thick * 1.1), Math.max(c.u * 0.03, thick * 0.85), Math.atan2(next.y - point.y, next.x - point.x)), index % 2 ? shade(c.tone, 0.06) : c.tone);
    });
    subjPut(c, 'head', ellipse(spine[16].x + c.u * 0.06, spine[16].y, c.u * 0.12, c.u * 0.08), c.tone);
        subjInk(c, 'tongue', `M${n(spine[16].x + c.u * 0.16)} ${n(spine[16].y)}L${n(spine[16].x + c.u * 0.34)} ${n(spine[16].y + c.u * 0.02)}`, 0.02, '#d8562f');
    subjPut(c, 'eye', circle(spine[16].x + c.u * 0.06, spine[16].y - c.u * 0.03, c.u * 0.03), '#f7f4ea');
    subjPut(c, 'pupil', ellipse(spine[16].x + c.u * 0.06, spine[16].y - c.u * 0.03, c.u * 0.01, c.u * 0.026), shade(c.tone, -0.7));
    if (subjTok(s.crest, 'none') === 'fan') subjPut(c, 'hood', curvePath([{ x: X(c, 0.6), y: Y(c, spine[16].y / c.u - 0.34) }, { x: X(c, 0.78), y: Y(c, spine[16].y / c.u) }, { x: X(c, 0.6), y: Y(c, spine[16].y / c.u + 0.3) }]), c.accent, 0.85);
    subjectPattern(c, subjTok(s.pattern, 'scale'), { x: 0, y: 0, rx: 0.55, ry: 0.2 }, 6);
    return;
  }
  if (broad) {
    subjectLegs(c, 0.16, [-0.3, -0.2, 0.2, 0.3], shade(c.tone, -0.06));
    subjPut(c, 'body', curvePath([{ x: X(c, -0.5), y: Y(c, -0.04) }, { x: X(c, -0.2), y: Y(c, -0.2) }, { x: X(c, 0.24), y: Y(c, -0.16) }, { x: X(c, 0.36), y: Y(c, 0.02) }, { x: X(c, 0.1), y: Y(c, 0.16) }, { x: X(c, -0.3), y: Y(c, 0.14) }]), c.tone);
    subjPut(c, 'tail', poly([{ x: X(c, -0.48), y: Y(c, -0.04) }, { x: X(c, -0.86), y: Y(c, 0.06) }, { x: X(c, -0.46), y: Y(c, 0.12) }]), shade(c.tone, -0.06));
    subjInk(c, 'tail ridge', `M${n(X(c, -0.5))} ${n(Y(c, -0.02))}L${n(X(c, -0.8))} ${n(Y(c, 0.06))}`, 0.03);
    subjPut(c, 'upper jaw', curvePath([{ x: X(c, 0.3), y: Y(c, -0.16) }, { x: X(c, 0.72), y: Y(c, -0.1) }, { x: X(c, 0.32), y: Y(c, 0.02) }]), shade(c.tone, 0.06));
    subjPut(c, 'lower jaw', curvePath([{ x: X(c, 0.3), y: Y(c, 0.02) }, { x: X(c, 0.66), y: Y(c, 0.06) }, { x: X(c, 0.32), y: Y(c, 0.14) }]), shade(c.tone, 0.16));
    for (let index = 0; index < 6; index++) subjPut(c, 'tooth', poly([{ x: X(c, 0.34 + index * 0.06), y: Y(c, 0.0) }, { x: X(c, 0.37 + index * 0.06), y: Y(c, 0.06) }, { x: X(c, 0.4 + index * 0.06), y: Y(c, 0) }]), '#f6f2e4');
    subjPut(c, 'eye ridge', ellipse(X(c, 0.34), Y(c, -0.16), c.u * 0.08, c.u * 0.06), shade(c.tone, -0.08));
    subjectEye(c, 0.35, -0.18, 0.026);
    for (let index = 0; index < 8; index++) subjPut(c, 'scute', poly([{ x: X(c, -0.42 + index * 0.1), y: Y(c, -0.18) }, { x: X(c, -0.38 + index * 0.1), y: Y(c, -0.28) }, { x: X(c, -0.34 + index * 0.1), y: Y(c, -0.18) }]), shade(c.tone, -0.18));
    return;
  }
  subjectLegs(c, 0.18, [-0.28, -0.18, 0.2, 0.3], shade(c.tone, -0.05));
  subjPut(c, 'body', curvePath([{ x: X(c, -0.4), y: Y(c, 0) }, { x: X(c, -0.2), y: Y(c, -0.16) }, { x: X(c, 0.2), y: Y(c, -0.14) }, { x: X(c, 0.4), y: Y(c, 0) }, { x: X(c, 0.18), y: Y(c, 0.14) }, { x: X(c, -0.2), y: Y(c, 0.14) }]), c.tone);
  const tailKind = subjTok(s.tail, 'long');
    subjInk(c, 'tail', tailKind === 'curl' ? `M${n(X(c, -0.4))} ${n(Y(c, 0))}C${n(X(c, -0.66))} ${n(Y(c, -0.06))} ${n(X(c, -0.72))} ${n(Y(c, 0.26))} ${n(X(c, -0.52))} ${n(Y(c, 0.22))}` : `M${n(X(c, -0.4))} ${n(Y(c, 0))}C${n(X(c, -0.62))} ${n(Y(c, 0.04))} ${n(X(c, -0.74))} ${n(Y(c, 0.14))} ${n(X(c, -0.86))} ${n(Y(c, 0.06))}`, 0.07, c.tone);
  subjPut(c, 'head', ellipse(X(c, 0.48), Y(c, -0.06), c.u * 0.14, c.u * 0.1, -0.15), c.tone);
  subjPut(c, 'snout', poly([{ x: X(c, 0.56), y: Y(c, -0.08) }, { x: X(c, 0.72), y: Y(c, -0.04) }, { x: X(c, 0.56), y: Y(c, 0.02) }]), shade(c.tone, 0.1));
  subjectEye(c, 0.48, -0.1, 0.028);
  subjInk(c, 'mouth', `M${n(X(c, 0.6))} ${n(Y(c, 0))}L${n(X(c, 0.72))} ${n(Y(c, -0.02))}`, 0.016);
  if (subjTok(s.crest, 'none') === 'tuft' || subjTok(s.crest, 'none') === 'fan')
    for (let index = 0; index < 5; index++) subjPut(c, 'crest spine', poly([{ x: X(c, 0.4 - index * 0.16), y: Y(c, -0.14) }, { x: X(c, 0.42 - index * 0.16), y: Y(c, -0.3 - (index === 2 ? 0.04 : 0)) }, { x: X(c, 0.46 - index * 0.16), y: Y(c, -0.14) }]), c.accent, 0.9);
  subjectPattern(c, subjTok(s.pattern, 'scale'), { x: 0, y: 0, rx: 0.3, ry: 0.12 }, 5);
}

function buildAmphibianSubject(c: SubjCtx, s: SubjectSpec) {
  const wide = subjTok(s.shape, 'wide') === 'wide';
  if (!wide) {
    subjPut(c, 'body', curvePath([{ x: X(c, -0.56), y: Y(c, 0.04) }, { x: X(c, -0.2), y: Y(c, -0.12) }, { x: X(c, 0.28), y: Y(c, -0.1) }, { x: X(c, 0.44), y: Y(c, 0.04) }, { x: X(c, 0.2), y: Y(c, 0.16) }, { x: X(c, -0.34), y: Y(c, 0.16) }]), c.tone);
    subjInk(c, 'tail fin', `M${n(X(c, -0.56))} ${n(Y(c, 0.04))}C${n(X(c, -0.72))} ${n(Y(c, -0.1))} ${n(X(c, -0.78))} ${n(Y(c, 0.16))} ${n(X(c, -0.6))} ${n(Y(c, 0.12))}`, 0.03, shade(c.tone, -0.2));
    subjectLegs(c, 0.14, [-0.24, -0.16, 0.16, 0.26], shade(c.tone, -0.06));
    subjPut(c, 'head', ellipse(X(c, 0.46), Y(c, 0.02), c.u * 0.14, c.u * 0.1), c.tone);
    subjectEye(c, 0.5, -0.04, 0.028);
    if (subjTok(s.crest, 'none') !== 'none')
      for (let index = 0; index < 3; index++) {
        const dir = index % 2 ? 1 : -1;
        subjPut(c, 'gill plume', poly([{ x: X(c, 0.34 - index * 0.05), y: Y(c, -0.08) }, { x: X(c, 0.3 - index * 0.06), y: Y(c, dir * 0.2 - 0.1) }, { x: X(c, 0.4 - index * 0.04), y: Y(c, dir * 0.14 - 0.06) }]), c.accent, 0.85);
      }
    subjectPattern(c, subjTok(s.pattern, 'spot'), { x: -0.1, y: 0.02, rx: 0.34, ry: 0.1 }, 5);
    return;
  }
  subjPut(c, 'thigh left', ellipse(X(c, -0.22), Y(c, 0.12), c.u * 0.17, c.u * 0.1, 0.5), shade(c.tone, -0.08));
  subjPut(c, 'thigh right', ellipse(X(c, 0.22), Y(c, 0.12), c.u * 0.17, c.u * 0.1, -0.5), shade(c.tone, -0.08));
  subjPut(c, 'body', curvePath([{ x: X(c, -0.3), y: Y(c, 0.06) }, { x: X(c, -0.16), y: Y(c, -0.22) }, { x: X(c, 0.16), y: Y(c, -0.22) }, { x: X(c, 0.3), y: Y(c, 0.06) }, { x: X(c, 0.1), y: Y(c, 0.18) }, { x: X(c, -0.1), y: Y(c, 0.18) }]), c.tone);
  subjPut(c, 'throat', ellipse(X(c, 0), Y(c, 0.1), c.u * 0.18, c.u * 0.08), shade(c.tone, 0.22), 0.9);
  [-0.26, 0.26].forEach((off) =>
    subjPut(c, `foot ${off < 0 ? 'left' : 'right'}`, poly([{ x: X(c, off), y: Y(c, 0.2) }, { x: X(c, off + 0.18), y: Y(c, 0.3) }, { x: X(c, off + 0.06), y: Y(c, 0.32) }, { x: X(c, off - 0.12), y: Y(c, 0.28) }]), shade(c.tone, -0.04))
  );
  [-0.2, 0.2].forEach((off) => subjPut(c, `front leg ${off < 0 ? 'left' : 'right'}`, poly([{ x: X(c, off), y: Y(c, 0.08) }, { x: X(c, off * 1.5), y: Y(c, 0.24) }, { x: X(c, off * 1.2), y: Y(c, 0.26) }, { x: X(c, off * 0.8), y: Y(c, 0.1) }]), shade(c.tone, -0.1)));
  subjPut(c, 'head', ellipse(X(c, 0), Y(c, -0.26), c.u * 0.24, c.u * 0.13), c.tone);
  [-0.11, 0.11].forEach((off) => {
    subjPut(c, 'eye lid', circle(X(c, off), Y(c, -0.36), c.u * 0.075), shade(c.tone, 0.1));
    subjPut(c, 'eye', circle(X(c, off), Y(c, -0.38), c.u * 0.055), '#f7f4ea');
    subjPut(c, 'pupil', circle(X(c, off), Y(c, -0.38), c.u * 0.028), shade(c.tone, -0.7));
  });
  subjInk(c, 'mouth', `M${n(X(c, -0.16))} ${n(Y(c, -0.22))}C${n(X(c, 0))} ${n(Y(c, -0.14))} ${n(X(c, 0))} ${n(Y(c, -0.14))} ${n(X(c, 0.16))} ${n(Y(c, -0.22))}`, 0.022);
  subjInk(c, 'nostril', `M${n(X(c, -0.05))} ${n(Y(c, -0.3))}l${n(c.u * 0.01)} 0M${n(X(c, 0.05))} ${n(Y(c, -0.3))}l${n(c.u * 0.01)} 0`, 0.02);
  subjectPattern(c, subjTok(s.pattern, 'none'), { x: 0, y: -0.04, rx: 0.2, ry: 0.12 }, 4);
}

function buildInsectSubject(c: SubjCtx, s: SubjectSpec) {
  const spider = subjNum(s.legCount, 6) > 6;
  const bodyKind = subjTok(s.body, 'segment');
  const wing = subjTok(s.wingShape, 'net');
  const legCount = subjNum(s.legCount, 6);
  if (bodyKind === 'larva') {
    const rings = Math.max(5, legCount);
    const spine: { x: number; y: number }[] = [];
    for (let index = 0; index < rings; index++) {
      const t = index / (rings - 1);
      spine.push({ x: X(c, -0.5 + t * 0.92), y: Y(c, Math.sin(t * 2.4) * 0.07 - 0.02) });
    }
    const long = subjTok(s.legs, '') === 'long';
    spine.forEach((point, index) => {
      if (!index) return;
      if (long) {
        const dir = index % 2 ? 1 : -1;
        subjInk(c, 'leg', `M${n(point.x)} ${n(point.y)}L${n(point.x - c.u * 0.06)} ${n(point.y + dir * c.u * 0.26)}`, 0.02, shade(c.tone, -0.3));
        return;
      }
      subjPut(c, 'proleg', poly([
        { x: point.x - c.u * 0.045, y: point.y + c.u * 0.05 },
        { x: point.x + c.u * 0.045, y: point.y + c.u * 0.05 },
        { x: point.x + c.u * 0.035, y: point.y + c.u * 0.17 },
        { x: point.x - c.u * 0.035, y: point.y + c.u * 0.17 },
      ]), shade(c.tone, -0.2));
    });
    spine.forEach((point, index) => subjPut(c, 'segment', circle(point.x, point.y, c.u * (0.135 - Math.abs(index - rings / 2) * 0.005)), index % 2 ? shade(c.tone, 0.14) : c.tone));
    if (subjFlag(s.mane))
      spine.forEach((point, index) => {
        if (index % 2) return;
        [1, -1].forEach((dir) => subjInk(c, 'hair', `M${n(point.x)} ${n(point.y - dir * c.u * 0.1)}L${n(point.x - c.u * 0.04)} ${n(point.y - dir * c.u * 0.26)}`, 0.014, shade(c.tone, -0.3)));
      });
    const head = spine[spine.length - 1];
    subjPut(c, 'head', circle(head.x + c.u * 0.08, head.y - c.u * 0.02, c.u * 0.16), c.accent);
    subjPut(c, 'eye', circle(head.x + c.u * 0.15, head.y - c.u * 0.07, c.u * 0.035), shade(c.tone, -0.7));
    subjInk(c, 'mouth', `M${n(head.x + c.u * 0.2)} ${n(head.y + c.u * 0.02)}L${n(head.x + c.u * 0.24)} ${n(head.y + c.u * 0.08)}`, 0.02, shade(c.tone, -0.4));
    if (subjTok(s.crown, '') === 'tuft') subjInk(c, 'silk', `M${n(X(c, -0.5))} ${n(Y(c, -0.2))}C${n(X(c, -0.2))} ${n(Y(c, -0.42))} ${n(X(c, 0.1))} ${n(Y(c, -0.1))} ${n(X(c, 0.4))} ${n(Y(c, -0.34))}`, 0.016, '#f6f2e6', 0.8);
    return;
  }
  for (let index = 0; index < legCount; index++) {
    const side = index % 2 ? 1 : -1;
    const t = Math.floor(index / 2) / Math.max(1, legCount / 2 - 1);
    const root = { x: X(c, spider ? 0.06 - t * 0.1 : 0.14 - t * 0.3), y: Y(c, side * 0.04) };
    const knee = { x: root.x - c.u * (0.16 + t * 0.06), y: root.y + side * c.u * (0.26 + t * 0.04) };
    const foot = { x: knee.x - c.u * 0.1, y: knee.y + side * c.u * 0.16 };
    subjInk(c, `leg ${index + 1}`, `M${n(root.x)} ${n(root.y)}L${n(knee.x)} ${n(knee.y)}L${n(foot.x)} ${n(foot.y)}`, 0.02, shade(c.tone, -0.3));
  }
  if (wing !== 'none' && !spider) {
    [1, -1].forEach((dir) => {
      if (wing === 'sail') {
        // A butterfly reads from above: two forewings swept toward the head
        // and two rounded hindwings behind them, mirrored across the body.
        subjPut(
          c,
          dir > 0 ? 'forewing right' : 'forewing left',
          curvePath([
            { x: X(c, 0.12), y: Y(c, dir * 0.04) },
            { x: X(c, 0.42), y: Y(c, dir * 0.24) },
            { x: X(c, 0.22), y: Y(c, dir * 0.54) },
            { x: X(c, -0.12), y: Y(c, dir * 0.44) },
            { x: X(c, -0.02), y: Y(c, dir * 0.08) },
          ]),
          dir > 0 ? shade(c.tone, 0.1) : c.tone,
          0.96
        );
        subjPut(
          c,
          dir > 0 ? 'hindwing right' : 'hindwing left',
          curvePath([
            { x: X(c, -0.02), y: Y(c, dir * 0.1) },
            { x: X(c, -0.14), y: Y(c, dir * 0.44) },
            { x: X(c, -0.46), y: Y(c, dir * 0.3) },
            { x: X(c, -0.34), y: Y(c, dir * 0.04) },
          ]),
          shade(c.tone, -0.14),
          0.94
        );
        subjInk(
          c,
          dir > 0 ? 'forewing veins' : 'forewing veins far',
          `M${n(X(c, 0.06))} ${n(Y(c, dir * 0.08))}L${n(X(c, 0.34))} ${n(Y(c, dir * 0.3))}M${n(X(c, 0.06))} ${n(Y(c, dir * 0.08))}L${n(X(c, 0.16))} ${n(Y(c, dir * 0.46))}M${n(X(c, 0.06))} ${n(Y(c, dir * 0.08))}L${n(X(c, -0.06))} ${n(Y(c, dir * 0.36))}`,
          0.014,
          shade(c.tone, -0.42),
          0.8
        );
        [0.3, 0.12, -0.12, -0.32].forEach((off, i) =>
          subjPut(c, 'wing spot', circle(X(c, off), Y(c, dir * (0.34 - Math.abs(off) * 0.18)), c.u * (0.034 - i * 0.004)), i % 2 ? c.accent : shade(c.tone, 0.34), 0.9)
        );
        return;
      }
      subjPut(
        c,
        dir > 0 ? 'wing upper' : 'wing lower',
        wing === 'shell'
          ? ellipse(X(c, -0.28), Y(c, dir * 0.09), c.u * 0.26, c.u * 0.09, dir * 0.3)
          : curvePath([{ x: X(c, 0.06), y: Y(c, dir * 0.02) }, { x: X(c, -0.2), y: Y(c, dir * 0.22) }, { x: X(c, -0.66), y: Y(c, dir * 0.16) }, { x: X(c, -0.3), y: Y(c, dir * 0.02) }]),
        dir > 0 ? shade(c.accent, 0.24) : c.accent,
        wing === 'net' ? 0.62 : 0.9
      );
    });
    if (wing === 'net')
      for (let index = 0; index < 4; index++) subjInk(c, 'wing vein', `M${n(X(c, 0.02 - index * 0.06))} ${n(Y(c, 0))}L${n(X(c, -0.16 - index * 0.1))} ${n(Y(c, 0.3 - index * 0.06))}M${n(X(c, 0.02 - index * 0.06))} ${n(Y(c, 0))}L${n(X(c, -0.16 - index * 0.1))} ${n(Y(c, -0.3 + index * 0.06))}`, 0.012, shade(c.tone, -0.2));
  }
  if (bodyKind === 'round') {
    subjPut(c, 'abdomen', ellipse(X(c, -0.2), Y(c, 0), c.u * 0.3, c.u * 0.26), c.tone);
    subjPut(c, 'thorax', ellipse(X(c, 0.08), Y(c, -0.02), c.u * 0.13, c.u * 0.12), shade(c.tone, -0.12));
    if (subjFlag(s.mane)) subjPut(c, 'thorax fuzz', ellipse(X(c, 0.08), Y(c, -0.02), c.u * 0.11, c.u * 0.1), c.accent, 0.8);
  } else if (bodyKind === 'long') {
    subjPut(c, 'abdomen', curvePath([{ x: X(c, -0.6), y: Y(c, -0.02) }, { x: X(c, -0.3), y: Y(c, -0.1) }, { x: X(c, 0), y: Y(c, -0.06) }, { x: X(c, 0), y: Y(c, 0.1) }, { x: X(c, -0.42), y: Y(c, 0.12) }]), c.tone);
    subjPut(c, 'thorax', ellipse(X(c, 0.12), Y(c, 0), c.u * 0.14, c.u * 0.11), shade(c.tone, -0.08));
    for (let index = 0; index < 4; index++) subjInk(c, 'abdomen band', `M${n(X(c, -0.52 + index * 0.12))} ${n(Y(c, -0.08))}L${n(X(c, -0.5 + index * 0.12))} ${n(Y(c, 0.1))}`, 0.016, shade(c.tone, -0.3));
  } else {
    subjPut(c, 'abdomen', ellipse(X(c, -0.3), Y(c, 0), c.u * 0.2, c.u * 0.13), c.tone);
    subjPut(c, 'waist', ellipse(X(c, -0.08), Y(c, 0), c.u * 0.05, c.u * 0.05), shade(c.tone, -0.14));
    subjPut(c, 'thorax', ellipse(X(c, 0.08), Y(c, 0), c.u * 0.12, c.u * 0.1), shade(c.tone, -0.06));
    if (subjFlag(s.mane)) subjPut(c, 'fur', ellipse(X(c, -0.3), Y(c, 0), c.u * 0.18, c.u * 0.11), c.accent, 0.6);
  }
  if (subjFlag(s.claws) && !spider)
    [1, -1].forEach((dir) => subjPut(c, dir > 0 ? 'raptorial leg' : 'raptorial leg far', poly([{ x: X(c, 0.16), y: Y(c, dir * 0.04) }, { x: X(c, 0.44), y: Y(c, dir * 0.18) }, { x: X(c, 0.56), y: Y(c, dir * 0.02) }, { x: X(c, 0.4), y: Y(c, dir * 0.06) }]), shade(c.tone, 0.08)));
  subjPut(c, 'head', circle(X(c, 0.26), Y(c, spider ? 0.06 : 0), c.u * (spider ? 0.13 : 0.11)), spider ? shade(c.tone, -0.1) : c.tone);
  if (spider) subjPut(c, 'cephalothorax', ellipse(X(c, 0.1), Y(c, 0.02), c.u * 0.14, c.u * 0.1), shade(c.tone, -0.06));
  subjPut(c, 'eye left', circle(X(c, 0.31), Y(c, -0.04), c.u * 0.04), '#f7f4ea');
  subjPut(c, 'eye right', circle(X(c, 0.33), Y(c, 0.04), c.u * 0.04), '#f7f4ea');
  subjPut(c, 'pupil', `${circle(X(c, 0.32), Y(c, -0.04), c.u * 0.02)} ${circle(X(c, 0.34), Y(c, 0.04), c.u * 0.02)}`, shade(c.tone, -0.7));
  const antennae = subjTok(s.antennae, 'club');
  if (antennae !== 'none' && !spider) {
    [1, -1].forEach((dir) => {
      const len = antennae === 'long' ? 0.5 : antennae === 'feather' ? 0.32 : 0.26;
      const tipY = antennae === 'long' ? 0.4 : 0.28;
      subjInk(c, `antenna ${dir > 0 ? 'right' : 'left'}`, `M${n(X(c, 0.32))} ${n(Y(c, dir * 0.04))}C${n(X(c, 0.5))} ${n(Y(c, dir * 0.2))} ${n(X(c, 0.56))} ${n(Y(c, dir * 0.32))} ${n(X(c, 0.32 + len))} ${n(Y(c, dir * tipY))}`, 0.018, shade(c.tone, -0.35));
      if (antennae === 'club') subjPut(c, `antenna tip ${dir > 0 ? 'right' : 'left'}`, circle(X(c, 0.32 + len), Y(c, dir * tipY), c.u * 0.026), c.accent);
      if (antennae === 'feather') for (let index = 0; index < 4; index++) subjInk(c, 'antenna feather', `M${n(X(c, 0.36 + index * 0.05))} ${n(Y(c, dir * (0.1 + index * 0.05)))}L${n(X(c, 0.42 + index * 0.05))} ${n(Y(c, dir * (0.02 + index * 0.05)))}`, 0.012, shade(c.tone, -0.2));
    });
  }
  if (subjFlag(s.mandibles))
    [1, -1].forEach((dir) => subjPut(c, dir > 0 ? 'mandible right' : 'mandible left', poly([{ x: X(c, 0.34), y: Y(c, dir * 0.02) }, { x: X(c, 0.52), y: Y(c, dir * 0.1) }, { x: X(c, 0.44), y: Y(c, dir * 0.02) }]), shade(c.tone, -0.3)));
  subjectPattern(c, subjTok(s.pattern, 'none'), { x: bodyKind === 'long' ? -0.3 : -0.2, y: 0, rx: bodyKind === 'long' ? 0.26 : 0.2, ry: 0.14 }, 4);
}

function produceBody(c: SubjCtx, shape: string, lobes: number): string {
  switch (shape) {
    case 'oval':
      return ellipse(X(c, 0), Y(c, 0.02), c.u * 0.28, c.u * 0.36);
    case 'oblong':
      return rounded(X(c, -0.2), Y(c, -0.44), c.u * 0.4, c.u * 0.88, c.u * 0.14);
    case 'heart':
      return curvePath([
        { x: X(c, 0), y: Y(c, 0.4) },
        { x: X(c, -0.34), y: Y(c, 0.06) },
        { x: X(c, -0.28), y: Y(c, -0.3) },
        { x: X(c, 0), y: Y(c, -0.12) },
        { x: X(c, 0.28), y: Y(c, -0.3) },
        { x: X(c, 0.34), y: Y(c, 0.06) },
      ]);
    case 'gourd':
      return curvePath([
        { x: X(c, 0), y: Y(c, -0.42) },
        { x: X(c, 0.22), y: Y(c, -0.26) },
        { x: X(c, 0.18), y: Y(c, 0.02) },
        { x: X(c, 0.34), y: Y(c, 0.26) },
        { x: X(c, 0), y: Y(c, 0.44) },
        { x: X(c, -0.34), y: Y(c, 0.26) },
        { x: X(c, -0.18), y: Y(c, 0.02) },
        { x: X(c, -0.22), y: Y(c, -0.26) },
      ]);
    case 'lobe': {
      const parts: string[] = [];
      for (let index = 0; index < lobes; index++) {
        const off = (index - (lobes - 1) / 2) * 0.18;
        parts.push(ellipse(X(c, off), Y(c, 0.02), c.u * 0.2, c.u * 0.36, off * 0.4));
      }
      return parts.join(' ');
    }
    case 'cluster': {
      const parts: string[] = [];
      for (let index = 0; index < 7; index++) {
        const angle = (index / 7) * TAU;
        parts.push(circle(X(c, Math.cos(angle) * 0.19), Y(c, Math.sin(angle) * 0.19 - 0.04), c.u * 0.15));
      }
      parts.push(circle(X(c, 0), Y(c, -0.04), c.u * 0.15));
      return parts.join(' ');
    }
    case 'spike':
      return curvePath([
        { x: X(c, 0), y: Y(c, -0.46) },
        { x: X(c, 0.14), y: Y(c, -0.2) },
        { x: X(c, 0.08), y: Y(c, 0.3) },
        { x: X(c, 0), y: Y(c, 0.5) },
        { x: X(c, -0.08), y: Y(c, 0.3) },
        { x: X(c, -0.14), y: Y(c, -0.2) },
      ]);
    case 'bulb':
      return curvePath([
        { x: X(c, 0), y: Y(c, -0.4) },
        { x: X(c, 0.26), y: Y(c, -0.1) },
        { x: X(c, 0.22), y: Y(c, 0.26) },
        { x: X(c, 0), y: Y(c, 0.4) },
        { x: X(c, -0.22), y: Y(c, 0.26) },
        { x: X(c, -0.26), y: Y(c, -0.1) },
      ]);
    case 'fan':
      return curvePath([
        { x: X(c, 0), y: Y(c, 0.34) },
        { x: X(c, -0.4), y: Y(c, 0.06) },
        { x: X(c, -0.3), y: Y(c, -0.3) },
        { x: X(c, 0), y: Y(c, -0.4) },
        { x: X(c, 0.3), y: Y(c, -0.3) },
        { x: X(c, 0.4), y: Y(c, 0.06) },
      ]);
    case 'leafy':
      return curvePath([
        { x: X(c, 0), y: Y(c, 0.4) },
        { x: X(c, -0.32), y: Y(c, 0.2) },
        { x: X(c, -0.36), y: Y(c, -0.16) },
        { x: X(c, -0.12), y: Y(c, -0.36) },
        { x: X(c, 0.12), y: Y(c, -0.36) },
        { x: X(c, 0.36), y: Y(c, -0.16) },
        { x: X(c, 0.32), y: Y(c, 0.2) },
      ]);
    case 'pod':
      return curvePath([
        { x: X(c, -0.36), y: Y(c, 0.26) },
        { x: X(c, -0.1), y: Y(c, -0.26) },
        { x: X(c, 0.36), y: Y(c, -0.3) },
        { x: X(c, 0.26), y: Y(c, -0.1) },
        { x: X(c, -0.06), y: Y(c, 0.34) },
      ]);
    case 'tuber': {
      const parts: string[] = [];
      for (let index = 0; index < lobes; index++) {
        const angle = (index / lobes) * TAU;
        parts.push(ellipse(X(c, Math.cos(angle) * 0.16), Y(c, Math.sin(angle) * 0.14), c.u * 0.2, c.u * 0.16, angle));
      }
      parts.push(circle(X(c, 0), Y(c, 0), c.u * 0.22));
      return parts.join(' ');
    }
    case 'cap':
      return curvePath([
        { x: X(c, -0.4), y: Y(c, 0.02) },
        { x: X(c, -0.34), y: Y(c, -0.3) },
        { x: X(c, 0), y: Y(c, -0.44) },
        { x: X(c, 0.34), y: Y(c, -0.3) },
        { x: X(c, 0.4), y: Y(c, 0.02) },
      ]);
    case 'loaf':
      return curvePath([
        { x: X(c, -0.48), y: Y(c, 0.26) },
        { x: X(c, -0.46), y: Y(c, -0.1) },
        { x: X(c, -0.2), y: Y(c, -0.32) },
        { x: X(c, 0.24), y: Y(c, -0.32) },
        { x: X(c, 0.48), y: Y(c, -0.08) },
        { x: X(c, 0.48), y: Y(c, 0.26) },
      ]);
    case 'slice':
      return poly([
        { x: X(c, -0.4), y: Y(c, 0.28) },
        { x: X(c, -0.3), y: Y(c, -0.26) },
        { x: X(c, 0.36), y: Y(c, -0.3) },
        { x: X(c, 0.42), y: Y(c, 0.24) },
      ]);
    case 'wedge':
      return poly([
        { x: X(c, -0.36), y: Y(c, 0.3) },
        { x: X(c, -0.1), y: Y(c, -0.34) },
        { x: X(c, 0.36), y: Y(c, 0.2) },
      ]);
    case 'layer':
      return rounded(X(c, -0.36), Y(c, -0.34), c.u * 0.72, c.u * 0.68, c.u * 0.08);
    case 'cone':
      return poly([
        { x: X(c, -0.3), y: Y(c, -0.36) },
        { x: X(c, 0.3), y: Y(c, -0.36) },
        { x: X(c, 0.1), y: Y(c, 0.42) },
        { x: X(c, -0.1), y: Y(c, 0.42) },
      ]);
    case 'crescent':
      return curvePath([
        { x: X(c, -0.44), y: Y(c, 0.26) },
        { x: X(c, -0.2), y: Y(c, -0.3) },
        { x: X(c, 0.3), y: Y(c, -0.42) },
        { x: X(c, 0.44), y: Y(c, -0.24) },
        { x: X(c, 0.06), y: Y(c, -0.08) },
        { x: X(c, -0.3), y: Y(c, 0.36) },
      ]);
    case 'ring':
      return ring(X(c, 0), Y(c, 0), c.u * 0.4, c.u * 0.16);
    case 'twist':
      return `${curvePath([{ x: X(c, -0.4), y: Y(c, 0.1) }, { x: X(c, -0.12), y: Y(c, -0.26) }, { x: X(c, 0.16), y: Y(c, 0.12) }, { x: X(c, 0.42), y: Y(c, -0.24) }])} ${curvePath([{ x: X(c, -0.4), y: Y(c, 0.24) }, { x: X(c, -0.12), y: Y(c, -0.12) }, { x: X(c, 0.16), y: Y(c, 0.26) }, { x: X(c, 0.42), y: Y(c, -0.1) }])}`;
    case 'spiral':
      return curvePath(
        Array.from({ length: 26 }, (_, index) => {
          const t = index / 25;
          const angle = t * TAU * 2.4;
          return { x: X(c, Math.cos(angle) * (0.06 + t * 0.36)), y: Y(c, Math.sin(angle) * (0.06 + t * 0.36)) };
        })
      );
    case 'nest': {
      const parts: string[] = [];
      for (let index = 0; index < 8; index++) parts.push(ellipse(X(c, -0.3 + (index % 4) * 0.2), Y(c, -0.14 + Math.floor(index / 4) * 0.2), c.u * 0.2, c.u * 0.06, 0.3 + (index % 3) * 0.4));
      return parts.join(' ');
    }
    case 'star':
      return star(X(c, 0), Y(c, 0), c.u * 0.44, c.u * 0.18, 5);
    case 'sphere':
      return circle(X(c, 0), Y(c, 0), c.u * 0.34);
    case 'wide':
      return ellipse(X(c, 0), Y(c, 0.04), c.u * 0.46, c.u * 0.2);
    case 'tall':
      return rounded(X(c, -0.18), Y(c, -0.44), c.u * 0.36, c.u * 0.88, c.u * 0.1);
    case 'dome':
      return curvePath([{ x: X(c, -0.38), y: Y(c, 0.24) }, { x: X(c, -0.32), y: Y(c, -0.26) }, { x: X(c, 0), y: Y(c, -0.42) }, { x: X(c, 0.32), y: Y(c, -0.26) }, { x: X(c, 0.38), y: Y(c, 0.24) }]);
    default:
      return circle(X(c, 0), Y(c, 0.02), c.u * 0.36);
  }
}

function buildProduceSubject(c: SubjCtx, s: SubjectSpec) {
  const shape = subjTok(s.shape, 'round');
  const cut = subjTok(s.cut, 'none');
  const seeds = subjTok(s.seeds, 'none');
  const crown = subjTok(s.crown, 'none');
  const lobes = subjNum(s.lobes, shape === 'lobe' ? 3 : 4);
  const upright = shape !== 'crescent' && shape !== 'pod' && shape !== 'spike';
  subjPut(c, shape === 'cluster' ? 'cluster' : 'body', produceBody(c, shape, lobes), c.tone);
  subjPut(
    c,
    'highlight',
    ellipse(X(c, upright ? -0.14 : -0.1), Y(c, -0.14), c.u * 0.11, c.u * 0.07, -0.5),
    shade(c.tone, 0.34),
    0.65
  );
  subjPut(c, 'shade', ellipse(X(c, 0.14), Y(c, 0.16), c.u * 0.16, c.u * 0.1, 0.4), shade(c.tone, -0.16), 0.4);
  if (cut !== 'none') {
    const inner = shape === 'round' || shape === 'oval' || shape === 'wide' ? ellipse(X(c, 0.02), Y(c, 0), c.u * 0.28, c.u * 0.28) : poly([{ x: X(c, -0.3), y: Y(c, 0.24) }, { x: X(c, 0), y: Y(c, -0.3) }, { x: X(c, 0.32), y: Y(c, 0.2) }]);
    subjPut(c, 'cut face', inner, shade(c.tone, 0.42));
    subjPut(c, 'cut rim', shape === 'round' || shape === 'oval' ? ellipse(X(c, 0.02), Y(c, 0), c.u * 0.24, c.u * 0.24) : inner, c.accent, 0.5);
    if (seeds === 'row' || seeds === 'pith' || seeds === 'dot' || seeds === 'bead') {
      for (let index = 0; index < 8; index++) {
        const angle = (index / 8) * TAU;
        subjPut(c, 'seed', ellipse(X(c, 0.02 + Math.cos(angle) * 0.13), Y(c, Math.sin(angle) * 0.13), c.u * 0.028, c.u * 0.02, angle), shade(c.tone, -0.3));
      }
    }
    if (seeds === 'stone') subjPut(c, 'stone', ellipse(X(c, 0.02), Y(c, 0.02), c.u * 0.11, c.u * 0.09), shade(c.accent, -0.1));
    if (seeds === 'core') subjPut(c, 'core', poly([{ x: X(c, 0), y: Y(c, -0.12) }, { x: X(c, 0.06), y: Y(c, 0.1) }, { x: X(c, -0.06), y: Y(c, 0.1) }]), shade(c.tone, -0.25));
  } else if (seeds === 'dot' || seeds === 'bead') {
    for (let index = 0; index < 12; index++) subjPut(c, 'seed', circle(X(c, -0.28 + c.rng() * 0.56), Y(c, -0.28 + c.rng() * 0.56), c.u * 0.02), shade(c.tone, -0.3), 0.8);
  } else if (seeds === 'row') {
    for (let index = 0; index < 5; index++) subjPut(c, 'seed', ellipse(X(c, -0.02), Y(c, -0.24 + index * 0.12), c.u * 0.05, c.u * 0.032), shade(c.tone, -0.25), 0.85);
  }
  if (shape === 'ring') subjPut(c, 'glaze', ring(X(c, 0), Y(c, 0), c.u * 0.4, c.u * 0.24), c.accent, 0.85);
  if (subjFlag(s.score)) {
    for (let index = 0; index < 3; index++) subjInk(c, 'score', `M${n(X(c, -0.2 + index * 0.18))} ${n(Y(c, -0.26))}L${n(X(c, -0.1 + index * 0.18))} ${n(Y(c, -0.04))}`, 0.024, shade(c.tone, -0.35));
  }
  if (subjFlag(s.gills)) {
    for (let index = 0; index < 9; index++) subjInk(c, 'gill', `M${n(X(c, -0.32 + index * 0.08))} ${n(Y(c, 0.02))}L${n(X(c, -0.32 + index * 0.08))} ${n(Y(c, 0.14))}`, 0.018, shade(c.tone, -0.3));
    subjPut(c, 'stalk', rounded(X(c, -0.08), Y(c, 0.06), c.u * 0.16, c.u * 0.4, c.u * 0.06), shade(c.tone, 0.26));
  }
  switch (crown) {
    case 'stem':
      subjInk(c, 'stem', `M${n(X(c, 0))} ${n(Y(c, -0.36))}C${n(X(c, 0.02))} ${n(Y(c, -0.5))} ${n(X(c, -0.06))} ${n(Y(c, -0.56))} ${n(X(c, 0.04))} ${n(Y(c, -0.66))}`, 0.035, shade(c.tone, -0.4));
      break;
    case 'leaf':
      subjPut(c, 'leaf', leaf(X(c, 0.02), Y(c, -0.44), c.u * 0.3, c.u * 0.14, -0.9), c.accent);
      subjInk(c, 'leaf vein', `M${n(X(c, 0.04))} ${n(Y(c, -0.44))}L${n(X(c, 0.22))} ${n(Y(c, -0.6))}`, 0.016, shade(c.accent, -0.3));
      break;
    case 'calyx': {
      for (let index = 0; index < 5; index++) {
        const angle = -Math.PI / 2 + (index - 2) * 0.5;
        subjPut(c, 'calyx', poly([{ x: X(c, Math.cos(angle) * 0.04), y: Y(c, -0.34) }, { x: X(c, Math.cos(angle) * 0.2), y: Y(c, -0.34 + Math.sin(angle) * 0.16 - 0.06) }, { x: X(c, Math.cos(angle) * 0.08), y: Y(c, -0.3) }]), c.accent);
      }
      break;
    }
    case 'husk':
      [-1, 1].forEach((dir) => subjPut(c, dir > 0 ? 'husk right' : 'husk left', curvePath([{ x: X(c, 0), y: Y(c, 0.4) }, { x: X(c, dir * 0.3), y: Y(c, 0.1) }, { x: X(c, dir * 0.22), y: Y(c, -0.44) }, { x: X(c, dir * 0.06), y: Y(c, -0.1) }]), shade(c.accent, dir > 0 ? 0.1 : -0.06)));
      break;
    case 'tendril':
      subjInk(c, 'tendril', `M${n(X(c, 0))} ${n(Y(c, -0.36))}C${n(X(c, 0.18))} ${n(Y(c, -0.52))} ${n(X(c, -0.06))} ${n(Y(c, -0.6))} ${n(X(c, 0.16))} ${n(Y(c, -0.7))}`, 0.022, shade(c.accent, -0.1));
      subjPut(c, 'tendril leaf', leaf(X(c, 0.02), Y(c, -0.42), c.u * 0.2, c.u * 0.1, -1.2), c.accent);
      break;
    case 'cap':
      subjPut(c, 'cap', ellipse(X(c, 0), Y(c, -0.32), c.u * 0.18, c.u * 0.08), c.accent);
      for (let index = 0; index < 6; index++) subjPut(c, 'cap scale', poly([{ x: X(c, -0.16 + index * 0.06), y: Y(c, -0.34) }, { x: X(c, -0.13 + index * 0.06), y: Y(c, -0.44) }, { x: X(c, -0.1 + index * 0.06), y: Y(c, -0.34) }]), shade(c.accent, -0.12));
      break;
    case 'tuft':
      for (let index = 0; index < 5; index++) subjInk(c, 'tuft', `M${n(X(c, 0))} ${n(Y(c, -0.4))}L${n(X(c, -0.16 + index * 0.08))} ${n(Y(c, -0.62 - (index === 2 ? 0.06 : 0)))}`, 0.024, c.accent);
      break;
    case 'frond':
      for (let index = 0; index < 3; index++) {
        const dir = index - 1;
        subjPut(c, `frond ${index + 1}`, poly([{ x: X(c, dir * 0.02), y: Y(c, -0.38) }, { x: X(c, dir * 0.3), y: Y(c, -0.62) }, { x: X(c, dir * 0.12), y: Y(c, -0.66) }, { x: X(c, dir * 0.06), y: Y(c, -0.42) }]), c.accent);
        for (let rib = 1; rib < 4; rib++) subjInk(c, 'frond rib', `M${n(X(c, dir * (0.04 + rib * 0.05)))} ${n(Y(c, -0.42 - rib * 0.06))}L${n(X(c, dir * (0.02 + rib * 0.05)))} ${n(Y(c, -0.54 - rib * 0.04))}`, 0.014, shade(c.accent, -0.25));
      }
      break;
    case 'rosette':
      for (let index = 0; index < 6; index++) {
        const spread = (index - 2.5) * 0.36;
        const reach = 0.74 - Math.abs(index - 2.5) * 0.07;
        subjPut(
          c,
          'crown frond',
          leaf(X(c, spread * 0.34), Y(c, -0.4), c.u * reach, c.u * 0.12, -Math.PI / 2 + spread * 0.36),
          index % 2 ? c.accent : shade(c.accent, -0.18)
        );
      }
      subjPut(c, 'crown heart', ellipse(X(c, 0), Y(c, -0.4), c.u * 0.11, c.u * 0.05), shade(c.accent, -0.26));
      break;
    case 'awn':
    case 'spike':
      for (let index = 0; index < 7; index++) subjInk(c, 'awn', `M${n(X(c, -0.06 + (index % 4) * 0.04))} ${n(Y(c, -0.3 + index * 0.09))}L${n(X(c, -0.22))} ${n(Y(c, -0.36 + index * 0.09))}M${n(X(c, 0.06 + (index % 4) * 0.04))} ${n(Y(c, -0.3 + index * 0.09))}L${n(X(c, 0.22))} ${n(Y(c, -0.36 + index * 0.09))}`, 0.016, c.accent);
      break;
    default:
      break;
  }
  if (subjFlag(s.awns)) for (let index = 0; index < 6; index++) subjInk(c, 'awn', `M${n(X(c, -0.04 + index * 0.02))} ${n(Y(c, -0.34))}L${n(X(c, -0.3))} ${n(Y(c, -0.6 + index * 0.04))}M${n(X(c, 0.04 - index * 0.02))} ${n(Y(c, -0.34))}L${n(X(c, 0.3))} ${n(Y(c, -0.6 - index * 0.02))}`, 0.014, c.accent);
  if (subjFlag(s.ribs)) for (let index = 0; index < 4; index++) subjInk(c, 'rib', `M${n(X(c, -0.26 + index * 0.17))} ${n(Y(c, -0.3))}C${n(X(c, -0.3 + index * 0.17))} ${n(Y(c, 0))} ${n(X(c, -0.3 + index * 0.17))} ${n(Y(c, 0.06))} ${n(X(c, -0.26 + index * 0.17))} ${n(Y(c, 0.34))}`, 0.02, shade(c.tone, -0.3));
  subjectPattern(c, subjTok(s.pattern, 'none'), { x: 0, y: 0, rx: 0.3, ry: 0.3 }, 5);
}

function buildRootSubject(c: SubjCtx, s: SubjectSpec) {
  const shape = subjTok(s.shape, 'spike');
  const crown = subjTok(s.crown, 'leaf');
  subjPut(c, 'root', produceBody(c, shape, 3), c.tone);
    subjInk(c, 'root tip', `M${n(X(c, 0))} ${n(Y(c, 0.4))}C${n(X(c, 0.04))} ${n(Y(c, 0.6))} ${n(X(c, -0.04))} ${n(Y(c, 0.66))} ${n(X(c, 0.02))} ${n(Y(c, 0.76))}`, 0.028, shade(c.tone, -0.2));
  for (let index = 0; index < 4; index++) subjInk(c, 'root ring', `M${n(X(c, -0.12 + index * 0.02))} ${n(Y(c, -0.16 + index * 0.16))}L${n(X(c, 0.12 - index * 0.02))} ${n(Y(c, -0.14 + index * 0.16))}`, 0.016, shade(c.tone, -0.3));
  for (let index = 0; index < 5; index++) subjInk(c, 'root hair', `M${n(X(c, -0.08 + index * 0.04))} ${n(Y(c, 0.1 + index * 0.1))}L${n(X(c, -0.16 + index * 0.05))} ${n(Y(c, 0.2 + index * 0.1))}`, 0.014, shade(c.tone, -0.25));
  subjPut(c, 'crown', ellipse(X(c, 0), Y(c, -0.4), c.u * 0.12, c.u * 0.06), shade(c.tone, 0.2));
  if (crown === 'frond') {
    for (let index = 0; index < 5; index++) {
      const dir = -0.6 + index * 0.3;
      subjPut(c, `frond ${index + 1}`, poly([{ x: X(c, dir * 0.06), y: Y(c, -0.42) }, { x: X(c, dir * 0.7), y: Y(c, -0.86) }, { x: X(c, dir * 0.5), y: Y(c, -0.9) }, { x: X(c, dir * 0.14), y: Y(c, -0.46) }]), c.accent);
      for (let leafIndex = 0; leafIndex < 4; leafIndex++) subjPut(c, 'frond leaf', ellipse(X(c, dir * (0.2 + leafIndex * 0.14)), Y(c, -0.5 - leafIndex * 0.1), c.u * 0.05, c.u * 0.03, dir), shade(c.accent, 0.1));
    }
  } else {
    for (let index = 0; index < 4; index++) {
      const dir = index % 2 ? 1 : -1;
      subjPut(c, `leaf ${index + 1}`, leaf(X(c, dir * 0.04), Y(c, -0.42), c.u * 0.42, c.u * 0.14, dir * 0.5 - 1.57 + 1.57 * (index > 2 ? 1 : 0)), c.accent);
      subjInk(c, 'leaf vein', `M${n(X(c, dir * 0.04))} ${n(Y(c, -0.44))}L${n(X(c, dir * 0.34))} ${n(Y(c, -0.78))}`, 0.016, shade(c.accent, -0.28));
    }
  }
  if (subjFlag(s.cloves)) for (let index = 0; index < 3; index++) subjInk(c, 'clove seam', `M${n(X(c, -0.14 + index * 0.14))} ${n(Y(c, -0.3))}C${n(X(c, -0.16 + index * 0.15))} ${n(Y(c, 0))} ${n(X(c, -0.1 + index * 0.1))} ${n(Y(c, 0.14))} ${n(X(c, -0.12 + index * 0.13))} ${n(Y(c, 0.34))}`, 0.02, shade(c.accent, -0.2));
  if (subjFlag(s.layers)) for (let index = 0; index < 3; index++) subjInk(c, 'skin layer', ellipse(X(c, 0), Y(c, 0.02 - index * 0.02), c.u * (0.24 - index * 0.05), c.u * (0.3 - index * 0.05)), 0.018, shade(c.tone, -0.3));
}

/**
 * Prepared-dish forms. A cheeseburger, a penne bowl or a slice of cheesecake is
 * a stack of separate ingredients, so each layer becomes its own editable
 * element instead of one featureless slab.
 */
/** Flapjacks: a tapered disc stack, syrup over the crown, butter and berries. */
function goodFlapjacks(c: SubjCtx, s: SubjectSpec) {
  const w = 0.42;
  const layers = Math.max(2, subjNum(s.layers, 4));
  const crownY = 0.16;
  subjPut(c, 'plate', ellipse(X(c, 0), Y(c, crownY + 0.16), c.u * 0.56, c.u * 0.13), '#f7f3e8');
  subjPut(c, 'plate well', ellipse(X(c, 0), Y(c, crownY + 0.15), c.u * 0.44, c.u * 0.09), '#e9e2d2');
  for (let index = 0; index < layers; index++) {
    const y = crownY - index * 0.115;
    const r = w - index * 0.016;
    subjPut(c, `flapjack edge ${index + 1}`, ellipse(X(c, 0), Y(c, y + 0.034), c.u * r, c.u * 0.056), shade(c.tone, -0.26));
    subjPut(c, `flapjack ${index + 1}`, ellipse(X(c, 0), Y(c, y), c.u * r, c.u * 0.056), index % 2 ? shade(c.tone, 0.1) : c.tone);
  }
  subjPut(
    c,
    'syrup',
    curvePath([
      { x: X(c, -0.3), y: Y(c, crownY - (layers - 1) * 0.115 - 0.01) },
      { x: X(c, -0.14), y: Y(c, crownY - (layers - 1) * 0.115 - 0.06) },
      { x: X(c, 0.16), y: Y(c, crownY - (layers - 1) * 0.115 - 0.05) },
      { x: X(c, 0.3), y: Y(c, crownY - (layers - 1) * 0.115 + 0.01) },
      { x: X(c, 0.1), y: Y(c, crownY - (layers - 1) * 0.115 + 0.05) },
      { x: X(c, -0.12), y: Y(c, crownY - (layers - 1) * 0.115 + 0.045) },
    ]),
    c.accent,
    0.95
  );
  [-0.3, -0.02, 0.26].forEach((off, index) =>
    subjPut(
      c,
      `syrup drip ${index + 1}`,
      curvePath([
        { x: X(c, off - 0.04), y: Y(c, crownY - (layers - 1) * 0.115 + 0.02) },
        { x: X(c, off - 0.05), y: Y(c, crownY - (layers - 1) * 0.115 + 0.16 + index * 0.05) },
        { x: X(c, off + 0.04), y: Y(c, crownY - (layers - 1) * 0.115 + 0.13 + index * 0.05) },
        { x: X(c, off + 0.05), y: Y(c, crownY - (layers - 1) * 0.115 + 0.02) },
      ]),
      c.accent,
      0.92
    )
  );
  const butter = crownY - (layers - 1) * 0.115 - 0.06;
  subjPut(c, 'butter side', poly([
    { x: X(c, -0.05), y: Y(c, butter) },
    { x: X(c, 0.05), y: Y(c, butter - 0.02) },
    { x: X(c, 0.05), y: Y(c, butter + 0.05) },
    { x: X(c, -0.05), y: Y(c, butter + 0.07) },
  ]), '#e6bc55');
  subjPut(c, 'butter', poly([
    { x: X(c, -0.05), y: Y(c, butter) },
    { x: X(c, 0.02), y: Y(c, butter - 0.05) },
    { x: X(c, 0.09), y: Y(c, butter - 0.025) },
    { x: X(c, 0.05), y: Y(c, butter - 0.02) },
  ]), '#f7dd88');
  [[-0.24, 0.03], [0.2, 0.05], [0.08, 0.02]].forEach(([off, lift], index) => {
    const by = crownY - (layers - 1) * 0.115 - lift;
    subjPut(c, `berry ${index + 1}`, circle(X(c, off), Y(c, by), c.u * 0.042), index === 1 ? '#8a3a52' : '#4a2f4f');
    subjPut(c, `berry shine ${index + 1}`, circle(X(c, off - 0.014), Y(c, by - 0.016), c.u * 0.012), '#ffffff', 0.7);
  });
  subjPut(c, 'mint', curvePath([
    { x: X(c, 0.12), y: Y(c, crownY - (layers - 1) * 0.115 - 0.06) },
    { x: X(c, 0.2), y: Y(c, crownY - (layers - 1) * 0.115 - 0.12) },
    { x: X(c, 0.26), y: Y(c, crownY - (layers - 1) * 0.115 - 0.05) },
  ]), '#5f8f52');
}

function goodStack(c: SubjCtx, s: SubjectSpec) {
  if (subjTok(s.lid, '') === 'syrup') return goodFlapjacks(c, s);
  const w = 0.44;
  const layers = Math.max(2, subjNum(s.layers, 3));
  const mids: number[] = [];
  let cursor = 0.34;
  for (const h of [0.16, ...Array.from({ length: layers }, () => 0.1), 0.22]) {
    mids.push(cursor - h / 2);
    cursor -= h;
  }
  subjPut(c, 'bun base', rounded(X(c, -w), Y(c, mids[0] - 0.08), c.u * w * 2, c.u * 0.16, c.u * 0.06), shade(c.accent, -0.08));
  for (let index = 0; index < layers; index++) {
    const mid = mids[index + 1];
    if (index % 3 === 0) subjPut(c, `patty ${index + 1}`, rounded(X(c, -w - 0.03), Y(c, mid - 0.05), c.u * (w + 0.03) * 2, c.u * 0.1, c.u * 0.05), c.tone);
    else if (index % 3 === 1)
      subjPut(
        c,
        `cheese ${index + 1}`,
        poly([
          { x: X(c, -w - 0.04), y: Y(c, mid - 0.04) },
          { x: X(c, -w * 0.5), y: Y(c, mid - 0.05) },
          { x: X(c, 0), y: Y(c, mid + 0.05) },
          { x: X(c, w * 0.5), y: Y(c, mid - 0.05) },
          { x: X(c, w + 0.04), y: Y(c, mid - 0.04) },
          { x: X(c, w + 0.04), y: Y(c, mid + 0.04) },
          { x: X(c, -w - 0.04), y: Y(c, mid + 0.04) },
        ]),
        '#f0c14b'
      );
    else
      subjPut(
        c,
        `greens ${index + 1}`,
        curvePath([
          { x: X(c, -w - 0.05), y: Y(c, mid) },
          { x: X(c, -w * 0.55), y: Y(c, mid - 0.07) },
          { x: X(c, 0), y: Y(c, mid + 0.01) },
          { x: X(c, w * 0.55), y: Y(c, mid - 0.07) },
          { x: X(c, w + 0.05), y: Y(c, mid) },
          { x: X(c, w * 0.5), y: Y(c, mid + 0.06) },
          { x: X(c, -w * 0.5), y: Y(c, mid + 0.06) },
        ]),
        '#7fa856'
      );
  }
  const top = mids[layers + 1];
  subjPut(
    c,
    'bun top',
    curvePath([
      { x: X(c, -w), y: Y(c, top + 0.09) },
      { x: X(c, -w * 0.88), y: Y(c, top - 0.07) },
      { x: X(c, 0), y: Y(c, top - 0.13) },
      { x: X(c, w * 0.88), y: Y(c, top - 0.07) },
      { x: X(c, w), y: Y(c, top + 0.09) },
    ]),
    shade(c.accent, 0.1)
  );
  for (let index = 0; index < 7; index++) subjPut(c, `sesame ${index + 1}`, ellipse(X(c, -0.28 + index * 0.093), Y(c, top - 0.05 + (index % 2) * 0.045), c.u * 0.026, c.u * 0.015, 0.3), '#f6efdc');
  subjPut(c, 'bun shine', ellipse(X(c, -0.1), Y(c, top - 0.08), c.u * 0.13, c.u * 0.028, -0.12), '#ffffff', 0.3);
  if (subjTok(s.garnish, '') === 'drip' || subjFlag(s.drip))
    [0.3, -0.26].forEach((off, index) => subjPut(c, index ? 'drip left' : 'drip right', curvePath([{ x: X(c, off), y: Y(c, mids[1] + 0.04) }, { x: X(c, off + 0.05), y: Y(c, mids[1] + 0.2) }, { x: X(c, off - 0.04), y: Y(c, mids[1] + 0.16) }]), '#e8842f', 0.9));
}

function goodRoll(c: SubjCtx, s: SubjectSpec) {
  if (subjTok(s.shape, '') === 'cone' || subjTok(s.crown, '') === 'wrap') {
    subjPut(
      c,
      'wrap',
      poly([
        { x: X(c, -0.36), y: Y(c, -0.44) },
        { x: X(c, 0.36), y: Y(c, -0.38) },
        { x: X(c, 0.12), y: Y(c, 0.5) },
        { x: X(c, -0.12), y: Y(c, 0.48) },
      ]),
      c.tone
    );
    subjInk(c, 'wrap seam', `M${n(X(c, 0))} ${n(Y(c, -0.4))}L${n(X(c, 0.02))} ${n(Y(c, 0.48))}`, 0.02, shade(c.tone, -0.3));
    for (let index = 0; index < 5; index++) subjPut(c, `filling ${index + 1}`, circle(X(c, -0.24 + index * 0.12), Y(c, -0.44 + (index % 2) * 0.06), c.u * 0.075), index % 2 ? c.accent : shade(c.tone, 0.34));
    subjPut(c, 'wrap tip', poly([{ x: X(c, -0.12), y: Y(c, 0.48) }, { x: X(c, 0.12), y: Y(c, 0.5) }, { x: X(c, 0.02), y: Y(c, 0.66) }]), shade(c.tone, -0.16));
    return;
  }
  if (subjTok(s.shape, '') === 'wrap') {
    subjPut(c, 'pita pocket', curvePath([
      { x: X(c, -0.44), y: Y(c, 0.14) },
      { x: X(c, -0.38), y: Y(c, -0.22) },
      { x: X(c, -0.04), y: Y(c, -0.36) },
      { x: X(c, 0.34), y: Y(c, -0.22) },
      { x: X(c, 0.44), y: Y(c, 0.16) },
      { x: X(c, 0), y: Y(c, 0.32) },
    ]), shade(c.accent, 0.26));
    subjPut(c, 'pita fold', curvePath([
      { x: X(c, -0.34), y: Y(c, -0.08) },
      { x: X(c, -0.04), y: Y(c, -0.22) },
      { x: X(c, 0.3), y: Y(c, -0.08) },
      { x: X(c, 0), y: Y(c, 0.04) },
    ]), shade(c.accent, -0.1));
    for (let index = 0; index < 5; index++)
      subjPut(
        c,
        `meat shaving ${index + 1}`,
        poly([
          { x: X(c, -0.3 + index * 0.15), y: Y(c, -0.1 - (index % 2) * 0.08) },
          { x: X(c, -0.19 + index * 0.15), y: Y(c, -0.25 - (index % 2) * 0.05) },
          { x: X(c, -0.1 + index * 0.15), y: Y(c, -0.08 - (index % 2) * 0.06) },
        ]),
        index % 2 ? c.tone : shade(c.tone, -0.14)
      );
    for (let index = 0; index < 3; index++)
      subjPut(c, `tomato ${index + 1}`, circle(X(c, -0.2 + index * 0.2), Y(c, -0.29 - (index % 2) * 0.05), c.u * 0.055), '#c8503f');
    subjPut(c, 'lettuce frill', curvePath([
      { x: X(c, -0.34), y: Y(c, -0.3) },
      { x: X(c, -0.16), y: Y(c, -0.44) },
      { x: X(c, 0.06), y: Y(c, -0.32) },
      { x: X(c, 0.26), y: Y(c, -0.46) },
      { x: X(c, 0.36), y: Y(c, -0.28) },
      { x: X(c, 0), y: Y(c, -0.2) },
    ]), '#7fa856', 0.92);
    subjInk(c, 'skewer', `M${n(X(c, 0.08))} ${n(Y(c, -0.58))}L${n(X(c, 0.02))} ${n(Y(c, 0.12))}`, 0.016, shade(c.tone, -0.4));
    return;
  }
  const pieces = Math.max(2, subjNum(s.layers, 3));
  if (subjTok(s.lid, '') === 'board' || subjTok(s.lid, '') === 'plate') subjPut(c, 'board', ellipse(X(c, 0), Y(c, 0.34), c.u * 0.56, c.u * 0.12), shade(c.tone, 0.42), 0.9);
  for (let index = 0; index < pieces; index++) {
    const off = -0.34 + (index * 0.68) / (pieces - 1);
    subjPut(c, `roll ${index + 1}`, ellipse(X(c, off), Y(c, 0.04), c.u * 0.18, c.u * 0.2), c.tone);
    subjPut(c, `roll grain ${index + 1}`, ellipse(X(c, off), Y(c, 0.04), c.u * 0.14, c.u * 0.16), shade(c.tone, 0.44));
    subjPut(c, `roll filling ${index + 1}`, circle(X(c, off), Y(c, 0.02), c.u * 0.07), c.accent);
    subjInk(c, `roll band ${index + 1}`, `M${n(X(c, off - 0.17))} ${n(Y(c, -0.06))}L${n(X(c, off + 0.17))} ${n(Y(c, -0.06))}`, 0.026, shade(c.tone, -0.4));
  }
  subjPut(c, 'garnish', leaf(X(c, 0.34), Y(c, -0.3), c.u * 0.24, c.u * 0.1, -1.1), '#7fa856');
}

function goodTangle(c: SubjCtx, s: SubjectSpec) {
  const lid = subjTok(s.lid, '');
  const inBowl = lid === 'bowl' || lid === 'pot' || lid === 'pan';
  const rimY = 0.06;
  if (inBowl) {
    subjPut(
      c,
      lid === 'pot' ? 'pot' : 'bowl',
      curvePath([
        { x: X(c, -0.48), y: Y(c, rimY) },
        { x: X(c, -0.38), y: Y(c, 0.4) },
        { x: X(c, 0), y: Y(c, 0.52) },
        { x: X(c, 0.38), y: Y(c, 0.4) },
        { x: X(c, 0.48), y: Y(c, rimY) },
      ]),
      shade(c.accent, -0.04)
    );
    subjPut(c, 'bowl rim', ellipse(X(c, 0), Y(c, rimY), c.u * 0.48, c.u * 0.11), shade(c.accent, 0.18));
    subjPut(c, 'broth', ellipse(X(c, 0), Y(c, rimY), c.u * 0.42, c.u * 0.085), shade(c.tone, -0.34));
  }
  const top = inBowl ? rimY : -0.04;
  // Noodles sit in the broth, not above it: five shallow arcs across the rim.
  for (let index = 0; index < 5; index++) {
    const off = top - 0.05 + index * 0.024;
    subjInk(c, `strand ${index + 1}`, `M${n(X(c, -0.36))} ${n(Y(c, off))}C${n(X(c, -0.12))} ${n(Y(c, off - 0.05))} ${n(X(c, 0.12))} ${n(Y(c, off + 0.05))} ${n(X(c, 0.36))} ${n(Y(c, off))}`, 0.026, index % 2 ? shade(c.tone, 0.34) : shade(c.tone, 0.18));
  }
  if (inBowl) {
    subjPut(c, 'egg white', ellipse(X(c, -0.22), Y(c, top - 0.07), c.u * 0.11, c.u * 0.085, -0.2), '#f7f3e8');
    subjPut(c, 'egg yolk', ellipse(X(c, -0.22), Y(c, top - 0.07), c.u * 0.055, c.u * 0.045, -0.2), '#e8a23a');
    subjPut(
      c,
      'nori',
      poly([
        { x: X(c, 0.14), y: Y(c, top - 0.18) },
        { x: X(c, 0.34), y: Y(c, top - 0.13) },
        { x: X(c, 0.3), y: Y(c, top + 0.04) },
        { x: X(c, 0.1), y: Y(c, top) },
      ]),
      '#2f3b33'
    );
    [[-0.02, 0.02], [0.06, -0.01], [0.18, 0.06]].forEach(([off, lift], index) =>
      subjPut(c, `scallion ${index + 1}`, circle(X(c, off), Y(c, top - 0.04 + lift), c.u * 0.022), '#7fa856')
    );
  } else {
    for (let index = 0; index < 5; index++) subjPut(c, `sauce ${index + 1}`, ellipse(X(c, -0.26 + index * 0.13), Y(c, -0.3 + (index % 2) * 0.12), c.u * 0.06, c.u * 0.04, 0.4), c.accent, 0.85);
    subjPut(c, 'herb', leaf(X(c, 0.22), Y(c, -0.34), c.u * 0.2, c.u * 0.08, -1.2), '#7fa856');
  }
  if (subjFlag(s.steam) || subjTok(s.garnish, '') === 'steam')
    for (let index = 0; index < 3; index++) subjInk(c, `steam ${index + 1}`, `M${n(X(c, -0.16 + index * 0.16))} ${n(Y(c, top - 0.24))}C${n(X(c, -0.24 + index * 0.16))} ${n(Y(c, top - 0.42))} ${n(X(c, -0.08 + index * 0.16))} ${n(Y(c, top - 0.5))} ${n(X(c, -0.18 + index * 0.16))} ${n(Y(c, top - 0.66))}`, 0.024, shade(c.tone, 0.6), 0.7);
}

function goodPie(c: SubjCtx, s: SubjectSpec) {
  subjPut(c, 'crust', ellipse(X(c, 0), Y(c, 0.06), c.u * 0.5, c.u * 0.42), shade(c.accent, -0.04));
  subjPut(c, 'base', ellipse(X(c, 0), Y(c, 0.04), c.u * 0.42, c.u * 0.34), c.tone);
  for (let index = 0; index < 12; index++) {
    const angle = (index / 12) * TAU;
    subjPut(c, `crimp ${index + 1}`, poly([
      { x: X(c, Math.cos(angle) * 0.44), y: Y(c, 0.05 + Math.sin(angle) * 0.37) },
      { x: X(c, Math.cos(angle + 0.2) * 0.52), y: Y(c, 0.05 + Math.sin(angle + 0.2) * 0.44) },
      { x: X(c, Math.cos(angle + 0.4) * 0.44), y: Y(c, 0.05 + Math.sin(angle + 0.4) * 0.37) },
    ]), shade(c.accent, 0.12));
  }
  for (let index = 0; index < 6; index++) {
    const angle = 0.4 + (index / 6) * TAU;
    subjPut(c, `topping ${index + 1}`, circle(X(c, Math.cos(angle) * 0.24), Y(c, 0.04 + Math.sin(angle) * 0.2), c.u * 0.06), index % 2 ? c.accent : shade(c.tone, -0.24));
  }
  if (subjTok(s.cut, '') !== 'none')
    for (let index = 0; index < 3; index++) {
      const angle = (index / 3) * Math.PI;
      subjInk(c, `cut ${index + 1}`, `M${n(X(c, Math.cos(angle) * 0.4))} ${n(Y(c, 0.04 + Math.sin(angle) * 0.32))}L${n(X(c, -Math.cos(angle) * 0.4))} ${n(Y(c, 0.04 - Math.sin(angle) * 0.32))}`, 0.02, shade(c.tone, -0.4));
    }
}

function goodTier(c: SubjCtx, s: SubjectSpec) {
  subjPut(
    c,
    'liner',
    poly([
      { x: X(c, -0.3), y: Y(c, -0.04) },
      { x: X(c, 0.3), y: Y(c, -0.04) },
      { x: X(c, 0.22), y: Y(c, 0.42) },
      { x: X(c, -0.22), y: Y(c, 0.42) },
    ]),
    shade(c.accent, -0.06)
  );
  for (let index = 0; index < 6; index++) subjInk(c, `pleat ${index + 1}`, `M${n(X(c, -0.25 + index * 0.1))} ${n(Y(c, -0.02))}L${n(X(c, -0.18 + index * 0.073))} ${n(Y(c, 0.4))}`, 0.016, shade(c.tone, -0.24));
  subjPut(
    c,
    'frosting base',
    curvePath([
      { x: X(c, -0.33), y: Y(c, -0.04) },
      { x: X(c, -0.27), y: Y(c, -0.2) },
      { x: X(c, 0), y: Y(c, -0.26) },
      { x: X(c, 0.27), y: Y(c, -0.2) },
      { x: X(c, 0.33), y: Y(c, -0.04) },
    ]),
    c.tone
  );
  subjPut(
    c,
    'frosting swirl',
    curvePath([
      { x: X(c, -0.21), y: Y(c, -0.2) },
      { x: X(c, -0.15), y: Y(c, -0.38) },
      { x: X(c, 0.12), y: Y(c, -0.42) },
      { x: X(c, 0.21), y: Y(c, -0.24) },
    ]),
    shade(c.tone, 0.22)
  );
  subjPut(c, 'frosting peak', poly([{ x: X(c, -0.06), y: Y(c, -0.4) }, { x: X(c, 0.03), y: Y(c, -0.62) }, { x: X(c, 0.13), y: Y(c, -0.38) }]), shade(c.tone, 0.38));
  const garnish = subjTok(s.garnish, 'cherry');
  if (garnish === 'cherry') {
    subjPut(c, 'cherry', circle(X(c, 0.03), Y(c, -0.66), c.u * 0.075), '#c8342f');
    subjInk(c, 'cherry stem', `M${n(X(c, 0.03))} ${n(Y(c, -0.72))}C${n(X(c, 0.12))} ${n(Y(c, -0.86))} ${n(X(c, -0.02))} ${n(Y(c, -0.9))} ${n(X(c, 0.08))} ${n(Y(c, -0.96))}`, 0.02, shade(c.tone, -0.3));
  }
  if (garnish === 'sprinkle') for (let index = 0; index < 9; index++) subjPut(c, `sprinkle ${index + 1}`, rounded(X(c, -0.24 + c.rng() * 0.48), Y(c, -0.44 + c.rng() * 0.3), c.u * 0.032, c.u * 0.014, c.u * 0.007), index % 2 ? c.accent : shade(c.tone, 0.5));
  for (let index = 0; index < 3; index++) subjPut(c, `crumb ${index + 1}`, circle(X(c, -0.42 + index * 0.42), Y(c, 0.48), c.u * 0.022), shade(c.tone, -0.1), 0.9);
}

function goodWedge(c: SubjCtx, s: SubjectSpec) {
  if (subjTok(s.shape, '') === 'half') {
    subjPut(
      c,
      'wheel half',
      curvePath([
        { x: X(c, -0.44), y: Y(c, 0.2) },
        { x: X(c, -0.36), y: Y(c, -0.16) },
        { x: X(c, 0), y: Y(c, -0.3) },
        { x: X(c, 0.36), y: Y(c, -0.16) },
        { x: X(c, 0.44), y: Y(c, 0.2) },
      ]),
      c.tone
    );
    subjPut(c, 'rind arc', ellipse(X(c, 0), Y(c, 0.2), c.u * 0.44, c.u * 0.1), shade(c.accent, -0.04));
    subjPut(c, 'melt pool', ellipse(X(c, 0.06), Y(c, -0.06), c.u * 0.24, c.u * 0.14), shade(c.tone, 0.3), 0.9);
    for (let index = 0; index < 4; index++)
      subjInk(c, `melt drip ${index + 1}`, `M${n(X(c, -0.14 + index * 0.14))} ${n(Y(c, 0.04))}C${n(X(c, -0.16 + index * 0.14))} ${n(Y(c, 0.2))} ${n(X(c, -0.1 + index * 0.14))} ${n(Y(c, 0.26))} ${n(X(c, -0.13 + index * 0.14))} ${n(Y(c, 0.38))}`, 0.026, shade(c.tone, 0.4));
    subjInk(c, 'scraper edge', `M${n(X(c, -0.46))} ${n(Y(c, 0.3))}L${n(X(c, 0.46))} ${n(Y(c, 0.3))}`, 0.03, shade(c.accent, -0.3));
    subjPut(c, 'pan handle', rounded(X(c, 0.42), Y(c, 0.24), c.u * 0.24, c.u * 0.08, c.u * 0.03), shade(c.accent, -0.12));
    return;
  }
  subjPut(
    c,
    'wedge face',
    poly([
      { x: X(c, -0.34), y: Y(c, 0.3) },
      { x: X(c, 0.34), y: Y(c, 0.3) },
      { x: X(c, 0.08), y: Y(c, -0.4) },
      { x: X(c, -0.1), y: Y(c, -0.38) },
    ]),
    c.tone
  );
  subjPut(
    c,
    'wedge side',
    poly([
      { x: X(c, 0.34), y: Y(c, 0.3) },
      { x: X(c, 0.48), y: Y(c, 0.2) },
      { x: X(c, 0.22), y: Y(c, -0.34) },
      { x: X(c, 0.08), y: Y(c, -0.4) },
    ]),
    shade(c.tone, -0.18)
  );
  subjPut(c, 'crust band', poly([
    { x: X(c, -0.34), y: Y(c, 0.3) },
    { x: X(c, 0.34), y: Y(c, 0.3) },
    { x: X(c, 0.48), y: Y(c, 0.2) },
    { x: X(c, 0.44), y: Y(c, 0.1) },
    { x: X(c, -0.3), y: Y(c, 0.12) },
  ]), shade(c.accent, 0.08));
  for (let index = 0; index < 2; index++)
    subjInk(c, `layer ${index + 1}`, `M${n(X(c, -0.28 + index * 0.03))} ${n(Y(c, 0.14 - index * 0.16))}L${n(X(c, 0.3 + index * 0.03))} ${n(Y(c, 0.14 - index * 0.16))}`, 0.02, shade(c.tone, 0.4));
  const eyes = Math.max(0, subjNum(s.layers, 3));
  for (let index = 0; index < eyes; index++)
    subjPut(c, `eye pocket ${index + 1}`, ellipse(X(c, -0.2 + ((index * 0.42) % 0.44)), Y(c, 0.08 - Math.floor(index / 3) * 0.2 - (index % 3) * 0.02), c.u * 0.05, c.u * 0.036, 0.3), shade(c.tone, -0.22), 0.85);
  for (let index = 0; index < 4; index++)
    subjPut(c, `crystal ${index + 1}`, diamond(X(c, -0.2 + index * 0.14), Y(c, -0.14 - (index % 2) * 0.1), c.u * 0.022, c.u * 0.032), '#f6f2e6', 0.8);
  subjPut(c, 'tip', poly([{ x: X(c, -0.1), y: Y(c, -0.38) }, { x: X(c, 0.08), y: Y(c, -0.4) }, { x: X(c, 0.02), y: Y(c, -0.54) }]), shade(c.tone, 0.3));
}

function goodPacket(c: SubjCtx, _s: SubjectSpec) {
  subjPut(c, 'packet', rounded(X(c, -0.3), Y(c, -0.36), c.u * 0.6, c.u * 0.76, c.u * 0.05), c.tone);
  subjPut(c, 'packet fold', poly([
    { x: X(c, -0.3), y: Y(c, -0.3) },
    { x: X(c, 0.3), y: Y(c, -0.3) },
    { x: X(c, 0.26), y: Y(c, -0.14) },
    { x: X(c, -0.26), y: Y(c, -0.14) },
  ]), shade(c.tone, -0.14));
  subjPut(c, 'packet crest', poly([
    { x: X(c, -0.26), y: Y(c, -0.36) },
    { x: X(c, 0.26), y: Y(c, -0.36) },
    { x: X(c, 0.2), y: Y(c, -0.48) },
    { x: X(c, -0.2), y: Y(c, -0.48) },
  ]), shade(c.tone, 0.2));
  subjPut(c, 'label', rounded(X(c, -0.19), Y(c, 0.02), c.u * 0.38, c.u * 0.26, c.u * 0.03), c.accent, 0.92);
  subjInk(c, 'label rule', `M${n(X(c, -0.12))} ${n(Y(c, 0.14))}L${n(X(c, 0.12))} ${n(Y(c, 0.14))}`, 0.02, shade(c.tone, -0.3));
  for (let index = 0; index < 5; index++) subjPut(c, `grain ${index + 1}`, ellipse(X(c, -0.36 + index * 0.18), Y(c, 0.48 + (index % 2) * 0.04), c.u * 0.035, c.u * 0.024, 0.4), shade(c.tone, 0.3), 0.9);
}

function goodJarred(c: SubjCtx, s: SubjectSpec) {
  subjPut(c, 'jar', rounded(X(c, -0.28), Y(c, -0.28), c.u * 0.56, c.u * 0.68, c.u * 0.09), shade(c.tone, 0.36), 0.6);
  subjPut(c, 'contents', rounded(X(c, -0.24), Y(c, -0.04), c.u * 0.48, c.u * 0.4, c.u * 0.06), c.tone);
  subjPut(c, 'lid', rounded(X(c, -0.3), Y(c, -0.42), c.u * 0.6, c.u * 0.16, c.u * 0.04), shade(c.accent, -0.08));
  for (let index = 0; index < 4; index++) subjInk(c, `lid grip ${index + 1}`, `M${n(X(c, -0.22 + index * 0.15))} ${n(Y(c, -0.4))}L${n(X(c, -0.22 + index * 0.15))} ${n(Y(c, -0.28))}`, 0.018, shade(c.accent, -0.24));
  subjPut(c, 'label', rounded(X(c, -0.2), Y(c, 0.06), c.u * 0.4, c.u * 0.22, c.u * 0.03), c.accent, 0.9);
  subjPut(c, 'jar shine', rounded(X(c, -0.22), Y(c, -0.2), c.u * 0.06, c.u * 0.42, c.u * 0.03), '#ffffff', 0.32);
  if (subjTok(s.garnish, '') === 'spoon' || subjFlag(s.handle)) subjInk(c, 'spoon', `M${n(X(c, 0.3))} ${n(Y(c, -0.5))}L${n(X(c, 0.44))} ${n(Y(c, 0.2))}`, 0.03, shade(c.tone, -0.2));
  if (subjTok(s.garnish, '') === 'drip') subjPut(c, 'drip', curvePath([{ x: X(c, 0.2), y: Y(c, -0.26) }, { x: X(c, 0.28), y: Y(c, -0.04) }, { x: X(c, 0.14), y: Y(c, -0.1) }]), shade(c.tone, 0.2), 0.9);
}

function goodTool(c: SubjCtx, s: SubjectSpec) {
  const head = subjTok(s.shape, 'blade');
  subjInk(c, 'handle', `M${n(X(c, -0.14))} ${n(Y(c, 0.12))}L${n(X(c, -0.46))} ${n(Y(c, 0.46))}`, 0.07, shade(c.accent, -0.05));
  subjPut(c, 'handle grip', rounded(X(c, -0.52), Y(c, 0.34), c.u * 0.2, c.u * 0.16, c.u * 0.06), c.accent);
  subjPut(c, 'shaft', poly([
    { x: X(c, -0.18), y: Y(c, 0.06) },
    { x: X(c, -0.1), y: Y(c, -0.02) },
    { x: X(c, 0.02), y: Y(c, 0.08) },
    { x: X(c, -0.06), y: Y(c, 0.16) },
  ]), shade(c.tone, 0.2));
  if (head === 'loop') {
    for (let index = 0; index < 5; index++)
      subjInk(c, `wire ${index + 1}`, `M${n(X(c, 0.02))} ${n(Y(c, 0.04))}C${n(X(c, -0.1 + index * 0.12))} ${n(Y(c, -0.4))} ${n(X(c, 0.1 + index * 0.14))} ${n(Y(c, -0.72))} ${n(X(c, 0.34))} ${n(Y(c, -0.54))}`, 0.022, shade(c.tone, -0.1));
    subjInk(c, 'hoop edge', `M${n(X(c, 0.02))} ${n(Y(c, 0.04))}C${n(X(c, 0.3))} ${n(Y(c, -0.2))} ${n(X(c, 0.44))} ${n(Y(c, -0.5))} ${n(X(c, 0.34))} ${n(Y(c, -0.56))}`, 0.026, c.tone);
    return;
  }
  if (head === 'bristle') {
    subjPut(c, 'ferrule', rounded(X(c, 0.02), Y(c, -0.16), c.u * 0.24, c.u * 0.12, c.u * 0.02), shade(c.tone, 0.3));
    for (let index = 0; index < 7; index++) subjInk(c, `bristle ${index + 1}`, `M${n(X(c, 0.05 + index * 0.03))} ${n(Y(c, -0.14))}L${n(X(c, 0.02 + index * 0.036))} ${n(Y(c, -0.46))}`, 0.02, index % 2 ? c.accent : shade(c.tone, -0.1));
    return;
  }
  if (head === 'mesh') {
    subjPut(c, 'bowl', curvePath([{ x: X(c, 0.02), y: Y(c, -0.1) }, { x: X(c, 0.18), y: Y(c, -0.44) }, { x: X(c, 0.46), y: Y(c, -0.3) }, { x: X(c, 0.34), y: Y(c, 0.02) }]), shade(c.tone, 0.24), 0.8);
    for (let index = 0; index < 4; index++) subjInk(c, `mesh ${index + 1}`, `M${n(X(c, 0.06 + index * 0.08))} ${n(Y(c, -0.06))}L${n(X(c, 0.16 + index * 0.08))} ${n(Y(c, -0.4))}M${n(X(c, 0.04))} ${n(Y(c, -0.12 + index * 0.04))}L${n(X(c, 0.4))} ${n(Y(c, -0.32 + index * 0.06))}`, 0.014, shade(c.tone, -0.2));
    return;
  }
  if (head === 'pan') {
    subjPut(c, 'pan', ellipse(X(c, 0.24), Y(c, -0.22), c.u * 0.3, c.u * 0.22, -0.5), shade(c.tone, 0.1));
    subjPut(c, 'pan well', ellipse(X(c, 0.24), Y(c, -0.22), c.u * 0.23, c.u * 0.16, -0.5), shade(c.tone, -0.2));
    return;
  }
  if (head === 'bowl') {
    subjPut(c, 'spoon bowl', ellipse(X(c, 0.24), Y(c, -0.24), c.u * 0.2, c.u * 0.26, -0.6), shade(c.tone, 0.16));
    subjPut(c, 'spoon well', ellipse(X(c, 0.24), Y(c, -0.24), c.u * 0.14, c.u * 0.19, -0.6), shade(c.tone, -0.14));
    return;
  }
  subjPut(c, 'blade', poly([
    { x: X(c, -0.02), y: Y(c, 0.06) },
    { x: X(c, 0.24), y: Y(c, -0.44) },
    { x: X(c, 0.44), y: Y(c, -0.34) },
    { x: X(c, 0.16), y: Y(c, 0.16) },
  ]), shade(c.tone, 0.28));
  subjInk(c, 'blade edge', `M${n(X(c, 0.24))} ${n(Y(c, -0.44))}L${n(X(c, 0.44))} ${n(Y(c, -0.34))}`, 0.026, shade(c.tone, -0.3));
}

function goodPlatter(c: SubjCtx, s: SubjectSpec) {
  const shape = subjTok(s.shape, 'board');
  const pleated = subjTok(s.pattern, '') === 'pleat';
  const dish = (y: number, rx: number, ry: number, tone: string) =>
    subjPut(c, 'dish', ellipse(X(c, 0), Y(c, y), c.u * rx, c.u * ry), tone, 0.95);

  if (pleated) {
    const basket = subjTok(s.lid, '') === 'basket';
    const crescent = (off: number, lift: number, tilt: number, tone: string) => {
      subjPut(
        c,
        'dumpling body',
        curvePath([
          { x: X(c, off - 0.24), y: Y(c, lift + 0.08) },
          { x: X(c, off - 0.18), y: Y(c, lift - 0.06 + tilt * 0.04) },
          { x: X(c, off), y: Y(c, lift - 0.14) },
          { x: X(c, off + 0.18), y: Y(c, lift - 0.06 - tilt * 0.04) },
          { x: X(c, off + 0.24), y: Y(c, lift + 0.08) },
          { x: X(c, off), y: Y(c, lift + 0.14) },
        ]),
        tone
      );
      for (let pin = 0; pin < 5; pin++)
        subjInk(
          c,
          'dumpling pleat',
          `M${n(X(c, off - 0.16 + pin * 0.08))} ${n(Y(c, lift - 0.13 + Math.abs(pin - 2) * 0.02))}Q${n(X(c, off - 0.14 + pin * 0.08))} ${n(Y(c, lift - 0.02))} ${n(X(c, off - 0.17 + pin * 0.08))} ${n(Y(c, lift + 0.06))}`,
          0.016,
          shade(tone, -0.3)
        );
      subjPut(c, 'dumpling foot', ellipse(X(c, off), Y(c, lift + 0.1), c.u * 0.2, c.u * 0.04), shade(tone, -0.16), 0.7);
    };
    if (basket) {
      subjPut(c, 'steamer wall', rounded(X(c, -0.5), Y(c, -0.12), c.u * 1.0, c.u * 0.46, c.u * 0.1), shade(c.accent, -0.12));
      subjPut(c, 'steamer rim', ellipse(X(c, 0), Y(c, -0.12), c.u * 0.5, c.u * 0.16), shade(c.accent, 0.14));
      subjPut(c, 'steamer floor', ellipse(X(c, 0), Y(c, -0.12), c.u * 0.44, c.u * 0.12), shade(c.tone, 0.42));
      for (let index = 0; index < 7; index++)
        subjInk(
          c,
          'steamer weave',
          `M${n(X(c, -0.42 + index * 0.14))} ${n(Y(c, 0.3))}L${n(X(c, -0.36 + index * 0.12))} ${n(Y(c, 0.02))}`,
          0.018,
          shade(c.accent, -0.3)
        );
      crescent(-0.2, -0.16, -1, c.tone);
      crescent(0.2, -0.14, 1, shade(c.tone, 0.12));
      crescent(0, -0.02, 0, shade(c.tone, -0.06));
      return;
    }
    dish(0.26, 0.52, 0.16, shade(c.accent, 0.2));
    crescent(-0.26, 0.02, -1, c.tone);
    crescent(0.26, 0.02, 1, shade(c.tone, 0.12));
    crescent(0, -0.14, 0, shade(c.tone, -0.06));
    subjPut(c, 'chopstick', rounded(X(c, 0.3), Y(c, -0.44), c.u * 0.5, c.u * 0.035, c.u * 0.016), shade(c.accent, -0.2));
    subjPut(c, 'chopstick pair', rounded(X(c, 0.3), Y(c, -0.38), c.u * 0.5, c.u * 0.035, c.u * 0.016), shade(c.accent, -0.08));
    subjPut(c, 'soy dish', ellipse(X(c, -0.4), Y(c, 0.34), c.u * 0.13, c.u * 0.06), shade(c.accent, -0.1));
    return;
  }

  if (shape === 'triangle') {
    dish(0.3, 0.52, 0.15, shade(c.accent, 0.2));
    for (const [off, lift, tilt] of [
      [-0.26, 0.06, -0.16],
      [0.26, 0.06, 0.16],
      [0, -0.14, 0],
    ]) {
      subjPut(
        c,
        'samosa shell',
        poly([
          { x: X(c, off - 0.24 + tilt), y: Y(c, lift + 0.16) },
          { x: X(c, off + 0.24 + tilt), y: Y(c, lift + 0.16) },
          { x: X(c, off + tilt * 0.4), y: Y(c, lift - 0.22) },
        ]),
        c.tone
      );
      subjInk(
        c,
        'samosa seam',
        `M${n(X(c, off + tilt * 0.4))} ${n(Y(c, lift - 0.22))}L${n(X(c, off + 0.1 + tilt))} ${n(Y(c, lift + 0.16))}`,
        0.02,
        shade(c.tone, -0.3)
      );
      subjInk(
        c,
        'samosa crust',
        `M${n(X(c, off - 0.24 + tilt))} ${n(Y(c, lift + 0.16))}L${n(X(c, off + 0.24 + tilt))} ${n(Y(c, lift + 0.16))}`,
        0.026,
        shade(c.accent, -0.1)
      );
    }
    subjPut(c, 'chutney bowl', ellipse(X(c, -0.42), Y(c, 0.3), c.u * 0.11, c.u * 0.05), shade(c.accent, -0.14));
    subjPut(c, 'chutney mint', ellipse(X(c, -0.42), Y(c, 0.3), c.u * 0.075, c.u * 0.03), '#6f9c4a');
    subjPut(c, 'chilli garnish', ellipse(X(c, 0.44), Y(c, 0.28), c.u * 0.09, c.u * 0.03, -0.5), '#c8342f');
    return;
  }

  if (shape === 'sausage') {
    subjPut(c, 'board', rounded(X(c, -0.54), Y(c, -0.3), c.u * 1.08, c.u * 0.66, c.u * 0.1), shade(c.accent, -0.04));
    subjInk(c, 'board grain', `M${n(X(c, -0.46))} ${n(Y(c, 0.24))}L${n(X(c, 0.46))} ${n(Y(c, 0.24))}`, 0.016, shade(c.accent, -0.24));
    for (let index = 0; index < 2; index++) {
      const lift = -0.12 + index * 0.24;
      subjPut(
        c,
        'sausage link',
        curvePath([
          { x: X(c, -0.4), y: Y(c, lift + 0.04) },
          { x: X(c, -0.14), y: Y(c, lift - 0.06) },
          { x: X(c, 0.14), y: Y(c, lift + 0.02) },
          { x: X(c, 0.4), y: Y(c, lift - 0.04) },
          { x: X(c, 0.4), y: Y(c, lift + 0.1) },
          { x: X(c, -0.4), y: Y(c, lift + 0.16) },
        ]),
        index ? shade(c.tone, -0.08) : c.tone
      );
      for (let mark = 0; mark < 3; mark++)
        subjInk(
          c,
          'grill mark',
          `M${n(X(c, -0.26 + mark * 0.2))} ${n(Y(c, lift - 0.02))}L${n(X(c, -0.18 + mark * 0.2))} ${n(Y(c, lift + 0.14))}`,
          0.024,
          shade(c.tone, -0.42)
        );
    }
    for (let index = 0; index < 9; index++)
      subjInk(
        c,
        'kraut strand',
        `M${n(X(c, -0.34 + index * 0.08))} ${n(Y(c, -0.3 - (index % 3) * 0.03))}Q${n(X(c, -0.3 + index * 0.08))} ${n(Y(c, -0.4))} ${n(X(c, -0.24 + index * 0.08))} ${n(Y(c, -0.34))}`,
        0.018,
        index % 2 ? c.accent : shade(c.accent, 0.2)
      );
    subjInk(c, 'mustard line', `M${n(X(c, -0.36))} ${n(Y(c, 0.3))}C${n(X(c, -0.1))} ${n(Y(c, 0.22))} ${n(X(c, 0.12))} ${n(Y(c, 0.38))} ${n(X(c, 0.36))} ${n(Y(c, 0.3))}`, 0.03, '#e0a92e');
    return;
  }

  if (shape === 'shred') {
    dish(0.3, 0.52, 0.15, shade(c.accent, 0.2));
    for (const [off, lift] of [
      [-0.2, 0.04],
      [0.22, -0.08],
    ]) {
      subjPut(
        c,
        'brown patty',
        curvePath([
          { x: X(c, off - 0.28), y: Y(c, lift + 0.1) },
          { x: X(c, off - 0.24), y: Y(c, lift - 0.06) },
          { x: X(c, off), y: Y(c, lift - 0.13) },
          { x: X(c, off + 0.24), y: Y(c, lift - 0.05) },
          { x: X(c, off + 0.28), y: Y(c, lift + 0.1) },
          { x: X(c, off), y: Y(c, lift + 0.16) },
        ]),
        c.tone
      );
      for (let index = 0; index < 6; index++)
        subjInk(
          c,
          'shred line',
          `M${n(X(c, off - 0.24 + index * 0.09))} ${n(Y(c, lift + 0.12))}L${n(X(c, off - 0.16 + index * 0.09))} ${n(Y(c, lift - 0.1))}`,
          0.016,
          shade(c.tone, index % 2 ? 0.3 : -0.24)
        );
      subjInk(
        c,
        'crisp edge',
        `M${n(X(c, off - 0.26))} ${n(Y(c, lift + 0.08))}C${n(X(c, off - 0.1))} ${n(Y(c, lift - 0.12))} ${n(X(c, off + 0.14))} ${n(Y(c, lift - 0.1))} ${n(X(c, off + 0.27))} ${n(Y(c, lift + 0.06))}`,
        0.022,
        shade(c.tone, -0.36)
      );
    }
    subjPut(c, 'dip cup', ellipse(X(c, -0.42), Y(c, 0.28), c.u * 0.12, c.u * 0.055), shade(c.accent, -0.1));
    subjPut(c, 'dip sour cream', ellipse(X(c, -0.42), Y(c, 0.27), c.u * 0.085, c.u * 0.032), '#f6f2e6');
    subjPut(c, 'chive sprinkle', ellipse(X(c, 0.4), Y(c, 0.24), c.u * 0.05, c.u * 0.02, -0.4), '#6f9c4a');
    return;
  }

  subjPut(c, 'board', rounded(X(c, -0.52), Y(c, -0.16), c.u * 1.04, c.u * 0.44, c.u * 0.08), shade(c.accent, -0.06));
  subjInk(c, 'board grain', `M${n(X(c, -0.44))} ${n(Y(c, 0.02))}L${n(X(c, 0.44))} ${n(Y(c, 0.02))}M${n(X(c, -0.4))} ${n(Y(c, 0.16))}L${n(X(c, 0.4))} ${n(Y(c, 0.16))}`, 0.016, shade(c.accent, -0.22));
  for (let index = 0; index < 5; index++) {
    const off = -0.36 + index * 0.18;
    if (index % 2) subjPut(c, `item ${index + 1}`, ellipse(X(c, off), Y(c, -0.22), c.u * 0.11, c.u * 0.08), c.tone);
    else subjPut(c, `item ${index + 1}`, rounded(X(c, off - 0.09), Y(c, -0.32), c.u * 0.18, c.u * 0.16, c.u * 0.03), shade(c.tone, 0.24));
    subjPut(c, `item shadow ${index + 1}`, ellipse(X(c, off), Y(c, -0.1), c.u * 0.1, c.u * 0.03), shade(c.accent, -0.2), 0.5);
  }
  subjPut(c, 'garnish', leaf(X(c, 0.34), Y(c, -0.34), c.u * 0.22, c.u * 0.09, -1.2), '#7fa856');
  subjPut(c, 'garnish berry', circle(X(c, -0.4), Y(c, -0.3), c.u * 0.05), c.accent);
}
function goodSandwich(c: SubjCtx, s: SubjectSpec) {
  const count = Math.max(2, subjNum(s.layers, 3));
  if (subjTok(s.lid, '') === 'box') {
    subjPut(c, 'box back', rounded(X(c, -0.5), Y(c, -0.34), c.u * 1.0, c.u * 0.72, c.u * 0.05), shade(c.accent, -0.16));
    subjPut(c, 'box floor', rounded(X(c, -0.46), Y(c, 0.16), c.u * 0.92, c.u * 0.24, c.u * 0.04), shade(c.accent, 0.16));
  }
  const spots: [number, number][] = count > 2 ? [[-0.19, 0.14], [0.19, 0.14], [0, -0.14], [-0.19, -0.4]] : [[-0.18, 0.1], [0.18, -0.14]];
  for (let index = 0; index < count; index++) {
    const [off, lift] = spots[index % spots.length];
    subjPut(
      c,
      'shell top',
      curvePath([
        { x: X(c, off - 0.26), y: Y(c, lift - 0.02) },
        { x: X(c, off - 0.2), y: Y(c, lift - 0.16) },
        { x: X(c, off), y: Y(c, lift - 0.2) },
        { x: X(c, off + 0.2), y: Y(c, lift - 0.16) },
        { x: X(c, off + 0.26), y: Y(c, lift - 0.02) },
      ]),
      shade(c.tone, index * 0.08)
    );
    subjPut(c, 'foot top', ellipse(X(c, off), Y(c, lift - 0.02), c.u * 0.26, c.u * 0.045), shade(c.tone, -0.18));
    subjPut(c, 'filling', rounded(X(c, off - 0.24), Y(c, lift), c.u * 0.48, c.u * 0.07, c.u * 0.03), c.accent);
    subjPut(c, 'shell base', ellipse(X(c, off), Y(c, lift + 0.09), c.u * 0.25, c.u * 0.06), shade(c.tone, 0.12));
    subjPut(c, 'foot base', ellipse(X(c, off), Y(c, lift + 0.13), c.u * 0.24, c.u * 0.04), shade(c.tone, -0.14));
    subjPut(c, 'shell shine', ellipse(X(c, off - 0.09), Y(c, lift - 0.12), c.u * 0.09, c.u * 0.028, -0.35), '#ffffff', 0.34);
  }
  if (count > 2)
    for (let index = 0; index < 3; index++) subjPut(c, `crumb ${index + 1}`, circle(X(c, -0.4 + index * 0.4), Y(c, 0.44), c.u * 0.02), shade(c.tone, -0.1), 0.85);
}
function goodPoached(c: SubjCtx, s: SubjectSpec) {
  subjPut(c, 'plate', ellipse(X(c, 0), Y(c, 0.24), c.u * 0.56, c.u * 0.2), shade(c.accent, 0.2), 0.9);
  subjPut(
    c,
    'white',
    curvePath([
      { x: X(c, -0.42), y: Y(c, 0.04) },
      { x: X(c, -0.3), y: Y(c, -0.26) },
      { x: X(c, 0.06), y: Y(c, -0.34) },
      { x: X(c, 0.38), y: Y(c, -0.1) },
      { x: X(c, 0.3), y: Y(c, 0.18) },
      { x: X(c, -0.14), y: Y(c, 0.22) },
    ]),
    '#f6f2e6'
  );
  subjPut(c, 'yolk', ellipse(X(c, 0.02), Y(c, -0.06), c.u * 0.16, c.u * 0.14), '#f0b32a');
  subjPut(c, 'yolk shine', ellipse(X(c, -0.03), Y(c, -0.11), c.u * 0.06, c.u * 0.04, -0.4), '#ffffff', 0.45);
  for (let index = 0; index < 4; index++) subjInk(c, `chive ${index + 1}`, `M${n(X(c, -0.24 + index * 0.16))} ${n(Y(c, -0.24 + (index % 2) * 0.1))}L${n(X(c, -0.14 + index * 0.16))} ${n(Y(c, -0.3 + (index % 2) * 0.1))}`, 0.018, '#6f9c4a');
  subjPut(c, 'pepper', circle(X(c, 0.26), Y(c, 0.08), c.u * 0.018), shade(c.tone, -0.5), 0.9);
  if (subjTok(s.seeds, '') === 'yolk') subjPut(c, 'second yolk', ellipse(X(c, -0.2), Y(c, 0.06), c.u * 0.11, c.u * 0.09), '#f0b32a', 0.9);
}

function goodNut(c: SubjCtx, _s: SubjectSpec) {
  for (let index = 0; index < 3; index++) {
    const off = -0.3 + index * 0.3;
    const up = index % 2 ? -0.06 : 0.06;
    subjPut(c, `kernel left ${index + 1}`, ellipse(X(c, off - 0.07), Y(c, up), c.u * 0.11, c.u * 0.15, 0.2), index % 2 ? shade(c.tone, 0.16) : c.tone);
    subjPut(c, `kernel right ${index + 1}`, ellipse(X(c, off + 0.07), Y(c, up), c.u * 0.11, c.u * 0.15, -0.2), shade(c.tone, -0.1));
    subjInk(c, `kernel seam ${index + 1}`, `M${n(X(c, off))} ${n(Y(c, up - 0.14))}C${n(X(c, off + 0.04))} ${n(Y(c, up))} ${n(X(c, off - 0.04))} ${n(Y(c, up))} ${n(X(c, off))} ${n(Y(c, up + 0.14))}`, 0.018, shade(c.tone, -0.34));
  }
  subjPut(c, 'shell fragment', poly([
    { x: X(c, -0.44), y: Y(c, 0.4) },
    { x: X(c, -0.1), y: Y(c, 0.34) },
    { x: X(c, -0.16), y: Y(c, 0.54) },
    { x: X(c, -0.46), y: Y(c, 0.54) },
  ]), shade(c.accent, -0.08), 0.9);
  for (let index = 0; index < 4; index++) subjPut(c, `skin flake ${index + 1}`, ellipse(X(c, 0.1 + index * 0.1), Y(c, 0.46), c.u * 0.03, c.u * 0.018, 0.5), c.accent, 0.8);
}

function goodBake(c: SubjCtx, s: SubjectSpec) {
  const shape = subjTok(s.shape, 'loaf');
  if (shape === 'ring') {
    subjPut(c, 'ring', ring(X(c, 0), Y(c, 0), c.u * 0.42, c.u * 0.16), c.tone);
    subjPut(c, 'ring top', ellipse(X(c, 0), Y(c, -0.06), c.u * 0.4, c.u * 0.34), shade(c.tone, 0.16), 0.5);
    for (let index = 0; index < 10; index++) {
      const angle = (index / 10) * TAU;
      subjPut(c, `topping ${index + 1}`, ellipse(X(c, Math.cos(angle) * 0.3), Y(c, Math.sin(angle) * 0.24), c.u * 0.03, c.u * 0.018, angle), index % 2 ? c.accent : shade(c.tone, -0.3));
    }
    return;
  }
  if (shape === 'disc') {
    subjPut(c, 'cookie', ellipse(X(c, 0), Y(c, 0.02), c.u * 0.42, c.u * 0.36), c.tone);
    subjPut(c, 'cookie edge', ellipse(X(c, 0), Y(c, 0.06), c.u * 0.42, c.u * 0.3), shade(c.tone, -0.16));
    subjPut(c, 'cookie top', ellipse(X(c, 0), Y(c, -0.02), c.u * 0.4, c.u * 0.32), shade(c.tone, 0.1));
    for (let index = 0; index < 7; index++) subjPut(c, `chip ${index + 1}`, circle(X(c, -0.24 + c.rng() * 0.48), Y(c, -0.2 + c.rng() * 0.4), c.u * 0.038), shade(c.accent, -0.2));
    return;
  }
  if (shape === 'twist') {
    for (let index = 0; index < 3; index++)
      subjInk(c, `twist ${index + 1}`, `M${n(X(c, -0.4 + index * 0.1))} ${n(Y(c, 0.3))}C${n(X(c, -0.1 - index * 0.14))} ${n(Y(c, -0.1))} ${n(X(c, 0.3 + index * 0.1))} ${n(Y(c, -0.36))} ${n(X(c, 0.4 - index * 0.08))} ${n(Y(c, 0.14))}`, 0.075 - index * 0.012, index % 2 ? shade(c.tone, 0.16) : c.tone);
    for (let index = 0; index < 8; index++) subjPut(c, `salt ${index + 1}`, circle(X(c, -0.3 + (index % 4) * 0.2), Y(c, -0.24 + Math.floor(index / 4) * 0.36), c.u * 0.02), '#f6f2e6', 0.9);
    return;
  }
  if (shape === 'finger') {
    subjPut(c, 'tin', rounded(X(c, -0.5), Y(c, -0.3), c.u * 1.0, c.u * 0.62, c.u * 0.05), shade(c.accent, -0.1));
    subjPut(c, 'tin floor', rounded(X(c, -0.45), Y(c, -0.25), c.u * 0.9, c.u * 0.52, c.u * 0.04), shade(c.tone, 0.3));
    for (let index = 0; index < 4; index++) {
      const off = -0.33 + index * 0.22;
      subjPut(c, `finger ${index + 1}`, rounded(X(c, off - 0.08), Y(c, -0.2), c.u * 0.18, c.u * 0.42, c.u * 0.02), index % 2 ? c.tone : shade(c.tone, 0.08));
      subjInk(c, `finger cut ${index + 1}`, `M${n(X(c, off - 0.08))} ${n(Y(c, -0.2))}L${n(X(c, off - 0.08))} ${n(Y(c, 0.22))}`, 0.018, shade(c.tone, -0.3));
      for (let dock = 0; dock < 3; dock++)
        subjPut(c, 'fork dock', circle(X(c, off - 0.04 + (dock % 2) * 0.08), Y(c, -0.12 + dock * 0.13), c.u * 0.014), shade(c.tone, -0.28), 0.9);
    }
    subjInk(c, 'sugar grain', `M${n(X(c, -0.4))} ${n(Y(c, -0.26))}L${n(X(c, 0.4))} ${n(Y(c, -0.26))}`, 0.014, '#f6f2e6', 0.8);
    return;
  }
  if (shape === 'roll') {
    subjPut(c, 'roll', circle(X(c, 0), Y(c, 0), c.u * 0.4), c.tone);
    subjInk(c, 'roll spiral', `M${n(X(c, 0))} ${n(Y(c, 0))}${Array.from({ length: 26 }, (_, i) => {
      const t = i / 25;
      return `L${n(X(c, Math.cos(t * TAU * 2.4) * t * 0.34))} ${n(Y(c, Math.sin(t * TAU * 2.4) * t * 0.34))}`;
    }).join('')}`, 0.03, shade(c.tone, -0.3));
    subjPut(c, 'icing', curvePath([
      { x: X(c, -0.36), y: Y(c, -0.16) },
      { x: X(c, -0.16), y: Y(c, -0.36) },
      { x: X(c, 0.18), y: Y(c, -0.3) },
      { x: X(c, 0.36), y: Y(c, -0.1) },
      { x: X(c, 0.1), y: Y(c, -0.06) },
      { x: X(c, -0.14), y: Y(c, -0.14) },
    ]), '#f6f0e2', 0.9);
    return;
  }
  subjPut(
    c,
    'crust',
    curvePath([
      { x: X(c, -0.46), y: Y(c, 0.24) },
      { x: X(c, -0.42), y: Y(c, -0.14) },
      { x: X(c, -0.1), y: Y(c, -0.34) },
      { x: X(c, 0.24), y: Y(c, -0.24) },
      { x: X(c, 0.46), y: Y(c, 0.06) },
      { x: X(c, 0.42), y: Y(c, 0.26) },
    ]),
    c.tone
  );
  subjPut(c, 'crumb', poly([
    { x: X(c, 0.3), y: Y(c, 0.02) },
    { x: X(c, 0.46), y: Y(c, 0.08) },
    { x: X(c, 0.42), y: Y(c, 0.26) },
    { x: X(c, 0.28), y: Y(c, 0.24) },
  ]), shade(c.accent, 0.24));
  for (let index = 0; index < 3; index++) subjInk(c, `score ${index + 1}`, `M${n(X(c, -0.3 + index * 0.22))} ${n(Y(c, -0.24 + index * 0.02))}L${n(X(c, -0.16 + index * 0.22))} ${n(Y(c, -0.06 + index * 0.02))}`, 0.03, shade(c.tone, -0.32));
  subjInk(c, 'base', `M${n(X(c, -0.46))} ${n(Y(c, 0.24))}L${n(X(c, 0.42))} ${n(Y(c, 0.26))}`, 0.026, shade(c.tone, -0.24));
  for (let index = 0; index < 4; index++) subjPut(c, `crumb ${index + 1}`, circle(X(c, -0.3 + index * 0.2), Y(c, 0.38), c.u * 0.024), shade(c.tone, -0.1), 0.85);
}

function goodBowl(c: SubjCtx, _s: SubjectSpec) {
  subjPut(
    c,
    'bowl',
    curvePath([
      { x: X(c, -0.5), y: Y(c, -0.02) },
      { x: X(c, -0.4), y: Y(c, 0.36) },
      { x: X(c, 0), y: Y(c, 0.5) },
      { x: X(c, 0.4), y: Y(c, 0.36) },
      { x: X(c, 0.5), y: Y(c, -0.02) },
    ]),
    shade(c.accent, -0.06)
  );
  subjPut(c, 'bowl rim', ellipse(X(c, 0), Y(c, -0.02), c.u * 0.5, c.u * 0.12), shade(c.accent, 0.16));
  subjPut(c, 'surface', ellipse(X(c, 0), Y(c, -0.02), c.u * 0.44, c.u * 0.09), c.tone);
  for (let index = 0; index < 6; index++) {
    const off = -0.3 + index * 0.12;
    subjPut(c, `chunk ${index + 1}`, ellipse(X(c, off), Y(c, -0.08 - (index % 2) * 0.05), c.u * 0.09, c.u * 0.06, index * 0.4), index % 2 ? c.accent : shade(c.tone, 0.3));
  }
  subjPut(c, 'herb', leaf(X(c, 0.22), Y(c, -0.16), c.u * 0.2, c.u * 0.08, -1.3), '#7fa856');
  subjInk(c, 'spoon', `M${n(X(c, 0.3))} ${n(Y(c, -0.16))}L${n(X(c, 0.56))} ${n(Y(c, -0.62))}`, 0.032, shade(c.accent, -0.1));
  subjPut(c, 'spoon head', ellipse(X(c, 0.28), Y(c, -0.12), c.u * 0.08, c.u * 0.06, -0.6), shade(c.accent, 0.1));
  for (let index = 0; index < 3; index++)
    subjInk(c, `steam ${index + 1}`, `M${n(X(c, -0.18 + index * 0.18))} ${n(Y(c, -0.24))}C${n(X(c, -0.26 + index * 0.18))} ${n(Y(c, -0.44))} ${n(X(c, -0.1 + index * 0.18))} ${n(Y(c, -0.56))} ${n(X(c, -0.2 + index * 0.18))} ${n(Y(c, -0.76))}`, 0.024, shade(c.tone, 0.5), 0.65);
}

function goodCone(c: SubjCtx, s: SubjectSpec) {
  subjPut(
    c,
    'cone',
    poly([
      { x: X(c, -0.26), y: Y(c, -0.24) },
      { x: X(c, 0.26), y: Y(c, -0.24) },
      { x: X(c, 0.02), y: Y(c, 0.56) },
    ]),
    shade(c.accent, 0.1)
  );
  for (let index = 0; index < 4; index++) subjInk(c, `wafer ${index + 1}`, `M${n(X(c, -0.22 + index * 0.14))} ${n(Y(c, -0.22))}L${n(X(c, -0.04 + index * 0.06))} ${n(Y(c, 0.5))}`, 0.016, shade(c.accent, -0.18));
  for (let index = 0; index < 3; index++) {
    const off = [-0.16, 0.16, 0][index];
    const lift = index === 2 ? -0.5 : -0.36;
    subjPut(c, `scoop ${index + 1}`, circle(X(c, off), Y(c, lift), c.u * 0.19), index % 2 ? c.tone : shade(c.tone, 0.24));
  }
  subjPut(c, 'scoop shine', circle(X(c, -0.06), Y(c, -0.54), c.u * 0.05), '#ffffff', 0.4);
  subjPut(c, 'cherry', circle(X(c, 0.02), Y(c, -0.72), c.u * 0.07), '#c8342f');
  if (subjTok(s.garnish, '') === 'drip')
    for (let index = 0; index < 3; index++) subjPut(c, `drip ${index + 1}`, ellipse(X(c, -0.18 + index * 0.18), Y(c, -0.14 + (index % 2) * 0.1), c.u * 0.04, c.u * 0.09), shade(c.tone, 0.4), 0.9);
}

function buildGoodSubject(c: SubjCtx, s: SubjectSpec) {
  const form = subjTok(s.form, '');
  if (form === 'stack') return goodStack(c, s);
  if (form === 'roll') return goodRoll(c, s);
  if (form === 'tangle') return goodTangle(c, s);
  if (form === 'pie') return goodPie(c, s);
  if (form === 'tier') return goodTier(c, s);
  if (form === 'wedge') return goodWedge(c, s);
  if (form === 'packet') return goodPacket(c, s);
  if (form === 'jarred') return goodJarred(c, s);
  if (form === 'tool') return goodTool(c, s);
  if (form === 'platter') return goodPlatter(c, s);
  if (form === 'poached') return goodPoached(c, s);
  if (form === 'nut') return goodNut(c, s);
  if (form === 'bake') return goodBake(c, s);
  if (form === 'bowl') return goodBowl(c, s);
  if (form === 'sandwich') return goodSandwich(c, s);
  if (form === 'cone') return goodCone(c, s);
  const shape = subjTok(s.shape, 'round');
  const lid = subjTok(s.lid, 'none');
  const layers = subjNum(s.layers, 3);
  if (lid === 'plate' || lid === 'board' || lid === 'basket' || shape === 'wide')
    subjPut(c, lid === 'board' ? 'board' : 'plate', ellipse(X(c, 0), Y(c, 0.3), c.u * 0.56, c.u * 0.14), shade(c.tone, 0.4), 0.9);
  if (lid === 'bowl' || lid === 'pot' || lid === 'ramekin') {
    subjPut(c, lid === 'pot' ? 'pot' : 'bowl', curvePath([{ x: X(c, -0.44), y: Y(c, 0.02) }, { x: X(c, -0.36), y: Y(c, 0.34) }, { x: X(c, 0), y: Y(c, 0.46) }, { x: X(c, 0.36), y: Y(c, 0.34) }, { x: X(c, 0.44), y: Y(c, 0.02) }]), shade(c.tone, -0.1));
    subjPut(c, 'rim', ellipse(X(c, 0), Y(c, 0.02), c.u * 0.44, c.u * 0.1), shade(c.tone, 0.2));
  }
  if (lid === 'crust' || lid === 'grill' || subjFlag(s.crust))
    subjPut(c, 'crust', curvePath([{ x: X(c, -0.46), y: Y(c, 0.06) }, { x: X(c, -0.4), y: Y(c, -0.24) }, { x: X(c, 0), y: Y(c, -0.34) }, { x: X(c, 0.4), y: Y(c, -0.24) }, { x: X(c, 0.46), y: Y(c, 0.06) }]), shade(c.accent, 0.1));
  if (shape === 'layer') {
    for (let index = 0; index < layers; index++) {
      const y = -0.26 + index * (0.5 / layers);
      subjPut(c, `layer ${index + 1}`, rounded(X(c, -0.4 + (index % 2) * 0.02), Y(c, y), c.u * (0.8 - (index % 2) * 0.04), c.u * (0.5 / layers), c.u * 0.04), index % 2 ? c.tone : shade(c.accent, 0.1));
    }
    subjPut(c, 'top', ellipse(X(c, 0), Y(c, -0.32), c.u * 0.4, c.u * 0.08), shade(c.tone, 0.24));
  } else subjPut(c, shape === 'slice' ? 'slice' : 'portion', produceBody(c, shape, layers), c.tone);
  if (lid === 'glaze' || subjFlag(s.lidGlaze)) subjPut(c, 'glaze', curvePath([{ x: X(c, -0.4), y: Y(c, -0.1) }, { x: X(c, -0.3), y: Y(c, -0.34) }, { x: X(c, 0.3), y: Y(c, -0.34) }, { x: X(c, 0.4), y: Y(c, -0.1) }, { x: X(c, 0.2), y: Y(c, 0.02) }, { x: X(c, -0.2), y: Y(c, 0.02) }]), c.accent, 0.9);
  if (subjFlag(s.score)) for (let index = 0; index < 3; index++) subjInk(c, 'score', `M${n(X(c, -0.24 + index * 0.2))} ${n(Y(c, -0.24))}L${n(X(c, -0.12 + index * 0.2))} ${n(Y(c, -0.02))}`, 0.026, shade(c.tone, -0.35));
  if (subjFlag(s.marbling)) for (let index = 0; index < 4; index++) subjPut(c, 'marbling', curvePath([{ x: X(c, -0.3 + index * 0.16), y: Y(c, -0.06) }, { x: X(c, -0.16 + index * 0.16), y: Y(c, -0.16) }, { x: X(c, -0.06 + index * 0.16), y: Y(c, -0.02) }]), shade(c.tone, 0.45), 0.7);
  const garnish = subjTok(s.garnish, 'none');
  if (garnish === 'cream') subjPut(c, 'cream', star(X(c, 0.18), Y(c, -0.34), c.u * 0.14, c.u * 0.07, 6), '#f7f3e8');
  if (garnish === 'cherry') {
    subjPut(c, 'cherry', circle(X(c, 0.16), Y(c, -0.42), c.u * 0.08), '#c8342f');
    subjInk(c, 'cherry stem', `M${n(X(c, 0.16))} ${n(Y(c, -0.5))}C${n(X(c, 0.24))} ${n(Y(c, -0.66))} ${n(X(c, 0.1))} ${n(Y(c, -0.7))} ${n(X(c, 0.2))} ${n(Y(c, -0.76))}`, 0.02, shade(c.accent, -0.2));
  }
  if (garnish === 'mint') subjPut(c, 'mint', leaf(X(c, 0.2), Y(c, -0.34), c.u * 0.2, c.u * 0.1, -1), c.accent);
  if (garnish === 'sprinkle') for (let index = 0; index < 10; index++) subjPut(c, 'sprinkle', rounded(X(c, -0.3 + c.rng() * 0.6), Y(c, -0.3 + c.rng() * 0.3), c.u * 0.03, c.u * 0.014, c.u * 0.006), index % 2 ? c.accent : shade(c.tone, 0.4));
  if (garnish === 'steam' || subjFlag(s.steam))
    for (let index = 0; index < 3; index++) subjInk(c, 'steam', `M${n(X(c, -0.18 + index * 0.18))} ${n(Y(c, -0.4))}C${n(X(c, -0.26 + index * 0.18))} ${n(Y(c, -0.56))} ${n(X(c, -0.1 + index * 0.18))} ${n(Y(c, -0.64))} ${n(X(c, -0.2 + index * 0.18))} ${n(Y(c, -0.8))}`, 0.024, shade(c.tone, 0.5), 0.7);
  if (subjFlag(s.handle)) subjInk(c, 'handle', `M${n(X(c, 0.44))} ${n(Y(c, -0.2))}L${n(X(c, 0.82))} ${n(Y(c, -0.3))}`, 0.05, shade(c.tone, -0.2));
  subjectPattern(c, subjTok(s.pattern, 'none'), { x: 0, y: 0, rx: 0.34, ry: 0.24 }, 5);
}

function buildDrinkSubject(c: SubjCtx, s: SubjectSpec) {
  const shape = subjTok(s.shape, 'tall');
  const lid = subjTok(s.lid, 'cap');
  const tall = shape === 'tall';
  const glassW = tall ? 0.24 : 0.34;
  const glassTop = -0.42;
  const glassBottom = tall ? 0.42 : 0.24;
  if (lid === 'saucer' || lid === 'cup') subjPut(c, 'saucer', ellipse(X(c, 0), Y(c, 0.3), c.u * 0.5, c.u * 0.1), shade(c.tone, 0.5), 0.95);
  if (lid === 'bottle' || lid === 'carton' || lid === 'pour') {
    subjPut(c, 'bottle', curvePath([{ x: X(c, -0.2), y: Y(c, -0.1) }, { x: X(c, -0.2), y: Y(c, 0.44) }, { x: X(c, 0.2), y: Y(c, 0.44) }, { x: X(c, 0.2), y: Y(c, -0.1) }, { x: X(c, 0.07), y: Y(c, -0.3) }, { x: X(c, 0.07), y: Y(c, -0.6) }, { x: X(c, -0.07), y: Y(c, -0.6) }, { x: X(c, -0.07), y: Y(c, -0.3) }]), shade(c.tone, 0.3), 0.9);
    subjPut(c, 'label', rounded(X(c, -0.18), Y(c, 0.02), c.u * 0.36, c.u * 0.26, c.u * 0.03), c.accent, 0.9);
    subjPut(c, 'neck', rounded(X(c, -0.08), Y(c, -0.66), c.u * 0.16, c.u * 0.14, c.u * 0.03), shade(c.tone, -0.2));
    subjPut(c, 'liquid', curvePath([{ x: X(c, -0.16), y: Y(c, 0.32) }, { x: X(c, 0.16), y: Y(c, 0.32) }, { x: X(c, 0.16), y: Y(c, -0.06) }, { x: X(c, -0.16), y: Y(c, -0.06) }]), c.tone, 0.85);
  } else {
    subjPut(
      c,
      lid === 'flute' ? 'flute' : tall ? 'glass' : 'cup',
      lid === 'coupe' || lid === 'stem'
        ? curvePath([{ x: X(c, -0.3), y: Y(c, -0.4) }, { x: X(c, 0.3), y: Y(c, -0.4) }, { x: X(c, 0.06), y: Y(c, 0.06) }, { x: X(c, 0.06), y: Y(c, 0.36) }, { x: X(c, -0.06), y: Y(c, 0.36) }, { x: X(c, -0.06), y: Y(c, 0.06) }])
        : curvePath([{ x: X(c, -glassW), y: Y(c, glassTop) }, { x: X(c, -glassW * 0.78), y: Y(c, glassBottom) }, { x: X(c, glassW * 0.78), y: Y(c, glassBottom) }, { x: X(c, glassW), y: Y(c, glassTop) }]),
      shade(c.tone, 0.42),
      0.55
    );
    subjPut(c, 'liquid', curvePath([{ x: X(c, -glassW * 0.9), y: Y(c, glassTop + 0.16) }, { x: X(c, -glassW * 0.76), y: Y(c, glassBottom - 0.04) }, { x: X(c, glassW * 0.76), y: Y(c, glassBottom - 0.04) }, { x: X(c, glassW * 0.9), y: Y(c, glassTop + 0.16) }]), c.tone, 0.92);
    subjPut(c, 'surface', ellipse(X(c, 0), Y(c, glassTop + 0.16), c.u * glassW * 0.9, c.u * 0.05), shade(c.tone, 0.28));
    if (lid === 'handle' || subjFlag(s.handle)) subjInk(c, 'handle', `M${n(X(c, glassW * 0.9))} ${n(Y(c, -0.2))}C${n(X(c, glassW + 0.24))} ${n(Y(c, -0.16))} ${n(X(c, glassW + 0.24))} ${n(Y(c, 0.12))} ${n(X(c, glassW * 0.82))} ${n(Y(c, 0.14))}`, 0.045, shade(c.tone, 0.2));
    if (subjFlag(s.spout)) subjPut(c, 'spout', poly([{ x: X(c, -glassW * 0.9), y: Y(c, -0.3) }, { x: X(c, -0.52), y: Y(c, -0.46) }, { x: X(c, -0.42), y: Y(c, -0.24) }]), shade(c.tone, 0.3));
    if (subjFlag(s.spout) === false && lid === 'jug') subjInk(c, 'jug handle', `M${n(X(c, glassW))} ${n(Y(c, -0.3))}C${n(X(c, 0.56))} ${n(Y(c, -0.1))} ${n(X(c, 0.5))} ${n(Y(c, 0.1))} ${n(X(c, glassW * 0.8))} ${n(Y(c, 0.12))}`, 0.04);
    const foam = subjTok(s.garnish, 'none');
    if (foam === 'foam' || lid === 'whipped') {
      subjPut(c, 'foam', curvePath([{ x: X(c, -glassW * 0.9), y: Y(c, glassTop + 0.12) }, { x: X(c, -0.1), y: Y(c, glassTop - 0.02) }, { x: X(c, 0.12), y: Y(c, glassTop + 0.02) }, { x: X(c, glassW * 0.9), y: Y(c, glassTop + 0.12) }]), '#f8f4e6');
      if (foam === 'cream') subjPut(c, 'cream swirl', star(X(c, 0), Y(c, glassTop - 0.06), c.u * 0.16, c.u * 0.08, 6), '#f8f4e6');
    }
    if (foam === 'ice') for (let index = 0; index < 3; index++) subjPut(c, `ice cube ${index + 1}`, rounded(X(c, -0.12 + index * 0.1), Y(c, -0.2 + (index % 2) * 0.12), c.u * 0.12, c.u * 0.12, c.u * 0.02), '#eef6f8', 0.8);
    if (foam === 'citrus') subjPut(c, 'citrus wheel', ring(X(c, glassW * 0.6), Y(c, glassTop + 0.06), c.u * 0.12, c.u * 0.08), c.accent);
    if (foam === 'mint') subjPut(c, 'mint', leaf(X(c, glassW * 0.4), Y(c, glassTop + 0.02), c.u * 0.22, c.u * 0.1, -1.2), c.accent);
    if (foam === 'cherry') subjPut(c, 'cherry', circle(X(c, 0), Y(c, glassTop - 0.06), c.u * 0.075), '#c8342f');
    if (foam === 'olive') {
      subjPut(c, 'olive', ellipse(X(c, 0.12), Y(c, -0.06), c.u * 0.07, c.u * 0.055), c.accent);
      subjPut(c, 'pimento', circle(X(c, 0.14), Y(c, -0.06), c.u * 0.022), '#c8342f');
    }
    if (foam === 'steam') for (let index = 0; index < 3; index++) subjInk(c, 'steam', `M${n(X(c, -0.14 + index * 0.14))} ${n(Y(c, glassTop + 0.1))}C${n(X(c, -0.22 + index * 0.14))} ${n(Y(c, glassTop - 0.1))} ${n(X(c, -0.04 + index * 0.14))} ${n(Y(c, glassTop - 0.2))} ${n(X(c, -0.14 + index * 0.14))} ${n(Y(c, glassTop - 0.4))}`, 0.024, shade(c.tone, 0.55), 0.7);
    if (lid === 'straw' || subjFlag(s.straw)) {
      subjInk(c, 'straw', `M${n(X(c, 0.06))} ${n(Y(c, glassBottom - 0.08))}L${n(X(c, 0.24))} ${n(Y(c, glassTop - 0.28))}`, 0.035, c.accent);
      if (lid === 'pull') subjPut(c, 'can top', ellipse(X(c, 0), Y(c, glassTop), c.u * glassW, c.u * 0.05), shade(c.tone, -0.2));
    }
    if (lid === 'lid' || lid === 'cap' || lid === 'screw' || lid === 'cork' || lid === 'pull')
      subjPut(c, 'lid', rounded(X(c, -glassW * 0.8), Y(c, glassTop - 0.1), c.u * glassW * 1.6, c.u * 0.12, c.u * 0.03), lid === 'cork' ? '#c8913f' : shade(c.accent, -0.1));
  }
  if (subjTok(s.crown, 'none') === 'cork') subjPut(c, 'cork', rounded(X(c, -0.06), Y(c, -0.76), c.u * 0.12, c.u * 0.16, c.u * 0.03), '#c8913f');
}

function buildPlantSubject(c: SubjCtx, s: SubjectSpec) {
  const shape = subjTok(s.shape, 'fan');
  const crown = subjTok(s.crown, 'leaf');
  if (shape === 'spike') {
    subjInk(c, 'stem', `M${n(X(c, 0))} ${n(Y(c, 0.5))}C${n(X(c, -0.02))} ${n(Y(c, 0))} ${n(X(c, 0.02))} ${n(Y(c, -0.2))} ${n(X(c, 0))} ${n(Y(c, -0.5))}`, 0.03, shade(c.accent, -0.3));
    for (let index = 0; index < 7; index++) {
      const dir = index % 2 ? 1 : -1;
      subjPut(c, `seed head ${index + 1}`, ellipse(X(c, dir * 0.09), Y(c, -0.44 + index * 0.11), c.u * 0.09, c.u * 0.05, dir * 0.5), index % 2 ? c.tone : shade(c.tone, 0.12));
    }
    subjPut(c, 'tip', poly([{ x: X(c, 0), y: Y(c, -0.52) }, { x: X(c, 0.05), y: Y(c, -0.66) }, { x: X(c, -0.05), y: Y(c, -0.66) }]), c.accent);
    return;
  }
  if (shape === 'leafy') {
    for (let index = 0; index < 6; index++) {
      const angle = -1.9 + index * 0.6;
      subjPut(c, `leaf ${index + 1}`, leaf(X(c, Math.cos(angle) * 0.06), Y(c, 0.34), c.u * 0.62, c.u * 0.2, angle), index % 2 ? c.tone : shade(c.tone, 0.12));
      subjInk(c, `vein ${index + 1}`, `M${n(X(c, Math.cos(angle) * 0.06))} ${n(Y(c, 0.32))}L${n(X(c, Math.cos(angle) * 0.5))} ${n(Y(c, 0.32 + Math.sin(angle) * 0.5))}`, 0.016, shade(c.tone, -0.3));
    }
    subjInk(c, 'base stem', `M${n(X(c, 0))} ${n(Y(c, 0.5))}L${n(X(c, 0))} ${n(Y(c, 0.26))}`, 0.035, shade(c.accent, -0.2));
    return;
  }
  subjInk(c, 'stem', `M${n(X(c, 0))} ${n(Y(c, 0.52))}C${n(X(c, 0.06))} ${n(Y(c, 0.1))} ${n(X(c, -0.06))} ${n(Y(c, -0.1))} ${n(X(c, 0))} ${n(Y(c, -0.34))}`, 0.032, shade(c.accent, -0.25));
  [-1, 1].forEach((dir) => {
    subjPut(c, dir > 0 ? 'leaf right' : 'leaf left', leaf(X(c, dir * 0.04), Y(c, 0.14), c.u * 0.42, c.u * 0.16, dir * 0.9 - 1.2), c.accent);
    subjInk(c, dir > 0 ? 'vein right' : 'vein left', `M${n(X(c, dir * 0.04))} ${n(Y(c, 0.14))}L${n(X(c, dir * 0.34))} ${n(Y(c, -0.08))}`, 0.016, shade(c.accent, -0.3));
  });
  const petals = crown === 'tuft' ? 5 : 8;
  for (let index = 0; index < petals; index++) {
    const angle = (index / petals) * TAU;
    subjPut(c, `petal ${index + 1}`, ellipse(X(c, Math.cos(angle) * 0.17), Y(c, -0.42 + Math.sin(angle) * 0.17), c.u * 0.12, c.u * 0.08, angle), index % 2 ? c.tone : shade(c.tone, 0.14));
  }
  subjPut(c, 'flower centre', circle(X(c, 0), Y(c, -0.42), c.u * 0.1), c.accent);
  subjPut(c, 'stamen', `${Array.from({ length: 6 }, (_, index) => circle(X(c, Math.cos(index) * 0.05), Y(c, -0.42 + Math.sin(index) * 0.05), c.u * 0.018)).join(' ')}`, shade(c.tone, -0.3));
}

/* ------------------------------------------------------------------- props
 * Tools, kit, vehicles, buildings, landforms and figures. These are the subjects
 * that used to fall through to the abstract placeholder ("tractor with a loader",
 * "screwdriver in a highball", "canyon with a layered wall"). Each form draws its
 * working parts as separate named elements, so the file stays editable piece by
 * piece rather than one traced silhouette.
 */

/** Rotated point. An angled tool reads as a tool; an axis-aligned one reads as a diagram. */
function propAt(c: SubjCtx, x: number, y: number, rot: number): { x: number; y: number } {
  if (!rot) return { x: X(c, x), y: Y(c, y) };
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  return { x: X(c, x * cos - y * sin), y: Y(c, x * sin + y * cos) };
}

function propFill(c: SubjCtx, name: string, pts: number[][], rot: number, fill: string, opacity?: number): void {
  subjPut(c, name, poly(pts.map(([x, y]) => propAt(c, x, y, rot))), fill, opacity);
}

function propStroke(c: SubjCtx, name: string, pts: number[][], rot: number, width: number, fill: string, opacity?: number): void {
  subjInk(
    c,
    name,
    pts
      .map(([x, y], index) => {
        const p = propAt(c, x, y, rot);
        return `${index ? 'L' : 'M'}${n(p.x)} ${n(p.y)}`;
      })
      .join(''),
    width,
    fill,
    opacity,
  );
}

/** Shaft-and-head kit: screwdriver, hammer, spade, rake, wrench, brush, trowel. */
function propTool(c: SubjCtx, s: SubjectSpec) {
  const head = subjTok(s.head, 'flat');
  const rot = subjNum(s.tilt, -0.6);
  const reach = subjNum(s.reach, 0.3);
  propFill(c, 'grip', [[-0.54, -0.05], [-0.3, -0.075], [-0.3, 0.075], [-0.54, 0.05]], rot, c.accent);
  for (let index = 0; index < 3; index++) {
    const x = -0.49 + index * 0.085;
    propFill(c, `grip ridge ${index + 1}`, [[x, -0.062], [x + 0.028, -0.062], [x + 0.028, 0.062], [x, 0.062]], rot, shade(c.accent, 0.18), 0.85);
  }
  propFill(c, 'ferrule', [[-0.33, -0.068], [-0.25, -0.055], [-0.25, 0.055], [-0.33, 0.068]], rot, shade(c.tone, 0.34));
  propFill(c, 'shaft', [[-0.27, -0.028], [reach, -0.022], [reach, 0.022], [-0.27, 0.028]], rot, shade(c.tone, 0.1));
  const tip = reach + 0.02;
  const steel = shade(c.tone, 0.24);
  if (head === 'flat') {
    propFill(c, 'blade', [[tip, -0.045], [tip + 0.16, -0.018], [tip + 0.16, 0.018], [tip, 0.045]], rot, steel);
    propFill(c, 'cutting edge', [[tip + 0.13, -0.018], [tip + 0.165, -0.012], [tip + 0.165, 0.012], [tip + 0.13, 0.018]], rot, shade(c.tone, -0.2));
  } else if (head === 'phillips') {
    propFill(c, 'driver body', [[tip, -0.032], [tip + 0.12, -0.02], [tip + 0.12, 0.02], [tip, 0.032]], rot, steel);
    propFill(c, 'cross bar', [[tip + 0.08, -0.06], [tip + 0.12, -0.06], [tip + 0.12, 0.06], [tip + 0.08, 0.06]], rot, steel);
    propFill(c, 'cross stem', [[tip + 0.1, -0.05], [tip + 0.135, -0.05], [tip + 0.135, 0.05], [tip + 0.1, 0.05]], rot, shade(c.tone, -0.1));
  } else if (head === 'claw') {
    propFill(c, 'head', [[tip - 0.05, -0.17], [tip + 0.07, -0.17], [tip + 0.07, 0.17], [tip - 0.05, 0.17]], rot, steel);
    propFill(c, 'striking face', [[tip + 0.07, -0.14], [tip + 0.18, -0.11], [tip + 0.18, 0.11], [tip + 0.07, 0.14]], rot, shade(c.tone, 0.36));
    propFill(c, 'claw', [[tip - 0.05, -0.13], [-0.02, -0.3], [-0.12, -0.26], [-0.04, -0.06]], rot, shade(c.tone, -0.08));
    propFill(c, 'claw back', [[tip - 0.05, 0.06], [-0.02, 0.2], [-0.11, 0.24], [-0.04, 0.04]], rot, shade(c.tone, -0.08));
  } else if (head === 'blade') {
    propFill(c, 'blade', [[tip, -0.05], [tip + 0.3, -0.03], [tip + 0.36, 0.02], [tip + 0.02, 0.06]], rot, steel);
    propStroke(c, 'blade spine', [[tip + 0.02, -0.03], [tip + 0.3, -0.012]], rot, 0.014, shade(c.tone, -0.25), 0.8);
  } else if (head === 'spade') {
    propFill(c, 'blade', [[tip, -0.11], [tip + 0.16, -0.13], [tip + 0.32, 0], [tip + 0.16, 0.13], [tip, 0.11]], rot, steel);
    propStroke(c, 'blade rib', [[tip + 0.02, 0], [tip + 0.26, 0]], rot, 0.018, shade(c.tone, -0.22));
    propFill(c, 'socket', [[tip - 0.04, -0.05], [tip + 0.03, -0.05], [tip + 0.03, 0.05], [tip - 0.04, 0.05]], rot, shade(c.tone, 0.4));
  } else if (head === 'tines') {
    propFill(c, 'head bar', [[tip, -0.14], [tip + 0.05, -0.14], [tip + 0.05, 0.14], [tip, 0.14]], rot, steel);
    for (let index = 0; index < 5; index++) {
      const y = -0.12 + index * 0.06;
      propFill(c, `tine ${index + 1}`, [[tip + 0.04, y - 0.016], [tip + 0.26, y - 0.02], [tip + 0.26, y + 0.01], [tip + 0.04, y + 0.016]], rot, shade(c.tone, 0.3));
    }
  } else if (head === 'wheel') {
    const centre = propAt(c, tip + 0.1, 0, rot);
    subjPut(c, 'wheel', circle(centre.x, centre.y, c.u * 0.15), steel);
    subjPut(c, 'wheel rim', ring(centre.x, centre.y, c.u * 0.15, c.u * 0.1), shade(c.tone, -0.15));
    for (let index = 0; index < 4; index++) {
      const a = rot + (index / 4) * Math.PI;
      subjInk(c, `spoke ${index + 1}`, `M${n(centre.x - Math.cos(a) * c.u * 0.12)} ${n(centre.y - Math.sin(a) * c.u * 0.12)}L${n(centre.x + Math.cos(a) * c.u * 0.12)} ${n(centre.y + Math.sin(a) * c.u * 0.12)}`, 0.016, shade(c.tone, -0.2));
    }
    subjPut(c, 'hub', circle(centre.x, centre.y, c.u * 0.035), c.accent);
  } else if (head === 'hook') {
    propStroke(c, 'hook', [[tip, -0.02], [tip + 0.12, -0.06], [tip + 0.2, 0.04], [tip + 0.1, 0.14], [tip + 0.02, 0.06]], rot, 0.032, steel);
  } else if (head === 'brush') {
    propFill(c, 'ferrule', [[tip, -0.06], [tip + 0.08, -0.06], [tip + 0.08, 0.06], [tip, 0.06]], rot, steel);
    for (let index = 0; index < 7; index++) {
      const y = -0.05 + index * 0.017;
      propStroke(c, `bristle ${index + 1}`, [[tip + 0.07, y], [tip + 0.24, y * 1.5]], rot, 0.014, index % 2 ? c.accent : shade(c.accent, -0.2));
    }
  } else if (head === 'point') {
    propFill(c, 'spike', [[tip, -0.05], [tip + 0.34, 0], [tip, 0.05]], rot, steel);
  } else if (head === 'jaw') {
    propStroke(c, 'jaw near', [[tip - 0.02, -0.03], [tip + 0.18, -0.12], [tip + 0.26, -0.06]], rot, 0.038, steel);
    propStroke(c, 'jaw far', [[tip - 0.02, 0.03], [tip + 0.18, 0.12], [tip + 0.26, 0.06]], rot, 0.038, shade(c.tone, 0.05));
    const pivot = propAt(c, tip, 0, rot);
    subjPut(c, 'pivot', circle(pivot.x, pivot.y, c.u * 0.03), c.accent);
  } else if (head === 'ring') {
    propFill(c, 'cup wide', [[tip, -0.14], [tip + 0.14, -0.09], [tip + 0.14, 0.09], [tip, 0.14]], rot, steel);
    propFill(c, 'cup narrow', [[tip + 0.14, -0.09], [tip + 0.26, -0.05], [tip + 0.26, 0.05], [tip + 0.14, 0.09]], rot, shade(c.tone, 0.36));
  } else if (head === 'drum') {
    const centre = propAt(c, tip + 0.12, 0, rot);
    subjPut(c, 'drum', circle(centre.x, centre.y, c.u * 0.17), steel);
    for (let index = 0; index < 8; index++) {
      const a = (index / 8) * TAU;
      const p = { x: centre.x + Math.cos(a) * c.u * 0.12, y: centre.y + Math.sin(a) * c.u * 0.12 };
      subjPut(c, `tooth ${index + 1}`, circle(p.x, p.y, c.u * 0.028), shade(c.tone, -0.15));
    }
  }
  if (subjFlag(s.pair)) {
    propFill(c, 'mate shaft', [[-0.27, 0.05], [reach, 0.05], [reach, 0.09], [-0.27, 0.09]], rot, shade(c.tone, 0.16), 0.9);
    propFill(c, 'mate head', [[tip, 0.04], [tip + 0.16, 0.06], [tip + 0.16, 0.1], [tip, 0.1]], rot, steel);
  }
}

/** Containers: jug, pot, pan, barrel, sack, crate, still, mould, cup, bowl, box. */
function propVessel(c: SubjCtx, s: SubjectSpec) {
  const body = subjTok(s.body, 'pot');
  const w = subjNum(s.width, 0.34);
  const top = subjNum(s.top, -0.3);
  const base = subjNum(s.base, 0.36);
  const shell = shade(c.tone, 0.1);
  if (body === 'barrel') {
    subjPut(c, 'barrel', curvePath([{ x: X(c, -w), y: Y(c, top) }, { x: X(c, -w * 1.3), y: Y(c, (top + base) / 2) }, { x: X(c, -w), y: Y(c, base) }, { x: X(c, w), y: Y(c, base) }, { x: X(c, w * 1.3), y: Y(c, (top + base) / 2) }, { x: X(c, w), y: Y(c, top) }]), shell);
    subjPut(c, 'lid', ellipse(X(c, 0), Y(c, top), c.u * w, c.u * 0.06), shade(c.tone, 0.32));
    for (let index = 0; index < 3; index++) {
      const y = top + 0.1 + index * 0.2;
      subjPut(c, `hoop ${index + 1}`, poly([{ x: X(c, -w * 1.24), y: Y(c, y) }, { x: X(c, w * 1.24), y: Y(c, y) }, { x: X(c, w * 1.24), y: Y(c, y + 0.05) }, { x: X(c, -w * 1.24), y: Y(c, y + 0.05) }]), c.accent);
    }
    for (let index = 0; index < 4; index++) {
      const x = -w * 0.78 + index * (w * 0.52);
      subjInk(c, `stave ${index + 1}`, `M${n(X(c, x))} ${n(Y(c, top + 0.02))}L${n(X(c, x * 1.16))} ${n(Y(c, (top + base) / 2))}L${n(X(c, x))} ${n(Y(c, base - 0.02))}`, 0.014, shade(c.tone, -0.24), 0.75);
    }
  } else if (body === 'sack') {
    subjPut(c, 'sack', curvePath([{ x: X(c, -w * 0.5), y: Y(c, top - 0.06) }, { x: X(c, -w * 1.1), y: Y(c, 0.02) }, { x: X(c, -w), y: Y(c, base) }, { x: X(c, w), y: Y(c, base) }, { x: X(c, w * 1.1), y: Y(c, 0.02) }, { x: X(c, w * 0.5), y: Y(c, top - 0.06) }]), shell);
    subjPut(c, 'tie', poly([{ x: X(c, -w * 0.5), y: Y(c, top - 0.08) }, { x: X(c, w * 0.5), y: Y(c, top - 0.08) }, { x: X(c, w * 0.4), y: Y(c, top + 0.04) }, { x: X(c, -w * 0.4), y: Y(c, top + 0.04) }]), c.accent);
    subjPut(c, 'knot', circle(X(c, 0), Y(c, top - 0.1), c.u * 0.05), shade(c.accent, -0.2));
    subjPut(c, 'label', rounded(X(c, -w * 0.5), Y(c, 0.04), c.u * w, c.u * 0.2, c.u * 0.03), shade(c.tone, 0.42), 0.9);
    for (let index = 0; index < 3; index++) subjInk(c, `sack fold ${index + 1}`, `M${n(X(c, -w * 0.4 + index * w * 0.4))} ${n(Y(c, 0.28))}C${n(X(c, -w * 0.3 + index * w * 0.4))} ${n(Y(c, 0.14))} ${n(X(c, -w * 0.5 + index * w * 0.4))} ${n(Y(c, 0.06))} ${n(X(c, -w * 0.36 + index * w * 0.4))} ${n(Y(c, 0.3))}`, 0.014, shade(c.tone, -0.2), 0.6);
  } else if (body === 'crate' || body === 'box' || body === 'mould') {
    const open = body === 'mould';
    subjPut(c, 'body', rounded(X(c, -w), Y(c, top), c.u * w * 2, c.u * (base - top), c.u * 0.03), shell);
    subjPut(c, 'rim', poly([{ x: X(c, -w), y: Y(c, top) }, { x: X(c, w), y: Y(c, top) }, { x: X(c, w * 0.86), y: Y(c, top + 0.08) }, { x: X(c, -w * 0.86), y: Y(c, top + 0.08) }]), open ? shade(c.tone, -0.2) : shade(c.tone, 0.4));
    if (open) {
      for (let index = 0; index < 4; index++)
        subjPut(c, `cavity ${index + 1}`, rounded(X(c, -w * 0.74 + index * w * 0.4), Y(c, top + 0.03), c.u * w * 0.3, c.u * 0.06, c.u * 0.02), shade(c.tone, -0.35));
    } else {
      for (let index = 0; index < 3; index++)
        subjPut(c, `slat ${index + 1}`, poly([{ x: X(c, -w * 0.94), y: Y(c, top + 0.12 + index * 0.16) }, { x: X(c, w * 0.94), y: Y(c, top + 0.1 + index * 0.16) }, { x: X(c, w * 0.94), y: Y(c, top + 0.17 + index * 0.16) }, { x: X(c, -w * 0.94), y: Y(c, top + 0.19 + index * 0.16) }]), shade(c.tone, 0.26), 0.9);
      subjPut(c, 'corner left', rounded(X(c, -w), Y(c, top), c.u * 0.06, c.u * (base - top), c.u * 0.02), c.accent);
      subjPut(c, 'corner right', rounded(X(c, w * 0.66), Y(c, top), c.u * 0.06, c.u * (base - top), c.u * 0.02), c.accent);
    }
  } else if (body === 'pan' || body === 'pot' || body === 'jug' || body === 'kettle' || body === 'still') {
    const shoulder = body === 'jug' || body === 'kettle' || body === 'still' ? 0.62 : 1;
    subjPut(c, 'body', curvePath([
      { x: X(c, -w * shoulder), y: Y(c, top) },
      { x: X(c, -w * 1.05), y: Y(c, 0.04) },
      { x: X(c, -w * 0.86), y: Y(c, base) },
      { x: X(c, w * 0.86), y: Y(c, base) },
      { x: X(c, w * 1.05), y: Y(c, 0.04) },
      { x: X(c, w * shoulder), y: Y(c, top) },
    ]), shell);
    subjPut(c, 'mouth', ellipse(X(c, 0), Y(c, top), c.u * w * shoulder, c.u * 0.05), shade(c.tone, -0.24));
    subjPut(c, 'inner rim', ellipse(X(c, 0), Y(c, top + 0.02), c.u * w * shoulder * 0.78, c.u * 0.03), shade(c.tone, 0.42), 0.8);
    if (subjFlag(s.handle)) {
      subjInk(c, 'handle', `M${n(X(c, w * 0.9))} ${n(Y(c, top + 0.08))}C${n(X(c, w * 1.5))} ${n(Y(c, top + 0.02))} ${n(X(c, w * 1.5))} ${n(Y(c, 0.24))} ${n(X(c, w * 0.88))} ${n(Y(c, 0.26))}`, 0.032, c.accent);
      subjInk(c, 'handle far', `M${n(X(c, -w * 0.9))} ${n(Y(c, top + 0.1))}C${n(X(c, -w * 1.3))} ${n(Y(c, top + 0.16))} ${n(X(c, -w * 1.24))} ${n(Y(c, 0.26))} ${n(X(c, -w * 0.86))} ${n(Y(c, 0.28))}`, 0.026, shade(c.accent, -0.16));
    }
    if (body === 'pan' || subjFlag(s.spout))
      subjInk(c, 'spout', `M${n(X(c, -w * 1.02))} ${n(Y(c, -0.06))}L${n(X(c, -w * 1.6))} ${n(Y(c, -0.16))}`, 0.05, shade(c.tone, -0.1));
    if (subjFlag(s.lid)) {
      subjPut(c, 'lid', curvePath([{ x: X(c, -w * shoulder * 1.04), y: Y(c, top - 0.02) }, { x: X(c, 0), y: Y(c, top - 0.16) }, { x: X(c, w * shoulder * 1.04), y: Y(c, top - 0.02) }]), shade(c.tone, 0.3));
      subjPut(c, 'lid knob', circle(X(c, 0), Y(c, top - 0.19), c.u * 0.04), c.accent);
    }
    if (body === 'still') {
      subjInk(c, 'neck', `M${n(X(c, 0))} ${n(Y(c, top - 0.12))}C${n(X(c, 0.2))} ${n(Y(c, -0.5))} ${n(X(c, 0.4))} ${n(Y(c, -0.4))} ${n(X(c, 0.52))} ${n(Y(c, -0.24))}`, 0.034, shade(c.tone, 0.3));
      subjPut(c, 'condenser', rounded(X(c, 0.5), Y(c, -0.24), c.u * 0.16, c.u * 0.12, c.u * 0.03), c.accent);
      subjPut(c, 'receiver', curvePath([{ x: X(c, 0.56), y: Y(c, 0.1) }, { x: X(c, 0.54), y: Y(c, 0.34) }, { x: X(c, 0.74), y: Y(c, 0.34) }, { x: X(c, 0.72), y: Y(c, 0.1) }]), shade(c.tone, -0.1), 0.9);
    }
    if (body === 'kettle' || body === 'jug')
      subjPut(c, 'pour lip', poly([{ x: X(c, -w * shoulder), y: Y(c, top - 0.02) }, { x: X(c, -w * shoulder - 0.1), y: Y(c, top - 0.1) }, { x: X(c, -w * shoulder + 0.02), y: Y(c, top + 0.04) }]), shade(c.tone, 0.3));
  } else {
    const cupLike = body === 'cup' || body === 'glass';
    const half = cupLike ? w * 0.72 : w;
    subjPut(c, 'body', curvePath([
      { x: X(c, -half), y: Y(c, top) },
      { x: X(c, -half * 0.82), y: Y(c, base) },
      { x: X(c, half * 0.82), y: Y(c, base) },
      { x: X(c, half), y: Y(c, top) },
    ]), cupLike ? shade(c.tone, 0.44) : shell);
    subjPut(c, 'rim', ellipse(X(c, 0), Y(c, top), c.u * half, c.u * 0.045), shade(c.tone, 0.2));
    subjPut(c, 'contents', ellipse(X(c, 0), Y(c, top + 0.06), c.u * half * 0.84, c.u * 0.035), c.accent, 0.92);
    if (cupLike) {
      subjInk(c, 'handle', `M${n(X(c, half * 0.9))} ${n(Y(c, top + 0.08))}C${n(X(c, half * 1.5))} ${n(Y(c, top + 0.12))} ${n(X(c, half * 1.44))} ${n(Y(c, base - 0.06))} ${n(X(c, half * 0.82))} ${n(Y(c, base - 0.04))}`, 0.03, shade(c.tone, 0.2));
      subjPut(c, 'foot', poly([{ x: X(c, -half * 0.6), y: Y(c, base) }, { x: X(c, half * 0.6), y: Y(c, base) }, { x: X(c, half * 0.72), y: Y(c, base + 0.05) }, { x: X(c, -half * 0.72), y: Y(c, base + 0.05) }]), shade(c.tone, -0.1));
      subjPut(c, 'highlight', poly([
        { x: X(c, -half * 0.5), y: Y(c, top + 0.08) },
        { x: X(c, -half * 0.34), y: Y(c, top + 0.08) },
        { x: X(c, -half * 0.4), y: Y(c, base - 0.06) },
        { x: X(c, -half * 0.56), y: Y(c, base - 0.06) },
      ]), '#ffffff', 0.2);
    }
  }
  if (subjFlag(s.steam))
    for (let index = 0; index < 3; index++)
      subjInk(c, `steam ${index + 1}`, `M${n(X(c, -0.14 + index * 0.14))} ${n(Y(c, top - 0.1))}C${n(X(c, -0.22 + index * 0.14))} ${n(Y(c, top - 0.28))} ${n(X(c, -0.06 + index * 0.14))} ${n(Y(c, top - 0.36))} ${n(X(c, -0.16 + index * 0.14))} ${n(Y(c, top - 0.56))}`, 0.022, shade(c.tone, 0.55), 0.65);
  if (subjFlag(s.garnish)) {
    subjPut(c, 'garnish wedge', poly([{ x: X(c, 0.1), y: Y(c, top - 0.02) }, { x: X(c, 0.3), y: Y(c, top - 0.14) }, { x: X(c, 0.32), y: Y(c, top + 0.04) }]), c.accent);
    subjInk(c, 'garnish segment', `M${n(X(c, 0.12))} ${n(Y(c, top - 0.04))}L${n(X(c, 0.3))} ${n(Y(c, top - 0.1))}`, 0.014, shade(c.accent, -0.3));
  }
  subjectPattern(c, subjTok(s.pattern, 'none'), { x: 0, y: (top + base) / 2, rx: w * 0.8, ry: (base - top) * 0.36 }, 4);
}

/** Instruments and hardware: timer, scales, laptop, router, dial, rack, board. */
function propDevice(c: SubjCtx, s: SubjectSpec) {
  const shape = subjTok(s.shape, 'dial');
  const shell = shade(c.tone, 0.16);
  const dark = shade(c.tone, -0.42);
  if (shape === 'dial' || shape === 'clock') {
    subjPut(c, 'case', circle(X(c, 0), Y(c, 0), c.u * 0.4), shell);
    subjPut(c, 'bezel', ring(X(c, 0), Y(c, 0), c.u * 0.4, c.u * 0.33), c.accent);
    subjPut(c, 'face', circle(X(c, 0), Y(c, 0), c.u * 0.31), shade(c.tone, 0.5));
    for (let index = 0; index < 12; index++) {
      const a = (index / 12) * TAU;
      subjPut(c, `mark ${index + 1}`, poly([
        { x: X(c, Math.cos(a) * 0.26), y: Y(c, Math.sin(a) * 0.26) },
        { x: X(c, Math.cos(a + 0.05) * 0.26), y: Y(c, Math.sin(a + 0.05) * 0.26) },
        { x: X(c, Math.cos(a) * 0.3), y: Y(c, Math.sin(a) * 0.3) },
      ]), shade(c.tone, -0.4));
    }
    subjInk(c, 'hand long', `M${n(X(c, 0))} ${n(Y(c, 0))}L${n(X(c, 0.1))} ${n(Y(c, -0.22))}`, 0.026, shade(c.tone, -0.55));
    subjInk(c, 'hand short', `M${n(X(c, 0))} ${n(Y(c, 0))}L${n(X(c, -0.17))} ${n(Y(c, -0.06))}`, 0.03, shade(c.tone, -0.55));
    subjPut(c, 'pin', circle(X(c, 0), Y(c, 0), c.u * 0.028), c.accent);
    if (subjFlag(s.knob)) subjPut(c, 'winder', circle(X(c, 0), Y(c, -0.44), c.u * 0.05), shade(c.tone, 0.4));
  } else if (shape === 'balance') {
    subjInk(c, 'post', `M${n(X(c, 0))} ${n(Y(c, 0.42))}L${n(X(c, 0))} ${n(Y(c, -0.24))}`, 0.04, shell);
    subjPut(c, 'base', poly([{ x: X(c, -0.24), y: Y(c, 0.42) }, { x: X(c, 0.24), y: Y(c, 0.42) }, { x: X(c, 0.3), y: Y(c, 0.5) }, { x: X(c, -0.3), y: Y(c, 0.5) }]), c.accent);
    subjInk(c, 'beam', `M${n(X(c, -0.42))} ${n(Y(c, -0.3))}L${n(X(c, 0.42))} ${n(Y(c, -0.22))}`, 0.028, shell);
    [-1, 1].forEach((dir) => {
      const x = dir * 0.42;
      const y = dir < 0 ? -0.3 : -0.22;
      subjInk(c, `chain ${dir > 0 ? 'right' : 'left'}`, `M${n(X(c, x))} ${n(Y(c, y))}L${n(X(c, x - 0.1))} ${n(Y(c, y + 0.2))}M${n(X(c, x))} ${n(Y(c, y))}L${n(X(c, x + 0.1))} ${n(Y(c, y + 0.2))}`, 0.014, shade(c.tone, -0.2));
      subjPut(c, `pan ${dir > 0 ? 'right' : 'left'}`, curvePath([{ x: X(c, x - 0.12), y: Y(c, y + 0.2) }, { x: X(c, x), y: Y(c, y + 0.3) }, { x: X(c, x + 0.12), y: Y(c, y + 0.2) }]), shade(c.tone, 0.36));
    });
    subjPut(c, 'fulcrum', circle(X(c, 0), Y(c, -0.26), c.u * 0.035), c.accent);
  } else if (shape === 'slab' || shape === 'laptop' || shape === 'tablet') {
    const open = shape !== 'slab';
    subjPut(c, 'deck', rounded(X(c, -0.44), Y(c, open ? -0.02 : -0.3), c.u * 0.88, c.u * (open ? 0.34 : 0.6), c.u * 0.03), shell);
    subjPut(c, 'screen', rounded(X(c, -0.38), Y(c, open ? -0.06 : -0.24), c.u * 0.76, c.u * (open ? 0.06 : 0.44), c.u * 0.02), c.accent);
    if (open) {
      subjPut(c, 'lid', poly([{ x: X(c, -0.4), y: Y(c, -0.04) }, { x: X(c, 0.4), y: Y(c, -0.04) }, { x: X(c, 0.46), y: Y(c, -0.44) }, { x: X(c, -0.34), y: Y(c, -0.44) }]), shade(c.tone, -0.08));
      subjPut(c, 'display', poly([{ x: X(c, -0.34), y: Y(c, -0.08) }, { x: X(c, 0.34), y: Y(c, -0.08) }, { x: X(c, 0.4), y: Y(c, -0.4) }, { x: X(c, -0.28), y: Y(c, -0.4) }]), c.accent);
      for (let index = 0; index < 4; index++)
        subjPut(c, `code line ${index + 1}`, rounded(X(c, -0.26), Y(c, -0.36 + index * 0.07), c.u * (0.3 + (index % 2) * 0.16), c.u * 0.028, c.u * 0.012), shade(c.tone, 0.5), 0.85);
      for (let row = 0; row < 3; row++)
        for (let col = 0; col < 10; col++)
          subjPut(c, `key ${row + 1}-${col + 1}`, rounded(X(c, -0.4 + col * 0.082), Y(c, 0.04 + row * 0.078), c.u * 0.068, c.u * 0.056, c.u * 0.012), shade(c.tone, 0.34), 0.92);
    } else {
      for (let row = 0; row < 4; row++)
        for (let col = 0; col < 11; col++)
          subjPut(c, `key ${row + 1}-${col + 1}`, rounded(X(c, -0.4 + col * 0.075), Y(c, -0.24 + row * 0.13), c.u * 0.062, c.u * 0.1, c.u * 0.012), shade(c.tone, 0.34), 0.9);
      subjPut(c, 'space bar', rounded(X(c, -0.22), Y(c, 0.19), c.u * 0.46, c.u * 0.08, c.u * 0.014), shade(c.tone, 0.44));
      if (subjFlag(s.lit)) subjPut(c, 'lit keycap', rounded(X(c, -0.1), Y(c, 0.02), c.u * 0.062, c.u * 0.1, c.u * 0.012), c.accent);
    }
    if (subjFlag(s.pen)) {
      subjPut(c, 'stylus', poly([{ x: X(c, 0.46), y: Y(c, -0.3) }, { x: X(c, 0.52), y: Y(c, -0.34) }, { x: X(c, 0.52), y: Y(c, 0.2) }, { x: X(c, 0.46), y: Y(c, 0.2) }]), c.accent);
      subjPut(c, 'stylus tip', poly([{ x: X(c, 0.46), y: Y(c, 0.2) }, { x: X(c, 0.52), y: Y(c, 0.2) }, { x: X(c, 0.49), y: Y(c, 0.3) }]), shade(c.tone, -0.3));
    }
  } else if (shape === 'rack' || shape === 'server' || shape === 'stack') {
    const rows = subjNum(s.rows, shape === 'stack' ? 4 : 5);
    subjPut(c, 'frame', rounded(X(c, -0.34), Y(c, -0.46), c.u * 0.68, c.u * 0.92, c.u * 0.03), shade(c.tone, -0.1));
    for (let index = 0; index < rows; index++) {
      const y = -0.4 + index * (0.82 / rows);
      subjPut(c, `unit ${index + 1}`, rounded(X(c, -0.29), Y(c, y), c.u * 0.58, c.u * (0.82 / rows - 0.05), c.u * 0.016), shell);
      subjPut(c, `vent ${index + 1}`, rounded(X(c, -0.24), Y(c, y + 0.012), c.u * 0.24, c.u * (0.82 / rows - 0.09), c.u * 0.01), shade(c.tone, -0.3), 0.8);
      subjPut(c, `light ${index + 1}`, circle(X(c, 0.22), Y(c, y + 0.03), c.u * 0.018), index % 2 ? c.accent : '#e8f4a0');
    }
    subjInk(c, 'cable', `M${n(X(c, 0.34))} ${n(Y(c, 0.4))}C${n(X(c, 0.56))} ${n(Y(c, 0.3))} ${n(X(c, 0.4))} ${n(Y(c, 0.02))} ${n(X(c, 0.6))} ${n(Y(c, -0.1))}`, 0.024, shade(c.tone, -0.3));
  } else if (shape === 'board' || shape === 'circuit') {
    subjPut(c, 'board', rounded(X(c, -0.44), Y(c, -0.34), c.u * 0.88, c.u * 0.68, c.u * 0.04), shell);
    subjPut(c, 'silkscreen', rounded(X(c, -0.38), Y(c, -0.28), c.u * 0.76, c.u * 0.56, c.u * 0.03), shade(c.tone, -0.32), 0.85);
    for (let index = 0; index < 5; index++)
      subjInk(c, `trace ${index + 1}`, `M${n(X(c, -0.34))} ${n(Y(c, -0.2 + index * 0.1))}L${n(X(c, -0.1 + (index % 2) * 0.1))} ${n(Y(c, -0.2 + index * 0.1))}L${n(X(c, -0.06 + (index % 2) * 0.1))} ${n(Y(c, -0.1 + index * 0.1))}L${n(X(c, 0.3))} ${n(Y(c, -0.1 + index * 0.1))}`, 0.014, c.accent, 0.9);
    subjPut(c, 'chip', rounded(X(c, -0.12), Y(c, -0.12), c.u * 0.24, c.u * 0.22, c.u * 0.02), shade(c.tone, -0.5));
    for (let index = 0; index < 4; index++) {
      subjPut(c, `pin left ${index + 1}`, rounded(X(c, -0.19), Y(c, -0.08 + index * 0.05), c.u * 0.07, c.u * 0.022, c.u * 0.006), shade(c.tone, 0.5));
      subjPut(c, `pin right ${index + 1}`, rounded(X(c, 0.12), Y(c, -0.08 + index * 0.05), c.u * 0.07, c.u * 0.022, c.u * 0.006), shade(c.tone, 0.5));
    }
    for (let index = 0; index < 3; index++) subjPut(c, `capacitor ${index + 1}`, circle(X(c, 0.24 - index * 0.06), Y(c, 0.2), c.u * 0.028), c.accent);
    subjPut(c, 'node', circle(X(c, 0.3), Y(c, -0.22), c.u * 0.045), '#e8f4a0');
  } else if (shape === 'shield') {
    subjPut(c, 'shield', curvePath([{ x: X(c, 0), y: Y(c, 0.46) }, { x: X(c, -0.36), y: Y(c, 0.2) }, { x: X(c, -0.34), y: Y(c, -0.36) }, { x: X(c, 0), y: Y(c, -0.44) }, { x: X(c, 0.34), y: Y(c, -0.36) }, { x: X(c, 0.36), y: Y(c, 0.2) }]), shell);
    subjInk(c, 'inner edge', `M${n(X(c, -0.26))} ${n(Y(c, -0.29))}L${n(X(c, 0))} ${n(Y(c, -0.36))}L${n(X(c, 0.26))} ${n(Y(c, -0.29))}L${n(X(c, 0.27))} ${n(Y(c, 0.16))}L${n(X(c, 0))} ${n(Y(c, 0.38))}L${n(X(c, -0.27))} ${n(Y(c, 0.16))}Z`, 0.02, c.accent);
    if (subjFlag(s.lock)) {
      subjPut(c, 'lock body', rounded(X(c, -0.12), Y(c, -0.06), c.u * 0.24, c.u * 0.22, c.u * 0.03), c.accent);
      subjInk(c, 'shackle', `M${n(X(c, -0.07))} ${n(Y(c, -0.06))}C${n(X(c, -0.07))} ${n(Y(c, -0.28))} ${n(X(c, 0.07))} ${n(Y(c, -0.28))} ${n(X(c, 0.07))} ${n(Y(c, -0.06))}`, 0.028, shade(c.tone, 0.4));
      subjPut(c, 'keyway', circle(X(c, 0), Y(c, 0.02), c.u * 0.035), shade(c.tone, -0.4));
    }
    if (subjFlag(s.check))
      subjInk(c, 'check', `M${n(X(c, -0.14))} ${n(Y(c, 0.02))}L${n(X(c, -0.03))} ${n(Y(c, 0.15))}L${n(X(c, 0.18))} ${n(Y(c, -0.16))}`, 0.05, '#f7f4ea');
  } else if (shape === 'scan') {
    subjPut(c, 'eye', curvePath([{ x: X(c, -0.44), y: Y(c, 0) }, { x: X(c, 0), y: Y(c, -0.34) }, { x: X(c, 0.44), y: Y(c, 0) }, { x: X(c, 0), y: Y(c, 0.34) }]), shade(c.tone, 0.42));
    subjPut(c, 'iris', circle(X(c, 0), Y(c, 0), c.u * 0.17), c.accent);
    subjPut(c, 'pupil', circle(X(c, 0), Y(c, 0), c.u * 0.08), shade(c.tone, -0.6));
    subjPut(c, 'glint', circle(X(c, 0.05), Y(c, -0.05), c.u * 0.03), '#f7f4ea', 0.9);
    subjInk(c, 'scan line', `M${n(X(c, -0.4))} ${n(Y(c, 0.1))}L${n(X(c, 0.4))} ${n(Y(c, 0.1))}`, 0.022, '#f7f4ea', 0.85);
    for (let index = 0; index < 3; index++) subjInk(c, `beam ${index + 1}`, `M${n(X(c, -0.44))} ${n(Y(c, -0.16 + index * 0.16))}L${n(X(c, 0.44))} ${n(Y(c, -0.16 + index * 0.16))}`, 0.008, shade(c.tone, -0.4), 0.5);
  } else if (shape === 'network') {
    const nodes: number[][] = [[0, -0.4], [-0.38, -0.12], [0.38, -0.12], [-0.22, 0.3], [0.22, 0.3], [0, 0]];
    nodes.forEach((node, index) => {
      if (index === nodes.length - 1) return;
      subjInk(c, `link ${index + 1}`, `M${n(X(c, node[0]))} ${n(Y(c, node[1]))}L${n(X(c, 0))} ${n(Y(c, 0))}`, 0.02, shade(c.tone, -0.2));
      subjInk(c, `link cross ${index + 1}`, `M${n(X(c, node[0]))} ${n(Y(c, node[1]))}L${n(X(c, nodes[(index + 1) % 5][0]))} ${n(Y(c, nodes[(index + 1) % 5][1]))}`, 0.012, shade(c.tone, 0.3), 0.7);
    });
    nodes.forEach((node, index) => {
      subjPut(c, index === nodes.length - 1 ? 'hub node' : `node ${index + 1}`, circle(X(c, node[0]), Y(c, node[1]), c.u * (index === nodes.length - 1 ? 0.12 : 0.08)), index === nodes.length - 1 ? c.accent : shell);
      subjPut(c, `node core ${index + 1}`, circle(X(c, node[0]), Y(c, node[1]), c.u * 0.03), shade(c.tone, -0.3));
    });
  } else if (shape === 'chart') {
    subjPut(c, 'panel', rounded(X(c, -0.44), Y(c, -0.4), c.u * 0.88, c.u * 0.8, c.u * 0.03), shell);
    subjPut(c, 'plot', rounded(X(c, -0.36), Y(c, -0.32), c.u * 0.72, c.u * 0.64, c.u * 0.02), shade(c.tone, -0.28));
    for (let index = 0; index < 5; index++)
      subjPut(c, `bar ${index + 1}`, rounded(X(c, -0.3 + index * 0.14), Y(c, 0.26 - (0.08 + index * 0.08)), c.u * 0.1, c.u * (0.08 + index * 0.08), c.u * 0.012), index === 4 ? c.accent : shade(c.tone, 0.32));
    subjInk(c, 'trend', `M${n(X(c, -0.32))} ${n(Y(c, 0.2))}L${n(X(c, -0.1))} ${n(Y(c, -0.02))}L${n(X(c, 0.08))} ${n(Y(c, 0.08))}L${n(X(c, 0.32))} ${n(Y(c, -0.28))}`, 0.024, '#f7f4ea');
    subjPut(c, 'trend arrow', poly([{ x: X(c, 0.32), y: Y(c, -0.34) }, { x: X(c, 0.4), y: Y(c, -0.26) }, { x: X(c, 0.28), y: Y(c, -0.2) }]), '#f7f4ea');
    subjInk(c, 'axis', `M${n(X(c, -0.36))} ${n(Y(c, 0.32))}L${n(X(c, 0.36))} ${n(Y(c, 0.32))}M${n(X(c, -0.36))} ${n(Y(c, 0.32))}L${n(X(c, -0.36))} ${n(Y(c, -0.34))}`, 0.02, shade(c.tone, 0.42));
  } else if (shape === 'battery') {
    subjPut(c, 'cell', rounded(X(c, -0.42), Y(c, -0.22), c.u * 0.78, c.u * 0.44, c.u * 0.04), shell);
    subjPut(c, 'terminal', rounded(X(c, 0.36), Y(c, -0.08), c.u * 0.1, c.u * 0.16, c.u * 0.02), c.accent);
    for (let index = 0; index < 4; index++)
      subjPut(c, `charge ${index + 1}`, rounded(X(c, -0.36 + index * 0.18), Y(c, -0.16), c.u * 0.14, c.u * 0.32, c.u * 0.02), index < subjNum(s.level, 3) ? c.accent : shade(c.tone, -0.32), index < 3 ? 1 : 0.85);
    subjPut(c, 'plus', poly([{ x: X(c, -0.5), y: Y(c, -0.05) }, { x: X(c, -0.42), y: Y(c, -0.05) }, { x: X(c, -0.42), y: Y(c, 0.05) }, { x: X(c, -0.5), y: Y(c, 0.05) }]), shade(c.tone, 0.4));
  } else if (shape === 'magnet') {
    const band = 0.3;
    subjPut(c, 'leg left', poly([{ x: X(c, -band - 0.14), y: Y(c, -0.4) }, { x: X(c, -band + 0.06), y: Y(c, -0.4) }, { x: X(c, -band + 0.06), y: Y(c, 0.1) }, { x: X(c, -band - 0.14), y: Y(c, 0.1) }]), shell);
    subjPut(c, 'leg right', poly([{ x: X(c, band - 0.06), y: Y(c, -0.4) }, { x: X(c, band + 0.14), y: Y(c, -0.4) }, { x: X(c, band + 0.14), y: Y(c, 0.1) }, { x: X(c, band - 0.06), y: Y(c, 0.1) }]), shell);
    subjPut(c, 'yoke', poly([{ x: X(c, -band - 0.14), y: Y(c, -0.4) }, { x: X(c, band + 0.14), y: Y(c, -0.4) }, { x: X(c, band + 0.14), y: Y(c, -0.2) }, { x: X(c, -band - 0.14), y: Y(c, -0.2) }]), c.accent);
    [-1, 1].forEach((dir) => {
      subjPut(c, dir > 0 ? 'pole right' : 'pole left', rounded(X(c, dir * band - 0.04), Y(c, 0.1), c.u * 0.18, c.u * 0.12, c.u * 0.02), shade(c.tone, 0.42));
      for (let index = 0; index < 3; index++)
        subjInk(c, `field line ${index + 1}`, `M${n(X(c, dir * (band - 0.02)))} ${n(Y(c, 0.24))}C${n(X(c, dir * (band + 0.2 + index * 0.08)))} ${n(Y(c, 0.4 + index * 0.06))} ${n(X(c, dir * (band + 0.1 + index * 0.06)))} ${n(Y(c, 0.54))} ${n(X(c, 0))} ${n(Y(c, 0.56 + index * 0.02))}`, 0.014, shade(c.tone, -0.1), 0.7);
    });
  } else if (shape === 'dna') {
    subjInk(c, 'strand near', Array.from({ length: 9 }, (_, index) => `${index ? 'L' : 'M'}${n(X(c, Math.sin(index * 0.72) * 0.24))} ${n(Y(c, -0.46 + index * 0.115))}`).join(''), 0.032, shell);
    subjInk(c, 'strand far', Array.from({ length: 9 }, (_, index) => `${index ? 'L' : 'M'}${n(X(c, -Math.sin(index * 0.72) * 0.24))} ${n(Y(c, -0.46 + index * 0.115))}`).join(''), 0.032, c.accent);
    for (let index = 0; index < 8; index++) {
      const y = -0.4 + index * 0.115;
      const spread = Math.sin((index + 0.5) * 0.72) * 0.24;
      subjPut(c, `rung ${index + 1}`, rounded(X(c, -Math.abs(spread)), Y(c, y), c.u * Math.abs(spread) * 2, c.u * 0.028, c.u * 0.012), index % 2 ? shade(c.tone, 0.4) : shade(c.accent, 0.2));
    }
  } else if (shape === 'chain') {
    subjPut(c, 'block top', poly([{ x: X(c, -0.34), y: Y(c, -0.16) }, { x: X(c, 0.02), y: Y(c, -0.34) }, { x: X(c, 0.38), y: Y(c, -0.16) }, { x: X(c, 0.02), y: Y(c, 0.02) }]), shade(c.tone, 0.42));
    subjPut(c, 'block left', poly([{ x: X(c, -0.34), y: Y(c, -0.16) }, { x: X(c, 0.02), y: Y(c, 0.02) }, { x: X(c, 0.02), y: Y(c, 0.4) }, { x: X(c, -0.34), y: Y(c, 0.22) }]), shell);
    subjPut(c, 'block right', poly([{ x: X(c, 0.02), y: Y(c, 0.02) }, { x: X(c, 0.38), y: Y(c, -0.16) }, { x: X(c, 0.38), y: Y(c, 0.22) }, { x: X(c, 0.02), y: Y(c, 0.4) }]), shade(c.tone, -0.22));
    subjPut(c, 'block seal', circle(X(c, -0.16), Y(c, 0.08), c.u * 0.07), c.accent, 0.9);
    for (let index = 0; index < 3; index++) {
      const x = 0.48 + index * 0.15;
      const y = -0.42 + index * 0.17;
      subjPut(c, `link ${index + 1}`, ring(X(c, x), Y(c, y), c.u * 0.11, c.u * 0.056), index % 2 ? c.accent : shell);
    }
  } else if (shape === 'flag') {
    subjPut(c, 'pole', rounded(X(c, -0.46), Y(c, -0.5), c.u * 0.05, c.u * 1.04, c.u * 0.02), shade(c.tone, -0.35));
    subjPut(c, 'finial', circle(X(c, -0.435), Y(c, -0.52), c.u * 0.045), c.accent);
    subjPut(c, 'banner', curvePath([{ x: X(c, -0.42), y: Y(c, -0.44) }, { x: X(c, 0.1), y: Y(c, -0.52) }, { x: X(c, 0.5), y: Y(c, -0.36) }, { x: X(c, 0.44), y: Y(c, 0.06) }, { x: X(c, -0.02), y: Y(c, -0.06) }, { x: X(c, -0.42), y: Y(c, 0.04) }]), shell);
    subjPut(c, 'banner shade', curvePath([{ x: X(c, -0.42), y: Y(c, -0.18) }, { x: X(c, 0.06), y: Y(c, -0.26) }, { x: X(c, 0.47), y: Y(c, -0.12) }, { x: X(c, 0.44), y: Y(c, 0.06) }, { x: X(c, -0.02), y: Y(c, -0.06) }, { x: X(c, -0.42), y: Y(c, 0.04) }]), shade(c.tone, -0.16), 0.85);
    subjPut(c, 'cross', rounded(X(c, -0.42), Y(c, -0.24), c.u * 0.9, c.u * 0.1, 0), c.accent, 0.9);
    subjPut(c, 'hoist', rounded(X(c, -0.42), Y(c, -0.44), c.u * 0.06, c.u * 0.5, 0), dark, 0.8);
  } else if (shape === 'gift') {
    const ribbon = c.accent;
    subjPut(c, 'box', rounded(X(c, -0.34), Y(c, -0.16), c.u * 0.68, c.u * 0.56, c.u * 0.02), shell);
    subjPut(c, 'box shade', rounded(X(c, -0.34), Y(c, 0.12), c.u * 0.68, c.u * 0.28, c.u * 0.02), shade(c.tone, -0.14), 0.9);
    subjPut(c, 'lid', rounded(X(c, -0.38), Y(c, -0.26), c.u * 0.76, c.u * 0.16, c.u * 0.02), shade(c.tone, 0.22));
    subjPut(c, 'ribbon vertical', rounded(X(c, -0.05), Y(c, -0.26), c.u * 0.1, c.u * 0.66, 0), ribbon);
    subjPut(c, 'ribbon horizontal', rounded(X(c, -0.38), Y(c, -0.02), c.u * 0.76, c.u * 0.1, 0), ribbon);
    [-1, 1].forEach((dir) => subjPut(c, `bow loop ${dir > 0 ? 'right' : 'left'}`, ellipse(X(c, dir * 0.14), Y(c, -0.32), c.u * 0.13, c.u * 0.08, dir * 0.5), ribbon));
    subjPut(c, 'bow knot', circle(X(c, 0), Y(c, -0.3), c.u * 0.05), shade(c.accent, -0.2));
    for (const dir of [-1, 1])
      subjPut(c, `bow tail ${dir > 0 ? 'right' : 'left'}`, poly([{ x: X(c, dir * 0.03), y: Y(c, -0.28) }, { x: X(c, dir * 0.16), y: Y(c, -0.14) }, { x: X(c, dir * 0.08), y: Y(c, -0.12) }]), shade(c.accent, -0.15));
  } else if (shape === 'press') {
    subjPut(c, 'base plate', poly([{ x: X(c, -0.5), y: Y(c, 0.16) }, { x: X(c, 0.5), y: Y(c, 0.16) }, { x: X(c, 0.42), y: Y(c, 0.34) }, { x: X(c, -0.42), y: Y(c, 0.34) }]), shell);
    subjPut(c, 'top plate', poly([{ x: X(c, -0.5), y: Y(c, -0.2) }, { x: X(c, 0.5), y: Y(c, -0.2) }, { x: X(c, 0.42), y: Y(c, -0.02) }, { x: X(c, -0.42), y: Y(c, -0.02) }]), shade(c.tone, 0.2));
    subjPut(c, 'hinge', rounded(X(c, -0.56), Y(c, -0.22), c.u * 0.1, c.u * 0.42, c.u * 0.04), dark);
    subjPut(c, 'handle', rounded(X(c, 0.3), Y(c, -0.36), c.u * 0.26, c.u * 0.08, c.u * 0.03), c.accent);
    subjPut(c, 'handle post', rounded(X(c, 0.42), Y(c, -0.3), c.u * 0.05, c.u * 0.12, 0), dark);
    for (let index = 0; index < 5; index++)
      subjPut(c, `grill bar ${index + 1}`, rounded(X(c, -0.36 + index * 0.18), Y(c, -0.02), c.u * 0.06, c.u * 0.2, 0), shade(c.tone, -0.3), 0.85);
    subjPut(c, 'indicator', circle(X(c, -0.44), Y(c, 0.26), c.u * 0.026), c.accent);
  } else {
    const tall = shape === 'box';
    subjPut(c, 'case', rounded(X(c, tall ? -0.26 : -0.4), Y(c, tall ? -0.44 : -0.26), c.u * (tall ? 0.52 : 0.8), c.u * (tall ? 0.88 : 0.52), c.u * 0.04), shell);
    subjPut(c, 'panel', rounded(X(c, tall ? -0.2 : -0.34), Y(c, tall ? -0.38 : -0.2), c.u * (tall ? 0.4 : 0.68), c.u * (tall ? 0.5 : 0.3), c.u * 0.02), shade(c.tone, -0.2));
    subjPut(c, 'slot', rounded(X(c, tall ? -0.14 : -0.28), Y(c, tall ? 0.16 : 0.14), c.u * (tall ? 0.28 : 0.56), c.u * 0.05, c.u * 0.02), shade(c.tone, -0.45));
    subjPut(c, 'indicator', circle(X(c, tall ? 0.16 : 0.3), Y(c, tall ? -0.36 : 0.16), c.u * 0.028), c.accent);
    if (subjFlag(s.handle)) {
      subjInk(c, 'carry handle', `M${n(X(c, tall ? -0.1 : -0.16))} ${n(Y(c, tall ? -0.44 : -0.26))}Q${n(X(c, 0))} ${n(Y(c, tall ? -0.62 : -0.46))} ${n(X(c, tall ? 0.1 : 0.16))} ${n(Y(c, tall ? -0.44 : -0.26))}`, 0.03, shade(c.tone, -0.34));
      subjPut(c, 'latch', rounded(X(c, tall ? 0.18 : 0.3), Y(c, tall ? 0.02 : 0.02), c.u * 0.08, c.u * 0.06, c.u * 0.012), c.accent);
    } else {
      subjInk(c, 'cord', `M${n(X(c, tall ? 0.26 : 0.4))} ${n(Y(c, tall ? 0.3 : 0.26))}C${n(X(c, 0.5))} ${n(Y(c, 0.42))} ${n(X(c, 0.3))} ${n(Y(c, 0.52))} ${n(X(c, 0.52))} ${n(Y(c, 0.56))}`, 0.022, shade(c.tone, -0.24));
    }
    if (subjFlag(s.plug)) {
      subjPut(c, 'pin left', rounded(X(c, -0.06), Y(c, -0.58), c.u * 0.04, c.u * 0.16, c.u * 0.01), shade(c.tone, 0.4));
      subjPut(c, 'pin right', rounded(X(c, 0.04), Y(c, -0.58), c.u * 0.04, c.u * 0.16, c.u * 0.01), shade(c.tone, 0.4));
    }
    if (subjFlag(s.arc))
      for (let index = 0; index < 3; index++)
        subjInk(c, `signal arc ${index + 1}`, `M${n(X(c, 0.1 + index * 0.08))} ${n(Y(c, -0.5))}A${n(c.u * (0.12 + index * 0.08))} ${n(c.u * (0.12 + index * 0.08))} 0 0 1 ${n(X(c, 0.1 + index * 0.08))} ${n(Y(c, -0.1))}`, 0.02, c.accent, 0.85 - index * 0.2);
  }
}

/** Land vehicles: car, lorry, bus, tractor, harvester, excavator, cycle, sledge. */
function propWheeled(c: SubjCtx, s: SubjectSpec) {
  const body = subjTok(s.body, 'car');
  const shell = shade(c.tone, 0.12);
  const dark = shade(c.tone, -0.45);
  const wheelY = subjNum(s.ground, 0.26);
  const wheelR = subjNum(s.wheelSize, 0.15);
  const axles = subjNum(s.axles, 2);
  if (body === 'board' || body === 'sledge' || body === 'skate') {
    subjPut(c, 'deck', rounded(X(c, -0.5), Y(c, 0.06), c.u, c.u * 0.1, c.u * 0.04), shell);
    subjPut(c, 'nose', poly([{ x: X(c, 0.44), y: Y(c, 0.06) }, { x: X(c, 0.6), y: Y(c, -0.06) }, { x: X(c, 0.6), y: Y(c, 0.04) }, { x: X(c, 0.44), y: Y(c, 0.16) }]), shade(c.tone, 0.3));
    if (body === 'sledge') {
      subjInk(c, 'runner', `M${n(X(c, -0.48))} ${n(Y(c, 0.26))}L${n(X(c, 0.52))} ${n(Y(c, 0.26))}C${n(X(c, 0.66))} ${n(Y(c, 0.26))} ${n(X(c, 0.62))} ${n(Y(c, 0.02))} ${n(X(c, 0.5))} ${n(Y(c, 0.02))}`, 0.032, dark);
      subjInk(c, 'rope', `M${n(X(c, -0.48))} ${n(Y(c, 0.1))}C${n(X(c, -0.66))} ${n(Y(c, -0.04))} ${n(X(c, -0.5))} ${n(Y(c, -0.26))} ${n(X(c, -0.68))} ${n(Y(c, -0.34))}`, 0.022, c.accent);
      subjPut(c, 'seat', rounded(X(c, -0.2), Y(c, -0.06), c.u * 0.3, c.u * 0.12, c.u * 0.03), c.accent);
    } else {
      [-0.3, 0.3].forEach((x, index) => {
        subjPut(c, `truck ${index + 1}`, rounded(X(c, x - 0.07), Y(c, 0.16), c.u * 0.14, c.u * 0.07, c.u * 0.02), dark);
        subjPut(c, `wheel ${index + 1}`, circle(X(c, x), Y(c, 0.26), c.u * 0.08), shade(c.tone, -0.2));
        subjPut(c, `hub ${index + 1}`, circle(X(c, x), Y(c, 0.26), c.u * 0.03), c.accent);
      });
    }
  } else if (body === 'cycle') {
    [-0.32, 0.32].forEach((x, index) => {
      subjPut(c, index ? 'wheel rear' : 'wheel front', circle(X(c, x), Y(c, wheelY), c.u * 0.2), dark);
      subjPut(c, index ? 'tyre rear' : 'tyre front', ring(X(c, x), Y(c, wheelY), c.u * 0.2, c.u * 0.16), shell);
      for (let spoke = 0; spoke < 4; spoke++) {
        const a = (spoke / 4) * Math.PI;
        subjInk(c, 'spoke', `M${n(X(c, x - Math.cos(a) * 0.16))} ${n(Y(c, wheelY - Math.sin(a) * 0.16))}L${n(X(c, x + Math.cos(a) * 0.16))} ${n(Y(c, wheelY + Math.sin(a) * 0.16))}`, 0.01, shade(c.tone, 0.4), 0.8);
      }
    });
    subjInk(c, 'frame', `M${n(X(c, -0.32))} ${n(Y(c, wheelY))}L${n(X(c, -0.06))} ${n(Y(c, wheelY))}L${n(X(c, -0.2))} ${n(Y(c, -0.1))}Z`, 0.03, c.tone);
    subjInk(c, 'fork', `M${n(X(c, 0.32))} ${n(Y(c, wheelY))}L${n(X(c, 0.2))} ${n(Y(c, -0.14))}L${n(X(c, 0.02))} ${n(Y(c, -0.12))}`, 0.028, c.tone);
    subjPut(c, 'saddle', rounded(X(c, -0.24), Y(c, -0.2), c.u * 0.16, c.u * 0.06, c.u * 0.03), dark);
    subjInk(c, 'bar', `M${n(X(c, 0.02))} ${n(Y(c, -0.14))}L${n(X(c, 0.14))} ${n(Y(c, -0.24))}L${n(X(c, 0.26))} ${n(Y(c, -0.22))}`, 0.026, dark);
    subjPut(c, 'pedal', circle(X(c, -0.06), Y(c, wheelY), c.u * 0.05), c.accent);
  } else {
    const long = body === 'bus' || body === 'lorry' || body === 'tanker' || body === 'train' || body === 'trailer';
    const left = long ? -0.62 : -0.46;
    const right = long ? 0.62 : 0.46;
    const roof = body === 'double' ? -0.44 : -0.26;
    subjPut(c, 'chassis', rounded(X(c, left), Y(c, 0.1), c.u * (right - left), c.u * 0.12, c.u * 0.02), dark);
    subjPut(c, 'body', rounded(X(c, left + 0.02), Y(c, roof), c.u * (right - left - 0.04), c.u * (0.14 - roof), c.u * 0.06), shell);
    if (body === 'tractor' || body === 'digger' || body === 'loader' || body === 'roller' || body === 'mixer') {
      subjPut(c, 'bonnet', rounded(X(c, 0.08), Y(c, -0.1), c.u * 0.4, c.u * 0.2, c.u * 0.03), shade(c.tone, 0.28));
      subjPut(c, 'cab', poly([{ x: X(c, -0.3), y: Y(c, 0.08) }, { x: X(c, -0.3), y: Y(c, -0.36) }, { x: X(c, 0.06), y: Y(c, -0.36) }, { x: X(c, 0.08), y: Y(c, 0.08) }]), shell);
      subjPut(c, 'cab glass', poly([{ x: X(c, -0.24), y: Y(c, 0.0) }, { x: X(c, -0.24), y: Y(c, -0.3) }, { x: X(c, 0.02), y: Y(c, -0.3) }, { x: X(c, 0.03), y: Y(c, 0.0) }]), c.accent, 0.9);
      subjPut(c, 'exhaust', rounded(X(c, 0.14), Y(c, -0.34), c.u * 0.05, c.u * 0.24, c.u * 0.02), dark);
      if (subjFlag(s.canopy)) subjPut(c, 'canopy', poly([{ x: X(c, -0.34), y: Y(c, -0.36) }, { x: X(c, 0.1), y: Y(c, -0.36) }, { x: X(c, 0.06), y: Y(c, -0.46) }, { x: X(c, -0.3), y: Y(c, -0.46) }]), shade(c.tone, -0.2));
    } else if (body === 'bus' || body === 'double') {
      for (let index = 0; index < 4; index++)
        subjPut(c, `window ${index + 1}`, rounded(X(c, left + 0.08 + index * 0.29), Y(c, roof + 0.06), c.u * 0.24, c.u * 0.16, c.u * 0.02), c.accent, 0.92);
      subjPut(c, 'destination blind', rounded(X(c, left + 0.1), Y(c, roof - 0.02), c.u * 0.5, c.u * 0.05, c.u * 0.01), shade(c.tone, -0.3));
      if (body === 'double') subjPut(c, 'deck line', rounded(X(c, left + 0.02), Y(c, -0.06), c.u * (right - left - 0.04), c.u * 0.035, c.u * 0.01), shade(c.tone, -0.22));
    } else if (body === 'car' || body === 'hatch' || body === 'taxi') {
      subjPut(c, 'cabin', curvePath([{ x: X(c, -0.26), y: Y(c, -0.24) }, { x: X(c, -0.12), y: Y(c, -0.44) }, { x: X(c, 0.14), y: Y(c, -0.44) }, { x: X(c, 0.3), y: Y(c, -0.24) }]), shell);
      subjPut(c, 'windscreen', poly([{ x: X(c, 0.06), y: Y(c, -0.28) }, { x: X(c, 0.13), y: Y(c, -0.4) }, { x: X(c, 0.26), y: Y(c, -0.28) }]), c.accent, 0.9);
      subjPut(c, 'rear glass', poly([{ x: X(c, -0.22), y: Y(c, -0.28) }, { x: X(c, -0.1), y: Y(c, -0.4) }, { x: X(c, -0.02), y: Y(c, -0.28) }]), c.accent, 0.85);
      subjPut(c, 'side glass', rounded(X(c, -0.08), Y(c, -0.4), c.u * 0.18, c.u * 0.12, c.u * 0.02), c.accent, 0.9);
    } else if (body === 'tanker') {
      subjPut(c, 'tank', rounded(X(c, -0.56), Y(c, -0.32), c.u * 0.9, c.u * 0.42, c.u * 0.2), shade(c.tone, 0.36));
      subjPut(c, 'tank band', rounded(X(c, -0.1), Y(c, -0.32), c.u * 0.06, c.u * 0.42, c.u * 0.01), dark);
      subjPut(c, 'cab', rounded(X(c, 0.36), Y(c, -0.3), c.u * 0.26, c.u * 0.4, c.u * 0.04), shell);
    } else if (body === 'lorry' || body === 'tipper' || body === 'pickup' || body === 'dumper') {
      subjPut(c, 'box', rounded(X(c, -0.6), Y(c, -0.4), c.u * 0.76, c.u * 0.5, c.u * 0.03), shade(c.tone, 0.24));
      subjPut(c, 'cab', rounded(X(c, 0.2), Y(c, -0.3), c.u * 0.4, c.u * 0.4, c.u * 0.05), shell);
      subjPut(c, 'cab window', rounded(X(c, 0.3), Y(c, -0.24), c.u * 0.22, c.u * 0.16, c.u * 0.02), c.accent, 0.92);
      if (body === 'tipper') subjPut(c, 'tipped bed', poly([{ x: X(c, -0.6), y: Y(c, -0.34) }, { x: X(c, 0.14), y: Y(c, -0.58) }, { x: X(c, 0.16), y: Y(c, -0.18) }, { x: X(c, -0.58), y: Y(c, 0.04) }]), shade(c.tone, 0.3));
      if (body === 'pickup') subjPut(c, 'load', poly([{ x: X(c, -0.5), y: Y(c, -0.22) }, { x: X(c, -0.1), y: Y(c, -0.3) }, { x: X(c, -0.06), y: Y(c, -0.12) }, { x: X(c, -0.52), y: Y(c, -0.1) }]), c.accent);
    } else if (body === 'train' || body === 'loco') {
      subjPut(c, 'nose', poly([{ x: X(c, right), y: Y(c, roof) }, { x: X(c, right + 0.14), y: Y(c, -0.04) }, { x: X(c, right + 0.14), y: Y(c, 0.1) }, { x: X(c, right), y: Y(c, 0.1) }]), shell);
      subjPut(c, 'cab window', rounded(X(c, right - 0.24), Y(c, roof + 0.06), c.u * 0.2, c.u * 0.14, c.u * 0.03), c.accent, 0.92);
      subjPut(c, 'stripe', rounded(X(c, left), Y(c, -0.06), c.u * (right - left), c.u * 0.06, c.u * 0.01), c.accent);
      subjInk(c, 'rail', `M${n(X(c, left - 0.06))} ${n(Y(c, 0.3))}L${n(X(c, right + 0.2))} ${n(Y(c, 0.3))}`, 0.03, dark);
      for (let index = 0; index < 8; index++) subjPut(c, `sleeper ${index + 1}`, rounded(X(c, left - 0.04 + index * 0.17), Y(c, 0.32), c.u * 0.1, c.u * 0.03, 0), shade(c.tone, -0.3));
    } else {
      subjPut(c, 'bed', rounded(X(c, left + 0.02), Y(c, roof + 0.06), c.u * (right - left - 0.04), c.u * 0.28, c.u * 0.03), shade(c.tone, 0.3));
      subjPut(c, 'cab', rounded(X(c, right - 0.32), Y(c, roof), c.u * 0.3, c.u * 0.3, c.u * 0.04), shell);
    }
    if (body === 'digger' || subjFlag(s.boom)) {
      subjInk(c, 'boom', `M${n(X(c, -0.02))} ${n(Y(c, -0.18))}L${n(X(c, 0.36))} ${n(Y(c, -0.5))}L${n(X(c, 0.6))} ${n(Y(c, -0.3))}`, 0.05, shade(c.tone, 0.24));
      subjInk(c, 'ram', `M${n(X(c, 0.06))} ${n(Y(c, -0.4))}L${n(X(c, 0.34))} ${n(Y(c, -0.56))}`, 0.024, dark);
      subjPut(c, 'bucket', poly([{ x: X(c, 0.56), y: Y(c, -0.32) }, { x: X(c, 0.76), y: Y(c, -0.28) }, { x: X(c, 0.72), y: Y(c, -0.08) }, { x: X(c, 0.54), y: Y(c, -0.12) }]), shade(c.tone, 0.34));
      for (let index = 0; index < 3; index++) subjPut(c, `bucket tooth ${index + 1}`, poly([{ x: X(c, 0.7), y: Y(c, -0.26 + index * 0.07) }, { x: X(c, 0.78), y: Y(c, -0.24 + index * 0.07) }, { x: X(c, 0.7), y: Y(c, -0.19 + index * 0.07) }]), dark);
    }
    if (body === 'roller' || subjFlag(s.drum)) subjPut(c, 'drum', rounded(X(c, 0.28), Y(c, 0.02), c.u * 0.4, c.u * 0.34, c.u * 0.17), shade(c.tone, 0.32));
    if (body === 'mixer' || subjFlag(s.drum)) {
      subjPut(c, 'drum', ellipse(X(c, -0.16), Y(c, -0.16), c.u * 0.3, c.u * 0.24, -0.35), shade(c.tone, 0.34));
      for (let index = 0; index < 3; index++) subjInk(c, `drum fin ${index + 1}`, `M${n(X(c, -0.36 + index * 0.16))} ${n(Y(c, -0.34))}L${n(X(c, -0.22 + index * 0.16))} ${n(Y(c, 0.02))}`, 0.026, dark, 0.8);
    }
    if (subjFlag(s.reel)) {
      subjPut(c, 'reel', circle(X(c, -0.44), Y(c, -0.3), c.u * 0.16), shell);
      for (let index = 0; index < 8; index++) {
        const a = (index / 8) * TAU;
        subjInk(c, 'reel spoke', `M${n(X(c, -0.44))} ${n(Y(c, -0.3))}L${n(X(c, -0.44 + Math.cos(a) * 0.15))} ${n(Y(c, -0.3 + Math.sin(a) * 0.15))}`, 0.014, dark);
      }
    }
    if (subjFlag(s.mast)) {
      subjInk(c, 'mast', `M${n(X(c, 0.3))} ${n(Y(c, 0.06))}L${n(X(c, 0.3))} ${n(Y(c, -0.56))}`, 0.036, dark);
      subjPut(c, 'fork', poly([{ x: X(c, 0.18), y: Y(c, -0.02) }, { x: X(c, 0.44), y: Y(c, -0.02) }, { x: X(c, 0.44), y: Y(c, 0.04) }, { x: X(c, 0.18), y: Y(c, 0.04) }]), shade(c.tone, 0.4));
      subjPut(c, 'pallet', rounded(X(c, 0.1), Y(c, -0.2), c.u * 0.42, c.u * 0.12, c.u * 0.01), c.accent);
    }
    if (subjFlag(s.plough)) {
      subjInk(c, 'beam', `M${n(X(c, -0.4))} ${n(Y(c, 0.02))}L${n(X(c, -0.74))} ${n(Y(c, 0.14))}`, 0.032, dark);
      subjPut(c, 'mouldboard', curvePath([{ x: X(c, -0.7), y: Y(c, 0.1) }, { x: X(c, -0.86), y: Y(c, -0.06) }, { x: X(c, -0.74), y: Y(c, -0.16) }, { x: X(c, -0.62), y: Y(c, 0.04) }]), shade(c.tone, 0.4));
    }
    if (body === 'digger' || subjFlag(s.track)) {
      subjPut(c, 'track', rounded(X(c, -0.5), Y(c, wheelY - 0.1), c.u, c.u * 0.22, c.u * 0.11), dark);
      subjPut(c, 'track inner', rounded(X(c, -0.44), Y(c, wheelY - 0.05), c.u * 0.88, c.u * 0.12, c.u * 0.06), shell);
      for (let index = 0; index < 7; index++) subjPut(c, `track link ${index + 1}`, rounded(X(c, -0.44 + index * 0.14), Y(c, wheelY + 0.02), c.u * 0.09, c.u * 0.05, c.u * 0.01), shade(c.tone, -0.2));
    } else {
      for (let index = 0; index < axles; index++) {
        const x = left + 0.14 + (index * (right - left - 0.28)) / Math.max(1, axles - 1);
        subjPut(c, `tyre ${index + 1}`, circle(X(c, x), Y(c, wheelY + 0.04), c.u * wheelR), dark);
        subjPut(c, `rim ${index + 1}`, circle(X(c, x), Y(c, wheelY + 0.04), c.u * wheelR * 0.44), shade(c.tone, 0.46));
        subjPut(c, `hub ${index + 1}`, circle(X(c, x), Y(c, wheelY + 0.04), c.u * wheelR * 0.16), c.accent);
      }
    }
    if (subjFlag(s.lamp)) {
      subjPut(c, 'headlamp', circle(X(c, right - 0.02), Y(c, -0.06), c.u * 0.04), '#f8e9b8');
      subjPut(c, 'lamp glow', ellipse(X(c, right + 0.16), Y(c, -0.06), c.u * 0.16, c.u * 0.07, 0), '#f8e9b8', 0.3);
    }
    subjInk(c, 'ground', `M${n(X(c, left - 0.1))} ${n(Y(c, wheelY + 0.2 + wheelR))}L${n(X(c, right + 0.1))} ${n(Y(c, wheelY + 0.2 + wheelR))}`, 0.02, shade(c.tone, -0.35), 0.7);
  }
}

/** Air: aeroplane, biplane, glider, helicopter, parachute, kite, rocket-shaped craft. */
function propAir(c: SubjCtx, s: SubjectSpec) {
  const body = subjTok(s.body, 'mono');
  const shell = shade(c.tone, 0.14);
  const dark = shade(c.tone, -0.4);
  if (body === 'heli') {
    subjPut(c, 'fuselage', curvePath([{ x: X(c, -0.5), y: Y(c, -0.04) }, { x: X(c, -0.1), y: Y(c, -0.24) }, { x: X(c, 0.34), y: Y(c, -0.14) }, { x: X(c, 0.34), y: Y(c, 0.12) }, { x: X(c, -0.12), y: Y(c, 0.18) }]), shell);
    subjPut(c, 'cockpit', ellipse(X(c, 0.2), Y(c, -0.06), c.u * 0.16, c.u * 0.12), c.accent, 0.9);
    subjPut(c, 'tail boom', poly([{ x: X(c, -0.48), y: Y(c, -0.06) }, { x: X(c, -0.8), y: Y(c, -0.16) }, { x: X(c, -0.8), y: Y(c, -0.04) }, { x: X(c, -0.48), y: Y(c, 0.04) }]), shell);
    subjPut(c, 'tail fin', poly([{ x: X(c, -0.72), y: Y(c, -0.12) }, { x: X(c, -0.8), y: Y(c, -0.36) }, { x: X(c, -0.66), y: Y(c, -0.3) }]), c.accent);
    subjInk(c, 'mast', `M${n(X(c, 0.02))} ${n(Y(c, -0.24))}L${n(X(c, 0.02))} ${n(Y(c, -0.36))}`, 0.03, dark);
    subjPut(c, 'rotor', poly([{ x: X(c, -0.62), y: Y(c, -0.38) }, { x: X(c, 0.66), y: Y(c, -0.4) }, { x: X(c, 0.66), y: Y(c, -0.35) }, { x: X(c, -0.62), y: Y(c, -0.33) }]), shade(c.tone, 0.42));
    subjPut(c, 'rotor blur', ellipse(X(c, 0.02), Y(c, -0.37), c.u * 0.66, c.u * 0.05), c.accent, 0.22);
    subjInk(c, 'skid', `M${n(X(c, -0.14))} ${n(Y(c, 0.34))}L${n(X(c, 0.36))} ${n(Y(c, 0.34))}M${n(X(c, -0.06))} ${n(Y(c, 0.16))}L${n(X(c, -0.14))} ${n(Y(c, 0.34))}M${n(X(c, 0.24))} ${n(Y(c, 0.12))}L${n(X(c, 0.36))} ${n(Y(c, 0.34))}`, 0.026, dark);
  } else if (body === 'chute' || body === 'kite') {
    if (body === 'chute') {
      subjPut(c, 'canopy', curvePath([{ x: X(c, -0.46), y: Y(c, 0.02) }, { x: X(c, -0.3), y: Y(c, -0.4) }, { x: X(c, 0), y: Y(c, -0.5) }, { x: X(c, 0.3), y: Y(c, -0.4) }, { x: X(c, 0.46), y: Y(c, 0.02) }, { x: X(c, 0.23), y: Y(c, -0.1) }, { x: X(c, 0), y: Y(c, -0.04) }, { x: X(c, -0.23), y: Y(c, -0.1) }]), shell);
      for (let index = 0; index < 4; index++)
        subjPut(c, `gore ${index + 1}`, curvePath([{ x: X(c, -0.46 + index * 0.23), y: Y(c, 0.0) }, { x: X(c, -0.4 + index * 0.23), y: Y(c, -0.34) }, { x: X(c, -0.23 + index * 0.23), y: Y(c, -0.46) }, { x: X(c, -0.23 + index * 0.23), y: Y(c, -0.1) }]), index % 2 ? c.accent : shade(c.tone, 0.34), 0.9);
      subjInk(c, 'lines', `M${n(X(c, -0.42))} ${n(Y(c, 0))}L${n(X(c, 0))} ${n(Y(c, 0.4))}M${n(X(c, -0.14))} ${n(Y(c, -0.06))}L${n(X(c, 0))} ${n(Y(c, 0.4))}M${n(X(c, 0.14))} ${n(Y(c, -0.06))}L${n(X(c, 0))} ${n(Y(c, 0.4))}M${n(X(c, 0.42))} ${n(Y(c, 0))}L${n(X(c, 0))} ${n(Y(c, 0.4))}`, 0.014, dark);
      subjPut(c, 'harness', rounded(X(c, -0.08), Y(c, 0.42), c.u * 0.16, c.u * 0.2, c.u * 0.04), shade(c.tone, -0.1));
      subjPut(c, 'head', circle(X(c, 0), Y(c, 0.38), c.u * 0.06), c.accent);
    } else {
      subjPut(c, 'sail', poly([{ x: X(c, 0), y: Y(c, -0.44) }, { x: X(c, 0.34), y: Y(c, 0) }, { x: X(c, 0), y: Y(c, 0.3) }, { x: X(c, -0.34), y: Y(c, 0) }]), shell);
      subjPut(c, 'sail quarter', poly([{ x: X(c, 0), y: Y(c, -0.44) }, { x: X(c, 0.34), y: Y(c, 0) }, { x: X(c, 0), y: Y(c, 0) }]), c.accent, 0.9);
      subjPut(c, 'sail bow', poly([{ x: X(c, 0), y: Y(c, 0.3) }, { x: X(c, -0.34), y: Y(c, 0) }, { x: X(c, 0), y: Y(c, 0) }]), shade(c.tone, -0.2), 0.9);
      subjInk(c, 'bridle', `M${n(X(c, 0))} ${n(Y(c, 0.3))}L${n(X(c, 0.1))} ${n(Y(c, 0.5))}M${n(X(c, 0))} ${n(Y(c, -0.44))}L${n(X(c, 0.1))} ${n(Y(c, 0.5))}`, 0.014, dark);
      subjInk(c, 'string', `M${n(X(c, 0.1))} ${n(Y(c, 0.5))}C${n(X(c, 0.3))} ${n(Y(c, 0.66))} ${n(X(c, -0.1))} ${n(Y(c, 0.74))} ${n(X(c, 0.16))} ${n(Y(c, 0.9))}`, 0.016, shade(c.tone, 0.3));
      for (let index = 0; index < 4; index++)
        subjPut(c, `tail bow ${index + 1}`, poly([{ x: X(c, 0.06 - index * 0.04), y: Y(c, 0.42 + index * 0.14) }, { x: X(c, 0.16 - index * 0.04), y: Y(c, 0.38 + index * 0.14) }, { x: X(c, 0.12 - index * 0.04), y: Y(c, 0.48 + index * 0.14) }]), index % 2 ? c.accent : shell);
    }
  } else if (body === 'saucer') {
    subjPut(c, 'dome', curvePath([{ x: X(c, -0.2), y: Y(c, -0.1) }, { x: X(c, -0.12), y: Y(c, -0.34) }, { x: X(c, 0.12), y: Y(c, -0.34) }, { x: X(c, 0.2), y: Y(c, -0.1) }]), c.accent, 0.9);
    subjPut(c, 'hull', ellipse(X(c, 0), Y(c, 0), c.u * 0.56, c.u * 0.18), shell);
    subjPut(c, 'hull underside', ellipse(X(c, 0), Y(c, 0.08), c.u * 0.44, c.u * 0.12), dark, 0.9);
    subjInk(c, 'seam', `M${n(X(c, -0.5))} ${n(Y(c, -0.02))}Q${n(X(c, 0))} ${n(Y(c, 0.1))} ${n(X(c, 0.5))} ${n(Y(c, -0.02))}`, 0.02, shade(c.tone, -0.25));
    for (let index = 0; index < 5; index++)
      subjPut(c, `lamp ${index + 1}`, circle(X(c, -0.36 + index * 0.18), Y(c, 0.02), c.u * 0.032), index % 2 ? c.accent : '#f8e3a2', 0.95);
  } else if (body === 'quad') {
    subjPut(c, 'body', rounded(X(c, -0.16), Y(c, -0.12), c.u * 0.32, c.u * 0.24, c.u * 0.06), shell);
    subjPut(c, 'lens', circle(X(c, 0), Y(c, 0.14), c.u * 0.07), c.accent);
    subjPut(c, 'lens core', circle(X(c, 0), Y(c, 0.14), c.u * 0.032), dark);
    for (const [dirX, dirY] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      const armX = dirX * 0.42;
      const armY = dirY * 0.3;
      subjPut(c, `arm ${dirX > 0 ? 'right' : 'left'} ${dirY > 0 ? 'front' : 'rear'}`, poly([{ x: X(c, dirX * 0.1), y: Y(c, dirY * 0.06) }, { x: X(c, armX), y: Y(c, armY - 0.03) }, { x: X(c, armX), y: Y(c, armY + 0.03) }, { x: X(c, dirX * 0.1), y: Y(c, dirY * 0.14) }]), shade(c.tone, 0.2));
      subjPut(c, `rotor ${dirX > 0 ? 'right' : 'left'} ${dirY > 0 ? 'front' : 'rear'}`, ellipse(X(c, armX), Y(c, armY - 0.04), c.u * 0.2, c.u * 0.045), shade(c.tone, 0.42), 0.85);
      subjPut(c, `motor ${dirX > 0 ? 'right' : 'left'} ${dirY > 0 ? 'front' : 'rear'}`, circle(X(c, armX), Y(c, armY), c.u * 0.045), dark);
    }
    subjInk(c, 'skid', `M${n(X(c, -0.12))} ${n(Y(c, 0.12))}L${n(X(c, -0.12))} ${n(Y(c, 0.3))}M${n(X(c, 0.12))} ${n(Y(c, 0.12))}L${n(X(c, 0.12))} ${n(Y(c, 0.3))}`, 0.02, dark);
  } else if (body === 'boomerang') {
    subjPut(c, 'arm', poly([{ x: X(c, -0.44), y: Y(c, 0.3) }, { x: X(c, 0.06), y: Y(c, -0.34) }, { x: X(c, 0.46), y: Y(c, 0.16) }, { x: X(c, 0.26), y: Y(c, 0.26) }, { x: X(c, 0.02), y: Y(c, -0.1) }, { x: X(c, -0.3), y: Y(c, 0.44) }]), shell);
    subjPut(c, 'grip', rounded(X(c, -0.1), Y(c, 0.14), c.u * 0.24, c.u * 0.12, c.u * 0.05), c.accent, 0.9);
    for (let index = 0; index < 5; index++) subjPut(c, `grain ${index + 1}`, poly([{ x: X(c, -0.3 + index * 0.14), y: Y(c, 0.3 - index * 0.12) }, { x: X(c, -0.24 + index * 0.14), y: Y(c, 0.36 - index * 0.12) }, { x: X(c, -0.2 + index * 0.14), y: Y(c, 0.24 - index * 0.12) }]), shade(c.tone, -0.22), 0.7);
  } else {
    subjPut(c, 'fuselage', curvePath([{ x: X(c, -0.6), y: Y(c, 0.02) }, { x: X(c, -0.2), y: Y(c, -0.12) }, { x: X(c, 0.42), y: Y(c, -0.08) }, { x: X(c, 0.6), y: Y(c, 0.02) }, { x: X(c, 0.42), y: Y(c, 0.12) }, { x: X(c, -0.2), y: Y(c, 0.14) }]), shell);
    subjPut(c, 'cockpit', ellipse(X(c, 0.24), Y(c, -0.06), c.u * 0.13, c.u * 0.07), c.accent, 0.92);
    subjPut(c, 'mainplane', poly([{ x: X(c, -0.06), y: Y(c, 0.02) }, { x: X(c, 0.2), y: Y(c, 0.02) }, { x: X(c, 0.3), y: Y(c, 0.46) }, { x: X(c, 0.04), y: Y(c, 0.46) }]), shade(c.tone, 0.3));
    subjPut(c, 'mainplane far', poly([{ x: X(c, -0.06), y: Y(c, 0.0) }, { x: X(c, 0.2), y: Y(c, 0.0) }, { x: X(c, 0.3), y: Y(c, -0.4) }, { x: X(c, 0.04), y: Y(c, -0.4) }]), shade(c.tone, -0.12), 0.9);
    subjPut(c, 'tailplane', poly([{ x: X(c, -0.56), y: Y(c, 0.0) }, { x: X(c, -0.4), y: Y(c, 0.0) }, { x: X(c, -0.34), y: Y(c, 0.24) }, { x: X(c, -0.5), y: Y(c, 0.24) }]), shade(c.tone, 0.3));
    subjPut(c, 'fin', poly([{ x: X(c, -0.6), y: Y(c, -0.02) }, { x: X(c, -0.42), y: Y(c, -0.02) }, { x: X(c, -0.44), y: Y(c, -0.28) }, { x: X(c, -0.6), y: Y(c, -0.2) }]), c.accent);
    if (body === 'biplane') {
      subjPut(c, 'upper plane', poly([{ x: X(c, -0.02), y: Y(c, -0.34) }, { x: X(c, 0.34), y: Y(c, -0.34) }, { x: X(c, 0.34), y: Y(c, -0.24) }, { x: X(c, -0.02), y: Y(c, -0.24) }]), shade(c.tone, 0.36));
      subjInk(c, 'strut', `M${n(X(c, 0.06))} ${n(Y(c, -0.32))}L${n(X(c, 0.1))} ${n(Y(c, 0.02))}M${n(X(c, 0.26))} ${n(Y(c, -0.32))}L${n(X(c, 0.24))} ${n(Y(c, 0.02))}`, 0.018, dark);
    }
    if (body === 'glider') {
      subjPut(c, 'mainplane', poly([{ x: X(c, -0.02), y: Y(c, -0.06) }, { x: X(c, 0.24), y: Y(c, -0.06) }, { x: X(c, 0.62), y: Y(c, -0.34) }, { x: X(c, 0.36), y: Y(c, -0.3) }]), shade(c.tone, 0.34));
      subjPut(c, 'mainplane left', poly([{ x: X(c, -0.02), y: Y(c, 0.04) }, { x: X(c, 0.24), y: Y(c, 0.04) }, { x: X(c, 0.2), y: Y(c, 0.52) }, { x: X(c, -0.02), y: Y(c, 0.44) }]), shade(c.tone, 0.2));
    }
    if (body !== 'glider') {
      const hub = { x: X(c, 0.6), y: Y(c, 0.02) };
      subjPut(c, 'prop hub', circle(hub.x, hub.y, c.u * 0.03), dark);
      subjPut(c, 'prop blade upper', poly([{ x: hub.x, y: hub.y }, { x: X(c, 0.66), y: Y(c, -0.34) }, { x: X(c, 0.6), y: Y(c, -0.36) }]), shade(c.tone, -0.2));
      subjPut(c, 'prop blade lower', poly([{ x: hub.x, y: hub.y }, { x: X(c, 0.54), y: Y(c, 0.38) }, { x: X(c, 0.62), y: Y(c, 0.38) }]), shade(c.tone, -0.2));
      if (subjFlag(s.blur)) subjPut(c, 'prop blur', ellipse(hub.x, hub.y, c.u * 0.06, c.u * 0.36), c.accent, 0.2);
    }
    for (let index = 0; index < 5; index++) subjPut(c, `window ${index + 1}`, circle(X(c, -0.16 + index * 0.12), Y(c, -0.02), c.u * 0.028), c.accent, 0.9);
    subjInk(c, 'trail', `M${n(X(c, -0.62))} ${n(Y(c, 0.02))}C${n(X(c, -0.84))} ${n(Y(c, -0.04))} ${n(X(c, -0.96))} ${n(Y(c, 0.1))} ${n(X(c, -1.1))} ${n(Y(c, 0.04))}`, 0.03, '#f7f4ea', 0.45);
  }
}

/**
 * How a boat moves, read from the prompt. The spec body is the default shape for
 * the word, but "rowboat", "canoe" and "pedal boat" all name oars or a paddle
 * deck, and a mast on those reads as a different product.
 */
function waterBody(prompt: string, fallback: string): string {
  if (!prompt) return fallback;
  // Most specific propulsion first: a "dinghy with an outboard motor" is a
  // motorboat, and a mast on it would contradict the words the buyer typed.
  if (keyword(prompt, ['submarine', 'submersible', 'underwater boat'])) return 'sub';
  if (keyword(prompt, ['speedboat', 'motorboat', 'powerboat', 'runabout', 'bowrider', 'outboard', 'motor', 'tug', 'tugboat', 'ferry'])) return 'motor';
  if (keyword(prompt, ['trawler', 'fishing boat', 'fishing vessel', 'drifter'])) return 'trawler';
  if (keyword(prompt, ['surfboard', 'paddleboard', 'paddle board'])) return 'board';
  if (keyword(prompt, ['row', 'rowing', 'oar', 'oars', 'paddle', 'canoe', 'kayak', 'punt', 'skiff'])) return 'row';
  if (keyword(prompt, ['sailboat', 'sailing', 'sloop', 'yacht', 'cutter', 'ketch'])) return 'sail';
  return fallback;
}

/** Water craft: sailboat, yacht, dinghy, trawler, speedboat, submarine, paddleboard. */
function propWater(c: SubjCtx, s: SubjectSpec) {
  const body = subjTok(s.body, 'sail');
  const shell = shade(c.tone, 0.14);
  const dark = shade(c.tone, -0.42);
  const waterY = 0.24;
  if (body === 'sub') {
    subjPut(c, 'hull', ellipse(X(c, 0), Y(c, 0.02), c.u * 0.56, c.u * 0.18), shell);
    subjPut(c, 'conning tower', rounded(X(c, -0.06), Y(c, -0.28), c.u * 0.24, c.u * 0.16, c.u * 0.04), shade(c.tone, 0.3));
    subjInk(c, 'periscope', `M${n(X(c, 0.04))} ${n(Y(c, -0.28))}L${n(X(c, 0.04))} ${n(Y(c, -0.5))}L${n(X(c, 0.14))} ${n(Y(c, -0.5))}`, 0.022, dark);
    subjPut(c, 'rudder', poly([{ x: X(c, -0.5), y: Y(c, -0.06) }, { x: X(c, -0.62), y: Y(c, -0.24) }, { x: X(c, -0.56), y: Y(c, 0.1) }]), shade(c.tone, 0.28));
    for (let index = 0; index < 4; index++) subjPut(c, `porthole ${index + 1}`, circle(X(c, -0.3 + index * 0.2), Y(c, 0.02), c.u * 0.035), c.accent);
    subjInk(c, 'plane', `M${n(X(c, -0.2))} ${n(Y(c, 0.14))}L${n(X(c, 0.2))} ${n(Y(c, 0.2))}`, 0.03, dark);
  } else if (body === 'board') {
    subjPut(c, 'deck', ellipse(X(c, 0), Y(c, 0.06), c.u * 0.24, c.u * 0.62, 0), shell);
    subjPut(c, 'deck stripe', rounded(X(c, -0.04), Y(c, -0.5), c.u * 0.08, c.u * 1.02, c.u * 0.04), c.accent, 0.85);
    subjInk(c, 'leash', `M${n(X(c, 0))} ${n(Y(c, 0.56))}C${n(X(c, 0.2))} ${n(Y(c, 0.68))} ${n(X(c, -0.1))} ${n(Y(c, 0.78))} ${n(X(c, 0.16))} ${n(Y(c, 0.86))}`, 0.018, dark);
  } else {
    subjPut(c, 'hull', curvePath([
      { x: X(c, -0.52), y: Y(c, -0.02) },
      { x: X(c, 0.52), y: Y(c, -0.02) },
      { x: X(c, 0.36), y: Y(c, waterY) },
      { x: X(c, -0.38), y: Y(c, waterY) },
    ]), shell);
    subjPut(c, 'hull stripe', poly([{ x: X(c, -0.5), y: Y(c, 0.06) }, { x: X(c, 0.5), y: Y(c, 0.06) }, { x: X(c, 0.46), y: Y(c, 0.12) }, { x: X(c, -0.46), y: Y(c, 0.12) }]), c.accent);
    if (body === 'sail' || body === 'dinghy') {
      subjInk(c, 'mast', `M${n(X(c, 0.02))} ${n(Y(c, -0.02))}L${n(X(c, 0.02))} ${n(Y(c, -0.78))}`, 0.022, dark);
      subjPut(c, 'mainsail', curvePath([{ x: X(c, 0.05), y: Y(c, -0.76) }, { x: X(c, 0.44), y: Y(c, -0.06) }, { x: X(c, 0.05), y: Y(c, -0.06) }]), shade(c.tone, 0.4));
      subjPut(c, 'jib', curvePath([{ x: X(c, -0.02), y: Y(c, -0.66) }, { x: X(c, -0.36), y: Y(c, -0.06) }, { x: X(c, -0.02), y: Y(c, -0.08) }]), shade(c.tone, 0.26));
      subjPut(c, 'sail seam', poly([{ x: X(c, 0.06), y: Y(c, -0.4) }, { x: X(c, 0.28), y: Y(c, -0.2) }, { x: X(c, 0.06), y: Y(c, -0.2) }]), c.accent, 0.7);
      subjPut(c, 'boom', poly([{ x: X(c, 0.02), y: Y(c, -0.08) }, { x: X(c, 0.44), y: Y(c, -0.12) }, { x: X(c, 0.44), y: Y(c, -0.06) }, { x: X(c, 0.02), y: Y(c, -0.02) }]), dark);
      subjInk(c, 'rigging', `M${n(X(c, 0.02))} ${n(Y(c, -0.76))}L${n(X(c, -0.48))} ${n(Y(c, -0.02))}M${n(X(c, 0.02))} ${n(Y(c, -0.76))}L${n(X(c, 0.48))} ${n(Y(c, -0.02))}`, 0.012, dark, 0.8);
      subjPut(c, 'flag', poly([{ x: X(c, 0.02), y: Y(c, -0.78) }, { x: X(c, 0.2), y: Y(c, -0.84) }, { x: X(c, 0.02), y: Y(c, -0.88) }]), c.accent);
      if (body === 'dinghy') subjPut(c, 'tiller', poly([{ x: X(c, -0.4), y: Y(c, -0.16) }, { x: X(c, -0.16), y: Y(c, -0.06) }, { x: X(c, -0.18), y: Y(c, -0.02) }, { x: X(c, -0.42), y: Y(c, -0.1) }]), dark);
    } else if (body === 'motor' || body === 'trawler') {
      subjPut(c, 'cabin', rounded(X(c, -0.24), Y(c, -0.32), c.u * 0.4, c.u * 0.3, c.u * 0.04), shade(c.tone, 0.3));
      subjPut(c, 'cabin window', rounded(X(c, -0.18), Y(c, -0.26), c.u * 0.28, c.u * 0.12, c.u * 0.02), c.accent, 0.92);
      subjPut(c, 'wheelhouse', rounded(X(c, 0.04), Y(c, -0.48), c.u * 0.22, c.u * 0.18, c.u * 0.03), shell);
      if (body === 'trawler') {
        subjInk(c, 'mast', `M${n(X(c, 0.16))} ${n(Y(c, -0.48))}L${n(X(c, 0.16))} ${n(Y(c, -0.86))}`, 0.02, dark);
        subjInk(c, 'boom', `M${n(X(c, 0.16))} ${n(Y(c, -0.8))}L${n(X(c, -0.4))} ${n(Y(c, -0.5))}`, 0.018, dark);
        for (let index = 0; index < 5; index++) subjInk(c, `net line ${index + 1}`, `M${n(X(c, -0.4 + index * 0.04))} ${n(Y(c, -0.5))}C${n(X(c, -0.44 + index * 0.06))} ${n(Y(c, -0.2))} ${n(X(c, -0.5 + index * 0.06))} ${n(Y(c, 0.0))} ${n(X(c, -0.56))} ${n(Y(c, 0.16))}`, 0.012, shade(c.tone, 0.42), 0.8);
        subjPut(c, 'winch', circle(X(c, -0.36), Y(c, -0.06), c.u * 0.06), c.accent);
      } else {
        subjPut(c, 'windscreen', poly([{ x: X(c, 0.18), y: Y(c, -0.32) }, { x: X(c, 0.36), y: Y(c, -0.3) }, { x: X(c, 0.3), y: Y(c, -0.18) }, { x: X(c, 0.18), y: Y(c, -0.18) }]), c.accent, 0.9);
        subjPut(c, 'outboard', rounded(X(c, 0.46), Y(c, 0.0), c.u * 0.1, c.u * 0.3, c.u * 0.03), dark);
      }
    } else {
      subjPut(c, 'cockpit', ellipse(X(c, 0), Y(c, -0.08), c.u * 0.2, c.u * 0.08), dark, 0.9);
      subjPut(c, 'seat', rounded(X(c, -0.1), Y(c, -0.2), c.u * 0.2, c.u * 0.12, c.u * 0.03), c.accent);
    }
    subjPut(c, 'buoyancy', poly([{ x: X(c, -0.48), y: Y(c, -0.06) }, { x: X(c, -0.3), y: Y(c, -0.12) }, { x: X(c, -0.3), y: Y(c, -0.04) }, { x: X(c, -0.48), y: Y(c, 0.02) }]), shade(c.tone, 0.42));
  }
  for (let index = 0; index < 3; index++)
    subjInk(c, `wake ${index + 1}`, `M${n(X(c, -0.66 + index * 0.06))} ${n(Y(c, waterY + 0.1 + index * 0.11))}Q${n(X(c, 0))} ${n(Y(c, waterY + 0.02 + index * 0.11))} ${n(X(c, 0.66 - index * 0.06))} ${n(Y(c, waterY + 0.1 + index * 0.11))}`, 0.022 - index * 0.004, shade(c.accent, 0.2 + index * 0.14), 0.85 - index * 0.2);
  if (body === 'sub')
    for (let index = 0; index < 4; index++) subjPut(c, `bubble ${index + 1}`, circle(X(c, 0.4 + index * 0.1), Y(c, -0.1 - index * 0.12), c.u * (0.02 + index * 0.008)), '#f7f4ea', 0.7);
}

/** People the subject table did not already curate: trades, figures, characters. */
function propFigure(c: SubjCtx, s: SubjectSpec) {
  const pose = subjTok(s.pose, 'stand');
  const hat = subjTok(s.hat, 'none');
  const coat = subjTok(s.coat, 'none');
  const skin = shade(c.accent, 0.4);
  const cloth = shade(c.tone, 0.2);
  if (pose === 'bust') {
    subjPut(c, 'shoulders', curvePath([{ x: X(c, -0.44), y: Y(c, 0.5) }, { x: X(c, -0.36), y: Y(c, 0.12) }, { x: X(c, 0), y: Y(c, 0.02) }, { x: X(c, 0.36), y: Y(c, 0.12) }, { x: X(c, 0.44), y: Y(c, 0.5) }]), cloth);
    subjPut(c, 'neck', rounded(X(c, -0.08), Y(c, -0.16), c.u * 0.16, c.u * 0.24, c.u * 0.05), skin);
    subjPut(c, 'head', ellipse(X(c, 0), Y(c, -0.36), c.u * 0.21, c.u * 0.24), skin);
    subjPut(c, 'hair', curvePath([{ x: X(c, -0.22), y: Y(c, -0.34) }, { x: X(c, -0.2), y: Y(c, -0.62) }, { x: X(c, 0), y: Y(c, -0.68) }, { x: X(c, 0.2), y: Y(c, -0.62) }, { x: X(c, 0.22), y: Y(c, -0.34) }, { x: X(c, 0.12), y: Y(c, -0.46) }, { x: X(c, -0.12), y: Y(c, -0.46) }]), shade(c.tone, -0.2));
    [-1, 1].forEach((dir) => subjPut(c, dir > 0 ? 'eye right' : 'eye left', ellipse(X(c, dir * 0.08), Y(c, -0.36), c.u * 0.028, c.u * 0.018), shade(c.tone, -0.5)));
    subjInk(c, 'mouth', `M${n(X(c, -0.05))} ${n(Y(c, -0.24))}Q${n(X(c, 0))} ${n(Y(c, -0.2))} ${n(X(c, 0.05))} ${n(Y(c, -0.24))}`, 0.018, shade(c.tone, -0.35));
  } else {
    subjPut(c, 'leg near', poly([{ x: X(c, -0.02), y: Y(c, 0.14) }, { x: X(c, 0.12), y: Y(c, 0.14) }, { x: X(c, 0.14), y: Y(c, 0.6) }, { x: X(c, 0.02), y: Y(c, 0.6) }]), shade(c.tone, -0.18));
    subjPut(c, 'leg far', poly([{ x: X(c, -0.16), y: Y(c, 0.14) }, { x: X(c, -0.04), y: Y(c, 0.14) }, { x: X(c, -0.06), y: Y(c, 0.6) }, { x: X(c, -0.18), y: Y(c, 0.6) }]), shade(c.tone, -0.32));
    subjPut(c, 'boot near', rounded(X(c, 0.0), Y(c, 0.6), c.u * 0.18, c.u * 0.07, c.u * 0.02), dark(c));
    subjPut(c, 'boot far', rounded(X(c, -0.22), Y(c, 0.6), c.u * 0.18, c.u * 0.07, c.u * 0.02), dark(c));
    subjPut(c, 'torso', curvePath([{ x: X(c, -0.19), y: Y(c, 0.18) }, { x: X(c, -0.23), y: Y(c, -0.24) }, { x: X(c, 0), y: Y(c, -0.32) }, { x: X(c, 0.23), y: Y(c, -0.24) }, { x: X(c, 0.19), y: Y(c, 0.18) }]), cloth);
    const armUp = pose === 'wave' || pose === 'lift';
    [-1, 1].forEach((dir) => {
      const hand = dir > 0 ? (armUp ? 0.42 : 0.1) : (pose === 'carry' ? 0.36 : 0.08);
      subjInk(c, dir > 0 ? 'arm right' : 'arm left', `M${n(X(c, dir * 0.2))} ${n(Y(c, -0.22))}Q${n(X(c, dir * 0.42))} ${n(Y(c, -0.12 + hand * 0.4))} ${n(X(c, dir * 0.36))} ${n(Y(c, 0.06 - hand))}`, 0.05, cloth);
      subjPut(c, dir > 0 ? 'hand right' : 'hand left', circle(X(c, dir * 0.36), Y(c, 0.06 - hand), c.u * 0.045), skin);
    });
    subjPut(c, 'neck', rounded(X(c, -0.05), Y(c, -0.38), c.u * 0.1, c.u * 0.1, c.u * 0.03), skin);
    subjPut(c, 'head', circle(X(c, 0), Y(c, -0.5), c.u * 0.15), skin);
    subjPut(c, 'hair', curvePath([{ x: X(c, -0.15), y: Y(c, -0.5) }, { x: X(c, -0.13), y: Y(c, -0.68) }, { x: X(c, 0), y: Y(c, -0.72) }, { x: X(c, 0.13), y: Y(c, -0.68) }, { x: X(c, 0.15), y: Y(c, -0.5) }, { x: X(c, 0.07), y: Y(c, -0.58) }, { x: X(c, -0.07), y: Y(c, -0.58) }]), shade(c.tone, -0.25));
    [-1, 1].forEach((dir) => subjPut(c, dir > 0 ? 'eye right' : 'eye left', circle(X(c, dir * 0.05), Y(c, -0.52), c.u * 0.014), shade(c.tone, -0.55)));
    subjInk(c, 'smile', `M${n(X(c, -0.04))} ${n(Y(c, -0.44))}Q${n(X(c, 0))} ${n(Y(c, -0.4))} ${n(X(c, 0.04))} ${n(Y(c, -0.44))}`, 0.014, shade(c.tone, -0.35));
  }
  if (coat === 'apron') {
    subjPut(c, 'apron', curvePath([{ x: X(c, -0.15), y: Y(c, -0.16) }, { x: X(c, 0.15), y: Y(c, -0.16) }, { x: X(c, 0.19), y: Y(c, 0.24) }, { x: X(c, -0.19), y: Y(c, 0.24) }]), '#f6f1e6');
    subjInk(c, 'apron neck', `M${n(X(c, -0.08))} ${n(Y(c, -0.18))}L${n(X(c, 0.08))} ${n(Y(c, -0.18))}`, 0.02, '#d9d0bd');
    subjPut(c, 'apron pocket', rounded(X(c, -0.08), Y(c, 0.04), c.u * 0.16, c.u * 0.1, c.u * 0.02), '#e6ddca');
  } else if (coat === 'cape') {
    subjPut(c, 'cape', curvePath([{ x: X(c, -0.24), y: Y(c, -0.26) }, { x: X(c, -0.52), y: Y(c, 0.44) }, { x: X(c, 0.52), y: Y(c, 0.44) }, { x: X(c, 0.24), y: Y(c, -0.26) }]), shade(c.tone, -0.3));
    subjPut(c, 'cape lining', curvePath([{ x: X(c, -0.2), y: Y(c, -0.22) }, { x: X(c, -0.42), y: Y(c, 0.38) }, { x: X(c, 0.42), y: Y(c, 0.38) }, { x: X(c, 0.2), y: Y(c, -0.22) }]), '#a8324a', 0.9);
    subjPut(c, 'collar', poly([{ x: X(c, -0.24), y: Y(c, -0.3) }, { x: X(c, -0.32), y: Y(c, -0.5) }, { x: X(c, 0), y: Y(c, -0.36) }, { x: X(c, 0.32), y: Y(c, -0.5) }, { x: X(c, 0.24), y: Y(c, -0.3) }]), shade(c.tone, -0.45));
  } else if (coat === 'shroud' || coat === 'veil') {
    subjPut(c, coat, curvePath([{ x: X(c, -0.34), y: Y(c, 0.5) }, { x: X(c, -0.3), y: Y(c, -0.4) }, { x: X(c, 0), y: Y(c, -0.72) }, { x: X(c, 0.3), y: Y(c, -0.4) }, { x: X(c, 0.34), y: Y(c, 0.5) }]), coat === 'veil' ? '#f7f4ea' : shade(c.tone, 0.5), coat === 'veil' ? 0.8 : 1);
    subjPut(c, 'face shadow', ellipse(X(c, 0), Y(c, -0.44), c.u * 0.13, c.u * 0.16), shade(c.tone, -0.1), 0.7);
  } else if (coat === 'bandage') {
    subjPut(c, 'wrap', curvePath([{ x: X(c, -0.28), y: Y(c, 0.5) }, { x: X(c, -0.24), y: Y(c, -0.36) }, { x: X(c, 0), y: Y(c, -0.62) }, { x: X(c, 0.24), y: Y(c, -0.36) }, { x: X(c, 0.28), y: Y(c, 0.5) }]), '#efe7d6');
    for (let index = 0; index < 6; index++) subjInk(c, `bandage ${index + 1}`, `M${n(X(c, -0.27))} ${n(Y(c, -0.3 + index * 0.14))}L${n(X(c, 0.27))} ${n(Y(c, -0.22 + index * 0.14))}`, 0.016, shade(c.tone, -0.15), 0.7);
  }
  if (hat === 'chef') {
    subjPut(c, 'hat band', rounded(X(c, -0.16), Y(c, -0.66), c.u * 0.32, c.u * 0.1, c.u * 0.02), '#f7f4ea');
    subjPut(c, 'hat crown', curvePath([{ x: X(c, -0.22), y: Y(c, -0.66) }, { x: X(c, -0.24), y: Y(c, -0.86) }, { x: X(c, -0.06), y: Y(c, -0.8) }, { x: X(c, 0), y: Y(c, -0.94) }, { x: X(c, 0.06), y: Y(c, -0.8) }, { x: X(c, 0.24), y: Y(c, -0.86) }, { x: X(c, 0.22), y: Y(c, -0.66) }]), '#f7f4ea');
  } else if (hat === 'cap') {
    subjPut(c, 'cap crown', curvePath([{ x: X(c, -0.17), y: Y(c, -0.56) }, { x: X(c, 0), y: Y(c, -0.74) }, { x: X(c, 0.17), y: Y(c, -0.56) }]), c.accent);
    subjPut(c, 'cap peak', poly([{ x: X(c, 0.06), y: Y(c, -0.57) }, { x: X(c, 0.34), y: Y(c, -0.6) }, { x: X(c, 0.34), y: Y(c, -0.52) }, { x: X(c, 0.08), y: Y(c, -0.52) }]), shade(c.accent, -0.2));
  } else if (hat === 'mortar') {
    subjPut(c, 'board', poly([{ x: X(c, -0.32), y: Y(c, -0.62) }, { x: X(c, 0), y: Y(c, -0.78) }, { x: X(c, 0.32), y: Y(c, -0.62) }, { x: X(c, 0), y: Y(c, -0.48) }]), shade(c.tone, -0.4));
    subjPut(c, 'cap base', rounded(X(c, -0.12), Y(c, -0.56), c.u * 0.24, c.u * 0.1, c.u * 0.02), shade(c.tone, -0.3));
    subjInk(c, 'tassel', `M${n(X(c, 0.24))} ${n(Y(c, -0.62))}C${n(X(c, 0.34))} ${n(Y(c, -0.5))} ${n(X(c, 0.3))} ${n(Y(c, -0.4))} ${n(X(c, 0.34))} ${n(Y(c, -0.3))}`, 0.016, c.accent);
    subjPut(c, 'tassel end', circle(X(c, 0.34), Y(c, -0.27), c.u * 0.03), c.accent);
  } else if (hat === 'cone') {
    subjPut(c, 'hat', poly([{ x: X(c, -0.24), y: Y(c, -0.58) }, { x: X(c, 0.24), y: Y(c, -0.58) }, { x: X(c, 0), y: Y(c, -0.94) }]), c.accent);
    for (let index = 0; index < 5; index++) subjPut(c, `pom ${index + 1}`, circle(X(c, -0.18 + index * 0.09), Y(c, -0.62), c.u * 0.022), index % 2 ? shell(c) : '#f7f4ea');
  } else if (hat === 'crown') {
    subjPut(c, 'crown', poly([{ x: X(c, -0.18), y: Y(c, -0.58) }, { x: X(c, -0.18), y: Y(c, -0.74) }, { x: X(c, -0.09), y: Y(c, -0.64) }, { x: X(c, 0), y: Y(c, -0.78) }, { x: X(c, 0.09), y: Y(c, -0.64) }, { x: X(c, 0.18), y: Y(c, -0.74) }, { x: X(c, 0.18), y: Y(c, -0.58) }]), c.accent);
  } else if (hat === 'wide') {
    subjPut(c, 'brim', ellipse(X(c, 0), Y(c, -0.58), c.u * 0.32, c.u * 0.07), shade(c.tone, 0.36));
    subjPut(c, 'crown', curvePath([{ x: X(c, -0.15), y: Y(c, -0.6) }, { x: X(c, -0.13), y: Y(c, -0.78) }, { x: X(c, 0.13), y: Y(c, -0.78) }, { x: X(c, 0.15), y: Y(c, -0.6) }]), shade(c.tone, 0.2));
    subjPut(c, 'hat band', rounded(X(c, -0.15), Y(c, -0.66), c.u * 0.3, c.u * 0.06, c.u * 0.01), c.accent);
  } else if (hat === 'horns' || hat === 'antler') {
    [-1, 1].forEach((dir) => subjInk(c, dir > 0 ? 'horn right' : 'horn left', `M${n(X(c, dir * 0.12))} ${n(Y(c, -0.6))}C${n(X(c, dir * 0.3))} ${n(Y(c, -0.76))} ${n(X(c, dir * 0.2))} ${n(Y(c, -0.94))} ${n(X(c, dir * 0.36))} ${n(Y(c, -1))}`, 0.03, shade(c.tone, -0.2)));
  }
  const tool = subjTok(s.tool, 'none');
  if (tool === 'loaf') {
    subjPut(c, 'peel', poly([{ x: X(c, 0.3), y: Y(c, 0.1) }, { x: X(c, 0.86), y: Y(c, 0.02) }, { x: X(c, 0.86), y: Y(c, 0.12) }, { x: X(c, 0.3), y: Y(c, 0.2) }]), shade(c.tone, 0.3));
    subjPut(c, 'loaf', ellipse(X(c, 0.6), Y(c, -0.06), c.u * 0.22, c.u * 0.11), c.accent);
    for (let index = 0; index < 3; index++) subjInk(c, 'score', `M${n(X(c, 0.5 + index * 0.08))} ${n(Y(c, -0.12))}L${n(X(c, 0.56 + index * 0.08))} ${n(Y(c, -0.02))}`, 0.016, shade(c.accent, -0.3));
  } else if (tool === 'shaker') {
    subjPut(c, 'shaker', curvePath([{ x: X(c, 0.42), y: Y(c, -0.1) }, { x: X(c, 0.4), y: Y(c, 0.22) }, { x: X(c, 0.62), y: Y(c, 0.22) }, { x: X(c, 0.6), y: Y(c, -0.1) }]), shade(c.tone, 0.42));
    subjPut(c, 'shaker cap', poly([{ x: X(c, 0.42), y: Y(c, -0.12) }, { x: X(c, 0.6), y: Y(c, -0.12) }, { x: X(c, 0.54), y: Y(c, -0.3) }, { x: X(c, 0.48), y: Y(c, -0.3) }]), c.accent);
    for (let index = 0; index < 5; index++) subjPut(c, `drizzle ${index + 1}`, circle(X(c, 0.4 + index * 0.05), Y(c, -0.4 - index * 0.05), c.u * 0.014), shade(c.accent, 0.3));
  } else if (tool === 'barrel' || tool === 'keg') {
    subjPut(c, 'barrel', curvePath([{ x: X(c, 0.42), y: Y(c, -0.16) }, { x: X(c, 0.34), y: Y(c, 0.14) }, { x: X(c, 0.42), y: Y(c, 0.4) }, { x: X(c, 0.66), y: Y(c, 0.4) }, { x: X(c, 0.74), y: Y(c, 0.14) }, { x: X(c, 0.66), y: Y(c, -0.16) }]), cloth);
    subjPut(c, 'hoop upper', poly([{ x: X(c, 0.38), y: Y(c, -0.04) }, { x: X(c, 0.7), y: Y(c, -0.04) }, { x: X(c, 0.7), y: Y(c, 0.03) }, { x: X(c, 0.38), y: Y(c, 0.03) }]), dark(c));
    subjPut(c, 'hoop lower', poly([{ x: X(c, 0.4), y: Y(c, 0.24) }, { x: X(c, 0.68), y: Y(c, 0.24) }, { x: X(c, 0.68), y: Y(c, 0.31) }, { x: X(c, 0.4), y: Y(c, 0.31) }]), dark(c));
    subjPut(c, 'bung', circle(X(c, 0.53), Y(c, -0.1), c.u * 0.03), c.accent);
  } else if (tool === 'net') {
    subjInk(c, 'net frame', `M${n(X(c, 0.34))} ${n(Y(c, 0.14))}C${n(X(c, 0.3))} ${n(Y(c, -0.3))} ${n(X(c, 0.74))} ${n(Y(c, -0.34))} ${n(X(c, 0.7))} ${n(Y(c, 0.1))}`, 0.026, dark(c));
    for (let index = 0; index < 5; index++)
      subjInk(c, `net mesh ${index + 1}`, `M${n(X(c, 0.36 + index * 0.07))} ${n(Y(c, -0.2))}L${n(X(c, 0.4 + index * 0.06))} ${n(Y(c, 0.14))}`, 0.01, shade(c.tone, 0.4), 0.75);
    subjPut(c, 'catch', ellipse(X(c, 0.54), Y(c, 0.02), c.u * 0.11, c.u * 0.06, 0.3), c.accent);
  } else if (tool === 'ladder') {
    subjInk(c, 'rail near', `M${n(X(c, 0.34))} ${n(Y(c, 0.62))}L${n(X(c, 0.56))} ${n(Y(c, -0.62))}`, 0.026, dark(c));
    subjInk(c, 'rail far', `M${n(X(c, 0.5))} ${n(Y(c, 0.62))}L${n(X(c, 0.72))} ${n(Y(c, -0.62))}`, 0.026, dark(c));
    for (let index = 0; index < 6; index++)
      subjInk(c, `rung ${index + 1}`, `M${n(X(c, 0.37 + index * 0.03))} ${n(Y(c, 0.5 - index * 0.19))}L${n(X(c, 0.55 + index * 0.03))} ${n(Y(c, 0.5 - index * 0.19))}`, 0.02, dark(c));
  } else if (tool === 'basket') {
    subjPut(c, 'trug', curvePath([{ x: X(c, 0.34), y: Y(c, -0.04) }, { x: X(c, 0.4), y: Y(c, 0.3) }, { x: X(c, 0.68), y: Y(c, 0.3) }, { x: X(c, 0.72), y: Y(c, -0.04) }]), cloth);
    for (let index = 0; index < 3; index++) subjInk(c, `weave ${index + 1}`, `M${n(X(c, 0.36))} ${n(Y(c, 0.04 + index * 0.09))}L${n(X(c, 0.7))} ${n(Y(c, 0.04 + index * 0.09))}`, 0.014, dark(c), 0.7);
    subjPut(c, 'greens', curvePath([{ x: X(c, 0.4), y: Y(c, -0.04) }, { x: X(c, 0.5), y: Y(c, -0.3) }, { x: X(c, 0.62), y: Y(c, -0.08) }, { x: X(c, 0.7), y: Y(c, -0.24) }, { x: X(c, 0.7), y: Y(c, -0.02) }]), c.accent);
  } else if (tool === 'still' || tool === 'flask') {
    subjPut(c, 'flask', curvePath([{ x: X(c, 0.46), y: Y(c, -0.3) }, { x: X(c, 0.46), y: Y(c, 0.16) }, { x: X(c, 0.72), y: Y(c, 0.16) }, { x: X(c, 0.72), y: Y(c, -0.3) }, { x: X(c, 0.64), y: Y(c, -0.4) }, { x: X(c, 0.54), y: Y(c, -0.4) }]), shade(c.tone, 0.4), 0.92);
    subjPut(c, 'liquid', poly([{ x: X(c, 0.48), y: Y(c, 0.04) }, { x: X(c, 0.7), y: Y(c, 0.04) }, { x: X(c, 0.7), y: Y(c, 0.14) }, { x: X(c, 0.48), y: Y(c, 0.14) }]), c.accent);
    subjInk(c, 'neck', `M${n(X(c, 0.55))} ${n(Y(c, -0.4))}L${n(X(c, 0.55))} ${n(Y(c, -0.56))}`, 0.03, shade(c.tone, 0.4));
  } else if (tool === 'whisk' || tool === 'spatula') {
    subjInk(c, 'handle', `M${n(X(c, 0.36))} ${n(Y(c, 0.24))}L${n(X(c, 0.56))} ${n(Y(c, -0.04))}`, 0.04, dark(c));
    for (let index = 0; index < 4; index++)
      subjInk(c, `wire ${index + 1}`, `M${n(X(c, 0.56))} ${n(Y(c, -0.04))}C${n(X(c, 0.62 + index * 0.03))} ${n(Y(c, -0.34))} ${n(X(c, 0.82 - index * 0.02))} ${n(Y(c, -0.3))} ${n(X(c, 0.72))} ${n(Y(c, -0.02))}`, 0.014, shade(c.tone, 0.4), 0.85);
  } else if (tool === 'book' || tool === 'scroll') {
    subjPut(c, 'book', poly([{ x: X(c, 0.34), y: Y(c, -0.06) }, { x: X(c, 0.66), y: Y(c, -0.14) }, { x: X(c, 0.66), y: Y(c, 0.1) }, { x: X(c, 0.34), y: Y(c, 0.18) }]), c.accent);
    subjPut(c, 'page', poly([{ x: X(c, 0.36), y: Y(c, -0.02) }, { x: X(c, 0.64), y: Y(c, -0.1) }, { x: X(c, 0.64), y: Y(c, 0.06) }, { x: X(c, 0.36), y: Y(c, 0.14) }]), '#f7f4ea');
    subjInk(c, 'line', `M${n(X(c, 0.42))} ${n(Y(c, 0.0))}L${n(X(c, 0.58))} ${n(Y(c, -0.05))}`, 0.012, shade(c.tone, -0.2));
  } else if (tool === 'ball') {
    subjPut(c, 'ball', circle(X(c, 0.56), Y(c, 0.28), c.u * 0.14), c.accent);
    subjInk(c, 'seam', `M${n(X(c, 0.44))} ${n(Y(c, 0.2))}Q${n(X(c, 0.56))} ${n(Y(c, 0.4))} ${n(X(c, 0.68))} ${n(Y(c, 0.2))}`, 0.016, shade(c.tone, -0.3));
  } else if (tool === 'hop') {
    for (let index = 0; index < 4; index++)
      subjPut(c, `hop cone ${index + 1}`, ellipse(X(c, 0.44 + (index % 2) * 0.14), Y(c, -0.3 + index * 0.1), c.u * 0.07, c.u * 0.09, 0.2), index % 2 ? c.accent : shade(c.accent, -0.2));
    subjInk(c, 'bine', `M${n(X(c, 0.4))} ${n(Y(c, 0.14))}C${n(X(c, 0.56))} ${n(Y(c, -0.1))} ${n(X(c, 0.4))} ${n(Y(c, -0.3))} ${n(X(c, 0.58))} ${n(Y(c, -0.46))}`, 0.018, shade(c.tone, -0.2));
  } else if (tool === 'wrench' || tool === 'hammer') {
    subjInk(c, 'tool shaft', `M${n(X(c, 0.36))} ${n(Y(c, 0.26))}L${n(X(c, 0.68))} ${n(Y(c, -0.28))}`, 0.04, dark(c));
    subjPut(c, 'tool head', poly([{ x: X(c, 0.64), y: Y(c, -0.26) }, { x: X(c, 0.82), y: Y(c, -0.44) }, { x: X(c, 0.74), y: Y(c, -0.52) }, { x: X(c, 0.6), y: Y(c, -0.36) }]), shade(c.tone, 0.42));
  }
  if (subjFlag(s.halo)) subjPut(c, 'halo', ring(X(c, 0), Y(c, -0.68), c.u * 0.2, c.u * 0.15), '#f8e9b8', 0.9);
}

/** Flat dark used by the figure and vehicle builders. */
function dark(c: SubjCtx): string {
  return shade(c.tone, -0.5);
}

/** Flat mid tone used for alternating detail fills. */
function shell(c: SubjCtx): string {
  return shade(c.tone, 0.3);
}

/** Built form: houses, barns, shops, civic buildings, interiors and market kit. */
function propBuilding(c: SubjCtx, s: SubjectSpec) {
  const roof = subjTok(s.roof, 'gable');
  const wall = shade(c.tone, 0.22);
  const trim = shade(c.tone, -0.34);
  const ground = 0.5;
  const eave = subjNum(s.eave, -0.08);
  subjPut(c, 'ground', rounded(X(c, -0.78), Y(c, ground), c.u * 1.56, c.u * 0.08, c.u * 0.02), shade(c.accent, -0.1), 0.85);
  subjPut(c, 'wall', rounded(X(c, -0.46), Y(c, eave), c.u * 0.92, c.u * (ground - eave), c.u * 0.01), wall);
  subjPut(c, 'wall shadow', poly([{ x: X(c, 0.24), y: Y(c, eave) }, { x: X(c, 0.46), y: Y(c, eave) }, { x: X(c, 0.46), y: Y(c, ground) }, { x: X(c, 0.24), y: Y(c, ground) }]), shade(c.tone, -0.1), 0.5);
  if (roof === 'gable' || roof === 'barn' || roof === 'house') {
    subjPut(c, 'roof', poly([{ x: X(c, -0.56), y: Y(c, eave) }, { x: X(c, 0), y: Y(c, eave - 0.4) }, { x: X(c, 0.56), y: Y(c, eave) }]), trim);
    subjPut(c, 'roof left', poly([{ x: X(c, -0.56), y: Y(c, eave) }, { x: X(c, 0), y: Y(c, eave - 0.4) }, { x: X(c, 0), y: Y(c, eave - 0.32) }, { x: X(c, -0.46), y: Y(c, eave) }]), shade(c.tone, 0.06));
    subjPut(c, 'eave', rounded(X(c, -0.58), Y(c, eave - 0.02), c.u * 1.16, c.u * 0.05, c.u * 0.01), shade(c.tone, -0.15));
    if (roof === 'barn') {
      subjPut(c, 'gable vent', poly([{ x: X(c, -0.12), y: Y(c, eave - 0.06) }, { x: X(c, 0.12), y: Y(c, eave - 0.06) }, { x: X(c, 0.12), y: Y(c, eave - 0.22) }, { x: X(c, 0), y: Y(c, eave - 0.3) }, { x: X(c, -0.12), y: Y(c, eave - 0.22) }]), c.accent);
      for (let index = 0; index < 4; index++) subjInk(c, `siding ${index + 1}`, `M${n(X(c, -0.44))} ${n(Y(c, eave + 0.1 + index * 0.12))}L${n(X(c, 0.44))} ${n(Y(c, eave + 0.1 + index * 0.12))}`, 0.012, trim, 0.55);
    }
  } else if (roof === 'hip' || roof === 'pyramid') {
    subjPut(c, 'roof', poly([{ x: X(c, -0.56), y: Y(c, eave) }, { x: X(c, -0.26), y: Y(c, eave - 0.3) }, { x: X(c, 0.26), y: Y(c, eave - 0.3) }, { x: X(c, 0.56), y: Y(c, eave) }]), trim);
    subjPut(c, 'ridge', rounded(X(c, -0.26), Y(c, eave - 0.33), c.u * 0.52, c.u * 0.05, c.u * 0.01), shade(c.tone, 0.1));
    subjPut(c, 'hip left', poly([{ x: X(c, -0.56), y: Y(c, eave) }, { x: X(c, -0.26), y: Y(c, eave - 0.3) }, { x: X(c, -0.2), y: Y(c, eave) }]), shade(c.tone, -0.12));
  } else if (roof === 'dome' || roof === 'onion' || roof === 'hemisphere') {
    subjPut(c, 'drum', rounded(X(c, -0.3), Y(c, eave - 0.12), c.u * 0.6, c.u * 0.14, c.u * 0.02), shade(c.tone, 0.06));
    subjPut(c, 'dome', curvePath([{ x: X(c, -0.34), y: Y(c, eave - 0.12) }, { x: X(c, -0.3), y: Y(c, eave - (roof === 'onion' ? 0.6 : 0.46)) }, { x: X(c, 0), y: Y(c, eave - (roof === 'onion' ? 0.72 : 0.52)) }, { x: X(c, 0.3), y: Y(c, eave - (roof === 'onion' ? 0.6 : 0.46)) }, { x: X(c, 0.34), y: Y(c, eave - 0.12) }]), trim);
    for (let index = 0; index < 3; index++) subjInk(c, `rib ${index + 1}`, `M${n(X(c, -0.22 + index * 0.22))} ${n(Y(c, eave - 0.12))}C${n(X(c, -0.2 + index * 0.2))} ${n(Y(c, eave - 0.44))} ${n(X(c, -0.1 + index * 0.2))} ${n(Y(c, eave - 0.5))} ${n(X(c, 0))} ${n(Y(c, eave - 0.52))}`, 0.014, shade(c.tone, 0.3), 0.7);
    subjInk(c, 'finial', `M${n(X(c, 0))} ${n(Y(c, eave - 0.52))}L${n(X(c, 0))} ${n(Y(c, eave - 0.68))}`, 0.02, c.accent);
    subjPut(c, 'finial ball', circle(X(c, 0), Y(c, eave - 0.7), c.u * 0.03), c.accent);
  } else if (roof === 'sawtooth' || roof === 'flat') {
    subjPut(c, 'roof line', rounded(X(c, -0.5), Y(c, eave - 0.06), c.u, c.u * 0.07, c.u * 0.01), trim);
    if (roof === 'sawtooth')
      for (let index = 0; index < 4; index++) {
        const x = -0.44 + index * 0.24;
        subjPut(c, `fold ${index + 1}`, poly([{ x: X(c, x), y: Y(c, eave - 0.06) }, { x: X(c, x), y: Y(c, eave - 0.28) }, { x: X(c, x + 0.18), y: Y(c, eave - 0.1) }]), shade(c.tone, -0.05));
        subjPut(c, `clerestory ${index + 1}`, poly([{ x: X(c, x + 0.01), y: Y(c, eave - 0.08) }, { x: X(c, x + 0.01), y: Y(c, eave - 0.26) }, { x: X(c, x + 0.1), y: Y(c, eave - 0.26) }, { x: X(c, x + 0.1), y: Y(c, eave - 0.08) }]), c.accent, 0.9);
      }
    for (let index = 0; index < 3; index++) subjPut(c, `vent ${index + 1}`, rounded(X(c, -0.3 + index * 0.26), Y(c, eave - 0.2), c.u * 0.12, c.u * 0.14, c.u * 0.02), shade(c.tone, 0.32));
  } else if (roof === 'arch' || roof === 'hangar' || roof === 'barrel') {
    subjPut(c, 'arch', curvePath([{ x: X(c, -0.5), y: Y(c, ground) }, { x: X(c, -0.5), y: Y(c, eave - 0.1) }, { x: X(c, 0), y: Y(c, eave - 0.44) }, { x: X(c, 0.5), y: Y(c, eave - 0.1) }, { x: X(c, 0.5), y: Y(c, ground) }]), trim);
    subjPut(c, 'arch inner', curvePath([{ x: X(c, -0.4), y: Y(c, ground) }, { x: X(c, -0.4), y: Y(c, eave - 0.06) }, { x: X(c, 0), y: Y(c, eave - 0.34) }, { x: X(c, 0.4), y: Y(c, eave - 0.06) }, { x: X(c, 0.4), y: Y(c, ground) }]), wall);
    for (let index = 0; index < 5; index++) subjInk(c, `rib ${index + 1}`, `M${n(X(c, -0.4 + index * 0.2))} ${n(Y(c, ground))}L${n(X(c, -0.4 + index * 0.2))} ${n(Y(c, eave - 0.02))}`, 0.014, trim, 0.6);
  } else if (roof === 'steeple' || roof === 'spire') {
    subjPut(c, 'roof', poly([{ x: X(c, -0.52), y: Y(c, eave) }, { x: X(c, 0), y: Y(c, eave - 0.24) }, { x: X(c, 0.52), y: Y(c, eave) }]), trim);
    subjPut(c, 'tower', rounded(X(c, -0.14), Y(c, eave - 0.5), c.u * 0.28, c.u * 0.5, c.u * 0.01), shade(c.tone, 0.05));
    subjPut(c, 'spire', poly([{ x: X(c, -0.17), y: Y(c, eave - 0.5) }, { x: X(c, 0), y: Y(c, eave - 0.98) }, { x: X(c, 0.17), y: Y(c, eave - 0.5) }]), trim);
    subjInk(c, 'cross', `M${n(X(c, 0))} ${n(Y(c, eave - 1.12))}L${n(X(c, 0))} ${n(Y(c, eave - 0.96))}M${n(X(c, -0.06))} ${n(Y(c, eave - 1.05))}L${n(X(c, 0.06))} ${n(Y(c, eave - 1.05))}`, 0.022, c.accent);
    subjPut(c, 'belfry', rounded(X(c, -0.07), Y(c, eave - 0.4), c.u * 0.14, c.u * 0.18, c.u * 0.06), shade(c.tone, -0.25));
  } else if (roof === 'tiered' || roof === 'pagoda') {
    for (let index = 0; index < 3; index++) {
      const y = eave - 0.04 - index * 0.22;
      const half = 0.56 - index * 0.14;
      subjPut(c, `tier ${index + 1}`, poly([{ x: X(c, -half), y: Y(c, y) }, { x: X(c, -half * 0.5), y: Y(c, y - 0.16) }, { x: X(c, half * 0.5), y: Y(c, y - 0.16) }, { x: X(c, half), y: Y(c, y) }]), index % 2 ? trim : shade(c.tone, -0.12));
      subjInk(c, `tier curl ${index + 1}`, `M${n(X(c, -half))} ${n(Y(c, y))}Q${n(X(c, -half - 0.06))} ${n(Y(c, y - 0.1))} ${n(X(c, -half - 0.02))} ${n(Y(c, y - 0.18))}M${n(X(c, half))} ${n(Y(c, y))}Q${n(X(c, half + 0.06))} ${n(Y(c, y - 0.1))} ${n(X(c, half + 0.02))} ${n(Y(c, y - 0.18))}`, 0.018, c.accent);
    }
    subjPut(c, 'body', rounded(X(c, -0.34), Y(c, eave - 0.02), c.u * 0.68, c.u * (ground - eave + 0.02), c.u * 0.01), wall);
  } else if (roof === 'tent' || roof === 'circus') {
    subjPut(c, 'tent', curvePath([{ x: X(c, -0.66), y: Y(c, ground) }, { x: X(c, -0.3), y: Y(c, eave - 0.42) }, { x: X(c, 0.3), y: Y(c, eave - 0.42) }, { x: X(c, 0.66), y: Y(c, ground) }]), wall);
    for (let index = 0; index < 5; index++)
      subjPut(c, `panel ${index + 1}`, poly([{ x: X(c, -0.66 + index * 0.264), y: Y(c, ground) }, { x: X(c, -0.528 + index * 0.264), y: Y(c, ground) }, { x: X(c, -0.24 + index * 0.192), y: Y(c, eave - 0.42) }, { x: X(c, -0.312 + index * 0.192), y: Y(c, eave - 0.42) }]), index % 2 ? c.accent : '#f6f1e6', 0.92);
    subjPut(c, 'valance', curvePath([{ x: X(c, -0.66), y: Y(c, ground - 0.14) }, { x: X(c, 0.66), y: Y(c, ground - 0.14) }, { x: X(c, 0.6), y: Y(c, ground - 0.02) }, { x: X(c, -0.6), y: Y(c, ground - 0.02) }]), trim, 0.9);
    for (let index = 0; index < 5; index++) subjInk(c, `scallop ${index + 1}`, `M${n(X(c, -0.6 + index * 0.3))} ${n(Y(c, ground - 0.02))}Q${n(X(c, -0.45 + index * 0.3))} ${n(Y(c, ground + 0.08))} ${n(X(c, -0.3 + index * 0.3))} ${n(Y(c, ground - 0.02))}`, 0.018, trim);
    subjInk(c, 'pole', `M${n(X(c, 0))} ${n(Y(c, eave - 0.42))}L${n(X(c, 0))} ${n(Y(c, eave - 0.66))}`, 0.02, trim);
    subjPut(c, 'flag', poly([{ x: X(c, 0), y: Y(c, eave - 0.66) }, { x: X(c, 0.2), y: Y(c, eave - 0.6) }, { x: X(c, 0), y: Y(c, eave - 0.54) }]), c.accent);
  } else if (roof === 'marquee' || roof === 'awning') {
    subjPut(c, 'facade', rounded(X(c, -0.5), Y(c, eave - 0.3), c.u, c.u * 0.4, c.u * 0.01), trim);
    subjPut(c, 'marquee', poly([{ x: X(c, -0.42), y: Y(c, eave - 0.3) }, { x: X(c, 0.42), y: Y(c, eave - 0.3) }, { x: X(c, 0.34), y: Y(c, eave - 0.08) }, { x: X(c, -0.34), y: Y(c, eave - 0.08) }]), c.accent);
    for (let index = 0; index < 7; index++) subjPut(c, `bulb ${index + 1}`, circle(X(c, -0.36 + index * 0.12), Y(c, eave - 0.26), c.u * 0.022), '#f8e9b8');
    subjPut(c, 'screen', rounded(X(c, -0.5), Y(c, eave - 0.02), c.u, c.u * 0.36, c.u * 0.02), wall);
  }
  if (subjFlag(s.door)) {
    const doorW = subjNum(s.doorWidth, 0.18);
    subjPut(c, 'door', rounded(X(c, -doorW / 2), Y(c, ground - 0.42), c.u * doorW, c.u * 0.42, c.u * 0.02), trim);
    if (roof === 'barn') {
      subjPut(c, 'loft door', rounded(X(c, -0.14), Y(c, eave + 0.06), c.u * 0.28, c.u * 0.22, c.u * 0.02), c.accent);
      subjInk(c, 'loft beam', `M${n(X(c, -0.5))} ${n(Y(c, eave + 0.04))}L${n(X(c, 0.5))} ${n(Y(c, eave + 0.04))}`, 0.02, trim);
      subjPut(c, 'cross left', poly([{ x: X(c, -0.14), y: Y(c, ground - 0.42) }, { x: X(c, 0.14), y: Y(c, ground - 0.02) }, { x: X(c, 0.14), y: Y(c, ground - 0.08) }, { x: X(c, -0.14), y: Y(c, ground - 0.36) }]), shade(c.tone, -0.5), 0.8);
    } else {
      subjPut(c, 'door panel', rounded(X(c, -doorW / 2 + 0.03), Y(c, ground - 0.38), c.u * (doorW - 0.06), c.u * 0.2, c.u * 0.015), shade(c.tone, 0.36), 0.9);
      subjPut(c, 'knob', circle(X(c, doorW / 2 - 0.04), Y(c, ground - 0.2), c.u * 0.016), c.accent);
    }
    subjPut(c, 'step', rounded(X(c, -doorW / 2 - 0.06), Y(c, ground), c.u * (doorW + 0.12), c.u * 0.05, c.u * 0.01), shade(c.tone, 0.4));
  }
  const windows = subjNum(s.windows, 2);
  for (let index = 0; index < windows; index++) {
    const x = -0.38 + (index * (0.76 - 0.14)) / Math.max(1, windows - 1 || 1);
    subjPut(c, `window ${index + 1}`, rounded(X(c, x), Y(c, eave + 0.1), c.u * 0.14, c.u * 0.18, c.u * 0.015), c.accent, 0.92);
    subjPut(c, `frame ${index + 1}`, poly([
      { x: X(c, x), y: Y(c, eave + 0.1) }, { x: X(c, x + 0.14), y: Y(c, eave + 0.1) },
      { x: X(c, x + 0.14), y: Y(c, eave + 0.12) }, { x: X(c, x + 0.012), y: Y(c, eave + 0.12) },
      { x: X(c, x + 0.012), y: Y(c, eave + 0.28) }, { x: X(c, x), y: Y(c, eave + 0.28) },
    ]), trim, 0.85);
    subjInk(c, `mullion ${index + 1}`, `M${n(X(c, x + 0.07))} ${n(Y(c, eave + 0.1))}L${n(X(c, x + 0.07))} ${n(Y(c, eave + 0.28))}`, 0.012, trim, 0.8);
    if (subjFlag(s.sill)) subjPut(c, `sill ${index + 1}`, rounded(X(c, x - 0.02), Y(c, eave + 0.28), c.u * 0.18, c.u * 0.03, c.u * 0.008), shade(c.tone, 0.4));
  }
  if (subjFlag(s.chimney)) {
    subjPut(c, 'chimney', rounded(X(c, 0.24), Y(c, eave - 0.44), c.u * 0.12, c.u * 0.34, c.u * 0.01), trim);
    subjPut(c, 'chimney pot', rounded(X(c, 0.25), Y(c, eave - 0.52), c.u * 0.1, c.u * 0.1, c.u * 0.02), c.accent);
    subjInk(c, 'smoke', `M${n(X(c, 0.3))} ${n(Y(c, eave - 0.56))}C${n(X(c, 0.44))} ${n(Y(c, eave - 0.7))} ${n(X(c, 0.2))} ${n(Y(c, eave - 0.82))} ${n(X(c, 0.38))} ${n(Y(c, eave - 0.96))}`, 0.03, shade(c.tone, 0.5), 0.55);
  }
  if (subjFlag(s.awning)) {
    subjPut(c, 'awning', poly([{ x: X(c, -0.5), y: Y(c, eave + 0.04) }, { x: X(c, 0.5), y: Y(c, eave + 0.04) }, { x: X(c, 0.58), y: Y(c, eave + 0.22) }, { x: X(c, -0.58), y: Y(c, eave + 0.22) }]), c.accent);
    for (let index = 0; index < 6; index++) subjPut(c, `awning stripe ${index + 1}`, poly([{ x: X(c, -0.5 + index * 0.18), y: Y(c, eave + 0.05) }, { x: X(c, -0.41 + index * 0.18), y: Y(c, eave + 0.05) }, { x: X(c, -0.39 + index * 0.19), y: Y(c, eave + 0.22) }, { x: X(c, -0.49 + index * 0.19), y: Y(c, eave + 0.22) }]), '#f6f1e6', 0.85);
    for (let index = 0; index < 5; index++) subjInk(c, `valance ${index + 1}`, `M${n(X(c, -0.56 + index * 0.24))} ${n(Y(c, eave + 0.22))}Q${n(X(c, -0.46 + index * 0.24))} ${n(Y(c, eave + 0.3))} ${n(X(c, -0.34 + index * 0.24))} ${n(Y(c, eave + 0.22))}`, 0.016, c.accent);
  }
  if (subjFlag(s.sign)) {
    subjPut(c, 'sign board', rounded(X(c, -0.3), Y(c, eave + 0.32), c.u * 0.6, c.u * 0.12, c.u * 0.02), shade(c.tone, -0.4));
    subjInk(c, 'sign hanger', `M${n(X(c, -0.2))} ${n(Y(c, eave + 0.32))}L${n(X(c, -0.2))} ${n(Y(c, eave + 0.24))}M${n(X(c, 0.2))} ${n(Y(c, eave + 0.32))}L${n(X(c, 0.2))} ${n(Y(c, eave + 0.24))}`, 0.014, trim);
    for (let index = 0; index < 4; index++) subjPut(c, `sign word ${index + 1}`, rounded(X(c, -0.24 + index * 0.13), Y(c, eave + 0.36), c.u * 0.09, c.u * 0.04, c.u * 0.01), shade(c.tone, 0.5), 0.9);
  }
  if (subjFlag(s.counter)) {
    subjPut(c, 'counter', rounded(X(c, -0.56), Y(c, 0.24), c.u * 1.12, c.u * 0.1, c.u * 0.02), shade(c.tone, 0.36));
    subjPut(c, 'counter front', rounded(X(c, -0.54), Y(c, 0.34), c.u * 1.08, c.u * 0.16, c.u * 0.01), trim);
    for (let index = 0; index < 4; index++) subjPut(c, `tray ${index + 1}`, ellipse(X(c, -0.42 + index * 0.28), Y(c, 0.22), c.u * 0.13, c.u * 0.04), c.accent);
  }
  if (subjFlag(s.shelf)) {
    for (let row = 0; row < 3; row++) {
      subjPut(c, `shelf ${row + 1}`, rounded(X(c, -0.42), Y(c, 0.02 + row * 0.16), c.u * 0.84, c.u * 0.035, c.u * 0.008), trim);
      for (let col = 0; col < 5; col++) subjPut(c, `goods ${row + 1}-${col + 1}`, rounded(X(c, -0.38 + col * 0.17), Y(c, -0.08 + row * 0.16), c.u * 0.1, c.u * 0.11, c.u * 0.015), (row + col) % 2 ? c.accent : shade(c.accent, 0.25));
    }
  }
  if (subjFlag(s.oven)) {
    subjPut(c, 'oven body', rounded(X(c, -0.42), Y(c, 0.06), c.u * 0.5, c.u * 0.42, c.u * 0.04), trim);
    subjPut(c, 'oven mouth', ellipse(X(c, -0.17), Y(c, 0.22), c.u * 0.18, c.u * 0.13), shade(c.tone, -0.6));
    subjPut(c, 'oven glow', ellipse(X(c, -0.17), Y(c, 0.24), c.u * 0.13, c.u * 0.08), '#f0a63c', 0.85);
    subjPut(c, 'brick course', poly([{ x: X(c, -0.44), y: Y(c, 0.04) }, { x: X(c, 0.1), y: Y(c, 0.04) }, { x: X(c, 0.1), y: Y(c, 0.1) }, { x: X(c, -0.44), y: Y(c, 0.1) }]), c.accent);
    for (let index = 0; index < 5; index++) subjInk(c, `brick joint ${index + 1}`, `M${n(X(c, -0.4 + index * 0.1))} ${n(Y(c, 0.04))}L${n(X(c, -0.4 + index * 0.1))} ${n(Y(c, 0.1))}`, 0.01, trim);
  }
  if (subjFlag(s.tap)) {
    subjPut(c, 'tap wall', rounded(X(c, -0.5), Y(c, -0.1), c.u * 1, c.u * 0.5, c.u * 0.02), shade(c.tone, 0.06));
    for (let index = 0; index < 4; index++) {
      subjPut(c, `tap ${index + 1}`, poly([{ x: X(c, -0.36 + index * 0.24), y: Y(c, 0.02) }, { x: X(c, -0.32 + index * 0.24), y: Y(c, 0.02) }, { x: X(c, -0.32 + index * 0.24), y: Y(c, 0.2) }, { x: X(c, -0.4 + index * 0.24), y: Y(c, 0.24) }]), trim);
      subjPut(c, `tap handle ${index + 1}`, circle(X(c, -0.34 + index * 0.24), Y(c, 0.0), c.u * 0.035), c.accent);
    }
    subjPut(c, 'drip tray', rounded(X(c, -0.44), Y(c, 0.34), c.u * 0.9, c.u * 0.06, c.u * 0.02), shade(c.tone, -0.2));
  }
  if (subjFlag(s.column)) {
    [-0.62, 0.62].forEach((x, index) => {
      subjPut(c, `column ${index + 1}`, rounded(X(c, x - 0.06), Y(c, eave - 0.02), c.u * 0.12, c.u * (ground - eave + 0.02), c.u * 0.01), shade(c.tone, 0.34));
      subjPut(c, `capital ${index + 1}`, rounded(X(c, x - 0.09), Y(c, eave - 0.08), c.u * 0.18, c.u * 0.08, c.u * 0.01), trim);
      subjPut(c, `base ${index + 1}`, rounded(X(c, x - 0.09), Y(c, ground - 0.06), c.u * 0.18, c.u * 0.06, c.u * 0.01), trim);
      for (let index2 = 0; index2 < 3; index2++) subjInk(c, `flute ${index + 1}-${index2 + 1}`, `M${n(X(c, x - 0.03 + index2 * 0.03))} ${n(Y(c, eave))}L${n(X(c, x - 0.03 + index2 * 0.03))} ${n(Y(c, ground - 0.06))}`, 0.01, trim, 0.6);
    });
    subjPut(c, 'pediment', poly([{ x: X(c, -0.72), y: Y(c, eave - 0.08) }, { x: X(c, 0), y: Y(c, eave - 0.44) }, { x: X(c, 0.72), y: Y(c, eave - 0.08) }]), trim);
  }
  if (subjFlag(s.fence)) {
    for (let index = 0; index < 9; index++) {
      const x = -0.72 + index * 0.18;
      subjPut(c, `picket ${index + 1}`, poly([{ x: X(c, x), y: Y(c, ground - 0.34) }, { x: X(c, x + 0.04), y: Y(c, ground - 0.4) }, { x: X(c, x + 0.08), y: Y(c, ground - 0.34) }, { x: X(c, x + 0.08), y: Y(c, ground) }, { x: X(c, x), y: Y(c, ground) }]), shade(c.tone, 0.4));
    }
    subjPut(c, 'rail upper', rounded(X(c, -0.72), Y(c, ground - 0.26), c.u * 1.46, c.u * 0.05, c.u * 0.01), trim);
    subjPut(c, 'rail lower', rounded(X(c, -0.72), Y(c, ground - 0.1), c.u * 1.46, c.u * 0.05, c.u * 0.01), trim);
  }
  if (subjFlag(s.icicle)) {
    const lip = eave + 0.05;
    subjPut(c, 'gutter', rounded(X(c, -0.58), Y(c, lip - 0.03), c.u * 1.16, c.u * 0.06, c.u * 0.02), shade(c.tone, -0.2));
    for (let index = 0; index < 9; index++) {
      const x = -0.52 + index * 0.13;
      const drop = 0.08 + ((index * 37) % 11) * 0.022;
      subjPut(c, `icicle ${index + 1}`, poly([{ x: X(c, x - 0.028), y: Y(c, lip + 0.02) }, { x: X(c, x + 0.028), y: Y(c, lip + 0.02) }, { x: X(c, x), y: Y(c, lip + 0.02 + drop) }]), '#dceaf2', 0.92);
    }
  }
  subjectPattern(c, subjTok(s.pattern, 'none'), { x: 0, y: (eave + ground) / 2, rx: 0.4, ry: 0.24 }, 5);
}

/** Boundary and ground works: fence, gate, wall, hedge, path, bed, trough, trellis. */
function propEnclosure(c: SubjCtx, s: SubjectSpec) {
  const kind = subjTok(s.kind, 'fence');
  const timber = shade(c.tone, 0.24);
  const dark = shade(c.tone, -0.42);
  if (kind === 'wall') {
    subjPut(c, 'wall body', rounded(X(c, -0.7), Y(c, -0.16), c.u * 1.4, c.u * 0.66, c.u * 0.02), shade(c.tone, 0.1));
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 7; col++) {
        const x = -0.66 + col * 0.2 + (row % 2 ? 0.1 : 0);
        subjPut(c, `stone ${row + 1}-${col + 1}`, rounded(X(c, x), Y(c, -0.12 + row * 0.17), c.u * 0.17, c.u * 0.14, c.u * 0.03), row % 2 ? timber : shade(c.tone, 0.36), 0.95);
      }
    subjPut(c, 'cap', rounded(X(c, -0.72), Y(c, -0.24), c.u * 1.44, c.u * 0.1, c.u * 0.03), dark);
    for (let index = 0; index < 4; index++) subjPut(c, `tuft ${index + 1}`, curvePath([{ x: X(c, -0.5 + index * 0.34), y: Y(c, -0.24) }, { x: X(c, -0.54 + index * 0.34), y: Y(c, -0.4) }, { x: X(c, -0.44 + index * 0.34), y: Y(c, -0.32) }]), c.accent, 0.85);
  } else if (kind === 'hedge') {
    subjPut(c, 'hedge mass', rounded(X(c, -0.72), Y(c, -0.2), c.u * 1.44, c.u * 0.62, c.u * 0.16), shade(c.tone, 0.06));
    for (let index = 0; index < 16; index++)
      subjPut(c, `foliage ${index + 1}`, circle(X(c, -0.68 + (index % 8) * 0.19), Y(c, index < 8 ? -0.24 : 0.24), c.u * (0.09 + (index % 3) * 0.02)), index % 3 ? timber : shade(c.tone, 0.34));
    subjPut(c, 'clipped top', rounded(X(c, -0.72), Y(c, -0.28), c.u * 1.44, c.u * 0.1, c.u * 0.04), shade(c.tone, 0.3));
    subjInk(c, 'shear line', `M${n(X(c, -0.72))} ${n(Y(c, 0.04))}L${n(X(c, 0.72))} ${n(Y(c, 0.04))}`, 0.014, dark, 0.5);
  } else if (kind === 'path') {
    subjPut(c, 'verge left', poly([{ x: X(c, -0.66), y: Y(c, 0.52) }, { x: X(c, -0.2), y: Y(c, -0.46) }, { x: X(c, -0.06), y: Y(c, -0.46) }, { x: X(c, -0.34), y: Y(c, 0.52) }]), c.accent);
    subjPut(c, 'verge right', poly([{ x: X(c, 0.34), y: Y(c, 0.52) }, { x: X(c, 0.06), y: Y(c, -0.46) }, { x: X(c, 0.2), y: Y(c, -0.46) }, { x: X(c, 0.66), y: Y(c, 0.52) }]), c.accent);
    subjPut(c, 'way', poly([{ x: X(c, -0.4), y: Y(c, 0.52) }, { x: X(c, -0.08), y: Y(c, -0.46) }, { x: X(c, 0.08), y: Y(c, -0.46) }, { x: X(c, 0.4), y: Y(c, 0.52) }]), shade(c.tone, 0.36));
    for (let index = 0; index < 7; index++) {
      const t = index / 6;
      const y = 0.48 - t * 0.94;
      const half = 0.36 - t * 0.28;
      subjPut(c, `paver ${index + 1}`, rounded(X(c, -half), Y(c, y), c.u * half * 2, c.u * (0.1 - t * 0.05), c.u * 0.02), index % 2 ? timber : shade(c.tone, 0.46), 0.95);
    }
    for (let index = 0; index < 6; index++) subjPut(c, `pebble ${index + 1}`, ellipse(X(c, -0.5 + (index % 3) * 0.5), Y(c, 0.3 - index * 0.12), c.u * 0.035, c.u * 0.022), dark, 0.7);
  } else if (kind === 'bed' || kind === 'frame' || kind === 'trellis') {
    if (kind === 'trellis') {
      subjInk(c, 'rail top', `M${n(X(c, -0.54))} ${n(Y(c, -0.5))}L${n(X(c, 0.54))} ${n(Y(c, -0.5))}M${n(X(c, -0.54))} ${n(Y(c, 0.5))}L${n(X(c, 0.54))} ${n(Y(c, 0.5))}`, 0.036, dark);
      subjInk(c, 'rail side', `M${n(X(c, -0.5))} ${n(Y(c, -0.54))}L${n(X(c, -0.5))} ${n(Y(c, 0.54))}M${n(X(c, 0.5))} ${n(Y(c, -0.54))}L${n(X(c, 0.5))} ${n(Y(c, 0.54))}`, 0.036, dark);
      for (let index = 0; index < 6; index++)
        subjInk(c, `lattice ${index + 1}`, `M${n(X(c, -0.5 + index * 0.2))} ${n(Y(c, -0.5))}L${n(X(c, -0.1 + index * 0.2))} ${n(Y(c, 0.5))}M${n(X(c, 0.5 - index * 0.2))} ${n(Y(c, -0.5))}L${n(X(c, 0.1 - index * 0.2))} ${n(Y(c, 0.5))}`, 0.018, timber);
      subjInk(c, 'rail top', `M${n(X(c, -0.54))} ${n(Y(c, -0.5))}L${n(X(c, 0.54))} ${n(Y(c, -0.5))}M${n(X(c, -0.54))} ${n(Y(c, 0.5))}L${n(X(c, 0.54))} ${n(Y(c, 0.5))}`, 0.036, dark);
      for (let index = 0; index < 5; index++) subjPut(c, `leaf ${index + 1}`, leaf(X(c, -0.4 + index * 0.2), Y(c, -0.3 + (index % 2) * 0.5), c.u * 0.2, c.u * 0.09, index), c.accent);
    } else {
      subjPut(c, 'bed box', poly([{ x: X(c, -0.62), y: Y(c, -0.1) }, { x: X(c, 0.62), y: Y(c, -0.1) }, { x: X(c, 0.5), y: Y(c, 0.34) }, { x: X(c, -0.5), y: Y(c, 0.34) }]), timber);
      subjPut(c, 'soil', poly([{ x: X(c, -0.58), y: Y(c, -0.06) }, { x: X(c, 0.58), y: Y(c, -0.06) }, { x: X(c, 0.47), y: Y(c, 0.16) }, { x: X(c, -0.47), y: Y(c, 0.16) }]), shade(c.tone, -0.3));
      for (let row = 0; row < 3; row++)
        for (let col = 0; col < 5; col++)
          subjPut(c, `sprout ${row + 1}-${col + 1}`, curvePath([
            { x: X(c, -0.44 + col * 0.22 + row * 0.05), y: Y(c, 0.02 + row * 0.09) },
            { x: X(c, -0.48 + col * 0.22 + row * 0.05), y: Y(c, -0.08 + row * 0.09) },
            { x: X(c, -0.4 + col * 0.22 + row * 0.05), y: Y(c, -0.04 + row * 0.09) },
          ]), c.accent);
      if (kind === 'frame') {
        subjPut(c, 'sash', poly([{ x: X(c, -0.66), y: Y(c, -0.52) }, { x: X(c, 0.66), y: Y(c, -0.6) }, { x: X(c, 0.62), y: Y(c, -0.12) }, { x: X(c, -0.62), y: Y(c, -0.14) }]), shade(c.tone, 0.44), 0.6);
        subjInk(c, 'sash bar', `M${n(X(c, -0.64))} ${n(Y(c, -0.32))}L${n(X(c, 0.64))} ${n(Y(c, -0.36))}`, 0.02, dark);
      }
    }
  } else if (kind === 'silo' || kind === 'tank' || kind === 'beehive' || kind === 'compost') {
    if (kind === 'silo') {
      subjPut(c, 'tower', rounded(X(c, -0.26), Y(c, -0.4), c.u * 0.52, c.u * 0.9, c.u * 0.2), timber);
      subjPut(c, 'cap', curvePath([{ x: X(c, -0.28), y: Y(c, -0.4) }, { x: X(c, 0), y: Y(c, -0.62) }, { x: X(c, 0.28), y: Y(c, -0.4) }]), dark);
      for (let index = 0; index < 5; index++) subjInk(c, `band ${index + 1}`, `M${n(X(c, -0.26))} ${n(Y(c, -0.3 + index * 0.16))}L${n(X(c, 0.26))} ${n(Y(c, -0.3 + index * 0.16))}`, 0.018, dark, 0.7);
      subjInk(c, 'ladder', `M${n(X(c, 0.04))} ${n(Y(c, -0.34))}L${n(X(c, 0.04))} ${n(Y(c, 0.44))}M${n(X(c, 0.14))} ${n(Y(c, -0.34))}L${n(X(c, 0.14))} ${n(Y(c, 0.44))}`, 0.016, dark);
      for (let index = 0; index < 7; index++) subjInk(c, `rung ${index + 1}`, `M${n(X(c, 0.04))} ${n(Y(c, -0.3 + index * 0.1))}L${n(X(c, 0.14))} ${n(Y(c, -0.3 + index * 0.1))}`, 0.014, dark);
      subjPut(c, 'vent', circle(X(c, -0.1), Y(c, -0.5), c.u * 0.04), c.accent);
      subjPut(c, 'base', rounded(X(c, -0.34), Y(c, 0.44), c.u * 0.68, c.u * 0.08, c.u * 0.01), shade(c.tone, -0.2));
    } else {
      const tall = kind === 'tank';
      subjPut(c, 'body', rounded(X(c, -0.4), tall ? Y(c, -0.36) : Y(c, -0.2), c.u * 0.8, c.u * (tall ? 0.72 : 0.56), c.u * (tall ? 0.1 : 0.05)), timber);
      subjPut(c, 'lid', rounded(X(c, -0.44), tall ? Y(c, -0.44) : Y(c, -0.3), c.u * 0.88, c.u * 0.1, c.u * 0.03), dark);
      if (kind === 'beehive') {
        for (let index = 0; index < 3; index++) subjInk(c, `box seam ${index + 1}`, `M${n(X(c, -0.4))} ${n(Y(c, -0.1 + index * 0.2))}L${n(X(c, 0.4))} ${n(Y(c, -0.1 + index * 0.2))}`, 0.018, dark);
        subjPut(c, 'entrance', rounded(X(c, -0.14), Y(c, 0.3), c.u * 0.28, c.u * 0.06, c.u * 0.02), shade(c.tone, -0.55));
        subjPut(c, 'landing board', poly([{ x: X(c, -0.46), y: Y(c, 0.36) }, { x: X(c, 0.46), y: Y(c, 0.36) }, { x: X(c, 0.4), y: Y(c, 0.46) }, { x: X(c, -0.4), y: Y(c, 0.46) }]), shade(c.tone, 0.42));
        for (let index = 0; index < 3; index++) subjPut(c, `bee ${index + 1}`, ellipse(X(c, -0.3 + index * 0.3), Y(c, 0.5), c.u * 0.03, c.u * 0.02), c.accent);
      } else {
        for (let index = 0; index < 4; index++) subjPut(c, `chunk ${index + 1}`, ellipse(X(c, -0.28 + index * 0.18), Y(c, -0.22), c.u * 0.09, c.u * 0.06), index % 2 ? c.accent : shade(c.accent, -0.2));
        subjInk(c, 'bin rim', `M${n(X(c, -0.44))} ${n(Y(c, -0.2))}L${n(X(c, 0.44))} ${n(Y(c, -0.2))}`, 0.02, dark);
      }
      if (tall) subjPut(c, 'gauge', circle(X(c, 0.22), Y(c, -0.02), c.u * 0.06), c.accent);
    }
  } else if (kind === 'trough' || kind === 'sty' || kind === 'pen') {
    subjPut(c, 'sty wall', rounded(X(c, -0.66), Y(c, -0.1), c.u * 1.32, c.u * 0.44, c.u * 0.03), timber);
    for (let index = 0; index < 6; index++) subjInk(c, `palings ${index + 1}`, `M${n(X(c, -0.6 + index * 0.24))} ${n(Y(c, -0.1))}L${n(X(c, -0.6 + index * 0.24))} ${n(Y(c, 0.34))}`, 0.016, dark, 0.6);
    subjPut(c, 'rail', rounded(X(c, -0.68), Y(c, -0.14), c.u * 1.36, c.u * 0.07, c.u * 0.02), dark);
    subjPut(c, 'wallow', ellipse(X(c, 0.24), Y(c, 0.44), c.u * 0.3, c.u * 0.09), shade(c.tone, -0.35));
    subjPut(c, 'trough', poly([{ x: X(c, -0.54), y: Y(c, 0.28) }, { x: X(c, -0.14), y: Y(c, 0.28) }, { x: X(c, -0.2), y: Y(c, 0.46) }, { x: X(c, -0.48), y: Y(c, 0.46) }]), c.accent);
    subjPut(c, 'feed', ellipse(X(c, -0.34), Y(c, 0.28), c.u * 0.18, c.u * 0.045), shade(c.accent, 0.3));
  } else if (kind === 'pivot' || kind === 'dripper') {
    subjInk(c, 'pipeline', `M${n(X(c, -0.7))} ${n(Y(c, 0.2))}C${n(X(c, -0.2))} ${n(Y(c, -0.5))} ${n(X(c, 0.3))} ${n(Y(c, 0.6))} ${n(X(c, 0.72))} ${n(Y(c, -0.2))}`, 0.028, timber);
    for (let index = 0; index < 5; index++) {
      const x = -0.6 + index * 0.3;
      subjPut(c, `tower ${index + 1}`, poly([{ x: X(c, x - 0.03), y: Y(c, 0.46) }, { x: X(c, x + 0.03), y: Y(c, 0.46) }, { x: X(c, x + 0.02), y: Y(c, 0.06) }, { x: X(c, x - 0.02), y: Y(c, 0.06) }]), dark);
      subjInk(c, `drop ${index + 1}`, `M${n(X(c, x))} ${n(Y(c, 0.1))}L${n(X(c, x))} ${n(Y(c, 0.4))}`, 0.014, c.accent, 0.8);
      for (let spray = 0; spray < 3; spray++) subjPut(c, `spray ${index + 1}-${spray + 1}`, ellipse(X(c, x - 0.06 + spray * 0.06), Y(c, 0.42), c.u * 0.03, c.u * 0.05), '#bfe0ef', 0.5);
    }
    subjPut(c, 'wheel', circle(X(c, -0.6), Y(c, 0.5), c.u * 0.08), shade(c.tone, -0.2));
  } else if (kind === 'gate') {
    [-0.6, 0.6].forEach((x, index) => {
      subjPut(c, index ? 'post right' : 'post left', rounded(X(c, x - 0.07), Y(c, -0.42), c.u * 0.14, c.u * 0.92, c.u * 0.02), dark);
      subjPut(c, index ? 'cap right' : 'cap left', poly([{ x: X(c, x - 0.08), y: Y(c, -0.42) }, { x: X(c, x), y: Y(c, -0.54) }, { x: X(c, x + 0.08), y: Y(c, -0.42) }]), timber);
    });
    subjPut(c, 'leaf', poly([{ x: X(c, -0.5), y: Y(c, -0.3) }, { x: X(c, 0.5), y: Y(c, -0.34) }, { x: X(c, 0.5), y: Y(c, 0.3) }, { x: X(c, -0.5), y: Y(c, 0.34) }]), timber);
    for (let index = 0; index < 6; index++) subjInk(c, `slat ${index + 1}`, `M${n(X(c, -0.44 + index * 0.17))} ${n(Y(c, -0.3))}L${n(X(c, -0.44 + index * 0.17))} ${n(Y(c, 0.32))}`, 0.014, dark, 0.65);
    subjPut(c, 'brace', poly([{ x: X(c, -0.48), y: Y(c, 0.3) }, { x: X(c, 0.48), y: Y(c, -0.3) }, { x: X(c, 0.48), y: Y(c, -0.2) }, { x: X(c, -0.48), y: Y(c, 0.4) }]), shade(c.tone, 0.4));
    subjPut(c, 'hinge upper', rounded(X(c, 0.44), Y(c, -0.26), c.u * 0.12, c.u * 0.05, c.u * 0.01), dark);
    subjPut(c, 'hinge lower', rounded(X(c, 0.44), Y(c, 0.2), c.u * 0.12, c.u * 0.05, c.u * 0.01), dark);
    subjPut(c, 'latch', circle(X(c, -0.42), Y(c, 0.0), c.u * 0.035), c.accent);
  } else {
    for (let index = 0; index < 5; index++) {
      const x = -0.62 + index * 0.31;
      subjPut(c, `post ${index + 1}`, rounded(X(c, x - 0.05), Y(c, -0.4), c.u * 0.1, c.u * 0.86, c.u * 0.015), timber);
      subjPut(c, `post top ${index + 1}`, poly([{ x: X(c, x - 0.06), y: Y(c, -0.4) }, { x: X(c, x), y: Y(c, -0.5) }, { x: X(c, x + 0.06), y: Y(c, -0.4) }]), shade(c.tone, 0.4));
    }
    subjPut(c, 'rail upper', rounded(X(c, -0.66), Y(c, -0.26), c.u * 1.36, c.u * 0.08, c.u * 0.02), shade(c.tone, 0.36));
    subjPut(c, 'rail lower', rounded(X(c, -0.66), Y(c, 0.06), c.u * 1.36, c.u * 0.08, c.u * 0.02), shade(c.tone, 0.36));
    subjInk(c, 'wire', `M${n(X(c, -0.66))} ${n(Y(c, -0.08))}L${n(X(c, 0.7))} ${n(Y(c, -0.08))}`, 0.012, dark);
    subjPut(c, 'strain post', rounded(X(c, 0.58), Y(c, -0.44), c.u * 0.12, c.u * 0.9, c.u * 0.015), dark);
    for (let index = 0; index < 3; index++) subjPut(c, `insulator ${index + 1}`, circle(X(c, 0.62), Y(c, -0.28 + index * 0.2), c.u * 0.024), c.accent);
  }
}

/** Terrain: canyon, mesa, gorge, valley, glacier, falls, pool, cave, field, atoll. */
function propLandform(c: SubjCtx, s: SubjectSpec) {
  const kind = subjTok(s.kind, 'ridge');
  const rock = shade(c.tone, 0.16);
  const face = shade(c.tone, -0.22);
  const water = subjFlag(s.water) ? '#8fc4dd' : shade(c.accent, 0.3);
  const horizon = subjNum(s.horizon, 0.1);
  if (subjFlag(s.sun)) {
    const sun = propAt(c, 0.42, -0.5, 0);
    subjPut(c, 'sun', circle(sun.x, sun.y, c.u * 0.13), '#f4b942');
    subjPut(c, 'sun haze', circle(sun.x, sun.y, c.u * 0.2), '#f4b942', 0.22);
  }
  if (kind === 'layered' || kind === 'canyon' || kind === 'mesa' || kind === 'butte') {
    subjPut(c, 'sky', rounded(X(c, -0.86), Y(c, -0.62), c.u * 1.72, c.u * (horizon + 0.62), 0), shade(c.accent, 0.55), 0.5);
    subjPut(c, 'far ridge', curvePath([
      { x: X(c, -0.8), y: Y(c, horizon) },
      { x: X(c, -0.5), y: Y(c, horizon - 0.18) },
      { x: X(c, -0.16), y: Y(c, horizon - 0.06) },
      { x: X(c, 0.2), y: Y(c, horizon - 0.22) },
      { x: X(c, 0.62), y: Y(c, horizon - 0.04) },
      { x: X(c, 0.8), y: Y(c, horizon + 0.5) },
      { x: X(c, -0.8), y: Y(c, horizon + 0.5) },
    ]), shade(c.tone, 0.42));
    const tops = kind === 'butte' ? [[-0.24, -0.44, 0.3]] : kind === 'mesa' ? [[-0.5, -0.3, 0.36], [0.16, -0.46, 0.44]] : [[-0.6, -0.14, 0.3], [-0.06, -0.36, 0.4], [0.5, -0.2, 0.32]];
    tops.forEach(([x, y, w], index) => {
      subjPut(c, `mesa top ${index + 1}`, rounded(X(c, x - w / 2), Y(c, y), c.u * w, c.u * (horizon - y + 0.36), c.u * 0.02), rock);
      subjPut(c, `mesa face ${index + 1}`, poly([{ x: X(c, x + w * 0.1), y: Y(c, y) }, { x: X(c, x + w / 2), y: Y(c, y) }, { x: X(c, x + w / 2), y: Y(c, horizon + 0.36) }, { x: X(c, x + w * 0.1), y: Y(c, horizon + 0.36) }]), face);
      for (let band = 0; band < 4; band++)
        subjPut(c, `strata ${index + 1}-${band + 1}`, rounded(X(c, x - w / 2), Y(c, y + 0.08 + band * 0.11), c.u * w * (band % 2 ? 0.94 : 1), c.u * 0.035, 0), band % 2 ? shade(c.tone, 0.34) : shade(c.tone, -0.05), 0.85);
    });
    subjPut(c, 'valley floor', rounded(X(c, -0.84), Y(c, horizon + 0.34), c.u * 1.68, c.u * 0.24, c.u * 0.02), shade(c.tone, 0.28));
    if (subjFlag(s.scrub)) for (let index = 0; index < 6; index++) subjPut(c, `scrub ${index + 1}`, ellipse(X(c, -0.7 + index * 0.28), Y(c, horizon + 0.5), c.u * 0.06, c.u * 0.035), c.accent, 0.9);
  } else if (kind === 'falls' || kind === 'river' || kind === 'brook' || kind === 'stream') {
    subjPut(c, 'bank left', curvePath([{ x: X(c, -0.8), y: Y(c, 0.56) }, { x: X(c, -0.7), y: Y(c, -0.3) }, { x: X(c, -0.34), y: Y(c, -0.5) }, { x: X(c, -0.2), y: Y(c, 0.56) }]), rock);
    subjPut(c, 'bank right', curvePath([{ x: X(c, 0.8), y: Y(c, 0.56) }, { x: X(c, 0.7), y: Y(c, -0.3) }, { x: X(c, 0.34), y: Y(c, -0.5) }, { x: X(c, 0.2), y: Y(c, 0.56) }]), face);
    subjPut(c, 'channel', curvePath([{ x: X(c, -0.24), y: Y(c, -0.44) }, { x: X(c, 0.24), y: Y(c, -0.44) }, { x: X(c, 0.3), y: Y(c, 0.56) }, { x: X(c, -0.3), y: Y(c, 0.56) }]), water);
    if (kind === 'falls') {
      subjPut(c, 'ledge', rounded(X(c, -0.3), Y(c, -0.2), c.u * 0.6, c.u * 0.08, c.u * 0.02), shade(c.tone, -0.36));
      subjPut(c, 'curtain', poly([{ x: X(c, -0.24), y: Y(c, -0.14) }, { x: X(c, 0.24), y: Y(c, -0.14) }, { x: X(c, 0.22), y: Y(c, 0.28) }, { x: X(c, -0.22), y: Y(c, 0.28) }]), '#eef6fb', 0.88);
      for (let index = 0; index < 5; index++) subjInk(c, `fall streak ${index + 1}`, `M${n(X(c, -0.18 + index * 0.09))} ${n(Y(c, -0.12))}L${n(X(c, -0.2 + index * 0.1))} ${n(Y(c, 0.26))}`, 0.014, '#ffffff', 0.55);
      subjPut(c, 'plunge pool', ellipse(X(c, 0), Y(c, 0.34), c.u * 0.4, c.u * 0.12), water);
      for (let index = 0; index < 3; index++) subjPut(c, `mist ${index + 1}`, ellipse(X(c, -0.2 + index * 0.2), Y(c, 0.24), c.u * 0.16, c.u * 0.08), '#ffffff', 0.4);
    } else {
      for (let index = 0; index < 4; index++) subjInk(c, `ripple ${index + 1}`, `M${n(X(c, -0.2 + index * 0.02))} ${n(Y(c, -0.2 + index * 0.2))}Q${n(X(c, 0))} ${n(Y(c, -0.26 + index * 0.2))} ${n(X(c, 0.2 - index * 0.02))} ${n(Y(c, -0.2 + index * 0.2))}`, 0.016, '#ffffff', 0.5);
      for (let index = 0; index < 5; index++) subjPut(c, `pebble ${index + 1}`, ellipse(X(c, -0.34 + index * 0.17), Y(c, 0.4 - (index % 2) * 0.16), c.u * 0.05, c.u * 0.034), shade(c.tone, 0.4));
    }
    if (subjFlag(s.reed)) [-0.5, -0.42, 0.44, 0.52].forEach((x, index) => subjInk(c, `reed ${index + 1}`, `M${n(X(c, x))} ${n(Y(c, 0.5))}C${n(X(c, x + 0.03))} ${n(Y(c, 0.2))} ${n(X(c, x - 0.03))} ${n(Y(c, 0.0))} ${n(X(c, x + 0.02))} ${n(Y(c, -0.2))}`, 0.016, shade(c.accent, -0.1)));
  } else if (kind === 'glacier' || kind === 'snow' || kind === 'snowfield') {
    subjPut(c, 'ice field', curvePath([{ x: X(c, -0.8), y: Y(c, 0.5) }, { x: X(c, -0.6), y: Y(c, -0.1) }, { x: X(c, -0.2), y: Y(c, -0.5) }, { x: X(c, 0.3), y: Y(c, -0.32) }, { x: X(c, 0.78), y: Y(c, 0.12) }, { x: X(c, 0.8), y: Y(c, 0.5) }]), '#eef4f8');
    subjPut(c, 'ice shade', curvePath([{ x: X(c, -0.6), y: Y(c, 0.5) }, { x: X(c, -0.34), y: Y(c, 0.0) }, { x: X(c, 0.16), y: Y(c, -0.16) }, { x: X(c, 0.52), y: Y(c, 0.2) }, { x: X(c, 0.5), y: Y(c, 0.5) }]), '#cfe0ec', 0.9);
    for (let index = 0; index < 5; index++)
      subjPut(c, `crevasse ${index + 1}`, poly([{ x: X(c, -0.5 + index * 0.22), y: Y(c, 0.06 + (index % 2) * 0.1) }, { x: X(c, -0.42 + index * 0.22), y: Y(c, -0.06 + (index % 2) * 0.1) }, { x: X(c, -0.36 + index * 0.22), y: Y(c, 0.16 + (index % 2) * 0.06) }]), '#8fb6cf', 0.85);
    subjPut(c, 'rock rib', poly([{ x: X(c, -0.78), y: Y(c, -0.06) }, { x: X(c, -0.5), y: Y(c, -0.34) }, { x: X(c, -0.3), y: Y(c, -0.24) }, { x: X(c, -0.56), y: Y(c, 0.1) }]), rock);
    if (subjFlag(s.berg)) {
      subjPut(c, 'berg', poly([{ x: X(c, 0.36), y: Y(c, 0.34) }, { x: X(c, 0.5), y: Y(c, 0.14) }, { x: X(c, 0.68), y: Y(c, 0.3) }, { x: X(c, 0.62), y: Y(c, 0.46) }, { x: X(c, 0.4), y: Y(c, 0.46) }]), '#f2f8fb');
      subjPut(c, 'berg waterline', poly([{ x: X(c, 0.4), y: Y(c, 0.44) }, { x: X(c, 0.66), y: Y(c, 0.44) }, { x: X(c, 0.62), y: Y(c, 0.54) }, { x: X(c, 0.44), y: Y(c, 0.54) }]), '#a8cadf', 0.8);
    }
    for (let index = 0; index < 3; index++) subjInk(c, `wind ridge ${index + 1}`, `M${n(X(c, -0.7 + index * 0.02))} ${n(Y(c, 0.32 + index * 0.08))}Q${n(X(c, 0))} ${n(Y(c, 0.24 + index * 0.08))} ${n(X(c, 0.7 - index * 0.02))} ${n(Y(c, 0.34 + index * 0.08))}`, 0.014, '#ffffff', 0.5);
  } else if (kind === 'cave' || kind === 'arch') {
    subjPut(c, 'cliff', rounded(X(c, -0.8), Y(c, -0.6), c.u * 1.6, c.u * 1.2, c.u * 0.06), rock);
    subjPut(c, 'mouth', curvePath([{ x: X(c, -0.4), y: Y(c, 0.56) }, { x: X(c, -0.36), y: Y(c, -0.06) }, { x: X(c, 0), y: Y(c, -0.34) }, { x: X(c, 0.36), y: Y(c, -0.06) }, { x: X(c, 0.4), y: Y(c, 0.56) }]), shade(c.tone, -0.68));
    subjPut(c, 'inner glow', curvePath([{ x: X(c, -0.24), y: Y(c, 0.56) }, { x: X(c, -0.2), y: Y(c, 0.1) }, { x: X(c, 0), y: Y(c, -0.12) }, { x: X(c, 0.2), y: Y(c, 0.1) }, { x: X(c, 0.24), y: Y(c, 0.56) }]), face, 0.55);
    for (let index = 0; index < 5; index++) subjPut(c, `stalactite ${index + 1}`, poly([{ x: X(c, -0.3 + index * 0.15), y: Y(c, -0.28) }, { x: X(c, -0.25 + index * 0.15), y: Y(c, -0.3) }, { x: X(c, -0.27 + index * 0.15), y: Y(c, -0.02 - (index % 3) * 0.08) }]), shade(c.tone, 0.3));
    if (kind === 'arch') {
      subjPut(c, 'leg left', rounded(X(c, -0.72), Y(c, 0.0), c.u * 0.28, c.u * 0.6, c.u * 0.02), rock);
      subjPut(c, 'leg right', rounded(X(c, 0.44), Y(c, 0.0), c.u * 0.28, c.u * 0.6, c.u * 0.02), rock);
      subjPut(c, 'span', rounded(X(c, -0.72), Y(c, -0.1), c.u * 1.44, c.u * 0.22, c.u * 0.02), face);
      subjPut(c, 'sea', rounded(X(c, -0.86), Y(c, 0.44), c.u * 1.72, c.u * 0.18, 0), water, 0.9);
    }
    if (subjFlag(s.bat)) {
      subjPut(c, 'bat', curvePath([{ x: X(c, 0.06), y: Y(c, 0.06) }, { x: X(c, -0.1), y: Y(c, -0.04) }, { x: X(c, -0.02), y: Y(c, 0.02) }, { x: X(c, 0.06), y: Y(c, -0.06) }, { x: X(c, 0.14), y: Y(c, 0.02) }, { x: X(c, 0.22), y: Y(c, -0.04) }]), shade(c.tone, -0.8));
    }
  } else if (kind === 'lake' || kind === 'atoll' || kind === 'lagoon' || kind === 'spring') {
    subjPut(c, 'land', ellipse(X(c, 0), Y(c, 0.1), c.u * 0.82, c.u * 0.52), rock);
    subjPut(c, 'water', ellipse(X(c, 0), Y(c, 0.1), c.u * (kind === 'atoll' ? 0.52 : 0.6), c.u * (kind === 'atoll' ? 0.3 : 0.36)), water);
    subjPut(c, 'shallow', ellipse(X(c, -0.06), Y(c, 0.04), c.u * 0.36, c.u * 0.18), shade(water, 0.3), 0.75);
    if (kind === 'atoll') {
      for (let index = 0; index < 7; index++) {
        const a = (index / 7) * TAU;
        subjPut(c, `palm ${index + 1}`, ellipse(X(c, Math.cos(a) * 0.68), Y(c, 0.1 + Math.sin(a) * 0.42), c.u * 0.07, c.u * 0.05), shade(c.accent, 0.1));
      }
      subjInk(c, 'reef ring', `M${n(X(c, 0))} ${n(Y(c, 0.1))}m${n(-c.u * 0.78)} 0a${n(c.u * 0.78)} ${n(c.u * 0.5)} 0 1 0 ${n(c.u * 1.56)} 0a${n(c.u * 0.78)} ${n(c.u * 0.5)} 0 1 0 ${n(-c.u * 1.56)} 0`, 0.02, shade(water, -0.3), 0.7);
    }
    if (subjFlag(s.reed)) for (let index = 0; index < 4; index++) subjInk(c, `reed ${index + 1}`, `M${n(X(c, -0.4 + index * 0.26))} ${n(Y(c, 0.44))}C${n(X(c, -0.38 + index * 0.26))} ${n(Y(c, 0.16))} ${n(X(c, -0.46 + index * 0.26))} ${n(Y(c, 0.02))} ${n(X(c, -0.4 + index * 0.26))} ${n(Y(c, -0.16))}`, 0.016, shade(c.accent, -0.15));
    if (kind === 'spring') {
      subjPut(c, 'rock rim', poly([{ x: X(c, -0.36), y: Y(c, -0.2) }, { x: X(c, 0.36), y: Y(c, -0.22) }, { x: X(c, 0.4), y: Y(c, -0.08) }, { x: X(c, -0.4), y: Y(c, -0.06) }]), face);
      for (let index = 0; index < 3; index++) subjInk(c, `steam ${index + 1}`, `M${n(X(c, -0.14 + index * 0.14))} ${n(Y(c, -0.22))}C${n(X(c, -0.22 + index * 0.14))} ${n(Y(c, -0.42))} ${n(X(c, -0.06 + index * 0.14))} ${n(Y(c, -0.5))} ${n(X(c, -0.16 + index * 0.14))} ${n(Y(c, -0.68))}`, 0.022, '#f7f4ea', 0.55);
    }
    for (let index = 0; index < 3; index++) subjInk(c, `reflection ${index + 1}`, `M${n(X(c, -0.3 + index * 0.08))} ${n(Y(c, 0.18 + index * 0.1))}L${n(X(c, 0.3 - index * 0.08))} ${n(Y(c, 0.18 + index * 0.1))}`, 0.014, '#ffffff', 0.45);
  } else {
    subjPut(c, 'sky', rounded(X(c, -0.86), Y(c, -0.6), c.u * 1.72, c.u * (horizon + 0.6), 0), shade(c.accent, 0.6), 0.55);
    subjPut(c, 'far hill', curvePath([{ x: X(c, -0.84), y: Y(c, horizon) }, { x: X(c, -0.3), y: Y(c, horizon - 0.28) }, { x: X(c, 0.2), y: Y(c, horizon - 0.1) }, { x: X(c, 0.84), y: Y(c, horizon - 0.24) }, { x: X(c, 0.84), y: Y(c, horizon + 0.1) }, { x: X(c, -0.84), y: Y(c, horizon + 0.1) }]), shade(c.tone, 0.4));
    subjPut(c, 'field', curvePath([{ x: X(c, -0.86), y: Y(c, horizon + 0.06) }, { x: X(c, 0.86), y: Y(c, horizon + 0.06) }, { x: X(c, 0.9), y: Y(c, 0.58) }, { x: X(c, -0.9), y: Y(c, 0.58) }]), rock);
    if (kind === 'crop' || kind === 'circle') {
      for (let index = 0; index < 5; index++)
        subjInk(c, `furrow ${index + 1}`, `M${n(X(c, -0.82))} ${n(Y(c, horizon + 0.14 + index * 0.1))}Q${n(X(c, 0))} ${n(Y(c, horizon + 0.06 + index * 0.1))} ${n(X(c, 0.82))} ${n(Y(c, horizon + 0.14 + index * 0.1))}`, 0.018, face, 0.75);
      if (kind === 'circle') {
        subjPut(c, 'crop ring', ring(X(c, 0.04), Y(c, 0.36), c.u * 0.3, c.u * 0.24), shade(c.tone, 0.44), 0.9);
        subjPut(c, 'crop spoke', poly([{ x: X(c, -0.26), y: Y(c, 0.34) }, { x: X(c, 0.34), y: Y(c, 0.32) }, { x: X(c, 0.34), y: Y(c, 0.38) }, { x: X(c, -0.26), y: Y(c, 0.4) }]), shade(c.tone, 0.44), 0.8);
      }
    } else {
      for (let row = 0; row < 3; row++)
        for (let col = 0; col < 5; col++)
          subjPut(c, `stalk ${row + 1}-${col + 1}`, curvePath([
            { x: X(c, -0.6 + col * 0.3 + row * 0.06), y: Y(c, 0.2 + row * 0.14) },
            { x: X(c, -0.62 + col * 0.3 + row * 0.06), y: Y(c, 0.04 + row * 0.14) },
            { x: X(c, -0.55 + col * 0.3 + row * 0.06), y: Y(c, 0.08 + row * 0.14) },
          ]), c.accent);
    }
    if (subjFlag(s.tree)) {
      subjPut(c, 'trunk', rounded(X(c, -0.62), Y(c, horizon - 0.06), c.u * 0.07, c.u * 0.34, c.u * 0.02), face);
      subjPut(c, 'canopy', circle(X(c, -0.58), Y(c, horizon - 0.2), c.u * 0.18), shade(c.accent, -0.05));
      subjPut(c, 'canopy light', circle(X(c, -0.64), Y(c, horizon - 0.26), c.u * 0.1), shade(c.accent, 0.3), 0.85);
    }
    if (subjFlag(s.fence))
      for (let index = 0; index < 8; index++) subjPut(c, `post ${index + 1}`, rounded(X(c, -0.76 + index * 0.22), Y(c, horizon + 0.02), c.u * 0.035, c.u * 0.16, c.u * 0.008), dark(c));
    if (subjFlag(s.barn)) {
      subjPut(c, 'barn body', rounded(X(c, 0.3), Y(c, horizon - 0.1), c.u * 0.44, c.u * 0.26, c.u * 0.01), c.accent);
      subjPut(c, 'barn roof', poly([{ x: X(c, 0.26), y: Y(c, horizon - 0.1) }, { x: X(c, 0.52), y: Y(c, horizon - 0.3) }, { x: X(c, 0.78), y: Y(c, horizon - 0.1) }]), face);
      subjPut(c, 'barn door', rounded(X(c, 0.46), Y(c, horizon + 0.02), c.u * 0.12, c.u * 0.14, c.u * 0.01), shade(c.tone, -0.4));
    }
    if (subjFlag(s.mist)) for (let index = 0; index < 3; index++) subjPut(c, `mist band ${index + 1}`, ellipse(X(c, -0.2 + index * 0.3), Y(c, horizon + 0.02), c.u * 0.42, c.u * 0.05), '#ffffff', 0.35);
  }
}

/** Blooms and wild plants: the flower shapes a stock buyer names. */
function propBloom(c: SubjCtx, s: SubjectSpec) {
  const head = subjTok(s.head, 'open');
  const stemTone = shade(c.accent, -0.3);
  const top = subjNum(s.top, -0.12);
  const hx = subjNum(s.headX, 0);
  const hy = subjNum(s.headY, top - 0.26);
  const petals = Math.max(3, Math.round(subjNum(s.petals, 8)));
  if (head !== 'cluster' && head !== 'grass' && head !== 'crust')
    subjInk(c, 'stem', `M${n(X(c, 0))} ${n(Y(c, 0.56))}C${n(X(c, 0.05))} ${n(Y(c, 0.24))} ${n(X(c, hx - 0.05))} ${n(Y(c, top))} ${n(X(c, hx))} ${n(Y(c, hy + 0.12))}`, 0.03, stemTone);
  if (head === 'grass' || head === 'cluster' || subjFlag(s.leaves)) {
    const blades = Math.max(3, Math.round(subjNum(s.leaves, 5)));
    for (let index = 0; index < blades; index++) {
      const dir = (index / (blades - 1 || 1)) * 2 - 1;
      subjInk(c, `blade ${index + 1}`, `M${n(X(c, dir * 0.04))} ${n(Y(c, 0.56))}C${n(X(c, dir * 0.16))} ${n(Y(c, 0.2))} ${n(X(c, dir * 0.34))} ${n(Y(c, -0.02))} ${n(X(c, dir * 0.44))} ${n(Y(c, -0.3 - Math.abs(dir) * 0.1))}`, 0.022, index % 2 ? c.tone : stemTone);
    }
  } else {
    [-1, 1].forEach((dir) => {
      subjPut(c, dir > 0 ? 'leaf right' : 'leaf left', leaf(X(c, dir * 0.02), Y(c, 0.22), c.u * 0.36, c.u * 0.12, dir > 0 ? -0.5 : Math.PI + 0.5), dir > 0 ? c.tone : shade(c.accent, 0.08));
      subjInk(c, dir > 0 ? 'vein right' : 'vein left', `M${n(X(c, dir * 0.02))} ${n(Y(c, 0.22))}L${n(X(c, dir * 0.32))} ${n(Y(c, 0.06))}`, 0.014, shade(c.accent, -0.4), 0.8);
    });
  }
  if (head === 'bell') {
    for (let index = 0; index < petals; index++) {
      const dir = index % 2 ? 1 : -1;
      const y = hy + 0.02 + index * 0.11;
      const x = hx + dir * 0.14;
      subjPut(c, `bell ${index + 1}`, curvePath([{ x: X(c, x), y: Y(c, y) }, { x: X(c, x - 0.09), y: Y(c, y + 0.02) }, { x: X(c, x - 0.07), y: Y(c, y + 0.18) }, { x: X(c, x + 0.07), y: Y(c, y + 0.18) }, { x: X(c, x + 0.09), y: Y(c, y + 0.02) }]), index % 2 ? c.tone : shade(c.tone, 0.16));
      for (let tooth = 0; tooth < 3; tooth++) subjPut(c, `lip ${index + 1}-${tooth + 1}`, poly([{ x: X(c, x - 0.06 + tooth * 0.05), y: Y(c, y + 0.18) }, { x: X(c, x - 0.04 + tooth * 0.05), y: Y(c, y + 0.24) }, { x: X(c, x - 0.02 + tooth * 0.05), y: Y(c, y + 0.18) }]), shade(c.tone, 0.4));
      subjInk(c, `stalk ${index + 1}`, `M${n(X(c, hx))} ${n(Y(c, hy - 0.06))}Q${n(X(c, x - dir * 0.06))} ${n(Y(c, hy))} ${n(X(c, x))} ${n(Y(c, y))}`, 0.016, stemTone);
    }
    return;
  }
  if (head === 'spike') {
    subjInk(c, 'spine', `M${n(X(c, hx))} ${n(Y(c, top + 0.1))}L${n(X(c, hx))} ${n(Y(c, hy - 0.34))}`, 0.026, stemTone);
    for (let index = 0; index < petals; index++) {
      const y = hy + 0.24 - index * (0.6 / petals);
      const spread = 0.16 - Math.abs(0.5 - index / petals) * 0.16;
      [-1, 1].forEach((dir) => {
        subjPut(c, `floret ${index + 1} ${dir > 0 ? 'right' : 'left'}`, ellipse(X(c, hx + dir * spread), Y(c, y), c.u * (0.1 - index * 0.003), c.u * 0.07, dir * 0.4), dir > 0 ? c.tone : shade(c.tone, 0.18));
        subjPut(c, `floret eye ${index + 1} ${dir > 0 ? 'right' : 'left'}`, circle(X(c, hx + dir * spread * 0.7), Y(c, y), c.u * 0.026), c.accent, 0.9);
      });
    }
    subjPut(c, 'spire bud', poly([{ x: X(c, hx - 0.05), y: Y(c, hy - 0.24) }, { x: X(c, hx), y: Y(c, hy - 0.4) }, { x: X(c, hx + 0.05), y: Y(c, hy - 0.24) }]), shade(c.tone, 0.3));
    return;
  }
  if (head === 'cluster') {
    const rows = Math.max(2, Math.round(subjNum(s.petals, 9)));
    for (let index = 0; index < rows; index++) {
      const a = (index / rows) * Math.PI * 2;
      const bx = hx + Math.cos(a) * 0.2;
      const by = hy + 0.16 + Math.sin(a) * 0.2;
      subjPut(c, `berry ${index + 1}`, circle(X(c, bx), Y(c, by), c.u * 0.075), index % 2 ? c.tone : shade(c.tone, 0.2));
      subjPut(c, `berry gloss ${index + 1}`, circle(X(c, bx - 0.024), Y(c, by - 0.026), c.u * 0.022), '#ffffff', 0.5);
      subjInk(c, `berry stalk ${index + 1}`, `M${n(X(c, hx))} ${n(Y(c, hy - 0.02))}L${n(X(c, bx))} ${n(Y(c, by - 0.05))}`, 0.012, stemTone, 0.85);
    }
    subjPut(c, 'cluster crown', circle(X(c, hx), Y(c, hy - 0.02), c.u * 0.045), shade(c.accent, -0.2));
    subjPut(c, 'cluster leaf', leaf(X(c, hx + 0.16), Y(c, hy - 0.1), c.u * 0.3, c.u * 0.11, -0.5), c.accent);
    for (let index = 0; index < 3; index++) subjInk(c, `thorn ${index + 1}`, `M${n(X(c, -0.02 + index * 0.02))} ${n(Y(c, 0.4 - index * 0.22))}L${n(X(c, 0.08 + index * 0.02))} ${n(Y(c, 0.36 - index * 0.22))}`, 0.018, stemTone);
    return;
  }
  if (head === 'grass' && subjFlag(s.straight)) {
    const tubes = Math.max(5, Math.round(subjNum(s.leaves, 7)));
    for (let index = 0; index < tubes; index++) {
      const x = -0.42 + (index / (tubes - 1)) * 0.5;
      subjInk(c, `tube ${index + 1}`, `M${n(X(c, x))} ${n(Y(c, 0.42))}L${n(X(c, x + 0.03))} ${n(Y(c, -0.44 + (index % 3) * 0.06))}`, 0.032, index % 2 ? c.tone : shade(c.tone, 0.24));
    }
    for (let index = 0; index < 5; index++) {
      const x = 0.2 + (index % 3) * 0.11;
      const y = 0.34 + Math.floor(index / 3) * 0.12;
      subjPut(c, `snip ${index + 1}`, ring(X(c, x), Y(c, y), c.u * 0.055, c.u * 0.028), index % 2 ? shade(c.accent, 0.24) : c.tone);
    }
    return;
  }
  if (head === 'grass') {
    for (let index = 0; index < 5; index++) {
      const dir = (index / 4) * 2 - 1;
      subjPut(c, `panicle ${index + 1}`, curvePath([
        { x: X(c, dir * 0.4), y: Y(c, -0.34 - Math.abs(dir) * 0.08) },
        { x: X(c, dir * 0.3 + 0.04), y: Y(c, -0.44) },
        { x: X(c, dir * 0.24), y: Y(c, -0.5) },
      ]), index % 2 ? c.tone : shade(c.tone, 0.2));
      for (let grain = 0; grain < 4; grain++)
        subjPut(c, `grain ${index + 1}-${grain + 1}`, ellipse(X(c, dir * (0.4 - grain * 0.04) + 0.02), Y(c, -0.36 - grain * 0.04), c.u * 0.05, c.u * 0.028, dir * 0.6), shade(c.accent, 0.15));
      subjInk(c, `awn ${index + 1}`, `M${n(X(c, dir * 0.24))} ${n(Y(c, -0.5))}L${n(X(c, dir * 0.34))} ${n(Y(c, -0.74))}`, 0.012, shade(c.tone, 0.35), 0.8);
    }
    return;
  }
  if (head === 'cattail') {
    subjPut(c, 'head', rounded(X(c, hx - 0.08), Y(c, hy - 0.3), c.u * 0.16, c.u * 0.5, c.u * 0.08), shade(c.tone, -0.25));
    for (let index = 0; index < 8; index++) subjInk(c, `whorl ${index + 1}`, `M${n(X(c, hx - 0.08))} ${n(Y(c, hy - 0.26 + index * 0.06))}L${n(X(c, hx + 0.08))} ${n(Y(c, hy - 0.24 + index * 0.06))}`, 0.012, shade(c.tone, 0.25), 0.7);
    subjInk(c, 'tip spike', `M${n(X(c, hx))} ${n(Y(c, hy - 0.32))}L${n(X(c, hx))} ${n(Y(c, hy - 0.62))}`, 0.02, stemTone);
    return;
  }
  if (head === 'crust') {
    subjPut(c, 'stone', ellipse(X(c, 0), Y(c, 0.24), c.u * 0.72, c.u * 0.36), shade(c.tone, 0.3));
    subjPut(c, 'stone shade', ellipse(X(c, 0.1), Y(c, 0.3), c.u * 0.5, c.u * 0.24), shade(c.tone, 0.06), 0.9);
    for (let index = 0; index < 9; index++) {
      const a = (index / 9) * TAU;
      const px = Math.cos(a) * 0.34;
      const py = 0.2 + Math.sin(a) * 0.16;
      subjPut(c, `patch ${index + 1}`, ellipse(X(c, px), Y(c, py), c.u * (0.1 + (index % 3) * 0.03), c.u * 0.06, a), index % 2 ? c.accent : shade(c.accent, 0.3), 0.9);
      subjInk(c, `patch rim ${index + 1}`, `M${n(X(c, px))} ${n(Y(c, py))}m${n(-c.u * 0.08)} 0a${n(c.u * 0.08)} ${n(c.u * 0.04)} 0 1 0 ${n(c.u * 0.16)} 0a${n(c.u * 0.08)} ${n(c.u * 0.04)} 0 1 0 ${n(-c.u * 0.16)} 0`, 0.012, shade(c.accent, -0.3), 0.7);
    }
    return;
  }
  if (head === 'cone') {
    subjPut(c, 'cone', ellipse(X(c, hx), Y(c, hy), c.u * 0.18, c.u * 0.22), shade(c.tone, -0.2));
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 5; col++) subjPut(c, `seed ${row + 1}-${col + 1}`, circle(X(c, hx - 0.12 + col * 0.06), Y(c, hy - 0.12 + row * 0.07), c.u * 0.018), shade(c.tone, 0.35), 0.9);
    for (let index = 0; index < petals; index++) {
      const a = (index / petals) * TAU - Math.PI / 2;
      subjPut(c, `bract ${index + 1}`, poly([
        { x: X(c, hx + Math.cos(a) * 0.18), y: Y(c, hy + Math.sin(a) * 0.2) },
        { x: X(c, hx + Math.cos(a + 0.16) * 0.22), y: Y(c, hy + Math.sin(a + 0.16) * 0.24) },
        { x: X(c, hx + Math.cos(a) * 0.46), y: Y(c, hy + Math.sin(a) * 0.5) },
        { x: X(c, hx + Math.cos(a - 0.16) * 0.22), y: Y(c, hy + Math.sin(a - 0.16) * 0.24) },
      ]), index % 2 ? c.tone : shade(c.accent, 0.12));
    }
    subjPut(c, 'cone tip', circle(X(c, hx), Y(c, hy - 0.1), c.u * 0.07), c.accent);
    return;
  }
  if (head === 'cushion') {
    subjPut(c, 'crown mass', circle(X(c, hx), Y(c, hy + 0.06), c.u * 0.42), shade(c.accent, -0.1));
    for (let index = 0; index < 26; index++) {
      const a = index * 2.399;
      const r = 0.06 + 0.36 * Math.sqrt(index / 26);
      subjPut(c, `nub ${index + 1}`, circle(X(c, hx + Math.cos(a) * r), Y(c, hy + 0.06 + Math.sin(a) * r * 0.94), c.u * 0.035), index % 3 ? c.tone : shade(c.accent, 0.2), 0.95);
    }
    subjPut(c, 'crown shade', ellipse(X(c, hx + 0.16), Y(c, hy + 0.28), c.u * 0.26, c.u * 0.14), shade(c.accent, -0.35), 0.4);
    if (subjFlag(s.trunk)) {
      subjPut(c, 'trunk', curvePath([{ x: X(c, hx - 0.06), y: Y(c, 0.52) }, { x: X(c, hx - 0.14), y: Y(c, 0.2) }, { x: X(c, hx + 0.02), y: Y(c, 0.02) }, { x: X(c, hx + 0.12), y: Y(c, hy + 0.2) }]), shade(c.tone, -0.2));
      subjInk(c, 'branch', `M${n(X(c, hx - 0.06))} ${n(Y(c, 0.28))}L${n(X(c, hx - 0.28))} ${n(Y(c, 0.14))}`, 0.03, shade(c.tone, -0.2));
    }
    if (subjFlag(s.pot)) {
      subjPut(c, 'pot', poly([{ x: X(c, -0.34), y: Y(c, 0.5) }, { x: X(c, 0.34), y: Y(c, 0.5) }, { x: X(c, 0.24), y: Y(c, 0.86) }, { x: X(c, -0.24), y: Y(c, 0.86) }]), shade(c.tone, -0.1));
      subjPut(c, 'pot rim', rounded(X(c, -0.38), Y(c, 0.44), c.u * 0.76, c.u * 0.09, c.u * 0.02), shade(c.tone, 0.2));
      subjPut(c, 'soil', ellipse(X(c, 0), Y(c, 0.5), c.u * 0.3, c.u * 0.05), shade(c.tone, -0.4));
    }
    return;
  }
  // Radial heads. Rings of petals, each ring a set of separately editable shapes.
  const rings = head === 'double' ? 3 : head === 'ruffle' ? 4 : head === 'disc' ? 2 : 1;
  for (let ring2 = 0; ring2 < rings; ring2++) {
    const radius = 0.4 - ring2 * (0.3 / rings);
    const count = head === 'disc' ? petals + ring2 * 6 : head === 'ruffle' ? 7 + ring2 : head === 'double' ? petals - ring2 : petals;
    for (let index = 0; index < count; index++) {
      const a = (index / count) * TAU + ring2 * 0.4;
      const px = hx + Math.cos(a) * radius * 0.62;
      const py = hy + Math.sin(a) * radius * 0.62;
      if (head === 'fringe') {
        subjPut(c, `petal ${ring2 + 1}-${index + 1}`, poly([
          { x: X(c, hx + Math.cos(a) * 0.06), y: Y(c, hy + Math.sin(a) * 0.06) },
          { x: X(c, px + Math.cos(a - 0.5) * 0.12), y: Y(c, py + Math.sin(a - 0.5) * 0.12) },
          { x: X(c, px + Math.cos(a - 0.2) * 0.18), y: Y(c, py + Math.sin(a - 0.2) * 0.18) },
          { x: X(c, px + Math.cos(a) * 0.1), y: Y(c, py + Math.sin(a) * 0.1) },
          { x: X(c, px + Math.cos(a + 0.2) * 0.18), y: Y(c, py + Math.sin(a + 0.2) * 0.18) },
          { x: X(c, px + Math.cos(a + 0.5) * 0.12), y: Y(c, py + Math.sin(a + 0.5) * 0.12) },
        ]), ring2 % 2 ? c.tone : shade(c.tone, 0.14));
      } else if (head === 'ruffle') {
        subjPut(c, `petal ${ring2 + 1}-${index + 1}`, curvePath([
          { x: X(c, hx + Math.cos(a) * 0.08), y: Y(c, hy + Math.sin(a) * 0.08) },
          { x: X(c, px + Math.cos(a - 0.7) * 0.16), y: Y(c, py + Math.sin(a - 0.7) * 0.16) },
          { x: X(c, px + Math.cos(a - 0.25) * 0.24), y: Y(c, py + Math.sin(a - 0.25) * 0.24) },
          { x: X(c, px + Math.cos(a + 0.25) * 0.24), y: Y(c, py + Math.sin(a + 0.25) * 0.24) },
          { x: X(c, px + Math.cos(a + 0.7) * 0.16), y: Y(c, py + Math.sin(a + 0.7) * 0.16) },
        ]), index % 2 ? c.tone : shade(c.tone, ring2 * 0.12));
      } else if (head === 'star') {
        subjPut(c, `petal ${ring2 + 1}-${index + 1}`, poly([
          { x: X(c, hx + Math.cos(a) * 0.05), y: Y(c, hy + Math.sin(a) * 0.05) },
          { x: X(c, px + Math.cos(a - 0.4) * 0.1), y: Y(c, py + Math.sin(a - 0.4) * 0.1) },
          { x: X(c, px + Math.cos(a) * 0.2), y: Y(c, py + Math.sin(a) * 0.2) },
          { x: X(c, px + Math.cos(a + 0.4) * 0.1), y: Y(c, py + Math.sin(a + 0.4) * 0.1) },
        ]), ring2 % 2 ? c.tone : shade(c.tone, 0.12));
        subjInk(c, `spur ${index + 1}`, `M${n(X(c, px + Math.cos(a) * 0.14))} ${n(Y(c, py + Math.sin(a) * 0.14))}L${n(X(c, hx + Math.cos(a) * 0.62))} ${n(Y(c, hy + Math.sin(a) * 0.62))}`, 0.02, shade(c.tone, -0.15));
      } else if (head === 'trumpet') {
        subjPut(c, `petal ${ring2 + 1}-${index + 1}`, ring2 ? curvePath([
          { x: X(c, hx), y: Y(c, hy) },
          { x: X(c, px + Math.cos(a - 0.5) * 0.1), y: Y(c, py + Math.sin(a - 0.5) * 0.1) },
          { x: X(c, px + Math.cos(a) * 0.16), y: Y(c, py + Math.sin(a) * 0.16) },
          { x: X(c, px + Math.cos(a + 0.5) * 0.1), y: Y(c, py + Math.sin(a + 0.5) * 0.1) },
        ]) : poly([
          { x: X(c, hx + Math.cos(a) * 0.1), y: Y(c, hy + Math.sin(a) * 0.1) },
          { x: X(c, px + Math.cos(a - 0.42) * 0.12), y: Y(c, py + Math.sin(a - 0.42) * 0.12) },
          { x: X(c, px + Math.cos(a) * 0.22), y: Y(c, py + Math.sin(a) * 0.22) },
          { x: X(c, px + Math.cos(a + 0.42) * 0.12), y: Y(c, py + Math.sin(a + 0.42) * 0.12) },
        ]), index % 2 ? c.tone : shade(c.tone, 0.16));
      } else {
        subjPut(c, `petal ${ring2 + 1}-${index + 1}`, ellipse(X(c, (hx + px) / 2), Y(c, (hy + py) / 2), c.u * radius * 0.62, c.u * (head === 'disc' ? 0.045 : radius * 0.3), a), index % 2 ? c.tone : shade(c.tone, ring2 * 0.1));
      }
    }
  }
  if (head === 'trumpet') {
    subjPut(c, 'trumpet tube', curvePath([{ x: X(c, hx - 0.11), y: Y(c, hy - 0.06) }, { x: X(c, hx + 0.11), y: Y(c, hy - 0.06) }, { x: X(c, hx + 0.09), y: Y(c, hy + 0.16) }, { x: X(c, hx - 0.09), y: Y(c, hy + 0.16) }]), c.accent);
    subjInk(c, 'trumpet rim', `M${n(X(c, hx - 0.11))} ${n(Y(c, hy - 0.06))}Q${n(X(c, hx))} ${n(Y(c, hy - 0.16))} ${n(X(c, hx + 0.11))} ${n(Y(c, hy - 0.06))}`, 0.02, shade(c.accent, -0.3));
  } else if (head === 'ruffle') {
    subjPut(c, 'eye', circle(X(c, hx), Y(c, hy), c.u * 0.08), shade(c.tone, -0.3));
    for (let index = 0; index < 5; index++) subjInk(c, `frill ${index + 1}`, `M${n(X(c, hx - 0.06 + index * 0.03))} ${n(Y(c, hy - 0.06))}Q${n(X(c, hx - 0.05 + index * 0.03))} ${n(Y(c, hy - 0.12))} ${n(X(c, hx - 0.03 + index * 0.03))} ${n(Y(c, hy - 0.06))}`, 0.014, shade(c.tone, 0.4));
  } else {
    subjPut(c, 'flower centre', circle(X(c, hx), Y(c, hy), c.u * (head === 'disc' ? 0.14 : 0.11)), c.accent);
    subjPut(c, 'centre ring', ring(X(c, hx), Y(c, hy), c.u * 0.14, c.u * 0.1), shade(c.accent, -0.25), 0.8);
    for (let index = 0; index < 6; index++)
      subjPut(c, `stamen ${index + 1}`, circle(X(c, hx + Math.cos(index * 1.05) * 0.055), Y(c, hy + Math.sin(index * 1.05) * 0.055), c.u * 0.018), shade(c.tone, -0.3));
  }
}

/** Built form: venues, farm buildings, interiors, civic kit and landmarks. */
function propStructure(c: SubjCtx, s: SubjectSpec) {
  const kind = subjTok(s.kind, 'column');
  const stone = shade(c.tone, 0.26);
  const face = shade(c.tone, -0.4);
  const metal = shade(c.accent, 0.1);
  if (kind === 'beacon') {
    subjPut(c, 'base', poly([{ x: X(c, -0.3), y: Y(c, 0.52) }, { x: X(c, 0.3), y: Y(c, 0.52) }, { x: X(c, 0.24), y: Y(c, 0.2) }, { x: X(c, -0.24), y: Y(c, 0.2) }]), stone);
    subjPut(c, 'shaft', poly([{ x: X(c, -0.2), y: Y(c, 0.2) }, { x: X(c, 0.2), y: Y(c, 0.2) }, { x: X(c, 0.12), y: Y(c, -0.44) }, { x: X(c, -0.12), y: Y(c, -0.44) }]), '#f4efe4');
    for (let index = 0; index < 3; index++)
      subjPut(c, `band ${index + 1}`, poly([
        { x: X(c, -0.2 + index * 0.022), y: Y(c, 0.12 - index * 0.22) },
        { x: X(c, 0.2 - index * 0.022), y: Y(c, 0.12 - index * 0.22) },
        { x: X(c, 0.18 - index * 0.022), y: Y(c, 0.02 - index * 0.22) },
        { x: X(c, -0.18 + index * 0.022), y: Y(c, 0.02 - index * 0.22) },
      ]), c.accent);
    subjPut(c, 'gallery', rounded(X(c, -0.2), Y(c, -0.5), c.u * 0.4, c.u * 0.06, c.u * 0.015), face);
    subjPut(c, 'lantern', rounded(X(c, -0.13), Y(c, -0.72), c.u * 0.26, c.u * 0.22, c.u * 0.02), '#f8e3a2');
    subjInk(c, 'lantern astragal', `M${n(X(c, -0.13))} ${n(Y(c, -0.6))}L${n(X(c, 0.13))} ${n(Y(c, -0.6))}M${n(X(c, 0))} ${n(Y(c, -0.72))}L${n(X(c, 0))} ${n(Y(c, -0.5))}`, 0.016, face);
    subjPut(c, 'cap', poly([{ x: X(c, -0.16), y: Y(c, -0.72) }, { x: X(c, 0), y: Y(c, -0.9) }, { x: X(c, 0.16), y: Y(c, -0.72) }]), face);
    for (let index = 0; index < 3; index++)
      subjPut(c, `beam ${index + 1}`, poly([{ x: X(c, 0.1), y: Y(c, -0.62) }, { x: X(c, 0.8 - index * 0.06), y: Y(c, -0.86 + index * 0.14) }, { x: X(c, 0.8 - index * 0.06), y: Y(c, -0.74 + index * 0.14) }]), '#f8e3a2', 0.35);
    subjPut(c, 'door', rounded(X(c, -0.08), Y(c, 0.26), c.u * 0.16, c.u * 0.26, c.u * 0.02), face);
  } else if (kind === 'mill' || kind === 'waterwheel') {
    subjPut(c, 'tower', poly([{ x: X(c, -0.26), y: Y(c, 0.5) }, { x: X(c, 0.26), y: Y(c, 0.5) }, { x: X(c, 0.17), y: Y(c, -0.4) }, { x: X(c, -0.17), y: Y(c, -0.4) }]), stone);
    subjPut(c, 'cap', poly([{ x: X(c, -0.22), y: Y(c, -0.4) }, { x: X(c, 0), y: Y(c, -0.68) }, { x: X(c, 0.22), y: Y(c, -0.4) }]), face);
    if (kind === 'mill') {
      for (let index = 0; index < 4; index++) {
        const a = (index / 4) * TAU + 0.4;
        subjPut(c, `stock ${index + 1}`, poly([
          { x: X(c, Math.cos(a - 0.06) * 0.06), y: Y(c, -0.5 + Math.sin(a - 0.06) * 0.06) },
          { x: X(c, Math.cos(a + 0.06) * 0.06), y: Y(c, -0.5 + Math.sin(a + 0.06) * 0.06) },
          { x: X(c, Math.cos(a + 0.03) * 0.66), y: Y(c, -0.5 + Math.sin(a + 0.03) * 0.66) },
          { x: X(c, Math.cos(a - 0.03) * 0.66), y: Y(c, -0.5 + Math.sin(a - 0.03) * 0.66) },
        ]), shade(c.tone, 0.44));
        subjInk(c, `sail ${index + 1}`, `M${n(X(c, Math.cos(a) * 0.14))} ${n(Y(c, -0.5 + Math.sin(a) * 0.14))}L${n(X(c, Math.cos(a) * 0.6))} ${n(Y(c, -0.5 + Math.sin(a) * 0.6))}`, 0.03, face, 0.8);
        for (let lath = 0; lath < 4; lath++)
          subjInk(c, `lath ${index + 1}-${lath + 1}`, `M${n(X(c, Math.cos(a - 0.05) * (0.22 + lath * 0.1)))} ${n(Y(c, -0.5 + Math.sin(a - 0.05) * (0.22 + lath * 0.1)))}L${n(X(c, Math.cos(a + 0.05) * (0.22 + lath * 0.1)))} ${n(Y(c, -0.5 + Math.sin(a + 0.05) * (0.22 + lath * 0.1)))}`, 0.012, face, 0.6);
      }
      subjPut(c, 'hub', circle(X(c, 0), Y(c, -0.5), c.u * 0.07), metal);
    } else {
      subjPut(c, 'wheel', ring(X(c, 0.3), Y(c, 0.06), c.u * 0.4, c.u * 0.3), shade(c.tone, 0.44));
      for (let index = 0; index < 8; index++) {
        const a = (index / 8) * TAU;
        subjInk(c, `float ${index + 1}`, `M${n(X(c, 0.3 + Math.cos(a) * 0.3))} ${n(Y(c, 0.06 + Math.sin(a) * 0.3))}L${n(X(c, 0.3 + Math.cos(a) * 0.42))} ${n(Y(c, 0.06 + Math.sin(a) * 0.42))}`, 0.026, face);
      }
      subjInk(c, 'axle', `M${n(X(c, 0.3))} ${n(Y(c, 0.06))}L${n(X(c, -0.1))} ${n(Y(c, 0.06))}`, 0.04, metal);
      subjPut(c, 'launder', rounded(X(c, -0.2), Y(c, -0.34), c.u * 0.5, c.u * 0.08, c.u * 0.01), face);
      subjInk(c, 'water', `M${n(X(c, 0.04))} ${n(Y(c, -0.28))}C${n(X(c, 0.16))} ${n(Y(c, -0.1))} ${n(X(c, 0.22))} ${n(Y(c, 0.0))} ${n(X(c, 0.3))} ${n(Y(c, 0.14))}`, 0.03, '#8fc4dd', 0.8);
    }
    subjPut(c, 'door', rounded(X(c, -0.07), Y(c, 0.24), c.u * 0.14, c.u * 0.26, c.u * 0.05), face);
    subjPut(c, 'window', circle(X(c, 0), Y(c, -0.16), c.u * 0.05), metal);
  } else if (kind === 'standpipe') {
    subjPut(c, 'legs', poly([{ x: X(c, -0.34), y: Y(c, 0.56) }, { x: X(c, -0.2), y: Y(c, -0.16) }, { x: X(c, -0.12), y: Y(c, -0.16) }, { x: X(c, -0.24), y: Y(c, 0.56) }]), face);
    subjPut(c, 'legs right', poly([{ x: X(c, 0.24), y: Y(c, 0.56) }, { x: X(c, 0.12), y: Y(c, -0.16) }, { x: X(c, 0.2), y: Y(c, -0.16) }, { x: X(c, 0.34), y: Y(c, 0.56) }]), face);
    for (let index = 0; index < 3; index++) subjInk(c, `brace ${index + 1}`, `M${n(X(c, -0.3 + index * 0.02))} ${n(Y(c, 0.5 - index * 0.22))}L${n(X(c, 0.3 - index * 0.02))} ${n(Y(c, 0.5 - index * 0.22))}`, 0.02, shade(c.tone, 0.4));
    subjPut(c, 'tank', rounded(X(c, -0.32), Y(c, -0.56), c.u * 0.64, c.u * 0.4, c.u * 0.04), stone);
    subjPut(c, 'tank bands', poly([{ x: X(c, -0.32), y: Y(c, -0.44) }, { x: X(c, 0.32), y: Y(c, -0.44) }, { x: X(c, 0.32), y: Y(c, -0.38) }, { x: X(c, -0.32), y: Y(c, -0.38) }]), face, 0.9);
    subjPut(c, 'roof', poly([{ x: X(c, -0.38), y: Y(c, -0.56) }, { x: X(c, 0), y: Y(c, -0.82) }, { x: X(c, 0.38), y: Y(c, -0.56) }]), face);
    subjPut(c, 'cistern pipe', rounded(X(c, 0.04), Y(c, -0.16), c.u * 0.06, c.u * 0.3, 0), metal);
  } else if (kind === 'span') {
    subjPut(c, 'water', rounded(X(c, -0.86), Y(c, 0.3), c.u * 1.72, c.u * 0.2, 0), subjFlag(s.water) ? '#8fc4dd' : shade(c.accent, 0.4), 0.85);
    subjPut(c, 'deck', rounded(X(c, -0.8), Y(c, -0.06), c.u * 1.6, c.u * 0.1, c.u * 0.01), stone);
    if (subjFlag(s.cable)) {
      subjPut(c, 'pylon left', poly([{ x: X(c, -0.5), y: Y(c, -0.06) }, { x: X(c, -0.42), y: Y(c, -0.06) }, { x: X(c, -0.44), y: Y(c, -0.76) }, { x: X(c, -0.48), y: Y(c, -0.76) }]), face);
      subjPut(c, 'pylon right', poly([{ x: X(c, 0.42), y: Y(c, -0.06) }, { x: X(c, 0.5), y: Y(c, -0.06) }, { x: X(c, 0.48), y: Y(c, -0.76) }, { x: X(c, 0.44), y: Y(c, -0.76) }]), face);
      subjInk(c, 'main cable', `M${n(X(c, -0.82))} ${n(Y(c, -0.4))}Q${n(X(c, -0.46))} ${n(Y(c, -0.78))} ${n(X(c, -0.46))} ${n(Y(c, -0.76))}Q${n(X(c, 0))} ${n(Y(c, -0.1))} ${n(X(c, 0.46))} ${n(Y(c, -0.76))}Q${n(X(c, 0.82))} ${n(Y(c, -0.4))} ${n(X(c, 0.82))} ${n(Y(c, -0.4))}`, 0.024, metal);
      for (let index = 0; index < 11; index++)
        subjInk(c, `hanger ${index + 1}`, `M${n(X(c, -0.6 + index * 0.12))} ${n(Y(c, -0.55 + Math.abs(0.5 - index / 10) * 0.7))}L${n(X(c, -0.6 + index * 0.12))} ${n(Y(c, -0.06))}`, 0.012, metal, 0.85);
      subjInk(c, 'stiffening', `M${n(X(c, -0.46))} ${n(Y(c, -0.6))}L${n(X(c, 0.46))} ${n(Y(c, -0.6))}`, 0.018, face);
    } else {
      for (let index = 0; index < 4; index++) {
        const x = -0.62 + index * 0.42;
        subjPut(c, `pier ${index + 1}`, poly([{ x: X(c, x), y: Y(c, -0.06) }, { x: X(c, x + 0.16), y: Y(c, -0.06) }, { x: X(c, x + 0.2), y: Y(c, 0.46) }, { x: X(c, x - 0.04), y: Y(c, 0.46) }]), stone);
        subjInk(c, `arch ${index + 1}`, `M${n(X(c, x + 0.02))} ${n(Y(c, -0.04))}Q${n(X(c, x + 0.18))} ${n(Y(c, -0.34))} ${n(X(c, x + 0.34))} ${n(Y(c, -0.04))}`, 0.03, shade(c.tone, 0.44));
      }
      subjPut(c, 'parapet', rounded(X(c, -0.8), Y(c, -0.18), c.u * 1.6, c.u * 0.12, c.u * 0.02), shade(c.tone, 0.4));
      for (let index = 0; index < 9; index++) subjPut(c, `baluster ${index + 1}`, rounded(X(c, -0.74 + index * 0.18), Y(c, -0.34), c.u * 0.07, c.u * 0.18, c.u * 0.01), shade(c.tone, 0.3));
      if (subjFlag(s.channel)) subjPut(c, 'channel', rounded(X(c, -0.8), Y(c, -0.36), c.u * 1.6, c.u * 0.08, 0), '#8fc4dd', 0.9);
    }
  } else if (kind === 'portal') {
    subjPut(c, 'hill', rounded(X(c, -0.86), Y(c, -0.5), c.u * 1.72, c.u * 0.9, c.u * 0.1), stone);
    subjPut(c, 'bore', curvePath([{ x: X(c, -0.34), y: Y(c, 0.4) }, { x: X(c, -0.34), y: Y(c, -0.06) }, { x: X(c, 0), y: Y(c, -0.36) }, { x: X(c, 0.34), y: Y(c, -0.06) }, { x: X(c, 0.34), y: Y(c, 0.4) }]), shade(c.tone, -0.72));
    subjPut(c, 'portal ring', curvePath([{ x: X(c, -0.42), y: Y(c, 0.4) }, { x: X(c, -0.42), y: Y(c, -0.08) }, { x: X(c, 0), y: Y(c, -0.44) }, { x: X(c, 0.42), y: Y(c, -0.08) }, { x: X(c, 0.42), y: Y(c, 0.4) }, { x: X(c, 0.34), y: Y(c, 0.4) }, { x: X(c, 0.34), y: Y(c, -0.06) }, { x: X(c, 0), y: Y(c, -0.34) }, { x: X(c, -0.34), y: Y(c, -0.06) }, { x: X(c, -0.34), y: Y(c, 0.4) }]), face);
    subjInk(c, 'track', `M${n(X(c, -0.12))} ${n(Y(c, 0.4))}L${n(X(c, -0.06))} ${n(Y(c, -0.06))}M${n(X(c, 0.12))} ${n(Y(c, 0.4))}L${n(X(c, 0.06))} ${n(Y(c, -0.06))}`, 0.02, metal);
    for (let index = 0; index < 5; index++) subjInk(c, `sleeper ${index + 1}`, `M${n(X(c, -0.14 + index * 0.005))} ${n(Y(c, 0.38 - index * 0.1))}L${n(X(c, 0.14 - index * 0.005))} ${n(Y(c, 0.38 - index * 0.1))}`, 0.018, face, 0.8);
    subjPut(c, 'wing left', poly([{ x: X(c, -0.86), y: Y(c, 0.4) }, { x: X(c, -0.42), y: Y(c, 0.4) }, { x: X(c, -0.42), y: Y(c, 0.1) }]), shade(c.tone, 0.42));
    subjPut(c, 'wing right', poly([{ x: X(c, 0.42), y: Y(c, 0.4) }, { x: X(c, 0.86), y: Y(c, 0.4) }, { x: X(c, 0.42), y: Y(c, 0.1) }]), shade(c.tone, 0.42));
  } else if (kind === 'mast') {
    subjPut(c, 'mast', poly([{ x: X(c, -0.06), y: Y(c, 0.56) }, { x: X(c, 0.06), y: Y(c, 0.56) }, { x: X(c, 0.03), y: Y(c, -0.7) }, { x: X(c, -0.03), y: Y(c, -0.7) }]), metal);
    for (let index = 0; index < 6; index++) subjInk(c, `cross brace ${index + 1}`, `M${n(X(c, -0.05 + index * 0.004))} ${n(Y(c, 0.5 - index * 0.18))}L${n(X(c, 0.05 - index * 0.004))} ${n(Y(c, 0.5 - index * 0.18))}`, 0.014, face, 0.85);
    for (let index = 0; index < 5; index++) subjInk(c, `diagonal ${index + 1}`, `M${n(X(c, -0.05))} ${n(Y(c, 0.5 - index * 0.18))}L${n(X(c, 0.05))} ${n(Y(c, 0.32 - index * 0.18))}`, 0.012, face, 0.6);
    subjPut(c, 'jib', poly([{ x: X(c, 0.02), y: Y(c, -0.66) }, { x: X(c, 0.6), y: Y(c, -0.5) }, { x: X(c, 0.6), y: Y(c, -0.44) }, { x: X(c, 0.02), y: Y(c, -0.58) }]), shade(c.tone, 0.36));
    subjInk(c, 'hoist', `M${n(X(c, 0.56))} ${n(Y(c, -0.46))}L${n(X(c, 0.56))} ${n(Y(c, -0.04))}`, 0.014, face);
    subjPut(c, 'hook', poly([{ x: X(c, 0.48), y: Y(c, -0.04) }, { x: X(c, 0.64), y: Y(c, -0.04) }, { x: X(c, 0.62), y: Y(c, 0.1) }, { x: X(c, 0.52), y: Y(c, 0.1) }]), face);
    subjPut(c, 'base', rounded(X(c, -0.24), Y(c, 0.5), c.u * 0.48, c.u * 0.1, c.u * 0.02), face);
    if (subjFlag(s.lamp)) {
      subjPut(c, 'head', rounded(X(c, -0.3), Y(c, -0.78), c.u * 0.6, c.u * 0.12, c.u * 0.03), stone);
      for (let index = 0; index < 6; index++) subjPut(c, `lamp ${index + 1}`, circle(X(c, -0.24 + index * 0.1), Y(c, -0.7), c.u * 0.032), '#f8e3a2');
      subjPut(c, 'beam', poly([{ x: X(c, -0.3), y: Y(c, -0.64) }, { x: X(c, 0.5), y: Y(c, 0.2) }, { x: X(c, -0.4), y: Y(c, 0.2) }]), '#f8e3a2', 0.25);
    }
    if (subjFlag(s.aspect)) {
      for (let index = 0; index < 3; index++) subjPut(c, `aspect ${index + 1}`, circle(X(c, 0), Y(c, -0.44 + index * 0.2), c.u * 0.06), index === 0 ? '#d3452f' : index === 1 ? '#f8e3a2' : '#4fa365');
      subjPut(c, 'backboard', rounded(X(c, -0.12), Y(c, -0.56), c.u * 0.24, c.u * 0.68, c.u * 0.02), face);
    }
  } else if (kind === 'column') {
    const taper = subjTok(s.shape, 'column') === 'obelisk';
    subjPut(c, 'plinth', rounded(X(c, -0.34), Y(c, 0.42), c.u * 0.68, c.u * 0.16, c.u * 0.01), stone);
    subjPut(c, 'base', rounded(X(c, -0.26), Y(c, 0.28), c.u * 0.52, c.u * 0.16, c.u * 0.01), shade(c.tone, 0.4));
    subjPut(c, 'shaft', taper
      ? poly([{ x: X(c, -0.18), y: Y(c, 0.28) }, { x: X(c, 0.18), y: Y(c, 0.28) }, { x: X(c, 0.1), y: Y(c, -0.6) }, { x: X(c, -0.1), y: Y(c, -0.6) }])
      : rounded(X(c, -0.17), Y(c, -0.56), c.u * 0.34, c.u * 0.84, c.u * 0.01), c.tone);
    subjPut(c, 'shaft shade', poly([{ x: X(c, 0.05), y: Y(c, 0.28) }, { x: X(c, 0.17), y: Y(c, 0.28) }, { x: X(c, 0.1), y: Y(c, -0.6) }, { x: X(c, 0.02), y: Y(c, -0.6) }]), shade(c.tone, -0.12), 0.5);
    for (let index = 0; index < 5; index++) subjInk(c, `flute ${index + 1}`, `M${n(X(c, -0.1 + index * 0.05))} ${n(Y(c, 0.26))}L${n(X(c, -0.06 + index * 0.03))} ${n(Y(c, -0.56))}`, 0.012, shade(c.tone, 0.42), 0.7);
    subjPut(c, 'capital', rounded(X(c, -0.24), Y(c, -0.66), c.u * 0.48, c.u * 0.1, c.u * 0.01), shade(c.tone, 0.4));
    subjPut(c, 'abacus', rounded(X(c, -0.28), Y(c, -0.76), c.u * 0.56, c.u * 0.1, c.u * 0.01), stone);
    if (taper) subjPut(c, 'pyramidion', poly([{ x: X(c, -0.1), y: Y(c, -0.6) }, { x: X(c, 0), y: Y(c, -0.86) }, { x: X(c, 0.1), y: Y(c, -0.6) }]), shade(c.tone, 0.44));
    if (subjFlag(s.figure)) {
      subjPut(c, 'figure mass', curvePath([{ x: X(c, -0.2), y: Y(c, -0.02) }, { x: X(c, -0.14), y: Y(c, -0.4) }, { x: X(c, 0), y: Y(c, -0.52) }, { x: X(c, 0.14), y: Y(c, -0.4) }, { x: X(c, 0.2), y: Y(c, -0.02) }]), stone);
      subjPut(c, 'figure head', circle(X(c, 0), Y(c, -0.6), c.u * 0.09), shade(c.tone, 0.4));
      subjPut(c, 'drape', poly([{ x: X(c, -0.16), y: Y(c, 0.0) }, { x: X(c, 0.06), y: Y(c, -0.42) }, { x: X(c, 0.16), y: Y(c, -0.4) }, { x: X(c, 0.1), y: Y(c, 0.0) }]), face, 0.7);
      subjInk(c, 'arm', `M${n(X(c, 0.02))} ${n(Y(c, -0.5))}L${n(X(c, 0.22))} ${n(Y(c, -0.68))}`, 0.05, stone);
    }
  } else if (kind === 'hearth') {
    subjPut(c, 'body', rounded(X(c, -0.36), Y(c, -0.4), c.u * 0.72, c.u * 0.8, c.u * 0.04), stone);
    subjPut(c, 'door', rounded(X(c, -0.2), Y(c, -0.06), c.u * 0.4, c.u * 0.34, c.u * 0.03), face);
    subjPut(c, 'glass', rounded(X(c, -0.14), Y(c, 0.0), c.u * 0.28, c.u * 0.2, c.u * 0.02), '#f0a63c', 0.9);
    subjPut(c, 'log', rounded(X(c, -0.12), Y(c, 0.14), c.u * 0.24, c.u * 0.06, c.u * 0.03), shade(c.tone, -0.5));
    subjPut(c, 'flame', curvePath([{ x: X(c, -0.08), y: Y(c, 0.14) }, { x: X(c, -0.12), y: Y(c, 0.02) }, { x: X(c, 0), y: Y(c, -0.06) }, { x: X(c, 0.1), y: Y(c, 0.04) }, { x: X(c, 0.06), y: Y(c, 0.14) }]), '#f2762f', 0.9);
    subjPut(c, 'legs', poly([{ x: X(c, -0.32), y: Y(c, 0.4) }, { x: X(c, -0.24), y: Y(c, 0.4) }, { x: X(c, -0.24), y: Y(c, 0.52) }, { x: X(c, -0.32), y: Y(c, 0.52) }]), face);
    subjPut(c, 'legs right', poly([{ x: X(c, 0.24), y: Y(c, 0.4) }, { x: X(c, 0.32), y: Y(c, 0.4) }, { x: X(c, 0.32), y: Y(c, 0.52) }, { x: X(c, 0.24), y: Y(c, 0.52) }]), face);
    subjPut(c, 'flue', rounded(X(c, -0.1), Y(c, -0.86), c.u * 0.2, c.u * 0.46, c.u * 0.02), metal);
    subjInk(c, 'pipe', `M${n(X(c, 0))} ${n(Y(c, -0.84))}C${n(X(c, 0.3))} ${n(Y(c, -0.9))} ${n(X(c, 0.4))} ${n(Y(c, -0.7))} ${n(X(c, 0.4))} ${n(Y(c, -0.4))}`, 0.05, metal);
    subjPut(c, 'gauge', circle(X(c, 0.22), Y(c, -0.24), c.u * 0.08), '#f4efe4');
    subjInk(c, 'needle', `M${n(X(c, 0.22))} ${n(Y(c, -0.24))}L${n(X(c, 0.28))} ${n(Y(c, -0.3))}`, 0.016, face);
    subjInk(c, 'smoke', `M${n(X(c, 0.42))} ${n(Y(c, -0.44))}C${n(X(c, 0.56))} ${n(Y(c, -0.62))} ${n(X(c, 0.34))} ${n(Y(c, -0.76))} ${n(X(c, 0.5))} ${n(Y(c, -0.92))}`, 0.034, shade(c.tone, 0.5), 0.5);
    for (let index = 0; index < 5; index++) subjInk(c, `fin ${index + 1}`, `M${n(X(c, -0.3 + index * 0.15))} ${n(Y(c, -0.4))}L${n(X(c, -0.3 + index * 0.15))} ${n(Y(c, -0.62))}`, 0.03, stone);
  } else if (kind === 'well') {
    subjPut(c, 'curb', poly([{ x: X(c, -0.4), y: Y(c, 0.2) }, { x: X(c, 0.4), y: Y(c, 0.2) }, { x: X(c, 0.34), y: Y(c, 0.5) }, { x: X(c, -0.34), y: Y(c, 0.5) }]), stone);
    for (let index = 0; index < 4; index++) subjInk(c, `curb joint ${index + 1}`, `M${n(X(c, -0.32 + index * 0.21))} ${n(Y(c, 0.2))}L${n(X(c, -0.3 + index * 0.21))} ${n(Y(c, 0.5))}`, 0.014, face, 0.7);
    subjPut(c, 'water', ellipse(X(c, 0), Y(c, 0.22), c.u * 0.34, c.u * 0.06), '#6f9fc0');
    [-0.34, 0.34].forEach((x, index) => subjPut(c, index ? 'upright right' : 'upright left', poly([{ x: X(c, x - 0.04), y: Y(c, 0.2) }, { x: X(c, x + 0.04), y: Y(c, 0.2) }, { x: X(c, x + 0.03), y: Y(c, -0.54) }, { x: X(c, x - 0.03), y: Y(c, -0.54) }]), face));
    subjPut(c, 'roof', poly([{ x: X(c, -0.48), y: Y(c, -0.54) }, { x: X(c, 0), y: Y(c, -0.82) }, { x: X(c, 0.48), y: Y(c, -0.54) }]), c.accent);
    subjPut(c, 'axle', rounded(X(c, -0.3), Y(c, -0.44), c.u * 0.6, c.u * 0.06, c.u * 0.03), metal);
    subjPut(c, 'handle', poly([{ x: X(c, 0.3), y: Y(c, -0.5) }, { x: X(c, 0.46), y: Y(c, -0.5) }, { x: X(c, 0.46), y: Y(c, -0.36) }, { x: X(c, 0.4), y: Y(c, -0.36) }, { x: X(c, 0.4), y: Y(c, -0.44) }, { x: X(c, 0.3), y: Y(c, -0.44) }]), face);
    subjInk(c, 'rope', `M${n(X(c, 0))} ${n(Y(c, -0.42))}L${n(X(c, 0))} ${n(Y(c, 0.0))}`, 0.016, shade(c.tone, 0.46));
    subjPut(c, 'bucket', poly([{ x: X(c, -0.12), y: Y(c, 0.0) }, { x: X(c, 0.12), y: Y(c, 0.0) }, { x: X(c, 0.09), y: Y(c, 0.2) }, { x: X(c, -0.09), y: Y(c, 0.2) }]), shade(c.tone, 0.34));
    subjInk(c, 'bail', `M${n(X(c, -0.12))} ${n(Y(c, 0.0))}Q${n(X(c, 0))} ${n(Y(c, -0.14))} ${n(X(c, 0.12))} ${n(Y(c, 0.0))}`, 0.016, metal);
    if (subjFlag(s.spout)) subjPut(c, 'spout', poly([{ x: X(c, 0.42), y: Y(c, 0.1) }, { x: X(c, 0.72), y: Y(c, 0.02) }, { x: X(c, 0.72), y: Y(c, 0.1) }, { x: X(c, 0.42), y: Y(c, 0.2) }]), metal);
  } else if (kind === 'canopy') {
    subjPut(c, 'canopy', poly([{ x: X(c, -0.62), y: Y(c, -0.36) }, { x: X(c, 0.62), y: Y(c, -0.36) }, { x: X(c, 0.54), y: Y(c, -0.18) }, { x: X(c, -0.54), y: Y(c, -0.18) }]), c.accent);
    for (let index = 0; index < 6; index++) subjPut(c, `canopy stripe ${index + 1}`, poly([{ x: X(c, -0.62 + index * 0.208), y: Y(c, -0.36) }, { x: X(c, -0.52 + index * 0.208), y: Y(c, -0.36) }, { x: X(c, -0.54 + index * 0.18), y: Y(c, -0.18) }, { x: X(c, -0.63 + index * 0.18), y: Y(c, -0.18) }]), '#f6f1e6', 0.85);
    [-0.5, 0.5].forEach((x, index) => subjPut(c, index ? 'post right' : 'post left', rounded(X(c, x - 0.04), Y(c, -0.2), c.u * 0.08, c.u * 0.7, c.u * 0.01), face));
    subjPut(c, 'counter', rounded(X(c, -0.52), Y(c, 0.14), c.u * 1.04, c.u * 0.08, c.u * 0.02), stone);
    subjPut(c, 'counter front', rounded(X(c, -0.5), Y(c, 0.22), c.u * 1, c.u * 0.26, c.u * 0.01), shade(c.tone, 0.1));
    for (let index = 0; index < 3; index++) subjPut(c, `crate ${index + 1}`, rounded(X(c, -0.4 + index * 0.3), Y(c, -0.02), c.u * 0.22, c.u * 0.16, c.u * 0.02), shade(c.tone, 0.4));
    subjPut(c, 'floor', rounded(X(c, -0.78), Y(c, 0.48), c.u * 1.56, c.u * 0.06, c.u * 0.01), shade(c.tone, -0.2));
    if (subjFlag(s.bench)) {
      subjPut(c, 'bench seat', rounded(X(c, -0.3), Y(c, 0.18), c.u * 0.6, c.u * 0.06, c.u * 0.02), stone);
      subjPut(c, 'bench back', rounded(X(c, -0.3), Y(c, 0.0), c.u * 0.6, c.u * 0.05, c.u * 0.02), stone);
      [-0.26, 0.26].forEach((x, index) => subjPut(c, index ? 'leg right' : 'leg left', poly([{ x: X(c, x - 0.03), y: Y(c, 0.24) }, { x: X(c, x + 0.03), y: Y(c, 0.24) }, { x: X(c, x + 0.05), y: Y(c, 0.46) }, { x: X(c, x - 0.05), y: Y(c, 0.46) }]), face));
    }
  } else {
    subjPut(c, 'facade', rounded(X(c, -0.62), Y(c, -0.42), c.u * 1.24, c.u * 0.86, c.u * 0.02), stone);
    subjPut(c, 'course', rounded(X(c, -0.62), Y(c, -0.46), c.u * 1.24, c.u * 0.1, c.u * 0.01), face);
    subjPut(c, 'opening', rounded(X(c, -0.24), Y(c, -0.24), c.u * 0.48, c.u * 0.52, c.u * 0.2), shade(c.tone, -0.6));
    for (let index = 0; index < 4; index++) subjPut(c, `block ${index + 1}`, rounded(X(c, -0.56 + index * 0.3), Y(c, 0.18), c.u * 0.24, c.u * 0.16, c.u * 0.01), shade(c.tone, 0.4), 0.9);
    subjInk(c, 'cornice', `M${n(X(c, -0.66))} ${n(Y(c, -0.34))}L${n(X(c, 0.66))} ${n(Y(c, -0.34))}`, 0.02, face);
  }
}

/** Flat graphics: signage, print stock, wordmarks, icons and concept emblems. */
function propBrand(c: SubjCtx, s: SubjectSpec) {
  const kind = subjTok(s.kind, 'glyph');
  const plate = shade(c.tone, 0.3);
  const ink = shade(c.tone, -0.55);
  const shapeOf = (x: number, y: number, w: number, h: number): string => {
    const form = subjTok(s.shape, 'round');
    if (form === 'circle') return circle(X(c, x), Y(c, y), c.u * (w / 2));
    if (form === 'triangle') return poly([{ x: X(c, x), y: Y(c, y - h / 2) }, { x: X(c, x + w / 2), y: Y(c, y + h / 2) }, { x: X(c, x - w / 2), y: Y(c, y + h / 2) }]);
    if (form === 'diamond') return poly([{ x: X(c, x), y: Y(c, y - h / 2) }, { x: X(c, x + w / 2), y: Y(c, y) }, { x: X(c, x), y: Y(c, y + h / 2) }, { x: X(c, x - w / 2), y: Y(c, y) }]);
    if (form === 'hex') return poly(Array.from({ length: 6 }, (_, index) => { const a = (index / 6) * TAU - Math.PI / 2; return { x: X(c, x + Math.cos(a) * w * 0.5), y: Y(c, y + Math.sin(a) * h * 0.5) }; }));
    if (form === 'shield') return curvePath([{ x: X(c, x - w / 2), y: Y(c, y - h / 2) }, { x: X(c, x + w / 2), y: Y(c, y - h / 2) }, { x: X(c, x + w / 2), y: Y(c, y + h * 0.1) }, { x: X(c, x), y: Y(c, y + h / 2) }, { x: X(c, x - w / 2), y: Y(c, y + h * 0.1) }]);
    if (form === 'square') return rounded(X(c, x - w / 2), Y(c, y - h / 2), c.u * w, c.u * h, c.u * 0.04);
    return rounded(X(c, x - w / 2), Y(c, y - h / 2), c.u * w, c.u * h, c.u * Math.min(w, h) * 0.22);
  };
  if (kind === 'concept') {
    const parts = String(s.parts ?? 'device+device').split('+');
    subjPut(c, 'halo', circle(X(c, 0), Y(c, -0.05), c.u * 0.62), c.accent, 0.16);
    subjInk(c, 'orbit', `M${n(X(c, 0))} ${n(Y(c, -0.05))}m${n(-c.u * 0.56)} 0a${n(c.u * 0.56)} ${n(c.u * 0.56)} 0 1 0 ${n(c.u * 1.12)} 0a${n(c.u * 0.56)} ${n(c.u * 0.56)} 0 1 0 ${n(-c.u * 1.12)} 0`, 0.018, ink, 0.5);
    parts.slice(0, 3).forEach((word, index) => {
      const angle = -Math.PI / 2 + (index - (parts.length - 1) / 2) * 2.1;
      propGlyph(c, Math.cos(angle) * (parts.length > 1 ? 0.34 : 0), Math.sin(angle) * 0.2 - 0.05, 0.44, word.trim());
    });
    for (let index = 0; index < parts.length; index++) subjPut(c, `link ${index + 1}`, circle(X(c, Math.cos(-Math.PI / 2 + (index - (parts.length - 1) / 2) * 2.1) * 0.34), Y(c, Math.sin(-Math.PI / 2 + (index - (parts.length - 1) / 2) * 2.1) * 0.2 - 0.05), c.u * 0.04), plate, 0.9);
    return;
  }
  if (kind === 'grid') {
    for (let row = 0; row < 2; row++)
      for (let col = 0; col < 3; col++) {
        const x = -0.5 + col * 0.5;
        const y = -0.28 + row * 0.56;
        subjPut(c, `tile ${row + 1}-${col + 1}`, rounded(X(c, x - 0.2), Y(c, y - 0.2), c.u * 0.4, c.u * 0.4, c.u * 0.07), (row + col) % 2 ? plate : shade(c.tone, 0.42));
        propGlyph(c, x, y, 0.3, String((s.glyphs ?? 'gear,coin,target,leaf,key,flame').toString().split(',')[row * 3 + col] ?? 'gear'));
      }
    return;
  }
  if (kind === 'frame' || kind === 'medallion') {
    subjPut(c, 'plate', shapeOf(0, -0.02, 1.24, 1.24), plate);
    subjPut(c, 'inner', shapeOf(0, -0.02, 1, 1), shade(c.tone, 0.06));
    subjInk(c, 'rule', shapeOf(0, -0.02, 0.9, 0.9), 0.026, c.accent);
    subjPut(c, 'quarter left', poly([{ x: X(c, -0.5), y: Y(c, -0.52) }, { x: X(c, 0), y: Y(c, -0.52) }, { x: X(c, 0), y: Y(c, -0.02) }, { x: X(c, -0.5), y: Y(c, -0.02) }]), c.accent, 0.5);
    subjPut(c, 'quarter right', poly([{ x: X(c, 0), y: Y(c, -0.02) }, { x: X(c, 0.5), y: Y(c, -0.02) }, { x: X(c, 0.5), y: Y(c, 0.48) }, { x: X(c, 0), y: Y(c, 0.48) }]), c.accent, 0.5);
    propGlyph(c, 0, -0.1, 0.5, String(s.glyphs ?? 'star'));
    if (subjFlag(s.ribbon)) {
      subjPut(c, 'ribbon', poly([{ x: X(c, -0.6), y: Y(c, 0.5) }, { x: X(c, 0.6), y: Y(c, 0.5) }, { x: X(c, 0.52), y: Y(c, 0.66) }, { x: X(c, -0.52), y: Y(c, 0.66) }]), c.accent);
      subjPut(c, 'ribbon tail left', poly([{ x: X(c, -0.6), y: Y(c, 0.5) }, { x: X(c, -0.78), y: Y(c, 0.44) }, { x: X(c, -0.72), y: Y(c, 0.66) }]), shade(c.accent, -0.2));
      subjPut(c, 'ribbon tail right', poly([{ x: X(c, 0.6), y: Y(c, 0.5) }, { x: X(c, 0.78), y: Y(c, 0.44) }, { x: X(c, 0.72), y: Y(c, 0.66) }]), shade(c.accent, -0.2));
      for (let index = 0; index < 5; index++) subjPut(c, `motto mark ${index + 1}`, rounded(X(c, -0.3 + index * 0.15), Y(c, 0.54), c.u * 0.1, c.u * 0.05, c.u * 0.01), shade(c.accent, 0.4), 0.9);
    }
    if (subjFlag(s.supporter)) {
      [-1, 1].forEach((dir) => {
        subjPut(c, dir > 0 ? 'supporter right' : 'supporter left', curvePath([
          { x: X(c, dir * 0.72), y: Y(c, 0.4) },
          { x: X(c, dir * 0.66), y: Y(c, 0.0) },
          { x: X(c, dir * 0.78), y: Y(c, -0.3) },
          { x: X(c, dir * 0.9), y: Y(c, 0.1) },
        ]), shade(c.tone, -0.1));
        subjPut(c, dir > 0 ? 'supporter head right' : 'supporter head left', circle(X(c, dir * 0.78), Y(c, -0.44), c.u * 0.09), shade(c.tone, 0.2));
      });
      subjPut(c, 'compartment', rounded(X(c, -0.86), Y(c, 0.44), c.u * 1.72, c.u * 0.08, c.u * 0.02), ink);
    }
    if (subjFlag(s.crest)) {
      subjPut(c, 'crest', poly([{ x: X(c, -0.24), y: Y(c, -0.62) }, { x: X(c, 0), y: Y(c, -0.9) }, { x: X(c, 0.24), y: Y(c, -0.62) }]), c.accent);
      subjPut(c, 'torse', rounded(X(c, -0.26), Y(c, -0.68), c.u * 0.52, c.u * 0.07, c.u * 0.03), plate);
    }
    return;
  }
  if (kind === 'word') {
    const wide = subjTok(s.shape, 'word') === 'stack';
    subjPut(c, 'baseline', rounded(X(c, wide ? -0.5 : -0.72), Y(c, wide ? 0.1 : 0.2), c.u * (wide ? 1 : 1.44), c.u * 0.06, c.u * 0.01), c.accent);
    for (let index = 0; index < 5; index++) {
      const x = wide ? -0.3 + (index % 3) * 0.3 : -0.58 + index * 0.29;
      const y = wide ? -0.36 + Math.floor(index / 3) * 0.34 : -0.12;
      subjPut(c, `letter ${index + 1}`, rounded(X(c, x), Y(c, y), c.u * 0.2, c.u * 0.28, c.u * 0.05), index === 0 ? c.accent : plate);
      subjPut(c, `letter counter ${index + 1}`, ellipse(X(c, x + 0.1), Y(c, y + 0.1), c.u * 0.05, c.u * 0.07), ink, 0.7);
    }
    subjInk(c, 'swash', `M${n(X(c, -0.7))} ${n(Y(c, 0.36))}C${n(X(c, -0.2))} ${n(Y(c, 0.54))} ${n(X(c, 0.3))} ${n(Y(c, 0.24))} ${n(X(c, 0.72))} ${n(Y(c, 0.4))}`, 0.032, c.accent);
    subjPut(c, 'dot', circle(X(c, wide ? 0.34 : 0.66), Y(c, wide ? 0.3 : -0.24), c.u * 0.05), ink);
    return;
  }
  if (kind === 'ticket' || kind === 'tag') {
    const stub = kind === 'ticket';
    subjPut(c, 'body', rounded(X(c, -0.72), Y(c, -0.34), c.u * 1.44, c.u * 0.68, c.u * 0.06), plate);
    if (stub) {
      subjPut(c, 'stub', rounded(X(c, 0.28), Y(c, -0.34), c.u * 0.44, c.u * 0.68, c.u * 0.06), shade(c.tone, 0.42));
      for (let index = 0; index < 8; index++) subjPut(c, `perf ${index + 1}`, circle(X(c, 0.28), Y(c, -0.3 + index * 0.086), c.u * 0.018), ink, 0.8);
      subjPut(c, 'stub number', rounded(X(c, 0.4), Y(c, -0.08), c.u * 0.2, c.u * 0.12, c.u * 0.02), ink);
    } else {
      subjPut(c, 'eye', circle(X(c, -0.52), Y(c, -0.18), c.u * 0.06), ink);
      subjInk(c, 'string', `M${n(X(c, -0.52))} ${n(Y(c, -0.24))}C${n(X(c, -0.7))} ${n(Y(c, -0.5))} ${n(X(c, -0.3))} ${n(Y(c, -0.6))} ${n(X(c, -0.44))} ${n(Y(c, -0.8))}`, 0.018, ink, 0.8);
    }
    for (let index = 0; index < 3; index++) subjPut(c, `word ${index + 1}`, rounded(X(c, -0.6 + index * 0.12), Y(c, -0.12), c.u * 0.1, c.u * 0.06, c.u * 0.01), ink, 0.85);
    subjPut(c, 'rule', rounded(X(c, -0.6), Y(c, 0.06), c.u * 0.72, c.u * 0.04, c.u * 0.01), c.accent);
    subjInk(c, 'price slash', `M${n(X(c, -0.2))} ${n(Y(c, 0.26))}L${n(X(c, 0.06))} ${n(Y(c, 0.12))}`, 0.022, c.accent);
    for (let index = 0; index < 6; index++) subjPut(c, `code bar ${index + 1}`, rounded(X(c, -0.62 + index * 0.09), Y(c, 0.18), c.u * (index % 2 ? 0.03 : 0.05), c.u * 0.14, 0), ink, 0.9);
    return;
  }
  if (kind === 'billboard' || kind === 'panel') {
    const tall = kind === 'billboard';
    subjPut(c, 'frame', rounded(X(c, -0.66), Y(c, tall ? -0.6 : -0.5), c.u * 1.32, c.u * (tall ? 0.86 : 1), c.u * 0.03), ink);
    subjPut(c, 'face', rounded(X(c, -0.6), Y(c, tall ? -0.54 : -0.44), c.u * 1.2, c.u * (tall ? 0.74 : 0.88), c.u * 0.02), plate);
    subjPut(c, 'art block', rounded(X(c, -0.52), Y(c, tall ? -0.48 : -0.38), c.u * 0.56, c.u * 0.4, c.u * 0.02), c.accent);
    subjPut(c, 'art circle', circle(X(c, -0.24), Y(c, tall ? -0.28 : -0.18), c.u * 0.12), plate, 0.8);
    for (let index = 0; index < 3; index++) subjPut(c, `slogan line ${index + 1}`, rounded(X(c, 0.1), Y(c, tall ? -0.44 + index * 0.14 : -0.34 + index * 0.14), c.u * (0.44 - index * 0.1), c.u * 0.07, c.u * 0.01), index ? shade(c.tone, 0.15) : ink);
    if (tall) {
      [-0.34, 0.34].forEach((x, index) => subjPut(c, index ? 'leg right' : 'leg left', poly([{ x: X(c, x - 0.05), y: Y(c, 0.26) }, { x: X(c, x + 0.05), y: Y(c, 0.26) }, { x: X(c, x + 0.08), y: Y(c, 0.66) }, { x: X(c, x - 0.08), y: Y(c, 0.66) }]), ink));
      subjInk(c, 'leg brace', `M${n(X(c, -0.34))} ${n(Y(c, 0.56))}L${n(X(c, 0.34))} ${n(Y(c, 0.56))}`, 0.022, shade(c.tone, 0.4));
    } else {
      subjPut(c, 'bracket', rounded(X(c, 0.66), Y(c, -0.34), c.u * 0.14, c.u * 0.06, c.u * 0.01), ink);
      subjInk(c, 'arm', `M${n(X(c, 0.72))} ${n(Y(c, -0.32))}L${n(X(c, 0.72))} ${n(Y(c, 0.5))}`, 0.03, ink);
      for (let index = 0; index < 4; index++) subjPut(c, `bolt ${index + 1}`, circle(X(c, 0.69), Y(c, -0.2 + index * 0.2), c.u * 0.018), plate);
    }
    return;
  }
  if (kind === 'pennant') {
    subjPut(c, 'flag', poly([{ x: X(c, -0.6), y: Y(c, -0.4) }, { x: X(c, 0.5), y: Y(c, -0.12) }, { x: X(c, -0.6), y: Y(c, 0.16) }]), c.accent);
    subjPut(c, 'flag band', poly([{ x: X(c, -0.6), y: Y(c, -0.26) }, { x: X(c, 0.16), y: Y(c, -0.12) }, { x: X(c, -0.6), y: Y(c, 0.02) }]), plate, 0.85);
    subjInk(c, 'pole', `M${n(X(c, -0.6))} ${n(Y(c, -0.62))}L${n(X(c, -0.6))} ${n(Y(c, 0.7))}`, 0.036, ink);
    subjPut(c, 'finial', circle(X(c, -0.6), Y(c, -0.68), c.u * 0.04), c.accent);
    for (let index = 0; index < 3; index++) subjPut(c, `number mark ${index + 1}`, rounded(X(c, -0.44 + index * 0.12), Y(c, -0.16), c.u * 0.08, c.u * 0.09, c.u * 0.01), ink);
    subjInk(c, 'grommet line', `M${n(X(c, -0.56))} ${n(Y(c, -0.4))}L${n(X(c, -0.56))} ${n(Y(c, 0.16))}`, 0.02, ink, 0.8);
    for (let index = 0; index < 4; index++) {
      const y = -0.5 + index * 0.34;
      subjPut(c, `garland ${index + 1}`, poly([{ x: X(c, -0.7 + index * 0.46), y: Y(c, y - 0.3) }, { x: X(c, -0.5 + index * 0.46), y: Y(c, y - 0.16) }, { x: X(c, -0.7 + index * 0.46), y: Y(c, y - 0.02) }]), index % 2 ? c.tone : plate, 0.9);
    }
    subjInk(c, 'string', `M${n(X(c, -0.86))} ${n(Y(c, -0.8))}Q${n(X(c, 0))} ${n(Y(c, -0.4))} ${n(X(c, 0.86))} ${n(Y(c, -0.8))}`, 0.016, ink);
    return;
  }
  // Sign, tag and glyph plate with a mark inside.
  subjPut(c, 'plate', shapeOf(0, subjFlag(s.post) ? -0.16 : 0, 1.16, 1.16), plate);
  subjPut(c, 'bevel', shapeOf(0, subjFlag(s.post) ? -0.16 : 0, 1.04, 1.04), shade(c.tone, 0.42), 0.9);
  const markY = subjFlag(s.post) ? -0.16 : 0;
  const mark = subjTok(s.mark, 'bar');
  if (mark === 'arrow') {
    subjPut(c, 'arrow shaft', rounded(X(c, -0.3), Y(c, markY - 0.06), c.u * 0.44, c.u * 0.12, c.u * 0.02), ink);
    subjPut(c, 'arrow head', poly([{ x: X(c, 0.12), y: Y(c, markY - 0.24) }, { x: X(c, 0.4), y: Y(c, markY) }, { x: X(c, 0.12), y: Y(c, markY + 0.24) }]), ink);
  } else if (mark === 'letter') {
    subjPut(c, 'letter stem', rounded(X(c, -0.18), Y(c, markY - 0.3), c.u * 0.14, c.u * 0.6, c.u * 0.02), ink);
    subjPut(c, 'letter bowl', ring(X(c, 0.06), Y(c, markY - 0.14), c.u * 0.22, c.u * 0.1), ink);
    subjPut(c, 'letter spur', poly([{ x: X(c, -0.18), y: Y(c, markY + 0.02) }, { x: X(c, 0.16), y: Y(c, markY + 0.16) }, { x: X(c, 0.1), y: Y(c, markY + 0.3) }, { x: X(c, -0.18), y: Y(c, markY + 0.18) }]), ink);
  } else if (mark === 'exclaim') {
    subjPut(c, 'blade', rounded(X(c, -0.06), Y(c, markY - 0.32), c.u * 0.12, c.u * 0.42, c.u * 0.03), ink);
    subjPut(c, 'dot', circle(X(c, 0), Y(c, markY + 0.24), c.u * 0.07), ink);
  } else if (mark === 'p') {
    subjPut(c, 'stem', rounded(X(c, -0.22), Y(c, markY - 0.32), c.u * 0.14, c.u * 0.64, c.u * 0.02), ink);
    subjPut(c, 'bowl', curvePath([{ x: X(c, -0.08), y: Y(c, markY - 0.32) }, { x: X(c, 0.26), y: Y(c, markY - 0.3) }, { x: X(c, 0.26), y: Y(c, markY - 0.02) }, { x: X(c, -0.08), y: Y(c, markY) }]), ink);
  } else if (mark === 'check') {
    subjPut(c, 'check', poly([{ x: X(c, -0.3), y: Y(c, markY) }, { x: X(c, -0.08), y: Y(c, markY + 0.24) }, { x: X(c, 0.34), y: Y(c, markY - 0.26) }, { x: X(c, 0.2), y: Y(c, markY - 0.3) }, { x: X(c, -0.06), y: Y(c, markY + 0.06) }, { x: X(c, -0.2), y: Y(c, markY - 0.06) }]), ink);
  } else if (mark === 'glyph') {
    propGlyph(c, 0, markY, 0.62, String(s.glyphs ?? 'device'));
  } else {
    for (let index = 0; index < 3; index++) subjPut(c, `bar ${index + 1}`, rounded(X(c, -0.34), Y(c, markY - 0.26 + index * 0.24), c.u * (0.68 - index * 0.12), c.u * 0.11, c.u * 0.02), index === 1 ? c.accent : ink);
  }
  subjInk(c, 'plate outline', shapeOf(0, markY, 1.16, 1.16), 0.03, ink, 0.9);
  if (subjFlag(s.post)) {
    subjPut(c, 'post', rounded(X(c, -0.05), Y(c, 0.42), c.u * 0.1, c.u * 0.5, c.u * 0.01), ink);
    subjPut(c, 'kerb', rounded(X(c, -0.3), Y(c, 0.82), c.u * 0.6, c.u * 0.08, c.u * 0.02), shade(c.tone, 0.2));
  }
  if (subjFlag(s.bracket)) {
    subjInk(c, 'bracket', `M${n(X(c, 0.58))} ${n(Y(c, markY - 0.3))}L${n(X(c, 0.86))} ${n(Y(c, markY - 0.3))}M${n(X(c, 0.86))} ${n(Y(c, markY - 0.3))}L${n(X(c, 0.86))} ${n(Y(c, markY + 0.1))}`, 0.032, ink);
    for (let index = 0; index < 2; index++) subjPut(c, `hanger ${index + 1}`, rounded(X(c, -0.2 + index * 0.44), Y(c, markY - 0.16), c.u * 0.03, c.u * 0.16, c.u * 0.01), ink);
    subjPut(c, 'wall', rounded(X(c, 0.86), Y(c, -0.7), c.u * 0.16, c.u * 1.4, 0), shade(c.tone, -0.2));
  }
}

function buildPropSubject(c: SubjCtx, s: SubjectSpec) {
  const form = subjTok(s.form, 'device');
  if (form === 'tool') propTool(c, s);
  else if (form === 'vessel') propVessel(c, s);
  else if (form === 'device') propDevice(c, s);
  else if (form === 'wheeled') propWheeled(c, s);
  else if (form === 'air') propAir(c, s);
  else if (form === 'water') propWater(c, s);
  else if (form === 'figure') propFigure(c, s);
  else if (form === 'building') propBuilding(c, s);
  else if (form === 'structure') propStructure(c, s);
  else if (form === 'enclosure') propEnclosure(c, s);
  else if (form === 'landform') propLandform(c, s);
  else if (form === 'bloom') propBloom(c, s);
  else propBrand(c, s);
}

/**
 * A small emblem inside a bigger composition: badge marks and the halves of a
 * "concept of" prompt. Simple ideas are drawn here with primitives so a glyph
 * stays readable at a tenth of the hero size; anything mechanical defers to the
 * prop builders through PROP_GLYPHS.
 */
function propGlyph(c: SubjCtx, x: number, y: number, scale: number, word: string): void {
  const px = (f: number) => X(c, x + f * scale);
  const py = (f: number) => Y(c, y + f * scale);
  const r = c.u * scale;
  const face = shade(c.tone, 0.34);
  const ink = shade(c.tone, -0.52);
  const put = (part: string, d: string, fill: string, opacity?: number) => subjPut(c, `${word} ${part}`, d, fill, opacity);
  const ring2 = (part: string, gx: number, gy: number, outer: number, inner: number, fill: string) =>
    put(part, `${circle(px(gx), py(gy), r * outer)} ${circle(px(gx), py(gy), r * inner)}`, fill);
  if (word === 'gear') {
    const teeth = 8;
    for (let index = 0; index < teeth; index++) {
      const a = (index / teeth) * TAU;
      put(`tooth ${index + 1}`, poly([
        { x: px(Math.cos(a - 0.16) * 0.3), y: py(Math.sin(a - 0.16) * 0.3) },
        { x: px(Math.cos(a - 0.1) * 0.48), y: py(Math.sin(a - 0.1) * 0.48) },
        { x: px(Math.cos(a + 0.1) * 0.48), y: py(Math.sin(a + 0.1) * 0.48) },
        { x: px(Math.cos(a + 0.16) * 0.3), y: py(Math.sin(a + 0.16) * 0.3) },
      ]), face);
    }
    put('body', circle(px(0), py(0), r * 0.34), face);
    ring2('bore', 0, 0, 0.16, 0.08, ink);
  } else if (word === 'bulb') {
    put('glass', circle(px(0), py(-0.1), r * 0.32), '#f8e3a2');
    put('neck', poly([{ x: px(-0.14), y: py(0.14) }, { x: px(0.14), y: py(0.14) }, { x: px(0.1), y: py(0.3) }, { x: px(-0.1), y: py(0.3) }]), '#f8e3a2');
    put('cap', rounded(px(-0.12), py(0.28), r * 0.24, r * 0.16, r * 0.03), ink);
    for (let index = 0; index < 3; index++) put(`thread ${index + 1}`, rounded(px(-0.12), py(0.31 + index * 0.05), r * 0.24, r * 0.02, 0), face);
    subjInk(c, `${word} filament`, `M${n(px(-0.08))} ${n(py(0.12))}L${n(px(-0.04))} ${n(py(-0.1))}L${n(px(0))} ${n(py(0.06))}L${n(px(0.04))} ${n(py(-0.1))}L${n(px(0.08))} ${n(py(0.12))}`, 0.026, ink);
    for (let index = 0; index < 4; index++) {
      const a = -Math.PI / 2 + (index - 1.5) * 0.6;
      put(`ray ${index + 1}`, `M${n(px(Math.cos(a) * 0.42))} ${n(py(Math.sin(a) * 0.42 - 0.1))}L${n(px(Math.cos(a) * 0.58))} ${n(py(Math.sin(a) * 0.58 - 0.1))}`, c.accent);
    }
  } else if (word === 'coin') {
    put('face', circle(px(0), py(0), r * 0.4), '#f4b942');
    ring2('ring', 0, 0, 0.32, 0.26, ink);
    put('mark', poly([{ x: px(-0.04), y: py(-0.2) }, { x: px(0.08), y: py(-0.2) }, { x: px(0.08), y: py(0.2) }, { x: px(-0.04), y: py(0.2) }]), ink);
    put('shine', ellipse(px(-0.14), py(-0.14), r * 0.1, r * 0.05, -0.7), '#ffffff', 0.5);
  } else if (word === 'lock') {
    put('body', rounded(px(-0.28), py(-0.04), r * 0.56, r * 0.46, r * 0.06), face);
    subjInk(c, `${word} shackle`, `M${n(px(-0.16))} ${n(py(-0.04))}L${n(px(-0.16))} ${n(py(-0.18))}A${n(r * 0.16)} ${n(r * 0.16)} 0 1 1 ${n(px(0.16))} ${n(py(-0.18))}L${n(px(0.16))} ${n(py(-0.04))}`, 0.06, ink);
    put('keyhole', circle(px(0), py(0.12), r * 0.07), ink);
    put('stem', rounded(px(-0.03), py(0.12), r * 0.06, r * 0.14, 0), ink);
  } else if (word === 'arrow') {
    put('shaft', rounded(px(-0.42), py(-0.06), r * 0.6, r * 0.12, r * 0.02), face);
    put('head', poly([{ x: px(0.12), y: py(-0.26) }, { x: px(0.5), y: py(0) }, { x: px(0.12), y: py(0.26) }]), c.accent);
    put('nock', poly([{ x: px(-0.42), y: py(-0.2) }, { x: px(-0.42), y: py(0.2) }, { x: px(-0.28), y: py(0) }]), face);
  } else if (word === 'star' || word === 'spark') {
    put('points', star(px(0), py(0), r * 0.46, r * (word === 'star' ? 0.2 : 0.14), word === 'star' ? 5 : 8), c.accent);
    put('core', circle(px(0), py(0), r * 0.12), '#f8e3a2');
  } else if (word === 'heart') {
    put('lobe left', circle(px(-0.16), py(-0.12), r * 0.22), c.accent);
    put('lobe right', circle(px(0.16), py(-0.12), r * 0.22), c.accent);
    put('tip', poly([{ x: px(-0.36), y: py(-0.04) }, { x: px(0.36), y: py(-0.04) }, { x: px(0), y: py(0.44) }]), c.accent);
  } else if (word === 'target') {
    put('outer', circle(px(0), py(0), r * 0.44), face);
    put('middle', circle(px(0), py(0), r * 0.3), c.accent);
    put('inner', circle(px(0), py(0), r * 0.16), face);
    put('bull', circle(px(0), py(0), r * 0.07), ink);
  } else if (word === 'book') {
    put('left', poly([{ x: px(-0.44), y: py(-0.28) }, { x: px(0), y: py(-0.2) }, { x: px(0), y: py(0.3) }, { x: px(-0.44), y: py(0.22) }]), face);
    put('right', poly([{ x: px(0.44), y: py(-0.28) }, { x: px(0), y: py(-0.2) }, { x: px(0), y: py(0.3) }, { x: px(0.44), y: py(0.22) }]), shade(c.tone, 0.5));
    put('spine', rounded(px(-0.02), py(-0.24), r * 0.04, r * 0.56, 0), ink);
    for (let index = 0; index < 3; index++) put(`line ${index + 1}`, rounded(px(0.08), py(-0.14 + index * 0.12), r * 0.28, r * 0.03, 0), ink, 0.7);
  } else if (word === 'map') {
    put('left', poly([{ x: px(-0.44), y: py(-0.3) }, { x: px(-0.14), y: py(-0.36) }, { x: px(-0.14), y: py(0.36) }, { x: px(-0.44), y: py(0.3) }]), face);
    put('centre', poly([{ x: px(-0.14), y: py(-0.36) }, { x: px(0.14), y: py(-0.3) }, { x: px(0.14), y: py(0.3) }, { x: px(-0.14), y: py(0.36) }]), shade(c.tone, 0.46));
    put('right', poly([{ x: px(0.14), y: py(-0.3) }, { x: px(0.44), y: py(-0.36) }, { x: px(0.44), y: py(0.36) }, { x: px(0.14), y: py(0.3) }]), face);
    subjInk(c, `${word} route`, `M${n(px(-0.3))} ${n(py(0.18))}C${n(px(-0.06))} ${n(py(-0.1))} ${n(px(0.1))} ${n(py(0.2))} ${n(px(0.3))} ${n(py(-0.12))}`, 0.022, c.accent);
    put('pin', poly([{ x: px(0.3), y: py(-0.3) }, { x: px(0.38), y: py(-0.14) }, { x: px(0.3), y: py(0) }, { x: px(0.22), y: py(-0.14) }]), '#d3452f');
  } else if (word === 'ball') {
    put('panel', circle(px(0), py(0), r * 0.42), '#f6f1e6');
    put('patch', poly(Array.from({ length: 5 }, (_, index) => { const a = (index / 5) * TAU - Math.PI / 2; return { x: px(Math.cos(a) * 0.16), y: py(Math.sin(a) * 0.16) }; })), ink);
    for (let index = 0; index < 5; index++) {
      const a = (index / 5) * TAU - Math.PI / 2 + 0.63;
      put(`seam ${index + 1}`, poly([{ x: px(Math.cos(a) * 0.18), y: py(Math.sin(a) * 0.18) }, { x: px(Math.cos(a) * 0.42), y: py(Math.sin(a) * 0.42) }, { x: px(Math.cos(a + 0.12) * 0.42), y: py(Math.sin(a + 0.12) * 0.42) }]), ink, 0.8);
    }
  } else if (word === 'leaf' || word === 'hop') {
    const count = word === 'hop' ? 5 : 1;
    for (let index = 0; index < count; index++)
      put(`blade ${index + 1}`, leaf(px(0), py(0.1 - index * 0.02), r * 0.5, r * 0.2, -Math.PI / 2 + (index - (count - 1) / 2) * 0.7), word === 'hop' ? (index % 2 ? c.tone : c.accent) : c.accent);
    subjInk(c, `${word} vein`, `M${n(px(0))} ${n(py(0.2))}L${n(px(0))} ${n(py(-0.3))}`, 0.02, ink);
  } else if (word === 'flame') {
    put('body', curvePath([{ x: px(0), y: py(0.4) }, { x: px(-0.28), y: py(0.06) }, { x: px(-0.1), y: py(-0.34) }, { x: px(0.06), y: py(-0.1) }, { x: px(0.26), y: py(0.1) }]), '#f2762f');
    put('core', curvePath([{ x: px(0), y: py(0.3) }, { x: px(-0.13), y: py(0.05) }, { x: px(0), y: py(-0.2) }, { x: px(0.13), y: py(0.05) }]), '#f8e3a2');
  } else if (word === 'wave') {
    for (let index = 0; index < 3; index++)
      subjInk(c, `${word} line ${index + 1}`, `M${n(px(-0.46))} ${n(py(-0.2 + index * 0.22))}Q${n(px(-0.2))} ${n(py(-0.36 + index * 0.22))} ${n(px(0.06))} ${n(py(-0.2 + index * 0.22))}T${n(px(0.46))} ${n(py(-0.2 + index * 0.22))}`, 0.05, index === 1 ? c.accent : face);
  } else if (word === 'wing') {
    put('cover', curvePath([{ x: px(-0.4), y: py(0.24) }, { x: px(-0.2), y: py(-0.26) }, { x: px(0.3), y: py(-0.34) }, { x: px(0.42), y: py(0.06) }, { x: px(0), y: py(0.32) }]), face);
    for (let index = 0; index < 4; index++) put(`flight ${index + 1}`, poly([{ x: px(-0.3 + index * 0.18), y: py(0.16) }, { x: px(-0.24 + index * 0.18), y: py(-0.2) }, { x: px(-0.14 + index * 0.18), y: py(-0.16) }, { x: px(-0.2 + index * 0.18), y: py(0.2) }]), index % 2 ? c.accent : shade(c.tone, -0.2));
  } else if (word === 'hand') {
    put('palm', rounded(px(-0.24), py(-0.1), r * 0.44, r * 0.44, r * 0.14), face);
    for (let index = 0; index < 4; index++) put(`finger ${index + 1}`, rounded(px(-0.22 + index * 0.12), py(-0.44), r * 0.1, r * 0.38, r * 0.05), face);
    put('thumb', ellipse(px(-0.3), py(0.06), r * 0.12, r * 0.2, -0.6), shade(c.tone, 0.2));
    put('cuff', rounded(px(-0.26), py(0.3), r * 0.5, r * 0.16, r * 0.03), c.accent);
  } else if (word === 'key') {
    ring2('bow', 0, -0.24, 0.18, 0.1, face);
    put('shaft', rounded(px(-0.14), py(-0.06), r * 0.54, r * 0.1, r * 0.02), face);
    put('nose', poly([{ x: px(0.32), y: py(-0.06) }, { x: px(0.44), y: py(-0.06) }, { x: px(0.44), y: py(0.16) }, { x: px(0.36), y: py(0.16) }, { x: px(0.36), y: py(0.04) }, { x: px(0.32), y: py(0.04) }]), face);
    put('ward', poly([{ x: px(0.16), y: py(0.04) }, { x: px(0.24), y: py(0.04) }, { x: px(0.24), y: py(0.18) }, { x: px(0.16), y: py(0.18) }]), face);
  } else if (word === 'handshake') {
    put('sleeve left', rounded(px(-0.5), py(-0.12), r * 0.3, r * 0.22, r * 0.04), c.accent);
    put('sleeve right', rounded(px(0.2), py(-0.12), r * 0.3, r * 0.22, r * 0.04), shade(c.accent, -0.15));
    put('grip', rounded(px(-0.22), py(-0.16), r * 0.44, r * 0.3, r * 0.1), face);
    for (let index = 0; index < 3; index++) put(`knuckle ${index + 1}`, rounded(px(-0.12 + index * 0.12), py(-0.02), r * 0.1, r * 0.16, r * 0.04), shade(c.tone, 0.1));
  } else if (word === 'sun') {
    put('disc', circle(px(0), py(0), r * 0.28), '#f8d466');
    for (let index = 0; index < 8; index++) {
      const a = (index / 8) * TAU;
      put(`ray ${index + 1}`, poly([
        { x: px(Math.cos(a - 0.1) * 0.34), y: py(Math.sin(a - 0.1) * 0.34) },
        { x: px(Math.cos(a) * 0.52), y: py(Math.sin(a) * 0.52) },
        { x: px(Math.cos(a + 0.1) * 0.34), y: py(Math.sin(a + 0.1) * 0.34) },
      ]), '#f4b942');
    }
  } else if (word === 'kite') {
    put('sail', poly([{ x: px(0), y: py(-0.44) }, { x: px(0.3), y: py(-0.04) }, { x: px(0), y: py(0.36) }, { x: px(-0.3), y: py(-0.04) }]), c.accent);
    subjInk(c, `${word} spine`, `M${n(px(0))} ${n(py(-0.44))}L${n(px(0))} ${n(py(0.36))}M${n(px(-0.3))} ${n(py(-0.04))}L${n(px(0.3))} ${n(py(-0.04))}`, 0.02, ink);
    for (let index = 0; index < 4; index++)
      put(`tail ${index + 1}`, poly([{ x: px(0.05 + index * 0.07), y: py(0.44 + (index % 2) * 0.08) }, { x: px(0.15 + index * 0.07), y: py(0.48 + (index % 2) * 0.08) }, { x: px(0.1 + index * 0.07), y: py(0.62 + (index % 2) * 0.08) }]), index % 2 ? face : c.accent);
    subjInk(c, `${word} string`, `M${n(px(0))} ${n(py(0.36))}L${n(px(0.34))} ${n(py(0.72))}`, 0.016, ink);
  } else if (word === 'whistle') {
    put('barrel', rounded(px(-0.34), py(-0.14), r * 0.58, r * 0.28, r * 0.13), face);
    put('mouth', poly([{ x: px(0.14), y: py(-0.14) }, { x: px(0.46), y: py(-0.22) }, { x: px(0.46), y: py(0.04) }, { x: px(0.14), y: py(0.12) }]), shade(c.tone, -0.24));
    put('comb', rounded(px(0.16), py(-0.28), r * 0.22, r * 0.1, r * 0.02), ink);
    ring2('loop', -0.42, -0.02, 0.12, 0.06, ink);
  } else {
    const spec = PROP_GLYPHS[word];
    if (spec) {
      const child: SubjCtx = { out: c.out, label: `${c.label} ${word}`, cx: px(0), cy: py(0), u: r * 0.86, rng: c.rng, tone: spec.tone, accent: spec.accent };
      buildPropSubject(child, spec);
    } else {
      put('plate', rounded(px(-0.34), py(-0.34), r * 0.68, r * 0.68, r * 0.1), face);
      put('mark', circle(px(0), py(0), r * 0.16), ink);
    }
  }
}

const PROP_GLYPHS: Record<string, SubjectSpec> = {
  device: { family: 'prop', tone: '#8a94a0', accent: '#4fa365', form: 'device', shape: 'chart' },
  tool: { family: 'prop', tone: '#8a94a0', accent: '#5a6470', form: 'tool', head: 'wrench' },
  wrench: { family: 'prop', tone: '#8a94a0', accent: '#5a6470', form: 'tool', head: 'wrench' },
  hammer: { family: 'prop', tone: '#a8784f', accent: '#8a94a0', form: 'tool', head: 'flat' },
  chisel: { family: 'prop', tone: '#a8784f', accent: '#8a94a0', form: 'tool', head: 'blade' },
  brush: { family: 'prop', tone: '#a8784f', accent: '#5a6470', form: 'tool', head: 'brush' },
  pen: { family: 'prop', tone: '#5a6470', accent: '#f4b942', form: 'tool', head: 'point' },
  shield: { family: 'prop', tone: '#5a7fa8', accent: '#d9dee4', form: 'device', shape: 'shield' },
  lock: { family: 'prop', tone: '#8a94a0', accent: '#f4b942', form: 'device', shape: 'shield' },
  eye: { family: 'prop', tone: '#d9dee4', accent: '#5a7fa8', form: 'device', shape: 'scan' },
  node: { family: 'prop', tone: '#5a7fa8', accent: '#d9dee4', form: 'device', shape: 'network' },
  network: { family: 'prop', tone: '#5a7fa8', accent: '#d9dee4', form: 'device', shape: 'network' },
  link: { family: 'prop', tone: '#8a94a0', accent: '#5a6470', form: 'device', shape: 'box' },
  graph: { family: 'prop', tone: '#4fa365', accent: '#d9dee4', form: 'device', shape: 'chart' },
  chart: { family: 'prop', tone: '#d9dee4', accent: '#5a7fa8', form: 'device', shape: 'chart' },
  dna: { family: 'prop', tone: '#d9dee4', accent: '#5a7fa8', form: 'device', shape: 'dna' },
  battery: { family: 'prop', tone: '#4fa365', accent: '#d9dee4', form: 'device', shape: 'battery' },
  magnet: { family: 'prop', tone: '#d3452f', accent: '#8a94a0', form: 'device', shape: 'magnet' },
  clock: { family: 'prop', tone: '#d9dee4', accent: '#5a6470', form: 'device', shape: 'dial' },
  chip: { family: 'prop', tone: '#4fa365', accent: '#f4b942', form: 'device', shape: 'circuit' },
  server: { family: 'prop', tone: '#5a6470', accent: '#4fa365', form: 'device', shape: 'rack' },
  desk: { family: 'prop', tone: '#a8784f', accent: '#5a6470', form: 'device', shape: 'slab' },
  laptop: { family: 'prop', tone: '#8a94a0', accent: '#5a7fa8', form: 'device', shape: 'laptop' },
  tablet: { family: 'prop', tone: '#5a6470', accent: '#d9dee4', form: 'device', shape: 'tablet' },
  scale: { family: 'prop', tone: '#8a94a0', accent: '#f4b942', form: 'device', shape: 'balance' },
  crate: { family: 'prop', tone: '#a8784f', accent: '#5a6470', form: 'vessel', body: 'crate' },
  pot: { family: 'prop', tone: '#a8563c', accent: '#f0a63c', form: 'vessel', body: 'pot' },
  barrel: { family: 'prop', tone: '#a8784f', accent: '#5a6470', form: 'vessel', body: 'barrel' },
  flask: { family: 'prop', tone: '#d9dee4', accent: '#4fa365', form: 'vessel', body: 'flask' },
  still: { family: 'prop', tone: '#b8763c', accent: '#5a6470', form: 'vessel', body: 'still' },
  shaker: { family: 'prop', tone: '#c8ccd2', accent: '#8a94a0', form: 'vessel', body: 'cup' },
  cup: { family: 'prop', tone: '#f6f1e6', accent: '#a8784f', form: 'vessel', body: 'cup' },
  glass: { family: 'prop', tone: '#d9dee4', accent: '#5a7fa8', form: 'vessel', body: 'glass' },
  sack: { family: 'prop', tone: '#c8b184', accent: '#8a6a4a', form: 'vessel', body: 'sack' },
  basket: { family: 'prop', tone: '#c8a05a', accent: '#8a6a3a', form: 'vessel', body: 'crate' },
  car: { family: 'prop', tone: '#5a7fa8', accent: '#d9dee4', form: 'wheeled', body: 'car' },
  lorry: { family: 'prop', tone: '#5a6470', accent: '#f4b942', form: 'wheeled', body: 'lorry' },
  bus: { family: 'prop', tone: '#d3452f', accent: '#f6f1e6', form: 'wheeled', body: 'bus' },
  cycle: { family: 'prop', tone: '#5a7fa8', accent: '#5a6470', form: 'wheeled', body: 'cycle' },
  tractor: { family: 'prop', tone: '#4fa365', accent: '#5a6470', form: 'wheeled', body: 'tractor' },
  plane: { family: 'prop', tone: '#d9dee4', accent: '#5a7fa8', form: 'air', body: 'mono' },
  helicopter: { family: 'prop', tone: '#5a6470', accent: '#d9dee4', form: 'air', body: 'heli' },
  boat: { family: 'prop', tone: '#d9dee4', accent: '#5a7fa8', form: 'water', body: 'sail' },
  ship: { family: 'prop', tone: '#5a7fa8', accent: '#d9dee4', form: 'water', body: 'motor' },
  figure: { family: 'prop', tone: '#e0b48a', accent: '#5a7fa8', form: 'figure', pose: 'stand' },
  building: { family: 'prop', tone: '#d9cbb2', accent: '#a8563c', form: 'building', roof: 'house' },
  tower: { family: 'prop', tone: '#c8ccd2', accent: '#5a7fa8', form: 'structure', kind: 'beacon' },
  fence: { family: 'prop', tone: '#a8784f', accent: '#6a4a2c', form: 'enclosure', kind: 'fence' },
};

function buildSubject(spec: SubjectSpec, key: string, cx: number, cy: number, size: number, rng: Rng): VectorShape[] {
  const out: VectorShape[] = [];
  const c: SubjCtx = {
    out,
    label: subjectTitle(key),
    cx,
    cy,
    u: size * 0.86,
    rng,
    tone: spec.tone,
    accent: spec.accent,
  };
  switch (spec.family) {
    case 'mammal':
      buildMammalSubject(c, spec);
      break;
    case 'bird':
      buildBirdSubject(c, spec);
      break;
    case 'sea':
      buildSeaSubject(c, spec);
      break;
    case 'crustacean':
      buildCrustaceanSubject(c, spec);
      break;
    case 'mollusc':
      buildMolluscSubject(c, spec);
      break;
    case 'reptile':
      buildReptileSubject(c, spec);
      break;
    case 'amphibian':
      buildAmphibianSubject(c, spec);
      break;
    case 'insect':
      buildInsectSubject(c, spec);
      break;
    case 'produce':
      buildProduceSubject(c, spec);
      break;
    case 'root':
      buildRootSubject(c, spec);
      break;
    case 'good':
      buildGoodSubject(c, spec);
      break;
    case 'drink':
      buildDrinkSubject(c, spec);
      break;
    case 'plant':
      buildPlantSubject(c, spec);
      break;
    case 'prop':
      buildPropSubject(c, spec);
      break;
  }
  return out;
}

function addShape(shapes: VectorShape[], d: string, fill: string, name: string, opacity?: number) {
  shapes.push({ d, fill, name, ...(opacity === undefined ? {} : { opacity }) });
}

function hueOf(hex: string): number {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((value) => value + value).join('') : clean;
  const [r, g, b] = [0, 2, 4].map((index) => parseInt(full.slice(index, index + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta < 0.0001) return 0;
  let hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  hue *= 60;
  return hue < 0 ? hue + 360 : hue;
}

/** A cool palette still needs a believable sun, not a navy disc in the sky. */
function warmAccent(c: SceneColours): string {
  const hue = hueOf(c.accent);
  // Only reuse the accent when it is a bright amber. Olive, moss and umber
  // accents sit in the same hue range but turned the sun into a muddy disc.
  if (hue >= 30 && hue <= 50 && luminance(c.accent) > 0.55) return c.accent;
  return '#f4b942';
}

function addStroke(shapes: VectorShape[], d: string, stroke: string, width: number, name: string, opacity?: number) {
  shapes.push({ d, stroke, strokeWidth: width, fill: 'none', name, ...(opacity === undefined ? {} : { opacity }) });
}

function cloudShape(cx: number, cy: number, width: number): string {
  const h = width * 0.34;
  return [
    rounded(cx - width * 0.5, cy, width, h * 0.62, h * 0.28),
    ellipse(cx - width * 0.22, cy + h * 0.06, width * 0.22, h * 0.32),
    ellipse(cx + width * 0.03, cy - h * 0.06, width * 0.28, h * 0.42),
    ellipse(cx + width * 0.27, cy + h * 0.05, width * 0.19, h * 0.3),
  ].join(' ');
}

function addClouds(shapes: VectorShape[], width: number, height: number, c: SceneColours, rng: Rng, count = 3) {
  for (let index = 0; index < count; index++) {
    const x = width * (0.14 + rng() * 0.72);
    const y = height * (0.1 + rng() * 0.24);
    const size = Math.min(width, height) * (0.1 + rng() * 0.09);
    addShape(shapes, cloudShape(x, y, size), index % 2 ? c.soft : c.paper, 'Cloud', 0.72 + rng() * 0.2);
  }
}

function addStars(shapes: VectorShape[], width: number, height: number, c: SceneColours, rng: Rng, count: number, maxY = 0.72) {
  for (let index = 0; index < count; index++) {
    const x = rng() * width;
    const y = rng() * height * maxY;
    const r = Math.min(width, height) * (0.0025 + rng() * 0.006);
    addShape(shapes, star(x, y, r * 2.4, r, index % 4 === 0 ? 4 : 5), index % 5 === 0 ? c.accent : c.paper, 'Star', 0.5 + rng() * 0.45);
  }
}

function addMoon(shapes: VectorShape[], cx: number, cy: number, size: number, c: SceneColours) {
  addShape(shapes, circle(cx, cy, size * 1.45), c.accent, 'Moon halo', 0.12);
  addShape(shapes, `${circle(cx, cy, size)} ${circle(cx + size * 0.42, cy - size * 0.18, size * 0.86)}`, c.paper, 'Crescent moon', 0.95);
  addShape(shapes, circle(cx - size * 0.2, cy + size * 0.18, size * 0.12), c.soft, 'Moon crater', 0.55);
  addShape(shapes, circle(cx - size * 0.02, cy - size * 0.3, size * 0.08), c.soft, 'Moon crater', 0.45);
}

function addSun(shapes: VectorShape[], cx: number, cy: number, size: number, c: SceneColours, rays = 0) {
  const sun = warmAccent(c);
  addShape(shapes, circle(cx, cy, size * 2.05), sun, 'Sun halo', 0.1);
  addShape(shapes, circle(cx, cy, size * 1.35), sun, 'Sun glow', 0.18);
  addShape(shapes, circle(cx, cy, size), sun, 'Sun');
  for (let index = 0; index < rays; index++) {
    const angle = (index / rays) * TAU;
    addStroke(
      shapes,
      `M${n(cx + Math.cos(angle) * size * 1.18)} ${n(cy + Math.sin(angle) * size * 1.18)}L${n(cx + Math.cos(angle) * size * 1.48)} ${n(cy + Math.sin(angle) * size * 1.48)}`,
      sun,
      Math.max(1.5, size * 0.035),
      'Sun ray',
      0.55,
    );
  }
}

function addBirds(shapes: VectorShape[], width: number, height: number, c: SceneColours, count = 4) {
  for (let index = 0; index < count; index++) {
    const x = width * (0.16 + index * 0.17);
    const y = height * (0.16 + (index % 2) * 0.04);
    const s = Math.min(width, height) * 0.016;
    addStroke(shapes, `M${n(x - s)} ${n(y)}Q${n(x - s * 0.35)} ${n(y - s * 0.7)} ${n(x)} ${n(y)}Q${n(x + s * 0.35)} ${n(y - s * 0.7)} ${n(x + s)} ${n(y)}`, c.deep, Math.max(1.5, s * 0.34), 'Bird', 0.7);
  }
}

function mountainRidge(width: number, baseY: number, peak: number, rng: Rng, steps = 7): string {
  const points: Point[] = [{ x: 0, y: baseY + rng() * peak * 0.18 }];
  for (let index = 1; index < steps; index++) {
    const x = (index / steps) * width;
    const y = baseY - peak * (0.24 + rng() * 0.76) * (0.7 + Math.sin((index / steps) * Math.PI) * 0.3);
    points.push({ x, y });
  }
  points.push({ x: width, y: baseY + rng() * peak * 0.12 });
  const top = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${n(point.x)} ${n(point.y)}`).join(' ');
  return `${top}L${n(width)} ${n(baseY + peak * 1.6)}L0 ${n(baseY + peak * 1.6)}Z`;
}

function addMountainRange(shapes: VectorShape[], width: number, baseY: number, peak: number, fill: string, rng: Rng, name: string, snow?: string) {
  const steps = 6 + Math.round(rng() * 3);
  addShape(shapes, mountainRidge(width, baseY, peak, rng, steps), fill, name);
  if (!snow) return;
  for (let index = 1; index < steps; index++) {
    const x = (index / steps) * width;
    const top = baseY - peak * (0.24 + rng() * 0.76) * (0.7 + Math.sin((index / steps) * Math.PI) * 0.3);
    const cap = peak * (0.12 + rng() * 0.08);
    addShape(shapes, poly([{ x: x - peak * 0.1, y: top + cap * 0.2 }, { x, y: top }, { x: x + peak * 0.12, y: top + cap * 0.22 }, { x: x + peak * 0.02, y: top + cap }, { x: x - peak * 0.05, y: top + cap * 0.7 }]), snow, 'Snow cap', 0.9);
  }
}

function addPine(shapes: VectorShape[], x: number, baseY: number, height: number, fill: string, trunk: string, snow?: string) {
  const width = height * 0.46;
  addShape(shapes, rounded(x - height * 0.035, baseY - height * 0.22, height * 0.07, height * 0.24, height * 0.02), trunk, 'Tree trunk');
  for (let tier = 0; tier < 3; tier++) {
    const tierY = baseY - height * (0.2 + tier * 0.2);
    const tierW = width * (1 - tier * 0.2);
    const tierH = height * 0.38;
    addShape(shapes, poly([{ x, y: tierY - tierH }, { x: x + tierW * 0.5, y: tierY }, { x: x - tierW * 0.5, y: tierY }]), fill, 'Pine tier');
    if (snow) addShape(shapes, poly([{ x, y: tierY - tierH }, { x: x + tierW * 0.28, y: tierY - tierH * 0.35 }, { x: x - tierW * 0.28, y: tierY - tierH * 0.35 }]), snow, 'Pine snow', 0.9);
  }
}

function addRoundTree(shapes: VectorShape[], x: number, baseY: number, height: number, fill: string, fill2: string, trunk: string) {
  addShape(shapes, rounded(x - height * 0.035, baseY - height * 0.42, height * 0.07, height * 0.44, height * 0.02), trunk, 'Tree trunk');
  const cy = baseY - height * 0.62;
  // Alternating radii around the crown make a scalloped leaf mass; a plain
  // ellipse with two smaller ones on top reads as a lollipop.
  const lobes: { x: number; y: number }[] = [];
  for (let index = 0; index < 10; index++) {
    const angle = (index / 10) * TAU;
    const radius = height * (index % 2 ? 0.36 : 0.28);
    lobes.push({ x: x + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius * 0.88 });
  }
  addShape(shapes, curvePath(lobes), fill, 'Tree crown');
  addShape(shapes, ellipse(x, cy + height * 0.15, height * 0.25, height * 0.11), mixHex(fill, '#101418', 0.32), 'Tree shade', 0.5);
  addShape(shapes, ellipse(x - height * 0.09, cy - height * 0.13, height * 0.15, height * 0.1, -0.3), fill2, 'Tree light', 0.85);
}

function addHills(shapes: VectorShape[], width: number, height: number, horizon: number, c: SceneColours, rng: Rng) {
  for (let layer = 0; layer < 3; layer++) {
    const y = height * (horizon + layer * 0.07);
    const amp = height * (0.04 + layer * 0.015);
    const fill = layer === 0 ? c.mid : layer === 1 ? c.primary : c.deep;
    addShape(
      shapes,
      `M0 ${n(y + amp * 0.4)}C${n(width * 0.18)} ${n(y - amp)} ${n(width * 0.38)} ${n(y + amp)} ${n(width * 0.58)} ${n(y - amp * 0.2)}C${n(width * 0.76)} ${n(y - amp)} ${n(width * 0.9)} ${n(y + amp * 0.6)} ${n(width)} ${n(y - amp * 0.1)}L${n(width)} ${n(height)}L0 ${n(height)}Z`,
      fill,
      `Hill ${layer + 1}`,
      layer === 0 ? 0.9 : 1,
    );
  }
  addStroke(shapes, `M0 ${n(height * (horizon + 0.01))}C${n(width * 0.3)} ${n(height * (horizon - 0.01))} ${n(width * 0.7)} ${n(height * (horizon + 0.02))} ${n(width)} ${n(height * (horizon - 0.005))}`, c.soft, Math.max(1, width * 0.0014), 'Horizon line', 0.28);
  for (let index = 0; index < 4; index++) {
    const x = width * (0.1 + rng() * 0.8);
    const y = height * (horizon + 0.12 + rng() * 0.18);
    addShape(shapes, ellipse(x, y, width * (0.02 + rng() * 0.025), height * 0.008), c.soft, 'Ground mark', 0.2);
  }
}

function addWater(shapes: VectorShape[], width: number, height: number, top: number, c: SceneColours, rng: Rng) {
  addShape(
    shapes,
    `M0 ${n(top)}C${n(width * 0.18)} ${n(top - height * 0.02)} ${n(width * 0.32)} ${n(top + height * 0.025)} ${n(width * 0.5)} ${n(top - height * 0.005)}C${n(width * 0.7)} ${n(top - height * 0.035)} ${n(width * 0.86)} ${n(top + height * 0.015)} ${n(width)} ${n(top - height * 0.01)}L${n(width)} ${n(height)}L0 ${n(height)}Z`,
    c.deep,
    'Water',
  );
  addShape(
    shapes,
    `M0 ${n(top + height * 0.06)}C${n(width * 0.2)} ${n(top + height * 0.035)} ${n(width * 0.4)} ${n(top + height * 0.085)} ${n(width * 0.6)} ${n(top + height * 0.055)}C${n(width * 0.78)} ${n(top + height * 0.03)} ${n(width * 0.9)} ${n(top + height * 0.075)} ${n(width)} ${n(top + height * 0.05)}L${n(width)} ${n(height)}L0 ${n(height)}Z`,
    c.primary,
    'Water band',
    0.55,
  );
  for (let wave = 0; wave < 5; wave++) {
    const y = top + height * (0.1 + wave * 0.07);
    addStroke(
      shapes,
      `M${n(width * (0.05 + rng() * 0.1))} ${n(y)}C${n(width * 0.28)} ${n(y - height * 0.018)} ${n(width * 0.42)} ${n(y + height * 0.018)} ${n(width * 0.58)} ${n(y)}C${n(width * 0.72)} ${n(y - height * 0.015)} ${n(width * 0.84)} ${n(y + height * 0.014)} ${n(width * 0.95)} ${n(y)}`,
      c.soft,
      Math.max(1, width * 0.0018),
      'Wave line',
      0.38,
    );
  }
}

function addPineForest(shapes: VectorShape[], width: number, height: number, baseY: number, c: SceneColours, rng: Rng, count = 7, snow?: string) {
  for (let index = 0; index < count; index++) {
    const x = width * (0.05 + (index / Math.max(1, count - 1)) * 0.9 + (rng() - 0.5) * 0.04);
    const h = height * (0.16 + rng() * 0.16);
    addPine(shapes, x, baseY + h * 0.04, h, index % 2 ? c.deep : c.mid, c.ink, snow);
  }
}

function addSkyline(shapes: VectorShape[], width: number, height: number, baseY: number, c: SceneColours, rng: Rng) {
  let x = 0;
  while (x < width) {
    const w = width * (0.055 + rng() * 0.06);
    const h = height * (0.08 + rng() * 0.2);
    const fill = rng() > 0.5 ? c.deep : c.mid;
    addShape(shapes, `M${n(x)} ${n(baseY - h)}H${n(x + w)}V${n(baseY)}H${n(x)}Z`, fill, 'Building');
    for (let row = 0; row < 3; row++) {
      for (let column = 0; column < 2; column++) {
        if (rng() > 0.35) {
          addShape(shapes, `M${n(x + w * (0.2 + column * 0.38))} ${n(baseY - h + h * (0.16 + row * 0.22))}H${n(x + w * (0.34 + column * 0.38))}V${n(baseY - h + h * (0.24 + row * 0.22))}H${n(x + w * (0.2 + column * 0.38))}Z`, c.accent, 'Window', 0.55);
        }
      }
    }
    x += w + width * 0.008;
  }
}

function addCabin(shapes: VectorShape[], x: number, baseY: number, w: number, h: number, c: SceneColours, snow: boolean) {
  addShape(shapes, rounded(x - w * 0.5, baseY - h * 0.58, w, h * 0.58, w * 0.02), c.deep, 'Cabin wall');
  addShape(shapes, poly([{ x: x - w * 0.62, y: baseY - h * 0.55 }, { x, y: baseY - h * 0.98 }, { x: x + w * 0.62, y: baseY - h * 0.55 }]), c.primary, 'Cabin roof');
  if (snow) addShape(shapes, poly([{ x: x - w * 0.55, y: baseY - h * 0.6 }, { x, y: baseY - h * 0.94 }, { x: x + w * 0.55, y: baseY - h * 0.6 }, { x: x + w * 0.42, y: baseY - h * 0.64 }, { x, y: baseY - h * 0.87 }, { x: x - w * 0.42, y: baseY - h * 0.64 }]), c.paper, 'Roof snow', 0.95);
  addShape(shapes, rounded(x - w * 0.1, baseY - h * 0.33, w * 0.2, h * 0.33, w * 0.01), c.ink, 'Cabin door');
  addShape(shapes, rounded(x - w * 0.38, baseY - h * 0.44, w * 0.18, h * 0.17, w * 0.015), c.accent, 'Cabin window');
  addShape(shapes, rounded(x + w * 0.2, baseY - h * 0.44, w * 0.18, h * 0.17, w * 0.015), c.accent, 'Cabin window');
  addStroke(shapes, `M${n(x - w * 0.38)} ${n(baseY - h * 0.355)}H${n(x - w * 0.2)}M${n(x + w * 0.2)} ${n(baseY - h * 0.355)}H${n(x + w * 0.38)}`, c.ink, Math.max(1.5, w * 0.012), 'Window mullion', 0.8);
  addShape(shapes, rounded(x + w * 0.26, baseY - h * 0.9, w * 0.1, h * 0.2, w * 0.02), c.ink, 'Chimney');
  for (let puff = 0; puff < 3; puff++) {
    addShape(shapes, circle(x + w * 0.31 + puff * w * 0.04, baseY - h * (1.02 + puff * 0.12), w * (0.05 + puff * 0.015)), c.soft, 'Chimney smoke', 0.35 - puff * 0.06);
  }
  addShape(shapes, ellipse(x, baseY + h * 0.01, w * 0.56, h * 0.05), c.ink, 'Cabin shadow', 0.2);
}

function addStorefront(shapes: VectorShape[], x: number, baseY: number, w: number, h: number, c: SceneColours, prompt: string) {
  const bookshop = keyword(prompt, ['bookshop', 'bookstore', 'books']);
  const cafe = keyword(prompt, ['coffee', 'cafe', 'bakery', 'tea']);
  addShape(shapes, `M${n(x - w * 0.5)} ${n(baseY - h)}H${n(x + w * 0.5)}V${n(baseY)}H${n(x - w * 0.5)}Z`, c.mid, 'Shop building');
  addShape(shapes, `M${n(x - w * 0.56)} ${n(baseY - h)}H${n(x + w * 0.56)}V${n(baseY - h * 0.9)}H${n(x - w * 0.56)}Z`, c.primary, 'Shop cornice');
  addShape(shapes, rounded(x - w * 0.32, baseY - h * 0.8, w * 0.64, h * 0.28, w * 0.02), c.ink, 'Shop sign');
  addShape(shapes, rounded(x - w * 0.28, baseY - h * 0.76, w * 0.56, h * 0.2, w * 0.015), c.paper, 'Shop sign face');
  addShape(shapes, rounded(x - w * 0.38, baseY - h * 0.48, w * 0.76, h * 0.34, w * 0.015), c.accent, 'Shop window', 0.78);
  addStroke(shapes, `M${n(x - w * 0.38)} ${n(baseY - h * 0.31)}H${n(x + w * 0.38)}M${n(x)} ${n(baseY - h * 0.48)}V${n(baseY - h * 0.14)}`, c.ink, Math.max(2, w * 0.012), 'Window frame', 0.85);
  addShape(shapes, rounded(x - w * 0.09, baseY - h * 0.3, w * 0.18, h * 0.3, w * 0.01), c.deep, 'Shop door');
  addShape(shapes, circle(x + w * 0.06, baseY - h * 0.15, w * 0.012), c.accent, 'Door handle');
  const awningY = baseY - h * 0.52;
  for (let stripe = 0; stripe < 6; stripe++) {
    const sw = (w * 0.82) / 6;
    addShape(shapes, `M${n(x - w * 0.41 + stripe * sw)} ${n(awningY)}H${n(x - w * 0.41 + (stripe + 1) * sw)}L${n(x - w * 0.37 + (stripe + 1) * sw)} ${n(awningY + h * 0.08)}H${n(x - w * 0.45 + stripe * sw)}Z`, stripe % 2 ? c.paper : c.primary, 'Awning stripe');
  }
  if (bookshop) {
    for (let index = 0; index < 5; index++) {
      addShape(shapes, rounded(x - w * 0.3 + index * w * 0.1, baseY - h * 0.43, w * 0.06, h * 0.13, w * 0.006), index % 2 ? c.secondary : c.accent, 'Book in window');
    }
  } else if (cafe) {
    addShape(shapes, circle(x - w * 0.14, baseY - h * 0.36, w * 0.055), c.paper, 'Cup in window');
    addShape(shapes, rounded(x - w * 0.2, baseY - h * 0.33, w * 0.12, h * 0.06, w * 0.01), c.paper, 'Cup in window');
  } else {
    for (let index = 0; index < 3; index++) {
      addShape(shapes, rounded(x - w * 0.28 + index * w * 0.18, baseY - h * 0.4, w * 0.12, h * 0.1, w * 0.01), index % 2 ? c.paper : c.secondary, 'Display');
    }
  }
  addShape(shapes, rounded(x - w * 0.46, baseY - h * 0.06, w * 0.1, h * 0.08, w * 0.01), c.primary, 'Planter');
  for (let leafIndex = 0; leafIndex < 4; leafIndex++) {
    addShape(shapes, leaf(x - w * 0.41, baseY - h * (0.08 + leafIndex * 0.035), w * 0.08, w * 0.03, -0.7 + leafIndex * 0.45), c.secondary, 'Shop plant');
  }
  addShape(shapes, ellipse(x, baseY + h * 0.01, w * 0.54, h * 0.04), c.ink, 'Shop shadow', 0.18);
}

function addShelf(shapes: VectorShape[], x: number, y: number, w: number, h: number, c: SceneColours) {
  addShape(shapes, `M${n(x)} ${n(y)}H${n(x + w)}V${n(y + h)}H${n(x)}Z`, c.deep, 'Bookshelf');
  for (let shelf = 0; shelf < 3; shelf++) {
    const sy = y + h * (0.24 + shelf * 0.27);
    addShape(shapes, `M${n(x + w * 0.04)} ${n(sy)}H${n(x + w * 0.96)}V${n(sy + h * 0.035)}H${n(x + w * 0.04)}Z`, c.primary, 'Shelf board');
    for (let book = 0; book < 5; book++) {
      const bw = w * (0.055 + ((book * 7) % 3) * 0.012);
      const bh = h * (0.11 + ((book * 5) % 4) * 0.014);
      addShape(shapes, `M${n(x + w * (0.08 + book * 0.16))} ${n(sy - bh)}H${n(x + w * (0.08 + book * 0.16) + bw)}V${n(sy)}H${n(x + w * (0.08 + book * 0.16))}Z`, [c.accent, c.secondary, c.paper, c.primary][book % 4], 'Book');
    }
  }
}

function addInteriorRoom(shapes: VectorShape[], width: number, height: number, c: SceneColours, prompt: string) {
  addShape(shapes, `M0 0H${n(width)}V${n(height * 0.74)}H0Z`, c.soft, 'Wall');
  addShape(shapes, `M0 ${n(height * 0.74)}H${n(width)}V${n(height)}H0Z`, c.ground, 'Floor');
  addShape(shapes, `M0 ${n(height * 0.735)}H${n(width)}V${n(height * 0.752)}H0Z`, c.deep, 'Skirting board');
  // A wide, flat rug establishes the stage. The old full-width table cut the
  // room in half and made every hero look like it was standing on a shelf.
  addShape(shapes, ellipse(width * 0.5, height * 0.87, width * 0.34, height * 0.075), c.mid, 'Rug');
  addShape(shapes, ellipse(width * 0.5, height * 0.87, width * 0.28, height * 0.052), c.accent, 'Rug inner', 0.28);
  addStroke(shapes, ellipse(width * 0.5, height * 0.87, width * 0.31, height * 0.063), c.paper, Math.max(1, width * 0.0014), 'Rug border', 0.4);
  const windowX = width * 0.2;
  const windowY = height * 0.12;
  const windowW = width * 0.28;
  const windowH = height * 0.38;
  addShape(shapes, rounded(windowX - windowW / 2, windowY, windowW, windowH, width * 0.008), c.deep, 'Window frame');
  addShape(shapes, rounded(windowX - windowW * 0.43, windowY + windowH * 0.05, windowW * 0.86, windowH * 0.9, width * 0.005), c.sky2, 'Window view');
  addShape(shapes, circle(windowX + windowW * 0.18, windowY + windowH * 0.24, width * 0.032), '#f4b942', 'Window sun');
  const viewLeft = windowX - windowW * 0.43;
  const viewRight = windowX + windowW * 0.43;
  const viewBottom = windowY + windowH * 0.95;
  addShape(
    shapes,
    `M${n(viewLeft)} ${n(viewBottom)}V${n(windowY + windowH * 0.58)}L${n(viewLeft + windowW * 0.14)} ${n(windowY + windowH * 0.44)}L${n(viewLeft + windowW * 0.3)} ${n(windowY + windowH * 0.6)}L${n(viewLeft + windowW * 0.46)} ${n(windowY + windowH * 0.48)}L${n(viewLeft + windowW * 0.62)} ${n(windowY + windowH * 0.62)}L${n(viewRight)} ${n(windowY + windowH * 0.5)}V${n(viewBottom)}Z`,
    c.primary,
    'Window hills',
  );
  addStroke(shapes, `M${n(windowX)} ${n(windowY + windowH * 0.05)}V${n(windowY + windowH * 0.95)}M${n(windowX - windowW * 0.43)} ${n(windowY + windowH * 0.5)}H${n(windowX + windowW * 0.43)}`, c.paper, Math.max(2, width * 0.0045), 'Window mullion');
  // Curtains frame the window and add the vertical rhythm a flat wall needs.
  for (const side of [-1, 1]) {
    const cxCurtain = windowX + side * (windowW * 0.54);
    addShape(shapes, `M${n(cxCurtain - side * windowW * 0.07)} ${n(windowY - height * 0.02)}C${n(cxCurtain + side * windowW * 0.03)} ${n(windowY + windowH * 0.24)} ${n(cxCurtain - side * windowW * 0.02)} ${n(windowY + windowH * 0.62)} ${n(cxCurtain + side * windowW * 0.04)} ${n(windowY + windowH * 1.02)}H${n(cxCurtain - side * windowW * 0.1)}C${n(cxCurtain - side * windowW * 0.06)} ${n(windowY + windowH * 0.62)} ${n(cxCurtain - side * windowW * 0.03)} ${n(windowY + windowH * 0.24)} ${n(cxCurtain - side * windowW * 0.11)} ${n(windowY - height * 0.02)}Z`, side < 0 ? c.primary : c.secondary, 'Curtain', 0.85);
  }
  addShelf(shapes, width * 0.72, height * 0.16, width * 0.22, height * 0.38, c);
  addShape(shapes, rounded(width * 0.05, height * 0.62, width * 0.2, height * 0.13, width * 0.012), c.deep, 'Sideboard');
  addShape(shapes, rounded(width * 0.065, height * 0.57, width * 0.17, height * 0.065, width * 0.008), c.primary, 'Sideboard top');
  addShape(shapes, circle(width * 0.14, height * 0.585, width * 0.022), c.accent, 'Vase');
  addShape(shapes, rounded(width * 0.132, height * 0.545, width * 0.016, height * 0.05, width * 0.006), c.accent, 'Vase neck');
  for (let sprig = 0; sprig < 4; sprig++) {
    addShape(shapes, leaf(width * 0.14 + (sprig - 1.5) * width * 0.02, height * 0.53 - (sprig % 2) * height * 0.02, width * 0.05, width * 0.018, -1.2 + sprig * 0.55), sprig % 2 ? c.secondary : c.primary, 'Vase sprig');
  }
  if (keyword(prompt, ['lamp', 'light', 'evening', 'reading', 'cozy'])) {
    const lampX = width * 0.84;
    addShape(shapes, circle(lampX, height * 0.55, width * 0.115), c.accent, 'Lamp glow', 0.13);
    addShape(shapes, poly([{ x: lampX - width * 0.06, y: height * 0.43 }, { x: lampX + width * 0.06, y: height * 0.43 }, { x: lampX + width * 0.085, y: height * 0.55 }, { x: lampX - width * 0.085, y: height * 0.55 }]), c.accent, 'Lamp shade');
    addShape(shapes, rounded(lampX - width * 0.008, height * 0.55, width * 0.016, height * 0.19, width * 0.006), c.ink, 'Lamp stem');
    addShape(shapes, ellipse(lampX, height * 0.74, width * 0.055, height * 0.014), c.deep, 'Lamp base');
    addStroke(shapes, `M${n(lampX - width * 0.06)} ${n(height * 0.43)}H${n(lampX + width * 0.06)}`, c.paper, Math.max(1, width * 0.0018), 'Lamp rim', 0.5);
  }
  // A small round side table gives the reading nook a place for books without
  // blocking the whole room.
  const tableX = width * 0.68;
  const tableY = height * 0.79;
  addShape(shapes, rounded(tableX - width * 0.008, tableY, width * 0.016, height * 0.1, width * 0.006), c.ink, 'Side table leg');
  addShape(shapes, ellipse(tableX, tableY + height * 0.1, width * 0.05, height * 0.012), c.deep, 'Side table foot');
  addShape(shapes, ellipse(tableX, tableY, width * 0.085, height * 0.022), c.deep, 'Side table top');
  addShape(shapes, ellipse(tableX, tableY - height * 0.005, width * 0.078, height * 0.016), c.primary, 'Side table inlay');
  if (keyword(prompt, ['book', 'reading', 'library', 'journal', 'notebook', 'nook'])) {
    for (let book = 0; book < 3; book++) {
      addShape(shapes, rounded(tableX - width * 0.05, tableY - height * 0.02 - book * height * 0.017, width * 0.1, height * 0.016, height * 0.004), [c.accent, c.primary, c.secondary][book % 3], 'Book stack');
    }
    addShape(shapes, circle(tableX + width * 0.035, tableY - height * 0.07, width * 0.018), c.accent, 'Mug');
    addStroke(shapes, `M${n(tableX + width * 0.045)} ${n(tableY - height * 0.07)}C${n(tableX + width * 0.052)} ${n(tableY - height * 0.06)} ${n(tableX + width * 0.052)} ${n(tableY - height * 0.08)} ${n(tableX + width * 0.045)} ${n(tableY - height * 0.075)}`, c.accent, Math.max(2, width * 0.004), 'Mug handle');
  }
  for (let frame = 0; frame < 2; frame++) {
    addShape(shapes, rounded(width * (0.48 + frame * 0.085), height * (0.13 + frame * 0.035), width * 0.065, height * 0.1, width * 0.004), c.deep, 'Wall frame');
    addShape(shapes, rounded(width * (0.485 + frame * 0.085), height * (0.14 + frame * 0.035), width * 0.055, height * 0.08, width * 0.003), frame % 2 ? c.paper : c.secondary, 'Wall art');
  }
  addShape(shapes, rounded(width * 0.055, height * 0.47, width * 0.075, height * 0.09, width * 0.01), c.primary, 'Plant pot');
  for (let leafIndex = 0; leafIndex < 6; leafIndex++) {
    const angle = -1.35 + leafIndex * 0.42;
    addShape(shapes, leaf(width * 0.092 + Math.cos(angle) * width * 0.035, height * 0.45 - leafIndex * height * 0.012, width * 0.09, width * 0.032, angle), leafIndex % 2 ? c.secondary : c.primary, 'Houseplant');
  }
}

function addFlowers(shapes: VectorShape[], width: number, height: number, c: SceneColours, rng: Rng, count = 12, maxY = 0.92, avoidCenter = false) {
  for (let index = 0; index < count; index++) {
    let x = width * (0.04 + rng() * 0.92);
    // In a hero-centred meadow, flowers that land on the subject's face read
    // as markings rather than foreground detail.
    if (avoidCenter && x > width * 0.3 && x < width * 0.7) {
      x = x < width * 0.5 ? width * (0.04 + rng() * 0.2) : width * (0.76 + rng() * 0.2);
    }
    const y = height * (0.72 + rng() * (maxY - 0.72));
    const stem = height * (0.04 + rng() * 0.06);
    addStroke(shapes, `M${n(x)} ${n(y)}C${n(x - width * 0.008)} ${n(y - stem * 0.5)} ${n(x + width * 0.008)} ${n(y - stem * 0.8)} ${n(x)} ${n(y - stem)}`, c.ground2, Math.max(1.2, width * 0.002), 'Flower stem', 0.8);
    const petals = 5;
    for (let petal = 0; petal < petals; petal++) {
      const angle = (petal / petals) * TAU;
      addShape(shapes, ellipse(x + Math.cos(angle) * width * 0.012, y - stem + Math.sin(angle) * width * 0.012, width * 0.011, width * 0.006, angle), petal % 2 ? c.accent : c.paper, 'Flower petal', 0.95);
    }
    addShape(shapes, circle(x, y - stem, width * 0.006), c.primary, 'Flower centre');
  }
}

function addGrass(shapes: VectorShape[], width: number, height: number, c: SceneColours, rng: Rng, count = 26) {
  for (let index = 0; index < count; index++) {
    const x = rng() * width;
    const base = height * (0.86 + rng() * 0.13);
    const h = height * (0.025 + rng() * 0.06);
    addStroke(shapes, `M${n(x)} ${n(base)}Q${n(x - width * 0.012)} ${n(base - h * 0.55)} ${n(x - width * 0.006)} ${n(base - h)}`, index % 2 ? c.ground2 : c.deep, Math.max(1.2, width * 0.0018), 'Grass blade', 0.8);
  }
}

function addMushrooms(shapes: VectorShape[], width: number, height: number, c: SceneColours, rng: Rng, count = 3) {
  for (let index = 0; index < count; index++) {
    const x = width * (0.12 + rng() * 0.76);
    const y = height * (0.82 + rng() * 0.1);
    const s = width * (0.018 + rng() * 0.018);
    addShape(shapes, rounded(x - s * 0.18, y - s * 0.5, s * 0.36, s * 0.55, s * 0.1), c.paper, 'Mushroom stem');
    addShape(shapes, `M${n(x - s * 0.55)} ${n(y - s * 0.42)}C${n(x - s * 0.5)} ${n(y - s * 1.2)} ${n(x + s * 0.5)} ${n(y - s * 1.2)} ${n(x + s * 0.55)} ${n(y - s * 0.42)}C${n(x + s * 0.2)} ${n(y - s * 0.22)} ${n(x - s * 0.2)} ${n(y - s * 0.22)} ${n(x - s * 0.55)} ${n(y - s * 0.42)}Z`, index % 2 ? c.accent : c.primary, 'Mushroom cap');
    addShape(shapes, circle(x - s * 0.2, y - s * 0.62, s * 0.08), c.paper, 'Mushroom spot', 0.9);
  }
}

function addBubbles(shapes: VectorShape[], width: number, height: number, c: SceneColours, rng: Rng, count = 14) {
  for (let index = 0; index < count; index++) {
    const x = width * (0.08 + rng() * 0.84);
    const y = height * (0.12 + rng() * 0.72);
    const r = width * (0.004 + rng() * 0.012);
    addShape(shapes, circle(x, y, r), 'none', 'Bubble');
    shapes[shapes.length - 1] = { d: circle(x, y, r), stroke: c.paper, strokeWidth: Math.max(1, width * 0.0015), fill: 'none', name: 'Bubble', opacity: 0.5 + rng() * 0.3 };
  }
}

function addPlanet(shapes: VectorShape[], cx: number, cy: number, size: number, c: SceneColours, ringed = true) {
  addShape(shapes, circle(cx, cy, size), c.secondary, 'Planet');
  addShape(shapes, circle(cx - size * 0.25, cy - size * 0.2, size * 0.72), c.primary, 'Planet shade', 0.45);
  addShape(shapes, ellipse(cx - size * 0.2, cy + size * 0.15, size * 0.8, size * 0.18), c.accent, 'Planet band', 0.28);
  if (ringed) {
    addStroke(shapes, ellipse(cx, cy, size * 1.65, size * 0.42, -0.22), c.accent, Math.max(2, size * 0.12), 'Planet ring', 0.8);
  }
}

function addComet(shapes: VectorShape[], x: number, y: number, size: number, c: SceneColours) {
  addStroke(shapes, `M${n(x)} ${n(y)}L${n(x - size * 1.8)} ${n(y + size * 0.7)}`, c.accent, Math.max(1.5, size * 0.16), 'Comet tail', 0.5);
  addShape(shapes, circle(x, y, size * 0.22), c.paper, 'Comet');
}

function addTexture(shapes: VectorShape[], width: number, height: number, c: SceneColours, rng: Rng, detail: number) {
  const count = Math.round(18 * detail);
  const dots: string[] = [];
  for (let index = 0; index < count; index++) {
    dots.push(circle(rng() * width, rng() * height, Math.min(width, height) * (0.001 + rng() * 0.0022)));
  }
  if (dots.length) addShape(shapes, dots.join(' '), c.ink, 'Paper grain', 0.14);
}

function addFrame(shapes: VectorShape[], width: number, height: number, c: SceneColours) {
  const margin = Math.min(width, height) * 0.035;
  addStroke(shapes, `M${n(margin)} ${n(margin)}H${n(width - margin)}V${n(height - margin)}H${n(margin)}Z`, c.deep, Math.max(1.5, width * 0.0018), 'Frame', 0.5);
}

function addSubject(shapes: VectorShape[], motif: Motif, cx: number, cy: number, size: number, palette: string[], rng: Rng, label = 'Subject', rider = false, prompt = '') {
  // Species-named animals go through the creature rig, which gives a zebra
  // stripes and a heron its legs; everything else keeps the silhouette table.
  const species = creatureKind(prompt) ?? creatureKind(String(motif));
  // The legacy boat silhouette always raises a mast, so water craft asks the
  // prompt how it moves first: a rowboat must not grow sails alongside its oars.
  const spec = !rider ? SUBJECT_SPECS[String(motif)] ?? PROP_GLYPHS[String(motif)] : undefined;
  const rigged = spec && (spec.form === 'water' || spec.family === 'insect');
  const rig = species
    ? composeCreature(prompt || String(motif), cx, cy, size * 1.12, rng, palette[1])
    : rigged
      ? buildSubject(spec.form === 'water' ? { ...spec, body: waterBody(prompt, String(spec.body ?? 'sail')) } : spec, String(motif), cx, cy, size * 1.06, rng)
      : null;
  const parts = harmonise(rig ?? silhouette(motif, cx, cy, size, rng, rider), palette);
  shapes.push(...parts.map((shape) => ({ ...shape, name: `${label} — ${shape.name ?? motif}` })));
}

/**
 * Draws the hero. A person prompt gets the parametric figure instead of the
 * silhouette table, which has no human anatomy in it.
 */
/** Short side of the page the current composer is painting on. */
let heroCanvas = 0;

function heroSubject(shapes: VectorShape[], prompt: string, hero: Motif, cx: number, cy: number, size: number, palette: string[], rng: Rng, label = 'Hero', rider = false) {
  if (hero === 'person') {
    // A landscape branch hands the hero a small slot sized for a fox; a person
    // needs most of the page or the crowd reads as specks.
    const tall = Math.max(size * (isPortraitPrompt(prompt) ? 1.1 : 1.22), Math.min(heroCanvas * 0.5, size * 2.4));
    const parts = harmonise(composePerson(prompt, cx, cy, tall, rng, palette), palette);
    shapes.push(...parts.map((shape) => ({ ...shape, name: `${label} — ${shape.name}` })));
    return;
  }
  addSubject(shapes, hero, cx, cy, size, palette, rng, label, rider, prompt);
}

function addShadow(shapes: VectorShape[], cx: number, cy: number, size: number, c: SceneColours) {
  // A soft, flat contact shadow grounds the subject. A pale disc behind the
  // whole figure read as a soap bubble and washed out the artwork, so contrast
  // is handled with a ground patch or a contour instead.
  addShape(shapes, ellipse(cx, cy + size * 0.36, size * 0.34, size * 0.05), c.ink, 'Contact shadow', 0.18);
  addShape(shapes, ellipse(cx, cy + size * 0.36, size * 0.26, size * 0.035), c.ink, 'Contact shadow core', 0.12);
}

/**
 * Styling around a lone hero. Stock flat illustrations rarely show one object
 * floating on empty paper: they scatter cut pieces, sprigs and crumbs around the
 * base so the composition has a foreground. This is that layer.
 */
function addStudioScatter(shapes: VectorShape[], prompt: string, width: number, height: number, size: number, c: SceneColours, rng: Rng) {
  const band = height * 0.79;
  const side = [-1, 1];
  for (const dir of side) {
    for (let index = 0; index < 4; index++) {
      const x = width * 0.5 + dir * size * (0.24 + index * 0.075 + rng() * 0.03);
      if (x < size * 0.05 || x > width - size * 0.05) continue;
      const y = band + size * (0.03 + (index % 2) * 0.045) + rng() * size * 0.02;
      const kind = (index + (dir > 0 ? 1 : 0)) % 4;
      if (kind === 0) {
        addShape(shapes, ellipse(x, y, size * 0.03, size * 0.02, rng() * 0.8 - 0.4), index % 2 ? c.accent : c.deep, 'Scatter seed', 0.9);
      } else if (kind === 1) {
        addShape(shapes, leaf(x, y, size * 0.075, size * 0.032, -0.5 + rng() * 1.2), mixHex(c.primary, c.paper, 0.22), 'Scatter leaf');
        addStroke(shapes, `M${n(x - size * 0.03)} ${n(y)}L${n(x + size * 0.03)} ${n(y - size * 0.012)}`, shade(c.primary, -0.35), size * 0.004, 'Scatter leaf vein', 0.8);
      } else if (kind === 2) {
        const r = size * (0.026 + rng() * 0.014);
        addShape(shapes, `M${n(x)} ${n(y)}L${n(x + r)} ${n(y - r * 0.2)}A${n(r)} ${n(r)} 0 0 0 ${n(x + r * 0.2)} ${n(y - r)}Z`, shade(c.secondary, 0.18), 'Scatter wedge', 0.95);
      } else {
        for (let dot = 0; dot < 3; dot++) addShape(shapes, circle(x + dot * size * 0.018, y - dot * size * 0.01, size * 0.011), dot === 1 ? c.accent : c.deep, 'Scatter crumb', 0.85);
      }
    }
  }
  for (let sprig = 0; sprig < 2; sprig++) {
    const x = width * (sprig ? 0.78 : 0.2);
    const y = height * (sprig ? 0.74 : 0.83);
    addStroke(shapes, `M${n(x)} ${n(y)}C${n(x + size * 0.02)} ${n(y - size * 0.06)} ${n(x - size * 0.02)} ${n(y - size * 0.1)} ${n(x + size * 0.01)} ${n(y - size * 0.15)}`, c.deep, size * 0.005, 'Scatter sprig', 0.85);
    for (let leafIndex = 0; leafIndex < 3; leafIndex++) {
      const ly = y - size * (0.04 + leafIndex * 0.045);
      const dir = leafIndex % 2 ? 1 : -1;
      addShape(shapes, leaf(x + dir * size * 0.022, ly, size * 0.05, size * 0.022, dir * -0.9), leafIndex === 1 ? c.accent : mixHex(c.primary, c.paper, 0.3), `Scatter sprig leaf ${leafIndex + 1}`);
    }
  }
  const hot = keyword(prompt, ['coffee', 'tea', 'soup', 'ramen', 'steam', 'hot', 'brew', 'chocolate', 'cider']);
  if (hot) {
    for (let arc = 0; arc < 3; arc++) {
      const x = width * (0.44 + arc * 0.06);
      addStroke(shapes, `M${n(x)} ${n(height * 0.42)}C${n(x - size * 0.03)} ${n(height * 0.34)} ${n(x + size * 0.04)} ${n(height * 0.28)} ${n(x)} ${n(height * 0.2)}`, mixHex(c.ink, c.paper, 0.45), size * 0.006, 'Aroma arc', 0.55);
    }
  } else {
    for (let arc = 0; arc < 3; arc++) {
      const r = size * (0.42 + arc * 0.06);
      const start = -0.5 + arc * 0.2;
      addStroke(
        shapes,
        `M${n(width * 0.5 + Math.cos(start) * r)} ${n(height * 0.5 + Math.sin(start) * r)}A${n(r)} ${n(r)} 0 0 1 ${n(width * 0.5 + Math.cos(start + 0.7) * r)} ${n(height * 0.5 + Math.sin(start + 0.7) * r)}`,
        arc === 1 ? c.accent : mixHex(c.ink, c.paper, 0.6),
        size * 0.005,
        'Motion arc',
        0.4
      );
    }
  }
}

/** The box the hero was actually drawn into, so a named part can sit against it. */
function heroBounds(shapes: VectorShape[], label: string) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const shape of shapes) {
    if (!(shape.name ?? '').startsWith(label)) continue;
    if (shape.fill === 'none' && !shape.stroke) continue;
    const b = pathBounds(shape.d);
    if (b.width <= 0 || b.height <= 0) continue;
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.width);
    y1 = Math.max(y1, b.y + b.height);
  }
  if (!(x1 > x0) || !(y1 > y0)) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}

/**
 * A brief names parts the subject table has no row for: "rowing boat with
 * oars", "padlock with a keyhole and a chain", "estate car with a roof box".
 * The phrase used to be read for its head noun and the rest was dropped, so
 * the artwork missed exactly what the customer typed. This pass measures the
 * hero that was just drawn and hangs every named part on that box, skipping
 * anything the subject builder already put on the page.
 */
function addNamedParts(shapes: VectorShape[], prompt: string, width: number, height: number, c: SceneColours, rng: Rng) {
  const box = heroBounds(shapes, 'Hero');
  if (!box) return;
  const { x, y, w, h, cx, cy } = box;
  const u = Math.max(w, h);
  const ink = shade(c.ink, 0.16);
  const pale = mixHex(c.paper, '#ffffff', 0.5);
  const metal = mixHex(c.deep, c.paper, 0.42);
  const wood = mixHex(c.deep, '#8a5a3c', 0.55);
  const drawn = (re: RegExp) => shapes.some((shape) => re.test(shape.name ?? ''));
  // Parts hang outside the hero and the hero can sit near an edge: stay on the page.
  const ax = (value: number) => Math.min(width * 0.95, Math.max(width * 0.05, value));
  const ay = (value: number) => Math.min(height * 0.93, Math.max(height * 0.06, value));
  const named = (...words: string[]) => keyword(prompt, words);
  const bar = (fx: number, fy: number, tx: number, ty: number, stroke: string, weight: number, name: string, opacity = 0.9) =>
    addStroke(shapes, `M${n(ax(fx))} ${n(ay(fy))}L${n(ax(tx))} ${n(ay(ty))}`, stroke, Math.max(1.4, u * weight), name, opacity);

  if (named('oar') && !drawn(/oar/i)) {
    for (const dir of [-1, 1]) {
      const tipX = cx + dir * w * 0.74;
      const tipY = cy - h * 0.46;
      bar(cx + dir * w * 0.18, cy - h * 0.04, tipX, tipY, wood, 0.02, 'Oar shaft');
      addShape(shapes, ellipse(ax(tipX + dir * u * 0.04), ay(tipY - u * 0.04), u * 0.05, u * 0.095, dir * 0.55), mixHex(wood, c.paper, 0.3), 'Oar blade');
    }
  }
  if (named('roof box') && !drawn(/roof box/i)) {
    const bw = w * 0.36;
    const bh = Math.max(h * 0.14, u * 0.07);
    addShape(shapes, rounded(ax(cx - bw / 2), ay(y - bh * 1.05), bw, bh, bh * 0.34), c.deep, 'Roof box');
    addStroke(shapes, `M${n(ax(cx - bw / 2))} ${n(ay(y - bh * 0.5))}H${n(ax(cx + bw / 2))}`, ink, Math.max(1.2, u * 0.007), 'Roof box seam', 0.65);
    for (const dir of [-1, 1]) bar(cx + dir * bw * 0.42, y - bh * 0.1, cx + dir * bw * 0.42, y, metal, 0.012, 'Roof rack rail');
  }
  if (named('rack') && !drawn(/rack bar/i)) {
    for (let index = 0; index < 5; index++) {
      const ry = cy - h * 0.1 + index * h * 0.05;
      bar(cx - w * 0.34, ry, cx + w * 0.34, ry, metal, 0.012, `Rack bar ${index + 1}`, 0.85);
    }
  }
  if (named('lid') && !drawn(/^Hero .*lid/i) && !drawn(/lid dome|lid knob/i)) {
    addShape(shapes, `M${n(ax(cx - w * 0.42))} ${n(ay(y + h * 0.06))}Q${n(ax(cx))} ${n(ay(y - h * 0.34))} ${n(ax(cx + w * 0.42))} ${n(ay(y + h * 0.06))}Z`, mixHex(c.secondary, c.paper, 0.25), 'Lid dome');
    addShape(shapes, circle(ax(cx), ay(y - h * 0.22), u * 0.032), ink, 'Lid knob');
  }
  if (named('chimney', 'chimneys', 'smoke stack') && !drawn(/chimney/i)) {
    const chW = w * 0.1;
    const chX = cx + w * 0.26;
    const chTop = y - h * 0.16;
    addShape(shapes, `M${n(ax(chX - chW / 2))} ${n(ay(chTop))}H${n(ax(chX + chW / 2))}V${n(ay(y + h * 0.16))}H${n(ax(chX - chW / 2))}Z`, mixHex(c.deep, '#b0523c', 0.55), 'Ch chimney');
    addShape(shapes, rounded(ax(chX - chW * 0.66), ay(chTop - h * 0.04), chW * 1.32, h * 0.05, u * 0.008), shade(c.deep, 0.15), 'Chimney cap');
    for (let index = 0; index < 3; index++) {
      addShape(shapes, circle(ax(chX + u * 0.02 * index), ay(chTop - h * (0.12 + index * 0.09)), u * (0.022 + index * 0.012)), pale, `Chimney smoke ${index + 1}`, 0.55 - index * 0.12);
    }
  }
  if (named('rotor', 'propeller', 'quadcopter') && !drawn(/rotor/i)) {
    for (const [dirX, dirY] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      const armX = cx + dirX * w * 0.42;
      const armY = cy + dirY * h * 0.3;
      bar(cx + dirX * w * 0.1, cy + dirY * h * 0.08, armX, armY, metal, 0.022, 'Drone arm', 0.95);
      addShape(shapes, ellipse(ax(armX), ay(armY - u * 0.03), u * 0.11, u * 0.03, dirX * 0.2), mixHex(c.accent, c.paper, 0.2), `Rotor ${dirX > 0 ? 'right' : 'left'} ${dirY > 0 ? 'front' : 'rear'}`);
      addShape(shapes, circle(ax(armX), ay(armY), u * 0.026), ink, 'Rotor hub');
    }
  }
  if (named('chain') && !drawn(/chain/i)) {
    for (let index = 0; index < 5; index++) {
      const linkX = cx + w * 0.5 + u * (0.05 + index * 0.045);
      const linkY = cy + h * 0.1 + Math.sin(index * 1.1) * u * 0.03;
      addShape(shapes, `${ellipse(ax(linkX), ay(linkY), u * 0.036, u * 0.024, index % 2 ? 0.5 : -0.5)} ${ellipse(ax(linkX), ay(linkY), u * 0.022, u * 0.012, index % 2 ? 0.5 : -0.5)}`, metal, `Chain link ${index + 1}`);
    }
  }
  if (named('tag') && !drawn(/tag/i)) {
    const tagX = cx + w * 0.46;
    const tagY = cy - h * 0.05;
    bar(cx + w * 0.3, cy - h * 0.2, tagX, tagY + u * 0.03, ink, 0.008, 'Tag string', 0.8);
    addShape(shapes, rounded(ax(tagX - u * 0.05), ay(tagY), u * 0.1, u * 0.075, u * 0.012), mixHex(c.accent, c.paper, 0.35), 'Luggage tag');
    addShape(shapes, circle(ax(tagX), ay(tagY + u * 0.018), u * 0.01), c.paper, 'Tag eye');
    bar(tagX - u * 0.03, tagY + u * 0.045, tagX + u * 0.03, tagY + u * 0.045, ink, 0.006, 'Tag line', 0.6);
  }
  if (named('sticker', 'stickers') && !drawn(/sticker/i)) {
    const stX = cx + w * 0.2;
    const stY = cy + h * 0.12;
    addShape(shapes, circle(ax(stX), ay(stY), u * 0.06), mixHex(c.accent, '#ffffff', 0.2), 'Sticker');
    addShape(shapes, star(ax(stX), ay(stY), u * 0.038, u * 0.016, 5), shade(c.deep, 0.1), 'Sticker star');
  }
  if (named('strap') && !drawn(/strap/i)) {
    addStroke(
      shapes,
      `M${n(ax(x + w * 0.12))} ${n(ay(y + h * 0.08))}C${n(ax(cx - w * 0.1))} ${n(ay(y - h * 0.42))} ${n(ax(cx + w * 0.1))} ${n(ay(y - h * 0.42))} ${n(ax(x + w * 0.88))} ${n(ay(y + h * 0.08))}`,
      mixHex(wood, c.deep, 0.35),
      Math.max(2, u * 0.022),
      'Strap',
      0.95
    );
  }
  if (named('lock', 'clasp', 'latch') && !drawn(/clasp|padlock/i) && drawn(/briefcase|suitcase|luggage|toolbox|cabinet|door/i)) {
    addShape(shapes, rounded(ax(cx + w * 0.02), ay(cy + h * 0.16), u * 0.06, u * 0.05, u * 0.01), metal, 'Lock clasp');
    addShape(shapes, circle(ax(cx + w * 0.02 + u * 0.03), ay(cy + h * 0.185), u * 0.011), ink, 'Clasp screw');
  }
  if (named('dagger', 'knife pierced', 'sword') && !drawn(/dagger/i)) {
    const topX = cx + w * 0.34;
    const topY = cy - h * 0.42;
    const botX = cx - w * 0.3;
    const botY = cy + h * 0.46;
    addShape(shapes, poly([{ x: ax(topX + u * 0.03), y: ay(topY - u * 0.03) }, { x: ax(botX), y: ay(botY) }, { x: ax(botX - u * 0.02), y: ay(botY - u * 0.02) }, { x: ax(topX - u * 0.03), y: ay(topY + u * 0.03) }]), mixHex(metal, '#ffffff', 0.25), 'Dagger blade');
    bar(topX + u * 0.05, topY - u * 0.05, topX - u * 0.02, topY + u * 0.02, wood, 0.03, 'Dagger grip');
    bar(cx + w * 0.1, cy - h * 0.16, cx + w * 0.42, cy - h * 0.3, metal, 0.02, 'Dagger guard');
  }
  if (named('colony', 'colonies', 'petri', 'bacteria') && !drawn(/colony|bacterial/i)) {
    for (let index = 0; index < 7; index++) {
      const angle = rng() * TAU;
      const rad = u * (0.05 + rng() * 0.22);
      addShape(shapes, circle(ax(cx + Math.cos(angle) * rad), ay(cy + Math.sin(angle) * rad * 0.8), u * (0.014 + rng() * 0.02)), index % 2 ? mixHex(c.accent, pale, 0.4) : pale, `Colony ${index + 1}`, 0.85);
    }
  }
  if (named('sliced', 'into rings', 'rings of') && !drawn(/ring/i)) {
    for (let index = 0; index < 4; index++) {
      const rx = cx + w * 0.55 + u * index * 0.06;
      const ry = cy + h * 0.32 - Math.sin(index) * u * 0.02;
      addShape(shapes, `${circle(ax(rx), ay(ry), u * 0.04)} ${circle(ax(rx), ay(ry), u * 0.022)}`, mixHex(c.primary, '#ffffff', 0.3), `Slice ring ${index + 1}`);
    }
  }
  if (named('vein', 'veins') && !drawn(/vein/i)) {
    for (let index = 0; index < 5; index++) {
      const angle = -Math.PI / 2 + (index - 2) * 0.5;
      bar(cx, cy + h * 0.2, cx + Math.cos(angle) * w * 0.32, cy + Math.sin(angle) * h * 0.32, pale, 0.014, `Cut vein ${index + 1}`, 0.8);
    }
  }
  if (named('seed', 'seeds', 'halved', 'cut open') && !drawn(/seed/i)) {
    for (let index = 0; index < 6; index++) {
      const sx = cx + (index % 3 - 1) * u * 0.05;
      const sy = cy + h * 0.12 + Math.floor(index / 3) * u * 0.045;
      addShape(shapes, ellipse(ax(sx), ay(sy), u * 0.022, u * 0.015, 0.4 + index * 0.3), mixHex(c.deep, c.paper, 0.3), `Seed ${index + 1}`);
    }
  }
  if (named('pampas', 'plume', 'plumes', 'feather') && !drawn(/plume/i)) {
    for (let index = 0; index < 5; index++) {
      const angle = -Math.PI / 2 + (index - 2) * 0.34;
      const tipX = cx + Math.cos(angle) * u * 0.42;
      const tipY = y - h * 0.1 - Math.abs(Math.sin(angle)) * u * 0.34 - u * 0.06;
      addShape(shapes, leaf(ax(tipX), ay(tipY), u * 0.26, u * 0.075, angle + Math.PI / 2), index % 2 ? mixHex(c.soft, c.paper, 0.3) : c.soft, `Plume ${index + 1}`);
      bar(cx, y + h * 0.1, tipX, tipY, mixHex(c.deep, c.paper, 0.3), 0.008, 'Plume stem', 0.8);
    }
  }
  if (named('cornflake', 'cornflakes', 'cereal') && !drawn(/flake/i)) {
    for (let index = 0; index < 7; index++) {
      const fx = cx + (rng() - 0.5) * w * 0.7;
      const fy = cy - h * (0.05 + rng() * 0.3);
      addShape(shapes, ellipse(ax(fx), ay(fy), u * 0.032, u * 0.022, rng() * TAU), mixHex(c.accent, c.paper, 0.3), `Cornflake ${index + 1}`, 0.92);
    }
  }
  if (named('tap', 'spigot', 'faucet') && !drawn(/spigot|tap /i)) {
    const tapX = cx + w * 0.42;
    const tapY = cy + h * 0.24;
    addShape(shapes, rounded(ax(tapX), ay(tapY - u * 0.02), u * 0.09, u * 0.045, u * 0.01), metal, 'Tap');
    addShape(shapes, rounded(ax(tapX + u * 0.06), ay(tapY), u * 0.03, u * 0.06, u * 0.008), metal, 'Tap spout');
    addShape(shapes, circle(ax(tapX + u * 0.02), ay(tapY - u * 0.045), u * 0.018), shade(metal, -0.25), 'Tap handle');
    addShape(shapes, ellipse(ax(tapX + u * 0.075), ay(tapY + u * 0.075), u * 0.012, u * 0.02), mixHex(c.sky, c.paper, 0.2), 'Drip', 0.8);
  }
  if (named('hose') && !drawn(/hose/i)) {
    for (let index = 0; index < 3; index++) {
      addShape(shapes, `${ellipse(cx - w * 0.62 - u * index * 0.02, cy + h * 0.34, u * (0.09 - index * 0.02), u * (0.05 - index * 0.011))} ${ellipse(cx - w * 0.62 - u * index * 0.02, cy + h * 0.34, u * (0.062 - index * 0.017), u * (0.03 - u * 0.0001))}`, mixHex(c.deep, '#3f8f5a', 0.4), `Hose coil ${index + 1}`);
    }
    bar(cx - w * 0.5, cy + h * 0.3, cx - w * 0.62, cy + h * 0.34, mixHex(c.deep, '#3f8f5a', 0.4), 0.018, 'Hose end');
  }
  if (named('fruit row', 'fruit', 'strawberry', 'strawberries', 'lemon slice') && !drawn(/Garnish fruit/i)) {
    for (let index = 0; index < 3; index++) {
      const fx = cx + (index - 1) * u * 0.14;
      const fy = y + h * 0.02 - u * 0.02 * (index % 2);
      addShape(shapes, circle(ax(fx), ay(fy), u * 0.042), index % 2 ? c.accent : mixHex(c.primary, '#e2523f', 0.5), `Garnish fruit ${index + 1}`);
      addShape(shapes, circle(ax(fx - u * 0.012), ay(fy - u * 0.014), u * 0.012), pale, 'Garnish shine', 0.55);
    }
  }
  if (named('stand', 'claw', 'pedestal') && !drawn(/stand/i)) {
    addShape(shapes, poly([{ x: ax(cx - w * 0.26), y: ay(y + h * 0.98) }, { x: ax(cx + w * 0.26), y: ay(y + h * 0.98) }, { x: ax(cx + w * 0.18), y: ay(y + h * 0.78) }, { x: ax(cx - w * 0.18), y: ay(y + h * 0.78) }]), mixHex(c.deep, c.paper, 0.15), 'Stand');
    for (const dir of [-1, 0, 1]) bar(cx + dir * w * 0.2, y + h * 0.8, cx + dir * w * 0.26, y + h * 0.62, metal, 0.016, 'Stand claw', 0.9);
  }
  if (named('log', 'logs', 'campfire', 'bonfire') && !drawn(/fire log|Log seat/i)) {
    for (const dir of [-1, 1]) {
      const logY = y + h * 0.9;
      addShape(shapes, rotatePath(rounded(cx - u * 0.2, logY - u * 0.025, u * 0.4, u * 0.05, u * 0.025), dir * 0.35, cx, logY), dir < 0 ? wood : mixHex(wood, c.paper, 0.2), 'Fire log');
      addShape(shapes, circle(ax(cx + dir * u * 0.19), ay(logY + dir * u * 0.06), u * 0.026), mixHex(wood, '#000000', 0.3), 'Log end');
    }
    if (!drawn(/flame/i)) {
      addShape(shapes, curvePath([{ x: ax(cx), y: ay(y + h * 0.62) }, { x: ax(cx - u * 0.08), y: ay(y + h * 0.82) }, { x: ax(cx + u * 0.02), y: ay(y + h * 0.96) }, { x: ax(cx + u * 0.09), y: ay(y + h * 0.8) }]), '#f2762f', 'Flame');
      addShape(shapes, curvePath([{ x: ax(cx), y: ay(y + h * 0.74) }, { x: ax(cx - u * 0.04), y: ay(y + h * 0.86) }, { x: ax(cx + u * 0.045), y: ay(y + h * 0.86) }]), '#f8e3a2', 'Flame core');
    }
  }
  if (named('machete', 'cleaver') && !drawn(/machete|cleaver/i)) {
    const bx = cx + w * 0.52;
    const by = cy + h * 0.1;
    addShape(shapes, poly([{ x: ax(bx), y: ay(by - u * 0.3) }, { x: ax(bx + u * 0.07), y: ay(by - u * 0.24) }, { x: ax(bx + u * 0.06), y: ay(by + u * 0.12) }, { x: ax(bx - u * 0.01), y: ay(by + u * 0.14) }]), mixHex(metal, '#ffffff', 0.2), 'Machete blade');
    addShape(shapes, rounded(ax(bx - u * 0.015), ay(by + u * 0.14), u * 0.075, u * 0.16, u * 0.02), wood, 'Machete handle');
  }
  if (named('grill mark', 'grill marks', 'grilled', 'panini', 'pressed') && !drawn(/grill mark/i)) {
    for (let index = 0; index < 4; index++) {
      const gx = x + w * (0.2 + index * 0.2);
      bar(gx, y + h * 0.2, gx - w * 0.06, y + h * 0.75, shade(c.deep, -0.2), 0.018, `Grill mark ${index + 1}`, 0.55);
    }
  }
  if (named('ribbon', 'bow') && !drawn(/ribbon|bow loop/i)) {
    addShape(shapes, rounded(ax(cx - u * 0.03), ay(y), u * 0.06, h, u * 0.01), mixHex(c.accent, '#ffffff', 0.15), 'Ribbon vertical');
    addShape(shapes, rounded(ax(x), ay(cy - u * 0.03), w, u * 0.06, u * 0.01), mixHex(c.accent, '#ffffff', 0.15), 'Ribbon horizontal');
    for (const dir of [-1, 1]) addShape(shapes, ellipse(ax(cx + dir * u * 0.075), ay(y - u * 0.03), u * 0.06, u * 0.038, dir * 0.5), c.accent, 'Bow loop');
    addShape(shapes, circle(ax(cx), ay(y - u * 0.02), u * 0.024), shade(c.accent, -0.2), 'Bow knot');
  }
  if (named('salted', 'salt rim') && !drawn(/salt rim/i)) {
    for (let index = 0; index < 11; index++) {
      const angle = Math.PI + (index / 10) * Math.PI;
      addShape(shapes, circle(ax(cx + Math.cos(angle) * w * 0.34), ay(y + h * 0.06 + Math.sin(angle) * h * 0.05), u * 0.011), pale, `Salt rim ${index + 1}`, 0.9);
    }
  }
  if (named('cherry', 'cherries') && !drawn(/cherry/i)) {
    const chX = cx + w * 0.16;
    const chY = y + h * 0.04;
    addShape(shapes, circle(ax(chX), ay(chY), u * 0.036), mixHex(c.deep, '#c41e3a', 0.6), 'Cherry');
    addShape(shapes, circle(ax(chX - u * 0.012), ay(chY - u * 0.012), u * 0.009), pale, 'Cherry shine', 0.7);
    bar(chX, chY - u * 0.03, chX + u * 0.05, chY - u * 0.12, mixHex(c.deep, '#5a7a3a', 0.4), 0.01, 'Cherry stem');
  }
  if (named('bubble', 'bubbles', 'fizz', 'sparkling') && !drawn(/bubble/i)) {
    for (let index = 0; index < 6; index++) {
      const bx = cx + (rng() - 0.5) * w * 0.4;
      const by = cy - h * (0.05 + rng() * 0.4);
      addShape(shapes, circle(ax(bx), ay(by), u * (0.01 + rng() * 0.018)), pale, `Bubble ${index + 1}`, 0.75);
    }
  }
  if (named('shred', 'shreds', 'falling', 'grater') && !drawn(/shred/i)) {
    for (let index = 0; index < 6; index++) {
      const sx = cx + w * 0.4 + (rng() - 0.5) * u * 0.16;
      const sy = cy - h * 0.1 + rng() * h * 0.4;
      addShape(shapes, ellipse(ax(sx), ay(sy), u * 0.026, u * 0.012, rng() * TAU), mixHex(c.accent, c.paper, 0.25), `Shred ${index + 1}`, 0.9);
    }
  }
  if (named('sack', 'sacks', 'bag of gifts') && !drawn(/sack/i)) {
    const sx = cx + w * 0.62;
    const sy = cy + h * 0.3;
    addShape(shapes, curvePath([{ x: ax(sx - u * 0.11), y: ay(sy + u * 0.16) }, { x: ax(sx - u * 0.14), y: ay(sy - u * 0.02) }, { x: ax(sx), y: ay(sy - u * 0.12) }, { x: ax(sx + u * 0.14), y: ay(sy - u * 0.02) }, { x: ax(sx + u * 0.11), y: ay(sy + u * 0.16) }]), mixHex(wood, c.paper, 0.35), 'Sack');
    addShape(shapes, rounded(ax(sx - u * 0.06), ay(sy - u * 0.14), u * 0.12, u * 0.03, u * 0.008), shade(wood, -0.25), 'Sack tie');
  }
  if (named('bell', 'bells') && !drawn(/jingle bell|Bell /i)) {
    for (let index = 0; index < 2; index++) {
      const bx = cx + w * (0.5 + index * 0.12);
      const by = cy + h * (0.1 - index * 0.16);
      addShape(shapes, `M${n(ax(bx - u * 0.045))} ${n(ay(by + u * 0.04))}Q${n(ax(bx - u * 0.05))} ${n(ay(by - u * 0.05))} ${n(ax(bx))} ${n(ay(by - u * 0.06))}Q${n(ax(bx + u * 0.05))} ${n(ay(by - u * 0.05))} ${n(ax(bx + u * 0.045))} ${n(ay(by + u * 0.04))}Z`, mixHex(c.accent, '#f4b942', 0.6), 'Jingle bell');
      addShape(shapes, circle(ax(bx), ay(by + u * 0.055), u * 0.012), shade(c.accent, -0.2), 'Bell clapper');
    }
  }
  if (named('sign', 'signage', 'placard') && !drawn(/sign board/i)) {
    const sx = cx - w * 0.55;
    const sy = cy - h * 0.2;
    addShape(shapes, rounded(ax(sx - u * 0.12), ay(sy - u * 0.06), u * 0.24, u * 0.13, u * 0.015), mixHex(c.paper, '#ffffff', 0.4), 'Sign board');
    for (let index = 0; index < 3; index++) bar(sx - u * 0.08, sy - u * 0.02 + index * u * 0.045, sx + u * 0.08, sy - u * 0.02 + index * u * 0.045, ink, 0.008, 'Sign line', 0.6);
  }
  if (named('can', 'cans', 'tin cans') && !drawn(/tin can/i)) {
    for (let index = 0; index < 3; index++) {
      const canX = cx + w * (0.6 + index * 0.11);
      const canY = cy + h * 0.42;
      addShape(shapes, rounded(ax(canX - u * 0.028), ay(canY - u * 0.05), u * 0.056, u * 0.1, u * 0.01), metal, `Tin can ${index + 1}`);
      addShape(shapes, ellipse(ax(canX), ay(canY - u * 0.05), u * 0.028, u * 0.01), shade(metal, 0.2), 'Can lid');
      bar(canX, canY, canX - u * 0.1, canY - u * 0.02, ink, 0.005, 'Can string', 0.5);
    }
  }
  if (named('wheel', 'wheels') && !drawn(/wheel/i)) {
    for (const dir of [-1, 1]) {
      addShape(shapes, circle(ax(cx + dir * w * 0.28), ay(y + h * 0.98), u * 0.05), c.ink, 'Wheel');
      addShape(shapes, circle(ax(cx + dir * w * 0.28), ay(y + h * 0.98), u * 0.02), metal, 'Wheel hub');
    }
  }
  if (named('beam') && !drawn(/tractor beam/i)) {
    addShape(shapes, poly([{ x: ax(cx - w * 0.16), y: ay(y + h * 0.8) }, { x: ax(cx + w * 0.16), y: ay(y + h * 0.8) }, { x: ax(cx + w * 0.42), y: ay(y + h * 1.6) }, { x: ax(cx - w * 0.42), y: ay(y + h * 1.6) }]), mixHex(c.accent, '#ffffff', 0.55), 'Tractor beam', 0.35);
    if (!drawn(/silhouette/i)) {
      addShape(shapes, circle(ax(cx), ay(y + h * 1.28), u * 0.035), shade(c.deep, -0.2), 'Beam silhouette head');
      addShape(shapes, poly([{ x: ax(cx - u * 0.04), y: ay(y + h * 1.5) }, { x: ax(cx + u * 0.04), y: ay(y + h * 1.5) }, { x: ax(cx + u * 0.02), y: ay(y + h * 1.3) }, { x: ax(cx - u * 0.02), y: ay(y + h * 1.3) }]), shade(c.deep, -0.2), 'Beam silhouette body');
    }
  }
  if (named('phase', 'phases') && !drawn(/moon phase/i)) {
    for (let index = 0; index < 5; index++) {
      const py2 = y + h * (0.06 + index * 0.22);
      const shade2 = u * (0.055 - index * 0.004);
      addShape(shapes, circle(ax(x - u * 0.02), ay(py2), u * 0.05), mixHex(c.accent, c.paper, 0.35), `Moon phase ${index + 1}`);
      addShape(shapes, circle(ax(x - u * 0.02 + shade2), ay(py2), u * 0.05), c.sky, `Moon phase shadow ${index + 1}`);
    }
  }
  if (named('powder', 'mound', 'spice', 'spices', 'blend') && !drawn(/spice mound|Powder mound|scoop/i)) {
    for (let index = 0; index < 3; index++) {
      const mx = cx + (index - 1) * u * 0.13;
      const my = cy + h * 0.1 - index * u * 0.012;
      addShape(shapes, `M${n(ax(mx - u * 0.06))} ${n(ay(my + u * 0.04))}Q${n(ax(mx))} ${n(ay(my - u * 0.07))} ${n(ax(mx + u * 0.06))} ${n(ay(my + u * 0.04))}Z`, [c.deep, mixHex(c.accent, '#c4452f', 0.5), shade(c.primary, -0.15)][index], `Spice mound ${index + 1}`);
    }
    for (let index = 0; index < 9; index++) {
      addShape(shapes, circle(ax(cx + (rng() - 0.5) * w * 0.7), ay(cy + h * 0.16 + rng() * u * 0.08), u * (0.006 + rng() * 0.008)), mixHex(c.deep, c.paper, 0.2), 'Powder dust', 0.7);
    }
  }
  if (named('board', 'cutting board', 'chopping board', 'slab') && !drawn(/work board/i)) {
    const bw = w * 1.15;
    const bh = h * 0.22;
    addShape(shapes, rounded(ax(cx - bw / 2), ay(y + h * 0.9), bw, bh, u * 0.03), mixHex(wood, c.paper, 0.25), 'Work board');
    addShape(shapes, rounded(ax(cx - bw / 2), ay(y + h * 0.9), bw, bh * 0.3, u * 0.03), mixHex(wood, '#000000', 0.18), 'Work board edge', 0.9);
    addShape(shapes, circle(ax(cx + bw * 0.44), ay(y + h * 0.9 + bh * 0.32), u * 0.018), shade(wood, -0.4), 'Board hole');
  }
  if (named('halved', 'halve', 'half', 'cross section', 'cross-section', 'cut open') && !drawn(/cut face|Slice ring/i)) {
    // A "halved squash" has to show the flat. The cut face is drawn as an inset
    // ellipse on one flank, with the seed cavity inside it, so the silhouette
    // still reads as the vegetable. The flesh stays cream whatever the palette
    // is - a blue interior reads as a plate, not a cut vegetable.
    const fx = cx + w * 0.2;
    const fy = cy - h * 0.02;
    const flesh = mixHex(c.paper, '#f2dfae', 0.62);
    addShape(shapes, ellipse(ax(fx), ay(fy), w * 0.21, h * 0.37, 0), shade(c.primary, -0.12), 'Cut skin ring');
    addShape(shapes, ellipse(ax(fx), ay(fy), w * 0.185, h * 0.33, 0), flesh, 'Cut face');
    addShape(shapes, ellipse(ax(fx), ay(fy + h * 0.02), w * 0.11, h * 0.19, 0), mixHex(flesh, '#e4c67f', 0.5), 'Seed cavity', 0.95);
    for (let index = 0; index < 6; index++) {
      addShape(shapes, ellipse(ax(fx + (rng() - 0.5) * w * 0.1), ay(fy + h * 0.02 + (rng() - 0.5) * h * 0.14), u * 0.016, u * 0.026, rng() * 1.2), mixHex(c.paper, '#fffaf0', 0.6), `Cut seed ${index + 1}`);
    }
    addStroke(shapes, `M${n(ax(fx))} ${n(ay(fy - h * 0.37))}V${n(ay(fy + h * 0.37))}`, ink, Math.max(1.2, u * 0.006), 'Cut edge', 0.4);
  }
  if (named('stained glass', 'stained-glass', 'leaded glass', 'cathedral window', 'glass mosaic', 'faceted') && !drawn(/Stained pane/i)) {
    // Faceted fan over the hero: wedges radiating from the body outward on both
    // sides, separated by leading. A rectangular grid reads as a window frame
    // pasted on the subject; the fan follows the wing it is meant to be.
    const glass = [mixHex(c.accent, '#2f6b52', 0.35), mixHex(c.primary, '#c94c5b', 0.4), mixHex(c.accent, '#d9ad3f', 0.45), mixHex(c.primary, '#2c8c99', 0.35), mixHex(c.paper, '#e8c34a', 0.4)];
    const facets = 5;
    for (const dir of [-1, 1]) {
      for (let index = 0; index < facets; index++) {
        const a0 = -0.95 + (index / facets) * 1.9;
        const a1 = -0.95 + ((index + 1) / facets) * 1.9;
        const r = (Math.min(w, h) / 2) * 1.05;
        const p = (ang: number, rad: number) => ({ x: ax(cx + Math.cos(ang) * rad * dir), y: ay(cy + Math.sin(ang) * rad * 0.9) });
        addShape(shapes, poly([p(0, r * 0.06), p(a0, r), p(a1, r)]), glass[(index + (dir > 0 ? 2 : 0)) % glass.length], `Stained pane ${dir > 0 ? 'right' : 'left'} ${index + 1}`, 0.5);
        addStroke(shapes, `M${n(ax(cx))} ${n(ay(cy))}L${n(ax(cx + Math.cos(a1) * r * dir))} ${n(ay(cy + Math.sin(a1) * r * 0.9))}`, ink, Math.max(1.2, u * 0.011), 'Glass leading', 0.75);
      }
    }
    addStroke(shapes, ellipse(ax(cx), ay(cy), w * 0.5, h * 0.47, 0), ink, Math.max(1.4, u * 0.014), 'Glass outline', 0.7);
  }
}

/**
 * A prompt that asks for a swarm, flock or herd wants a crowd, not one animal.
 * The hero is cloned at a fraction of its size onto a ring around itself, which
 * keeps the species detail of the rig instead of drawing generic dots.
 */
function addGroupCopies(shapes: VectorShape[], prompt: string, width: number, height: number, rng: Rng) {
  if (!keyword(prompt, ['swarm', 'swarming', 'flock', 'herd', 'brood', 'gaggle', 'migration', 'dozens', 'hundreds', 'thousands', 'cloud of', 'school of', 'pack of'])) return;
  if (shapes.some((shape) => /Swarm copy/i.test(shape.name ?? ''))) return;
  const box = heroBounds(shapes, 'Hero');
  if (!box) return;
  const hero = shapes.filter((shape) => /^Hero — /.test(shape.name ?? ''));
  if (hero.length < 3) return;
  // Only a living hero multiplies. "shepherd with a crook and flock" wants more
  // sheep, and cloning the herder instead turns one figure into a crowd.
  const heroNames = hero.map((shape) => shape.name ?? '').join(' ');
  if (/Figure /.test(heroNames) || !/(leg|wing|fin|antenna|tail|body|torso|head|beak|shell|paw|hoof|flipper|trunk|feeler)/i.test(heroNames)) return;
  const count = keyword(prompt, ['thousands', 'hundreds']) ? 9 : keyword(prompt, ['dozens', 'swarm', 'cloud of', 'school of']) ? 7 : 5;
  for (let index = 0; index < count; index++) {
    // A ring around the hero, not a random scatter with rejection: on a wide
    // hero the random search kept failing and a "swarm" came out as two insects.
    const angle = (index / count) * TAU + 0.4 + rng() * 0.3;
    const scale = 0.24 + rng() * 0.16;
    const px = Math.min(width * 0.9, Math.max(width * 0.1, box.cx + Math.cos(angle) * box.w * (0.85 + scale)));
    const py = Math.min(height * 0.9, Math.max(height * 0.1, box.cy + Math.sin(angle) * box.h * (0.85 + scale)));
    const tilt = (rng() - 0.5) * 0.9;
    for (const shape of hero) {
      const scaled = translatePath(scalePath(shape.d, scale, scale, box.cx, box.cy), px - box.cx, py - box.cy);
      shapes.push({ ...shape, d: rotatePath(scaled, tilt, px, py), name: `Swarm copy ${index + 1} ${shape.name ?? ''}`.trim(), opacity: Math.min(0.92, (shape.opacity ?? 1) * 0.9) });
    }
  }
}


/** Generic tree: trunk + elliptical canopy. */
function addTree(shapes: VectorShape[], cx: number, groundY: number, height: number, trunkFill: string, canopyFill: string) {
  const trunkW = height * 0.04;
  addShape(shapes, `M${n(cx - trunkW / 2)} ${n(groundY)}H${n(cx + trunkW / 2)}V${n(groundY - height * 0.6)}H${n(cx - trunkW / 2)}Z`, trunkFill, 'Trunk');
  addShape(shapes, ellipse(cx, groundY - height * 0.65, height * 0.2, height * 0.18), canopyFill, 'Canopy');
}

/** Flat-topped acacia (savanna). */
function addAcaciaTree(shapes: VectorShape[], cx: number, groundY: number, height: number, color: string) {
  const trunkW = height * 0.035;
  addShape(shapes, `M${n(cx - trunkW / 3)} ${n(groundY)}L${n(cx + trunkW / 3)} ${n(groundY)}L${n(cx + trunkW / 2)} ${n(groundY - height * 0.5)}L${n(cx - trunkW / 2)} ${n(groundY - height * 0.5)}Z`, mixHex(color, '#000000', 0.3), 'Acacia trunk');
  // Flat canopy
  addShape(shapes, ellipse(cx, groundY - height * 0.55, height * 0.28, height * 0.07), color, 'Acacia canopy');
}

/** Thick baobab with sparse crown. */
function addBaobabTree(shapes: VectorShape[], cx: number, groundY: number, height: number, color: string) {
  // Bulbous trunk
  addShape(shapes, poly([{ x: cx - height * 0.08, y: groundY }, { x: cx + height * 0.08, y: groundY }, { x: cx + height * 0.06, y: groundY - height * 0.4 }]), color, 'Baobab trunk base');
  addShape(shapes, poly([{ x: cx - height * 0.06, y: groundY - height * 0.4 }, { x: cx + height * 0.06, y: groundY - height * 0.4 }, { x: cx + height * 0.04, y: groundY - height * 0.55 }, { x: cx - height * 0.04, y: groundY - height * 0.55 }]), mixHex(color, '#000000', 0.2), 'Baobab upper trunk');
  // Sparse crown branches
  for (let br = 0; br < 4; br++) {
    const a = -Math.PI / 2 + (br - 1.5) * 0.4;
    addStroke(shapes, `M${n(cx + Math.cos(a) * height * 0.04)} ${n(groundY - height * 0.55)}L${n(cx + Math.cos(a) * height * 0.12)} ${n(groundY - height * 0.65)}`, color, Math.max(1.5, height * 0.003), 'Baobab branch', 0.5);
  }
}

/** Cherry blossom tree: thick trunk + pink cloud-like canopy. */
function addCherryBlossomTree(shapes: VectorShape[], cx: number, groundY: number, height: number, palette: string[], _rng: Rng) {
  const trunkFill = mixHex(palette[4] || palette[3], '#000000', 0.3);
  const bloomColor = palette[3];
  addShape(shapes, poly([{ x: cx - height * 0.05, y: groundY }, { x: cx + height * 0.05, y: groundY }, { x: cx + height * 0.04, y: groundY - height * 0.5 }]), trunkFill, 'Sakura trunk');
  // Cloud-like canopy made of overlapping ellipses
  const positions = [{ dx: 0, dy: -0.6 }, { dx: -0.1, dy: -0.55 }, { dx: 0.1, dy: -0.55 }, { dx: -0.06, dy: -0.65 }, { dx: 0.06, dy: -0.65 }, { dx: 0, dy: -0.7 }];
  for (const p of positions) {
    addShape(shapes, ellipse(cx + p.dx * height, groundY + p.dy * height, height * 0.14, height * 0.1), bloomColor, 'Bloom cloud', 0.7);
  }
}

/** Lotus flower: layered petals around center. */
function addLotus(shapes: VectorShape[], cx: number, cy: number, size: number, color: string, _rng: Rng, petalCount = 8) {
  for (let i = 0; i < petalCount; i++) {
    const angle = (i / petalCount) * TAU - Math.PI / 2;
    const px = cx + Math.cos(angle) * size * 0.15;
    const py = cy + Math.sin(angle) * size * 0.15;
    addShape(shapes, ellipse(px, py, size * 0.12, size * 0.04, angle), color, 'Lotus petal', 0.7);
  }
  addShape(shapes, circle(cx, cy, size * 0.05), mixHex(color, '#ffd700', 0.3), 'Lotus center');
}

/** Equilateral triangle at given rotation. */
function addTriangle(shapes: VectorShape[], cx: number, cy: number, size: number, fill: string, opacity = 0.6, rotation = 0) {
  const h = size * Math.sqrt(3) / 2;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const pts = [
    { x: 0, y: -h * 2 / 3 },
    { x: -size / 2, y: h / 3 },
    { x: size / 2, y: h / 3 },
  ].map((p) => ({
    x: cx + p.x * cos - p.y * sin,
    y: cy + p.x * sin + p.y * cos,
  }));
  addShape(shapes, poly(pts), fill, 'Triangle', opacity);
}

/** N-sided regular polygon centered at (cx, cy). */
function addPolygon(shapes: VectorShape[], cx: number, cy: number, radius: number, sides: number, fill: string, opacity = 0.5, rotation = 0) {
  const pts = Array.from({ length: sides }, (_, i) => {
    const angle = (i / sides) * TAU + rotation - Math.PI / 2;
    return { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius };
  });
  addShape(shapes, poly(pts), fill, 'Polygon', opacity);
}

/** Central Dara knot: interlaced star. */
function addDaraKnot(shapes: VectorShape[], cx: number, cy: number, r: number, ink: string) {
  // Star pattern with interlacing lines
  for (let arm = 0; arm < 8; arm++) {
    const a = (arm / 8) * TAU;
    addStroke(shapes, `M${n(cx + Math.cos(a) * r)} ${n(cy + Math.sin(a) * r)}L${n(cx + Math.cos(a + Math.PI / 4) * r * 0.5)} ${n(cy + Math.sin(a + Math.PI / 4) * r * 0.5)}`, ink, Math.max(1, r * 0.05), 'Knot line', 0.6);
  }
  addShape(shapes, circle(cx, cy, r * 0.15), ink, 'Knot center', 0.7);
}

/** Single small flower with petals and center. */
function addFlower(shapes: VectorShape[], cx: number, cy: number, size: number, color: string, _rng: Rng, petalCount = 5) {
  for (let i = 0; i < petalCount; i++) {
    const angle = (i / petalCount) * TAU;
    addShape(shapes, ellipse(cx + Math.cos(angle) * size * 0.5, cy + Math.sin(angle) * size * 0.5, size * 0.3, size * 0.15, angle), color, 'Petal', 0.7);
  }
  addShape(shapes, circle(cx, cy, size * 0.2), mixHex(color, '#ffd700', 0.3), 'Flower center');
  addStroke(shapes, `M${n(cx)} ${n(cy + size * 0.25)}V${n(cy + size * 0.6)}`, mixHex(color, '#006400', 0.5), Math.max(1, size * 0.03), 'Stem');
}

/** Diamond/rhombus shape. */
function diamond(cx: number, cy: number, w: number, h: number): string {
  return `M${n(cx)} ${n(cy - h)}L${n(cx + w)} ${n(cy)}L${n(cx)} ${n(cy + h)}L${n(cx - w)} ${n(cy)}Z`;
}

/** motif-to-draw lookup to check if a motif has a silhouette function. */
const motifsToDraw: Record<string, boolean> = {};
for (const m of Object.keys(SUBJECTS)) {
  motifsToDraw[m] = true;
}

/** motif-to-name lookup used by composer dispatch. */
const motifsToMotif: Record<string, Motif> = {};
for (const s of SUBJECTS) {
  motifsToMotif[s.motif] = s.motif;
}

/**
 * Separates shapes that would otherwise melt into their neighbours. Reference
 * flat artwork carries no uniform keyline: form reads from value steps, so only
 * a shape whose own tone sits too close to the plate behind it gets an edge,
 * and that edge is a darker version of its own colour rather than page ink.
 */
function outlineScene(
  shapes: VectorShape[],
  width: number,
  height: number,
  palette: string[],
  background: string | undefined,
): VectorShape[] {
  const plate = background || palette[1];
  const skip = /background|sky|water|sea|dune|hill|ridge|cloud|glow|halo|backdrop|shadow|texture|grain|frame|keyline|contour|nebula|light ray|rain|snow|fog|mist|sand|ground|floor|wall|rug|table|space|lunar|sun|plinth|orbit|band|wash/i;
  const minSide = Math.min(width, height);
  return shapes.map((shape) => {
    if (shape.noKeyline || !shape.fill || shape.fill === 'none' || shape.stroke) return shape;
    if ((shape.opacity ?? 1) < 0.85) return shape;
    if (skip.test(shape.name ?? '')) return shape;
    const box = pathBounds(shape.d);
    if (box.width < minSide * 0.02 || box.height < minSide * 0.02) return shape;
    if (contrastRatio(shape.fill, plate) >= 1.9) return shape;
    return { ...shape, stroke: mixHex(shape.fill, '#0d100e', 0.42), strokeWidth: Math.max(1.2, minSide * 0.0026) };
  });
}

/**
 * Drops the hero onto the surface it is meant to stand on. Subject builders
 * place a body around a centre, so the feet of a four-legged animal often sit
 * a tenth of the canvas above the ground band and the whole subject reads as
 * floating. The lowest inked edge of the hero is moved to the floor line.
 */
function settleOnGround(shapes: VectorShape[], label: string, floorY: number, height = 0): void {
  const parts = shapes.filter((shape) => (shape.name ?? '').startsWith(label) && !/shadow/i.test(shape.name ?? ''));
  if (!parts.length) return;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const part of parts) {
    if (/NaN|Infinity/.test(part.d)) continue;
    const box = pathBounds(part.d);
    if (!Number.isFinite(box.x) || !box.width) continue;
    minX = Math.min(minX, box.x);
    maxX = Math.max(maxX, box.x + box.width);
    minY = Math.min(minY, box.y);
    maxY = Math.max(maxY, box.y + box.height);
  }
  if (!Number.isFinite(maxY) || maxX <= minX || floorY <= minY) return;
  const dy = floorY - maxY;
  // A hero taller than the space above the ground line used to be shoved off
  // the top of the page. Shrink it into the frame instead of losing the head.
  const room = floorY - height * 0.04;
  if (height > 0 && maxY - minY > room && room > height * 0.25) {
    const factor = Math.max(0.55, room / (maxY - minY));
    const pivotX = (minX + maxX) / 2;
    for (const part of parts) part.d = scalePath(part.d, factor, factor, pivotX, maxY);
    const box = Math.max(...parts.map((part) => pathBounds(part.d).y + pathBounds(part.d).height));
    for (const part of parts) part.d = translatePath(part.d, 0, floorY - box);
    return;
  }
  if (Math.abs(dy) < 2) return;
  for (const part of parts) part.d = translatePath(part.d, 0, dy);
}

/** The top edge of the widest ground plate, which is where the hero stands. */
function groundLine(shapes: VectorShape[], width: number, height: number): number | undefined {
  let best = 0;
  let floorY: number | undefined;
  for (const shape of shapes) {
    if (!/ground|floor|sand|street|snow|valley|meadow|field|bank|lunar|veranda|deck|path/i.test(shape.name ?? '')) continue;
    if (!shape.fill || (shape.opacity ?? 1) < 0.6) continue;
    const box = pathBounds(shape.d);
    if (!Number.isFinite(box.x) || box.width < width * 0.55) continue;
    // Only the lower part of the page can be ground. A sea or ocean "floor"
    // plate covers the whole canvas, and using its top edge as the ground line
    // lifted the hero off the page.
    if (box.y < height * 0.3 || box.y + box.height < height * 0.55 || box.height > height * 0.75) continue;
    if (box.width <= best) continue;
    best = box.width;
    floorY = box.y + Math.min(height * 0.05, box.height * 0.35);
  }
  return floorY;
}

function addSupportingMotifs(
  shapes: VectorShape[],
  motifs: Motif[],
  hero: Motif,
  spots: { x: number; y: number; size: number }[],
  palette: string[],
  rng: Rng,
) {
  // A second human beside the hero reads as an unrelated bystander, so the
  // legacy figure motifs are dropped once the parametric person carries the scene.
  const FIGURE_MOTIFS = new Set<string>(['person', 'skier', 'chef', 'viking', 'knight', 'pirate', 'samurai', 'wizard', 'mermaid', 'centaur', 'climber', 'face']);
  const supporting = motifs
    .filter((motif) => motif !== hero && motif !== 'abstract' && !(hero === 'person' && FIGURE_MOTIFS.has(motif)))
    .slice(0, spots.length);
  supporting.forEach((motif, index) => {
    addSubject(shapes, motif, spots[index].x, spots[index].y, spots[index].size, palette, rng, `Detail: ${motif}`);
  });
}

function addKeywordProps(
  shapes: VectorShape[],
  prompt: string,
  setting: StorySetting,
  width: number,
  height: number,
  c: SceneColours,
  palette: string[],
  rng: Rng,
) {
  const s = Math.min(width, height);
  const hero = motifFor(prompt);
  if (keyword(prompt, ['coffee', 'espresso', 'barista', 'roast', 'cafe', 'tea', 'teacup']) && hero !== 'coffee' && hero !== 'teapot') {
    addSubject(shapes, 'coffee', width * 0.72, height * 0.7, s * 0.13, palette, rng, 'Coffee cup');
    for (let steam = 0; steam < 2; steam++) {
      addStroke(shapes, `M${n(width * (0.7 + steam * 0.04))} ${n(height * 0.64)}C${n(width * (0.68 + steam * 0.04))} ${n(height * 0.6)} ${n(width * (0.73 + steam * 0.04))} ${n(height * 0.58)} ${n(width * (0.71 + steam * 0.04))} ${n(height * 0.54)}`, c.paper, Math.max(1.5, s * 0.004), 'Steam', 0.45);
    }
  }
  if (keyword(prompt, ['bakery', 'bread', 'sourdough', 'croissant', 'pastry', 'wheat', 'bake'])) {
    if (hero !== 'croissant') addSubject(shapes, 'croissant', width * 0.73, height * 0.69, s * 0.15, palette, rng, 'Croissant');
    if (hero !== 'wheat') addSubject(shapes, 'wheat', width * 0.24, height * 0.76, s * 0.14, palette, rng, 'Wheat');
  }
  if (keyword(prompt, ['honey', 'bee', 'honeycomb', 'beekeeping'])) {
    if (hero !== 'jar') addSubject(shapes, 'jar', width * 0.73, height * 0.68, s * 0.17, palette, rng, 'Honey jar');
    for (let bee = 0; bee < 3; bee++) {
      addSubject(shapes, 'bee', width * (0.28 + bee * 0.19), height * (0.28 + (bee % 2) * 0.12), s * (0.045 + bee * 0.008), palette, rng, 'Honey bee');
    }
  }
  if (keyword(prompt, ['robot', 'android', 'automation'])) {
    const potX = width * 0.72;
    const potY = height * 0.74;
    addShape(shapes, rounded(potX - s * 0.07, potY - s * 0.07, s * 0.14, s * 0.13, s * 0.02), c.primary, 'Plant pot');
    addShape(shapes, rounded(potX - s * 0.075, potY - s * 0.09, s * 0.15, s * 0.04, s * 0.012), c.deep, 'Plant pot rim');
    for (let leafIndex = 0; leafIndex < 7; leafIndex++) {
      const angle = -1.5 + leafIndex * 0.42;
      addShape(shapes, leaf(potX + Math.cos(angle) * s * 0.06, potY - s * 0.1 + Math.sin(angle) * s * 0.045, s * 0.12, s * 0.042, angle), leafIndex % 2 ? c.secondary : c.accent, 'Potted plant');
    }
    addStroke(shapes, `M${n(potX)} ${n(potY - s * 0.08)}V${n(potY - s * 0.2)}`, c.ground2, Math.max(2, s * 0.005), 'Plant stem', 0.8);
    for (let drop = 0; drop < 3; drop++) {
      addShape(shapes, ellipse(width * (0.6 + drop * 0.025), height * (0.62 + drop * 0.03), s * 0.007, s * 0.013), c.accent, 'Water drop', 0.8);
    }
  }
  if (keyword(prompt, ['book', 'reading', 'library', 'bookshop', 'journal', 'notebook']) && setting === 'interior') {
    for (let book = 0; book < 3; book++) {
      addShape(shapes, rounded(width * 0.7, height * 0.71 - book * height * 0.028, s * 0.13, s * 0.024, s * 0.006), [c.accent, c.primary, c.secondary][book % 3], 'Book stack');
    }
  }
  if (keyword(prompt, ['market', 'farmer', 'vegetable', 'carrot', 'harvest', 'produce'])) {
    if (hero !== 'basket') addSubject(shapes, 'basket', width * 0.71, height * 0.72, s * 0.17, palette, rng, 'Market basket');
    if (hero !== 'carrot') {
      addSubject(shapes, 'carrot', width * 0.31, height * 0.76, s * 0.12, palette, rng, 'Carrot');
      addSubject(shapes, 'carrot', width * 0.38, height * 0.73, s * 0.1, palette, rng, 'Carrot');
    }
    addShape(shapes, circle(width * 0.64, height * 0.72, s * 0.025), c.accent, 'Tomato');
    addShape(shapes, circle(width * 0.68, height * 0.75, s * 0.022), c.primary, 'Produce');
  }
  if (keyword(prompt, ['wedding', 'peony', 'floral crest', 'bouquet', 'romance']) && setting !== 'interior') {
    for (let bloom = 0; bloom < 5; bloom++) {
      const angle = Math.PI + (bloom / 4) * Math.PI;
      addSubject(shapes, 'flower', width * 0.5 + Math.cos(angle) * s * 0.3, height * 0.46 + Math.sin(angle) * s * 0.24, s * 0.12, palette, rng, 'Floral arch');
    }
    addStroke(shapes, `M${n(width * 0.22)} ${n(height * 0.72)}C${n(width * 0.28)} ${n(height * 0.36)} ${n(width * 0.72)} ${n(height * 0.36)} ${n(width * 0.78)} ${n(height * 0.72)}`, c.secondary, Math.max(2, s * 0.008), 'Floral arch stem', 0.75);
  }
  if (keyword(prompt, ['snow', 'winter', 'frost']) && setting !== 'underwater') {
    // Snow falls over a warm palette, so the land itself is frosted: hills,
    // ridges and canopies drift toward the blue-white of a winter field while
    // the subject keeps its own colour.
    for (const shape of shapes) {
      if (!/^(Hill|Ridge|Distant ridge|Rolling hill|Ground band|Foreground band|Meadow|Field|Bank|Slope|Canopy|Pine |Tree crown|Tree shade)/i.test(shape.name ?? '')) continue;
      if (shape.fill && shape.fill !== 'none') shape.fill = mixHex(shape.fill, '#cfe0ea', 0.62);
    }
    addShape(
      shapes,
      `M0 ${n(height * 0.9)}C${n(width * 0.26)} ${n(height * 0.855)} ${n(width * 0.62)} ${n(height * 0.94)} ${n(width)} ${n(height * 0.88)}V${n(height)}H0Z`,
      mixHex('#eef4f6', c.paper, 0.3),
      'Snow drift',
      0.95
    );
    for (let flake = 0; flake < 24; flake++) {
      const x = rng() * width;
      const y = rng() * height * 0.8;
      const r = s * (0.003 + rng() * 0.006);
      addShape(shapes, star(x, y, r * 2.2, r, 6), c.paper, 'Snowflake', 0.45 + rng() * 0.4);
    }
  }
  if (keyword(prompt, ['rain', 'rainy', 'storm', 'drizzle'])) {
    for (let drop = 0; drop < 30; drop++) {
      const x = rng() * width;
      const y = rng() * height * 0.78;
      const len = s * (0.018 + rng() * 0.025);
      addStroke(shapes, `M${n(x)} ${n(y)}L${n(x - len * 0.35)} ${n(y + len)}`, c.paper, Math.max(1, s * 0.0016), 'Rain', 0.35 + rng() * 0.25);
    }
  }
  if (keyword(prompt, ['ocean', 'sea', 'whale', 'fish', 'koi', 'reef', 'underwater']) && setting !== 'interior') {
    addBubbles(shapes, width, height, c, rng, 12);
    for (let weed = 0; weed < 4; weed++) {
      const x = width * (0.12 + weed * 0.24);
      addStroke(shapes, `M${n(x)} ${n(height * 0.96)}C${n(x - width * 0.03)} ${n(height * 0.82)} ${n(x + width * 0.035)} ${n(height * 0.72)} ${n(x - width * 0.01)} ${n(height * 0.6)}`, c.ground2, Math.max(3, s * 0.012), 'Seaweed', 0.8);
    }
  }
}

function composeStoryVector(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  detail: number,
  background: string | undefined,
  seed: number,
): VectorDoc {
  heroCanvas = Math.min(width, height);
  const setting = storySetting(prompt);
  const c = sceneColours(prompt, palette, background);
  const motifs = motifsFor(prompt);
  const hero = motifFor(prompt);
  const size = Math.min(width, height);
  const shapes: VectorShape[] = [];
  if (background) addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, background, 'Background');
  const rider = keyword(prompt, ['riding', 'rider', 'astronaut', 'cowboy', 'jockey', 'knight']);

  if (setting === 'space') {
    // As in the studio branch below, the paper rectangle is already this exact
    // canvas-sized path, so recolouring avoids a hidden duplicate element.
    const spaceRect = shapes.find((s) => s.name === 'Background');
    if (spaceRect) spaceRect.fill = c.sky;
    else addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, c.sky, 'Space background');
    for (let nebula = 0; nebula < 3; nebula++) {
      addShape(shapes, ellipse(width * (0.22 + nebula * 0.28), height * (0.24 + nebula * 0.14), width * (0.22 + nebula * 0.04), height * (0.09 + nebula * 0.02), -0.2 + nebula * 0.18), nebula % 2 ? c.secondary : c.primary, 'Nebula', 0.14);
    }
    addStars(shapes, width, height, c, rng, Math.round(56 + detail * 24));
    addMoon(shapes, width * 0.18, height * 0.18, size * 0.055, c);
    addPlanet(shapes, width * 0.8, height * 0.24, size * 0.085, c, true);
    addComet(shapes, width * 0.16, height * 0.13, size * 0.035, c);
    for (let orbit = 0; orbit < 3; orbit++) {
      addStroke(shapes, ellipse(width * 0.5, height * 0.55, size * (0.34 + orbit * 0.1), size * (0.1 + orbit * 0.035), -0.3 + orbit * 0.2), c.accent, Math.max(1, size * 0.002), 'Orbit', 0.28);
    }
    if (keyword(prompt, ['astronaut', 'lunar', 'moon surface', 'planet surface'])) {
      addShape(shapes, `M0 ${n(height * 0.82)}C${n(width * 0.24)} ${n(height * 0.75)} ${n(width * 0.68)} ${n(height * 0.9)} ${n(width)} ${n(height * 0.8)}V${n(height)}H0Z`, c.deep, 'Lunar ground');
      for (let crater = 0; crater < 4; crater++) {
        addShape(shapes, ellipse(width * (0.16 + crater * 0.22), height * (0.9 + (crater % 2) * 0.03), size * 0.06, size * 0.018), c.ink, 'Crater', 0.25);
      }
    }
    addShadow(shapes, width * 0.5, height * 0.78, size * 0.3, c);
    heroSubject(shapes, prompt, hero, width * 0.5, height * 0.55, size * (hero === 'horse' ? 0.37 : 0.33), palette, rng, 'Hero', rider);
    addSupportingMotifs(shapes, motifs, hero, [{ x: width * 0.22, y: height * 0.7, size: size * 0.13 }, { x: width * 0.78, y: height * 0.68, size: size * 0.11 }], palette, rng);
    addKeywordProps(shapes, prompt, setting, width, height, c, palette, rng);
  } else if (setting === 'underwater') {
    addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, c.sky, 'Water background');
    addShape(shapes, `M0 ${n(height * 0.08)}H${n(width)}V${n(height * 0.58)}H0Z`, c.deep, 'Deep water', 0.72);
    for (let ray = 0; ray < 5; ray++) {
      const x = width * (0.12 + ray * 0.2);
      addShape(shapes, poly([{ x: x - width * 0.04, y: 0 }, { x: x + width * 0.04, y: 0 }, { x: x + width * 0.16, y: height * 0.76 }, { x: x - width * 0.02, y: height * 0.76 }]), c.paper, 'Light ray', 0.08);
    }
    addShape(shapes, `M0 ${n(height * 0.86)}C${n(width * 0.24)} ${n(height * 0.79)} ${n(width * 0.7)} ${n(height * 0.92)} ${n(width)} ${n(height * 0.84)}V${n(height)}H0Z`, c.ground2, 'Sand');
    for (let stone = 0; stone < 5; stone++) {
      addShape(shapes, ellipse(width * (0.1 + stone * 0.2), height * (0.93 + (stone % 2) * 0.025), size * 0.045, size * 0.014), c.primary, 'Sea stone', 0.65);
    }
    for (let coral = 0; coral < 3; coral++) {
      addSubject(shapes, 'coral', width * (0.14 + coral * 0.34), height * (0.86 + (coral % 2) * 0.04), size * 0.13, palette, rng, 'Coral');
    }
    // Kelp gives the water column a foreground to read depth against.
    for (let kelp = 0; kelp < 4; kelp++) {
      const x = width * (0.08 + kelp * 0.27);
      addStroke(shapes, `M${n(x)} ${n(height * 0.96)}C${n(x - size * 0.06)} ${n(height * 0.82)} ${n(x + size * 0.06)} ${n(height * 0.7)} ${n(x - size * 0.02)} ${n(height * 0.58)}`, mixHex(c.deep, '#86d3b4', 0.55), Math.max(2.6, size * 0.014), `Kelp ${kelp + 1}`, 0.7);
    }
    addBubbles(shapes, width, height, c, rng, 18);
    addShadow(shapes, width * 0.5, height * 0.8, size * 0.3, c);
    heroSubject(shapes, prompt, hero, width * 0.5, height * 0.48, size * 0.42, palette, rng, 'Hero');
    addSupportingMotifs(shapes, motifs, hero, [{ x: width * 0.2, y: height * 0.38, size: size * 0.13 }, { x: width * 0.8, y: height * 0.62, size: size * 0.12 }], palette, rng);
    addKeywordProps(shapes, prompt, setting, width, height, c, palette, rng);
  } else if (setting === 'interior') {
    addInteriorRoom(shapes, width, height, c, prompt);
    addShadow(shapes, width * 0.52, height * 0.81, size * 0.3, c);
    if (hero === 'armchair') {
      heroSubject(shapes, prompt, hero, width * 0.52, height * 0.69, size * 0.38, palette, rng, 'Armchair');
    } else if (hero === 'robot') {
      heroSubject(shapes, prompt, hero, width * 0.48, height * 0.68, size * 0.32, palette, rng, 'Hero');
    } else if (['coffee', 'teapot', 'plate', 'jar', 'croissant', 'glass'].includes(hero)) {
      heroSubject(shapes, prompt, hero, width * 0.52, height * 0.73, size * 0.18, palette, rng, 'Hero');
    } else {
      heroSubject(shapes, prompt, hero, width * 0.52, height * 0.69, size * 0.29, palette, rng, 'Hero');
    }
    addSupportingMotifs(shapes, motifs, hero, [{ x: width * 0.2, y: height * 0.78, size: size * 0.12 }, { x: width * 0.82, y: height * 0.78, size: size * 0.1 }], palette, rng);
    addKeywordProps(shapes, prompt, setting, width, height, c, palette, rng);
  } else if (setting === 'city') {
    addShape(shapes, `M0 0H${n(width)}V${n(height * 0.7)}H0Z`, c.sky, 'City sky');
    addSun(shapes, width * 0.78, height * 0.16, size * 0.07, c, 0);
    addClouds(shapes, width, height, c, rng, 2);
    addSkyline(shapes, width, height, height * 0.7, c, rng);
    addShape(shapes, `M0 ${n(height * 0.7)}H${n(width)}V${n(height)}H0Z`, c.ground, 'Street');
    addShape(shapes, `M0 ${n(height * 0.7)}H${n(width)}V${n(height * 0.72)}H0Z`, c.deep, 'Curb');
    for (let line = 0; line < 4; line++) {
      addShape(shapes, rounded(width * (0.06 + line * 0.24), height * 0.86, width * 0.1, height * 0.012, height * 0.006), c.soft, 'Road marking', 0.45);
    }
    if (keyword(prompt, ['bookshop', 'bookstore', 'shop', 'storefront', 'bakery', 'cafe', 'coffee'])) {
      addStorefront(shapes, width * 0.5, height * 0.69, width * 0.36, height * 0.3, c, prompt);
    } else {
      addStorefront(shapes, width * 0.5, height * 0.69, width * 0.3, height * 0.26, c, prompt);
    }
    if (keyword(prompt, ['rain', 'rainy', 'storm'])) {
      for (let drop = 0; drop < 34; drop++) {
        const x = rng() * width;
        const y = rng() * height * 0.76;
        const len = size * (0.018 + rng() * 0.03);
        addStroke(shapes, `M${n(x)} ${n(y)}L${n(x - len * 0.3)} ${n(y + len)}`, c.paper, Math.max(1, size * 0.0015), 'Rain', 0.35 + rng() * 0.2);
      }
    }
    addShadow(shapes, width * 0.5, height * 0.9, size * 0.25, c);
    if (hero === 'bicycle' || hero === 'car' || hero === 'truck') {
      heroSubject(shapes, prompt, hero, width * 0.56, height * 0.82, size * 0.22, palette, rng, 'Hero');
    } else if (hero === 'book' && keyword(prompt, ['bookshop', 'bookstore'])) {
      heroSubject(shapes, prompt, hero, width * 0.68, height * 0.66, size * 0.13, palette, rng, 'Book in window');
    } else {
      heroSubject(shapes, prompt, hero, width * 0.56, height * 0.7, size * 0.22, palette, rng, 'Hero');
    }
    addSupportingMotifs(shapes, motifs, hero, [{ x: width * 0.23, y: height * 0.84, size: size * 0.12 }, { x: width * 0.8, y: height * 0.82, size: size * 0.1 }], palette, rng);
    addKeywordProps(shapes, prompt, setting, width, height, c, palette, rng);
  } else if (setting === 'cabin') {
    addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, c.sky, 'Night sky');
    addStars(shapes, width, height, c, rng, 40, 0.62);
    addMoon(shapes, width * 0.78, height * 0.17, size * 0.075, c);
    addMountainRange(shapes, width, height * 0.58, height * 0.22, c.mid, rng, 'Mountain ridge', c.soft);
    addPineForest(shapes, width, height, height * 0.72, c, rng, 7, c.paper);
    addShape(shapes, `M0 ${n(height * 0.72)}C${n(width * 0.2)} ${n(height * 0.68)} ${n(width * 0.72)} ${n(height * 0.76)} ${n(width)} ${n(height * 0.7)}V${n(height)}H0Z`, c.paper, 'Snow ground');
    addCabin(shapes, width * 0.45, height * 0.74, width * 0.36, height * 0.32, c, true);
    if (hero !== 'house' && hero !== 'abstract') {
      addShadow(shapes, width * 0.74, height * 0.82, size * 0.16, c);
      heroSubject(shapes, prompt, hero, width * 0.74, height * 0.76, size * 0.2, palette, rng, 'Hero');
    }
    addSupportingMotifs(shapes, motifs, hero, [{ x: width * 0.82, y: height * 0.6, size: size * 0.12 }, { x: width * 0.18, y: height * 0.82, size: size * 0.1 }], palette, rng);
    addKeywordProps(shapes, prompt, setting, width, height, c, palette, rng);
  } else if (setting === 'coast') {
    addShape(shapes, `M0 0H${n(width)}V${n(height * 0.62)}H0Z`, c.sky, 'Coastal sky');
    addSun(shapes, width * 0.78, height * 0.17, size * 0.085, c, 0);
    addClouds(shapes, width, height, c, rng, 2);
    addBirds(shapes, width, height, c, 4);
    addWater(shapes, width, height, height * 0.58, c, rng);
    // A rocky headland gives the lighthouse a believable footing instead of
    // floating it on the waterline.
    addShape(shapes, `M0 ${n(height * 0.56)}H${n(width * 0.3)}C${n(width * 0.26)} ${n(height * 0.7)} ${n(width * 0.3)} ${n(height * 0.82)} ${n(width * 0.22)} ${n(height)}H0Z`, c.deep, 'Cliff');
    addShape(shapes, `M0 ${n(height * 0.58)}H${n(width * 0.26)}C${n(width * 0.22)} ${n(height * 0.68)} ${n(width * 0.24)} ${n(height * 0.8)} ${n(width * 0.17)} ${n(height)}H0Z`, c.primary, 'Cliff face', 0.7);
    for (let rock = 0; rock < 4; rock++) {
      addShape(shapes, ellipse(width * (0.05 + rock * 0.05), height * (0.78 + (rock % 2) * 0.08), size * 0.05, size * 0.016), c.ink, 'Rock', 0.25);
    }
    const lighthouse = keyword(prompt, ['lighthouse', 'beacon', 'coast guard']);
    if (lighthouse || hero === 'lighthouse') {
      addSubject(shapes, 'lighthouse', width * 0.14, height * 0.47, size * 0.28, palette, rng, 'Lighthouse');
    } else {
      addSubject(shapes, 'palm', width * 0.14, height * 0.56, size * 0.2, palette, rng, 'Palm');
    }
    const whale = keyword(prompt, ['whale', 'humpback', 'orca', 'sea creature']) || hero === 'whale' || hero === 'fish';
    if (whale) {
      addShape(shapes, ellipse(width * 0.66, height * 0.77, size * 0.26, size * 0.04), c.paper, 'Water line', 0.24);
      addSubject(shapes, hero === 'fish' ? 'fish' : 'whale', width * 0.66, height * 0.73, size * 0.3, palette, rng, 'Whale');
      for (let splash = 0; splash < 7; splash++) {
        const angle = Math.PI * (0.15 + splash * 0.1);
        const sx = width * 0.66 + Math.cos(angle) * size * 0.3;
        const sy = height * 0.72 + Math.sin(angle) * size * 0.06;
        addStroke(shapes, `M${n(sx)} ${n(sy)}C${n(sx - size * 0.02)} ${n(sy - size * 0.05)} ${n(sx + size * 0.03)} ${n(sy - size * 0.08)} ${n(sx + size * 0.01)} ${n(sy - size * 0.12)}`, c.paper, Math.max(1.5, size * 0.003), 'Splash', 0.6);
      }
      addShape(shapes, `M${n(width * 0.38)} ${n(height * 0.81)}C${n(width * 0.5)} ${n(height * 0.79)} ${n(width * 0.62)} ${n(height * 0.84)} ${n(width * 0.76)} ${n(height * 0.81)}C${n(width * 0.66)} ${n(height * 0.88)} ${n(width * 0.48)} ${n(height * 0.88)} ${n(width * 0.38)} ${n(height * 0.81)}Z`, c.soft, 'Wake', 0.5);
    } else {
      addShadow(shapes, width * 0.62, height * 0.74, size * 0.26, c);
      heroSubject(shapes, prompt, hero, width * 0.62, height * 0.66, size * 0.3, palette, rng, 'Hero');
    }
    addShape(shapes, `M0 ${n(height * 0.86)}C${n(width * 0.26)} ${n(height * 0.82)} ${n(width * 0.62)} ${n(height * 0.9)} ${n(width)} ${n(height * 0.84)}V${n(height)}H0Z`, c.soft, 'Sand');
    for (let shell = 0; shell < 5; shell++) {
      addShape(shapes, ellipse(width * (0.3 + shell * 0.14), height * (0.92 + (shell % 2) * 0.02), size * 0.018, size * 0.009, -0.3), c.accent, 'Shell', 0.7);
    }
    addSubject(shapes, 'boat', width * 0.84, height * 0.64, size * 0.12, palette, rng, 'Sailboat');
    addSupportingMotifs(shapes, motifs.filter((entry) => entry !== 'lighthouse' && entry !== 'whale' && entry !== 'palm'), hero, [{ x: width * 0.82, y: height * 0.84, size: size * 0.09 }, { x: width * 0.44, y: height * 0.9, size: size * 0.08 }], palette, rng);
    addKeywordProps(shapes, prompt, setting, width, height, c, palette, rng);
  } else if (setting === 'desert') {
    addShape(shapes, `M0 0H${n(width)}V${n(height * 0.68)}H0Z`, c.sky, 'Desert sky');
    addSun(shapes, width * 0.72, height * 0.2, size * 0.1, c, 12);
    addClouds(shapes, width, height, c, rng, 1);
    for (let dune = 0; dune < 3; dune++) {
      const y = height * (0.58 + dune * 0.09);
      addShape(shapes, `M0 ${n(y)}C${n(width * 0.2)} ${n(y - height * 0.05)} ${n(width * 0.38)} ${n(y + height * 0.02)} ${n(width * 0.58)} ${n(y - height * 0.015)}C${n(width * 0.76)} ${n(y - height * 0.045)} ${n(width * 0.9)} ${n(y + height * 0.02)} ${n(width)} ${n(y - height * 0.01)}V${n(height)}H0Z`, dune === 0 ? c.soft : dune === 1 ? c.accent : c.primary, `Dune ${dune + 1}`, dune === 0 ? 0.7 : 1);
    }
    for (let ridge = 0; ridge < 6; ridge++) {
      const y = height * (0.68 + ridge * 0.045);
      addStroke(shapes, `M0 ${n(y)}C${n(width * 0.24)} ${n(y - height * 0.018)} ${n(width * 0.48)} ${n(y + height * 0.015)} ${n(width * 0.68)} ${n(y - height * 0.008)}C${n(width * 0.82)} ${n(y - height * 0.02)} ${n(width * 0.92)} ${n(y + height * 0.014)} ${n(width)} ${n(y)}`, c.deep, Math.max(1, size * 0.0015), 'Dune ridge', 0.35);
    }
    addSubject(shapes, 'cactus', width * 0.18, height * 0.68, size * 0.22, palette, rng, 'Cactus');
    addSubject(shapes, 'cactus', width * 0.83, height * 0.74, size * 0.14, palette, rng, 'Cactus');
    addShape(shapes, ellipse(width * 0.52, height * 0.81, size * 0.3, size * 0.065), c.soft, 'Sand light', 0.32);
    addShadow(shapes, width * 0.52, height * 0.79, size * 0.28, c);
    heroSubject(shapes, prompt, hero, width * 0.52, height * 0.66, size * 0.32, palette, rng, 'Hero');
    addSupportingMotifs(shapes, motifs, hero, [{ x: width * 0.34, y: height * 0.8, size: size * 0.11 }, { x: width * 0.7, y: height * 0.8, size: size * 0.1 }], palette, rng);
    addKeywordProps(shapes, prompt, setting, width, height, c, palette, rng);
  } else if (setting === 'forest') {
    addShape(shapes, `M0 0H${n(width)}V${n(height * 0.7)}H0Z`, c.sky, 'Forest sky');
    if (c.night) addStars(shapes, width, height, c, rng, 34, 0.58);
    addSun(shapes, width * 0.76, height * 0.18, size * 0.08, c, 0);
    addClouds(shapes, width, height, c, rng, 2);
    addMountainRange(shapes, width, height * 0.56, height * 0.18, c.mid, rng, 'Distant ridge');
    addPineForest(shapes, width, height, height * 0.72, c, rng, 9);
    addHills(shapes, width, height, 0.66, c, rng);
    for (let tree = 0; tree < 3; tree++) {
      // Canopies stay in one hue family: value variation reads as a wood of
      // the same species, while a second hue turns them into random lollipops.
      const canopy = mixHex(c.primary, c.deep, tree === 1 ? 0.35 : 0);
      addRoundTree(shapes, width * (0.16 + tree * 0.34), height * 0.82, size * (0.22 + tree * 0.03), canopy, mixHex(canopy, c.paper, 0.26), c.ink);
    }
    addShape(shapes, ellipse(width * 0.5, height * 0.84, size * 0.32, size * 0.075), c.paper, 'Meadow light', 0.14);
    addShape(shapes, ellipse(width * 0.34, height * 0.87, size * 0.18, size * 0.04), c.soft, 'Meadow light', 0.12);
    addShadow(shapes, width * 0.5, height * 0.82, size * 0.28, c);
    heroSubject(shapes, prompt, hero, width * 0.5, height * 0.68, size * 0.38, palette, rng, 'Hero', rider);
    addMushrooms(shapes, width, height, c, rng, 4);
    addFlowers(shapes, width, height, c, rng, 8, 0.94, true);
    addGrass(shapes, width, height, c, rng, 22);
    addSupportingMotifs(shapes, motifs, hero, [{ x: width * 0.24, y: height * 0.48, size: size * 0.1 }, { x: width * 0.8, y: height * 0.5, size: size * 0.09 }], palette, rng);
    addKeywordProps(shapes, prompt, setting, width, height, c, palette, rng);
  } else if (setting === 'mountain') {
    addShape(shapes, `M0 0H${n(width)}V${n(height * 0.72)}H0Z`, c.sky, 'Mountain sky');
    addSun(shapes, width * 0.74, height * 0.18, size * 0.09, c, 8);
    addClouds(shapes, width, height, c, rng, 2);
    addBirds(shapes, width, height, c, 3);
    addMountainRange(shapes, width, height * 0.64, height * 0.34, c.soft, rng, 'Far range', c.paper);
    addMountainRange(shapes, width, height * 0.72, height * 0.27, c.primary, rng, 'Mid range', c.paper);
    addMountainRange(shapes, width, height * 0.8, height * 0.18, c.deep, rng, 'Near range');
    addPineForest(shapes, width, height, height * 0.86, c, rng, 6);
    addShape(shapes, `M0 ${n(height * 0.82)}C${n(width * 0.26)} ${n(height * 0.78)} ${n(width * 0.68)} ${n(height * 0.88)} ${n(width)} ${n(height * 0.82)}V${n(height)}H0Z`, c.ground, 'Valley floor');
    // "Mountains with a lake" is a landscape, not a peak with a pond-shaped
    // badge dropped in front of it: the water fills the valley and mirrors the
    // ridges that stand behind it.
    const valleyWater = keyword(prompt, ['lake', 'pond', 'reservoir', 'water', 'reflection']);
    if (valleyWater) {
      addShape(shapes, ellipse(width * 0.5, height * 0.885, size * 0.36, size * 0.11), mixHex(c.ground, c.ink, 0.22), 'Lake shore');
      addShape(shapes, ellipse(width * 0.5, height * 0.878, size * 0.32, size * 0.084), mixHex(mixHex(c.sky, c.sky2, 0.55), '#3d7f9f', 0.5), 'Lake water');
      [[-0.16, 0.12], [0.08, 0.1], [0.22, 0.07]].forEach(([off, half], index) =>
        addShape(shapes, poly([
          { x: width * (0.5 + off), y: height * 0.845 },
          { x: width * (0.5 + off - half), y: height * (0.845 + 0.05 + index * 0.006) },
          { x: width * (0.5 + off + half), y: height * (0.845 + 0.05 + index * 0.006) },
        ]), c.paper, `Peak reflection ${index + 1}`, 0.3)
      );
      addShape(shapes, ellipse(width * 0.44, height * 0.862, size * 0.15, size * 0.022), mixHex(c.sky2, '#ffffff', 0.68), 'Lake glint', 0.6);
      for (let index = 0; index < 3; index++)
        addStroke(shapes, `M${n(width * (0.3 + index * 0.06))} ${n(height * (0.89 + index * 0.016))}L${n(width * (0.7 - index * 0.06))} ${n(height * (0.89 + index * 0.016))}`, mixHex(c.sky, '#ffffff', 0.7), Math.max(1.6, size * 0.004), `Water line ${index + 1}`, 0.5);
    } else addShadow(shapes, width * 0.5, height * 0.86, size * 0.25, c);
    if (hero !== 'mountain' && !valleyWater) heroSubject(shapes, prompt, hero, width * 0.5, height * 0.76, size * 0.24, palette, rng, 'Hero', rider);
    addSupportingMotifs(shapes, motifs, hero, [{ x: width * 0.24, y: height * 0.82, size: size * 0.1 }, { x: width * 0.78, y: height * 0.82, size: size * 0.09 }], palette, rng);
    addKeywordProps(shapes, prompt, setting, width, height, c, palette, rng);
  } else if (setting === 'garden') {
    addShape(shapes, `M0 0H${n(width)}V${n(height * 0.72)}H0Z`, c.sky, 'Garden sky');
    addSun(shapes, width * 0.78, height * 0.16, size * 0.075, c, 10);
    addClouds(shapes, width, height, c, rng, 2);
    addShape(shapes, `M0 ${n(height * 0.6)}C${n(width * 0.2)} ${n(height * 0.56)} ${n(width * 0.72)} ${n(height * 0.64)} ${n(width)} ${n(height * 0.58)}V${n(height)}H0Z`, c.mid, 'Hedge');
    addHills(shapes, width, height, 0.7, c, rng);
    addFlowers(shapes, width, height, c, rng, 18, 0.95);
    addGrass(shapes, width, height, c, rng, 26);
    addShadow(shapes, width * 0.5, height * 0.82, size * 0.28, c);
    if (hero === 'jar') {
      heroSubject(shapes, prompt, hero, width * 0.52, height * 0.7, size * 0.3, palette, rng, 'Hero');
    } else {
      heroSubject(shapes, prompt, hero, width * 0.5, height * 0.66, size * 0.3, palette, rng, 'Hero');
    }
    for (let bee = 0; bee < 3; bee++) {
      addSubject(shapes, 'bee', width * (0.24 + bee * 0.22), height * (0.3 + (bee % 2) * 0.1), size * 0.045, palette, rng, 'Bee');
    }
    addSubject(shapes, 'butterfly', width * 0.78, height * 0.38, size * 0.09, palette, rng, 'Butterfly');
    addSupportingMotifs(shapes, motifs, hero, [{ x: width * 0.22, y: height * 0.74, size: size * 0.12 }, { x: width * 0.8, y: height * 0.76, size: size * 0.11 }], palette, rng);
    addKeywordProps(shapes, prompt, setting, width, height, c, palette, rng);
  } else {
    // A brief with no named environment still needs a composed picture rather
    // than a subject floating inside a ring. The paper rectangle is already
    // this exact canvas-sized path, so recolour it instead of stacking an
    // invisible duplicate on top of it.
    const stage = shapes.find((s) => s.name === 'Background');
    if (stage) stage.fill = c.sky;
    else addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, c.sky, 'Studio background');
    // One saturated disc, deliberately off-centre and large enough to bleed,
    // gives the hero the flat tonal backdrop the reference packs use.
    const discR = size * 0.5;
    const discX = width * (seed % 2 ? 0.62 : 0.38);
    const discY = height * 0.4;
    addShape(shapes, circle(discX, discY, discR), c.mid, 'Backdrop disc', 0.9);
    addShape(shapes, circle(discX, discY, discR * 0.84), c.soft, 'Backdrop plate', 0.75);
    const bandY = height * 0.74;
    addShape(shapes, `M0 ${n(bandY)}C${n(width * 0.28)} ${n(bandY - height * 0.03)} ${n(width * 0.72)} ${n(bandY + height * 0.04)} ${n(width)} ${n(bandY - height * 0.012)}V${n(height)}H0Z`, c.ground, 'Ground band');
    addShape(shapes, `M0 ${n(height * 0.87)}C${n(width * 0.34)} ${n(height * 0.83)} ${n(width * 0.7)} ${n(height * 0.91)} ${n(width)} ${n(height * 0.86)}V${n(height)}H0Z`, c.ground2, 'Foreground band');
    addShadow(shapes, width * 0.5, height * 0.75, size * 0.3, c);
    // "A sunflower field" is acreage, not one flower: repeat the hero along the
    // ground band behind it so a planting prompt reads as a planting.
    if (hero !== 'abstract' && hero !== 'person' && keyword(prompt, ['field', 'fields', 'meadow', 'row of', 'rows of', 'many', 'hundreds of', 'blooming'])) {
      for (let index = 0; index < 7; index++) {
        const t = index / 6;
        heroSubject(shapes, prompt, hero, width * (0.08 + t * 0.84), height * (0.7 + (index % 2) * 0.055), size * (0.15 + (index % 3) * 0.035), palette, rng, `Plant ${index + 1}`);
      }
    }
    heroSubject(shapes, prompt, hero, width * 0.5, height * 0.52, size * (hero === 'abstract' ? 0.4 : 0.56), palette, rng, 'Hero', rider);
    const minimal = keyword(prompt, ['icon', 'logo', 'badge', 'emblem', 'minimal', 'simple', 'monoline', 'line art', 'silhouette', 'sticker', 'glyph', 'pictogram', 'single color', 'single colour', 'one color', 'flat color']);
    if (!minimal) addStudioScatter(shapes, prompt, width, height, size, c, rng);
    addSupportingMotifs(shapes, motifs, hero, [{ x: width * 0.19, y: height * 0.67, size: size * 0.15 }, { x: width * 0.82, y: height * 0.63, size: size * 0.13 }], palette, rng);
    // Scattered marks occupy the negative space, as a stock flat always does.
    for (let dot = 0; dot < 16; dot++) {
      const x = width * (0.07 + rng() * 0.86);
      const y = height * (0.05 + rng() * 0.52);
      if (Math.hypot(x - discX, y - discY) < discR * 0.7) continue;
      addShape(shapes, circle(x, y, size * (0.004 + rng() * 0.009)), c.accent, 'Speck', 0.45 + rng() * 0.45);
    }
    addKeywordProps(shapes, prompt, setting, width, height, c, palette, rng);
  }

  // Swimmers and astronauts float on purpose; everything else stands on the
  // surface the setting drew instead of hovering over it.
  const floor = groundLine(shapes, width, height);
  if (floor !== undefined && setting !== 'underwater' && setting !== 'space') settleOnGround(shapes, 'Hero', floor, height);
  // After settling: the parts hang off the hero's finished box. They are drawn
  // even for an icon brief because the brief names them - "suitcase with a tag"
  // wants the tag; the decoration the minimal flag suppresses is the scatter.
  addNamedParts(shapes, prompt, width, height, c, rng);
  addGroupCopies(shapes, prompt, width, height, rng);

  addTexture(shapes, width, height, c, rng, detail);
  if (keyword(prompt, ['frame', 'border', 'poster'])) addFrame(shapes, width, height, c);
  const doc: VectorDoc = {
    width,
    height,
    background,
    shapes: ensureContrast(outlineScene(shapes, width, height, palette, background), palette, background),
    title: prompt.slice(0, 90),
    metadata: {
      engine: 'Scalmo story composer',
      style: 'illustration',
      setting,
      motif: hero,
      palette: palette.join(' '),
      seed: String(seed),
      colors: String(palette.length),
      shapes: String(shapes.length),
    },
  };
  return fitArtwork(doc);
}

/** Editorial line-art scene: contour geometry only, no fills. */
function composeLineArtStory(
  prompt: string,
  width: number,
  height: number,
  palette: string[],
  rng: Rng,
  detail: number,
  background: string | undefined,
  seed: number,
): VectorDoc {
  heroCanvas = Math.min(width, height);
  const setting = storySetting(prompt);
  const c = sceneColours(prompt, palette, background);
  const motifs = motifsFor(prompt);
  const hero = motifFor(prompt);
  const size = Math.min(width, height);
  const ink = background && luminance(background) < 0.42 ? c.paper : c.ink;
  const shapes: VectorShape[] = [];
  if (background) addShape(shapes, `M0 0H${n(width)}V${n(height)}H0Z`, background, 'Background');
  const stroke = (d: string, name: string, weight = 1, opacity = 1) => addStroke(shapes, d, ink, Math.max(2, size * 0.005 * weight), name, opacity);
  if (setting === 'space') {
    addStars(shapes, width, height, { ...c, paper: ink }, rng, 28);
    stroke(circle(width * 0.78, height * 0.2, size * 0.07), 'Moon outline');
    stroke(ellipse(width * 0.5, height * 0.56, size * 0.36, size * 0.12, -0.28), 'Orbit', 0.7, 0.5);
    heroSubject(shapes, prompt, hero, width * 0.5, height * 0.55, size * 0.34, palette, rng, 'Hero', keyword(prompt, ['astronaut', 'rider', 'riding']));
  } else if (setting === 'underwater') {
    stroke(`M0 ${n(height * 0.28)}C${n(width * 0.24)} ${n(height * 0.22)} ${n(width * 0.7)} ${n(height * 0.32)} ${n(width)} ${n(height * 0.26)}`, 'Water line', 0.8, 0.6);
    for (let wave = 0; wave < 4; wave++) {
      stroke(`M${n(width * 0.08)} ${n(height * (0.42 + wave * 0.1))}C${n(width * 0.3)} ${n(height * (0.4 + wave * 0.1))} ${n(width * 0.62)} ${n(height * (0.45 + wave * 0.1))} ${n(width * 0.92)} ${n(height * (0.41 + wave * 0.1))}`, 'Wave contour', 0.6, 0.45);
    }
    heroSubject(shapes, prompt, hero, width * 0.5, height * 0.54, size * 0.34, palette, rng, 'Hero');
    for (let bubble = 0; bubble < 7; bubble++) {
      stroke(circle(width * (0.15 + bubble * 0.1), height * (0.25 + (bubble % 3) * 0.12), size * 0.014), 'Bubble outline', 0.45, 0.55);
    }
  } else if (setting === 'city') {
    addSkyline(shapes, width, height, height * 0.62, { ...c, accent: 'none' }, rng);
    for (const shape of shapes) {
      if (shape.name === 'Building') {
        shape.fill = 'none';
        shape.stroke = ink;
        shape.strokeWidth = Math.max(1.5, size * 0.0035);
      }
      if (shape.name === 'Window') shape.fill = 'none';
    }
    stroke(`M0 ${n(height * 0.62)}H${n(width)}`, 'Street line', 1);
    addStorefront(shapes, width * 0.5, height * 0.68, width * 0.34, height * 0.28, { ...c, mid: 'none', primary: 'none', deep: 'none', accent: 'none', paper: 'none', ink }, prompt);
    for (const shape of shapes) {
      if (shape.name?.startsWith('Shop') || shape.name === 'Awning stripe' || shape.name === 'Window frame') {
        shape.fill = 'none';
        shape.stroke = ink;
        shape.strokeWidth = Math.max(1.5, size * 0.0035);
      }
    }
    heroSubject(shapes, prompt, hero, width * 0.56, height * 0.7, size * 0.22, palette, rng, 'Hero');
  } else if (setting === 'interior') {
    stroke(`M0 ${n(height * 0.72)}H${n(width)}`, 'Floor line', 1);
    stroke(rounded(width * 0.08, height * 0.12, width * 0.3, height * 0.36, width * 0.01), 'Window outline', 0.9);
    stroke(`M${n(width * 0.23)} ${n(height * 0.12)}V${n(height * 0.48)}M${n(width * 0.08)} ${n(height * 0.3)}H${n(width * 0.38)}`, 'Window mullion', 0.7, 0.7);
    stroke(rounded(width * 0.68, height * 0.18, width * 0.24, height * 0.4, width * 0.008), 'Shelf outline', 0.8);
    for (let shelf = 0; shelf < 3; shelf++) {
      stroke(`M${n(width * 0.7)} ${n(height * (0.28 + shelf * 0.1))}H${n(width * 0.9)}`, 'Shelf line', 0.55, 0.7);
    }
    // The prompt named a monstera; a generic shelf cannot stand in for it.
    const potX = width * 0.18;
    const potBase = height * 0.72;
    stroke(`M${n(potX - width * 0.055)} ${n(potBase - height * 0.1)}H${n(potX + width * 0.055)}L${n(potX + width * 0.04)} ${n(potBase)}H${n(potX - width * 0.04)}Z`, 'Plant pot', 0.85);
    for (let leafIndex = 0; leafIndex < 5; leafIndex++) {
      const angle = -1.45 + leafIndex * 0.48;
      const lx = potX + Math.cos(angle) * width * 0.055;
      const ly = potBase - height * 0.13 + Math.sin(angle) * height * 0.045;
      const tipX = potX + Math.cos(angle) * width * 0.16;
      const tipY = potBase - height * (0.26 + (leafIndex % 3) * 0.05);
      stroke(`M${n(potX)} ${n(potBase - height * 0.1)}C${n(lx)} ${n(ly)} ${n(tipX * 0.85 + potX * 0.15)} ${n(tipY + height * 0.03)} ${n(tipX)} ${n(tipY)}`, 'Monstera stem', 0.55, 0.8);
      const leafW = width * 0.085;
      const leafH = height * 0.085;
      stroke(leaf(tipX, tipY, leafW, leafH, angle + Math.PI / 2), 'Monstera leaf', 0.7);
      stroke(`M${n(tipX)} ${n(tipY)}L${n(tipX + Math.cos(angle + Math.PI / 2) * leafW * 0.42)} ${n(tipY + Math.sin(angle + Math.PI / 2) * leafH * 0.42)}`, 'Monstera vein', 0.4, 0.6);
    }
    heroSubject(shapes, prompt, hero, width * 0.6, height * 0.68, size * 0.26, palette, rng, 'Hero');
    for (let frame = 0; frame < 2; frame++) {
      stroke(rounded(width * (0.46 + frame * 0.09), height * (0.12 + frame * 0.03), width * 0.07, height * 0.1, width * 0.004), 'Wall frame', 0.6, 0.7);
    }
  } else if (setting === 'mountain' || setting === 'forest' || setting === 'cabin' || setting === 'coast') {
    if (setting === 'coast') {
      stroke(`M0 ${n(height * 0.58)}H${n(width)}`, 'Horizon', 0.8, 0.7);
      for (let wave = 0; wave < 4; wave++) stroke(`M${n(width * 0.08)} ${n(height * (0.66 + wave * 0.08))}C${n(width * 0.3)} ${n(height * (0.64 + wave * 0.08))} ${n(width * 0.66)} ${n(height * (0.7 + wave * 0.08))} ${n(width * 0.92)} ${n(height * (0.66 + wave * 0.08))}`, 'Wave contour', 0.55, 0.45);
      addSubject(shapes, 'lighthouse', width * 0.24, height * 0.5, size * 0.28, palette, rng, 'Lighthouse');
    } else {
      addMountainRange(shapes, width, height * 0.58, height * 0.2, 'none', rng, 'Ridge');
      addMountainRange(shapes, width, height * 0.7, height * 0.16, 'none', rng, 'Ridge');
      for (const shape of shapes) {
        if (shape.name === 'Ridge') {
          shape.fill = 'none';
          shape.stroke = ink;
          shape.strokeWidth = Math.max(1.8, size * 0.004);
          shape.opacity = 0.75;
        }
      }
      if (setting === 'cabin') addCabin(shapes, width * 0.46, height * 0.72, width * 0.3, height * 0.26, { ...c, deep: 'none', primary: 'none', accent: 'none', paper: 'none', ink }, true);
      if (setting === 'forest' || setting === 'cabin') addPineForest(shapes, width, height, height * 0.78, { ...c, deep: 'none', mid: 'none', primary: 'none', ink }, rng, 5);
      for (const shape of shapes) {
        if (shape.name?.startsWith('Pine') || shape.name === 'Cabin roof' || shape.name === 'Cabin wall' || shape.name === 'Cabin door' || shape.name === 'Cabin window') {
          shape.fill = 'none';
          shape.stroke = ink;
          shape.strokeWidth = Math.max(1.5, size * 0.0035);
        }
      }
    }
    heroSubject(shapes, prompt, hero, width * 0.54, height * 0.66, size * 0.3, palette, rng, 'Hero');
  } else if (setting === 'garden') {
    stroke(`M0 ${n(height * 0.7)}C${n(width * 0.24)} ${n(height * 0.66)} ${n(width * 0.7)} ${n(height * 0.74)} ${n(width)} ${n(height * 0.68)}`, 'Meadow line', 0.9, 0.65);
    addFlowers(shapes, width, height, { ...c, accent: 'none', paper: 'none', primary: ink, ground2: ink }, rng, 10);
    for (const shape of shapes) {
      if (shape.name === 'Flower petal' || shape.name === 'Flower centre') {
        shape.fill = 'none';
        shape.stroke = ink;
        shape.strokeWidth = Math.max(1.2, size * 0.0025);
      }
    }
    heroSubject(shapes, prompt, hero, width * 0.5, height * 0.62, size * 0.3, palette, rng, 'Hero');
  } else {
    addSun(shapes, width * 0.76, height * 0.2, size * 0.08, { ...c, accent: ink }, 10);
    stroke(`M0 ${n(height * 0.76)}H${n(width)}`, 'Ground line', 1);
    heroSubject(shapes, prompt, hero, width * 0.5, height * 0.6, size * 0.34, palette, rng, 'Hero');
  }
  const secondary = motifs.find((motif) => motif !== hero && motif !== 'abstract');
  if (secondary && setting !== 'space' && setting !== 'interior') {
    addSubject(shapes, secondary, width * 0.79, height * 0.7, size * 0.11, palette, rng, 'Detail');
  }
  addGrass(shapes, width, height, { ...c, ground2: ink, deep: ink }, rng, Math.round(12 + detail * 8));
  addBirds(shapes, width, height, { ...c, deep: ink }, 3);
  if (keyword(prompt, ['frame', 'border', 'tattoo', 'print'])) addFrame(shapes, width, height, { ...c, deep: ink });
  for (const shape of shapes) {
    if (shape.name === 'Background') continue;
    if (shape.fill && shape.fill !== 'none') {
      shape.stroke = ink;
      shape.strokeWidth = Math.max(2, size * 0.0045);
      shape.fill = 'none';
    }
    if (shape.stroke && shape.stroke !== 'none') shape.stroke = ink;
    shape.opacity = 1;
  }
  return fitArtwork({
    width,
    height,
    background,
    shapes,
    title: prompt.slice(0, 90),
    metadata: { engine: 'Scalmo line-art composer', style: 'line art', setting, motif: hero, palette: palette.join(' '), seed: String(seed) },
  });
}

/**
 * Small marks looked lost inside a 3000 px artboard. Measure the artwork box
 * (ignoring the page plate and full-bleed scenery) and grow compact emblems,
 * icon sets and standalone icons to a confident share of the canvas.
 */
/**
 * Layers that render under three pixels, or land wholly outside the page, are
 * invisible in the artwork yet still arrive in Illustrator as editable objects.
 * Tiles keep their half-overhanging motifs: wrapTileEdges has already paired
 * each overhang with the copy that completes it on the far side.
 */
function pruneStrayElements(doc: VectorDoc): void {
  const tiled = doc.metadata?.style === 'pattern';
  doc.shapes = doc.shapes.filter((shape) => {
    const d = shape.d || '';
    if (!d || /NaN|Infinity/.test(d)) return false;
    const box = pathBounds(d);
    if (!Number.isFinite(box.width) || !Number.isFinite(box.height)) return false;
    if (Math.max(box.width, box.height, shape.strokeWidth || 0) < 3) return false;
    if (tiled) return true;
    return !(box.x > doc.width || box.y > doc.height || box.x + box.width < 0 || box.y + box.height < 0);
  });
}

/**
 * A repeat only reads as seamless when a motif cut by one edge re-enters from
 * the opposite edge. Anything that fell clean off the artboard is shifted back
 * into the tile first, then every border crossing is drawn again a full tile
 * over, corner pieces included, so the halves on either side complete each other.
 *
 * The crossing test reads the path geometry only. Reading the painted extent
 * would be more exact for a stroke centred on the border line, but contrast
 * logic adds and drops those outlines from the palette, so the wrap decision
 * would change the layer count whenever a seller swapped colours. The pattern
 * composers keep their rules off the border lines instead.
 *
 * A shape spanning the whole tile has nothing to continue in that axis, which is
 * what keeps the page plate from being duplicated while a full-width rule still
 * gets its partner across the stacked seam.
 */
function wrapTileEdges(shapes: VectorShape[], width: number, height: number): VectorShape[] {
  const out: VectorShape[] = [];
  for (const shape of shapes) {
    const first = shape.d ? pathBounds(shape.d) : null;
    if (!first || !Number.isFinite(first.width) || !Number.isFinite(first.height)) {
      out.push(shape);
      continue;
    }
    const spansX = first.width >= width;
    const spansY = first.height >= height;
    if (spansX && spansY) {
      out.push(shape);
      continue;
    }
    let dx = 0;
    let dy = 0;
    if (first.x >= width) dx = -width;
    else if (first.x + first.width <= 0) dx = width;
    if (first.y >= height) dy = -height;
    else if (first.y + first.height <= 0) dy = height;
    const d = dx || dy ? translatePath(shape.d, dx, dy) : shape.d;
    out.push(d === shape.d ? shape : { ...shape, d });

    const box = pathBounds(d);
    const xs = [0];
    const ys = [0];
    if (!spansX) {
      if (box.x < 0) xs.push(width);
      if (box.x + box.width > width) xs.push(-width);
    }
    if (!spansY) {
      if (box.y < 0) ys.push(height);
      if (box.y + box.height > height) ys.push(-height);
    }
    for (const x of xs) {
      for (const y of ys) {
        if (x || y) out.push({ ...shape, d: translatePath(d, x, y) });
      }
    }
  }
  return out;
}

function fitArtwork(doc: VectorDoc): VectorDoc {
  // Wrapping ahead of the prune so a motif parked outside the artboard is
  // pulled back into the repeat instead of surviving as a dead layer.
  if (doc.metadata?.style === 'pattern') doc.shapes = wrapTileEdges(doc.shapes, doc.width, doc.height);
  pruneStrayElements(doc);
  const style = doc.metadata?.style;
  if (style === 'terrain' || style === 'poster' || style === 'isometric' || style === 'pattern') return doc;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const shape of doc.shapes) {
    if (!shape.d || shape.name === 'Background') continue;
    const box = pathBounds(shape.d);
    if (!Number.isFinite(box.width) || !Number.isFinite(box.height)) continue;
    // Scenery plates and frames already use the page; they do not define the
    // size of the subject and would suppress every scale-up.
    if (box.width > doc.width * 0.8 && box.height > doc.height * 0.8) continue;
    // Decorative specks and single stars do not define the artwork box.
    if (box.width * box.height < doc.width * doc.height * 0.0008) continue;
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  if (!Number.isFinite(minX)) return doc;
  const span = Math.max(maxX - minX, maxY - minY);
  const target = Math.min(doc.width, doc.height) * 0.72;
  if (span >= target * 0.82 || span < 1) return doc;
  const factor = Math.min(1.65, target / span);
  if (factor < 1.03) return doc;
  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const shapes = doc.shapes.map((shape) => {
    if (!shape.d || shape.name === 'Background') return shape;
    const scaled = scalePath(shape.d, factor, factor, centerX, centerY);
    // Translate every shape by the same delta. Centring each path on its own
    // box stacked the head, torso and arms of a figure into one blob.
    const moved = translatePath(scaled, doc.width / 2 - centerX, doc.height / 2 - centerY);
    return {
      ...shape,
      d: moved,
      strokeWidth: shape.strokeWidth ? shape.strokeWidth * factor : shape.strokeWidth,
    };
  });
  return { ...doc, shapes };
}

const SYMMETRY_REPEAT: Record<Exclude<VectorSymmetry, 'none'>, number> = {
  mirror: 2,
  'radial-3': 3,
  'radial-4': 4,
  'radial-6': 6,
  'radial-8': 8,
};

/**
 * Rebuilds a finished document under an exact symmetry. The composition becomes
 * one unit, sized to its slot, and repeated around the artboard centre.
 *
 * Every copy is real geometry rather than a clipped instance, so the SVG, EPS and
 * AI exports stay identical and each petal stays a layer a person can move. The
 * unit shrinks until its own diagonal fits the slot (`orbit × sin(π/n)` wide), so
 * neighbouring copies touch but never overlap and nothing hangs off the artboard.
 * Strokes shrink by the same factor, because a 30% badge with full-weight
 * outlines reads as mud.
 */
export function arrangeSymmetry(doc: VectorDoc, mode: VectorSymmetry): VectorDoc {
  if (mode === 'none') return doc;
  const repeat = SYMMETRY_REPEAT[mode];
  const cx = doc.width / 2;
  const cy = doc.height / 2;
  const canvas = doc.width * doc.height;
  const isPlate = (shape: VectorShape) => {
    const box = pathBounds(shape.d);
    return shape.name === 'Background' || box.width * box.height >= canvas * 0.7;
  };
  const plate = doc.shapes.filter(isPlate);
  let unit = doc.shapes.filter((shape) => !isPlate(shape));
  if (!unit.length) return doc;
  // Eight copies of a busy drawing is a hundred layers of overlap. Keeping the
  // largest marks is what makes a radial arrangement readable.
  const cap = Math.max(6, Math.floor(240 / repeat));
  if (unit.length > cap) {
    unit = unit
      .map((shape) => ({ shape, area: pathBounds(shape.d).width * pathBounds(shape.d).height }))
      .sort((a, b) => b.area - a.area)
      .slice(0, cap)
      .map((entry) => entry.shape);
  }
  const boxes = unit.map((shape) => pathBounds(shape.d));
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  const unitCx = (left + right) / 2;
  const unitCy = (top + bottom) / 2;
  // Half the diagonal, not half the widest edge: a copy rotates about the
  // artboard centre, and its corners are the part that would leave the page.
  const unitRadius = Math.max(1, Math.hypot(right - left, bottom - top) / 2);
  const artboard = Math.min(doc.width, doc.height) / 2;
  const spread = mode === 'mirror' ? 1 : Math.sin(Math.PI / repeat);
  const orbit = artboard / (1 + spread);
  const scale = Math.min(1, (orbit * spread) / unitRadius);
  const anchorX = mode === 'mirror' ? cx - orbit : cx;
  const anchorY = mode === 'mirror' ? cy : cy - orbit;
  const base = unit.map((shape) => translatePath(scalePath(shape.d, scale, scale, unitCx, unitCy), anchorX - unitCx, anchorY - unitCy));
  const copies: VectorShape[] = [];
  for (let index = 0; index < repeat; index++) {
    const angle = (index * 2 * Math.PI) / repeat;
    unit.forEach((shape, slot) => {
      const d = mode === 'mirror' && index === 1 ? scalePath(base[slot], -1, 1, cx, cy) : rotatePath(base[slot], angle, cx, cy);
      copies.push({
        ...shape,
        d,
        name: index === 0 ? shape.name : `${shape.name ?? 'Element'} ${index + 1}`,
        strokeWidth: shape.strokeWidth ? Math.max(0.4, shape.strokeWidth * scale) : shape.strokeWidth,
      });
    });
  }
  return {
    ...doc,
    shapes: [...plate, ...copies],
    metadata: { ...(doc.metadata ?? {}), symmetry: mode, 'symmetry-copies': String(repeat) },
  };
}

/**
 * Art direction for alternates.
 *
 * A scene composer centres its subject and puts the light on the same side
 * whatever the seed says, so six candidates of one prompt were one drawing six
 * times over. This pass takes the finished document and applies the moves a
 * designer makes when asked for another version: the scene reads the other way,
 * the subject sits further into its third, the subject takes more or less of the
 * page. Each move is a pure function of the seed and the variant, so a prompt +
 * seed + variant triple still rebuilds exactly one artwork, and the contact
 * shadow travels with the subject so it stays on the ground it belongs to.
 *
 * Repeats and icon grids are left alone: sliding one motif out of a grid breaks
 * the set, and a tile has to keep its registration.
 */
export function variateComposition(doc: VectorDoc, seed: number, variant: number): VectorDoc {
  if (variant < 1) return doc;
  const canvas = doc.width * doc.height;
  const shapes = doc.shapes.map((shape) => ({ ...shape }));
  const moves: string[] = [];
  const plate = (shape: VectorShape) => {
    const box = pathBounds(shape.d || '');
    return shape.name === 'Background' || box.width * box.height >= canvas * 0.9;
  };

  // Every subpath flips together, so windings stay in the same relation to each
  // other and a compound shape with an even-odd hole keeps the hole. This one
  // alternates instead of rolling: two alternates that read the same direction
  // with the same frame are the artwork the seller already saw.
  if (variant % 2 === 1) {
    for (const shape of shapes) {
      if (plate(shape)) continue;
      shape.d = scalePath(shape.d, -1, 1, doc.width / 2, doc.height / 2);
    }
    moves.push('mirrored');
  }

  const tiled = doc.metadata?.style === 'pattern' || doc.metadata?.style === 'icon set';
  // The subject is whatever the drawing names its hero, plus the shadow resting
  // under it: every shadow in the engine belongs to the subject, and sliding a
  // creature without its ground shadow leaves it floating off the page floor.
  const named = (shape: VectorShape) => {
    const name = shape.name ?? '';
    return name === 'Hero' || name.startsWith('Hero ') || name.startsWith('Hero —') || /· hero$/.test(name) || /shadow$/i.test(name);
  };
  const subject = shapes.filter(named);
  if (!tiled && subject.length) {
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const shape of subject) {
      const box = pathBounds(shape.d || '');
      left = Math.min(left, box.x);
      right = Math.max(right, box.x + box.width);
      top = Math.min(top, box.y);
      bottom = Math.max(bottom, box.y + box.height);
    }
    // A subject that already fills the page has nowhere to grow, and one that is
    // really the scenery (a full-bleed creature, say) is not a movable hero.
    if (Number.isFinite(left) && right - left < doc.width * 0.85 && bottom - top < doc.height * 0.85) {
      const side = [-1, 1, 0][layoutPick(seed, 41, 3, variant)];
      const scale = [1, 1.07, 0.94][layoutPick(seed, 42, 3, variant)];
      const room = Math.min(side < 0 ? left : doc.width - right, doc.width * 0.07);
      const dx = side > 0 ? Math.max(0, room) : side < 0 ? -Math.max(0, room) : 0;
      if (dx || scale !== 1) {
        for (const shape of subject) {
          let d = shape.d;
          if (scale !== 1) d = scalePath(d, scale, scale, (left + right) / 2, bottom);
          if (dx) d = translatePath(d, dx, 0);
          shape.d = d;
        }
        if (dx) moves.push(dx < 0 ? 'subject left' : 'subject right');
        if (scale !== 1) moves.push(scale > 1 ? 'subject larger' : 'subject smaller');
      }
    }
  }

  if (!moves.length) return doc;
  return {
    ...doc,
    shapes,
    metadata: { ...(doc.metadata ?? {}), 'art-direction': moves.join(' + ') },
  };
}

/** Re-paints a finished document with a pinned palette, keeping its structure. */
function pinPalette(doc: VectorDoc, palette: string[]): VectorDoc {
  return {
    ...doc,
    shapes: harmonise(doc.shapes, palette, true),
    metadata: { ...(doc.metadata ?? {}), palette: palette.join(' '), 'palette-pinned': '1' },
  };
}

/** The seed a document is drawn with: the caller's seed folded with the prompt. */
function composerSeed(options: PromptVectorOptions): number {
  return ((options.seed ?? 1) ^ hash(options.prompt.trim().toLowerCase())) >>> 0;
}

export function generatePromptVector(options: PromptVectorOptions): VectorDoc {
  const pinned = authorPalette(options.palette ?? []);
  const composed = composePromptVector(options);
  const directed = variateComposition(composed, composerSeed(options), Math.max(0, Math.round(options.variant ?? 0)));
  return pinned.length ? pinPalette(directed, pinned) : directed;
}

function composePromptVector(options: PromptVectorOptions): VectorDoc {
  const prompt = options.prompt.trim();
  const seed = composerSeed(options);
  const variant = Math.max(0, Math.round(options.variant ?? 0));
  const rng = mulberry32(seed);
  const pinned = authorPalette(options.palette ?? []);
  const auto = paletteFor(prompt, seed);
  const autoAccents = auto.slice(2, 5).map((colour) => vivid(colour, 0.3));
  // Brand colours are composed with, not only repainted at the end: the composers
  // decide which role (sky, plate, species, keyline) each accent plays, and a
  // document built from the prompt's own hues then snaps onto whichever single
  // brand family is nearest, losing the rest of the list.
  let palette = pinned.length ? pinned : [auto[0], auto[1], ...autoAccents];
  if (variant && palette.length > 3) {
    // Which colour plays which role (sky, plate, species, keyline) is one of the
    // choices a seller makes between alternates, so the accent tail rotates with
    // the variant while ink and paper stay where the contrast maths put them.
    const tail = palette.slice(2);
    const turn = variant % tail.length;
    palette = [...palette.slice(0, 2), ...tail.slice(turn), ...tail.slice(0, turn)];
  }
  const accents = palette.slice(2);
  const requestedColors = Math.max(4, Math.min(24, options.colors ?? 12));
  if (requestedColors > palette.length) {
    // Tonal steps of the chosen accents, not grey mixes of ink and paper: the
    // extra colours are what give a drawing its inner shadow and highlight.
    const extra: string[] = [];
    for (const accent of accents) extra.push(...rampOf(accent));
    const unique = Array.from(new Set(extra)).filter((colour) => !palette.includes(colour));
    palette = [...palette, ...unique.slice(0, requestedColors - palette.length)];
  }
  const motifs = motifsFor(prompt);
  const motif = motifFor(prompt);
  const width = Math.max(512, Math.round(options.width));
  const height = Math.max(512, Math.round(options.height));
  const size = Math.min(width, height);
  const shapes: VectorShape[] = [];
  const dark = prompt.match(/dark|night|space|midnight|black|navy|deep sea|starry/i) !== null;
  const background = options.background === false ? undefined : dark ? palette[0] : palette[1];
  const detail = Math.max(0.4, Math.min(3.2, options.detail ?? 1.1));
  const lineArt = prompt.match(/line[\s_-]*art|linework|line work|outline|monoline|sketch|stroked/i) !== null;
  const pattern = prompt.match(/pattern|tile|repeat|seamless|wallpaper/i) !== null;
  // "grill marks" and "chalk marks" are surface detail, not a brand mark, so
  // bare "mark" cannot route a prompt into the logo path.
  const logo = keyword(prompt, ['logo', 'badge', 'emblem', 'icon', 'brand mark', 'logo mark', 'trademark']);
  const grid = prompt.match(/icon set|icon sheet|collection|grid/i) !== null;

  const requestedStyle = options.style && options.style !== 'auto' ? options.style : styleFor(prompt);
  // Dedicated composers for prompt families whose identity depends on more
  // than a single silhouette in a generic badge or landscape.
  if (!lineArt && !pattern) {
    if (keyword(prompt, ['moon goddess', 'goddess', 'priestess', 'celestial woman', 'celestial goddess', 'luna goddess'])) {
      return composeCelestialGoddess(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['koi', 'koi pond', 'lotus pond', 'koi fish', 'carp fish'])) {
      return composeKoiPond(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['wedding', 'bridal', 'bride', 'marriage']) && keyword(prompt, ['crest', 'badge', 'emblem', 'logo', 'monogram', 'wreath'])) {
      return composeWeddingCrest(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['bakery', 'sourdough', 'bread', 'baker']) && (logo || requestedStyle === 'emblem')) {
      return composeBakeryBadge(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['mountain', 'alpine', 'peak']) && keyword(prompt, ['emblem', 'badge', 'logo', 'crest'])) {
      return composeMountainEmblem(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['honey', 'honeycomb']) && keyword(prompt, ['jar', 'bee', 'bees', 'wildflower', 'wildflowers'])) {
      return composeHoneyPoster(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['lighthouse', 'beacon', 'light house', 'coast guard']) && !keyword(prompt, ['space', 'galaxy', 'cosmic', 'desert'])) {
      return composeCoastPoster(prompt, width, height, palette, rng, detail, background, seed);
    }
    // Food & beverage scenes
    if (keyword(prompt, ['cafe', 'coffee shop', 'restaurant', 'bistro', 'bakery window']) && keyword(prompt, ['interior', 'counter', 'table', 'menu', 'shelf'])) {
      return composeFoodScene(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['food product', 'food illustration', 'fruit basket', 'vegetable plate', 'dish presentation'])) {
      return composeFoodProduct(prompt, width, height, palette, rng, detail, background, seed);
    }
    // Fantasy & mythical
    if (keyword(prompt, ['dragon', 'fire dragon', 'eastern dragon', 'winged serpent', 'drake'])) {
      return composeDragonScene(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['unicorn', 'mythic horse', 'magical creature', 'sparkle pony', 'golden horn'])) {
      return composeUnicornScene(prompt, width, height, palette, rng, detail, background, seed);
    }
    // Nature biomes
    if (keyword(prompt, ['arctic', 'antarctic', 'tundra', 'iceberg', 'polar bear', 'aurora borealis', 'northern lights'])) {
      return composeArcticScene(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['savanna', 'african safari', 'baobab tree', 'acacia', 'great plains', 'kenya', 'tanzania'])) {
      return composeSavannaScene(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['rainforest', 'jungle canopy', 'amazon', 'tropical forest', 'vine forest', 'monsoon'])) {
      return composeRainforestScene(prompt, width, height, palette, rng, detail, background, seed);
    }
    // Japanese & Eastern themes
    if (keyword(prompt, ['sakura', 'cherry blossom', 'japan garden', 'zen garden', 'torii gate', 'pagoda', 'asian temple'])) {
      return composeJapaneseScene(prompt, width, height, palette, rng, detail, background, seed);
    }
    // Decorative patterns
    if (keyword(prompt, ['mandala art', 'zentangle', 'meditative pattern', 'spiritual mandala', 'lotus mandala'])) {
      return composeMandalaPattern(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['geometric pattern', 'modern geometric', 'abstract shapes composition', 'polygon mosaic'])) {
      return composeGeometricPattern(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['henna design', 'mehndi pattern', 'body art pattern', 'indian mehndi'])) {
      return composeHennaPattern(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['celtic knot', 'irish knotwork', 'tribal knot pattern', 'dara knot'])) {
      return composeCelticKnotPrompt(prompt, width, height, palette, rng, detail, background, seed);
    }
    // Festive & celebration
    if (keyword(prompt, ['fireworks night', 'celebration sparks', 'new year fireworks', 'discharge display'])) {
      return composeFireworksNight(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['lantern festival', 'floating lantern', 'loy krathong', 'sky lanterns'])) {
      return composeLanternFestival(prompt, width, height, palette, rng, detail, background, seed);
    }
    if (keyword(prompt, ['christmas market', 'winter wonderland', 'holiday decorations', 'xmas village'])) {
      return composeChristmasMarket(prompt, width, height, palette, rng, detail, background, seed);
    }
  }
  // Concrete scenes are composed from layers (sky, distance, architecture,
  // hero, props, foreground). A style badge is only kept when the prompt is
  // actually about a mark, a pattern or a poster layout; otherwise the story
  // composer wins so the requested place and cast stay visible.
  const storyEligible =
    (!requestedStyle && !logo && !grid && !pattern) ||
    (requestedStyle === 'terrain' && keyword(prompt, ['landscape', 'desert', 'dune', 'mountain', 'forest', 'coast', 'cabin', 'valley', 'snow', 'cactus', 'dunes'])) ||
    (requestedStyle === 'poster' && !keyword(prompt, ['art deco', 'bauhaus', 'swiss', 'typographic', 'festival', 'psychedelic']) && keyword(prompt, ['cozy', 'cabin', 'forest', 'ocean', 'whale', 'koi', 'robot', 'cat', 'fox', 'bookshop', 'bakery', 'coffee shop', 'garden', 'wedding', 'space', 'astronaut'])) ||
    (requestedStyle === 'botanical' && keyword(prompt, ['jar', 'honey', 'bee']));
  if (storyEligible) {
    return lineArt
      ? composeLineArtStory(prompt, width, height, palette, rng, detail, background, seed)
      : composeStoryVector(prompt, width, height, palette, rng, detail, background, seed);
  }
  if (requestedStyle) {
    // composeStyle paints its own background; returning before the generic
    // background plate avoids two stacked full-page rectangles.
    if (lineArt && requestedStyle === 'terrain') {
      return composeLineArtLandscape(prompt, width, height, palette, rng, background, seed);
    }
    if (lineArt && requestedStyle === 'botanical') {
      return composeLineArtBranches(prompt, width, height, palette, seed, background);
    }
    const doc = composeStyle(requestedStyle, prompt, width, height, palette, rng, detail, background, seed, variant);
    if (lineArt) {
      // Line-art requests must stay line art even when the subject selects a
      // filled composition style such as terrain or emblem. Stroke with the
      // darkest palette tone; using each shape's fill made cream-on-cream
      // details disappear.
      const byTone = [...palette].sort((a, b) => luminance(a) - luminance(b));
      const lineInk = background && luminance(background) < 0.42 ? byTone[byTone.length - 1] : byTone[0];
      for (const shape of doc.shapes) {
        if (shape.name === 'Background' || shape.name === 'Horizon') continue;
        shape.stroke = lineInk;
        shape.fill = 'none';
        shape.strokeWidth = Math.max(2, size * 0.007);
      }
      if (doc.metadata) doc.metadata.style = 'line art';
    }
    return fitArtwork(doc);
  }

  if (background) shapes.push({ d: `M0 0H${n(width)}V${n(height)}H0Z`, fill: background, name: 'Background' });

  if (pattern) {
    const columns = 4;
    const rows = 4;
    const cellW = width / columns;
    const cellH = height / rows;
    const tile = Math.min(cellW, cellH) * 0.5;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const cx = (col + 0.5) * cellW;
        const cy = (row + 0.5) * cellH;
        // A "fox pattern" is a pattern of foxes. The tile table has no
        // anatomy, so an animal named in the prompt used to be replaced by
        // leaves and dots.
        const animal = creatureKind(String(motif)) ?? creatureKind(prompt);
        const rigTile = animal ? composeCreature(prompt || String(motif), cx, cy, tile * 1.3, rng, palette[1]) : null;
        const head = rigTile
          ? rigTile.map((shape) => ({ ...shape, name: `Hero ${row * columns + col + 1} — ${shape.name}` }))
          : harmonise(drawTile(motif, cx, cy - tile * 0.04, tile * 1.18, palette[2 + ((row + col) % 3)], rng), palette);
        shapes.push(...head);
        if (motif === 'flower' || motif === 'leaf' || motif === 'tree') {
          shapes.push({
            d: `M${n(cx)} ${n(cy + tile * 0.18)}L${n(cx + tile * 0.03)} ${n(cy + tile * 0.44)}`,
            stroke: palette[2],
            strokeWidth: Math.max(1.5, tile * 0.025),
            opacity: 0.8,
            name: 'Tile stem',
          });
          shapes.push({
            d: ellipse(cx + tile * 0.13, cy + tile * 0.36, tile * 0.13, tile * 0.045, -0.45),
            fill: palette[4],
            opacity: 0.55,
          });
          shapes.push({
            d: ellipse(cx - tile * 0.1, cy + tile * 0.4, tile * 0.11, tile * 0.04, 0.4),
            fill: palette[2],
            opacity: 0.4,
          });
        }
      }
    }
    return fitArtwork({ width, height, background, shapes: ensureContrast(shapes, palette, background), title: prompt, metadata: { engine: 'local prompt vectors', motif, style: 'pattern', palette: palette.join(' '), seed: String(seed) } });
  }

  if (grid) {
    const weather = keyword(prompt, ['weather', 'forecast', 'climate']);
    const commerce = keyword(prompt, ['ecommerce', 'commerce', 'shopping', 'store', 'retail']);
    const social = keyword(prompt, ['social', 'media', 'community', 'messaging']);
    const music = keyword(prompt, ['music', 'audio', 'podcast', 'sound']);
    const fitness = keyword(prompt, ['fitness', 'gym', 'workout', 'health']);
    const dining = keyword(prompt, ['restaurant', 'menu', 'food', 'dining', 'cafe', 'kitchen']);
    const set: Motif[] = weather
      ? ['sun', 'cloud', 'rain', 'snow']
      : commerce
        ? ['cart', 'bag', 'truck', 'wallet']
        : social
          ? ['chat', 'heart', 'bell', 'star']
          : music
            ? ['headphones', 'music', 'star', 'heart']
            : fitness
              ? ['dumbbell', 'heart', 'sun', 'star']
              : dining
                ? ['plate', 'fork', 'knife', 'glass']
              : motifs.length >= 3
                ? motifs.slice(0, 6)
                : ([...motifs, 'star', 'sun', 'leaf', 'heart'] as Motif[]).filter((entry, index, all) => all.indexOf(entry) === index).slice(0, 4);
    const count = set.length >= 4 ? Math.min(set.length, 6) : 4;
    const columns = count <= 4 ? 2 : 3;
    const rows = Math.ceil(count / columns);
    const cell = size * (columns === 2 ? 0.34 : 0.24);
    const startX = width / 2 - ((columns - 1) * cell * 1.12) / 2;
    const startY = height / 2 - ((rows - 1) * cell * 1.12) / 2;
    for (let index = 0; index < count; index++) {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const cx = startX + col * cell * 1.12;
      const cy = startY + row * cell * 1.12;
      shapes.push({ d: rounded(cx - cell / 2, cy - cell / 2, cell, cell, cell * 0.16), fill: palette[3], opacity: 0.14, name: `Tile ${index + 1}` });
      shapes.push({ d: rounded(cx - cell / 2, cy - cell / 2, cell, cell, cell * 0.16), stroke: palette[2], strokeWidth: Math.max(1, size * 0.0012), opacity: 0.28, name: `Tile frame ${index + 1}` });
      shapes.push(...harmonise(silhouette(set[index % set.length], cx, cy, cell * 0.74, rng), palette));
    }
    return fitArtwork({ width, height, background, shapes: ensureContrast(shapes, palette, background), title: prompt, metadata: { engine: 'local prompt vectors', motif, style: 'icon set', palette: palette.join(' '), seed: String(seed) } });
  }

  // A horizon, a focal subject and two supporting layers. The arrangement is
  // chosen from words in the prompt, not from a random preset.
  const horizon = !logo && !grid && keyword(prompt, ['landscape', 'mountain', 'sea', 'ocean', 'sunset', 'beach', 'forest', 'city', 'desert', 'dune', 'sand', 'valley']);
  if (horizon) {
    const sunX = width * 0.73;
    const sunY = height * 0.26;
    shapes.push({ d: circle(sunX, sunY, size * 0.15), fill: palette[3], opacity: 0.22, name: 'Sun halo' });
    shapes.push({ d: circle(sunX, sunY, size * 0.1), fill: keyword(prompt, ['earth', 'warm', 'desert', 'terracotta', 'sunset']) ? '#d9ad3f' : palette[2], name: 'Sun' });
    // Three hill plates give the horizon depth without a single flat band.
    const hills = [
      { y: 0.64, amp: 0.035, color: palette[3], alpha: 0.75 },
      { y: 0.73, amp: 0.045, color: palette[2], alpha: 0.5 },
      { y: 0.84, amp: 0.03, color: palette[4], alpha: 0.32 },
    ];
    hills.forEach((hill, index) => {
      const yBase = height * hill.y;
      const amp = height * hill.amp;
      shapes.push({
        d: `M0 ${n(yBase + amp * 0.4)}C${n(width * 0.18)} ${n(yBase - amp)} ${n(width * 0.36)} ${n(yBase + amp)} ${n(width * 0.54)} ${n(yBase - amp * 0.25)}C${n(width * 0.72)} ${n(yBase - amp)} ${n(width * 0.88)} ${n(yBase + amp * 0.6)} ${n(width)} ${n(yBase - amp * 0.2)}L${n(width)} ${n(height)}L0 ${n(height)}Z`,
        fill: hill.color,
        opacity: hill.alpha,
        name: `Hill ${index + 1}`,
      });
    });
    // Fine haze rules sit between the plates.
    for (let rule = 0; rule < 4; rule++) {
      const y = height * (0.6 + rule * 0.03);
      shapes.push({ d: `M0 ${n(y)}H${n(width)}`, stroke: palette[1], strokeWidth: Math.max(1, size * 0.0012), opacity: 0.18 });
    }
    if (keyword(prompt, ['desert', 'dune', 'sand'])) {
      for (let ridge = 0; ridge < 7; ridge++) {
        const y = height * (0.68 + ridge * 0.035);
        shapes.push({
          d: `M0 ${n(y)}C${n(width * 0.24)} ${n(y - height * 0.022)} ${n(width * 0.42)} ${n(y + height * 0.02)} ${n(width * 0.62)} ${n(y - height * 0.012)}C${n(width * 0.78)} ${n(y - height * 0.026)} ${n(width * 0.9)} ${n(y + height * 0.018)} ${n(width)} ${n(y - height * 0.006)}`,
          stroke: palette[1],
          strokeWidth: Math.max(1, size * 0.0014),
          opacity: 0.22,
          name: `Ridge ${ridge + 1}`,
        });
      }
    }
  }

  if (logo && !lineArt) {
    const cx = width / 2;
    const cy = height / 2;
    // A tight ring with a large mark and a wide ring with a small one are the two
    // ways a badge is dressed, and one ring instead of two is the third.
    const radius = size * [0.33, 0.3, 0.36][layoutPick(seed, 18, 3, variant)];
    shapes.push({ d: ring(cx, cy, radius, radius * 0.94), fill: palette[2], fillRule: 'evenodd', name: 'Badge ring' });
    if (layoutPick(seed, 19, 3, variant) !== 2) {
      shapes.push({ d: ring(cx, cy, radius * 0.74, radius * 0.715), fill: palette[4], fillRule: 'evenodd', name: 'Inner ring' });
    }
    const glyphScale = [0.4, 0.36, 0.43][layoutPick(seed, 20, 3, variant)];
    shapes.push(...harmonise(silhouette(motif, cx, cy + (motif === 'mountain' || motif === 'tree' || motif === 'city' ? size * 0.03 : 0), size * glyphScale, rng), palette));
  } else if (!(horizon && motif === 'abstract')) {
    const subjectSize = size * (horizon ? 0.42 : 0.62);
    const ridden = motif === 'horse' && keyword(prompt, ['riding', 'rider', 'cowboy', 'equestrian', 'astronaut', 'jockey', 'knight']);
    shapes.push(...harmonise(silhouette(motif, width * (horizon ? 0.34 : 0.5), height * (horizon ? 0.58 : 0.52), subjectSize, rng, ridden), palette));
    // "Cat and moon" / "dog with flowers": honour the second subject instead of
    // silently dropping it. Landscape prompts already get their sun/layers.
    const secondary = motifs.find((entry) => entry !== motif && !(motif === 'horse' && entry === 'rocket'));
    if (secondary && !horizon && secondary !== 'abstract') {
      shapes.push(
        ...harmonise(
          silhouette(secondary, width * 0.8, height * 0.23, size * 0.19, rng),
          palette,
        ).map((shape) => ({ ...shape, opacity: (shape.opacity ?? 1) * 0.92, name: `${shape.name ?? 'Detail'} · ${secondary}` })),
      );
    }
    if (dark || keyword(prompt, ['space', 'galaxy', 'stars'])) {
      for (let index = 0; index < 26; index++) {
        shapes.push({
          d: star(rng() * width, rng() * height * 0.55, size * (0.004 + rng() * 0.008), size * 0.002, 4),
          fill: palette[1],
          opacity: 0.45 + rng() * 0.45,
        });
      }
    }
  }

  // Subtle texture honours the detail control without cluttering the subject.
  // All flecks share one compound path so the layer panel stays readable
  // instead of gaining two dozen one-pixel shapes.
  const speckCount = Math.round(16 * detail);
  const flecks: string[] = [];
  for (let speck = 0; speck < speckCount; speck++) {
    const x = rng() * width;
    const y = rng() * height;
    flecks.push(circle(x, y, size * (0.0012 + rng() * 0.0028)));
  }
  if (flecks.length) {
    shapes.push({ d: flecks.join(' '), fill: palette[4], opacity: 0.24, name: 'Paper grain' });
  }

  if (keyword(prompt, ['frame', 'border', 'poster'])) {
    const margin = size * 0.04;
    shapes.push({
      d: `M${n(margin)} ${n(margin)}H${n(width - margin)}V${n(height - margin)}H${n(margin)}Z`,
      stroke: palette[0],
      strokeWidth: Math.max(1.2, size * 0.0016),
      opacity: 0.4,
      name: 'Frame',
    });
    shapes.push({
      d: `M${n(margin * 1.7)} ${n(margin * 1.7)}H${n(width - margin * 1.7)}V${n(height - margin * 1.7)}H${n(margin * 1.7)}Z`,
      stroke: palette[0],
      strokeWidth: Math.max(0.8, size * 0.0008),
      opacity: 0.22,
      name: 'Frame inner',
    });
  }

  if (lineArt) {
    // Monochrome line work, not a tinted outline. Using each shape's fill as
    // its stroke made pale subjects (cream cup bodies, light petals) vanish
    // against a light ground.
    const byTone = [...palette].sort((a, b) => luminance(a) - luminance(b));
    const lineInk = background && luminance(background) < 0.42 ? byTone[byTone.length - 1] : byTone[0];
    for (const shape of shapes) {
      if (shape.name === 'Background' || shape.name === 'Horizon') continue;
      shape.stroke = lineInk;
      shape.fill = 'none';
      shape.strokeWidth = Math.max(2, size * 0.007);
    }
  }

  return fitArtwork({
    width,
    height,
    background,
    shapes: ensureContrast(shapes, palette, background),
    title: prompt.slice(0, 90),
    metadata: { engine: 'local prompt vectors', motif, palette: palette.join(' '), seed: String(seed) },
  });
}
