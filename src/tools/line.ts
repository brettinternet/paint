import type { Shape } from "../doc";
import { line, triangle } from "../raster/raster";
import { pixelIcon } from "../ui/icon";
import {
  colors,
  constrain,
  constrained,
  type DrawHost,
  dragTool,
  lineWidth,
  option,
  rasterIcon,
  snap45,
} from "./draw";
import type { Tool, ToolOption } from "./registry";

const blank = ".".repeat(16);

/** A 1px line across the icon with small heads, which the real proportions would crowd out. */
const endsIcon = (arrow?: Shape["arrow"]) =>
  rasterIcon((r) => {
    line(r, 2, 7, 13, 7, 1, 0);
    if (arrow) triangle(r, 13, 7, 10, 5, 10, 9, 0);
    if (arrow === "both") triangle(r, 2, 7, 5, 5, 5, 9, 0);
  });

export const lineEnds: ToolOption = {
  key: "arrow",
  label: "Line ends",
  default: "none",
  choices: [
    { value: "none", label: "No arrows", icon: endsIcon() },
    { value: "end", label: "Arrow at end", icon: endsIcon("end") },
    { value: "both", label: "Arrows at both ends", icon: endsIcon("both") },
  ],
};

export function lineTool(host: DrawHost): Tool {
  const id = "line";
  return dragTool(
    host,
    {
      id,
      label: "Line",
      shortcut: "L",
      options: [lineWidth, lineEnds, constrain],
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
      const arrow = option<string>(id, lineEnds);
      return {
        type: "line",
        x,
        y,
        points: [0, 0, dx, dy],
        stroke: colors(event).act,
        width: option(id, lineWidth),
        ...(arrow === "end" || arrow === "both" ? { arrow } : {}),
      };
    },
  );
}
