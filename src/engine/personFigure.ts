/**
 * Parametric human figure.
 *
 * Person prompts used to fall through to a prop, a scenery layer or an abstract
 * mark, so "doctor with a stethoscope" drew a dial and "cyclist" drew a bicycle
 * with no rider. This module draws the body itself: a proportional skeleton
 * (head-heights, not fixed pixels), posed limbs built from tapered cubic
 * capsules, a front-facing head with real features, garments layered over the
 * body, role kits for occupations and a bust layout for portrait prompts.
 *
 * Shapes are named `Figure <part>` so the outline tree, the contrast pass and
 * the ground-settling pass all recognise the figure the way they do an animal.
 */
import type { Rng } from '../lib/random';
import { matchSubject } from './subjectSpecs';
import { translatePath } from './vectorGeometry';
import type { VectorShape } from './vector';

/* ------------------------------------------------------------ geometry */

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
  return `M${p(rx, 0)}C${p(rx, ry * k)} ${p(rx * k, ry)} ${p(0, ry)}C${p(-rx * k, ry)} ${p(-rx, ry * k)} ${p(-rx, 0)}C${p(-rx, -ry * k)} ${p(-rx * k, -ry)} ${p(0, -ry)}C${p(rx * k, -ry)} ${p(rx, -ry * k)} ${p(rx, 0)}Z`;
}

function poly(points: Point[]): string {
  return `${points.map((point, index) => `${index === 0 ? 'M' : 'L'}${n(point.x)} ${n(point.y)}`).join(' ')}Z`;
}

interface Point {
  x: number;
  y: number;
}

function curvePath(points: Point[], closed = true, tension = 1): string {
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

/** Limb segment: a capsule that tapers from `wa` to `wb` with cubic end caps. */
function capsule(a: Point, b: Point, wa: number, wb: number): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const k = 0.5523;
  const a1 = { x: a.x + nx * wa, y: a.y + ny * wa };
  const a2 = { x: a.x - nx * wa, y: a.y - ny * wa };
  const b1 = { x: b.x + nx * wb, y: b.y + ny * wb };
  const b2 = { x: b.x - nx * wb, y: b.y - ny * wb };
  const c1 = { x: b1.x + ux * wb * k, y: b1.y + uy * wb * k };
  const c2 = { x: b2.x + ux * wb * k, y: b2.y + uy * wb * k };
  const d1 = { x: a2.x - ux * wa * k, y: a2.y - uy * wa * k };
  const d2 = { x: a1.x - ux * wa * k, y: a1.y - uy * wa * k };
  return `M${n(a1.x)} ${n(a1.y)}L${n(b1.x)} ${n(b1.y)}C${n(c1.x)} ${n(c1.y)} ${n(c2.x)} ${n(c2.y)} ${n(b2.x)} ${n(b2.y)}L${n(a2.x)} ${n(a2.y)}C${n(d1.x)} ${n(d1.y)} ${n(d2.x)} ${n(d2.y)} ${n(a1.x)} ${n(a1.y)}Z`;
}

function hexRgb(hex: string): [number, number, number] {
  const v = hex.replace('#', '');
  const full = v.length === 3 ? v.split('').map((c) => c + c).join('') : v;
  return [parseInt(full.slice(0, 2), 16) / 255, parseInt(full.slice(2, 4), 16) / 255, parseInt(full.slice(4, 6), 16) / 255];
}

function toHex(rgb: [number, number, number]): string {
  return `#${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c * 255))).toString(16).padStart(2, '0')).join('')}`;
}

function mixHex(a: string, b: string, amount: number): string {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return toHex([x[0] + (y[0] - x[0]) * amount, x[1] + (y[1] - x[1]) * amount, x[2] + (y[2] - x[2]) * amount]);
}

function shade(hex: string, amount: number): string {
  return amount >= 0 ? mixHex(hex, '#ffffff', amount) : mixHex(hex, '#101014', -amount);
}

/* --------------------------------------------------------------- roles */

type Age = 'baby' | 'child' | 'teen' | 'adult' | 'elder';
type PoseKey =
  | 'stand'
  | 'walk'
  | 'run'
  | 'point'
  | 'carry'
  | 'reach'
  | 'sit'
  | 'cycle'
  | 'ski'
  | 'climb'
  | 'dance'
  | 'yoga'
  | 'throw'
  | 'read'
  | 'akimbo'
  | 'cradle'
  | 'work'
  | 'serve';

type Garment = 'shirt' | 'suit' | 'coat' | 'dress' | 'gown' | 'robe' | 'scrubs' | 'uniform' | 'apron' | 'armour' | 'tunic' | 'kit' | 'swim' | 'knit';
type Headwear = 'none' | 'cap' | 'peak' | 'toque' | 'hardhat' | 'helmet' | 'hood' | 'witch' | 'crown' | 'tiara' | 'beanie' | 'nurse' | 'grad' | 'brim' | 'band' | 'halo' | 'veil' | 'headscarf';
type HandItem = 'none' | 'cup' | 'book' | 'board' | 'case' | 'instrument' | 'tool' | 'rod' | 'torch' | 'orb' | 'blade' | 'flag' | 'balloon' | 'umbrella' | 'plate' | 'sheaf' | 'watering' | 'net';

export interface PersonRole {
  age: Age;
  heads: number;
  build: number;
  fem: boolean;
  pose: PoseKey;
  garment: Garment;
  headwear: Headwear;
  hand: HandItem;
  hair: string;
  hairStyle: 'short' | 'bob' | 'long' | 'pony' | 'bun' | 'curly' | 'bald' | 'braid';
  beard: boolean;
  glasses: boolean;
  bust: boolean;
  group: number;
  turn: number;
  skin: string;
  accentColour: string;
  top: string;
  bottom: string;
  shoe: string;
  trim: string;
}

const SKIN = ['#f6d7bd', '#f0c9a4', '#e3ab7d', '#c98a5b', '#a76a41', '#7d4b2c', '#5b3620'];
const HAIR = ['#2b2118', '#4a2e1c', '#6b4423', '#8a5a2b', '#b08137', '#d8bd7a', '#e8e3d8', '#8f8f96', '#3b2f4a', '#7a2f2a'];

function pick<T>(list: readonly T[], rng: Rng): T {
  return list[Math.floor(rng() * list.length) % list.length];
}

const ROLE_KITS: { words: string[]; pose?: PoseKey; garment?: Garment; headwear?: Headwear; hand?: HandItem; hair?: PersonRole['hairStyle'] }[] = [
  { words: ['chef', 'cook', 'baker', 'pastry', 'catering'], garment: 'apron', headwear: 'toque', hand: 'plate', pose: 'serve' },
  { words: ['doctor', 'physician', 'medic', 'surgeon', 'veterinarian', 'vet'], garment: 'coat', hand: 'board' },
  { words: ['nurse', 'caregiver', 'paramedic'], garment: 'scrubs', headwear: 'nurse' },
  { words: ['scientist', 'lab', 'laboratory', 'chemist', 'researcher'], garment: 'coat', hand: 'torch' },
  { words: ['teacher', 'professor', 'lecturer', 'tutor'], pose: 'point', hand: 'book' },
  { words: ['student', 'graduate', 'graduation', 'gown'], garment: 'gown', headwear: 'grad', hand: 'book' },
  { words: ['farmer', 'rancher', 'harvest', 'field worker', 'shepherd', 'gardener', 'grower'], headwear: 'brim', hand: 'sheaf', pose: 'work' },
  { words: ['construction', 'builder', 'engineer', 'architect', 'surveyor', 'foreman'], headwear: 'hardhat', hand: 'board', pose: 'point' },
  { words: ['mechanic', 'technician', 'repair', 'fitter'], garment: 'uniform', hand: 'tool', pose: 'work' },
  { words: ['carpenter', 'woodworker', 'joiner', 'cabinet'], hand: 'tool', pose: 'work', garment: 'uniform' },
  { words: ['painter', 'decorator', 'artist', 'illustrator'], garment: 'apron', hand: 'tool' },
  { words: ['plumber', 'welder', 'electrician', 'miner'], headwear: 'hardhat', hand: 'tool', pose: 'work' },
  { words: ['firefighter', 'fireman', 'fire'], headwear: 'helmet', hand: 'torch', garment: 'uniform', pose: 'reach' },
  { words: ['police', 'officer', 'constable', 'sheriff', 'detective'], garment: 'uniform', headwear: 'peak', pose: 'point' },
  { words: ['pilot', 'aviator', 'captain', 'flight'], garment: 'suit', headwear: 'peak' },
  { words: ['sailor', 'captain', 'deck', 'fisherman', 'fisher', 'angler', 'fishing'], garment: 'uniform', headwear: 'brim', hand: 'rod' },
  { words: ['knight', 'crusader', 'paladin', 'templar', 'armour', 'armor'], garment: 'armour', headwear: 'helmet', hand: 'blade' },
  { words: ['samurai', 'warrior', 'bushido', 'katana', 'ninja', 'shinobi'], garment: 'tunic', hand: 'blade', headwear: 'band' },
  { words: ['wizard', 'mage', 'sorcerer', 'witch', 'warlock', 'alchemist', 'druid'], garment: 'robe', headwear: 'witch', hand: 'orb', pose: 'reach' },
  { words: ['queen', 'king', 'prince', 'princess', 'emperor', 'empress', 'monarch', 'royal', 'duke', 'duchess', 'pharaoh'], garment: 'gown', headwear: 'crown', pose: 'stand' },
  { words: ['angel', 'cherub', 'seraph'], headwear: 'halo', garment: 'gown' },
  { words: ['ghost', 'spirit', 'phantom'], garment: 'gown', hair: 'bald' },
  { words: ['fairy', 'elf', 'pixie', 'genie', 'gnome'], garment: 'dress', hair: 'long', pose: 'reach' },
  { words: ['astronaut', 'cosmonaut', 'spacewalk'], garment: 'suit', headwear: 'helmet', pose: 'reach' },
  { words: ['business', 'corporate', 'office', 'executive', 'manager', 'lawyer', 'attorney', 'receptionist', 'banker', 'presentation', 'presenting'], garment: 'suit', pose: 'point', hand: 'board' },
  { words: ['waiter', 'waitress', 'server', 'bartender', 'barista', 'cafe'], garment: 'apron', hand: 'plate', pose: 'serve' },
  { words: ['runner', 'jogging', 'jog', 'marathon', 'sprint', 'athletics', 'track'], pose: 'run', garment: 'kit' },
  { words: ['cyclist', 'cycling', 'biker', 'mountain bike', 'rider on a bike'], pose: 'cycle', garment: 'kit', headwear: 'helmet' },
  { words: ['skier', 'skiing', 'snowboard'], pose: 'ski', garment: 'kit', headwear: 'beanie' },
  { words: ['climber', 'climbing', 'bouldering', 'mountaineer'], pose: 'climb', garment: 'kit', headwear: 'cap' },
  { words: ['swimmer', 'diving', 'surf', 'surfer', 'water polo'], pose: 'reach', garment: 'swim' },
  { words: ['dancer', 'dancing', 'ballet', 'ballerina'], pose: 'dance', garment: 'dress', hair: 'bun' },
  { words: ['yoga', 'meditat', 'zen', 'mindfulness', 'pilates'], pose: 'yoga', garment: 'kit' },
  { words: ['musician', 'guitar', 'guitarist', 'violin', 'violinist', 'cellist', 'saxophone', 'trumpet', 'flute', 'music'], hand: 'instrument', pose: 'stand' },
  { words: ['singer', 'vocal', 'microphone', 'performer', 'rock star'], hand: 'torch', pose: 'point' },
  { words: ['photographer', 'camera'], hand: 'board', pose: 'point' },
  { words: ['mother', 'father', 'parent', 'nanny', 'babysitter', 'holding a baby'], pose: 'cradle', hand: 'none' },
  { words: ['reading', 'book', 'librarian', 'writer', 'author', 'novelist'], pose: 'read', hand: 'book' },
  { words: ['cook', 'baking', 'kitchen'], garment: 'apron', hand: 'plate', pose: 'serve' },
  { words: ['cleaner', 'maid', 'janitor', 'housekeeper'], garment: 'apron', hand: 'watering', pose: 'work' },
  { words: ['hiker', 'trekking', 'backpacker', 'traveller', 'traveler', 'camper'], headwear: 'brim', hand: 'rod', pose: 'walk' },
  { words: ['soldier', 'army', 'military', 'marine', 'recruit'], garment: 'uniform', headwear: 'helmet', hand: 'blade', pose: 'walk' },
  { words: ['chef', 'culinary'], garment: 'apron', headwear: 'toque' },
  { words: ['clown', 'circus', 'juggler', 'acrobat', 'magician'], garment: 'suit', hand: 'balloon', pose: 'reach' },
  { words: ['vampire', 'dracula', 'count'], garment: 'gown', headwear: 'none', hair: 'short' },
  { words: ['zombie', 'skeleton', 'monster'], garment: 'tunic', pose: 'reach' },
  { words: ['mermaid', 'siren', 'sea maiden'], garment: 'swim', hair: 'long', pose: 'reach' },
  { words: ['old man', 'elder', 'grandfather', 'grandma', 'grandmother', 'grandparent', 'senior'], garment: 'knit', pose: 'stand' },
  { words: ['crowd', 'people', 'team', 'group', 'audience', 'passengers', 'commuters'], pose: 'stand' },
];

function has(prompt: string, words: string[]): boolean {
  return words.some((word) => prompt.includes(word));
}

/**
 * Reads the person out of a prompt. Returns null when no human is named so the
 * subject table keeps props, animals and scenery as the hero.
 */
