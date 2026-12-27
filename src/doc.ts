import * as Y from "yjs";
import { DEFAULT_BACKGROUND, PALETTE } from "./palette";
import { decodeSpans, FILL_WINDOW } from "./raster/fill";
import { isValidImageBytes, MAX_IMAGE_WORLD_SIDE } from "./raster/image";
import { shapeBounds } from "./raster/shape";
import { MAX_TEXT } from "./raster/text";

// The only module that reads or writes shapes (SPEC "Data model").

export const SCHEMA_VERSION = 1;

/** Points in one path (SPEC "Data model"); a longer stroke continues as a new shape. */
export const MAX_POINTS = 4096;
/** Widest and tallest a shape may be in a bounded document, in world px (128 tiles). */
export const MAX_EXTENT = 32_768;

/**
 * The public lobby's rules (SPEC "Public lobby"). Shapes past the data-model bounds are never read
 * and are deleted on arrival; above `maxShapes`, the lowest in stacking order are deleted. The
 * rules depend only on the document, so every client deletes the same ids.
 */
export type Limits = { maxShapes: number };

export const SHAPE_TYPES = [
  "path",
  "line",
  "rect",
  "ellipse",
  "text",
  "fill",
  "sticker",
  "image",
] as const;
export type ShapeType = (typeof SHAPE_TYPES)[number];

export const TEXT_FONTS = ["classic", "sans", "serif", "mono"] as const;
export type TextFont = (typeof TEXT_FONTS)[number];

/** Longest person or author name, in UTF-16 units. */
export const MAX_NAME = 32;

/** Who drew a shape, as they named themselves: voluntary disclosure, not authentication. */
export type Author = { name: string; agent?: true };

/** `value` as an author: the name trimmed and clamped, `agent` only when literally true. */
export function parseAuthor(value: unknown): Author | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { name, agent } = value as Record<string, unknown>;
  if (typeof name !== "string") return undefined;
  const trimmed = name.trim().slice(0, MAX_NAME);
  if (!trimmed) return undefined;
  return agent === true ? { name: trimmed, agent } : { name: trimmed };
}

export type Shape = {
  id: string;
  type: ShapeType;
  z: number;
  x: number;
  y: number;
  points?: number[];
  w?: number;
  h?: number;
  stroke?: number;
  fill?: number;
  width?: number;
  /** Line arrowheads: at the last point, or at both ends. */
  arrow?: "end" | "both";
  brush?: "pencil" | "brush" | "spray";
  tip?: "square" | "round" | "slash" | "backslash";
  size?: number;
  seed?: number;
  text?: string;
  scale?: number;
  /** Text font; omitted or `"classic"` uses the bundled bitmap font. */
  font?: TextFont;
  spans?: Uint8Array;
  /** Sticker: id of a bundled animation. */
  sticker?: string;
  /** Image: compressed inline WebP/JPEG/PNG bytes, written once at commit. */
  image?: Uint8Array;
  /** Who drew it, written once at commit; never in a bounded document. */
  by?: Author;
  /** Immune to canvas gestures (drag, marquee, eraser); stored only when true. */
  locked?: true;
  /** Shapes sharing this id select and move together; 1 to `MAX_GROUP` characters. */
  group?: string;
};

/** Longest group id, in UTF-16 units. */
export const MAX_GROUP = 64;

const isGroup = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_GROUP;

/**
 * `shapes` with each group id replaced by a fresh one shared by the same members, so copies form
 * their own groups instead of joining the originals'. A group with one member here is dropped.
 */
export function regroup<T extends { group?: string }>(shapes: readonly T[]): T[] {
  const members = new Map<string, number>();
  for (const { group } of shapes) if (group) members.set(group, (members.get(group) ?? 0) + 1);
  const fresh = new Map<string, string>();
  return shapes.map((shape) => {
    if (shape.group === undefined) return shape;
    if (members.get(shape.group) === 1) {
      const { group: _, ...rest } = shape;
      return rest as T;
    }
    const id = fresh.get(shape.group) ?? crypto.randomUUID();
    fresh.set(shape.group, id);
    return { ...shape, group: id };
  });
}

