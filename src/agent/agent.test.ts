import { describe, expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import * as Y from "yjs";
import { parseArchive } from "../archive";
import { PaintDoc } from "../doc";
import { floodFill } from "../raster/fill";
import { createRaster, rect } from "../raster/raster";
import { STICKERS } from "../raster/stickers";
import { exportArchive, importArchive } from "./archive";
import { describeBoard } from "./describe";
import { applyOps } from "./ops";
import { renderBoard } from "./render";
import { callTool, EXAMPLES, TOOLS } from "./tools";

const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const STICKER = (STICKERS[0] as { id: string }).id;

function ok<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result as Extract<T, { ok: true }>;
}

const state = (doc: PaintDoc) => Y.encodeStateAsUpdate(doc.ydoc);
const board = (doc: PaintDoc) => ({ bg: doc.background(), shapes: doc.shapes() });

function fillShape() {
  const r = createRaster(0, 0, 32, 32);
  rect(r, 4, 4, 14, 10, undefined, 0, 1);
  const region = floodFill(r, 10, 8, 13);
  if (typeof region === "string") throw new Error(region);
  return { type: "fill" as const, ...region, fill: 13 };
}

/** Size and palette index per pixel of an 8-bit indexed, unfiltered PNG. */
function decodePng(png: Uint8Array) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const chunks = new Map<string, Uint8Array>();
  for (let at = 8; at < png.length; at += 12 + view.getUint32(at)) {
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    chunks.set(type, png.subarray(at + 8, at + 8 + view.getUint32(at)));
  }
  const header = chunks.get("IHDR") as Uint8Array;
  const hv = new DataView(header.buffer, header.byteOffset);
  const width = hv.getUint32(0);
  const height = hv.getUint32(4);
  expect([header[8], header[9]]).toEqual([8, 3]);
  const raw = inflateSync(chunks.get("IDAT") as Uint8Array);
  return { width, height, at: (x: number, y: number) => raw[y * (width + 1) + 1 + x] };
}

describe("describeBoard", () => {
  test("legend, stacking order, bounds, color names, detail, filters, and paging", () => {
    const doc = new PaintDoc();
    doc.setBackground(6);
    const box = doc.add({ type: "rect", x: 0, y: 0, w: 10, h: 10, stroke: 6, fill: 11 });
    const path = doc.add({
      type: "path",
      x: 100,
      y: 100,
      points: [0, 0, 5, 5, 9, 2],
      stroke: 10,
      brush: "pencil",
    });
    const line = doc.add({ type: "line", x: 50, y: 0, points: [0, 0, 10, 0], stroke: 0, width: 1 });
    const fill = doc.add(fillShape());
    const image = doc.add({ type: "image", x: 200, y: 0, w: 8, h: 8, image: WEBP });
    doc.bringToFront(box);

    const d = ok(describeBoard(doc));
    expect(d.background).toEqual({ index: 6, name: "Navy" });
    expect(d.palette).toHaveLength(16);
    expect(d.palette[11]).toEqual({ index: 11, name: "Yellow", hex: "#ffff00" });
    expect(d.stickers).toEqual(STICKERS.map((s) => s.id));
    expect(d.shapes.map((s) => s.id)).toEqual([path, line, fill, image, box]);
    expect(d.total).toBe(5);
    expect(d.nextOffset).toBeUndefined();
    expect(d.bounds).toEqual({ x0: 0, y0: 0, x1: 208, y1: 106 });
    expect(d.shapes[4]).toEqual({
      id: box,
      type: "rect",
      z: 6,
      bounds: { x0: 0, y0: 0, x1: 10, y1: 10 },
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      stroke: "Navy",
      fill: "Yellow",
    });
    const [p, l, f, i] = d.shapes;
    expect(p).toMatchObject({ pointCount: 3, stroke: "Red", bounds: { x0: 100, y0: 100 } });
    expect(p).not.toHaveProperty("points");
    expect(l).toMatchObject({ points: [0, 0, 10, 0], stroke: "Black" });
    expect(f).toMatchObject({ fill: "Aqua" });
    expect(f).not.toHaveProperty("spans");
    expect(i).not.toHaveProperty("image");

    const full = ok(describeBoard(doc, { detail: "full" })).shapes;
    expect(full[0]).toMatchObject({ points: [0, 0, 5, 5, 9, 2] });
    expect(full[0]).not.toHaveProperty("pointCount");
    expect(typeof full[2]?.spans).toBe("string");
    expect(typeof full[3]?.image).toBe("string");

    const area = ok(describeBoard(doc, { bounds: { x0: 0, y0: 0, x1: 20, y1: 20 } }));
    expect(area.shapes.map((s) => s.id)).toEqual([fill, box]);
    expect(area.bounds).toEqual({ x0: 0, y0: 0, x1: 17, y1: 13 });
    expect(ok(describeBoard(doc, { ids: [path, box] })).shapes.map((s) => s.id)).toEqual([
      path,
      box,
    ]);
    const both = ok(
      describeBoard(doc, { ids: [path, box], bounds: { x0: 0, y0: 0, x1: 20, y1: 20 } }),
    );
    expect(both.shapes.map((s) => s.id)).toEqual([box]);

    const page = ok(describeBoard(doc, { offset: 1, limit: 2 }));
    expect(page.shapes.map((s) => s.id)).toEqual([line, fill]);
    expect([page.total, page.offset, page.nextOffset]).toEqual([5, 1, 3]);
    expect(ok(describeBoard(doc, { offset: 3, limit: 2 })).nextOffset).toBeUndefined();

    for (const bad of [
      { detail: "all" },
      { limit: 0 },
      { limit: 1001 },
      { offset: -1 },
      { x: 1 },
    ]) {
      expect(describeBoard(doc, bad).ok).toBe(false);
    }
  });
});

