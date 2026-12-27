import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as Y from "yjs";
import { PaintDoc } from "../../../src/doc";
import { newRoomId } from "../../../src/room";
import { CHAT_MS } from "../../../src/sync/presence";
import { openRelay, RelayError, relayKeys } from "../../../src/sync/relay";
import {
  idOf,
  type LocalRelay,
  lines,
  logHead,
  paint,
  spawnPaint,
  startRelay,
  watchPresence,
} from "./helpers";

let relay: LocalRelay;
beforeAll(async () => {
  relay = await startRelay();
});
afterAll(() => relay?.stop());

type Content = { type: string; text?: string; data?: string; mimeType?: string };
type ToolCall = { content: Content[]; isError?: boolean };

/** A raw JSON-RPC client for `paint mcp` over stdio, as a 2025-era MCP client speaks it. */
async function connect(env: Record<string, string> = {}) {
  const proc = spawnPaint(relay, ["mcp"], env);
  const next = lines(proc.stdout);
  const waiting = new Map<number, (message: { result?: unknown; error?: unknown }) => void>();
  let id = 0;
  void (async () => {
    for (;;) {
      const message = JSON.parse(await next().catch(() => "null"));
      if (message === null) return;
      waiting.get(message.id)?.(message);
    }
  })();
  const send = (message: object) => proc.stdin.write(`${JSON.stringify(message)}\n`);
  const request = (method: string, params: object): Promise<unknown> => {
    const current = ++id;
    send({ jsonrpc: "2.0", id: current, method, params });
    return new Promise((resolve, reject) => {
      waiting.set(current, (message) =>
        message.error ? reject(new Error(JSON.stringify(message.error))) : resolve(message.result),
      );
    });
  };
  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "0" },
  });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  return {
    proc,
    request,
    call: (name: string, args: object = {}) =>
      request("tools/call", { name, arguments: args }) as Promise<ToolCall>,
    async close() {
      proc.stdin.end();
      return proc.exited;
    },
  };
}

const value = (result: ToolCall) => {
  expect(result.isError).toBeFalsy();
  return JSON.parse(result.content.at(-1)?.text as string);
};
const box = (x: number) => ({ op: "add", shape: { type: "rect", x, y: 0, w: 20, h: 20 } });

