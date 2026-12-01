import type { ImageAnalysis, MetadataResult } from '../engine/metadata';

export type PlatformId =
  | 'adobe'
  | 'shutterstock'
  | 'magnific'
  | 'istock'
  | 'dreamstime'
  | 'depositphotos'
  | 'alamy'
  | 'vecteezy';

export interface PlatformRule {
  id: PlatformId;
  name: string;
  color: string;
  title: boolean;
  titleLimit: number;
  descriptionLimit: number;
  keywordLimit: number;
  categories: boolean;
  titleLabel: string;
  descriptionLabel: string;
}

export const PLATFORMS: PlatformRule[] = [
  { id: 'adobe', name: 'Adobe Stock', color: '#000b1d', title: true, titleLimit: 70, descriptionLimit: 200, keywordLimit: 50, categories: true, titleLabel: 'SEO title', descriptionLabel: 'Description' },
  { id: 'shutterstock', name: 'Shutterstock', color: '#E31E24', title: false, titleLimit: 0, descriptionLimit: 1024, keywordLimit: 50, categories: true, titleLabel: 'Description', descriptionLabel: 'Description' },
  { id: 'magnific', name: 'Magnific', color: '#0e1113', title: true, titleLimit: 100, descriptionLimit: 400, keywordLimit: 50, categories: false, titleLabel: 'Title', descriptionLabel: 'Description' },
  { id: 'istock', name: 'iStock', color: '#0e1113', title: true, titleLimit: 50, descriptionLimit: 200, keywordLimit: 50, categories: false, titleLabel: 'Title', descriptionLabel: 'Description' },
  { id: 'dreamstime', name: 'Dreamstime', color: '#0e1113', title: true, titleLimit: 100, descriptionLimit: 200, keywordLimit: 50, categories: false, titleLabel: 'Title', descriptionLabel: 'Description' },
  { id: 'depositphotos', name: 'Depositphotos', color: '#0e1113', title: true, titleLimit: 100, descriptionLimit: 200, keywordLimit: 50, categories: false, titleLabel: 'Title', descriptionLabel: 'Description' },
  { id: 'alamy', name: 'Alamy', color: '#0e1113', title: true, titleLimit: 150, descriptionLimit: 200, keywordLimit: 50, categories: false, titleLabel: 'Caption', descriptionLabel: 'Description' },
  { id: 'vecteezy', name: 'Vecteezy', color: '#FF5C00', title: true, titleLimit: 100, descriptionLimit: 300, keywordLimit: 50, categories: false, titleLabel: 'Title', descriptionLabel: 'Description' },
];

export const PLATFORM_BY_ID = Object.fromEntries(PLATFORMS.map((platform) => [platform.id, platform])) as Record<PlatformId, PlatformRule>;


function trim(value: string, limit: number): string {
  if (value.length <= limit) return value;
  const cut = value.slice(0, limit - 1);
  const boundary = cut.lastIndexOf(' ');
  return `${(boundary > limit * 0.6 ? cut.slice(0, boundary) : cut).replace(/[.,;:\s]+$/, '')}.`;
}

interface CategoryRule {
  test: RegExp;
  adobe: [string, string];
  shutterstock: [string, string];
}

const ADOBE_CATEGORIES = [
  'Animals',
  'Buildings and Architecture',
  'Business',
  'Drinks',
  'Food',
  'Graphic Resources',
  'Landscapes',
  'Lifestyle',
  'People',
  'Plants and Flowers',
  'Culture and Religion',
  'Technology',
  'Transport',
  'Travel',
  'Vintage',
  'Abstract',
  'Industries',
  'Hobbies and Leisure',
  'Sports',
  'Nature',
  'Education',
  'Holidays',
  'Signs and Symbols',
  'Science',
  'Beauty and Fashion',
  'Interior Design',
  'Textures and Backgrounds',
];

