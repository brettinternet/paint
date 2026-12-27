import { afterEach, describe, expect, test } from "bun:test";
import * as Y from "yjs";
import { MAX_BLOB } from "../../relay/src/limits";
import { PaintDoc } from "../doc";
import type { RoomStore } from "../persist";
import { base58Encode, deriveBits, deriveName } from "../room";
import type { RelayPresence } from "./presence";
import { openRelay, type Relay, type RelayKeys, relayKeys, seal, toBase64, unseal } from "./relay";

const WEBP_SAMPLE = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);

/** The relay Worker's protocol (relay/src/index.ts) in memory, with a switch to take it down. */
class FakeRelay {
  log: { seq: number; blob: string }[] = [];
  last = 0;
  /** Entries sent in reply to `hello`. */
  served = 0;
  /** Snapshot frames stored: the seq each got and the last seq it covers. */
  snapshots: { seq: number; upto: number }[] = [];
  up = true;
  /** Refuses appends with `room_full`. */
  full = false;
  /** Refuses snapshots with `room_full`, counting them. */
  fullSnapshots = false;
  refusedSnapshots = 0;
  /** Each socket's staged snapshot parts. */
  staged = new Map<FakeSocket, string[]>();
  hellos = 0;
  sockets = new Set<FakeSocket>();
  /** Advertises the presence and parts capabilities; an older relay refuses those frames. */
  caps = true;
  /** Advertises `presence-ttl` (with `caps`). */
  ttlCap = true;
  /** Presence frames received, and each socket's latest blob. */
  presenceFrames = 0;
  presences = new Map<FakeSocket, string>();
  /** Presence that outlives its socket, by `from` (never expired here). */
  ttlPresences = new Map<string, { blob: string; ttlMs: number }>();

  connect = (_url: string): WebSocket => {
    const socket = new FakeSocket(this);
    queueMicrotask(() => {
      if (!this.up) return socket.close();
      this.sockets.add(socket);
      socket.readyState = 1;
      socket.onopen?.();
    });
    return socket as unknown as WebSocket;
  };

  down(): void {
    this.up = false;
    for (const socket of [...this.sockets]) socket.close();
  }

  head(): number {
    return this.log.at(-1)?.seq ?? 0;
  }

  handle(from: FakeSocket, data: string) {
    if (data === "ping") return from.deliver("pong");
    const frame = JSON.parse(data);
    const reply = (value: object) => from.deliver(JSON.stringify(value));
    if (frame.type === "hello") {
      this.hellos++;
      for (const { seq, blob } of this.log.filter((e) => e.seq > frame.after)) {
        this.served++;
        reply({ type: "entry", seq, blob });
      }
      reply({
        type: "synced",
        head: this.head(),
        ...(this.caps
          ? { caps: ["presence", "parts", ...(this.ttlCap ? ["presence-ttl"] : [])] }
          : {}),
      });
      for (const [other, blob] of this.presences) {
        if (other !== from) reply({ type: "presence", from: other.id, blob });
      }
      for (const [id, { blob, ttlMs }] of this.ttlPresences) {
        reply({ type: "presence", from: id, blob, ttlMs });
      }
      return;
    }
    if (frame.type === "presence") {
      if (!this.caps) return reply({ type: "error", code: "bad_request" });
      this.presenceFrames++;
      if (frame.ttlMs !== undefined) {
        const id = `ttl:${frame.actor ?? from.id}`;
        this.ttlPresences.set(id, { blob: frame.blob, ttlMs: frame.ttlMs });
        return this.broadcast(from, { type: "presence", from: id, ...this.ttlPresences.get(id) });
      }
      this.presences.set(from, frame.blob);
      return this.broadcast(from, { type: "presence", from: from.id, blob: frame.blob });
    }
    if (atob(frame.blob).length > MAX_BLOB) return reply({ type: "error", code: "blob_too_large" });
    if (frame.type === "part") {
      if (!this.caps) return reply({ type: "error", code: "bad_request" });
      const parts = frame.index === 0 ? [] : (this.staged.get(from) ?? []);
      if (frame.index !== parts.length) return reply({ type: "error", code: "bad_request" });
      this.staged.set(from, [...parts, frame.blob]);
      return reply({ type: "staged" });
    }
    if (frame.type === "snapshot") {
      const parts = this.staged.get(from) ?? [];
      this.staged.delete(from);
      if (frame.upto > this.head() || parts.length !== (frame.parts ?? 0)) {
        return reply({ type: "error", code: "bad_request" });
      }
      if (this.full || this.fullSnapshots) {
        this.refusedSnapshots++;
        return reply({ type: "error", code: "room_full" });
      }
      for (const blob of parts) this.log.push({ seq: ++this.last, blob });
    }
    if (this.full) return reply({ type: "error", code: "room_full" });
    const seq = ++this.last;
    this.log.push({ seq, blob: frame.blob });
    if (frame.type === "snapshot") {
      this.snapshots.push({ seq, upto: frame.upto });
      this.log = this.log.filter((e) => e.seq > frame.upto);
      return reply({ type: "ack", seq });
    }
    reply({ type: "ack", seq });
    this.broadcast(from, { type: "entry", seq, blob: frame.blob });
  }

