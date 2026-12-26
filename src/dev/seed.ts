import type { NewShape, PaintDoc } from "../doc";
import { floodFill } from "../raster/fill";
import { createRaster, ellipse } from "../raster/raster";

/** Deterministic PRNG returning floats in [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TIPS = ["square", "round", "slash", "backslash"] as const;
const WORDS = ["paint", "hello", "board", "sketch", "pixel", "draw", "color", "idea"];

/**
 * Dev only: fills `doc` with `count` reproducible shapes (seeded by `count`) at a constant density
 * of about 200 shapes per 1024 × 1024 world pixels, centered on the origin. Every shape kind
 * appears in roughly equal numbers: rectangles, ellipses, lines, pencil, brush, and spray paths,
 * text, and fills.
 */
export function seedBoard(doc: PaintDoc, count: number): void {
  const rand = mulberry32(count);
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const pick = <T>(items: readonly T[]) => items[int(0, items.length - 1)] as T;
  const walk = (steps: number, reach: number) => {
    const points = [0, 0];
    let px = 0;
    let py = 0;
    for (let n = steps; n > 0; n--) {
      px += int(-reach, reach);
      py += int(-reach, reach);
      points.push(px, py);
    }
    return points;
  };
  const half = Math.round((Math.sqrt(count / 200) * 1024) / 2);
  doc.batch(() => {
    for (let i = 0; i < count; i++) {
      const x = int(-half, half);
      const y = int(-half, half);
      const stroke = int(0, 15);
      const kind = int(0, 7);
      let shape: NewShape;
      if (kind === 0 || kind === 1) {
        const fill = rand() < 0.5 ? int(0, 15) : undefined;
        shape = {
          type: kind === 0 ? "rect" : "ellipse",
          x,
          y,
          w: int(4, 120),
          h: int(4, 120),
          stroke,
          width: int(1, 5),
          ...(fill === undefined ? {} : { fill }),
        };
      } else if (kind === 2) {
        shape = {
          type: "line",
          x,
          y,
          points: [0, 0, int(-150, 150), int(-150, 150)],
          stroke,
          width: int(1, 5),
        };
      } else if (kind === 3) {
        shape = { type: "path", x, y, points: walk(int(10, 80), 6), stroke, brush: "pencil" };
      } else if (kind === 4) {
        shape = {
          type: "path",
          x,
          y,
          points: walk(int(10, 80), 6),
          stroke,
          brush: "brush",
          tip: pick(TIPS),
          size: int(1, 3),
        };
      } else if (kind === 5) {
        shape = {
          type: "path",
          x,
          y,
          points: walk(int(10, 60), 4),
          stroke,
          brush: "spray",
          size: int(1, 3),
          seed: int(0, 0x7fffffff),
        };
      } else if (kind === 6) {
        const text = Array.from({ length: int(1, 3) }, () => pick(WORDS)).join(" ");
        shape = { type: "text", x, y, text, scale: int(1, 4), stroke };
      } else {
        // A fill region as the fill tool records it: the inside of a closed ellipse.
        const w = int(8, 120);
        const h = int(8, 120);
        const r = createRaster(x - 1, y - 1, w + 2, h + 2);
        ellipse(r, x, y, w, h, undefined, 0, 1);
        // Not white (8): the empty inside already shows white.
        const fill = stroke === 8 ? 9 : stroke;
        const region = floodFill(r, x + (w >> 1), y + (h >> 1), fill);
        if (typeof region === "string") continue;
        shape = { type: "fill", ...region, fill };
      }
      doc.add(shape);
    }
  });
}
