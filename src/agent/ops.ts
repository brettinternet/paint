import {
  type Author,
  MAX_GROUP,
  MAX_POINTS,
  type NewShape,
  type PaintDoc,
  type Shape,
  type ShapePatch,
  type ShapeType,
  TEXT_FONTS,
  validateShape,
} from "../doc";
import { type Bounds, shapeBounds } from "../raster/shape";
import { getSticker } from "../raster/stickers";
import { MAX_TEXT } from "../raster/text";
import {
  type Args,
  COLOR_ERROR,
  type Fail,
  isInt,
  isRecord,
  parseColor,
  unite,
  unknownField,
} from "./common";

export const MAX_OPS = 500;

/** Fields `add` accepts after `type`, `x`, and `y`. `fill` and `image` shapes enter by archive. */
const ADD_FIELDS = {
  path: ["points", "stroke", "brush", "tip", "size", "seed", "locked", "group"],
  line: ["points", "stroke", "width", "arrow", "locked", "group"],
  rect: ["w", "h", "stroke", "fill", "width", "locked", "group"],
  ellipse: ["w", "h", "stroke", "fill", "width", "locked", "group"],
  text: ["text", "stroke", "fill", "w", "scale", "font", "anchor", "locked", "group"],
  sticker: ["sticker", "scale", "locked", "group"],
} as const satisfies Partial<Record<ShapeType, readonly string[]>>;
type AddType = keyof typeof ADD_FIELDS;

/** Fields `patch` may set per type; `type`, `points`, `spans`, and `image` are written once. */
const PATCH_FIELDS: Record<ShapeType, readonly string[]> = {
  path: ["x", "y", "stroke", "brush", "tip", "size", "seed", "locked", "group"],
  line: ["x", "y", "stroke", "width", "arrow", "locked", "group"],
  rect: ["x", "y", "w", "h", "stroke", "fill", "width", "locked", "group"],
  ellipse: ["x", "y", "w", "h", "stroke", "fill", "width", "locked", "group"],
  text: ["x", "y", "text", "stroke", "fill", "w", "scale", "font", "locked", "group"],
  sticker: ["x", "y", "sticker", "scale", "locked", "group"],
  fill: ["x", "y", "fill", "locked", "group"],
  image: ["x", "y", "w", "h", "locked", "group"],
};
const WRITE_ONCE: ReadonlySet<string> = new Set(["id", "type", "z", "points", "spans", "image"]);

const ENUMS: Record<string, readonly string[]> = {
  brush: ["pencil", "brush", "spray"],
  tip: ["square", "round", "slash", "backslash"],
  font: TEXT_FONTS,
};
const RANGES: Record<string, readonly [number, number]> = {
  width: [1, 5],
  size: [1, 3],
  scale: [1, 4],
};

/**
 * A field value in storage form (a color as its index; `arrow: "none"` and `locked: false` as
 * absent), or an error.
 */
function parseField(key: string, value: unknown): { value: unknown } | string {
  switch (key) {
    case "x":
    case "y":
    case "seed":
      return isInt(value) ? { value } : "must be an integer";
    case "w":
    case "h":
      return isInt(value) && value > 0 ? { value } : "must be a positive integer";
    case "stroke":
    case "fill": {
      const color = parseColor(value);
      return color === undefined ? COLOR_ERROR : { value: color };
    }
    case "width":
    case "size":
    case "scale": {
      const [min, max] = RANGES[key] as readonly [number, number];
      return isInt(value) && value >= min && value <= max
        ? { value }
        : `must be an integer from ${min} to ${max}`;
    }
    case "arrow":
      if (value === "none") return { value: undefined };
      return value === "end" || value === "both" ? { value } : 'must be "none", "end", or "both"';
    case "brush":
    case "tip":
    case "font": {
      const options = ENUMS[key] as readonly string[];
      return typeof value === "string" && options.includes(value)
        ? { value }
        : `must be one of ${options.map((o) => `"${o}"`).join(", ")}`;
    }
    case "text":
      return typeof value === "string" && value.length <= MAX_TEXT
        ? { value }
        : `must be a string of at most ${MAX_TEXT} characters`;
    case "sticker":
      return getSticker(value) ? { value } : "must be a sticker id listed by get_board";
    case "locked":
      if (value === false) return { value: undefined };
      return value === true ? { value } : "must be true or false";
    case "group":
      return typeof value === "string" && value.length > 0 && value.length <= MAX_GROUP
        ? { value }
        : `must be a non-empty string of at most ${MAX_GROUP} characters`;
    case "points":
      return Array.isArray(value) && value.every(isInt)
        ? { value }
        : "must be an array of integers relative to (x, y)";
    default:
      return "is not a shape field";
  }
}

