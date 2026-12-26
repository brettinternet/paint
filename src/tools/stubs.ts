// Placeholder registrations for the M1 and M3 toolbox. Each concrete tool replaces its stub
// here with a registration in its own module.
import { pixelIcon } from "../ui/icon";
import { registerTool, type ToolOption } from "./registry";

const blank = ".".repeat(16);

function widthIcon(width: number): string {
  const top = 8 - Math.ceil(width / 2);
  return pixelIcon(
    Array.from({ length: 16 }, (_, y) =>
      y >= top && y < top + width ? `..${"k".repeat(12)}..` : blank,
    ),
  );
}

function boxIcon(edge: string, inside: string): string {
  return pixelIcon(
    Array.from({ length: 16 }, (_, y) => {
      if (y < 4 || y > 11) return blank;
      if (y === 4 || y === 11) return `..${edge.repeat(12)}..`;
      return `..${edge}${inside.repeat(10)}${edge}..`;
    }),
  );
}

const lineWidth: ToolOption = {
  key: "width",
  label: "Line width",
  default: 1,
  choices: [1, 2, 3, 4, 5].map((w) => ({ value: w, label: `${w} px`, icon: widthIcon(w) })),
};

const fillMode: ToolOption = {
  key: "mode",
  label: "Fill style",
  default: "outline",
  choices: [
    { value: "outline", label: "Outline", icon: boxIcon("k", ".") },
    { value: "both", label: "Outline and fill", icon: boxIcon("k", "g") },
    { value: "fill", label: "Fill", icon: boxIcon("g", "g") },
  ],
};

registerTool({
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
});

registerTool({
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
});

registerTool({
  id: "brush",
  label: "Brush",
  shortcut: "B",
  options: [],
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
});

registerTool({
  id: "spray",
  label: "Spray can",
  shortcut: "A",
  options: [],
  icon: pixelIcon([
    "..k.............",
    "k...k...........",
    "..k...kkk.......",
    "k...k.kbk.......",
    "..k..kkkkk......",
    ".....kbbbk......",
    ".....kwbbk......",
    ".....kwbbk......",
    ".....kwbbk......",
    ".....kwbbk......",
    ".....kwbbk......",
    ".....kwbbk......",
    ".....kbbbk......",
    ".....kkkkk......",
    blank,
    blank,
  ]),
});

registerTool({
  id: "line",
  label: "Line",
  shortcut: "L",
  options: [lineWidth],
  icon: pixelIcon(
    Array.from({ length: 16 }, (_, y) =>
      y >= 2 && y <= 13 ? `${".".repeat(15 - y)}k${".".repeat(y)}` : blank,
    ),
  ),
});

registerTool({
  id: "rect",
  label: "Rectangle",
  shortcut: "R",
  options: [fillMode, lineWidth],
  icon: pixelIcon(
    Array.from({ length: 16 }, (_, y) => {
      if (y < 3 || y > 12) return blank;
      return y === 3 || y === 12 ? "..kkkkkkkkkkkk.." : "..k..........k..";
    }),
  ),
});

registerTool({
  id: "ellipse",
  label: "Ellipse",
  shortcut: "O",
  options: [fillMode, lineWidth],
  icon: pixelIcon([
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
});

registerTool({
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
});

registerTool({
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
});

registerTool({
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
});
