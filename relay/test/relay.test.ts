import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Room } from "../src/index";
import {
  EXPIRY_MS,
  MAX_BLOB,
  MAX_PRESENCE,
  MAX_PRESENCE_TTL,
  MAX_ROOM,
  MAX_SOCKETS,
  MAX_TTL_PRESENCE,
  MIN_PRESENCE_TTL,
  RATE_PER_SECOND,
} from "../src/limits";

const CAPS = ["presence", "parts", "presence-ttl"];

type Frame = {
  type: string;
  seq?: number;
  head?: number;
  blob?: string;
  code?: string;
  from?: string;
  caps?: string[];
  ttlMs?: number;
};

const ORIGIN = "https://brett.cloud";

function roomName(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

function upgrade(room: string, origin: string | null = ORIGIN): Promise<Response> {
  const headers: Record<string, string> = { Upgrade: "websocket" };
  if (origin !== null) headers.Origin = origin;
  return exports.default.fetch(`https://relay.test/paint-relay/room/${room}`, { headers });
}

class Client {
  readonly frames: Frame[] = [];
  closed: { code: number; reason: string } | undefined;
  #wake: (() => void) | undefined;

  constructor(readonly ws: WebSocket) {
    ws.accept();
    ws.addEventListener("message", (event) => {
      this.frames.push(JSON.parse(event.data as string) as Frame);
      this.#wake?.();
    });
    ws.addEventListener("close", (event) => {
      this.closed = { code: event.code, reason: event.reason };
      this.#wake?.();
    });
  }

  send(frame: object): void {
    this.ws.send(JSON.stringify(frame));
  }

  /** Resolves with the next `n` frames, in arrival order. */
  async take(n: number): Promise<Frame[]> {
    while (this.frames.length < n) {
      if (this.closed) throw new Error(`closed with ${n - this.frames.length} frames missing`);
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
    return this.frames.splice(0, n);
  }

  async next(): Promise<Frame> {
    const [frame] = await this.take(1);
    return frame as Frame;
  }

  async waitClosed(): Promise<{ code: number; reason: string }> {
    while (!this.closed) {
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
    return this.closed;
  }
}

async function connect(room: string): Promise<Client> {
  const res = await upgrade(room);
  expect(res.status).toBe(101);
  if (!res.webSocket) throw new Error("no WebSocket in upgrade response");
  return new Client(res.webSocket);
}

function bytes(n: number, fill = 7): Uint8Array {
  return new Uint8Array(n).fill(fill);
}

function b64(data: Uint8Array): string {
  return data.toBase64();
}

function stub(room: string) {
  return env.ROOM.getByName(room);
}

type Row = { seq: number; ts: number; blob: ArrayBuffer };

function rows(room: string): Promise<Row[]> {
  return runInDurableObject(stub(room), (_, state) =>
    state.storage.sql.exec<Row>("SELECT * FROM entries ORDER BY seq").toArray(),
  );
}

/** Staged snapshot parts, across the room's sockets. */
function staged(room: string): Promise<number> {
  return runInDurableObject(
    stub(room),
    (_, state) => state.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM parts").one().n,
  );
}

async function seqs(room: string): Promise<number[]> {
  return (await rows(room)).map((row) => row.seq);
}

async function append(client: Client, blob: Uint8Array): Promise<number> {
  client.send({ type: "append", blob: b64(blob) });
  const ack = await client.next();
  expect(ack.type).toBe("ack");
  return ack.seq as number;
}

describe("log", () => {
  it("forwards appends in order and replays exactly the entries after a seq", async () => {
    const room = roomName();
    const [a, b, c] = await Promise.all([connect(room), connect(room), connect(room)]);
    const blobs = [bytes(3, 1), bytes(5, 2), bytes(8, 3)];
    for (const blob of blobs) a.send({ type: "append", blob: b64(blob) });

    expect(await a.take(3)).toEqual([1, 2, 3].map((seq) => ({ type: "ack", seq })));
    const expected = blobs.map((blob, i) => ({ type: "entry", seq: i + 1, blob: b64(blob) }));
    expect(await b.take(3)).toEqual(expected);
    expect(await c.take(3)).toEqual(expected);

    const late = await connect(room);
    late.send({ type: "hello", after: 1 });
    expect(await late.take(3)).toEqual([
      ...expected.slice(1),
      { type: "synced", head: 3, caps: CAPS },
    ]);
    expect(a.frames).toEqual([]);
  });

  it("snapshot deletes exactly the entries at or below upto", async () => {
    const room = roomName();
    const a = await connect(room);
    for (let i = 1; i <= 5; i++) await append(a, bytes(4, i));

    a.send({ type: "snapshot", upto: 3, blob: b64(bytes(6, 9)) });
    expect(await a.next()).toEqual({ type: "ack", seq: 6 });
    expect(await seqs(room)).toEqual([4, 5, 6]);

    a.send({ type: "snapshot", upto: 7, blob: b64(bytes(1)) });
    expect(await a.next()).toEqual({ type: "error", code: "bad_request" });
    expect(await seqs(room)).toEqual([4, 5, 6]);
  });

  it("racing snapshots keep every entry above the larger upto", async () => {
    const room = roomName();
    const [a, b] = await Promise.all([connect(room), connect(room)]);
    for (let i = 1; i <= 5; i++) await append(a, bytes(4, i));
    await b.take(5);

    a.send({ type: "snapshot", upto: 4, blob: b64(bytes(2, 40)) });
    b.send({ type: "snapshot", upto: 2, blob: b64(bytes(2, 20)) });
    const [ackA, ackB] = await Promise.all([a.next(), b.next()]);
    expect([ackA.type, ackB.type]).toEqual(["ack", "ack"]);
    expect(new Set([ackA.seq, ackB.seq])).toEqual(new Set([6, 7]));

    expect(await seqs(room)).toEqual([5, 6, 7]);
    const late = await connect(room);
    late.send({ type: "hello", after: 0 });
    const replay = await late.take(4);
    expect(replay.map((f) => f.seq ?? f.head)).toEqual([5, 6, 7, 7]);
    const bySeq = new Map(replay.map((f) => [f.seq, f.blob]));
    expect(bySeq.get(ackA.seq)).toBe(b64(bytes(2, 40)));
    expect(bySeq.get(ackB.seq)).toBe(b64(bytes(2, 20)));
  });
});

describe("limits", () => {
  it("rejects a blob over the size limit", async () => {
    const room = roomName();
    const a = await connect(room);
    await append(a, bytes(MAX_BLOB));
    a.send({ type: "append", blob: b64(bytes(MAX_BLOB + 1)) });
    expect(await a.next()).toEqual({ type: "error", code: "blob_too_large" });
    a.send({ type: "snapshot", upto: 1, blob: b64(bytes(MAX_BLOB + 1)) });
    expect(await a.next()).toEqual({ type: "error", code: "blob_too_large" });
    const stored = await rows(room);
    expect(stored.map((row) => [row.seq, row.blob.byteLength])).toEqual([[1, MAX_BLOB]]);
  });

  it("rejects writes past the room size limit", async () => {
    const room = roomName();
    const a = await connect(room);
    const chunks = MAX_ROOM / MAX_BLOB;
    for (let i = 0; i < chunks; i++) await append(a, bytes(MAX_BLOB, i));
    a.send({ type: "append", blob: b64(bytes(1)) });
    expect(await a.next()).toEqual({ type: "error", code: "room_full" });
    a.send({ type: "snapshot", upto: 0, blob: b64(bytes(1)) });
    expect(await a.next()).toEqual({ type: "error", code: "room_full" });

    const stored = await rows(room);
    expect(stored.map((row) => row.seq)).toEqual(Array.from({ length: chunks }, (_, i) => i + 1));
    expect(stored.reduce((sum, row) => sum + row.blob.byteLength, 0)).toBe(MAX_ROOM);
  });

  it("compacts a room past half the cap only with staged parts", async () => {
    // A 5 MB document in a room whose log holds 5 MB: 9 parts, then the snapshot frame.
    const fill = 10;
    const parts = 9;
    const filled = async () => {
      const room = roomName();
      const client = await connect(room);
      for (let i = 0; i < fill; i++) await append(client, bytes(MAX_BLOB, i));
      return { room, client };
    };
    const held = async (room: string) => {
      const stored = await rows(room);
      return [stored.length, stored.reduce((sum, row) => sum + row.blob.byteLength, 0)];
    };

    // Parts sent as appends sit beside the entries they replace: the 7th is refused, and the six
    // before it stay behind, filling the room.
    const legacy = await filled();
    const replies: Frame[] = [];
    while (replies.at(-1)?.type !== "error") {
      legacy.client.send({ type: "append", blob: b64(bytes(MAX_BLOB, 100 + replies.length)) });
      replies.push(await legacy.client.next());
    }
    expect(replies.map((f) => f.code ?? f.type)).toEqual([...Array(6).fill("ack"), "room_full"]);
    expect(await held(legacy.room)).toEqual([fill + 6, MAX_ROOM]);

    // Staged parts count only once the snapshot commits, replacing the entries.
    const { room, client } = await filled();
    const b = await connect(room);
    for (let index = 0; index < parts; index++) {
      client.send({ type: "part", index, blob: b64(bytes(MAX_BLOB, 100 + index)) });
      expect(await client.next()).toEqual({ type: "staged" });
    }
    client.send({ type: "snapshot", upto: fill, parts, blob: b64(bytes(MAX_BLOB, 200)) });
    expect(await client.next()).toEqual({ type: "ack", seq: fill + parts + 1 });
    const stored = await rows(room);
    expect(stored.map((row) => [row.seq, new Uint8Array(row.blob)[0]])).toEqual([
      ...Array.from({ length: parts }, (_, i) => [fill + 1 + i, 100 + i]),
      [fill + parts + 1, 200],
    ]);
    expect(await held(room)).toEqual([parts + 1, (parts + 1) * MAX_BLOB]);
    expect(await staged(room)).toBe(0);
    // Nothing was forwarded: anything forwarded would arrive before `synced`.
    b.send({ type: "hello", after: fill + parts + 1 });
    expect(await b.next()).toMatchObject({ type: "synced" });
  });

  it("drops staged parts on a refused snapshot and on close, and caps them", async () => {
    const room = roomName();
    const a = await connect(room);
    await append(a, bytes(4));
    for (let index = 0; index < 2; index++) {
      a.send({ type: "part", index, blob: b64(bytes(4, index)) });
      expect(await a.next()).toEqual({ type: "staged" });
    }
    a.send({ type: "part", index: 5, blob: b64(bytes(4)) });
    expect(await a.next()).toEqual({ type: "error", code: "bad_request" });
    // The count must match what was staged; a refusal drops them.
    a.send({ type: "snapshot", upto: 1, parts: 3, blob: b64(bytes(4)) });
    expect(await a.next()).toEqual({ type: "error", code: "bad_request" });
    expect(await staged(room)).toBe(0);
    expect(await seqs(room)).toEqual([1]);

    // All sockets' staged parts together stay under the room cap.
    const b = await connect(room);
    for (let index = 0; index < MAX_ROOM / MAX_BLOB; index++) {
      b.send({ type: "part", index, blob: b64(bytes(MAX_BLOB, index)) });
      expect(await b.next()).toEqual({ type: "staged" });
    }
    a.send({ type: "part", index: 0, blob: b64(bytes(1)) });
    expect(await a.next()).toEqual({ type: "error", code: "room_full" });

    b.ws.close(1000);
    await b.waitClosed();
    expect(await staged(room)).toBe(0);
    a.send({ type: "part", index: 0, blob: b64(bytes(1)) });
    expect(await a.next()).toEqual({ type: "staged" });
  });

  it("refuses sockets past the per-room limit with an error frame", async () => {
    const room = roomName();
    const clients = await Promise.all(Array.from({ length: MAX_SOCKETS }, () => connect(room)));
    await append(clients[0] as Client, bytes(3));

    const extra = await connect(room);
    expect(await extra.next()).toEqual({ type: "error", code: "too_many_sockets" });
    expect((await extra.waitClosed()).code).toBe(1008);

    const last = clients[MAX_SOCKETS - 1] as Client;
    expect(await last.next()).toMatchObject({ type: "entry", seq: 1 });
    expect(await seqs(room)).toEqual([1]);
    const open = await runInDurableObject(stub(room), (_, state) => state.getWebSockets().length);
    expect(open).toBe(MAX_SOCKETS);
  });

  it("rate-limits messages per socket", async () => {
    const room = roomName();
    const a = await connect(room);
    const sent = 40;
    for (let i = 0; i < sent; i++) a.send({ type: "append", blob: b64(bytes(1, i)) });
    const replies = await a.take(sent);
    const acks = replies.filter((f) => f.type === "ack");
    const errors = replies.filter((f) => f.type === "error");
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every((f) => f.code === "rate_limited")).toBe(true);
    expect(acks.length + errors.length).toBe(sent);
    expect(await seqs(room)).toEqual(acks.map((f) => f.seq));
  });
});

describe("lifecycle", () => {
  it("deletes the room 30 days after the last write", async () => {
    const room = roomName();
    const a = await connect(room);
    await append(a, bytes(3));
    await append(a, bytes(3));
    const [, last] = await rows(room);
    const alarm = await runInDurableObject(stub(room), (_, state) => state.storage.getAlarm());
    expect(alarm).toBe((last as Row).ts + EXPIRY_MS);

    expect(await runDurableObjectAlarm(stub(room))).toBe(true);
    expect((await a.waitClosed()).code).toBe(4000);

    const b = await connect(room);
    b.send({ type: "hello", after: 2 });
    expect(await b.take(1)).toEqual([{ type: "synced", head: 0, caps: CAPS }]);
    expect(await rows(room)).toEqual([]);
  });

  it("hibernates idle sockets and wakes with them intact", async () => {
    const room = roomName();
    const [a, b] = await Promise.all([connect(room), connect(room)]);
    await append(a, bytes(2, 1));
    await b.take(1);
    await runInDurableObject(stub(room), (instance: Room) => {
      Object.assign(instance, { beforeEviction: true });
    });

    await evictDurableObject(stub(room));

    b.send({ type: "append", blob: b64(bytes(2, 2)) });
    expect(await b.next()).toEqual({ type: "ack", seq: 2 });
    expect(await a.next()).toEqual({ type: "entry", seq: 2, blob: b64(bytes(2, 2)) });
    const state = await runInDurableObject(stub(room), (instance: Room, state) => ({
      fresh: !("beforeEviction" in instance),
      sockets: state.getWebSockets().length,
    }));
    expect(state).toEqual({ fresh: true, sockets: 2 });
  });

  it("refuses upgrades from other origins and accepts non-browser clients", async () => {
    const room = roomName();
    for (const origin of ["https://evil.example", "http://localhost:5173", "null"]) {
      const res = await upgrade(room, origin);
      expect(res.status).toBe(403);
      expect(res.webSocket).toBeNull();
    }
    expect((await upgrade(room)).status).toBe(101);
    // No Origin: not a browser, which could send any Origin it liked.
    const res = await upgrade(room, null);
    expect(res.status).toBe(101);
    res.webSocket?.accept();
    res.webSocket?.close();
  });

  it("answers a client's close, so the client need not wait out its close timeout", async () => {
    const a = await connect(roomName());
    a.ws.close(1000, "bye");
    expect((await a.waitClosed()).code).toBe(1000);
  });

  it("stores only seq, timestamp, and the client's ciphertext, or staged parts by socket id", async () => {
    const room = roomName();
    const a = await connect(room);
    const blob = crypto.getRandomValues(new Uint8Array(64));
    const before = Date.now();
    await append(a, blob);

    const schema = await runInDurableObject(stub(room), async (_, state) => ({
      tables: state.storage.sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
        )
        .toArray()
        .map((row) => row.name),
      columns: ["entries", "parts"].map((table) =>
        state.storage.sql
          .exec<{ name: string }>(`PRAGMA table_info(${table})`)
          .toArray()
          .map((row) => row.name),
      ),
      kv: (await state.storage.list()).size,
    }));
    expect(schema).toEqual({
      tables: ["entries", "parts"],
      columns: [
        ["seq", "ts", "blob"],
        ["socket", "idx", "blob"],
      ],
      kv: 0,
    });

    const [row] = await rows(room);
    expect(row?.seq).toBe(1);
    expect(row?.ts).toBeGreaterThanOrEqual(before);
    expect(new Uint8Array(row?.blob as ArrayBuffer)).toEqual(blob);
  });
});

describe("presence", () => {
  const presence = (client: Client, blob: unknown) => client.send({ type: "presence", blob });

  /** Every frame up to and including the first of `type`. */
  async function through(client: Client, type: string): Promise<Frame[]> {
    const out: Frame[] = [];
    while (out.at(-1)?.type !== type) out.push(await client.next());
    return out;
  }

  it("forwards with from, replays to a joiner after synced, and says gone on close", async () => {
    const room = roomName();
    const [a, b] = await Promise.all([connect(room), connect(room)]);
    presence(a, b64(bytes(10, 1)));
    const first = await b.next();
    expect(first).toMatchObject({ type: "presence", blob: b64(bytes(10, 1)) });
    const from = first.from as string;
    expect(from).toEqual(expect.any(String));
    presence(a, b64(bytes(10, 2)));
    expect(await b.next()).toEqual({ type: "presence", from, blob: b64(bytes(10, 2)) });
    presence(b, b64(bytes(4, 3)));
    const other = (await a.next()).from as string;
    expect(other).not.toBe(from);

    const late = await connect(room);
    late.send({ type: "hello", after: 0 });
    const [synced, ...replay] = await late.take(3);
    expect(synced).toEqual({ type: "synced", head: 0, caps: CAPS });
    expect(new Map(replay.map((f) => [f.from, f.blob]))).toEqual(
      new Map([
        [from, b64(bytes(10, 2))],
        [other, b64(bytes(4, 3))],
      ]),
    );

    a.ws.close(1000);
    expect(await b.next()).toEqual({ type: "presence", from });
    expect(await late.next()).toEqual({ type: "presence", from });
    // A socket without presence leaves silently.
    late.ws.close(1000);
    await late.waitClosed();
    expect(await append(b, bytes(1))).toBe(1);
    expect(b.frames).toEqual([]);
  });

  it("keeps presence across hibernation and never touches storage", async () => {
    const room = roomName();
    const [a, b] = await Promise.all([connect(room), connect(room)]);
    presence(a, b64(bytes(16, 5)));
    const { from } = await b.next();

    await evictDurableObject(stub(room));

    const late = await connect(room);
    late.send({ type: "hello", after: 0 });
    expect(await late.take(2)).toEqual([
      { type: "synced", head: 0, caps: CAPS },
      { type: "presence", from, blob: b64(bytes(16, 5)) },
    ]);
    const stored = await runInDurableObject(stub(room), async (_, state) => ({
      rows: state.storage.sql.exec("SELECT * FROM entries").toArray().length,
      kv: (await state.storage.list()).size,
      alarm: await state.storage.getAlarm(),
    }));
    expect(stored).toEqual({ rows: 0, kv: 0, alarm: null });
    expect(await append(b, bytes(1))).toBe(1);

    a.ws.close(1000);
    expect(await late.next()).toMatchObject({ type: "entry", seq: 1 });
    expect(await late.next()).toEqual({ type: "presence", from });
  });

  it("drops oversized, invalid, and over-rate frames without a reply", async () => {
    const room = roomName();
    const [a, b] = await Promise.all([connect(room), connect(room)]);
    presence(a, b64(bytes(MAX_PRESENCE + 1)));
    presence(a, "not base64!");
    presence(a, 42);
    presence(a, b64(bytes(MAX_PRESENCE, 1)));
    expect(await append(a, bytes(1))).toBe(1);
    expect(await through(b, "entry")).toEqual([
      { type: "presence", from: expect.any(String), blob: b64(bytes(MAX_PRESENCE, 1)) },
      { type: "entry", seq: 1, blob: b64(bytes(1)) },
    ]);

    // A fresh socket's burst is 5 frames, then 1 a second.
    const c = await connect(room);
    for (let i = 0; i < 20; i++) presence(c, b64(bytes(2, i)));
    expect(await append(c, bytes(1))).toBe(2);
    const forwarded = (await through(b, "entry")).filter((f) => f.type === "presence");
    expect(forwarded.length).toBeGreaterThanOrEqual(5);
    expect(forwarded.length).toBeLessThanOrEqual(6);
    expect(c.frames).toEqual([]);
  });

  it("a presence frame between two appends leaves both acks in order", async () => {
    const a = await connect(roomName());
    a.send({ type: "append", blob: b64(bytes(1, 1)) });
    presence(a, b64(bytes(8)));
    a.send({ type: "append", blob: b64(bytes(1, 2)) });
    expect(await a.take(2)).toEqual([
      { type: "ack", seq: 1 },
      { type: "ack", seq: 2 },
    ]);
  });

  it("does not spend the shared rate bucket, and is not blocked by an empty one", async () => {
    const room = roomName();
    const [a, b] = await Promise.all([connect(room), connect(room)]);
    for (let i = 0; i < 5; i++) presence(a, b64(bytes(2, i)));
    for (let i = 0; i < RATE_PER_SECOND; i++) a.send({ type: "append", blob: b64(bytes(1, i)) });
    const replies = await a.take(RATE_PER_SECOND);
    expect(replies.every((f) => f.type === "ack")).toBe(true);

    const c = await connect(room);
    for (let i = 0; i < 40; i++) c.send({ type: "append", blob: b64(bytes(1, i)) });
    expect((await c.take(40)).some((f) => f.code === "rate_limited")).toBe(true);
    presence(c, b64(bytes(3, 9)));
    let frame = await b.next();
    while (frame.blob !== b64(bytes(3, 9))) frame = await b.next();
    expect(frame).toMatchObject({ type: "presence" });
    expect(c.frames).toEqual([]);
  });

  describe("with ttlMs", () => {
    const ttl = (client: Client, blob: unknown, ttlMs: unknown, actor?: unknown) =>
      client.send({ type: "presence", blob, ttlMs, actor });

    it("outlives its socket, replays the time left, and shares a slot per actor", async () => {
      const room = roomName();
      const [a, b] = await Promise.all([connect(room), connect(room)]);
      ttl(a, b64(bytes(8, 1)), 45_000, "bot-1");
      expect(await b.next()).toEqual({
        type: "presence",
        from: "ttl:bot-1",
        blob: b64(bytes(8, 1)),
        ttlMs: 45_000,
      });
      a.ws.close(1000);
      await a.waitClosed();

      // The same actor on a new socket replaces the slot instead of adding one.
      const a2 = await connect(room);
      ttl(a2, b64(bytes(8, 2)), 45_000, "bot-1");
      expect(await b.next()).toMatchObject({ from: "ttl:bot-1", blob: b64(bytes(8, 2)) });
      a2.ws.close(1000);
      await a2.waitClosed();
      expect(await append(b, bytes(1))).toBe(1);
      expect(b.frames).toEqual([]);

      const late = await connect(room);
      late.send({ type: "hello", after: 1 });
      const [synced, replay] = await late.take(2);
      expect(synced).toEqual({ type: "synced", head: 1, caps: CAPS });
      expect(replay).toMatchObject({ type: "presence", from: "ttl:bot-1", blob: b64(bytes(8, 2)) });
      expect(replay?.ttlMs).toBeGreaterThan(40_000);
      expect(replay?.ttlMs).toBeLessThanOrEqual(45_000);

      const stored = await runInDurableObject(stub(room), async (_, state) => ({
        rows: state.storage.sql.exec("SELECT * FROM entries").toArray().length,
        kv: (await state.storage.list()).size,
      }));
      expect(stored).toEqual({ rows: 1, kv: 0 });
    });

    it("clamps ttlMs, drops invalid frames, expires, and caps the slots", async () => {
      const room = roomName();
      const [a, b] = await Promise.all([connect(room), connect(room)]);
      ttl(a, b64(bytes(2, 1)), 10 * MAX_PRESENCE_TTL, "long");
      ttl(a, b64(bytes(2, 2)), 1, "short");
      ttl(a, b64(bytes(2, 3)), "soon", "bad-ttl");
      ttl(a, b64(bytes(2, 4)), 5000, "not ok!");
      ttl(a, b64(bytes(2, 5)), 5000, "x".repeat(33));
      expect(await append(a, bytes(1))).toBe(1);
      expect(await through(b, "entry")).toEqual([
        { type: "presence", from: "ttl:long", blob: b64(bytes(2, 1)), ttlMs: MAX_PRESENCE_TTL },
        { type: "presence", from: "ttl:short", blob: b64(bytes(2, 2)), ttlMs: MIN_PRESENCE_TTL },
        { type: "entry", seq: 1, blob: b64(bytes(1)) },
      ]);

      await new Promise((resolve) => setTimeout(resolve, MIN_PRESENCE_TTL + 100));
      const late = await connect(room);
      late.send({ type: "hello", after: 1 });
      expect(await late.take(2)).toEqual([
        { type: "synced", head: 1, caps: CAPS },
        { type: "presence", from: "ttl:long", blob: b64(bytes(2, 1)), ttlMs: expect.any(Number) },
      ]);

      // One slot is taken; fill the rest from fresh sockets (5 frames each), then one more.
      const senders = await Promise.all([1, 2, 3, 4].map(() => connect(room)));
      let n = 1;
      const seen: Frame[] = [];
      for (const sender of senders) {
        for (let i = 0; i < 4; i++, n++) ttl(sender, b64(bytes(1)), 5000, `slot-${n}`);
        sender.send({ type: "append", blob: b64(bytes(1)) });
        await through(sender, "ack");
        seen.push(...(await through(late, "entry")).filter((f) => f.type === "presence"));
      }
      expect(n - 1).toBe(MAX_TTL_PRESENCE);
      expect(seen.map((f) => f.from)).toEqual(
        Array.from({ length: MAX_TTL_PRESENCE - 1 }, (_, i) => `ttl:slot-${i + 1}`),
      );
    });
  });
});
