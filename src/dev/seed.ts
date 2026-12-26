import type { NewShape, PaintDoc } from "../doc";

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

/**
 * Dev only: fills `doc` with `count` reproducible shapes (seeded by `count`) at a constant density
 * of about 200 shapes per 1024 × 1024 world pixels, centered on the origin.
 */
export function seedBoard(doc: PaintDoc, count: number): void {
  const rand = mulberry32(count);
  const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
  const half = Math.round((Math.sqrt(count / 200) * 1024) / 2);
  doc.batch(() => {
    for (let i = 0; i < count; i++) {
      const x = int(-half, half);
      const y = int(-half, half);
      const stroke = int(0, 15);
      const kind = int(0, 3);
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
      } else {
        const points = [0, 0];
        let px = 0;
        let py = 0;
        for (let n = int(10, 80); n > 0; n--) {
          px += int(-6, 6);
          py += int(-6, 6);
          points.push(px, py);
        }
        shape = { type: "path", x, y, points, stroke, brush: "pencil" };
      }
      doc.add(shape);
    }
  });
}