/** Fields supplied when adding a shape; `id` defaults to a random UUID and `z` to max + 1. */
export type NewShape = Omit<Shape, "id" | "z"> & { id?: string };

/**
 * Fields a patch may change; one set to `undefined` is removed, as a note's `fill` and `w` are when
 * it becomes plain text. `points`, `spans`, `image`, and `by` are written once at commit.
 * `locked: false` removes the key like `undefined`.
 */
export type ShapePatch = Partial<Pick<Shape, "z" | "x" | "y">> & {
  [K in Exclude<
    keyof Shape,
    "id" | "type" | "z" | "x" | "y" | "points" | "spans" | "image" | "by" | "locked"
  >]?: Shape[K] | undefined;
} & { locked?: boolean | undefined };

export type ShapeChange = {
  added: string[];
  changed: string[];
  removed: string[];
  /** Made by this client (an edit, undo, or redo) rather than applied from a peer. */
  local: boolean;
};

type ShapeMap = Y.Map<unknown>;

const KNOWN_TYPES: ReadonlySet<string> = new Set(SHAPE_TYPES);
export const SHAPE_KEYS = [
  "z",
  "x",
  "y",
  "points",
  "w",
  "h",
  "stroke",
  "fill",
  "width",
  "arrow",
  "brush",
  "tip",
  "size",
  "seed",
  "text",
  "scale",
  "font",
  "spans",
  "sticker",
  "image",
  "by",
  "locked",
  "group",
] as const;
const INTEGER_KEYS: ReadonlySet<string> = new Set(["z", "x", "y", "w", "h"]);
const KNOWN_SHAPE_FIELDS: ReadonlySet<string> = new Set(["type", ...SHAPE_KEYS]);
const ARROWS: ReadonlySet<string> = new Set(["end", "both"]);
const BRUSHES: ReadonlySet<string> = new Set(["pencil", "brush", "spray"]);
const TIPS: ReadonlySet<string> = new Set(["square", "round", "slash", "backslash"]);
const FONTS: ReadonlySet<string> = new Set(TEXT_FONTS);

export class PaintDoc {
  readonly ydoc: Y.Doc;
  readonly undoManager: Y.UndoManager;
  private readonly shapesMap: Y.Map<ShapeMap>;
  private readonly metaMap: Y.Map<number>;
  /** Transaction origin for this client's edits; the only origin the undo manager tracks. */
  private readonly origin = {};
  private readonly limits: Limits | undefined;
  private readonly limitsOrigin = {};
  /** Stamped as `by` on shapes this client adds without one, outside a bounded document. */
  author: Author | undefined;

  constructor(ydoc: Y.Doc = new Y.Doc(), limits?: Limits) {
    this.ydoc = ydoc;
    this.shapesMap = ydoc.getMap("shapes");
    this.metaMap = ydoc.getMap("meta");
    this.limits = limits;
    this.undoManager = new Y.UndoManager([this.shapesMap, this.metaMap], {
      trackedOrigins: new Set([this.origin]),
      captureTimeout: 0,
    });
    if (limits) {
      this.shapesMap.observeDeep((events) => {
        const ids = new Set<string>();
        for (const event of events) {
          if (event.target !== this.shapesMap) ids.add(event.path[0] as string);
          else for (const id of event.changes.keys.keys()) ids.add(id);
        }
        this.enforce(ids);
      });
      this.metaMap.observe(() => this.enforceBackground());
      this.enforce(this.shapesMap.keys());
      this.enforceBackground();
    }
  }

  /** Removes any background override in a bounded document (such as the public lobby). */
  private enforceBackground(): void {
    if (!this.metaMap.has("bg")) return;
    this.ydoc.transact(() => {
      this.metaMap.delete("bg");
    }, this.limitsOrigin);
  }

