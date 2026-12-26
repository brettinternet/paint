// Fill regions (SPEC "Rendering"): the flood that computes one at the click, and the span encoding
// that stores and draws it. A region is a `w × h` box of rows; each row is a varint run count, then
// per run a varint gap (from the previous run's end, or the box's left edge) and a varint length.

import { DEFAULT_BACKGROUND } from "../palette";
import { EMPTY, hspan, type Raster } from "./raster";

/** Side of the world-pixel window a flood may cover; reaching its edge means the area is open. */
export const FILL_WINDOW = 2048;

/** Marks flooded cells in the scratch raster; never a palette index. */
const FLOODED = 254;

export type FillRegion = { x: number; y: number; w: number; h: number; spans: Uint8Array };

/**
 * Floods `r` 4-connected from world pixel (sx, sy) over cells showing the seed's color, empty
 * counting as `bg`. Returns the region, `"same"` when the seed already shows `color`, or `"open"`
 * when the flood reaches the raster's edge. Overwrites flooded cells of `r`.
 */
export function floodFill(
  r: Raster,
  sx: number,
  sy: number,
  color: number,
  bg = DEFAULT_BACKGROUND,
): FillRegion | "same" | "open" {
  const { data, width: W, height: H } = r;
  const x = sx - r.x;
  const y = sy - r.y;
  if (x < 0 || y < 0 || x >= W || y >= H) return "open";
  const seed = data[y * W + x] as number;
  const target = seed === EMPTY ? bg : seed;
  if (target === color) return "same";
  const alt = target === bg ? EMPTY : target;
  const matches = (i: number) => {
    const v = data[i];
    return v === target || v === alt;
  };
  let minX = x;
  let maxX = x;
  let minY = y;
  let maxY = y;
  const stack = [x, y];
  while (stack.length) {
    const cy = stack.pop() as number;
    const cx = stack.pop() as number;
    const row = cy * W;
    if (!matches(row + cx)) continue;
    let l = cx;
    while (l > 0 && matches(row + l - 1)) l--;
    let rr = cx;
    while (rr < W - 1 && matches(row + rr + 1)) rr++;
    if (l === 0 || rr === W - 1 || cy === 0 || cy === H - 1) return "open";
    data.fill(FLOODED, row + l, row + rr + 1);
    if (l < minX) minX = l;
    if (rr > maxX) maxX = rr;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;
    for (const ny of [cy - 1, cy + 1]) {
      const base = ny * W;
      let inRun = false;
      for (let i = l; i <= rr; i++) {
        const m = matches(base + i);
        if (m && !inRun) stack.push(i, ny);
        inRun = m;
      }
    }
  }
  const bytes: number[] = [];
  const runs: number[] = [];
  for (let row = minY; row <= maxY; row++) {
    const base = row * W;
    runs.length = 0;
    for (let i = minX; i <= maxX; i++) {
      if (data[base + i] !== FLOODED) continue;
      const start = i;
      while (i + 1 <= maxX && data[base + i + 1] === FLOODED) i++;
      runs.push(start - minX, i + 1 - minX);
    }
    varint(bytes, runs.length / 2);
    let end = 0;
    for (let k = 0; k < runs.length; k += 2) {
      varint(bytes, (runs[k] as number) - end);
      varint(bytes, (runs[k + 1] as number) - (runs[k] as number));
      end = runs[k + 1] as number;
    }
  }
  return {
    x: r.x + minX,
    y: r.y + minY,
    w: maxX - minX + 1,
    h: maxY - minY + 1,
    spans: Uint8Array.from(bytes),
  };
}

function varint(out: number[], value: number): void {
  let n = value;
  while (n >= 0x80) {
    out.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  out.push(n);
}

/** Runs per row: row `i` covers relative columns [runs[k], runs[k + 1]) for k in [rows[i], rows[i + 1]). */
export type DecodedSpans = { rows: Int32Array; runs: Int32Array };

const EMPTY_SPANS: DecodedSpans = { rows: new Int32Array(1), runs: new Int32Array(0) };

/**
 * Decodes `spans` for a `w × h` region. Bytes that are malformed, or whose runs leave the box,
 * decode to an empty region.
 */
export function decodeSpans(spans: Uint8Array, w: number, h: number): DecodedSpans {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0 || h > spans.length) {
    return EMPTY_SPANS;
  }
  let p = 0;
  const read = () => {
    let n = 0;
    for (let shift = 0; shift < 28; shift += 7) {
      if (p >= spans.length) return -1;
      const b = spans[p++] as number;
      n |= (b & 0x7f) << shift;
      if (b < 0x80) return n;
    }
    return -1;
  };
  const rows = new Int32Array(h + 1);
  const runs: number[] = [];
  for (let i = 0; i < h; i++) {
    const count = read();
    if (count < 0 || count > w) return EMPTY_SPANS;
    let end = 0;
    for (let k = 0; k < count; k++) {
      const gap = read();
      const len = read();
      if (gap < 0 || len <= 0) return EMPTY_SPANS;
      const start = end + gap;
      end = start + len;
      if (end > w) return EMPTY_SPANS;
      runs.push(start, end);
    }
    rows[i + 1] = runs.length;
  }
  if (p !== spans.length) return EMPTY_SPANS;
  return { rows, runs: Int32Array.from(runs) };
}

const decoded = new WeakMap<Uint8Array, { w: number; h: number; spans: DecodedSpans }>();

/** Draws the region `spans` describes at (x, y) in `color`, decoding each byte array once. */
export function drawFill(
  r: Raster,
  x: number,
  y: number,
  w: number,
  h: number,
  spans: Uint8Array,
  color: number,
): void {
  let entry = decoded.get(spans);
  if (!entry || entry.w !== w || entry.h !== h) {
    entry = { w, h, spans: decodeSpans(spans, w, h) };
    decoded.set(spans, entry);
  }
  const { rows, runs } = entry.spans;
  const i0 = Math.max(r.y - y, 0);
  const i1 = Math.min(r.y + r.height - y, rows.length - 1);
  for (let i = i0; i < i1; i++) {
    for (let k = rows[i] as number; k < (rows[i + 1] as number); k += 2) {
      hspan(r, x + (runs[k] as number), x + (runs[k + 1] as number) - 1, y + i, color);
    }
  }
}
