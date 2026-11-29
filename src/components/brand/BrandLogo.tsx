import { BRAND_PATHS } from './paths';

export type BrandSlug = keyof typeof BRAND_PATHS;

interface BrandLogoProps {
  slug: string;
  size?: number;
  mono?: boolean;
  title?: string;
  className?: string;
}

/**
 * Renders the genuine vendor mark so a key, model or provider is instantly
 * recognisable. Marks come from the Simple Icons catalogue (official art).
 */
export function BrandLogo({ slug, size = 18, mono = false, title, className }: BrandLogoProps) {
  const brand = BRAND_PATHS[slug];
  if (!brand) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
        <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role="img"
      aria-label={title || brand.label}
      className={className}
      style={{ color: mono ? 'currentColor' : brand.color, flex: '0 0 auto' }}
    >
      <title>{title || brand.label}</title>
      <path d={brand.path} fill="currentColor" />
    </svg>
  );
}

export const BRAND_LABEL = (slug: string): string => BRAND_PATHS[slug]?.label ?? slug;
