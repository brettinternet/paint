import { pixelIcon } from "../ui/icon";
import {
  colors,
  constrain,
  constrained,
  type DrawHost,
  dragTool,
  type FillMode,
  fillMode,
  lineWidth,
  option,
  square,
} from "./draw";
import type { Tool } from "./registry";

const blank = ".".repeat(16);

const icons = {
  rect: pixelIcon(
    Array.from({ length: 16 }, (_, y) => {
      if (y < 3 || y > 12) return blank;
      return y === 3 || y === 12 ? "..kkkkkkkkkkkk.." : "..k..........k..";
    }),
  ),
  ellipse: pixelIcon([
    blank,
    blank,
    blank,
    ".....kkkkkk.....",
    "...kk......kk...",
    "..k..........k..",
    ".k............k.",
    ".k............k.",
    ".k............k.",
    ".k............k.",
    "..k..........k..",
    "...kk......kk...",
    ".....kkkkkk.....",
    blank,
    blank,
    blank,
  ]),
};

/**
 * Rectangle or ellipse spanning the press and current pixels, both included. The outline takes the
 * acting color and the fill the other; a solid shape takes the acting color.
 */
function boxTool(host: DrawHost, type: "rect" | "ellipse", label: string, shortcut: string): Tool {
  return dragTool(
    host,
    { id: type, label, shortcut, options: [fillMode, lineWidth, constrain], icon: icons[type] },
    ([x, y], [ex, ey], event) => {
      let dx = ex - x;
      let dy = ey - y;
      if (!dx && !dy) return undefined;
      if (constrained(type, event)) [dx, dy] = square(dx, dy);
      const { act, other } = colors(event);
      const mode = option<FillMode>(type, fillMode);
      return {
        type,
        x: Math.min(x, x + dx),
        y: Math.min(y, y + dy),
        w: Math.abs(dx) + 1,
        h: Math.abs(dy) + 1,
        ...(mode === "fill"
          ? { fill: act }
          : {
              stroke: act,
              width: option<number>(type, lineWidth),
              ...(mode === "both" ? { fill: other } : {}),
            }),
      };
    },
  );
}

export const rectTool = (host: DrawHost) => boxTool(host, "rect", "Rectangle", "R");
export const ellipseTool = (host: DrawHost) => boxTool(host, "ellipse", "Ellipse", "O");
