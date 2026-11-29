import { BRAND_PATHS } from './paths';

export type BrandSlug = keyof typeof BRAND_PATHS;

interface BrandLogoProps {
  slug: string;
  size?: number;
  mono?: boolean;
  title?: string;
  className?: string;
}

function initials(value: string): string {
  const words = value.trim().split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

/**
 * Renders the genuine vendor mark so a key, model or provider is instantly
 * recognisable. Marks come from the Simple Icons catalogue (official art).
 * Providers without a licensed mark use a neutral monogram tile.
 */
export function BrandLogo({ slug, size = 18, mono = false, title, className }: BrandLogoProps) {
  const brand = BRAND_PATHS[slug];
  const label = title || brand?.label || slug;

  if (!brand || !brand.path) {
    return (
      <span
        className={className}
        role="img"
        aria-label={label}
        style={{
          width: size,
          height: size,
          display: 'inline-grid',
          placeItems: 'center',
          border: '1px solid currentColor',
          borderRadius: 3,
          fontSize: Math.max(7, size * 0.42),
          fontWeight: 600,
          letterSpacing: '-0.02em',
          lineHeight: 1,
          flex: '0 0 auto',
          fontFamily: 'inherit',
        }}
      >
        {initials(label)}
      </span>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role="img"
      aria-label={label}
      className={className}
      style={{ color: mono ? 'currentColor' : brand.color, flex: '0 0 auto' }}
    >
      <title>{label}</title>
      <path d={brand.path} fill="currentColor" />
    </svg>
  );
}

export const BRAND_LABEL = (slug: string): string => BRAND_PATHS[slug]?.label ?? slug;