const SHUTTERSTOCK_CATEGORIES = [
  'Abstract',
  'Animals/Wildlife',
  'Arts',
  'Backgrounds/Textures',
  'Beauty/Fashion',
  'Buildings/Landmarks',
  'Business/Finance',
  'Celebrities',
  'Education',
  'Food and Drink',
  'Healthcare/Medical',
  'Holidays',
  'Industrial',
  'Interiors',
  'Miscellaneous',
  'Nature',
  'Objects',
  'Parks/Outdoor',
  'People',
  'Religion',
  'Science',
  'Signs/Symbols',
  'Sports/Recreation',
  'Technology',
  'Transportation',
  'Vintage',
];

/**
 * Rules are ordered by specificity. A photo can match several (a forest
 * waterfall is both nature and landscape), so the two highest scores become
 * Category 1 and Category 2 instead of a single generic bucket.
 */
const CATEGORY_RULES: CategoryRule[] = [
  { test: /animal|wildlife|pet|dog|cat|bird|horse|bear|deer|fish|insect|butterfly|lion|tiger|elephant|zoo|fauna/i, adobe: ['Animals', 'Nature'], shutterstock: ['Animals/Wildlife', 'Nature'] },
  { test: /flower|floral|plant|botanical|leaf|leaves|tree|garden|bouquet|rose|tulip|succulent/i, adobe: ['Plants and Flowers', 'Nature'], shutterstock: ['Nature', 'Backgrounds/Textures'] },
  { test: /mountain|landscape|beach|coast|sea|ocean|lake|river|forest|sunset|sunrise|sky|valley|desert|waterfall|island|horizon|park/i, adobe: ['Landscapes', 'Nature'], shutterstock: ['Nature', 'Parks/Outdoor'] },
  { test: /food|meal|dish|plate|fruit|vegetable|dessert|cake|bread|coffee|tea|drink|cocktail|wine|juice|restaurant|kitchen/i, adobe: ['Food', 'Drinks'], shutterstock: ['Food and Drink', 'Objects'] },
  { test: /people|person|portrait|woman|man|child|family|team|group|crowd|face|model|worker|employee/i, adobe: ['People', 'Lifestyle'], shutterstock: ['People', 'Arts'] },
  { test: /business|office|meeting|finance|money|bank|chart|graph|startup|corporate|workplace|desk|laptop/i, adobe: ['Business', 'Technology'], shutterstock: ['Business/Finance', 'Technology'] },
  { test: /technology|computer|code|software|data|digital|server|circuit|robot|ai|network|phone|device/i, adobe: ['Technology', 'Business'], shutterstock: ['Technology', 'Business/Finance'] },
  { test: /architecture|building|house|home|city|urban|street|skyscraper|facade|bridge|landmark|construction/i, adobe: ['Buildings and Architecture', 'Travel'], shutterstock: ['Buildings/Landmarks', 'Parks/Outdoor'] },
  { test: /travel|journey|vacation|tourism|map|passport|suitcase|hotel|road|adventure/i, adobe: ['Travel', 'Landscapes'], shutterstock: ['Parks/Outdoor', 'Nature'] },
  { test: /interior|furniture|room|sofa|chair|table|lamp|decor|minimal home|bedroom|living room/i, adobe: ['Interior Design', 'Lifestyle'], shutterstock: ['Interiors', 'Objects'] },
  { test: /fashion|beauty|cosmetic|makeup|skincare|model|clothing|style|jewelry|accessory/i, adobe: ['Beauty and Fashion', 'Lifestyle'], shutterstock: ['Beauty/Fashion', 'People'] },
  { test: /sport|fitness|run|gym|yoga|football|soccer|basketball|cycling|swim|training|athlete/i, adobe: ['Sports', 'Lifestyle'], shutterstock: ['Sports/Recreation', 'People'] },
  { test: /holiday|christmas|festive|season|celebration|party|gift|new year|easter|halloween/i, adobe: ['Holidays', 'Lifestyle'], shutterstock: ['Holidays', 'People'] },
  { test: /medical|health|doctor|hospital|medicine|science|research|laboratory|microscope|dna/i, adobe: ['Science', 'Technology'], shutterstock: ['Healthcare/Medical', 'Science'] },
  { test: /product|packaging|perfume|cosmetic|bottle|commercial|still life|advertising|sale|branding/i, adobe: ['Beauty and Fashion', 'Graphic Resources'], shutterstock: ['Beauty/Fashion', 'Objects'] },
  { test: /texture|background|pattern|surface|marble|concrete|paper|fabric|wall/i, adobe: ['Textures and Backgrounds', 'Abstract'], shutterstock: ['Backgrounds/Textures', 'Abstract'] },
  { test: /abstract|graphic|illustration|geometric|shape|gradient|art|creative|design/i, adobe: ['Graphic Resources', 'Abstract'], shutterstock: ['Abstract', 'Arts'] },
  { test: /transport|car|vehicle|truck|train|bus|plane|aircraft|boat|ship|bicycle|motorcycle|traffic/i, adobe: ['Transport', 'Travel'], shutterstock: ['Transportation', 'Objects'] },
  { test: /education|school|student|teacher|book|study|learn|classroom|university/i, adobe: ['Education', 'People'], shutterstock: ['Education', 'People'] },
  { test: /vintage|retro|old|antique|classic|nostalgia|film grain/i, adobe: ['Vintage', 'Abstract'], shutterstock: ['Vintage', 'Backgrounds/Textures'] },
  { test: /religion|culture|church|temple|mosque|ritual|tradition|symbol|spiritual/i, adobe: ['Culture and Religion', 'Travel'], shutterstock: ['Religion', 'Signs/Symbols'] },
  { test: /industry|factory|machine|industrial|warehouse|manufacturing|engineering|tools/i, adobe: ['Industries', 'Business'], shutterstock: ['Industrial', 'Business/Finance'] },
  { test: /hobby|leisure|craft|music|paint|guitar|game|play|art supplies/i, adobe: ['Hobbies and Leisure', 'Lifestyle'], shutterstock: ['Arts', 'People'] },
];

