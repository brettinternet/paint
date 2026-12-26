import type { NewShape } from "../doc";
import { pixelIcon } from "../ui/icon";
import { colors, type DrawHost, draft } from "./draw";
import type { Tool } from "./registry";

/** Points in one path (SPEC "Data model"); a longer stroke continues as a new shape. */
export const MAX_POINTS = 4096;

const blank = ".".repeat(16);

type Path = NewShape & { points: number[]; stroke: number };

const path = (x: number, y: number, stroke: number): Path => ({
  type: "path",
  brush: "pencil",
  x,
  y,
  points: [0, 0],
  stroke,
});

/** 1px freehand path. A tap draws a single dot. */
export function pencilTool(host: DrawHost): Tool {
  let shape: Path | undefined;
  const end = () => {
    shape = undefined;
    host.setDrafts([]);
  };

  return {
    id: "pencil",
    label: "Pencil",
    shortcut: "P",
    options: [],
    icon: pixelIcon([
      blank,
      "............kk..",
      "...........krrk.",
      "..........kyrrk.",
      ".........kyykk..",
      "........kyyyk...",
      ".......kyyyk....",
      "......kyyyk.....",
      ".....kyyyk......",
      "....kyyyk.......",
      "...ksyyk........",
      "...kssk.........",
      "..kssk..........",
      "..kkk...........",
      "..k.............",
      blank,
    ]),
    down(event) {
      if (event.button === "eraser") return;
      shape = path(event.x, event.y, colors(event).act);
      host.setDrafts([draft(shape)]);
    },
    move(event) {
      let s = shape;
      if (!s) return;
      for (const [x, y] of event.points) {
        if (s.points.length / 2 >= MAX_POINTS) {
          // Commit the full path and continue from its last point so the stroke stays joined.
          host.doc.add(s);
          s = path(s.x + (s.points.at(-2) as number), s.y + (s.points.at(-1) as number), s.stroke);
          shape = s;
        }
        s.points.push(x - s.x, y - s.y);
      }
      host.setDrafts([draft(s)]);
    },
    up() {
      if (shape) host.doc.add(shape);
      end();
    },
    cancel: end,
  };
}