const PERSON_TOKENS = new Set([
  'man', 'men', 'woman', 'women', 'girl', 'girls', 'boy', 'boys', 'person', 'people', 'human', 'child', 'children', 'kid', 'kids',
  'lady', 'gentleman', 'guy', 'dude', 'gal', 'folk', 'figure', 'character', 'portrait', 'headshot', 'face',
  'chef', 'cook', 'baker', 'barista', 'bartender', 'waiter', 'waitress', 'server', 'barista',
  'doctor', 'nurse', 'medic', 'surgeon', 'dentist', 'vet', 'veterinarian', 'therapist', 'paramedic',
  'teacher', 'professor', 'student', 'pupil', 'graduate', 'librarian', 'tutor', 'scholar',
  'farmer', 'gardener', 'shepherd', 'rancher', 'grower', 'harvester', 'winemaker', 'brewer',
  'engineer', 'architect', 'builder', 'carpenter', 'plumber', 'electrician', 'welder', 'mechanic', 'technician', 'miner', 'mason', 'roofer',
  'scientist', 'researcher', 'chemist', 'biologist', 'programmer', 'coder', 'developer', 'designer', 'illustrator', 'painter', 'artist', 'sculptor', 'photographer',
  'musician', 'guitarist', 'pianist', 'violinist', 'drummer', 'singer', 'vocalist', 'dancer', 'ballerina', 'acrobat', 'juggler', 'clown', 'magician', 'performer', 'actor', 'actress',
  'pilot', 'astronaut', 'sailor', 'captain', 'fisherman', 'angler', 'hunter', 'tracker', 'scout', 'guide', 'ranger', 'warden',
  'soldier', 'knight', 'samurai', 'ninja', 'warrior', 'viking', 'gladiator', 'centurion', 'archer', 'fencer',
  'wizard', 'mage', 'sorcerer', 'witch', 'warlock', 'alchemist', 'druid', 'monk', 'nun', 'priest', 'rabbi', 'imam', 'bishop', 'shaman', 'oracle', 'seer',
  'queen', 'king', 'prince', 'princess', 'emperor', 'empress', 'duke', 'duchess', 'baron', 'lord', 'countess', 'pharaoh', 'sultan', 'tsar', 'monarch', 'royal',
  'fairy', 'elf', 'goblin', 'orc', 'dwarf', 'giant', 'titan', 'angel', 'demon', 'devil', 'ghost', 'spirit', 'spectre', 'zombie', 'vampire', 'skeleton', 'mermaid', 'genie', 'gnome', 'troll', 'ogre',
  'mother', 'father', 'parent', 'mom', 'dad', 'grandma', 'grandpa', 'grandmother', 'grandfather', 'aunt', 'uncle', 'cousin', 'brother', 'sister', 'son', 'daughter', 'twin', 'baby', 'infant', 'toddler', 'teen', 'teenager', 'elder', 'senior',
  'runner', 'jogger', 'sprinter', 'marathoner', 'cyclist', 'biker', 'rider', 'skier', 'snowboarder', 'climber', 'surfer', 'swimmer', 'diver', 'skater', 'player', 'athlete', 'gymnast', 'boxer', 'judoka', 'karateka', 'fencer', 'golfer', 'tennis',
  'worker', 'office', 'executive', 'manager', 'boss', 'clerk', 'secretary', 'receptionist', 'cashier', 'teller', 'banker', 'trader', 'lawyer', 'attorney', 'judge', 'juror', 'detective', 'inspector', 'investigator',
  'reporter', 'journalist', 'editor', 'writer', 'author', 'poet', 'translator', 'interpreter', 'speaker', 'preacher',
  'crowd', 'team', 'group', 'audience', 'family', 'couple', 'pair', 'villager', 'peasant', 'serf', 'citizen', 'resident', 'tourist', 'traveller', 'traveler', 'backpacker', 'hiker', 'camper', 'commuter', 'passenger', 'pedestrian',
  'hero', 'villain', 'boss', 'cowboy', 'cowgirl', 'sheriff', 'outlaw', 'bandit', 'pirate', 'buccaneer', 'smuggler', 'thief', 'robber', 'burglar',
  'barber', 'hairdresser', 'stylist', 'makeup', 'tailor', 'seamstress', 'weaver', 'cobbler', 'shoemaker', 'hatter', 'jeweler', 'goldsmith', 'blacksmith', 'smith', 'potter', 'glassblower', 'woodcarver', 'miller', 'confectioner', 'chocolatier',
  'butcher', 'fishmonger', 'greengrocer', 'florist', 'bookseller', 'shopkeeper', 'merchant', 'peddler', 'vendor', 'courier', 'postman', 'mailman', 'delivery', 'porter', 'mover', 'driver', 'chauffeur', 'taxi', 'biker', 'sailor', 'deckhand',
  'maid', 'housekeeper', 'janitor', 'custodian', 'cleaner', 'caregiver', 'nanny', 'babysitter', 'chef',
  'yogi', 'meditator', 'monk', 'pilgrim', 'worshipper',
  'police', 'officer', 'constable', 'marshal', 'marshal', 'deputy', 'warden', 'chief', 'squad',
  'coach', 'trainer', 'instructor', 'mentor', 'referee', 'umpire', 'judge', 'lifeguard', 'attendant', 'concierge', 'usher',
  'jockey', 'equestrian', 'stablehand', 'groom', 'lumberjack', 'logger', 'sawyer', 'milkmaid', 'dairymaid', 'distiller',
  'pharmacist', 'apothecary', 'optician', 'midwife', 'orderly', 'coroner', 'pathologist', 'anatomist',
  'mayor', 'governor', 'president', 'senator', 'councillor', 'diplomat', 'ambassador', 'monarch',
  'pastor', 'vicar', 'reverend', 'clergy', 'clergyman', 'missionary', 'evangelist', 'choirboy', 'chorister',
  'crusader', 'legionary', 'hoplite', 'spearman', 'swordsman', 'gunner', 'sniper', 'marksman', 'lookout', 'boatswain',
  'navigator', 'explorer', 'pioneer', 'colonist', 'immigrant', 'refugee', 'prisoner', 'castaway', 'survivor', 'hermit', 'nomad', 'orphan',
  'shopper', 'customer', 'patient', 'guest', 'attendee', 'volunteer', 'activist', 'protester', 'spectator', 'supporter',
  'neighbour', 'neighbor', 'friend', 'companion', 'colleague', 'coworker', 'teammate', 'employee', 'employer', 'staff', 'crew',
  'blogger', 'streamer', 'gamer', 'artist', 'muralist', 'calligrapher', 'tattooist', 'piercer',
  'sheep', 'cattle', 'goat', 'horse',
]);

/**
 * Compound words still name a person: "businesswoman", "firefighter",
 * "beekeeper". The stem has to be long enough to keep "roman" and "human" out.
 */
const PERSON_SUFFIXES = ['woman', 'women', 'man', 'men', 'girl', 'boy', 'people', 'person', 'worker', 'keeper', 'seller', 'maker', 'fighter', 'guard', 'smith'];
const FALSE_FRIENDS = new Set(['german', 'germans', 'roman', 'romans', 'human', 'humans', 'humanoid', 'talisman', 'specimen', 'safeguard', 'frontier', 'career', 'almanac']);

/** Tokens that only read as a person when nothing else owns the prompt. */
const AMBIGUOUS = new Set(['sheep', 'cattle', 'goat', 'horse', 'face', 'portrait', 'headshot', 'player', 'boss', 'delivery', 'taxi', 'biker', 'mailman', 'postman', 'pair', 'group']);

/**
 * Royal titles double as species names. "monarch" alone is a crowned ruler, but
 * "monarch butterfly" names an insect, and a person rig on an insect prompt
 * buries the animal the buyer searched for.
 */
function speciesNamed(text: string, at: number, word: string): boolean {
  const rest = text.slice(at);
  const subject = matchSubject(rest);
  return !!subject && subject.length > word.length && rest.startsWith(subject);
}

export function personLead(prompt: string): number {
  const text = prompt.toLowerCase();
  for (const match of text.matchAll(/(^|[^a-z0-9])([a-z][a-z-]*)/g)) {
    const word = match[2] ?? '';
    const at = (match.index ?? 0) + match[1].length;
    const stem = word.endsWith('s') && word.length > 4 ? word.slice(0, -1) : word;
    if (FALSE_FRIENDS.has(word)) continue;
    if (PERSON_TOKENS.has(word) || PERSON_TOKENS.has(stem)) {
      if (!AMBIGUOUS.has(word) && !AMBIGUOUS.has(stem) && !speciesNamed(text, at, word)) return at;
      continue;
    }
    for (const suffix of PERSON_SUFFIXES) {
      const head = word.slice(0, word.length - suffix.length);
      if (word.endsWith(suffix) && head.length >= 3 && !FALSE_FRIENDS.has(word)) return at;
    }
  }
  return -1;
}

export function personNamed(prompt: string): boolean {
  const text = prompt.toLowerCase();
  if (personLead(text) >= 0) return true;
  if (/\b(woman|man|girl|boy|people|person|child|baby|crowd|team|couple|family|figure)\b/i.test(text)) return true;
  if (/\b(riding|walking|running|jogging|dancing|singing|playing|cooking|baking|painting|drawing|fishing|hunting|skiing|skating|surfing|climbing|swimming|cycling|driving|flying|sailing|gardening|building|fixing|repairing|serving|presenting|teaching|learning|reading|writing|knitting|sewing|carving|welding|digging|planting|harvesting|milking|shearing|herding|training|healing|nursing|caring|holding|carrying|pushing|pulling|lifting|throwing|catching|kicking|hitting|swinging|clapping|waving|pointing|looking|watching|listening|thinking|dreaming|sleeping|waking|cooking|grilling|roasting|brewing|distilling)\b/i.test(text)) {
    return /\b(a|an|the|with|and)\s+(young |old |happy |smiling |busy |local |brave |clever )?(man|woman|girl|boy|people|person|child|baby|chef|doctor|nurse|teacher|farmer|worker|pilot|sailor|knight|wizard|queen|king|prince|princess|elf|fairy|ghost|angel|demon|zombie|vampire|clown|acrobat|juggler|magician|scientist|engineer|mechanic|carpenter|plumber|painter|photographer|musician|guitarist|singer|dancer|athlete|runner|cyclist|skier|climber|surfer|swimmer|skater|player|mother|father|parent|grandma|grandpa|baby|toddler|teen|student|crowd|team|couple|family|hero|villain|cowboy|pirate|astronaut|soldier|samurai|ninja|monk|priest|witch|wizard)\b/i.test(text);
  }
  return false;
}

export function isPortraitPrompt(prompt: string): boolean {
  return /\b(head|heads|portrait|portraits|close-?up|closeup|bust|busts|headshot|headshots|face|faces|skull|skulls)\b/i.test(prompt);
}

function deriveAge(text: string): Age {
  if (/\b(baby|infant|toddler|newborn|tots?)\b/i.test(text)) return 'baby';
  if (/\b(kid|kids|child|children|boy|girl|boys|girls|pupil|toddler|schoolboy|schoolgirl|cub|youngster)\b/i.test(text)) return 'child';
  if (/\b(teen|teenager|adolescent|youth|student|college)\b/i.test(text)) return 'teen';
  if (/\b(elder|elderly|senior|old (man|woman|lady|gentleman)|grandma|grandpa|grandmother|grandfather|grey|gray hair|wisdom)\b/i.test(text)) return 'elder';
  return 'adult';
}

function deriveFem(text: string, rng: Rng): boolean {
  if (/\b(woman|women|girl|girls|lady|gentlewoman|queen|princess|empress|duchess|countess|mother|mom|grandma|grandmother|aunt|sister|daughter|wife|bride|nurse|actress|miss|madam|she|her|her|feminine|female|ballerina|fairy|mermaid|witch|sorceress)\b/i.test(text)) return true;
  if (/\b(man|men|boy|boys|gentleman|king|prince|emperor|duke|baron|father|dad|grandpa|grandfather|uncle|brother|son|husband|groom|waiter|actor|sir|he|him|his|masculine|male|wizard|knight|samurai|pilot|captain|chef|bull)\b/i.test(text)) return false;
  return rng() < 0.5;
}

function derivePose(text: string, fallback: PoseKey | undefined): PoseKey {
  if (fallback) return fallback;
  if (/\b(sit|sitting|seated|chair|bench|desk|cross-legged|lotus)\b/i.test(text)) return 'sit';
  if (/\b(run|running|sprint|jog|jogging|marathon|rushing|dash)\b/i.test(text)) return 'run';
  if (/\b(walk|walking|stroll|hike|hiking|trek|stride|ramble|promenade)\b/i.test(text)) return 'walk';
  if (/\b(cycle|cycling|cyclist|bike|bicycle|mountain bike)\b/i.test(text)) return 'cycle';
  if (/\b(ski|skiing|snowboard)\b/i.test(text)) return 'ski';
  if (/\b(climb|climbing|bouldering|scale|ascend)\b/i.test(text)) return 'climb';
  if (/\b(dance|dancing|ballet|twirl|leap|pirouette)\b/i.test(text)) return 'dance';
  if (/\b(yoga|meditat|zen|lotus pose|mindful)\b/i.test(text)) return 'yoga';
  if (/\b(throw|throwing|cast|casting|pitch|swing|serve a ball|hammer|hit)\b/i.test(text)) return 'throw';
  if (/\b(read|reading|book|novel|study)\b/i.test(text)) return 'read';
  if (/\b(carry|carrying|hold a|holding|box|crate|basket|bucket|tray)\b/i.test(text)) return 'carry';
  if (/\b(reach|reaching|grab|pick|picking|touch|wave|point|present|explain|teach)\b/i.test(text)) return 'point';
  if (/\b(work|working|build|building|fix|repair|hammer|saw|dig|plant|prune|chop|weld|paint a wall)\b/i.test(text)) return 'work';
  if (/\b(cook|cooking|bake|baking|stir|whisk|plating|serve|serving|mix)\b/i.test(text)) return 'serve';
  if (/\b(cradle|baby|infant|toddler|son|daughter)\b/i.test(text)) return 'cradle';
  if (/\b(akimbo|hands on hips|confident|standing tall|pose)\b/i.test(text)) return 'akimbo';
  return 'stand';
}

