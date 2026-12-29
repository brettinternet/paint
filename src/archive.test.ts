import { expect, test } from "bun:test";
import {
  ARCHIVE_NS,
  encodeArchiveJson,
  encodeSvg,
  MAX_ARCHIVE_BYTES,
  parseArchive,
  placeArchiveShapes,
} from "./archive";
import { MAX_EXTENT, MAX_POINTS, type NewShape, PaintDoc, type Shape } from "./doc";
import { FILL_WINDOW, floodFill } from "./raster/fill";
import { exportBounds, exportScale } from "./raster/png";
import { createRaster, rect } from "./raster/raster";
import { unionBounds } from "./raster/shape";
import { MAX_TEXT } from "./raster/text";

const WEBP_SAMPLE = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

/** Builds a real RLE fill shape by flooding the interior of a 14×10 box. */
function sampleFill(): NewShape {
  const r = createRaster(0, 0, 32, 32);
  rect(r, 4, 4, 14, 10, undefined, 0, 1);
  const region = floodFill(r, 10, 8, 13);
  if (typeof region === "string") throw new Error(`unexpected fill: ${region}`);
  return {
    type: "fill",
    x: region.x,
    y: region.y,
    w: region.w,
    h: region.h,
    fill: 13,
    spans: region.spans,
  };
}

/** One example of every supported shape kind and variant, in stacking order. */
function allShapeKinds(): NewShape[] {
  return [
    { type: "path", x: -10, y: 5, points: [0, 0, 12, 4, 20, -3], stroke: 0, brush: "pencil" },
    {
      type: "path",
      x: 15,
      y: 20,
      points: [0, 0, 10, 10],
      stroke: 10,
      brush: "brush",
      tip: "round",
      size: 3,
    },
    {
      type: "path",
      x: 30,
      y: -15,
      points: [0, 0, 4, 2, 4, 2],
      stroke: 14,
      brush: "spray",
      size: 2,
      seed: 123456,
    },
    { type: "line", x: 0, y: 0, points: [0, 0, 40, 20], stroke: 6, width: 3 },
    { type: "line", x: 10, y: 10, points: [0, 0, 30, 0], stroke: 2, width: 2, arrow: "both" },
    { type: "rect", x: -25, y: -20, w: 30, h: 18, stroke: 0, fill: 11, width: 2, locked: true },
    { type: "ellipse", x: 50, y: 10, w: 24, h: 16, stroke: 4, fill: 12, width: 1 },
    { type: "text", x: -5, y: 40, text: 'Hello <world> & ]]> "paint" \'98', stroke: 0, scale: 2 },
    {
      type: "text",
      x: -5,
      y: 80,
      text: "Clean sans label",
      stroke: 6,
      scale: 2,
      font: "sans",
    },
    {
      type: "text",
      x: 60,
      y: 40,
      text: "Sticky note with ]]> CDATA break\nand second line",
      stroke: 0,
      fill: 11,
      w: 80,
      scale: 1,
      font: "serif",
    },
    sampleFill(),
    { type: "sticker", x: 90, y: -10, sticker: "heart", scale: 2 },
  ];
}

function stripIdAndZ(shapes: readonly Shape[]): Record<string, unknown>[] {
  return shapes.map(({ id: _id, z: _z, ...rest }) => rest);
}

test("all 7 shape types round-trip losslessly through .paint.svg and .paint.json", () => {
  const source = new PaintDoc();
  for (const s of allShapeKinds()) source.add(s);
  const original = source.shapes();

  // .paint.svg round-trip
  const svg = encodeSvg(original);
  const fromSvg = parseArchive(svg);
  expect(fromSvg.ok).toBe(true);
  if (!fromSvg.ok) throw new Error(fromSvg.error);
  const restoredSvg = new PaintDoc();
  placeArchiveShapes(restoredSvg, fromSvg.shapes);
  expect(stripIdAndZ(restoredSvg.shapes())).toEqual(stripIdAndZ(original));

  // .paint.json round-trip (as UTF-8 bytes)
  const json = encodeArchiveJson(original);
  const fromJson = parseArchive(new TextEncoder().encode(json));
  expect(fromJson.ok).toBe(true);
  if (!fromJson.ok) throw new Error(fromJson.error);
  const restoredJson = new PaintDoc();
  placeArchiveShapes(restoredJson, fromJson.shapes);
  expect(stripIdAndZ(restoredJson.shapes())).toEqual(stripIdAndZ(original));

  // Stacking order preserved monotonically
  const zs = restoredSvg.shapes().map((s) => s.z);
  for (let i = 1; i < zs.length; i++) {
    expect(zs[i] as number).toBeGreaterThan(zs[i - 1] as number);
  }
});

