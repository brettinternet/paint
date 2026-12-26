// Placeholders for the M1 and M3 toolbox. Each concrete tool replaces its stub with a module of
// its own, registered in tools/index.ts.
import { pixelIcon } from "../ui/icon";
import type { Tool } from "./registry";

const blank = ".".repeat(16);

export const fill: Tool = {
  id: "fill",
  label: "Fill with color",
  shortcut: "F",
  options: [],
  icon: pixelIcon([
    blank,
    "......kk........",
    ".....k..k.......",
    ".....k..k.......",
    "....kkkkkk......",
    "...kwwwwwwk.....",
    "..kwwwwwwwwk....",
    "..kwwwwwwwwkb...",
    "..kwwwwwwwwkbb..",
    "..kwwwwwwwwkbb..",
    "...kwwwwwwk.bb..",
    "....kkkkkk..bb..",
    "............b...",
    blank,
    blank,
    blank,
  ]),
};
