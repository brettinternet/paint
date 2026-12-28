import { afterEach, expect, test } from "bun:test";
import * as Y from "yjs";
import { PaintDoc, type Shape } from "../doc";
import {
  CHAT_MS,
  identityOf,
  LASER_MS,
  type Live,
  MAX_CHAT,
  MAX_LASER,
  MAX_REACTIONS,
  Presence,
  type PresenceTransport,
  type Reaction,
  relayPeople,
  SEND_MS,
} from "./presence";

const WEBP_SAMPLE = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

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

test("laser and chat reach the peer within the send budget and leave both documents alone", async () => {
  const { a, b } = pair();
  const before = [a.doc, b.doc].map((d) => Y.encodeStateAsUpdate(d.ydoc).length);
  a.presence.laser([[1, 2]], true);
  a.presence.setChat("h");
  for (let i = 1; i < 20; i++) {
    a.presence.laser([[1 + i, 2]], false);
    a.presence.setChat("hello".slice(0, (i % 5) + 1));
  }
  await tick();
  // The first change goes at once; the rest wait for the next slot and go together.
  expect(a.link.sent.length).toBeLessThanOrEqual(2);
  const points = b.presence.lasers()[0]?.strokes.map((s) => s.points);
  expect(points).toEqual([Array.from({ length: 20 }, (_, i) => [1 + i, 2]).flat()]);
  expect(b.presence.people()[0]?.chat).toBe("hello");
  a.presence.setChat(null);
  await tick();
  expect(b.presence.people()[0]?.chat).toBeUndefined();
  expect([a.doc, b.doc].map((d) => Y.encodeStateAsUpdate(d.ydoc).length)).toEqual(before);
});

test("received chat is one line of at most 80 characters, kept as literal text", () => {
  const { b } = pair();
  b.link.deliver({ c: [0, 0], t: `<img src=x onerror=alert(1)>\n${"x".repeat(200)}` });
  const chat = b.presence.people()[0]?.chat;
  expect(chat).toHaveLength(MAX_CHAT);
  expect(chat?.startsWith("<img src=x onerror=alert(1)> x")).toBe(true);
  for (const t of [5, {}, "   "]) {
    b.link.deliver({ t });
    expect(b.presence.people()[0]?.chat).toBeUndefined();
  }
});

test("a received laser keeps at most 512 points and fades", async () => {
  const { b } = pair();
  const flood = Array.from({ length: 2 * MAX_LASER }, (_, i) => i);
  b.link.deliver({ L: flood });
  b.link.deliver({ l: flood });
  b.link.deliver({ l: [...flood, 0, 0] });
  const strokes = b.presence.lasers()[0]?.strokes ?? [];
  expect(strokes.reduce((n, s) => n + s.times.length, 0)).toBe(MAX_LASER);
  b.link.deliver({ L: [1, Number.NaN] });
  expect(b.presence.lasers()[0]?.strokes).toHaveLength(1);
  await Bun.sleep(LASER_MS + 10);
  expect(b.presence.lasers()).toEqual([]);
});

test("with chat off (the lobby) chat is neither sent nor shown, and the laser still works", async () => {
  const { a, b } = pair();
  b.link.deliver({ c: [0, 0], t: "hi" });
  expect(b.presence.people()[0]?.chat).toBe("hi");
  b.presence.setChatAllowed(false);
  expect(b.presence.people()[0]?.chat).toBeUndefined();
  b.link.deliver({ t: "hi again" });
  expect(b.presence.people()[0]?.chat).toBeUndefined();
  b.presence.setChat("from the lobby");
  b.presence.laser([[3, 3]], true);
  await tick();
  expect(b.link.sent.some((m) => m.t)).toBe(false);
  expect(a.presence.people()[0]?.chat).toBeUndefined();
  expect(a.presence.lasers()).toHaveLength(1);
});