function deriveGarment(text: string, age: Age, fem: boolean, kit: (typeof ROLE_KITS)[number] | null, palette: string[]): Garment {
  if (kit?.garment) return kit.garment;
  if (/\b(dress|gown|frock|skirt|ballerina|princess|queen|bride)\b/i.test(text)) return fem ? 'dress' : 'gown';
  if (/\b(suit|tuxedo|blazer|formal|business|office|lawyer|executive)\b/i.test(text)) return 'suit';
  if (/\b(coat|jacket|parka|anorak|overcoat|trench)\b/i.test(text)) return 'coat';
  if (/\b(uniform|scrubs|coverall|coverall|jumpsuit|coveralls)\b/i.test(text)) return 'uniform';
  if (/\b(kit|sport|athletic|training|gym|jersey|running gear)\b/i.test(text)) return 'kit';
  if (/\b(swim|bathing|beachwear|wetsuit)\b/i.test(text)) return 'swim';
  if (/\b(knit|cardigan|sweater|wooll|shawl)\b/i.test(text)) return 'knit';
  if (/\b(apron|baking|cooking|kitchen)\b/i.test(text)) return 'apron';
  if (/\brobe\b/i.test(text)) return 'robe';
  if (age === 'baby') return 'kit';
  if (/\b(tunic|toga|medieval|peasant|villager|folk|tribal|ancient)\b/i.test(text)) return 'tunic';
  return fem && age === 'adult' && palette.length > 3 && /\b(casual|summer|spring|floral|elegant)\b/i.test(text) ? 'dress' : 'shirt';
}

function deriveHeadwear(text: string, kit: (typeof ROLE_KITS)[number] | null, rng: Rng): Headwear {
  if (kit?.headwear !== undefined) return kit.headwear;
  if (/\b(hat|cap|headwear)\b/i.test(text)) {
    if (/\b(wizard|witch|pointed)\b/i.test(text)) return 'witch';
    if (/\b(baseball|cap)\b/i.test(text)) return 'cap';
    if (/\b(sun|straw|wide brim|cowboy|rancher|beach)\b/i.test(text)) return 'brim';
    if (/\b(beanie|wool|winter|knit)\b/i.test(text)) return 'beanie';
    return 'cap';
  }
  if (/\b(helmet|motorbike|cycling|ski goggles)\b/i.test(text)) return 'helmet';
  if (/\b(hood|hoodie|cloak|cape|monk)\b/i.test(text)) return 'hood';
  if (/\b(crown|tiara|royal|queen|king|princess)\b/i.test(text)) return rng() < 0.5 ? 'crown' : 'tiara';
  if (/\b(headband|bandana)\b/i.test(text)) return 'band';
  if (/\b(headscarf|hijab|turban|keffiyeh)\b/i.test(text)) return 'headscarf';
  if (/\b(veil|bridal|bride)\b/i.test(text)) return 'veil';
  return 'none';
}

function deriveHand(text: string, kit: (typeof ROLE_KITS)[number] | null): HandItem {
  if (kit?.hand) return kit.hand;
  if (/\b(mug|cup|coffee|tea|drink|beverage|latte)\b/i.test(text)) return 'cup';
  if (/\b(book|notebook|ledger|diary|manual|scroll)\b/i.test(text)) return 'book';
  if (/\b(clipboard|tablet|blueprint|chart|board|sign|banner|phone|screen)\b/i.test(text)) return 'board';
  if (/\b(briefcase|case|suitcase|bag|handbag|tote|satchel|backpack|toolbox)\b/i.test(text)) return 'case';
  if (/\b(guitar|violin|cello|ukulele|harp|music|instrument|flute|trumpet|saxophone)\b/i.test(text)) return 'instrument';
  if (/\b(hammer|wrench|screwdriver|pliers|tool|spanner|axe|saw|chisel)\b/i.test(text)) return 'tool';
  if (/\b(rod|fishing|angle|pole|fishing line)\b/i.test(text)) return 'rod';
  if (/\b(torch|lantern|lamp|light|candle|sparkler|glow)\b/i.test(text)) return 'torch';
  if (/\b(orb|crystal ball|magic|spell|sphere|ball)\b/i.test(text)) return 'orb';
  if (/\b(sword|katana|blade|dagger|sabre|cutlass|scimitar)\b/i.test(text)) return 'blade';
  if (/\b(flag|banner|pennant|standard)\b/i.test(text)) return 'flag';
  if (/\b(balloon|balloons)\b/i.test(text)) return 'balloon';
  if (/\b(umbrella|parasol)\b/i.test(text)) return 'umbrella';
  if (/\b(plate|tray|dish|platter|food|meal|cake)\b/i.test(text)) return 'plate';
  if (/\b(wheat|sheaf|harvest|produce|vegetables|fruit basket|flowers|bouquet)\b/i.test(text)) return 'sheaf';
  if (/\b(watering can|watering|water the|irrigat|hose|spray)\b/i.test(text)) return 'watering';
  if (/\b(net|butterfly net|fishing net)\b/i.test(text)) return 'net';
  return 'none';
}

function deriveHairStyle(text: string, age: Age, fem: boolean, kit: (typeof ROLE_KITS)[number] | null, rng: Rng): PersonRole['hairStyle'] {
  if (kit?.hair) return kit.hair;
  if (/\b(bald|shaved|balding)\b/i.test(text)) return 'bald';
  if (/\b(ponytail|pigtail)\b/i.test(text)) return 'pony';
  if (/\b(bun|updo|topknot)\b/i.test(text)) return 'bun';
  if (/\b(braid|braids|plait)\b/i.test(text)) return 'braid';
  if (/\b(curly|afro|wavy|coily)\b/i.test(text)) return 'curly';
  if (/\b(long hair|flowing hair|locks)\b/i.test(text)) return 'long';
  if (/\b(short hair|crop)\b/i.test(text)) return 'short';
  if (age === 'baby') return 'short';
  if (/\b(bob|pixie|chin length)\b/i.test(text)) return 'bob';
  if (fem) return pick(['long', 'bob', 'pony', 'bun', 'curly'] as const, rng);
  return pick(['short', 'short', 'curly', 'bald', 'pony'] as const, rng);
}

export function personRole(prompt: string, rng: Rng, palette: string[]): PersonRole {
  const text = ` ${prompt.toLowerCase()} `;
  const kit = ROLE_KITS.find((entry) => has(text, entry.words.map((w) => ` ${w}`))) ?? null;
  const age = deriveAge(text);
  const fem = deriveFem(text, rng);
  const heads = age === 'baby' ? 3.85 : age === 'child' ? 5 : age === 'teen' ? 6 : age === 'elder' ? 6.3 : 6.45;
  const top = palette[Math.max(2, Math.min(palette.length - 1, 2 + Math.floor(rng() * 2)))];
  const bottom = palette[Math.max(0, Math.min(palette.length - 1, rng() < 0.45 ? 0 : 4))] ?? palette[0];
  const group = /\b(crowd|people|team|group|audience|passengers|commuters|villagers|friends|students|children playing)\b/i.test(text)
    ? 5
    : /\b(couple|pair|two people|husband and wife|bride and groom|man and woman|boy and girl|twins)\b/i.test(text)
      ? 2
      : /\b(family|parents|with his son|with her daughter|mother and child|father and son|family of|with a child|with children)\b/i.test(text)
        ? 3
        : 1;
  return {
    age,
    heads,
    fem,
    pose: derivePose(text, kit?.pose),
    garment: deriveGarment(text, age, fem, kit, palette),
    headwear: deriveHeadwear(text, kit, rng),
    hand: deriveHand(text, kit),
    hair: pick(HAIR, rng),
    hairStyle: deriveHairStyle(text, age, fem, kit, rng),
    beard: !fem && age !== 'child' && age !== 'baby' && /\b(beard|bearded|lumberjack|wizard|santa|hipster|rugged|fisherman|sailor|pirate|viking|mountain man)\b/i.test(text),
    glasses: /\b(glasses|spectacle|reading glasses|nerd|librarian|teacher|scientist|elder|grandpa|grandma)\b/i.test(text),
    bust: isPortraitPrompt(prompt) && !/\b(full body|standing|walking|running)\b/i.test(text),
    group,
    turn: (rng() < 0.5 ? -1 : 1) * (0.06 + rng() * 0.1),
    skin: pick(SKIN, rng),
    accentColour: palette[Math.min(palette.length - 1, 3)] ?? '#c8455a',
    top,
    bottom: age === 'baby' ? mixHex(top, '#ffffff', 0.35) : bottom,
    shoe: pick(['#2c2529', '#4a3b32', '#1f2733', '#6b4a3a', '#e8e3d8'] as const, rng),
    trim: mixHex(top, '#ffffff', 0.42),
    build: /\b(chubby|stout|plump|hefty|burly|strong|muscular|brawny|broad)\b/i.test(text)
      ? 1.18
      : /\b(slim|thin|petite|lithe|lanky|willowy)\b/i.test(text)
        ? 0.9
        : age === 'baby'
          ? 1.12
          : 1,
  };
}

/* ------------------------------------------------------------ skeleton */

interface Angles {
  /** Rotation from straight down; positive swings away from the body. */
  sh: number;
  el: number;
  hip: number;
  kn: number;
}

interface Pose {
  lean: number;
  tilt: number;
  near: Angles;
  far: Angles;
  /** Crouch factor applied to the whole figure height. */
  drop: number;
}

const POSES: Record<PoseKey, Pose> = {
  stand: { lean: 0, tilt: 0.04, drop: 1, near: { sh: 0.09, el: 0.05, hip: 0.05, kn: 0 }, far: { sh: -0.07, el: -0.04, hip: -0.04, kn: 0.02 } },
  walk: { lean: 0.05, tilt: 0.02, drop: 1, near: { sh: -0.34, el: -0.3, hip: -0.3, kn: 0.34 }, far: { sh: 0.32, el: 0.26, hip: 0.34, kn: -0.42 } },
  run: { lean: 0.2, tilt: -0.08, drop: 0.96, near: { sh: -0.62, el: -1.5, hip: -0.55, kn: 0.25 }, far: { sh: 0.66, el: 1.55, hip: 0.6, kn: -1.15 } },
  point: { lean: 0.02, tilt: -0.04, drop: 1, near: { sh: 2.05, el: 0.2, hip: 0.05, kn: 0 }, far: { sh: 0.2, el: 0.55, hip: -0.05, kn: 0.03 } },
  carry: { lean: -0.05, tilt: 0.06, drop: 1, near: { sh: -0.42, el: -1.05, hip: 0.14, kn: -0.1 }, far: { sh: 0.42, el: 1.05, hip: -0.14, kn: 0.1 } },
  reach: { lean: 0.07, tilt: -0.06, drop: 1.02, near: { sh: 2.5, el: 0.12, hip: 0.03, kn: -0.08 }, far: { sh: 0.3, el: 0.35, hip: -0.08, kn: 0.06 } },
  sit: { lean: 0.04, tilt: 0.03, drop: 0.86, near: { sh: 0.16, el: 0.6, hip: 1.42, kn: -1.48 }, far: { sh: -0.14, el: -0.55, hip: 1.36, kn: -1.5 } },
  cycle: { lean: 0.52, tilt: -0.2, drop: 0.9, near: { sh: -0.95, el: -0.45, hip: 0.95, kn: -1.35 }, far: { sh: -0.88, el: -0.5, hip: 0.35, kn: -0.75 } },
  ski: { lean: 0.34, tilt: -0.12, drop: 0.88, near: { sh: 0.72, el: 0.42, hip: 0.22, kn: 0.5 }, far: { sh: 0.66, el: 0.38, hip: 0.16, kn: 0.46 } },
  climb: { lean: 0.1, tilt: -0.1, drop: 1, near: { sh: 2.35, el: -0.3, hip: 0.62, kn: -0.95 }, far: { sh: 1.9, el: 0.35, hip: -0.18, kn: 0.2 } },
  dance: { lean: -0.04, tilt: -0.1, drop: 1.02, near: { sh: 2.3, el: -0.35, hip: -0.5, kn: 0.12 }, far: { sh: 1.15, el: 0.4, hip: 0.12, kn: -0.14 } },
  yoga: { lean: 0, tilt: 0.02, drop: 0.72, near: { sh: 0.5, el: 0.25, hip: 1.5, kn: -2.15 }, far: { sh: -0.5, el: -0.25, hip: 1.5, kn: -2.15 } },
  throw: { lean: -0.12, tilt: -0.12, drop: 1, near: { sh: 2.75, el: 0.55, hip: -0.4, kn: 0.3 }, far: { sh: -0.5, el: -0.55, hip: 0.42, kn: -0.5 } },
  read: { lean: 0.06, tilt: 0.22, drop: 1, near: { sh: -0.34, el: -1.15, hip: 0.08, kn: -0.02 }, far: { sh: 0.34, el: 1.15, hip: -0.08, kn: 0.02 } },
  akimbo: { lean: -0.03, tilt: 0.05, drop: 1, near: { sh: 0.8, el: -1.5, hip: 0.06, kn: 0 }, far: { sh: -0.8, el: 1.5, hip: -0.05, kn: 0.02 } },
  cradle: { lean: -0.04, tilt: 0.1, drop: 1, near: { sh: -0.3, el: -1.25, hip: 0.1, kn: -0.06 }, far: { sh: 0.46, el: 1.2, hip: -0.12, kn: 0.08 } },
  work: { lean: 0.26, tilt: 0.14, drop: 0.94, near: { sh: -0.72, el: -0.62, hip: 0.24, kn: 0.3 }, far: { sh: 0.6, el: 0.5, hip: -0.2, kn: -0.24 } },
  serve: { lean: 0.03, tilt: -0.02, drop: 1, near: { sh: -0.86, el: -0.62, hip: 0.08, kn: 0 }, far: { sh: 0.24, el: 0.44, hip: -0.06, kn: 0.02 } },
};

interface Frame {
  hh: number;
  crown: number;
  headC: number;
  chin: number;
  shoulder: number;
  waist: number;
  hip: number;
  leg: number;
  knee: number;
  ankle: number;
  floor: number;
  sw: number;
  hw: number;
  ww: number;
  build: number;
  lean: number;
  tilt: number;
}

