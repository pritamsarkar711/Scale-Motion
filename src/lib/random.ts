/** Deterministic randomness + curated palettes for all generative tools. */

export type Rng = () => number;

export function mulberry32(seed: number): Rng {
  // Seeds are 53-bit safe integers. Fold the high word into the state so the
  // extra entropy from freshDesignSeed survives instead of being truncated.
  let a = seed >>> 0;
  const high = Math.floor(seed / 4294967296) >>> 0;
  if (high) a = (a ^ Math.imul(high ^ 0x9e3779b9, 0x85ebca6b)) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function newSeed(): number {
  return Math.floor(Math.random() * 0xffffffff);
}

export function pick<T>(rng: Rng, list: readonly T[]): T {
  return list[Math.floor(rng() * list.length) % list.length];
}

export function range(rng: Rng, min: number, max: number): number {
  return min + rng() * (max - min);
}

export function int(rng: Rng, min: number, max: number): number {
  return Math.floor(range(rng, min, max + 1));
}

export interface Palette {
  id: string;
  name: string;
  colors: string[];
  paper: string;
}

export const PALETTES: Palette[] = [
  { id: 'sage-ink', name: 'Sage & Ink', colors: ['#0e1113', '#1e4640', '#5d8477', '#a9c4b6', '#dfe7dd'], paper: '#f2f1ec' },
  { id: 'sand-rust', name: 'Sand & Rust', colors: ['#2b2118', '#8a4b2a', '#c07a48', '#e3bd93', '#f4e6d4'], paper: '#fbf6ee' },
  { id: 'deep-ocean', name: 'Deep Ocean', colors: ['#061a24', '#0d3b4c', '#1f6b7d', '#5aa2ab', '#cde0e2'], paper: '#eef4f4' },
  { id: 'amber-char', name: 'Charcoal & Amber', colors: ['#141414', '#2c2c2c', '#8c6a20', '#d9a83a', '#f2dfae'], paper: '#f7f4ec' },
  { id: 'bordeaux', name: 'Bordeaux', colors: ['#1b0d10', '#4d1220', '#8a2436', '#c2707a', '#eed5d6'], paper: '#fbf3f3' },
  { id: 'slate-mint', name: 'Slate & Mint', colors: ['#121820', '#2c3a44', '#4f7b78', '#96c3b4', '#e2efe7'], paper: '#f4f7f4' },
  { id: 'nordic', name: 'Nordic', colors: ['#14202b', '#2d4457', '#6e8ca0', '#b8c8d2', '#eef2f4'], paper: '#f7f9fa' },
  { id: 'terracotta', name: 'Terracotta', colors: ['#22120d', '#6b2f1e', '#a85736', '#d69a6a', '#f4dcc4'], paper: '#fdf6ef' },
  { id: 'forest', name: 'Forest', colors: ['#0b1610', '#1d3b26', '#3f6b3f', '#8aa86a', '#e0e8cc'], paper: '#f5f7ee' },
  { id: 'plum', name: 'Plum', colors: ['#170f1e', '#3a1f4a', '#6b3f7a', '#a883b3', '#e6dbea'], paper: '#f9f5fa' },
  { id: 'mono', name: 'Monochrome', colors: ['#0a0a0a', '#2e2e2e', '#5c5c5c', '#9b9b9b', '#e8e8e6'], paper: '#ffffff' },
  { id: 'citrus', name: 'Citrus', colors: ['#1a1c0e', '#4e5b1c', '#93a331', '#d7cf4a', '#f6f0c4'], paper: '#fbfaee' },
];

export function paletteById(id: string): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES[0];
}


/** Rotates a curated palette in HSL space. */
function transformPalette(palette: Palette, shift: number, saturation: number, lightness: number): Palette {
  const convert = (hex: string) => {
    const match = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
    if (!match) return hex;
    let r = parseInt(match[1], 16) / 255;
    let g = parseInt(match[2], 16) / 255;
    let b = parseInt(match[3], 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    h = (h + shift / 360) % 1;
    s = Math.min(1, s * saturation);
    const light = Math.min(1, l * lightness);
    const hue = (p: number, q: number, t: number) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    let rr = light;
    let gg = light;
    let bb = light;
    if (s > 0) {
      const q = light < 0.5 ? light * (1 + s) : light + s - light * s;
      const p = 2 * light - q;
      rr = hue(p, q, h + 1 / 3);
      gg = hue(p, q, h);
      bb = hue(p, q, h - 1 / 3);
    }
    const toHex = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, '0');
    return `#${toHex(rr)}${toHex(gg)}${toHex(bb)}`;
  };
  return {
    ...palette,
    colors: palette.colors.map(convert),
    paper: convert(palette.paper),
  };
}

/** A wide palette rotation, exposed by the "Vary palette" control. */
export function paletteVariant(palette: Palette, seed: number): Palette {
  const shift = ((seed * 137.508) % 360 + 360) % 360;
  const saturation = 0.88 + ((seed >> 3) % 25) / 100;
  const lightness = 0.96 + ((seed >> 7) % 12) / 100;
  return transformPalette(palette, shift, saturation, lightness);
}

/**
 * A restrained per-generation tint. It keeps the chosen palette recognisable
 * while making every seed visibly its own colour family.
 */
export function paletteNear(palette: Palette, seed: number): Palette {
  const value = Math.abs(Math.trunc(seed)) || 1;
  const shift = (value % 73) - 36;
  const saturation = 0.92 + (Math.floor(value / 73) % 19) / 100;
  const lightness = 0.94 + (Math.floor(value / 1387) % 13) / 100;
  return transformPalette(palette, shift, saturation, lightness);
}

/* -------------------------------------------------------------- value noise */

export function createNoise2D(seed: number): (x: number, y: number) => number {
  const rng = mulberry32(seed);
  const size = 256;
  const values = new Float32Array(size * size);
  for (let i = 0; i < values.length; i++) values[i] = rng();
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return (x: number, y: number) => {
    const xi = Math.floor(x) & (size - 1);
    const yi = Math.floor(y) & (size - 1);
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const x1 = (xi + 1) & (size - 1);
    const y1 = (yi + 1) & (size - 1);
    const v00 = values[yi * size + xi];
    const v10 = values[yi * size + x1];
    const v01 = values[y1 * size + xi];
    const v11 = values[y1 * size + x1];
    const u = fade(xf);
    const v = fade(yf);
    return lerp(lerp(v00, v10, u), lerp(v01, v11, u), v);
  };
}

export function fbm(noise: (x: number, y: number) => number, x: number, y: number, octaves = 4, gain = 0.5, lacunarity = 2): number {
  let amplitude = 1;
  let frequency = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise(x * frequency, y * frequency) * amplitude;
    norm += amplitude;
    amplitude *= gain;
    frequency *= lacunarity;
  }
  return sum / norm;
}

export function clamp(value: number, min = 0, max = 1): number {
  return value < min ? min : value > max ? max : value;
}

export function mixHex(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const ar = (pa >> 16) & 255;
  const ag = (pa >> 8) & 255;
  const ab = pa & 255;
  const br = (pb >> 16) & 255;
  const bg = (pb >> 8) & 255;
  const bb = pb & 255;
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return `#${((r << 16) | (g << 8) | bl).toString(16).padStart(6, '0')}`;
}

export function withAlpha(hex: string, alpha: number): string {
  const value = parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

export function seedLabel(seed: number): string {
  return `SM-${(seed >>> 0).toString(36).toUpperCase().padStart(6, '0')}`;
}