/** The shape if it is valid and visibly draws, else why not. */
function drawable(record: Args): NewShape | string {
  const { type, points, stroke, fill } = record;
  if (type === "path" || type === "line") {
    if (!Array.isArray(points) || !points.every(isInt)) {
      return "points must be an array of integers relative to (x, y)";
    }
    if (type === "line" && points.length !== 4) {
      return "a line needs exactly four points values [x0, y0, x1, y1]";
    }
    if (
      type === "path" &&
      (points.length < 2 || points.length % 2 || points.length > 2 * MAX_POINTS)
    ) {
      return `a path needs an even number of points values from 2 to ${2 * MAX_POINTS}`;
    }
  }
  if ((type === "path" || type === "line" || type === "text") && parseColor(stroke) === undefined) {
    return `a ${type} needs a stroke color`;
  }
  if (
    (type === "rect" || type === "ellipse") &&
    parseColor(stroke) === undefined &&
    parseColor(fill) === undefined
  ) {
    return `a ${type} needs a stroke or fill color`;
  }
  if (type === "fill" && parseColor(fill) === undefined) return "a fill needs a fill color";
  const shape = validateShape(record);
  if (!shape) return "the shape is invalid or wider or taller than 32768 px";
  if (!shapeBounds({ ...shape, id: "", z: 0 })) {
    return "the shape draws nothing (empty text, zero size, or unknown sticker)";
  }
  return shape;
}

type Write =
  | { kind: "add"; id: string; shape: NewShape; ref: string | undefined }
  | { kind: "patch"; id: string; fields: ShapePatch; order: unknown; before: Bounds | undefined }
  | { kind: "remove"; ids: string[]; before: (Bounds | undefined)[] }
  | { kind: "background"; color: number };

export type OpResult =
  { id: string; ref?: string; bounds: Bounds | null } | { ref?: string } | { removed: string[] };

export type ApplyResult =
  { ok: true; results: OpResult[]; affectedBounds: Bounds | null } | (Fail & { op?: number });

/**
 * Applies `ops` in order as one `doc.batch()`: one undo step and one Yjs update. The whole batch is
 * resolved and validated against a working copy first, so a failure writes nothing. Added shapes
 * are by `author` (else the document's own author).
 */
