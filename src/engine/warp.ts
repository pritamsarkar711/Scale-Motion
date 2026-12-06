/**
 * Placing flat artwork on a product face that is not square to the camera.
 *
 * A canvas `setTransform` is affine, and an affine fit keeps parallel lines
 * parallel: a framed print photographed from one side would have to stay a
 * parallelogram, which reads instantly as a paste-up. A homography taken from the
 * four corners of the face is what a camera actually records, so artwork bulges and
 * converges the way the frame it sits in does.
 *
 * Everything here works on pixel buffers rather than a canvas context, which keeps
 * the maths testable outside a browser and lets a scene place and shade a face in
 * one pass over the same pixels.
 */

export type Point = [number, number];

/** Corners of a face, clockwise from top-left. */
export type Quad = [Point, Point, Point, Point];

export interface PixelBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface PlacementOptions {
  /**
   * Half-angle in radians of the cylinder the face wraps around. Zero keeps the
   * face flat; a mug or a rolled canvas passes something like 0.6, which squeezes
   * the artwork toward the silhouette the way an arc of surface does.
   */
  curve?: number;
  /** Paint the artwork over what is already there at this strength. Default 1. */
  opacity?: number;
  /** Where the light comes from, as an angle in the face's own plane. */
  light?: number;
  /** How much the face darkens away from the light and around a curve. Default 0. */
  strength?: number;
}

function solve(rows: number[][], rhs: number[]): number[] | null {
  const size = rows.length;
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-12) return null;
    if (pivot !== column) {
      const swap = rows[column]; rows[column] = rows[pivot]; rows[pivot] = swap;
      const swapRhs = rhs[column]; rhs[column] = rhs[pivot]; rhs[pivot] = swapRhs;
    }
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue;
      const factor = rows[row][column] / rows[column][column];
      for (let rest = column; rest < size; rest += 1) rows[row][rest] -= factor * rows[column][rest];
      rhs[row] -= factor * rhs[column];
    }
  }
  return rows.map((row, index) => rhs[index] / row[index]);
}

/**
 * The 3x3 matrix that carries one quadrilateral onto another, as nine numbers in
 * row-major order with the last fixed to 1. Four corner pairs are exactly enough.
 */
export function homography(from: Quad, to: Quad): number[] | null {
  const rows: number[][] = [];
  const rhs: number[] = [];
  from.forEach(([x, y], index) => {
    const [u, v] = to[index];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    rhs.push(u);
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    rhs.push(v);
  });
  const h = solve(rows, rhs);
  return h ? [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1] : null;
}

export function mapPoint(h: number[], x: number, y: number): Point {
  const depth = h[6] * x + h[7] * y + h[8];
  return [(h[0] * x + h[1] * y + h[2]) / depth, (h[3] * x + h[4] * y + h[5]) / depth];
}