function frameOf(u: number, role: PersonRole): Frame {
  const heads = role.bust ? 2.4 : role.heads;
  const hh = u / heads;
  const pose = POSES[role.pose];
  const drop = role.bust ? 1 : pose.drop;
  const crown = -u * 0.5 * drop;
  const shoulder = crown + hh * 1.15;
  const hip = shoulder + hh * 2.3;
  // A baby keeps a big head and gets short legs; an adult spends the same
  // height on both. Budgeting the legs from what the torso leaves is what makes
  // the age series read as the same person growing up.
  const leg = Math.max(hh * 1.5, u * drop - (hip - crown));
  return {
    hh,
    leg,
    crown,
    headC: crown + hh * 0.5,
    chin: crown + hh * 0.95,
    shoulder,
    waist: shoulder + hh * 0.95,
    hip,
    knee: hip + leg * 0.55,
    ankle: hip + leg * 0.93,
    floor: hip + leg,
    sw: hh * (role.fem ? 0.72 : 0.8) * role.build,
    hw: hh * (role.fem ? 0.72 : 0.62) * role.build,
    ww: hh * (role.fem ? 0.54 : 0.6) * role.build,
    build: role.build,
    lean: pose.lean,
    tilt: pose.tilt,
  };
}

/* ------------------------------------------------------------- drawing */

interface Ctx {
  shapes: VectorShape[];
  role: PersonRole;
  f: Frame;
  hh: number;
  rng: Rng;
  put(d: string, fill: string, name: string, opacity?: number): void;
  line(d: string, stroke: string, width: number, name: string, opacity?: number): void;
}

interface Joint {
  shoulder: Point;
  elbow: Point;
  hand: Point;
  hip: Point;
  knee: Point;
  ankle: Point;
  toe: Point;
}

function rotate(p: Point, ang: number): Point {
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
}

function move(p: Point, dx: number, dy: number): Point {
  return { x: p.x + dx, y: p.y + dy };
}

/** Two-segment chain from a joint, angles measured from straight down. */
function chain(origin: Point, a0: number, l0: number, a1: number, l1: number): { mid: Point; end: Point } {
  const mid = move(origin, Math.sin(a0) * l0, Math.cos(a0) * l0);
  const a = a0 + a1;
  return { mid, end: move(mid, Math.sin(a) * l1, Math.cos(a) * l1) };
}

function jointsOf(role: PersonRole, f: Frame): { near: Joint; far: Joint } {
  const pose = POSES[role.pose];
  const hh = f.hh;
  const build = role.build;
  const mk = (side: number, a: Angles): Joint => {
    const shoulder = move(rotate({ x: side * f.sw * 0.86, y: f.shoulder - f.hip }, pose.lean), 0, f.hip);
    const arm = chain(shoulder, a.sh + pose.lean, hh * 0.72, a.el, hh * 0.62);
    const wrist = arm.end;
    const hand = move(wrist, Math.sin(a.sh + a.el + pose.lean) * hh * 0.2, Math.cos(a.sh + a.el + pose.lean) * hh * 0.2);
    const hip = { x: side * f.hw * 0.5, y: f.hip };
    const leg = chain(hip, a.hip, f.leg * 0.55 * build, a.kn, f.leg * 0.45 * build);
    const ankle = leg.end;
    const toe = move(ankle, Math.sin(a.hip + a.kn + 1.4) * hh * 0.38, Math.cos(a.hip + a.kn + 1.4) * hh * 0.06);
    return { shoulder, elbow: arm.mid, hand, hip, knee: leg.mid, ankle, toe };
  };
  return { near: mk(1, pose.near), far: mk(-1, pose.far) };
}


function torsoPoints(f: Frame): Point[] {
  const hh = f.hh;
  const raw: Point[] = [
    { x: -f.sw, y: f.shoulder },
    { x: -f.sw * 0.66, y: f.shoulder + hh * 0.42 },
    { x: -f.ww, y: f.waist },
    { x: -f.hw, y: f.hip },
    { x: -f.hw * 0.4, y: f.hip + hh * 0.24 },
    { x: f.hw * 0.4, y: f.hip + hh * 0.24 },
    { x: f.hw, y: f.hip },
    { x: f.ww, y: f.waist },
    { x: f.sw * 0.66, y: f.shoulder + hh * 0.42 },
    { x: f.sw, y: f.shoulder },
    { x: 0, y: f.shoulder - hh * 0.16 },
  ];
  // The torso hinges at the pelvis, so a forward lean reads as a bent waist
  // instead of a figure sliding off its legs.
  const pivot = { x: 0, y: f.hip };
  return raw.map((p) => {
    const r = rotate({ x: p.x - pivot.x, y: p.y - pivot.y }, f.lean);
    return { x: r.x + pivot.x, y: r.y + pivot.y };
  });
}

/* ----------------------------------------------------------------- head */

function headCentre(ctx: Ctx): Point {
  const p = rotate({ x: ctx.role.turn * 0.04 * ctx.hh, y: ctx.f.headC - ctx.f.hip }, ctx.f.lean);
  return { x: p.x, y: p.y + ctx.f.hip };
}

function headPt(ctx: Ctx, lx: number, ly: number): Point {
  const centre = headCentre(ctx);
  const p = rotate({ x: (lx + ctx.role.turn * 0.12) * ctx.hh, y: ly * ctx.hh }, ctx.f.tilt);
  return { x: centre.x + p.x, y: centre.y + p.y };
}

function facePath(ctx: Ctx, points: Point[], tension = 0.7): string {
  const centre = headCentre(ctx);
  return curvePath(
    points.map((p) => move(rotate({ x: (p.x + ctx.role.turn * 0.12) * ctx.hh, y: p.y * ctx.hh }, ctx.f.tilt), centre.x, centre.y)),
    true,
    tension,
  );
}

function drawHead(ctx: Ctx): void {
  const { role, hh } = ctx;
  const skin = role.skin;
  const dark = shade(skin, -0.32);
  const far = role.turn >= 0 ? -1 : 1;
  ctx.put(
    facePath(ctx, [
      { x: -0.35, y: -0.14 },
      { x: -0.27, y: -0.43 },
      { x: 0, y: -0.5 },
      { x: 0.27, y: -0.43 },
      { x: 0.35, y: -0.14 },
      { x: 0.3, y: 0.18 },
      { x: 0.16, y: 0.42 },
      { x: 0, y: 0.48 },
      { x: -0.16, y: 0.42 },
      { x: -0.3, y: 0.18 },
    ]),
    skin,
    'Figure head',
  );
  ctx.put(
    facePath(
      ctx,
      [
        { x: far * 0.34, y: -0.06 },
        { x: far * 0.29, y: 0.22 },
        { x: far * 0.12, y: 0.44 },
        { x: far * 0.19, y: 0.06 },
      ],
      0.55,
    ),
    dark,
    'Figure face shade',
    0.26,
  );
  for (const side of [-1, 1] as const) {
    const ear = headPt(ctx, side * 0.36, 0.03);
    ctx.put(ellipse(ear.x, ear.y, hh * 0.075, hh * 0.12, ctx.f.tilt), shade(skin, side === far ? -0.12 : -0.04), 'Figure ear', side === far ? 0.85 : 1);
  }
}

/** Eyes, nose and mouth go on after the hair so a fringe never buries them. */
function drawFaceFeatures(ctx: Ctx): void {
  const { role, hh } = ctx;
  const skin = role.skin;
  const dark = shade(skin, -0.32);
  for (const side of [-1, 1] as const) {
    const socket = headPt(ctx, side * 0.16, 0.0);
    ctx.put(ellipse(socket.x, socket.y, hh * 0.093, hh * 0.067, ctx.f.tilt), '#fdfbf6', 'Figure eye white');
    const iris = headPt(ctx, side * 0.165, 0.008);
    ctx.put(circle(iris.x, iris.y, hh * 0.05), mixHex(role.hair, '#22333d', 0.4), 'Figure iris');
    const pupil = headPt(ctx, side * 0.165, 0.012);
    ctx.put(circle(pupil.x, pupil.y, hh * 0.026), '#141a1f', 'Figure pupil');
    const glint = headPt(ctx, side * 0.142, -0.018);
    ctx.put(circle(glint.x, glint.y, hh * 0.014), '#ffffff', 'Figure eye glint', 0.9);
    const lidA = headPt(ctx, side * 0.25, -0.05);
    const lidB = headPt(ctx, side * 0.08, -0.075);
    ctx.line(`M${n(lidA.x)} ${n(lidA.y)}Q${n(lidB.x)} ${n(lidB.y)} ${n(headPt(ctx, side * 0.07, -0.045).x)} ${n(headPt(ctx, side * 0.07, -0.045).y)}`, dark, hh * 0.022, 'Figure eyelid', 0.8);
    const browA = headPt(ctx, side * 0.26, -0.16);
    const browB = headPt(ctx, side * 0.07, -0.18);
    ctx.line(`M${n(browA.x)} ${n(browA.y)}L${n(browB.x)} ${n(browB.y)}`, shade(role.hair, -0.12), hh * 0.033, 'Figure brow');
  }
  const noseA = headPt(ctx, 0.01, 0.09);
  const noseB = headPt(ctx, 0.08, 0.18);
  const noseC = headPt(ctx, -0.04, 0.21);
  ctx.line(`M${n(noseA.x)} ${n(noseA.y)}C${n(noseB.x)} ${n(noseB.y)} ${n(noseC.x)} ${n(noseC.y)} ${n(noseC.x)} ${n(noseC.y)}`, dark, hh * 0.024, 'Figure nose', 0.8);
  const mouthL = headPt(ctx, -0.12, 0.28);
  const mouthR = headPt(ctx, 0.12, 0.28);
  const mouthD = headPt(ctx, 0.0, 0.38);
  ctx.line(`M${n(mouthL.x)} ${n(mouthL.y)}Q${n(mouthD.x)} ${n(mouthD.y)} ${n(mouthR.x)} ${n(mouthR.y)}`, '#a8443f', hh * 0.034, 'Figure mouth');
  for (const side of [-1, 1] as const) {
    const cheek = headPt(ctx, side * 0.24, 0.16);
    ctx.put(ellipse(cheek.x, cheek.y, hh * 0.09, hh * 0.06, ctx.f.tilt), '#e5837f', 'Figure cheek', 0.22);
  }
  if (role.beard) {
    ctx.put(
      facePath(
        ctx,
        [
          { x: -0.33, y: 0.02 },
          { x: -0.31, y: 0.3 },
          { x: -0.14, y: 0.54 },
          { x: 0, y: 0.62 },
          { x: 0.14, y: 0.54 },
          { x: 0.31, y: 0.3 },
          { x: 0.33, y: 0.04 },
          { x: 0.16, y: 0.24 },
          { x: 0, y: 0.3 },
          { x: -0.16, y: 0.24 },
        ],
        0.72,
      ),
      shade(role.hair, -0.06),
      'Figure beard',
    );
  }
  if (role.glasses) {
    for (const side of [-1, 1] as const) {
      const lens = headPt(ctx, side * 0.165, 0);
      ctx.put(ellipse(lens.x, lens.y, hh * 0.12, hh * 0.1, ctx.f.tilt), '#cfe4ee', 'Figure lens', 0.3);
      ctx.line(ellipse(lens.x, lens.y, hh * 0.12, hh * 0.1, ctx.f.tilt), '#2a2f33', hh * 0.022, 'Figure lens rim');
    }
    const bridgeA = headPt(ctx, -0.05, -0.02);
    const bridgeB = headPt(ctx, 0.05, -0.02);
    ctx.line(`M${n(bridgeA.x)} ${n(bridgeA.y)}L${n(bridgeB.x)} ${n(bridgeB.y)}`, '#2a2f33', hh * 0.02, 'Figure bridge');
  }
}

function drawHair(ctx: Ctx, rng: Rng): void {
  const { role, hh } = ctx;
  if (role.headwear === 'helmet' || role.headwear === 'hood' || role.headwear === 'headscarf') return;
  const colour = role.hair;
  const style = role.hairStyle;
  const drop = style === 'bob' ? 0.44 : style === 'long' ? 0.56 : 0.22;
  if (style !== 'bald') {
    ctx.put(
      facePath(
        ctx,
        [
          { x: -0.42, y: 0.08 },
          { x: -0.42, y: -0.3 },
          { x: -0.24, y: -0.56 },
          { x: 0, y: -0.62 },
          { x: 0.24, y: -0.56 },
          { x: 0.42, y: -0.3 },
          { x: 0.42, y: 0.08 },
          { x: 0.3, y: drop },
          { x: 0.1, y: drop * 0.55 },
          { x: -0.1, y: drop * 0.55 },
          { x: -0.3, y: drop },
        ],
        0.66,
      ),
      colour,
      'Figure hair',
    );
    ctx.put(
      facePath(
        ctx,
        [
          { x: -0.38, y: -0.12 },
          { x: -0.34, y: -0.44 },
          { x: -0.05, y: -0.58 },
          { x: 0.3, y: -0.46 },
          { x: 0.38, y: -0.14 },
          { x: 0.18, y: -0.24 },
          { x: -0.05, y: -0.3 },
          { x: -0.26, y: -0.22 },
        ],
        0.6,
      ),
      shade(colour, 0.06),
      'Figure fringe',
    );
  }
  if (style === 'pony') {
    const tie = headPt(ctx, 0.36, -0.34);
    const tail = headPt(ctx, 0.6, 0.55);
    ctx.put(capsule(tie, tail, hh * 0.13, hh * 0.09), shade(colour, -0.05), 'Figure ponytail');
    ctx.put(circle(tie.x, tie.y, hh * 0.06), role.trim, 'Figure hair tie');
  }
  if (style === 'bun') {
    const bun = headPt(ctx, 0.02, -0.68);
    ctx.put(circle(bun.x, bun.y, hh * 0.19), shade(colour, 0.05), 'Figure bun');
    ctx.line(circle(bun.x, bun.y, hh * 0.11), shade(colour, -0.22), hh * 0.02, 'Figure bun swirl', 0.7);
  }
  if (style === 'curly') {
    for (let curl = 0; curl < 7; curl++) {
      const angle = -Math.PI * 0.95 + (curl / 6) * Math.PI * 0.9;
      const puff = headPt(ctx, Math.cos(angle) * 0.44, Math.sin(angle) * 0.46 - 0.05);
      ctx.put(circle(puff.x, puff.y, hh * (0.13 + rng() * 0.05)), curl % 2 ? colour : shade(colour, 0.08), 'Figure curl');
    }
  }
  if (style === 'braid') {
    for (let link = 0; link < 4; link++) {
      const bead = headPt(ctx, 0.42, 0.3 + link * 0.26);
      ctx.put(ellipse(bead.x, bead.y, hh * 0.11, hh * 0.09, 0.3), link % 2 ? shade(colour, 0.07) : colour, 'Figure braid');
    }
  }
}

