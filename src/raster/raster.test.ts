import { describe, expect, test } from "bun:test";
import type { Shape } from "../doc";
import { createRaster, EMPTY, ellipse, line, type Raster, rect, spray, type Tip } from "./raster";
import { drawShape, shapeBounds } from "./shape";

/** One line per row: `.` for empty, otherwise the palette index in hex. */
const ascii = (r: Raster) =>
  Array.from({ length: r.height }, (_, row) =>
    Array.from(r.data.subarray(row * r.width, (row + 1) * r.width), (v) =>
      v === EMPTY ? "." : v.toString(16),
    ).join(""),
  );

const draw = (w: number, h: number, fn: (r: Raster) => void, x = 0, y = 0) => {
  const r = createRaster(x, y, w, h);
  fn(r);
  return ascii(r);
};

describe("golden buffers", () => {
  test("1px Bresenham line", () => {
    expect(draw(6, 3, (r) => line(r, 0, 0, 5, 2, 1, 1))).toEqual(["11....", "..11..", "....11"]);
  });

  test("width-5 line stamps a square tip at every step", () => {
    expect(draw(7, 7, (r) => line(r, 2, 2, 4, 4, 5, 5))).toEqual([
      "55555..",
      "555555.",
      "5555555",
      "5555555",
      "5555555",
      ".555555",
      "..55555",
    ]);
  });

  test("rectangle: 1px outline over fill, and a width-5 outline", () => {
    expect(draw(5, 4, (r) => rect(r, 0, 0, 5, 4, 2, 1, 1))).toEqual([
      "11111",
      "12221",
      "12221",
      "11111",
    ]);
    expect(draw(11, 11, (r) => rect(r, 0, 0, 11, 11, undefined, 3, 5))).toEqual([
      ...Array(5).fill("33333333333"),
      "33333.33333",
      ...Array(5).fill("33333333333"),
    ]);
  });

  test("ellipse: solid, 8-connected 1px outline, and width-2 outline", () => {
    expect(draw(7, 5, (r) => ellipse(r, 0, 0, 7, 5, 4))).toEqual([
      ".44444.",
      "4444444",
      "4444444",
      "4444444",
      ".44444.",
    ]);
    expect(draw(7, 5, (r) => ellipse(r, 0, 0, 7, 5, undefined, 1, 1))).toEqual([
      ".11111.",
      "1.....1",
      "1.....1",
      "1.....1",
      ".11111.",
    ]);
    expect(draw(8, 8, (r) => ellipse(r, 0, 0, 8, 8, undefined, 1, 2))).toEqual([
      "..1111..",
      ".111111.",
      "111..111",
      "11....11",
      "11....11",
      "111..111",
      ".111111.",
      "..1111..",
    ]);
  });

  test("shapes clip to a raster that starts at negative world coordinates", () => {
    // The raster covers world [-3, 1) × [-2, 1); the rect's top-left corner falls inside it.
    const shape: Shape = {
      id: "r",
      type: "rect",
      z: 1,
      x: -2,
      y: -1,
      w: 6,
      h: 6,
      stroke: 1,
      fill: 2,
    };
    expect(draw(4, 3, (r) => drawShape(r, shape), -3, -2)).toEqual(["....", ".111", ".122"]);
  });
});

