import type { Shape } from "../doc";
import { stamp } from "../raster/raster";
import { type Bounds, shapeBounds } from "../raster/shape";
import { pixelIcon } from "../ui/icon";
import { option, rasterIcon } from "./draw";
import { HIT_TOLERANCE, hitTest, reach, touches } from "./hit";
import type { Point, Tool, ToolEvent, ToolOption } from "./registry";
import type { SelectHost } from "./select";

const blank = ".".repeat(16);

/** World px the eraser reaches beyond the pointer's hit tolerance, per size. */
const ERASER_REACH = [1, 4, 8];

export const eraserSize: ToolOption = {
  key: "size",
  label: "Eraser size",
  default: 2,
  choices: ["Small", "Medium", "Large"].map((label, i) => ({
    value: i + 1,
    label,
    icon: rasterIcon((r) => stamp(r, 7, 7, 3 + 4 * i, 0, "round")),
  })),
};

export type EraserHost = Pick<SelectHost, "doc" | "zoom" | "query"> & {
  /**
   * Outlines the shapes a gesture will erase (`pending`, ghosted until release) or, while hovering,
   * the one a tap would erase.
   */
  setErasePreview(rects: readonly Bounds[], pending: boolean): void;
};

type Gesture = {
  start: Point;
  /** Pointer center, world px. */
  last: Point;
  radius: number;
  /** Travel from `start`, world px, that turns a tap into a drag. */
  threshold: number;
  dragged: boolean;
  /** Shapes to remove on release, by id, in the order they were touched. */
  pending: Map<string, Shape>;
  /** Shapes beneath the press point's topmost shape, which the drag leaves alone. */
  shielded: Set<string>;
};

/**
 * Deletes whole shapes. A tap, or a press that travels less than the hit tolerance, takes the
 * topmost unlocked shape under the pointer. A drag takes, at each point of its path, the topmost
 * unlocked shape there as the board stood before the gesture, so it never punches through what it
 * already took; shapes under the press point's topmost shape are spared. Taken shapes stay ghosted
 * until release removes them in one transaction; cancelling writes nothing. Locked shapes are
 * never touched.
 */
export function eraserTool(host: EraserHost): Tool {
  let gesture: Gesture | undefined;
  let hovered: Shape | undefined;

  const center = (p: Point): Point => [p[0] + 0.5, p[1] + 0.5];
  const radiusOf = (event: ToolEvent) =>
    HIT_TOLERANCE[event.pointer] / host.zoom() +
    (ERASER_REACH[option<number>("eraser", eraserSize) - 1] ?? 0);
  /** Unlocked shapes that may draw within `radius` of segment a–b, in stacking order. */
  const near = (a: Point, b: Point, radius: number) =>
    host.query(reach(a, b, radius)).filter((s) => !s.locked);
  const boundsOf = (shapes: Iterable<Shape>) => [...shapes].flatMap((s) => shapeBounds(s) ?? []);

  const take = (g: Gesture, shape: Shape | undefined) => {
    if (!shape || g.shielded.has(shape.id) || g.pending.has(shape.id)) return false;
    g.pending.set(shape.id, shape);
    return true;
  };

  /** Takes the topmost shape at each pixel step along segment a–b. */
  const sweep = (g: Gesture, a: Point, b: Point) => {
    const candidates = near(a, b, g.radius).filter((s) => touches(s, a, b, g.radius));
    if (!candidates.length) return;
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
    let changed = false;
    for (let i = 0; i <= steps; i++) {
      const x = a[0] + ((b[0] - a[0]) * i) / steps;
      const y = a[1] + ((b[1] - a[1]) * i) / steps;
      changed = take(g, hitTest(candidates, x, y, g.radius)) || changed;
    }
    if (changed) host.setErasePreview(boundsOf(g.pending.values()), true);
  };

  const unhover = () => {
    if (hovered === undefined) return;
    hovered = undefined;
    host.setErasePreview([], false);
  };

  const end = () => {
    if (gesture?.pending.size) host.setErasePreview([], true);
    gesture = undefined;
  };

  return {
    id: "eraser",
    label: "Eraser",
    shortcut: "E",
    options: [eraserSize],
    icon: pixelIcon([
      blank,
      blank,
      blank,
      blank,
      "......kkkkkkkkk.",
      ".....kyyyyyyykk.",
      "....kyyyyyyyk.k.",
      "...kyyyyyyyk..k.",
      "..kkkkkkkkk...k.",
      "..kwwwwwwwk..k..",
      "..kwwwwwwwk.k...",
      "..kwwwwwwwkk....",
      "..kkkkkkkkk.....",
      blank,
      blank,
      blank,
    ]),
    down(event: ToolEvent) {
      unhover();
      const at = center([event.x, event.y]);
      const radius = radiusOf(event);
      const g: Gesture = {
        start: at,
        last: at,
        radius,
        threshold: HIT_TOLERANCE[event.pointer] / host.zoom(),
        dragged: false,
        pending: new Map(),
        shielded: new Set(),
      };
      gesture = g;
      const under = near(at, at, radius).filter((s) => touches(s, at, at, radius));
      const top = under.at(-1);
      if (!top) return;
      for (const s of under) if (s !== top) g.shielded.add(s.id);
      take(g, top);
      host.setErasePreview(boundsOf(g.pending.values()), true);
    },
    move(event) {
      const g = gesture;
      if (!g) return;
      for (const p of event.points) {
        const at = center(p);
        if (!g.dragged) {
          if (Math.hypot(at[0] - g.start[0], at[1] - g.start[1]) < g.threshold) continue;
          g.dragged = true;
        }
        sweep(g, g.last, at);
        g.last = at;
      }
    },
    up() {
      const g = gesture;
      if (!g) return;
      const { doc } = host;
      const ids = [...g.pending.keys()];
      end();
      if (ids.length) {
        doc.batch(() => {
          for (const id of ids) doc.remove(id);
        });
      }
    },
    cancel: end,
    hover(event) {
      if (gesture) return;
      const at = center([event.x, event.y]);
      const radius = radiusOf(event);
      const top = hitTest(near(at, at, radius), at[0], at[1], radius);
      if (top === hovered) return;
      hovered = top;
      host.setErasePreview(top ? boundsOf([top]) : [], false);
    },
    hoverLeave: unhover,
  };
}
