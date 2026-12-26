import type { Shape } from "../doc";
import { PALETTE } from "../palette";
import { hasEmoji } from "./emoji";
import { drawFill } from "./fill";
import { GLYPH_HEIGHT } from "./glyphs";
import { isValidImageBytes } from "./image";
import {
  blit,
  ellipse,
  line,
  type Raster,
  rect,
  spray,
  stamp,
  type Tip,
  tipOffset,
  triangle,
} from "./raster";
import { getSticker, stickerScale } from "./stickers";
import {
  clampFont,
  clampScale,
  drawSmoothLines,
  type EmojiPlacement,
  isSmoothFont,
  NOTE_SHADOW,
  note,
  noteCard,
  noteEmojis,
  noteInnerWidth,
  noteLayout,
  notePadding,
  smoothLayoutLines,
  text,
  textEmojis,
  textSize,
} from "./text";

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
export function shapeTip(shape: Shape): { tip: Tip; size: number } {
  if (shape.type === "line") return { tip: "square", size: strokeWidth(shape) };
  if (shape.brush === "brush") {
    const t = tipOf(shape);
    return { tip: t, size: BRUSH_SIZES[t][sizeStep(shape) - 1] as number };
  }
  return { tip: "square", size: 1 };
}

const isSpray = (shape: Shape) => shape.type === "path" && shape.brush === "spray";

/** An arrowhead: tip x, y, then the two base corners. */
type Head = [number, number, number, number, number, number];

/** Rounds half away from zero, so mirrored heads are mirror images. */
const roundOut = (v: number) => Math.sign(v) * Math.round(Math.abs(v));

/**
 * A line's arrowheads as triangles [tipX, tipY, x1, y1, x2, y2] in world pixels, and the segment
 * the line draws between them: it ends at each head's base so a wide tip never pokes past the
 * point. Undefined when the shape has no heads or is too short to hold them.
 */
export function arrowHeads(
  shape: Shape,
): { heads: Head[]; from: [number, number]; to: [number, number] } | undefined {
  const p = shape.points;
  if (shape.type !== "line" || !p || p.length !== 4) return undefined;
  const count = shape.arrow === "end" ? 1 : shape.arrow === "both" ? 2 : 0;
  if (!count) return undefined;
  const width = strokeWidth(shape);
  const length = 4 + 2 * width;
  const half = 2 + width;
  const x0 = shape.x + (p[0] as number);
  const y0 = shape.y + (p[1] as number);
  const x1 = shape.x + (p[2] as number);
  const y1 = shape.y + (p[3] as number);
  const dx = x1 - x0;
  const dy = y1 - y0;
  if (dx * dx + dy * dy < count * count * length * length) return undefined;
  const len = Math.sqrt(dx * dx + dy * dy);
  const bx = roundOut((length * dx) / len);
  const by = roundOut((length * dy) / len);
  const ox = roundOut((half * dy) / len);
  const oy = roundOut((half * dx) / len);
  // A head with its tip at (tx, ty) pointing along `s` × (dx, dy).
  const head = (tx: number, ty: number, s: number): Head => [
    tx,
    ty,
    tx - s * bx - ox,
    ty - s * by + oy,
    tx - s * bx + ox,
    ty - s * by - oy,
  ];
  const heads = [head(x1, y1, 1)];
  const to: [number, number] = [x1 - bx, y1 - by];
  let from: [number, number] = [x0, y0];
  if (count === 2) {
    heads.push(head(x0, y0, -1));
    from = [x0 + bx, y0 + by];
  }
  return { heads, from, to };
}

/**
 * The card color and wrap width of a sticky note: a `text` shape with both. Undefined for plain
 * text.
 */
export function noteOf(shape: Shape): { fill: number; w: number } | undefined {
  const fill = color(shape.fill);
  const w = shape.w;
  if (
    shape.type !== "text" ||
    fill === undefined ||
    typeof w !== "number" ||
    !(w > 0 && Number.isFinite(w))
  ) {
    return undefined;
  }
  return { fill, w };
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
      const { size } = shapeTip(shape);
      const o = tipOffset(size);
      const b = {
        x0: shape.x + minX + o,
        y0: shape.y + minY + o,
        x1: shape.x + maxX + o + size,
        y1: shape.y + maxY + o + size,
      };
      for (const h of arrowHeads(shape)?.heads ?? []) {
        for (let i = 0; i < 6; i += 2) {
          b.x0 = Math.min(b.x0, h[i] as number);
          b.y0 = Math.min(b.y0, h[i + 1] as number);
          b.x1 = Math.max(b.x1, (h[i] as number) + 1);
          b.y1 = Math.max(b.y1, (h[i + 1] as number) + 1);
        }
      }
      return b;
    }
    case "text": {
      if (typeof shape.text !== "string") return undefined;
      const font = clampFont(shape.font);
      const n = noteOf(shape);
      if (n) {
        const card = noteLayout(shape.text, n.w, clampScale(shape.scale), font);
        return {
          x0: shape.x,
          y0: shape.y,
          x1: shape.x + card.width + NOTE_SHADOW,
          y1: shape.y + card.height + NOTE_SHADOW,
        };
      }
      const { width, height } = textSize(shape.text, clampScale(shape.scale), font);
      if (width <= 0) return undefined;
      return { x0: shape.x, y0: shape.y, x1: shape.x + width, y1: shape.y + height };
    }
    case "fill": {
      const w = shape.w ?? 0;
      const h = shape.h ?? 0;
      if (w <= 0 || h <= 0 || !(shape.spans instanceof Uint8Array)) return undefined;
      return { x0: shape.x, y0: shape.y, x1: shape.x + w, y1: shape.y + h };
    }
    case "sticker": {
      const s = getSticker(shape.sticker);
      if (!s) return undefined;
      const k = stickerScale(shape.scale);
      return { x0: shape.x, y0: shape.y, x1: shape.x + s.width * k, y1: shape.y + s.height * k };
    }
    case "image": {
      const w = shape.w ?? 0;
      const h = shape.h ?? 0;
      if (w <= 0 || h <= 0 || !isValidImageBytes(shape.image)) return undefined;
      return { x0: shape.x, y0: shape.y, x1: shape.x + w, y1: shape.y + h };
    }
    default:
      return undefined;
  }
}

