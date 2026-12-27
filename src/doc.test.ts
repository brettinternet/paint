import { describe, expect, test } from "bun:test";
import * as Y from "yjs";
import { PaintDoc, regroup, type Shape, type ShapeChange, validateShape } from "./doc";
import { MAX_IMAGE_BYTES, MAX_IMAGE_WORLD_SIDE } from "./raster/image";
import { shapeBounds } from "./raster/shape";

const WEBP_SAMPLE = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

const order = (doc: PaintDoc) => doc.shapes().map((s) => s.id);
const sync = (from: PaintDoc, to: PaintDoc) =>
  Y.applyUpdate(to.ydoc, Y.encodeStateAsUpdate(from.ydoc, Y.encodeStateVector(to.ydoc)));
const rect = (id: string) => ({ id, type: "rect" as const, x: 0, y: 0, w: 10, h: 10, stroke: 1 });

describe("ordering and convergence", () => {
  test("add, patch, reorder, and remove yield the expected ordered list", () => {
    const doc = new PaintDoc();
    doc.add(rect("a"));
    doc.add(rect("b"));
    doc.add({ id: "c", type: "path", x: 1.4, y: 2.6, points: [0, 0, 3.2, 4.7], brush: "pencil" });
    expect(order(doc)).toEqual(["a", "b", "c"]);
    expect(doc.get("c")).toMatchObject({ x: 1, y: 3, points: [0, 0, 3, 5], z: 3 });

    doc.patch("a", { x: 5, y: 6, stroke: 4 });
    expect(doc.get("a")).toMatchObject({ x: 5, y: 6, stroke: 4, w: 10 });
    doc.bringToFront("a");
    expect(order(doc)).toEqual(["b", "c", "a"]);
    doc.remove("c");
    expect(order(doc)).toEqual(["b", "a"]);
    expect(doc.ydoc.getMap("meta").get("v")).toBe(1);
  });

  test("opening a document writes nothing; the first edit sets meta.v outside the undo stack", () => {
    const author = new PaintDoc();
    author.add(rect("a"));
    const populated = new Y.Doc();
    Y.applyUpdate(populated, Y.encodeStateAsUpdate(author.ydoc));
    let updates = 0;
    populated.on("update", () => updates++);
    new PaintDoc(populated);
    expect(updates).toBe(0);

    const empty = new Y.Doc();
    empty.on("update", () => updates++);
    const doc = new PaintDoc(empty);
    expect(updates).toBe(0);
    doc.add(rect("b"));
    expect(updates).toBe(2);
    doc.add(rect("c"));
    expect(updates).toBe(3);
    doc.undo();
    doc.undo();
    expect(doc.shapes()).toEqual([]);
    expect(doc.undoManager.canUndo()).toBe(false);
    expect(empty.getMap("meta").get("v")).toBe(1);
  });

  test("concurrent edits converge in either apply order, including equal z", () => {
    const base = new PaintDoc();
    base.add(rect("shared"));
    const a = new PaintDoc();
    const b = new PaintDoc();
    sync(base, a);
    sync(base, b);

    // Both peers add a shape concurrently: both get z = 2, so the tie sorts by id.
    a.add(rect("y"));
    b.add(rect("x"));
    a.patch("shared", { x: 7 });
    b.remove("shared");
    b.add(rect("w"));

    const updA = Y.encodeStateAsUpdate(a.ydoc);
    const updB = Y.encodeStateAsUpdate(b.ydoc);
    const ab = new PaintDoc();
    Y.applyUpdate(ab.ydoc, updA);
    Y.applyUpdate(ab.ydoc, updB);
    const ba = new PaintDoc();
    Y.applyUpdate(ba.ydoc, updB);
    Y.applyUpdate(ba.ydoc, updA);
    sync(b, a);
    sync(a, b);

    expect(ab.get("x")?.z).toBe(ab.get("y")?.z as number);
    const expected = ["x", "y", "w"];
    for (const doc of [a, b, ab, ba]) {
      expect(order(doc)).toEqual(expected);
      expect(doc.shapes()).toEqual(ab.shapes());
    }
  });
});

