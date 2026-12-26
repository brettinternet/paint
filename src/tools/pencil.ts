import { pixelIcon } from "../ui/icon";
import { colors, type DrawHost, freehandTool, option } from "./draw";
import type { Point, Tool, ToolOption } from "./registry";

export type PencilHost = DrawHost & {
  /** Adds world points to this tab's laser, a new stroke when `start`; nothing is stored. */
  laser(points: readonly Point[], start: boolean): void;
};

const blank = ".".repeat(16);

const pencilMode: ToolOption = {
  key: "mode",
  label: "Pencil mode",
  default: "ink",
  choices: [
    { value: "ink", label: "Ink" },
    { value: "laser", label: "Laser" },
  ],
};

/** 1px freehand path. A tap draws a single dot. Laser mode draws a fading stroke instead. */
export function pencilTool(host: PencilHost): Tool {
  const ink = freehandTool(
    host,
    {
      id: "pencil",
      label: "Pencil",
      shortcut: "P",
      options: [pencilMode],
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
  /** A laser gesture is in progress. */
  let lasing = false;
  return {
    ...ink,
    down(event) {
      if (option("pencil", pencilMode) !== "laser") return ink.down?.(event);
      if (event.button === "eraser") return;
      lasing = true;
      host.laser([[event.x, event.y]], true);
    },
    move(event) {
      if (lasing) host.laser(event.points, false);
      else ink.move?.(event);
    },
    up(event) {
      if (lasing) lasing = false;
      else ink.up?.(event);
    },
    cancel() {
      lasing = false;
      ink.cancel?.();
    },
  };
}
