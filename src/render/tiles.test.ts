import { describe, expect, test } from "bun:test";
import { PaintDoc } from "../doc";
import { createRaster } from "../raster/raster";
import { drawShape } from "../raster/shape";
import { TILE, TileIndex } from "./tiles";

const sorted = (set: Set<string>) => [...set].sort();

describe("TileIndex", () => {
  test("changing or removing one shape dirties only the tiles it touched", () => {
    const doc = new PaintDoc();
    // Spans tiles (-1..0, -1..0).
    const big = doc.add({ type: "ellipse", x: -40, y: -30, w: 90, h: 70, stroke: 1, width: 3 });
    // Inside tile (1, 0) only.
    const small = doc.add({ type: "rect", x: 300, y: 10, w: 20, h: 20, fill: 4 });
    // Crosses tiles (2, 0) and (2, 1).
    const line = doc.add({ type: "line", x: 600, y: 250, points: [0, 0, 10, 20], stroke: 2 });
    const index = new TileIndex();
    index.attach(doc);
    expect(sorted(index.dirty)).toEqual(["-1,-1", "-1,0", "0,-1", "0,0", "1,0", "2,0", "2,1"]);

    index.dirty.clear();
    doc.patch(small, { stroke: 3 });
    expect(sorted(index.dirty)).toEqual(["1,0"]);

    index.dirty.clear();
    doc.patch(small, { x: 250 }); // now straddles tiles (0, 0) and (1, 0)
    expect(sorted(index.dirty)).toEqual(["0,0", "1,0"]);

    index.dirty.clear();
    doc.patch(line, { y: 100 }); // leaves (2, 1) for (2, 0) alone
    expect(sorted(index.dirty)).toEqual(["2,0", "2,1"]);
    expect(index.has("2,1")).toBe(false);

    index.dirty.clear();
    doc.remove(big);
    expect(sorted(index.dirty)).toEqual(["-1,-1", "-1,0", "0,-1", "0,0"]);
    expect(index.has("-1,-1")).toBe(false);
    expect(index.has("0,0")).toBe(true);

    index.dirty.clear();
    index.setHidden(new Set([small]));
    expect(sorted(index.dirty)).toEqual(["0,0", "1,0"]);
    index.dirty.clear();
    doc.patch(small, { fill: 5 }); // a hidden shape's pixels are not on any tile
    expect(index.dirty.size).toBe(0);
  });

  test("an arrowhead crossing a tile edge dirties and draws in that tile", () => {
    const doc = new PaintDoc();
    // The body stays on row 2 of tile (0, 0); the head's corners reach rows -1 and 5.
    const line = doc.add({ type: "line", x: 100, y: 2, points: [0, 0, 100, 0], stroke: 7 });
    const index = new TileIndex();
    index.attach(doc);
    expect(sorted(index.dirty)).toEqual(["0,0"]);
    index.dirty.clear();
    doc.patch(line, { arrow: "end" });
    expect(sorted(index.dirty)).toEqual(["0,-1", "0,0"]);
    expect(index.rasterize(0, -1).data[(TILE - 1) * TILE + 194]).toBe(7);
  });

  test("a shape spanning four tiles has no seam and tiles draw in z order", () => {
    const doc = new PaintDoc();
    doc.add({ type: "ellipse", x: -101, y: -77, w: 203, h: 151, stroke: 6, fill: 11, width: 5 });
    doc.add({ type: "line", x: -120, y: 90, points: [0, 0, 240, -180], stroke: 0, width: 4 });
    const index = new TileIndex();
    index.attach(doc);

    const whole = createRaster(-TILE, -TILE, 2 * TILE, 2 * TILE);
    for (const shape of doc.shapes()) drawShape(whole, shape);
    const stitched = createRaster(-TILE, -TILE, 2 * TILE, 2 * TILE);
    for (const ty of [-1, 0]) {
      for (const tx of [-1, 0]) {
        const tile = index.rasterize(tx, ty);
        for (let row = 0; row < TILE; row++) {
          const offset = ((ty + 1) * TILE + row) * 2 * TILE + (tx + 1) * TILE;
          stitched.data.set(tile.data.subarray(row * TILE, (row + 1) * TILE), offset);
        }
      }
    }
    expect(stitched.data).toEqual(whole.data);
    // The line was added last, so it covers the ellipse where they cross at the origin.
    expect(whole.data[TILE * 2 * TILE + TILE]).toBe(0);
  });

  test("visibleNativeShapes and visibleAbove preserve stacking order over emojis and smooth text", () => {
    const doc = new PaintDoc();
    const below = doc.add({ type: "rect", x: 0, y: 0, w: 30, h: 30, fill: 11 });
    const emoji = doc.add({ type: "text", x: 5, y: 5, text: "👍", scale: 2, stroke: 0 });
    const smooth = doc.add({
      type: "text",
      x: 5,
      y: 5,
      text: "Hello",
      scale: 1,
      stroke: 0,
      font: "sans",
    });
    const above = doc.add({ type: "line", x: 0, y: 15, points: [0, 0, 40, 0], stroke: 10 });
    const index = new TileIndex();
    index.attach(doc);
    const box = { x0: 5, y0: 5, x1: 29, y1: 29 };
    const nativeShapes = index.visibleNativeShapes(box);
    expect(nativeShapes.map((s) => s.id)).toEqual([emoji, smooth]);
    const target = nativeShapes[0];
    if (!target) throw new Error("missing emoji shape");
    expect(index.visibleAbove(target, box).map((s) => s.id)).toEqual([smooth, above]);
    expect(below).not.toBe(above);
    index.setHidden(new Set([emoji, smooth]));
    expect(index.visibleNativeShapes(box)).toEqual([]);

    // Switching a text shape from smooth to classic dirties its tile and leaves the native overlay.
    index.setHidden(new Set());
    index.dirty.clear();
    doc.patch(smooth, { font: undefined });
    expect(sorted(index.dirty)).toEqual(["0,0"]);
    expect(index.visibleNativeShapes(box).map((s) => s.id)).toEqual([emoji]);
  });
});
