import {
  colorName,
  type Fail,
  fail,
  isFail,
  parseArgs,
  parseBounds,
  parseColor,
  parseIds,
} from "../agent/common";
import type { PngRenderer } from "../agent/render";
import { callTool, TOOLS, type Tool } from "../agent/tools";
import type { CommandView } from "../commands/core";
import { type Author, MAX_NAME, type PaintDoc } from "../doc";
import { type Bounds, unionBounds } from "../raster/shape";
import { DEFAULT_ZOOM, fitCamera, MAX_ZOOM, MIN_ZOOM } from "../render/camera";
import { type Identity, PERSON_COLORS } from "../sync/presence";

// The in-browser agent surface (SPEC "Agents"): `window.paint` and WebMCP over the tab's own
// document, view, selection, and identity.

/** What the adapter acts on; every getter is read when a call runs, so room switches follow. */
export type AgentHost = {
  doc(): PaintDoc;
  view: CommandView;
  getSelection(): readonly string[];
  /** Selects `ids`, switching to the select tool when there are any. */
  setSelection(ids: readonly string[]): void;
  getIdentity(): Identity;
  /** Applies to this session only; never saved. */
  setIdentity(identity: Identity): void;
  showMessage(text: string): void;
  renderPng: PngRenderer;
};

/** `window.paint` in a production build. */
export type PaintApi = {
  readonly v: 1;
  readonly tools: readonly Tool[];
  /** Shapes a call adds are by this tab's identity; `agent` marks them so even when it is not. */
  call(name: string, args?: unknown, options?: { agent?: boolean }): Promise<unknown>;
};

const empty = { type: "object", properties: {}, additionalProperties: false } as const;
const point = { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 };
const integer = { type: "integer" };
const colorInput = {
  anyOf: [{ type: "integer" }, { type: "string", description: "palette color name" }],
};