test("emitted .paint.svg has standalone SVG structure and scales past PNG's 16M pixel cap", () => {
  const doc = new PaintDoc();
  for (const s of allShapeKinds()) doc.add(s);
  const shapes = doc.shapes();
  const svg = encodeSvg(shapes);

  const b = exportBounds(shapes);
  if (!b) throw new Error("no bounds");
  expect(svg).toContain(`xmlns="http://www.w3.org/2000/svg"`);
  expect(svg).toContain(`viewBox="${b.x0} ${b.y0} ${b.x1 - b.x0} ${b.y1 - b.y0}"`);
  expect(svg).toContain(`shape-rendering="crispEdges"`);
  expect(svg).toContain(`xmlns:paint="${ARCHIVE_NS}"`);
  expect(svg).toContain('fill="#ffffff"');
  expect(svg).toContain("<polyline ");
  expect(svg).toContain("<line ");
  expect(svg).toContain("<polygon ");
  expect(svg).toContain("<rect ");
  expect(svg).toContain("<ellipse ");
  expect(svg).toContain("<text ");
  expect(svg).toContain("<tspan ");
  expect(svg).toContain("<path ");
  // CDATA terminator inside text was split safely so metadata stays well-formed.
  expect(svg).toContain("]]]]><![CDATA[>");
  // XML special characters inside visible text elements are escaped, and smooth fonts emit stacks.
  expect(svg).toContain("Hello &lt;world&gt; &amp; ]]&gt; &quot;paint&quot; &apos;98");
  expect(svg).toContain("Georgia, &quot;Times New Roman&quot;");
  expect(svg).toContain("system-ui, -apple-system");

  // Large-extent board: two shapes 10,000 px apart -> 100M px area, exceeding PNG's 16M cap.
  const huge = new PaintDoc();
  huge.add({ type: "rect", x: 0, y: 0, w: 20, h: 20, stroke: 0 });
  huge.add({ type: "rect", x: 10_000, y: 10_000, w: 20, h: 20, stroke: 10 });
  const hugeBounds = exportBounds(huge.shapes());
  if (!hugeBounds) throw new Error("no bounds");
  expect(exportScale(hugeBounds)).toBeUndefined();
  const hugeSvg = encodeSvg(huge.shapes());
  const parsed = parseArchive(hugeSvg);
  expect(parsed.ok).toBe(true);
  if (parsed.ok) expect(parsed.shapes.length).toBe(2);
});