describe("applyOps", () => {
  test("every op kind lands as one undo step and one Yjs update", () => {
    const doc = new PaintDoc();
    const square = doc.add({ type: "rect", x: 0, y: 0, w: 21, h: 21, stroke: 0 });
    const oval = doc.add({ type: "ellipse", x: 100, y: 100, w: 21, h: 21, stroke: 0 });
    const victim = doc.add({ type: "rect", x: 400, y: 400, w: 5, h: 5, stroke: 0 });
    const restyle = doc.add({ type: "rect", x: 500, y: 0, w: 10, h: 10, stroke: 0, fill: 4 });
    const before = board(doc);
    let updates = 0;
    doc.ydoc.on("update", () => updates++);

    const r = ok(
      applyOps(doc, [
        { op: "add", ref: "p", shape: { type: "path", x: 0, y: 200, points: [0, 0, 4, 4, 8, 0] } },
        { op: "add", shape: { type: "line", x: 0, y: 220, points: [0, 0, 30, 0], stroke: 10 } },
        { op: "add", shape: { type: "rect", x: 50, y: 200, w: 20, h: 10, fill: "yellow" } },
        { op: "add", shape: { type: "ellipse", x: 80, y: 200, w: 20, h: 10 } },
        {
          op: "add",
          ref: "label",
          shape: { type: "text", x: 20, y: 10, text: "Hi", anchor: "center", stroke: "NAVY" },
        },
        { op: "add", shape: { type: "text", x: 300, y: 0, text: "note", fill: 11, w: 60 } },
        { op: "add", shape: { type: "sticker", x: 0, y: 260, sticker: STICKER } },
        { op: "add", ref: "b", shape: { type: "rect", x: 0, y: 300, w: 21, h: 21 } },
        { op: "add", ref: "o", shape: { type: "ellipse", x: 100, y: 300, w: 21, h: 21 } },
        { op: "connect", from: square, to: oval },
        { op: "connect", from: "b", to: "o", arrow: "both", stroke: "Red", width: 2, ref: "c" },
        {
          op: "patch",
          target: restyle,
          set: { stroke: null, fill: "Silver", x: 5 },
          order: "back",
        },
        { op: "patch", target: "label", set: { scale: 2 }, order: "front" },
        { op: "remove", targets: [victim] },
        { op: "set_background", color: "Silver" },
      ]),
    );
    expect(updates).toBe(1);
    expect(r.results).toHaveLength(15);
    const id = (i: number) => (r.results[i] as { id: string }).id;
    expect(r.results[0]).toEqual({
      id: id(0),
      ref: "p",
      bounds: { x0: 0, y0: 200, x1: 9, y1: 205 },
    });
    expect(r.results[13]).toEqual({ removed: [victim] });
    expect(r.results[14]).toEqual({});

    expect(doc.get(id(0))).toMatchObject({ brush: "pencil", stroke: 0 });
    expect(doc.get(id(1))).toMatchObject({ stroke: 10, width: 1 });
    expect(doc.get(id(2))).toMatchObject({ fill: 11, width: 1 });
    expect(doc.get(id(2))?.stroke).toBeUndefined();
    expect(doc.get(id(3))).toMatchObject({ stroke: 0, width: 1 });
    // "Hi" is 12×12 at scale 1, centered on (20, 10); then patched to scale 2.
    expect(doc.get(id(4))).toMatchObject({ x: 14, y: 4, stroke: 6, scale: 2 });
    expect(doc.get(id(4))).not.toHaveProperty("anchor");
    expect(doc.get(id(5))).toMatchObject({ fill: 11, w: 60, stroke: 0, scale: 1 });
    // A one-line note's card is two lines tall: 2 × 12 + 8 px, plus the 2 px shadow.
    expect(r.results[5]).toMatchObject({ bounds: { x0: 300, y0: 0, x1: 362, y1: 34 } });
    expect(doc.get(id(6))).toMatchObject({ sticker: STICKER, scale: 1 });
    // Diagonal: leaves the square at its corner and the ellipse on its outline.
    expect(doc.get(id(9))).toMatchObject({
      type: "line",
      x: 20,
      y: 20,
      points: [0, 0, 83, 83],
      arrow: "end",
      stroke: 0,
      width: 1,
    });
    expect(doc.get(id(10))).toMatchObject({
      x: 20,
      y: 310,
      points: [0, 0, 80, 0],
      arrow: "both",
      stroke: 10,
      width: 2,
    });
    expect(r.results[10]).toMatchObject({ ref: "c" });
    expect(doc.get(restyle)).toMatchObject({ x: 5, fill: 9 });
    expect(doc.get(restyle)?.stroke).toBeUndefined();
    expect(doc.shapes()[0]?.id).toBe(restyle);
    expect(doc.shapes().at(-1)?.id).toBe(id(4));
    expect(doc.get(victim)).toBeUndefined();
    expect(doc.background()).toBe(9);
    expect(r.affectedBounds).toEqual({ x0: 0, y0: 0, x1: 510, y1: 405 });

    const after = board(doc);
    doc.undo();
    expect(board(doc)).toEqual(before);
    doc.redo();
    expect(board(doc)).toEqual(after);
  });

  test("added shapes are by the given author; patches leave authorship alone", () => {
    const doc = new PaintDoc();
    doc.author = { name: "Ada" };
    const agent = { name: "Claude", agent: true as const };
    const box = { type: "rect", x: 0, y: 0, w: 5, h: 5 };
    const [made] = ok(applyOps(doc, [{ op: "add", shape: box }], agent)).results as {
      id: string;
    }[];
    const id = made?.id as string;
    expect(doc.get(id)?.by).toEqual(agent);
    ok(applyOps(doc, [{ op: "patch", target: id, set: { x: 5 } }]));
    expect(doc.get(id)?.by).toEqual(agent);
    ok(applyOps(doc, [{ op: "add", shape: box }]));
    expect(doc.shapes().at(-1)?.by).toEqual({ name: "Ada" });
  });

  test("locked: add, connect, and patch lock and unlock; get_board reports and filters it", async () => {
    const doc = new PaintDoc();
    const run = async (name: string, args: unknown) => {
      const result = await callTool(doc, name, args);
      if (!result.ok) throw new Error(result.error);
      return result.value as Record<string, unknown>;
    };
    const applied = await run("apply_ops", {
      ops: [
        { op: "add", ref: "a", shape: { type: "rect", x: 0, y: 0, w: 20, h: 20, locked: true } },
        { op: "add", ref: "b", shape: { type: "text", x: 100, y: 0, text: "b", locked: false } },
        { op: "connect", from: "a", to: "b", locked: true },
      ],
    });
    const [a, b, line] = (applied.results as { id: string }[]).map((r) => r.id) as [
      string,
      string,
      string,
    ];
    expect([doc.get(a)?.locked, doc.get(b)?.locked, doc.get(line)?.locked]).toEqual([
      true,
      undefined,
      true,
    ]);
    const ids = async (locked?: boolean) =>
      (
        (await run("get_board", locked === undefined ? {} : { locked })).shapes as { id: string }[]
      ).map((s) => s.id);
    expect(await ids(true)).toEqual([a, line]);
    expect(await ids(false)).toEqual([b]);
    expect(((await run("get_board", { ids: [a] })).shapes as unknown[])[0]).toMatchObject({
      locked: true,
    });

    await run("apply_ops", {
      ops: [
        { op: "patch", target: a, set: { locked: false, x: 5 } },
        { op: "patch", target: line, set: { locked: null } },
        { op: "patch", target: b, set: { locked: true } },
      ],
    });
    expect(await ids(true)).toEqual([b]);
    expect(doc.get(a)?.x).toBe(5);
    expect((await callTool(doc, "get_board", { locked: "yes" })).ok).toBe(false);
    expect(
      (await callTool(doc, "apply_ops", { ops: [{ op: "patch", target: a, set: { locked: 1 } }] }))
        .ok,
    ).toBe(false);
  });

  test("group: add, connect, and patch set and clear it; get_board reports and filters it", async () => {
    const doc = new PaintDoc();
    const run = async (name: string, args: unknown) => {
      const result = await callTool(doc, name, args);
      if (!result.ok) throw new Error(result.error);
      return result.value as Record<string, unknown>;
    };
    const applied = await run("apply_ops", {
      ops: [
        { op: "add", ref: "a", shape: { type: "rect", x: 0, y: 0, w: 20, h: 20, group: "card" } },
        { op: "add", ref: "b", shape: { type: "text", x: 100, y: 0, text: "b" } },
        { op: "connect", from: "a", to: "b", group: "card" },
      ],
    });
    const [a, b, line] = (applied.results as { id: string }[]).map((r) => r.id) as [
      string,
      string,
      string,
    ];
    const ids = async (group: string) =>
      ((await run("get_board", { group })).shapes as { id: string; group?: string }[]).map((s) => [
        s.id,
        s.group,
      ]);
    expect(await ids("card")).toEqual([
      [a, "card"],
      [line, "card"],
    ]);

    await run("apply_ops", {
      ops: [
        { op: "patch", target: b, set: { group: "card" } },
        { op: "patch", target: line, set: { group: null } },
      ],
    });
    expect((await ids("card")).map(([id]) => id)).toEqual([a, b]);
    expect(doc.get(line)?.group).toBeUndefined();
    expect((await callTool(doc, "get_board", { group: 1 })).ok).toBe(false);
    for (const group of ["", "x".repeat(65), 3]) {
      const bad = await callTool(doc, "apply_ops", {
        ops: [{ op: "add", shape: { type: "rect", x: 0, y: 0, w: 5, h: 5, group } }],
      });
      expect(bad.ok).toBe(false);
    }
  });

  test("any invalid op writes nothing and names its index", () => {
    const doc = new PaintDoc();
    const keep = doc.add({ type: "rect", x: 0, y: 0, w: 10, h: 10, stroke: 0 });
    const first = { op: "add", ref: "a", shape: { type: "rect", x: 0, y: 0, w: 5, h: 5 } };
    const rect = { type: "rect", x: 0, y: 0, w: 5, h: 5 };
    const cases: [string, unknown[], number][] = [
      ["unknown shape field", [{ op: "add", shape: { ...rect, colour: 1 } }], 1],
      ["unknown op field", [{ op: "remove", targets: [keep], all: true }], 1],
      ["unknown target", [{ op: "remove", targets: ["nope"] }], 1],
      ["unknown color", [{ op: "patch", target: keep, set: { stroke: "Beige" } }], 1],
      ["duplicate ref", [{ op: "add", ref: "a", shape: rect }], 1],
      [
        "target removed earlier",
        [
          { op: "remove", targets: ["a"] },
          { op: "patch", target: "a", set: { x: 1 } },
        ],
        2,
      ],
      ["no stroke or fill left", [{ op: "patch", target: keep, set: { stroke: null } }], 1],
      [
        "odd path points",
        [{ op: "add", shape: { type: "path", x: 0, y: 0, points: [0, 0, 1] } }],
        1,
      ],
      ["string points", [{ op: "add", shape: { type: "path", x: 0, y: 0, points: "00" } }], 1],
      [
        "fractional points",
        [{ op: "add", shape: { type: "path", x: 0, y: 0, points: [0, 0.5] } }],
        1,
      ],
      [
        "wrong-length line",
        [{ op: "add", shape: { type: "line", x: 0, y: 0, points: [0, 0, 1, 1, 2, 2] } }],
        1,
      ],
      ["empty text", [{ op: "add", shape: { type: "text", x: 0, y: 0, text: "" } }], 1],
      [
        "unknown sticker",
        [{ op: "add", shape: { type: "sticker", x: 0, y: 0, sticker: "nope" } }],
        1,
      ],
      ["past the data-model bounds", [{ op: "add", shape: { ...rect, w: 40_000 } }], 1],
      ["fill add", [{ op: "add", shape: fillShape() }], 1],
      ["image add", [{ op: "add", shape: { type: "image", x: 0, y: 0, w: 8, h: 8 } }], 1],
      ["id given", [{ op: "add", shape: { ...rect, id: "x" } }], 1],
      ["points patched", [{ op: "patch", target: keep, set: { points: [0, 0] } }], 1],
      ["overlapping connect", [{ op: "connect", from: "a", to: keep }], 1],
      ["unknown op", [{ op: "move", target: keep }], 1],
    ];
    for (const [name, rest, index] of cases) {
      const snapshot = state(doc);
      const result = applyOps(doc, [first, ...rest]);
      expect({ name, ok: result.ok, op: !result.ok && result.op }).toEqual({
        name,
        ok: false,
        op: index,
      });
      expect(result.ok || typeof result.error).toBe("string");
      expect(state(doc)).toEqual(snapshot);
    }

    const tooMany = Array.from({ length: 501 }, () => ({ op: "add", shape: rect }));
    const snapshot = state(doc);
    expect(applyOps(doc, tooMany)).toMatchObject({ ok: false, op: 500 });
    expect(state(doc)).toEqual(snapshot);

    const lobby = new PaintDoc(new Y.Doc(), { maxShapes: 10 });
    const locked = state(lobby);
    expect(applyOps(lobby, [first, { op: "set_background", color: "Navy" }])).toMatchObject({
      ok: false,
      op: 1,
    });
    expect(state(lobby)).toEqual(locked);
  });

  test("at a bounded document's cap, eviction stays off the undo stack and results skip it", () => {
    const doc = new PaintDoc(new Y.Doc(), { maxShapes: 3 });
    for (let i = 0; i < 3; i++) doc.add({ type: "rect", x: i * 10, y: 0, w: 5, h: 5, stroke: 0 });
    doc.undoManager.clear();
    const rect = (x: number) => ({ op: "add", shape: { type: "rect", x, y: 50, w: 5, h: 5 } });
    const r = ok(applyOps(doc, [rect(0), rect(10), rect(20), rect(30)]));
    expect(r.results[0]).toEqual({});
    const ids = r.results.slice(1).map((e) => (e as { id: string }).id);
    expect(doc.shapes().map((s) => s.id)).toEqual(ids);
    expect(doc.undoManager.undoStack).toHaveLength(1);
    doc.undo();
    expect(doc.shapes()).toEqual([]);

    const archive = JSON.stringify({
      v: 1,
      shapes: [0, 1, 2, 3].map((i) => ({ type: "rect", x: i * 10, y: 0, w: 5, h: 5, stroke: 0 })),
    });
    for (let i = 0; i < 3; i++) doc.add({ type: "rect", x: i, y: 90, w: 5, h: 5, stroke: 0 });
    const imported = ok(importArchive(doc, archive));
    expect(imported.count).toBe(3);
    expect(imported.ids).toHaveLength(3);
    expect(doc.shapes().map((s) => s.id)).toEqual(imported.ids as string[]);
  });
});