describe("text", () => {
  const shape = (text: string, scale: number): Shape => ({
    id: "t",
    type: "text",
    z: 1,
    x: 0,
    y: 0,
    text,
    scale,
    stroke: 1,
  });
  const drawText = (text: string, scale: number) => {
    const s = shape(text, scale);
    const b = shapeBounds(s);
    if (!b) throw new Error("no bounds");
    return draw(b.x1, b.y1, (r) => drawShape(r, s));
  };
  const blank = (w: number, n: number) => Array<string>(n).fill(".".repeat(w));

  test("glyphs at scale 1 fill 6 × 12 cells in the stroke color", () => {
    expect(drawText("Hi", 1)).toEqual([
      "............",
      "1...1...1...",
      "1...1.......",
      "1...1..11...",
      "11111...1...",
      "1...1...1...",
      "1...1...1...",
      "1...1...1...",
      "1...1...11..",
      ...blank(12, 3),
    ]);
  });

  test("scale 2 doubles every font pixel; lines stack a cell apart", () => {
    const i = [
      "............",
      "....11......",
      "............",
      "..1111......",
      "....11......",
      "....11......",
      "....11......",
      "....11......",
      "....1111....",
      "............",
      "............",
      "............",
    ].flatMap((row) => [row, row]);
    expect(drawText("i\ni", 2)).toEqual([...i, ...i]);
  });

  test("a character outside the font draws a box; bounds span the widest line", () => {
    expect(drawText("\u4e00", 1)).toEqual([
      "......",
      "11111.",
      "1...1.",
      "1...1.",
      "1...1.",
      "1...1.",
      "1...1.",
      "1...1.",
      "1...1.",
      "1...1.",
      "11111.",
      ...blank(6, 1),
    ]);
    expect(shapeBounds({ ...shape("ab\nc\u{1F600}d", 3), x: 5, y: -4 })).toEqual({
      x0: 5,
      y0: -4,
      x1: 5 + 3 * 6 * 3,
      y1: -4 + 2 * 12 * 3,
    });
    expect(shapeBounds(shape("", 1))).toBeUndefined();
  });
});

describe("brush tips", () => {
  const brush = (tip: Tip, size: number): Shape => ({
    id: "b",
    type: "path",
    z: 1,
    x: 0,
    y: 0,
    points: [4, 4, 8, 8],
    stroke: 1,
    brush: "brush",
    tip,
    size,
  });

  test("every tip at medium size stamps its mask along a diagonal stroke", () => {
    const out = Object.fromEntries(
      (["square", "round", "slash", "backslash"] as const).map((tip) => [
        tip,
        draw(13, 13, (r) => drawShape(r, brush(tip, 2))),
      ]),
    );
    expect(out).toEqual({
      square: [
        ".............",
        ".............",
        "..11111......",
        "..111111.....",
        "..1111111....",
        "..11111111...",
        "..111111111..",
        "...11111111..",
        "....1111111..",
        ".....111111..",
        "......11111..",
        ".............",
        ".............",
      ],
      round: [
        ".............",
        ".............",
        ".............",
        "....11.......",
        "...1111......",
        "...11111.....",
        "....11111....",
        ".....11111...",
        "......11111..",
        ".......1111..",
        "........11...",
        ".............",
        ".............",
      ],
      // Across the tip: corners between diagonal steps keep the ribbon solid.
      slash: [
        ".............",
        ".............",
        "......11.....",
        ".....1111....",
        "....111111...",
        "...11111111..",
        "..111111111..",
        "...1111111...",
        "....11111....",
        ".....111.....",
        "......1......",
        ".............",
        ".............",
      ],
      // Along the tip: a one-pixel line.
      backslash: [
        ".............",
        ".............",
        "..1..........",
        "...1.........",
        "....1........",
        ".....1.......",
        "......1......",
        ".......1.....",
        "........1....",
        ".........1...",
        "..........1..",
        ".............",
        ".............",
      ],
    });
  });

  test("the round tip at all three sizes", () => {
    const out = [1, 2, 3].map((size) => draw(13, 13, (r) => drawShape(r, brush("round", size))));
    expect(out).toEqual([
      [
        ".............",
        ".............",
        ".............",
        ".............",
        "....1........",
        ".....1.......",
        "......1......",
        ".......1.....",
        "........1....",
        ".............",
        ".............",
        ".............",
        ".............",
      ],
      [
        ".............",
        ".............",
        ".............",
        "....11.......",
        "...1111......",
        "...11111.....",
        "....11111....",
        ".....11111...",
        "......11111..",
        ".......1111..",
        "........11...",
        ".............",
        ".............",
      ],
      [
        ".............",
        "...111.......",
        "..11111......",
        ".1111111.....",
        ".11111111....",
        ".111111111...",
        "..111111111..",
        "...111111111.",
        "....11111111.",
        ".....1111111.",
        "......11111..",
        ".......111...",
        ".............",
      ],
    ]);
  });
});