export function applyOps(doc: PaintDoc, ops: unknown, author?: Author): ApplyResult {
  if (!Array.isArray(ops)) return { ok: false, error: "ops must be an array" };
  if (ops.length > MAX_OPS) {
    return { ok: false, error: `a batch holds at most ${MAX_OPS} ops`, op: MAX_OPS };
  }

  // The board as the batch leaves it: a shape, or null once removed.
  const work = new Map<string, Shape | null>();
  const refs = new Map<string, string>();
  const resolve = (target: unknown): { id: string; shape: Shape } | string => {
    if (typeof target !== "string") return "a target must be a ref or shape id string";
    const id = refs.get(target) ?? target;
    const shape = work.has(id) ? work.get(id) : doc.get(id);
    if (shape) return { id, shape };
    return shape === null
      ? `"${target}" was removed earlier in this batch`
      : `unknown target "${target}"`;
  };
  const parseRef = (ref: unknown): string | undefined | { error: string } => {
    if (ref === undefined) return undefined;
    if (typeof ref !== "string" || !ref) return { error: "ref must be a non-empty string" };
    return refs.has(ref) ? { error: `ref "${ref}" is already used in this batch` } : ref;
  };
  const add = (record: Args, ref: unknown): Write | string => {
    const r = parseRef(ref);
    if (typeof r === "object") return r.error;
    const shape = drawable(record);
    if (typeof shape === "string") return shape;
    const id = crypto.randomUUID();
    work.set(id, { ...shape, id, z: 0 });
    if (r !== undefined) refs.set(r, id);
    return { kind: "add", id, shape, ref: r };
  };

  const plan = (op: unknown): Write | string => {
    if (!isRecord(op)) return "an op must be an object";
    switch (op.op) {
      case "add": {
        const error = unknownField(op, ["op", "shape", "ref"], "add");
        if (error) return error;
        const record = parseShapeInput(op.shape);
        return typeof record === "string" ? `add: ${record}` : prefix("add", add(record, op.ref));
      }
      case "connect": {
        const error = unknownField(
          op,
          ["op", "from", "to", "arrow", "stroke", "width", "locked", "group", "ref"],
          "connect",
        );
        if (error) return error;
        const from = resolve(op.from);
        if (typeof from === "string") return `connect: from: ${from}`;
        const to = resolve(op.to);
        if (typeof to === "string") return `connect: to: ${to}`;
        const record: Args = { type: "line", stroke: 0, width: 1, arrow: "end" };
        for (const key of ["stroke", "width", "arrow", "locked", "group"] as const) {
          if (op[key] === undefined) continue;
          const parsed = parseField(key, op[key]);
          if (typeof parsed === "string") return `connect: ${key} ${parsed}`;
          record[key] = parsed.value;
        }
        if (record.arrow === undefined) delete record.arrow;
        const segment = connector(from.shape, to.shape);
        if (typeof segment === "string") return `connect: ${segment}`;
        const [x0, y0, x1, y1] = segment;
        Object.assign(record, { x: x0, y: y0, points: [0, 0, x1 - x0, y1 - y0] });
        return prefix("connect", add(record, op.ref));
      }
      case "patch": {
        const error = unknownField(op, ["op", "target", "set", "order"], "patch");
        if (error) return error;
        const target = resolve(op.target);
        if (typeof target === "string") return `patch: ${target}`;
        const { set, order } = op;
        if (set !== undefined && !isRecord(set)) return "patch: set must be an object";
        if (order !== undefined && order !== "front" && order !== "back") {
          return 'patch: order must be "front" or "back"';
        }
        if (set === undefined && order === undefined) return "patch: needs set or order";
        const { id, shape } = target;
        const allowed = PATCH_FIELDS[shape.type];
        const fields: Record<string, unknown> = {};
        const merged: Args = { ...shape };
        for (const [key, value] of Object.entries(set ?? {})) {
          if (!allowed.includes(key)) {
            return WRITE_ONCE.has(key)
              ? `patch: ${key} is written once and cannot be patched`
              : `patch: unknown field "${key}" for a ${shape.type}`;
          }
          let next: unknown;
          if (value === null) {
            if (key === "x" || key === "y") return `patch: ${key} cannot be removed`;
          } else {
            const parsed = parseField(key, value);
            if (typeof parsed === "string") return `patch: ${key} ${parsed}`;
            next = parsed.value;
          }
          fields[key] = next;
          if (next === undefined) delete merged[key];
          else merged[key] = next;
        }
        const valid = drawable(merged);
        if (typeof valid === "string") return `patch: ${valid}`;
        work.set(id, { ...valid, id, z: shape.z });
        return {
          kind: "patch",
          id,
          fields: fields as ShapePatch,
          order,
          before: shapeBounds(shape),
        };
      }
      case "remove": {
        const error = unknownField(op, ["op", "targets"], "remove");
        if (error) return error;
        if (!Array.isArray(op.targets) || op.targets.length === 0) {
          return "remove: targets must be a non-empty array";
        }
        const ids: string[] = [];
        const before: (Bounds | undefined)[] = [];
        for (const t of op.targets) {
          const target = resolve(t);
          if (typeof target === "string") return `remove: ${target}`;
          work.set(target.id, null);
          ids.push(target.id);
          before.push(shapeBounds(target.shape));
        }
        return { kind: "remove", ids, before };
      }
      case "set_background": {
        const error = unknownField(op, ["op", "color"], "set_background");
        if (error) return error;
        const color = parseColor(op.color);
        if (color === undefined) return `set_background: color ${COLOR_ERROR}`;
        if (!doc.canSetBackground()) return "set_background: this board's background is locked";
        return { kind: "background", color };
      }
      default:
        return 'op must be "add", "connect", "patch", "remove", or "set_background"';
    }
  };

  const writes: Write[] = [];
  for (const [i, op] of ops.entries()) {
    const write = plan(op);
    if (typeof write === "string") return { ok: false, error: `op ${i}: ${write}`, op: i };
    writes.push(write);
  }

  doc.batch(() => {
    for (const w of writes) {
      if (w.kind === "add")
        doc.add(author ? { ...w.shape, id: w.id, by: author } : { ...w.shape, id: w.id });
      else if (w.kind === "patch") {
        if (Object.keys(w.fields).length) doc.patch(w.id, w.fields);
        if (w.order === "front") doc.bringToFront(w.id);
        else if (w.order === "back") doc.sendToBack(w.id);
      } else if (w.kind === "remove") for (const id of w.ids) doc.remove(id);
      else doc.setBackground(w.color);
    }
  });

  // In a bounded document the cap may have evicted shapes; report only what survives.
  let affectedBounds: Bounds | null = null;
  const results = writes.map((w): OpResult => {
    if (w.kind === "remove") {
      for (const b of w.before) affectedBounds = unite(affectedBounds, b);
      return { removed: w.ids };
    }
    if (w.kind === "background") return {};
    const ref = w.kind === "add" && w.ref !== undefined ? { ref: w.ref } : {};
    if (w.kind === "patch") affectedBounds = unite(affectedBounds, w.before);
    const shape = doc.get(w.id);
    if (!shape) return ref;
    const bounds = shapeBounds(shape) ?? null;
    affectedBounds = unite(affectedBounds, bounds);
    return { id: w.id, ...ref, bounds };
  });
  return { ok: true, results, affectedBounds };
}