describe("renderBoard", () => {
  test("PNG size, background, crop, default scale, and size refusal", async () => {
    const doc = new PaintDoc();
    expect((await renderBoard(doc)).ok).toBe(false);
    doc.setBackground(6);
    doc.add({ type: "rect", x: 0, y: 0, w: 20, h: 10, stroke: 0, fill: 10 });

    const whole = ok(await renderBoard(doc));
    expect([whole.bounds, whole.scale]).toEqual([{ x0: -8, y0: -8, x1: 28, y1: 18 }, 2]);
    const png = decodePng(whole.png);
    expect([png.width, png.height, whole.width, whole.height]).toEqual([72, 52, 72, 52]);
    expect(png.at(0, 0)).toBe(6);
    expect(png.at(16 + 2 * 5, 16 + 2 * 5)).toBe(10);

    const crop = ok(await renderBoard(doc, { bounds: { x0: 0, y0: 0, x1: 10, y1: 5 }, scale: 3 }));
    const cropped = decodePng(crop.png);
    expect([cropped.width, cropped.height]).toEqual([30, 15]);
    expect([cropped.at(0, 0), cropped.at(15, 9)]).toEqual([0, 10]);

    const wide = ok(await renderBoard(doc, { bounds: { x0: 0, y0: 0, x1: 1100, y1: 10 } }));
    expect([wide.scale, wide.width]).toEqual([1, 1100]);
    const fits = ok(await renderBoard(doc, { bounds: { x0: 0, y0: 0, x1: 1024, y1: 10 } }));
    expect(fits.scale).toBe(2);

    for (const options of [
      { bounds: { x0: 0, y0: 0, x1: 8193, y1: 10 } },
      { bounds: { x0: 0, y0: 0, x1: 2100, y1: 10 }, scale: 4 },
      { bounds: { x0: 0, y0: 0, x1: 4000, y1: 4001 } },
    ]) {
      const refused = await renderBoard(doc, options);
      expect(refused.ok || refused.error).toContain("smaller bounds");
    }
  });

  test("stand-ins for pictures and smooth-font text, listed in approximate", async () => {
    const doc = new PaintDoc();
    const image = doc.add({ type: "image", x: 0, y: 0, w: 10, h: 10, image: WEBP });
    const sans = doc.add({ type: "text", x: 20, y: 0, text: "Hi", stroke: 0, font: "sans" });
    doc.add({ type: "rect", x: 40, y: 0, w: 5, h: 5, stroke: 0 });
    const bounds = { x0: 0, y0: 0, x1: 50, y1: 12 };
    const r = ok(await renderBoard(doc, { bounds, scale: 1 }));
    expect(r.approximate).toEqual([image, sans]);
    const png = decodePng(r.png);
    expect([png.at(0, 0), png.at(5, 5)]).toEqual([1, 9]);

    const classic = new PaintDoc();
    classic.add({ type: "rect", x: 0, y: 0, w: 10, h: 10, stroke: 1, fill: 9 });
    classic.add({ type: "text", x: 20, y: 0, text: "Hi", stroke: 0 });
    classic.add({ type: "rect", x: 40, y: 0, w: 5, h: 5, stroke: 0 });
    const expected = ok(await renderBoard(classic, { bounds, scale: 1 }));
    expect(expected.approximate).toEqual([]);
    expect(r.png).toEqual(expected.png);
  });
});

