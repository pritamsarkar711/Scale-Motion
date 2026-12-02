/**
 * Local prompt-to-vector engine.
 *
 * The prompt is parsed into a subject, a palette and a composition. Geometry is
 * drawn locally with cubic paths, so the EPS/SVG/AI generators work offline and
 * no third-party image service can silently replace the requested subject.
 */
import { mulberry32, type Rng } from '../lib/random';
import type { VectorDoc, VectorShape } from './vector';
import { pathBounds, scalePath, translatePath } from './vectorGeometry';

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

export interface PromptVectorOptions {
  prompt: string;
  width: number;
  height: number;
  colors?: number;
  detail?: number;
  seed?: number;
  background?: boolean;
  style?: VectorStyle;
}

interface Point {
  x: number;
  y: number;
}

type Motif = 'cat' | 'dog' | 'fox' | 'bird' | 'flower' | 'leaf' | 'mountain' | 'wave' | 'tree' | 'city' | 'house' | 'rocket' | 'car' | 'boat' | 'plane' | 'coffee' | 'camera' | 'fish' | 'whale' | 'butterfly' | 'heart' | 'star' | 'sun' | 'bottle' | 'music' | 'robot' | 'book' | 'balloon' | 'cactus' | 'carrot' | 'wheat' | 'cloud' | 'rain' | 'snow' | 'cart' | 'bag' | 'truck' | 'wallet' | 'chat' | 'bell' | 'dumbbell' | 'bicycle' | 'surfboard' | 'rollingpin' | 'bee' | 'palm' | 'lotus' | 'cocoa' | 'razor' | 'comb' | 'headphones' | 'globe' | 'pin' | 'lightning' | 'plate' | 'fork' | 'knife' | 'glass' | 'pepper' | 'pencil' | 'cheese' | 'mask' | 'castle' | 'rooster' | 'meditation' | 'atom' | 'compass' | 'bear' | 'dinosaur' | 'reindeer' | 'horse' | 'croissant' | 'abstract' | 'owl' | 'hummingbird' | 'eagle' | 'sunflower' | 'hibiscus' | 'mushroom' | 'fern' | 'coral' | 'moon' | 'clock' | 'calendar' | 'umbrella' | 'lamp' | 'armchair' | 'scissors' | 'palette' | 'microscope' | 'telescope' | 'key' | 'envelope' | 'teapot' | 'basket' | 'laurel' | 'sunburst' | 'face' | 'lighthouse' | 'beer' | 'jar' | 'planet' | 'flask' | 'notebook' | 'cutlery';

const TAU = Math.PI * 2;

function n(value: number): string {
  return (Math.round(value * 100) / 100).toString();
}

function circle(cx: number, cy: number, r: number): string {
  const k = 0.5522847498 * r;
  return `M${n(cx - r)} ${n(cy)}C${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)}C${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)}C${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)}C${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)}Z`;
}

function ellipse(cx: number, cy: number, rx: number, ry: number, rotation = 0): string {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const points: string[] = [];
  const steps = 36;
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * TAU;
    const x = Math.cos(angle) * rx;
    const y = Math.sin(angle) * ry;
    points.push(`${i === 0 ? 'M' : 'L'}${n(cx + x * cos - y * sin)} ${n(cy + x * sin + y * cos)}`);
  }
  return `${points.join(' ')}Z`;
}

