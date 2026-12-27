import * as Y from "yjs";
import { MAX_BLOB, MAX_PRESENCE, MAX_PRESENCE_TTL, MAX_ROOM } from "../../relay/src/limits";
import type { RoomStore } from "../persist";
import { deriveBits, deriveName } from "../room";
import { identityOf, point, type RelayPresence } from "./presence";

// The relay's encrypted room log (SPEC "Relay"), loaded only when the build sets VITE_RELAY_URL.
// The Worker sees a derived room name and AES-256-GCM blobs, never the room id or a drawing.
// Only committed document updates go through it; cursors and live strokes stay peer to peer.
//
// Each blob seals one message: kind, group (8 bytes), part index, part count, upto (float64),
// then the data. A document update or snapshot too large for one blob travels as several parts
// of one group. A snapshot's other parts are staged on the relay outside the room's byte count
// (`part` frames), and its last part rides the `snapshot` frame that commits them all and drops
// the entries it replaces; a `compacted` message then tells live clients the tail restarted. A
// relay without the `parts` capability stores those parts as plain appends.
//
// Presence (a headless agent's name, cursor, and status) is a separate frame the relay holds per
// socket: one sealed JSON payload with its own additional data, so neither kind opens as the other.
// Presence with a TTL (relay capability `presence-ttl`) outlives its socket, so a one-shot client
// shows briefly after it exits; receivers drop it when its ttlMs runs out.

const UPDATE = 0;
const SNAPSHOT = 1;
const COMPACTED = 2;
const HEADER_BYTES = 19;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const CHUNK_BYTES = MAX_BLOB - NONCE_BYTES - TAG_BYTES - HEADER_BYTES;
const MAX_PARTS = Math.ceil(MAX_ROOM / CHUNK_BYTES) + 1;
/** Re-check that the log holds this device's document, catching edits that arrived peer to peer. */
export const RECHECK_MS = 60_000;
const PING_TIMEOUT_MS = 5000;
/** Keeps a socket under the Worker's per-socket rate limit. */
const SEND_GAP_MS = 100;
const RATE_LIMITED_RETRY_MS = 1000;
/** How long a multi-part message may wait for its missing parts. */
const GROUP_TIMEOUT_MS = 60_000;
/** The relay forwards at most one presence frame a second per socket (burst 5). */
const PRESENCE_GAP_MS = 1000;
const BACKOFF_MIN_MS = 1000;
const BACKOFF_MAX_MS = 60_000;
const COMPACT_ENTRIES = 200;
const COMPACT_BYTES = 1024 * 1024;
const STATE_KEY = "relay";
const OPEN = 1;
const ignore = () => {};

export type RelayKeys = { readonly name: string; readonly key: CryptoKey };

/** The relay room name (sent to the Worker) and the AES-256-GCM key (never leaves the device). */
export async function relayKeys(id: string): Promise<RelayKeys> {
  const [name, bits] = await Promise.all([
    deriveName(id, "relay-room"),
    deriveBits(id, "relay-key"),
  ]);
  const key = await crypto.subtle.importKey("raw", bits, "AES-GCM", false, ["encrypt", "decrypt"]);
  return { name, key };
}

/** What a sealed blob is: a log entry, or presence. */
export type Purpose = "log" | "presence";

const aad = (keys: RelayKeys, purpose: Purpose) =>
  new TextEncoder().encode(purpose === "log" ? keys.name : `${keys.name}:${purpose}`);

/**
 * A random 96-bit nonce, then the ciphertext and tag. The room name is additional data, with
 * `:presence` appended for presence.
 */
export async function seal(
  keys: RelayKeys,
  plaintext: Uint8Array<ArrayBuffer>,
  purpose: Purpose = "log",
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad(keys, purpose) },
    keys.key,
    plaintext,
  );
  const out = new Uint8Array(NONCE_BYTES + sealed.byteLength);
  out.set(iv);
  out.set(new Uint8Array(sealed), NONCE_BYTES);
  return out;
}

/** Rejects a blob sealed for another room or purpose, under another key, or altered in any byte. */
export async function unseal(
  keys: RelayKeys,
  blob: Uint8Array<ArrayBuffer>,
  purpose: Purpose = "log",
): Promise<Uint8Array<ArrayBuffer>> {
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: blob.subarray(0, NONCE_BYTES), additionalData: aad(keys, purpose) },
    keys.key,
    blob.subarray(NONCE_BYTES),
  );
  return new Uint8Array(plaintext);
}