describe("spray", () => {
  const count = (points: number[], seed: number) => {
    const r = createRaster(-20, -20, 40, 40);
    spray(r, 0, 0, points, seed, 8, 12, 1);
    return { data: r.data, dots: r.data.filter((v) => v !== EMPTY).length };
  };

  test("dots are a pure function of points, seed, and size; dwelling adds dots", () => {
    const points = [0, 0, 3, 1, 3, 1];
    expect(count(points, 42).data).toEqual(count([...points], 42).data);
    expect(count(points, 42).data).not.toEqual(count(points, 43).data);
    const once = count([0, 0], 7).dots;
    const dwelt = count([0, 0, 0, 0, 0, 0, 0, 0], 7).dots;
    expect(once).toBeGreaterThan(0);
    expect(dwelt).toBeGreaterThan(once);
  });
});

describe("tile boundaries", () => {
  const shapes: Shape[] = [
    { id: "l", type: "line", z: 1, x: -9, y: -7, points: [0, 0, 19, 13], stroke: 3, width: 5 },
    { id: "e", type: "ellipse", z: 2, x: -6, y: -5, w: 13, h: 11, stroke: 1, fill: 9, width: 3 },
    { id: "r", type: "rect", z: 3, x: -1, y: -9, w: 9, h: 5, stroke: 6, width: 2 },
    {
      id: "p",
      type: "path",
      z: 4,
      x: 0,
      y: 0,
      points: [-8, 6, -1, -1, 6, 4],
      stroke: 10,
      brush: "pencil",
    },
    {
      id: "b",
      type: "path",
      z: 5,
      x: 2,
      y: -3,
      points: [-7, 0, 5, 9, 9, -6],
      stroke: 12,
      brush: "brush",
      tip: "round",
      size: 3,
    },
    {
      id: "s",
      type: "path",
      z: 6,
      x: -1,
      y: 1,
      points: [-3, -3, -3, -3, 0, 2, 4, 4],
      stroke: 4,
      brush: "spray",
      seed: 99,
      size: 3,
    },
    { id: "t", type: "text", z: 7, x: -11, y: -13, text: "Aé\n一g", stroke: 2, scale: 2 },
  ];

  test("drawing into 8×8 tiles and stitching equals drawing into one buffer", () => {
    const whole = createRaster(-16, -16, 32, 32);
    for (const s of shapes) drawShape(whole, s);
    const stitched = createRaster(-16, -16, 32, 32);
    for (let ty = -2; ty < 2; ty++) {
      for (let tx = -2; tx < 2; tx++) {
        const tile = createRaster(tx * 8, ty * 8, 8, 8);
        for (const s of shapes) drawShape(tile, s);
        for (let row = 0; row < 8; row++) {
          const src = tile.data.subarray(row * 8, row * 8 + 8);
          stitched.data.set(src, (ty * 8 + 16 + row) * 32 + tx * 8 + 16);
        }
      }
    }
    expect(ascii(stitched)).toEqual(ascii(whole));
    // Every drawn pixel lies within its shape's bounds.
    for (const s of shapes) {
      const b = shapeBounds(s);
      if (!b) throw new Error(`no bounds for ${s.id}`);
      const only = createRaster(-16, -16, 32, 32);
      drawShape(only, s);
      only.data.forEach((v, i) => {
        if (v === EMPTY) return;
        const x = (i % 32) - 16;
        const y = Math.floor(i / 32) - 16;
        expect(x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1).toBe(true);
      });
    }
  });
});