  broadcast(from: FakeSocket | undefined, frame: object) {
    const data = JSON.stringify(frame);
    for (const other of this.sockets) if (other !== from) other.deliver(data);
  }

  closed(socket: FakeSocket) {
    this.sockets.delete(socket);
    this.staged.delete(socket);
    if (this.presences.delete(socket))
      this.broadcast(socket, { type: "presence", from: socket.id });
  }
}

class FakeSocket {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  readonly id = crypto.randomUUID();
  constructor(readonly relay: FakeRelay) {}

  send(data: string): void {
    if (this.readyState !== 1) throw new Error("not open");
    queueMicrotask(() => this.relay.handle(this, data));
  }
  deliver(data: string): void {
    queueMicrotask(() => {
      if (this.readyState === 1) this.onmessage?.({ data });
    });
  }
  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.relay.closed(this);
    queueMicrotask(() => this.onclose?.());
  }
}

function memoryStore(): RoomStore {
  const values = new Map<unknown, unknown>();
  return {
    get: async (key) => values.get(key),
    set: async (key, value) => {
      values.set(key, value);
      return value;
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
const ids = (doc: PaintDoc) =>
  doc
    .shapes()
    .map((s) => s.id)
    .sort();

async function until(condition: () => boolean, timeout = 3000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeout) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

const relays: Relay[] = [];
afterEach(() => {
  for (const relay of relays.splice(0)) relay.close();
});

let keys: RelayKeys;
async function client(
  relay: FakeRelay,
  options: {
    doc?: PaintDoc;
    store?: RoomStore;
    recheckMs?: number;
    compactAt?: number;
    readOnly?: boolean;
    onPresence?: (from: string, presence: RelayPresence | undefined) => void;
    onRoomFull?: () => void;
  } = {},
) {
  keys ??= await relayKeys("room-under-test");
  const doc = options.doc ?? new PaintDoc();
  const handle = await openRelay({
    url: "ws://relay.test/room/x",
    keys,
    doc: doc.ydoc,
    store: options.store,
    connect: relay.connect,
    recheckMs: options.recheckMs ?? 60_000,
    compactAt: { entries: options.compactAt ?? 1e9, bytes: 1e12 },
    readOnly: options.readOnly ?? false,
    onPresence: options.onPresence,
    onRoomFull: options.onRoomFull,
  });
  relays.push(handle);
  await until(() => handle.up);
  return { doc, relay: handle };
}

/** Lets paced appends reach the relay. */
const settle = () => Bun.sleep(400);

/** A device that opens the link later, with nobody else online. */
async function joiner(relay: FakeRelay) {
  const fresh = await client(relay);
  await Bun.sleep(20);
  return fresh.doc;
}

describe("relay encryption", () => {
  const text = new TextEncoder().encode("a committed stroke");

  test("round-trips, and fails for another room or any altered byte", async () => {
    const a = await relayKeys("room-a");
    const b = await relayKeys("room-b");
    const blob = await seal(a, text);
    expect(await unseal(a, blob)).toEqual(text);
    expect(unseal(b, blob)).rejects.toThrow();
    // Same key, other room name as additional data.
    expect(unseal({ key: a.key, name: b.name }, blob)).rejects.toThrow();
    for (const index of [0, 12, blob.length - 1]) {
      const tampered = blob.slice();
      tampered[index] = (tampered[index] as number) ^ 1;
      expect(unseal(a, tampered)).rejects.toThrow();
    }
    // A fresh nonce each time.
    expect(await seal(a, text)).not.toEqual(blob);
  });

  test("the room name and the key derive differently from one id", async () => {
    const id = "one-room-id";
    const { name } = await relayKeys(id);
    expect(name).toBe(await deriveName(id, "relay-room"));
    expect(name).not.toBe(base58Encode(await deriveBits(id, "relay-key")));
    expect(name).not.toBe(await deriveName(id, "indexeddb"));
    expect(name).not.toContain(id);
  });

  test("a tampered entry is skipped and leaves the document unchanged", async () => {
    const relay = new FakeRelay();
    const a = await client(relay);
    a.doc.add(rect("real"));
    await settle();
    for (const entry of relay.log) {
      const bytes = Uint8Array.from(atob(entry.blob), (c) => c.charCodeAt(0));
      bytes[20] = (bytes[20] as number) ^ 1;
      entry.blob = btoa(String.fromCharCode(...bytes));
    }

    const b = await joiner(relay);
    expect(ids(b)).toEqual([]);
    // Nothing from A's client was applied.
    expect(Y.decodeStateVector(Y.encodeStateVector(b.ydoc)).has(a.doc.ydoc.clientID)).toBe(false);
  });
});

describe("relay log", () => {
  test("a drawing reaches a device that opens the link after its author left", async () => {
    const relay = new FakeRelay();
    const a = await client(relay);
    a.doc.add(rect("one"));
    a.doc.add(rect("two"));
    await settle();
    a.relay.close();
    expect(relay.sockets.size).toBe(0);

    expect(ids(await joiner(relay))).toEqual(["one", "two"]);
  });

  test("live edits flow both ways and a reopened device fetches only what it lacks", async () => {
    const relay = new FakeRelay();
    const store = memoryStore();
    const a = await client(relay, { store });
    const b = await client(relay);
    a.doc.add(rect("from-a"));
    await until(() => b.doc.get("from-a") !== undefined);
    b.doc.add(rect("from-b"));
    await until(() => a.doc.get("from-b") !== undefined);
    await settle();
    a.relay.close();

    // Reopen A's replica: the saved seq skips the entries it already applied, and the log
    // already holds everything the replica has.
    const stored = new Y.Doc();
    Y.applyUpdate(stored, Y.encodeStateAsUpdate(a.doc.ydoc));
    const replica = new PaintDoc(stored);
    b.doc.add(rect("later"));
    await settle();
    const [served, entries] = [relay.served, relay.log.length];
    await client(relay, { doc: replica, store });
    await until(() => replica.get("later") !== undefined);
    expect(ids(replica)).toEqual(["from-a", "from-b", "later"]);
    expect(relay.served - served).toBe(1);
    await settle();
    expect(relay.log.length).toBe(entries);
  });

  test("a device returning after the log expired reads the new log and re-seeds it", async () => {
    const relay = new FakeRelay();
    const store = memoryStore();
    const a = await client(relay, { store });
    for (const id of ["a1", "a2", "a3"]) {
      a.doc.add(rect(id));
      await Bun.sleep(110);
    }
    await settle();
    a.relay.close();

    // Expiry deletes everything; the seq restarts, and someone else starts drawing again.
    relay.log = [];
    relay.last = 0;
    const b = await client(relay);
    b.doc.add(rect("b1"));
    await settle();
    b.relay.close();

    const replica = new Y.Doc();
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(a.doc.ydoc));
    const reopened = await client(relay, { doc: new PaintDoc(replica), store });
    await settle();
    expect(ids(reopened.doc)).toEqual(["a1", "a2", "a3", "b1"]);
    expect(ids(await joiner(relay))).toEqual(["a1", "a2", "a3", "b1"]);
  });

  test("a device that opens a room and never edits appends nothing", async () => {
    const relay = new FakeRelay();
    await client(relay, { recheckMs: 100 });
    await settle();
    expect(relay.log.length).toBe(0);

    const author = await client(relay);
    author.doc.add(rect("one"));
    await settle();
    author.relay.close();
    const entries = relay.log.length;
    const visitor = await client(relay, { recheckMs: 100 });
    await settle();
    expect(ids(visitor.doc)).toEqual(["one"]);
    expect(relay.log.length).toBe(entries);
  });

  test("edits made offline reach the log after reconnect", async () => {
    const relay = new FakeRelay();
    const a = await client(relay);
    relay.down();
    await until(() => !a.relay.up);
    a.doc.add(rect("offline"));
    a.doc.remove("offline");
    a.doc.add(rect("kept"));

    relay.up = true;
    a.relay.resume();
    await until(() => a.relay.up);
    await settle();
    expect(ids(await joiner(relay))).toEqual(["kept"]);
  });

  test("edits that arrived only peer to peer land in the log at the next re-check", async () => {
    const relay = new FakeRelay();
    const a = await client(relay, { recheckMs: 600 });
    const peer = new PaintDoc();
    peer.add(rect("p2p"));
    a.doc.add(rect("local"));
    peer.remove("p2p");
    peer.add(rect("p2p-kept"));
    // As the Trystero sync applies it: a remote origin, not appended on arrival.
    Y.applyUpdate(a.doc.ydoc, Y.encodeStateAsUpdate(peer.ydoc), {});
    await settle();
    expect(ids(await joiner(relay))).toEqual(["local"]);

    await Bun.sleep(600);
    expect(ids(await joiner(relay))).toEqual(["local", "p2p-kept"]);
    // Once the log holds everything, re-checks append nothing.
    const entries = relay.log.length;
    await Bun.sleep(700);
    expect(relay.log.length).toBe(entries);
  });
});

describe("relay compaction", () => {
  test("a new joiner gets the snapshot plus the tail", async () => {
    const relay = new FakeRelay();
    const a = await client(relay, { compactAt: 5 });
    for (let i = 0; i < 6; i++) {
      a.doc.add(rect(`s${i}`, i));
      await Bun.sleep(110);
    }
    a.doc.remove("s0");
    await until(() => relay.log.length < relay.last);
    a.doc.add(rect("tail"));
    await settle();

    const b = await joiner(relay);
    expect(ids(b)).toEqual(["s1", "s2", "s3", "s4", "s5", "tail"]);
  });

  test("two clients compacting at once lose nothing", async () => {
    const relay = new FakeRelay();
    const a = await client(relay, { compactAt: 4 });
    const b = await client(relay, { compactAt: 4 });
    for (let i = 0; i < 6; i++) {
      a.doc.add(rect(`a${i}`));
      b.doc.add(rect(`b${i}`));
      await Bun.sleep(110);
    }
    await until(() => a.doc.shapes().length === 12 && b.doc.shapes().length === 12);
    await settle();
    await settle();
    expect(relay.log.length).toBeLessThan(relay.last);

    const c = await joiner(relay);
    expect(c.shapes()).toHaveLength(12);
    expect(ids(c)).toEqual(ids(a.doc));
  });

  test("a document larger than one blob compacts in parts once and arrives whole", async () => {
    const relay = new FakeRelay();
    const a = await client(relay, { compactAt: 3 });
    a.doc.add({ ...rect("big"), type: "text", text: "x".repeat(MAX_BLOB * 2) });
    await until(() => relay.snapshots.length > 0, 5000);
    await settle();

    // The snapshot's own parts and marker, more than the threshold, do not trigger another.
    await Bun.sleep(1000);
    expect(relay.snapshots).toHaveLength(1);
    const [snapshot] = relay.snapshots as [{ seq: number; upto: number }];
    expect(relay.log.map((e) => e.seq)).toEqual(
      Array.from({ length: relay.last - snapshot.upto }, (_, i) => snapshot.upto + 1 + i),
    );
    expect(relay.last).toBe(snapshot.seq + 1);
    // Its parts alone reach the threshold.
    expect(relay.log.length - 1).toBeGreaterThanOrEqual(3);

    const b = await joiner(relay);
    expect(ids(b)).toEqual(["big"]);
    expect(b.get("big")?.text).toHaveLength(MAX_BLOB * 2);
  });

  test("a refused compaction leaves no parts, refuses no edit, and is not reported", async () => {
    const relay = new FakeRelay();
    relay.fullSnapshots = true;
    let full = 0;
    const a = await client(relay, { compactAt: 2, onRoomFull: () => full++ });
    a.doc.add({ ...rect("big"), type: "text", text: "x".repeat(MAX_BLOB * 2) });
    await until(() => relay.refusedSnapshots === 1, 5000);
    const entries = relay.log.length;
    a.doc.add(rect("next"));
    await a.relay.flush(5000);
    await a.relay.idle(5000);

    // The next edit reached the log; no snapshot part (kind 1) did.
    expect(relay.log).toHaveLength(entries + 1);
    const kinds = await Promise.all(
      relay.log.map(async (e) => (await unseal(keys, Uint8Array.fromBase64(e.blob)))[0]),
    );
    expect(kinds).not.toContain(1);
    expect(relay.refusedSnapshots).toBe(1);
    expect(relay.staged.size).toBe(0);
    expect(full).toBe(0);
    expect(ids(await joiner(relay))).toEqual(["big", "next"]);
  });

  test("entries from other clients after a compaction count toward the next", async () => {
    const relay = new FakeRelay();
    const a = await client(relay, { compactAt: 3 });
    const b = await client(relay);
    a.doc.add({ ...rect("big"), type: "text", text: "x".repeat(MAX_BLOB * 2) });
    await until(() => relay.snapshots.length > 0, 5000);
    await settle();
    expect(relay.snapshots).toHaveLength(1);

    for (const id of ["b1", "b2", "b3"]) {
      b.doc.add(rect(id));
      await Bun.sleep(110);
    }
    await until(() => relay.snapshots.length > 1, 5000);
    await Bun.sleep(1000);
    expect(relay.snapshots).toHaveLength(2);

    const c = await joiner(relay);
    expect(ids(c)).toEqual(["b1", "b2", "b3", "big"]);
    expect(c.get("big")?.text).toHaveLength(MAX_BLOB * 2);
  });

  test("an image shape syncs through the relay intact and room_full triggers onRoomFull", async () => {
    const relay = new FakeRelay();
    const a = await client(relay);
    a.doc.add({ id: "pic", type: "image", x: 5, y: 6, w: 64, h: 48, image: WEBP_SAMPLE });
    await settle();

    const b = await joiner(relay);
    expect(b.get("pic")?.image).toEqual(WEBP_SAMPLE);
    expect(b.get("pic")?.w).toBe(64);
    expect(b.get("pic")?.h).toBe(48);

    let full = 0;
    const keys = await relayKeys("room-full-test");
    const doc = new PaintDoc();
    const fullRelay = await openRelay({
      url: "ws://fake/room-full",
      keys,
      doc: doc.ydoc,
      connect: () => {
        const ws = {
          readyState: 1,
          onopen: undefined as (() => void) | undefined,
          onmessage: undefined as ((e: { data: string }) => void) | undefined,
          onclose: undefined as (() => void) | undefined,
          send(raw: string) {
            const frame = JSON.parse(raw) as { type: string };
            if (frame.type === "hello") {
              ws.onmessage?.({ data: JSON.stringify({ type: "synced", head: 0 }) });
            } else if (frame.type === "append") {
              ws.onmessage?.({ data: JSON.stringify({ type: "error", code: "room_full" }) });
            }
          },
          close() {
            ws.readyState = 3;
          },
        };
        queueMicrotask(() => ws.onopen?.());
        return ws as unknown as WebSocket;
      },
      onRoomFull: () => full++,
    });
    await until(() => fullRelay.up);
    doc.add({ id: "overflow", type: "image", x: 0, y: 0, w: 10, h: 10, image: WEBP_SAMPLE });
    await until(() => full > 0);
    expect(full).toBe(1);
    fullRelay.close();
  });
});

describe("relay read-only mode", () => {
  /** Opens a read-only reader, checks it appends nothing, then that enableWrites appends. */
  async function readThenWrite(relay: FakeRelay, doc: PaintDoc) {
    const entries = relay.log.length;
    const reader = await client(relay, { doc, readOnly: true, recheckMs: 100 });
    await settle();
    expect(relay.log.length).toBe(entries);
    reader.relay.enableWrites();
    await settle();
    expect(relay.log.length).toBeGreaterThan(entries);
  }

  test("a populated log: reads it, appends nothing until enableWrites", async () => {
    const relay = new FakeRelay();
    const author = await client(relay);
    author.doc.add(rect("one"));
    await settle();
    author.relay.close();

    const doc = new PaintDoc();
    const entries = relay.log.length;
    const reader = await client(relay, { doc, readOnly: true, recheckMs: 100 });
    await settle();
    expect(ids(doc)).toEqual(["one"]);
    doc.add(rect("local"));
    await settle();
    expect(relay.log.length).toBe(entries);

    reader.relay.enableWrites();
    await settle();
    expect(ids(await joiner(relay))).toEqual(["local", "one"]);
  });

  test("an empty log: a document with edits of its own appends nothing", async () => {
    const relay = new FakeRelay();
    const doc = new PaintDoc();
    doc.add(rect("mine"));
    await readThenWrite(relay, doc);
    expect(ids(await joiner(relay))).toEqual(["mine"]);
  });

  test("an expired log: ready waits for the second synced, and nothing is re-seeded", async () => {
    const relay = new FakeRelay();
    const store = memoryStore();
    const a = await client(relay, { store });
    for (const id of ["a1", "a2"]) {
      a.doc.add(rect(id));
      await Bun.sleep(110);
    }
    await settle();
    a.relay.close();
    relay.log = [];
    relay.last = 0;

    // Saved seq above the head: the first synced reports the reset and triggers a second hello.
    const replica = new Y.Doc();
    Y.applyUpdate(replica, Y.encodeStateAsUpdate(a.doc.ydoc));
    const hellos = relay.hellos;
    const reader = await openRelay({
      url: "ws://relay.test/room/x",
      keys,
      doc: replica,
      store,
      connect: relay.connect,
      readOnly: true,
      recheckMs: 100,
    });
    relays.push(reader);
    await reader.ready;
    expect(relay.hellos - hellos).toBe(2);
    expect(reader.up).toBe(true);
    await settle();
    expect(relay.log.length).toBe(0);

    reader.enableWrites();
    await settle();
    expect(ids(await joiner(relay))).toEqual(["a1", "a2"]);
  });

  test("a log holding two concurrent meta.v writes: the derived delete is not appended", async () => {
    // Two authors who never saw each other, each writing meta.v on its first edit.
    const relay = new FakeRelay();
    const other = new FakeRelay();
    const a = await client(relay);
    a.doc.add(rect("a"));
    const b = await client(other);
    b.doc.add(rect("b"));
    await settle();
    a.relay.close();
    b.relay.close();
    for (const { blob } of other.log) relay.log.push({ seq: ++relay.last, blob });

    // Applying both deletes the losing meta.v, a delete no entry holds.
    const doc = new PaintDoc();
    await readThenWrite(relay, doc);
    expect(ids(doc)).toEqual(["a", "b"]);
  });

  test("closing before the first sync rejects ready", async () => {
    const relay = new FakeRelay();
    relay.up = false;
    keys ??= await relayKeys("room-under-test");
    const handle = await openRelay({
      url: "ws://relay.test/room/x",
      keys,
      doc: new Y.Doc(),
      connect: relay.connect,
    });
    handle.close();
    expect(handle.ready).rejects.toThrow("closed");
  });
});

describe("relay flush", () => {
  test("resolves once the relay acknowledged the edits; idle waits out compaction", async () => {
    const relay = new FakeRelay();
    const a = await client(relay, { compactAt: 3 });
    for (const id of ["f1", "f2", "f3"]) a.doc.add(rect(id));
    await a.relay.flush();
    expect(ids(await joiner(relay))).toEqual(["f1", "f2", "f3"]);

    a.doc.add(rect("f4"));
    a.doc.add(rect("f5"));
    await a.relay.flush();
    await a.relay.idle(5000);
    expect(relay.snapshots).toHaveLength(1);
  });

  test("rejects with room_full, and with timeout while the relay is unreachable", async () => {
    const relay = new FakeRelay();
    const a = await client(relay);
    relay.full = true;
    a.doc.add(rect("too-much"));
    expect(a.relay.flush()).rejects.toThrow("room_full");
    await settle();

    relay.full = false;
    relay.down();
    await until(() => !a.relay.up);
    a.doc.add(rect("offline"));
    expect(a.relay.flush(200)).rejects.toThrow("timeout");
    await Bun.sleep(300);
  });

  test("rides through a reconnect", async () => {
    const relay = new FakeRelay();
    const a = await client(relay);
    relay.down();
    await until(() => !a.relay.up);
    a.doc.add(rect("later"));
    const flushed = a.relay.flush(5000);
    relay.up = true;
    a.relay.resume();
    await flushed;
    expect(ids(await joiner(relay))).toEqual(["later"]);
  });
});

describe("relay presence", () => {
  const agent: RelayPresence = { name: "Agent", color: 5, agent: true, cursor: [1, 2] };

  /** A client that records the presence it is told about, by `from`. */
  async function watcher(relay: FakeRelay) {
    const seen = new Map<string, RelayPresence>();
    const events: [string, RelayPresence | undefined][] = [];
    const handle = await client(relay, {
      onPresence: (from, presence) => {
        events.push([from, presence]);
        if (presence) seen.set(from, presence);
        else seen.delete(from);
      },
    });
    return { ...handle, seen, events };
  }

  const sealed = async (value: unknown, purpose: "log" | "presence") =>
    toBase64(await seal(keys, new TextEncoder().encode(JSON.stringify(value)), purpose));

  test("log and presence blobs never open as each other", async () => {
    keys ??= await relayKeys("room-under-test");
    const text = new TextEncoder().encode(JSON.stringify(agent));
    const presence = await seal(keys, text, "presence");
    expect(await unseal(keys, presence, "presence")).toEqual(text);
    expect(unseal(keys, presence)).rejects.toThrow();
    expect(unseal(keys, await seal(keys, text), "presence")).rejects.toThrow();

    // Through the relay: a log blob sent as presence is ignored, presence in the log is skipped.
    const relay = new FakeRelay();
    const b = await watcher(relay);
    const a = await client(relay);
    a.doc.add(rect("real"));
    await settle();
    relay.broadcast(undefined, { type: "presence", from: "x", blob: relay.log[0]?.blob });
    relay.log.push({ seq: ++relay.last, blob: toBase64(presence) });
    const late = await joiner(relay);
    expect(ids(late)).toEqual(["real"]);
    await Bun.sleep(20);
    expect(b.events).toEqual([]);
  });

  test("reaches the others, is replayed to a joiner, and is resent after a reconnect", async () => {
    const relay = new FakeRelay();
    const b = await watcher(relay);
    const a = await client(relay);
    a.relay.setPresence(agent);
    await until(() => b.seen.size === 1);
    expect([...b.seen.values()]).toEqual([agent]);

    // At most one a second; the latest wins.
    a.relay.setPresence({ ...agent, cursor: [3, 4] });
    a.relay.setPresence({ ...agent, cursor: [5, 6], chat: "hi" });
    await Bun.sleep(300);
    expect(relay.presenceFrames).toBe(1);
    await until(() => [...b.seen.values()][0]?.chat === "hi");
    expect(relay.presenceFrames).toBe(2);
    expect([...b.seen.values()]).toEqual([{ ...agent, cursor: [5, 6], chat: "hi" }]);

    const c = await watcher(relay);
    await until(() => c.seen.size === 1);
    expect([...c.seen.values()]).toEqual([{ ...agent, cursor: [5, 6], chat: "hi" }]);

    // A's socket drops: the others hear it is gone, then see it again from its new socket.
    const [before] = b.seen.keys();
    a.relay.kill();
    await until(() => b.seen.size === 0);
    expect(b.events.at(-1)).toEqual([before as string, undefined]);
    await until(() => b.seen.size === 1, 5000);
    expect([...b.seen.keys()]).not.toEqual([before]);
  });

  test("a dropped socket reports everyone gone, and the next hello replays them", async () => {
    const relay = new FakeRelay();
    const a = await client(relay);
    a.relay.setPresence(agent);
    const b = await watcher(relay);
    await until(() => b.seen.size === 1);
    const [from] = b.seen.keys();
    b.relay.kill();
    await until(() => b.seen.size === 0);
    expect(b.events.at(-1)).toEqual([from as string, undefined]);
    await until(() => b.seen.size === 1, 5000);
    expect([...b.seen.keys()]).toEqual([from as string]);
  });

  test("nothing is sent to a relay without the capability", async () => {
    const relay = new FakeRelay();
    relay.caps = false;
    const a = await client(relay);
    a.relay.setPresence(agent);
    a.doc.add(rect("still-acked"));
    await a.relay.flush(2000);
    await Bun.sleep(50);
    expect(relay.presenceFrames).toBe(0);
    expect(ids(await joiner(relay))).toEqual(["still-acked"]);
  });

  test("TTL presence outlives its sender, shares a slot per actor, and expires", async () => {
    const relay = new FakeRelay();
    const b = await watcher(relay);
    const a = await client(relay);
    await a.relay.setPresence(agent, { ttlMs: 300, actor: "bot" });
    a.relay.close();
    await until(() => b.seen.size === 1);
    expect([...b.seen]).toEqual([["ttl:bot", agent]]);

    // The same actor from a new socket replaces the entry and restarts its expiry.
    await Bun.sleep(150);
    const again = await client(relay);
    await again.relay.setPresence({ ...agent, chat: "Rendered" }, { ttlMs: 300, actor: "bot" });
    again.relay.close();
    await until(() => b.seen.get("ttl:bot")?.chat === "Rendered");
    await Bun.sleep(200);
    expect(b.seen.size).toBe(1);
    await until(() => b.seen.size === 0);
    expect(b.events.map(([from, p]) => [from, p?.chat])).toEqual([
      ["ttl:bot", undefined],
      ["ttl:bot", "Rendered"],
      ["ttl:bot", undefined],
    ]);
  });

  test("TTL presence is never sent to a relay without presence-ttl", async () => {
    const relay = new FakeRelay();
    relay.ttlCap = false;
    const a = await client(relay);
    await a.relay.setPresence(agent, { ttlMs: 45_000, actor: "bot" });
    await Bun.sleep(20);
    expect(relay.presenceFrames).toBe(0);
  });

  test("payloads that fail to open or validate are ignored", async () => {
    const relay = new FakeRelay();
    const b = await watcher(relay);
    const inject = (blob: unknown) =>
      relay.broadcast(undefined, { type: "presence", from: "x", blob });
    inject(await sealed({ name: "Agent", color: 1 }, "presence"));
    inject(await sealed({ name: " ", color: 5 }, "presence"));
    inject(await sealed({ ...agent, cursor: [0, 1e9] }, "presence"));
    inject(await sealed({ ...agent, chat: 5 }, "presence"));
    inject(toBase64(await seal(keys, new TextEncoder().encode("{not json"), "presence")));
    inject("%%%");
    inject(42);
    relay.broadcast(undefined, { type: "presence", from: "x" });
    inject(await sealed(agent, "presence"));
    await until(() => b.events.length > 0);
    await Bun.sleep(20);
    expect(b.events).toEqual([["x", agent]]);
  });
});