/* ------------------------------------------------------------- garments */

/** A flared panel (skirt, coat tail, robe) hanging from the waist or hip. */
function panel(ctx: Ctx, topY: number, botY: number, wTop: number, wBot: number, colour: string, name: string, hem = 0.1): void {
  const lean = ctx.f.lean;
  const hip = ctx.f.hip;
  const pts = [
    { x: -wTop, y: topY },
    { x: -wBot, y: botY - hem * ctx.hh },
    { x: -wBot * 0.5, y: botY },
    { x: wBot * 0.5, y: botY },
    { x: wBot, y: botY - hem * ctx.hh },
    { x: wTop, y: topY },
  ].map((p) => {
    const r = rotate({ x: p.x, y: p.y - hip }, lean);
    return { x: r.x, y: r.y + hip };
  });
  ctx.put(curvePath(pts, true, 0.55), colour, name);
}

function torsoShape(ctx: Ctx): string {
  // torsoPoints already hinges the outline at the pelvis.
  return curvePath(torsoPoints(ctx.f), true, 0.55);
}

function drawTorso(ctx: Ctx): void {
  const { role, f, hh } = ctx;
  const top = role.top;
  const trim = role.trim;
  const hem = role.garment === 'gown' || role.garment === 'robe' ? f.floor + hh * 0.1 : role.garment === 'coat' ? f.knee + hh * 0.2 : role.garment === 'dress' ? f.knee - hh * 0.1 : role.garment === 'tunic' ? f.hip + hh * 0.6 : 0;
  ctx.put(torsoShape(ctx), top, 'Figure torso');
  // Side shading gives the body volume; without it every figure reads as a cut-out.
  const shadePts = [
    { x: f.ww * 0.9, y: f.waist },
    { x: f.hw * 0.95, y: f.hip },
    { x: f.hw * 0.55, y: f.hip + hh * 0.2 },
    { x: f.ww * 0.6, y: f.waist },
  ].map((p) => move(rotate({ x: p.x, y: p.y - f.hip }, f.lean), 0, f.hip));
  ctx.put(curvePath(shadePts, true, 0.5), shade(top, -0.2), 'Figure torso shade', 0.4);

  if (role.garment === 'suit' || role.garment === 'coat' || role.garment === 'uniform') {
    ctx.put(
      poly([
        { x: -hh * 0.16, y: f.shoulder - hh * 0.1 },
        { x: hh * 0.16, y: f.shoulder - hh * 0.1 },
        { x: hh * 0.05, y: f.waist },
        { x: -hh * 0.05, y: f.waist },
      ]),
      '#f4f1e8',
      'Figure shirt',
    );
    for (const side of [-1, 1] as const) {
      ctx.put(
        poly([
          { x: side * hh * 0.06, y: f.shoulder - hh * 0.06 },
          { x: side * hh * 0.3, y: f.shoulder - hh * 0.02 },
          { x: side * hh * 0.2, y: f.waist - hh * 0.1 },
          { x: side * hh * 0.04, y: f.waist - hh * 0.2 },
        ]),
        shade(top, -0.18),
        'Figure lapel',
      );
    }
    if (role.garment === 'suit') {
      ctx.put(
        poly([
          { x: -hh * 0.05, y: f.shoulder },
          { x: hh * 0.05, y: f.shoulder },
          { x: hh * 0.04, y: f.waist - hh * 0.05 },
          { x: 0, y: f.waist + hh * 0.05 },
          { x: -hh * 0.04, y: f.waist - hh * 0.05 },
        ]),
        role.accentColour,
        'Figure tie',
      );
    }
  }
  if (role.garment === 'scrubs' || role.garment === 'dress' || role.garment === 'gown') {
    ctx.line(
      `M${n(-hh * 0.2)} ${n(f.shoulder - hh * 0.02)}Q${n(0)} ${n(f.shoulder + hh * 0.3)} ${n(hh * 0.2)} ${n(f.shoulder - hh * 0.02)}`,
      shade(top, -0.28),
      hh * 0.03,
      'Figure neckline',
    );
  }
  if (role.garment === 'shirt' || role.garment === 'knit') {
    for (const side of [-1, 1] as const) {
      ctx.put(
        poly([
          { x: side * hh * 0.05, y: f.shoulder - hh * 0.08 },
          { x: side * hh * 0.24, y: f.shoulder - hh * 0.02 },
          { x: side * hh * 0.16, y: f.shoulder + hh * 0.16 },
          { x: side * hh * 0.04, y: f.shoulder + hh * 0.06 },
        ]),
        trim,
        'Figure collar',
      );
    }
    for (let button = 0; button < 3; button++) {
      const y = f.shoulder + hh * (0.3 + button * 0.42);
      ctx.put(circle(0, y, hh * 0.035), trim, 'Figure button');
    }
  }
  if (role.garment === 'knit') {
    for (let rib = 0; rib < 4; rib++) {
      const x = -f.ww * 0.7 + rib * f.ww * 0.46;
      ctx.line(`M${n(x)} ${n(f.waist - hh * 0.1)}L${n(x)} ${n(f.hip + hh * 0.1)}`, shade(top, -0.16), hh * 0.02, 'Figure knit rib', 0.5);
    }
  }
  if (role.garment === 'apron') {
    ctx.put(
      poly([
        { x: -f.ww * 0.72, y: f.shoulder + hh * 0.3 },
        { x: f.ww * 0.72, y: f.shoulder + hh * 0.3 },
        { x: f.ww * 0.8, y: f.waist },
        { x: -f.ww * 0.8, y: f.waist },
      ]),
      '#f3efe4',
      'Figure apron bib',
    );
    panel(ctx, f.waist, f.knee + hh * 0.3, f.hw * 0.95, f.hw * 1.15, '#f3efe4', 'Figure apron skirt', 0.06);
    ctx.line(`M${n(-f.ww * 0.7)} ${n(f.shoulder + hh * 0.3)}L${n(-hh * 0.12)} ${n(f.shoulder - hh * 0.06)}`, '#e2dccd', hh * 0.03, 'Figure apron strap');
    ctx.line(`M${n(f.ww * 0.7)} ${n(f.shoulder + hh * 0.3)}L${n(hh * 0.12)} ${n(f.shoulder - hh * 0.06)}`, '#e2dccd', hh * 0.03, 'Figure apron strap');
  }
  if (role.garment === 'armour') {
    for (const side of [-1, 1] as const) {
      ctx.put(ellipse(side * f.sw * 0.95, f.shoulder + hh * 0.05, hh * 0.24, hh * 0.18, side * 0.3), shade(top, side === 1 ? 0.12 : -0.12), 'Figure pauldron');
    }
    ctx.put(
      poly([
        { x: -f.ww * 0.9, y: f.waist - hh * 0.1 },
        { x: f.ww * 0.9, y: f.waist - hh * 0.1 },
        { x: f.ww * 0.75, y: f.waist + hh * 0.18 },
        { x: -f.ww * 0.75, y: f.waist + hh * 0.18 },
      ]),
      shade(top, -0.22),
      'Figure belt plate',
    );
    for (let tasset = 0; tasset < 4; tasset++) {
      const x = -f.hw * 0.8 + tasset * f.hw * 0.53;
      ctx.put(poly([{ x, y: f.hip }, { x: x + f.hw * 0.42, y: f.hip }, { x: x + f.hw * 0.36, y: f.hip + hh * 0.5 }, { x: x + f.hw * 0.06, y: f.hip + hh * 0.5 }]), shade(top, tasset % 2 ? -0.1 : 0.08), 'Figure tasset');
    }
    ctx.line(`M${n(-hh * 0.1)} ${n(f.shoulder)}L${n(hh * 0.1)} ${n(f.waist)}`, shade(top, 0.3), hh * 0.04, 'Figure chest ridge', 0.7);
  }
  if (role.garment === 'uniform' || role.garment === 'kit') {
    for (const side of [-1, 1] as const) {
      ctx.put(roundedPoly(side * f.sw * 0.78 - hh * 0.09, f.shoulder - hh * 0.06, hh * 0.18, hh * 0.09, hh * 0.04), trim, 'Figure epaulette');
    }
    ctx.put(poly([{ x: -f.ww, y: f.waist + hh * 0.1 }, { x: f.ww, y: f.waist + hh * 0.1 }, { x: f.ww, y: f.waist + hh * 0.26 }, { x: -f.ww, y: f.waist + hh * 0.26 }]), shade(top, -0.35), 'Figure belt');
    ctx.put(roundedPoly(-hh * 0.07, f.waist + hh * 0.11, hh * 0.14, hh * 0.13, hh * 0.03), '#d8c07a', 'Figure buckle');
  }
  if (role.garment === 'shirt' || role.garment === 'suit' || role.garment === 'coat' || role.garment === 'uniform') {
    ctx.put(roundedPoly(f.ww * 0.35, f.waist + hh * 0.24, hh * 0.22, hh * 0.2, hh * 0.03), shade(top, -0.14), 'Figure pocket', 0.9);
  }
  if (hem) {
    panel(ctx, role.garment === 'dress' || role.garment === 'gown' ? f.waist : f.hip, hem, f.hw * 0.95, role.garment === 'gown' || role.garment === 'robe' ? f.hw * 1.7 : f.hw * 1.35, role.garment === 'dress' || role.garment === 'gown' ? shade(top, 0.06) : top, role.garment === 'gown' ? 'Figure gown' : role.garment === 'robe' ? 'Figure robe' : 'Figure skirt', 0.12);
    if (role.garment === 'robe' || role.garment === 'gown') {
      ctx.line(`M${n(0)} ${n(f.hip)}L${n(0)} ${n(hem - hh * 0.1)}`, shade(top, -0.24), hh * 0.03, 'Figure robe fold', 0.6);
      ctx.put(poly([{ x: -f.hw * 0.5, y: f.waist + hh * 0.1 }, { x: f.hw * 0.5, y: f.waist + hh * 0.1 }, { x: f.hw * 0.42, y: f.waist + hh * 0.3 }, { x: -f.hw * 0.42, y: f.waist + hh * 0.3 }]), role.accentColour, 'Figure sash');
    }
  }
}

function roundedPoly(x: number, y: number, w: number, h: number, r: number): string {
  const rad = Math.min(r, w / 2, h / 2);
  const k = rad * 0.5523;
  return `M${n(x + rad)} ${n(y)}L${n(x + w - rad)} ${n(y)}C${n(x + w - rad + k)} ${n(y)} ${n(x + w)} ${n(y + rad - k)} ${n(x + w)} ${n(y + rad)}L${n(x + w)} ${n(y + h - rad)}C${n(x + w)} ${n(y + h - rad + k)} ${n(x + w - rad + k)} ${n(y + h)} ${n(x + w - rad)} ${n(y + h)}L${n(x + rad)} ${n(y + h)}C${n(x + rad - k)} ${n(y + h)} ${n(x)} ${n(y + h - rad + k)} ${n(x)} ${n(y + h - rad)}L${n(x)} ${n(y + rad)}C${n(x)} ${n(y + rad - k)} ${n(x + rad - k)} ${n(y)} ${n(x + rad)} ${n(y)}Z`;
}

/* ---------------------------------------------------------------- limbs */

/** A mitten: one oval along the forearm axis plus a thumb, the flat-style hand. */
function drawHand(ctx: Ctx, p: Point, dir: number, hh: number, colour: string): void {
  const out = { x: -Math.sin(dir), y: Math.cos(dir) };
  const centre = move(p, out.x * hh * 0.11, out.y * hh * 0.11);
  ctx.put(ellipse(centre.x, centre.y, hh * 0.115, hh * 0.155, dir), colour, 'Figure hand');
  const side = { x: Math.cos(dir), y: Math.sin(dir) };
  ctx.put(
    ellipse(centre.x + side.x * hh * 0.1 - out.x * hh * 0.03, centre.y + side.y * hh * 0.1 - out.y * hh * 0.03, hh * 0.05, hh * 0.075, dir),
    shade(colour, -0.05),
    'Figure thumb',
  );
}

/** A wedge from ankle to toe, drawn along the ground so figures read as planted. */
function drawFoot(ctx: Ctx, ankle: Point, toe: Point, colour: string, name: string): void {
  const dx = toe.x - ankle.x;
  const dy = toe.y - ankle.y;
  const len = Math.hypot(dx, dy) || 1;
  const ang = Math.atan2(dy, dx);
  const hh = ctx.hh;
  const local: Point[] = [
    { x: -hh * 0.06, y: -hh * 0.12 },
    { x: len + hh * 0.16, y: -hh * 0.09 },
    { x: len + hh * 0.22, y: hh * 0.01 },
    { x: hh * 0.02, y: hh * 0.03 },
  ];
  ctx.put(curvePath(local.map((point) => move(rotate(point, ang), ankle.x, ankle.y)), true, 0.55), colour, name);
}

