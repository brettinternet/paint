import { stamp, type Tip } from "../raster/raster";
import { BRUSH_SIZES } from "../raster/shape";
import { pixelIcon } from "../ui/icon";
import { colors, type DrawHost, freehandTool, option, rasterIcon } from "./draw";
import type { Tool, ToolOption } from "./registry";

const blank = ".".repeat(16);

const tips: [Tip, string][] = [
  ["round", "Round"],
  ["square", "Square"],
  ["slash", "Slash"],
  ["backslash", "Backslash"],
];

export const brushTip: ToolOption = {
  key: "tip",
  label: "Brush tip",
  default: "round",
  choices: tips.map(([tip, label]) => ({
    value: tip,
    label,
    icon: rasterIcon((r) => stamp(r, 7, 7, 8, 0, tip)),
  })),
};

export const brushSize: ToolOption = {
  key: "size",
  label: "Brush size",
  default: 2,
  choices: ["Small", "Medium", "Large"].map((label, i) => ({
    value: i + 1,
    label,
    icon: rasterIcon((r) => stamp(r, 7, 7, BRUSH_SIZES.square[i] as number, 0, "round")),
  })),
};

/** Freehand path stamped with the chosen tip at the chosen size. */
export function brushTool(host: DrawHost): Tool {
  const id = "brush";
  return freehandTool(
    host,
    {
      id,
      label: "Brush",
      shortcut: "B",
      options: [brushTip, brushSize],
      icon: pixelIcon([
        blank,
        ".............kk.",
        "............kook",
        "...........kook.",
        "..........kook..",
        ".........kook...",
        "........kook....",
        ".......kssk.....",
        "......kssk......",
        ".....kkkk.......",
        "....kkkkk.......",
        "...kkkkk........",
        "..kkkkk.........",
        "..kkkk..........",
        ".kk.............",
        blank,
      ]),
    },
    (event) => {
      const stroke = colors(event).act;
      const tip = option<Tip>(id, brushTip);
      const size = option<number>(id, brushSize);
      return (x, y) => ({ type: "path", brush: "brush", tip, size, x, y, points: [], stroke });
    },
  );
}