export function quadBounds(quad: Quad): { x: number; y: number; width: number; height: number } {
  const xs = quad.map(([x]) => x);
  const ys = quad.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/**
 * Shrink a face toward its own centre, which is how a print sits back inside the
 * rebate of a frame or the bezel of a screen. `ratio` of 1 keeps the size.
 */
export function insetQuad(quad: Quad, ratio: number): Quad {
  const cx = (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) / 4;
  const cy = (quad[0][1] + quad[1][1] + quad[2][1] + quad[3][1]) / 4;
  return quad.map(([x, y]) => [cx + (x - cx) * ratio, cy + (y - cy) * ratio]) as Quad;
}

/** Move a face along its own average edge directions, so a mat can be off-centre. */
export function shiftQuad(quad: Quad, dx: number, dy: number): Quad {
  return quad.map(([x, y]) => [x + dx, y + dy]) as Quad;
}

/**
 * Paint `source` inside `quad` on `target` and return how many pixels it touched.
 *
 * Destination pixels are walked, not source pixels, so every pixel of the face is
 * written exactly once whatever the perspective; the map is run backwards to find
 * where each one came from, and the four surrounding source taps are blended.
 */
export function warpInto(source: PixelBuffer, target: PixelBuffer, quad: Quad, options: PlacementOptions = {}): number {
  const { curve = 0, opacity = 1, light = -Math.PI / 4, strength = 0 } = options;
  const { data: from, width: sw, height: sh } = source;
  const to = target.data;
  const h = homography(quad, [[0, 0], [sw, 0], [sw, sh], [0, sh]]);
  if (!h) return 0;

  const bounds = quadBounds(quad);
  const x0 = Math.max(0, Math.floor(bounds.x));
  const y0 = Math.max(0, Math.floor(bounds.y));
  const x1 = Math.min(target.width - 1, Math.ceil(bounds.x + bounds.width));
  const y1 = Math.min(target.height - 1, Math.ceil(bounds.y + bounds.height));
  const sinCurve = Math.sin(curve);
  const lightX = Math.cos(light);
  const lightY = Math.sin(light);
  let painted = 0;

  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const mapped = mapPoint(h, x, y);
      let u = mapped[0];
      let v = mapped[1];
      // A pixel on the far border of the face can land a float past the last row of
      // the source, since the bounds are the face's box rather than the quad itself.
      // Reject what is genuinely outside the face, clamp what is merely on its edge.
      if (u < -1e-6 || v < -1e-6 || u > sw - 1 + 1e-6 || v > sh - 1 + 1e-6) continue;
      u = Math.min(Math.max(u, 0), sw - 1);
      v = Math.min(Math.max(v, 0), sh - 1);

      if (sinCurve > 1e-6) {
        // Chord position to arc position: a surface turning away from the camera
        // covers more artwork per screen pixel near the silhouette.
        const chord = (u / (sw - 1)) * 2 - 1;
        u = (0.5 + Math.asin(chord * sinCurve) / (2 * curve)) * (sw - 1);
        if (u < 0 || u > sw - 1) continue;
      }

      const ix = Math.min(Math.floor(u), sw - 2);
      const iy = Math.min(Math.floor(v), sh - 2);
      const fx = u - ix;
      const fy = v - iy;
      const rowA = (iy * sw + ix) * 4;
      const rowB = ((iy + 1) * sw + ix) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const a00 = from[rowA + 3] / 255;
      const a10 = from[rowA + 7] / 255;
      const a01 = from[rowB + 3] / 255;
      const a11 = from[rowB + 7] / 255;
      const coverage = (a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11) * opacity;
      if (coverage <= 0) continue;

      let shade = 1;
      if (strength > 0) {
        // Normals of the face itself, read off the artwork rather than the sheet: a
        // flat plane tilts away from the light toward one edge, a cylinder turns away
        // from the camera at both silhouettes. Screen position would make the same
        // print shade differently in two crops of one scene.
        const curved = sinCurve > 1e-6;
        const across = u / (sw - 1) - 0.5;
        const nx = curved ? Math.sin(across * 2 * curve) : across;
        const fall = 1 - strength * 0.5 * Math.max(0, nx * lightX + (v / (sh - 1) - 0.5) * lightY
          + (curved ? Math.abs(nx) * 0.9 : 0));
        shade = Math.max(0.25, fall);
      }

      const out = (y * target.width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const sample = (from[rowA + channel] * w00 + from[rowA + 4 + channel] * w10
          + from[rowB + channel] * w01 + from[rowB + 4 + channel] * w11) * shade;
        to[out + channel] = to[out + channel] * (1 - coverage) + sample * coverage;
      }
      to[out + 3] = Math.max(to[out + 3], coverage * 255);
      painted += 1;
    }
  }
  return painted;
}

/**
 * Darken and lighten an existing face without touching anything outside it, so a
 * scene can drop a shadow across the glass or warm the artwork with the room.
 */
export function tintFace(target: PixelBuffer, quad: Quad, colour: [number, number, number], amount: number): void {
  if (amount <= 0) return;
  const h = homography(quad, [[0, 0], [1, 0], [1, 1], [0, 1]]);
  if (!h) return;
  const bounds = quadBounds(quad);
  const x0 = Math.max(0, Math.floor(bounds.x));
  const y0 = Math.max(0, Math.floor(bounds.y));
  const x1 = Math.min(target.width - 1, Math.ceil(bounds.x + bounds.width));
  const y1 = Math.min(target.height - 1, Math.ceil(bounds.y + bounds.height));
  const inside = mapPoint.bind(null, h);
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const [u, v] = inside(x, y);
      if (u < 0 || v < 0 || u > 1 || v > 1) continue;
      const out = (y * target.width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        target.data[out + channel] += (colour[channel] - target.data[out + channel]) * amount;
      }
    }
  }
}