describe("undo", () => {
  test("undo and redo revert one local call or batch and never touch remote edits", () => {
    const local = new PaintDoc();
    const remote = new PaintDoc();
    local.add(rect("a"));
    sync(local, remote);

    remote.add(rect("r"));
    sync(remote, local);
    local.patch("a", { x: 50 });
    remote.patch("a", { stroke: 9 });
    sync(remote, local);
    local.batch(() => {
      local.add(rect("b"));
      local.add(rect("c"));
      local.bringToFront("a");
    });
    expect(order(local)).toEqual(["r", "b", "c", "a"]);

    local.undo(); // the batch
    expect(order(local)).toEqual(["a", "r"]);
    expect(local.get("a")).toMatchObject({ x: 50, stroke: 9 });
    local.undo(); // the move, not the remote restyle
    expect(local.get("a")).toMatchObject({ x: 0, stroke: 9 });
    local.undo(); // the first add
    expect(order(local)).toEqual(["r"]);
    local.undo(); // nothing local left; the remote shape stays
    expect(order(local)).toEqual(["r"]);

    local.redo();
    expect(local.get("a")).toMatchObject({ x: 0, stroke: 9 });
    local.redo();
    expect(local.get("a")?.x).toBe(50);
    local.redo();
    expect(order(local)).toEqual(["r", "b", "c", "a"]);
  });
});

describe("forward compatibility", () => {
  test("unknown types and fields survive load, unrelated patch, and re-encode", () => {
    const newer = new Y.Doc();
    const shapes = newer.getMap<Y.Map<unknown>>("shapes");
    const future = new Y.Map<unknown>();
    future.set("type", "hologram");
    future.set("z", 1);
    future.set("x", 3);
    future.set("y", 4);
    future.set("glow", { hue: 120 });
    const extended = new Y.Map<unknown>();
    for (const [k, v] of Object.entries({ type: "rect", z: 2, x: 0, y: 0, w: 5, h: 5, blur: 3 }))
      extended.set(k, v);
    newer.transact(() => {
      shapes.set("future", future);
      shapes.set("ext", extended);
    });
    const snapshot = shapes.toJSON();

    const older = new PaintDoc();
    Y.applyUpdate(older.ydoc, Y.encodeStateAsUpdate(newer));
    expect(order(older)).toEqual(["ext"]);
    expect(older.get("future")).toBeUndefined();
    expect(older.get("ext")).not.toHaveProperty("blur");

    older.add(rect("mine"));
    expect(older.get("mine")?.z).toBe(3);
    older.patch("mine", { x: 9 });
    older.patch("ext", { x: 1 });
    older.patch("future", { x: 99 });
    older.bringToFront("future");

    const reloaded = new Y.Doc();
    Y.applyUpdate(reloaded, Y.encodeStateAsUpdate(older.ydoc));
    const out = reloaded.getMap("shapes").toJSON();
    expect(out.future).toEqual(snapshot.future);
    expect(out.ext).toEqual({ ...snapshot.ext, x: 1 });
  });
});

