import {
  type CallToolResult,
  type JSONObject,
  type JSONValue,
  Server,
  type Tool,
} from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { colorName, parseColor } from "../../../src/agent/common";
import { TOOLS } from "../../../src/agent/tools";
import { type Author, MAX_NAME } from "../../../src/doc";
import type { Bounds } from "../../../src/raster/shape";
import { newRoomId } from "../../../src/room";
import {
  CHAT_MS,
  chatText,
  identityOf,
  MAX_CHAT,
  MAX_COORD,
  PERSON_COLORS,
  point,
  type RelayPresence,
} from "../../../src/sync/presence";
import { toBase64 } from "../../../src/sync/relay";
import pkg from "../package.json" with { type: "json" };
import {
  type Change,
  Changes,
  openSession,
  parseRoom,
  Refusal,
  roomUrl,
  runTool,
  type Session,
} from "./session";

// `paint mcp`: the canonical tools over stdio, each with an optional room, plus create_room,
// wait_for_change, and set_presence. Sessions are kept per room, and each shows this agent in the
// room (name, color, a cursor at its last edit, a status) through the relay. Logs go to stderr only.

/** Largest text result of a read-only tool. */
const MAX_TEXT_BYTES = 256 * 1024;
const SESSION_IDLE_MS = 10 * 60_000;
const WAIT_DEFAULT_MS = 30_000;
const WAIT_MAX_MS = 120_000;

const room = {
  type: "string",
  description: "room link or id; defaults to PAINT_ROOM",
};

const PERSON_COLOR_NAMES = PERSON_COLORS.map((c) => colorName(c) as string);

/** A palette color name or index a person can be, else undefined. */
function personColor(value: unknown): number | undefined {
  const index = parseColor(typeof value === "string" && /^\d+$/.test(value) ? +value : value);
  return index !== undefined && PERSON_COLORS.includes(index) ? index : undefined;
}

/** This process's name and color: PAINT_AGENT_NAME and PAINT_AGENT_COLOR, else defaults. */
function agentIdentity(): { name: string; color: number } {
  const name = identityOf({ name: process.env.PAINT_AGENT_NAME, color: PERSON_COLORS[0] })?.name;
  const configured = process.env.PAINT_AGENT_COLOR;
  let color = personColor(configured);
  if (configured && color === undefined) {
    process.stderr.write(
      `paint mcp: PAINT_AGENT_COLOR must be one of ${PERSON_COLOR_NAMES.join(", ")}\n`,
    );
  }
  color ??= PERSON_COLORS[Math.floor(Math.random() * PERSON_COLORS.length)] as number;
  return { name: name ?? "Agent", color };
}

const schemaOf = (name: string) =>
  TOOLS.find((t) => t.name === name)?.inputSchema as unknown as { properties: JSONObject };

