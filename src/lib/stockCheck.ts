/**
 * Technical submission rules, used by the Technical Checker.
 *
 * A contributor loses a submission to two kinds of reason. One kind is visible in
 * the file itself: too few pixels, a CMYK photo, a broken download, live text in
 * an EPS, a photograph pasted inside a "vector". The other kind is a human judge
 * noticing softness, noise, a trademark or an upscale. This module only reports the
 * first kind and says so out loud, because a checker that guesses at the second
 * teaches contributors to distrust it.
 *
 * The numbers come from each platform's own contributor documentation. Where two
 * pages of one platform disagree (Depositphotos has stated both a 3.4MP and a 3.8MP
 * floor), the lower figure is the hard rule and the higher one becomes a warning
 * band: that is the only honest way to encode a contradiction.
 *
 * Three conventions matter:
 *   - An UNKNOWN fact (a PDF hides its path count) reports as "unknown". It is
 *     never a pass, and never a failure either.
 *   - A platform with no lane for this kind of file says "not accepted", which is a
 *     different answer from "this file is bad".
 *   - Sizes are decimal MB (1,000,000 bytes), because that is how upload ceilings
 *     are written on the submission pages.
 */

import type { RasterInfo, UnknownMedia } from './stockProbe';
import { PLATFORMS, type PlatformId } from './platforms';
import { UNKNOWN, type VectorInfo } from './vectorProbe';

export type CheckState = 'pass' | 'warn' | 'fail' | 'unknown';

export interface TechCheck {
  id: string;
  /** Two words at most: this is a table row, not a paragraph. */
  label: string;
  /** What the file actually says, already unit-qualified. */
  value: string;
  state: CheckState;
  /** The rule the value was measured against, or why it could not be measured. */
  rule: string;
  /** Platforms whose rule produced this state, so the row can show their logos. */
  platforms: PlatformId[];
}

export interface PlatformFit {
  id: PlatformId;
  name: string;
  state: CheckState;
  /** Short reasons, one per rule the file breaks or cannot prove. */
  reasons: string[];
  /** Rules a reviewer applies that the header cannot prove: never a verdict. */
  notes: string[];
}

export interface StockReport {
  readable: boolean;
  kind: 'raster' | 'vector' | 'unknown';
  format: string;
  /** One line above the table: "JPEG · 3.8 MP · sRGB · 5 platforms take it". */
  headline: string;
  checks: TechCheck[];
  fit: PlatformFit[];
  /** Platforms that take the file as it stands. */
  ready: PlatformId[];
  /** Platforms that refuse it on a fact visible in the file. */
  blocked: PlatformId[];
  /** Things no header read can settle, so the verdict never over-promises. */
  caveats: string[];
}

const MB = 1_000_000;

interface RasterRule {
  /** Lower case container names accepted for still images. */
  formats: string[];
  minMP?: number;
  /** A second floor the same platform states elsewhere: warn inside the gap. */
  warnMP?: number;
  maxMP?: number;
  minEdge?: number;
  maxEdge?: number;
  minBytes?: number;
  maxBytes?: number;
  /** Alamy states its floor as uncompressed bytes, which is pixels in other clothing. */
  minRawBytes?: number;
  /** sRGB required rather than merely recommended. */
  srgb?: boolean;
  /** CMYK refused outright. */
  noCmyk?: boolean;
  /** Transparency not wanted in a photo lane. */
  noAlpha?: boolean;
  /** The platforms that actually print a DPI number in their requirements. */
  dpi?: number;
  /** A file with no profile inside it is refused rather than re-coloured. */
  requiresProfile?: boolean;
}

interface VectorRule {
  formats: string[];
  minMP?: number;
  maxMP?: number;
  maxBytes?: number;
  /** Text has to be converted to outlines. */
  outlined?: boolean;
  /** No raster image may sit inside the artwork. */
  noRaster?: boolean;
  /** CMYK vectors are accepted by some lanes and refused by others. */
  allowCmyk?: boolean;
  /** Named layers and groups, with nothing empty left behind. */
  namedLayers?: boolean;
  /** The artwork should sit at the artboard origin. */
  originAtZero?: boolean;
  /** Set when the platform takes no vector files at all. */
  none?: string;
  /** Magnific is the opposite of the rest: the lettering has to stay editable. */
  editableText?: boolean;
  /** A reviewer rule the header cannot prove, shown as an advisory line. */
  manualNote?: string;
}

export interface PlatformLanes {
  raster?: RasterRule;
  vector?: VectorRule;
  /** The shortest honest name for what this platform asks for. */
  label: string;
}

/**
 * Re-verified against each platform's own contributor pages on 2026-12-06. The
 * `manualNote` fields carry the rules that only a reviewer can apply, so the tool
 * tells a contributor about them without pretending to have checked them.
 */
