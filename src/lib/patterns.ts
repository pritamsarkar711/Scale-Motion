import type { IconName } from '../components/Icons';

/**
 * The Seamless Pattern Generator's whole vocabulary lives here rather than in the
 * page: the composer is prompt-driven, so the words below *are* the interface, and
 * the QA harness imports the same tables to prove every option it offers.
 */

export type PatternFamilyId = 'floral' | 'botanical' | 'geometric' | 'creature' | 'sky' | 'ocean';

/** Which repeat scale was asked for, or `auto` to let the design choose. */
export type PatternScaleId = 'auto' | 'large' | 'medium' | 'small' | 'fine';

export interface PatternFamily {
  id: PatternFamilyId;
  name: string;
  icon: IconName;
  /** Words that steer the composer's palette and setting for this subject. */
  style: string[];
  /** Motifs proven to draw something recognisable *and* tile. */
  motifs: string[];
}

/**
 * A repeat scale is a grid pitch, not a motif size: the composer lays the motif on
 * columns × rows that both divide the tile, and keeps the row count even because the
 * half-drop alternates by row. These are the four pitches it can tile at any size,
 * largest motif first.
 */
export const PATTERN_PITCHES: { id: Exclude<PatternScaleId, 'auto'>; pitch: readonly [number, number]; words: string[] }[] = [
  { id: 'large', pitch: [4, 6], words: ['large scale', 'oversized'] },
  { id: 'medium', pitch: [5, 6], words: ['medium scale'] },
  { id: 'small', pitch: [5, 8], words: ['small scale'] },
  { id: 'fine', pitch: [6, 8], words: ['fine scale', 'ditsy'] },
];

export const PATTERN_SCALES: { id: PatternScaleId; label: string; note: string; words: string[] }[] = [
  { id: 'auto', label: 'Auto', note: 'Chosen by the design', words: [] },
  ...PATTERN_PITCHES.map((entry) => ({
    id: entry.id,
    label: entry.id[0].toUpperCase() + entry.id.slice(1),
    note: `${entry.pitch[0]} × ${entry.pitch[1]} repeats`,
    words: entry.words,
  })),
];

export function scaleWords(id: PatternScaleId): string[] {
  return PATTERN_SCALES.find((scale) => scale.id === id)?.words ?? [];
}

export const PATTERN_FAMILIES: PatternFamily[] = [
  {
    id: 'floral',
    name: 'Floral',
    icon: 'flower',
    style: ['floral'],
    motifs: [
      'flower', 'sunflower', 'lotus', 'orchid', 'dahlia', 'poppy', 'lavender',
      'jasmine', 'dandelion', 'magnolia', 'rose', 'mushroom',
    ],
  },
  {
    id: 'botanical',
    name: 'Botanical',
    icon: 'leaf',
    style: ['botanical'],
    motifs: [
      'monstera', 'eucalyptus', 'fern', 'ivy', 'vine', 'bamboo', 'laurel', 'cherry',
      'olive branch', 'pine tree', 'holly', 'cactus', 'acorn', 'wheat',
    ],
  },
  {
    id: 'geometric',
    name: 'Geometric',
    icon: 'diamond',
    style: ['modern geometric', 'minimal'],
    motifs: [
      'hexagon', 'diamond', 'zigzag border', 'knotwork', 'celtic knot', 'mandala',
      'paisley', 'fractal', 'rune', 'tapestry', 'embroidery', 'origami',
    ],
  },
  {
    id: 'creature',
    name: 'Creature',
    icon: 'paw',
    style: ['animal print'],
    motifs: [
      'fox', 'bird', 'fish', 'butterfly', 'bee', 'bear', 'penguin', 'whale', 'owl',
      'horse', 'hummingbird', 'eagle', 'reindeer', 'dinosaur', 'cat', 'dog', 'rooster',
    ],
  },
  {
    id: 'sky',
    name: 'Sky',
    icon: 'sun',
    style: ['night sky'],
    motifs: ['star', 'moon', 'sun', 'cloud', 'sunburst', 'planet', 'snow', 'rain', 'fireworks', 'compass'],
  },
  {
    id: 'ocean',
    name: 'Ocean',
    icon: 'waves',
    style: ['ocean'],
    motifs: ['wave', 'coral', 'fish', 'whale', 'anchor', 'boat', 'lighthouse'],
  },
];

export const PATTERN_FAMILY_IDS = PATTERN_FAMILIES.map((family) => family.id);

/** Motifs on offer, counting each family's `Any`. The page quotes this, so it has to be the table's own arithmetic. */
export const PATTERN_MOTIFS = PATTERN_FAMILIES.reduce((sum, family) => sum + family.motifs.length + 1, 0);

export function familyById(id: PatternFamilyId): PatternFamily {
  return PATTERN_FAMILIES.find((family) => family.id === id) ?? PATTERN_FAMILIES[0];
}

/** Motifs a family offers, with `Any` in front so the seed can choose. */
export function motifOptions(id: PatternFamilyId): { value: string; label: string }[] {
  return [{ value: '', label: 'Any motif' }, ...familyById(id).motifs.map((motif) => ({ value: motif, label: motif }))];
}

export function scaleById(id: PatternScaleId) {
  return PATTERN_SCALES.find((scale) => scale.id === id) ?? PATTERN_SCALES[0];
}

/**
 * One line, one subject. `seamless` and `tileable repeat` are what mark the artwork
 * as a repeat for every pass that reads the prompt later; the scale words are what
 * the pattern composer looks for when it chooses its grid.
 */
export function patternPrompt(input: { family: PatternFamilyId; motif?: string; scale?: PatternScaleId }): string {
  const entry = familyById(input.family);
  const motif = input.motif?.trim() ?? '';
  const scale = scaleById(input.scale ?? 'auto');
  const words = [
    'seamless',
    motif ? `${motif} pattern` : 'pattern',
    ...entry.style,
    'tileable repeat',
    ...scale.words,
  ];
  return words.join(', ');
}

/** How many layout candidates a design rolls. */
export const PATTERN_VARIANTS = 4;

/**
 * Tile edges in vector units. The composer is scale-invariant — the same motif
 * count and the same seam at every edge — so the ladder is about what a
 * marketplace measures: Adobe states a vector lane floor of 15MP on the artboard
 * (3873px) and a 65MP ceiling (8060px), while Shutterstock and Vecteezy cap the
 * vector lane at 25MP (5000px). 4096px is the only rung that clears every stated
 * floor and stays under every stated ceiling, so it is the default.
 */
export const PATTERN_TILES = [1024, 2048, 3072, 4096, 6144];

/** Raster sheets a seller can export, longest edge. */
export const PATTERN_EXPORTS = [1024, 2048, 3072, 4096, 6144, 8192];

/** Repeat sheets: the tile laid out the way a print preview shows it. */
export const PATTERN_REPEATS = [
  { id: '1', label: 'Single tile', n: 1 },
  { id: '2', label: '2 × 2', n: 2 },
  { id: '3', label: '3 × 3', n: 3 },
] as const;

export type PatternRepeatId = (typeof PATTERN_REPEATS)[number]['id'];
