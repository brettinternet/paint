import type { Shape } from "../doc";
import { ellipse, line, type Raster, rect, stamp, tipOffset } from "./raster";

/** World-pixel bounds [x0, x1) × [y0, y1). */
export type Bounds = { x0: number; y0: number; x1: number; y1: number };

const color = (value: number | undefined) =>
  value !== undefined && Number.isInteger(value) && value >= 0 && value < 16 ? value : undefined;

const strokeWidth = (shape: Shape) => Math.min(Math.max(Math.round(shape.width ?? 1), 1), 5);

/** Square tip size for a path or line. Pencil is always 1px. */
function tipSize(shape: Shape): number {
  if (shape.type === "line") return strokeWidth(shape);
  if (shape.brush === "pencil") return 1;
  return Math.max(Math.round(shape.size ?? 1), 1);
}

/** Pixels a shape can touch, or undefined when it draws nothing this renderer understands. */
export function shapeBounds(shape: Shape): Bounds | undefined {
  switch (shape.type) {
    case "rect":
    case "ellipse": {
      const w = shape.w ?? 0;
      const h = shape.h ?? 0;
      if (w <= 0 || h <= 0) return undefined;
      return { x0: shape.x, y0: shape.y, x1: shape.x + w, y1: shape.y + h };
    }
    case "line":
    case "path": {
      const p = shape.points;
      if (!p || p.length < 2 || shape.brush === "spray") return undefined;
      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      for (let i = 0; i + 1 < p.length; i += 2) {
        const px = p[i] as number;
        const py = p[i + 1] as number;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      const size = tipSize(shape);
      const o = tipOffset(size);
      return {
        x0: shape.x + minX + o,
        y0: shape.y + minY + o,
        x1: shape.x + maxX + o + size,
        y1: shape.y + maxY + o + size,
      };
    }
    default:
      return undefined;
  }
}

/** Draws one shape into `r`. Text, fills, and spray draw nothing yet; every brush tip is square. */
export function drawShape(r: Raster, shape: Shape): void {
  switch (shape.type) {
    case "rect":
    case "ellipse": {
      const draw = shape.type === "rect" ? rect : ellipse;
      const stroke = color(shape.stroke);
      const fill = color(shape.fill);
      if (stroke === undefined && fill === undefined) return;
      draw(r, shape.x, shape.y, shape.w ?? 0, shape.h ?? 0, fill, stroke, strokeWidth(shape));
      return;
    }
    case "line":
    case "path": {
      const c = color(shape.stroke);
      const p = shape.points;
      if (c === undefined || !p || p.length < 2 || shape.brush === "spray") return;
      const size = tipSize(shape);
      let px = shape.x + (p[0] as number);
      let py = shape.y + (p[1] as number);
      if (p.length < 4) stamp(r, px, py, size, c);
      for (let i = 2; i + 1 < p.length; i += 2) {
        const nx = shape.x + (p[i] as number);
        const ny = shape.y + (p[i + 1] as number);
        line(r, px, py, nx, ny, size, c);
        px = nx;
        py = ny;
      }
      return;
    }
  }
}
