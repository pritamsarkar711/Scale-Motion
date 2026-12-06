#!/usr/bin/env node
/**
 * Loop-seam and seeded-structure tests for the generative engines.
 *
 * The Motion Generator is sold as "Seamless loops", so the frame just before
 * the wrap has to meet the first frame the way any two adjacent frames do.
 * There are no pixels in Node, so every canvas call is replayed through a
 * stub that resolves the live transform: two frames that put the same marks in
 * the same device positions with the same paints *are* the same picture,
 * however the drawing code arrived there. A partial turn, a noise walk that
 * restarts, or a scan line that teleports all show up as a mismatch.
 *
 * Marks are compared as a bag, not a sequence, because a figure with
 * rotational symmetry hands the same marks to different loop indices every
 * frame, and marks outside the canvas are dropped: a beam that has swept off
 * the right edge and one that has not yet entered from the left paint nothing.
 * The paint order itself stays sequence-checked, which is what catches
 * translucent petals swapping z-index at the wrap.
 *
 * Stripping the paint out of the same fingerprint answers the other question a
 * contributor asks: does a new seed draw a new design, or the same design in a
 * new palette? Marketplaces reject the second one as similar content.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const dir = await mkdtemp(join(tmpdir(), 'sm-loop-'));
const outfile = join(dir, 'loop.mjs');

const failures = [];
const check = (name, condition, detail = '') => {
  if (condition) console.log(`  ✓ ${name}`);
  else {
    console.error(`  ✗ ${name}${detail ? `: ${detail}` : ''}`);
    failures.push(name);
  }
};

const TAU = Math.PI * 2;
const PAINT = new Set(['fill', 'stroke']);
const PAINT_KEYS = [
  'fillStyle',
  'strokeStyle',
  'lineWidth',
  'globalAlpha',
  'font',
  'textAlign',
  'textBaseline',
  'lineCap',
  'lineJoin',
  'globalCompositeOperation',
  'shadowBlur',
  'shadowColor',
];

/**
 * Replay one draw call in device space.
 *
 * `ops` is the call sequence (structure and paint order), `marks` is what
 * actually lands on the canvas: every geometry call paired with the paint that
 * renders it. Keeping colour next to position matters — a set of ripple rings
 * that keeps its radii while each ring's colour moves to the next radius is the
 * same bag of circles and the same bag of strokes, but a different picture.
 */
