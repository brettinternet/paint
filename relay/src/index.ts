// Blind relay: an append-only log of client-encrypted blobs, one Durable Object per room.
//
// Protocol: JSON text frames over one hibernating WebSocket per client. Blobs are base64.
//   client → relay   {type: "hello", after}       entries with seq > after, then synced
//                    {type: "append", blob}       store, ack, forward to the room's other sockets
//                    {type: "part", index, blob}  stage one part of a snapshot for this socket
//                    {type: "snapshot", upto, blob, parts?}  store the `parts` staged parts and
//                                                 the blob, delete entries with seq <= upto, ack
//                    {type: "presence", blob, ttlMs?, actor?}  set presence; never answered
//   relay → client   {type: "entry", seq, blob}
//                    {type: "synced", head, caps}  head < after means the log was reset (expired)
//                    {type: "ack", seq}
//                    {type: "staged"}             a part is staged
//                    {type: "error", code}
//                    {type: "presence", from, blob?, ttlMs?}  presence; no blob: it is gone
// Every request gets exactly one ack, synced, staged, or error, in request order. Presence is not a
// request: the relay holds each socket's latest blob in its hibernation attachment (no storage),
// forwards it, replays the others' to a joiner after `synced`, and announces a closed socket.
// With `ttlMs` (capability `presence-ttl`) presence outlives its socket instead: a one-shot
// client shows for ttlMs, clamped to 1-60 s, in the slot its `actor` key names (else its own),
// so its next socket replaces it. The relay holds those in memory only, never announces their
// end, and replays each with its remaining ttlMs: clients expire them, so a room that hibernates
// meanwhile need not wake (and forgets them).
// The text frame "ping" is answered with "pong" without waking a hibernating room.
//
// A snapshot too large for one blob is staged part by part (index 0 starts over), outside the
// room's byte count, so compacting needs room only for the result, not for the result beside
// the entries it replaces. Staged parts are never forwarded, and are dropped when the snapshot
// is refused or the socket closes. All sockets' staged parts together are capped at MAX_ROOM.
//
// GET /turn mints short-lived Cloudflare TURN credentials: {iceServers}.

import { DurableObject } from "cloudflare:workers";
import {
  EXPIRY_MS,
  MAX_BLOB,
  MAX_PRESENCE,
  MAX_PRESENCE_FRAME,
  MAX_PRESENCE_TTL,
  MAX_ROOM,
  MAX_SOCKETS,
  MAX_TTL_PRESENCE,
  MIN_PRESENCE_TTL,
  PRESENCE_BURST,
  PRESENCE_PER_SECOND,
  RATE_PER_SECOND,
} from "./limits";

// Base64 of a maximal blob plus the JSON envelope; longer frames are rejected before parsing.
const MAX_FRAME = Math.ceil(MAX_BLOB / 3) * 4 + 256;
const ROOM_NAME = /^[A-Za-z0-9_-]{16,128}$/;
const ACTOR = /^[A-Za-z0-9_-]{1,32}$/;
const CAPS = ["presence", "parts", "presence-ttl"];
const TURN_TTL_SECONDS = 24 * 60 * 60;
const TURN_API = "https://rtc.live.cloudflare.com/v1/turn/keys";
// Browsers block port 53, so those URLs only stall ICE gathering.
const PORT_53 = /:53(?:\?|$)/;

type ErrorCode =
  "bad_request" | "blob_too_large" | "room_full" | "too_many_sockets" | "rate_limited";

type IceServer = { urls: string | string[]; username?: string; credential?: string };

/** What a socket keeps across hibernation: a random id and its latest presence blob (base64). */
type Attachment = { id: string; presence?: string };
type Bucket = { tokens: number; at: number };
/** A presence frame's fields, validated later. */
type PresenceFrame = { blob: unknown; ttlMs: unknown; actor: unknown };

type ClientFrame =
  | { type: "hello"; after: number }
  | { type: "append"; blob: string }
  | { type: "part"; index: number; blob: string }
  | { type: "snapshot"; upto: number; blob: string; parts: number };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === `${env.PATH_PREFIX}/turn`) return turn(request, env);
    const prefix = `${env.PATH_PREFIX}/room/`;
    const name = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : "";
    if (!ROOM_NAME.test(name)) return new Response("Not found", { status: 404 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    // Browsers set Origin and pages cannot forge it, so the check keeps other sites off the relay.
    // A non-browser client could send any Origin, so an absent one is accepted.
    const origin = request.headers.get("Origin");
    if (origin !== null && !allowedOrigin(origin, env)) {
      return new Response("Forbidden", { status: 403 });
    }
    return env.ROOM.getByName(name).fetch(request);
  },
} satisfies ExportedHandler<Cloudflare.Env>;

