import type { Shape } from "../doc";
import { hasEmoji, loadEmoji } from "./emoji";
import { drawFill } from "./fill";
import { ellipse, line, type Raster, rect, spray, stamp, type Tip, tipOffset } from "./raster";
import { clampScale, text, textSize } from "./text";

/** World-pixel bounds [x0, x1) × [y0, y1). */
export type Bounds = { x0: number; y0: number; x1: number; y1: number };

const color = (value: number | undefined) =>
  value !== undefined && Number.isInteger(value) && value >= 0 && value < 16 ? value : undefined;

const strokeWidth = (shape: Shape) => Math.min(Math.max(Math.round(shape.width ?? 1), 1), 5);

/** Size step 1–3 of a brush or spray. */
const sizeStep = (shape: Shape) => Math.min(Math.max(Math.round(shape.size ?? 1), 1), 3);

/** Brush tip widths in pixels for size steps 1–3, as in Paint's tip grid. */
export const BRUSH_SIZES: Record<Tip, readonly number[]> = {
  round: [1, 4, 7],
  square: [2, 5, 8],
  slash: [2, 5, 8],
  backslash: [2, 5, 8],
};

/** Spray disc radius and dots per sampled point for size steps 1–3. */
export const SPRAY_SIZES: readonly { radius: number; dots: number }[] = [
  { radius: 4, dots: 6 },
  { radius: 8, dots: 12 },
  { radius: 12, dots: 18 },
];

const tipOf = (shape: Shape): Tip =>
  shape.tip && Object.hasOwn(BRUSH_SIZES, shape.tip) ? shape.tip : "square";

/** Tip shape and width for a path or line. Pencil is always 1px square. */
function tip(shape: Shape): { tip: Tip; size: number } {
  if (shape.type === "line") return { tip: "square", size: strokeWidth(shape) };
  if (shape.brush === "brush") {
    const t = tipOf(shape);
    return { tip: t, size: BRUSH_SIZES[t][sizeStep(shape) - 1] as number };
  }
  return { tip: "square", size: 1 };
}

const isSpray = (shape: Shape) => shape.type === "path" && shape.brush === "spray";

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
      if (!p || p.length < 2) return undefined;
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
      if (isSpray(shape)) {
        const { radius } = SPRAY_SIZES[sizeStep(shape) - 1] as { radius: number };
        return {
          x0: shape.x + minX - radius,
          y0: shape.y + minY - radius,
          x1: shape.x + maxX + radius + 1,
          y1: shape.y + maxY + radius + 1,
        };
      }
      const { size } = tip(shape);
      const o = tipOffset(size);
      return {
        x0: shape.x + minX + o,
        y0: shape.y + minY + o,
        x1: shape.x + maxX + o + size,
        y1: shape.y + maxY + o + size,
      };
    }
    case "text": {
      if (typeof shape.text !== "string") return undefined;
      const { width, height } = textSize(shape.text, clampScale(shape.scale));
      if (width <= 0) return undefined;
      return { x0: shape.x, y0: shape.y, x1: shape.x + width, y1: shape.y + height };
    }
    case "fill": {
      const w = shape.w ?? 0;
      const h = shape.h ?? 0;
      if (w <= 0 || h <= 0 || !(shape.spans instanceof Uint8Array)) return undefined;
      return { x0: shape.x, y0: shape.y, x1: shape.x + w, y1: shape.y + h };
    }
    default:
      return undefined;
  }
}

/** Whether the shape draws an emoji, whose pixels arrive with the lazily loaded table. */
export const drawsEmoji = (shape: Shape) =>
  shape.type === "text" && typeof shape.text === "string" && hasEmoji(shape.text);

/** Loads the emoji table when any of `shapes` needs it, so drawing them shows every emoji. */
export async function loadEmojiFor(shapes: readonly Shape[]): Promise<void> {
  if (shapes.some(drawsEmoji)) await loadEmoji();
}

/** Union of the shapes' pixels; shapes without drawn bounds count as their anchor pixel. */
export function unionBounds(shapes: Iterable<Shape>): Bounds | undefined {
  let out: Bounds | undefined;
  for (const shape of shapes) {
    const b = shapeBounds(shape) ?? { x0: shape.x, y0: shape.y, x1: shape.x + 1, y1: shape.y + 1 };
    out = out
      ? {
          x0: Math.min(out.x0, b.x0),
          y0: Math.min(out.y0, b.y0),
          x1: Math.max(out.x1, b.x1),
          y1: Math.max(out.y1, b.y1),
        }
      : b;
  }
  return out;
}

/** Draws one shape into `r`. */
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
      if (c === undefined || !p || p.length < 2) return;
      if (isSpray(shape)) {
        const { radius, dots } = SPRAY_SIZES[sizeStep(shape) - 1] as {
          radius: number;
          dots: number;
        };
        spray(r, shape.x, shape.y, p, (shape.seed ?? 0) | 0, radius, dots, c);
        return;
      }
      const { tip: t, size } = tip(shape);
      let px = shape.x + (p[0] as number);
      let py = shape.y + (p[1] as number);
      if (p.length < 4) stamp(r, px, py, size, c, t);
      for (let i = 2; i + 1 < p.length; i += 2) {
        const nx = shape.x + (p[i] as number);
        const ny = shape.y + (p[i + 1] as number);
        line(r, px, py, nx, ny, size, c, t);
        px = nx;
        py = ny;
      }
      return;
    }
    case "text": {
      const c = color(shape.stroke);
      if (c === undefined || typeof shape.text !== "string") return;
      text(r, shape.x, shape.y, shape.text, clampScale(shape.scale), c);
      return;
    }
    case "fill": {
      const c = color(shape.fill);
      if (c === undefined || !(shape.spans instanceof Uint8Array)) return;
      drawFill(r, shape.x, shape.y, shape.w ?? 0, shape.h ?? 0, shape.spans, c);
      return;
    }
  }
}