type Message = {
  kind: number;
  group: bigint;
  index: number;
  count: number;
  /** For snapshot parts and `compacted`: the last seq the snapshot holds. */
  upto: number;
  data: Uint8Array;
};

function encodeMessage(message: Message): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(HEADER_BYTES + message.data.length);
  const view = new DataView(out.buffer);
  view.setUint8(0, message.kind);
  view.setBigUint64(1, message.group);
  view.setUint8(9, message.index);
  view.setUint8(10, message.count);
  view.setFloat64(11, message.upto);
  out.set(message.data, HEADER_BYTES);
  return out;
}

function decodeMessage(bytes: Uint8Array): Message | undefined {
  if (bytes.length < HEADER_BYTES) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const message = {
    kind: view.getUint8(0),
    group: view.getBigUint64(1),
    index: view.getUint8(9),
    count: view.getUint8(10),
    upto: view.getFloat64(11),
    data: bytes.subarray(HEADER_BYTES),
  };
  const valid =
    message.kind <= COMPACTED &&
    message.count >= 1 &&
    message.count <= MAX_PARTS &&
    message.index < message.count &&
    Number.isSafeInteger(message.upto) &&
    message.upto >= 0;
  return valid ? message : undefined;
}

/** Messages for `data`, split into parts that each fit one blob. */
function messages(kind: number, upto: number, data: Uint8Array): Message[] {
  const group = new DataView(crypto.getRandomValues(new Uint8Array(8)).buffer).getBigUint64(0);
  const count = Math.max(1, Math.ceil(data.length / CHUNK_BYTES));
  return Array.from({ length: count }, (_, index) => ({
    kind,
    group,
    index,
    count,
    upto,
    data: data.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES),
  }));
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

/** What the log is known to hold, as a Yjs snapshot: a state vector and a delete set. */
type Coverage = Y.Snapshot;

const emptyCoverage = (): Coverage => Y.createSnapshot(Y.createDeleteSet(), new Map());

/** `coverage` plus what `update` adds. A client range the log does not reach yet is left out. */
function cover(coverage: Coverage, update: Uint8Array): Coverage {
  const { from, to } = Y.parseUpdateMeta(update);
  const sv = new Map(coverage.sv);
  for (const [client, start] of from) {
    const known = sv.get(client) ?? 0;
    if (start <= known) sv.set(client, Math.max(known, to.get(client) ?? 0));
  }
  return Y.createSnapshot(Y.mergeDeleteSets([coverage.ds, Y.decodeUpdate(update).ds]), sv);
}

/** Whether the log holds everything in `target`. */
function holds(coverage: Coverage, target: Y.Snapshot): boolean {
  for (const [client, clock] of target.sv) {
    if ((coverage.sv.get(client) ?? 0) < clock) return false;
  }
  return Y.equalDeleteSets(coverage.ds, Y.mergeDeleteSets([coverage.ds, target.ds]));
}

/** Whether the log holds everything in `doc`. */
const covers = (coverage: Coverage, doc: Y.Doc): boolean => holds(coverage, Y.snapshot(doc));

/** Kept in the room's replica database, so it is lost exactly when the replica is. */
type Saved = { seq: number; coverage: Coverage; tail: number; tailBytes: number };

async function load(store: RoomStore | undefined): Promise<Saved> {
  const fresh = { seq: 0, coverage: emptyCoverage(), tail: 0, tailBytes: 0 };
  try {
    const raw: unknown = await store?.get(STATE_KEY);
    if (typeof raw !== "string") return fresh;
    const { seq, coverage, tail, tailBytes } = JSON.parse(raw);
    if (![seq, tail, tailBytes].every(Number.isSafeInteger) || typeof coverage !== "string") {
      return fresh;
    }
    const decoded = Y.decodeSnapshot(fromBase64(coverage));
    return {
      seq,
      coverage: Y.createSnapshot(Y.mergeDeleteSets([decoded.ds]), decoded.sv),
      tail,
      tailBytes,
    };
  } catch {
    return fresh;
  }
}

/** A refusal from the relay (its error code is the message), or `timeout` from `flush`/`idle`. */
export class RelayError extends Error {}

