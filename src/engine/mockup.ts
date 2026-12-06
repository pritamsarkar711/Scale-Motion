import { boxOf, mixRgb, rgbHex, type PlanItem, type PlaneItem, type Rgb, type ScenePlan } from '../lib/mockups';
import { createNoise2D, fbm } from '../lib/random';
import { warpInto, type PixelBuffer, type Quad } from './warp';

/**
 * Painting a `planScene` result onto a canvas.
 *
 * The geometry lives in `lib/mockups.ts` so it can be proven in Node; this file is the
 * part that genuinely needs a canvas: gradient fills, clipped rings, blurred shadows and
 * the one place where artwork pixels meet product pixels. The artwork is the only step
 * that touches pixels directly, because it goes through the homography in `warp.ts`
 * rather than an affine `drawImage`, which is what makes a turned frame read as a
 * photograph instead of a paste-up.
 */

export interface MockupArtwork {
  /** The design as RGBA pixels, at whatever resolution the page decoded it. */
  buffer: PixelBuffer;
}

export interface MockupRenderOptions {
  /** Texture seed: the same plan keeps its composition, the grain may differ. */
  seed?: number;
  /** Draw the wall and the floor. False leaves the product on transparency. */
  backdrop?: boolean;
  /** Reported progress hook, called once per stage. */
  onStage?: (stage: string) => void;
}

export interface MockupRenderResult {
  /** Pixels of the design that landed on the sheet. */
  placed: number;
  /** The design's own average colour, which is what a canvas wrap is painted with. */
  average: Rgb;
}

function averageOf(buffer: PixelBuffer): Rgb {
  let red = 0;
  let green = 0;
  let blue = 0;
  let seen = 0;
  for (let index = 0; index < buffer.data.length; index += 4) {
    const alpha = buffer.data[index + 3];
    if (!alpha) continue;
    red += buffer.data[index] * alpha;
    green += buffer.data[index + 1] * alpha;
    blue += buffer.data[index + 2] * alpha;
    seen += alpha;
  }
  if (!seen) return [128, 126, 122];
  return [Math.round(red / seen), Math.round(green / seen), Math.round(blue / seen)] as Rgb;
}