function fingerprint(draw) {
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const ops = [];
  const marks = [];
  let path = [];
  const paint = { fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, globalAlpha: 1 };
  let gradient = 0;
  const SHAPE = new Set(['moveTo', 'lineTo', 'quadTo', 'curveTo', 'arcTo', 'arc', 'ellipse', 'rect', 'roundRect']);
  const tp = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const scaleOf = () => Math.hypot(m[0], m[1]) || 1;
  const rotOf = () => Math.atan2(m[1], m[0]);
  const mul = (a, b) => [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];

  function alpha(state) {
    const a = Number(state.globalAlpha);
    return Number.isFinite(a) ? a : 1;
  }

  function styleText(value) {
    return value && typeof value === 'object' ? String(value.__gradient) : String(value);
  }

  function colourAlpha(colour) {
    const fn = /^(?:rgba?|hsla?)\(([^)]*)\)/i.exec(colour.trim());
    if (fn) {
      const parts = fn[1].split(/[,\s/]+/).filter(Boolean);
      return parts.length >= 4 ? Number(parts[3]) || 0 : 1;
    }
    const hex8 = /^#([0-9a-f]{8})$/i.exec(colour.trim());
    if (hex8) return parseInt(hex8[1].slice(6, 8), 16) / 255;
    return 1;
  }

  /** How much paint a style lays down. A ramp that fades to nothing at both ends
   *  paints no pixels, so where it sits is not part of the picture. */
  function styleAlpha(style) {
    if (!style) return 1;
    if (typeof style === 'object') {
      const stops = style.__stops || [];
      if (!stops.length) return 1;
      return Math.max(...stops.map(colourAlpha));
    }
    return colourAlpha(String(style));
  }

  function colourNumbers(colour) {
    const text = colour.trim();
    const fn = /^(?:rgba?|hsla?)\(([^)]*)\)/i.exec(text);
    if (fn) {
      const parts = fn[1].split(/[,\s/]+/).filter(Boolean).map(Number);
      if (parts.length >= 3) return [parts[0], parts[1], parts[2], parts.length >= 4 ? parts[3] : 1];
    }
    const hex4 = /^#([0-9a-f])([0-9a-f])([0-9a-f])([0-9a-f])?$/i.exec(text);
    if (hex4) return [parseInt(hex4[1], 16) * 17, parseInt(hex4[2], 16) * 17, parseInt(hex4[3], 16) * 17, hex4[4] ? parseInt(hex4[4], 16) * 17 / 255 : 1];
    const hex8 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i.exec(text);
    if (hex8) return [parseInt(hex8[1], 16), parseInt(hex8[2], 16), parseInt(hex8[3], 16), hex8[4] ? parseInt(hex8[4], 16) / 255 : 1];
    return [hash(text), 0, 0, 1];
  }

  /** Paint as numbers, so a ripple whose opacity differs by the ninth decimal
   *  from float noise is still the same colour. A ramp has no components to
   *  read, so its identity is its label plus its device-space endpoints. */
  function styleNumbers(style) {
    if (style && typeof style === 'object') {
      const ramp = style.__nums || [];
      const rampKinds = style.__kinds || ramp.map(() => 0);
      return { nums: [hash(styleText(style)), ...ramp], kinds: [2, ...rampKinds] };
    }
    return { nums: colourNumbers(String(style)), kinds: [2, 2, 2, 2] };
  }

  function paintIdentity(styleKey) {
    const style = paint[styleKey];
    const strength = alpha(paint) * styleAlpha(style);
    const colour = styleNumbers(style);
    return {
      visible: Number.isFinite(strength) && strength > 0.001,
      style: styleText(style),
      nums: [
        strength,
        ...colour.nums,
        (Number(paint.lineWidth) || 1) * scaleOf(),
        hash(String(paint.globalCompositeOperation || 'source-over')),
        hash(String(paint.font || '') + '|' + String(paint.lineCap || '') + '|' + String(paint.lineJoin || '')),
      ],
      kinds: [2, ...colour.kinds, 0, 2, 2],
    };
  }

  const withPaint = (entry, pi) => ({
    label: entry.label,
    nums: entry.nums.concat(pi.nums),
    kinds: entry.kinds.concat(pi.kinds),
    geoLen: entry.nums.length,
    visible: pi.visible,
    style: pi.style,
  });

  function op(label, nums, kinds) {
    const entry = { label, nums, kinds: kinds || [], visible: true };
    ops.push(entry);
    if (SHAPE.has(label)) path.push(entry);
    return entry;
  }

  function paintOp(label, styleKey) {
    const pi = paintIdentity(styleKey);
    ops.push({ label, nums: pi.nums, kinds: pi.kinds, visible: pi.visible, style: pi.style });
    return pi;
  }

  /** A fill or stroke paints the whole path built so far, and the path survives
   *  until the next beginPath because the engines stroke a shape they filled. */
  function paintShape(label, styleKey) {
    const pi = paintOp(label, styleKey);
    for (const entry of path) marks.push(withPaint(entry, pi));
  }

  function paintBox(label, nums, kinds, styleKey) {
    const entry = { label, nums, kinds, visible: true };
    ops.push(entry);
    marks.push(withPaint(entry, paintIdentity(styleKey)));
  }

  function makeGradient(kind, nums, kinds) {
    gradient += 1;
    const label = `grad:${kind}#${gradient}`;
    ops.push({ label, nums, kinds, visible: true });
    return {
      __gradient: label,
      __nums: nums,
      __kinds: kinds,
      __stops: [],
      addColorStop(offset, color) {
        this.__stops.push(String(color));
        ops.push({ label: label + ':stop', nums: [offset, hash(String(color))], kinds: [2, 2], visible: true });
      },
    };
  }

  const ctx = {
    canvas: { width: 480, height: 270 },
    save() {
      stack.push([m, { ...paint }, path.length]);
    },
    restore() {
      const top = stack.pop();
      if (top) {
        m = top[0];
        for (const key of PAINT_KEYS) paint[key] = top[1][key];
      }
    },
    beginPath() {
      path = [];
    },
    closePath() {
      op('close', [], []);
    },
    moveTo(x, y) {
      op('moveTo', tp(x, y), []);
    },
    lineTo(x, y) {
      op('lineTo', tp(x, y), []);
    },
    quadraticCurveTo(cx, cy, x, y) {
      op('quadTo', [...tp(cx, cy), ...tp(x, y)], []);
    },
    bezierCurveTo(c1x, c1y, c2x, c2y, x, y) {
      op('curveTo', [...tp(c1x, c1y), ...tp(c2x, c2y), ...tp(x, y)], []);
    },
    arcTo(x1, y1, x2, y2, r) {
      op('arcTo', [...tp(x1, y1), ...tp(x2, y2), r * scaleOf()], []);
    },
    arc(x, y, r, from, to, ccw) {
      const full = Math.abs(to - from) >= TAU - 1e-6;
      op('arc', [...tp(x, y), r * scaleOf(), full ? 0 : from + rotOf(), full ? 0 : to + rotOf(), ccw ? 1 : 0], [0, 0, 0, 1, 1, 2]);
    },
    ellipse(x, y, rx, ry, tilt, from, to, ccw) {
      const full = Math.abs(to - from) >= TAU - 1e-6;
      op(
        'ellipse',
        [
          ...tp(x, y),
          rx * scaleOf(),
          ry * scaleOf(),
          full ? 0 : tilt + rotOf(),
          full ? 0 : from + rotOf(),
          full ? 0 : to + rotOf(),
          ccw ? 1 : 0,
        ],
        [0, 0, 0, 0, 1, 1, 1, 2],
      );
    },
    fill() {
      paintShape('fill', 'fillStyle');
    },
    stroke() {
      paintShape('stroke', 'strokeStyle');
    },
    roundRect(x, y, w, h, radii) {
      const r = Array.isArray(radii) ? radii.map((v) => Number(v) * scaleOf()) : [Number(radii || 0) * scaleOf()];
      op('roundRect', [...tp(x, y), w * scaleOf(), h * scaleOf(), ...r], []);
    },
    clip() {
      const pi = paintIdentity('fillStyle');
      ops.push({ label: 'clip', nums: pi.nums, kinds: pi.kinds, visible: pi.visible, style: pi.style });
      const box = pathBox(path);
      if (box) marks.push({ label: 'clipBox', nums: box, kinds: [0, 0, 0, 0], geoLen: 4, visible: true });
    },
    isPointInPath() {
      return false;
    },
    getTransform() {
      return { a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] };
    },
    rect(x, y, w, h) {
      op('rect', [...tp(x, y), w * scaleOf(), h * scaleOf()], []);
    },
    fillRect(x, y, w, h) {
      paintBox('fillRect', [...tp(x, y), w * scaleOf(), h * scaleOf()], [0, 0, 0, 0], 'fillStyle');
    },
    strokeRect(x, y, w, h) {
      paintBox('strokeRect', [...tp(x, y), w * scaleOf(), h * scaleOf()], [0, 0, 0, 0], 'strokeStyle');
    },
    clearRect(x, y, w, h) {
      ops.push({ label: 'clearRect', nums: [...tp(x, y), w * scaleOf(), h * scaleOf()], kinds: [0, 0, 0, 0], visible: true });
      marks.push({ label: 'clearRect', nums: [...tp(x, y), w * scaleOf(), h * scaleOf()], kinds: [0, 0, 0, 0], geoLen: 4, visible: true });
    },
    fillText(text, x, y) {
      const entry = { label: 'text:' + text, nums: [...tp(x, y)], kinds: [0, 0], visible: true };
      ops.push(entry);
      marks.push(withPaint(entry, paintIdentity('fillStyle')));
    },
    strokeText(text, x, y) {
      const entry = { label: 'strokeText:' + text, nums: [...tp(x, y)], kinds: [0, 0], visible: true };
      ops.push(entry);
      marks.push(withPaint(entry, paintIdentity('strokeStyle')));
    },
    drawImage(image, ...args) {
      const nums = [];
      for (let i = 0; i < args.length; i += 2) {
        if (typeof args[i] === 'number') nums.push(...tp(args[i], args[i + 1]));
      }
      const entry = { label: 'drawImage', nums, kinds: nums.map(() => 0), visible: true };
      ops.push(entry);
      marks.push(withPaint(entry, paintIdentity('fillStyle')));
    },
    translate(x, y) {
      m = mul(m, [1, 0, 0, 1, x, y]);
    },
    rotate(a) {
      m = mul(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]);
    },
    scale(x, y) {
      m = mul(m, [x, 0, 0, y, 0, 0]);
    },
    transform(a, b, c, d, e, f) {
      m = mul(m, [a, b, c, d, e, f]);
    },
    setTransform(a, b, c, d, e, f) {
      m = [a, b, c, d, e, f];
    },
    resetTransform() {
      m = [1, 0, 0, 1, 0, 0];
    },
    createLinearGradient(x0, y0, x1, y1) {
      return makeGradient('linear', [...tp(x0, y0), ...tp(x1, y1)], [0, 0, 0, 0]);
    },
    createRadialGradient(x0, y0, r0, x1, y1, r1) {
      return makeGradient('radial', [...tp(x0, y0), r0 * scaleOf(), ...tp(x1, y1), r1 * scaleOf()], [0, 0, 0, 0, 0, 0]);
    },
    createConicGradient(angle, x, y) {
      return makeGradient('conic', [angle + rotOf(), ...tp(x, y)], [1, 0, 0]);
    },
    createPattern() {
      return { __gradient: 'pattern', __stops: [], __nums: [], __kinds: [] };
    },
    setLineDash(dash) {
      op('dash', Array.isArray(dash) ? dash.map((v) => v * scaleOf()) : [], []);
    },
    measureText(text) {
      return { width: String(text).length * 8 };
    },
    getImageData(x, y, w, h) {
      const data = new Uint8ClampedArray(Math.max(1, w * h) * 4);
      data.fill(200);
      return { data, width: w, height: h };
    },
    createImageData(w, h) {
      return { data: new Uint8ClampedArray(Math.max(1, w * h) * 4), width: w, height: h };
    },
    putImageData() {
      ops.push({ label: 'putImageData', nums: [], kinds: [], visible: true });
    },
  };

  function pathBox(list) {
    let box = null;
    for (const entry of list) {
      const single = boxOf(entry.label, entry.nums);
      if (!single) continue;
      box = box ? [Math.min(box[0], single[0]), Math.min(box[1], single[1]), Math.max(box[2], single[2]), Math.max(box[3], single[3])] : single;
    }
    return box;
  }

  for (const key of PAINT_KEYS) {
    Object.defineProperty(ctx, key, {
      get() {
        return paint[key];
      },
      set(value) {
        paint[key] = value;
      },
      configurable: true,
    });
  }
  for (const extra of ['imageSmoothingEnabled', 'imageSmoothingQuality', 'filter', 'miterLimit']) {
    if (!(extra in ctx)) ctx[extra] = extra === 'filter' ? 'none' : true;
  }

  draw(ctx);
  return {
    ops,
    marks,
    paints: ops.filter((entry) => NON_GEOMETRY.test(entry.label) && entry.label !== 'close' && entry.label !== 'dash'),
  };
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const NON_GEOMETRY = /^(fill|stroke|clip|close|dash|putImageData)(:|$)/;