type Frame =
  | { type: "entry"; seq: number; blob: string }
  | { type: "synced"; head: number; caps?: unknown }
  | { type: "ack"; seq: number }
  | { type: "staged" }
  | { type: "error"; code: string }
  | { type: "presence"; from: unknown; blob?: unknown; ttlMs?: unknown };

/** Presence that outlives its socket for `ttlMs`, in the slot `actor` names across sockets. */
export type PresenceTtl = { ttlMs: number; actor?: string };

/** `value` as a presence payload, or undefined when any field is invalid. */
export function presenceOf(value: unknown): RelayPresence | undefined {
  const identity = identityOf(value);
  if (!identity) return undefined;
  const { cursor, view, chat } = value as Record<string, unknown>;
  const out: RelayPresence = { ...identity };
  if (cursor === null) out.cursor = null;
  else if (cursor !== undefined) {
    const at = point(cursor);
    if (!at) return undefined;
    out.cursor = at;
  }
  if (view !== undefined) {
    const at = point(view);
    if (!at) return undefined;
    out.view = at;
  }
  if (chat !== undefined) {
    if (typeof chat !== "string") return undefined;
    out.chat = chat;
  }
  return out;
}

export type RelayOptions = {
  /** The room's WebSocket URL. */
  url: string;
  keys: RelayKeys;
  doc: Y.Doc;
  store?: RoomStore | undefined;
  /** Called when `up` may have changed. */
  changed?: () => void;
  /** Called when the relay rejects an update because the room hit its byte cap. */
  onRoomFull?: (() => void) | undefined;
  /**
   * Another socket's presence, new or changed, or `undefined` when it is gone. When this socket
   * drops, every known one is reported gone; the next `hello` replays those still here.
   */
  onPresence?: ((from: string, presence: RelayPresence | undefined) => void) | undefined;
  connect?: (url: string) => WebSocket;
  recheckMs?: number;
  /** Tail size that triggers compaction. Defaults vary per client so one usually goes first. */
  compactAt?: { entries: number; bytes: number };
  /**
   * Apply the log, never write to it (no append, re-check, or snapshot) until `enableWrites`.
   * Ordering cannot promise this: the re-check would append whatever the log lacks, such as a
   * `meta.v` written on an empty log or the delete Yjs derives when two `meta.v` writes meet.
   */
  readOnly?: boolean;
};

export type Relay = {
  /** Connected and caught up with the log. */
  readonly up: boolean;
  /** Resolves when the client first comes up; rejects if it is closed first. */
  readonly ready: Promise<void>;
  /** Lifts `readOnly` and re-checks the log at once. */
  enableWrites(): void;
  /**
   * Publishes this client's presence once synced, if the relay advertised the capability (with
   * `ttl`, `presence-ttl`): at most once a second (the latest wins), and again on every new
   * socket. Resolves once it went out, or will not go out on this socket.
   */
  setPresence(presence: RelayPresence, ttl?: PresenceTtl): Promise<void>;
  /**
   * Resolves once the relay acknowledged appends covering what the document holds now, riding
   * through reconnects. Does not wait for compaction. Rejects with `RelayError("room_full")`,
   * or `RelayError("timeout")` after `timeoutMs`.
   */
  flush(timeoutMs?: number): Promise<void>;
  /** Resolves when nothing is left to send, a started compaction included; else `timeout`. */
  idle(timeoutMs: number): Promise<void>;
  /** Checks a live socket and re-checks the log; reconnects a dead socket, or any with `force`. */
  resume(force?: boolean): void;
  /** Drops the socket as a suspended phone would; it reconnects with backoff. */
  kill(): void;
  close(): void;
};

type Waiter = { done(): boolean; resolve(): void; reject(error: Error): void };

/**
 * Keeps `doc` and the relay's log of it in step until closed. On connect it asks for the entries
 * after the last seq applied, applies them with a remote origin, then appends what the document
 * holds that the log lacks; afterwards it appends local edits as they commit.
 */
