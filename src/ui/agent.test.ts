import { describe, expect, spyOn, test } from "bun:test";
import { PaintDoc } from "../doc";
import type { Camera } from "../render/camera";
import type { Identity } from "../sync/presence";
import {
  type AgentHost,
  createAgent,
  MAX_WEBMCP_BYTES,
  type PaintApi,
  registerWebMcp,
} from "./agent";

/** A host over plain values: one document per "room", a view, a selection, and an identity. */
function setup() {
  const state = {
    doc: new PaintDoc(),
    camera: { x: 0, y: 0, zoom: 1 } as Camera,
    selection: [] as readonly string[],
    tool: "pencil",
    identity: { name: "Ada", color: 4 } as Identity,
    messages: [] as string[],
  };
  const host: AgentHost = {
    doc: () => state.doc,
    view: {
      getCamera: () => state.camera,
      setCamera: (camera) => {
        state.camera = camera;
      },
      getSize: () => [800, 600],
      getDpr: () => 1,
    },
    getSelection: () => state.selection,
    setSelection: (ids) => {
      state.selection = ids;
      if (ids.length) state.tool = "select";
    },
    getIdentity: () => state.identity,
    setIdentity: (identity) => {
      state.identity = identity;
    },
    showMessage: (text) => state.messages.push(text),
    renderPng: async () => ({ png: new Uint8Array([1, 2, 3]), approximate: [] }),
  };
  return { state, paint: createAgent(host) };
}

const diagram = {
  ops: [
    { op: "add", ref: "a", shape: { type: "rect", x: 0, y: 0, w: 40, h: 20 } },
    { op: "add", ref: "b", shape: { type: "ellipse", x: 100, y: 0, w: 40, h: 20 } },
    { op: "connect", from: "a", to: "b" },
  ],
};

describe("window.paint", () => {
  test("exposes v, tools, and call; follows the current room; rejects with the tool's error", async () => {
    const { state, paint } = setup();
    expect(Object.keys(paint).sort()).toEqual(["call", "tools", "v"]);
    expect(paint.v).toBe(1);
    expect(paint.tools.map((t) => t.name)).toEqual([
      "get_board",
      "render_board",
      "apply_ops",
      "import_archive",
      "export_archive",
      "undo",
      "redo",
      "get_view",
      "set_view",
      "get_selection",
      "set_selection",
      "get_identity",
      "set_identity",
    ]);

    await paint.call("apply_ops", diagram);
    expect(state.doc.shapes().map((s) => s.by)).toEqual(Array(3).fill({ name: "Ada" }));
    const first = state.doc;
    expect(((await paint.call("get_board")) as { total: number }).total).toBe(3);
    state.doc = new PaintDoc();
    expect(((await paint.call("get_board")) as { total: number }).total).toBe(0);
    expect(first.shapes()).toHaveLength(3);

    await expect(paint.call("apply_ops", { ops: [{ op: "nope" }] })).rejects.toThrow(/^op 0: /);
    await expect(paint.call("nope")).rejects.toThrow('unknown tool "nope"');
    await expect(paint.call("get_view", { x: 1 })).rejects.toThrow('unknown field "x"');

    const png = (await paint.call("apply_ops", diagram).then(() => paint.call("render_board"))) as {
      png: string;
      approximate: string[];
    };
    expect(png.png).toBe(btoa("\x01\x02\x03"));
    expect(png.approximate).toEqual([]);
  });

  test("apply_ops is one undo step with one message; session tools leave history alone; the lobby refuses set_background", async () => {
    const { state, paint } = setup();
    const { doc } = state;
    await paint.call("apply_ops", diagram);
    expect(state.messages).toEqual(["Agent changed 3 shapes"]);
    expect(doc.shapes()).toHaveLength(3);

    const undoDepth = () => doc.undoManager.undoStack.length;
    const depth = undoDepth();
    const ids = doc.shapes().map((s) => s.id);
    const view = (await paint.call("set_view", { ids: [ids[0]] })) as {
      camera: Camera;
      bounds: { x0: number; x1: number };
    };
    expect(view.camera.zoom).toBe(2);
    expect(view.bounds.x0).toBeLessThanOrEqual(0);
    expect(await paint.call("set_view", { center: [500, 500], zoom: 4 })).toMatchObject({
      camera: { x: 400, y: 425, zoom: 4 },
    });
    expect(await paint.call("set_selection", { ids: [ids[1], "missing"] })).toEqual({
      ids: [ids[1]],
    });
    expect(state.tool).toBe("select");
    expect(await paint.call("get_selection")).toEqual({ ids: [ids[1]] });
    expect(await paint.call("set_identity", { name: " Bot ", color: "Red", agent: true })).toEqual({
      name: "Bot",
      color: "Red",
      agent: true,
    });
    expect(state.identity).toEqual({ name: "Bot", color: 10, agent: true });
    await expect(paint.call("set_identity", { color: "Black" })).rejects.toThrow("color must be");
    expect(undoDepth()).toBe(depth);

    expect(await paint.call("undo")).toEqual({ done: true });
    expect(doc.shapes()).toHaveLength(0);
    expect(await paint.call("redo")).toEqual({ done: true });
    expect(doc.shapes()).toHaveLength(3);

    state.doc = new PaintDoc(undefined, { maxShapes: 10 });
    await expect(
      paint.call("apply_ops", { ops: [{ op: "set_background", color: "Red" }] }),
    ).rejects.toThrow("background is locked");
  });
});

