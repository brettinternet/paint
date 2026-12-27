import { encodeArchiveJson, encodeSvg, parseArchive, placeArchiveShapes } from "../archive";
import type { Author, PaintDoc } from "../doc";
import { type Bounds, unionBounds } from "../raster/shape";
import { type Fail, fail, isFail, isInt, parseArgs, parseIds } from "./common";

/** Most ids a mutation reports, so its result stays small. */
export const MAX_RESULT_IDS = 500;

export type Imported = { ok: true; count: number; bounds: Bounds | null; ids?: string[] };

/**
 * Inserts a `.paint.svg` or `.paint.json` archive with fresh ids on top, as one undo step,
 * centered on `at` when given. The background is left alone, as with File → Import. Shapes the
 * archive does not attribute are by `author` (else the document's own author).
 */
export function importArchive(
  doc: PaintDoc,
  data: unknown,
  at?: unknown,
  author?: Author,
): Imported | Fail {
  if (typeof data !== "string" && !(data instanceof Uint8Array)) {
    return fail("data must be the text of a .paint.svg or .paint.json archive");
  }
  let center: [number, number] | undefined;
  if (at !== undefined) {
    const point = parseArgs(at, ["x", "y"], "at");
    if (isFail(point)) return point;
    if (!isInt(point.x) || !isInt(point.y)) return fail("at needs integer x and y");
    center = [point.x, point.y];
  }
  const parsed = parseArchive(data);
  if (!parsed.ok) return parsed;
  const shapes = author ? parsed.shapes.map((s) => ({ ...s, by: s.by ?? author })) : parsed.shapes;
  const ids = placeArchiveShapes(doc, shapes, center);
  const placed = ids.flatMap((id) => doc.get(id) ?? []);
  return {
    ok: true,
    count: ids.length,
    bounds: unionBounds(placed) ?? null,
    ...(ids.length <= MAX_RESULT_IDS ? { ids } : {}),
  };
}

/** The board, or `ids`, as an archive with its background: `.paint.svg` (default) or JSON. */
export function exportArchive(
  doc: PaintDoc,
  options?: unknown,
): { ok: true; format: "svg" | "json"; data: string } | Fail {
  const args = parseArgs(options, ["format", "ids"], "export_archive");
  if (isFail(args)) return args;
  const { format = "svg" } = args;
  if (format !== "svg" && format !== "json") return fail('format must be "svg" or "json"');
  const ids = args.ids === undefined ? undefined : parseIds(doc, args.ids, "ids");
  if (isFail(ids)) return ids;
  const wanted = ids && new Set(ids);
  const shapes = doc.shapes().filter((s) => !wanted || wanted.has(s.id));
  const bg = doc.background();
  const data = format === "svg" ? encodeSvg(shapes, bg) : encodeArchiveJson(shapes, bg);
  return { ok: true, format, data };
}
