import { afterEach, expect, test } from "bun:test";
import * as Y from "yjs";
import { PaintDoc, type Shape } from "../doc";
import {
  type Live,
  MAX_REACTIONS,
  Presence,
  type PresenceTransport,
  type Reaction,
  SEND_MS,
} from "./presence";

type Endpoint = PresenceTransport & { sent: Live[]; deliver(raw: unknown): void };

/** Two presences on an in-memory link, each with its own document. */
function pair() {
  const handlers = {
    a: [] as ((m: unknown, peer: string, user: string) => void)[],
    b: [] as ((m: unknown, peer: string, user: string) => void)[],
  };
  const endpoint = (self: "a" | "b", other: "a" | "b"): Endpoint => {
    const sent: Live[] = [];
    return {
      sent,
      send(message) {
        sent.push(message);
        const copy = JSON.parse(JSON.stringify(message));
        for (const fn of handlers[other]) fn(copy, self, `user-${self}`);
      },
      deliver(raw) {
        for (const fn of handlers[self]) fn(raw, other, `user-${other}`);
      },
      onMessage: (fn) => handlers[self].push(fn),
      onPeerJoin: () => {},
      onPeerLeave: () => {},
    };
  };
  const identity = { name: "x", color: 4 };
  const a = { presence: new Presence(identity), doc: new PaintDoc(), link: endpoint("a", "b") };
  const b = { presence: new Presence(identity), doc: new PaintDoc(), link: endpoint("b", "a") };
  const stops = [a.presence.connect(a.doc, a.link).stop, b.presence.connect(b.doc, b.link).stop];
  cleanup.push(...stops);
  return { a, b };
}

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const stop of cleanup.splice(0)) stop();
});

const tick = () => Bun.sleep(SEND_MS + 10);
const sync = (from: PaintDoc, to: PaintDoc) =>
  Y.applyUpdate(to.ydoc, Y.encodeStateAsUpdate(from.ydoc, Y.encodeStateVector(to.ydoc)));

test("a stroke streams as appends and gives way to the committed shape only once it arrives", async () => {
  const { a, b } = pair();
  const stroke: Shape = { id: "draft", z: 0, type: "path", x: 5, y: 5, points: [0, 0], stroke: 2 };
  a.presence.setDrafts([stroke]);
  await tick();
  for (let i = 1; i <= 3; i++) {
    stroke.points?.push(i, i * 2);
    a.presence.setDrafts([stroke]);
    await tick();
    expect(b.presence.remoteDrafts()).toEqual([stroke]);
  }
  expect(a.link.sent.slice(1).every((m) => m.a && !m.d)).toBe(true);

  const id = a.doc.add(stroke);
  a.presence.setDrafts([]);
  await tick();
  expect(a.link.sent.at(-1)?.e).toEqual([id]);
  // The update is not here yet: the draft stays so nothing blinks.
  expect(b.presence.remoteDrafts()).toHaveLength(1);
  sync(a.doc, b.doc);
  expect(b.presence.remoteDrafts()).toEqual([]);
});

test("a cancelled stroke disappears and leaves the document alone", async () => {
  const { a, b } = pair();
  a.presence.setDrafts([{ id: "draft", z: 0, type: "rect", x: 0, y: 0, w: 4, h: 4, stroke: 0 }]);
  await tick();
  expect(b.presence.remoteDrafts()).toHaveLength(1);
  const before = Y.encodeStateAsUpdate(b.doc.ydoc);
  a.presence.setDrafts([]);
  await tick();
  expect(a.link.sent.at(-1)?.e).toEqual([]);
  expect(b.presence.remoteDrafts()).toEqual([]);
  expect(Y.encodeStateAsUpdate(b.doc.ydoc)).toEqual(before);
});

test("rapid moves send at most one message per interval, and nothing while idle", async () => {
  const { a } = pair();
  const start = performance.now();
  for (let i = 0; performance.now() - start < 200; i++) {
    a.presence.setCursor([i, i]);
    await Bun.sleep(2);
  }
  await tick();
  expect(a.link.sent.length).toBeLessThanOrEqual(Math.ceil(250 / SEND_MS) + 1);
  expect(a.link.sent.length).toBeGreaterThanOrEqual(4);
  const count = a.link.sent.length;
  await Bun.sleep(300);
  expect(a.link.sent.length).toBe(count);
});

test("reactions show on both sides, leave the documents alone, and a flood is cut to 5 a second on receive", async () => {
  const { a, b } = pair();
  const seen: Reaction[] = [];
  b.presence.onReaction((r) => seen.push(r));
  const mine: Reaction[] = [];
  a.presence.onReaction((r) => mine.push(r));
  expect(a.presence.react("🎉", 10, 20)).toBe(true);
  expect(mine).toEqual([{ emoji: "🎉", x: 10, y: 20 }]);
  expect(seen).toEqual([{ emoji: "🎉", x: 10, y: 20, peer: "a" }]);

  // A peer ignoring the send limit.
  for (let i = 0; i < 20; i++) b.link.deliver({ r: ["🔥", i, 0] });
  expect(seen).toHaveLength(MAX_REACTIONS);
  b.link.deliver({ r: ["x".repeat(100), 0, 0] });
  b.link.deliver({ r: ["🔥", Number.NaN, 0] });
  expect(seen).toHaveLength(MAX_REACTIONS);
  await Bun.sleep(1010);
  b.link.deliver({ r: ["🔥", 1, 2] });
  expect(seen.at(-1)).toEqual({ emoji: "🔥", x: 1, y: 2, peer: "a" });
  expect(a.doc.shapes()).toEqual([]);
  expect(b.doc.shapes()).toEqual([]);
});

test("this tab sends at most 5 reactions a second", () => {
  const { a } = pair();
  const sent = Array.from({ length: 8 }, () => a.presence.react("👍", 0, 0));
  expect(sent.filter(Boolean)).toHaveLength(MAX_REACTIONS);
  expect(a.link.sent.filter((m) => m.r)).toHaveLength(MAX_REACTIONS);
});

test("malformed or hostile messages are ignored or clamped", () => {
  const { b } = pair();
  for (const raw of [null, 7, "x", [], { c: "x" }, { d: "x" }, { a: [1, 2] }, { e: 5 }]) {
    b.link.deliver(raw);
  }
  b.link.deliver({
    c: [1, 2],
    d: [
      { type: "path", x: 0, y: 0, points: [0, 0, 1e12, 0] },
      { type: "nope", x: 0, y: 0 },
      { type: "line", x: 1, y: 1, points: [0, 0, 3, 3], stroke: 1, evil: "<x>" },
    ],
  });
  expect(b.presence.remoteDrafts()).toEqual([
    { id: "draft", z: 0, type: "line", x: 1, y: 1, points: [0, 0, 3, 3], stroke: 1 },
  ]);
  expect(b.presence.people()[0]?.cursor).toEqual([1, 2]);
  b.link.deliver({ a: [Number.NaN, 0] });
  expect(b.presence.remoteDrafts()[0]?.points).toEqual([0, 0, 3, 3]);
});