describe("paint mcp", () => {
  test("lists the canonical tools plus create_room and wait_for_change", async () => {
    const mcp = await connect();
    const { tools } = (await mcp.request("tools/list", {})) as {
      tools: { name: string; inputSchema: { properties: object }; annotations: object }[];
    };
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "apply_ops",
        "create_room",
        "export_archive",
        "get_board",
        "import_archive",
        "redo",
        "render_board",
        "set_presence",
        "undo",
        "wait_for_change",
      ].sort(),
    );
    const get = tools.find((t) => t.name === "get_board");
    expect(get?.inputSchema.properties).toHaveProperty("room");
    expect(get?.annotations).toEqual({ readOnlyHint: true });
    expect(tools.find((t) => t.name === "apply_ops")?.annotations).toEqual({
      readOnlyHint: false,
    });
    expect(await mcp.close()).toBe(0);
  });

  test("reads append nothing; writes are stored; render returns an image; errors are isError", async () => {
    const id = idOf(
      JSON.parse((await paint(relay, ["new", "--ops", "-"], { stdin: "[]" })).stdout).url,
    );
    await paint(relay, ["apply", id], { stdin: JSON.stringify([box(0)]) });
    const head = await logHead(relay, id);

    // PAINT_ROOM is the default room.
    const mcp = await connect({ PAINT_ROOM: id });
    expect(value(await mcp.call("get_board")).shapes).toHaveLength(1);
    expect(value(await mcp.call("export_archive", { format: "json" })).format).toBe("json");
    expect(await logHead(relay, id)).toBe(head);

    const applied = value(await mcp.call("apply_ops", { ops: [box(40)] }));
    expect(applied.results).toHaveLength(1);
    // Stored before the result: another process sees it at once.
    const seen = JSON.parse((await paint(relay, ["inspect", id])).stdout);
    expect(seen.shapes.map((s: { by: unknown }) => s.by)).toEqual(
      Array(2).fill({ name: "Agent", agent: true }),
    );
    expect(value(await mcp.call("get_board")).shapes).toHaveLength(2);
    const [first] = value(await mcp.call("get_board")).shapes as { id: string }[];
    value(
      await mcp.call("apply_ops", {
        ops: [{ op: "patch", target: first?.id, set: { locked: true, group: "g" } }],
      }),
    );
    expect(value(await mcp.call("get_board", { locked: true })).shapes).toMatchObject([
      { id: first?.id, locked: true },
    ]);
    expect(value(await mcp.call("get_board", { group: "g" })).shapes).toMatchObject([
      { id: first?.id, group: "g" },
    ]);

    const render = await mcp.call("render_board", { scale: 1 });
    expect(render.isError).toBeFalsy();
    const [image, meta] = render.content as [Content, Content];
    expect(image).toMatchObject({ type: "image", mimeType: "image/png" });
    expect(atob(image.data as string).slice(1, 4)).toBe("PNG");
    expect(JSON.parse(meta.text as string)).toMatchObject({ scale: 1 });

    const bad = await mcp.call("apply_ops", { ops: [{ op: "nope" }] });
    expect(bad.isError).toBe(true);
    expect((await mcp.call("get_board", { room: "public" })).isError).toBe(true);
    expect(await mcp.close()).toBe(0);

    const roomless = await connect();
    const refused = await roomless.call("get_board");
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toContain("PAINT_ROOM");
    expect(await roomless.close()).toBe(0);
  });

  test("refuses a read-only result over 256 KB, never a mutation's", async () => {
    const mcp = await connect();
    const { url } = value(await mcp.call("create_room"));
    const ops = Array.from({ length: 500 }, (_, i) => ({
      op: "add",
      shape: { type: "text", x: 0, y: i * 20, text: "w".repeat(600) },
    }));
    expect(value(await mcp.call("apply_ops", { room: url, ops })).results).toHaveLength(500);
    const big = await mcp.call("get_board", { room: url, detail: "full", limit: 500 });
    expect(big.isError).toBe(true);
    expect(big.content[0]?.text).toContain("narrow it with ids, bounds, or limit");
    expect(value(await mcp.call("get_board", { room: url, limit: 10 })).shapes).toHaveLength(10);
    expect(await mcp.close()).toBe(0);
  });

  test("create_room and wait_for_change on shape and background edits", async () => {
    const mcp = await connect();
    const created = value(await mcp.call("create_room", { ops: [box(0)] }));
    expect(created.url).toContain("#room=");
    const room = created.url;
    expect(value(await mcp.call("get_board", { room })).shapes).toHaveLength(1);

    const empty = value(await mcp.call("wait_for_change", { room, timeoutMs: 100 }));
    expect(empty).toEqual({ added: [], changed: [], removed: [] });

    const waiting = mcp.call("wait_for_change", { room, timeoutMs: 60_000 });
    const applied = await paint(relay, ["apply", room], { stdin: JSON.stringify([box(50)]) });
    const [{ id: shape }] = JSON.parse(applied.stdout).results;
    expect(value(await waiting)).toEqual({ added: [shape], changed: [], removed: [] });

    const background = mcp.call("wait_for_change", { room, timeoutMs: 60_000 });
    const ops = [{ op: "set_background", color: "Teal" }];
    await paint(relay, ["apply", room], { stdin: JSON.stringify(ops) });
    expect(value(await background)).toEqual({
      added: [],
      changed: [],
      removed: [],
      background: true,
    });
    expect(await mcp.close()).toBe(0);
  });

  test("a room_full write is reported as not stored; the next read shows the relay's state", async () => {
    const id = newRoomId();
    const mcp = await connect({ PAINT_ROOM: id });
    expect(value(await mcp.call("get_board")).total).toBe(0);

    // Another actor fills the room with pictures, finer and finer until nothing fits. (A writing
    // session would compact meanwhile and free some room again.)
    let stored = 0;
    for (const size of [190_000, 16_000, 1000, 100]) stored += await fill(id, size);

    const full = await mcp.call("apply_ops", {
      ops: [{ op: "add", shape: { type: "text", x: 0, y: 0, text: "x".repeat(2000) } }],
    });
    expect(full.isError).toBe(true);
    expect(full.content[0]?.text).toBe("Not stored: the room is full");
    const board = value(await mcp.call("get_board", { limit: 500 }));
    expect(board.total).toBe(stored);
    expect(board.shapes.some((s: { type: string }) => s.type === "text")).toBe(false);
    expect(await mcp.close()).toBe(0);
  });
});