/** Whether the shape draws smooth system-font text directly on the 2D canvas. */
export const drawsSmoothText = (shape: Shape) =>
  shape.type === "text" &&
  typeof shape.text === "string" &&
  shape.text.length > 0 &&
  isSmoothFont(shape.font);

/** Whether a classic text shape draws native emojis over the 16-color raster. */
export const drawsEmoji = (shape: Shape) =>
  shape.type === "text" &&
  !isSmoothFont(shape.font) &&
  typeof shape.text === "string" &&
  hasEmoji(shape.text);

/** Whether the shape renders native 2D canvas content (pictures, smooth text, or emojis) above tiles. */
export const drawsNative = (shape: Shape) =>
  shape.type === "image" || drawsSmoothText(shape) || drawsEmoji(shape);

/** World-pixel placements of every native emoji inside `shape`, or empty if none. */
export function shapeEmojis(shape: Shape): EmojiPlacement[] {
  if (!drawsEmoji(shape) || color(shape.stroke) === undefined) return [];
  const value = shape.text as string;
  const scale = clampScale(shape.scale);
  const n = noteOf(shape);
  return n
    ? noteEmojis(shape.x, shape.y, value, scale, n.w)
    : textEmojis(shape.x, shape.y, value, scale);
}

/** Per-line world-pixel hit boxes for plain smooth-font text. */
export function smoothTextBoxes(shape: Shape): Bounds[] {
  if (!drawsSmoothText(shape) || noteOf(shape)) return [];
  const font = shape.font;
  if (!isSmoothFont(font)) return [];
  const scale = clampScale(shape.scale);
  const cellH = GLYPH_HEIGHT * scale;
  const lines = smoothLayoutLines(shape.text as string, font, scale);
  const out: Bounds[] = [];
  lines.forEach((line, row) => {
    const w = Math.ceil(line.width);
    if (w <= 0) return;
    out.push({
      x0: shape.x,
      y0: shape.y + row * cellH,
      x1: shape.x + w,
      y1: shape.y + (row + 1) * cellH,
    });
  });
  return out;
}

/** Draws a smooth-font text shape (plain or on a sticky note) directly onto a 2D canvas. */
export function drawShapeSmoothText(
  ctx: CanvasRenderingContext2D,
  shape: Shape,
  dx: (wx: number) => number,
  dy: (wy: number) => number,
  k: number,
): void {
  if (!drawsSmoothText(shape)) return;
  const c = color(shape.stroke);
  const font = shape.font;
  if (c === undefined || !isSmoothFont(font)) return;
  const hex = (PALETTE[c] as { hex: string }).hex;
  const scale = clampScale(shape.scale);
  const n = noteOf(shape);
  const pad = n ? notePadding(scale) : 0;
  const lines = smoothLayoutLines(
    shape.text as string,
    font,
    scale,
    n ? noteInnerWidth(n.w, scale) : undefined,
  );
  drawSmoothLines(ctx, lines, dx(shape.x + pad), dy(shape.y + pad), font, scale, hex, k);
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

/** Draws one shape into `r`; a sticker shows frame `tick` of its loop. */
export function drawShape(r: Raster, shape: Shape, tick = 0): void {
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
      const { tip: t, size } = shapeTip(shape);
      const arrow = arrowHeads(shape);
      if (arrow) {
        line(r, ...arrow.from, ...arrow.to, size, c, t);
        for (const h of arrow.heads) triangle(r, ...h, c);
        return;
      }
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
      const scale = clampScale(shape.scale);
      const n = noteOf(shape);
      if (isSmoothFont(shape.font)) {
        if (n) {
          const card = noteLayout(shape.text, n.w, scale, shape.font);
          noteCard(r, shape.x, shape.y, card.width, card.height, n.fill);
        }
        return;
      }
      if (n) note(r, shape.x, shape.y, shape.text, scale, c, n.fill, n.w);
      else text(r, shape.x, shape.y, shape.text, scale, c);
      return;
    }
    case "fill": {
      const c = color(shape.fill);
      if (c === undefined || !(shape.spans instanceof Uint8Array)) return;
      drawFill(r, shape.x, shape.y, shape.w ?? 0, shape.h ?? 0, shape.spans, c);
      return;
    }
    case "sticker": {
      const s = getSticker(shape.sticker);
      if (!s) return;
      const frame = s.frames[tick % s.frames.length] as Uint8Array;
      blit(r, shape.x, shape.y, frame, s.width, stickerScale(shape.scale));
      return;
    }
    case "image":
      // Full-color images are composited in the renderer and RGBA PNG export, not the 16-color raster.
      return;
  }
}
