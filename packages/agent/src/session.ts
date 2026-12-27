import * as Y from "yjs";
import { callTool, TOOLS, type ToolResult } from "../../../src/agent/tools";
import { type Author, PaintDoc, parseAuthor } from "../../../src/doc";
import { formatHash, isLobby, isRoomId, parseHash } from "../../../src/room";
import type { RelayPresence } from "../../../src/sync/presence";
import { openRelay, RelayError, relayKeys } from "../../../src/sync/relay";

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
  setPresence(presence: RelayPresence): void;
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
    setPresence(presence) {
      if (!closed) relay.setPresence(presence);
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