test("setChat with refresh resends unchanged text and extends the peer's expiry", async () => {
  const { a, b } = pair();
  a.presence.setChat("hello");
  await tick();
  a.presence.setChat("hello");
  await tick();
  expect(a.link.sent.filter((m) => m.t === "hello")).toHaveLength(1);

  a.presence.setChat("hello", true);
  await tick();
  expect(a.link.sent.filter((m) => m.t === "hello")).toHaveLength(2);
  expect(b.presence.people()[0]?.chat).toBe("hello");

  a.presence.setChat("", true);
  await tick();
  expect(b.presence.people()[0]?.chat).toBeUndefined();
  const countAfterClear = a.link.sent.length;
  a.presence.setChat("", true);
  await tick();
  expect(a.link.sent.length).toBe(countAfterClear);
});

test("image move drafts omit binary bytes over live and send a lightweight wireframe rect", async () => {
  const { a, b } = pair();
  const img: Shape = {
    id: "pic1",
    type: "image",
    z: 1,
    x: 20,
    y: 30,
    w: 100,
    h: 80,
    image: WEBP_SAMPLE,
  };
  a.presence.setDrafts([img]);
  await tick();

  const wire = a.link.sent.find((m) => m.d)?.d?.[0];
  expect(wire).toEqual({
    id: "pic1",
    z: 1,
    type: "rect",
    x: 20,
    y: 30,
    w: 100,
    h: 80,
    stroke: 1,
    width: 1,
  });
  expect(wire).not.toHaveProperty("image");
  expect(b.presence.remoteDrafts()[0]?.type).toBe("rect");

  // A malicious peer sending an image draft directly is dropped on receipt.
  b.link.deliver({ d: [img] });
  expect(b.presence.remoteDrafts()).toHaveLength(0);
});

test("the agent flag travels in the user state only as true and reaches the people list", () => {
  expect(identityOf({ name: " Bot ", color: 4, agent: true })).toEqual({
    name: "Bot",
    color: 4,
    agent: true,
  });
  expect(identityOf({ name: "Bot", color: 4, agent: "yes" })).toEqual({ name: "Bot", color: 4 });
  const presence = new Presence({ name: "me", color: 2 });
  let join: (peer: string, user: string) => void = () => {};
  const { identify, stop } = presence.connect(new PaintDoc(), {
    send: () => {},
    onMessage: () => {},
    onPeerJoin: (fn) => {
      join = fn;
    },
    onPeerLeave: () => {},
  });
  cleanup.push(stop);
  join("p", "u");
  identify("u", { name: "Bot", color: 4, agent: true });
  expect(presence.people()[0]).toMatchObject({ name: "Bot", agent: true });
  identify("u", { name: "Bot", color: 4, agent: 1 });
  expect(presence.people()[0]?.agent).toBeUndefined();
});

test("a relay person is in people() until gone; its status shows once and expires", async () => {
  let now = 0;
  const presence = new Presence({ name: "me", color: 2 }, () => now);
  const bridge = relayPeople(presence, new PaintDoc());
  cleanup.push(bridge.stop);
  const agent = { name: "Agent", color: 5, agent: true as const };
  bridge.update("s1", { ...agent, cursor: [10, 20], view: [10, 20], chat: "drawing" });
  expect(presence.people()).toEqual([
    {
      peer: "relay:s1",
      name: "Agent",
      color: 5,
      agent: true,
      cursor: [10, 20],
      view: [10, 20],
      last: [10, 20],
      chat: "drawing",
    },
  ]);
  expect(bridge.count()).toBe(1);

  // The relay still holds the status: a cursor move carries it again, and must not extend it.
  now = CHAT_MS - 100;
  bridge.update("s1", { ...agent, cursor: [30, 40], view: [30, 40], chat: "drawing" });
  expect(presence.people()[0]).toMatchObject({ cursor: [30, 40], chat: "drawing" });
  now = CHAT_MS;
  await Bun.sleep(1100);
  expect(presence.people()[0]?.chat).toBeUndefined();
  // The publisher dropped it; the same status set again shows again.
  bridge.update("s1", { ...agent, cursor: null });
  expect(presence.people()[0]).toMatchObject({ cursor: undefined, chat: undefined });
  bridge.update("s1", { ...agent, chat: "drawing" });
  expect(presence.people()[0]?.chat).toBe("drawing");
  bridge.update("s1", { ...agent });
  expect(presence.people()[0]?.chat).toBeUndefined();

  bridge.update("s1", undefined);
  expect(presence.people()).toEqual([]);
  expect(bridge.count()).toBe(0);
});

