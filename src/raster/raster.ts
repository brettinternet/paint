// Pure indexed-color rasterizer (SPEC "Rendering"). Every routine takes integer world coordinates,
// clips to the target raster, and writes palette indices, so a shape split across tiles produces
// exactly the pixels it would in one buffer.

/** Index of a pixel no shape has drawn. */
export const EMPTY = 255;

/** A palette-index buffer covering world pixels [x, x + width) × [y, y + height). */
export type Raster = { data: Uint8Array; x: number; y: number; width: number; height: number };

export function createRaster(x: number, y: number, width: number, height: number): Raster {
  return { data: new Uint8Array(width * height).fill(EMPTY), x, y, width, height };
}

/** Fills world pixels [x0, x1] on row `y` (inclusive). */
export function hspan(r: Raster, x0: number, x1: number, y: number, color: number): void {
  const row = y - r.y;
  if (row < 0 || row >= r.height) return;
  const a = Math.max(x0 - r.x, 0);
  const b = Math.min(x1 - r.x, r.width - 1);
  if (a > b) return;
  const base = row * r.width;
  r.data.fill(color, base + a, base + b + 1);
}

export function fillRect(r: Raster, x: number, y: number, w: number, h: number, color: number) {
  const y0 = Math.max(y, r.y);
  const y1 = Math.min(y + h, r.y + r.height);
  for (let row = y0; row < y1; row++) hspan(r, x, x + w - 1, row, color);
}

/** Offset from a point to the first row and column of a square tip `size` pixels wide. */
export function tipOffset(size: number): number {
  return -((size - 1) >> 1);
}

/** Stamps a square tip `size` pixels wide centered on (x, y); even sizes lean up and left. */
export function stamp(r: Raster, x: number, y: number, size: number, color: number): void {
  const o = tipOffset(size);
  fillRect(r, x + o, y + o, size, size, color);
}

/** Bresenham line from (x0, y0) to (x1, y1), stamping a square tip at every step. */
export function line(
  r: Raster,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  size: number,
  color: number,
): void {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    stamp(r, x, y, size, color);
    if (x === x1 && y === y1) return;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

/** Row spans of a convex shape: row `y0 + i` covers [left[i], right[i]], empty when left > right. */
type Spans = { y0: number; left: Int32Array; right: Int32Array };

const NONE_LEFT = 2 ** 30;
const NONE_RIGHT = -(2 ** 30);

/**
 * Rows of the bounds [x, x + w) × [y, y + h) that can affect `r` when outlined `width` pixels
 * thick, or undefined when none can.
 */
function rowWindow(r: Raster, y: number, h: number, width: number): [number, number] | undefined {
  const y0 = Math.max(y, r.y - width);
  const y1 = Math.min(y + h, r.y + r.height + width);
  return y0 < y1 ? [y0, y1] : undefined;
}

function rectSpans(x: number, w: number, y0: number, y1: number): Spans {
  const n = y1 - y0;
  return { y0, left: new Int32Array(n).fill(x), right: new Int32Array(n).fill(x + w - 1) };
}

/**
 * Pixels of the bounds [x, x + w) × [y, y + h) whose centers lie inside the inscribed ellipse:
 * a midpoint test, |2i + 1 - w|² / w² + |2j + 1 - h|² / h² ≤ 1, solved per row.
 */
function ellipseSpans(x: number, y: number, w: number, h: number, y0: number, y1: number): Spans {
  const n = y1 - y0;
  const left = new Int32Array(n);
  const right = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const dy = (2 * (y0 + i - y) + 1 - h) / h;
    const s = w * Math.sqrt(1 - dy * dy);
    const l = Math.ceil((w - 1 - s) / 2);
    const rr = Math.floor((w - 1 + s) / 2);
    left[i] = l <= rr ? x + l : NONE_LEFT;
    right[i] = l <= rr ? x + rr : NONE_RIGHT;
  }
  return { y0, left, right };
}

/**
 * Peels one pixel off a span shape. Odd steps remove pixels with a 4-neighbor outside and even
 * steps those with an 8-neighbor outside, so a 1px outline is 8-connected and thick outlines stay
 * close to uniform on diagonals. Rows beyond the window count as outside.
 */
function erode({ y0, left, right }: Spans, step: number): Spans {
  const n = left.length;
  const l = new Int32Array(n);
  const r = new Int32Array(n);
  const square = step % 2 === 0;
  for (let i = 0; i < n; i++) {
    const lu = i > 0 ? (left[i - 1] as number) : NONE_LEFT;
    const ld = i < n - 1 ? (left[i + 1] as number) : NONE_LEFT;
    const ru = i > 0 ? (right[i - 1] as number) : NONE_RIGHT;
    const rd = i < n - 1 ? (right[i + 1] as number) : NONE_RIGHT;
    const li = left[i] as number;
    const ri = right[i] as number;
    l[i] = square ? Math.max(li, lu, ld) + 1 : Math.max(li + 1, lu, ld);
    r[i] = square ? Math.min(ri, ru, rd) - 1 : Math.min(ri - 1, ru, rd);
  }
  return { y0, left: l, right: r };
}

function drawSpans(r: Raster, spans: Spans, fill?: number, stroke?: number, width = 1): void {
  const { y0, left, right } = spans;
  let inner = spans;
  if (stroke !== undefined) for (let step = 1; step <= width; step++) inner = erode(inner, step);
  for (let i = 0; i < left.length; i++) {
    const y = y0 + i;
    if (y < r.y || y >= r.y + r.height) continue;
    const l = left[i] as number;
    const rr = right[i] as number;
    if (l > rr) continue;
    if (fill !== undefined) hspan(r, l, rr, y, fill);
    if (stroke === undefined) continue;
    const il = inner.left[i] as number;
    const ir = inner.right[i] as number;
    if (il > ir) {
      hspan(r, l, rr, y, stroke);
    } else {
      hspan(r, l, il - 1, y, stroke);
      hspan(r, ir + 1, rr, y, stroke);
    }
  }
}

/** Rectangle in bounds [x, x + w) × [y, y + h): optional interior, then an inset outline. */
export function rect(
  r: Raster,
  x: number,
  y: number,
  w: number,
  h: number,
  fill?: number,
  stroke?: number,
  width = 1,
): void {
  if (w <= 0 || h <= 0) return;
  const rows = rowWindow(r, y, h, width);
  if (rows) drawSpans(r, rectSpans(x, w, rows[0], rows[1]), fill, stroke, width);
}

/** Ellipse inscribed in bounds [x, x + w) × [y, y + h): optional interior, then an inset outline. */
export function ellipse(
  r: Raster,
  x: number,
  y: number,
  w: number,
  h: number,
  fill?: number,
  stroke?: number,
  width = 1,
): void {
  if (w <= 0 || h <= 0) return;
  const rows = rowWindow(r, y, h, width);
  if (rows) drawSpans(r, ellipseSpans(x, y, w, h, rows[0], rows[1]), fill, stroke, width);
}