export const SESSION_TOOLS: readonly Tool[] = [
  {
    name: "get_view",
    readOnly: true,
    description:
      "The viewport: camera { x, y, zoom } (world point at the top-left corner; CSS px per world px), the visible world bounds, and size [w, h] in CSS px.",
    inputSchema: empty,
  },
  {
    name: "set_view",
    readOnly: false,
    description: [
      "Move the viewport, then return get_view. Pass one of: bounds to fit, ids to fit those shapes, center [x, y] with optional zoom (0.25-16), or nothing to fit every shape.",
      "Never changes the board or its undo history.",
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: {
        bounds: {
          type: "object",
          properties: { x0: integer, y0: integer, x1: integer, y1: integer },
          required: ["x0", "y0", "x1", "y1"],
          additionalProperties: false,
        },
        ids: { type: "array", items: { type: "string" } },
        center: point,
        zoom: { type: "number", minimum: MIN_ZOOM, maximum: MAX_ZOOM },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_selection",
    readOnly: true,
    description: "The selected shape ids.",
    inputSchema: empty,
  },
  {
    name: "set_selection",
    readOnly: false,
    description:
      "Select shapes by id (unknown ids are dropped) with the select tool; an empty list clears the selection. A locked shape is selected in its locked state: it cannot be dragged until unlocked. Ids are selected exactly as listed, without adding the rest of their groups: pass every member (from get_board with group) to select a whole group. Returns { ids }.",
    inputSchema: {
      type: "object",
      properties: { ids: { type: "array", items: { type: "string" } } },
      required: ["ids"],
      additionalProperties: false,
    },
  },
  {
    name: "get_identity",
    readOnly: true,
    description: "The name, color, and agent flag others see for this tab.",
    inputSchema: empty,
  },
  {
    name: "set_identity",
    readOnly: false,
    description: [
      `Set the name (1-${MAX_NAME} characters), color, and agent flag others see, for this session only. Returns the new identity.`,
      `color is one of ${PERSON_COLORS.map(colorName).join(", ")}. Set agent true when you are an agent in your own browser.`,
    ].join("\n"),
    inputSchema: {
      type: "object",
      properties: { name: { type: "string" }, color: colorInput, agent: { type: "boolean" } },
      additionalProperties: false,
    },
  },
];

/** Tools that return board content, which anyone with the link wrote. */
const UNTRUSTED = new Set(["get_board", "export_archive", "get_selection"]);
/** Tools WebMCP skips: a browser agent sees the viewport, and it is the user's tab. */
const WEBMCP_SKIP = new Set(["render_board", "set_identity"]);
/** Largest read-only result WebMCP returns, in UTF-8 bytes. */
export const MAX_WEBMCP_BYTES = 256 * 1024;

const countLabel = (n: number) => `${n} ${n === 1 ? "shape" : "shapes"}`;

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** The adapter: one dispatcher over the core and session tools. Failures reject with Error. */
export function createAgent(host: AgentHost): PaintApi {
  const getView = () => {
    const camera = host.view.getCamera();
    const [w, h] = host.view.getSize();
    const bounds: Bounds = {
      x0: Math.floor(camera.x),
      y0: Math.floor(camera.y),
      x1: Math.ceil(camera.x + w / camera.zoom),
      y1: Math.ceil(camera.y + h / camera.zoom),
    };
    return { camera: { ...camera }, bounds, size: [w, h] };
  };

  const identity = () => {
    const { name, color, agent } = host.getIdentity();
    return { name, color: colorName(color), agent: agent === true };
  };

  const session = (doc: PaintDoc, name: string, args: unknown): unknown | Fail | undefined => {
    switch (name) {
      case "get_view":
      case "get_selection":
      case "get_identity": {
        const a = parseArgs(args, [], name);
        if (isFail(a)) return a;
        if (name === "get_view") return getView();
        if (name === "get_identity") return identity();
        return { ids: host.getSelection().filter((id) => doc.get(id)) };
      }
      case "set_view": {
        const a = parseArgs(args, ["bounds", "ids", "center", "zoom"], name);
        if (isFail(a)) return a;
        const given = ["bounds", "ids", "center"].filter((key) => a[key] !== undefined);
        if (given.length > 1) return fail("set_view takes one of bounds, ids, or center");
        if (a.zoom !== undefined && a.center === undefined) return fail("zoom goes with center");
        const [w, h] = host.view.getSize();
        if (a.center !== undefined) {
          const c = a.center;
          const zoom = a.zoom ?? host.view.getCamera().zoom;
          if (
            !Array.isArray(c) ||
            c.length !== 2 ||
            !c.every((n) => typeof n === "number" && Number.isFinite(n))
          ) {
            return fail("center must be [x, y]");
          }
          if (typeof zoom !== "number" || !(zoom >= MIN_ZOOM && zoom <= MAX_ZOOM)) {
            return fail(`zoom must be a number from ${MIN_ZOOM} to ${MAX_ZOOM}`);
          }
          const [x, y] = c as [number, number];
          host.view.setCamera({ x: x - w / 2 / zoom, y: y - h / 2 / zoom, zoom });
          return getView();
        }
        let bounds: Bounds | Fail | undefined;
        if (a.bounds !== undefined) bounds = parseBounds(a.bounds, "bounds");
        else {
          const ids = a.ids === undefined ? undefined : parseIds(doc, a.ids, "ids");
          if (isFail(ids)) return ids;
          const wanted = ids && new Set(ids);
          bounds = unionBounds(doc.shapes().filter((s) => !wanted || wanted.has(s.id)));
          if (!bounds) return fail("nothing to fit: no shapes match");
        }
        if (isFail(bounds)) return bounds;
        host.view.setCamera(fitCamera(bounds, w, h, host.view.getDpr(), DEFAULT_ZOOM));
        return getView();
      }
      case "set_selection": {
        const a = parseArgs(args, ["ids"], name);
        if (isFail(a)) return a;
        const { ids } = a;
        if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) {
          return fail("ids must be an array of shape ids");
        }
        const live = [...new Set(ids)].filter((id) => doc.get(id));
        host.setSelection(live);
        return { ids: live };
      }
      case "set_identity": {
        const a = parseArgs(args, ["name", "color", "agent"], name);
        if (isFail(a)) return a;
        const next: Identity = { ...host.getIdentity() };
        if (a.name !== undefined) {
          const trimmed = typeof a.name === "string" ? a.name.trim() : "";
          if (!trimmed || trimmed.length > MAX_NAME) {
            return fail(`name must be 1-${MAX_NAME} characters`);
          }
          next.name = trimmed;
        }
        if (a.color !== undefined) {
          const color = parseColor(a.color);
          if (color === undefined || !PERSON_COLORS.includes(color)) {
            return fail(`color must be one of ${PERSON_COLORS.map(colorName).join(", ")}`);
          }
          next.color = color;
        }
        if (a.agent !== undefined) {
          if (typeof a.agent !== "boolean") return fail("agent must be true or false");
          if (a.agent) next.agent = true;
          else delete next.agent;
        }
        host.setIdentity(next);
        return identity();
      }
      default:
        return undefined;
    }
  };

  const call: PaintApi["call"] = async (name, args, options) => {
    const doc = host.doc();
    const own = session(doc, name, args);
    if (isFail(own)) throw new Error(own.error);
    if (own !== undefined) return own;
    const { name: who, agent } = host.getIdentity();
    const author: Author = agent || options?.agent ? { name: who, agent: true } : { name: who };
    const result = await callTool(doc, name, args, { renderPng: host.renderPng, author });
    if (!result.ok) throw new Error(result.error);
    if (result.image) {
      return { png: base64(result.image.bytes), ...(result.value as object) };
    }
    if (name === "apply_ops") {
      const { results } = result.value as { results: Record<string, unknown>[] };
      let n = 0;
      for (const r of results) n += Array.isArray(r.removed) ? r.removed.length : "id" in r ? 1 : 0;
      host.showMessage(n ? `Agent changed ${countLabel(n)}` : "Agent changed the board");
    } else if (name === "import_archive") {
      const { count } = result.value as { count: number };
      host.showMessage(`Agent imported ${countLabel(count)}`);
    }
    return result.value;
  };

  return { v: 1, tools: [...TOOLS, ...SESSION_TOOLS], call };
}

/** The subset of WebMCP's `document.modelContext` this adapter uses (a Chrome origin trial). */
type ModelContext = {
  registerTool(
    tool: {
      name: string;
      description: string;
      inputSchema: Record<string, unknown>;
      annotations: { readOnlyHint: boolean; untrustedContentHint: boolean };
      execute(input: unknown, options?: { signal?: AbortSignal }): Promise<string>;
    },
    options?: { signal?: AbortSignal },
  ): unknown;
};

/**
 * Registers the tools a delegate browser agent needs on WebMCP when `context` (normally
 * `document.modelContext`) has `registerTool`. Absent or rejecting, it does nothing, silently.
 */
export function registerWebMcp(api: PaintApi, context: unknown): void {
  const registerTool =
    typeof context === "object" && context !== null
      ? (context as Partial<ModelContext>).registerTool
      : undefined;
  if (typeof registerTool !== "function") return;
  for (const tool of api.tools) {
    if (WEBMCP_SKIP.has(tool.name)) continue;
    try {
      const pending = registerTool.call(context, {
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: {
          readOnlyHint: tool.readOnly,
          untrustedContentHint: UNTRUSTED.has(tool.name),
        },
        execute: async (input) => {
          const text = JSON.stringify(await api.call(tool.name, input ?? {}, { agent: true }));
          if (tool.readOnly && new TextEncoder().encode(text).byteLength > MAX_WEBMCP_BYTES) {
            throw new Error(
              `${tool.name}: the result is over ${MAX_WEBMCP_BYTES / 1024} KB; narrow it with bounds or ids, or page with offset and limit`,
            );
          }
          return text;
        },
      });
      Promise.resolve(pending).catch(() => {});
    } catch {
      // Registration is a progressive enhancement: failing it changes nothing.
    }
  }
}
