import { hostname } from "node:os";
import * as Y from "yjs";
import { colorName, parseColor } from "../../../src/agent/common";
import { callTool, TOOLS, type ToolResult } from "../../../src/agent/tools";
import { type Author, PaintDoc, parseAuthor } from "../../../src/doc";
import type { Bounds } from "../../../src/raster/shape";
import { formatHash, isLobby, isRoomId, parseHash } from "../../../src/room";
import { identityOf, PERSON_COLORS, point, type RelayPresence } from "../../../src/sync/presence";
import {
  openRelay,
  type PresenceTtl,
  RelayError,
  relayKeys,
  toBase64,
} from "../../../src/sync/relay";

// One room over the encrypted relay, as an independent actor. A session is read-only until its
// first mutation, and reports a mutation only once the relay stored it.
//
// The room id is the room's only secret: it may appear in the output of `new` and `create_room`,
// never in an error, a log line, or stderr.

const READY_MS = 15_000;
const IDLE_MS = 30_000;
const ignore = () => {};

export const RELAY_URL = (process.env.PAINT_RELAY_URL || "wss://brett.cloud/paint-relay").replace(
  /\/+$/,
  "",
);
const SITE_URL = process.env.PAINT_SITE_URL || "https://brett.cloud/paint/";

/** A failure whose message is safe to show: it never holds a room id or a room argument. */
export class Refusal extends Error {}

/** The link that opens room `id`. */
export const roomUrl = (id: string): string =>
  `${SITE_URL.replace(/#.*$/, "")}${formatHash(new Map([["room", id]]))}`;

/** The room a link or bare id names, else `PAINT_ROOM`; refuses what a browser would not join. */
export function parseRoom(arg: string | undefined): string {
  const value = arg || process.env.PAINT_ROOM;
  if (!value) throw new Refusal("No room: pass a room link or id, or set PAINT_ROOM");
  const hash = value.indexOf("#");
  const id = hash < 0 ? value : parseHash(value.slice(hash)).get("room");
  if (id !== undefined && isLobby(id)) {
    throw new Refusal("The Public Canvas is peer to peer only; use window.paint in a browser");
  }
  if (!isRoomId(id)) throw new Refusal("Not a room: the id is empty or over 128 characters");
  return id;
}

/** A shape or background change another actor made. */
export type Change = { added: string[]; changed: string[]; removed: string[]; background?: true };

/** Remote changes merged since the last `take`. */
export class Changes {
  #added = new Set<string>();
  #changed = new Set<string>();
  #removed = new Set<string>();
  #background = false;