/** The device-space box an op paints into, or null when the op has no
 *  position of its own. Marks outside the canvas cannot be seen, so they are
 *  left out of the seam comparison: a beam that has already swept off the
 *  right edge and one that has not yet entered from the left are the same
 *  picture even though the recorded coordinates differ. */
function boxOf(label, nums) {
  if (!nums.length) return null;
  if (label.startsWith('grad:linear')) return [Math.min(nums[0], nums[2]), Math.min(nums[1], nums[3]), Math.max(nums[0], nums[2]), Math.max(nums[1], nums[3])];
  if (label.startsWith('grad:radial')) return [nums[0] - nums[2], nums[1] - nums[2], nums[3] + nums[5], nums[4] + nums[5]];
  if (label.startsWith('grad:conic')) return [nums[1], nums[2], nums[1], nums[2]];
  if (label.startsWith('grad')) return null;
  if (NON_GEOMETRY.test(label)) return null;
  if (label === 'arc') return [nums[0] - nums[2], nums[1] - nums[2], nums[0] + nums[2], nums[1] + nums[2]];
  if (label === 'ellipse') return [nums[0] - nums[2], nums[1] - nums[3], nums[0] + nums[2], nums[1] + nums[3]];
  if (label === 'arcTo') return [nums[4], nums[4], nums[0], nums[1]];
  if (label === 'rect' || label === 'fillRect' || label === 'strokeRect' || label === 'clearRect' || label === 'roundRect') {
    const x1 = nums[0] + Math.abs(nums[2]);
    const y1 = nums[1] + Math.abs(nums[3]);
    return [Math.min(nums[0], x1), Math.min(nums[1], y1), x1, y1];
  }
  return [nums[0], nums[1], nums[0], nums[1]];
}

