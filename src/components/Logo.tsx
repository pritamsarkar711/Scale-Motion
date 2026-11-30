/**
 * Scalmo mark. One geometry, two tones, used byte-for-byte by the website,
 * the account desk and the desktop shell. The rounded tile carries a single
 * cut S drawn on a 24px grid.
 */
export function Logo({ size = 26, tone = 'light' }: { size?: number; tone?: 'light' | 'dark' }) {
  const tile = '#0E1113';
  const cut = '#F4F3EF';
  const rim = tone === 'light' ? '#394044' : 'none';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      focusable="false"
      shapeRendering="geometricPrecision"
    >
      <rect x=".5" y=".5" width="23" height="23" rx="5.4" fill={tile} stroke={rim} />
      <path
        d="M17.1 7.6c-1-.95-2.45-1.5-4.1-1.5-2.6 0-4.35 1.15-4.35 3 0 1.6 1.25 2.4 3.4 2.85l1.85.4c1.4.3 2.15.75 2.15 1.6 0 .95-1.05 1.6-2.85 1.6-1.7 0-3.05-.55-4.1-1.7"
        stroke={cut}
        strokeWidth="2.15"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x="16.1" y="17.4" width="2.1" height="2.1" rx=".35" fill={cut} />
    </svg>
  );
}