describe("authors", () => {
  test("by is clamped on write and read, stamped from author, and never kept in a bounded document", () => {
    const doc = new PaintDoc();
    const long = "x".repeat(40);
    doc.add({ ...rect("a"), by: { name: `  ${long} `, agent: "yes" } as never });
    expect(doc.get("a")?.by).toEqual({ name: long.slice(0, 32) });
    doc.author = { name: "Ada" };
    doc.add(rect("b"));
    doc.add({ ...rect("c"), by: { name: "Bot", agent: true } });
    expect([doc.get("b")?.by, doc.get("c")?.by]).toEqual([
      { name: "Ada" },
      { name: "Bot", agent: true },
    ]);
    doc.patch("c", { x: 4 });
    expect(doc.get("c")?.by).toEqual({ name: "Bot", agent: true });

    // A peer's malformed `by` reads as none (or clamped); the shape itself stays.
    const shapes = doc.ydoc.getMap<Y.Map<unknown>>("shapes");
    shapes.get("a")?.set("by", { name: "   " });
    shapes.get("b")?.set("by", { name: " Eve ", agent: "true" });
    expect([doc.get("a")?.by, doc.get("b")?.by]).toEqual([undefined, { name: "Eve" }]);
    expect(validateShape({ ...rect(""), by: { name: "", agent: true } })?.by).toBeUndefined();

    const lobby = new PaintDoc(undefined, { maxShapes: 10 });
    lobby.author = { name: "Ada" };
    lobby.add({ ...rect("d"), by: { name: "Bot", agent: true } });
    expect(lobby.ydoc.getMap<Y.Map<unknown>>("shapes").get("d")?.has("by")).toBe(false);
    sync(doc, lobby);
    expect(lobby.get("c")).toBeDefined();
    expect(lobby.shapes().some((s) => s.by)).toBe(false);
  });
});

describe("locking", () => {
  test("locked is stored only as true and read only when literally true", () => {
    const doc = new PaintDoc();
    const stored = (id: string) => doc.ydoc.getMap<Y.Map<unknown>>("shapes").get(id)?.get("locked");
    doc.add({ ...rect("a"), locked: true });
    doc.add({ ...rect("b"), locked: false as never });
    expect([stored("a"), doc.get("b")?.locked, stored("b")]).toEqual([true, undefined, undefined]);
    doc.patch("a", { locked: false });
    expect(doc.get("a")).toEqual({ ...rect("a"), z: 1 });
    doc.patch("a", { locked: true });
    expect(doc.get("a")?.locked).toBe(true);

    // A peer's non-true value reads as unlocked; archives drop it without dropping the shape.
    doc.ydoc.getMap<Y.Map<unknown>>("shapes").get("b")?.set("locked", "yes");
    expect(doc.get("b")).toEqual({ ...rect("b"), z: 2 });
    expect(validateShape({ ...rect(""), locked: 1 })?.locked).toBeUndefined();
    expect(validateShape({ ...rect(""), locked: true })?.locked).toBe(true);
  });
});

describe("grouping", () => {
  test("group is a 1-64 character id; a malformed one is dropped, never the shape", () => {
    const doc = new PaintDoc();
    doc.add({ ...rect("a"), group: "g" });
    expect(doc.get("a")?.group).toBe("g");
    doc.patch("a", { group: undefined });
    expect(doc.get("a")).toEqual({ ...rect("a"), z: 1 });

    // A peer's malformed value reads as ungrouped; archives drop it without dropping the shape.
    for (const bad of ["", "x".repeat(65), 7]) {
      doc.ydoc.getMap<Y.Map<unknown>>("shapes").get("a")?.set("group", bad);
      expect(doc.get("a")).toEqual({ ...rect("a"), z: 1 });
      expect(validateShape({ ...rect(""), group: bad })).toEqual(validateShape(rect("")));
    }
    expect(validateShape({ ...rect(""), group: "x".repeat(64) })?.group).toHaveLength(64);

    // Copies get one fresh id per group, shared by its members; a lone member and ungrouped
    // shapes come out ungrouped.
    const copies = regroup([{ group: "p" }, { group: "q" }, { group: "p" }, {}] as {
      group?: string;
    }[]);
    expect(copies[0]?.group).toBeString();
    expect(copies[0]?.group).not.toBe("p");
    expect(copies[2]?.group).toBe(copies[0]?.group);
    expect([copies[1]?.group, copies[3]?.group]).toEqual([undefined, undefined]);
  });
});