describe("paint mcp presence", () => {
  type Bounds = { x0: number; y0: number; x1: number; y1: number };
  const center = (b: Bounds): [number, number] => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];

  test("shows the agent at its last edit, with set_presence and a status that expires", async () => {
    const id = newRoomId();
    const watch = await watchPresence(relay, id);
    const mcp = await connect({
      PAINT_ROOM: id,
      PAINT_AGENT_NAME: "  Claude  ",
      PAINT_AGENT_COLOR: "teal",
    });
    expect(value(await mcp.call("get_board")).total).toBe(0);
    const [agent] = await watch.until((people) => people.length === 1);
    expect(agent).toEqual({ name: "Claude", color: 5, agent: true });

    const applied = value(await mcp.call("apply_ops", { ops: [box(100)] }));
    expect(value(await mcp.call("get_board")).shapes[0].by).toEqual({
      name: "Claude",
      agent: true,
    });
    const edit = center(applied.affectedBounds);
    await watch.until(([p]) => p?.cursor?.[0] === edit[0] && p?.cursor?.[1] === edit[1]);

    const archive = value(await mcp.call("export_archive", { format: "json" })).data;
    const imported = value(
      await mcp.call("import_archive", { data: archive, at: { x: 900, y: 700 } }),
    );
    const pasted = center(imported.bounds);
    expect(pasted).not.toEqual(edit);
    const [moved] = await watch.until(([p]) => p?.cursor?.[0] === pasted[0]);
    expect(moved).toMatchObject({ cursor: pasted, view: pasted });

    // No center: a background-only batch, undo, and a shape past the range a cursor can show.
    value(await mcp.call("apply_ops", { ops: [{ op: "set_background", color: "Yellow" }] }));
    value(await mcp.call("undo"));
    value(await mcp.call("apply_ops", { ops: [box(3_000_000)] }));
    expect(value(await mcp.call("set_presence", { status: "thinking" }))).toEqual({
      name: "Claude",
      color: "Teal",
      cursor: pasted,
      status: "thinking",
    });
    const [status] = await watch.until(([p]) => p?.chat === "thinking");
    expect(status?.cursor).toEqual(pasted);

    // Gone from the stored payload after CHAT_MS: a later joiner never sees it.
    await watch.until(([p]) => p !== undefined && p.chat === undefined, CHAT_MS + 3000);
    const late = await watchPresence(relay, id);
    const [replayed] = await late.until((people) => people.length === 1);
    expect(replayed?.chat).toBeUndefined();
    late.close();

    const set = await mcp.call("set_presence", { name: "Bot", color: "Red", cursor: [7, 8] });
    expect(value(set)).toEqual({ name: "Bot", color: "Red", cursor: [7, 8], status: null });
    await watch.until(([p]) => p?.name === "Bot" && p.color === 10 && p.cursor?.[0] === 7);
    expect((await mcp.call("set_presence", { color: "Black" })).isError).toBe(true);
    expect((await mcp.call("set_presence", { cursor: [0, 1e9] })).isError).toBe(true);

    expect(await mcp.close()).toBe(0);
    await watch.until((people) => people.length === 0);
    watch.close();
  });
});

/** Adds `size`-byte pictures to room `id` as another actor until the relay is full. */
async function fill(id: string, size: number): Promise<number> {
  const keys = await relayKeys(id);
  const ydoc = new Y.Doc();
  const client = await openRelay({
    url: `${relay.url}/room/${keys.name}`,
    keys,
    doc: ydoc,
    compactAt: { entries: 1e9, bytes: 1e12 },
  });
  await client.ready;
  const doc = new PaintDoc(ydoc);
  let added = 0;
  try {
    for (;;) {
      const image = new Uint8Array(size).fill(7);
      image.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
      doc.add({ type: "image", x: 0, y: 0, w: 10, h: 10, image });
      try {
        await client.flush();
      } catch (error) {
        if (error instanceof RelayError && error.message === "room_full") return added;
        throw error;
      }
      added++;
    }
  } finally {
    client.close();
  }
}
