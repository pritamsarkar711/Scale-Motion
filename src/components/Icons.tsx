import type { ReactNode, SVGProps } from 'react';

/**
 * Scale Motion icon set — geometric, 24px grid, 1.6px stroke.
 * Deliberately avoids cliché AI symbols (sparkles, wands, bolts, shields).
 */
const ICONS = {
  home: (
    <>
      <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6.5h-5V21H5a1 1 0 0 1-1-1z" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
      <circle cx="8.75" cy="9.5" r="1.6" />
      <path d="M3.9 17.2 9 12.4l3.3 3 2.6-2.5 5 4.4" />
    </>
  ),
  film: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="1.5" />
      <path d="M7.5 5v14M16.5 5v14M3 12h18M3 8.5h4.5M3 15.5h4.5M16.5 8.5H21M16.5 15.5H21" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3 8.5 4.6L12 12.2 3.5 7.6z" />
      <path d="m4.2 12 7.8 4.2 7.8-4.2M4.2 16.4l7.8 4.2 7.8-4.2" />
    </>
  ),
  code: (
    <>
      <path d="m8.6 8-4.4 4 4.4 4M15.4 8l4.4 4-4.4 4M13.6 5.5l-3.2 13" />
    </>
  ),
  frame: (
    <>
      <path d="M8 3.5v17M16 3.5v17M3.5 8h17M3.5 16h17" />
    </>
  ),
  type: (
    <>
      <path d="M5 6.5V5h14v1.5M12 5v14M9 19h6" />
    </>
  ),
  pen: (
    <>
      <path d="M12 20.5c0-4.5 2.2-8.5 6-11l2-1.5 1.5 2-1.5 2c-2.5 3.8-6.5 6-11 6" />
      <path d="M12 20.5c-3.6 0-6.5-2.9-6.5-6.5V5.5h7" />
      <circle cx="9" cy="9" r="1.8" />
    </>
  ),
  cube: (
    <>
      <path d="M12 3.2 20 7.6v8.8L12 20.8 4 16.4V7.6z" />
      <path d="m4 7.6 8 4.4 8-4.4M12 12v8.8" />
    </>
  ),
  palette: (
    <>
      <path d="M12 20.5a8.5 8.5 0 1 1 0-17c4.7 0 8.5 3.3 8.5 7.4 0 2.4-1.9 3.6-3.8 3.6h-2.2a2 2 0 0 0-1.4 3.4c.5.6.1 2.6-1.1 2.6z" />
      <circle cx="7.8" cy="10.4" r="1.1" />
      <circle cx="11.2" cy="7.4" r="1.1" />
      <circle cx="15.6" cy="8.6" r="1.1" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v10.5M8 11l4 4 4-4M4.5 19.5h15" />
    </>
  ),
  upload: (
    <>
      <path d="M12 15.5V5M8 8.5l4-4 4 4M4.5 19.5h15" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="2.8" />
      <path d="M19.4 14.6a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.5 1z" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.6" />
      <path d="M5 20c.7-3.6 3.6-5.4 7-5.4s6.3 1.8 7 5.4" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10.5" rx="1.5" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </>
  ),
  unlock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10.5" rx="1.5" />
      <path d="M8 10.5V8a4 4 0 0 1 7.6-1.7" />
    </>
  ),
  key: (
    <>
      <circle cx="8.2" cy="15.8" r="3.7" />
      <path d="m10.9 13.1 8.6-8.6M16.4 7.6l2.2 2.2M19.4 4.6l2.2 2.2" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.8 9.5h16.4M3.8 14.5h16.4" />
      <path d="M12 3.5c2.3 2.4 3.4 5.3 3.4 8.5s-1.1 6.1-3.4 8.5c-2.3-2.4-3.4-5.3-3.4-8.5S9.7 5.9 12 3.5z" />
    </>
  ),
  cpu: (
    <>
      <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />
      <rect x="9.5" y="9.5" width="5" height="5" rx="0.8" />
      <path d="M10 3.5v3M14 3.5v3M10 17.5v3M14 17.5v3M3.5 10h3M3.5 14h3M17.5 10h3M17.5 14h3" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="6" rx="7.5" ry="2.9" />
      <path d="M4.5 6v12c0 1.6 3.4 2.9 7.5 2.9s7.5-1.3 7.5-2.9V6M4.5 12c0 1.6 3.4 2.9 7.5 2.9s7.5-1.3 7.5-2.9" />
    </>
  ),
  folder: (
    <>
      <path d="M3.5 7.5a1.5 1.5 0 0 1 1.5-1.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18z" />
    </>
  ),
  check: <path d="m5 12.5 4.6 4.5L19 6.5" />,
  x: <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />,
  'arrow-right': <path d="M4.5 12h15M13.5 6l6 6-6 6" />,
  'arrow-left': <path d="M19.5 12h-15M10.5 6l-6 6 6 6" />,
  'arrow-up-right': <path d="M7 17 17 7M8.5 7H17v8.5" />,
  'arrow-down': <path d="M12 4.5v15M6 13l6 6 6-6" />,
  'arrow-up': <path d="M12 19.5v-15M6 11l6-6 6 6" />,
  'chevron-down': <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />,
  'chevron-right': <path d="m9.5 6.5 5.5 5.5-5.5 5.5" />,
  'chevron-left': <path d="m14.5 6.5-5.5 5.5 5.5 5.5" />,
  'chevron-up': <path d="m6.5 14.5 5.5-5.5 5.5 5.5" />,
  play: <path d="M8 5.5v13l10.5-6.5z" />,
  pause: <path d="M9 5.5v13M15 5.5v13" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  trash: (
    <>
      <path d="M4.5 7h15M9 7V5.2A1.2 1.2 0 0 1 10.2 4h3.6A1.2 1.2 0 0 1 15 5.2V7" />
      <path d="M6.5 7l.8 12.1A1.5 1.5 0 0 0 8.8 20.5h6.4a1.5 1.5 0 0 0 1.5-1.4L17.5 7M10.5 11v6M13.5 11v6" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 1 0-2.6 7.1" />
      <path d="M20 4.5V11h-6.5" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </>
  ),
  external: (
    <>
      <path d="M13.5 4.5H20V11M20 4.5 11 13.5" />
      <path d="M18 14.5V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V7.5A1.5 1.5 0 0 1 5 6h4.5" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v6M12 7.8v.4" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3.2 2" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5.5" width="17" height="15" rx="1.5" />
      <path d="M3.5 10h17M8 3.5v4M16 3.5v4" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 8h9M17 8h3M4 16h3M11 16h9" />
      <circle cx="15" cy="8" r="2" />
      <circle cx="9" cy="16" r="2" />
    </>
  ),
  expand: (
    <>
      <path d="M9.5 4.5H4.5v5M14.5 4.5h5v5M14.5 19.5h5v-5M9.5 19.5h-5v-5" />
    </>
  ),
  shrink: (
    <>
      <path d="M4.5 9.5h5v-5M19.5 9.5h-5v-5M19.5 14.5h-5v5M4.5 14.5h5v5" />
    </>
  ),
  crop: (
    <>
      <path d="M6.5 3.5v14h14" />
      <path d="M3.5 6.5h14v14" />
    </>
  ),
  shuffle: (
    <>
      <path d="M4 7h3.5l9 10H20M4 17h3.5l3-3.3M20 7h-3.5L15 8.7" />
      <path d="m17.5 4.5 2.5 2.5-2.5 2.5M17.5 14.5 20 17l-2.5 2.5" />
    </>
  ),
  file: (
    <>
      <path d="M6.5 3.5h7.2L19 8.8v11.7a1 1 0 0 1-1 1H6.5a1 1 0 0 1-1-1v-16a1 1 0 0 1 1-1z" />
      <path d="M13.5 3.5v5.5H19" />
    </>
  ),
  'file-text': (
    <>
      <path d="M6.5 3.5h7.2L19 8.8v11.7a1 1 0 0 1-1 1H6.5a1 1 0 0 1-1-1v-16a1 1 0 0 1 1-1z" />
      <path d="M13.5 3.5v5.5H19M8.5 13h7M8.5 16.5h5" />
    </>
  ),
  grid: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1" />
    </>
  ),
  list: <path d="M4 6.5h16M4 12h16M4 17.5h16" />,
  eye: (
    <>
      <path d="M2.8 12S6.2 6 12 6s9.2 6 9.2 6-3.4 6-9.2 6-9.2-6-9.2-6z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  'eye-off': (
    <>
      <path d="M4 4.5 20 20.5" />
      <path d="M9.6 6.4A8.7 8.7 0 0 1 12 6c5.8 0 9.2 6 9.2 6a15 15 0 0 1-3 3.5M6.3 8.2A15.4 15.4 0 0 0 2.8 12S6.2 18 12 18a8.6 8.6 0 0 0 3.2-.6" />
    </>
  ),
  logout: (
    <>
      <path d="M14 8V5.5a1.5 1.5 0 0 0-1.5-1.5H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20h7a1.5 1.5 0 0 0 1.5-1.5V16" />
      <path d="M9.5 12h11M17 8.5l3.5 3.5-3.5 3.5" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="1.5" />
      <path d="m3.8 7 8.2 6 8.2-6" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="1.5" />
      <path d="M15.5 8.5v-2A1.5 1.5 0 0 0 14 5H5a1.5 1.5 0 0 0-1.5 1.5v9A1.5 1.5 0 0 0 5 17h2" />
    </>
  ),
  cloud: (
    <>
      <path d="M7 18.5h10.5a3.5 3.5 0 0 0 .3-7 5.5 5.5 0 0 0-10.6-1.2A4.1 4.1 0 0 0 7 18.5z" />
    </>
  ),
  'cloud-up': (
    <>
      <path d="M7 17.5h10.5a3.5 3.5 0 0 0 .3-7 5.5 5.5 0 0 0-10.6-1.2A4.1 4.1 0 0 0 7 17.5z" />
      <path d="M12 20.5v-6M9.8 16.4l2.2-2.2 2.2 2.2" />
    </>
  ),
  scan: (
    <>
      <path d="M8.5 4.5H4.5v4M15.5 4.5h4v4M15.5 19.5h4v-4M8.5 19.5h-4v-4" />
      <path d="M8 12h8M12 8v8" />
    </>
  ),
  mask: (
    <>
      <path d="M5 4.5h14a.5.5 0 0 1 .5.5v14a.5.5 0 0 1-.5.5H5a.5.5 0 0 1-.5-.5V5a.5.5 0 0 1 .5-.5z" strokeDasharray="2.5 2.5" />
      <circle cx="12" cy="10" r="2.3" />
      <path d="M8.5 16.5c.5-2 1.8-3 3.5-3s3 1 3.5 3" />
    </>
  ),
  motion: (
    <>
      <path d="M13.5 6.2 19.3 12l-5.8 5.8" />
      <path d="M15.5 12H9.2a3.2 3.2 0 0 1 0-6.4H13" opacity="0.75" />
      <path d="M7.2 12H4" opacity="0.5" />
    </>
  ),
  background: (
    <>
      <rect x="3.5" y="3.5" width="12" height="12" rx="1.5" />
      <path d="M8.5 20.5h11a1 1 0 0 0 1-1v-11" />
    </>
  ),
  tag: (
    <>
      <path d="M11.4 3.8H5a1.2 1.2 0 0 0-1.2 1.2v6.4a1.2 1.2 0 0 0 .35.85l7.2 7.2a1.2 1.2 0 0 0 1.7 0l6.2-6.2a1.2 1.2 0 0 0 0-1.7l-7.2-7.2a1.2 1.2 0 0 0-.65-.35z" />
      <circle cx="8" cy="8" r="1.3" />
    </>
  ),
  vector: (
    <>
      <path d="M6 18c0-6 4.5-11 12-12" />
      <rect x="3" y="15.5" width="5" height="5" rx="1" />
      <rect x="16" y="3.5" width="5" height="5" rx="1" />
      <circle cx="12" cy="12" r="1.6" />
    </>
  ),
  diamond: (
    <>
      <path d="M12 3.5 20.5 12 12 20.5 3.5 12z" />
      <path d="M7.5 12h9M12 7.5v9" opacity="0.45" />
    </>
  ),
  gauge: (
    <>
      <path d="M4 17a8.5 8.5 0 1 1 16 0" />
      <path d="M12 17 15.5 10" />
      <circle cx="12" cy="17" r="1.4" />
    </>
  ),
  'hard-drive': (
    <>
      <rect x="3" y="13" width="18" height="7" rx="1.5" />
      <path d="M5.5 13 8 5.5h8L18.5 13M16.5 16.5h.5M13 16.5h.5" />
    </>
  ),
  activity: <path d="M3.5 12.5h4l2.5-6 4 12 2.5-6h4" />,
  link: (
    <>
      <path d="M10.5 13.5a4 4 0 0 0 5.7 0l2.6-2.6a4 4 0 0 0-5.7-5.7l-1.4 1.4" />
      <path d="M13.5 10.5a4 4 0 0 0-5.7 0l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.4-1.4" />
    </>
  ),
  rotate: (
    <>
      <path d="M20 12a8 8 0 1 1-2.4-5.7" />
      <path d="M20 4v5h-5" />
    </>
  ),
  'flip-h': (
    <>
      <path d="M12 3.5v17" strokeDasharray="2.5 2.5" />
      <path d="M9 7 4 12l5 5zM15 7l5 5-5 5z" />
    </>
  ),
  'flip-v': (
    <>
      <path d="M3.5 12h17" strokeDasharray="2.5 2.5" />
      <path d="M7 9 12 4l5 5zM7 15l5 5 5-5z" />
    </>
  ),
  'zoom-in': (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5M8.5 11h5M11 8.5v5" />
    </>
  ),
  'zoom-out': (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5M8.5 11h5" />
    </>
  ),
  filter: <path d="M3.5 5.5h17l-6.5 7.6V20l-4-2.2v-4.7z" />,
  bookmark: <path d="M6 3.5h12v17l-6-4.2-6 4.2z" />,
  bell: (
    <>
      <path d="M6.5 9.5a5.5 5.5 0 0 1 11 0c0 4 1.5 5.5 1.5 5.5H5s1.5-1.5 1.5-5.5z" />
      <path d="M10 18.5a2 2 0 0 0 4 0" />
    </>
  ),
  'panel-right': (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="1.5" />
      <path d="M14.5 4.5v15" />
    </>
  ),
  monitor: (
    <>
      <rect x="3" y="4" width="18" height="12.5" rx="1.5" />
      <path d="M8.5 20.5h7M12 16.5v4" />
    </>
  ),
  'windows': (
    <>
      <path d="M3.5 5.8 10.5 4.8v6.4H3.5zM12 4.6l8.5-1.2v7.8H12zM3.5 12.4h7v6.4l-7-1zM12 12.4h8.5v7.8L12 19z" />
    </>
  ),
  film_frame: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="1.5" />
      <path d="M8 3.5v17M16 3.5v17M3.5 8h4.5M3.5 16h4.5M16 8h4.5M16 16h4.5" />
    </>
  ),
  'text-cursor': (
    <>
      <path d="M9 5.5H7.5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2H9" />
      <path d="M15 5.5h1.5a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H15" />
      <path d="M12 8.5v7" />
    </>
  ),
  'trend-up': (
    <>
      <path d="M4 16.5 9.5 11l3.5 3.5L20 7.5" />
      <path d="M15.5 7.5H20V12" />
    </>
  ),
  'circle-dot': (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="2.2" />
    </>
  ),
  dot: <circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none" />,
  minus_circle: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8 12h8" />
    </>
  ),
  plus_circle: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8v8M8 12h8" />
    </>
  ),
  check_circle: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m8 12.2 2.8 2.8L16.5 9.5" />
    </>
  ),
  select: (
    <>
      <path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" />
      <path d="M9.5 12h5" opacity="0.5" />
    </>
  ),
  'align-left': <path d="M4 6h16M4 12h10M4 18h13" />,
  'circle-x': (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m9.2 9.2 5.6 5.6M14.8 9.2l-5.6 5.6" />
    </>
  ),
  'layers-2': (
    <>
      <path d="M12 4 20 8.2 12 12.4 4 8.2z" />
      <path d="m4.5 15.8 7.5 4 7.5-4" />
    </>
  ),
  'window-restore': (
    <>
      <rect x="3.5" y="3.5" width="12" height="12" rx="1.5" />
      <path d="M17 8.5h2.5a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-10a1 1 0 0 1-1-1V17" />
    </>
  ),
  'import': (
    <>
      <path d="M20 12h-9M14 8.5 17.5 12 14 15.5" />
      <path d="M12 5h5.5A1.5 1.5 0 0 1 19 6.5v11a1.5 1.5 0 0 1-1.5 1.5H12" />
      <path d="M4 5.5v13" />
    </>
  ),
  'export': (
    <>
      <path d="M4 12h9M10 8.5 6.5 12 10 15.5" />
      <path d="M12 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19H12" />
      <path d="M20 5.5v13" />
    </>
  ),
  message: (
    <>
      <path d="M4 5.5h16v10.2H9.7L4 20V5.5Z" />
      <path d="M8 9.4h8M8 12.4h5" />
    </>
  ),
  github: (
    <path
      fill="currentColor"
      stroke="none"
      d="M12 .8a11.2 11.2 0 0 0-3.54 21.82c.56.1.77-.24.77-.55v-2.1c-3.12.68-3.78-1.34-3.78-1.34-.51-1.3-1.25-1.65-1.25-1.65-1.02-.7.08-.69.08-.69 1.13.08 1.72 1.16 1.72 1.16 1 1.72 2.63 1.22 3.27.93.1-.72.39-1.22.71-1.5-2.49-.28-5.1-1.24-5.1-5.53 0-1.22.44-2.22 1.16-3-.12-.28-.5-1.42.11-2.96 0 0 .94-.3 3.08 1.15a10.7 10.7 0 0 1 5.6 0c2.14-1.45 3.08-1.15 3.08-1.15.61 1.54.23 2.68.11 2.96.72.78 1.16 1.78 1.16 3 0 4.3-2.62 5.25-5.12 5.53.4.35.76 1.03.76 2.08v3.08c0 .31.2.66.78.55A11.2 11.2 0 0 0 12 .8Z"
    />
  ),
} as const;

export type IconName = keyof typeof ICONS;

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  size?: number;
  strokeWidth?: number;
  filled?: boolean;
}

export function Icon({ name, size = 22, strokeWidth = 1.6, filled = false, ...rest }: IconProps) {
  const node: ReactNode = ICONS[name] ?? ICONS.info;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke={filled ? 'none' : 'currentColor'}
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {node}
    </svg>
  );
}

export const ICON_NAMES = Object.keys(ICONS) as IconName[];
