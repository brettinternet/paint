import * as Y from "yjs";

// The only module that reads or writes shapes (SPEC "Data model").

export const SCHEMA_VERSION = 1;

export const SHAPE_TYPES = ["path", "line", "rect", "ellipse", "text", "fill", "sticker"] as const;
export type ShapeType = (typeof SHAPE_TYPES)[number];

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
  spans?: Uint8Array;
  /** Sticker: id of a bundled animation. */
  sticker?: string;
};

/** Fields supplied when adding a shape; `id` defaults to a random UUID and `z` to max + 1. */
export type NewShape = Omit<Shape, "id" | "z"> & { id?: string };

/**
 * Fields a patch may change; one set to `undefined` is removed, as a note's `fill` and `w` are when
 * it becomes plain text. `points` and `spans` are written once at commit.
 */
export type ShapePatch = Partial<Pick<Shape, "z" | "x" | "y">> & {
  [K in Exclude<keyof Shape, "id" | "type" | "z" | "x" | "y" | "points" | "spans">]?:
    | Shape[K]
    | undefined;
};

export type ShapeChange = {
  added: string[];
  changed: string[];
  removed: string[];
  /** Made by this client (an edit, undo, or redo) rather than applied from a peer. */
  local: boolean;
};

type ShapeMap = Y.Map<unknown>;

const KNOWN_TYPES: ReadonlySet<string> = new Set(SHAPE_TYPES);
const SHAPE_KEYS = [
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
  "spans",
  "sticker",
] as const;
const INTEGER_KEYS: ReadonlySet<string> = new Set(["z", "x", "y", "w", "h"]);

export class PaintDoc {
  readonly ydoc: Y.Doc;
  readonly undoManager: Y.UndoManager;
  private readonly shapesMap: Y.Map<ShapeMap>;
  /** Transaction origin for this client's edits; the only origin the undo manager tracks. */
  private readonly origin = {};

  constructor(ydoc: Y.Doc = new Y.Doc()) {
    this.ydoc = ydoc;
    this.shapesMap = ydoc.getMap("shapes");
    const meta = ydoc.getMap<number>("meta");
    if (meta.get("v") === undefined) meta.set("v", SCHEMA_VERSION);
    this.undoManager = new Y.UndoManager(this.shapesMap, {
      trackedOrigins: new Set([this.origin]),
      captureTimeout: 0,
    });
  }

  /**
   * Runs `fn` as one transaction and one undo step. Helpers called inside join it. With `join`, the
   * step merges into the previous undo step instead.
   */
  batch(fn: () => void, join = false): void {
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
        const value = shape[key];
        if (value !== undefined) map.set(key, normalize(key, value));
      }
      this.shapesMap.set(id, map);
    });
    return id;
  }

  /** Moves, restyles, or reorders a known shape. Fields not named in `fields` are untouched. */
  patch(id: string, fields: ShapePatch): void {
    const map = this.shapesMap.get(id);
    if (!map || !readShape(id, map)) return;
    this.batch(() => {
      for (const key of SHAPE_KEYS) {
        if (!(key in fields)) continue;
        const value = fields[key as keyof ShapePatch];
        if (value === undefined) map.delete(key);
        else if (map.get(key) !== value) map.set(key, normalize(key, value));
      }
    });
  }

  bringToFront(id: string): void {
    const map = this.shapesMap.get(id);
    if (!map || !readShape(id, map)) return;
    this.batch(() => {
      const top = this.maxZ(id);
      if ((map.get("z") as number) <= top) map.set("z", top + 1);
    });
  }

  remove(id: string): void {
    if (!this.shapesMap.has(id)) return;
    this.batch(() => this.shapesMap.delete(id));
  }

  get(id: string): Shape | undefined {
    const map = this.shapesMap.get(id);
    return map && readShape(id, map);
  }

  /** Known shapes in stacking order: `z` ascending, ties by id. */
  shapes(): Shape[] {
    const out: Shape[] = [];
    for (const [id, map] of this.shapesMap) {
      const shape = readShape(id, map);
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
        return map !== undefined && isKnown(map);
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

  undo(): void {
    this.undoManager.undo();
  }

  redo(): void {
    this.undoManager.redo();
  }

  destroy(): void {
    this.undoManager.destroy();
  }

  private maxZ(exclude?: string): number {
    let max = Number.NEGATIVE_INFINITY;
    for (const [id, map] of this.shapesMap) {
      const z = map.get("z");
      if (id !== exclude && typeof z === "number" && z > max) max = z;
    }
    return max === Number.NEGATIVE_INFINITY ? 0 : max;
  }
}

function normalize(key: string, value: unknown): unknown {
  if (INTEGER_KEYS.has(key)) return Math.round(value as number);
  if (key === "points") return (value as number[]).map(Math.round);
  return value;
}

/** Whether readers understand the shape: a known type and numeric `z`, `x`, and `y`. */
function isKnown(map: ShapeMap): boolean {
  const type = map.get("type");
  return (
    typeof type === "string" &&
    KNOWN_TYPES.has(type) &&
    typeof map.get("z") === "number" &&
    typeof map.get("x") === "number" &&
    typeof map.get("y") === "number"
  );
}

function readShape(id: string, map: ShapeMap): Shape | undefined {
  if (!isKnown(map)) return undefined;
  const shape: Record<string, unknown> = { id, type: map.get("type") };
  for (const key of SHAPE_KEYS) {
    const value = map.get(key);
    if (value !== undefined) shape[key] = value;
  }
  return shape as Shape;
}
