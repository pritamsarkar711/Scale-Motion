import { PLATFORM_BY_ID, type PlatformId } from '../lib/platforms';

const PATHS: Partial<Record<PlatformId, string>> = {
  dreamstime: 'M21.532 5.153C16.952-1.604 7.118-.402 2.764 4.628.586 7.105-.241 10.558.059 13.711c.3 2.478 1.201 4.73 2.478 6.231 3.378 4.13 9.234 4.58 13.063 1.953 5.405-3.755 5.03-9.834 2.102-13.214-5.255-6.006-14.264-.075-10.885 6.757.825 1.65 2.7 2.552 4.429 2.552 2.402 0 4.279-2.852 3.153-4.579-1.126-1.802-3.078 0-2.253 1.35.676 1.052-.75 1.653-1.35 1.503-1.577-.376-2.329-2.553-1.802-4.354.45-1.577 2.1-2.628 3.678-2.553 2.177.15 4.58 1.877 4.354 5.63-.525 6.082-8.484 7.208-11.636 2.853-4.955-6.982.9-16.366 9.835-13.513 4.58 1.5 7.958 6.907 5.855 12.688-.825 2.177-1.275 3.002-1.35 3.754-.377 2.777 8.408-5.856 1.8-15.617z',
  depositphotos: 'M12 24c5.119 0 9.061-3.942 9.061-9.06S17.119 5.88 12 5.88c-5.117 0-9.059 3.942-9.059 9.06S6.883 24 12 24Zm0-5.598c-1.954 0-3.461-1.508-3.461-3.462 0-1.955 1.507-3.462 3.461-3.462 1.955 0 3.462 1.507 3.462 3.462 0 1.954-1.507 3.462-3.462 3.462Zm2.634-12.241h6.161V0h-6.161v6.161Z',
  alamy: 'M12 24c6.627 0 12-5.373 12-12S18.627 0 12 0 0 5.373 0 12s5.373 12 12 12Zm.058-18.533c2.515 0 3.482 1.404 3.482 3.959v7.04c0 .78 0 1.21.193 1.872H13.47c-.406-.331-.503-1.072-.503-1.423-.464 1.111-1.102 1.618-2.224 1.618-1.354 0-2.476-1.014-2.476-3.257 0-2.626 1.618-3.566 2.956-4.343.937-.545 1.736-1.009 1.744-1.917 0-.858-.29-1.15-.909-1.15-.696 0-.987.468-.987 1.56v.429H8.5v-.37c0-2.614 1.006-4.018 3.559-4.018Zm-.213 10.667c.6 0 .948-.526 1.122-.8v-3.393c-.209.345-.544.621-.887.904-.608.5-1.24 1.023-1.24 1.983 0 .838.367 1.306 1.005 1.306Z',
};

export function PlatformLogo({ id, size = 20 }: { id: PlatformId; size?: number }) {
  const platform = PLATFORM_BY_ID[id];
  if (id === 'adobe') {
    return (
      <span className="platform-logo" style={{ color: platform.color }}>
        <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="currentColor">
          <path d="M13.966 22.624l-1.69-4.281H8.122l3.892-9.144 5.662 13.425zM8.884 1.376H0v21.248zM24 1.376h-8.884L24 22.624z" />
        </svg>
        <span className="platform-word">Adobe Stock</span>
      </span>
    );
  }
  if (id === 'shutterstock') {
    return (
      <span className="platform-logo" style={{ color: platform.color }}>
        <span className="platform-word platform-word-shutter">shutterstock</span>
      </span>
    );
  }
  if (id === 'magnific') {
    return (
      <span className="platform-logo" style={{ color: platform.color }}>
        <span className="platform-mark platform-mark-magnific" />
        <span className="platform-word">Magnific</span>
      </span>
    );
  }
  if (id === 'vecteezy') {
    return (
      <span className="platform-logo" style={{ color: platform.color }}>
        <span className="platform-mark platform-mark-vecteezy">v</span>
        <span className="platform-word">vecteezy</span>
      </span>
    );
  }
  if (id === 'istock') {
    return (
      <span className="platform-logo" style={{ color: platform.color }}>
        <span className="platform-word">iStock.</span>
      </span>
    );
  }
  return (
    <span className="platform-logo" style={{ color: platform.color }}>
      {PATHS[id] ? (
        <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="currentColor">
          <path d={PATHS[id]} />
        </svg>
      ) : null}
      <span className="platform-word">{platform.name.toLowerCase()}</span>
    </span>
  );
}
