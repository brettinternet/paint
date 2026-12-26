import { describe, expect, test } from "bun:test";
import * as Y from "yjs";
import { PaintDoc } from "../doc";
import { LOBBY } from "../room";
import { floodGuard, joinConfig, LOBBY_MAX_USERS } from "./lobby";

const WEBP_SAMPLE = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

const lobbyDoc = (maxShapes = 2000) => new PaintDoc(undefined, { maxShapes });
const ids = (doc: PaintDoc) => doc.shapes().map((s) => s.id);
const rect = (id: string) => ({ id, type: "rect" as const, x: 0, y: 0, w: 10, h: 10, stroke: 1 });
const exchange = (a: PaintDoc, b: PaintDoc) => {
  const toB = Y.encodeStateAsUpdate(a.ydoc, Y.encodeStateVector(b.ydoc));
  const toA = Y.encodeStateAsUpdate(b.ydoc, Y.encodeStateVector(a.ydoc));
  Y.applyUpdate(b.ydoc, toB);
  Y.applyUpdate(a.ydoc, toA);
};

/** A raw update adding one shape, written past PaintDoc as a malicious peer would. */
function rawShape(id: string, fields: Record<string, unknown>): Uint8Array {
  const ydoc = new Y.Doc();
  const map = new Y.Map<unknown>();
  ydoc.getMap("shapes").set(id, map);
  for (const [key, value] of Object.entries({ type: "path", z: 1, x: 0, y: 0, ...fields })) {
    map.set(key, value);
  }
  return Y.encodeStateAsUpdate(ydoc);
}

describe("rolling cap", () => {
  test("two documents pruning at once converge on the same newest shapes", () => {
    const a = lobbyDoc(5);
    const b = lobbyDoc(5);
    for (let i = 0; i < 4; i++) a.add(rect(`a${i}`));
    exchange(a, b);
    // Both draw concurrently past the cap, each pruning its own view first.
    for (let i = 0; i < 3; i++) a.add(rect(`a${i + 4}`));
    for (let i = 0; i < 3; i++) b.add(rect(`b${i}`));
    expect(ids(a)).toHaveLength(5);
    expect(ids(b)).toHaveLength(5);
    exchange(a, b);
    exchange(a, b);
    expect(ids(a)).toEqual(ids(b));
    // The oldest by z went first; concurrent adds share a z and tie-break by id.
    expect(ids(a)).toEqual(["b0", "a5", "b1", "a6", "b2"]);
  });

  test("pruning is not undoable and private documents have no cap", () => {
    const doc = lobbyDoc(2);
    for (const id of ["a", "b", "c"]) doc.add(rect(id));
    expect(ids(doc)).toEqual(["b", "c"]);
    doc.undo();
    expect(ids(doc)).toEqual(["b"]);
    const open = new PaintDoc();
    for (let i = 0; i < 5; i++) open.add(rect(`r${i}`));
    expect(ids(open)).toHaveLength(5);
  });
});

