// Placeholders for the M1 and M3 toolbox. Each concrete tool replaces its stub with a module of
// its own, registered in tools/index.ts.
import { pixelIcon } from "../ui/icon";
import type { Tool } from "./registry";

const blank = ".".repeat(16);

export const select: Tool = {
  id: "select",
  label: "Select",
  shortcut: "V",
  options: [],
  icon: pixelIcon([
    blank,
    blank,
    ".k.k.k.k.k.k.k..",
    blank,
    ".k...........k..",
    blank,
    ".k...........k..",
    blank,
    ".k...........k..",
    blank,
    ".k...........k..",
    blank,
    ".k...........k..",
    blank,
    ".k.k.k.k.k.k.k..",
    blank,
  ]),
};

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

export const eraser: Tool = {
  id: "eraser",
  label: "Eraser",
  shortcut: "E",
  options: [],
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
};

export const text: Tool = {
  id: "text",
  label: "Text",
  shortcut: "T",
  options: [],
  icon: pixelIcon([
    blank,
    blank,
    ".......kk.......",
    ".......kk.......",
    "......kkkk......",
    "......k.kk......",
    ".....kk..kk.....",
    ".....k...kk.....",
    "....kk....kk....",
    "....kkkkkkkk....",
    "...kk......kk...",
    "...k.......kk...",
    ".kkkk.....kkkkk.",
    blank,
    blank,
    blank,
  ]),
};