function onCanvas(op, width, height) {
  const box = boxOf(op.label, op.nums);
  if (!box) return true;
  return box[2] >= -0.5 && box[0] <= width + 0.5 && box[3] >= -0.5 && box[1] <= height + 0.5;
}

/* The seam comparison ignores three things that cannot be seen: marks off the
   canvas, paint with no alpha, and the order the drawing code visited marks in.
   A figure with rotational symmetry hands the same marks to different loop
   indices every frame, and a closed path has no pen-down vertex, so marks are
   grouped by label and paired by position rather than by call sequence. */
const TOL_SPATIAL = 0.5;
const TOL_ANGULAR = 2e-3;
const TOL_PAINT = 2e-3;

function groupLabel(op) {
  /* moveTo and lineTo are both vertices; which one starts the subpath changes
     when a closed ornament re-indexes, and the rendered outline is the same. */
  if (op.label === 'lineTo') return 'moveTo';
  return op.label;
}

function fold(op) {
  return op.nums.map((value, index) => {
    const kind = op.kinds[index] || 0;
    if (kind !== 1) return value;
    return ((value % TAU) + TAU) % TAU;
  });
}

function compareArgs(name, left, right) {
  const a = left.nums;
  const b = right.nums;
  const where = (nums) => nums.slice(0, 4).map((v) => Math.round(v * 10) / 10).join(' ');
  const shown = (nums, style) => `${name} at [${where(nums)}] painted ${style}`;
  for (let j = 0; j < a.length; j++) {
    let delta = Math.abs(a[j] - b[j]);
    if (!Number.isFinite(delta)) return `${name} arg ${j} is not a number`;
    if (left.kinds && left.kinds[j] === 1) {
      delta %= TAU;
      delta = Math.min(delta, TAU - delta);
      if (delta > TOL_ANGULAR) return `${shown(a, left.style)} turns ${a[j].toFixed(4)} vs ${shown(b, right.style)} turns ${b[j].toFixed(4)}`;
    } else if (left.kinds && left.kinds[j] === 2) {
      if (delta > TOL_PAINT) return `${shown(a, left.style)} arg ${j} vs ${shown(b, right.style)}`;
    } else if (delta > TOL_SPATIAL) {
      return `${shown(a, left.style)} arg ${j} ${a[j].toFixed(2)} vs ${shown(b, right.style)} ${b[j].toFixed(2)}`;
    }
  }
  return null;
}

