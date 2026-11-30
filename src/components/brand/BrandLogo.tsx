import { useId, useMemo } from 'react';
import { BRAND_PATHS } from './paths';
import { BRAND_SVGS } from './assets';

export type BrandSlug = keyof typeof BRAND_PATHS;

const ALIASES: Record<string, string> = {
  googlegemini: 'gemini',
  mistralai: 'mistral',
  'hugging-face': 'huggingface',
  togetherai: 'together',
  'together-ai': 'together',
  'alibaba-cloud': 'alibabacloud',
};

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
 * The authentic vendor mark, drawn from bundled official artwork. Colour marks
 * keep their real palette; the few single-colour marks inherit the label ink.
 */
export function BrandLogo({ slug, size = 18, mono = false, title, className }: BrandLogoProps) {
  const brand = BRAND_PATHS[slug];
  const key = ALIASES[slug] || slug;
  const source = BRAND_SVGS[key];
  const label = title || brand?.label || slug;
  const instance = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  // Vendor artwork uses fixed ids for gradients/masks. Several instances of
  // the same mark (picker button + menu row) must not collide in the DOM.
  const svg = useMemo(() => {
    if (!source) return '';
    let markup = source;
    const ids = Array.from(source.matchAll(/\sid="([^"]+)"/g), (match) => match[1]);
    for (const id of new Set(ids)) {
      const scoped = `${instance}-${id}`;
      markup = markup
        .replaceAll(`id="${id}"`, `id="${scoped}"`)
        .replaceAll(`url(#${id})`, `url(#${scoped})`)
        .replaceAll(`href="#${id}"`, `href="#${scoped}"`);
    }
    return markup;
  }, [source, instance]);

  if (svg) {
    return (
      <span
        className={`brand-logo ${className ?? ''}`.trim()}
        role="img"
        aria-label={label}
        title={label}
        style={{
          width: size,
          height: size,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flex: '0 0 auto',
          color: 'var(--ink)',
          filter: mono ? 'grayscale(1)' : undefined,
        }}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    );
  }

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