function drawArm(ctx: Ctx, joint: Joint, side: number, colour: string, sleeve: number): void {
  const { role, hh } = ctx;
  const skin = role.skin;
  const dim = side < 0 ? -0.08 : 0;
  const upper = shade(colour, dim);
  ctx.put(capsule(joint.shoulder, joint.elbow, hh * 0.175 * role.build, hh * 0.14 * role.build), upper, side > 0 ? 'Figure near arm' : 'Figure far arm');
  const fore = capsule(joint.elbow, joint.hand, hh * 0.135 * role.build, hh * 0.105 * role.build);
  if (sleeve > 0.9) ctx.put(fore, shade(upper, -0.03), side > 0 ? 'Figure near sleeve' : 'Figure far sleeve');
  else {
    const cut = move(joint.elbow, (joint.hand.x - joint.elbow.x) * sleeve, (joint.hand.y - joint.elbow.y) * sleeve);
    ctx.put(capsule(joint.elbow, cut, hh * 0.125 * role.build, hh * 0.115 * role.build), shade(upper, -0.03), side > 0 ? 'Figure near sleeve' : 'Figure far sleeve');
    ctx.put(capsule(cut, joint.hand, hh * 0.105 * role.build, hh * 0.09 * role.build), shade(skin, dim), side > 0 ? 'Figure near forearm' : 'Figure far forearm');
  }
  const dir = Math.atan2(joint.hand.y - joint.elbow.y, joint.hand.x - joint.elbow.x) - Math.PI / 2;
  drawHand(ctx, joint.hand, dir, hh * 0.9, shade(skin, dim));
}

function drawLeg(ctx: Ctx, joint: Joint, side: number, colour: string, bare: number): void {
  const { role, hh } = ctx;
  const dim = side < 0 ? -0.09 : 0;
  const tone = shade(colour, dim);
  const thigh = capsule(joint.hip, joint.knee, hh * 0.25 * role.build, hh * 0.195 * role.build);
  const shin = capsule(joint.knee, joint.ankle, hh * 0.19 * role.build, hh * 0.135 * role.build);
  if (bare < 0.05) {
    ctx.put(thigh, tone, side > 0 ? 'Figure near leg' : 'Figure far leg');
    ctx.put(shin, shade(tone, -0.03), side > 0 ? 'Figure near shin' : 'Figure far shin');
  } else {
    const cut = move(joint.hip, (joint.knee.x - joint.hip.x) * (1 - bare), (joint.knee.y - joint.hip.y) * (1 - bare));
    ctx.put(capsule(joint.hip, cut, hh * 0.23 * role.build, hh * 0.2 * role.build), tone, side > 0 ? 'Figure near leg' : 'Figure far leg');
    ctx.put(capsule(cut, joint.knee, hh * 0.195 * role.build, hh * 0.175 * role.build), shade(role.skin, dim), 'Figure near thigh', 0.95);
    ctx.put(shin, shade(role.skin, dim), side > 0 ? 'Figure near shin' : 'Figure far shin');
  }
  drawFoot(ctx, joint.ankle, joint.toe, role.garment === 'swim' ? shade(role.skin, dim) : shade(role.shoe, dim * 0.5), side > 0 ? 'Figure near shoe' : 'Figure far shoe');
}

/* ------------------------------------------------------------ headwear */

function drawHeadwear(ctx: Ctx): void {
  const { role, hh } = ctx;
  const kind = role.headwear;
  if (kind === 'none') return;
  const centre = headCentre(ctx);
  const top = headPt(ctx, 0, -0.5);
  const band = role.accentColour;
  if (kind === 'cap' || kind === 'beanie') {
    ctx.put(
      facePath(
        ctx,
        [
          { x: -0.42, y: -0.16 },
          { x: -0.36, y: -0.5 },
          { x: 0, y: -0.6 },
          { x: 0.36, y: -0.5 },
          { x: 0.42, y: -0.16 },
          { x: 0, y: -0.26 },
        ],
        0.55,
      ),
      kind === 'beanie' ? shade(band, -0.1) : band,
      'Figure cap crown',
    );
    const brimA = headPt(ctx, 0.1, -0.2);
    const brimB = headPt(ctx, 0.66, -0.12);
    const brimC = headPt(ctx, 0.58, -0.28);
    ctx.put(poly([brimA, brimC, brimB, move(brimB, 0, hh * 0.06)]), shade(band, -0.18), 'Figure cap brim');
    if (kind === 'beanie') {
      const pomp = headPt(ctx, 0, -0.68);
      ctx.put(circle(pomp.x, pomp.y, hh * 0.1), '#f4f1e8', 'Figure pompom');
    }
  }
  if (kind === 'peak') {
    ctx.put(roundedPoly(-hh * 0.42, top.y - hh * 0.06, hh * 0.84, hh * 0.3, hh * 0.08), '#1f2a3a', 'Figure cap band');
    ctx.put(poly([headPt(ctx, -0.44, -0.2), headPt(ctx, 0.44, -0.2), headPt(ctx, 0.5, -0.34), headPt(ctx, -0.5, -0.34)]), '#26324a', 'Figure cap crown');
    ctx.put(poly([headPt(ctx, 0.06, -0.16), headPt(ctx, 0.72, -0.1), headPt(ctx, 0.68, -0.24), headPt(ctx, 0.04, -0.24)]), '#12181f', 'Figure visor');
    ctx.put(circle(headPt(ctx, 0, -0.3).x, headPt(ctx, 0, -0.3).y, hh * 0.07), '#d8c07a', 'Figure cap badge');
  }
  if (kind === 'toque') {
    ctx.put(roundedPoly(-hh * 0.34, top.y - hh * 0.62, hh * 0.68, hh * 0.66, hh * 0.26), '#f7f5ef', 'Figure toque');
    ctx.put(roundedPoly(-hh * 0.4, top.y - hh * 0.06, hh * 0.8, hh * 0.14, hh * 0.05), '#e2ded2', 'Figure toque band');
    for (let pleat = 0; pleat < 3; pleat++) {
      const x = -hh * 0.2 + pleat * hh * 0.2;
      ctx.line(`M${n(x)} ${n(top.y - hh * 0.58)}L${n(x)} ${n(top.y - hh * 0.12)}`, '#ddd8cb', hh * 0.02, 'Figure toque pleat', 0.7);
    }
  }
  if (kind === 'hardhat') {
    ctx.put(
      facePath(
        ctx,
        [
          { x: -0.44, y: -0.18 },
          { x: -0.3, y: -0.56 },
          { x: 0.3, y: -0.56 },
          { x: 0.44, y: -0.18 },
          { x: 0, y: -0.28 },
        ],
        0.5,
      ),
      '#f0b23c',
      'Figure hard hat',
    );
    ctx.put(poly([headPt(ctx, -0.62, -0.16), headPt(ctx, 0.62, -0.16), headPt(ctx, 0.5, -0.06), headPt(ctx, -0.5, -0.06)]), '#d99a2b', 'Figure hat brim');
    ctx.line(`M${n(headPt(ctx, 0, -0.56).x)} ${n(headPt(ctx, 0, -0.56).y)}L${n(headPt(ctx, 0, -0.2).x)} ${n(headPt(ctx, 0, -0.2).y)}`, '#c98d24', hh * 0.03, 'Figure hat ridge');
  }
  if (kind === 'helmet') {
    const armour = role.garment === 'armour';
    ctx.put(
      facePath(
        ctx,
        [
          { x: -0.46, y: 0.1 },
          { x: -0.46, y: -0.36 },
          { x: -0.2, y: -0.66 },
          { x: 0.2, y: -0.66 },
          { x: 0.46, y: -0.36 },
          { x: 0.46, y: 0.1 },
          { x: 0.2, y: -0.02 },
          { x: -0.2, y: -0.02 },
        ],
        0.5,
      ),
      armour ? '#9aa7b4' : '#c8402f',
      'Figure helmet',
    );
    ctx.put(poly([headPt(ctx, -0.46, -0.06), headPt(ctx, 0.46, -0.06), headPt(ctx, 0.5, 0.06), headPt(ctx, -0.5, 0.06)]), armour ? '#7d8a97' : '#a2352a', 'Figure helmet rim');
    if (armour) {
      ctx.put(poly([headPt(ctx, -0.1, -0.66), headPt(ctx, 0.1, -0.66), headPt(ctx, 0.06, 0.2), headPt(ctx, -0.06, 0.2)]), '#6c7885', 'Figure helmet comb');
      const plume = headPt(ctx, 0, -0.8);
      ctx.put(ellipse(plume.x, plume.y, hh * 0.1, hh * 0.24, 0.3), role.accentColour, 'Figure plume');
    } else {
      ctx.put(roundedPoly(-hh * 0.44, centre.y - hh * 0.02, hh * 0.88, hh * 0.16, hh * 0.06), '#f2f0ea', 'Figure helmet stripe', 0.9);
    }
  }
  if (kind === 'hood') {
    ctx.put(
      facePath(
        ctx,
        [
          { x: -0.6, y: 0.5 },
          { x: -0.56, y: -0.2 },
          { x: -0.24, y: -0.7 },
          { x: 0.24, y: -0.7 },
          { x: 0.56, y: -0.2 },
          { x: 0.6, y: 0.5 },
          { x: 0.3, y: 0.3 },
          { x: -0.3, y: 0.3 },
        ],
        0.6,
      ),
      shade(role.top, -0.1),
      'Figure hood',
    );
  }
  if (kind === 'witch') {
    ctx.put(poly([headPt(ctx, -0.72, -0.16), headPt(ctx, 0.72, -0.16), headPt(ctx, 0.5, -0.28), headPt(ctx, -0.5, -0.28)]), shade(band, -0.3), 'Figure hat brim');
    ctx.put(
      poly([headPt(ctx, -0.34, -0.26), headPt(ctx, 0.34, -0.26), headPt(ctx, 0.12, -0.72), move(headPt(ctx, 0.3, -1.0), hh * 0.1, 0)]),
      '#2b2340',
      'Figure witch hat',
    );
    ctx.put(poly([headPt(ctx, -0.3, -0.3), headPt(ctx, 0.3, -0.3), headPt(ctx, 0.24, -0.44), headPt(ctx, -0.24, -0.44)]), band, 'Figure hat band');
    const starPt = headPt(ctx, 0.02, -0.38);
    ctx.put(starPath(starPt.x, starPt.y, hh * 0.09, hh * 0.038, 5), '#f4d889', 'Figure hat star');
  }
  if (kind === 'crown' || kind === 'tiara') {
    const y = -0.46;
    const points = [
      headPt(ctx, -0.4, y + 0.14),
      headPt(ctx, -0.4, y),
      headPt(ctx, -0.2, y + 0.1),
      headPt(ctx, 0, y - 0.1),
      headPt(ctx, 0.2, y + 0.1),
      headPt(ctx, 0.4, y),
      headPt(ctx, 0.4, y + 0.14),
    ];
    ctx.put(poly(points), kind === 'crown' ? '#e6b84c' : '#dcd6c4', 'Figure crown');
    ctx.put(poly([headPt(ctx, -0.42, y + 0.1), headPt(ctx, 0.42, y + 0.1), headPt(ctx, 0.42, y + 0.22), headPt(ctx, -0.42, y + 0.22)]), kind === 'crown' ? '#c99a34' : '#c9c2ae', 'Figure crown band');
    for (let gem = 0; gem < 3; gem++) {
      const g = headPt(ctx, -0.24 + gem * 0.24, y + 0.16);
      ctx.put(circle(g.x, g.y, hh * 0.045), gem === 1 ? '#c8455a' : '#4d90b8', 'Figure crown jewel');
    }
  }
  if (kind === 'grad') {
    ctx.put(poly([headPt(ctx, -0.62, -0.34), headPt(ctx, 0.06, -0.56), headPt(ctx, 0.62, -0.3), headPt(ctx, -0.06, -0.1)]), '#2b3550', 'Figure mortarboard');
    ctx.put(roundedPoly(-hh * 0.34, centre.y - hh * 0.16, hh * 0.68, hh * 0.2, hh * 0.05), '#222a3d', 'Figure cap base');
    const button = headPt(ctx, 0.02, -0.42);
    ctx.put(circle(button.x, button.y, hh * 0.05), band, 'Figure cap button');
    const tasselA = headPt(ctx, 0.5, -0.28);
    const tasselB = headPt(ctx, 0.56, 0.06);
    ctx.line(`M${n(tasselA.x)} ${n(tasselA.y)}L${n(tasselB.x)} ${n(tasselB.y)}`, band, hh * 0.026, 'Figure tassel');
    ctx.put(ellipse(tasselB.x, tasselB.y + hh * 0.08, hh * 0.06, hh * 0.12, 0), band, 'Figure tassel end');
  }
  if (kind === 'brim') {
    ctx.put(ellipse(centre.x, centre.y - hh * 0.3, hh * 0.72, hh * 0.16, ctx.f.tilt), '#d8b878', 'Figure hat brim');
    ctx.put(
      facePath(
        ctx,
        [
          { x: -0.34, y: -0.32 },
          { x: -0.3, y: -0.62 },
          { x: 0.3, y: -0.62 },
          { x: 0.34, y: -0.32 },
        ],
        0.4,
      ),
      '#e6c98a',
      'Figure hat crown',
    );
    ctx.put(poly([headPt(ctx, -0.34, -0.34), headPt(ctx, 0.34, -0.34), headPt(ctx, 0.34, -0.44), headPt(ctx, -0.34, -0.44)]), '#8a6a3a', 'Figure hat band');
  }
  if (kind === 'band') {
    ctx.put(poly([headPt(ctx, -0.44, -0.24), headPt(ctx, 0.44, -0.24), headPt(ctx, 0.44, -0.36), headPt(ctx, -0.44, -0.36)]), role.accentColour, 'Figure headband');
  }
  if (kind === 'headscarf') {
    ctx.put(
      facePath(
        ctx,
        [
          { x: -0.46, y: 0.16 },
          { x: -0.44, y: -0.34 },
          { x: -0.16, y: -0.6 },
          { x: 0.24, y: -0.56 },
          { x: 0.46, y: -0.24 },
          { x: 0.44, y: 0.2 },
          { x: 0.2, y: 0.02 },
          { x: -0.2, y: 0.02 },
        ],
        0.6,
      ),
      role.accentColour,
      'Figure headscarf',
    );
  }
  if (kind === 'veil') {
    ctx.put(
      facePath(
        ctx,
        [
          { x: -0.7, y: 1.4 },
          { x: -0.5, y: -0.5 },
          { x: 0.5, y: -0.5 },
          { x: 0.7, y: 1.4 },
        ],
        0.5,
      ),
      '#f7f6f2',
      'Figure veil',
      0.55,
    );
  }
  if (kind === 'halo') {
    ctx.line(ellipse(centre.x, centre.y - hh * 0.78, hh * 0.34, hh * 0.1, ctx.f.tilt), '#f4d889', hh * 0.05, 'Figure halo');
  }
  if (kind === 'nurse') {
    ctx.put(poly([headPt(ctx, -0.26, -0.46), headPt(ctx, 0.26, -0.46), headPt(ctx, 0.16, -0.68), headPt(ctx, -0.16, -0.68)]), '#f6f4ef', 'Figure nurse cap');
    ctx.put(poly([headPt(ctx, -0.05, -0.52), headPt(ctx, 0.05, -0.52), headPt(ctx, 0.05, -0.6), headPt(ctx, -0.05, -0.6)]), '#c8455a', 'Figure cap cross');
  }
}

