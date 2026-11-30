/**
 * Small geometry kit for the Vector Studio editor.
 *
 * Shapes are stored as SVG path data, so moving or resizing a layer rewrites
 * the path itself instead of adding a transform attribute. The exported SVG,
 * EPS and AI files therefore carry the edit with no editor-only syntax.
 */
import { parsePath, type PathCommand } from './vector';

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function pointsFor(commands: PathCommand[]): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  let cx = 0;
  let cy = 0;
  for (const command of commands) {
    if (command.op === 'M' || command.op === 'L') {
      cx = command.x;
      cy = command.y;
      points.push({ x: cx, y: cy });
    } else if (command.op === 'C') {
      for (let step = 0; step <= 10; step++) {
        const t = step / 10;
        const mt = 1 - t;
        points.push({
          x: mt ** 3 * cx + 3 * mt ** 2 * t * command.x1 + 3 * mt * t ** 2 * command.x2 + t ** 3 * command.x,
          y: mt ** 3 * cy + 3 * mt ** 2 * t * command.y1 + 3 * mt * t ** 2 * command.y2 + t ** 3 * command.y,
        });
      }
      cx = command.x;
      cy = command.y;
    }
  }
  return points;
}

export function pathBounds(d: string): Bounds {
  const points = pointsFor(parsePath(d));
  if (!points.length) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue;
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}

export function commandsToPath(commands: PathCommand[]): string {
  const n = (value: number) => (Math.round(value * 100) / 100).toString();
  return commands
    .map((command) => {
      if (command.op === 'M') return `M${n(command.x)} ${n(command.y)}`;
      if (command.op === 'L') return `L${n(command.x)} ${n(command.y)}`;
      if (command.op === 'C') {
        return `C${n(command.x1)} ${n(command.y1)} ${n(command.x2)} ${n(command.y2)} ${n(command.x)} ${n(command.y)}`;
      }
      return 'Z';
    })
    .join(' ');
}

export function translatePath(d: string, dx: number, dy: number): string {
  return commandsToPath(
    parsePath(d).map((command) => {
      if (command.op === 'M' || command.op === 'L') return { ...command, x: command.x + dx, y: command.y + dy };
      if (command.op === 'C') {
        return {
          ...command,
          x: command.x + dx,
          y: command.y + dy,
          x1: command.x1 + dx,
          y1: command.y1 + dy,
          x2: command.x2 + dx,
          y2: command.y2 + dy,
        };
      }
      return command;
    }),
  );
}

export function scalePath(
  d: string,
  sx: number,
  sy: number,
  originX: number,
  originY: number,
): string {
  const x = (value: number) => originX + (value - originX) * sx;
  const y = (value: number) => originY + (value - originY) * sy;
  return commandsToPath(
    parsePath(d).map((command) => {
      if (command.op === 'M' || command.op === 'L') return { ...command, x: x(command.x), y: y(command.y) };
      if (command.op === 'C') {
        return {
          ...command,
          x: x(command.x),
          y: y(command.y),
          x1: x(command.x1),
          y1: y(command.y1),
          x2: x(command.x2),
          y2: y(command.y2),
        };
      }
      return command;
    }),
  );
}

export function rotatePath(d: string, angle: number, cx: number, cy: number): string {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const point = (px: number, py: number) => ({
    x: cx + (px - cx) * cos - (py - cy) * sin,
    y: cy + (px - cx) * sin + (py - cy) * cos,
  });
  return commandsToPath(
    parsePath(d).map((command) => {
      if (command.op === 'M' || command.op === 'L') {
        const next = point(command.x, command.y);
        return { ...command, x: next.x, y: next.y };
      }
      if (command.op === 'C') {
        const a = point(command.x1, command.y1);
        const b = point(command.x2, command.y2);
        const c = point(command.x, command.y);
        return { ...command, x1: a.x, y1: a.y, x2: b.x, y2: b.y, x: c.x, y: c.y };
      }
      return command;
    }),
  );
}

/** Places a 0..100 element path on the artboard at a chosen size. */
export function placeLibraryPath(d: string, cx: number, cy: number, size: number): string {
  const bounds = pathBounds(d);
  const factor = size / Math.max(1, Math.max(bounds.width, bounds.height));
  const scaled = scalePath(d, factor, factor, 0, 0);
  const placed = pathBounds(scaled);
  return translatePath(scaled, cx - placed.width / 2 - placed.x, cy - placed.height / 2 - placed.y);
}