/** Pair every mark with the mark that sits nearest to it in the same label
   group. Two frames that draw the same picture pair off within tolerance; a
   ring that resets or a bar that teleports leaves a pair far apart. */
function bagMismatch(a, b, label) {
  if (a.length !== b.length) return `${label} op count ${a.length} vs ${b.length}`;
  const groups = new Map();
  const add = (side, op) => {
    const name = groupLabel(op);
    const entry = groups.get(name) || { first: [], last: [] };
    entry[side].push({ nums: fold(op), kinds: op.kinds, style: op.style, geoLen: op.geoLen });
    groups.set(name, entry);
  };
  for (const op of a) add('first', op);
  for (const op of b) add('last', op);
  /* Sort by position, then by paint. Every ray of a fan starts on the same
     pivot, so position alone cannot tell those marks apart — pairing them by
     paint as well asks only that the same colours leave the same places, not
     that the drawing code visited them in the same order. */
  const order = (list) =>
    list
      .map((op) => {
        const at = op.geoLen === undefined ? op.nums.length : op.geoLen;
        const geo = op.nums.slice(0, at).map((v) => Math.round(v * 1000)).join(',');
        const look = op.nums.slice(at).map((v) => Math.round(v * 1000)).join(',');
        return { op, key: geo + '|' + look };
      })
      .sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0))
      .map((row) => row.op);
  for (const [name, entry] of groups) {
    if (entry.first.length !== entry.last.length) {
      return `${label} ${name}: ${entry.first.length} marks at the first frame, ${entry.last.length} at the last`;
    }
    const left = order(entry.first);
    const right = order(entry.last);
    for (let i = 0; i < left.length; i++) {
      if (left[i].nums.length !== right[i].nums.length) return `${label} ${name}#${i}: argument count`;
      const bad = compareArgs(`${label} ${name}#${i}`, { ...left[i], kinds: left[i].kinds }, right[i]);
      if (bad) {
        const window = (list) => list.slice(Math.max(0, i - 1), i + 2).map((op) => `${op.style}@${op.nums.slice(0, 2).map((v) => Math.round(v * 100) / 100).join(' ')}:${op.nums[2] === undefined ? '' : Math.round(op.nums[2] * 100) / 100}`).join(' , ');
        return `${bad} — neighbours first [${window(left)}] last [${window(right)}]`;
      }
    }
  }
  return null;
}