export const TECH_RULES: Record<PlatformId, PlatformLanes> = {
  adobe: {
    label: 'JPEG with an sRGB profile',
    raster: { formats: ['jpeg'], minMP: 4, maxMP: 100, maxBytes: 45 * MB, srgb: true, noCmyk: true },
    vector: {
      formats: ['eps', 'ai', 'svg'], minMP: 15, maxMP: 65, maxBytes: 45 * MB, outlined: true, noRaster: true, originAtZero: true,
      manualNote: 'Adobe measures a vector on the artboard in megapixels and wants the document in RGB with the artwork at 0,0',
    },
  },
  shutterstock: {
    label: 'JPEG or flat TIFF at 4MP',
    raster: { formats: ['jpeg', 'tiff'], minMP: 4, maxMP: 150, maxBytes: 50 * MB, srgb: true, noCmyk: true, dpi: 72 },
    vector: {
      formats: ['eps'], minMP: 4, maxMP: 25, maxBytes: 100 * MB, outlined: true, noRaster: true,
      manualNote: 'Shutterstock measures the artwork bounding box rather than the artboard, and asks for EPS saved for Illustrator 8 or 10',
    },
  },
  magnific: {
    label: 'JPEG over 2000 px per side',
    raster: { formats: ['jpeg'], minEdge: 2000, maxEdge: 10000, minBytes: 0.5 * MB, maxBytes: 80 * MB, noCmyk: true, requiresProfile: true },
    vector: {
      formats: ['eps', 'ai', 'svg'], maxBytes: 80 * MB, editableText: true, noRaster: true, namedLayers: true,
      manualNote: 'Magnific wants EPS written by Illustrator CS6 or newer, colour in RGB, layers named in English and the lettering left editable',
    },
  },
  istock: {
    label: 'JPEG at 3MP or more',
    raster: { formats: ['jpeg'], minMP: 3, maxMP: 256, maxBytes: 50 * MB, noCmyk: true },
    vector: {
      formats: ['eps'], maxBytes: 50 * MB, outlined: true, noRaster: true,
      manualNote: 'iStock documents a JPEG track for vector illustrations, so an EPS file is settled by a reviewer',
    },
  },
  dreamstime: {
    label: 'JPEG at 3MP or more',
    raster: { formats: ['jpeg'], minMP: 3, maxMP: 70, noCmyk: true },
    vector: {
      formats: ['eps', 'ai', 'svg'], minMP: 3, maxMP: 70, outlined: true, noRaster: true,
      manualNote: 'Dreamstime takes the artwork as an extra file alongside a JPG, named after the item id',
    },
  },
  depositphotos: {
    label: 'JPEG at 3.4MP or more',
    raster: { formats: ['jpeg', 'png'], minMP: 3.4, warnMP: 3.8, maxBytes: 50 * MB, noCmyk: true },
    vector: {
      formats: ['eps', 'ai', 'svg'], minMP: 3.4, outlined: true, noRaster: true, namedLayers: true,
      manualNote: 'Depositphotos wants the EPS or AI zipped with a JPEG preview of the same name, and takes no AI-generated artwork',
    },
  },
  alamy: {
    label: 'RGB JPEG over 17MB uncompressed',
    raster: { formats: ['jpeg', 'tiff'], minRawBytes: 17 * MB, maxBytes: 600 * MB, noCmyk: true },
    vector: {
      formats: ['eps'], outlined: true, noRaster: true,
      manualNote: 'Alamy takes EPS only, needs a JPEG preview of the same name, and wants closed paths with no loose ends',
    },
  },
  vecteezy: {
    label: 'JPEG or PNG at 4MP',
    raster: { formats: ['jpeg', 'png'], minMP: 4, maxMP: 50, maxBytes: 50 * MB, srgb: true, noAlpha: true, dpi: 72 },
    vector: {
      formats: ['eps', 'ai', 'svg'], minMP: 3, maxMP: 25, maxBytes: 50 * MB, outlined: true, noRaster: true, namedLayers: true, allowCmyk: true,
      manualNote: 'Vecteezy asks for EPS that opens in Illustrator 10, with every element expanded and no locked layers',
    },
  },
};

/** Facts a header cannot establish, stated once per report instead of per platform. */
export const UNCHECKABLE = [
  'Sharpness, noise and compression artifacts',
  'Whether the image was upscaled from something smaller',
  'Model, property and trademark releases',
  'Titles, descriptions and keywords, which Metadata Generator writes',
];

const NAME = Object.fromEntries(PLATFORMS.map((p) => [p.id, p.name])) as Record<PlatformId, string>;
const names = (ids: PlatformId[]) => ids.map((id) => NAME[id]).join(', ');

/* ------------------------------------------------------------------ helpers */

const worst = (states: CheckState[]): CheckState => {
  if (states.includes('fail')) return 'fail';
  if (states.includes('unknown')) return 'unknown';
  if (states.includes('warn')) return 'warn';
  return 'pass';
};

const num = (value: number): number | null =>
  Number.isFinite(value) && value > 0 && value !== UNKNOWN ? value : null;