function starPath(cx: number, cy: number, outer: number, inner: number, points: number): string {
  const path: Point[] = [];
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i / (points * 2)) * Math.PI * 2;
    path.push({ x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius });
  }
  return poly(path);
}

/* ------------------------------------------------------------- hand kit */

function drawHandItem(ctx: Ctx, joint: Joint): void {
  const { role, hh } = ctx;
  const kind = role.hand;
  if (kind === 'none') return;
  const hx = joint.hand.x;
  const hy = joint.hand.y;
  const wood = '#a9743f';
  const metal = '#b6bec8';
  if (kind === 'cup') {
    ctx.put(roundedPoly(hx - hh * 0.16, hy - hh * 0.18, hh * 0.32, hh * 0.34, hh * 0.06), '#f2efe6', 'Figure cup');
    ctx.put(ellipse(hx, hy - hh * 0.17, hh * 0.15, hh * 0.05, 0), role.accentColour, 'Figure cup rim');
    ctx.line(`M${n(hx + hh * 0.16)} ${n(hy - hh * 0.06)}C${n(hx + hh * 0.32)} ${n(hy - hh * 0.04)} ${n(hx + hh * 0.3)} ${n(hy + hh * 0.14)} ${n(hx + hh * 0.14)} ${n(hy + hh * 0.14)}`, '#d8d3c6', hh * 0.035, 'Figure cup handle');
    for (let curl = 0; curl < 3; curl++) {
      ctx.line(`M${n(hx - hh * 0.08 + curl * hh * 0.08)} ${n(hy - hh * 0.26)}C${n(hx - hh * 0.02 + curl * hh * 0.08)} ${n(hy - hh * 0.38)} ${n(hx - hh * 0.12 + curl * hh * 0.08)} ${n(hy - hh * 0.48)} ${n(hx - hh * 0.04 + curl * hh * 0.08)} ${n(hy - hh * 0.6)}`, '#ffffff', hh * 0.022, 'Figure steam', 0.4);
    }
  }
  if (kind === 'book') {
    ctx.put(poly([{ x: hx - hh * 0.34, y: hy - hh * 0.24 }, { x: hx, y: hy - hh * 0.16 }, { x: hx + hh * 0.34, y: hy - hh * 0.24 }, { x: hx + hh * 0.3, y: hy + hh * 0.18 }, { x: hx, y: hy + hh * 0.26 }, { x: hx - hh * 0.3, y: hy + hh * 0.18 }]), '#f6f2e6', 'Figure book pages');
    ctx.put(poly([{ x: hx - hh * 0.36, y: hy - hh * 0.28 }, { x: hx, y: hy - hh * 0.2 }, { x: hx - hh * 0.02, y: hy + hh * 0.24 }, { x: hx - hh * 0.38, y: hy + hh * 0.16 }]), role.accentColour, 'Figure book cover');
    ctx.put(poly([{ x: hx + hh * 0.36, y: hy - hh * 0.28 }, { x: hx, y: hy - hh * 0.2 }, { x: hx + hh * 0.02, y: hy + hh * 0.24 }, { x: hx + hh * 0.38, y: hy + hh * 0.16 }]), shade(role.accentColour, -0.15), 'Figure book cover 2');
    for (let line = 0; line < 3; line++) {
      ctx.line(`M${n(hx - hh * 0.2)} ${n(hy - hh * 0.06 + line * hh * 0.1)}L${n(hx - hh * 0.06)} ${n(hy - hh * 0.08 + line * hh * 0.1)}`, '#b9b3a4', hh * 0.016, 'Figure book rule', 0.8);
    }
  }
  if (kind === 'board') {
    ctx.put(roundedPoly(hx - hh * 0.26, hy - hh * 0.34, hh * 0.52, hh * 0.68, hh * 0.05), wood, 'Figure clipboard');
    ctx.put(roundedPoly(hx - hh * 0.2, hy - hh * 0.26, hh * 0.4, hh * 0.54, hh * 0.02), '#f7f5ee', 'Figure clipboard sheet');
    ctx.put(roundedPoly(hx - hh * 0.1, hy - hh * 0.4, hh * 0.2, hh * 0.12, hh * 0.04), metal, 'Figure clipboard clip');
    for (let rule = 0; rule < 4; rule++) {
      ctx.line(`M${n(hx - hh * 0.14)} ${n(hy - hh * 0.14 + rule * hh * 0.12)}L${n(hx + hh * 0.14)} ${n(hy - hh * 0.14 + rule * hh * 0.12)}`, '#c3bfb2', hh * 0.014, 'Figure sheet rule', 0.85);
    }
  }
  if (kind === 'case') {
    ctx.put(roundedPoly(hx - hh * 0.34, hy - hh * 0.1, hh * 0.68, hh * 0.5, hh * 0.06), '#4a3b32', 'Figure briefcase');
    ctx.put(roundedPoly(hx - hh * 0.34, hy + hh * 0.06, hh * 0.68, hh * 0.1, hh * 0.02), '#3a2e27', 'Figure case seam', 0.9);
    ctx.put(poly([{ x: hx - hh * 0.12, y: hy - hh * 0.1 }, { x: hx - hh * 0.12, y: hy - hh * 0.26 }, { x: hx + hh * 0.12, y: hy - hh * 0.26 }, { x: hx + hh * 0.12, y: hy - hh * 0.1 }]), '#2f261f', 'Figure case handle');
    ctx.put(roundedPoly(hx - hh * 0.06, hy + hh * 0.02, hh * 0.12, hh * 0.1, hh * 0.02), '#d8c07a', 'Figure case latch');
  }
  if (kind === 'instrument') {
    const bx = hx + hh * 0.1;
    const by = hy + hh * 0.2;
    ctx.put(
      curvePath(
        [
          { x: bx, y: by - hh * 0.44 },
          { x: bx + hh * 0.26, y: by - hh * 0.3 },
          { x: bx + hh * 0.2, y: by - hh * 0.02 },
          { x: bx + hh * 0.34, y: by + hh * 0.2 },
          { x: bx, y: by + hh * 0.44 },
          { x: bx - hh * 0.34, y: by + hh * 0.2 },
          { x: bx - hh * 0.2, y: by - hh * 0.02 },
          { x: bx - hh * 0.26, y: by - hh * 0.3 },
        ],
        true,
        0.8,
      ),
      '#c2793f',
      'Figure guitar body',
    );
    ctx.put(circle(bx, by + hh * 0.06, hh * 0.13), '#2f2018', 'Figure sound hole');
    ctx.put(capsule({ x: bx, y: by - hh * 0.36 }, { x: hx - hh * 0.5, y: hy - hh * 1.1 }, hh * 0.07, hh * 0.06), '#6b4a2c', 'Figure guitar neck');
    ctx.put(roundedPoly(hx - hh * 0.62, hy - hh * 1.3, hh * 0.24, hh * 0.26, hh * 0.05), '#3a2a1c', 'Figure guitar head');
    for (let string = 0; string < 3; string++) {
      ctx.line(`M${n(bx - hh * 0.06 + string * hh * 0.06)} ${n(by - hh * 0.3)}L${n(hx - hh * 0.52 + string * hh * 0.05)} ${n(hy - hh * 1.08)}`, '#e8e2d2', hh * 0.012, 'Figure string', 0.8);
    }
  }
  if (kind === 'tool') {
    ctx.put(capsule({ x: hx - hh * 0.1, y: hy + hh * 0.3 }, { x: hx + hh * 0.2, y: hy - hh * 0.36 }, hh * 0.05, hh * 0.05), wood, 'Figure tool handle');
    ctx.put(roundedPoly(hx + hh * 0.02, hy - hh * 0.52, hh * 0.42, hh * 0.2, hh * 0.05), metal, 'Figure tool head');
    ctx.put(poly([{ x: hx + hh * 0.44, y: hy - hh * 0.5 }, { x: hx + hh * 0.58, y: hy - hh * 0.42 }, { x: hx + hh * 0.44, y: hy - hh * 0.34 }]), metal, 'Figure tool claw');
  }
  if (kind === 'rod') {
    ctx.put(capsule({ x: hx - hh * 0.2, y: hy + hh * 0.2 }, { x: hx + hh * 0.9, y: hy - hh * 1.1 }, hh * 0.045, hh * 0.02), '#5a4632', 'Figure rod');
    ctx.line(`M${n(hx + hh * 0.9)} ${n(hy - hh * 1.1)}C${n(hx + hh * 1.1)} ${n(hy - hh * 0.4)} ${n(hx + hh * 0.9)} ${n(hy + hh * 0.3)} ${n(hx + hh * 0.7)} ${n(hy + hh * 0.8)}`, '#dfe6e6', hh * 0.016, 'Figure fishing line', 0.8);
    ctx.put(circle(hx + hh * 0.7, hy + hh * 0.84, hh * 0.06), '#c8455a', 'Figure float');
  }
  if (kind === 'torch') {
    ctx.put(capsule({ x: hx, y: hy + hh * 0.24 }, { x: hx, y: hy - hh * 0.18 }, hh * 0.06, hh * 0.05), '#4a3b32', 'Figure torch handle');
    ctx.put(roundedPoly(hx - hh * 0.12, hy - hh * 0.3, hh * 0.24, hh * 0.14, hh * 0.04), metal, 'Figure torch collar');
    ctx.put(
      curvePath(
        [
          { x: hx, y: hy - hh * 0.86 },
          { x: hx + hh * 0.2, y: hy - hh * 0.5 },
          { x: hx + hh * 0.1, y: hy - hh * 0.28 },
          { x: hx - hh * 0.1, y: hy - hh * 0.28 },
          { x: hx - hh * 0.2, y: hy - hh * 0.5 },
        ],
        true,
        0.7,
      ),
      '#f2a93b',
      'Figure flame',
    );
    ctx.put(
      curvePath(
        [
          { x: hx, y: hy - hh * 0.68 },
          { x: hx + hh * 0.1, y: hy - hh * 0.44 },
          { x: hx - hh * 0.1, y: hy - hh * 0.44 },
        ],
        true,
        0.6,
      ),
      '#f7e08a',
      'Figure flame core',
    );
  }
  if (kind === 'orb') {
    ctx.line(circle(hx, hy - hh * 0.1, hh * 0.4), '#c9a8f0', hh * 0.02, 'Figure orb aura', 0.5);
    ctx.put(circle(hx, hy - hh * 0.1, hh * 0.26), '#8f6cf2', 'Figure orb');
    ctx.put(circle(hx - hh * 0.08, hy - hh * 0.2, hh * 0.08), '#efe6ff', 'Figure orb light', 0.85);
    for (let spark = 0; spark < 4; spark++) {
      const angle = (spark / 4) * Math.PI * 2 + 0.4;
      const p = { x: hx + Math.cos(angle) * hh * 0.5, y: hy - hh * 0.1 + Math.sin(angle) * hh * 0.42 };
      ctx.put(starPath(p.x, p.y, hh * 0.08, hh * 0.03, 4), '#f4d889', 'Figure spark');
    }
  }
  if (kind === 'blade') {
    ctx.put(poly([{ x: hx - hh * 0.04, y: hy + hh * 0.1 }, { x: hx + hh * 0.04, y: hy + hh * 0.1 }, { x: hx + hh * 0.03, y: hy - hh * 1.1 }, { x: hx, y: hy - hh * 1.24 }, { x: hx - hh * 0.03, y: hy - hh * 1.1 }]), '#cfd6de', 'Figure blade');
    ctx.put(poly([{ x: hx - hh * 0.02, y: hy + hh * 0.06 }, { x: hx + hh * 0.02, y: hy + hh * 0.06 }, { x: hx + hh * 0.015, y: hy - hh * 1.05 }, { x: hx - hh * 0.015, y: hy - hh * 1.05 }]), '#eef2f6', 'Figure blade light', 0.8);
    ctx.put(roundedPoly(hx - hh * 0.18, hy + hh * 0.06, hh * 0.36, hh * 0.09, hh * 0.04), '#d8c07a', 'Figure guard');
    ctx.put(capsule({ x: hx, y: hy + hh * 0.3 }, { x: hx, y: hy + hh * 0.08 }, hh * 0.055, hh * 0.05), '#4a3b32', 'Figure grip');
    ctx.put(circle(hx, hy + hh * 0.34, hh * 0.06), '#d8c07a', 'Figure pommel');
  }
  if (kind === 'flag') {
    ctx.put(capsule({ x: hx, y: hy + hh * 0.5 }, { x: hx, y: hy - hh * 1.1 }, hh * 0.035, hh * 0.03), '#6b5a3c', 'Figure flag pole');
    ctx.put(
      curvePath(
        [
          { x: hx, y: hy - hh * 1.06 },
          { x: hx + hh * 0.5, y: hy - hh * 0.98 },
          { x: hx + hh * 0.44, y: hy - hh * 0.7 },
          { x: hx, y: hy - hh * 0.6 },
        ],
        true,
        0.6,
      ),
      role.accentColour,
      'Figure flag',
    );
  }
  if (kind === 'balloon') {
    for (let b = 0; b < 3; b++) {
      const bx = hx + (b - 1) * hh * 0.34;
      const by = hy - hh * (0.9 + (b === 1 ? 0.18 : 0));
      ctx.line(`M${n(hx)} ${n(hy)}Q${n(bx)} ${n(by + hh * 0.5)} ${n(bx)} ${n(by + hh * 0.34)}`, '#8a8f96', hh * 0.014, 'Figure balloon string', 0.8);
      ctx.put(ellipse(bx, by, hh * 0.24, hh * 0.29, 0), [role.accentColour, '#f27a9b', '#4d90b8'][b], `Figure balloon ${b + 1}`);
      ctx.put(ellipse(bx - hh * 0.08, by - hh * 0.1, hh * 0.06, hh * 0.09, -0.4), '#ffffff', 'Figure balloon light', 0.5);
    }
  }
  if (kind === 'umbrella') {
    ctx.put(capsule({ x: hx, y: hy + hh * 0.4 }, { x: hx, y: hy - hh * 0.9 }, hh * 0.035, hh * 0.03), '#5a4632', 'Figure umbrella shaft');
    ctx.put(
      curvePath(
        [
          { x: hx - hh * 0.7, y: hy - hh * 0.82 },
          { x: hx - hh * 0.36, y: hy - hh * 0.9 },
          { x: hx, y: hy - hh * 1.16 },
          { x: hx + hh * 0.36, y: hy - hh * 0.9 },
          { x: hx + hh * 0.7, y: hy - hh * 0.82 },
          { x: hx + hh * 0.35, y: hy - hh * 0.74 },
          { x: hx, y: hy - hh * 0.78 },
          { x: hx - hh * 0.35, y: hy - hh * 0.74 },
        ],
        true,
        0.6,
      ),
      role.accentColour,
      'Figure umbrella canopy',
    );
    for (let rib = -1; rib <= 1; rib++) {
      ctx.line(`M${n(hx)} ${n(hy - hh * 1.12)}L${n(hx + rib * hh * 0.62)} ${n(hy - hh * 0.8)}`, shade(role.accentColour, -0.25), hh * 0.016, 'Figure umbrella rib', 0.8);
    }
  }
  if (kind === 'plate') {
    ctx.put(ellipse(hx, hy - hh * 0.06, hh * 0.42, hh * 0.16, 0), '#f4f1e8', 'Figure plate');
    ctx.put(ellipse(hx, hy - hh * 0.08, hh * 0.28, hh * 0.1, 0), '#e2ddcf', 'Figure plate well');
    ctx.put(ellipse(hx, hy - hh * 0.16, hh * 0.2, hh * 0.12, 0), role.accentColour, 'Figure food');
    ctx.put(ellipse(hx - hh * 0.06, hy - hh * 0.22, hh * 0.08, hh * 0.05, -0.3), shade(role.accentColour, 0.25), 'Figure food garnish', 0.9);
  }
  if (kind === 'sheaf') {
    for (let stalk = 0; stalk < 5; stalk++) {
      const tilt = (stalk - 2) * 0.2;
      const top = { x: hx + Math.sin(tilt) * hh * 0.7, y: hy - hh * 0.9 + Math.abs(tilt) * hh * 0.2 };
      ctx.line(`M${n(hx)} ${n(hy + hh * 0.2)}Q${n(hx + Math.sin(tilt) * hh * 0.3)} ${n(hy - hh * 0.3)} ${n(top.x)} ${n(top.y)}`, '#c8a860', hh * 0.022, 'Figure stalk');
      for (let grain = 0; grain < 4; grain++) {
        const gy = top.y + grain * hh * 0.11;
        ctx.put(ellipse(top.x - hh * 0.05, gy, hh * 0.05, hh * 0.075, tilt), '#e2c078', 'Figure grain');
        ctx.put(ellipse(top.x + hh * 0.05, gy, hh * 0.05, hh * 0.075, -tilt), '#d8b468', 'Figure grain 2');
      }
    }
    ctx.put(roundedPoly(hx - hh * 0.2, hy - hh * 0.1, hh * 0.4, hh * 0.12, hh * 0.05), '#8a6a3a', 'Figure sheaf tie');
  }
  if (kind === 'watering') {
    ctx.put(roundedPoly(hx - hh * 0.3, hy - hh * 0.1, hh * 0.5, hh * 0.44, hh * 0.06), role.accentColour, 'Figure watering can');
    ctx.put(poly([{ x: hx + hh * 0.16, y: hy - hh * 0.06 }, { x: hx + hh * 0.5, y: hy - hh * 0.3 }, { x: hx + hh * 0.56, y: hy - hh * 0.2 }, { x: hx + hh * 0.2, y: hy + hh * 0.04 }]), shade(role.accentColour, -0.15), 'Figure spout');
    ctx.put(roundedPoly(hx + hh * 0.5, hy - hh * 0.34, hh * 0.14, hh * 0.14, hh * 0.04), shade(role.accentColour, -0.25), 'Figure rose');
    ctx.line(`M${n(hx - hh * 0.2)} ${n(hy - hh * 0.1)}C${n(hx - hh * 0.1)} ${n(hy - hh * 0.34)} ${n(hx + hh * 0.1)} ${n(hy - hh * 0.34)} ${n(hx + hh * 0.16)} ${n(hy - hh * 0.12)}`, shade(role.accentColour, -0.2), hh * 0.03, 'Figure can handle');
    for (let drop = 0; drop < 4; drop++) {
      ctx.put(circle(hx + hh * (0.62 + drop * 0.06), hy - hh * (0.16 - drop * 0.1), hh * 0.028), '#8fc4dd', 'Figure water drop', 0.85);
    }
  }
  if (kind === 'net') {
    ctx.put(capsule({ x: hx - hh * 0.1, y: hy + hh * 0.4 }, { x: hx + hh * 0.1, y: hy - hh * 0.2 }, hh * 0.04, hh * 0.04), wood, 'Figure net handle');
    ctx.line(ellipse(hx + hh * 0.16, hy - hh * 0.5, hh * 0.34, hh * 0.3, 0.2), '#d9d2c4', hh * 0.03, 'Figure net hoop');
    for (let mesh = 0; mesh < 4; mesh++) {
      ctx.line(`M${n(hx + hh * 0.1)} ${n(hy - hh * 0.2)}L${n(hx - hh * 0.1 + mesh * hh * 0.18)} ${n(hy - hh * 0.68)}`, '#cfc7b6', hh * 0.012, 'Figure net mesh', 0.75);
    }
  }
}