async function turn(request: Request, env: Cloudflare.Env): Promise<Response> {
  const origin = request.headers.get("Origin");
  // Same-origin GETs carry no Origin header; the browser marks them with Sec-Fetch-Site instead.
  const sameSite = origin === null && request.headers.get("Sec-Fetch-Site") === "same-origin";
  if (!sameSite && !allowedOrigin(origin, env)) return new Response("Forbidden", { status: 403 });
  const headers = new Headers({ "Cache-Control": "no-store" });
  if (origin !== null) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  const reply = (body: string, status: number) => new Response(body, { status, headers });
  if (request.method !== "GET") return reply("Method not allowed", 405);
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return reply("TURN not configured", 503);
  const client = request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (!(await env.TURN_LIMIT.limit({ key: client })).success) return reply("Rate limited", 429);

  const upstream = await fetch(`${TURN_API}/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ttl: TURN_TTL_SECONDS }),
  }).catch(() => undefined);
  type Body = { iceServers?: unknown };
  const body: Body = upstream?.ok ? await upstream.json<Body>().catch(() => ({})) : {};
  if (!Array.isArray(body.iceServers)) return reply("TURN unavailable", 502);
  const servers = (body.iceServers as IceServer[]).map((server) => ({
    ...server,
    urls: [server.urls].flat().filter((url) => !PORT_53.test(url)),
  }));
  headers.set("Content-Type", "application/json");
  return reply(JSON.stringify({ iceServers: servers }), 200);
}

function allowedOrigin(origin: string | null, env: Cloudflare.Env): boolean {
  if (origin === null) return false;
  if (origin === env.PAGES_ORIGIN) return true;
  if (env.DEV !== "true") return false;
  const url = URL.parse(origin);
  return (
    url?.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  );
}

export class Room extends DurableObject<Cloudflare.Env> {
  #bytes: number | undefined;
  #buckets = new WeakMap<WebSocket, Bucket>();
  #presenceBuckets = new WeakMap<WebSocket, Bucket>();
  /** Presence that outlives its socket, by `from`. */
  #ttl = new Map<string, { blob: string; expiresAt: number }>();

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    this.#createSchema();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(_request: Request): Promise<Response> {
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    if (this.ctx.getWebSockets().length >= MAX_SOCKETS) {
      server.accept();
      send(server, { type: "error", code: "too_many_sockets" });
      server.close(1008, "too_many_sockets");
    } else {
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ id: crypto.randomUUID() } satisfies Attachment);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    const error = this.#handle(ws, message);
    if (error !== undefined) send(ws, { type: "error", code: error });
  }

  // Completes the closing handshake: without a reply, a client waits out its close timeout
  // (10 s in Node and Bun) before its process can exit.
  override webSocketClose(ws: WebSocket, code: number): void {
    this.#gone(ws);
    this.#unstage(ws);
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {}
  }

  override webSocketError(ws: WebSocket): void {
    this.#gone(ws);
    this.#unstage(ws);
  }

  override async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
    this.#bytes = 0;
    this.#createSchema();
    for (const ws of this.ctx.getWebSockets()) ws.close(4000, "expired");
  }

  #handle(ws: WebSocket, message: string | ArrayBuffer): ErrorCode | undefined {
    // Presence first: it never gets a reply (a client pairs replies with its pending requests)
    // and never spends the shared bucket.
    if (typeof message === "string" && message.length <= MAX_PRESENCE_FRAME) {
      const presence = parsePresence(message);
      if (presence !== undefined) {
        try {
          this.#presence(ws, presence);
        } catch {}
        return undefined;
      }
    }
    if (!this.#take(this.#buckets, ws, RATE_PER_SECOND, RATE_PER_SECOND)) return "rate_limited";
    if (typeof message !== "string") return "bad_request";
    if (message.length > MAX_FRAME) return "blob_too_large";
    const request = parse(message);
    if (request === undefined) return "bad_request";
    if (request.type === "hello") return this.#hello(ws, request.after);

    const blob = decode(request.blob);
    if (blob === undefined) return "bad_request";
    if (blob.byteLength > MAX_BLOB) return "blob_too_large";
    if (request.type === "append") return this.#append(ws, blob, request.blob);
    if (request.type === "part") return this.#stage(ws, request.index, blob);
    const error = this.#snapshot(ws, request.upto, request.parts, blob);
    this.#unstage(ws);
    return error;
  }

  #hello(ws: WebSocket, after: number): undefined {
    const rows = this.ctx.storage.sql.exec<{ seq: number; blob: ArrayBuffer }>(
      "SELECT seq, blob FROM entries WHERE seq > ? ORDER BY seq",
      after,
    );
    for (const { seq, blob } of rows) send(ws, { type: "entry", seq, blob: encode(blob) });
    send(ws, { type: "synced", head: this.#head(), caps: CAPS });
    for (const other of this.ctx.getWebSockets()) {
      if (other === ws) continue;
      const { id, presence } = attachment(other);
      if (presence !== undefined) send(ws, { type: "presence", from: id, blob: presence });
    }
    const now = Date.now();
    this.#prune(now);
    for (const [from, { blob, expiresAt }] of this.#ttl) {
      send(ws, { type: "presence", from, blob, ttlMs: expiresAt - now });
    }
  }

  /**
   * Stores and forwards a presence blob; drops one over its rate, not base64, too large, with an
   * invalid ttlMs or actor, or for a new slot when the room holds MAX_TTL_PRESENCE.
   */
  #presence(ws: WebSocket, { blob, ttlMs, actor }: PresenceFrame): void {
    if (!this.#take(this.#presenceBuckets, ws, PRESENCE_PER_SECOND, PRESENCE_BURST)) return;
    if (typeof blob !== "string") return;
    const bytes = decode(blob);
    if (bytes === undefined || bytes.byteLength > MAX_PRESENCE) return;
    const { id } = attachment(ws);
    if (ttlMs === undefined) {
      ws.serializeAttachment({ id, presence: blob } satisfies Attachment);
      this.#broadcast(ws, JSON.stringify({ type: "presence", from: id, blob }));
      return;
    }
    if (typeof ttlMs !== "number" || !Number.isFinite(ttlMs)) return;
    if (actor !== undefined && !(typeof actor === "string" && ACTOR.test(actor))) return;
    const ttl = Math.min(MAX_PRESENCE_TTL, Math.max(MIN_PRESENCE_TTL, Math.round(ttlMs)));
    // Prefixed so a slot never takes a socket's id; an actor is too short to be one anyway.
    const from = `ttl:${actor ?? id}`;
    const now = Date.now();
    this.#prune(now);
    if (!this.#ttl.has(from) && this.#ttl.size >= MAX_TTL_PRESENCE) return;
    this.#ttl.set(from, { blob, expiresAt: now + ttl });
    this.#broadcast(ws, JSON.stringify({ type: "presence", from, blob, ttlMs: ttl }));
  }

  #prune(now: number): void {
    for (const [from, { expiresAt }] of this.#ttl) if (expiresAt <= now) this.#ttl.delete(from);
  }

  /** Tells the others a socket with presence is gone; the socket is the liveness signal. */
  #gone(ws: WebSocket): void {
    const { id, presence } = attachment(ws);
    if (presence === undefined) return;
    try {
      ws.serializeAttachment({ id } satisfies Attachment);
    } catch {}
    this.#broadcast(ws, JSON.stringify({ type: "presence", from: id }));
  }

  #broadcast(from: WebSocket, frame: string): void {
    for (const other of this.ctx.getWebSockets()) {
      if (other !== from) trySend(other, frame);
    }
  }

  #append(ws: WebSocket, blob: Uint8Array, base64: string): ErrorCode | undefined {
    const size = this.#size() + blob.byteLength;
    if (size > MAX_ROOM) return "room_full";
    const seq = this.#insert(blob);
    this.#bytes = size;
    send(ws, { type: "ack", seq });
    this.#broadcast(ws, JSON.stringify({ type: "entry", seq, blob: base64 }));
  }

  /** Stages part `index` of this socket's snapshot; index 0 drops any it staged before. */
  #stage(ws: WebSocket, index: number, blob: Uint8Array): ErrorCode | undefined {
    const { id } = attachment(ws);
    const sql = this.ctx.storage.sql;
    if (index === 0) {
      // Also drops parts of sockets whose close went unseen, such as across a restart.
      const live = this.ctx.getWebSockets().map((other) => attachment(other).id);
      sql.exec(`DELETE FROM parts WHERE socket NOT IN (${live.map(() => "?").join(",")})`, ...live);
      sql.exec("DELETE FROM parts WHERE socket = ?", id);
    }
    const { count, total } = sql
      .exec<{ count: number; total: number }>(
        "SELECT COUNT(*) FILTER (WHERE socket = ?) AS count, COALESCE(SUM(length(blob)), 0) AS total FROM parts",
        id,
      )
      .one();
    if (index !== count) return "bad_request";
    if (total + blob.byteLength > MAX_ROOM) {
      this.#unstage(ws);
      return "room_full";
    }
    sql.exec("INSERT INTO parts (socket, idx, blob) VALUES (?, ?, ?)", id, index, blob.buffer);
    send(ws, { type: "staged" });
  }

  #unstage(ws: WebSocket): void {
    try {
      this.ctx.storage.sql.exec("DELETE FROM parts WHERE socket = ?", attachment(ws).id);
    } catch {}
  }

  #snapshot(ws: WebSocket, upto: number, parts: number, blob: Uint8Array): ErrorCode | undefined {
    if (upto > this.#head()) return "bad_request";
    const sql = this.ctx.storage.sql;
    const staged = sql
      .exec<{ blob: ArrayBuffer }>(
        "SELECT blob FROM parts WHERE socket = ? ORDER BY idx",
        attachment(ws).id,
      )
      .toArray()
      .map((row) => row.blob);
    if (staged.length !== parts) return "bad_request";
    const freed = sql
      .exec<{ n: number }>(
        "SELECT COALESCE(SUM(length(blob)), 0) AS n FROM entries WHERE seq <= ?",
        upto,
      )
      .one().n;
    const added = staged.reduce((n, part) => n + part.byteLength, blob.byteLength);
    const size = this.#size() - freed + added;
    if (size > MAX_ROOM) return "room_full";
    const seq = this.ctx.storage.transactionSync(() => {
      for (const part of staged) this.#insert(new Uint8Array(part));
      const seq = this.#insert(blob);
      sql.exec("DELETE FROM entries WHERE seq <= ?", upto);
      return seq;
    });
    this.#bytes = size;
    send(ws, { type: "ack", seq });
  }

  #insert(blob: Uint8Array): number {
    const now = Date.now();
    const { seq } = this.ctx.storage.sql
      .exec<{ seq: number }>(
        "INSERT INTO entries (ts, blob) VALUES (?, ?) RETURNING seq",
        now,
        blob.buffer,
      )
      .one();
    void this.ctx.storage.setAlarm(now + EXPIRY_MS);
    return seq;
  }

  #createSchema(): void {
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS entries (seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL, blob BLOB NOT NULL)",
    );
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS parts (socket TEXT NOT NULL, idx INTEGER NOT NULL, blob BLOB NOT NULL, PRIMARY KEY (socket, idx))",
    );
  }

  #head(): number {
    return this.ctx.storage.sql
      .exec<{ n: number }>("SELECT COALESCE(MAX(seq), 0) AS n FROM entries")
      .one().n;
  }

  #size(): number {
    this.#bytes ??= this.ctx.storage.sql
      .exec<{ n: number }>("SELECT COALESCE(SUM(length(blob)), 0) AS n FROM entries")
      .one().n;
    return this.#bytes;
  }

  // Token bucket per socket. In-memory: a socket idle long enough to hibernate has a full bucket.
  #take(
    buckets: WeakMap<WebSocket, Bucket>,
    ws: WebSocket,
    perSecond: number,
    burst: number,
  ): boolean {
    const now = Date.now();
    const bucket = buckets.get(ws) ?? { tokens: burst, at: now };
    bucket.tokens = Math.min(burst, bucket.tokens + ((now - bucket.at) * perSecond) / 1000);
    bucket.at = now;
    buckets.set(ws, bucket);
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  }
}

function parse(message: string): ClientFrame | undefined {
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { type, after, upto, blob, index, parts } = value as Record<string, unknown>;
  if (type === "hello" && isSeq(after)) return { type, after };
  if (type === "append" && typeof blob === "string") return { type, blob };
  if (type === "part" && isSeq(index) && typeof blob === "string") return { type, index, blob };
  if (type === "snapshot" && isSeq(upto) && typeof blob === "string") {
    if (parts !== undefined && !isSeq(parts)) return undefined;
    return { type, upto, blob, parts: parts ?? 0 };
  }
  return undefined;
}

/** A presence frame's fields (validated later), or undefined when it is not presence. */
function parsePresence(message: string): PresenceFrame | undefined {
  try {
    const value: unknown = JSON.parse(message);
    if (typeof value !== "object" || value === null) return undefined;
    const { type, blob, ttlMs, actor } = value as Record<string, unknown>;
    return type === "presence" ? { blob, ttlMs, actor } : undefined;
  } catch {
    return undefined;
  }
}

/** Sockets accepted before ids existed get one now. */
function attachment(ws: WebSocket): Attachment {
  const value = ws.deserializeAttachment() as Attachment | null;
  if (value) return value;
  const fresh = { id: crypto.randomUUID() };
  try {
    ws.serializeAttachment(fresh);
  } catch {}
  return fresh;
}

function isSeq(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function decode(base64: string): Uint8Array | undefined {
  try {
    return Uint8Array.fromBase64(base64);
  } catch {
    return undefined;
  }
}

function encode(blob: ArrayBuffer): string {
  return new Uint8Array(blob).toBase64();
}

function send(ws: WebSocket, frame: object): void {
  trySend(ws, JSON.stringify(frame));
}

// A peer may close between getWebSockets() and send(); that must not fail the sender's request.
function trySend(ws: WebSocket, data: string): void {
  try {
    ws.send(data);
  } catch {}
}
