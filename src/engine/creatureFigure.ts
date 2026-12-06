import type { VectorShape } from './vector';
import type { Rng } from '../lib/random';

/**
 * Species-accurate animals.
 *
 * The shared subject table draws every mammal from one blob body, so a zebra
 * and a cow came out as the same animal with different garnish. This module
 * rigs an animal the way an illustrator does: a spine profile that defines the
 * silhouette, legs hung from it with the right joints, a neck and head with the
 * muzzle, ears and horns that make the species readable, and coat marks clipped
 * to the body profile so stripes and spots wrap the animal instead of floating
 * on top of it.
 */

interface Point {
  x: number;
  y: number;
}

function n(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function circle(cx: number, cy: number, r: number): string {
  const k = 0.5522847498 * r;
  return `M${n(cx - r)} ${n(cy)}C${n(cx - r)} ${n(cy - k)} ${n(cx - k)} ${n(cy - r)} ${n(cx)} ${n(cy - r)}C${n(cx + k)} ${n(cy - r)} ${n(cx + r)} ${n(cy - k)} ${n(cx + r)} ${n(cy)}C${n(cx + r)} ${n(cy + k)} ${n(cx + k)} ${n(cy + r)} ${n(cx)} ${n(cy + r)}C${n(cx - k)} ${n(cy + r)} ${n(cx - r)} ${n(cy + k)} ${n(cx - r)} ${n(cy)}Z`;
}

function ellipse(cx: number, cy: number, rx: number, ry: number, rotation = 0): string {
  const k = 0.5522847498;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const p = (x: number, y: number) => `${n(cx + x * cos - y * sin)} ${n(cy + x * sin + y * cos)}`;
  return `M${p(rx, 0)}C${p(rx, ry * k)} ${p(rx * k, ry)} ${p(0, ry)}C${p(-rx * k, ry)} ${p(-rx, ry * k)} ${p(-rx, 0)}C${p(-rx, -ry * k)} ${p(-rx * k, -ry)} ${p(0, -ry)}C${p(rx * k, -ry)} ${p(rx, -ry * k)} ${p(rx, 0)}Z`;
}

function poly(points: Point[]): string {
  return `${points.map((point, index) => `${index === 0 ? 'M' : 'L'}${n(point.x)} ${n(point.y)}`).join(' ')}Z`;
}

function curvePath(points: Point[], closed = true, tension = 1): string {
  if (points.length < 2) return points.length ? `M${n(points[0].x)} ${n(points[0].y)}Z` : '';
  const at = (index: number) =>
    points[closed ? (index + points.length) % points.length : Math.max(0, Math.min(points.length - 1, index))];
  const k = tension / 6;
  const segments = closed ? points.length : points.length - 1;
  let d = `M${n(points[0].x)} ${n(points[0].y)}`;
  for (let index = 0; index < segments; index++) {
    const p0 = at(index - 1);
    const p1 = at(index);
    const p2 = at(index + 1);
    const p3 = at(index + 2);
    d += `C${n(p1.x + (p2.x - p0.x) * k)} ${n(p1.y + (p2.y - p0.y) * k)} ${n(p2.x - (p3.x - p1.x) * k)} ${n(p2.y - (p3.y - p1.y) * k)} ${n(p2.x)} ${n(p2.y)}`;
  }
  return `${d}${closed ? 'Z' : ''}`;
}

/** A tapered limb segment with rounded caps, from a to b. */
function capsule(a: Point, b: Point, wa: number, wb: number): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const k = 0.5523;
  const p = (ox: number, oy: number) => `${n(a.x + ox)} ${n(a.y + oy)}`;
  const at = (t: number) => ({ x: a.x + ux * len * t, y: a.y + uy * len * t });
  const s = at(0);
  const e = at(1);
  void p;
  return [
    `M${n(s.x + px * wa)} ${n(s.y + py * wa)}`,
    `L${n(e.x + px * wb)} ${n(e.y + py * wb)}`,
    `C${n(e.x + px * wb + ux * wb * k)} ${n(e.y + py * wb + uy * wb * k)} ${n(e.x + ux * wb * 1.25)} ${n(e.y + uy * wb * 1.25)} ${n(e.x - px * wb + ux * wb * k)} ${n(e.y - py * wb + uy * wb * k)}`,
    `L${n(s.x - px * wa)} ${n(s.y - py * wa)}`,
    `C${n(s.x - px * wa - ux * wa * k)} ${n(s.y - py * wa - uy * wa * k)} ${n(s.x - ux * wa * 1.25)} ${n(s.y - uy * wa * 1.25)} ${n(s.x + px * wa - ux * wa * k)} ${n(s.y + py * wa - uy * wa * k)}`,
    'Z',
  ].join('');
}

function hexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((v) => v + v).join('') : clean;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

