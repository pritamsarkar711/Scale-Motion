import type { MetadataResult } from '../engine/metadata';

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
  { id: 'adobe', name: 'Adobe Stock', color: '#000b1d', title: true, titleLimit: 70, descriptionLimit: 200, keywordLimit: 50, categories: false, titleLabel: 'SEO title', descriptionLabel: 'Description' },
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

function shutterstockCategories(category: string): [string, string] {
  const value = category.toLowerCase();
  const primary =
    /food|drink/.test(value) ? 'Food and Drink'
      : /animal|pet|wildlife/.test(value) ? 'Animals/Wildlife'
        : /business|finance|office/.test(value) ? 'Business/Finance'
          : /people|portrait|family/.test(value) ? 'People'
            : /nature|landscape|plant|flower/.test(value) ? 'Nature'
              : /tech|computer|code|data/.test(value) ? 'Technology'
                : /travel|city|architecture/.test(value) ? 'Buildings/Landmarks'
                  : /background|texture|abstract|pattern/.test(value) ? 'Backgrounds/Textures'
                    : /health|medical/.test(value) ? 'Healthcare/Medical'
                      : /sport|fitness/.test(value) ? 'Sports/Recreation'
                        : /holiday|festive|season/.test(value) ? 'Holidays'
                          : 'Abstract';
  const secondary = primary === 'Backgrounds/Textures' ? 'Abstract' : 'Backgrounds/Textures';
  return [primary, secondary];
}

export interface PlatformOutput {
  platform: PlatformRule;
  title: string;
  description: string;
  keywords: string[];
  categories?: [string, string];
}

export function buildPlatformOutput(result: MetadataResult, platformId: PlatformId): PlatformOutput {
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
    description = trim(
      `${result.description} A ${result.category.toLowerCase()} visual suited to campaigns, editorial layouts, packaging and social posts. Themes include ${tail}.`,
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
    ...(platform.categories ? { categories: shutterstockCategories(result.category) } : {}),
  };
}