const prefix = (kind: string, write: Write | string) =>
  typeof write === "string" ? `${kind}: ${write}` : write;

/** An `add` shape record in storage form with defaults applied, or an error. */
function parseShapeInput(input: unknown): Args | string {
  if (!isRecord(input)) return "shape must be an object";
  const { type } = input;
  if (type === "fill" || type === "image") {
    return `${type} shapes cannot be added directly; insert them with import_archive`;
  }
  if (typeof type !== "string" || !Object.hasOwn(ADD_FIELDS, type)) {
    return `shape.type must be one of ${Object.keys(ADD_FIELDS).join(", ")}`;
  }
  if ("id" in input || "z" in input) return "id and z are assigned by the board; omit them";
  const error = unknownField(input, ["type", "x", "y", ...ADD_FIELDS[type as AddType]], "shape");
  if (error) return error;
  const record: Args = { type };
  for (const [key, value] of Object.entries(input)) {
    if (key === "type" || key === "anchor") continue;
    const parsed = parseField(key, value);
    if (typeof parsed === "string") return `shape.${key} ${parsed}`;
    if (parsed.value !== undefined) record[key] = parsed.value;
  }
  if (record.x === undefined || record.y === undefined) return "shape needs integer x and y";

  if (type === "path") record.brush ??= "pencil";
  if (type === "path" || type === "line" || type === "text") record.stroke ??= 0;
  if ((type === "rect" || type === "ellipse") && record.fill === undefined) record.stroke ??= 0;
  if (type === "line" || type === "rect" || type === "ellipse") record.width ??= 1;
  if (type === "text" || type === "sticker") record.scale ??= 1;

  if (input.anchor !== undefined) {
    if (input.anchor !== "center") return 'shape.anchor must be "center"';
    const b = shapeBounds({ ...(record as NewShape), id: "", z: 0, x: 0, y: 0 });
    if (b) {
      record.x = (record.x as number) - Math.floor((b.x0 + b.x1) / 2);
      record.y = (record.y as number) - Math.floor((b.y0 + b.y1) / 2);
    }
  }
  return record;
}

/** Center of the bounds' pixel centers. */
const center = (b: Bounds) => [(b.x0 + b.x1 - 1) / 2, (b.y0 + b.y1 - 1) / 2] as const;

/**
 * The fraction of (dx, dy), from the shape's center, at which the ray leaves the shape: its bounds
 * box, or the inscribed outline of an ellipse.
 */
function exit(shape: Shape, b: Bounds, dx: number, dy: number): number {
  const hx = (b.x1 - b.x0 - 1) / 2;
  const hy = (b.y1 - b.y0 - 1) / 2;
  if (shape.type === "ellipse" && hx > 0 && hy > 0) {
    return 1 / Math.sqrt((dx / hx) ** 2 + (dy / hy) ** 2);
  }
  return Math.min(
    dx ? hx / Math.abs(dx) : Number.POSITIVE_INFINITY,
    dy ? hy / Math.abs(dy) : Number.POSITIVE_INFINITY,
  );
}

/** The segment between two shapes' outlines along the line joining their centers, or an error. */
function connector(a: Shape, b: Shape): [number, number, number, number] | string {
  const ba = shapeBounds(a);
  const bb = shapeBounds(b);
  if (!ba || !bb) return "both targets need bounds";
  const [ax, ay] = center(ba);
  const [bx, by] = center(bb);
  const dx = bx - ax;
  const dy = by - ay;
  const ta = dx || dy ? exit(a, ba, dx, dy) : 1;
  const tb = dx || dy ? exit(b, bb, dx, dy) : 1;
  const segment: [number, number, number, number] = [
    Math.round(ax + ta * dx),
    Math.round(ay + ta * dy),
    Math.round(bx - tb * dx),
    Math.round(by - tb * dy),
  ];
  if (ta + tb >= 1 || (segment[0] === segment[2] && segment[1] === segment[3])) {
    return "the shapes overlap, so no segment remains between them";
  }
  return segment;
}
