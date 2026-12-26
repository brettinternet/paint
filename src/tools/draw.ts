// Shared pieces of the drawing tools: the canvas they draw on, color roles, constrain, options.
import type { NewShape, PaintDoc, Shape } from "../doc";
import { createRaster, EMPTY, type Raster } from "../raster/raster";
import { pixelIcon } from "../ui/icon";
import { getState } from "../ui/store";
import type { Point, Tool, ToolEvent, ToolOption } from "./registry";

/** What a drawing tool needs: the document to commit to and the renderer's draft layer. */
export type DrawHost = {
  doc: PaintDoc;
  setDrafts(shapes: readonly Shape[]): void;
};

const blank = ".".repeat(16);

function widthIcon(width: number): string {
  const top = 8 - Math.ceil(width / 2);
  return pixelIcon(
    Array.from({ length: 16 }, (_, y) =>
      y >= top && y < top + width ? `..${"k".repeat(12)}..` : blank,
    ),
  );
}

function boxIcon(edge: string, inside: string): string {
  return pixelIcon(
    Array.from({ length: 16 }, (_, y) => {
      if (y < 4 || y > 11) return blank;
      if (y === 4 || y === 11) return `..${edge.repeat(12)}..`;
      return `..${edge}${inside.repeat(10)}${edge}..`;
    }),
  );
}

/** A 16×16 icon drawn in black by the rasterizer. */
export function rasterIcon(draw: (r: Raster) => void): string {
  const r = createRaster(0, 0, 16, 16);
  draw(r);
  return pixelIcon(
    Array.from({ length: 16 }, (_, y) =>
      Array.from(r.data.subarray(y * 16, y * 16 + 16), (v) => (v === EMPTY ? "." : "k")).join(""),
    ),
  );
}

export const lineWidth: ToolOption = {
  key: "width",
  label: "Line width",
  default: 1,
  choices: [1, 2, 3, 4, 5].map((w) => ({ value: w, label: `${w} px`, icon: widthIcon(w) })),
};

export type FillMode = "outline" | "both" | "fill";

export const fillMode: ToolOption = {
  key: "mode",
  label: "Fill style",
  default: "outline",
  choices: [
    { value: "outline", label: "Outline", icon: boxIcon("k", ".") },
    { value: "both", label: "Outline and fill", icon: boxIcon("k", "g") },
    { value: "fill", label: "Fill", icon: boxIcon("g", "g") },
  ],
};

/** The touch stand-in for Shift. */
export const constrain: ToolOption = {
  key: "constrain",
  label: "Constrain",
  default: 0,
  toggle: true,
  choices: [
    { value: 0, label: "Free" },
    {
      value: 1,
      label: "Constrain",
      icon: pixelIcon(
        Array.from({ length: 16 }, (_, y) => {
          if (y < 2 || y > 13) return blank;
          const row = [..."..k..........k.."];
          if (y === 2 || y === 13) row.fill("k", 2, 14);
          row[y] = "k";
          return row.join("");
        }),
      ),
    },
  ],
};

/** A tool's current option value. */
export function option<T extends string | number>(tool: string, o: ToolOption): T {
  return (getState().options[tool]?.[o.key] ?? o.default) as T;
}

/** Shift or the Constrain toggle. */
export function constrained(tool: string, event: ToolEvent): boolean {
  return event.shift || option(tool, constrain) === 1;
}

/** The acting color and the other one: primary acts unless the secondary button is down. */
export function colors(event: ToolEvent): { act: number; other: number } {
  const { primary, secondary } = getState();
  return event.button === "secondary"
    ? { act: secondary, other: primary }
    : { act: primary, other: secondary };
}

/** Points in one path (SPEC "Data model"); a longer stroke continues as a new shape. */
export const MAX_POINTS = 4096;

/** A path shape whose points are relative to its origin. */
export type PathShape = NewShape & { points: number[] };

