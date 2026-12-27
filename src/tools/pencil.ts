import { pixelIcon } from "../ui/icon";
import { colors, type DrawHost, freehandTool } from "./draw";
import type { Tool } from "./registry";

const blank = ".".repeat(16);

/** 1px freehand path. A tap draws a single dot. */
export function pencilTool(host: DrawHost): Tool {
  return freehandTool(
    host,
    {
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
    },
    (event) => {
      const stroke = colors(event).act;
      return (x, y) => ({ type: "path", brush: "pencil", x, y, points: [], stroke });
    },
  );
}