/* --------------------------------------------------------------- figure */

export function buildFigure(role: PersonRole, cx: number, cy: number, u: number, rng: Rng): VectorShape[] {
  const shapes: VectorShape[] = [];
  const f = frameOf(u, role);
  const ctx: Ctx = {
    shapes,
    role,
    f,
    hh: f.hh,
    rng,
    put(d, fill, name, opacity) {
      shapes.push(opacity === undefined ? { d: translatePath(d, cx, cy), fill, name } : { d: translatePath(d, cx, cy), fill, name, opacity });
    },
    line(d, stroke, width, name, opacity) {
      shapes.push({ d: translatePath(d, cx, cy), stroke, strokeWidth: Math.max(1.2, width), name, opacity });
    },
  };
  const joints = jointsOf(role, f);
  const sleeve = role.garment === 'kit' || role.garment === 'swim' ? 0.45 : role.garment === 'dress' || role.garment === 'gown' ? 0.6 : 1;
  const bareLeg = role.garment === 'kit' ? 0.55 : role.garment === 'swim' ? 0.95 : role.garment === 'dress' || role.garment === 'gown' ? 0.5 : role.garment === 'tunic' ? 0.3 : 0;

  if (!role.bust) {
    drawHairBack(ctx, rng);
    drawArm(ctx, joints.far, -1, role.top, sleeve);
    drawLeg(ctx, joints.far, -1, role.bottom, bareLeg);
    drawTorso(ctx);
    drawLeg(ctx, joints.near, 1, role.bottom, bareLeg);
    drawNeck(ctx);
    drawHead(ctx);
    drawHair(ctx, rng);
    drawFaceFeatures(ctx);
    drawHeadwear(ctx);
    drawArm(ctx, joints.near, 1, role.top, sleeve);
    drawHandItem(ctx, joints.near);
    if (role.pose === 'cradle') drawSwaddle(ctx);
  } else {
    drawHairBack(ctx, rng);
    drawBustPanel(ctx);
    drawNeck(ctx);
    drawHead(ctx);
    drawHair(ctx, rng);
    drawFaceFeatures(ctx);
    drawHeadwear(ctx);
    ctx.put(capsule({ x: -f.sw * 0.9, y: f.shoulder + f.hh * 0.1 }, { x: -f.sw * 1.15, y: f.shoulder + f.hh * 0.75 }, f.hh * 0.2 * role.build, f.hh * 0.16 * role.build), shade(role.top, -0.1), 'Figure near arm');
    ctx.put(capsule({ x: f.sw * 0.9, y: f.shoulder + f.hh * 0.1 }, { x: f.sw * 1.15, y: f.shoulder + f.hh * 0.75 }, f.hh * 0.2 * role.build, f.hh * 0.16 * role.build), shade(role.top, -0.16), 'Figure far arm');
  }
  return shapes;
}

function drawNeck(ctx: Ctx): void {
  const { role, f, hh } = ctx;
  const chin = headPt(ctx, 0, 0.42);
  const collar = move(rotate({ x: 0, y: f.shoulder - hh * 0.04 - f.hip }, f.lean), 0, f.hip);
  ctx.put(capsule(chin, collar, hh * 0.14, hh * 0.17), shade(role.skin, -0.08), 'Figure neck');
}

function drawBustPanel(ctx: Ctx): void {
  const { role, f, hh } = ctx;
  const bottom = f.hip + hh * 1.1;
  ctx.put(
    curvePath(
      [
        { x: -f.sw * 1.15, y: f.shoulder + hh * 0.2 },
        { x: -f.sw * 0.8, y: f.shoulder - hh * 0.1 },
        { x: 0, y: f.shoulder - hh * 0.2 },
        { x: f.sw * 0.8, y: f.shoulder - hh * 0.1 },
        { x: f.sw * 1.15, y: f.shoulder + hh * 0.2 },
        { x: f.hw * 1.3, y: bottom },
        { x: -f.hw * 1.3, y: bottom },
      ],
      true,
      0.55,
    ),
    role.top,
    'Figure shoulders',
  );
  ctx.line(
    `M${n(-f.sw * 0.5)} ${n(f.shoulder + hh * 0.1)}Q${n(0)} ${n(f.shoulder + hh * 0.55)} ${n(f.sw * 0.5)} ${n(f.shoulder + hh * 0.1)}`,
    shade(role.top, -0.25),
    hh * 0.035,
    'Figure collar line',
  );
}

function drawSwaddle(ctx: Ctx): void {
  const { hh } = ctx;
  const joint = jointsOf(ctx.role, ctx.f).near;
  const bx = joint.hand.x;
  const by = joint.hand.y - hh * 0.1;
  ctx.put(ellipse(bx, by, hh * 0.4, hh * 0.26, -0.2), '#f4e7d2', 'Figure swaddle');
  ctx.put(circle(bx + hh * 0.28, by - hh * 0.1, hh * 0.15), shade(ctx.role.skin, 0.08), 'Figure baby head');
  ctx.put(ellipse(bx - hh * 0.1, by - hh * 0.02, hh * 0.2, hh * 0.12, -0.3), shade('#f4e7d2', -0.12), 'Figure swaddle fold', 0.8);
}

/* --------------------------------------------------------------- groups */

/**
 * Draws the cast a prompt asks for. A couple gets joined hands, a family gets
 * two adults and a child, and a crowd gets a receding row so the scene reads as
 * populated instead of empty.
 */
export function composePerson(prompt: string, cx: number, cy: number, size: number, rng: Rng, palette: string[]): VectorShape[] {
  const base = personRole(prompt, rng, palette);
  if (base.group === 1) return buildFigure(base, cx, cy, size, rng);
  const shapes: VectorShape[] = [];
  const crowd = base.group >= 5;
  const count = crowd ? 5 : base.group;
  const step = crowd ? 0.27 : 0.34;
  for (let index = 0; index < count; index++) {
    const role: PersonRole = {
      ...base,
      fem: index % 2 === 1 ? !base.fem : base.fem,
      age: base.group === 3 && index === count - 1 ? 'child' : base.age,
      skin: pick(SKIN, rng),
      hair: pick(HAIR, rng),
      top: palette[Math.max(2, Math.min(palette.length - 1, 2 + (index % 3)))] ?? base.top,
      bottom: index % 2 ? shade(base.bottom, 0.12) : base.bottom,
      pose: crowd ? (index % 2 ? 'walk' : 'stand') : base.pose,
      group: 1,
      turn: (index % 2 ? -1 : 1) * (0.06 + rng() * 0.1),
    };
    if (role.age === 'child') role.heads = 4.6;
    const scale = crowd ? 0.92 - index * 0.06 : role.age === 'child' ? 0.66 : 0.94;
    const dx = (index - (count - 1) / 2) * size * step;
    const dy = crowd ? size * (0.02 + index * 0.016) : size * (role.age === 'child' ? 0.14 : 0.02);
    shapes.push(...buildFigure(role, cx + dx, cy + dy, size * scale, rng));
  }
  if (base.group === 2 && !crowd) {
    const u = size * 0.94;
    const f = frameOf(u, base);
    const y = cy + f.shoulder + f.hh * 1.4;
    shapes.push({ d: circle(cx, y, u * 0.035), fill: shade(base.skin, -0.05), name: 'Figure joined hands' });
  }
  return shapes;
}

function drawHairBack(ctx: Ctx, rng: Rng): void {
  const { role } = ctx;
  void rng;
  if (role.headwear === 'helmet' || role.headwear === 'hood' || role.headwear === 'headscarf') return;
  const style = role.hairStyle;
  if (style !== 'long' && style !== 'braid' && style !== 'pony') return;
  const colour = role.hair;
    ctx.put(
      facePath(
        ctx,
        [
          { x: -0.46, y: -0.1 },
          { x: -0.54, y: 0.7 },
          { x: -0.34, y: 1.6 },
          { x: 0.34, y: 1.6 },
          { x: 0.54, y: 0.7 },
          { x: 0.46, y: -0.1 },
        ],
        0.7,
      ),
      shade(colour, -0.14),
      'Figure hair back',
    );
  
}