  /**
   * Deletes what breaks the limits, outside the undo stack so no one can undo it back: any entry
   * readers would skip, unknown types included, so no entry escapes the cap.
   */
  private enforce(ids: Iterable<string>): void {
    const { maxShapes } = this.limits as Limits;
    const doomed = new Set<string>();
    for (const id of ids) {
      const map = this.shapesMap.get(id);
      if (map !== undefined && !this.readable(map)) doomed.add(id);
    }
    if (this.shapesMap.size - doomed.size > maxShapes) {
      const shapes = this.shapes();
      const excess = shapes.length - maxShapes;
      for (let i = 0; i < excess; i++) doomed.add((shapes[i] as Shape).id);
    }
    if (doomed.size) {
      this.ydoc.transact(() => {
        for (const id of doomed) this.shapesMap.delete(id);
      }, this.limitsOrigin);
    }
  }

  /**
   * Runs `fn` as one transaction and one undo step. Helpers called inside join it. With `join`, the
   * step merges into the previous undo step instead.
   */
  batch(fn: () => void, join = false): void {
    // Written at the first edit rather than on construction, so opening a room sends nothing; its
    // own untracked transaction keeps undo from removing it.
    if (!this.metaMap.has("v")) this.ydoc.transact(() => this.metaMap.set("v", SCHEMA_VERSION));
    if (!join) return void this.ydoc.transact(fn, this.origin);
    this.undoManager.captureTimeout = Number.POSITIVE_INFINITY;
    try {
      this.ydoc.transact(fn, this.origin);
    } finally {
      this.undoManager.captureTimeout = 0;
    }
  }

  add(shape: NewShape): string {
    const id = shape.id ?? crypto.randomUUID();
    this.batch(() => {
      const map: ShapeMap = new Y.Map();
      map.set("type", shape.type);
      map.set("z", this.maxZ() + 1);
      for (const key of SHAPE_KEYS) {
        if (key === "z") continue;
        const value = key === "by" ? this.byline(shape.by) : shape[key];
        if (value !== undefined && (key !== "locked" || value === true)) {
          map.set(key, normalize(key, value));
        }
      }
      this.shapesMap.set(id, map);
    });
    return id;
  }

  /** Moves, restyles, or reorders a known shape. Fields not named in `fields` are untouched. */
  patch(id: string, fields: ShapePatch): void {
    const map = this.shapesMap.get(id);
    if (!map || !this.read(id, map)) return;
    this.batch(() => {
      for (const key of SHAPE_KEYS) {
        if (!(key in fields)) continue;
        const value = fields[key as keyof ShapePatch];
        if (value === undefined || (key === "locked" && value !== true)) map.delete(key);
        else if (map.get(key) !== value) map.set(key, normalize(key, value));
      }
    });
  }

  bringToFront(id: string): void {
    const map = this.shapesMap.get(id);
    if (!map || !this.read(id, map)) return;
    this.batch(() => {
      const top = this.maxZ(id);
      if ((map.get("z") as number) <= top) map.set("z", top + 1);
    });
  }

  sendToBack(id: string): void {
    const map = this.shapesMap.get(id);
    if (!map || !this.read(id, map)) return;
    this.batch(() => {
      const bottom = this.minZ(id);
      if ((map.get("z") as number) >= bottom) map.set("z", bottom - 1);
    });
  }

  remove(id: string): void {
    if (!this.shapesMap.has(id)) return;
    this.batch(() => this.shapesMap.delete(id));
  }

  get(id: string): Shape | undefined {
    const map = this.shapesMap.get(id);
    return map && this.read(id, map);
  }

