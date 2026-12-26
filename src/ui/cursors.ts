// Per-tool Win98 pixel-art cursors for the canvas. Every custom cursor pairs black outlines with
// white contrast so it stays legible on both white canvas and black shapes.
import { getState, subscribe } from "./store";

export type PanCursorState = "none" | "ready" | "panning";

const COLORS: Record<string, string> = {
  k: "#000000",
  w: "#ffffff",
  g: "#808080",
  s: "#c0c0c0",
  y: "#ffff00",
  o: "#808000",
  r: "#ff0000",
  b: "#0000ff",
  c: "#00ffff",
};

function pixelCursor(
  rows: readonly string[],
  hotX: number,
  hotY: number,
  fallback: string,
): string {
  const height = rows.length;
  const width = rows[0]?.length ?? 0;
  let rects = "";
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const key = row[x] as string;
      let end = x + 1;
      while (row[end] === key) end++;
      const fill = COLORS[key];
      if (fill) rects += `<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${fill}"/>`;
      x = end;
    }
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${rects}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotX} ${hotY}, ${fallback}`;
}

/** Classic MS Paint hairline precision crosshair with an open 3×3 center around (9, 9). */
const PRECISE = pixelCursor(
  [
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........www........",
    "wwwwwww.....wwwwwww",
    "kkkkkkw.....wkkkkkk",
    "wwwwwww.....wwwwwww",
    "........www........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
  ],
  9,
  9,
  "crosshair",
);

/** Classic MS Paint dotted crosshair for the brush tool. */
const BRUSH = pixelCursor(
  [
    "...................",
    "........wkw........",
    "........www........",
    "........wkw........",
    "........www........",
    "........wkw........",
    "........www........",
    "...................",
    ".wwwww.......wwwww.",
    ".kwkwk.......kwkwk.",
    ".wwwww.......wwwww.",
    "...................",
    "........www........",
    "........wkw........",
    "........www........",
    "........wkw........",
    "........www........",
    "........wkw........",
    "...................",
  ],
  9,
  9,
  "crosshair",
);

/** Precision crosshair with a bright red laser center dot. */
const LASER = pixelCursor(
  [
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........www........",
    "...................",
    "........www........",
    "wwwww..wrrrw..wwwww",
    "kkkkw..wrrrw..wkkkk",
    "wwwww..wrrrw..wwwww",
    "........www........",
    "...................",
    "........www........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
    "........wkw........",
  ],
  9,
  9,
  "crosshair",
);

/** Classic MS Paint tilted pencil; hotspot at the bottom-left graphite tip (2, 17). */
const PENCIL = pixelCursor(
  [
    "..............wwww..",
    ".............wkkkkw.",
    "............wkrrrkww",
    "...........wkryrrkw.",
    "..........wkryykkw..",
    ".........wkyyykkw...",
    "........wkyyykkw....",
    ".......wkyyykkw.....",
    "......wkyyykkw......",
    ".....wkyyykkw.......",
    "....wkyyykkw........",
    "...wkssykkw.........",
    "..wkssskkw..........",
    "..wksskkw...........",
    ".wkkskkw............",
    ".wkkkkw.............",
    ".wkkkw..............",
    ".wkkw...............",
    ".www................",
    "....................",
  ],
  2,
  17,
  "crosshair",
);

/** Classic MS Paint tilted paint bucket pouring left; hotspot at the paint drop tip (2, 18). */
const FILL = pixelCursor(
  [
    ".........wwww.......",
    "........wkkkkw......",
    ".......wkwwwwkw.....",
    "......wkwwkkwwkw....",
    ".....wkkkwwkkwkw....",
    "....wksskkkksskw....",
    "...wksssssssssskw...",
    "..wbbkkssssssssskw..",
    ".wbbbkksssssssssskw.",
    ".wbbw.wkssssssssskw.",
    ".wbbw..wkssssssskw..",
    ".wbbw...wkssssskw...",
    ".wbbw....wkssskw....",
    ".wbbw.....wkskw.....",
    ".wbbw......wkw......",
    ".wbbw.......w.......",
    ".wbbw...............",
    "..wbw...............",
    "..wbw...............",
    "...w................",
  ],
  2,
  18,
  "crosshair",
);

/** Classic MS Paint spray can; hotspot at the top-left spray nozzle mist (3, 4). */
const SPRAY = pixelCursor(
  [
    "..wkw...............",
    ".wkwkw..............",
    "..wkw..wwww.........",
    ".wkw..wkkkkw........",
    "..w..wkwwwwkw.......",
    ".....wkwwwwkw.......",
    "....wkkkkkkkkw......",
    "....wkbbbbbbkw......",
    "....wkwbbbbbkw......",
    "....wkwbbbbbkw......",
    "....wkwbbbbbkw......",
    "....wkwbbbbbkw......",
    "....wkwbbbbbkw......",
    "....wkwbbbbbkw......",
    "....wkwbbbbbkw......",
    "....wkbbbbbbkw......",
    "....wkkkkkkkkw......",
    ".....wwwwwwww.......",
  ],
  3,
  4,
  "crosshair",
);

/** Rubber stamp cursor; hotspot at bottom-center of the stamp pad (9, 15). */
const STAMP = pixelCursor(
  [
    "......wwwwww........",
    ".....wkkkkkkw.......",
    "....wkggggggkw......",
    "....wkggggggkw......",
    ".....wkkggkkw.......",
    "......wkggkw........",
    "......wkggkw........",
    "......wkggkw........",
    "..wwwwkkkkkkwwww....",
    ".wkkkkkkkkkkkkkkw...",
    ".wksssssssssssskw...",
    ".wksssssssssssskw...",
    ".wkkkkkkkkkkkkkkw...",
    ".wkrrrrrrrrrrrrkw...",
    "..wkkkkkkkkkkkkw....",
    "...wwwwwwwwwwww.....",
  ],
  9,
  15,
  "crosshair",
);

function eraserCursor(size: number): string {
  const half = Math.floor(size / 2);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect x="0.5" y="0.5" width="${size - 1}" height="${size - 1}" fill="#fff" stroke="#000" stroke-width="1"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${half} ${half}, crosshair`;
}

const ERASERS = [eraserCursor(10), eraserCursor(16), eraserCursor(22)] as const;

function cursorForState(pan: PanCursorState): string {
  if (pan === "panning") return "grabbing";
  if (pan === "ready") return "grab";
  const { tool, options } = getState();
  switch (tool) {
    case "select":
      return "default";
    case "pencil":
      return options.pencil?.mode === "laser" ? LASER : PENCIL;
    case "brush":
      return BRUSH;
    case "spray":
      return SPRAY;
    case "line":
    case "rect":
    case "ellipse":
      return PRECISE;
    case "fill":
      return FILL;
    case "eraser": {
      const step = Number(options.eraser?.size ?? 2);
      return ERASERS[Math.min(Math.max(step - 1, 0), ERASERS.length - 1)] ?? ERASERS[1];
    }
    case "text":
      return "text";
    case "stamp":
      return STAMP;
    default:
      return "default";
  }
}

/** Keeps `canvas`'s CSS cursor synchronized with the active tool, options, and pan state. */
export function bindCursors(canvas: HTMLElement): {
  setPanState(state: PanCursorState): void;
  destroy(): void;
} {
  let pan: PanCursorState = "none";
  const render = () => {
    canvas.style.cursor = cursorForState(pan);
  };
  const unsubscribe = subscribe(render);
  render();
  return {
    setPanState(next) {
      if (next === pan) return;
      pan = next;
      render();
    },
    destroy: unsubscribe,
  };
}
