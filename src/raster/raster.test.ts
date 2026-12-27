import { describe, expect, test } from "bun:test";
import type { Shape } from "../doc";
import { STAMPS } from "../tools/stamp";
import { hasEmoji } from "./emoji";
import { decodeSpans, floodFill } from "./fill";
import { createRaster, EMPTY, ellipse, line, type Raster, rect, spray, type Tip } from "./raster";
import { drawShape, shapeBounds, shapeEmojis } from "./shape";
import { STICKERS } from "./stickers";
import {
  caretOf,
  indexAt,
  layoutLines,
  smoothCaretOf,
  smoothIndexAt,
  smoothLayoutLines,
  wrapLines,
} from "./text";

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

describe("arrowheads", () => {
  const arrowShape = (dx: number, dy: number, width: number, arrow?: "end" | "both"): Shape => ({
    id: "a",
    type: "line",
    z: 1,
    x: 0,
    y: 0,
    points: [0, 0, dx, dy],
    stroke: 1,
    width,
    ...(arrow ? { arrow } : {}),
  });

  /** The line drawn into exactly its bounds. */
  const arrowLine = (dx: number, dy: number, width: number, arrow?: "end" | "both") => {
    const shape = arrowShape(dx, dy, width, arrow);
    const b = shapeBounds(shape);
    if (!b) throw new Error("no bounds");
    return draw(b.x1 - b.x0, b.y1 - b.y0, (r) => drawShape(r, shape), b.x0, b.y0);
  };

  test("horizontal, width 1, end", () => {
    expect(arrowLine(14, 0, 1, "end")).toEqual([
      "........1......",
      "........111....",
      "........11111..",
      "111111111111111",
      "........11111..",
      "........111....",
      "........1......",
    ]);
  });
  test("horizontal, width 1, both", () => {
    expect(arrowLine(14, 0, 1, "both")).toEqual([
      "......1.1......",
      "....111.111....",
      "..11111.11111..",
      "111111111111111",
      "..11111.11111..",
      "....111.111....",
      "......1.1......",
    ]);
  });
  test("vertical, width 1, end", () => {
    expect(arrowLine(0, 14, 1, "end")).toEqual([
      "...1...",
      "...1...",
      "...1...",
      "...1...",
      "...1...",
      "...1...",
      "...1...",
      "...1...",
      "1111111",
      ".11111.",
      ".11111.",
      "..111..",
      "..111..",
      "...1...",
      "...1...",
    ]);
  });
  test("vertical, width 1, both", () => {
    expect(arrowLine(0, 14, 1, "both")).toEqual([
      "...1...",
      "...1...",
      "..111..",
      "..111..",
      ".11111.",
      ".11111.",
      "1111111",
      "...1...",
      "1111111",
      ".11111.",
      ".11111.",
      "..111..",
      "..111..",
      "...1...",
      "...1...",
    ]);
  });
  test("45°, width 1, end", () => {
    expect(arrowLine(9, 9, 1, "end")).toEqual([
      "1.........",
      ".1........",
      "..1.......",
      "...1...1..",
      "....1.11..",
      ".....111..",
      "....11111.",
      "...111111.",
      "......111.",
      ".........1",
    ]);
  });
  test("45°, width 1, both", () => {
    expect(arrowLine(9, 9, 1, "both")).toEqual([
      "1.........",
      ".111......",
      ".111111...",
      ".11111.1..",
      "..111.11..",
      "..11.111..",
      "..1.11111.",
      "...111111.",
      "......111.",
      ".........1",
    ]);
  });
  test("arbitrary, width 1, end", () => {
    expect(arrowLine(13, -5, 1, "end")).toEqual([
      "......1.......",
      ".......1111111",
      ".......111111.",
      "......111111..",
      "....11..111...",
      "..11....11....",
      "11......1.....",
    ]);
  });
  test("arbitrary, width 1, both", () => {
    expect(arrowLine(13, -5, 1, "both")).toEqual([
      "......1.......",
      ".....1.1111111",
      "....11.111111.",
      "...111.11111..",
      "..11111.111...",
      ".111111.11....",
      "1111111.1.....",
      ".......1......",
    ]);
  });
  test("horizontal, width 5, end", () => {
    expect(arrowLine(32, 0, 5, "end")).toEqual([
      "....................1................",
      "....................111..............",
      "....................11111............",
      "....................1111111..........",
      "....................111111111........",
      "1111111111111111111111111111111......",
      "111111111111111111111111111111111....",
      "11111111111111111111111111111111111..",
      "111111111111111111111111111111111....",
      "1111111111111111111111111111111......",
      "....................111111111........",
      "....................1111111..........",
      "....................11111............",
      "....................111..............",
      "....................1................",
    ]);
  });
  test("horizontal, width 5, both", () => {
    expect(arrowLine(32, 0, 5, "both")).toEqual([
      "................1...1................",
      "..............111...111..............",
      "............11111...11111............",
      "..........1111111...1111111..........",
      "........111111111...111111111........",
      "......1111111111111111111111111......",
      "....11111111111111111111111111111....",
      "..111111111111111111111111111111111..",
      "....11111111111111111111111111111....",
      "......1111111111111111111111111......",
      "........111111111...111111111........",
      "..........1111111...1111111..........",
      "............11111...11111............",
      "..............111...111..............",
      "................1...1................",
    ]);
  });
  test("vertical, width 5, end", () => {
    expect(arrowLine(0, -32, 5, "end")).toEqual([
      "...............",
      "...............",
      ".......1.......",
      ".......1.......",
      "......111......",
      "......111......",
      ".....11111.....",
      ".....11111.....",
      "....1111111....",
      "....1111111....",
      "...111111111...",
      "...111111111...",
      "..11111111111..",
      "..11111111111..",
      ".1111111111111.",
      ".1111111111111.",
      "111111111111111",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
    ]);
  });
  test("vertical, width 5, both", () => {
    expect(arrowLine(0, -32, 5, "both")).toEqual([
      "...............",
      "...............",
      ".......1.......",
      ".......1.......",
      "......111......",
      "......111......",
      ".....11111.....",
      ".....11111.....",
      "....1111111....",
      "....1111111....",
      "...111111111...",
      "...111111111...",
      "..11111111111..",
      "..11111111111..",
      ".1111111111111.",
      ".1111111111111.",
      "111111111111111",
      ".....11111.....",
      ".....11111.....",
      ".....11111.....",
      "111111111111111",
      ".1111111111111.",
      ".1111111111111.",
      "..11111111111..",
      "..11111111111..",
      "...111111111...",
      "...111111111...",
      "....1111111....",
      "....1111111....",
      ".....11111.....",
      ".....11111.....",
      "......111......",
      "......111......",
      ".......1.......",
      ".......1.......",
      "...............",
      "...............",
    ]);
  });
  test("45°, width 5, end", () => {
    expect(arrowLine(-24, 24, 5, "end")).toEqual([
      "........................11111",
      ".......................111111",
      "......................1111111",
      ".....................11111111",
      "....................111111111",
      "...................111111111.",
      "..................111111111..",
      ".................111111111...",
      "................111111111....",
      "...............111111111.....",
      "..............111111111......",
      ".......1.....111111111.......",
      ".......11...111111111........",
      ".......111.111111111.........",
      "......1111111111111..........",
      "......111111111111...........",
      "......11111111111............",
      ".....11111111111.............",
      ".....1111111111..............",
      ".....11111111111.............",
      "....1111111111111............",
      "....11111111111111...........",
      "....11111111111..............",
      "...111111111.................",
      "...111111....................",
      "...111.......................",
      "..1..........................",
      ".............................",
      ".............................",
    ]);
  });
  test("45°, width 5, both", () => {
    expect(arrowLine(-24, 24, 5, "both")).toEqual([
      ".............................",
      ".............................",
      "..........................1..",
      ".......................111...",
      "....................111111...",
      ".................111111111...",
      "..............11111111111....",
      "...........11111111111111....",
      "............1111111111111....",
      ".............11111111111.....",
      "..............1111111111.....",
      ".......1.....11111111111.....",
      ".......11...11111111111......",
      ".......111.111111111111......",
      "......11111111111111111......",
      "......111111111111.111.......",
      "......11111111111...11.......",
      ".....11111111111.....1.......",
      ".....1111111111..............",
      ".....11111111111.............",
      "....1111111111111............",
      "....11111111111111...........",
      "....11111111111..............",
      "...111111111.................",
      "...111111....................",
      "...111.......................",
      "..1..........................",
      ".............................",
      ".............................",
    ]);
  });
  test("arbitrary, width 5, end", () => {
    expect(arrowLine(31, 13, 5, "end")).toEqual([
      "111111..............................",
      "11111111............................",
      "1111111111..........................",
      "111111111111........................",
      "111111111111111........1............",
      "..111111111111111......1............",
      "....111111111111111...111...........",
      "......111111111111111.1111..........",
      "........1111111111111111111.........",
      "...........11111111111111111........",
      ".............1111111111111111.......",
      "...............111111111111111......",
      ".................11111111111111.....",
      "...................1111111111111....",
      "..................111111111111111...",
      "..................1111111111111111..",
      ".................1..................",
      "....................................",
    ]);
  });
  test("arbitrary, width 5, both", () => {
    expect(arrowLine(31, 13, 5, "both")).toEqual([
      "....................................",
      "..................1.................",
      "..1111111111111111..................",
      "...111111111111111..................",
      "....1111111111111......1............",
      ".....1111111111111.....1............",
      "......11111111111111..111...........",
      ".......1111111111111111111..........",
      "........1111111111111111111.........",
      ".........1111111111111111111........",
      "..........1111111111111111111.......",
      "...........111..11111111111111......",
      "............1.....1111111111111.....",
      "............1......1111111111111....",
      "..................111111111111111...",
      "..................1111111111111111..",
      ".................1..................",
      "....................................",
    ]);
  });

  test("a line too short for its heads draws without them", () => {
    expect(arrowLine(5, 0, 1, "end")).toEqual(arrowLine(5, 0, 1));
    expect(arrowLine(11, 0, 1, "both")).toEqual(arrowLine(11, 0, 1));
    expect(arrowLine(19, 19, 5, "both")).toEqual(arrowLine(19, 19, 5));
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
      // The emoji spans two glyph columns.
      x1: 5 + 4 * 6 * 3,
      y1: -4 + 2 * 12 * 3,
    });
    expect(shapeBounds(shape("", 1))).toBeUndefined();
  });

  test("Latin with emoji leaves a 12 × 12 cell empty in the 16-color raster and reports its placement", () => {
    const s1 = { ...shape("z\u{1F600}a", 1), x: 10, y: 20 };
    expect(draw(24, 12, (r) => drawShape(r, s1), 10, 20)).toEqual([
      "........................",
      "........................",
      "........................",
      "11111..............111..",
      "....1.................1.",
      "...1...............1111.",
      "..1...............1...1.",
      ".1................1...1.",
      "11111..............1111.",
      "........................",
      "........................",
      "........................",
    ]);
    expect(shapeEmojis(s1)).toEqual([{ cluster: "\u{1F600}", x: 16, y: 20, size: 12 }]);
    const s2 = { ...shape("z\u{1F600}a", 2), x: 10, y: 20 };
    expect(shapeEmojis(s2)).toEqual([{ cluster: "\u{1F600}", x: 22, y: 20, size: 24 }]);
  });

  test("ZWJ, skin-tone, and flag sequences each occupy one 12 × 12 placement", () => {
    for (const seq of [
      "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}",
      "\u{1F44D}\u{1F3FD}",
      "\u{1F1FA}\u{1F1F8}",
    ]) {
      expect(shapeEmojis(shape(seq, 2))).toEqual([{ cluster: seq, x: 0, y: 0, size: 24 }]);
    }
    expect(STAMPS).toHaveLength(40);
    expect(new Set(STAMPS.map((s) => s.emoji)).size).toBe(STAMPS.length);
    for (const { emoji } of STAMPS) {
      expect(hasEmoji(emoji)).toBe(true);
      expect(shapeEmojis(shape(emoji, 1))).toEqual([{ cluster: emoji, x: 0, y: 0, size: 12 }]);
    }
    expect(STICKERS).toHaveLength(24);
    expect(new Set(STICKERS.map((s) => s.id)).size).toBe(STICKERS.length);
  });

  test("smooth fonts wrap proportionally, place carets accurately, and leave the 16-color raster clean", () => {
    // Proportional measurement: narrow 'i' = 3px, wide 'W' = 10px, space = 4px, others = 6px.
    const proportional = (s: string) => {
      let w = 0;
      for (const ch of s) w += ch === "i" ? 3 : ch === "W" ? 10 : ch === " " ? 4 : 6;
      return w;
    };
    const lines = smoothLayoutLines("iiii WWWW iii", "sans", 1, 30, proportional);
    expect(lines.map((l) => l.text)).toEqual(["iiii", "WWW", "W iii"]);
    expect(smoothCaretOf(lines, 4, "sans", 1, proportional)).toEqual({ line: 0, x: 12 });
    expect(smoothCaretOf(lines, 5, "sans", 1, proportional)).toEqual({ line: 1, x: 0 });
    expect(smoothCaretOf(lines, 8, "sans", 1, proportional)).toEqual({ line: 2, x: 0 });
    expect(smoothCaretOf(lines, 11, "sans", 1, proportional)).toEqual({ line: 2, x: 17 });
    // Midpoint between W (0..10) and space (10..14) is 12; x=11 lands before space (index 9).
    expect(smoothIndexAt(lines, 2, 11, "sans", 1, proportional)).toBe(9);
    expect(smoothIndexAt(lines, 2, 13, "sans", 1, proportional)).toBe(10);

    // Plain smooth text renders natively above tiles, leaving the indexed raster empty; a smooth
    // sticky note still draws its card and shadow into the indexed raster without bitmap glyphs.
    const plain: Shape = { ...shape("Hi", 1), font: "sans" };
    const plainBounds = shapeBounds(plain);
    if (!plainBounds) throw new Error("no bounds");
    const plainRaster = createRaster(0, 0, plainBounds.x1, plainBounds.y1);
    drawShape(plainRaster, plain);
    expect(plainRaster.data.every((v) => v === EMPTY)).toBe(true);

    const card: Shape = { ...shape("Hi", 1), font: "serif", fill: 11, w: 40 };
    const cardBounds = shapeBounds(card);
    if (!cardBounds) throw new Error("no bounds");
    const cardRaster = createRaster(0, 0, cardBounds.x1, cardBounds.y1);
    drawShape(cardRaster, card);
    // Card interior has only the yellow card fill (11) and Gray shadow (1), no stroke (1) glyphs inside.
    expect(cardRaster.data[5 * cardRaster.width + 5]).toBe(11);
    expect(cardRaster.data[(cardBounds.y1 - 1) * cardRaster.width + (cardBounds.x1 - 1)]).toBe(1);
  });
});

