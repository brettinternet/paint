import { encodeArchiveShape } from "../archive";
import type { PaintDoc, Shape } from "../doc";
import { PALETTE } from "../palette";
import { type Bounds, shapeBounds } from "../raster/shape";
import { STICKERS } from "../raster/stickers";
import {
  colorName,
  type Fail,
  fail,
  intersects,
  isFail,
  isInt,
  parseArgs,
  parseBounds,
  unite,
} from "./common";

export const DEFAULT_LIMIT = 200;
export const MAX_LIMIT = 1000;

export type Board = {
  ok: true;
  background: { index: number; name: string | null };
  palette: { index: number; name: string; hex: string }[];
  stickers: string[];
  bounds: Bounds | null;
  total: number;
  offset: number;
  shapes: Record<string, unknown>[];
  nextOffset?: number;
};

/** One shape as an agent sees it: id, stacking, bounds, then its archive record with color names. */
export function describeShape(shape: Shape, full: boolean): Record<string, unknown> {
  const { type, ...fields } = encodeArchiveShape(shape);
  const out: Record<string, unknown> = {
    id: shape.id,
    type,
    z: shape.z,
    bounds: shapeBounds(shape) ?? null,
    ...fields,
  };
  if (shape.stroke !== undefined) out.stroke = colorName(shape.stroke);
  if (shape.fill !== undefined) out.fill = colorName(shape.fill);
  if (!full) {
    if (shape.type === "path" && Array.isArray(shape.points)) {
      delete out.points;
      out.pointCount = shape.points.length / 2;
    }
    delete out.spans;
    delete out.image;
  }
  return out;
}

/**
 * The board in stacking order: legend, union bounds, and one page of shapes, optionally only those
 * intersecting `bounds`, listed in `ids`, `locked` (true) or unlocked (false), and/or in `group`.
 */
export function describeBoard(doc: PaintDoc, options?: unknown): Board | Fail {
  const args = parseArgs(
    options,
    ["bounds", "ids", "locked", "group", "detail", "offset", "limit"],
    "get_board",
  );
  if (isFail(args)) return args;
  const area = args.bounds === undefined ? undefined : parseBounds(args.bounds, "bounds");
  if (isFail(area)) return area;
  const { ids, locked, group, detail = "summary", offset = 0, limit = DEFAULT_LIMIT } = args;
  if (locked !== undefined && typeof locked !== "boolean") return fail("locked must be a boolean");
  if (group !== undefined && typeof group !== "string") return fail("group must be a string");
  if (ids !== undefined && (!Array.isArray(ids) || !ids.every((id) => typeof id === "string"))) {
    return fail("ids must be an array of shape ids");
  }
  if (detail !== "summary" && detail !== "full") return fail('detail must be "summary" or "full"');
  if (!isInt(offset) || offset < 0) return fail("offset must be a non-negative integer");
  if (!isInt(limit) || limit < 1 || limit > MAX_LIMIT) {
    return fail(`limit must be an integer from 1 to ${MAX_LIMIT}`);
  }

  const wanted = ids && new Set(ids as string[]);
  let bounds: Bounds | null = null;
  const matched: Shape[] = [];
  for (const shape of doc.shapes()) {
    if (wanted && !wanted.has(shape.id)) continue;
    if (locked !== undefined && locked !== (shape.locked === true)) continue;
    if (group !== undefined && shape.group !== group) continue;
    const b = shapeBounds(shape);
    if (area && !(b && intersects(b, area))) continue;
    matched.push(shape);
    bounds = unite(bounds, b);
  }
  const page = matched.slice(offset, offset + limit);
  const bg = doc.background();
  return {
    ok: true,
    background: { index: bg, name: colorName(bg) },
    palette: PALETTE.map(({ name, hex }, index) => ({ index, name, hex })),
    stickers: STICKERS.map((s) => s.id),
    bounds,
    total: matched.length,
    offset,
    shapes: page.map((shape) => describeShape(shape, detail === "full")),
    ...(offset + limit < matched.length ? { nextOffset: offset + limit } : {}),
  };
}
