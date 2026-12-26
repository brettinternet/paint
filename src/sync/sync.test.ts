import { afterEach, describe, expect, test } from "bun:test";
import { PaintDoc } from "../doc";
import { syncDoc, type Transport } from "./sync";

type Handlers = {
  message: ((data: Uint8Array, peer: string) => void)[];
  join: ((peer: string) => void)[];
};

/** Two endpoints on an in-memory link that can drop, restore, and lose single messages. */
function link() {
  const handlers: Record<"a" | "b", Handlers> = {
    a: { message: [], join: [] },
    b: { message: [], join: [] },
  };
  const state = { up: false, dropNext: false };
  const endpoint = (self: "a" | "b", other: "a" | "b"): Transport => ({
    send(data) {
      if (!state.up) return;
      if (state.dropNext) {
        state.dropNext = false;
        return;
      }
      for (const fn of handlers[other].message) fn(data.slice(), self);
    },
    onMessage: (fn) => handlers[self].message.push(fn),
    onPeerJoin: (fn) => handlers[self].join.push(fn),
  });
  return {
    a: endpoint("a", "b"),
    b: endpoint("b", "a"),
    state,
    connect() {
      state.up = true;
      for (const fn of handlers.a.join) fn("b");
      for (const fn of handlers.b.join) fn("a");
    },
  };
}

const rect = (id: string, x = 0) => ({
  id,
  type: "rect" as const,
  x,
  y: 0,
  w: 10,
  h: 10,
  stroke: 1,
});
const shapes = (doc: PaintDoc) => doc.shapes();
const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

function pair(resyncMs?: number) {
  const net = link();
  const a = new PaintDoc();
  const b = new PaintDoc();
  stops.push(syncDoc(a.ydoc, net.a, resyncMs), syncDoc(b.ydoc, net.b, resyncMs));
  return { net, a, b };
}

describe("sync over a transport", () => {
  test("edits made on both sides while disconnected merge on reconnect", () => {
    const { net, a, b } = pair();
    net.connect();
    a.add(rect("shared"));
    a.add(rect("gone"));
    expect(shapes(b)).toEqual(shapes(a));

    net.state.up = false;
    a.add(rect("from-a"));
    a.patch("shared", { x: 40 });
    b.add(rect("from-b"));
    b.remove("gone");
    expect(shapes(a)).not.toEqual(shapes(b));

    net.connect();
    expect(shapes(b)).toEqual(shapes(a));
    expect(
      shapes(a)
        .map((s) => s.id)
        .sort(),
    ).toEqual(["from-a", "from-b", "shared"]);
    expect(a.get("shared")?.x).toBe(40);

    // Live edits after reconnect still flow both ways.
    b.patch("from-a", { x: 7 });
    expect(a.get("from-a")?.x).toBe(7);
  });

  test("a dropped update is repaired by the next state-vector exchange", async () => {
    const { net, a, b } = pair(20);
    net.connect();
    net.state.dropNext = true;
    a.add(rect("lost"));
    a.add(rect("after"));
    expect(b.get("lost")).toBeUndefined();

    await Bun.sleep(60);
    expect(shapes(b)).toEqual(shapes(a));
    expect(b.get("lost")).toBeDefined();
  });

  test("remote edits do not enter the local undo stack", () => {
    const { net, a, b } = pair();
    net.connect();
    b.add(rect("mine"));
    a.add(rect("theirs"));
    b.undo();
    b.undo();
    expect(shapes(b).map((s) => s.id)).toEqual(["theirs"]);
    expect(shapes(a)).toEqual(shapes(b));
  });
});
