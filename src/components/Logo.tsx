export function Logo({ size = 26, tone = 'light' }: { size?: number; tone?: 'light' | 'dark' }) {
  const stroke = tone === 'light' ? '#ECECEA' : '#0E1113';
  const muted = tone === 'light' ? 'rgba(236,236,234,0.4)' : 'rgba(14,17,19,0.35)';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="1.25" y="1.25" width="21.5" height="21.5" rx="3.2" stroke={muted} strokeWidth="1" />
      <path d="M5.5 16.6 10 11.9l3.2 3.3 5.3-6.4" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M5.5 19.4h13" stroke={stroke} strokeWidth="1.4" strokeLinecap="round" opacity="0.45" />
      <circle cx="18.5" cy="8.8" r="1.5" fill={stroke} />
    </svg>
  );
}
