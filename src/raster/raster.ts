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

/**
 * Draws `pixels`, palette indices row by row `width` wide, with the top-left at (x, y) and each
 * pixel `scale` × `scale`. EMPTY pixels are transparent.
 */
export function blit(
  r: Raster,
  x: number,
  y: number,
  pixels: Uint8Array,
  width: number,
  scale: number,
): void {
  const height = pixels.length / width;
  if (x >= r.x + r.width || x + width * scale <= r.x) return;
  for (let row = 0; row < height; row++) {
    const top = y + row * scale;
    if (top >= r.y + r.height || top + scale <= r.y) continue;
    // Each run of one color is one rectangle.
    for (let c = 0; c < width; ) {
      const color = pixels[row * width + c] as number;
      let end = c + 1;
      while (end < width && pixels[row * width + end] === color) end++;
      if (color !== EMPTY) fillRect(r, x + c * scale, top, (end - c) * scale, scale, color);
      c = end;
    }
  }
}

/** Offset from a point to the first row and column of a square tip `size` pixels wide. */
export function tipOffset(size: number): number {
  return -((size - 1) >> 1);
}

export type Tip = "square" | "round" | "slash" | "backslash";

const masks = new Map<string, Int32Array>();

/**
 * Row spans of a tip mask `size` pixels square, relative to its top-left: row `i` covers columns
 * [mask[2i], mask[2i + 1]]. Round is the pixels whose centers lie in the inscribed circle; slash
 * and backslash are one-pixel diagonals.
 */
function tipMask(tip: Tip, size: number): Int32Array {
  const key = `${tip}${size}`;
  let mask = masks.get(key);
  if (mask) return mask;
  mask = new Int32Array(size * 2);
  for (let i = 0; i < size; i++) {
    let l = 0;
    let rr = size - 1;
    if (tip === "slash") l = rr = size - 1 - i;
    else if (tip === "backslash") l = rr = i;
    else if (tip === "round") {
      const dy = (2 * i + 1 - size) / size;
      const s = size * Math.sqrt(1 - dy * dy);
      l = Math.ceil((size - 1 - s) / 2);
      rr = Math.floor((size - 1 + s) / 2);
    }
    mask[2 * i] = l;
    mask[2 * i + 1] = rr;
  }
  masks.set(key, mask);
  return mask;
}

/** Stamps a tip `size` pixels wide centered on (x, y); even sizes lean up and left. */
export function stamp(
  r: Raster,
  x: number,
  y: number,
  size: number,
  color: number,
  tip: Tip = "square",
): void {
  const o = tipOffset(size);
  if (tip === "square") {
    fillRect(r, x + o, y + o, size, size, color);
    return;
  }
  const mask = tipMask(tip, size);
  for (let i = 0; i < size; i++) {
    hspan(
      r,
      x + o + (mask[2 * i] as number),
      x + o + (mask[2 * i + 1] as number),
      y + o + i,
      color,
    );
  }
}

/**
 * Bresenham line from (x0, y0) to (x1, y1), stamping a tip at every step. A one-pixel diagonal
 * tip moving diagonally across itself also stamps the corner between steps, so it leaves no gaps.
 */
export function line(
  r: Raster,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  size: number,
  color: number,
  tip: Tip = "square",
): void {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  // Diagonal moves across the tip, not along it.
  const corners = (tip === "slash" && sx === sy) || (tip === "backslash" && sx !== sy);
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    stamp(r, x, y, size, color, tip);
    if (x === x1 && y === y1) return;
    const e2 = 2 * err;
    const stepX = e2 >= dy;
    if (stepX) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      if (stepX && corners) stamp(r, x, y, size, color, tip);
      y += sy;
    }
  }
}

/** Mulberry32: a 32-bit seeded PRNG returning floats in [0, 1), exact in every JS engine. */
function prng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Calls `emit(px, py)` for each dot of a spray stroke, uniform in a disc of `radius` around
 * (x + px, y + py) for each pair of `points`. When `clip` is given, points whose disc lies outside
 * it are skipped.
 */
export function forEachSprayDot(
  x: number,
  y: number,
  points: readonly number[],
  seed: number,
  radius: number,
  dots: number,
  emit: (px: number, py: number) => void,
  clip?: Pick<Raster, "x" | "y" | "width" | "height">,
): void {
  const side = 2 * radius + 1;
  for (let i = 0; i + 1 < points.length; i += 2) {
    const cx = x + (points[i] as number);
    const cy = y + (points[i + 1] as number);
    if (clip) {
      if (cx + radius < clip.x || cx - radius >= clip.x + clip.width) continue;
      if (cy + radius < clip.y || cy - radius >= clip.y + clip.height) continue;
    }
    const rand = prng(seed ^ Math.imul(i >> 1, 0x9e3779b9));
    for (let n = 0; n < dots; n++) {
      let dx: number;
      let dy: number;
      do {
        dx = Math.floor(rand() * side) - radius;
        dy = Math.floor(rand() * side) - radius;
      } while (dx * dx + dy * dy > radius * radius);
      emit(cx + dx, cy + dy);
    }
  }
}

/**
 * Spray: `dots` pixels per point, uniform in a disc of `radius` around (x + px, y + py) for each
 * pair of the flat `points`. Each point draws from its own stream, seeded from `seed` and its
 * index, so the dots are a pure function of the arguments and points off the raster are skipped.
 * Repeated points add dots.
 */
export function spray(
  r: Raster,
  x: number,
  y: number,
  points: readonly number[],
  seed: number,
  radius: number,
  dots: number,
  color: number,
): void {
  forEachSprayDot(x, y, points, seed, radius, dots, (px, py) => hspan(r, px, px, py, color), r);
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

/**
 * Filled triangle: the pixels whose centers lie inside or on the triangle with integer pixel
 * vertices (ax, ay), (bx, by), (cx, cy). Exact integer edge tests, so it is the same in any tile.
 */
export function triangle(
  r: Raster,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  color: number,
): void {
  // Signed by the winding, so every inside pixel has edge values ≥ 0 either way.
  const s = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) < 0 ? -1 : 1;
  const edge = (x0: number, y0: number, x1: number, y1: number, x: number, y: number) =>
    s * ((x1 - x0) * (y - y0) - (y1 - y0) * (x - x0));
  const left = Math.max(Math.min(ax, bx, cx), r.x);
  const right = Math.min(Math.max(ax, bx, cx), r.x + r.width - 1);
  const top = Math.max(Math.min(ay, by, cy), r.y);
  const bottom = Math.min(Math.max(ay, by, cy), r.y + r.height - 1);
  const inside = (x: number, y: number) =>
    edge(ax, ay, bx, by, x, y) >= 0 &&
    edge(bx, by, cx, cy, x, y) >= 0 &&
    edge(cx, cy, ax, ay, x, y) >= 0;
  for (let y = top; y <= bottom; y++) {
    let x0 = left;
    while (x0 <= right && !inside(x0, y)) x0++;
    let x1 = right;
    while (x1 >= x0 && !inside(x1, y)) x1--;
    if (x0 <= x1) hspan(r, x0, x1, y, color);
  }
}
