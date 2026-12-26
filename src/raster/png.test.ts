import { expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import type { Shape } from "../doc";
import { PALETTE } from "../palette";
import { EXPORT_MARGIN, encodePng, exportBounds, rasterizeShapes } from "./png";
import { blit, createRaster, EMPTY } from "./raster";
import { drawShape } from "./shape";
import { STICKERS, type Sticker } from "./stickers";

const shape = (fields: Partial<Shape> & Pick<Shape, "type">): Shape => ({
  id: crypto.randomUUID(),
  z: 0,
  x: 0,
  y: 0,
  ...fields,
});

/** Decodes the 8-bit indexed, unfiltered PNG `encodePng` writes into RGB triples per pixel. */
function decode(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = new Map<string, Uint8Array>();
  for (let at = 8; at < png.length; ) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    chunks.set(type, png.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  // IEND's CRC is a fixed constant, so this checks the CRC routine end to end.
  expect([...png.subarray(-4)]).toEqual([0xae, 0x42, 0x60, 0x82]);
  const header = chunks.get("IHDR") as Uint8Array;
  const hv = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const width = hv.getUint32(0);
  const height = hv.getUint32(4);
  expect([...header.subarray(8)]).toEqual([8, 3, 0, 0, 0]);
  const palette = chunks.get("PLTE") as Uint8Array;
  const raw = inflateSync(chunks.get("IDAT") as Uint8Array);
  expect(raw.length).toBe((width + 1) * height);
  const pixel = (x: number, y: number) => {
    const row = y * (width + 1);
    expect(raw[row]).toBe(0);
    const i = raw[row + 1 + x] as number;
    return [palette[i * 3], palette[i * 3 + 1], palette[i * 3 + 2]];
  };
  return { width, height, pixel };
}

const rgb = (index: number) => {
  const n = Number.parseInt(
    (PALETTE[index === EMPTY ? 8 : index] as { hex: string }).hex.slice(1),
    16,
  );
  return [n >>> 16, (n >>> 8) & 0xff, n & 0xff];
};

test("exported PNG pixels equal the rasterizer's on white with the margin, at 2×", async () => {
  const shapes = [
    shape({ type: "rect", x: -3, y: 2, w: 9, h: 6, stroke: 10, fill: 11, width: 2 }),
    shape({ type: "ellipse", x: 4, y: -5, w: 7, h: 11, stroke: 6 }),
    shape({ type: "line", x: 0, y: 0, points: [0, 0, 12, 9], stroke: 0, width: 3 }),
  ];
  const b = exportBounds(shapes);
  if (!b) throw new Error("no bounds");
  const raster = rasterizeShapes(shapes, b);

  // The same pixels drawn independently over x [-3, 14) and y [-5, 11) (the 3px line tip reaches
  // past its end point) plus the margin.
  const m = EXPORT_MARGIN;
  const x0 = -3 - m;
  const y0 = -5 - m;
  const expected = createRaster(x0, y0, 17 + 2 * m, 16 + 2 * m);
  for (const s of shapes) drawShape(expected, s);
  expect(raster).toEqual(expected);

  const { width, height, pixel } = decode(await encodePng(raster, 2));
  expect([width, height]).toEqual([expected.width * 2, expected.height * 2]);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = expected.data[(y >> 1) * expected.width + (x >> 1)] as number;
      expect(pixel(x, y)).toEqual(rgb(index));
    }
  }
  // The margin really is blank.
  expect(pixel(0, 0)).toEqual([255, 255, 255]);
  expect(pixel(width - 1, height - 1)).toEqual([255, 255, 255]);

  // Passing a non-white background fills empty pixels in that palette color.
  const onBlue = decode(await encodePng(raster, 1, 14));
  expect(onBlue.pixel(0, 0)).toEqual([0, 0, 255]);
});

test("an exported sticker shows its first frame", async () => {
  const sticker = STICKERS.find((s) => s.id === "heart") as Sticker;
  const shapes = [shape({ type: "sticker", x: 5, y: -3, sticker: "heart", scale: 2 })];
  const b = exportBounds(shapes);
  if (!b) throw new Error("no bounds");
  expect(b).toEqual({
    x0: 5 - EXPORT_MARGIN,
    y0: -3 - EXPORT_MARGIN,
    x1: 37 + EXPORT_MARGIN,
    y1: 29 + EXPORT_MARGIN,
  });
  const expected = createRaster(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
  blit(expected, 5, -3, sticker.frames[0] as Uint8Array, sticker.width, 2);
  const raster = rasterizeShapes(shapes, b);
  expect(raster).toEqual(expected);
  // Frames differ, so this is the first frame and not just any.
  const other = createRaster(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
  blit(other, 5, -3, sticker.frames[1] as Uint8Array, sticker.width, 2);
  expect(raster).not.toEqual(other);
  const { pixel } = decode(await encodePng(raster, 1));
  for (let y = 0; y < expected.height; y++) {
    for (let x = 0; x < expected.width; x++) {
      expect(pixel(x, y)).toEqual(rgb(expected.data[y * expected.width + x] as number));
    }
  }
});