describe("WebMCP", () => {
  type Registered = {
    name: string;
    annotations: { readOnlyHint: boolean; untrustedContentHint: boolean };
    execute(input: unknown): Promise<string>;
  };

  test("registers every tool but render_board and set_identity, executing through call", async () => {
    const { state, paint } = setup();
    const tools: Registered[] = [];
    registerWebMcp(paint, { registerTool: async (tool: Registered) => void tools.push(tool) });
    expect(tools.map((t) => t.name)).toEqual(
      paint.tools.map((t) => t.name).filter((n) => n !== "render_board" && n !== "set_identity"),
    );
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get("get_board")?.annotations).toEqual({
      readOnlyHint: true,
      untrustedContentHint: true,
    });
    expect(byName.get("apply_ops")?.annotations.readOnlyHint).toBe(false);

    await byName.get("apply_ops")?.execute(diagram);
    expect(state.doc.shapes().map((s) => s.by)).toEqual(
      Array(3).fill({ name: "Ada", agent: true }),
    );
    expect(JSON.parse((await byName.get("get_board")?.execute({})) ?? "")).toMatchObject({
      total: 3,
    });
    const frame = state.doc.shapes()[0]?.id;
    await byName.get("apply_ops")?.execute({
      ops: [{ op: "patch", target: frame, set: { locked: true } }],
    });
    expect(
      JSON.parse((await byName.get("get_board")?.execute({ locked: true })) ?? ""),
    ).toMatchObject({ total: 1, shapes: [{ id: frame, locked: true }] });
    expect(await paint.call("set_selection", { ids: [frame] })).toEqual({ ids: [frame] });

    // Grouping over WebMCP; set_selection takes ids exactly, never widening to the whole group.
    const second = state.doc.shapes()[1]?.id as string;
    await byName.get("apply_ops")?.execute({
      ops: [
        { op: "patch", target: frame, set: { locked: null, group: "g" } },
        { op: "patch", target: second, set: { group: "g" } },
      ],
    });
    expect(
      JSON.parse((await byName.get("get_board")?.execute({ group: "g" })) ?? ""),
    ).toMatchObject({
      total: 2,
      shapes: [
        { id: frame, group: "g" },
        { id: second, group: "g" },
      ],
    });
    expect(await paint.call("set_selection", { ids: [second] })).toEqual({ ids: [second] });
    expect(state.selection).toEqual([second]);
    await expect(byName.get("get_view")?.execute({ nope: 1 }) as Promise<string>).rejects.toThrow(
      'unknown field "nope"',
    );
  });

  test("refuses an oversized read-only result with guidance, never a mutating one", async () => {
    const big = "x".repeat(MAX_WEBMCP_BYTES);
    const api: PaintApi = {
      v: 1,
      tools: setup().paint.tools,
      call: async () => ({ data: big }),
    };
    const tools: Registered[] = [];
    registerWebMcp(api, { registerTool: (tool: Registered) => void tools.push(tool) });
    const tool = (name: string) => tools.find((t) => t.name === name) as Registered;
    await expect(tool("export_archive").execute({})).rejects.toThrow(
      /narrow it with bounds or ids/,
    );
    expect((await tool("import_archive").execute({})).length).toBeGreaterThan(MAX_WEBMCP_BYTES);
  });

  test("absent, throwing, or rejecting registration is silent", async () => {
    const { paint } = setup();
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      spyOn(console, m),
    );
    for (const context of [undefined, null, {}, { registerTool: 1 }]) {
      registerWebMcp(paint, context);
    }
    registerWebMcp(paint, {
      registerTool: () => {
        throw new Error("no");
      },
    });
    registerWebMcp(paint, { registerTool: () => Promise.reject(new Error("no")) });
    await Bun.sleep(1);
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});