test("parseArchive rejects non-Paint SVGs, malformed inputs, bad schemas, and out-of-bounds shapes", () => {
  const cases: Array<[string, string | Uint8Array]> = [
    ["empty string", ""],
    ["plain text", "hello world"],
    [
      "non-Paint SVG",
      `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>`,
    ],
    [
      "SVG with script and no metadata",
      `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`,
    ],
    [
      "truncated / unclosed SVG",
      `<svg xmlns="http://www.w3.org/2000/svg"><metadata><paint:doc xmlns:paint="${ARCHIVE_NS}">{"v":1,"shapes":[]}`,
    ],
    ["malformed JSON", `{ "v": 1, "shapes": [`],
    [
      "invalid XML numeric codepoint",
      `<svg xmlns="http://www.w3.org/2000/svg"><metadata><paint:doc xmlns:paint="${ARCHIVE_NS}">&#1114112;</paint:doc></metadata></svg>`,
    ],
    ["wrong schema version", JSON.stringify({ v: 99, shapes: [] })],
    ["missing schema version", JSON.stringify({ shapes: [] })],
    ["non-array shapes", JSON.stringify({ v: 1, shapes: {} })],
    ["unknown shape type", JSON.stringify({ v: 1, shapes: [{ type: "polygon", x: 0, y: 0 }] })],
    [
      "palette index out of range",
      JSON.stringify({ v: 1, shapes: [{ type: "rect", x: 0, y: 0, w: 10, h: 10, stroke: 16 }] }),
    ],
    [
      "non-integer coordinates",
      JSON.stringify({ v: 1, shapes: [{ type: "rect", x: 1.5, y: 0, w: 10, h: 10, stroke: 0 }] }),
    ],
    [
      "path exceeding MAX_POINTS",
      JSON.stringify({
        v: 1,
        shapes: [
          {
            type: "path",
            x: 0,
            y: 0,
            points: new Array(2 * MAX_POINTS + 2).fill(0),
            stroke: 0,
          },
        ],
      }),
    ],
    [
      "text exceeding MAX_TEXT",
      JSON.stringify({
        v: 1,
        shapes: [{ type: "text", x: 0, y: 0, text: "a".repeat(MAX_TEXT + 1), stroke: 0 }],
      }),
    ],
    [
      "text with unknown font",
      JSON.stringify({
        v: 1,
        shapes: [{ type: "text", x: 0, y: 0, text: "hi", stroke: 0, font: "papyrus" }],
      }),
    ],
    [
      "shape exceeding MAX_EXTENT",
      JSON.stringify({
        v: 1,
        shapes: [{ type: "rect", x: 0, y: 0, w: MAX_EXTENT + 1, h: 10, stroke: 0 }],
      }),
    ],
    [
      "fill exceeding FILL_WINDOW",
      JSON.stringify({
        v: 1,
        shapes: [{ type: "fill", x: 0, y: 0, w: FILL_WINDOW + 1, h: 2, fill: 0, spans: "AAAA" }],
      }),
    ],
    [
      "fill with invalid base64 spans",
      JSON.stringify({
        v: 1,
        shapes: [{ type: "fill", x: 0, y: 0, w: 4, h: 2, fill: 0, spans: "not!base64!" }],
      }),
    ],
    [
      "fill with corrupt RLE spans bytes",
      JSON.stringify({
        v: 1,
        shapes: [{ type: "fill", x: 0, y: 0, w: 4, h: 2, fill: 0, spans: btoa("\xff\xff\xff") }],
      }),
    ],
    ["invalid background color (out of range)", JSON.stringify({ v: 1, bg: 16, shapes: [] })],
    ["invalid background color (non-int)", JSON.stringify({ v: 1, bg: 1.5, shapes: [] })],
    ["invalid background color (string)", JSON.stringify({ v: 1, bg: "#000", shapes: [] })],
    ["oversized payload", new Uint8Array(MAX_ARCHIVE_BYTES + 1)],
  ];

  for (const [label, input] of cases) {
    const result = parseArchive(input);
    expect(result.ok, label).toBe(false);
  }
});

test("SVG archive preserves a non-white canvas background and omits default white", () => {
  const doc = new PaintDoc();
  doc.add({ type: "rect", x: 0, y: 0, w: 10, h: 10, stroke: 0 });
  const shapes = doc.shapes();

  const whiteSvg = encodeSvg(shapes, 8);
  expect(whiteSvg).toContain('fill="#ffffff"');
  const whiteParsed = parseArchive(whiteSvg);
  expect(whiteParsed.ok).toBe(true);
  if (whiteParsed.ok) expect(whiteParsed.bg).toBeUndefined();

  const blueSvg = encodeSvg(shapes, 14);
  expect(blueSvg).toContain('fill="#0000ff"');
  const blueParsed = parseArchive(blueSvg);
  expect(blueParsed.ok).toBe(true);
  if (blueParsed.ok) expect(blueParsed.bg).toBe(14);
});