function marksOnCanvas(marks, width, height) {
  return marks.filter((op) => op.visible && onCanvas(op, width, height));
}

function paints(list) {
  /* Paint order is what makes overlapping translucent shapes read as one
     figure, so it stays sequence-checked — but as cyclic pairs, because a
     symmetric figure rotates its whole paint list by one at the wrap. */
  const keys = list.filter((op) => op.visible);
  if (keys.length < 3) return keys;
  const pairs = [];
  for (let i = 0; i < keys.length; i++) {
    const next = keys[(i + 1) % keys.length];
    pairs.push({ label: keys[i].label + '>' + next.label, nums: keys[i].nums.concat(next.nums), kinds: keys[i].kinds.concat(next.kinds) });
  }
  return pairs;
}

function frameMismatch(a, b, width, height) {
  return (
    bagMismatch(marksOnCanvas(a.marks, width, height), marksOnCanvas(b.marks, width, height), 'mark') ||
    bagMismatch(paints(a.paints), paints(b.paints), 'paint')
  );
}

/** Geometry only: the same drawing in different colours must match here, and a
 *  design that only changes colour across seeds must not. */
function shapeText(frame) {
  return frame.ops
    .filter((op) => !PAINT.has(op.label) && !op.label.startsWith('grad') && op.label !== 'clip')
    .map((op) => op.label + '(' + op.nums.map((n) => Math.round(n * 10) / 10).join(',') + ')')
    .join(';');
}