describe("archives and tools", () => {
  test("importArchive places fresh ids in one undo step; exportArchive round-trips", () => {
    const doc = new PaintDoc();
    doc.setBackground(3);
    const box = doc.add({
      type: "rect",
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      stroke: 0,
      fill: 11,
      by: { name: "Ann <&>", agent: true },
    });
    doc.add({ type: "text", x: 20, y: 0, text: "a&b <c>", stroke: 6, fill: 11, w: 40 });
    for (const format of ["svg", "json"] as const) {
      const exported = ok(exportArchive(doc, { format }));
      const parsed = ok(parseArchive(exported.data));
      expect(parsed.bg).toBe(3);
      expect(parsed.shapes).toEqual(doc.shapes().map(({ id: _, z: __, ...s }) => s));
    }
    expect(ok(exportArchive(doc, { ids: [box] })).format).toBe("svg");
    expect(exportArchive(doc, { ids: ["nope"] }).ok).toBe(false);

    const before = board(doc);
    const data = ok(exportArchive(doc)).data;
    const imported = ok(importArchive(doc, data, { x: 500, y: 500 }));
    expect(imported.count).toBe(2);
    expect(imported.ids?.some((id) => before.shapes.some((s) => s.id === id))).toBe(false);
    const b = imported.bounds as { x0: number; x1: number; y0: number; y1: number };
    expect(Math.abs((b.x0 + b.x1) / 2 - 500)).toBeLessThanOrEqual(1);
    expect(Math.abs((b.y0 + b.y1) / 2 - 500)).toBeLessThanOrEqual(1);
    expect(doc.background()).toBe(3);
    doc.undo();
    expect(board(doc)).toEqual(before);

    // Shapes the archive attributes keep their author; the rest are by the importer.
    const agent = { name: "Bot", agent: true as const };
    const stamped = ok(importArchive(doc, data, undefined, agent)).ids ?? [];
    expect(stamped.map((id) => doc.get(id)?.by)).toEqual([{ name: "Ann <&>", agent: true }, agent]);
    const [summary] = ok(describeBoard(doc, { ids: [box] })).shapes;
    expect(summary?.by).toEqual({ name: "Ann <&>", agent: true });
    doc.undo();

    const many = (n: number) =>
      JSON.stringify({
        v: 1,
        shapes: Array.from({ length: n }, (_, i) => ({
          type: "rect",
          x: i,
          y: 0,
          w: 2,
          h: 2,
          stroke: 0,
        })),
      });
    expect(ok(importArchive(new PaintDoc(), many(500))).ids).toHaveLength(500);
    const large = ok(importArchive(new PaintDoc(), many(501)));
    expect([large.count, large.ids]).toEqual([501, undefined]);
    expect(importArchive(doc, "not an archive").ok).toBe(false);
  });

  test("TOOLS and callTool: schemas, rejection without throwing, undo/redo, and examples", async () => {
    expect(TOOLS.map((t) => t.name)).toEqual([
      "get_board",
      "render_board",
      "apply_ops",
      "import_archive",
      "export_archive",
      "undo",
      "redo",
    ]);
    for (const tool of TOOLS) expect(tool.inputSchema.type).toBe("object");

    const doc = new PaintDoc();
    for (const [name, args] of [
      ["draw", {}],
      [42, {}],
      ["get_board", { limit: "x" }],
      ["get_board", "board"],
      ["render_board", {}],
      ["render_board", { scale: 9 }],
      ["apply_ops", {}],
      ["apply_ops", { ops: 5 }],
      ["apply_ops", { ops: [null] }],
      ["import_archive", { data: 5 }],
      ["import_archive", { data: "{}", at: [0, 0] }],
      ["export_archive", { format: "pdf" }],
      ["undo", { all: true }],
    ] as const) {
      expect((await callTool(doc, name, args)).ok).toBe(false);
    }

    expect(await callTool(doc, "undo", {})).toEqual({ ok: true, value: { done: false } });
    const added = await callTool(doc, "apply_ops", {
      ops: [{ op: "add", shape: { type: "rect", x: 0, y: 0, w: 8, h: 8 } }],
    });
    expect(added.ok).toBe(true);
    const edited = board(doc);
    expect(await callTool(doc, "undo", {})).toEqual({ ok: true, value: { done: true } });
    expect(doc.shapes()).toEqual([]);
    expect(await callTool(doc, "redo", undefined)).toEqual({ ok: true, value: { done: true } });
    expect(board(doc)).toEqual(edited);

    const render = await callTool(doc, "render_board", { scale: 1 });
    expect(render).toMatchObject({ ok: true, image: { mimeType: "image/png" } });
    expect(render.ok && render.value).toMatchObject({ width: 24, height: 24, approximate: [] });

    const manual = TOOLS.find((t) => t.name === "apply_ops")?.description ?? "";
    for (const example of EXAMPLES) {
      expect(manual).toContain(JSON.stringify(example.args));
      expect(await callTool(new PaintDoc(), "apply_ops", example.args)).toMatchObject({ ok: true });
    }
  });
});