/**
 * A path being drawn: a draft until `commit`, nothing at all after `cancel`. `begin` takes a
 * factory for an empty path at an origin. A path full at MAX_POINTS is committed and continues
 * as a fresh one: from its last point when `joined`, so the stroke stays connected, otherwise
 * from the next point.
 */
export function pathStroke(host: DrawHost, joined: boolean) {
  let shape: PathShape | undefined;
  let make: ((x: number, y: number) => PathShape) | undefined;
  const end = () => {
    shape = undefined;
    make = undefined;
    host.setDrafts([]);
  };
  const add = (points: readonly Point[]) => {
    let s = shape;
    if (!s || !make) return;
    for (const [x, y] of points) {
      if (s.points.length / 2 >= MAX_POINTS) {
        host.doc.add(s);
        if (joined) {
          s = make(s.x + (s.points.at(-2) as number), s.y + (s.points.at(-1) as number));
          s.points.push(0, 0);
        } else {
          s = make(x, y);
        }
        shape = s;
      }
      s.points.push(x - s.x, y - s.y);
    }
    host.setDrafts([draft(s)]);
  };
  return {
    begin(factory: (x: number, y: number) => PathShape, x: number, y: number) {
      make = factory;
      shape = factory(x, y);
      add([[x, y]]);
    },
    add,
    commit() {
      if (shape) host.doc.add(shape);
      end();
    },
    cancel: end,
  };
}

/**
 * A freehand path tool: `make` turns the press event into a factory for the stroke's empty paths,
 * and every coalesced pointer point is added. A tap draws a single dot.
 */
export function freehandTool(
  host: DrawHost,
  spec: Omit<Tool, "down" | "move" | "up" | "cancel">,
  make: (event: ToolEvent) => (x: number, y: number) => PathShape,
): Tool {
  const stroke = pathStroke(host, true);
  return {
    ...spec,
    down(event) {
      if (event.button !== "eraser") stroke.begin(make(event), event.x, event.y);
    },
    move(event) {
      stroke.add(event.points);
    },
    up: stroke.commit,
    cancel: stroke.cancel,
  };
}

/** A new shape as the draft layer draws it. */
export function draft(shape: NewShape): Shape {
  return { ...shape, id: "draft", z: 0 };
}

const sign = (n: number) => (n < 0 ? -1 : 1);

/** Snaps an offset to the nearest multiple of 45°. */
export function snap45(dx: number, dy: number): Point {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const tan22 = Math.SQRT2 - 1;
  if (ay <= ax * tan22) return [dx, 0];
  if (ax <= ay * tan22) return [0, dy];
  const d = Math.round((ax + ay) / 2);
  return [sign(dx) * d, sign(dy) * d];
}

/** Makes an offset's sides equal, the longer one winning. */
export function square(dx: number, dy: number): Point {
  const d = Math.max(Math.abs(dx), Math.abs(dy));
  return [sign(dx) * d, sign(dy) * d];
}

/**
 * A tool defined by the press point and the current point. While dragging, `build`'s shape is the
 * draft; on `up` it is committed in one transaction. `undefined` draws and commits nothing.
 */
export function dragTool(
  host: DrawHost,
  spec: Omit<Tool, "down" | "move" | "up" | "cancel">,
  build: (start: Point, end: Point, event: ToolEvent) => NewShape | undefined,
): Tool {
  let start: Point | undefined;
  let shape: NewShape | undefined;
  const update = (event: ToolEvent) => {
    shape = start && build(start, [event.x, event.y], event);
    host.setDrafts(shape ? [draft(shape)] : []);
  };
  const end = () => {
    start = undefined;
    shape = undefined;
    host.setDrafts([]);
  };
  return {
    ...spec,
    down(event) {
      if (event.button === "eraser") return;
      start = [event.x, event.y];
      update(event);
    },
    move(event) {
      if (start) update(event);
    },
    up(event) {
      if (!start) return;
      update(event);
      if (shape) host.doc.add(shape);
      end();
    },
    cancel: end,
  };
}