describe("change events", () => {
  test("subscribers get added, changed, and removed ids per transaction", () => {
    const doc = new PaintDoc();
    doc.add(rect("a"));
    doc.add(rect("b"));
    const changes: ShapeChange[] = [];
    const off = doc.subscribe((c) => changes.push(c));

    doc.patch("a", { x: 1 });
    doc.batch(() => {
      doc.add(rect("c"));
      doc.patch("c", { x: 2 });
      doc.patch("b", { stroke: 3 });
      doc.remove("a");
    });
    const remote = new PaintDoc();
    sync(doc, remote);
    remote.patch("c", { y: 8 });
    sync(remote, doc);
    doc.undo();

    expect(changes).toEqual([
      { added: [], changed: ["a"], removed: [], local: true },
      { added: ["c"], changed: ["b"], removed: ["a"], local: true },
      { added: [], changed: ["c"], removed: [], local: false },
      { added: ["a"], changed: ["b"], removed: ["c"], local: true },
    ]);
    off();
    doc.patch("b", { x: 4 });
    expect(changes).toHaveLength(4);
  });
});

test("validateShape returns undefined for non-array points instead of throwing", () => {
  expect(validateShape({ type: "line", x: 0, y: 0, points: "00" })).toBeUndefined();
  expect(validateShape({ type: "path", x: 0, y: 0, points: { length: 2 } })).toBeUndefined();
});

describe("image shape validation and bounds", () => {
  test("accepts valid inline images and rejects malformed or oversized payloads without throwing", () => {
    const valid = validateShape({
      type: "image",
      x: 10,
      y: 20,
      w: 120,
      h: 90,
      image: WEBP_SAMPLE,
    });
    expect(valid).toEqual({ type: "image", x: 10, y: 20, w: 120, h: 90, image: WEBP_SAMPLE });

    const bad: Shape = {
      id: "bad",
      type: "image",
      z: 1,
      x: 0,
      y: 0,
      w: 50,
      h: 50,
      image: new Uint8Array([1, 2, 3, 4]),
    };
    expect(shapeBounds(bad)).toBeUndefined();
    expect(validateShape({ ...bad })).toBeUndefined();

    const tooWide = validateShape({
      type: "image",
      x: 0,
      y: 0,
      w: MAX_IMAGE_WORLD_SIDE + 1,
      h: 100,
      image: WEBP_SAMPLE,
    });
    expect(tooWide).toBeUndefined();

    const tooBig = new Uint8Array(MAX_IMAGE_BYTES + 1);
    tooBig.set(WEBP_SAMPLE);
    expect(
      validateShape({ type: "image", x: 0, y: 0, w: 50, h: 50, image: tooBig }),
    ).toBeUndefined();
  });
});

describe("canvas background", () => {
  test("changes sync between peers, undo/redo cleanly, and ignore invalid remote values", () => {
    const a = new PaintDoc();
    const b = new PaintDoc();
    const seen: number[] = [];
    b.onBackground((bg) => seen.push(bg));

    expect(a.background()).toBe(8);
    expect(a.canSetBackground()).toBe(true);

    a.setBackground(14);
    expect(a.background()).toBe(14);
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc));
    expect(b.background()).toBe(14);
    expect(seen).toEqual([14]);

    a.setBackground(8);
    expect(a.background()).toBe(8);
    a.undo();
    expect(a.background()).toBe(14);
    a.undo();
    expect(a.background()).toBe(8);
    a.redo();
    expect(a.background()).toBe(14);

    // Invalid values from another peer fall back to white without throwing.
    b.ydoc.getMap("meta").set("bg", 99);
    expect(b.background()).toBe(8);
    expect(seen).toEqual([14, 8]);
  });

  test("bounded documents (public lobby) lock background to white and strip remote overrides", () => {
    const lobby = new PaintDoc(undefined, { maxShapes: 10 });
    expect(lobby.canSetBackground()).toBe(false);
    lobby.setBackground(10);
    expect(lobby.background()).toBe(8);

    const rogue = new PaintDoc();
    rogue.setBackground(10);
    Y.applyUpdate(lobby.ydoc, Y.encodeStateAsUpdate(rogue.ydoc));
    expect(lobby.background()).toBe(8);
    expect(lobby.ydoc.getMap("meta").has("bg")).toBe(false);
  });
});