function poly(points: { x: number; y: number }[]): string {
  return `${points.map((point, index) => `${index === 0 ? 'M' : 'L'}${n(point.x)} ${n(point.y)}`).join(' ')}Z`;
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
  { motif: 'face', words: ['face', 'profile', 'woman', 'man', 'character'] },
  { motif: 'lighthouse', words: ['lighthouse', 'light house', 'beacon'] },
  { motif: 'beer', words: ['beer', 'ale', 'brewery', 'pint', 'pub', 'lager'] },
  { motif: 'jar', words: ['jar', 'honey jar', 'honey pot', 'preserve', 'jam'] },
  { motif: 'planet', words: ['planet', 'saturn', 'jupiter', 'world globe', 'ringed planet'] },
  { motif: 'cat', words: ['cat', 'kitten', 'feline', 'tiger', 'lion', 'leopard', 'panther'] },
  { motif: 'dog', words: ['dog', 'puppy', 'canine', 'wolf', 'husky', 'groomer', 'grooming'] },
  { motif: 'fox', words: ['fox', 'vixen'] },
  { motif: 'bird', words: ['bird', 'parrot', 'crow', 'swan', 'flamingo', 'peacock', 'sparrow', 'robin'] },
  { motif: 'flower', words: ['flower', 'rose', 'lotus', 'blossom', 'daisy', 'floral', 'botanical', 'bloom', 'bouquet'] },
  { motif: 'leaf', words: ['leaf', 'plant', 'fern', 'tree', 'pine', 'oak', 'maple', 'foliage', 'branch', 'monstera', 'tropical', 'jungle'] },
  { motif: 'mountain', words: ['mountain', 'hill', 'peak', 'alps', 'himalaya'] },
  { motif: 'wave', words: ['wave', 'ocean wave', 'sea', 'beach', 'coast', 'tide', 'seascape'] },
  { motif: 'city', words: ['city', 'skyline', 'building', 'architecture', 'town', 'street'] },
  { motif: 'house', words: ['house', 'home', 'cottage', 'cabin', 'hut', 'villa'] },
  { motif: 'boat', words: ['boat', 'ship', 'sail', 'yacht', 'canoe', 'harbour', 'harbor'] },
  { motif: 'plane', words: ['plane', 'airplane', 'aircraft', 'jet', 'flight', 'airline'] },
  { motif: 'bottle', words: ['bottle', 'perfume', 'wine bottle', 'cosmetic', 'skincare', 'serum', 'vase', 'pottery', 'ceramic'] },
  { motif: 'flask', words: ['flask', 'erlenmeyer', 'chemistry', 'test tube', 'beaker', 'lab glass'] },
  { motif: 'music', words: ['music', 'guitar', 'note', 'song', 'concert', 'sound', 'audio'] },
  { motif: 'robot', words: ['robot', 'android', 'machine', 'bot', 'automation'] },
  { motif: 'book', words: ['book', 'bookstore', 'library', 'read', 'publish', 'novel'] },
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
  { motif: 'horse', words: ['horse', 'pony', 'stallion', 'mare', 'riding', 'rider', 'equestrian', 'cowboy', 'jockey'] },
  { motif: 'croissant', words: ['croissant', 'pastry', 'bakery', 'baguette', 'bread'] },
  { motif: 'rocket', words: ['rocket', 'astronaut', 'cosmos', 'launch', 'spacecraft'] },
  { motif: 'car', words: ['car', 'vehicle', 'auto', 'truck', 'road'] },
  { motif: 'coffee', words: ['coffee', 'cup', 'tea', 'cafe', 'mug', 'bean', 'beans', 'roast', 'roasted', 'espresso', 'barista'] },
  { motif: 'camera', words: ['camera', 'photo', 'lens', 'film'] },
  { motif: 'fish', words: ['fish', 'shark', 'aquarium', 'trout', 'salmon'] },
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
  { motif: 'lightning', words: ['lightning', 'bolt', 'energy', 'power', 'electric'] },
  { motif: 'plate', words: ['plate', 'dish', 'menu'] },
  { motif: 'cutlery', words: ['fork and knife', 'knife and fork', 'cutlery', 'silverware', 'flatware'] },
  { motif: 'fork', words: ['fork', 'utensil'] },
  { motif: 'knife', words: ['knife', 'blade', 'chef knife', 'kitchen knife'] },
  { motif: 'glass', words: ['glass', 'wine glass', 'wineglass', 'wine goblet', 'goblet', 'cocktail', 'drink'] },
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

const PALETTE_COMBOS: { words: string[]; palette: string[] }[] = [
  { words: ['sage', 'cream', 'botanical', 'eucalyptus', 'olive'], palette: ['#26362d', '#f5f1e6', '#7e9b82', '#c9d4b7', '#b18a58'] },
  { words: ['earth', 'terracotta', 'desert', 'clay', 'sand', 'dune'], palette: PALETTES.earth },
  { words: ['space', 'cosmos', 'galaxy', 'astronaut', 'night'], palette: PALETTES.space },
  { words: ['ocean', 'sea', 'beach', 'coast', 'wave'], palette: PALETTES.ocean },
  { words: ['forest', 'tree', 'jungle', 'leaf', 'nature'], palette: PALETTES.forest },
  { words: ['sunflower', 'marigold'], palette: PALETTES.sunflower },
  { words: ['bee', 'honey', 'honeycomb', 'beekeeping'], palette: PALETTES.honey },
  { words: ['golden hour'], palette: PALETTES.sunset },
  { words: ['sunset', 'sunrise', 'dusk'], palette: PALETTES.sunset },
  { words: ['pastel', 'candy', 'playful', 'pink'], palette: PALETTES.candy },
  { words: ['minimal', 'monochrome', 'black', 'white', 'noir'], palette: PALETTES.mono },
  { words: ['retro', 'vintage', 'festival', 'heritage'], palette: PALETTES.earth },
  { words: ['premium', 'luxury', 'award', 'elegant'], palette: ['#241a20', '#f6efe2', '#9a2f45', '#c9a45c', '#5f6b4d'] },
  { words: ['primary colors', 'primary colours', 'bauhaus'], palette: ['#17181a', '#f5f0e4', '#d94b45', '#e6b73c', '#2f5f9e'] },
];

function firstIndex(text: string, words: string[]): number {
  let earliest = -1;
  for (const word of words) {
    const match = new RegExp(`(^|[^a-z])${word}(s|es)?([^a-z]|$)`, 'i').exec(text);
    if (match && (earliest < 0 || match.index < earliest)) earliest = match.index;
  }
  return earliest;
}

function luminance(hex: string): number {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((value) => value + value).join('') : clean;
  const channels = [0, 2, 4].map((index) => parseInt(full.slice(index, index + 2), 16) / 255);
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

/** Re-colours every built-in motif ink so the requested palette is honoured. */
function harmonise(shapes: VectorShape[], palette: string[]): VectorShape[] {
  const accents = [palette[2], palette[3], palette[4]].filter(Boolean);
  const remap = (colour: string | undefined): string | undefined => {
    if (!colour || colour === 'none' || !colour.startsWith('#')) return colour;
    const light = luminance(colour);
    if (light > 0.82) return palette[1];
    if (light < 0.16) return palette[2];
    let best = accents[0];
    let bestScore = Infinity;
    for (const accent of accents) {
      const score = colorDistance(colour, accent);
      if (score < bestScore) {
        bestScore = score;
        best = accent;
      }
    }
    return best;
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
  return shapes.map((shape) => {
    const next = { ...shape };
    // The page plate is the reference colour, not artwork. Recolouring it with
    // the ink made dark-on-dark coffee badges and erased line art entirely.
    if (next.name === 'Background') return next;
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

function motifFor(prompt: string): Motif {
  // "Astronaut riding a horse" is a rider, not a rocket: when the prompt names
  // an equestrian subject, let the mount carry the composition.
  if (keyword(prompt, ['horse', 'pony', 'stallion', 'mare', 'riding', 'rider', 'equestrian', 'cowboy', 'jockey'])) return 'horse';
  const found = motifsFor(prompt);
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
export function styleFor(prompt: string): Exclude<VectorStyle, 'auto'> | null {
  // A ribbon/award prompt that also says "badge" is still a ribbon mark; the
  // more specific construction wins over the generic emblem container.
  if (keyword(prompt, ['ribbon', 'silk', 'flowing', 'streamer', 'banner', 'award'])) return 'ribbon';
  if (keyword(prompt, ['logo', 'badge', 'emblem', 'crest', 'stamp', 'monogram', 'seal'])) return 'emblem';
  if (keyword(prompt, ['isometric', 'voxel', 'block city', '3d grid'])) return 'isometric';
  if (keyword(prompt, ['celestial', 'galaxy', 'cosmic', 'astrology', 'zodiac', 'constellation', 'nebula', 'orbit'])) return 'celestial';
  if (keyword(prompt, ['pattern', 'seamless', 'wallpaper', 'repeat', 'tileable'])) return 'pattern';
  if (keyword(prompt, ['botanical', 'foliage', 'eucalyptus', 'fern', 'wreath', 'floral arrangement', 'wildflower', 'wildflowers'])) return 'botanical';
  if (keyword(prompt, ['terrain', 'topographic', 'topography', 'landscape', 'desert', 'dune', 'savanna', 'valley'])) return 'terrain';
  if (keyword(prompt, ['art deco', 'deco', 'swiss poster', 'editorial poster', 'typographic poster', 'bauhaus', 'abstract geometric poster', 'psychedelic', 'festival poster'])) return 'poster';
  return null;
}

function silhouette(motif: Motif, cx: number, cy: number, size: number, rng: Rng, withRider = false): VectorShape[] {
  const h = size;
  const w = size;
  switch (motif) {
    case 'cat':
      return [
        { d: `M${n(cx - w * 0.3)} ${n(cy + h * 0.48)}C${n(cx - w * 0.38)} ${n(cy + h * 0.06)} ${n(cx - w * 0.18)} ${n(cy + h * 0.02)} ${n(cx)} ${n(cy + h * 0.04)}C${n(cx + w * 0.2)} ${n(cy + h * 0.06)} ${n(cx + w * 0.36)} ${n(cy + h * 0.16)} ${n(cx + w * 0.3)} ${n(cy + h * 0.48)}Z`, fill: '#1b1d1b', name: 'Cat body' },
        { d: `${circle(cx, cy - h * 0.18, w * 0.2)}`, fill: '#1b1d1b', name: 'Cat head' },
        { d: poly([{ x: cx - w * 0.2, y: cy - h * 0.26 }, { x: cx - w * 0.12, y: cy - h * 0.48 }, { x: cx - w * 0.02, y: cy - h * 0.28 }]), fill: '#1b1d1b' },
        { d: poly([{ x: cx + w * 0.2, y: cy - h * 0.26 }, { x: cx + w * 0.12, y: cy - h * 0.48 }, { x: cx + w * 0.02, y: cy - h * 0.28 }]), fill: '#1b1d1b' },
        { d: `${circle(cx - w * 0.075, cy - h * 0.2, w * 0.025)} ${circle(cx + w * 0.075, cy - h * 0.2, w * 0.025)}`, fill: '#f6f2e8' },
        { d: `M${n(cx + w * 0.28)} ${n(cy + h * 0.28)}C${n(cx + w * 0.52)} ${n(cy + h * 0.18)} ${n(cx + w * 0.48)} ${n(cy - h * 0.06)} ${n(cx + w * 0.38)} ${n(cy - h * 0.12)}`, stroke: '#1b1d1b', strokeWidth: Math.max(2, w * 0.055) },
      ];
    case 'fox':
      return [
        { d: `${ellipse(cx - w * 0.05, cy + h * 0.16, w * 0.27, h * 0.16, -0.05)}`, fill: '#1b1d1b', name: 'Fox body' },
        { d: `${circle(cx + w * 0.2, cy - h * 0.08, w * 0.15)}`, fill: '#1b1d1b', name: 'Fox head' },
        { d: poly([{ x: cx + w * 0.09, y: cy - h * 0.16 }, { x: cx + w * 0.08, y: cy - h * 0.36 }, { x: cx + w * 0.2, y: cy - h * 0.2 }]), fill: '#1b1d1b', name: 'Ear left' },
        { d: poly([{ x: cx + w * 0.25, y: cy - h * 0.2 }, { x: cx + w * 0.34, y: cy - h * 0.34 }, { x: cx + w * 0.36, y: cy - h * 0.12 }]), fill: '#1b1d1b', name: 'Ear right' },
        { d: `M${n(cx + w * 0.32)} ${n(cy - h * 0.07)}L${n(cx + w * 0.44)} ${n(cy - h * 0.03)}L${n(cx + w * 0.32)} ${n(cy + h * 0.01)}Z`, fill: '#1b1d1b', name: 'Muzzle' },
        { d: `M${n(cx - w * 0.25)} ${n(cy + h * 0.2)}C${n(cx - w * 0.5)} ${n(cy + h * 0.12)} ${n(cx - w * 0.48)} ${n(cy - h * 0.12)} ${n(cx - w * 0.36)} ${n(cy - h * 0.08)}C${n(cx - w * 0.3)} ${n(cy + h * 0.02)} ${n(cx - w * 0.24)} ${n(cy + h * 0.1)} ${n(cx - w * 0.2)} ${n(cy + h * 0.18)}Z`, fill: '#d9ad3f', name: 'Tail' },
        { d: `M${n(cx + w * 0.14)} ${n(cy + h * 0.12)}C${n(cx + w * 0.22)} ${n(cy + h * 0.18)} ${n(cx + w * 0.26)} ${n(cy + h * 0.26)} ${n(cx + w * 0.28)} ${n(cy + h * 0.32)}`, stroke: '#f6f2e8', strokeWidth: Math.max(3, w * 0.055), name: 'Chest' },
        { d: circle(cx + w * 0.25, cy - h * 0.11, w * 0.022), fill: '#f6f2e8' },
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
        { d: `M${n(cx - w * 0.24)} ${n(cy - h * 0.08)}L${n(cx - w * 0.18)} ${n(cy + h * 0.28)}L${n(cx + w * 0.18)} ${n(cy + h * 0.28)}L${n(cx + w * 0.24)} ${n(cy - h * 0.08)}Z`, fill: '#eef1ff' },
        { d: ring(cx + w * 0.26, cy + h * 0.06, w * 0.11, w * 0.065), fill: '#eef1ff', fillRule: 'evenodd' },
        { d: ellipse(cx, cy - h * 0.08, w * 0.24, h * 0.045), fill: '#8a5a3b' },
        { d: `M${n(cx - w * 0.1)} ${n(cy - h * 0.24)}C${n(cx - w * 0.18)} ${n(cy - h * 0.4)} ${n(cx - w * 0.02)} ${n(cy - h * 0.44)} ${n(cx - w * 0.1)} ${n(cy - h * 0.6)}`, stroke: '#c8c6bf', strokeWidth: Math.max(2, w * 0.025) },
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
        { d: `${ellipse(cx - w * 0.02, cy + h * 0.04, w * 0.34, h * 0.2, -0.08)}`, fill: '#2c8c99', name: 'Whale body' },
        { d: poly([{ x: cx - w * 0.32, y: cy + h * 0.02 }, { x: cx - w * 0.5, y: cy - h * 0.16 }, { x: cx - w * 0.46, y: cy + h * 0.02 }, { x: cx - w * 0.5, y: cy + h * 0.2 }]), fill: '#7cc6bd', name: 'Tail' },
        { d: `M${n(cx + w * 0.02)} ${n(cy + h * 0.16)}C${n(cx - w * 0.06)} ${n(cy + h * 0.3)} ${n(cx - w * 0.2)} ${n(cy + h * 0.26)} ${n(cx - w * 0.24)} ${n(cy + h * 0.34)}C${n(cx - w * 0.06)} ${n(cy + h * 0.38)} ${n(cx + w * 0.12)} ${n(cy + h * 0.3)} ${n(cx + w * 0.14)} ${n(cy + h * 0.2)}Z`, fill: '#123f56', name: 'Fin' },
        { d: `M${n(cx + w * 0.12)} ${n(cy - h * 0.02)}C${n(cx + w * 0.2)} ${n(cy + h * 0.06)} ${n(cx + w * 0.1)} ${n(cy + h * 0.14)} ${n(cx - w * 0.04)} ${n(cy + h * 0.13)}`, stroke: '#e8f4f2', strokeWidth: Math.max(2, w * 0.025), opacity: 0.65, name: 'Belly line' },
        { d: circle(cx + w * 0.2, cy - h * 0.01, w * 0.026), fill: '#e8f4f2', name: 'Eye' },
        { d: `M${n(cx + w * 0.08)} ${n(cy - h * 0.15)}C${n(cx + w * 0.04)} ${n(cy - h * 0.3)} ${n(cx + w * 0.12)} ${n(cy - h * 0.38)} ${n(cx + w * 0.08)} ${n(cy - h * 0.46)}M${n(cx + w * 0.15)} ${n(cy - h * 0.14)}C${n(cx + w * 0.12)} ${n(cy - h * 0.26)} ${n(cx + w * 0.2)} ${n(cy - h * 0.34)} ${n(cx + w * 0.17)} ${n(cy - h * 0.4)}`, stroke: '#7cc6bd', strokeWidth: Math.max(2, w * 0.022), opacity: 0.8, name: 'Spout' },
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
        { d: rounded(cx - w * 0.26, cy - h * 0.22, w * 0.52, h * 0.32, w * 0.06), fill: '#1b1d1b' },
        { d: rounded(cx - w * 0.18, cy + h * 0.12, w * 0.36, h * 0.26, w * 0.04), fill: '#2c8c99' },
        { d: circle(cx - w * 0.09, cy - h * 0.07, w * 0.045), fill: '#f6f2e8' },
        { d: circle(cx + w * 0.09, cy - h * 0.07, w * 0.045), fill: '#f6f2e8' },
        { d: rounded(cx - w * 0.1, cy + h * 0.18, w * 0.2, h * 0.035, w * 0.01), fill: '#f6f2e8' },
        { d: `M${n(cx)} ${n(cy - h * 0.22)}L${n(cx)} ${n(cy - h * 0.34)}`, stroke: '#1b1d1b', strokeWidth: Math.max(2, w * 0.03) },
        { d: circle(cx, cy - h * 0.37, w * 0.035), fill: '#d9ad3f' },
        { d: `M${n(cx - w * 0.26)} ${n(cy - h * 0.04)}L${n(cx - w * 0.38)} ${n(cy + h * 0.08)}M${n(cx + w * 0.26)} ${n(cy - h * 0.04)}L${n(cx + w * 0.38)} ${n(cy + h * 0.08)}`, stroke: '#1b1d1b', strokeWidth: Math.max(2, w * 0.028) },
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
              { d: rounded(cx - w * 0.075, cy - h * 0.28, w * 0.15, h * 0.26, w * 0.06), fill: '#355c9a', name: 'Rider jacket' },
              { d: circle(cx - w * 0.01, cy - h * 0.32, w * 0.075), fill: '#f6f2e8', name: 'Rider helmet' },
              { d: `M${n(cx - w * 0.075)} ${n(cy - h * 0.3)}C${n(cx - w * 0.1)} ${n(cy - h * 0.36)} ${n(cx - w * 0.04)} ${n(cy - h * 0.38)} ${n(cx + w * 0.02)} ${n(cy - h * 0.35)}`, fill: '#355c9a', opacity: 0.9, name: 'Rider visor' },
              { d: `M${n(cx + w * 0.05)} ${n(cy - h * 0.22)}L${n(cx + w * 0.16)} ${n(cy - h * 0.1)}`, stroke: '#355c9a', strokeWidth: Math.max(4, w * 0.045), name: 'Rider arm' },
              { d: `M${n(cx - w * 0.03)} ${n(cy - h * 0.02)}L${n(cx + w * 0.02)} ${n(cy + h * 0.22)}`, stroke: '#2c2119', strokeWidth: Math.max(4, w * 0.045), name: 'Rider leg' },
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
    case 'wheat':
      return [
        { d: `M${n(cx)} ${n(cy + h * 0.5)}L${n(cx)} ${n(cy - h * 0.36)}`, stroke: '#a7653d', strokeWidth: Math.max(2, w * 0.02), name: 'Wheat stem' },
        ...Array.from({ length: 6 }, (_, index) => {
          const y = cy - h * 0.2 + index * h * 0.105;
          return [
            { d: ellipse(cx - w * 0.075, y, w * 0.06, h * 0.035, -0.55), fill: '#d9ad3f', name: 'Wheat grain' },
            { d: ellipse(cx + w * 0.075, y, w * 0.06, h * 0.035, 0.55), fill: '#d9ad3f', name: 'Wheat grain' },
          ];
        }).flat(),
        { d: ellipse(cx, cy - h * 0.34, w * 0.04, h * 0.09), fill: '#d9ad3f', name: 'Wheat tip' },
      ];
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
    case 'truck':
      return [
        { d: rounded(cx - w * 0.36, cy - h * 0.16, w * 0.46, h * 0.3, w * 0.03), fill: '#355c9a', name: 'Truck cargo' },
        { d: rounded(cx + w * 0.08, cy - h * 0.1, w * 0.22, h * 0.24, w * 0.03), fill: '#2c8c99', name: 'Truck cab' },
        { d: rounded(cx + w * 0.12, cy - h * 0.06, w * 0.13, h * 0.09, w * 0.012), fill: '#e8f4f2', opacity: 0.8, name: 'Truck window' },
        { d: circle(cx - w * 0.2, cy + h * 0.18, w * 0.055), fill: '#1a1d22', name: 'Truck wheel' },
        { d: circle(cx + w * 0.16, cy + h * 0.18, w * 0.055), fill: '#1a1d22', name: 'Truck wheel' },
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
    case 'lotus':
      return [
        ...[-2, -1, 0, 1, 2].map((slot) => ({
          d: ellipse(cx + slot * w * 0.1, cy - h * 0.02 - Math.abs(slot) * h * 0.015, w * 0.085, h * 0.24, slot * 0.32),
          fill: slot === 0 ? '#d37893' : slot % 2 ? '#c9a0c0' : '#e6b7cc',
          name: 'Lotus petal',
        })),
        { d: ellipse(cx, cy + h * 0.06, w * 0.3, h * 0.08), fill: '#7e9b82', name: 'Lotus leaf' },
        { d: circle(cx, cy + h * 0.02, w * 0.035), fill: '#d9ad3f', name: 'Lotus centre' },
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
    case 'hibiscus':
      return [
        ...Array.from({ length: 5 }, (_, index) => {
          const angle = (index / 5) * TAU - Math.PI / 2;
          return {
            d: ellipse(cx + Math.cos(angle) * w * 0.18, cy - h * 0.1 + Math.sin(angle) * w * 0.18, w * 0.14, h * 0.21, angle),
            fill: index % 2 ? '#e2725b' : '#d37893',
            name: `Hibiscus petal ${index + 1}`,
          };
        }),
        { d: circle(cx, cy - h * 0.1, w * 0.075), fill: '#6b1f2a', name: 'Hibiscus centre' },
        { d: `M${n(cx)} ${n(cy - h * 0.1)}C${n(cx + w * 0.06)} ${n(cy - h * 0.25)} ${n(cx + w * 0.13)} ${n(cy - h * 0.3)} ${n(cx + w * 0.18)} ${n(cy - h * 0.36)}`, stroke: '#d9ad3f', strokeWidth: Math.max(2, w * 0.018), name: 'Hibiscus stamen' },
        { d: `${circle(cx + w * 0.18, cy - h * 0.36, w * 0.028)} ${circle(cx + w * 0.23, cy - h * 0.32, w * 0.02)}`, fill: '#e8b23a', name: 'Hibiscus anther' },
        { d: `M${n(cx)} ${n(cy + h * 0.12)}V${n(cy + h * 0.9)}`, stroke: '#2f6b52', strokeWidth: Math.max(3, w * 0.04), name: 'Hibiscus stem' },
        { d: leaf(cx - w * 0.03, cy + h * 0.42, w * 0.28, w * 0.09, 2.5), fill: '#4f7a5a', name: 'Hibiscus leaf' },
      ];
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
          const inner = w * (index % 3 === 0 ? 0.26 : 0.285);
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
        { d: rounded(cx - w * 0.25, cy - h * 0.34, w * 0.5, h * 0.56, w * 0.09), fill: '#4f7a5a', name: 'Armchair back' },
        { d: rounded(cx - w * 0.33, cy + h * 0.02, w * 0.66, h * 0.24, w * 0.08), fill: '#5e8f73', name: 'Armchair seat' },
        { d: `${rounded(cx - w * 0.44, cy - h * 0.1, w * 0.14, h * 0.34, w * 0.06)} ${rounded(cx + w * 0.3, cy - h * 0.1, w * 0.14, h * 0.34, w * 0.06)}`, fill: '#3f6b45', name: 'Armchair arms' },
        { d: `M${n(cx - w * 0.26)} ${n(cy + h * 0.26)}V${n(cy + h * 0.42)}M${n(cx + w * 0.26)} ${n(cy + h * 0.26)}V${n(cy + h * 0.42)}`, stroke: '#2c2119', strokeWidth: Math.max(3, w * 0.028), name: 'Armchair legs' },
        { d: rounded(cx - w * 0.18, cy - h * 0.24, w * 0.36, h * 0.26, w * 0.05), fill: '#a7b98a', opacity: 0.45, name: 'Armchair cushion' },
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
        { d: rounded(cx - w * 0.3, cy - h * 0.3, w * 0.6, h * 0.14, w * 0.04), fill: '#5b4636', name: 'Jar lid' },
        { d: rounded(cx - w * 0.2, cy + h * 0.0, w * 0.4, h * 0.24, w * 0.02), fill: '#f6efe2', name: 'Jar label' },
        { d: `M${n(cx - w * 0.12)} ${n(cy + h * 0.12)}H${n(cx + w * 0.12)}M${n(cx - w * 0.08)} ${n(cy + h * 0.19)}H${n(cx + w * 0.08)}`, stroke: '#8a5a3b', strokeWidth: Math.max(2, w * 0.018), name: 'Jar label rule' },
        { d: ellipse(cx, cy + h * 0.36, w * 0.24, h * 0.06), fill: '#c9a45c', opacity: 0.5, name: 'Jar shadow' },
      ];
    default: {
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
): VectorDoc {
  const shapes: VectorShape[] = [];
  const size = Math.min(width, height);
  const cx = width / 2;
  const cy = height / 2;
  if (background) shapes.push({ d: `M0 0H${n(width)}V${n(height)}H0Z`, fill: background, name: 'Background' });
  const ink = palette[0];
  const paper = palette[1];

  if (style === 'emblem') {
    const radius = size * 0.34;
    const celestial = keyword(prompt, ['celestial', 'astrology', 'zodiac', 'orbit', 'constellation', 'galaxy', 'cosmic', 'stars', 'star', 'eclipse']);
    const variant = celestial ? 'ring' : (['ring', 'stamp', 'shield', 'arch'] as const)[hash(prompt) % 4];
    if (variant === 'ring') {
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
    } else if (variant === 'stamp') {
      const side = radius * 1.86;
      shapes.push({ d: rounded(cx - side / 2, cy - side / 2, side, side, side * 0.1), fill: palette[2], opacity: 0.1, name: 'Stamp halo' });
      shapes.push({ d: rounded(cx - side / 2, cy - side / 2, side, side, side * 0.1), stroke: palette[2], strokeWidth: Math.max(4, size * 0.006), name: 'Stamp border' });
      shapes.push({ d: rounded(cx - side * 0.41, cy - side * 0.41, side * 0.82, side * 0.82, side * 0.06), stroke: palette[4], strokeWidth: Math.max(1.4, size * 0.002), opacity: 0.65, name: 'Stamp inner' });
    } else if (variant === 'shield') {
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
    const hero = harmonise(silhouette(glyph === 'star' && !celestial ? 'star' : glyph, cx, cy + size * 0.005, size * (glyph === 'abstract' ? 0.34 : 0.44), rng), palette);
    shapes.push(...hero);
    const covered = glyph === 'cutlery' ? ['fork', 'knife'] : glyph === 'flask' ? ['bottle'] : [];
    const supporting = motifsFor(prompt)
      .filter((entry) => entry !== glyph && entry !== 'abstract' && !covered.includes(entry))
      .slice(0, 2);
    supporting.forEach((entry, index) => {
      const spread = supporting.length === 1 ? 0 : 1;
      const px = cx + (index === 0 ? -1 : 1) * radius * 0.46 * spread;
      const py = cy + radius * 0.47;
      shapes.push(...harmonise(silhouette(entry, px, py, size * 0.15, rng), palette));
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
    // A botanical plate must show the plant the prompt names. The generic
    // three-stem arrangement is a lovely eucalyptus study, but using it for
    // "mushroom" or "fern" replaced the subject with unrelated flowers.
    const botanicalMotif = motifsFor(prompt)[0] ?? 'flower';
    if (botanicalMotif === 'mushroom' || botanicalMotif === 'fern' || botanicalMotif === 'sunflower' || botanicalMotif === 'hibiscus') {
      if (botanicalMotif === 'mushroom') {
        const mushrooms = [
          { x: 0.34, y: 0.68, scale: 0.3 },
          { x: 0.54, y: 0.52, scale: 0.34 },
          { x: 0.7, y: 0.74, scale: 0.21 },
        ];
        for (const mushroom of mushrooms) {
          shapes.push(...harmonise(silhouette('mushroom', width * mushroom.x, height * mushroom.y, size * mushroom.scale, rng), palette));
        }
      } else if (botanicalMotif === 'fern') {
        const fronds = [
          { x: 0.36, y: 0.6, scale: 0.48, tilt: -0.08 },
          { x: 0.52, y: 0.53, scale: 0.58, tilt: 0.04 },
          { x: 0.68, y: 0.62, scale: 0.44, tilt: 0.1 },
        ];
        for (const frond of fronds) {
          shapes.push(...harmonise(silhouette('fern', width * frond.x + size * frond.tilt, height * frond.y, size * frond.scale, rng), palette));
        }
      } else {
        const blooms = [
          { x: 0.38, y: 0.34, scale: 0.58 },
          { x: 0.68, y: 0.55, scale: 0.4 },
        ];
        for (const bloom of blooms) {
          shapes.push(...harmonise(silhouette(botanicalMotif, width * bloom.x, height * bloom.y, size * bloom.scale, rng), palette));
        }
      }
      shapes.push({
        d: `M${n(width * 0.16)} ${n(height * 0.92)}H${n(width * 0.84)}`,
        stroke: palette[2],
        strokeWidth: Math.max(1.5, size * 0.002),
        opacity: 0.35,
        name: 'Botanical ground',
      });
      for (let contour = 0; contour < 5; contour++) {
        const y = height * (0.18 + contour * 0.15);
        shapes.push({
          d: `M0 ${n(y)}C${n(width * 0.25)} ${n(y - size * 0.014)} ${n(width * 0.65)} ${n(y + size * 0.018)} ${n(width)} ${n(y - size * 0.005)}`,
          stroke: palette[1],
          strokeWidth: Math.max(1, size * 0.0011),
          opacity: 0.18,
          name: 'Contour',
        });
      }
      return fitArtwork({
        width,
        height,
        background,
        shapes: ensureContrast(shapes, palette, background),
        title: prompt.slice(0, 90),
        metadata: { engine: 'local prompt vectors', motif: botanicalMotif, style: 'botanical', palette: palette.join(' '), seed: String(seed) },
      });
    }
    const stems = 3 + Math.round(rng() * 2);
    for (let stem = 0; stem < stems; stem++) {
      const x = width * (0.24 + stem * 0.17 + rng() * 0.03);
      const top = height * (0.15 + rng() * 0.1);
      const sway = size * (0.02 + rng() * 0.05) * (stem % 2 ? -1 : 1);
      shapes.push({
        d: `M${n(x)} ${n(height * 0.92)}C${n(x - sway)} ${n(height * 0.66)} ${n(x + sway)} ${n(height * 0.4)} ${n(x + sway * 0.4)} ${n(top)}`,
        stroke: palette[2],
        strokeWidth: Math.max(2, size * 0.0045),
        opacity: 0.9,
        name: 'Stem',
      });
      const leaves = 5 + Math.round(detail * 4);
      for (let index = 0; index < leaves; index++) {
        const t = 0.18 + (index / leaves) * 0.66;
        const lx = x + Math.sin(t * 5 + stem) * size * 0.035;
        const ly = height * (0.92 - t * 0.7);
        const angle = (index % 2 ? -1 : 1) * (0.55 + rng() * 0.35);
        shapes.push({
          d: leaf(lx, ly, size * (0.07 + rng() * 0.07), size * (0.022 + rng() * 0.018), angle),
          fill: index % 3 === 0 ? palette[4] : palette[2],
          opacity: 0.62 + rng() * 0.3,
          name: 'Leaf',
        });
      }
      const bloom = 8 + Math.round(detail * 5);
      for (let petal = 0; petal < bloom; petal++) {
        const angle = (petal / bloom) * TAU + stem;
        const radius = size * (0.06 + rng() * 0.025);
        shapes.push({
          d: ellipse(x + sway * 0.4 + Math.cos(angle) * radius * 0.72, top + Math.sin(angle) * radius * 0.72, radius * 0.72, radius * 0.3, angle),
          fill: petal % 2 ? palette[3] : palette[4],
          opacity: 0.82,
          name: 'Petal',
        });
      }
      shapes.push({ d: circle(x + sway * 0.4, top, size * 0.032), fill: palette[0], name: 'Seed head' });
    }
    for (let contour = 0; contour < 6 + Math.round(detail * 4); contour++) {
      const y = height * (0.12 + contour * 0.135);
      shapes.push({
        d: `M0 ${n(y)}C${n(width * 0.25)} ${n(y - size * 0.018)} ${n(width * 0.65)} ${n(y + size * 0.022)} ${n(width)} ${n(y - size * 0.006)}`,
        stroke: palette[1],
        strokeWidth: Math.max(1, size * 0.0011),
        opacity: 0.2,
        name: 'Contour',
      });
    }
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
    const horizon = height * 0.56;
    const sky = mixHex(palette[1], palette[3], 0.1);
    shapes.push({ d: `M0 0H${n(width)}V${n(horizon)}H0Z`, fill: sky, name: 'Sky' });
    const sunX = width * 0.72;
    const sunY = height * 0.22;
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
    for (let ridge = 0; ridge < ridges; ridge++) {
      const base = horizon + (ridge / ridges) * height * 0.13;
      const amplitude = height * (0.1 - ridge * 0.012);
      const points: Point[] = [];
      const steps = 12;
      for (let step = 0; step <= steps; step++) {
        const x = (step / steps) * width;
        const taper = 0.68 + 0.32 * Math.sin((step / steps) * Math.PI);
        const profile =
          Math.sin(step * 0.62 + ridge * 1.9) * 0.55 +
          Math.sin(step * 1.37 + ridge * 0.8) * 0.28 +
          Math.cos(step * 0.21) * 0.17;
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
      const archRadius = size * 0.34;
      shapes.push({
        d: `M${n(cx - archRadius)} ${n(height * 0.7)}A${n(archRadius)} ${n(archRadius)} 0 0 1 ${n(cx + archRadius)} ${n(height * 0.7)}Z`,
        fill: palette[3],
        opacity: 0.16,
        name: 'Arch',
      });
      shapes.push({
        d: circle(cx, archTop + archRadius * 0.55, archRadius * 0.5),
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
          silhouette(glyph === 'abstract' ? 'mountain' : glyph, cx, height * 0.49, size * 0.42, rng),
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
    const columns = 5;
    const rows = 7;
    const cellW = width / columns;
    const cellH = height / rows;
    const geometric = keyword(prompt, ['geometric', 'bauhaus', 'grid', 'modular', 'minimal']);
    const tileMotif = motifsFor(prompt)[0] ?? motifFor(prompt);
    if (geometric && (tileMotif === 'abstract' || tileMotif === 'flower' || tileMotif === 'leaf')) {
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const x = (column + 0.5) * cellW;
          const y = (row + 0.5) * cellH;
          const r = Math.min(cellW, cellH) * 0.35;
          const kind = (row * 2 + column * 3) % 5;
          const fill = palette[2 + ((row + column) % 3)];
          if (kind === 0) {
            shapes.push({ d: circle(x, y, r), fill, name: 'Circle' });
          } else if (kind === 1) {
            shapes.push({ d: poly([{ x, y: y - r }, { x: x + r, y: y + r }, { x: x - r, y: y + r }]), fill, name: 'Triangle' });
          } else if (kind === 2) {
            shapes.push({ d: rounded(x - r, y - r, r * 2, r * 2, r * 0.16), fill, name: 'Square' });
          } else if (kind === 3) {
            shapes.push({ d: poly([{ x, y: y - r }, { x: x + r, y }, { x, y: y + r }, { x: x - r, y }]), fill, name: 'Diamond' });
          } else {
            shapes.push({ d: `M${n(x - r)} ${n(y)}A${n(r)} ${n(r)} 0 0 1 ${n(x + r)} ${n(y)}Z`, fill, name: 'Half circle' });
          }
          if ((row + column) % 4 === 0) {
            shapes.push({ d: circle(x, y, r * 0.16), fill: palette[1], name: 'Dot' });
          }
        }
      }
    } else if (tileMotif !== 'abstract' && tileMotif !== 'flower' && tileMotif !== 'leaf') {
      const tile = Math.min(cellW, cellH) * 0.74;
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const x = (column + 0.5) * cellW;
          const y = (row + 0.5) * cellH;
          shapes.push(...harmonise(drawTile(tileMotif, x, y - tile * 0.04, tile, palette[2 + ((row + column) % 3)], rng), palette));
        }
      }
    } else if (tileMotif === 'leaf') {
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const x = (column + 0.5) * cellW;
          const y = (row + 0.5) * cellH;
          const tile = Math.min(cellW, cellH);
          const flip = (row + column) % 2 === 0 ? 1 : -1;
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
          const x = (column + 0.5) * cellW;
          const y = (row + 0.5) * cellH;
          const angle = ((row + column) % 2 === 0 ? 0.35 : -0.35) + rng() * 0.18;
          const tile = Math.min(cellW, cellH);
          for (let petal = 0; petal < 6; petal++) {
            shapes.push({
              d: leaf(x, y, tile * 0.34, tile * 0.125, angle + (petal / 6) * TAU),
              fill: palette[2 + ((row + column + petal) % 3)],
              opacity: 0.85,
              name: 'Petal',
            });
          }
          shapes.push({ d: circle(x, y, tile * 0.055), fill: palette[4], name: 'Flower centre' });
        }
      }
    }
    for (let line = 0; line < 8; line++) {
      shapes.push({ d: `M0 ${n((line / 8) * height)}H${n(width)}`, stroke: palette[1], strokeWidth: Math.max(0.6, size * 0.0007), opacity: 0.12 });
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

/**
 * Small marks looked lost inside a 3000 px artboard. Measure the artwork box
 * (ignoring the page plate and full-bleed scenery) and grow compact emblems,
 * icon sets and standalone icons to a confident share of the canvas.
 */
function fitArtwork(doc: VectorDoc): VectorDoc {
  const style = doc.metadata?.style;
  if (style === 'terrain' || style === 'poster' || style === 'isometric') return doc;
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

export function generatePromptVector(options: PromptVectorOptions): VectorDoc {
  const prompt = options.prompt.trim();
  const seed = ((options.seed ?? 1) ^ hash(prompt.toLowerCase())) >>> 0;
  const rng = mulberry32(seed);
  let palette = paletteFor(prompt, seed);
  const requestedColors = Math.max(4, Math.min(24, options.colors ?? 12));
  if (requestedColors > palette.length) {
    const extra: string[] = [];
    for (let index = 0; palette.length + extra.length < requestedColors; index++) {
      const base = palette[index % 4];
      extra.push(mixHex(base, index % 2 ? palette[1] : palette[0], 0.12 + (index % 4) * 0.08));
    }
    palette = [...palette, ...extra];
  }
  const motifs = motifsFor(prompt);
  const motif = motifFor(prompt);
  const width = Math.max(512, Math.round(options.width));
  const height = Math.max(512, Math.round(options.height));
  const size = Math.min(width, height);
  const shapes: VectorShape[] = [];
  const dark = prompt.match(/dark|night|space|midnight|black/i) !== null;
  const background = options.background === false ? undefined : dark ? palette[0] : palette[1];
  const detail = Math.max(0.4, Math.min(3.2, options.detail ?? 1.1));
  const lineArt = prompt.match(/line[\s_-]*art|linework|line work|outline|monoline|sketch|stroked/i) !== null;
  const pattern = prompt.match(/pattern|tile|repeat|seamless|wallpaper/i) !== null;
  const logo = prompt.match(/logo|badge|emblem|icon|mark/i) !== null;
  const grid = prompt.match(/icon set|icon sheet|collection|grid/i) !== null;

  const requestedStyle = options.style && options.style !== 'auto' ? options.style : styleFor(prompt);
  if (requestedStyle) {
    // composeStyle paints its own background; returning before the generic
    // background plate avoids two stacked full-page rectangles.
    if (lineArt && requestedStyle === 'terrain') {
      return composeLineArtLandscape(prompt, width, height, palette, rng, background, seed);
    }
    if (lineArt && requestedStyle === 'botanical') {
      return composeLineArtBranches(prompt, width, height, palette, seed, background);
    }
    const doc = composeStyle(requestedStyle, prompt, width, height, palette, rng, detail, background, seed);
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
        const head = harmonise(drawTile(motif, cx, cy - tile * 0.04, tile * 1.18, palette[2 + ((row + col) % 3)], rng), palette);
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
    const radius = size * 0.33;
    shapes.push({ d: ring(cx, cy, radius, radius * 0.94), fill: palette[2], fillRule: 'evenodd', name: 'Badge ring' });
    shapes.push({ d: ring(cx, cy, radius * 0.74, radius * 0.715), fill: palette[4], fillRule: 'evenodd', name: 'Inner ring' });
    shapes.push(...harmonise(silhouette(motif, cx, cy + (motif === 'mountain' || motif === 'tree' || motif === 'city' ? size * 0.03 : 0), size * 0.4, rng), palette));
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