const FALLBACK_PAIRS: Record<string, { adobe: [string, string]; shutterstock: [string, string] }> = {
  Abstract: { adobe: ['Abstract', 'Graphic Resources'], shutterstock: ['Abstract', 'Backgrounds/Textures'] },
  Backgrounds: { adobe: ['Textures and Backgrounds', 'Abstract'], shutterstock: ['Backgrounds/Textures', 'Abstract'] },
  Nature: { adobe: ['Nature', 'Landscapes'], shutterstock: ['Nature', 'Parks/Outdoor'] },
  Business: { adobe: ['Business', 'Technology'], shutterstock: ['Business/Finance', 'Technology'] },
  Technology: { adobe: ['Technology', 'Business'], shutterstock: ['Technology', 'Business/Finance'] },
  People: { adobe: ['People', 'Lifestyle'], shutterstock: ['People', 'Arts'] },
  'Food and Drink': { adobe: ['Food', 'Drinks'], shutterstock: ['Food and Drink', 'Objects'] },
  Travel: { adobe: ['Travel', 'Landscapes'], shutterstock: ['Parks/Outdoor', 'Nature'] },
  Education: { adobe: ['Education', 'People'], shutterstock: ['Education', 'People'] },
  Holiday: { adobe: ['Holidays', 'Lifestyle'], shutterstock: ['Holidays', 'People'] },
  Illustration: { adobe: ['Graphic Resources', 'Abstract'], shutterstock: ['Abstract', 'Arts'] },
  Textures: { adobe: ['Textures and Backgrounds', 'Abstract'], shutterstock: ['Backgrounds/Textures', 'Abstract'] },
  Architecture: { adobe: ['Buildings and Architecture', 'Travel'], shutterstock: ['Buildings/Landmarks', 'Parks/Outdoor'] },
  Sport: { adobe: ['Sports', 'Lifestyle'], shutterstock: ['Sports/Recreation', 'People'] },
  Health: { adobe: ['Science', 'Technology'], shutterstock: ['Healthcare/Medical', 'Science'] },
  Music: { adobe: ['Hobbies and Leisure', 'Lifestyle'], shutterstock: ['Arts', 'People'] },
  Fashion: { adobe: ['Beauty and Fashion', 'Lifestyle'], shutterstock: ['Beauty/Fashion', 'People'] },
  Transport: { adobe: ['Transport', 'Travel'], shutterstock: ['Transportation', 'Objects'] },
  Animals: { adobe: ['Animals', 'Nature'], shutterstock: ['Animals/Wildlife', 'Nature'] },
  Industry: { adobe: ['Industries', 'Business'], shutterstock: ['Industrial', 'Business/Finance'] },
};

