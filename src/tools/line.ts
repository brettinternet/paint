import { pixelIcon } from "../ui/icon";
import {
  colors,
  constrain,
  constrained,
  type DrawHost,
  dragTool,
  lineWidth,
  option,
  snap45,
} from "./draw";
import type { Tool } from "./registry";

const blank = ".".repeat(16);

export function lineTool(host: DrawHost): Tool {
  const id = "line";
  return dragTool(
    host,
    {
      id,
      label: "Line",
      shortcut: "L",
      options: [lineWidth, constrain],
      icon: pixelIcon(
        Array.from({ length: 16 }, (_, y) =>
          y >= 2 && y <= 13 ? `${".".repeat(15 - y)}k${".".repeat(y)}` : blank,
        ),
      ),
    },
    ([x, y], [ex, ey], event) => {
      let dx = ex - x;
      let dy = ey - y;
      if (constrained(id, event)) [dx, dy] = snap45(dx, dy);
      if (!dx && !dy) return undefined;
      return {
        type: "line",
        x,
        y,
        points: [0, 0, dx, dy],
        stroke: colors(event).act,
        width: option(id, lineWidth),
      };
    },
  );
}
