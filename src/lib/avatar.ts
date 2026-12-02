/**
 * Local illustrated avatars.
 *
 * A small deterministic SVG keeps the app free of a 150 kB avatar runtime and
 * makes the settings picker instant: 38 portraits used to build 38 DiceBear
 * documents on every visit. These are drawn from the same seed on every device.
 */
const PALETTES = [
  { bg: ['#D8E9F2', '#BFD7E6'], skin: '#D9A47C', hair: '#3B2A24', shirt: '#33536B', accent: '#E8B45A' },
  { bg: ['#F3E2D6', '#E7C9B4'], skin: '#8C5B3B', hair: '#1E1A18', shirt: '#7A4F6B', accent: '#D96A5C' },
  { bg: ['#E5E1F4', '#CEC8E8'], skin: '#F0C9A8', hair: '#8A4B2F', shirt: '#3E5B4F', accent: '#E0A0A8' },
  { bg: ['#DDEBDD', '#C4DCC7'], skin: '#B5764F', hair: '#241C18', shirt: '#5B4A3A', accent: '#E8C766' },
  { bg: ['#F6E4E4', '#E8C8C8'], skin: '#EBC09D', hair: '#5B3826', shirt: '#4A6279', accent: '#C96E6E' },
  { bg: ['#E2E8EA', '#C9D5D9'], skin: '#6F442E', hair: '#161311', shirt: '#855A45', accent: '#7FB0A4' },
];

function hash(value: string): number {
  let state = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    state ^= value.charCodeAt(index);
    state = Math.imul(state, 16777619);
  }
  return state >>> 0;
}

export function avatarChoices(seed: string, count = 8, size = 192): string[] {
  const base = seed || 'scalmo';
  return Array.from({ length: count }, (_, index) =>
    avatarFor(index === 0 ? base : `${base}-${index + 1}`, size),
  );
}

export function avatarFor(seed: string, size = 192): string {
  const value = hash(seed || 'scalmo');
  const palette = PALETTES[value % PALETTES.length];
  const hairStyle = (value >>> 3) % 4;
  const glasses = (value >>> 6) % 3 === 0;
  const earring = (value >>> 9) % 4 === 0;
  const hair = palette.hair;
  const hairShape =
    hairStyle === 0
      ? `<path d="M62 84c0-27 17-43 38-43s38 16 38 43c0 10-3 18-7 23-3-19-13-30-31-30S68 88 69 107c-4-5-7-13-7-23Z" fill="${hair}"/>`
      : hairStyle === 1
        ? `<path d="M57 98c-1-34 17-56 43-56s44 22 43 56c-2 20-8 29-14 33l-4-28c-2-18-11-28-25-28s-23 10-25 28l-4 28c-6-4-12-13-14-33Z" fill="${hair}"/>`
        : hairStyle === 2
          ? `<g fill="${hair}"><circle cx="67" cy="63" r="18"/><circle cx="88" cy="47" r="20"/><circle cx="113" cy="47" r="20"/><circle cx="134" cy="64" r="18"/><path d="M61 88c0-25 17-42 39-42s39 17 39 42c0 8-2 14-5 19-4-18-16-28-34-28s-30 10-34 28c-3-5-5-11-5-19Z"/></g>`
          : `<path d="M60 92c-2-31 17-51 40-51s42 20 40 51c-1 15-5 24-10 29l-3-24c-3-17-13-26-27-26s-24 9-27 26l-3 24c-5-5-9-14-10-29Z" fill="${hair}"/><circle cx="139" cy="56" r="17" fill="${hair}"/>`;
  const glassesShape = glasses
    ? `<g fill="none" stroke="#2A2623" stroke-width="2.6"><rect x="74" y="83" width="21" height="15" rx="7"/><rect x="105" y="83" width="21" height="15" rx="7"/><path d="M95 89h10M74 87l-8-4M126 87l8-4"/></g>`
    : `<g fill="#2A2623"><circle cx="84" cy="91" r="2.4"/><circle cx="116" cy="91" r="2.4"/></g>`;
  const earringShape = earring
    ? `<circle cx="63" cy="102" r="3.4" fill="${palette.accent}"/><circle cx="137" cy="102" r="3.4" fill="${palette.accent}"/>`
    : '';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 200 200" role="img">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${palette.bg[0]}"/><stop offset="1" stop-color="${palette.bg[1]}"/></linearGradient></defs>
    <rect width="200" height="200" rx="100" fill="url(#bg)"/>
    <circle cx="158" cy="45" r="26" fill="${palette.accent}" opacity=".22"/>
    <circle cx="42" cy="160" r="22" fill="#FFFFFF" opacity=".18"/>
    <path d="M22 202c0-34 25-58 60-63h36c35 5 60 29 60 63Z" fill="${palette.shirt}"/>
    <path d="M88 130h24v22H88Z" fill="${palette.skin}"/>
    <circle cx="100" cy="96" r="40" fill="${palette.skin}"/>
    <circle cx="100" cy="99" r="40" fill="${palette.skin}"/>
    ${hairShape}
    ${glassesShape}
    <path d="M92 108c3 4 13 4 16 0" fill="none" stroke="#8A4F44" stroke-width="2.6" stroke-linecap="round"/>
    ${earringShape}
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
