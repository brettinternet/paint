import { stamp } from "../raster/raster";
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

type Gesture = {
  /** Pointer center, world px. */
  last: Point;
  radius: number;
  /** Whether the pointer has left its first pixel; until then it is a tap. */
  dragged: boolean;
  /** Touched shapes, hidden until the gesture ends. */
  hidden: Set<string>;
};

/**
 * Deletes whole shapes. A drag hides every shape its path touches and removes them all in one
 * transaction on release; a tap removes the topmost shape under the pointer. Locked shapes are
 * never touched. Cancelling shows them again and writes nothing.
 */
export function eraserTool(host: Pick<SelectHost, "doc" | "zoom" | "query" | "setHidden">): Tool {
  let gesture: Gesture | undefined;

  /** Hides the shapes within reach of segment a–b; with `topmost`, only the topmost one. */
  const sweep = (g: Gesture, a: Point, b: Point, topmost: boolean) => {
    const near = host.query(reach(a, b, g.radius)).filter((s) => !s.locked && !g.hidden.has(s.id));
    const hits = topmost
      ? [hitTest(near, a[0], a[1], g.radius)].filter((s) => s !== undefined)
      : near.filter((s) => touches(s, a, b, g.radius));
    if (!hits.length) return;
    for (const s of hits) g.hidden.add(s.id);
    host.setHidden(g.hidden);
  };

  const center = (p: Point): Point => [p[0] + 0.5, p[1] + 0.5];

  const end = () => {
    if (gesture?.hidden.size) host.setHidden(new Set());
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
      const extra = ERASER_REACH[option<number>("eraser", eraserSize) - 1] ?? 0;
      const at = center([event.x, event.y]);
      gesture = {
        last: at,
        radius: HIT_TOLERANCE[event.pointer] / host.zoom() + extra,
        dragged: false,
        hidden: new Set(),
      };
      sweep(gesture, at, at, true);
    },
    move(event) {
      const g = gesture;
      if (!g) return;
      if (!g.dragged) {
        // A drag erases everything at the press point, not only the topmost shape.
        g.dragged = true;
        sweep(g, g.last, g.last, false);
      }
      for (const p of event.points) {
        const at = center(p);
        sweep(g, g.last, at, false);
        g.last = at;
      }
    },
    up() {
      const g = gesture;
      if (!g) return;
      const { doc } = host;
      const ids = [...g.hidden];
      end();
      if (ids.length) {
        doc.batch(() => {
          for (const id of ids) doc.remove(id);
        });
      }
    },
    cancel: end,
  };
}
