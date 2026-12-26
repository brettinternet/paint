// Hit testing against shape geometry: the pixels a shape draws, not its bounding box.
import type { Shape } from "../doc";
import { EMPTY, type Raster } from "../raster/raster";
import { type Bounds, drawShape, shapeBounds } from "../raster/shape";
import type { ToolEvent } from "./registry";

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
  drawShape(r, shape);
  return r;
}

/**
 * The topmost of `candidates` (in stacking order) with a drawn pixel within `radius` world px of
 * world point (x, y).
 */
export function hitTest(
  candidates: readonly Shape[],
  x: number,
  y: number,
  radius: number,
): Shape | undefined {
  const window: Bounds = {
    x0: Math.floor(x - radius),
    y0: Math.floor(y - radius),
    x1: Math.floor(x + radius) + 1,
    y1: Math.floor(y + radius) + 1,
  };
  for (let i = candidates.length - 1; i >= 0; i--) {
    const shape = candidates[i] as Shape;
    const r = rasterize(shape, window);
    if (!r) continue;
    for (let row = 0; row < r.height; row++) {
      // Distance from the point to the nearest edge of each pixel.
      const py = r.y + row;
      const ddy = Math.max(py - y, 0, y - py - 1);
      for (let col = 0; col < r.width; col++) {
        if (r.data[row * r.width + col] === EMPTY) continue;
        const px = r.x + col;
        const ddx = Math.max(px - x, 0, x - px - 1);
        if (ddx * ddx + ddy * ddy <= radius * radius) return shape;
      }
    }
  }
  return undefined;
}

/** Whether `shape` draws any pixel inside `b`. */
export function intersects(shape: Shape, b: Bounds): boolean {
  const s = shapeBounds(shape);
  if (!s) return false;
  if (s.x0 >= b.x0 && s.y0 >= b.y0 && s.x1 <= b.x1 && s.y1 <= b.y1) return true;
  return rasterize(shape, b)?.data.some((v) => v !== EMPTY) ?? false;
}