describe("notes", () => {
  const note = (text: string, scale: number, w: number): Shape => ({
    id: "n",
    type: "text",
    z: 1,
    x: 0,
    y: 0,
    text,
    scale,
    stroke: 0,
    fill: 11,
    w,
  });
  /** The note drawn with a margin of 3 px all round, so pixels outside its bounds show. */
  const drawNote = (s: Shape) => {
    const b = shapeBounds(s);
    if (!b) throw new Error("no bounds");
    return draw(b.x1 + 6, b.y1 + 6, (r) => drawShape(r, s), -3, -3);
  };

  test("card, 1 px Gray border, 4 px padding, and a 2 px Gray shadow at scale 1", () => {
    expect(drawNote(note("hi i", 1, 20))).toEqual([
      "............................",
      "............................",
      "............................",
      "...11111111111111111111.....",
      "...1bbbbbbbbbbbbbbbbbb1.....",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbb0bbbbbbb0bbbbbb111...",
      "...1bbb0bbbbbbbbbbbbbb111...",
      "...1bbb0000bbb00bbbbbb111...",
      "...1bbb0bbb0bbb0bbbbbb111...",
      "...1bbb0bbb0bbb0bbbbbb111...",
      "...1bbb0bbb0bbb0bbbbbb111...",
      "...1bbb0bbb0bbb0bbbbbb111...",
      "...1bbb0bbb0bbb00bbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbbb0bbbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbb00bbbbbbbbbbbb111...",
      "...1bbbbb0bbbbbbbbbbbb111...",
      "...1bbbbb0bbbbbbbbbbbb111...",
      "...1bbbbb0bbbbbbbbbbbb111...",
      "...1bbbbb0bbbbbbbbbbbb111...",
      "...1bbbbb00bbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1bbbbbbbbbbbbbbbbbb111...",
      "...1111111111111111111111...",
      ".....11111111111111111111...",
      ".....11111111111111111111...",
      "............................",
      "............................",
      "............................",
    ]);
  });

  // The S width: 14 columns at scale 1, 6 at scale 2.
  const cases: [string, string, string[], string[]][] = [
    ["short", "Buy milk and eggs", ["Buy milk and", "eggs"], ["Buy", "milk", "and", "eggs"]],
    [
      "overlong word",
      "a Supercalifragilistic",
      ["a", "Supercalifragi", "listic"],
      ["a", "Superc", "alifra", "gilist", "ic"],
    ],
    [
      "explicit newlines",
      "to do:\n\n  one  two",
      ["to do:", "", "  one  two"],
      ["to do:", "", "  one", "two"],
    ],
  ];
  for (const [name, text, scale1, scale2] of cases) {
    test(`${name} at S width wraps the same as plain text broken by hand, inside the card`, () => {
      for (const [scale, lines] of [
        [1, scale1],
        [2, scale2],
      ] as const) {
        const s = note(text, scale, 96);
        const pad = 4 * scale;
        const height = lines.length * 12 * scale + 2 * pad;
        expect(shapeBounds(s)).toEqual({ x0: 0, y0: 0, x1: 96 + 2, y1: height + 2 });
        const expected = createRaster(-3, -3, 96 + 8, height + 8);
        rect(expected, 2, 2, 96, height, 1);
        rect(expected, 0, 0, 96, height, 11, 1, 1);
        drawShape(expected, { ...note(lines.join("\n"), scale, 0), x: pad, y: pad });
        expect(drawNote(s)).toEqual(ascii(expected));
      }
    });
  }

  test("a one-line note's card is two lines tall at any scale and font, so it is easy to grab", () => {
    for (const scale of [1, 2]) {
      const height = 2 * 12 * scale + 2 * 4 * scale;
      for (const s of [
        note("hi", scale, 96),
        { ...note("hi", scale, 96), font: "sans" as const },
      ]) {
        expect(shapeBounds(s)).toEqual({ x0: 0, y0: 0, x1: 96 + 2, y1: height + 2 });
      }
      const r = createRaster(0, 0, 96, height);
      drawShape(r, note("hi", scale, 96));
      // The card's fill reaches the row above its bottom border.
      expect(r.data[(height - 2) * 96 + 48]).toBe(11);
    }
  });

  test("an emoji is one unbreakable two-column word; a ZWJ sequence is never split", () => {
    const wrap = (text: string, columns: number) =>
      wrapLines(text, columns).map((line) => line.join(""));
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    expect(wrap(`abcde${family}`, 6)).toEqual(["abcde", family]);
    expect(wrap("ok\u{1F44D}\u{1F3FD}go", 4)).toEqual(["ok\u{1F44D}\u{1F3FD}", "go"]);
    expect(wrap(`${family}${family}${family}`, 5)).toEqual([`${family}${family}`, family]);
    expect(wrap("\u2764\uFE0F \u2764\uFE0F", 2)).toEqual(["\u2764\uFE0F", "\u2764\uFE0F"]);
  });

  test("the editor's caret and taps follow the drawn lines, not a browser's breaks", () => {
    // A browser breaks after the hyphen; the rasterizer breaks at the space.
    const lines = layoutLines("aaaa aaaaaa-bbbbbb", 14);
    expect(lines.map((l) => l.clusters.join(""))).toEqual(["aaaa", "aaaaaa-bbbbbb"]);
    expect(caretOf(lines, 4)).toEqual({ line: 0, column: 4 });
    expect(caretOf(lines, 5)).toEqual({ line: 1, column: 0 });
    expect(caretOf(lines, 12)).toEqual({ line: 1, column: 7 });
    expect(indexAt(lines, 1, 7.2)).toBe(12);
    expect(indexAt(lines, 0, 20)).toBe(4);
    // A word split mid-way: the caret at the split starts the next line.
    const split = layoutLines("aaaaaaaaaa-bbbbbb", 14);
    expect(caretOf(split, 14)).toEqual({ line: 1, column: 0 });
    expect(caretOf(split, 17)).toEqual({ line: 1, column: 3 });
    // Overflowing spaces, an empty line, and an emoji's two columns.
    const mixed = layoutLines("aaaaaaaaaaaaaa   b\n\n\u{1F44D}c", 14);
    expect(caretOf(mixed, 16)).toEqual({ line: 0, column: 14 });
    expect(caretOf(mixed, 17)).toEqual({ line: 1, column: 0 });
    expect(caretOf(mixed, 19)).toEqual({ line: 2, column: 0 });
    expect(caretOf(mixed, 22)).toEqual({ line: 3, column: 2 });
    expect(indexAt(mixed, 2, 5)).toBe(19);
    expect(indexAt(mixed, 3, 0.9)).toBe(20);
    expect(indexAt(mixed, 3, 1.1)).toBe(22);
  });

  test("without a card color or width a note is plain text", () => {
    const plain: Shape = { ...note("hi", 1, 96) };
    delete plain.fill;
    expect(shapeBounds(plain)).toEqual({ x0: 0, y0: 0, x1: 12, y1: 12 });
    expect(shapeBounds({ ...note("hi", 1, 96), fill: 99 })).toEqual(shapeBounds(plain));
    expect(shapeBounds({ ...note("hi", 1, 0) })).toEqual(shapeBounds(plain));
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
    {
      id: "a",
      type: "line",
      z: 8,
      x: -14,
      y: 12,
      points: [0, 0, 24, -10],
      stroke: 5,
      width: 3,
      arrow: "both",
    },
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

describe("fill", () => {
  /** Parses `ascii` output back into a raster at (x, y). */
  const parse = (rows: string[], x = 0, y = 0) => {
    const r = createRaster(x, y, (rows[0] as string).length, rows.length);
    rows.forEach((line, row) => {
      [...line].forEach((c, col) => {
        if (c !== ".") r.data[row * r.width + col] = Number.parseInt(c, 16);
      });
    });
    return r;
  };

  /** Floods `rows` from (sx, sy) with color `a`, then draws the stored shape over the input. */
  const fill = (rows: string[], sx: number, sy: number, x = 0, y = 0) => {
    const result = floodFill(parse(rows, x, y), sx, sy, 10);
    if (typeof result === "string") return result;
    const out = parse(rows, x, y);
    drawShape(out, { id: "f", type: "fill", z: 1, ...result, fill: 10 });
    return ascii(out);
  };

  test("golden regions: rectangle, ellipse, concave, diagonal, island, white on empty", () => {
    expect(
      fill(
        draw(9, 7, (r) => rect(r, 1, 1, 7, 5, undefined, 0)),
        4,
        3,
      ),
    ).toEqual([
      ".........",
      ".0000000.",
      ".0aaaaa0.",
      ".0aaaaa0.",
      ".0aaaaa0.",
      ".0000000.",
      ".........",
    ]);
    // A 1px ellipse is 8-connected: the 4-connected flood stays inside it.
    expect(
      fill(
        draw(11, 9, (r) => ellipse(r, 1, 1, 9, 7, undefined, 0)),
        5,
        4,
      ),
    ).toEqual([
      "...........",
      "...00000...",
      "..0aaaaa0..",
      ".0aaaaaaa0.",
      ".0aaaaaaa0.",
      ".0aaaaaaa0.",
      "..0aaaaa0..",
      "...00000...",
      "...........",
    ]);
    const concave = [
      "..........",
      ".00000000.",
      ".0......0.",
      ".0.0000.0.",
      ".0.0..0.0.",
      ".000..000.",
      "..........",
    ];
    expect(fill(concave, -1, 1, -5, -3)).toEqual("open");
    expect(fill(concave, -3, -1, -5, -3)).toEqual([
      "..........",
      ".00000000.",
      ".0aaaaaa0.",
      ".0a0000a0.",
      ".0a0..0a0.",
      ".000..000.",
      "..........",
    ]);
    expect(
      fill([".......", "...1...", "..1.1..", ".1...1.", "..1.1..", "...1...", "......."], 3, 3),
    ).toEqual([".......", "...1...", "..1a1..", ".1aaa1.", "..1a1..", "...1...", "......."]);
    // A region of another color is an island; white and empty are one color.
    expect(
      fill(
        ["........", ".000000.", ".0.88..0", ".0.88330", ".0...330", ".000000.", "........"],
        2,
        2,
      ),
    ).toEqual(["........", ".000000.", ".0aaaaa0", ".0aaa330", ".0aaa330", ".000000.", "........"]);
    expect(fill(["....", ".88.", ".88.", "...."], 1, 1)).toEqual("open");
    expect(fill(["....", ".88.", ".88.", "...."], 0, 0)).toEqual("open");
  });

  test("a seed already in the fill color fills nothing", () => {
    expect(floodFill(parse(["...", ".a.", "..."]), 1, 1, 10)).toBe("same");
  });

  test("spans round-trip, and malformed bytes decode to an empty region", () => {
    // Two runs on row 0 and a run wider than 127 (two-byte varint) on row 1.
    const rows = [
      `${"0".repeat(202)}`,
      `0${".".repeat(200)}0`,
      `0.0.${".".repeat(197)}0`,
      `${"0".repeat(202)}`,
    ];
    const r = parse(rows);
    const result = floodFill(r, 1, 1, 10);
    if (typeof result === "string") throw new Error(result);
    expect(result).toMatchObject({ x: 1, y: 1, w: 200, h: 2 });
    const { rows: starts, runs } = decodeSpans(result.spans, result.w, result.h);
    expect([...starts]).toEqual([0, 2, 6]);
    expect([...runs]).toEqual([0, 200, 0, 1, 2, 200]);
    const empty = { rows: new Int32Array(1), runs: new Int32Array(0) };
    for (const bytes of [
      result.spans.subarray(0, result.spans.length - 1), // truncated
      Uint8Array.from([...result.spans, 0]), // trailing byte
      Uint8Array.from([1, 0, 201, 1, 0, 1]), // run past the box
      Uint8Array.from([1, 0, 0, 0]), // zero-length run
      Uint8Array.from([0xff, 0xff, 0xff, 0xff, 0xff]), // overlong varint
    ]) {
      expect(decodeSpans(bytes, 200, 2)).toEqual(empty);
    }
    const out = createRaster(0, 0, 4, 4);
    drawShape(out, {
      id: "f",
      type: "fill",
      z: 1,
      x: 0,
      y: 0,
      w: 4,
      h: 4,
      spans: Uint8Array.from([9]),
      fill: 1,
    });
    expect(out.data.every((v) => v === EMPTY)).toBe(true);
  });
});
