// Hit testing against shape geometry: the pixels a shape draws, not its bounding box.
import type { Shape } from "../doc";
import { EMPTY, fillRect, type Raster } from "../raster/raster";
import {
  type Bounds,
  drawShape,
  drawsSmoothText,
  noteOf,
  shapeBounds,
  shapeEmojis,
  smoothTextBoxes,
} from "../raster/shape";
import type { Point, ToolEvent } from "./registry";

/** Hit tolerance in CSS px, independent of zoom (SPEC "Input"). */
export const HIT_TOLERANCE: Record<ToolEvent["pointer"], number> = { mouse: 4, pen: 4, touch: 12 };

let buffer = new Uint8Array(0);

/** Rasterizes `shape`'s part inside `b` into a shared buffer, or undefined when they miss. */
function rasterize(shape: Shape, b: Bounds): Raster | undefined {
  const s = shapeBounds(shape);
  if (!s) return undefined;
  const x0 = Math.max(s.x0, b.x0);
  const y0 = Math.max(s.y0, b.y0);
  const width = Math.min(s.x1, b.x1) - x0;
  const height = Math.min(s.y1, b.y1) - y0;
  if (width <= 0 || height <= 0) return undefined;
  if (buffer.length < width * height) buffer = new Uint8Array(width * height);
  const r: Raster = { data: buffer.subarray(0, width * height), x: x0, y: y0, width, height };
  r.data.fill(EMPTY);
  // A sticker, picture, or plain text label's hit area is its whole box (text as `textTool.textAt`
  // finds it); a note's smooth text and emoji cells draw outside the 16-color raster, so mark their
  // boxes as hit pixels too.
  if (
    shape.type === "sticker" ||
    shape.type === "image" ||
    (shape.type === "text" && !noteOf(shape))
  ) {
    fillRect(r, s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0, 0);
  } else {
    drawShape(r, shape);
    if (drawsSmoothText(shape)) {
      for (const box of smoothTextBoxes(shape)) {
        fillRect(r, box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0, 0);
      }
    } else {
      for (const e of shapeEmojis(shape)) fillRect(r, e.x, e.y, e.size, e.size, 0);
    }
  }
  return r;
}

/** World pixels within `radius` of segment `a`–`b`, rounded out to whole pixels. */
export function reach(a: Point, b: Point, radius: number): Bounds {
  return {
    x0: Math.floor(Math.min(a[0], b[0]) - radius),
    y0: Math.floor(Math.min(a[1], b[1]) - radius),
    x1: Math.floor(Math.max(a[0], b[0]) + radius) + 1,
    y1: Math.floor(Math.max(a[1], b[1]) + radius) + 1,
  };
}

/** Squared distance from point (x, y) to segment `a`–`b`. */
function pointToSegment2(x: number, y: number, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.min(Math.max(((x - a[0]) * dx + (y - a[1]) * dy) / len2, 0), 1) : 0;
  const ex = a[0] + t * dx - x;
  const ey = a[1] + t * dy - y;
  return ex * ex + ey * ey;
}

/** Squared distance from point (x, y) to the unit pixel square at (px, py). */
function pointToPixel2(x: number, y: number, px: number, py: number): number {
  const ddx = Math.max(px - x, 0, x - px - 1);
  const ddy = Math.max(py - y, 0, y - py - 1);
  return ddx * ddx + ddy * ddy;
}

/** Whether segment `a`–`b` crosses the unit pixel square at (px, py) (Liang–Barsky clip). */
function crossesPixel(a: Point, b: Point, px: number, py: number): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  for (const [p, q] of [
    [-dx, a[0] - px],
    [dx, px + 1 - a[0]],
    [-dy, a[1] - py],
    [dy, py + 1 - a[1]],
  ] as const) {
    if (p === 0) {
      if (q < 0) return false;
    } else if (p < 0) {
      t0 = Math.max(t0, q / p);
    } else {
      t1 = Math.min(t1, q / p);
    }
  }
  return t0 <= t1;
}

/**
 * Squared distance from segment `a`–`b` to the unit pixel square at (px, py). Two disjoint convex
 * shapes are closest at a vertex of one of them.
 */
function segmentToPixel2(a: Point, b: Point, px: number, py: number): number {
  if (crossesPixel(a, b, px, py)) return 0;
  return Math.min(
    pointToPixel2(a[0], a[1], px, py),
    pointToPixel2(b[0], b[1], px, py),
    pointToSegment2(px, py, a, b),
    pointToSegment2(px + 1, py, a, b),
    pointToSegment2(px, py + 1, a, b),
    pointToSegment2(px + 1, py + 1, a, b),
  );
}

/** Whether `shape` draws a pixel within `radius` world px of world segment `a`–`b`. */
export function touches(shape: Shape, a: Point, b: Point, radius: number): boolean {
  const r = rasterize(shape, reach(a, b, radius));
  if (!r) return false;
  const r2 = radius * radius;
  const point = a[0] === b[0] && a[1] === b[1];
  for (let row = 0; row < r.height; row++) {
    const py = r.y + row;
    for (let col = 0; col < r.width; col++) {
      if (r.data[row * r.width + col] === EMPTY) continue;
      const px = r.x + col;
      const d2 = point ? pointToPixel2(a[0], a[1], px, py) : segmentToPixel2(a, b, px, py);
      if (d2 <= r2) return true;
    }
  }
  return false;
}

/**
 * The topmost of `candidates` (in stacking order) drawing a pixel under world point (x, y), else
 * the topmost with one within `radius` world px, so a nearby edge never steals a direct hit.
 */
export function hitTest(
  candidates: readonly Shape[],
  x: number,
  y: number,
  radius: number,
): Shape | undefined {
  const p: Point = [x, y];
  return (
    candidates.findLast((shape) => touches(shape, p, p, 0)) ??
    (radius > 0 ? candidates.findLast((shape) => touches(shape, p, p, radius)) : undefined)
  );
}

/** Whether `shape` draws any pixel inside `b`. */
export function intersects(shape: Shape, b: Bounds): boolean {
  const s = shapeBounds(shape);
  if (!s) return false;
  if (s.x0 >= b.x0 && s.y0 >= b.y0 && s.x1 <= b.x1 && s.y1 <= b.y1) return true;
  return rasterize(shape, b)?.data.some((v) => v !== EMPTY) ?? false;
}
