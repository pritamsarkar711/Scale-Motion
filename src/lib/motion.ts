/**
 * CSS media queries cannot reach scrolling that script asks for, so every
 * JS-driven scroll reads its behaviour from here instead of naming 'smooth'.
 */
export function scrollBehavior(): ScrollBehavior {
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return reduce ? 'auto' : 'smooth';
}