function ruleScore(rule: CategoryRule, result: MetadataResult, analysis?: ImageAnalysis | null): number {
  const category = result.category.toLowerCase();
  if (rule.test.test(category)) return 6;
  let score = 0;
  for (const keyword of result.keywords.slice(0, 24)) if (rule.test.test(keyword)) score += 2;
  for (const token of analysis?.tokens ?? []) if (rule.test.test(token)) score += 1;
  return score;
}

/** Two distinct categories chosen from visible content and the generated keywords. */
export function recommendCategories(
  result: MetadataResult,
  platformId: PlatformId,
  analysis?: ImageAnalysis | null,
): [string, string] {
  const ranked = CATEGORY_RULES.map((rule) => ({ rule, score: ruleScore(rule, result, analysis) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  const shutterstock = platformId === 'shutterstock';
  const pool = shutterstock ? SHUTTERSTOCK_CATEGORIES : ADOBE_CATEGORIES;
  const picked: string[] = [];

  for (const { rule } of ranked) {
    const pair = shutterstock ? rule.shutterstock : rule.adobe;
    for (const name of pair) {
      if (pool.includes(name) && !picked.includes(name)) picked.push(name);
      if (picked.length === 2) return [picked[0], picked[1]];
    }
  }

  // Category text alone still gives a sensible pair for unusual images.
  const fallbackPair = FALLBACK_PAIRS[result.category] ?? FALLBACK_PAIRS.Abstract;
  if (picked.length < 2) {
    const fallback = shutterstock ? fallbackPair.shutterstock : fallbackPair.adobe;
    for (const name of fallback) {
      if (pool.includes(name) && !picked.includes(name)) picked.push(name);
      if (picked.length === 2) break;
    }
  }
  if (picked.length < 2) {
    for (const name of pool) {
      if (!picked.includes(name)) picked.push(name);
      if (picked.length === 2) break;
    }
  }
  return [picked[0], picked[1]];
}

export interface PlatformOutput {
  platform: PlatformRule;
  title: string;
  description: string;
  keywords: string[];
  categories?: [string, string];
}

export function buildPlatformOutput(result: MetadataResult, platformId: PlatformId, analysis?: ImageAnalysis | null): PlatformOutput {
  const platform = PLATFORM_BY_ID[platformId] ?? PLATFORMS[0];
  const keywords = [...new Set(result.keywords.map((keyword) => keyword.trim().toLowerCase()).filter(Boolean))].slice(0, platform.keywordLimit);
  let title = platformId === 'shutterstock' ? '' : result.title;
  if (platformId === 'adobe') {
    title = trim(result.title.replace(/\s+with copy space$/i, ''), platform.titleLimit);
  } else if (platform.titleLimit) {
    title = trim(result.title, platform.titleLimit);
  }
  let description = result.description;
  if (platformId === 'shutterstock') {
    const tail = keywords.slice(0, 10).join(', ');
    const article = /^[aeiou]/i.test(result.category) ? 'An' : 'A';
    description = trim(
      `${result.description} ${article} ${result.category.toLowerCase()} visual suited to campaigns, editorial layouts, packaging and social posts. Themes include ${tail}.`,
      platform.descriptionLimit,
    );
  } else {
    description = trim(description, platform.descriptionLimit);
  }
  return {
    platform,
    title,
    description,
    keywords,
    ...(platform.categories ? { categories: recommendCategories(result, platformId, analysis) } : {}),
  };
}

/** One spreadsheet row that imports cleanly into a stock catalogue. */
export function stockCsv(output: PlatformOutput, filename: string, fallbackTitle = ''): string {
  const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
  const header = ['Filename', 'Title', 'Description', 'Keywords', 'Category 1', 'Category 2'];
  const row = [
    filename,
    output.title || fallbackTitle,
    output.description,
    output.keywords.join(', '),
    output.categories?.[0] ?? '',
    output.categories?.[1] ?? '',
  ];
  return `${header.map(escape).join(',')}\r\n${row.map(escape).join(',')}\r\n`;
}