  get empty(): boolean {
    return !(this.#added.size || this.#changed.size || this.#removed.size || this.#background);
  }

  add(change: Change): void {
    for (const id of change.added) {
      this.#removed.delete(id);
      this.#changed.delete(id);
      this.#added.add(id);
    }
    for (const id of change.changed) if (!this.#added.has(id)) this.#changed.add(id);
    for (const id of change.removed) {
      this.#added.delete(id);
      this.#changed.delete(id);
      this.#removed.add(id);
    }
    if (change.background) this.#background = true;
  }

  take(): Change {
    const change: Change = {
      added: [...this.#added],
      changed: [...this.#changed],
      removed: [...this.#removed],
      ...(this.#background ? { background: true as const } : {}),
    };
    this.#added.clear();
    this.#changed.clear();
    this.#removed.clear();
    this.#background = false;
    return change;
  }
}

export type Session = {
  readonly doc: PaintDoc;
  /** Closed: discarded after a failed write, or finished. */
  readonly closed: boolean;
  readonly wrote: boolean;
  /** Publishes this actor's presence in the room (see `Relay.setPresence`). */
  setPresence(presence: RelayPresence, ttl?: PresenceTtl): Promise<void>;
  /** Calls `fn` for each change another actor makes. */
  onChange(fn: (change: Change) => void): () => void;
  /**
   * Runs mutation `fn`, then resolves once the relay stored it. If that is not confirmed, the
   * session is discarded (its edit exists only here) and it throws a `Refusal`.
   */
  write<T>(fn: () => T | Promise<T>): Promise<T>;
  /** Waits for pending sends (a compaction included) if it wrote, then closes. */
  finish(): Promise<void>;
};

/** The `by` on shapes this process adds: PAINT_AGENT_NAME, else "Agent". */
export const AGENT_AUTHOR: Author = parseAuthor({
  name: process.env.PAINT_AGENT_NAME,
  agent: true,
}) ?? { name: "Agent", agent: true };

export const PERSON_COLOR_NAMES = PERSON_COLORS.map((c) => colorName(c) as string);

/** A palette color name or index a person can be, else undefined. */
export function personColor(value: unknown): number | undefined {
  const index = parseColor(typeof value === "string" && /^\d+$/.test(value) ? +value : value);
  return index !== undefined && PERSON_COLORS.includes(index) ? index : undefined;
}

/**
 * How people in a room see this process: PAINT_AGENT_NAME, else "Agent", and PAINT_AGENT_COLOR,
 * else a color picked by name so each of its commands looks the same.
 */
export function agentIdentity(): { name: string; color: number } {
  const name =
    identityOf({ name: process.env.PAINT_AGENT_NAME, color: PERSON_COLORS[0] })?.name ?? "Agent";
  const configured = process.env.PAINT_AGENT_COLOR;
  const color = personColor(configured);
  if (configured && color === undefined) {
    process.stderr.write(
      `painternet: PAINT_AGENT_COLOR must be one of ${PERSON_COLOR_NAMES.join(", ")}\n`,
    );
  }
  // FNV-1a: stable across processes and hosts.
  let hash = 0x811c9dc5;
  for (const char of name) hash = Math.imul(hash ^ (char.codePointAt(0) as number), 0x01000193);
  return { name, color: color ?? (PERSON_COLORS[(hash >>> 0) % PERSON_COLORS.length] as number) };
}

/**
 * The presence slot this agent takes in room `id`, the same across its one-shot commands:
 * PAINT_AGENT_ID, else its host, name, and color. Hashed with the room id, so the relay can
 * neither read it nor link the agent across rooms.
 */
export async function actorKey(id: string, identity: { name: string; color: number }) {
  const agent = process.env.PAINT_AGENT_ID || `${hostname()}\0${identity.name}\0${identity.color}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${id}\0${agent}`));
  return toBase64(new Uint8Array(digest)).replaceAll("+", "-").replaceAll("/", "_").slice(0, 22);
}

/** The center of `bounds`, if a cursor can show there. */
function center(bounds: Bounds | null | undefined): [number, number] | undefined {
  return bounds ? point([(bounds.x0 + bounds.x1) / 2, (bounds.y0 + bounds.y1) / 2]) : undefined;
}

/** Where mutating tool `name` worked, by its result `value`: a cursor shows there. */
export function workedAt(name: string, value: unknown): [number, number] | undefined {
  const result = value as { affectedBounds?: Bounds | null; bounds?: Bounds | null };
  if (name === "apply_ops") return center(result.affectedBounds);
  if (name === "import_archive") return center(result.bounds);
  return undefined;
}

/** Runs canonical tool `name`; a mutating one through `write`, so success means stored. */
export function runTool(
  session: Session,
  name: string,
  args: unknown,
  author: Author = AGENT_AUTHOR,
): Promise<ToolResult> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool || tool.readOnly) return callTool(session.doc, name, args);
  return session.write(() => callTool(session.doc, name, args, { author }));
}

const within = (promise: Promise<unknown>, ms: number): Promise<boolean> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  return Promise.race([
    promise.then(
      () => true,
      () => false,
    ),
    timeout,
  ]).finally(() => clearTimeout(timer));
};

/** Joins room `id` read-only, replaying its log, and builds the board once caught up. */
export async function openSession(id: string): Promise<Session> {
  const ydoc = new Y.Doc();
  const keys = await relayKeys(id);
  const relay = await openRelay({
    url: `${RELAY_URL}/room/${keys.name}`,
    keys,
    doc: ydoc,
    readOnly: true,
  });
  relay.ready.catch(ignore);
  if (!(await within(relay.ready, READY_MS))) {
    relay.close();
    ydoc.destroy();
    throw new Refusal("Could not reach the relay");
  }
  // Built after the sync so it never overwrites an existing room's `meta.v`.
  const doc = new PaintDoc(ydoc);
  let closed = false;
  let wrote = false;
  const close = () => {
    if (closed) return;
    closed = true;
    relay.close();
    doc.destroy();
    ydoc.destroy();
  };

  return {
    doc,
    get closed() {
      return closed;
    },
    get wrote() {
      return wrote;
    },
    async setPresence(presence, ttl) {
      if (!closed) await relay.setPresence(presence, ttl);
    },
    onChange(fn) {
      const offShapes = doc.subscribe(({ added, changed, removed, local }) => {
        if (!local) fn({ added, changed, removed });
      });
      const meta = ydoc.getMap("meta");
      const onMeta = (event: Y.YMapEvent<unknown>) => {
        if (!event.transaction.local && event.keysChanged.has("bg")) {
          fn({ added: [], changed: [], removed: [], background: true });
        }
      };
      meta.observe(onMeta);
      return () => {
        offShapes();
        meta.unobserve(onMeta);
      };
    },
    async write(fn) {
      if (closed) throw new Refusal("Session closed");
      relay.enableWrites();
      wrote = true;
      const result = await fn();
      try {
        await relay.flush();
      } catch (error) {
        close();
        throw new Refusal(
          error instanceof RelayError && error.message === "room_full"
            ? "Not stored: the room is full"
            : "Not confirmed: inspect the room before retrying",
        );
      }
      return result;
    },
    async finish() {
      if (closed) return;
      if (wrote) await relay.idle(IDLE_MS).catch(ignore);
      close();
    },
  };
}