try {
  await build({
    stdin: {
      contents: `
        export { drawMotion, MOTION_PRESETS } from './src/engine/motion';
        export { renderBackground, BACKGROUND_STYLES } from './src/engine/backgrounds';
      `,
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    target: 'node20',
    outfile,
    logLevel: 'warning',
  });

  const engine = await import(pathToFileURL(outfile).href);
  const W = 480;
  const H = 270;
  const SEEDS = [4242, 90210, 1337, 60613, 24680, 777777];

  const motionFrame = (preset, time, duration, seed) =>
    fingerprint((ctx) =>
      engine.drawMotion(ctx, {
        preset,
        effect: 'clean',
        paletteId: 'sage-ink',
        paletteVariant: 0,
        seed,
        width: W,
        height: H,
        time,
        duration,
        density: 0.6,
        dark: true,
      }),
    );

  const backgroundShape = (style, seed) =>
    shapeText(
      fingerprint((ctx) =>
        engine.renderBackground(ctx, W, H, { style, paletteId: 'sage-ink', seed, density: 0.55, grain: false }),
      ),
    );

  console.log(`\nloop seam · ${engine.MOTION_PRESETS.length} motion presets`);
  /* node scripts/qa/loop.mjs --control=0.37 compares the first frame against a
     frame from elsewhere in the loop instead of the one before the wrap. A
     clean run of the real check has to stay stricter than this, otherwise the
     seam test is vacuous rather than passing. */
  const controlIndex = process.argv.findIndex((arg) => arg.startsWith('--control'));
  const control = controlIndex < 0 ? null : Number(process.argv[controlIndex].split('=')[1] ?? 0.37);
  let shifted = 0;
  for (const preset of engine.MOTION_PRESETS) {
    const seams = [];
    for (const duration of [10, 7]) {
      for (const seed of [SEEDS[0], SEEDS[2], SEEDS[5]]) {
        const far = control === null ? duration - 1e-7 : duration * control;
        const seam = frameMismatch(motionFrame(preset.id, 0, duration, seed), motionFrame(preset.id, far, duration, seed), W, H);
        if (seam) seams.push(`${duration}s/${seed}: ${seam}`);
      }
    }
    if (control !== null && seams.length) shifted += 1;
    check(`motion "${preset.id}" wraps without a jump`, !seams.length, seams.join(' | '));
  }
  if (control !== null) console.log(`  · ${shifted}/${engine.MOTION_PRESETS.length} presets look different at ${Math.round(control * 100)}% of the loop`);

  console.log(`\nseeded structure · ${engine.MOTION_PRESETS.length} presets + ${engine.BACKGROUND_STYLES.length} background styles`);
  for (const preset of engine.MOTION_PRESETS) {
    const shapes = SEEDS.map((seed) => shapeText(motionFrame(preset.id, 0, 10, seed)));
    const distinct = new Set(shapes).size;
    check(`motion "${preset.id}" draws a different composition per seed`, distinct >= 5, `${distinct}/6 distinct`);
  }
  for (const style of engine.BACKGROUND_STYLES) {
    const shapes = SEEDS.map((seed) => backgroundShape(style.id, seed));
    const distinct = new Set(shapes).size;
    check(`background "${style.id}" draws a different composition per seed`, distinct >= 5, `${distinct}/6 distinct`);
  }
} catch (error) {
  check('loop suite ran without throwing', false, error && error.stack ? String(error.message) : String(error));
} finally {
  await rm(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`\n${failures.length} loop check(s) failed`);
  process.exit(1);
}
console.log(`\n✓ loop seam and seeded structure checks passed`);