export async function openRelay(options: RelayOptions): Promise<Relay> {
  const { doc, keys, store } = options;
  const connect = options.connect ?? ((url) => new WebSocket(url));
  const jitter = 1 + Math.random() / 2;
  const compactAt = options.compactAt ?? {
    entries: COMPACT_ENTRIES * jitter,
    bytes: COMPACT_BYTES * jitter,
  };
  const origin = {};
  let { seq, coverage, tail, tailBytes } = await load(store);

  let closed = false;
  let ws: WebSocket | undefined;
  /** This socket has caught up with the log. */
  let synced = false;
  let helloAfter = 0;
  /** Highest seq seen on this socket. */
  let maxSeq = seq;
  /** Multi-part messages still missing parts, by group. */
  const groups = new Map<
    bigint,
    { kind: number; firstSeq: number; seen: number; parts: Uint8Array[] }
  >();
  const pending: { resolve(seq: number): void; reject(error: Error): void }[] = [];
  let inbox = Promise.resolve();
  const local: Uint8Array[] = [];
  let recheck = true;
  let pumping = false;
  let lastSend = 0;
  let retryMs = BACKOFF_MIN_MS;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let pingTimer: ReturnType<typeof setTimeout> | undefined;
  let writable = !options.readOnly;
  let presence: RelayPresence | undefined;
  let presenceTtl: PresenceTtl | undefined;
  /** `setPresence` calls waiting for the next publish. */
  let presenceWaiters: (() => void)[] = [];
  /** This socket's relay understands presence frames, and ones with a TTL. */
  let presenceCap = false;
  let presenceTtlCap = false;
  /** This socket's relay stages snapshot parts. */
  let partsCap = false;
  let presenceAt = Number.NEGATIVE_INFINITY;
  let presenceTimer: ReturnType<typeof setTimeout> | undefined;
  /** Sockets whose presence was reported, by `from`. */
  const present = new Set<string>();
  /** Expiry of reported presence that came with a TTL, by `from`. */
  const expiries = new Map<string, ReturnType<typeof setTimeout>>();
  let markReady = ignore;
  let failReady: (error: Error) => void = ignore;
  const ready = new Promise<void>((resolve, reject) => {
    markReady = resolve;
    failReady = reject;
  });
  const flushes = new Set<Waiter>();
  const idles = new Set<Waiter>();

  const needsCompaction = () => tail >= compactAt.entries || tailBytes >= compactAt.bytes;
  const busy = () => pumping || (writable && (local.length > 0 || recheck || needsCompaction()));
  /** Settles the `flush` and `idle` calls whose condition now holds. */
  const notify = () => {
    for (const waiter of [...flushes, ...idles]) if (waiter.done()) waiter.resolve();
  };
  const wait = (set: Set<Waiter>, done: () => boolean, timeoutMs: number): Promise<void> =>
    new Promise((resolve, reject) => {
      const waiter: Waiter = {
        done,
        resolve() {
          finish();
          resolve();
        },
        reject(error) {
          finish();
          reject(error);
        },
      };
      const timer = setTimeout(() => waiter.reject(new RelayError("timeout")), timeoutMs);
      const finish = () => {
        clearTimeout(timer);
        set.delete(waiter);
      };
      if (closed) return waiter.reject(new Error("closed"));
      set.add(waiter);
      notify();
    });

  let saving = false;
  let saveAgain = false;
  const save = () => {
    if (!store) return;
    if (saving) {
      saveAgain = true;
      return;
    }
    saving = true;
    const value = JSON.stringify({
      seq,
      coverage: toBase64(Y.encodeSnapshot(coverage)),
      tail,
      tailBytes,
    });
    store
      .set(STATE_KEY, value)
      .catch(ignore)
      .finally(() => {
        saving = false;
        if (saveAgain) {
          saveAgain = false;
          save();
        }
      });
  };

  // An update group still missing parts holds the saved seq below it, so a reconnect fetches it
  // again instead of skipping it. A sender sends its parts back to back; one that stopped
  // midway left a group that never completes, so a stale group stops holding the log back.
  const advance = () => {
    let next = maxSeq;
    const now = Date.now();
    for (const [id, group] of groups) {
      if (now - group.seen > GROUP_TIMEOUT_MS) groups.delete(id);
      else if (group.kind === UPDATE) next = Math.min(next, group.firstSeq - 1);
    }
    seq = next;
    save();
  };

  const request = (frame: object): Promise<number> => {
    const socket = ws;
    if (!socket || socket.readyState !== OPEN) return Promise.reject(new Error("closed"));
    return new Promise((resolve, reject) => {
      pending.push({ resolve, reject });
      socket.send(JSON.stringify(frame));
    });
  };

  /** Sends one message in the frame `wrap` builds around its blob; returns its sealed size. */
  const send = async (
    message: Message,
    wrap: (blob: string) => object = (blob) => ({ type: "append", blob }),
  ): Promise<number> => {
    const wait = lastSend + SEND_GAP_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastSend = Date.now();
    const sealed = await seal(keys, encodeMessage(message));
    await request(wrap(toBase64(sealed)));
    return sealed.length;
  };

  const append = async (update: Uint8Array) => {
    for (const message of messages(UPDATE, 0, update)) {
      const bytes = await send(message);
      tail += 1;
      tailBytes += bytes;
    }
    coverage = cover(coverage, update);
    save();
    notify();
  };

  // Only a caught-up client that the log fully covers compacts, so its snapshot holds nothing
  // the log lacks and a concurrent snapshot that deletes it loses nothing.
  const compact = async () => {
    const upto = seq;
    const parts = messages(SNAPSHOT, upto, Y.encodeStateAsUpdate(doc));
    const last = parts.pop() as Message;
    // Reset first: entries that arrive meanwhile are the new tail, and a failed attempt waits
    // for the tail to grow again instead of retrying at once. The snapshot's own parts and
    // marker are not counted, or a snapshot past the threshold would compact again at once.
    tail = 0;
    tailBytes = 0;
    save();
    const staged = partsCap;
    for (const [index, part] of parts.entries()) {
      await send(part, (blob) =>
        staged ? { type: "part", index, blob } : { type: "append", blob },
      );
    }
    await send(last, (blob) => ({
      type: "snapshot",
      upto,
      blob,
      parts: staged ? parts.length : 0,
    }));
    await send(messages(COMPACTED, upto, new Uint8Array())[0] as Message);
    save();
  };

  const pump = async () => {
    if (pumping) return;
    pumping = true;
    try {
      while (synced && !closed && writable) {
        if (local.length > 0) {
          await append(Y.mergeUpdates(local.splice(0)));
        } else if (recheck) {
          recheck = false;
          if (!covers(coverage, doc)) {
            await append(Y.encodeStateAsUpdate(doc, Y.encodeStateVector(coverage.sv)));
          }
        } else if (needsCompaction()) {
          if (!covers(coverage, doc)) recheck = true;
          else {
            // A refused snapshot refuses no edit, which may still fit: edits go on to append,
            // and compaction waits for the tail to grow again.
            await compact().catch((error) => {
              if (!(error instanceof RelayError && error.message === "room_full")) throw error;
            });
          }
        } else {
          break;
        }
      }
    } catch (error) {
      if (error instanceof RelayError && error.message === "rate_limited") {
        recheck = true;
        setTimeout(() => void pump(), RATE_LIMITED_RETRY_MS);
      } else if (error instanceof RelayError && error.message === "room_full") {
        for (const waiter of flushes) waiter.reject(error);
        options.onRoomFull?.();
      }
      // Anything else (room full, socket closed) waits for the next re-check or reconnect.
    } finally {
      pumping = false;
      notify();
    }
  };

  const apply = (update: Uint8Array) => {
    try {
      Y.applyUpdate(doc, update, origin);
      coverage = cover(coverage, update);
      notify();
    } catch {
      // A malformed update from a buggy client must not stop the rest of the log.
    }
  };

  const entry = async (entrySeq: number, base64: string) => {
    maxSeq = Math.max(maxSeq, entrySeq);
    let message: Message | undefined;
    try {
      const blob = fromBase64(base64);
      tail += 1;
      tailBytes += blob.length;
      message = decodeMessage(await unseal(keys, blob));
    } catch {
      // Not ours, or tampered with: skip it.
    }
    if (message) receive(message, entrySeq);
    advance();
  };

  const receive = (message: Message, entrySeq: number) => {
    if (message.kind === COMPACTED) {
      tail = 0;
      tailBytes = 0;
      return;
    }
    if (message.kind === SNAPSHOT) {
      if (message.index === message.count - 1) {
        tail = 0;
        tailBytes = 0;
      }
      // A snapshot holds only entries up to `upto`: a client that has them already skips it.
      // Live clients have every entry; only a catch-up that started before `upto` needs it.
      if (synced || message.upto <= helloAfter) return;
    }
    if (message.count === 1) return apply(message.data);
    let group = groups.get(message.group);
    if (!group) {
      group = { kind: message.kind, firstSeq: entrySeq, seen: Date.now(), parts: [] };
      groups.set(message.group, group);
    }
    if (group.kind !== message.kind || group.parts[message.index]) return;
    group.parts[message.index] = message.data;
    if (group.parts.filter(Boolean).length < message.count) return;
    groups.delete(message.group);
    apply(concat(group.parts));
  };

  const settlePresence = () => {
    for (const resolve of presenceWaiters.splice(0)) resolve();
  };

  const publish = () => {
    const socket = ws;
    if (presenceTimer) return;
    const able = presenceTtl ? presenceTtlCap : presenceCap;
    if (!presence || !synced || !able || !socket) return settlePresence();
    const wait = presenceAt + PRESENCE_GAP_MS - Date.now();
    if (wait > 0) {
      presenceTimer = setTimeout(() => {
        presenceTimer = undefined;
        publish();
      }, wait);
      return;
    }
    presenceAt = Date.now();
    const waiters = presenceWaiters;
    presenceWaiters = [];
    const ttl = presenceTtl;
    const plaintext = new TextEncoder().encode(JSON.stringify(presence));
    seal(keys, plaintext, "presence")
      .then((sealed) => {
        // The relay would drop a larger blob, or take its longer frame for a request and answer it.
        if (ws !== socket || socket.readyState !== OPEN || sealed.length > MAX_PRESENCE) return;
        socket.send(JSON.stringify({ type: "presence", blob: toBase64(sealed), ...ttl }));
      })
      .catch(ignore)
      .finally(() => {
        for (const resolve of waiters) resolve();
      });
  };

  const forget = (from: string) => {
    clearTimeout(expiries.get(from));
    expiries.delete(from);
    if (present.delete(from)) options.onPresence?.(from, undefined);
  };

  const receivePresence = async (from: unknown, blob: unknown, ttlMs: unknown) => {
    const socket = ws;
    if (typeof from !== "string") return;
    if (blob === undefined) return forget(from);
    if (typeof blob !== "string") return;
    let value: RelayPresence | undefined;
    try {
      const plaintext = await unseal(keys, fromBase64(blob), "presence");
      value = presenceOf(JSON.parse(new TextDecoder().decode(plaintext)));
    } catch {
      // Not ours, tampered with, or not JSON: ignore it.
    }
    // The socket dropped while this opened: its drop reported everyone gone.
    if (!value || ws !== socket) return;
    clearTimeout(expiries.get(from));
    expiries.delete(from);
    if (typeof ttlMs === "number" && ttlMs > 0) {
      expiries.set(
        from,
        setTimeout(() => forget(from), Math.min(ttlMs, MAX_PRESENCE_TTL)),
      );
    }
    present.add(from);
    options.onPresence?.(from, value);
  };

  const onFrame = async (data: string) => {
    if (data === "pong") {
      clearTimeout(pingTimer);
      pingTimer = undefined;
      return;
    }
    let frame: Frame;
    try {
      frame = JSON.parse(data);
    } catch {
      return;
    }
    if (frame.type === "presence") {
      await receivePresence(frame.from, frame.blob, frame.ttlMs);
    } else if (frame.type === "entry") {
      await entry(frame.seq, frame.blob);
      if (synced) void pump();
    } else if (frame.type === "ack") {
      maxSeq = Math.max(maxSeq, frame.seq);
      advance();
      pending.shift()?.resolve(frame.seq);
    } else if (frame.type === "staged") {
      pending.shift()?.resolve(0);
    } else if (frame.type === "error") {
      pending.shift()?.reject(new RelayError(frame.code));
    } else if (frame.type === "synced") {
      for (const [id, group] of groups) if (group.kind === SNAPSHOT) groups.delete(id);
      pending.shift()?.resolve(frame.head);
      if (frame.head < helloAfter) {
        // The log expired and restarted: read it from the start, then append what it lacks.
        maxSeq = 0;
        coverage = emptyCoverage();
        tail = 0;
        tailBytes = 0;
        advance();
        hello();
        return;
      }
      advance();
      synced = true;
      retryMs = BACKOFF_MIN_MS;
      recheck = true;
      const caps = Array.isArray(frame.caps) ? frame.caps : [];
      presenceCap = caps.includes("presence");
      presenceTtlCap = caps.includes("presence-ttl");
      partsCap = caps.includes("parts");
      markReady();
      options.changed?.();
      void pump();
      publish();
    }
  };

  const drop = (socket: WebSocket) => {
    if (ws !== socket) return;
    ws = undefined;
    synced = false;
    groups.clear();
    local.length = 0;
    clearTimeout(pingTimer);
    pingTimer = undefined;
    // A new socket is a new `from` with a fresh allowance.
    clearTimeout(presenceTimer);
    presenceTimer = undefined;
    presenceAt = Number.NEGATIVE_INFINITY;
    presenceCap = false;
    presenceTtlCap = false;
    partsCap = false;
    settlePresence();
    for (const timer of expiries.values()) clearTimeout(timer);
    expiries.clear();
    for (const from of present) options.onPresence?.(from, undefined);
    present.clear();
    for (const request of pending.splice(0)) request.reject(new Error("closed"));
    try {
      socket.close();
    } catch {}
    options.changed?.();
  };

  const retry = () => {
    if (closed) return;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(open, retryMs * (0.5 + Math.random()));
    retryMs = Math.min(retryMs * 2, BACKOFF_MAX_MS);
  };

  function hello() {
    const socket = ws;
    helloAfter = seq;
    maxSeq = seq;
    request({ type: "hello", after: seq }).catch((error) => {
      // Refused (rate limited): this socket would never catch up.
      if (error instanceof RelayError && ws === socket && socket) {
        drop(socket);
        retry();
      }
    });
  }

  function open() {
    clearTimeout(retryTimer);
    if (closed) return;
    let socket: WebSocket;
    try {
      socket = connect(options.url);
    } catch {
      return retry();
    }
    ws = socket;
    socket.onopen = () => {
      if (ws === socket) hello();
    };
    socket.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      const data = event.data;
      inbox = inbox.then(() => (ws === socket ? onFrame(data) : undefined)).catch(ignore);
    };
    socket.onclose = () => {
      if (ws !== socket) return;
      drop(socket);
      retry();
    };
  }

  const ping = () => {
    const socket = ws;
    if (!socket || socket.readyState !== OPEN || pingTimer !== undefined) return;
    socket.send("ping");
    pingTimer = setTimeout(() => {
      drop(socket);
      retry();
    }, PING_TIMEOUT_MS);
  };

  const onUpdate = (update: Uint8Array, _origin: unknown, _doc: Y.Doc, tr: Y.Transaction) => {
    // Edits made while not caught up or read-only are found by the next re-check.
    if (!tr.local || !synced || !writable) return;
    local.push(update);
    void pump();
  };
  doc.on("update", onUpdate);

  const timer = setInterval(() => {
    ping();
    recheck = true;
    void pump();
  }, options.recheckMs ?? RECHECK_MS);

  open();

  return {
    get up() {
      return synced;
    },
    ready,
    setPresence(next, ttl) {
      presence = next;
      presenceTtl = ttl;
      const sent = new Promise<void>((resolve) => presenceWaiters.push(resolve));
      publish();
      return sent;
    },
    enableWrites() {
      if (writable) return;
      writable = true;
      recheck = true;
      void pump();
    },
    flush(timeoutMs = 15_000) {
      if (!writable) return Promise.reject(new Error("read-only"));
      const target = Y.snapshot(doc);
      recheck = true;
      void pump();
      return wait(flushes, () => holds(coverage, target), timeoutMs);
    },
    idle(timeoutMs) {
      return wait(idles, () => !busy(), timeoutMs);
    },
    resume(force = false) {
      if (closed) return;
      if (ws && !force) {
        ping();
        recheck = true;
        void pump();
        return;
      }
      if (ws) drop(ws);
      retryMs = BACKOFF_MIN_MS;
      open();
    },
    kill() {
      ws?.close();
    },
    close() {
      closed = true;
      clearInterval(timer);
      clearTimeout(retryTimer);
      doc.off("update", onUpdate);
      if (ws) drop(ws);
      settlePresence();
      const error = new Error("closed");
      failReady(error);
      for (const waiter of [...flushes, ...idles]) waiter.reject(error);
    },
  };
}