test("placeArchiveShapes inserts centered on top as one undoable batch with fresh IDs and respects lobby cap", () => {
  const doc = new PaintDoc();
  const existingId = doc.add({ type: "rect", x: 0, y: 0, w: 10, h: 10, stroke: 0 });
  const existingZ = doc.get(existingId)?.z ?? 0;

  const archived: NewShape[] = [
    { type: "rect", x: 100, y: 100, w: 20, h: 20, stroke: 10, group: "card" },
    { type: "ellipse", x: 120, y: 100, w: 20, h: 20, stroke: 14, group: "card" },
  ];

  const ids = placeArchiveShapes(doc, archived, [50, 60]);
  expect(ids.length).toBe(2);
  expect(ids).not.toContain(existingId);

  const imported = ids.map((id) => doc.get(id) as Shape);
  for (const s of imported) expect(s.z).toBeGreaterThan(existingZ);
  expect(imported[1]?.z).toBeGreaterThan(imported[0]?.z ?? 0);

  // Each import gets a fresh group id its members share, never joining an existing group.
  const again = placeArchiveShapes(doc, archived).map((id) => doc.get(id)?.group);
  const groups = [...imported.map((s) => s.group), ...again];
  expect(groups[0]).toBe(groups[1]);
  expect(groups[2]).toBe(groups[3]);
  expect(new Set([...groups, "card"]).size).toBe(3);
  for (const text of [encodeSvg(imported), encodeArchiveJson(imported)]) {
    const parsed = parseArchive(text);
    expect(parsed.ok && parsed.shapes.map((s) => s.group)).toEqual(groups.slice(0, 2));
  }
  doc.undo();

  // Bounding box center lands at [50, 60].
  const bounds = unionBounds(imported);
  if (!bounds) throw new Error("no bounds");
  expect((bounds.x0 + bounds.x1) / 2).toBe(50);
  expect((bounds.y0 + bounds.y1) / 2).toBe(60);

  // One undo removes the entire import while preserving pre-existing shapes.
  doc.undo();
  expect(doc.shapes().map((s) => s.id)).toEqual([existingId]);

  // Public lobby cap: importing 5 shapes into a cap-3 doc returns only surviving IDs.
  const lobby = new PaintDoc(undefined, { maxShapes: 3 });
  const five: NewShape[] = Array.from({ length: 5 }, (_, i) => ({
    type: "rect",
    x: i * 10,
    y: 0,
    w: 8,
    h: 8,
    stroke: 0,
  }));
  const live = placeArchiveShapes(lobby, five);
  expect(live.length).toBe(3);
  expect(lobby.shapes().length).toBe(3);
  for (const id of live) expect(lobby.get(id)).toBeDefined();
});

test("image shapes round-trip losslessly through SVG and JSON archives and reject corrupt payloads", () => {
  const doc = new PaintDoc();
  doc.add({ type: "image", x: 12, y: -8, w: 64, h: 48, image: WEBP_SAMPLE });
  const shapes = doc.shapes();

  const svg = encodeSvg(shapes);
  expect(svg).toContain(
    '<image x="12" y="-8" width="64" height="48" href="data:image/webp;base64,',
  );
  const fromSvg = parseArchive(svg);
  expect(fromSvg.ok).toBe(true);
  if (fromSvg.ok) {
    expect(fromSvg.shapes).toHaveLength(1);
    expect(fromSvg.shapes[0]).toEqual({
      type: "image",
      x: 12,
      y: -8,
      w: 64,
      h: 48,
      image: WEBP_SAMPLE,
    });
  }

  const fromJson = parseArchive(encodeArchiveJson(shapes));
  expect(fromJson.ok).toBe(true);
  if (fromJson.ok) expect(fromJson.shapes[0]?.image).toEqual(WEBP_SAMPLE);

  const badMime = JSON.stringify({
    v: 1,
    shapes: [{ type: "image", x: 0, y: 0, w: 10, h: 10, image: btoa("<svg></svg>") }],
  });
  expect(parseArchive(badMime).ok).toBe(false);
});