  /** Known shapes in stacking order: `z` ascending, ties by id. */
  shapes(): Shape[] {
    const out: Shape[] = [];
    for (const [id, map] of this.shapesMap) {
      const shape = this.read(id, map);
      if (shape) out.push(shape);
    }
    return out.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /**
   * Calls `fn` once per transaction that touched shapes, local or remote. `added` and `changed`
   * list only shapes readers understand; `removed` lists every deleted id.
   */
  subscribe(fn: (change: ShapeChange) => void): () => void {
    const handler = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      const added = new Set<string>();
      const changed = new Set<string>();
      const removed = new Set<string>();
      for (const event of events) {
        if (event.target === this.shapesMap) {
          for (const [id, { action }] of event.changes.keys) {
            if (action === "delete") removed.add(id);
            else added.add(id);
          }
        } else {
          const id = event.path[0];
          if (typeof id === "string") changed.add(id);
        }
      }
      const known = (id: string) => {
        const map = this.shapesMap.get(id);
        return map !== undefined && this.readable(map);
      };
      const change: ShapeChange = {
        added: [...added].filter(known),
        changed: [...changed].filter((id) => !added.has(id) && known(id)),
        removed: [...removed].filter((id) => !this.shapesMap.has(id)),
        local: events[0]?.transaction.local ?? true,
      };
      if (change.added.length || change.changed.length || change.removed.length) fn(change);
    };
    this.shapesMap.observeDeep(handler);
    return () => this.shapesMap.unobserveDeep(handler);
  }

  /** Current canvas background palette index (defaults to White). */
  background(): number {
    if (this.limits) return DEFAULT_BACKGROUND;
    const bg = this.metaMap.get("bg");
    return isPaletteColor(bg) ? bg : DEFAULT_BACKGROUND;
  }

  /** Whether the document enforces `Limits` (the public lobby). */
  get bounded(): boolean {
    return this.limits !== undefined;
  }

  /** Whether this document allows changing the canvas background color. */
  canSetBackground(): boolean {
    return this.limits === undefined;
  }

  /** Sets the canvas background to palette index `color` as one undoable edit. */
  setBackground(color: number): void {
    if (this.limits || !isPaletteColor(color) || this.background() === color) return;
    this.batch(() => {
      if (color === DEFAULT_BACKGROUND) this.metaMap.delete("bg");
      else this.metaMap.set("bg", color);
    });
  }

  /** Calls `fn` whenever the effective canvas background color changes (local, remote, or undo). */
  onBackground(fn: (bg: number) => void): () => void {
    let last = this.background();
    const handler = () => {
      const next = this.background();
      if (next === last) return;
      last = next;
      fn(next);
    };
    this.metaMap.observe(handler);
    return () => this.metaMap.unobserve(handler);
  }

  undo(): void {
    this.undoManager.undo();
  }

  redo(): void {
    this.undoManager.redo();
  }

  destroy(): void {
    this.undoManager.destroy();
  }

  /** Whether readers understand the shape and, in a bounded document, it is within bounds. */
  private readable(map: ShapeMap): boolean {
    return isKnown(map) && (!this.limits || withinBounds(map));
  }

  private read(id: string, map: ShapeMap): Shape | undefined {
    if (!this.readable(map)) return undefined;
    const shape = readShape(id, map);
    if (this.limits) delete shape.by;
    return shape;
  }

  /** The `by` to store on a new shape: its own, else this client's; none when bounded. */
  private byline(by: Author | undefined): Author | undefined {
    return this.limits ? undefined : parseAuthor(by ?? this.author);
  }

  private maxZ(exclude?: string): number {
    let max = Number.NEGATIVE_INFINITY;
    for (const [id, map] of this.shapesMap) {
      const z = map instanceof Y.Map ? map.get("z") : undefined;
      if (id !== exclude && typeof z === "number" && z > max) max = z;
    }
    return max === Number.NEGATIVE_INFINITY ? 0 : max;
  }

  private minZ(exclude: string): number {
    let min = Number.POSITIVE_INFINITY;
    for (const [id, map] of this.shapesMap) {
      const z = map instanceof Y.Map ? map.get("z") : undefined;
      if (id !== exclude && typeof z === "number" && z < min) min = z;
    }
    return min === Number.POSITIVE_INFINITY ? 0 : min;
  }
}