const tools: Tool[] = [
  ...TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: {
      ...tool.inputSchema,
      properties: { ...schemaOf(tool.name).properties, room },
    },
    annotations: { readOnlyHint: tool.readOnly },
  })),
  {
    name: "create_room",
    description:
      "Create a new private room, optionally applying apply_ops ops to it. Returns { url }, the room's link: anyone with it can read and edit the room.",
    inputSchema: {
      type: "object",
      properties: { ops: schemaOf("apply_ops").properties.ops as JSONValue },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "set_presence",
    description: [
      "Set how people in the room see you: name, color, cursor (world [x, y], or null to hide it), and status, a line shown beside your cursor for 5 seconds (null clears it).",
      "Your cursor already moves to each edit on its own; set it to point at something.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        room,
        name: { type: "string", minLength: 1, maxLength: MAX_NAME },
        color: {
          anyOf: [{ enum: [...PERSON_COLORS] }, { enum: PERSON_COLOR_NAMES }],
        },
        cursor: {
          anyOf: [
            { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 },
            { type: "null" },
          ],
        },
        status: { anyOf: [{ type: "string", maxLength: MAX_CHAT }, { type: "null" }] },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "wait_for_change",
    description: `Wait for other actors to change the room. Returns the shape ids added, changed, and removed (and background: true if the background changed) since this tool last returned for the room, as soon as there are any, or empty lists after timeoutMs (default ${WAIT_DEFAULT_MS}, max ${WAIT_MAX_MS}).`,
    inputSchema: {
      type: "object",
      properties: { room, timeoutMs: { type: "integer", minimum: 0, maximum: WAIT_MAX_MS } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
];

type Entry = { session: Session; changes: Changes; wake: Set<() => void>; timer?: Timeout };
type Timeout = ReturnType<typeof setTimeout>;
/** How this agent appears in one room; kept across that room's sessions. */
type Look = RelayPresence & { chatTimer?: Timeout };

/** The center of `bounds`, if a cursor can show there. */
function center(bounds: Bounds | null | undefined): [number, number] | undefined {
  return bounds ? point([(bounds.x0 + bounds.x1) / 2, (bounds.y0 + bounds.y1) / 2]) : undefined;
}

const text = (value: unknown): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});
const error = (message: string): CallToolResult => ({
  content: [{ type: "text", text: message }],
  isError: true,
});

export async function serveMcp(): Promise<void> {
  const entries = new Map<string, Promise<Entry>>();
  const identity = agentIdentity();
  const looks = new Map<string, Look>();

  const lookOf = (id: string): Look => {
    let look = looks.get(id);
    if (!look) {
      look = { ...identity, agent: true };
      looks.set(id, look);
    }
    return look;
  };

  /** The `by` on shapes this agent adds to room `id`: its current name there. */
  const authorOf = (id: string): Author => ({ name: lookOf(id).name, agent: true });

  /** Publishes the room's look on its open session, if any. */
  const publish = (id: string) => {
    const { chatTimer: _, ...presence } = lookOf(id);
    entries
      .get(id)
      ?.then((entry) => entry.session.setPresence(presence))
      .catch(() => {});
  };

  const touch = (id: string, entry: Entry) => {
    clearTimeout(entry.timer);
    const current = entries.get(id);
    // Idle sessions close; their undo history goes with them.
    entry.timer = setTimeout(() => {
      if (entries.get(id) === current) entries.delete(id);
      void entry.session.finish();
    }, SESSION_IDLE_MS);
  };

  const open = async (id: string): Promise<Entry> => {
    const session = await openSession(id);
    const { chatTimer: _, ...presence } = lookOf(id);
    session.setPresence(presence);
    const entry: Entry = { session, changes: new Changes(), wake: new Set() };
    session.onChange((change: Change) => {
      entry.changes.add(change);
      for (const wake of entry.wake) wake();
    });
    return entry;
  };

  /** The room's session, opened on first use and again after a discard. */
  const sessionFor = async (id: string): Promise<Entry> => {
    let pending = entries.get(id);
    if (!pending) {
      pending = open(id);
      entries.set(id, pending);
    }
    let entry: Entry;
    try {
      entry = await pending;
    } catch (failure) {
      if (entries.get(id) === pending) entries.delete(id);
      throw failure;
    }
    if (entry.session.closed) {
      if (entries.get(id) === pending) entries.delete(id);
      clearTimeout(entry.timer);
      return sessionFor(id);
    }
    touch(id, entry);
    return entry;
  };

  const waitForChange = async (entry: Entry, timeoutMs: number): Promise<Change> => {
    if (entry.changes.empty) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          entry.wake.delete(done);
          resolve();
        };
        const timer = setTimeout(done, timeoutMs);
        entry.wake.add(done);
      });
    }
    return entry.changes.take();
  };

  const call = async (name: string, args: Record<string, unknown>): Promise<CallToolResult> => {
    if (name === "create_room") {
      const id = newRoomId();
      const url = roomUrl(id);
      if (args.ops === undefined) return text({ url });
      const { session } = await sessionFor(id);
      const result = await runTool(session, "apply_ops", { ops: args.ops }, authorOf(id));
      if (!result.ok) return error(result.error);
      moveTo(id, "apply_ops", result.value);
      return text({ url, results: (result.value as { results: unknown }).results });
    }
    const { room: roomArg, ...rest } = args;
    if (roomArg !== undefined && typeof roomArg !== "string") {
      return error("room must be a room link or id");
    }
    const id = parseRoom(roomArg);
    const entry = await sessionFor(id);
    if (name === "wait_for_change") {
      const { timeoutMs = WAIT_DEFAULT_MS, ...extra } = rest;
      if (Object.keys(extra).length) return error("wait_for_change takes only room and timeoutMs");
      if (!Number.isSafeInteger(timeoutMs) || (timeoutMs as number) < 0) {
        return error("timeoutMs must be a non-negative integer");
      }
      const change = await waitForChange(entry, Math.min(timeoutMs as number, WAIT_MAX_MS));
      touch(id, entry);
      return text(change);
    }
    if (name === "set_presence") return setPresence(id, rest);
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) return error(`unknown tool "${name}"`);
    const result = await runTool(entry.session, name, rest, authorOf(id));
    if (!result.ok) return error(result.error);
    moveTo(id, name, result.value);
    const body = JSON.stringify(result.value);
    const bytes = new TextEncoder().encode(body).length;
    // A mutation has written by now and its result is small by design: never refuse it.
    if (tool.readOnly && bytes > MAX_TEXT_BYTES) {
      return error(
        `The result is ${Math.ceil(bytes / 1024)} KB, over the ${MAX_TEXT_BYTES / 1024} KB limit: narrow it with ids, bounds, or limit, or use the paint CLI with --out`,
      );
    }
    const content: CallToolResult["content"] = [];
    if (result.image) {
      content.push({
        type: "image",
        data: toBase64(result.image.bytes),
        mimeType: result.image.mimeType,
      });
    }
    content.push({ type: "text", text: body });
    return { content };
  };

  /** Moves the cursor and view to where a mutation worked; they stay put when it has no center. */
  const moveTo = (id: string, tool: string, value: unknown) => {
    const result = value as { affectedBounds?: Bounds | null; bounds?: Bounds | null };
    const at =
      tool === "apply_ops"
        ? center(result.affectedBounds)
        : tool === "import_archive"
          ? center(result.bounds)
          : undefined;
    if (!at) return;
    const look = lookOf(id);
    look.cursor = at;
    look.view = at;
    publish(id);
  };

  const setPresence = (id: string, args: Record<string, unknown>): CallToolResult => {
    const { name, color, cursor, status, ...extra } = args;
    if (Object.keys(extra).length) {
      return error("set_presence takes only room, name, color, cursor, and status");
    }
    const look = lookOf(id);
    const next = { ...look };
    if (name !== undefined) {
      const valid = typeof name === "string" && identityOf({ name, color: look.color })?.name;
      if (!valid) return error("name must not be blank");
      next.name = valid;
    }
    if (color !== undefined) {
      const index = personColor(color);
      if (index === undefined)
        return error(`color must be one of ${PERSON_COLOR_NAMES.join(", ")}`);
      next.color = index;
    }
    if (cursor === null) next.cursor = null;
    else if (cursor !== undefined) {
      const at = point(cursor);
      if (!at) return error(`cursor must be [x, y] within ±${MAX_COORD}, or null`);
      next.cursor = at;
      next.view = at;
    }
    if (status !== undefined) {
      if (status !== null && typeof status !== "string") {
        return error("status must be a string or null");
      }
      clearTimeout(look.chatTimer);
      delete next.chatTimer;
      delete next.chat;
      const chat = chatText(status);
      // A status shows for CHAT_MS; removing it stops the relay replaying it to later joiners.
      if (chat !== undefined) {
        next.chat = chat;
        next.chatTimer = setTimeout(() => {
          const current = lookOf(id);
          delete current.chat;
          delete current.chatTimer;
          publish(id);
        }, CHAT_MS);
      }
    }
    looks.set(id, next);
    publish(id);
    return text({
      name: next.name,
      color: colorName(next.color),
      cursor: next.cursor ?? null,
      status: next.chat ?? null,
    });
  };

  const server = new Server(
    { name: "paint", version: pkg.version },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler("tools/list", async () => ({ tools }));
  server.setRequestHandler("tools/call", async (request) => {
    const { name, arguments: args = {} } = request.params;
    try {
      return await call(name, args);
    } catch (failure) {
      if (failure instanceof Refusal) return error(failure.message);
      process.stderr.write(`paint mcp: ${name} failed\n`);
      return error("Unexpected error");
    }
  });
  const handle = serveStdio(() => server, {
    onerror: () => process.stderr.write("paint mcp: transport error\n"),
  });

  // On stdin close or SIGTERM, let the sessions that wrote finish sending, then close them all.
  await new Promise<void>((resolve) => {
    process.stdin.once("end", resolve);
    process.stdin.once("close", resolve);
    process.once("SIGTERM", resolve);
    process.once("SIGINT", resolve);
  });
  for (const look of looks.values()) clearTimeout(look.chatTimer);
  const all = await Promise.allSettled(entries.values());
  await Promise.all(
    all.map((settled) => {
      if (settled.status !== "fulfilled") return undefined;
      clearTimeout(settled.value.timer);
      for (const wake of settled.value.wake) wake();
      return settled.value.session.finish();
    }),
  );
  await handle.close();
}