function toHex(rgb: [number, number, number]): string {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

function mixHex(a: string, b: string, amount: number): string {
  const [r1, g1, b1] = hexRgb(a);
  const [r2, g2, b2] = hexRgb(b);
  return toHex([r1 + (r2 - r1) * amount, g1 + (g2 - g1) * amount, b1 + (b2 - b1) * amount]);
}

/** Positive lightens toward paper, negative darkens toward ink. */
function shade(hex: string, amount: number): string {
  return amount >= 0 ? mixHex(hex, '#fdfbf4', amount) : mixHex(hex, '#1d232b', -amount);
}

/* ------------------------------------------------------------------ plans */

type LegKind = 'hoof' | 'paw' | 'hand' | 'web' | 'stumpy' | 'hinder' | 'digitigrade';
type EarKind = 'round' | 'point' | 'long' | 'floppy' | 'tiny' | 'tuft' | 'flap' | 'none';
type HornKind = 'none' | 'antler' | 'horn' | 'spiral' | 'ossicone' | 'trunk' | 'tusk' | 'bump' | 'comb' | 'sickle';
type TailKind = 'ring' | 'none' | 'thin' | 'bush' | 'brush' | 'flag' | 'long' | 'puff' | 'tuft' | 'fin' | 'rattler';
type MarkKind =
  | 'none'
  | 'stripe'
  | 'spot'
  | 'patch'
  | 'rosette'
  | 'mask'
  | 'panda'
  | 'tux'
  | 'ring'
  | 'belly'
  | 'diamond'
  | 'dalmatian'
  | 'skunk'
  | 'socks'
  | 'blotch';

type PoseKind = 'stand' | 'walk' | 'run' | 'graze' | 'sit' | 'stalk' | 'leap' | 'hop' | 'climb' | 'swim' | 'lie' | 'howl' | 'sniff' | 'carry';

interface AnimalPlan {
  /** Resolved table key, used for species-specific flourishes. */
  key?: string;
  /** Silhouette length from rump to chest, as a fraction of the box. */
  len: number;
  /** Spine height above the ground line. */
  spine: number;
  /** Belly depth below the spine. */
  depth: number;
  /** Neck length; 0 hides the neck (a shark, a penguin). */
  neck: number;
  /** Neck pitch in radians: 0 straight up, positive tips forward. */
  pitch: number;
  head: number;
  /** 0 flat face, 1 long muzzle. */
  muzzle: number;
  ear: [number, number];
  earKind: EarKind;
  horn: HornKind;
  leg: LegKind;
  /** Upper foreleg length as a fraction of the spine height. */
  legFrac: number;
  tail: TailKind;
  tailLen: number;
  mane?: boolean;
  beard?: boolean;
  horns?: number;
  build?: number;
  /** Rump rise: negative arches the back up, positive drops it. */
  arch?: number;
  pose: PoseKind;
  mark: MarkKind;
  tone: string;
  accent: string;
  markColour: string;
}

const MAMMALS: Record<string, AnimalPlan> = {
  lion: { len: 0.62, spine: 0.3, depth: 0.2, neck: 0.1, pitch: 0.35, head: 0.15, muzzle: 0.55, ear: [0.05, 0.05], earKind: 'round', horn: 'none', leg: 'digitigrade', legFrac: 0.42, tail: 'tuft', tailLen: 0.4, mane: true, pose: 'stand', mark: 'none', tone: '#d9963f', accent: '#8c4a1f', markColour: '#7a3d18' },
  cougar: { len: 0.6, spine: 0.3, depth: 0.18, neck: 0.09, pitch: 0.4, head: 0.13, muzzle: 0.5, ear: [0.05, 0.045], earKind: 'point', horn: 'none', leg: 'digitigrade', legFrac: 0.46, tail: 'long', tailLen: 0.55, pose: 'stalk', mark: 'none', tone: '#b98a62', accent: '#6c4a30', markColour: '#5b3c26' },
  cat: { len: 0.44, spine: 0.24, depth: 0.16, neck: 0.07, pitch: 0.4, head: 0.12, muzzle: 0.32, ear: [0.055, 0.05], earKind: 'point', horn: 'none', leg: 'paw', legFrac: 0.4, tail: 'long', tailLen: 0.45, pose: 'sit', mark: 'stripe', tone: '#e0a45c', accent: '#7a4c22', markColour: '#8a5a2c' },
  tiger: { len: 0.68, spine: 0.31, depth: 0.21, neck: 0.1, pitch: 0.36, head: 0.15, muzzle: 0.5, ear: [0.05, 0.05], earKind: 'round', horn: 'none', leg: 'digitigrade', legFrac: 0.44, tail: 'long', tailLen: 0.46, pose: 'walk', mark: 'stripe', tone: '#e08a2e', accent: '#2b2118', markColour: '#2b2118' },
  leopard: { len: 0.62, spine: 0.3, depth: 0.18, neck: 0.09, pitch: 0.4, head: 0.135, muzzle: 0.5, ear: [0.05, 0.045], earKind: 'round', horn: 'none', leg: 'digitigrade', legFrac: 0.46, tail: 'long', tailLen: 0.52, pose: 'walk', mark: 'rosette', tone: '#dcae5b', accent: '#3a2a18', markColour: '#3a2a18' },
  cheetah: { len: 0.6, spine: 0.32, depth: 0.15, neck: 0.11, pitch: 0.45, head: 0.115, muzzle: 0.45, ear: [0.045, 0.04], earKind: 'round', horn: 'none', leg: 'digitigrade', legFrac: 0.54, tail: 'long', tailLen: 0.5, pose: 'run', mark: 'dalmatian', tone: '#e3b765', accent: '#2b2118', markColour: '#2b2118' },
  jaguar: { len: 0.62, spine: 0.29, depth: 0.2, neck: 0.09, pitch: 0.38, head: 0.145, muzzle: 0.5, ear: [0.05, 0.045], earKind: 'round', horn: 'none', leg: 'digitigrade', legFrac: 0.42, tail: 'long', tailLen: 0.4, pose: 'walk', mark: 'rosette', tone: '#c99a4e', accent: '#2f2418', markColour: '#2f2418' },
  lynx: { len: 0.5, spine: 0.27, depth: 0.17, neck: 0.08, pitch: 0.4, head: 0.13, muzzle: 0.4, ear: [0.07, 0.05], earKind: 'tuft', horn: 'none', leg: 'paw', legFrac: 0.42, tail: 'puff', tailLen: 0.14, pose: 'stand', mark: 'spot', tone: '#c2a077', accent: '#5d452c', markColour: '#5d452c' },
  wolf: { len: 0.64, spine: 0.31, depth: 0.19, neck: 0.12, pitch: 0.3, head: 0.14, muzzle: 0.68, ear: [0.06, 0.05], earKind: 'point', horn: 'none', leg: 'digitigrade', legFrac: 0.48, tail: 'bush', tailLen: 0.44, pose: 'howl', mark: 'none', tone: '#8f9aa6', accent: '#3c4652', markColour: '#e9eef3' },
  fox: { len: 0.52, spine: 0.24, depth: 0.16, neck: 0.09, pitch: 0.4, head: 0.12, muzzle: 0.62, ear: [0.075, 0.055], earKind: 'point', horn: 'none', leg: 'paw', legFrac: 0.4, tail: 'bush', tailLen: 0.48, pose: 'stand', mark: 'socks', tone: '#dd7a33', accent: '#2f2a2c', markColour: '#f6efe2' },
  'red fox': { len: 0.52, spine: 0.24, depth: 0.16, neck: 0.09, pitch: 0.4, head: 0.12, muzzle: 0.62, ear: [0.075, 0.055], earKind: 'point', horn: 'none', leg: 'paw', legFrac: 0.4, tail: 'bush', tailLen: 0.48, pose: 'stand', mark: 'socks', tone: '#dd7a33', accent: '#2f2a2c', markColour: '#f6efe2' },
  'arctic fox': { len: 0.48, spine: 0.22, depth: 0.17, neck: 0.08, pitch: 0.42, head: 0.12, muzzle: 0.5, ear: [0.05, 0.045], earKind: 'round', horn: 'none', leg: 'paw', legFrac: 0.34, tail: 'bush', tailLen: 0.42, pose: 'stand', mark: 'none', tone: '#f2f4f7', accent: '#3c4652', markColour: '#dfe6ee' },
  dog: { len: 0.52, spine: 0.27, depth: 0.17, neck: 0.09, pitch: 0.42, head: 0.125, muzzle: 0.55, ear: [0.07, 0.05], earKind: 'floppy', horn: 'none', leg: 'paw', legFrac: 0.44, tail: 'thin', tailLen: 0.34, pose: 'stand', mark: 'patch', tone: '#c8944f', accent: '#5c3d1e', markColour: '#f4ead6' },
  puppy: { len: 0.44, spine: 0.2, depth: 0.16, neck: 0.07, pitch: 0.45, head: 0.13, muzzle: 0.45, ear: [0.07, 0.05], earKind: 'floppy', horn: 'none', leg: 'paw', legFrac: 0.36, tail: 'thin', tailLen: 0.26, pose: 'sit', mark: 'patch', tone: '#d8a860', accent: '#5c3d1e', markColour: '#f6efdf' },
  husky: { len: 0.56, spine: 0.29, depth: 0.18, neck: 0.1, pitch: 0.36, head: 0.13, muzzle: 0.55, ear: [0.06, 0.05], earKind: 'point', horn: 'none', leg: 'paw', legFrac: 0.46, tail: 'bush', tailLen: 0.36, pose: 'walk', mark: 'mask', tone: '#9aa5ae', accent: '#2c333b', markColour: '#f4f7fa' },
  dalmatian: { len: 0.55, spine: 0.29, depth: 0.16, neck: 0.1, pitch: 0.4, head: 0.12, muzzle: 0.55, ear: [0.06, 0.05], earKind: 'floppy', horn: 'none', leg: 'paw', legFrac: 0.5, tail: 'thin', tailLen: 0.34, pose: 'run', mark: 'dalmatian', tone: '#f6f2e9', accent: '#2b2118', markColour: '#2b2118' },
  poodle: { len: 0.5, spine: 0.28, depth: 0.16, neck: 0.11, pitch: 0.35, head: 0.12, muzzle: 0.5, ear: [0.09, 0.05], earKind: 'floppy', horn: 'none', leg: 'paw', legFrac: 0.5, tail: 'puff', tailLen: 0.2, pose: 'stand', mark: 'none', tone: '#e8d8e2', accent: '#6a4a5c', markColour: '#f6eef3' },
  bulldog: { len: 0.46, spine: 0.22, depth: 0.19, neck: 0.08, pitch: 0.5, head: 0.15, muzzle: 0.2, ear: [0.05, 0.045], earKind: 'tuft', horn: 'none', leg: 'stumpy', legFrac: 0.3, tail: 'rattler', tailLen: 0.1, build: 1.15, pose: 'stand', mark: 'patch', tone: '#c9a06a', accent: '#4a3320', markColour: '#f4ead6' },
  beagle: { len: 0.5, spine: 0.25, depth: 0.16, neck: 0.09, pitch: 0.45, head: 0.125, muzzle: 0.55, ear: [0.1, 0.05], earKind: 'floppy', horn: 'none', leg: 'paw', legFrac: 0.4, tail: 'thin', tailLen: 0.3, pose: 'sniff', mark: 'patch', tone: '#b8874a', accent: '#3a2a18', markColour: '#f6efe0' },
  retriever: { len: 0.56, spine: 0.28, depth: 0.18, neck: 0.1, pitch: 0.4, head: 0.13, muzzle: 0.58, ear: [0.09, 0.05], earKind: 'floppy', horn: 'none', leg: 'paw', legFrac: 0.46, tail: 'bush', tailLen: 0.36, pose: 'carry', mark: 'none', tone: '#e0b877', accent: '#7a5220', markColour: '#f6e9c9' },
  terrier: { len: 0.46, spine: 0.26, depth: 0.15, neck: 0.08, pitch: 0.42, head: 0.115, muzzle: 0.5, ear: [0.05, 0.04], earKind: 'point', horn: 'none', leg: 'paw', legFrac: 0.42, tail: 'thin', tailLen: 0.24, pose: 'stand', mark: 'socks', tone: '#cfc4a8', accent: '#4a4436', markColour: '#f4efe2' },
  corgi: { len: 0.52, spine: 0.16, depth: 0.15, neck: 0.08, pitch: 0.45, head: 0.125, muzzle: 0.5, ear: [0.07, 0.05], earKind: 'point', horn: 'none', leg: 'stumpy', legFrac: 0.24, tail: 'puff', tailLen: 0.14, pose: 'walk', mark: 'patch', tone: '#dc9f57', accent: '#5c3d1e', markColour: '#f7efdd' },
  dingo: { len: 0.54, spine: 0.28, depth: 0.16, neck: 0.1, pitch: 0.4, head: 0.125, muzzle: 0.6, ear: [0.06, 0.05], earKind: 'point', horn: 'none', leg: 'digitigrade', legFrac: 0.46, tail: 'bush', tailLen: 0.4, pose: 'stand', mark: 'none', tone: '#cf9a5c', accent: '#6a4322', markColour: '#f0dfc2' },
  bear: { len: 0.6, spine: 0.27, depth: 0.26, neck: 0.09, pitch: 0.5, head: 0.15, muzzle: 0.45, ear: [0.06, 0.06], earKind: 'round', horn: 'none', leg: 'paw', legFrac: 0.34, tail: 'puff', tailLen: 0.08, build: 1.2, arch: -0.04, pose: 'walk', mark: 'none', tone: '#7c5a3c', accent: '#3d2a1a', markColour: '#c9a87c' },
  grizzly: { len: 0.62, spine: 0.28, depth: 0.27, neck: 0.09, pitch: 0.5, head: 0.155, muzzle: 0.45, ear: [0.06, 0.06], earKind: 'round', horn: 'none', leg: 'stumpy', legFrac: 0.34, tail: 'puff', tailLen: 0.08, build: 1.25, arch: -0.06, pose: 'sniff', mark: 'none', tone: '#8a6440', accent: '#3d2a1a', markColour: '#d3b489' },
  'polar bear': { len: 0.64, spine: 0.28, depth: 0.25, neck: 0.1, pitch: 0.48, head: 0.15, muzzle: 0.5, ear: [0.05, 0.05], earKind: 'round', horn: 'none', leg: 'paw', legFrac: 0.36, tail: 'puff', tailLen: 0.08, build: 1.2, pose: 'walk', mark: 'none', tone: '#f4f6f8', accent: '#5b6672', markColour: '#dfe6ec' },
  panda: { len: 0.56, spine: 0.25, depth: 0.25, neck: 0.08, pitch: 0.5, head: 0.16, muzzle: 0.35, ear: [0.065, 0.065], earKind: 'round', horn: 'none', leg: 'stumpy', legFrac: 0.32, tail: 'puff', tailLen: 0.08, build: 1.15, pose: 'sit', mark: 'panda', tone: '#f7f5ef', accent: '#20242a', markColour: '#20242a' },
  koala: { len: 0.4, spine: 0.22, depth: 0.2, neck: 0.06, pitch: 0.55, head: 0.15, muzzle: 0.25, ear: [0.1, 0.09], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.34, tail: 'none', tailLen: 0, pose: 'sit', mark: 'none', tone: '#9aa1ab', accent: '#4a505a', markColour: '#d7dbe0' },
  sloth: { len: 0.44, spine: 0.2, depth: 0.19, neck: 0.07, pitch: 0.55, head: 0.13, muzzle: 0.28, ear: [0.04, 0.04], earKind: 'tiny', horn: 'none', leg: 'hand', legFrac: 0.42, tail: 'none', tailLen: 0, pose: 'climb', mark: 'mask', tone: '#a89272', accent: '#4e4030', markColour: '#e4d9c2' },
  kangaroo: { len: 0.5, spine: 0.34, depth: 0.2, neck: 0.16, pitch: 0.55, head: 0.11, muzzle: 0.6, ear: [0.11, 0.05], earKind: 'long', horn: 'none', leg: 'hinder', legFrac: 0.6, tail: 'bush', tailLen: 0.6, pose: 'hop', mark: 'none', tone: '#b08a63', accent: '#5c4025', markColour: '#e6d3b8' },
  wallaby: { len: 0.42, spine: 0.28, depth: 0.18, neck: 0.13, pitch: 0.55, head: 0.1, muzzle: 0.55, ear: [0.1, 0.05], earKind: 'long', horn: 'none', leg: 'hinder', legFrac: 0.54, tail: 'bush', tailLen: 0.5, pose: 'hop', mark: 'none', tone: '#a97d55', accent: '#5c4025', markColour: '#e0cbaa' },
  squirrel: { len: 0.34, spine: 0.22, depth: 0.14, neck: 0.07, pitch: 0.5, head: 0.1, muzzle: 0.35, ear: [0.06, 0.045], earKind: 'tuft', horn: 'none', leg: 'hand', legFrac: 0.34, tail: 'bush', tailLen: 0.5, pose: 'sit', mark: 'none', tone: '#b06a34', accent: '#4d2c13', markColour: '#e8c79a' },
  chipmunk: { len: 0.28, spine: 0.18, depth: 0.13, neck: 0.05, pitch: 0.5, head: 0.09, muzzle: 0.3, ear: [0.04, 0.035], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.28, tail: 'thin', tailLen: 0.24, pose: 'sit', mark: 'stripe', tone: '#c08b4a', accent: '#3c2a18', markColour: '#f4e6c8' },
  rabbit: { len: 0.4, spine: 0.2, depth: 0.17, neck: 0.07, pitch: 0.5, head: 0.115, muzzle: 0.3, ear: [0.16, 0.055], earKind: 'long', horn: 'none', leg: 'hinder', legFrac: 0.34, tail: 'puff', tailLen: 0.08, pose: 'sit', mark: 'none', tone: '#d9cbb6', accent: '#6a5a48', markColour: '#f7f2e8' },
  hare: { len: 0.44, spine: 0.22, depth: 0.17, neck: 0.08, pitch: 0.48, head: 0.115, muzzle: 0.35, ear: [0.19, 0.055], earKind: 'long', horn: 'none', leg: 'hinder', legFrac: 0.44, tail: 'puff', tailLen: 0.08, pose: 'run', mark: 'none', tone: '#b99a72', accent: '#5a4630', markColour: '#efe3cd' },
  mouse: { len: 0.3, spine: 0.14, depth: 0.12, neck: 0.05, pitch: 0.5, head: 0.085, muzzle: 0.45, ear: [0.08, 0.07], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.22, tail: 'long', tailLen: 0.42, pose: 'sniff', mark: 'none', tone: '#a8a29a', accent: '#4a4640', markColour: '#f0d9dd' },
  rat: { len: 0.36, spine: 0.17, depth: 0.13, neck: 0.06, pitch: 0.48, head: 0.1, muzzle: 0.5, ear: [0.075, 0.065], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.26, tail: 'long', tailLen: 0.5, pose: 'sniff', mark: 'none', tone: '#6f6a66', accent: '#312d2a', markColour: '#e7d3d7' },
  hamster: { len: 0.3, spine: 0.13, depth: 0.15, neck: 0.04, pitch: 0.55, head: 0.11, muzzle: 0.25, ear: [0.045, 0.045], earKind: 'round', horn: 'none', leg: 'stumpy', legFrac: 0.2, tail: 'none', tailLen: 0, build: 1.15, pose: 'sniff', mark: 'none', tone: '#e0a860', accent: '#6d4520', markColour: '#f8ecd6' },
  'guinea pig': { len: 0.32, spine: 0.13, depth: 0.15, neck: 0.04, pitch: 0.6, head: 0.115, muzzle: 0.22, ear: [0.05, 0.045], earKind: 'round', horn: 'none', leg: 'stumpy', legFrac: 0.18, tail: 'none', tailLen: 0, pose: 'sniff', mark: 'patch', tone: '#c98b52', accent: '#5c3a1c', markColour: '#f6e7c9' },
  hedgehog: { len: 0.34, spine: 0.14, depth: 0.14, neck: 0.04, pitch: 0.62, head: 0.1, muzzle: 0.42, ear: [0.03, 0.03], earKind: 'tiny', horn: 'none', leg: 'stumpy', legFrac: 0.16, tail: 'none', tailLen: 0, pose: 'sniff', mark: 'ring', tone: '#8b7355', accent: '#3f3226', markColour: '#e8dcc4' },
  otter: { len: 0.56, spine: 0.18, depth: 0.15, neck: 0.08, pitch: 0.6, head: 0.115, muzzle: 0.35, ear: [0.035, 0.035], earKind: 'round', horn: 'none', leg: 'web', legFrac: 0.24, tail: 'long', tailLen: 0.42, pose: 'swim', mark: 'none', tone: '#7a5c3e', accent: '#332618', markColour: '#e3d3ba' },
  beaver: { len: 0.5, spine: 0.2, depth: 0.19, neck: 0.07, pitch: 0.55, head: 0.12, muzzle: 0.3, ear: [0.04, 0.04], earKind: 'round', horn: 'none', leg: 'web', legFrac: 0.26, tail: 'fin', tailLen: 0.4, build: 1.1, pose: 'sit', mark: 'none', tone: '#8a6242', accent: '#3d2a1a', markColour: '#d9c1a0' },
  raccoon: { len: 0.44, spine: 0.22, depth: 0.16, neck: 0.07, pitch: 0.5, head: 0.125, muzzle: 0.4, ear: [0.055, 0.05], earKind: 'point', horn: 'none', leg: 'hand', legFrac: 0.32, tail: 'ring', tailLen: 0.36, pose: 'stand', mark: 'mask', tone: '#9a9188', accent: '#2f2f31', markColour: '#f2efe6' },
  skunk: { len: 0.42, spine: 0.2, depth: 0.15, neck: 0.07, pitch: 0.5, head: 0.11, muzzle: 0.4, ear: [0.04, 0.035], earKind: 'tiny', horn: 'none', leg: 'paw', legFrac: 0.3, tail: 'bush', tailLen: 0.42, pose: 'walk', mark: 'skunk', tone: '#2b2c31', accent: '#15161a', markColour: '#f7f6f2' },
  badger: { len: 0.5, spine: 0.18, depth: 0.18, neck: 0.07, pitch: 0.6, head: 0.125, muzzle: 0.5, ear: [0.04, 0.04], earKind: 'round', horn: 'none', leg: 'stumpy', legFrac: 0.24, tail: 'puff', tailLen: 0.12, build: 1.1, pose: 'sniff', mark: 'stripe', tone: '#8d8578', accent: '#2b2a28', markColour: '#f4f1e8' },
  meerkat: { len: 0.34, spine: 0.26, depth: 0.11, neck: 0.09, pitch: 0.3, head: 0.09, muzzle: 0.4, ear: [0.03, 0.03], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.34, tail: 'thin', tailLen: 0.3, pose: 'sit', mark: 'mask', tone: '#b39a6c', accent: '#4a3c26', markColour: '#efe3c9' },
  hyena: { len: 0.56, spine: 0.3, depth: 0.18, neck: 0.12, pitch: 0.32, head: 0.14, muzzle: 0.62, ear: [0.07, 0.05], earKind: 'point', horn: 'none', leg: 'digitigrade', legFrac: 0.5, tail: 'thin', tailLen: 0.28, arch: 0.05, pose: 'stand', mark: 'spot', tone: '#c2a878', accent: '#4e3d24', markColour: '#4e3d24' },
  zebra: { len: 0.66, spine: 0.34, depth: 0.2, neck: 0.18, pitch: 0.32, head: 0.13, muzzle: 0.46, ear: [0.06, 0.045], earKind: 'point', horn: 'none', leg: 'hoof', legFrac: 0.6, tail: 'brush', tailLen: 0.36, mane: true, pose: 'run', mark: 'stripe', tone: '#f5f2ea', accent: '#22252a', markColour: '#22252a' },
  horse: { len: 0.7, spine: 0.42, depth: 0.22, neck: 0.22, pitch: 0.3, head: 0.14, muzzle: 0.46, ear: [0.06, 0.04], earKind: 'point', horn: 'none', leg: 'hoof', legFrac: 0.66, tail: 'brush', tailLen: 0.44, mane: true, pose: 'run', mark: 'none', tone: '#8c5a34', accent: '#3a2413', markColour: '#3a2413' },
  stallion: { len: 0.7, spine: 0.42, depth: 0.22, neck: 0.24, pitch: 0.24, head: 0.14, muzzle: 0.46, ear: [0.06, 0.04], earKind: 'point', horn: 'none', leg: 'hoof', legFrac: 0.66, tail: 'brush', tailLen: 0.46, mane: true, pose: 'leap', mark: 'none', tone: '#2f2a2c', accent: '#121215', markColour: '#4c464c' },
  pony: { len: 0.56, spine: 0.3, depth: 0.21, neck: 0.16, pitch: 0.35, head: 0.13, muzzle: 0.46, ear: [0.055, 0.04], earKind: 'point', horn: 'none', leg: 'hoof', legFrac: 0.5, tail: 'brush', tailLen: 0.36, mane: true, pose: 'walk', mark: 'none', tone: '#a06b3e', accent: '#4a2d16', markColour: '#4a2d16' },
  donkey: { len: 0.58, spine: 0.31, depth: 0.2, neck: 0.17, pitch: 0.3, head: 0.13, muzzle: 0.46, ear: [0.13, 0.05], earKind: 'long', horn: 'none', leg: 'hoof', legFrac: 0.52, tail: 'brush', tailLen: 0.3, mane: true, pose: 'stand', mark: 'none', tone: '#9d9a95', accent: '#3d3b38', markColour: '#3d3b38' },
  mule: { len: 0.62, spine: 0.33, depth: 0.2, neck: 0.18, pitch: 0.32, head: 0.13, muzzle: 0.46, ear: [0.12, 0.05], earKind: 'long', horn: 'none', leg: 'hoof', legFrac: 0.56, tail: 'brush', tailLen: 0.34, mane: true, pose: 'walk', mark: 'none', tone: '#8f7a63', accent: '#3d332a', markColour: '#3d332a' },
  giraffe: { len: 0.6, spine: 0.5, depth: 0.2, neck: 0.42, pitch: 0.14, head: 0.11, muzzle: 0.5, ear: [0.05, 0.04], earKind: 'point', horn: 'ossicone', leg: 'hoof', legFrac: 0.72, tail: 'brush', tailLen: 0.3, mane: true, pose: 'stand', mark: 'blotch', tone: '#e8b45c', accent: '#8c5a22', markColour: '#a5691f' },
  deer: { len: 0.56, spine: 0.34, depth: 0.18, neck: 0.16, pitch: 0.34, head: 0.115, muzzle: 0.5, ear: [0.08, 0.05], earKind: 'point', horn: 'antler', horns: 2, leg: 'hoof', legFrac: 0.62, tail: 'puff', tailLen: 0.12, pose: 'stand', mark: 'spot', tone: '#c19a6b', accent: '#5f4326', markColour: '#f7ecd8' },
  stag: { len: 0.6, spine: 0.37, depth: 0.19, neck: 0.18, pitch: 0.3, head: 0.12, muzzle: 0.5, ear: [0.08, 0.05], earKind: 'point', horn: 'antler', horns: 2, leg: 'hoof', legFrac: 0.66, tail: 'puff', tailLen: 0.12, mane: true, pose: 'stand', mark: 'none', tone: '#a97c4c', accent: '#4a2f16', markColour: '#e8d4b2' },
  fawn: { len: 0.44, spine: 0.27, depth: 0.16, neck: 0.12, pitch: 0.38, head: 0.105, muzzle: 0.42, ear: [0.075, 0.05], earKind: 'point', horn: 'none', leg: 'hoof', legFrac: 0.52, tail: 'puff', tailLen: 0.1, pose: 'stand', mark: 'spot', tone: '#d4ab7c', accent: '#6a4a28', markColour: '#fbf1de' },
  moose: { len: 0.72, spine: 0.44, depth: 0.24, neck: 0.22, pitch: 0.28, head: 0.15, muzzle: 0.62, ear: [0.07, 0.05], earKind: 'point', horn: 'antler', horns: 2, leg: 'hoof', legFrac: 0.68, tail: 'puff', tailLen: 0.1, beard: true, build: 1.15, arch: -0.05, pose: 'stand', mark: 'none', tone: '#5d4a3a', accent: '#2c2118', markColour: '#c8b49a' },
  elk: { len: 0.66, spine: 0.4, depth: 0.21, neck: 0.2, pitch: 0.3, head: 0.135, muzzle: 0.55, ear: [0.07, 0.05], earKind: 'point', horn: 'antler', horns: 2, leg: 'hoof', legFrac: 0.66, tail: 'puff', tailLen: 0.12, mane: true, pose: 'walk', mark: 'none', tone: '#8a6a46', accent: '#3d2c1a', markColour: '#d9c3a2' },
  caribou: { len: 0.6, spine: 0.36, depth: 0.2, neck: 0.18, pitch: 0.32, head: 0.125, muzzle: 0.55, ear: [0.06, 0.045], earKind: 'point', horn: 'antler', horns: 2, leg: 'hoof', legFrac: 0.62, tail: 'puff', tailLen: 0.12, pose: 'walk', mark: 'none', tone: '#b09270', accent: '#4a3722', markColour: '#e8dcc4' },
  antelope: { len: 0.56, spine: 0.34, depth: 0.17, neck: 0.16, pitch: 0.34, head: 0.11, muzzle: 0.5, ear: [0.07, 0.04], earKind: 'point', horn: 'spiral', horns: 2, leg: 'hoof', legFrac: 0.62, tail: 'thin', tailLen: 0.2, pose: 'run', mark: 'belly', tone: '#c9a66b', accent: '#5c4020', markColour: '#f6ecd8' },
  gazelle: { len: 0.52, spine: 0.32, depth: 0.15, neck: 0.15, pitch: 0.36, head: 0.105, muzzle: 0.48, ear: [0.07, 0.04], earKind: 'point', horn: 'sickle', horns: 2, leg: 'hoof', legFrac: 0.64, tail: 'thin', tailLen: 0.18, pose: 'leap', mark: 'belly', tone: '#d8b276', accent: '#5c4020', markColour: '#f8f0dd' },
  impala: { len: 0.5, spine: 0.3, depth: 0.15, neck: 0.14, pitch: 0.36, head: 0.105, muzzle: 0.45, ear: [0.075, 0.045], earKind: 'point', horn: 'sickle', horns: 2, leg: 'hoof', legFrac: 0.6, tail: 'thin', tailLen: 0.18, pose: 'stand', mark: 'belly', tone: '#c99a5c', accent: '#5c4020', markColour: '#f6ecd8' },
  wildebeest: { len: 0.64, spine: 0.32, depth: 0.21, neck: 0.2, pitch: 0.24, head: 0.14, muzzle: 0.5, ear: [0.06, 0.05], earKind: 'point', horn: 'horn', horns: 2, leg: 'hoof', legFrac: 0.58, tail: 'brush', tailLen: 0.34, mane: true, beard: true, arch: -0.05, build: 1.1, pose: 'walk', mark: 'none', tone: '#6b6154', accent: '#2f2a22', markColour: '#a89a84' },
  buffalo: { len: 0.7, spine: 0.29, depth: 0.24, neck: 0.14, pitch: 0.42, head: 0.15, muzzle: 0.4, ear: [0.06, 0.05], earKind: 'point', horn: 'horn', horns: 2, leg: 'hoof', legFrac: 0.5, tail: 'brush', tailLen: 0.3, build: 1.2, arch: -0.03, pose: 'stand', mark: 'none', tone: '#4b4038', accent: '#221c18', markColour: '#8a7a6a' },
  bison: { len: 0.72, spine: 0.30, depth: 0.26, neck: 0.14, pitch: 0.5, head: 0.16, muzzle: 0.35, ear: [0.05, 0.045], earKind: 'point', horn: 'ossicone', horns: 2, leg: 'stumpy', legFrac: 0.4, tail: 'brush', tailLen: 0.24, mane: true, beard: true, build: 1.35, arch: -0.09, pose: 'stand', mark: 'none', tone: '#6d4f34', accent: '#2e2015', markColour: '#b39a76' },
  cow: { len: 0.68, spine: 0.34, depth: 0.24, neck: 0.14, pitch: 0.45, head: 0.145, muzzle: 0.45, ear: [0.07, 0.05], earKind: 'floppy', horn: 'ossicone', horns: 2, leg: 'hoof', legFrac: 0.52, tail: 'brush', tailLen: 0.4, build: 1.15, pose: 'graze', mark: 'patch', tone: '#f2ece0', accent: '#33302c', markColour: '#33302c' },
  bull: { len: 0.7, spine: 0.36, depth: 0.25, neck: 0.15, pitch: 0.42, head: 0.155, muzzle: 0.4, ear: [0.06, 0.05], earKind: 'point', horn: 'ossicone', horns: 2, leg: 'hoof', legFrac: 0.54, tail: 'brush', tailLen: 0.36, build: 1.3, arch: -0.04, pose: 'stand', mark: 'patch', tone: '#5a4132', accent: '#241a13', markColour: '#f0e8d8' },
  calf: { len: 0.5, spine: 0.27, depth: 0.18, neck: 0.11, pitch: 0.45, head: 0.12, muzzle: 0.4, ear: [0.06, 0.045], earKind: 'floppy', horn: 'bump', leg: 'hoof', legFrac: 0.44, tail: 'brush', tailLen: 0.26, pose: 'walk', mark: 'none', tone: '#d8a86e', accent: '#6a4520', markColour: '#f7ecd8' },
  goat: { len: 0.5, spine: 0.3, depth: 0.18, neck: 0.12, pitch: 0.4, head: 0.115, muzzle: 0.45, ear: [0.06, 0.04], earKind: 'floppy', horn: 'sickle', horns: 2, leg: 'hoof', legFrac: 0.52, tail: 'puff', tailLen: 0.1, beard: true, pose: 'climb', mark: 'none', tone: '#d7cbb4', accent: '#4a4034', markColour: '#6a5c48' },
  sheep: { len: 0.56, spine: 0.28, depth: 0.24, neck: 0.1, pitch: 0.5, head: 0.12, muzzle: 0.35, ear: [0.05, 0.04], earKind: 'floppy', horn: 'spiral', horns: 2, leg: 'hoof', legFrac: 0.4, tail: 'puff', tailLen: 0.12, build: 1.1, pose: 'graze', mark: 'none', tone: '#f3efe6', accent: '#4a4640', markColour: '#d9d2c4' },
  ram: { len: 0.58, spine: 0.31, depth: 0.24, neck: 0.12, pitch: 0.45, head: 0.13, muzzle: 0.35, ear: [0.05, 0.04], earKind: 'floppy', horn: 'spiral', horns: 2, leg: 'hoof', legFrac: 0.46, tail: 'puff', tailLen: 0.12, build: 1.15, pose: 'stand', mark: 'none', tone: '#eae2d2', accent: '#4a463a', markColour: '#8a7c62' },
  lamb: { len: 0.4, spine: 0.2, depth: 0.17, neck: 0.08, pitch: 0.5, head: 0.11, muzzle: 0.3, ear: [0.05, 0.04], earKind: 'floppy', horn: 'none', leg: 'hoof', legFrac: 0.34, tail: 'puff', tailLen: 0.1, pose: 'stand', mark: 'none', tone: '#f7f3ea', accent: '#5b5548', markColour: '#ded7c6' },
  alpaca: { len: 0.5, spine: 0.4, depth: 0.18, neck: 0.34, pitch: 0.1, head: 0.1, muzzle: 0.45, ear: [0.07, 0.04], earKind: 'point', horn: 'none', leg: 'hoof', legFrac: 0.6, tail: 'puff', tailLen: 0.12, mane: true, pose: 'stand', mark: 'none', tone: '#e6d8c4', accent: '#6a5a44', markColour: '#c4b197' },
  camel: { len: 0.66, spine: 0.40, depth: 0.2, neck: 0.3, pitch: 0.35, head: 0.12, muzzle: 0.5, ear: [0.04, 0.035], earKind: 'tiny', horn: 'none', leg: 'hoof', legFrac: 0.68, tail: 'thin', tailLen: 0.2, pose: 'walk', mark: 'none', tone: '#cfa66b', accent: '#6a4a22', markColour: '#8a6428' },
  elephant: { len: 0.78, spine: 0.33, depth: 0.3, neck: 0.14, pitch: 0.5, head: 0.2, muzzle: 0.3, ear: [0.26, 0.24], earKind: 'flap', horn: 'trunk', leg: 'stumpy', legFrac: 0.5, tail: 'thin', tailLen: 0.24, build: 1.3, pose: 'walk', mark: 'none', tone: '#9aa0a6', accent: '#4a5058', markColour: '#c8ccd0' },
  mammoth: { len: 0.78, spine: 0.33, depth: 0.3, neck: 0.14, pitch: 0.5, head: 0.2, muzzle: 0.3, ear: [0.2, 0.18], earKind: 'flap', horn: 'trunk', leg: 'stumpy', legFrac: 0.48, tail: 'thin', tailLen: 0.24, mane: true, build: 1.35, pose: 'walk', mark: 'none', tone: '#7a4f31', accent: '#3a2413', markColour: '#c8a878' },
  rhino: { len: 0.74, spine: 0.30, depth: 0.27, neck: 0.12, pitch: 0.55, head: 0.18, muzzle: 0.42, ear: [0.06, 0.05], earKind: 'point', horn: 'bump', leg: 'stumpy', legFrac: 0.44, tail: 'brush', tailLen: 0.2, build: 1.3, pose: 'walk', mark: 'none', tone: '#8f8a82', accent: '#494540', markColour: '#bcb6ac' },
  hippo: { len: 0.72, spine: 0.24, depth: 0.3, neck: 0.08, pitch: 0.62, head: 0.19, muzzle: 0.4, ear: [0.045, 0.04], earKind: 'round', horn: 'none', leg: 'stumpy', legFrac: 0.3, tail: 'thin', tailLen: 0.14, build: 1.35, pose: 'stand', mark: 'none', tone: '#8a7f86', accent: '#453d43', markColour: '#c0b6bc' },
  pig: { len: 0.56, spine: 0.21, depth: 0.22, neck: 0.08, pitch: 0.6, head: 0.14, muzzle: 0.3, ear: [0.07, 0.055], earKind: 'point', horn: 'none', leg: 'hoof', legFrac: 0.3, tail: 'rattler', tailLen: 0.14, build: 1.15, pose: 'sniff', mark: 'none', tone: '#e8a9a0', accent: '#8a4f47', markColour: '#c97f76' },
  hog: { len: 0.58, spine: 0.22, depth: 0.22, neck: 0.09, pitch: 0.58, head: 0.14, muzzle: 0.35, ear: [0.07, 0.055], earKind: 'point', horn: 'none', leg: 'hoof', legFrac: 0.32, tail: 'thin', tailLen: 0.16, build: 1.15, pose: 'sniff', mark: 'stripe', tone: '#7d6a5c', accent: '#33291f', markColour: '#33291f' },
  'wild boar': { len: 0.6, spine: 0.22, depth: 0.21, neck: 0.1, pitch: 0.55, head: 0.15, muzzle: 0.5, ear: [0.06, 0.05], earKind: 'point', horn: 'tusk', leg: 'hoof', legFrac: 0.34, tail: 'thin', tailLen: 0.16, mane: true, build: 1.15, pose: 'run', mark: 'none', tone: '#6b564a', accent: '#2e241c', markColour: '#a89484' },
  monkey: { len: 0.4, spine: 0.26, depth: 0.15, neck: 0.08, pitch: 0.45, head: 0.125, muzzle: 0.4, ear: [0.05, 0.05], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.42, tail: 'long', tailLen: 0.5, pose: 'sit', mark: 'none', tone: '#b0855a', accent: '#4a3018', markColour: '#f0dcbc' },
  ape: { len: 0.48, spine: 0.3, depth: 0.2, neck: 0.06, pitch: 0.55, head: 0.14, muzzle: 0.35, ear: [0.05, 0.05], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.4, tail: 'none', tailLen: 0, build: 1.2, pose: 'stand', mark: 'none', tone: '#5c5048', accent: '#2a231f', markColour: '#c8b8a8' },
  gorilla: { len: 0.52, spine: 0.32, depth: 0.22, neck: 0.06, pitch: 0.58, head: 0.15, muzzle: 0.35, ear: [0.05, 0.05], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.42, tail: 'none', tailLen: 0, build: 1.3, pose: 'stand', mark: 'none', tone: '#3b3a3c', accent: '#1c1c1f', markColour: '#8f8d90' },
  chimpanzee: { len: 0.46, spine: 0.28, depth: 0.18, neck: 0.07, pitch: 0.55, head: 0.135, muzzle: 0.4, ear: [0.055, 0.055], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.4, tail: 'none', tailLen: 0, build: 1.1, pose: 'walk', mark: 'none', tone: '#6a5a4c', accent: '#2f261d', markColour: '#d8c6b0' },
  orangutan: { len: 0.48, spine: 0.3, depth: 0.2, neck: 0.07, pitch: 0.52, head: 0.14, muzzle: 0.35, ear: [0.06, 0.06], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.44, tail: 'none', tailLen: 0, mane: true, build: 1.15, pose: 'climb', mark: 'none', tone: '#c96f2e', accent: '#6a3411', markColour: '#e8a86a' },
  lemur: { len: 0.4, spine: 0.26, depth: 0.14, neck: 0.08, pitch: 0.45, head: 0.115, muzzle: 0.45, ear: [0.06, 0.05], earKind: 'point', horn: 'none', leg: 'hand', legFrac: 0.4, tail: 'ring', tailLen: 0.5, pose: 'sit', mark: 'mask', tone: '#a9a2a2', accent: '#2f2c30', markColour: '#f3f0ea' },
  baboon: { len: 0.5, spine: 0.3, depth: 0.18, neck: 0.1, pitch: 0.42, head: 0.135, muzzle: 0.62, ear: [0.05, 0.045], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.4, tail: 'thin', tailLen: 0.28, mane: true, pose: 'walk', mark: 'none', tone: '#9a8266', accent: '#4a3a26', markColour: '#d8c09a' },
  armadillo: { len: 0.44, spine: 0.16, depth: 0.16, neck: 0.06, pitch: 0.6, head: 0.1, muzzle: 0.5, ear: [0.03, 0.03], earKind: 'tiny', horn: 'none', leg: 'stumpy', legFrac: 0.2, tail: 'long', tailLen: 0.3, pose: 'sniff', mark: 'ring', tone: '#9c8468', accent: '#4a3a28', markColour: '#c8b498' },
  porcupine: { len: 0.44, spine: 0.2, depth: 0.17, neck: 0.06, pitch: 0.58, head: 0.11, muzzle: 0.42, ear: [0.035, 0.03], earKind: 'tiny', horn: 'none', leg: 'stumpy', legFrac: 0.24, tail: 'puff', tailLen: 0.12, pose: 'walk', mark: 'ring', tone: '#6f5f4c', accent: '#26201a', markColour: '#e8e0cc' },
  opossum: { len: 0.42, spine: 0.18, depth: 0.15, neck: 0.06, pitch: 0.55, head: 0.11, muzzle: 0.55, ear: [0.06, 0.055], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.28, tail: 'long', tailLen: 0.4, pose: 'climb', mark: 'none', tone: '#9a9188', accent: '#3f3a34', markColour: '#efe8dc' },
  marmot: { len: 0.4, spine: 0.2, depth: 0.17, neck: 0.06, pitch: 0.5, head: 0.115, muzzle: 0.35, ear: [0.04, 0.04], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.28, tail: 'puff', tailLen: 0.16, pose: 'sit', mark: 'none', tone: '#a8845a', accent: '#4a3418', markColour: '#e8d4b0' },
  'prairie dog': { len: 0.36, spine: 0.18, depth: 0.16, neck: 0.06, pitch: 0.5, head: 0.11, muzzle: 0.32, ear: [0.035, 0.035], earKind: 'round', horn: 'none', leg: 'hand', legFrac: 0.24, tail: 'puff', tailLen: 0.1, pose: 'sit', mark: 'none', tone: '#bfa06a', accent: '#5a4418', markColour: '#efe0c0' },
  vole: { len: 0.28, spine: 0.12, depth: 0.12, neck: 0.04, pitch: 0.6, head: 0.09, muzzle: 0.3, ear: [0.03, 0.03], earKind: 'round', horn: 'none', leg: 'stumpy', legFrac: 0.16, tail: 'none', tailLen: 0, pose: 'sniff', mark: 'none', tone: '#8b6f4b', accent: '#3c2c18', markColour: '#d8c6a8' },
  mole: { len: 0.3, spine: 0.12, depth: 0.13, neck: 0.04, pitch: 0.62, head: 0.1, muzzle: 0.55, ear: [0.03, 0.03], earKind: 'tiny', horn: 'none', leg: 'web', legFrac: 0.16, tail: 'none', tailLen: 0, pose: 'sniff', mark: 'none', tone: '#5d5a55', accent: '#2b2a28', markColour: '#a8a49c' },
  shrew: { len: 0.3, spine: 0.12, depth: 0.11, neck: 0.05, pitch: 0.58, head: 0.09, muzzle: 0.7, ear: [0.03, 0.03], earKind: 'tiny', horn: 'none', leg: 'stumpy', legFrac: 0.18, tail: 'thin', tailLen: 0.22, pose: 'sniff', mark: 'none', tone: '#7a6f5e', accent: '#332e26', markColour: '#c8bca8' },
  bat: { len: 0.3, spine: 0.24, depth: 0.14, neck: 0.05, pitch: 0.5, head: 0.11, muzzle: 0.3, ear: [0.09, 0.06], earKind: 'point', horn: 'none', leg: 'hand', legFrac: 0.2, tail: 'none', tailLen: 0, pose: 'leap', mark: 'none', tone: '#4a4048', accent: '#211d22', markColour: '#8a7f88' },
};

type BeakKind = 'cone' | 'flat' | 'hook' | 'needle' | 'spear' | 'filter' | 'short' | 'heavy';
type BirdTail = 'point' | 'fan' | 'long' | 'spike' | 'none' | 'racket' | 'stiff';
type Crest = 'none' | 'comb' | 'plume' | 'tuft' | 'crown' | 'wattle' | 'snood';
type BirdPose = 'stand' | 'wade' | 'swim' | 'fly' | 'perch' | 'display' | 'peck' | 'stretch';

interface BirdPlan {
  /** Resolved table key. */
  key?: string;
  body: number;
  depth: number;
  tilt: number;
  neck: number;
  neckCurve: number;
  head: number;
  beak: [number, number];
  beakKind: BeakKind;
  leg: number;
  legKind: 'wade' | 'perch' | 'walk' | 'hop' | 'swim';
  tail: BirdTail;
  tailLen: number;
  crest: Crest;
  spread: boolean;
  pattern: 'none' | 'mask' | 'tux' | 'spot' | 'bar' | 'face' | 'belly';
  tone: string;
  accent: string;
  wing: string;
  belly: string;
  pose: BirdPose;
}

const BIRDS: Record<string, BirdPlan> = {
  bird: { body: 0.16, depth: 0.12, tilt: -0.35, neck: 0.05, neckCurve: 0.2, head: 0.075, beak: [0.07, 0.03], beakKind: 'cone', leg: 0.1, legKind: 'perch', tail: 'point', tailLen: 0.14, crest: 'none', spread: false, pattern: 'none', tone: '#d9a05a', accent: '#4a3a24', wing: '#b07c42', belly: '#f6e7c8', pose: 'perch' },
  robin: { body: 0.15, depth: 0.12, tilt: -0.3, neck: 0.05, neckCurve: 0.2, head: 0.072, beak: [0.06, 0.026], beakKind: 'cone', leg: 0.09, legKind: 'perch', tail: 'point', tailLen: 0.13, crest: 'none', spread: false, pattern: 'belly', tone: '#7d6a52', accent: '#3a2f22', wing: '#6b5a44', belly: '#d2603a', pose: 'perch' },
  sparrow: { body: 0.14, depth: 0.11, tilt: -0.28, neck: 0.045, neckCurve: 0.2, head: 0.068, beak: [0.05, 0.028], beakKind: 'cone', leg: 0.08, legKind: 'hop', tail: 'point', tailLen: 0.12, crest: 'none', spread: false, pattern: 'bar', tone: '#a8845a', accent: '#463322', wing: '#8a6a44', belly: '#efe0c4', pose: 'stand' },
  finch: { body: 0.135, depth: 0.105, tilt: -0.3, neck: 0.045, neckCurve: 0.2, head: 0.065, beak: [0.048, 0.03], beakKind: 'cone', leg: 0.075, legKind: 'hop', tail: 'point', tailLen: 0.11, crest: 'none', spread: false, pattern: 'none', tone: '#c8863c', accent: '#4a3520', wing: '#8a5a2a', belly: '#f4dcae', pose: 'perch' },
  canary: { body: 0.13, depth: 0.1, tilt: -0.32, neck: 0.045, neckCurve: 0.2, head: 0.064, beak: [0.045, 0.026], beakKind: 'cone', leg: 0.075, legKind: 'perch', tail: 'point', tailLen: 0.11, crest: 'none', spread: false, pattern: 'none', tone: '#e8d24a', accent: '#7a6414', wing: '#d4bc38', belly: '#f8eeb0', pose: 'perch' },
  wren: { body: 0.125, depth: 0.1, tilt: -0.42, neck: 0.04, neckCurve: 0.2, head: 0.06, beak: [0.055, 0.022], beakKind: 'spear', leg: 0.07, legKind: 'hop', tail: 'spike', tailLen: 0.12, crest: 'none', spread: false, pattern: 'bar', tone: '#9c7a4e', accent: '#3f2f1e', wing: '#7d5f3c', belly: '#e8d8bc', pose: 'stand' },
  starling: { body: 0.14, depth: 0.105, tilt: -0.3, neck: 0.045, neckCurve: 0.2, head: 0.065, beak: [0.07, 0.024], beakKind: 'spear', leg: 0.08, legKind: 'walk', tail: 'point', tailLen: 0.11, crest: 'none', spread: false, pattern: 'spot', tone: '#3b3f4a', accent: '#1d2028', wing: '#2f333d', belly: '#6c7280', pose: 'stand' },
  swallow: { body: 0.13, depth: 0.08, tilt: -0.5, neck: 0.04, neckCurve: 0.2, head: 0.06, beak: [0.04, 0.03], beakKind: 'short', leg: 0.05, legKind: 'perch', tail: 'racket', tailLen: 0.16, crest: 'none', spread: true, pattern: 'belly', tone: '#2f3a4c', accent: '#181e28', wing: '#3d4a5e', belly: '#f0e6d6', pose: 'fly' },
  pigeon: { body: 0.155, depth: 0.115, tilt: -0.28, neck: 0.06, neckCurve: 0.25, head: 0.07, beak: [0.06, 0.026], beakKind: 'short', leg: 0.08, legKind: 'walk', tail: 'spike', tailLen: 0.13, crest: 'none', spread: false, pattern: 'none', tone: '#8f9aa6', accent: '#4a525c', wing: '#6f7b88', belly: '#c8d0d8', pose: 'stand' },
  dove: { body: 0.15, depth: 0.11, tilt: -0.28, neck: 0.06, neckCurve: 0.25, head: 0.068, beak: [0.055, 0.024], beakKind: 'short', leg: 0.075, legKind: 'walk', tail: 'point', tailLen: 0.14, crest: 'none', spread: false, pattern: 'none', tone: '#dfe4ea', accent: '#7a828c', wing: '#c4ccd4', belly: '#f6f8fa', pose: 'fly' },
  crow: { body: 0.17, depth: 0.115, tilt: -0.26, neck: 0.055, neckCurve: 0.2, head: 0.078, beak: [0.09, 0.032], beakKind: 'heavy', leg: 0.09, legKind: 'walk', tail: 'spike', tailLen: 0.15, crest: 'none', spread: false, pattern: 'none', tone: '#26282e', accent: '#121317', wing: '#33363d', belly: '#3a3d45', pose: 'stand' },
  raven: { body: 0.19, depth: 0.125, tilt: -0.24, neck: 0.06, neckCurve: 0.2, head: 0.082, beak: [0.105, 0.038], beakKind: 'heavy', leg: 0.095, legKind: 'walk', tail: 'racket', tailLen: 0.17, crest: 'none', spread: false, pattern: 'none', tone: '#1e2026', accent: '#0d0e11', wing: '#2b2e35', belly: '#2f3238', pose: 'stand' },
  magpie: { body: 0.17, depth: 0.11, tilt: -0.24, neck: 0.055, neckCurve: 0.2, head: 0.072, beak: [0.075, 0.028], beakKind: 'heavy', leg: 0.085, legKind: 'walk', tail: 'long', tailLen: 0.26, crest: 'none', spread: false, pattern: 'tux', tone: '#22252b', accent: '#101215', wing: '#3f5f7a', belly: '#f4f6f8', pose: 'stand' },
  jay: { body: 0.155, depth: 0.11, tilt: -0.3, neck: 0.05, neckCurve: 0.2, head: 0.072, beak: [0.07, 0.028], beakKind: 'heavy', leg: 0.08, legKind: 'perch', tail: 'long', tailLen: 0.2, crest: 'plume', spread: false, pattern: 'bar', tone: '#4a7fa8', accent: '#1f3d52', wing: '#7fa8c4', belly: '#e8dfd0', pose: 'perch' },
  woodpecker: { body: 0.15, depth: 0.1, tilt: -1.35, neck: 0.05, neckCurve: 0.15, head: 0.07, beak: [0.1, 0.028], beakKind: 'spear', leg: 0.06, legKind: 'perch', tail: 'stiff', tailLen: 0.14, crest: 'none', spread: false, pattern: 'mask', tone: '#2b2b2e', accent: '#151517', wing: '#4a4a4e', belly: '#efe9dd', pose: 'perch' },
  hummingbird: { body: 0.09, depth: 0.06, tilt: -0.5, neck: 0.05, neckCurve: 0.3, head: 0.045, beak: [0.13, 0.014], beakKind: 'needle', leg: 0.04, legKind: 'perch', tail: 'point', tailLen: 0.1, crest: 'none', spread: true, pattern: 'none', tone: '#2f9c7a', accent: '#16523e', wing: '#7fd8bd', belly: '#e8f6ef', pose: 'fly' },
  toucan: { body: 0.17, depth: 0.12, tilt: -0.28, neck: 0.05, neckCurve: 0.2, head: 0.085, beak: [0.2, 0.07], beakKind: 'heavy', leg: 0.075, legKind: 'perch', tail: 'spike', tailLen: 0.16, crest: 'none', spread: false, pattern: 'mask', tone: '#25262b', accent: '#121317', wing: '#3a3f4a', belly: '#f2d24a', pose: 'perch' },
  owl: { body: 0.18, depth: 0.2, tilt: 0.02, neck: 0.03, neckCurve: 0.1, head: 0.125, beak: [0.04, 0.03], beakKind: 'hook', leg: 0.07, legKind: 'perch', tail: 'spike', tailLen: 0.12, crest: 'tuft', spread: false, pattern: 'face', tone: '#a8895e', accent: '#4d3a22', wing: '#8a6d46', belly: '#efe2c8', pose: 'stand' },
  eagle: { body: 0.2, depth: 0.14, tilt: -0.2, neck: 0.07, neckCurve: 0.15, head: 0.09, beak: [0.08, 0.045], beakKind: 'hook', leg: 0.1, legKind: 'perch', tail: 'fan', tailLen: 0.16, crest: 'none', spread: true, pattern: 'mask', tone: '#5d4a34', accent: '#2c2116', wing: '#463626', belly: '#f4efe4', pose: 'fly' },
  hawk: { body: 0.175, depth: 0.12, tilt: -0.24, neck: 0.06, neckCurve: 0.15, head: 0.078, beak: [0.065, 0.036], beakKind: 'hook', leg: 0.09, legKind: 'perch', tail: 'fan', tailLen: 0.15, crest: 'none', spread: true, pattern: 'bar', tone: '#7a5b3a', accent: '#3a2a18', wing: '#5d4429', belly: '#efe4d0', pose: 'fly' },
  falcon: { body: 0.165, depth: 0.105, tilt: -0.34, neck: 0.055, neckCurve: 0.15, head: 0.072, beak: [0.06, 0.034], beakKind: 'hook', leg: 0.08, legKind: 'perch', tail: 'spike', tailLen: 0.15, crest: 'none', spread: true, pattern: 'mask', tone: '#67707c', accent: '#2b3038', wing: '#4c545e', belly: '#e8e4da', pose: 'fly' },
  parrot: { body: 0.17, depth: 0.13, tilt: -0.12, neck: 0.05, neckCurve: 0.15, head: 0.085, beak: [0.07, 0.055], beakKind: 'hook', leg: 0.07, legKind: 'perch', tail: 'long', tailLen: 0.28, crest: 'none', spread: false, pattern: 'none', tone: '#2fa85c', accent: '#14562f', wing: '#e0b23a', belly: '#54c47a', pose: 'perch' },
  macaw: { body: 0.19, depth: 0.13, tilt: -0.14, neck: 0.055, neckCurve: 0.15, head: 0.088, beak: [0.085, 0.06], beakKind: 'hook', leg: 0.075, legKind: 'perch', tail: 'long', tailLen: 0.36, crest: 'none', spread: false, pattern: 'mask', tone: '#d64545', accent: '#6d1c1c', wing: '#2f6bb0', belly: '#e8b23a', pose: 'perch' },
  cockatoo: { body: 0.175, depth: 0.125, tilt: -0.12, neck: 0.05, neckCurve: 0.15, head: 0.082, beak: [0.065, 0.045], beakKind: 'hook', leg: 0.07, legKind: 'perch', tail: 'spike', tailLen: 0.16, crest: 'plume', spread: false, pattern: 'none', tone: '#f4f1ea', accent: '#8a8478', wing: '#dfd9cd', belly: '#faf8f2', pose: 'perch' },
  flamingo: { body: 0.18, depth: 0.12, tilt: -0.15, neck: 0.34, neckCurve: 0.95, head: 0.062, beak: [0.075, 0.035], beakKind: 'filter', leg: 0.42, legKind: 'wade', tail: 'spike', tailLen: 0.1, crest: 'none', spread: false, pattern: 'none', tone: '#ef8fae', accent: '#a3455f', wing: '#e5688f', belly: '#fbd0dd', pose: 'wade' },
  penguin: { body: 0.19, depth: 0.24, tilt: 0.12, neck: 0.03, neckCurve: 0.1, head: 0.095, beak: [0.06, 0.035], beakKind: 'cone', leg: 0.06, legKind: 'walk', tail: 'none', tailLen: 0.04, crest: 'none', spread: false, pattern: 'tux', tone: '#26313c', accent: '#141b22', wing: '#2f3b47', belly: '#f7f9fb', pose: 'stand' },
  duck: { body: 0.175, depth: 0.12, tilt: -0.1, neck: 0.11, neckCurve: 0.35, head: 0.078, beak: [0.085, 0.045], beakKind: 'flat', leg: 0.07, legKind: 'swim', tail: 'spike', tailLen: 0.08, crest: 'none', spread: false, pattern: 'mask', tone: '#3f7a5e', accent: '#1d3f30', wing: '#8a8f7a', belly: '#efe8d6', pose: 'swim' },
  goose: { body: 0.2, depth: 0.13, tilt: -0.08, neck: 0.26, neckCurve: 0.5, head: 0.072, beak: [0.07, 0.04], beakKind: 'flat', leg: 0.1, legKind: 'walk', tail: 'spike', tailLen: 0.09, crest: 'none', spread: false, pattern: 'none', tone: '#6f7d6a', accent: '#2f3a2c', wing: '#556052', belly: '#e6e6da', pose: 'stand' },
  swan: { body: 0.22, depth: 0.13, tilt: -0.05, neck: 0.34, neckCurve: 0.95, head: 0.065, beak: [0.075, 0.038], beakKind: 'flat', leg: 0.11, legKind: 'wade', tail: 'spike', tailLen: 0.1, crest: 'none', spread: false, pattern: 'none', tone: '#f7f7f4', accent: '#8f8f88', wing: '#e4e4dd', belly: '#fdfdfa', pose: 'wade' },
  hen: { body: 0.17, depth: 0.15, tilt: -0.18, neck: 0.06, neckCurve: 0.2, head: 0.078, beak: [0.05, 0.03], beakKind: 'cone', leg: 0.09, legKind: 'walk', tail: 'spike', tailLen: 0.13, crest: 'comb', spread: false, pattern: 'none', tone: '#c98f4e', accent: '#5d3c18', wing: '#a06c34', belly: '#f0dcb8', pose: 'peck' },
  chicken: { body: 0.17, depth: 0.15, tilt: -0.18, neck: 0.06, neckCurve: 0.2, head: 0.078, beak: [0.05, 0.03], beakKind: 'cone', leg: 0.09, legKind: 'walk', tail: 'spike', tailLen: 0.13, crest: 'comb', spread: false, pattern: 'none', tone: '#d8a45c', accent: '#5d3c18', wing: '#ab7738', belly: '#f4e3c4', pose: 'peck' },
  rooster: { body: 0.18, depth: 0.15, tilt: -0.22, neck: 0.09, neckCurve: 0.3, head: 0.08, beak: [0.055, 0.032], beakKind: 'cone', leg: 0.11, legKind: 'walk', tail: 'long', tailLen: 0.28, crest: 'wattle', spread: false, pattern: 'none', tone: '#b8452f', accent: '#4d1a11', wing: '#d8912f', belly: '#2f2a26', pose: 'stand' },
  chick: { body: 0.12, depth: 0.11, tilt: -0.25, neck: 0.04, neckCurve: 0.2, head: 0.075, beak: [0.04, 0.024], beakKind: 'cone', leg: 0.06, legKind: 'hop', tail: 'none', tailLen: 0.03, crest: 'none', spread: false, pattern: 'none', tone: '#f4d95c', accent: '#8a6a14', wing: '#e8c744', belly: '#fbecac', pose: 'stand' },
  turkey: { body: 0.21, depth: 0.16, tilt: -0.1, neck: 0.14, neckCurve: 0.45, head: 0.062, beak: [0.05, 0.03], beakKind: 'cone', leg: 0.13, legKind: 'walk', tail: 'fan', tailLen: 0.24, crest: 'snood', spread: false, pattern: 'none', tone: '#6b4a38', accent: '#33231a', wing: '#8a6a4a', belly: '#d8c6a8', pose: 'display' },
  peacock: { body: 0.19, depth: 0.15, tilt: -0.1, neck: 0.16, neckCurve: 0.35, head: 0.062, beak: [0.05, 0.028], beakKind: 'cone', leg: 0.13, legKind: 'walk', tail: 'fan', tailLen: 0.4, crest: 'plume', spread: false, pattern: 'none', tone: '#1f6f8a', accent: '#0e3a4a', wing: '#3f92a8', belly: '#2f8296', pose: 'display' },
  heron: { body: 0.19, depth: 0.11, tilt: -0.12, neck: 0.3, neckCurve: 0.85, head: 0.062, beak: [0.14, 0.028], beakKind: 'spear', leg: 0.36, legKind: 'wade', tail: 'spike', tailLen: 0.11, crest: 'tuft', spread: false, pattern: 'mask', tone: '#9aa6ae', accent: '#3c464e', wing: '#7d8a93', belly: '#e8eef0', pose: 'wade' },
  crane: { body: 0.2, depth: 0.115, tilt: -0.08, neck: 0.32, neckCurve: 0.45, head: 0.06, beak: [0.12, 0.03], beakKind: 'spear', leg: 0.4, legKind: 'wade', tail: 'long', tailLen: 0.16, crest: 'none', spread: false, pattern: 'mask', tone: '#b6bcc0', accent: '#2f3438', wing: '#8f979c', belly: '#eef1f2', pose: 'wade' },
  stork: { body: 0.21, depth: 0.13, tilt: -0.06, neck: 0.3, neckCurve: 0.35, head: 0.065, beak: [0.15, 0.035], beakKind: 'spear', leg: 0.42, legKind: 'wade', tail: 'spike', tailLen: 0.12, crest: 'none', spread: true, pattern: 'tux', tone: '#f6f7f8', accent: '#22262b', wing: '#2b2f35', belly: '#fdfdfe', pose: 'wade' },
  ibis: { body: 0.175, depth: 0.11, tilt: -0.12, neck: 0.24, neckCurve: 0.6, head: 0.055, beak: [0.13, 0.024], beakKind: 'filter', leg: 0.32, legKind: 'wade', tail: 'spike', tailLen: 0.1, crest: 'none', spread: false, pattern: 'none', tone: '#e07a4a', accent: '#7a3418', wing: '#c85f34', belly: '#f4c9a8', pose: 'wade' },
  pelican: { body: 0.24, depth: 0.14, tilt: -0.06, neck: 0.2, neckCurve: 0.3, head: 0.08, beak: [0.2, 0.075], beakKind: 'filter', leg: 0.12, legKind: 'swim', tail: 'spike', tailLen: 0.1, crest: 'none', spread: false, pattern: 'none', tone: '#e9e2d2', accent: '#6a6048', wing: '#c8bda4', belly: '#f8f4ea', pose: 'swim' },
  seagull: { body: 0.19, depth: 0.11, tilt: -0.16, neck: 0.07, neckCurve: 0.2, head: 0.072, beak: [0.085, 0.03], beakKind: 'hook', leg: 0.09, legKind: 'walk', tail: 'spike', tailLen: 0.12, crest: 'none', spread: true, pattern: 'mask', tone: '#f4f6f8', accent: '#5d6a75', wing: '#b9c4cc', belly: '#ffffff', pose: 'fly' },
  gull: { body: 0.19, depth: 0.11, tilt: -0.16, neck: 0.07, neckCurve: 0.2, head: 0.072, beak: [0.085, 0.03], beakKind: 'hook', leg: 0.09, legKind: 'walk', tail: 'spike', tailLen: 0.12, crest: 'none', spread: true, pattern: 'mask', tone: '#f4f6f8', accent: '#5d6a75', wing: '#b9c4cc', belly: '#f8fbfd', pose: 'fly' },
  tern: { body: 0.155, depth: 0.085, tilt: -0.3, neck: 0.055, neckCurve: 0.2, head: 0.062, beak: [0.07, 0.022], beakKind: 'spear', leg: 0.06, legKind: 'perch', tail: 'racket', tailLen: 0.16, crest: 'none', spread: true, pattern: 'mask', tone: '#eef2f5', accent: '#2b3138', wing: '#c8d2d9', belly: '#ffffff', pose: 'fly' },
  ostrich: { body: 0.26, depth: 0.18, tilt: -0.05, neck: 0.4, neckCurve: 0.25, head: 0.07, beak: [0.08, 0.04], beakKind: 'flat', leg: 0.5, legKind: 'wade', tail: 'fan', tailLen: 0.18, crest: 'none', spread: false, pattern: 'none', tone: '#6e5a4a', accent: '#2f261e', wing: '#e6e0d2', belly: '#d8ccbb', pose: 'stand' },
  emu: { body: 0.24, depth: 0.17, tilt: -0.08, neck: 0.34, neckCurve: 0.25, head: 0.062, beak: [0.07, 0.035], beakKind: 'flat', leg: 0.42, legKind: 'walk', tail: 'none', tailLen: 0.06, crest: 'none', spread: false, pattern: 'none', tone: '#4e463c', accent: '#221e18', wing: '#635a4e', belly: '#8a7f6e', pose: 'stand' },
  kiwi: { body: 0.16, depth: 0.14, tilt: 0.1, neck: 0.06, neckCurve: 0.2, head: 0.08, beak: [0.16, 0.022], beakKind: 'needle', leg: 0.12, legKind: 'walk', tail: 'none', tailLen: 0.03, crest: 'none', spread: false, pattern: 'none', tone: '#8a6b4a', accent: '#3d2c1a', wing: '#6f5539', belly: '#a8875f', pose: 'stand' },
  greylag: { body: 0.2, depth: 0.125, tilt: -0.06, neck: 0.28, neckCurve: 0.5, head: 0.07, beak: [0.065, 0.036], beakKind: 'flat', leg: 0.11, legKind: 'walk', tail: 'spike', tailLen: 0.1, crest: 'none', spread: false, pattern: 'none', tone: '#7d8a94', accent: '#333c44', wing: '#5f6c76', belly: '#e9edf0', pose: 'stand' },
};

/** Prompt wording mapped onto a plan. Longer phrases are tried first. */
const ALIAS: Record<string, string> = {
  mountainlion: 'cougar', puma: 'cougar', panther: 'cougar', lynx: 'lynx', bobcat: 'lynx', kitten: 'cat',
  kitty: 'cat', cats: 'cat', feline: 'cat', tomcat: 'cat', puppy: 'puppy', doggy: 'dog', canine: 'dog',
  pup: 'puppy', hound: 'beagle', spaniel: 'retriever', shepherd: 'husky', collie: 'husky',
  labrador: 'retriever', lab: 'retriever', cheetah: 'cheetah', cougar: 'cougar', jaguarundi: 'cougar',
  lioness: 'lion', tigress: 'tiger', leopards: 'leopard', bear: 'bear', grizzlybear: 'grizzly', panda: 'panda',
  redpanda: 'raccoon', kangaroo: 'kangaroo', wallaby: 'wallaby', possum: 'opossum', opossum: 'opossum',
  bunny: 'rabbit', rabbit: 'rabbit', hare: 'hare', rabbits: 'rabbit', mouse: 'mouse', mice: 'mouse',
  rodent: 'mouse', gerbil: 'hamster', pony: 'pony', horses: 'horse', mare: 'horse', foal: 'pony',
  mustang: 'horse', donkey: 'donkey', burro: 'donkey', mule: 'mule', mules: 'mule', zebra: 'zebra',
  zebras: 'zebra', giraffe: 'giraffe', giraffes: 'giraffe', deer: 'deer', doe: 'deer', stag: 'stag',
  elk: 'elk', caribou: 'caribou', moose: 'moose', antelope: 'antelope', gazelle: 'gazelle', impala: 'impala',
  wildebeest: 'wildebeest', cow: 'cow', cattle: 'cow', bull: 'bull', calf: 'calf', bison: 'bison',
  buffalo: 'bison', ox: 'bull', yak: 'bison', goat: 'goat', sheep: 'sheep', ram: 'ram', lamb: 'lamb',
  ewe: 'sheep', alpaca: 'alpaca', llama: 'alpaca', camel: 'camel', dromedary: 'camel', elephant: 'elephant',
  elephants: 'elephant', mammoth: 'mammoth', rhino: 'rhino', rhinoceros: 'rhino', hippo: 'hippo',
  hippopotamus: 'hippo', pig: 'pig', swine: 'pig', hog: 'hog', boar: 'wild boar', wolf: 'wolf', wolves: 'wolf',
  fox: 'fox', foxes: 'fox', dingo: 'dingo', jackal: 'dingo', hyena: 'hyena', raccoon: 'raccoon',
  skunk: 'skunk', badger: 'badger', otter: 'otter', weasel: 'otter', ferret: 'otter', wolverine: 'badger',
  beaver: 'beaver', marmot: 'marmot', groundhog: 'marmot', hamster: 'hamster', guineapig: 'guinea pig',
  hedgehog: 'hedgehog', porcupine: 'porcupine', armadillo: 'armadillo', sloth: 'sloth', koala: 'koala',
  meerkat: 'meerkat', squirrel: 'squirrel', chipmunk: 'chipmunk', rat: 'rat', vole: 'vole', mole: 'mole',
  shrew: 'shrew', bat: 'bat', monkey: 'monkey', ape: 'ape', gorilla: 'gorilla', chimp: 'chimpanzee',
  chimpanzee: 'chimpanzee', orangutan: 'orangutan', lemur: 'lemur', baboon: 'baboon', macaque: 'monkey',
  owl: 'owl', eagle: 'eagle', hawk: 'hawk', falcon: 'falcon', kestrel: 'falcon', peregrine: 'falcon',
  parrot: 'parrot', macaw: 'macaw', cockatoo: 'cockatoo', budgie: 'parrot', flamingo: 'flamingo',
  penguin: 'penguin', penguins: 'penguin', duck: 'duck', ducks: 'duck', mallard: 'duck', goose: 'goose',
  geese: 'goose', swan: 'swan', hen: 'hen', chicken: 'chicken', rooster: 'rooster', cockerel: 'rooster',
  turkey: 'turkey', peacock: 'peacock', peafowl: 'peacock', pigeon: 'pigeon', dove: 'dove', crow: 'crow',
  raven: 'raven', magpie: 'magpie', jay: 'jay', sparrow: 'sparrow', finch: 'finch', canary: 'canary',
  wren: 'wren', robin: 'robin', starling: 'starling', swallow: 'swallow', woodpecker: 'woodpecker',
  hummingbird: 'hummingbird', toucan: 'toucan', heron: 'heron', egret: 'heron', crane: 'crane', stork: 'stork',
  ibis: 'ibis', pelican: 'pelican', seagull: 'seagull', gull: 'gull', tern: 'tern', ostrich: 'ostrich',
  emu: 'emu', kiwi: 'kiwi', chick: 'chick', birds: 'bird', bird: 'bird',
};

/* ------------------------------------------------------------------- poses */

interface PoseShift {
  /** Half-travel of each foot, in local units. */
  swing: number;
  /** Fore-hind phase opposition. */
  spread: number;
  /** Raises the front of the body. */
  tilt: number;
  /** Extra neck pitch; positive drops the muzzle. */
  neck: number;
  /** Lowers the whole body toward the ground. */
  crouch: number;
  /** Bends the spine: negative arches up. */
  arch: number;
}

const POSE: Record<PoseKind, PoseShift> = {
  stand: { swing: 0.015, spread: 0.06, tilt: 0, neck: 0, crouch: 0, arch: 0 },
  walk: { swing: 0.09, spread: 0.3, tilt: 0.006, neck: 0.04, crouch: 0, arch: 0 },
  run: { swing: 0.24, spread: 0.62, tilt: -0.03, neck: -0.08, crouch: -0.02, arch: -0.03 },
  graze: { swing: 0.01, spread: 0.05, tilt: 0.05, neck: 1.15, crouch: 0.01, arch: 0.02 },
  sit: { swing: 0.01, spread: 0.04, tilt: 0.12, neck: -0.12, crouch: 0.02, arch: -0.02 },
  stalk: { swing: 0.05, spread: 0.42, tilt: 0.02, neck: 0.2, crouch: 0.06, arch: 0.03 },
  leap: { swing: 0.2, spread: 0.85, tilt: -0.07, neck: -0.2, crouch: -0.04, arch: -0.05 },
  hop: { swing: 0.14, spread: 0.1, tilt: 0.16, neck: -0.1, crouch: 0.01, arch: -0.04 },
  climb: { swing: 0.03, spread: 0.1, tilt: 0.3, neck: -0.4, crouch: 0.02, arch: -0.06 },
  swim: { swing: 0.06, spread: 0.2, tilt: 0.02, neck: 0.05, crouch: 0.08, arch: 0.01 },
  lie: { swing: 0.01, spread: 0.04, tilt: 0.05, neck: 0.1, crouch: 0.14, arch: 0.02 },
  howl: { swing: 0.01, spread: 0.06, tilt: 0.02, neck: -0.85, crouch: 0, arch: -0.01 },
  sniff: { swing: 0.02, spread: 0.1, tilt: 0.04, neck: 0.62, crouch: 0.02, arch: 0.01 },
  carry: { swing: 0.05, spread: 0.24, tilt: 0.01, neck: -0.3, crouch: 0, arch: 0 },
};

const POSE_WORDS: Array<[RegExp, PoseKind]> = [
  [/gallop|rearing|rears|prancing|prance|jumping|leaping|bound/, 'leap'],
  [/running|sprint|dashing|trotting|racing|dash/, 'run'],
  [/walk|stroll|ambling|trotting/, 'walk'],
  [/graz|eating|feeding|cropping|head down|bent to the grass/, 'graze'],
  [/sniff|foraging|investigat|curious/, 'sniff'],
  [/sitting|seated|sits|resting|loung/, 'sit'],
  [/lying|reclining|rest|relaxed|sleeping|napping|curled/, 'lie'],
  [/howl|baying|howling|looking up|gazing at the moon/, 'howl'],
  [/stalking|creep|prowl|hunting|crouch/, 'stalk'],
  [/climbing|perched on a tree|up a tree|hanging/, 'climb'],
  [/swimming|paddling|floating|in the water/, 'swim'],
  [/hopping|mid.?air|jump/, 'hop'],
  [/carrying|with a|holding/, 'carry'],
];

/* ------------------------------------------------------- torso mathematics */

interface Torso {
  len: number;
  cy: number;
  ry: number;
  tilt: number;
  x0: number;
}

function torsoOf(plan: AnimalPlan, pose: PoseShift): Torso {
  // Spine is the height of the back over the ground; the legs are whatever is
  // left between the belly and the floor, which is why tall animals read tall.
  const depth = plan.depth * (plan.build ?? 1) * 1.1;
  const back = -plan.spine * 1.98 + pose.crouch;
  // Local y grows downward and GROUND is 0, so the belly line has to stay *above*
  // the floor. Read as a lower bound it did the opposite: it pulled every animal
  // whose natural belly hung higher down onto the ground line, which left the legs
  // no room to hang from and turned a fox into a loaf.
  const belly = Math.min(back + depth * 0.94, -0.05);
  return {
    len: plan.len * 0.78,
    cy: (back + belly) / 2 + pose.arch * 0.4,
    ry: (belly - back) / 2,
    tilt: pose.tilt + (plan.arch ?? 0),
    x0: -plan.len / 2,
  };
}

/** t runs 0 at the rump to 1 at the chest. */
function widthAt(t: number): number {
  return 0.62 + 0.38 * Math.sin(Math.PI * (0.07 + 0.86 * t));
}

function topAt(ts: Torso, t: number): number {
  return ts.cy - ts.ry * widthAt(t) + ts.tilt * (t - 0.5) * 2;
}

function bottomAt(ts: Torso, t: number): number {
  return ts.cy + ts.ry * widthAt(t) * 0.96 + ts.tilt * (t - 0.5) * 2;
}

function xAt(ts: Torso, t: number): number {
  return ts.x0 + t * ts.len;
}

function torsoOutline(f: Frame, ts: Torso, steps = 14): Point[] {
  const pts: Point[] = [];
  pts.push(f.P({ x: ts.x0 - ts.ry * 0.22, y: ts.cy + ts.ry * 0.1 }));
  for (let index = 0; index <= steps; index++) pts.push(f.P({ x: xAt(ts, index / steps), y: topAt(ts, index / steps) }));
  pts.push(f.P({ x: ts.x0 + ts.len + ts.ry * 0.24, y: ts.cy + ts.ry * 0.06 }));
  for (let index = steps; index >= 0; index--) pts.push(f.P({ x: xAt(ts, index / steps), y: bottomAt(ts, index / steps) }));
  return pts;
}

/** A coat mark clipped between the back and the belly over t in [t0, t1]. */
/** A point partway down the flank at station t, clamped inside the body. */
function flank(ts: Torso, t: number, fraction: number): number {
  const top = topAt(ts, t) + ts.ry * 0.16;
  const bottom = bottomAt(ts, t) - ts.ry * 0.16;
  return top + (bottom - top) * Math.min(0.92, Math.max(0.08, fraction));
}

function band(f: Frame, ts: Torso, t0: number, t1: number, topPad: number, bottomPad: number): Point[] {
  const steps = Math.max(3, Math.round((t1 - t0) * 12));
  const pts: Point[] = [];
  for (let index = 0; index <= steps; index++) {
    const t = t0 + ((t1 - t0) * index) / steps;
    pts.push(f.P({ x: xAt(ts, t), y: topAt(ts, t) + topPad }));
  }
  for (let index = steps; index >= 0; index--) {
    const t = t0 + ((t1 - t0) * index) / steps;
    pts.push(f.P({ x: xAt(ts, t), y: bottomAt(ts, t) - bottomPad }));
  }
  return pts;
}

/* ------------------------------------------------------------------- limbs */

interface LimbBend {
  knee: number;
  ankle: number;
  upper: number;
  lower: number;
  foot: [number, number];
}

const LEG_SHAPE: Record<LegKind, LimbBend> = {
  hoof: { knee: 0.012, ankle: -0.004, upper: 0.034, lower: 0.017, foot: [0.024, 0.015] },
  digitigrade: { knee: 0.02, ankle: -0.045, upper: 0.04, lower: 0.024, foot: [0.034, 0.02] },
  paw: { knee: 0.016, ankle: -0.03, upper: 0.042, lower: 0.026, foot: [0.036, 0.022] },
  hand: { knee: 0.006, ankle: -0.012, upper: 0.038, lower: 0.026, foot: [0.04, 0.03] },
  web: { knee: 0.01, ankle: -0.02, upper: 0.044, lower: 0.03, foot: [0.05, 0.019] },
  stumpy: { knee: 0.012, ankle: -0.012, upper: 0.056, lower: 0.044, foot: [0.042, 0.026] },
  hinder: { knee: 0.05, ankle: -0.06, upper: 0.06, lower: 0.03, foot: [0.06, 0.022] },
};

function drawLeg(
  parts: Part[],
  f: Frame,
  kind: LegKind,
  top: Local,
  kneeT: number,
  swing: number,
  lift: number,
  tone: string,
  name: string,
  front: boolean,
): void {
  const bend = LEG_SHAPE[kind];
  const s = f.u / 100;
  const knee: Local = { x: top.x + bend.knee * (front ? 1 : -1), y: top.y + (GROUND - top.y) * kneeT };
  const ankle: Local = { x: top.x + bend.ankle + swing * 0.7, y: GROUND - lift - Math.abs(bend.foot[1]) * 1.4 };
  const foot: Local = { x: ankle.x + swing * 0.45 + (front ? 0.006 : -0.006), y: GROUND - lift };
  const upper = Math.max(0.012, bend.upper);
  const lower = Math.max(0.009, bend.lower);
  put(parts, capsule(f.P(top), f.P(knee), upper * s, (upper * 0.72 + lower * 0.4) * s), tone, `${name} upper`);
  put(parts, capsule(f.P(knee), f.P(ankle), upper * 0.78 * s, lower * s), tone, `${name} lower`);
  if (kind === 'hinder') {
    put(parts, capsule(f.P(ankle), f.P({ x: ankle.x + bend.foot[0] * 1.8, y: foot.y }), lower * s * 0.95, bend.foot[1] * s), tone, `${name} foot`);
  } else {
    put(parts, ellipse(f.X(foot.x + bend.foot[0] * 0.35), f.Y(foot.y - bend.foot[1] * 0.5), bend.foot[0] * s, bend.foot[1] * s, f.A(0.04)), tone, `${name} foot`);
  }
  if (kind === 'hand' || kind === 'paw' || kind === 'digitigrade') {
    for (let toe = 0; toe < 2; toe++) {
      put(
        parts,
        ellipse(f.X(foot.x + bend.foot[0] * (0.5 + toe * 0.5)), f.Y(foot.y - bend.foot[1] * 0.35), bend.foot[1] * 0.9 * s, bend.foot[1] * 0.75 * s, 0),
        shade(tone, -0.07),
        `${name} toe`,
      );
    }
  }
}

/* ------------------------------------------------------------------- heads */

function drawEar(parts: Part[], f: Frame, plan: AnimalPlan, base: Local, axis: number, tone: string, up: number): void {
  const s = f.u / 100;
  const [len, wide] = plan.ear;
  const dir = axis - Math.PI / 2 + up * (plan.muzzle > 0.55 ? 0.3 : 0.14);
  const tip: Local = { x: base.x + Math.cos(dir) * len, y: base.y + Math.sin(dir) * len * 0.9 };
  switch (plan.earKind) {
    case 'none':
      return;
    case 'flap':
      // The side view of an elephant shows one ear as a fan laid over the
      // shoulder. Two matched circles made the head a mouse.
      put(parts, ellipse(f.X(tip.x - len * 0.35), f.Y(tip.y + len * 0.5), len * 1.15 * s, len * 1.3 * s, f.A(-0.35)), shade(plan.tone, -0.1), 'Ear');
      put(parts, ellipse(f.X(tip.x - len * 0.4), f.Y(tip.y + len * 0.55), len * 0.72 * s, len * 0.86 * s, f.A(-0.35)), shade(plan.tone, 0.16), 'Inner ear');
      return;
    case 'round':
      put(parts, ellipse(f.X(tip.x), f.Y(tip.y), len * 0.62 * s, len * 0.6 * s, 0), tone, 'Ear');
      put(parts, ellipse(f.X(tip.x), f.Y(tip.y), len * 0.36 * s, len * 0.34 * s, 0), shade(plan.tone, 0.24), 'Inner ear');
      return;
    case 'tiny':
      put(parts, circle(f.X(tip.x), f.Y(tip.y), Math.max(0.012, len * 0.5) * s), tone, 'Ear');
      return;
    case 'long': {
      const mid: Local = { x: (base.x + tip.x) / 2, y: (base.y + tip.y) / 2 };
      put(parts, ellipse(f.X(mid.x), f.Y(mid.y), wide * 0.7 * s, len * 0.62 * s, f.A(dir + Math.PI / 2)), tone, 'Ear');
      put(parts, ellipse(f.X(mid.x), f.Y(mid.y), wide * 0.38 * s, len * 0.44 * s, f.A(dir + Math.PI / 2)), shade(plan.tone, 0.26), 'Inner ear');
      return;
    }
    case 'floppy': {
      const hang: Local = { x: base.x + wide * 0.3, y: base.y + len * 0.7 };
      put(parts, ellipse(f.X(hang.x), f.Y(hang.y), wide * 0.85 * s, len * 0.72 * s, f.A(0.12)), tone, 'Ear');
      return;
    }
    case 'tuft': {
      const outer: Local = { x: base.x + Math.cos(dir) * len * 1.4, y: base.y + Math.sin(dir) * len * 1.4 };
      put(parts, poly([f.P({ x: base.x - wide * 0.5, y: base.y }), f.P({ x: base.x + wide * 0.55, y: base.y + wide * 0.2 }), f.P(outer)]), tone, 'Ear');
      put(parts, poly([f.P(outer), f.P({ x: outer.x + 0.01, y: outer.y - 0.035 }), f.P({ x: outer.x - 0.012, y: outer.y - 0.02 })]), shade(tone, -0.3), 'Ear tuft');
      return;
    }
    default:
      put(parts, poly([f.P({ x: base.x - wide * 0.55, y: base.y + wide * 0.3 }), f.P({ x: base.x + wide * 0.6, y: base.y + wide * 0.2 }), f.P(tip)]), tone, 'Ear');
      put(parts, poly([f.P({ x: base.x - wide * 0.2, y: base.y + wide * 0.12 }), f.P({ x: base.x + wide * 0.28, y: base.y + wide * 0.05 }), f.P({ x: tip.x * 0.9 + base.x * 0.1, y: tip.y * 0.86 + base.y * 0.14 })]), shade(plan.tone, 0.24), 'Inner ear');
  }
}

function drawHorn(parts: Part[], f: Frame, plan: AnimalPlan, head: Local, axis: number, tone: string): void {
  const s = f.u / 100;
  const h = plan.head;
  const keratin = shade(tone, -0.42);
  const bone = mixHex(tone, '#f2ece0', 0.5);
  if (plan.horn === 'trunk') return;
  for (const side of [-1, 1]) {
    const root: Local = {
      x: head.x + Math.cos(axis - Math.PI / 2) * h * 0.4 * side,
      y: head.y + Math.sin(axis - Math.PI / 2) * h * 0.4 - h * 0.3,
    };
    const lean = side * 0.9;
    switch (plan.horn) {
      case 'antler': {
        const main: Local = { x: root.x + lean * h * 0.45, y: root.y - h * 1.5 };
        put(parts, capsule(f.P(root), f.P(main), 0.016 * s, 0.008 * s), bone, 'Antler');
        for (let tine = 1; tine <= 3; tine++) {
          const t = 0.3 + tine * 0.22;
          const from: Local = { x: root.x + (main.x - root.x) * t, y: root.y + (main.y - root.y) * t };
          const to: Local = { x: from.x + lean * h * (0.35 + tine * 0.16) + h * 0.16, y: from.y - h * (0.45 + tine * 0.16) };
          put(parts, capsule(f.P(from), f.P(to), 0.012 * s, 0.005 * s), bone, 'Antler tine');
        }
        continue;
      }
      case 'horn': {
        const mid: Local = { x: root.x + lean * h * 1.0, y: root.y - h * 0.45 };
        const tip: Local = { x: mid.x + lean * h * 0.4, y: mid.y - h * 0.85 };
        put(parts, capsule(f.P(root), f.P(mid), 0.028 * s, 0.017 * s), keratin, 'Horn');
        put(parts, capsule(f.P(mid), f.P(tip), 0.016 * s, 0.005 * s), keratin, 'Horn tip');
        continue;
      }
      case 'sickle': {
        const mid: Local = { x: root.x + lean * h * 0.2 - h * 0.12, y: root.y - h * 1.0 };
        const tip: Local = { x: mid.x + lean * h * 0.1 + h * 0.08, y: mid.y - h * 0.85 };
        put(parts, capsule(f.P(root), f.P(mid), 0.019 * s, 0.011 * s), keratin, 'Horn');
        put(parts, capsule(f.P(mid), f.P(tip), 0.011 * s, 0.003 * s), keratin, 'Horn tip');
        continue;
      }
      case 'spiral': {
        let prev = root;
        for (let step = 1; step <= 5; step++) {
          const next: Local = {
            x: root.x + lean * h * (0.2 + step * 0.1) + Math.sin(step * 0.9) * h * 0.1,
            y: root.y - h * (0.2 + step * 0.2),
          };
          put(parts, capsule(f.P(prev), f.P(next), Math.max(0.008, 0.028 - step * 0.004) * s, Math.max(0.007, 0.024 - step * 0.004) * s), keratin, 'Horn');
          prev = next;
        }
        continue;
      }
      case 'ossicone': {
        const tip: Local = { x: root.x + lean * h * 0.4, y: root.y - h * 0.7 };
        put(parts, capsule(f.P(root), f.P(tip), 0.024 * s, 0.015 * s), bone, 'Horn');
        put(parts, circle(f.X(tip.x), f.Y(tip.y), 0.015 * s), keratin, 'Horn tip');
        continue;
      }
      case 'bump': {
        const tip: Local = { x: head.x + h * 0.75, y: head.y - h * 0.5 };
        put(parts, poly([f.P({ x: head.x + h * 0.35, y: head.y + h * 0.1 }), f.P(tip), f.P({ x: head.x + h * 0.62, y: head.y + h * 0.45 })]), bone, 'Horn');
        continue;
      }
      case 'tusk': {
        const tip: Local = { x: head.x + h * 0.95, y: head.y + h * 0.45 };
        put(parts, capsule(f.P({ x: head.x + h * 0.45, y: head.y + h * 0.35 }), f.P(tip), 0.015 * s, 0.004 * s), '#f4efe2', 'Tusk');
        continue;
      }
      default:
        return;
    }
  }
}

/* ------------------------------------------------------------------- tails */

function drawTail(parts: Part[], f: Frame, plan: AnimalPlan, ts: Torso, tone: string, rng: Rng): void {
  const s = f.u / 100;
  const root: Local = { x: ts.x0 - ts.ry * 0.1, y: topAt(ts, 0.04) + ts.ry * 0.25 };
  const len = Math.max(0.05, plan.tailLen);
  const lift = plan.pose === 'run' || plan.pose === 'leap' ? -0.5 : plan.pose === 'swim' ? 0.15 : 0.15;
  const wave = 0.25 + rng() * 0.3;
  const tip: Local = { x: root.x - len * 0.85, y: root.y + len * lift - (plan.tail === 'bush' ? len * 0.15 : 0) };
  const mid: Local = { x: root.x - len * 0.45, y: root.y + len * lift * 0.2 - len * wave * 0.2 };
  switch (plan.tail) {
    case 'none':
      put(parts, ellipse(f.X(root.x - 0.01), f.Y(root.y + ts.ry * 0.1), 0.03 * s, 0.026 * s, 0), shade(tone, -0.08), 'Tail');
      return;
    case 'puff':
      put(parts, circle(f.X(root.x - 0.03), f.Y(root.y + ts.ry * 0.15), 0.042 * s), shade(tone, 0.12), 'Tail');
      return;
    case 'fin': {
      const fan: Local[] = [
        { x: root.x, y: root.y },
        { x: root.x - len * 0.9, y: root.y - len * 0.16 },
        { x: root.x - len * 1.15, y: root.y + len * 0.1 },
        { x: root.x - len * 0.85, y: root.y + len * 0.28 },
      ];
      put(parts, curvePath(fan.map((p) => f.P(p)), true, 0.8), shade(tone, -0.12), 'Tail');
      return;
    }
    case 'flag': {
      const up: Local = { x: root.x - len * 0.15, y: root.y - len * 0.9 };
      put(parts, capsule(f.P(root), f.P(up), 0.03 * s, 0.02 * s), shade(tone, 0.1), 'Tail');
      put(parts, ellipse(f.X(up.x), f.Y(up.y - 0.01), 0.035 * s, 0.05 * s, 0), plan.markColour, 'Tail tip');
      return;
    }
    case 'brush': {
      put(parts, capsule(f.P(root), f.P(mid), 0.022 * s, 0.014 * s), shade(tone, -0.15), 'Tail');
      const tuft: Local = { x: tip.x - 0.02, y: tip.y + len * 0.25 };
      put(parts, curvePath([f.P(mid), f.P({ x: tuft.x + 0.02, y: tuft.y - 0.05 }), f.P({ x: tuft.x - 0.05, y: tuft.y + 0.06 }), f.P({ x: tuft.x + 0.01, y: tuft.y + 0.12 })], true, 0.7), shade(tone, -0.3), 'Tail brush');
      return;
    }
    case 'bush': {
      const pts = [root, { x: mid.x, y: mid.y - len * 0.1 }, { x: tip.x, y: tip.y }, { x: mid.x - 0.01, y: mid.y + len * 0.34 }, { x: root.x + 0.01, y: root.y + ts.ry * 0.3 }];
      put(parts, curvePath(pts.map((p) => f.P(p)), true, 0.75), shade(tone, 0.05), 'Tail');
      put(parts, ellipse(f.X(tip.x), f.Y(tip.y), len * 0.2 * s, len * 0.26 * s, 0), mixHex(tone, '#fdfbf4', 0.4), 'Tail tip');
      return;
    }
    case 'tuft': {
      put(parts, capsule(f.P(root), f.P(mid), 0.022 * s, 0.014 * s), shade(tone, -0.06), 'Tail');
      put(parts, capsule(f.P(mid), f.P({ x: tip.x - len * 0.12, y: tip.y + len * 0.3 }), 0.014 * s, 0.012 * s), shade(tone, -0.06), 'Tail bend');
      put(parts, ellipse(f.X(tip.x - len * 0.16), f.Y(tip.y + len * 0.36), 0.042 * s, 0.05 * s, f.A(-0.4)), plan.markColour, 'Tail tuft');
      return;
    }
    case 'ring': {
      put(parts, capsule(f.P(root), f.P(mid), 0.03 * s, 0.024 * s), shade(tone, -0.04), 'Tail');
      put(parts, capsule(f.P(mid), f.P({ x: tip.x - len * 0.2, y: tip.y + len * 0.4 }), 0.024 * s, 0.018 * s), shade(tone, -0.04), 'Tail tip');
      for (let band = 0; band < 4; band++) {
        const t = 0.2 + band * 0.2;
        const px = root.x + (tip.x - len * 0.2 - root.x) * t;
        const py = root.y + (tip.y + len * 0.4 - root.y) * t;
        put(parts, ellipse(f.X(px), f.Y(py), 0.02 * s, 0.026 * s, 0), band % 2 === 0 ? plan.markColour : shade(tone, 0.15), 'Tail ring');
      }
      return;
    }
    case 'rattler': {
      put(parts, capsule(f.P(root), f.P(mid), 0.02 * s, 0.012 * s), shade(tone, -0.05), 'Tail');
      put(parts, circle(f.X(tip.x - 0.01), f.Y(tip.y + len * 0.2), 0.02 * s), plan.markColour, 'Tail tip');
      return;
    }
    default: {
      const end: Local = { x: tip.x - len * 0.1, y: tip.y + len * 0.35 };
      put(parts, curvePath([f.P(root), f.P(mid), f.P(end)], false, 0.9).replace('Z', ''), tone, 'Tail');
      put(parts, capsule(f.P(root), f.P(mid), 0.026 * s, 0.016 * s), tone, 'Tail');
      put(parts, capsule(f.P(mid), f.P(end), 0.016 * s, 0.009 * s), tone, 'Tail tip');
    }
  }
}

/* -------------------------------------------------------------------- coat */

function drawMark(parts: Part[], f: Frame, ts: Torso, plan: AnimalPlan, rng: Rng, head: Local, h: number): void {
  const s = f.u / 100;
  const ink = plan.markColour;
  const light = mixHex(plan.tone, '#fdfbf4', 0.55);
  switch (plan.mark) {
    case 'stripe': {
      if (plan.key === 'badger') return;
      const count = plan.key === 'chipmunk' ? 3 : 9;
      for (let index = 0; index < count; index++) {
        const t = plan.key === 'chipmunk' ? 0.18 + index * 0.16 : 0.08 + (index / count) * 0.84;
        if (plan.key === 'chipmunk') {
          put(parts, poly(band(f, ts, t - 0.05, t + 0.02, 0.02, ts.ry * 1.2)), ink, 'Stripe');
          continue;
        }
        // Real coats alternate a broad and a narrow bar, the bars lean away
        // from the shoulder, and they die out before the belly. Nine equal
        // vertical bars read as a barcode pasted onto a dog.
        const wide = index % 2 === 0 ? 0.03 : 0.014;
        const lean = ts.len * 0.035 * (index % 2 === 0 ? 1 : -1);
        const xTop = xAt(ts, t);
        const xBot = xAt(ts, t) + lean;
        const yTop = topAt(ts, t) + 0.004;
        const yBot = bottomAt(ts, t) - ts.ry * (0.24 + t * 0.5);
        put(
          parts,
          poly([
            f.P({ x: xTop - wide, y: yTop }),
            f.P({ x: xTop + wide, y: yTop }),
            f.P({ x: xBot + wide * 0.62, y: yBot }),
            f.P({ x: xBot - wide * 0.62, y: yBot }),
          ]),
          ink,
          'Stripe',
        );
      }
      return;
    }
    case 'spot': {
      for (let index = 0; index < 9; index++) {
        const t = 0.12 + (index % 5) * 0.18;
        const row = Math.floor(index / 5);
        const y = flank(ts, t, 0.3 + row * 0.5);
        put(parts, circle(f.X(xAt(ts, t)), f.Y(y), (0.022 + rng() * 0.008) * s), ink, 'Spot');
      }
      return;
    }
    case 'dalmatian': {
      for (let index = 0; index < 12; index++) {
        const t = 0.1 + (index % 6) * 0.15;
        const y = flank(ts, t, 0.35 + (index % 2) * 0.6);
        put(parts, ellipse(f.X(xAt(ts, t)), f.Y(y), 0.021 * s, 0.018 * s, rng() * 3), ink, 'Spot');
      }
      return;
    }
    case 'rosette': {
      for (let index = 0; index < 8; index++) {
        const t = 0.14 + (index % 5) * 0.17;
        const y = flank(ts, t, 0.42 + (index % 2) * 0.42);
        const r = 0.026;
        for (let seg = 0; seg < 5; seg++) {
          const a0 = (seg / 5) * Math.PI * 2 + 0.3;
          const a1 = a0 + 0.75;
          const p0: Local = { x: xAt(ts, t) + Math.cos(a0) * r, y: y + Math.sin(a0) * r * 1.1 };
          const p1: Local = { x: xAt(ts, t) + Math.cos(a1) * r, y: y + Math.sin(a1) * r * 1.1 };
          put(parts, capsule(f.P(p0), f.P(p1), 0.008 * s, 0.007 * s), ink, 'Rosette');
        }
      }
      return;
    }
    case 'blotch': {
      // Giraffe plates: irregular blocks in two staggered rows, small toward
      // the rump, that stop short of the belly line.
      for (let index = 0; index < 11; index++) {
        const t = 0.1 + (index % 6) * 0.15;
        const row = index < 6 ? 0 : 1;
        const y = topAt(ts, t) + ts.ry * (0.34 + row * 0.62);
        const r = (0.03 - row * 0.006) * (1 - Math.abs(t - 0.45) * 0.7);
        const x = xAt(ts, t) + (row ? 0.07 : 0);
        put(
          parts,
          poly([
            f.P({ x: x - r, y: y - r * 0.6 }),
            f.P({ x: x + r * 0.4, y: y - r }),
            f.P({ x: x + r, y: y - r * 0.1 }),
            f.P({ x: x + r * 0.5, y: y + r * 0.9 }),
            f.P({ x: x - r * 0.7, y: y + r * 0.6 }),
          ]),
          ink,
          'Blotch',
        );
      }
      return;
    }
    case 'patch': {
      const patches: Array<[number, number, number, number]> = [
        [0.1, 0.34, 0.1, 0.35],
        [0.46, 0.66, 0.06, 0.5],
        [0.72, 0.9, 0.3, 0.6],
      ];
      for (const [t0, t1, padTop, padBottom] of patches) {
        if (rng() < 0.35) continue;
        put(parts, poly(band(f, ts, t0, t1, padTop * ts.ry * 0.4, padBottom * ts.ry * 0.3)), ink, 'Patch');
      }
      return;
    }
    case 'panda': {
      put(parts, poly(band(f, ts, 0.0, 0.26, ts.ry * 0.1, 0)), ink, 'Shoulder band');
      for (const t of [0.06, 0.86]) {
        put(parts, ellipse(f.X(xAt(ts, t)), f.Y(bottomAt(ts, t) - ts.ry * 0.35), ts.ry * 0.34 * s, ts.ry * 0.42 * s, 0), ink, 'Limb');
      }
      put(parts, ellipse(f.X(head.x + h * 0.15), f.Y(head.y + h * 0.1), h * 0.42 * s, h * 0.34 * s, f.A(0.4)), ink, 'Eye patch');
      return;
    }
    case 'mask': {
      put(parts, ellipse(f.X(head.x + h * 0.1), f.Y(head.y - h * 0.05), h * 0.72 * s, h * 0.55 * s, f.A(0.2)), ink, 'Face mask');
      put(parts, poly(band(f, ts, 0.0, 0.2, ts.ry * 0.05, ts.ry * 0.9)), mixHex(plan.tone, '#fdfbf4', 0.3), 'Chest');
      return;
    }
    case 'tux': {
      put(parts, poly(band(f, ts, 0.0, 1, ts.ry * 1.05, 0)), ink, 'Back');
      return;
    }
    case 'belly': {
      put(parts, poly(band(f, ts, 0.2, 0.95, ts.ry * 0.95, 0)), light, 'Belly');
      return;
    }
    case 'ring': {
      for (let index = 0; index < 5; index++) {
        const t = 0.16 + index * 0.17;
        put(parts, poly(band(f, ts, t, t + 0.08, 0.006, 0.008)), mixHex(plan.tone, '#f6f0e0', 0.5), 'Plate');
      }
      return;
    }
    case 'skunk': {
      put(parts, poly(band(f, ts, 0.1, 0.98, ts.ry * 0.12, ts.ry * 1.35)), light, 'Stripe');
      return;
    }
    case 'socks': {
      put(parts, poly(band(f, ts, 0.86, 1, 0, ts.ry * 0.9)), light, 'Chest');
      return;
    }
    default:
      return;
  }
}

/** The spines of a hedgehog or porcupine: a fan of stiff triangles along the
 * back curve, which is what the animal is recognised by. */
function drawQuills(parts: Part[], f: Frame, ts: Torso, plan: AnimalPlan, tone: string): void {
  const rows = plan.key === 'porcupine' ? 3 : 2;
  for (let row = 0; row < rows; row++) {
    const count = 11 - row * 3;
    for (let index = 0; index <= count; index++) {
      const t = 0.1 + (index / count) * 0.82;
      const bx = xAt(ts, t);
      const by = topAt(ts, t) + ts.ry * (0.12 + row * 0.34);
      const lean = (t - 0.5) * 0.5;
      const len = ts.ry * (row === 0 ? 0.62 : 0.4);
      put(
        parts,
        poly([f.P({ x: bx - 0.018, y: by + ts.ry * 0.2 }), f.P({ x: bx + lean * 0.05, y: by - len }), f.P({ x: bx + 0.018, y: by + ts.ry * 0.2 })]),
        row === 0 ? tone : shade(tone, 0.12),
        'Quill',
      );
    }
  }
}

function drawMane(parts: Part[], f: Frame, plan: AnimalPlan, ts: Torso, base: Local, head: Local, tone: string, rng: Rng, theta: number): void {
  const s = f.u / 100;
  const dark = shade(tone, -0.3);
  if (plan.key === 'lion') {
    // A mane is a mantle of fur around the skull, so it goes on as one closed
    // scalloped mass. Fifteen triangles radiating from the head read as a sun
    // burst with a face in the middle.
    for (const [scale, tint] of [[1.62, dark], [1.34, shade(tone, -0.14)]] as Array<[number, string]>) {
      const points: Local[] = [];
      for (let index = 0; index < 12; index++) {
        const a = (index / 12) * Math.PI * 2;
        const r = plan.head * (scale + 0.24 * Math.sin(index * 2.6 + (scale > 1.5 ? 0 : 1.2)));
        points.push({ x: head.x + Math.cos(a) * r * 1.05, y: head.y + Math.sin(a) * r });
      }
      put(parts, curvePath(points.map((point) => f.P(point)), true, 0.42), tint, 'Mane');
    }
    return;
  }
  if (plan.key === 'bison' || plan.key === 'mammoth') {
    put(parts, ellipse(f.X(xAt(ts, 0.72)), f.Y(topAt(ts, 0.72) - ts.ry * 0.18), ts.ry * 0.6 * s, ts.ry * 0.72 * s, 0), dark, 'Shoulder hump');
    for (let index = 0; index < 7; index++) {
      const t = 0.5 + index * 0.07;
      put(parts, poly([f.P({ x: xAt(ts, t) - 0.02, y: topAt(ts, t) - 0.01 }), f.P({ x: xAt(ts, t) + 0.02, y: topAt(ts, t) - 0.01 }), f.P({ x: xAt(ts, t) + 0.005, y: topAt(ts, t) + ts.ry * 0.5 })]), dark, 'Fur');
    }
    return;
  }
  // A horse, zebra or giraffe crest is one continuous band of coarse hair
  // along the top of the neck. Nine separate triangles read as a comb, and on
  // a striped animal they were indistinguishable from the stripes.
  const spine: Local[] = [];
  const fall: Local[] = [];
  const steps = 7;
  for (let index = 0; index <= steps; index++) {
    const k = index / steps;
    const px = base.x + (head.x - base.x) * k * 0.96;
    const py = base.y + (head.y - base.y) * k * 0.96;
    const up = plan.head * (0.3 + (1 - k) * 0.16);
    const drop = plan.head * (0.62 + (1 - k) * 0.5 + (index % 2 ? 0.08 : 0) + rng() * 0.07);
    spine.push({ x: px - Math.sin(theta) * up, y: py - Math.cos(theta) * up * 0.6 - up * 0.4 });
    fall.push({ x: px - Math.cos(theta) * drop * 0.5, y: py - drop * 0.35 + Math.sin(theta) * drop * 0.2 });
  }
  put(parts, curvePath([...spine.map((point) => f.P(point)), ...fall.reverse().map((point) => f.P(point))], true, 0.5), dark, 'Mane');
}

/* ------------------------------------------------------------- the rig itself */

function polar(origin: Local, angle: number, dist: number): Local {
  return { x: origin.x + Math.cos(angle) * dist, y: origin.y + Math.sin(angle) * dist };
}

function buildQuadruped(parts: Part[], f: Frame, plan: AnimalPlan, rng: Rng): void {
  const pose = POSE[plan.pose] ?? POSE.stand;
  const ts = torsoOf(plan, pose);
  const s = f.u / 100;
  const tone = plan.tone;
  const far = shade(tone, -0.1);
  const light = mixHex(tone, '#fdfbf4', 0.5);
  const neckLen = plan.neck * (pose.neck > 0.9 ? 1.3 : 1);
  const pitch = plan.pitch + pose.neck;
  const base: Local = { x: xAt(ts, 0.99), y: topAt(ts, 0.96) + ts.ry * 0.14 };
  const neckDir = { x: Math.sin(pitch), y: -Math.cos(pitch) };
  let head: Local = { x: base.x + neckDir.x * neckLen + plan.head * 0.45, y: base.y + neckDir.y * neckLen - plan.head * 0.25 };
  head = { x: Math.max(head.x, base.x + plan.head * 0.1), y: head.y };
  const theta = pitch * 0.75 - 0.12;
  const rx = plan.head * (0.72 + plan.muzzle * 0.75);
  const ry = plan.head * 0.74;

  // Tail and the far-side limbs sit behind the torso.
  drawTail(parts, f, plan, ts, tone, rng);
  const hipY = bottomAt(ts, 0.12) - ts.ry * 0.12;
  const shoulderY = bottomAt(ts, 0.88) - ts.ry * 0.12;
  const folded = plan.pose === 'sit' || plan.pose === 'lie' || plan.pose === 'hop' || plan.pose === 'climb';
  const swing = pose.swing * 0.42;
  if (!folded && plan.pose !== 'swim') {
    drawLeg(parts, f, plan.leg, { x: xAt(ts, 0.08) - 0.05, y: hipY + 0.012 }, plan.legFrac, -swing * 0.8, 0, far, 'Hind leg far', false);
    drawLeg(parts, f, plan.leg, { x: xAt(ts, 0.88) + 0.05, y: shoulderY + 0.012 }, plan.legFrac, swing * 0.8, 0, far, 'Fore leg far', true);
  }

  put(parts, curvePath(torsoOutline(f, ts), true, 0.55), tone, 'Body');

  // Volume planes: a haunch and a shoulder read as muscle under the coat.
  put(parts, ellipse(f.X(xAt(ts, 0.13)), f.Y(ts.cy + ts.ry * 0.22), ts.ry * 0.62 * s, ts.ry * 0.68 * s, f.A(0.1)), shade(tone, 0.05), 'Haunch');
  put(parts, ellipse(f.X(xAt(ts, 0.84)), f.Y(ts.cy + ts.ry * 0.1), ts.ry * 0.44 * s, ts.ry * 0.5 * s, f.A(-0.15)), shade(tone, 0.05), 'Shoulder');
  put(parts, poly(band(f, ts, 0.08, 0.94, ts.ry * 1.3, 0.004)), light, 'Back highlight');
  drawMark(parts, f, ts, plan, rng, head, plan.head);

  if (plan.pose === 'swim') {
    put(parts, ellipse(f.X(xAt(ts, 0.2)), f.Y(bottomAt(ts, 0.2) + ts.ry * 0.2), ts.ry * 0.3 * s, ts.ry * 0.16 * s, f.A(0.4)), far, 'Paddle');
    put(parts, ellipse(f.X(xAt(ts, 0.72)), f.Y(bottomAt(ts, 0.72) + ts.ry * 0.1), ts.ry * 0.26 * s, ts.ry * 0.15 * s, f.A(0.3)), tone, 'Paddle');
  } else if (folded) {
    const thigh = plan.pose === 'hop' ? 0.85 : 0.62;
    put(parts, ellipse(f.X(xAt(ts, 0.16)), f.Y(ts.cy + ts.ry * 0.28), ts.ry * thigh * s, ts.ry * (thigh + 0.16) * s, f.A(0.2)), shade(tone, 0.04), 'Hind thigh');
    const knee: Local = { x: xAt(ts, 0.2) + ts.ry * 0.3, y: ts.cy + ts.ry * 0.9 };
    put(parts, capsule(f.P({ x: xAt(ts, 0.16), y: ts.cy + ts.ry * 0.4 }), f.P(knee), ts.ry * 0.3 * s, ts.ry * 0.2 * s), shade(tone, 0.02), 'Hind leg');
    const footX = knee.x + (plan.pose === 'hop' ? ts.ry * 1.5 : ts.ry * 0.7);
    put(parts, capsule(f.P(knee), f.P({ x: footX, y: GROUND - ts.ry * 0.16 }), ts.ry * 0.2 * s, ts.ry * 0.12 * s), shade(tone, 0.02), 'Hind shin');
    put(parts, ellipse(f.X(footX + ts.ry * 0.25), f.Y(GROUND - ts.ry * 0.1), ts.ry * (plan.pose === 'hop' ? 0.62 : 0.42) * s, ts.ry * 0.18 * s, f.A(0)), tone, 'Hind foot');
    for (const side of [0.82, 0.9]) {
      drawLeg(parts, f, plan.leg === 'hinder' ? 'paw' : plan.leg, { x: xAt(ts, side), y: shoulderY }, plan.legFrac, 0, plan.pose === 'climb' ? 0.12 : 0, side === 0.82 ? far : tone, side === 0.82 ? 'Fore leg far' : 'Fore leg', true);
    }
  } else {
    const lift = plan.pose === 'run' || plan.pose === 'leap' ? 0.04 : 0;
    drawLeg(parts, f, plan.leg, { x: xAt(ts, 0.16) + 0.02, y: hipY }, plan.legFrac, -swing, lift, tone, 'Hind leg', false);
    drawLeg(parts, f, plan.leg, { x: xAt(ts, 0.84) - 0.02, y: shoulderY }, plan.legFrac, swing, plan.pose === 'leap' ? 0.05 : 0, tone, 'Fore leg', true);
  }

  // Neck as a tapered wedge from withers to skull.
  if (plan.neck > 0.05) {
    const jaw: Local = { x: base.x - ts.ry * 0.1, y: base.y + ts.ry * 0.9 };
    const up: Local = polar(head, theta - Math.PI / 2, ry * 0.55);
    const back: Local = polar(head, theta - Math.PI / 2, -ry * 0.5);
    put(
      parts,
      curvePath([f.P(jaw), f.P({ x: (jaw.x + back.x) / 2 + 0.01, y: (jaw.y + back.y) / 2 }), f.P(back), f.P(up), f.P({ x: (up.x + base.x - 0.02) / 2, y: (up.y + base.y - ts.ry * 0.2) / 2 }), f.P({ x: base.x - 0.015, y: base.y - ts.ry * 0.1 })], true, 0.6),
      shade(tone, 0.02),
      'Neck',
    );
  }

  if (plan.key === 'camel' || plan.key === 'dromedary' || plan.key === 'bactrian') {
    // A camel without its hump is just a long-necked horse.
    const count = plan.key === 'bactrian' ? 2 : 1;
    for (let index = 0; index < count; index++) {
      const t = count === 1 ? 0.52 : 0.38 + index * 0.28;
      put(parts, ellipse(f.X(xAt(ts, t)), f.Y(topAt(ts, t) - ts.ry * 0.42), ts.len * 0.17, ts.ry * 0.62, f.A(0)), shade(tone, -0.08), 'Hump');
    }
  }
  if (plan.mane) drawMane(parts, f, plan, ts, base, head, tone, rng, theta);
  if (plan.key === 'hedgehog' || plan.key === 'porcupine') drawQuills(parts, f, ts, plan, shade(tone, -0.18));

  // Head, muzzle, face.
  const skull: Local = { x: head.x - Math.cos(theta) * rx * 0.2, y: head.y - Math.sin(theta) * rx * 0.2 };
  put(parts, ellipse(f.X(skull.x), f.Y(skull.y), rx * s, ry * 1.02 * s, f.A(theta)), tone, 'Head');
  if (plan.horn === 'trunk') {
    let prev: Local = { x: head.x + Math.cos(theta + 0.5) * rx * 0.5, y: head.y + Math.sin(theta + 0.5) * rx * 0.5 };
    const reach = plan.head * 4.2;
    for (let step = 1; step <= 6; step++) {
      const t = step / 6;
      const next: Local = {
        x: prev.x + Math.cos(theta + 0.3 + t * 1.15) * (reach / 6),
        y: prev.y + Math.abs(Math.sin(theta)) * 0 + (reach / 6) * (0.55 + t * 0.7),
      };
      put(parts, capsule(f.P(prev), f.P(next), Math.max(0.012, 0.05 * (1 - t * 0.7)) * s, Math.max(0.01, 0.05 * (1 - (t + 0.16) * 0.7)) * s), shade(tone, -0.02), step === 1 ? 'Trunk' : 'Trunk tip');
      prev = next;
    }
    for (const side of [-1, 1]) {
      const tuskA: Local = { x: head.x + side * rx * 0.25, y: head.y + rx * 0.25 };
      const tuskB: Local = { x: head.x + side * rx * 0.5 + rx * 0.2, y: head.y + rx * 0.9 };
      put(parts, capsule(f.P(tuskA), f.P(tuskB), 0.016 * s, 0.005 * s), '#f4efe2', 'Tusk');
    }
  } else if (plan.muzzle > 0.2) {
    const tip = polar(head, theta, rx * (0.85 + plan.muzzle * 0.7));
    const upA = polar(head, theta - Math.PI / 2, rx * 0.34);
    const upB = polar(tip, theta - Math.PI / 2, rx * 0.2);
    put(parts, curvePath([f.P(polar(head, theta + Math.PI / 2, rx * 0.3)), f.P(upA), f.P(upB), f.P(tip), f.P(polar(tip, theta - Math.PI / 2, -rx * 0.18)), f.P(polar(head, theta + Math.PI / 2, -rx * 0.36))], true, 0.55), shade(tone, 0.08), 'Muzzle');
    put(parts, ellipse(f.X(polar(tip, theta, rx * 0.06).x), f.Y(polar(tip, theta, rx * 0.06).y), rx * 0.16 * s, rx * 0.12 * s, f.A(theta)), plan.accent, 'Nose');
    if (plan.muzzle > 0.5) {
      const jawTip = polar(head, theta + 0.35, rx * (0.7 + plan.muzzle * 0.5));
      put(parts, capsule(f.P(polar(head, theta + 0.4, rx * 0.3)), f.P(jawTip), rx * 0.18 * s, rx * 0.11 * s), shade(tone, -0.05), 'Jaw');
    }
  } else {
    put(parts, ellipse(f.X(polar(head, theta, rx * 0.6).x), f.Y(polar(head, theta, rx * 0.6).y), rx * 0.42 * s, rx * 0.34 * s, f.A(theta)), shade(tone, 0.1), 'Muzzle');
    put(parts, circle(f.X(polar(head, theta, rx * 0.9).x), f.Y(polar(head, theta, rx * 0.9).y), rx * 0.1 * s), plan.accent, 'Nose');
  }
  if (plan.beard) {
    const chin: Local = { x: head.x + rx * 0.5, y: head.y + ry * 0.8 };
    put(parts, poly([f.P(chin), f.P({ x: chin.x + 0.02, y: chin.y + 0.06 }), f.P({ x: chin.x - 0.015, y: chin.y + 0.05 })]), shade(tone, -0.2), 'Beard');
  }

  const earBase: Local = { x: head.x - Math.cos(theta) * rx * 0.45, y: head.y - Math.sin(theta) * rx * 0.45 - ry * 0.25 };
  drawEar(parts, f, plan, { x: earBase.x + 0.012, y: earBase.y }, theta, shade(tone, -0.04), 1);
  if (plan.earKind !== 'floppy' && plan.earKind !== 'none') drawEar(parts, f, plan, { x: earBase.x - 0.016, y: earBase.y + 0.008 }, theta, shade(tone, -0.14), -1);
  if (plan.horn !== 'none' && plan.horn !== 'trunk') drawHorn(parts, f, plan, head, theta, tone);

  const eye: Local = { x: head.x + Math.cos(theta) * rx * 0.12 + Math.cos(theta - Math.PI / 2) * ry * 0.22, y: head.y + Math.sin(theta) * rx * 0.12 + Math.sin(theta - Math.PI / 2) * ry * 0.22 };
  if (lum(tone) < 0.32) put(parts, ellipse(f.X(eye.x), f.Y(eye.y), plan.head * 0.27 * s, plan.head * 0.3 * s, f.A(theta)), shade(tone, 0.82), 'Eye ring');
  put(parts, ellipse(f.X(eye.x), f.Y(eye.y), plan.head * 0.19 * s, plan.head * 0.21 * s, f.A(theta)), '#20242a', 'Eye');
  put(parts, circle(f.X(eye.x - 0.006), f.Y(eye.y - 0.007), plan.head * 0.07 * s), '#fdfcf8', 'Eye glint');
  if (plan.key === 'badger' || plan.key === 'skunk') {
    // The white head stripe is the field mark for these two.
    const along = polar(head, theta, rx * 0.1);
    put(parts, capsule(f.P(polar(along, theta - Math.PI / 2, -ry * 0.5)), f.P(polar(along, theta - Math.PI / 2, ry * 0.55)), rx * 0.16 * s, rx * 0.13 * s), '#f4f1e8', 'Face stripe');
  }
  if (plan.mark === 'panda' || plan.mark === 'mask') {
    put(parts, ellipse(f.X(eye.x), f.Y(eye.y), plan.head * 0.34 * s, plan.head * 0.4 * s, f.A(theta)), plan.mark === 'panda' ? '#20242a' : light, 'Face mark');
    put(parts, ellipse(f.X(eye.x), f.Y(eye.y), plan.head * 0.19 * s, plan.head * 0.21 * s, f.A(theta)), '#20242a', 'Eye');
  }
  if (plan.muzzle > 0.3 && (plan.leg === 'paw' || plan.leg === 'digitigrade' || plan.leg === 'hand')) {
    const tip = polar(head, theta, rx * (0.8 + plan.muzzle * 0.5));
    for (let w = 0; w < 3; w++) {
      const spread = (w - 1) * 0.28;
      line(parts, `M${n(f.X(tip.x + 0.01))} ${n(f.Y(tip.y + 0.012))}L${n(f.X(tip.x + 0.11))} ${n(f.Y(tip.y + 0.012 + spread * 0.14))}`, shade(tone, 0.35), Math.max(0.8, f.u * 0.005), 'Whisker');
    }
  }
}

/* -------------------------------------------------------------------- birds */

function buildBird(parts: Part[], f: Frame, plan: BirdPlan, rng: Rng): void {
  const s = f.u / 100;
  const fan = 0.9 + rng() * 0.25;
  const floating = plan.pose === 'swim';
  const bodyY = floating ? -plan.depth * 0.35 : -(plan.leg + plan.depth * 0.86);
  const body: Local = { x: plan.pose === 'fly' ? -0.01 : 0, y: bodyY };
  const tilt = plan.tilt + (plan.pose === 'fly' ? -0.25 : plan.pose === 'peck' ? 0.2 : 0);
  const along = (a: number, d: number): Local => ({ x: body.x + Math.cos(a + tilt) * d, y: body.y + Math.sin(a + tilt) * d });

  // Legs first: wading birds read as legs under a small body.
  const hip: Local = { x: body.x - plan.body * 0.05, y: body.y + plan.depth * 0.7 };
  if (!floating) {
    for (const side of [-1, 1]) {
      const x = hip.x + side * plan.body * 0.16;
      const mid: Local = { x: x + (plan.legKind === 'wade' ? -0.01 : 0.006) * side, y: hip.y + (0 - hip.y) * 0.55 };
      const foot: Local = { x: x + (plan.legKind === 'wade' ? 0.004 : 0.012) * side, y: -0.004 };
      put(parts, capsule(f.P({ x, y: hip.y }), f.P(mid), 0.012 * s, 0.01 * s), shade(plan.accent, 0.1), 'Leg');
      put(parts, capsule(f.P(mid), f.P(foot), 0.01 * s, 0.008 * s), shade(plan.accent, 0.1), 'Lower leg');
      if (plan.legKind === 'swim') {
        put(parts, ellipse(f.X(foot.x + 0.015), f.Y(foot.y - 0.006), 0.032 * s, 0.012 * s, f.A(0.1)), plan.accent, 'Webbed foot');
      } else {
        for (const toe of [-0.5, 0, 0.55]) {
          put(parts, capsule(f.P(foot), f.P({ x: foot.x + 0.028 + toe * 0.01, y: foot.y + 0.004 + Math.abs(toe) * 0.004 }), 0.008 * s, 0.004 * s), plan.accent, 'Foot');
        }
        if (plan.legKind === 'perch' || plan.legKind === 'wade') {
          put(parts, capsule(f.P(foot), f.P({ x: foot.x - 0.02, y: foot.y + 0.006 }), 0.008 * s, 0.004 * s), plan.accent, 'Heel');
        }
      }
    }
  } else {
    put(parts, ellipse(f.X(body.x - plan.body * 0.1), f.Y(-0.01), plan.body * 0.3 * s, 0.02 * s, f.A(0.3)), plan.accent, 'Webbed foot');
  }

  // Body.
  put(parts, ellipse(f.X(body.x), f.Y(body.y), plan.body * s, plan.depth * s, f.A(tilt)), plan.tone, 'Body');
  const bellyCentre = along(tilt + Math.PI / 2, plan.depth * 0.35);
  put(parts, ellipse(f.X(bellyCentre.x + Math.cos(tilt) * plan.body * 0.15), f.Y(bellyCentre.y + plan.depth * 0.3), plan.body * 0.62 * s, plan.depth * 0.5 * s, f.A(tilt)), plan.belly, 'Belly');

  // Neck, drawn as a chain of segments so an S curve reads properly.
  const neckRoot = along(tilt - 0.7, plan.body * 0.86);
  const curve = plan.neckCurve;
  const steps = 6;
  let prev = neckRoot;
  for (let index = 1; index <= steps; index++) {
    const t = index / steps;
    const bend = -Math.PI / 2 + tilt * 0.6 + curve * Math.sin(t * Math.PI) * (t > 0.5 ? 1 : -0.4) + (plan.pose === 'peck' ? t * 1.7 : plan.pose === 'stretch' ? -t * 0.5 : 0) + (plan.pose === 'perch' ? -0.1 : 0);
    const next: Local = {
      x: prev.x + Math.cos(bend) * (plan.neck / steps) + (plan.neck / steps) * 0.35 * t,
      y: prev.y + Math.sin(bend) * (plan.neck / steps),
    };
    put(parts, capsule(f.P(prev), f.P(next), Math.max(0.008, (plan.head * 0.85 - t * plan.head * 0.2)) * s, Math.max(0.007, plan.head * 0.72 * s * 1) * 1), plan.tone, 'Neck');
    prev = next;
  }
  const head: Local = prev;

  // Wing.
  if (plan.spread || plan.pose === 'fly') {
    for (const side of [-1, 1]) {
      const tip: Local = { x: body.x + side * plan.body * 1.9, y: body.y - plan.depth * (side < 0 ? 1.5 : 1.9) };
      put(
        parts,
        curvePath([f.P({ x: body.x, y: body.y - plan.depth * 0.2 }), f.P({ x: body.x + side * plan.body * 0.7, y: body.y - plan.depth * 1.5 }), f.P(tip), f.P({ x: body.x + side * plan.body * 1.2, y: body.y + plan.depth * 0.2 })], true, 0.6),
        side < 0 ? plan.wing : shade(plan.wing, 0.1),
        'Wing',
      );
      put(parts, capsule(f.P({ x: body.x + side * plan.body * 0.3, y: body.y - plan.depth * 0.3 }), f.P(tip), 0.012 * s, 0.006 * s), shade(plan.accent, 0.1), 'Flight feather');
    }
  } else {
    const wt = along(tilt - 0.35, plan.body * 0.35);
    put(parts, ellipse(f.X(wt.x - plan.body * 0.12), f.Y(wt.y + plan.depth * 0.15), plan.body * 0.68 * s, plan.depth * 0.52 * s, f.A(tilt + 0.3)), plan.wing, 'Wing');
    put(parts, capsule(f.P(wt), f.P(along(tilt + 2.5, plan.body * 0.85)), plan.depth * 0.3 * s, plan.depth * 0.14 * s), shade(plan.wing, -0.1), 'Wing tip');
  }

  // Tail.
  const tailRoot = along(tilt + Math.PI, plan.body * 0.85);
  switch (plan.tail) {
    case 'fan': {
      for (let index = 0; index < 9; index++) {
        const a = Math.PI - 0.9 + (index / 8) * 1.8 + tilt;
        const tip: Local = { x: tailRoot.x + Math.cos(a) * plan.tailLen * fan * 1.6, y: tailRoot.y + Math.sin(a) * plan.tailLen * 1.4 };
        put(parts, ellipse(f.X((tailRoot.x + tip.x) / 2), f.Y((tailRoot.y + tip.y) / 2), plan.tailLen * 0.3 * s, plan.tailLen * 0.1 * s, a), index % 2 === 0 ? plan.wing : shade(plan.wing, 0.12), 'Tail feather');
        if (plan.crest === 'plume') put(parts, circle(f.X(tip.x), f.Y(tip.y), plan.tailLen * 0.14 * s), '#1f6f8a', 'Eye spot');
      }
      break;
    }
    case 'long': {
      for (const off of [-0.35, 0, 0.35]) {
        put(parts, capsule(f.P(tailRoot), f.P({ x: tailRoot.x - plan.tailLen * 1.1, y: tailRoot.y - plan.tailLen * (0.3 + off * 0.5) }), 0.02 * s, 0.008 * s), plan.wing, 'Tail');
      }
      break;
    }
    case 'racket': {
      put(parts, capsule(f.P(tailRoot), f.P({ x: tailRoot.x - plan.tailLen, y: tailRoot.y - plan.tailLen * 0.2 }), 0.018 * s, 0.006 * s), plan.wing, 'Tail');
      break;
    }
    case 'none':
      put(parts, ellipse(f.X(tailRoot.x - 0.01), f.Y(tailRoot.y), plan.body * 0.2 * s, plan.depth * 0.24 * s, f.A(tilt)), shade(plan.wing, -0.05), 'Tail');
      break;
    default:
      put(parts, curvePath([f.P(tailRoot), f.P({ x: tailRoot.x - plan.tailLen * 0.6, y: tailRoot.y - plan.tailLen * 0.1 }), f.P({ x: tailRoot.x - plan.tailLen * 1.1, y: tailRoot.y + plan.tailLen * (plan.tail === 'stiff' ? -0.1 : 0.16) }), f.P({ x: tailRoot.x - plan.tailLen * 0.5, y: tailRoot.y + plan.depth * 0.3 })], true, 0.6), plan.wing, 'Tail');
  }

  // Head, beak, eye, crest.
  const faceAngle = (plan.pose === 'peck' ? 0.7 : 0.25) + tilt * 0.4;
  put(parts, circle(f.X(head.x), f.Y(head.y), plan.head * s), plan.tone, 'Head');
  const nose = polar(head, faceAngle, plan.head * 0.9);
  switch (plan.beakKind) {
    case 'flat': {
      const tip: Local = { x: head.x + plan.beak[0] * 1.1, y: head.y + plan.beak[1] * 0.4 };
      put(parts, ellipse(f.X(tip.x), f.Y(tip.y), plan.beak[0] * 0.7 * s, plan.beak[1] * 0.85 * s, f.A(0.12)), '#e8a13c', 'Beak');
      break;
    }
    case 'hook': {
      const mid: Local = { x: head.x + plan.beak[0] * 0.8, y: head.y + plan.beak[1] * 0.2 };
      const tip: Local = { x: mid.x + plan.beak[0] * 0.12, y: mid.y + plan.beak[1] * 0.9 };
      put(parts, poly([f.P({ x: head.x + plan.head * 0.3, y: head.y - plan.beak[1] * 0.5 }), f.P(mid), f.P(tip), f.P({ x: head.x + plan.head * 0.2, y: head.y + plan.beak[1] * 0.6 })]), '#4a4640', 'Beak');
      break;
    }
    case 'filter': {
      const mid: Local = { x: head.x + plan.beak[0] * 0.75, y: head.y + plan.beak[1] * 0.4 };
      const tip: Local = { x: mid.x + plan.beak[0] * 0.25, y: mid.y + plan.beak[1] * 1.6 };
      put(parts, capsule(f.P({ x: head.x + plan.head * 0.4, y: head.y }), f.P(tip), plan.beak[1] * 0.55 * s, plan.beak[1] * 0.2 * s), '#e08a4a', 'Beak');
      break;
    }
    default: {
      const tip: Local = { x: head.x + plan.beak[0], y: head.y + plan.beak[1] * (plan.beakKind === 'needle' || plan.beakKind === 'spear' ? 0.35 : 0.7) };
      put(parts, poly([f.P({ x: head.x + plan.head * 0.2, y: head.y - plan.beak[1] * 0.7 }), f.P(tip), f.P({ x: head.x + plan.head * 0.25, y: head.y + plan.beak[1] * 0.7 })]), plan.beakKind === 'heavy' ? '#3a3a3e' : '#e8a13c', 'Beak');
    }
  }
  void nose;
  if (lum(plan.tone) < 0.32) put(parts, circle(f.X(head.x + plan.head * 0.3), f.Y(head.y - plan.head * 0.2), plan.head * 0.3 * s), shade(plan.tone, 0.82), 'Eye ring');
  put(parts, circle(f.X(head.x + plan.head * 0.3), f.Y(head.y - plan.head * 0.2), plan.head * 0.22 * s), '#20242a', 'Eye');
  put(parts, circle(f.X(head.x + plan.head * 0.36), f.Y(head.y - plan.head * 0.26), plan.head * 0.08 * s), '#fdfcf8', 'Eye glint');
  if (plan.pattern === 'face') {
    for (const side of [-1, 1]) {
      put(parts, ellipse(f.X(head.x + plan.head * 0.18), f.Y(head.y + plan.head * 0.05), plan.head * 0.62 * s, plan.head * 0.7 * s, 0), shade(plan.tone, 0.28), 'Face disc');
      void side;
    }
    put(parts, circle(f.X(head.x + plan.head * 0.2), f.Y(head.y - plan.head * 0.1), plan.head * 0.3 * s), '#20242a', 'Eye');
  } else if (plan.pattern === 'mask') {
    put(parts, ellipse(f.X(head.x + plan.head * 0.25), f.Y(head.y - plan.head * 0.15), plan.head * 0.6 * s, plan.head * 0.45 * s, f.A(0.2)), shade(plan.tone, -0.3), 'Face mark');
  } else if (plan.pattern === 'spot') {
    for (let index = 0; index < 6; index++) {
      put(parts, circle(f.X(body.x + (index % 3 - 1) * plan.body * 0.35), f.Y(body.y - plan.depth * 0.3 + Math.floor(index / 3) * plan.depth * 0.4), plan.body * 0.07 * s), plan.belly, 'Spot');
    }
  } else if (plan.pattern === 'bar') {
    for (let index = 0; index < 3; index++) {
      put(parts, capsule(f.P(along(tilt - 0.2 + index * 0.25, plan.body * 0.5)), f.P(along(tilt + 0.5 + index * 0.25, plan.body * 0.55)), 0.008 * s, 0.006 * s), plan.belly, 'Wing bar');
    }
  } else if (plan.pattern === 'tux') {
    put(parts, ellipse(f.X(body.x - plan.body * 0.1), f.Y(body.y - plan.depth * 0.3), plan.body * 0.72 * s, plan.depth * 0.55 * s, f.A(tilt)), shade(plan.tone, -0.1), 'Back');
  }
  switch (plan.crest) {
    case 'comb':
      for (let index = 0; index < 3; index++) put(parts, circle(f.X(head.x - plan.head * 0.1 + index * plan.head * 0.3), f.Y(head.y - plan.head * 1.05), plan.head * 0.22 * s), '#d24b3a', 'Comb');
      put(parts, ellipse(f.X(head.x + plan.head * 0.2), f.Y(head.y + plan.head * 0.7), plan.head * 0.22 * s, plan.head * 0.35 * s, 0), '#d24b3a', 'Wattle');
      break;
    case 'plume':
      for (let index = 0; index < 3; index++) {
        put(parts, capsule(f.P({ x: head.x, y: head.y - plan.head * 0.7 }), f.P({ x: head.x - plan.head * 0.2 + index * plan.head * 0.25, y: head.y - plan.head * 2.1 }), 0.006 * s, 0.004 * s), plan.accent, 'Crest');
        put(parts, circle(f.X(head.x - plan.head * 0.2 + index * plan.head * 0.25), f.Y(head.y - plan.head * 2.2), plan.head * 0.14 * s), plan.accent, 'Crest tip');
      }
      break;
    case 'tuft':
      for (const side of [-1, 1]) {
        put(parts, poly([f.P({ x: head.x + side * plan.head * 0.45, y: head.y - plan.head * 0.7 }), f.P({ x: head.x + side * plan.head * 0.75, y: head.y - plan.head * 1.6 }), f.P({ x: head.x + side * plan.head * 0.1, y: head.y - plan.head * 0.85 })]), shade(plan.tone, -0.15), 'Ear tuft');
      }
      break;
    case 'wattle':
      for (let index = 0; index < 3; index++) put(parts, circle(f.X(head.x - plan.head * 0.05 + index * plan.head * 0.28), f.Y(head.y - plan.head * 1.1), plan.head * 0.24 * s), '#d24b3a', 'Comb');
      put(parts, ellipse(f.X(head.x + plan.head * 0.35), f.Y(head.y + plan.head * 0.75), plan.head * 0.26 * s, plan.head * 0.45 * s, 0), '#d24b3a', 'Wattle');
      break;
    case 'snood':
      put(parts, capsule(f.P({ x: head.x + plan.head * 0.4, y: head.y - plan.head * 0.2 }), f.P({ x: head.x + plan.head * 1.5, y: head.y + plan.head * 1.4 }), 0.012 * s, 0.006 * s), '#d24b3a', 'Snood');
      break;
    default:
      break;
  }
  if (plan.key === 'owl') {
    for (const side of [-1, 1]) put(parts, circle(f.X(head.x + side * plan.head * 0.1 + plan.head * 0.2), f.Y(head.y - plan.head * 0.1), plan.head * 0.34 * s), '#f6ecd2', 'Eye ring');
  }
  for (let index = 0; index < 3; index++) {
    const a0 = tilt + 2.25 + index * 0.18;
    line(
      parts,
      curvePath([f.P(along(a0, plan.body * 0.3)), f.P(along(a0 + 0.14, plan.body * 0.75)), f.P(along(a0 + 0.2, plan.body * 1.05))], false, 0.8),
      shade(plan.accent, 0.18),
      Math.max(0.7, f.u * 0.0035),
      'Feather line',
    );
  }
}

/* ------------------------------------------------------------------- entry */

type Family = 'mammal' | 'bird';

interface Resolved {
  key: string;
  family: Family;
}

const KEYS: Array<{ test: RegExp; key: string; family: Family }> = (() => {
  const entries: Array<{ raw: string; key: string; family: Family }> = [];
  for (const key of Object.keys(MAMMALS)) entries.push({ raw: key, key, family: 'mammal' });
  for (const key of Object.keys(BIRDS)) entries.push({ raw: key, key, family: 'bird' });
  for (const [raw, key] of Object.entries(ALIAS)) {
    entries.push({ raw, key, family: key in MAMMALS ? 'mammal' : 'bird' });
  }
  entries.sort((a, b) => b.raw.length - a.raw.length);
  return entries.map((entry) => ({
    key: entry.key,
    family: entry.family,
    test: new RegExp(`(^|[^a-z])${entry.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(s|es)?([^a-z]|$)`, 'i'),
  }));
})();

/** Which animal the prompt names, if this module has a plan for it. */
export function creatureKind(prompt: string): Resolved | null {
  const text = ` ${prompt.toLowerCase().replace(/[^a-z]+/g, ' ')} `;
  for (const entry of KEYS) {
    if (entry.test.test(text)) return { key: entry.key, family: entry.family };
  }
  return null;
}

const HEAD_ONLY = /(^|[^a-z])(head|portrait|bust|close ?up|face study|headshot|profile of the head)([^a-z]|$)/i;
const FULL_BODY = /(^|[^a-z])(full ?body|whole body|standing|running|walking|in the|roaming|herd)([^a-z]|$)/i;

function mammalPose(text: string, fallback: PoseKind): PoseKind {
  for (const [test, pose] of POSE_WORDS) if (test.test(text)) return pose;
  return fallback;
}

function birdPose(text: string, plan: BirdPlan): BirdPose {
  if (/in flight|flying|soar|wings spread|mid.?air|taking off|overhead/.test(text)) return 'fly';
  if (/swimming|floating|pond|on the water|lake/.test(text)) return 'swim';
  if (/wading|shore|shallows|marsh|standing in water|riverbank|estuary/.test(text)) return 'wade';
  if (/perched|branch|tree|wire|fence/.test(text)) return 'perch';
  if (/strutting|display|courting|fanned|spread tail/.test(text)) return 'display';
  if (/pecking|eating|scratching|feeding/.test(text)) return 'peck';
  if (/stretch/.test(text)) return 'stretch';
  return plan.pose;
}

const HEAD_PART = /^(Head|Muzzle|Jaw|Nose|Ear|Eye|Horn|Antler|Tusk|Trunk|Mane|Neck|Beard|Face|Beak|Comb|Wattle|Crest|Snood|Whisker|Feather)/;

/**
 * A species-correct animal, or null when the prompt names something this table
 * does not cover so the caller can fall back to the generic subject builder.
 */
export function composeCreature(prompt: string, cx: number, cy: number, size: number, rng: Rng, plate?: string): VectorShape[] | null {
  const hit = creatureKind(prompt);
  if (!hit) return null;
  const text = prompt.toLowerCase();
  const parts: Part[] = [];
  const left = /facing left|left[- ]facing|looking left/.test(text) ? true : /facing right|right[- ]facing/.test(text) ? false : rng() < 0.42;
  const f = frameOf(cx, cy, size, left);
  if (hit.family === 'bird') {
    const plan = BIRDS[hit.key] ?? BIRDS.bird;
    plan.key = hit.key;
    plan.pose = birdPose(text, plan);
    buildBird(parts, f, plan, rng);
  } else {
    const plan: AnimalPlan = { ...(MAMMALS[hit.key] ?? MAMMALS.cat), key: hit.key };
    plan.pose = mammalPose(text, plan.pose);
    buildQuadruped(parts, f, plan, rng);
  }
  const bust = HEAD_ONLY.test(text) && !FULL_BODY.test(text);
  // A cropped neck still reaches from the skull to wherever the chest used to be, so
  // a head study that kept it drew a plank running off the bottom of the page and
  // `fit` shrank the skull around it. Every bust loses the rigged neck and gains a
  // short collar the head sits on.
  const neck = parts.find((part) => /^Neck/i.test(part.name));
  const kept = bust ? parts.filter((part) => HEAD_PART.test(part.name) && !/^Neck/i.test(part.name)) : parts;
  if (!kept.length) return null;
  if (bust && neck) {
    fit(kept, cx, cy, size);
    kept.push(collar(kept, neck, size));
  }
  fit(kept, cx, cy, size);
  const title = hit.key.charAt(0).toUpperCase() + hit.key.slice(1);
  // A pale animal on pale paper used to be rescued shape by shape, which drew a
  // contour around every muscle plane and neck segment. The whole figure moves
  // off the plate once instead, so it separates as one silhouette.
  const lift = plate ? toneShift(kept, plate) : 0;
  return kept.map((part) => ({
    d: part.d,
    fill: lift ? shade(part.fill, lift) : part.fill,
    ...(part.stroke ? { stroke: part.stroke, strokeWidth: part.strokeWidth } : {}),
    name: `${title} ${part.name.charAt(0).toLowerCase()}${part.name.slice(1)}`,
    noKeyline: true,
  }));
}

/** Number of species with a plan, for the QA report. */
export function creatureCoverage(): { mammals: number; birds: number } {
  return { mammals: Object.keys(MAMMALS).length, birds: Object.keys(BIRDS).length };
}

/** Perceptual brightness of a hex colour, 0 (ink) to 1 (paper). */
function lum(hex: string): number {
  const [r, g, b] = hexRgb(hex);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * How far the figure's main mass sits from the page behind it, as a shade
 * amount: negative pushes the animal darker on pale paper, positive lifts it
 * off a night sky. Zero means the tones already hold apart.
 */
function toneShift(parts: Part[], plate: string): number {
  const mass = parts.filter((part) => /body|torso|head|wing/i.test(part.name) && part.fill.startsWith('#'));
  if (!mass.length || !plate.startsWith('#')) return 0;
  const tones = mass.map((part) => lum(part.fill));
  const tone = tones.reduce((sum, value) => sum + value, 0) / tones.length;
  // A panda, a penguin or a husky carries its own ink against its own paper;
  // greying the whole figure to fight the background made it a different
  // animal. Only a flat-toned body needs the push.
  if (Math.max(...tones) - Math.min(...tones) > 0.3) return 0;
  const gap = tone - lum(plate);
  if (Math.abs(gap) > 0.2) return 0;
  return Math.min(0.18, (0.2 - Math.abs(gap)) * 2.2) * (gap > 0 ? -1 : 1);
}

interface Part {
  d: string;
  fill: string;
  name: string;
  /** Fine line work: whiskers, feather shafts, bristles. */
  stroke?: string;
  strokeWidth?: number;
}

interface Local {
  x: number;
  y: number;
}

const GROUND = 0;

/** Absolute-space frame: local units are fractions of the box size. */
interface Frame {
  X: (x: number) => number;
  Y: (y: number) => number;
  P: (p: Local) => Point;
  A: (a: number) => number;
  u: number;
  left: boolean;
}

function frameOf(cx: number, cy: number, u: number, left: boolean): Frame {
  const s = u / 100;
  const fx = left ? -1 : 1;
  return {
    X: (x) => cx + x * s * fx,
    Y: (y) => cy + y * s,
    P: (p) => ({ x: cx + p.x * s * fx, y: cy + p.y * s }),
    A: (a) => (left ? Math.PI - a : a),
    u,
    left,
  };
}

function put(parts: Part[], d: string, fill: string, name: string): void {
  if (d) parts.push({ d, fill, name });
}

function line(parts: Part[], d: string, colour: string, width: number, name: string): void {
  if (d) parts.push({ d, fill: 'none', stroke: colour, strokeWidth: Math.max(0.4, width), name });
}

/** Affine transform over the M/L/C/Z paths this module emits. */
function xf(d: string, sx: number, sy: number, dx: number, dy: number): string {
  let out = '';
  let i = 0;
  while (i < d.length) {
    const cmd = d[i];
    if (cmd === 'Z' || cmd === 'z') {
      out += 'Z';
      i += 1;
      continue;
    }
    if (!((cmd >= 'A' && cmd <= 'Z'))) break;
    i += 1;
    const nums: number[] = [];
    while (i < d.length && !/[A-Za-zZ]/.test(d[i])) {
      const m = /^[+-]?\d*\.?\d+(?:e[+-]?\d+)?/.exec(d.slice(i));
      if (!m) {
        i += 1;
        continue;
      }
      nums.push(Number(m[0]));
      i += m[0].length;
    }
    const map = (v: number, isX: boolean) => (isX ? v * sx + dx : v * sy + dy);
    let transformed: number[] = [];
    if (cmd === 'C') {
      transformed = nums.map((v, index) => map(v, index % 2 === 0));
    } else if (cmd === 'M' || cmd === 'L') {
      transformed = nums.map((v, index) => map(v, index % 2 === 0));
    }
    out += `${cmd}${transformed.map((v) => n(v)).join(' ')}`;
  }
  return out;
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function boundsOf(parts: Part[]): Box {
  const box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const part of parts) {
    const nums = part.d.match(/[+-]?\d*\.?\d+(?:e[+-]?\d+)?/g);
    if (!nums) continue;
    for (let index = 0; index + 1 < nums.length; index += 2) {
      const x = Number(nums[index]);
      const y = Number(nums[index + 1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      box.minX = Math.min(box.minX, x);
      box.maxX = Math.max(box.maxX, x);
      box.minY = Math.min(box.minY, y);
      box.maxY = Math.max(box.maxY, y);
    }
  }
  return box;
}

/** Centre the finished animal on the box the composer offered. */
function fit(parts: Part[], cx: number, cy: number, u: number): void {
  const box = boundsOf(parts);
  const w = Math.max(1, box.maxX - box.minX);
  const h = Math.max(1, box.maxY - box.minY);
  const s = Math.min((u * 0.98) / w, (u * 0.94) / h);
  const midX = (box.minX + box.maxX) / 2;
  const midY = (box.minY + box.maxY) / 2;
  for (const part of parts) part.d = xf(part.d, s, s, cx - midX * s, cy - midY * s);
}

/**
 * The throat a head study stands on. The rigged neck is cut out of a bust
 * because it was drawn to reach a body that is no longer in the crop; this
 * takes its colour and gives the skull something to sit on that stays inside
 * the frame.
 */
function collar(head: Part[], neck: Part, size: number): Part {
  // Whiskers, ear tips and the nose are stroked or stick far out to one side; the
  // throat belongs under the skull, so the box is read off the flesh parts only.
  const skull = head.filter((part) => /^(Head|Muzzle|Jaw|Cheek|Throat|Face)/i.test(part.name));
  const face = head.filter((part) => /^(Muzzle|Nose|Jaw)/i.test(part.name));
  const box = boundsOf(skull.length ? skull : head);
  const w = Math.max(1, box.maxX - box.minX);
  const rise = Math.min(w * 0.34, size * 0.3);
  // A bust is a head on a throat, and the throat rises at the back of the skull,
  // not under its middle: the collar leans away from whichever way the muzzle points.
  const lean = face.length ? ((box.minX + box.maxX >= boundsOf(face).minX + boundsOf(face).maxX) ? w * 0.13 : -w * 0.13) : 0;
  const midX = (box.minX + box.maxX) / 2 + lean;
  const top = box.maxY - w * 0.1;
  const halfTop = w * 0.24;
  const halfBottom = w * 0.34;
  return {
    d: `M${n(midX - halfTop)} ${n(top)}L${n(midX + halfTop)} ${n(top)}L${n(midX + halfBottom)} ${n(top + rise)}L${n(midX - halfBottom)} ${n(top + rise)}Z`,
    fill: neck.fill,
    name: 'Neck',
  };
}