/** Corner rounding in canvas units, then straight lines for faces that have none. */
function tracePath(
  ctx: CanvasRenderingContext2D,
  points: [number, number][],
  radius: number,
  begin = true,
): void {
  if (begin) ctx.beginPath();
  const count = points.length;
  if (radius <= 0.5 || count < 3) {
    points.forEach(([x, y], index) => (index === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    return;
  }
  for (let index = 0; index < count; index += 1) {
    const [px, py] = points[(index - 1 + count) % count];
    const [cx, cy] = points[index];
    const [nx, ny] = points[(index + 1) % count];
    const inLength = Math.hypot(cx - px, cy - py);
    const outLength = Math.hypot(nx - cx, ny - cy);
    const r = Math.min(radius, inLength / 2, outLength / 2);
    const from = [cx + ((px - cx) / inLength) * r, cy + ((py - cy) / inLength) * r];
    const to = [cx + ((nx - cx) / outLength) * r, cy + ((ny - cy) / outLength) * r];
    if (index === 0) ctx.moveTo(from[0], from[1]);
    else ctx.lineTo(from[0], from[1]);
    ctx.quadraticCurveTo(cx, cy, to[0], to[1]);
  }
  ctx.closePath();
}

/** A face, or the ring left by cutting a hole out of it. */
function fillPolygon(
  ctx: CanvasRenderingContext2D,
  points: [number, number][],
  hole: [number, number][] | null,
  paint: string | CanvasGradient,
  alpha: number,
  radius: number,
): void {
  tracePath(ctx, points, radius);
  // A second beginPath would throw the outer contour away and leave the hole as a solid
  // fill, which is how a frame's moulding ended up painting straight over its own print.
  if (hole) tracePath(ctx, hole, Math.max(0, radius * 0.6), false);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = paint;
  ctx.fill(hole ? 'evenodd' : 'nonzero');
  ctx.globalAlpha = 1;
}

function facePaint(ctx: CanvasRenderingContext2D, item: PlaneItem, artAverage: Rgb, light: number): string | CanvasGradient {
  const box = boxOf(item.points);
  let base = item.fill;
  if (item.wrap) {
    // The side of a stretched canvas is the print folded round the bar, so it carries
    // the artwork's own colour rather than the frame material.
    base = mixRgb(artAverage, [24, 22, 20], 0.28);
  }
  if (item.round) {
    // A rolled face is lit across: brightest where it turns toward the window, falling
    // off to both silhouette edges. Without this a white mug is a white rectangle.
    const gradient = ctx.createLinearGradient(box.x0, 0, box.x1, 0);
    const edge = mixRgb(base, [0, 0, 0], 0.3);
    const peak = Math.cos(light) >= 0 ? 0.3 : 0.7;
    gradient.addColorStop(0, rgbHex(edge));
    gradient.addColorStop(peak, rgbHex(mixRgb(base, [255, 255, 255], 0.14)));
    gradient.addColorStop(1, rgbHex(edge));
    return gradient;
  }
  if (!item.to) return rgbHex(base);
  const gradient = ctx.createLinearGradient(box.x0, box.y0, box.x0, box.y1);
  gradient.addColorStop(0, rgbHex(mixRgb(base, [255, 255, 255], 0.06)));
  gradient.addColorStop(1, rgbHex(item.to));
  return gradient;
}

function drawItem(ctx: CanvasRenderingContext2D, item: PlanItem, artAverage: Rgb, scale: number, light: number): void {
  if (item.kind === 'shadow') {
    const blur = Math.max(1, item.blur * scale);
    ctx.save();
    ctx.filter = `blur(${blur.toFixed(2)}px)`;
    tracePath(ctx, item.points, 0);
    ctx.fillStyle = `rgba(18, 14, 12, ${item.ink})`;
    ctx.fill('nonzero');
    ctx.restore();
    return;
  }
  if (item.kind === 'band') {
    ctx.beginPath();
    item.points.forEach(([x, y], index) => (index === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    // The plan already put the stroke in output pixels; multiplying by the sheet again
    // is what turned a bag strap and a card fold into fat lobes.
    ctx.lineWidth = Math.max(1, item.width);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = item.alpha;
    ctx.strokeStyle = rgbHex(item.colour);
    ctx.stroke();
    ctx.globalAlpha = 1;
    return;
  }
  fillPolygon(ctx, item.points, item.hole, facePaint(ctx, item, artAverage, light), item.alpha, item.radius);
  if (item.stroke) {
    tracePath(ctx, item.points, item.radius);
    ctx.lineWidth = item.stroke.width;
    ctx.strokeStyle = rgbHex(item.stroke.colour);
    ctx.stroke();
  }
}

/**
 * The wall, the floor and the light in the room. Nothing here is a photograph: it is a
 * gradient plus value noise, so every seller ships a background nobody else can list.
 */
function paintRoom(ctx: CanvasRenderingContext2D, plan: ScenePlan, seed: number): void {
  const { width, height } = plan.sheet;
  const room = plan.room;
  const lit = room.light;
  const gx = Math.cos(lit) * width * 0.5;
  const gy = Math.sin(lit) * height * 0.5;
  const base = ctx.createLinearGradient(width / 2 - gx, height / 2 - gy, width / 2 + gx, height / 2 + gy);
  base.addColorStop(0, rgbHex(mixRgb(room.wall, room.warmth, 0.3)));
  base.addColorStop(0.55, rgbHex(room.wall));
  base.addColorStop(1, rgbHex(room.shade));
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  if (plan.floorAt !== null && room.floor) {
    const top = plan.floorAt;
    const floor = ctx.createLinearGradient(0, top, 0, height);
    floor.addColorStop(0, rgbHex(mixRgb(room.floor, room.shade, 0.35)));
    floor.addColorStop(1, rgbHex(mixRgb(room.floor, [0, 0, 0], 0.12)));
    ctx.fillStyle = floor;
    ctx.fillRect(0, top, width, height - top);
    // The line where a wall meets a table is never a hard edge in a real photo.
    const join = ctx.createLinearGradient(0, top - height * 0.02, 0, top + height * 0.03);
    join.addColorStop(0, 'rgba(0,0,0,0)');
    join.addColorStop(0.5, `rgba(${Math.round(room.shade[0])}, ${Math.round(room.shade[1])}, ${Math.round(room.shade[2])}, 0.5)`);
    join.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = join;
    ctx.fillRect(0, top - height * 0.02, width, height * 0.05);
  }

  // Window light: a soft pool on the lit side, falling off toward the far corner.
  const pool = ctx.createRadialGradient(
    width / 2 - gx * 0.8, Math.max(0, height / 2 + gy * 0.8), height * 0.05,
    width / 2 - gx * 0.5, height / 2 - gy * 0.2, Math.max(width, height) * 0.8,
  );
  pool.addColorStop(0, `rgba(${room.warmth[0]}, ${room.warmth[1]}, ${room.warmth[2]}, 0.4)`);
  pool.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = pool;
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'source-over';

  paintTexture(ctx, plan, seed);
}

/** Value noise, generated at a quarter of the sheet and scaled up. */
function paintTexture(ctx: CanvasRenderingContext2D, plan: ScenePlan, seed: number, grain = false): void {
  const { width, height } = plan.sheet;
  const step = grain ? 2 : 4;
  const nw = Math.max(2, Math.round(width / step));
  const nh = Math.max(2, Math.round(height / step));
  const noise = createNoise2D(seed + (grain ? 7717 : 311));
  const sheet = new ImageData(nw, nh);
  const amount = grain ? 26 : 18;
  for (let y = 0; y < nh; y += 1) {
    for (let x = 0; x < nw; x += 1) {
      const value = fbm(noise, (x / nw) * 26, (y / nh) * 26, grain ? 2 : 4);
      const tint = Math.round((value - 0.5) * amount);
      const index = (y * nw + x) * 4;
      sheet.data[index] = 128 + tint;
      sheet.data[index + 1] = 128 + tint;
      sheet.data[index + 2] = 128 + tint;
      sheet.data[index + 3] = 255;
    }
  }
  const holder = document.createElement('canvas');
  holder.width = nw;
  holder.height = nh;
  holder.getContext('2d')?.putImageData(sheet, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = grain ? 'overlay' : 'soft-light';
  ctx.globalAlpha = grain ? plan.room.grain : 0.5;
  ctx.drawImage(holder, 0, 0, width, height);
  ctx.restore();
}

/** Glass: one bright band across the print, angled the way a window would throw it. */
function paintGlass(ctx: CanvasRenderingContext2D, plan: ScenePlan): void {
  const box = boxOf(plan.art.points);
  const width = box.x1 - box.x0;
  const height = box.y1 - box.y0;
  ctx.save();
  tracePath(ctx, plan.art.points, 0);
  ctx.clip();
  const sheen = ctx.createLinearGradient(box.x0, box.y0, box.x0 + width * 0.8, box.y1);
  sheen.addColorStop(0, 'rgba(255,255,255,0)');
  sheen.addColorStop(0.42, 'rgba(255,255,255,0.1)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0.02)');
  sheen.addColorStop(0.62, 'rgba(255,255,255,0.07)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(box.x0 - height, box.y0 - height, width + height * 2, height * 3);
  ctx.restore();
}

function vignette(ctx: CanvasRenderingContext2D, plan: ScenePlan): void {
  const { width, height } = plan.sheet;
  const pool = ctx.createRadialGradient(width * 0.46, height * 0.44, Math.min(width, height) * 0.2, width * 0.5, height * 0.5, Math.max(width, height) * 0.78);
  pool.addColorStop(0, 'rgba(0,0,0,0)');
  pool.addColorStop(1, 'rgba(12,10,9,0.22)');
  ctx.fillStyle = pool;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Paint the whole photograph. `canvas` is resized to the plan's sheet, so the caller
 * only has to attach it and pick a size.
 */
export function renderMockup(
  canvas: HTMLCanvasElement,
  plan: ScenePlan,
  art: MockupArtwork | null,
  options: MockupRenderOptions = {},
): MockupRenderResult {
  const ctx = canvas.getContext('2d');
  const seed = Math.abs(Math.trunc(options.seed ?? 1)) || 1;
  const average: Rgb = art ? averageOf(art.buffer) : [150, 148, 144];
  if (!ctx) return { placed: 0, average };

  canvas.width = plan.sheet.width;
  canvas.height = plan.sheet.height;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const backdrop = options.backdrop !== false;
  if (backdrop) paintRoom(ctx, plan, seed);
  options.onStage?.('product');

  const scale = boxOf(plan.art.points).y1 - boxOf(plan.art.points).y0;
  const at = plan.items.indexOf(plan.art);
  const before = at < 0 ? plan.items.length : at;
  for (let index = 0; index < before; index += 1) drawItem(ctx, plan.items[index], average, scale, plan.room.light);

  options.onStage?.('artwork');
  let placed = 0;
  if (art && at >= 0) {
    const target: PixelBuffer = {
      data: ctx.getImageData(0, 0, plan.sheet.width, plan.sheet.height).data,
      width: plan.sheet.width,
      height: plan.sheet.height,
    };
    placed = warpInto(art.buffer, target, plan.art.points as Quad, {
      curve: plan.art.curve,
      opacity: plan.art.artOpacity,
      strength: plan.art.strength,
      light: plan.room.light,
    });
    const image = ctx.createImageData(target.width, target.height);
    image.data.set(target.data);
    ctx.putImageData(image, 0, 0);
  }

  for (let index = before + 1; index < plan.items.length; index += 1) drawItem(ctx, plan.items[index], average, scale, plan.room.light);
  if (plan.glass) paintGlass(ctx, plan);

  if (backdrop) {
    options.onStage?.('finish');
    vignette(ctx, plan);
    paintTexture(ctx, plan, seed, true);
  }
  return { placed, average };
}