function normalize(key: string, value: unknown): unknown {
  if (INTEGER_KEYS.has(key)) return Math.round(value as number);
  if (key === "points") return (value as number[]).map(Math.round);
  return value;
}

/** Whether readers understand the shape: a known type and numeric `z`, `x`, and `y`. */
function isKnown(map: ShapeMap): boolean {
  if (!(map instanceof Y.Map)) return false;
  const type = map.get("type");
  return (
    typeof type === "string" &&
    KNOWN_TYPES.has(type) &&
    typeof map.get("z") === "number" &&
    typeof map.get("x") === "number" &&
    typeof map.get("y") === "number"
  );
}

/** Fields a shape may carry: the known ones, and room for a few from newer clients. */
const MAX_FIELDS = 2 * SHAPE_KEYS.length;

/** Within the data-model bounds, checking sizes before reading anything that could be large. */
function withinBounds(map: ShapeMap): boolean {
  if (map.size > MAX_FIELDS) return false;
  const type = map.get("type");
  // The public lobby forbids image shapes outright (SPEC "Whiteboard extras" / "Public lobby").
  if (type === "image") return false;
  for (const [key, value] of map) if (!fieldFits(key, value, type)) return false;
  if (type === "fill") {
    const w = map.get("w");
    const h = map.get("h");
    const spans = map.get("spans");
    if (!fillSide(w) || !fillSide(h) || !(spans instanceof Uint8Array)) return false;
    // Per row: a count, then a gap and a length per run; one byte each below 128, two above.
    if (spans.length > h * (2 + 2 * w + Math.ceil(w / 128))) return false;
  }
  const bounds = shapeBounds(readShape("", map));
  return !bounds || (bounds.x1 - bounds.x0 <= MAX_EXTENT && bounds.y1 - bounds.y0 <= MAX_EXTENT);
}

const fillSide = (n: unknown): n is number =>
  typeof n === "number" && Number.isInteger(n) && n > 0 && n <= FILL_WINDOW;

/** Finite numbers, short strings, and arrays only where a known field holds one. */
function fieldFits(key: string, value: unknown, type: unknown): boolean {
  switch (typeof value) {
    case "number":
      return Number.isFinite(value);
    case "boolean":
      return true;
    case "string":
      return value.length <= MAX_TEXT;
    default:
      if (key === "points") {
        return (
          Array.isArray(value) && value.length <= 2 * MAX_POINTS && value.every(Number.isFinite)
        );
      }
      if (key === "spans") return type === "fill" && value instanceof Uint8Array;
      // Never written in a bounded document and never read there, but tolerated when small.
      if (key === "by") {
        if (value === null || typeof value !== "object") return false;
        const fields = Object.values(value);
        return (
          fields.length <= 2 &&
          fields.every((v) => v === true || (typeof v === "string" && v.length <= MAX_NAME))
        );
      }
      return key === "image" && type === "image" && isValidImageBytes(value);
  }
}

function readShape(id: string, map: ShapeMap): Shape {
  const shape: Record<string, unknown> = { id, type: map.get("type") };
  for (const key of SHAPE_KEYS) {
    const value = key === "by" ? parseAuthor(map.get(key)) : map.get(key);
    if (key === "locked") {
      if (value === true) shape.locked = true;
    } else if (key === "group") {
      if (isGroup(value)) shape.group = value;
    } else if (value !== undefined) shape[key] = value;
  }
  return shape as Shape;
}

const isPaletteColor = (n: unknown): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= 0 && n < PALETTE.length;

const isFiniteInt = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && Number.isInteger(n);

/**
 * Validates and normalizes a plain shape object (such as one decoded from an archive) against the
 * data-model schema and bounds. Returns undefined when any field is invalid or out of bounds.
 */