describe("bounds", () => {
  test("oversized shapes from a peer are deleted by every client and never read", () => {
    const a = lobbyDoc();
    const b = lobbyDoc();
    const seen: string[] = [];
    a.subscribe(({ added, changed }) => seen.push(...added, ...changed));
    const huge = Array.from({ length: 2_000_000 }, (_, i) => i % 100);
    const updates = [
      rawShape("points", { points: huge }),
      rawShape("text", { type: "text", text: "x".repeat(2001) }),
      rawShape("fill", { type: "fill", w: 4096, h: 10, spans: new Uint8Array(10) }),
      rawShape("image", { type: "image", w: 64, h: 48, image: WEBP_SAMPLE }),
      rawShape("wide", { type: "line", points: [0, 0, 1_000_000, 0] }),
      rawShape("ok", { points: [0, 0, 5, 5] }),
    ];
    const started = performance.now();
    for (const update of updates) Y.applyUpdate(a.ydoc, update);
    expect(performance.now() - started).toBeLessThan(100);
    exchange(a, b);
    for (const update of updates) Y.applyUpdate(b.ydoc, update);
    for (const doc of [a, b]) {
      expect(ids(doc)).toEqual(["ok"]);
      expect([...doc.ydoc.getMap("shapes").keys()]).toEqual(["ok"]);
    }
    expect(seen).toEqual(["ok"]);

    const open = new PaintDoc();
    Y.applyUpdate(open.ydoc, updates[1] as Uint8Array);
    expect(ids(open)).toEqual(["text"]);
  });

  test("entries readers skip are deleted in the lobby and count toward the cap", () => {
    const million = Array.from({ length: 1_000_000 }, (_, i) => i % 100);
    const updates = [
      rawShape("hologram", { type: "hologram", points: million }),
      rawShape("z", { z: "top", points: million }),
      rawShape("nan", { z: Number.NaN, points: [0, 0, 1, 1] }),
      rawShape("negative", { type: "fill", w: -5, h: -5, spans: new Uint8Array(4 << 20) }),
      rawShape("bloated", { type: "fill", w: 10, h: 10, spans: new Uint8Array(4 << 20) }),
      rawShape("junk", { points: [0, 0, 1, 1], junk: ["x".repeat(1000)] }),
    ];
    const doc = lobbyDoc(3);
    for (const update of updates) Y.applyUpdate(doc.ydoc, update);
    expect([...doc.ydoc.getMap("shapes").keys()]).toEqual([]);

    for (const id of ["a", "b", "c"]) doc.add(rect(id));
    Y.applyUpdate(doc.ydoc, rawShape("later", { type: "hologram", z: 99 }));
    expect([...doc.ydoc.getMap("shapes").keys()].sort()).toEqual(["a", "b", "c"]);

    // A private room keeps what a newer client wrote.
    const open = new PaintDoc();
    Y.applyUpdate(open.ydoc, rawShape("hologram", { type: "hologram", glow: 3 }));
    expect([...open.ydoc.getMap("shapes").keys()]).toEqual(["hologram"]);
  });
});

describe("network", () => {
  test("only the lobby joins with scale() and a user cap", () => {
    const lobby = joinConfig(LOBBY);
    expect(lobby.use?.map((plugin) => plugin.name)).toEqual(["scale"]);
    expect(lobby.maxUsers).toBe(LOBBY_MAX_USERS);
    expect(lobby.maxReceiveBytes).toBeGreaterThan(0);
    expect(typeof lobby.identity).toBe("function");
    expect(joinConfig("private-room-id")).toEqual({ appId: lobby.appId });
  });

  test("a flooding peer is cut off for good while others keep going", () => {
    let t = 0;
    const flooded: string[] = [];
    const { admit } = floodGuard(
      { windowMs: 1000, maxMessages: 10, maxBytes: 100 },
      (peer) => {
        flooded.push(peer);
      },
      () => t,
    );
    for (let i = 0; i < 10; i++) expect(admit("flood", 1)).toBe(true);
    expect(admit("flood", 1)).toBe(false);
    expect(admit("calm", 1)).toBe(true);
    expect(admit("bulky", 101)).toBe(false);
    t = 5000;
    expect(admit("flood", 1)).toBe(false);
    for (let i = 0; i < 10; i++) expect(admit("calm", 1)).toBe(true);
    expect(flooded).toEqual(["flood", "bulky", "flood"]);
  });

  test("a banned peer that Trystero redials is refused again", () => {
    const disconnected: string[] = [];
    const guard = floodGuard({ windowMs: 1000, maxMessages: 1, maxBytes: 100 }, (peer) => {
      disconnected.push(peer);
    });
    expect(guard.welcome("flood")).toBe(true);
    guard.admit("flood", 1);
    expect(guard.admit("flood", 1)).toBe(false);
    expect(disconnected).toEqual(["flood"]);
    expect(guard.welcome("flood")).toBe(false);
    expect(disconnected).toEqual(["flood", "flood"]);
    expect(guard.banned("flood")).toBe(true);
    expect(guard.welcome("calm")).toBe(true);
    expect(disconnected).toEqual(["flood", "flood"]);
  });
});