function edges(info: { width: number; height: number }) {
  const w = num(info.width);
  const h = num(info.height);
  return { w, h, long: w && h ? Math.max(w, h) : 0, short: w && h ? Math.min(w, h) : 0 };
}

const px = (w: number | null, h: number | null) =>
  w && h ? `${w.toLocaleString('en-US')} x ${h.toLocaleString('en-US')}` : 'not stated';
const mpText = (value: number | null) => (value === null ? 'not stated' : `${value.toFixed(value < 10 ? 1 : 0)} MP`);
const size = (bytes: number) => (bytes >= MB ? `${(bytes / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
/** A table that says "1 images" looks broken, and almost every row here is a count. */
const count = (value: number, word: string) => `${value.toLocaleString('en-US')} ${value === 1 ? word : `${word}s`}`;

/** Colour prose the app can show next to a profile name. */
function colourWords(profile: string): 'srgb' | 'adobe' | 'wide' | 'other' | 'none' {
  const name = profile.toLowerCase();
  if (!name) return 'none';
  if (/srgb/.test(name)) return 'srgb';
  if (/adobe rgb/.test(name)) return 'adobe';
  if (/\bp3\b|prophoto/.test(name)) return 'wide';
  return 'other';
}

/** YCbCr is how a JPEG stores RGB, so it belongs with RGB rather than with CMYK. */
function rasterColour(info: RasterInfo): 'rgb' | 'cmyk' | 'grey' | 'palette' | 'other' {
  const space = info.colourSpace.toUpperCase();
  if (/CMYK|YCCK/.test(space)) return 'cmyk';
  if (space === 'GRAYSCALE') return 'grey';
  if (space === 'PALETTE') return 'palette';
  if (/RGB|YCBCR/.test(space)) return 'rgb';
  return 'other';
}

/** The lanes that could actually receive this file, per kind. */
function rasterLanes() {
  return PLATFORMS.map((p) => ({ id: p.id, rule: TECH_RULES[p.id].raster })).filter((l) => l.rule);
}
function vectorLanes() {
  return PLATFORMS.map((p) => ({ id: p.id, rule: TECH_RULES[p.id].vector })).filter((l) => l.rule && !l.rule.none);
}

/* ------------------------------------------------------------------ raster */

function rasterChecks(info: RasterInfo, bytes: number): TechCheck[] {
  const checks: TechCheck[] = [];
  const lanes = rasterLanes() as { id: PlatformId; rule: RasterRule }[];
  const forFormat = lanes.filter((l) => l.rule.formats.includes(info.format));
  const takers = forFormat.map((l) => l.id);
  const { w, h, long, short } = edges(info);
  const pixels = w && h ? (w * h) / 1e6 : null;
  const colour = rasterColour(info);
  const profile = colourWords(info.profile);

  checks.push({
    id: 'container',
    label: 'File type',
    value: `${info.format.toUpperCase()} · ${size(bytes)}`,
    state: takers.length ? 'pass' : 'fail',
    rule: takers.length
      ? `${count(takers.length, 'platform')} take ${info.format.toUpperCase()} for photos`
      : 'no supported platform takes this container for photos',
    platforms: takers.length ? takers : lanes.map((l) => l.id),
  });

  checks.push({
    id: 'integrity',
    label: 'Completeness',
    value: info.truncated ? 'ends early' : 'complete',
    state: info.truncated ? 'fail' : 'pass',
    rule: info.truncated
      ? 'the file stops before its own end marker, so a reviewer opens a broken image'
      : 'the container closes where it says it should',
    platforms: takers,
  });

  const floors = lanes.filter((l) => l.rule.minMP || l.rule.minEdge || l.rule.minRawBytes);
  const under = floors.filter((l) => (l.rule.minMP && pixels !== null && pixels < l.rule.minMP)
    || (l.rule.minEdge && short && short < l.rule.minEdge)
    || (l.rule.minRawBytes && pixels !== null && pixels * 3 * MB < l.rule.minRawBytes));
  const gap = floors.filter((l) => l.rule.warnMP && pixels !== null && pixels >= (l.rule.minMP ?? 0) && pixels < l.rule.warnMP);
  const floorText = (rule: RasterRule) => (rule.minMP ? `${rule.minMP}MP` : rule.minEdge ? `${rule.minEdge}px on the short edge` : `${Math.round((rule.minRawBytes ?? 0) / MB)}MB uncompressed`);
  checks.push({
    id: 'resolution',
    label: 'Resolution',
    value: `${mpText(pixels)} · ${px(w, h)}`,
    state: pixels === null ? 'unknown' : under.length ? 'fail' : gap.length ? 'warn' : floors.length ? 'pass' : 'unknown',
    rule: pixels === null
      ? 'the pixel size is not readable, so no floor can be measured'
      : under.length
        ? `under the floor stated by ${under.map((l) => `${NAME[l.id]} (${floorText(l.rule)})`).join(', ')}`
        : gap.length
          ? `clears the ${floorText(gap[0].rule)} rule, though another page of ${NAME[gap[0].id]} states ${gap[0].rule.warnMP}MP`
          : 'clears every stated pixel floor',
    platforms: floors.map((l) => l.id),
  });

  const ceilings = lanes.filter((l) => l.rule.maxMP || l.rule.maxEdge || l.rule.maxBytes);
  const over = ceilings.filter((l) => (l.rule.maxMP && pixels && pixels > l.rule.maxMP)
    || (l.rule.maxEdge && long > l.rule.maxEdge)
    || (l.rule.maxBytes && bytes > l.rule.maxBytes));
  checks.push({
    id: 'ceiling',
    label: 'Upper limits',
    value: over.length ? names(over.map((l) => l.id)) : 'within limits',
    state: pixels === null && !long ? 'unknown' : over.length ? 'fail' : 'pass',
    rule: over.length
      ? over.map((l) => `${NAME[l.id]}: ${l.rule.maxMP ? `${l.rule.maxMP}MP ` : ''}${l.rule.maxEdge ? `${l.rule.maxEdge}px edge ` : ''}${l.rule.maxBytes ? `${Math.round(l.rule.maxBytes / MB)}MB` : ''}`.trim()).join(' · ')
      : 'under every stated megapixel, edge and upload-size ceiling',
    platforms: over.map((l) => l.id),
  });

  const cmykLanes = lanes.filter((l) => l.rule.noCmyk).map((l) => l.id);
  checks.push({
    id: 'colour',
    label: 'Colour mode',
    value: info.colourSpace || 'not stated',
    state: colour === 'cmyk' ? (cmykLanes.length ? 'fail' : 'warn') : colour === 'other' ? 'unknown' : 'pass',
    rule: colour === 'cmyk'
      ? 'a CMYK photo is refused: convert to RGB before upload'
      : colour === 'grey'
        ? 'a grayscale photo is fine where the platform takes black and white'
        : 'screen colour, which is what a photo lane expects',
    platforms: colour === 'cmyk' ? cmykLanes : takers,
  });

  const srgbLanes = lanes.filter((l) => l.rule.srgb).map((l) => l.id);
  const profileLanes = lanes.filter((l) => l.rule.requiresProfile).map((l) => l.id);
  checks.push({
    id: 'profile',
    label: 'Colour profile',
    value: info.icc ? info.profile || 'embedded, name not readable' : 'none embedded',
    state: info.icc ? (profile === 'srgb' ? 'pass' : 'warn') : profileLanes.length ? 'fail' : srgbLanes.length ? 'warn' : 'unknown',
    rule: info.icc
      ? profile === 'srgb'
        ? 'sRGB is the profile the sRGB-only platforms require'
        : `${names(srgbLanes.length ? srgbLanes : profileLanes)} re-colour a ${info.profile || 'non-sRGB'} file at ingest`
      : profileLanes.length
        ? `${names(profileLanes)} refuse a file with no profile inside it`
        : 'no ICC profile is embedded, so each viewer decides the colour',
    platforms: srgbLanes,
  });

  checks.push({
    id: 'depth',
    label: 'Bit depth',
    value: info.bitDepth > 0 ? `${info.bitDepth}-bit` : 'not stated',
    state: info.bitDepth > 16 ? 'fail' : info.bitDepth === 16 ? 'warn' : info.bitDepth > 0 ? 'pass' : 'unknown',
    rule: info.bitDepth === 16
      ? 'platforms flatten 16-bit to 8-bit, so banding appears after their conversion'
      : '8-bit per channel is what a photo lane expects',
    platforms: takers,
  });

  const dpiLanes = lanes.filter((l) => l.rule.dpi);
  checks.push({
    id: 'dpi',
    label: 'Density tag',
    value: info.dpi ? `${info.dpi} dpi` : 'not stated',
    state: info.dpi ? 'pass' : 'unknown',
    rule: dpiLanes.length
      ? `${names(dpiLanes.map((l) => l.id))} state ${Array.from(new Set(dpiLanes.map((l) => l.rule.dpi))).join(' or ')} dpi; the rest work from pixels alone`
      : 'no platform that takes this container states a density requirement',
    platforms: dpiLanes.map((l) => l.id),
  });

  const alphaLanes = lanes.filter((l) => l.rule.noAlpha).map((l) => l.id);
  checks.push({
    id: 'alpha',
    label: 'Transparency',
    value: info.alpha ? 'present' : 'none',
    state: info.alpha ? (alphaLanes.length ? 'warn' : 'pass') : 'pass',
    rule: info.alpha
      ? 'a JPEG export cannot hold transparency, so the background is dropped on conversion'
      : 'nothing transparent to lose in conversion',
    platforms: info.alpha ? alphaLanes : [],
  });

  checks.push({
    id: 'motion',
    label: 'Animation',
    value: info.animated ? 'animated' : 'still',
    state: info.animated ? 'fail' : 'pass',
    rule: info.animated
      ? 'still-image lanes refuse animated files; Motion Generator exports MP4 for the video lanes'
      : 'a single frame, which is what a photo lane expects',
    platforms: takers,
  });

  checks.push({
    id: 'orientation',
    label: 'Orientation',
    value: info.orientation > 1 ? `rotated (${info.orientation})` : 'as captured',
    state: info.orientation > 1 ? 'warn' : 'pass',
    rule: info.orientation > 1
      ? 'an EXIF rotation flag can display sideways in a review queue: bake the rotation in'
      : 'the pixel grid is the way it displays',
    platforms: takers,
  });

  const embedded = [info.embedded.exif && 'EXIF', info.embedded.iptc && 'IPTC', info.embedded.xmp && 'XMP'].filter(Boolean).join(', ');
  checks.push({
    id: 'metadata',
    label: 'Metadata',
    value: embedded || 'none embedded',
    state: embedded ? 'warn' : 'unknown',
    rule: embedded
      ? `${embedded} travels with this file: camera model, GPS and owner names are stripped by some platforms and not by others`
      : 'no metadata blocks were found in the header',
    platforms: [],
  });

  return checks;
}

/* ------------------------------------------------------------------ vector */

function vectorChecks(info: VectorInfo, bytes: number): TechCheck[] {
  const checks: TechCheck[] = [];
  const lanes = vectorLanes() as { id: PlatformId; rule: VectorRule }[];
  const noVector = PLATFORMS.map((p) => ({ id: p.id, rule: TECH_RULES[p.id].vector }))
    .filter((l) => !l.rule || Boolean(l.rule.none)).map((l) => l.id);
  const forFormat = lanes.filter((l) => l.rule.formats.includes(info.format));
  const takers = forFormat.map((l) => l.id);
  const { w, h } = edges(info);
  const pixels = w && h ? (w * h) / 1e6 : null;
  const known = (value: number) => value !== UNKNOWN;
  const asks = (pick: (rule: VectorRule) => boolean | undefined) => lanes.filter((l) => pick(l.rule)).map((l) => l.id);

  checks.push({
    id: 'container',
    label: 'File type',
    value: `${info.format.toUpperCase()} · ${size(bytes)}`,
    state: takers.length ? 'pass' : 'fail',
    rule: takers.length
      ? `${count(takers.length, 'platform')} take ${info.format.toUpperCase()} artwork${noVector.length ? `; ${names(noVector)} take no vector files` : ''}`
      : 'no supported vector lane takes this container',
    platforms: takers.length ? takers : lanes.map((l) => l.id),
  });

  checks.push({
    id: 'integrity',
    label: 'Completeness',
    value: info.truncated ? 'ends early' : 'complete',
    state: info.truncated ? 'fail' : 'pass',
    rule: info.truncated
      ? 'the file stops before its end marker, so an editor may refuse to open it'
      : 'the container closes where it says it should',
    platforms: takers,
  });

  const floors = forFormat.filter((l) => l.rule.minMP);
  checks.push({
    id: 'artboard',
    label: 'Artboard',
    value: `${px(w, h)}${info.unit ? ` ${info.unit}` : ''}`,
    state: pixels === null ? 'unknown' : floors.some((l) => pixels < l.rule.minMP!) ? 'fail' : floors.length ? 'pass' : 'unknown',
    rule: pixels === null
      ? `${info.container} does not state a box this probe can read`
      : floors.some((l) => pixels < l.rule.minMP!)
        ? `under the artboard floor of ${names(floors.filter((l) => pixels < l.rule.minMP!).map((l) => l.id))} (${Math.min(...floors.filter((l) => pixels < l.rule.minMP!).map((l) => l.rule.minMP!))}MP)`
        : floors.length
          ? 'clears the megapixel floor measured on the artwork box'
          : 'no platform states a box floor for this container',
    platforms: floors.map((l) => l.id),
  });

  const ceilings = forFormat.filter((l) => l.rule.maxMP || l.rule.maxBytes);
  const over = ceilings.filter((l) => (l.rule.maxMP && pixels && pixels > l.rule.maxMP) || (l.rule.maxBytes && bytes > l.rule.maxBytes));
  checks.push({
    id: 'ceiling',
    label: 'Upper limits',
    value: over.length ? names(over.map((l) => l.id)) : 'within limits',
    state: pixels === null ? 'unknown' : over.length ? 'fail' : 'pass',
    rule: over.length
      ? over.map((l) => `${NAME[l.id]}: ${l.rule.maxMP ? `${l.rule.maxMP}MP ` : ''}${l.rule.maxBytes ? `${Math.round(l.rule.maxBytes / MB)}MB` : ''}`.trim()).join(', ')
      : pixels === null ? 'no box is stated, so no ceiling can be measured' : 'under every stated megapixel and size ceiling',
    platforms: over.map((l) => l.id),
  });

  checks.push({
    id: 'paths',
    label: 'Paths',
    value: known(info.paths) ? count(info.paths, 'drawn path') : 'not readable',
    state: !known(info.paths) ? 'unknown' : info.paths === 0 ? 'fail' : 'pass',
    rule: !known(info.paths)
      ? `${info.format.toUpperCase()} keeps its paths in a compressed stream, so this probe will not guess at them`
      : info.paths === 0
        ? 'the file has no path content at all'
        : `${count(info.anchors, 'anchor point')} across ${count(info.subpaths, 'subpath')}`,
    platforms: [],
  });

  const tidyLanes = asks((r) => r.namedLayers);
  checks.push({
    id: 'dust',
    label: 'Stray paths',
    value: known(info.emptyPaths) ? (info.emptyPaths ? `${count(info.emptyPaths, 'empty path')}` : 'none empty') : 'not readable',
    state: !known(info.emptyPaths) ? 'unknown' : info.emptyPaths > 0 ? 'warn' : 'pass',
    rule: known(info.emptyPaths) && info.emptyPaths > 0
      ? 'paths with no anchor are the dust a buyer clicks into by accident'
      : known(info.emptyPaths)
        ? 'nothing empty left behind'
        : 'the container does not expose a path bounding box',
    platforms: known(info.emptyPaths) && info.emptyPaths > 0 ? tidyLanes : [],
  });

  const outlineLanes = asks((r) => r.outlined);
  const editableLanes = asks((r) => r.editableText);
  checks.push({
    id: 'text',
    label: 'Live text',
    value: known(info.text) ? (info.text ? count(info.text, 'text object') : 'none') : 'not readable',
    state: !known(info.text) ? 'unknown' : info.text > 0 ? (outlineLanes.length ? 'fail' : 'warn') : 'pass',
    rule: !known(info.text)
      ? 'the text operators sit inside a compressed stream'
      : info.text > 0
        ? `${names(outlineLanes)} require outlines, because the buyer may not own the font${editableLanes.length ? `; ${names(editableLanes)} prefer live text` : ''}`
        : editableLanes.length
          ? `${names(editableLanes)} would rather edit the lettering, so outlined type costs a sale there`
          : 'no font has to travel with the file',
    platforms: info.text > 0 ? outlineLanes : [],
  });

  const flatLanes = asks((r) => r.noRaster);
  checks.push({
    id: 'raster-inside',
    label: 'Embedded raster',
    value: known(info.images) ? count(info.images, 'image') : 'not readable',
    state: !known(info.images) ? 'unknown' : info.images > 0 ? (flatLanes.length ? 'fail' : 'warn') : 'pass',
    rule: !known(info.images)
      ? 'image objects sit inside a compressed stream'
      : info.images > 0
        ? `${names(flatLanes) || 'vector lanes'} refuse artwork with a photograph glued inside it`
        : 'every mark is geometry',
    platforms: info.images > 0 ? flatLanes : [],
  });

  checks.push({
    id: 'organisation',
    label: 'Layers',
    value: known(info.layers) ? `${count(info.layers, 'layer')}, ${known(info.named) ? `${count(info.named, 'name')}` : 'naming not readable'}` : 'not readable',
    state: !known(info.layers) ? 'unknown' : info.layers === 0 ? 'warn' : 'pass',
    rule: known(info.layers) && info.layers > 0
      ? 'a buyer edits by layer, so names decide whether they can find anything'
      : 'one flat object: part of it cannot be edited without ungrouping',
    platforms: tidyLanes,
  });

  checks.push({
    id: 'external',
    label: 'Dependencies',
    value: info.scripts || info.external
      ? `${count(info.scripts, 'script')}${info.external ? ` · ${count(info.external, 'linked file')}` : ''}`
      : 'self-contained',
    state: info.scripts > 0 || info.external > 0 ? 'fail' : 'pass',
    rule: info.scripts > 0 || info.external > 0
      ? 'a script or a linked asset means the file does not render on its own'
      : 'nothing outside the file is needed to draw it',
    platforms: [],
  });

  const originLanes = asks((r) => r.originAtZero);
  if (originLanes.length) {
    checks.push({
      id: 'origin',
      label: 'Artboard origin',
      value: info.offsetOrigin ? 'offset from the corner' : 'at the origin',
      state: info.offsetOrigin ? 'warn' : 'pass',
      rule: info.offsetOrigin
        ? `${names(originLanes)} expect the artwork at the top-left of the artboard`
        : 'the artwork starts where the box starts',
      platforms: originLanes,
    });
  }

  checks.push({
    id: 'colour',
    label: 'Colour mode',
    value: info.colourMode === 'unknown' ? 'not stated' : info.colourMode.toUpperCase(),
    state: info.colourMode === 'unknown'
      ? 'unknown'
      : info.colourMode === 'cmyk' || info.colourMode === 'mixed'
        ? (asks((r) => !r.allowCmyk).length ? 'warn' : 'pass')
        : 'pass',
    rule: info.colourMode === 'unknown'
      ? 'the file sets no colour operators this probe can see'
      : info.colourMode === 'rgb'
        ? 'RGB artwork opens cleanly in every editor'
        : `${info.paintOps === UNKNOWN ? 'several colour operations' : `${count(info.paintOps, 'colour operation')}`} ${info.paintOps === 1 ? 'sits' : 'sit'} in a print space, which screen buyers see shifted`,
    platforms: asks((r) => !r.allowCmyk),
  });

  checks.push({
    id: 'container-claim',
    label: 'Header says',
    value: info.container,
    state: 'pass',
    rule: 'what the file calls itself, which is not always what the extension says',
    platforms: [],
  });

  return checks;
}

/* ---------------------------------------------------------------- platform */

function fitPlatform(id: PlatformId, kind: 'raster' | 'vector', info: RasterInfo | VectorInfo, bytes: number): PlatformFit {
  const lanes = TECH_RULES[id];
  const reasons: string[] = [];
  const rule = (kind === 'raster' ? lanes.raster : lanes.vector) as RasterRule | VectorRule | undefined;
  const name = NAME[id];
  if (!rule) return { id, name, state: 'fail', reasons: [`no ${kind === 'raster' ? 'photo' : 'vector'} lane for this file`], notes: [] };
  if ('none' in rule && rule.none) return { id, name, state: 'fail', reasons: [`${name} ${rule.none}`], notes: [] };
  if (!rule.formats.includes(info.format)) {
    return { id, name, state: 'fail', reasons: [`${name} takes ${rule.formats.map((f) => f.toUpperCase()).join(' or ')} in this lane`], notes: [] };
  }

  const pixelRule = rule as RasterRule & VectorRule;
  const notes = pixelRule.manualNote ? [pixelRule.manualNote] : [];
  const states: CheckState[] = [];
  const dims = edges(info);
  const pixels = dims.w && dims.h ? (dims.w * dims.h) / 1e6 : null;

  if (info.truncated) { states.push('fail'); reasons.push('the file ends before its own end marker'); }
  if (pixelRule.minMP) {
    if (pixels === null) states.push('unknown');
    else if (pixels < pixelRule.minMP) { states.push('fail'); reasons.push(`${pixels.toFixed(1)}MP is under the ${pixelRule.minMP}MP floor`); }
    else states.push('pass');
  }
  if (pixelRule.warnMP && pixels !== null && pixels >= (pixelRule.minMP ?? 0) && pixels < pixelRule.warnMP) {
    states.push('warn');
    reasons.push(`over ${pixelRule.minMP ?? pixelRule.warnMP}MP but inside the gap where another page states ${pixelRule.warnMP}MP`);
  }
  if (pixelRule.minEdge) {
    if (!dims.short) states.push('unknown');
    else if (dims.short < pixelRule.minEdge) { states.push('fail'); reasons.push(`${dims.short}px on the short edge is under ${pixelRule.minEdge}px`); }
    else states.push('pass');
  }
  if (pixelRule.maxEdge && dims.long > pixelRule.maxEdge) { states.push('fail'); reasons.push(`${dims.long}px is over the ${pixelRule.maxEdge}px edge ceiling`); }
  if (pixelRule.minRawBytes) {
    if (pixels === null) states.push('unknown');
    else if (pixels * 3 * MB < pixelRule.minRawBytes) { states.push('fail'); reasons.push(`under ${Math.round(pixelRule.minRawBytes / MB)}MB when drawn uncompressed, the way this platform states its floor`); }
    else states.push('pass');
  }
  if (pixelRule.maxMP && pixels && pixels > pixelRule.maxMP) { states.push('fail'); reasons.push(`${pixels.toFixed(0)}MP is over the ${pixelRule.maxMP}MP ceiling`); }
  if (pixelRule.maxBytes && bytes > pixelRule.maxBytes) { states.push('fail'); reasons.push(`${size(bytes)} is over the ${Math.round(pixelRule.maxBytes / MB)}MB upload ceiling`); }
  if (pixelRule.minBytes && bytes < pixelRule.minBytes) { states.push('fail'); reasons.push(`${size(bytes)} is under the ${size(pixelRule.minBytes)} floor`); }

  if (kind === 'raster') {
    const raster = info as RasterInfo;
    const colour = rasterColour(raster);
    if (pixelRule.noCmyk && colour === 'cmyk') { states.push('fail'); reasons.push('a CMYK photo is refused'); }
    if (pixelRule.requiresProfile && !raster.icc) { states.push('fail'); reasons.push('this platform refuses a file with no colour profile inside it'); }
    if (pixelRule.srgb && colourWords(raster.profile) !== 'srgb') {
      states.push('warn');
      reasons.push(raster.icc ? `the embedded profile is ${raster.profile || 'not sRGB'}, which is re-coloured at ingest` : 'no sRGB profile is embedded');
    }
    if (pixelRule.noAlpha && raster.alpha) { states.push('warn'); reasons.push('transparency is dropped when the file is converted'); }
    if (pixelRule.dpi && !raster.dpi) notes.push(`${name} mentions ${pixelRule.dpi} dpi, although pixels decide acceptance`); else if (pixelRule.dpi && raster.dpi !== pixelRule.dpi) notes.push(`${raster.dpi} dpi where ${name} mentions ${pixelRule.dpi}, although pixels decide acceptance`);
    if (raster.animated) { states.push('fail'); reasons.push('animated files are not a still image'); }
    if (raster.bitDepth === 16) { states.push('warn'); reasons.push('16-bit is converted down at upload'); }
    if (raster.orientation > 1) { states.push('warn'); reasons.push('an EXIF rotation flag can display sideways in a review queue'); }
  } else {
    const vector = info as VectorInfo;
    if (pixelRule.editableText && vector.text === 0) notes.push('lettering is already outlined, and this platform prefers editable text');
    if (pixelRule.outlined && vector.text !== UNKNOWN && vector.text > 0) { states.push('fail'); reasons.push('text must be converted to outlines'); }
    if (pixelRule.outlined && vector.text === UNKNOWN) states.push('unknown');
    if (pixelRule.noRaster && vector.images !== UNKNOWN && vector.images > 0) { states.push('fail'); reasons.push(`${vector.images} raster image${vector.images === 1 ? '' : 's'} inside the artwork`); }
    if (pixelRule.noRaster && vector.images === UNKNOWN) states.push('unknown');
    if (pixelRule.namedLayers && vector.layers !== UNKNOWN && vector.layers === 0) { states.push('warn'); reasons.push('one ungrouped layer, which is harder to edit'); }
    if (pixelRule.originAtZero && vector.offsetOrigin) { states.push('warn'); reasons.push('the artwork sits off the artboard origin'); }
    if (!pixelRule.allowCmyk && (vector.colourMode === 'cmyk' || vector.colourMode === 'mixed')) { states.push('warn'); reasons.push(vector.colourMode === 'mixed' ? 'colour values mix in a print space' : 'the colour operators are print-space, which screen buyers see shifted'); }
    if (vector.scripts > 0 || vector.external > 0) { states.push('fail'); reasons.push('the file depends on a script or a linked asset'); }
    if (vector.paths === 0) { states.push('fail'); reasons.push('no path content'); }
    if (vector.paths === UNKNOWN) states.push('unknown');
  }

  return { id, name, state: worst(states), reasons, notes };
}

/* ------------------------------------------------------------------ report */

/** Turns one probe reading into a verdict table. */
export function stockReport(info: RasterInfo | VectorInfo | UnknownMedia, bytes: number, name = ''): StockReport {
  if (info.kind === 'unknown') {
    return {
      readable: false,
      kind: 'unknown',
      format: 'unknown',
      headline: `${name || 'This file'} is not a picture or an artwork file we can read`,
      checks: [{
        id: 'container',
        label: 'File type',
        value: size(bytes),
        state: 'fail',
        rule: `the header reads ${info.signature}, which is not a supported image or artwork container`,
        platforms: [],
      }],
      fit: [],
      ready: [],
      blocked: [],
      caveats: UNCHECKABLE,
    };
  }

  const kind = info.kind;
  const checks = kind === 'raster' ? rasterChecks(info as RasterInfo, bytes) : vectorChecks(info as VectorInfo, bytes);
  const fit = PLATFORMS.map((p) => fitPlatform(p.id, kind, info, bytes));
  const ready = fit.filter((f) => f.state === 'pass').map((f) => f.id);
  const blocked = fit.filter((f) => f.state === 'fail').map((f) => f.id);
  const dims = edges(info);
  const lead = checks.find((c) => c.id === 'resolution') ?? checks.find((c) => c.id === 'artboard');
  const colour = kind === 'raster' ? ((info as RasterInfo).profile || (info as RasterInfo).colourSpace) : (info as VectorInfo).colourMode;
  const flagged = fit.length - ready.length - blocked.length;
  const tally = blocked.length
    ? `${ready.length} of ${fit.length} platforms take it`
    : flagged
      ? `${ready.length} clean, ${flagged} flagged, ${fit.length - ready.length - flagged} refused`
      : `all ${fit.length} platforms take it`;
  const headline = [
    info.format.toUpperCase(),
    lead && lead.value !== 'not stated' ? lead.value.split(' · ')[0] : px(dims.w, dims.h),
    colour && colour !== 'unknown' ? colour : '',
    tally,
  ].filter(Boolean).join(' · ');

  return { readable: true, kind, format: info.format, headline, checks, fit, ready, blocked, caveats: UNCHECKABLE };
}

/** The advisory lines for the platforms that otherwise take the file. */
export function fitNotes(report: StockReport): { id: PlatformId; name: string; notes: string[] }[] {
  return report.fit.filter((f) => f.notes.length).map((f) => ({ id: f.id, name: f.name, notes: f.notes }));
}

/** Platforms whose only complaint is a fact the probe could not see. */
export function needsManual(report: StockReport): PlatformId[] {
  return report.fit.filter((f) => f.state === 'unknown').map((f) => f.id);
}