export function validateShape(raw: Record<string, unknown>): NewShape | undefined {
  const keys = Object.keys(raw);
  if (keys.length > MAX_FIELDS) return undefined;
  const type = raw.type;
  if (typeof type !== "string" || !KNOWN_TYPES.has(type)) return undefined;
  if (!isFiniteInt(raw.x) || !isFiniteInt(raw.y)) return undefined;

  const out: Record<string, unknown> = { type, x: raw.x, y: raw.y };
  for (const key of keys) {
    if (key === "type" || key === "id" || key === "z" || key === "x" || key === "y") continue;
    if (!KNOWN_SHAPE_FIELDS.has(key)) return undefined;
    const value = raw[key];
    if (value === undefined) continue;
    if (key === "by") {
      // Attribution never invalidates a shape: a malformed one is dropped.
      const by = parseAuthor(value);
      if (by) out.by = by;
      continue;
    }
    if (key === "locked") {
      // Like attribution, a malformed lock is dropped rather than invalidating the shape.
      if (value === true) out.locked = true;
      continue;
    }
    if (key === "group") {
      // Likewise a malformed group is dropped; the shape stays, ungrouped.
      if (isGroup(value)) out.group = value;
      continue;
    }
    if (!fieldFits(key, value, type)) return undefined;
    switch (key) {
      case "w":
      case "h":
        if (!isFiniteInt(value) || value <= 0) return undefined;
        break;
      case "stroke":
      case "fill":
        if (!isPaletteColor(value)) return undefined;
        break;
      case "width":
        if (!isFiniteInt(value) || value < 1 || value > 5) return undefined;
        break;
      case "size":
        if (!isFiniteInt(value) || value < 1 || value > 3) return undefined;
        break;
      case "scale":
        if (!isFiniteInt(value) || value < 1 || value > 4) return undefined;
        break;
      case "seed":
        if (!isFiniteInt(value)) return undefined;
        break;
      case "arrow":
        if (typeof value !== "string" || !ARROWS.has(value)) return undefined;
        break;
      case "brush":
        if (typeof value !== "string" || !BRUSHES.has(value)) return undefined;
        break;
      case "tip":
        if (typeof value !== "string" || !TIPS.has(value)) return undefined;
        break;
      case "font":
        if (typeof value !== "string" || !FONTS.has(value)) return undefined;
        break;
      case "text":
      case "sticker":
        if (typeof value !== "string") return undefined;
        break;
      case "points": {
        const pts = value;
        if (
          !Array.isArray(pts) ||
          pts.length < 2 ||
          pts.length % 2 !== 0 ||
          !pts.every(Number.isInteger)
        ) {
          return undefined;
        }
        break;
      }
      case "spans":
        if (!(value instanceof Uint8Array)) return undefined;
        break;
      case "image":
        if (!isValidImageBytes(value)) return undefined;
        break;
    }
    out[key] = value;
  }

  if (type === "fill") {
    const { w, h, spans } = out;
    if (!fillSide(w) || !fillSide(h) || !(spans instanceof Uint8Array)) return undefined;
    if (spans.length > h * (2 + 2 * w + Math.ceil(w / 128))) return undefined;
    const decoded = decodeSpans(spans, w, h);
    if (decoded.runs.length === 0) return undefined;
  }

  if (type === "image") {
    const { w, h, image } = out;
    if (
      !isFiniteInt(w) ||
      !isFiniteInt(h) ||
      w <= 0 ||
      h <= 0 ||
      w > MAX_IMAGE_WORLD_SIDE ||
      h > MAX_IMAGE_WORLD_SIDE ||
      !isValidImageBytes(image)
    ) {
      return undefined;
    }
  }

  const candidate = { id: "", z: 0, ...out } as Shape;
  const bounds = shapeBounds(candidate);
  if (bounds && (bounds.x1 - bounds.x0 > MAX_EXTENT || bounds.y1 - bounds.y0 > MAX_EXTENT)) {
    return undefined;
  }
  return out as NewShape;
}