test("cursor kind streams only on change, travels on peer join, and rejects unknown kinds", async () => {
  const { a, b } = pair();
  a.presence.setCursor([5, 6]);
  a.presence.setCursorKind("spray");
  await tick();
  expect(b.presence.people()[0]?.cursorKind).toBe("spray");
  const before = a.link.sent.length;
  a.presence.setCursorKind("spray");
  await tick();
  expect(a.link.sent.length).toBe(before);

  // Unknown kinds from an untrusted peer are ignored rather than corrupting state.
  b.link.deliver({ c: [7, 8], u: "__proto__" });
  expect(b.presence.people()[0]?.cursorKind).toBe("spray");

  a.presence.setCursorKind("arrow");
  await tick();
  expect(b.presence.people()[0]?.cursorKind).toBe("arrow");

  // A peer joining while a non-arrow tool is selected receives it in the hello message.
  const c = new Presence({ name: "c", color: 3 });
  c.setCursorKind("fill");
  const hellos: Live[] = [];
  let join: (peer: string, user: string) => void = () => {};
  const { stop } = c.connect(new PaintDoc(), {
    send: (m) => hellos.push(m),
    onMessage: () => {},
    onPeerJoin: (fn) => {
      join = fn;
    },
    onPeerLeave: () => {},
  });
  cleanup.push(stop);
  join("p2", "u2");
  expect(hellos).toEqual([{ c: null, u: "fill" }]);
});

test("selfChat shows submitted chat at cursor, last point, or view and clears on dismiss or lobby", () => {
  const p = new Presence({ name: "Ada", color: 6 });
  let changes = 0;
  p.onChange(() => changes++);

  p.setView([50, 60]);
  p.setCursor([10, 20]);
  p.setChat("typing");
  expect(p.selfChat()).toBeUndefined();
  expect(changes).toBe(0);

  // Submitting shows the bubble at the active pointer and notifies listeners.
  p.setChatShown(true);
  expect(p.selfChat()).toEqual({
    name: "Ada",
    color: 6,
    agent: undefined,
    at: [10, 20],
    pointer: true,
    chat: "typing",
  });
  expect(changes).toBe(1);

  // Moving the pointer while shown updates the anchor; lifting falls back to last point.
  p.setCursor([12, 24]);
  expect(p.selfChat()).toMatchObject({ at: [12, 24], pointer: true });
  expect(changes).toBe(2);
  p.setCursor(null);
  expect(p.selfChat()).toMatchObject({ at: [12, 24], pointer: false });
  expect(changes).toBe(3);

  // Clearing cursor (e.g. room switch) falls back to viewport center.
  p.clearCursor();
  expect(p.selfChat()).toMatchObject({ at: [50, 60], pointer: false });

  // Identity edits reflect immediately while shown.
  p.setIdentity({ name: "Grace", color: 10 });
  expect(p.selfChat()).toMatchObject({ name: "Grace", color: 10 });

  // Clearing chat hides the bubble and stops cursor moves from notifying.
  p.setChat(null);
  expect(p.selfChat()).toBeUndefined();
  const afterClear = changes;
  p.setCursor([99, 99]);
  expect(changes).toBe(afterClear);

  // Disabling chat (public lobby) clears any shown bubble and suppresses showing.
  p.setChat("hi");
  p.setChatShown(true);
  expect(p.selfChat()?.chat).toBe("hi");
  p.setChatAllowed(false);
  expect(p.selfChat()).toBeUndefined();
  p.setChat("blocked");
  p.setChatShown(true);
  expect(p.selfChat()).toBeUndefined();
});
