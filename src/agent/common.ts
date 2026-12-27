import type { PaintDoc } from "../doc";
import { PALETTE } from "../palette";
import type { Bounds } from "../raster/shape";

// Shared argument checks for the agent core. Every argument is untrusted and failures are values.

export type Fail = { ok: false; error: string };
export const fail = (error: string): Fail => ({ ok: false, error });

export type Args = Record<string, unknown>;

export function isRecord(value: unknown): value is Args {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export const isInt = (value: unknown): value is number => Number.isSafeInteger(value);

/** An error naming the first field of `value` outside `allowed`, else undefined. */
export function unknownField(
  value: Args,
  allowed: readonly string[],
  where: string,
): string | undefined {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) return `${where}: unknown field "${key}"`;
  }
  return undefined;
}

/** `value` as an object of `allowed` fields; `undefined` reads as empty. */
export function parseArgs(value: unknown, allowed: readonly string[], where: string): Args | Fail {
  if (value === undefined) return {};
  if (!isRecord(value)) return fail(`${where}: arguments must be an object`);
  const error = unknownField(value, allowed, where);
  return error ? fail(error) : value;
}

export const isFail = (value: unknown): value is Fail =>
  isRecord(value) && (value as { ok?: unknown }).ok === false;

const COLOR_INDEX = new Map(PALETTE.map((c, i) => [c.name.toLowerCase(), i]));

/** A palette index from an index `0..15` or a color name in any case. */
export function parseColor(value: unknown): number | undefined {
  if (isInt(value)) return value >= 0 && value < PALETTE.length ? value : undefined;
  return typeof value === "string" ? COLOR_INDEX.get(value.toLowerCase()) : undefined;
}

export const colorName = (index: number): string | null => PALETTE[index]?.name ?? null;

export const COLOR_ERROR = `must be a palette index 0-15 or one of ${PALETTE.map((c) => c.name).join(", ")}`;

/** Half-open integer bounds with `x1 > x0` and `y1 > y0`. */
export function parseBounds(value: unknown, where: string): Bounds | Fail {
  if (!isRecord(value)) return fail(`${where} must be an object { x0, y0, x1, y1 }`);
  const error = unknownField(value, ["x0", "y0", "x1", "y1"], where);
  if (error) return fail(error);
  const { x0, y0, x1, y1 } = value;
  if (!isInt(x0) || !isInt(y0) || !isInt(x1) || !isInt(y1) || x1 <= x0 || y1 <= y0) {
    return fail(`${where} needs integers x0 < x1 and y0 < y1`);
  }
  return { x0, y0, x1, y1 };
}

/** A list of shape ids that all exist in `doc`. */
export function parseIds(doc: PaintDoc, value: unknown, where: string): string[] | Fail {
  if (!Array.isArray(value) || !value.every((id) => typeof id === "string")) {
    return fail(`${where} must be an array of shape ids`);
  }
  for (const id of value) if (!doc.get(id)) return fail(`${where}: unknown shape "${id}"`);
  return value;
}

export const intersects = (a: Bounds, b: Bounds) =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

export const unite = (a: Bounds | null, b: Bounds | undefined | null): Bounds | null =>
  !b
    ? a
    : !a
      ? b
      : {
          x0: Math.min(a.x0, b.x0),
          y0: Math.min(a.y0, b.y0),
          x1: Math.max(a.x1, b.x1),
          y1: Math.max(a.y1, b.y1),
        };
