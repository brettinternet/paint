import type { PaintDoc, Shape } from "../doc";
import { encodePng, exportBounds, MAX_EXPORT_PIXELS, rasterizeShapes } from "../raster/png";
import { type Bounds, drawsNative, drawsSmoothText, shapeBounds } from "../raster/shape";
import {
  type Fail,
  fail,
  intersects,
  isFail,
  isInt,
  parseArgs,
  parseBounds,
  parseIds,
} from "./common";

/** Largest output side of a render, in pixels. */
export const MAX_RENDER_SIDE = 8192;
/** Largest output side at which the scale defaults to 2. */
const DOUBLE_SIDE = 2048;

const SILVER = 9;
const GRAY = 1;

/** What a render covers, at what size: everything but the pixels. */
export type RenderPlan = {
  shapes: Shape[];
  bounds: Bounds;
  scale: number;
  width: number;
  height: number;
  background: number;
};

/** Produces a plan's PNG; the browser substitutes its exact Canvas renderer. */
export type PngRenderer = (plan: RenderPlan) => Promise<{ png: Uint8Array; approximate: string[] }>;

export type Render = {
  ok: true;
  png: Uint8Array;
  bounds: Bounds;
  scale: number;
  width: number;
  height: number;
  approximate: string[];
};

/** Sizes a render of the board, or of `ids`, over `bounds` (default: the shapes plus a margin). */
export function planRender(doc: PaintDoc, options?: unknown): ({ ok: true } & RenderPlan) | Fail {
  const args = parseArgs(options, ["bounds", "ids", "scale"], "render_board");
  if (isFail(args)) return args;
  const area = args.bounds === undefined ? undefined : parseBounds(args.bounds, "bounds");
  if (isFail(area)) return area;
  const ids = args.ids === undefined ? undefined : parseIds(doc, args.ids, "ids");
  if (isFail(ids)) return ids;
  if (args.scale !== undefined && !(isInt(args.scale) && args.scale >= 1 && args.scale <= 4)) {
    return fail("scale must be an integer from 1 to 4");
  }

  const wanted = ids && new Set(ids);
  const shapes = doc.shapes().filter((shape) => {
    if (wanted && !wanted.has(shape.id)) return false;
    const b = area && shapeBounds(shape);
    return !area || (b !== undefined && intersects(b, area));
  });
  const bounds = area ?? exportBounds(shapes);
  if (!bounds) return fail("nothing to render: the board is empty");
  const w = bounds.x1 - bounds.x0;
  const h = bounds.y1 - bounds.y0;
  const scale =
    (args.scale as number | undefined) ?? (w * 2 <= DOUBLE_SIDE && h * 2 <= DOUBLE_SIDE ? 2 : 1);
  const width = w * scale;
  const height = h * scale;
  if (width > MAX_RENDER_SIDE || height > MAX_RENDER_SIDE || width * height > MAX_EXPORT_PIXELS) {
    return fail(
      `a ${width}x${height} px render is too large (at most ${MAX_RENDER_SIDE} px per side and ${MAX_EXPORT_PIXELS} px); pass smaller bounds or a lower scale`,
    );
  }
  return { ok: true, shapes, bounds, scale, width, height, background: doc.background() };
}

/**
 * What the software rasterizer draws for a shape it cannot draw exactly: a picture as a Silver
 * box with a Gray outline, smooth-font text in the classic font. Emoji cells stay blank.
 */
function standIn(shape: Shape): Shape {
  if (shape.type === "image") {
    const { id, z, x, y, w, h } = shape;
    return {
      id,
      z,
      type: "rect",
      x,
      y,
      w: w ?? 0,
      h: h ?? 0,
      fill: SILVER,
      stroke: GRAY,
      width: 1,
    };
  }
  if (drawsSmoothText(shape)) {
    const { font: _, ...classic } = shape;
    return classic;
  }
  return shape;
}

/** The plan as an indexed PNG from the software rasterizer, listing the shapes it approximates. */
export const rasterizePlan: PngRenderer = async (plan) => {
  const approximate: string[] = [];
  const shapes = plan.shapes.map((shape) => {
    if (!drawsNative(shape)) return shape;
    approximate.push(shape.id);
    return standIn(shape);
  });
  const png = await encodePng(rasterizeShapes(shapes, plan.bounds), plan.scale, plan.background);
  return { png, approximate };
};

/** Renders the board, or `ids`, over `bounds` as an indexed PNG in the canvas background color. */
export async function renderBoard(
  doc: PaintDoc,
  options?: unknown,
  renderPng: PngRenderer = rasterizePlan,
): Promise<Render | Fail> {
  const plan = planRender(doc, options);
  if (!plan.ok) return plan;
  const { png, approximate } = await renderPng(plan);
  const { bounds, scale, width, height } = plan;
  return { ok: true, png, bounds, scale, width, height, approximate };
}
