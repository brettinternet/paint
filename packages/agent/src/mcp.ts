import {
  type CallToolResult,
  type JSONObject,
  type JSONValue,
  Server,
  type Tool,
} from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { TOOLS } from "../../../src/agent/tools";
import { newRoomId } from "../../../src/room";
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

// `paint mcp`: the canonical tools over stdio, each with an optional room, plus create_room and
// wait_for_change. Sessions are kept per room. Logs go to stderr only.

/** Largest text result of a read-only tool. */
const MAX_TEXT_BYTES = 256 * 1024;
const SESSION_IDLE_MS = 10 * 60_000;
const WAIT_DEFAULT_MS = 30_000;
const WAIT_MAX_MS = 120_000;

const room = {
  type: "string",
  description: "room link or id; defaults to PAINT_ROOM",
};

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

const text = (value: unknown): CallToolResult => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
});
const error = (message: string): CallToolResult => ({
  content: [{ type: "text", text: message }],
  isError: true,
});

export async function serveMcp(): Promise<void> {
  const entries = new Map<string, Promise<Entry>>();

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
      const result = await runTool(session, "apply_ops", { ops: args.ops });
      if (!result.ok) return error(result.error);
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
    const tool = TOOLS.find((t) => t.name === name);
    if (!tool) return error(`unknown tool "${name}"`);
    const result = await runTool(entry.session, name, rest);
    if (!result.ok) return error(result.error);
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
