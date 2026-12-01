import { useEffect, useMemo, useState } from 'react';

export interface CountdownParts {
  expired: boolean;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalMs: number;
}

export function countdownParts(expires: string | null | undefined, now = Date.now()): CountdownParts {
  if (!expires) return { expired: false, days: 0, hours: 0, minutes: 0, seconds: 0, totalMs: 0 };
  const end = Date.parse(expires);
  const totalMs = Number.isFinite(end) ? Math.max(0, end - now) : 0;
  return {
    expired: Number.isFinite(end) ? end <= now : false,
    days: Math.floor(totalMs / 86_400_000),
    hours: Math.floor((totalMs % 86_400_000) / 3_600_000),
    minutes: Math.floor((totalMs % 3_600_000) / 60_000),
    seconds: Math.floor((totalMs % 60_000) / 1000),
    totalMs,
  };
}

/** Live licence clock. One interval per mounted clock, cleaned up on unmount. */
export function LicenseCountdown({
  expires,
  lifetime = false,
  compact = false,
  className,
}: {
  expires: string | null | undefined;
  lifetime?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  const parts = useMemo(() => countdownParts(expires, now), [expires, now]);
  const needsSeconds = !compact && parts.days === 0;
  useEffect(() => {
    if (!expires) return;
    // Compact counters only show minutes; waking the main thread every second
    // for a day-scale licence does nothing except burn battery.
    const timer = window.setInterval(() => setNow(Date.now()), needsSeconds ? 1000 : 30_000);
    return () => window.clearInterval(timer);
  }, [expires, needsSeconds]);
  if (!expires) {
    return <span className={className}>{lifetime ? 'Lifetime' : 'Open ended'}</span>;
  }
  if (parts.expired) return <span className={className} style={{ color: 'var(--danger)' }}>Expired</span>;
  if (compact) {
    return (
      <span className={className} style={{ fontVariantNumeric: 'tabular-nums' }}>
        {parts.days}d {String(parts.hours).padStart(2, '0')}h {String(parts.minutes).padStart(2, '0')}m
      </span>
    );
  }
  return (
    <span className={`countdown ${className ?? ''}`.trim()} style={{ fontVariantNumeric: 'tabular-nums' }} aria-label="Licence time remaining">
      <span className="countdown-part"><strong>{parts.days}</strong><span>days</span></span>
      <span className="countdown-sep">:</span>
      <span className="countdown-part"><strong>{String(parts.hours).padStart(2, '0')}</strong><span>hours</span></span>
      <span className="countdown-sep">:</span>
      <span className="countdown-part"><strong>{String(parts.minutes).padStart(2, '0')}</strong><span>min</span></span>
      {parts.days === 0 && (
        <>
          <span className="countdown-sep">:</span>
          <span className="countdown-part"><strong>{String(parts.seconds).padStart(2, '0')}</strong><span>sec</span></span>
        </>
      )}
    </span>
  );
}
