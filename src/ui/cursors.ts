// Per-tool Win98 pixel-art cursors for the canvas. Every custom cursor pairs black outlines with
// white contrast so it stays legible on both white canvas and black shapes.
import type { CursorKind } from "../sync/presence";
import { getState, subscribe } from "./store";

export type PanCursorState = "none" | "ready" | "panning";

export type CursorSprite = {
  readonly rows: readonly string[];
  readonly hotX: number;
  readonly hotY: number;
  /** Pixel key replaced with the peer's presence color when drawn as a remote cursor. */
  readonly accent?: string | undefined;
};

export const CURSOR_COLORS: Readonly<Record<string, string>> = {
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

function pixelCursor({ rows, hotX, hotY }: CursorSprite, fallback: string): string {
  const height = rows.length;
  const width = rows[0]?.length ?? 0;
  let rects = "";
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; ) {
      const key = row[x] as string;
      let end = x + 1;
      while (row[end] === key) end++;
      const fill = CURSOR_COLORS[key];
      if (fill) rects += `<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${fill}"/>`;
      x = end;
    }
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" shape-rendering="crispEdges">${rects}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotX} ${hotY}, ${fallback}`;
}

/** Classic MS Paint hairline precision crosshair with an open 3×3 center around (9, 9). */
const PRECISE = pixelCursor(
  {
    rows: [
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
    hotX: 9,
    hotY: 9,
  },
  "crosshair",
);

/** Classic MS Paint dotted crosshair for the brush tool. */
const BRUSH = pixelCursor(
  {
    rows: [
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
    hotX: 9,
    hotY: 9,
  },
  "crosshair",
);

/** Precision crosshair with a bright red laser center dot. */
const LASER = pixelCursor(
  {
    rows: [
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
    hotX: 9,
    hotY: 9,
  },
  "crosshair",
);

/** Classic MS Paint tilted pencil; hotspot at the bottom-left graphite tip (2, 17). */
const PENCIL_SPRITE: CursorSprite = {
  rows: [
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
  hotX: 2,
  hotY: 17,
  accent: "y",
};
const PENCIL = pixelCursor(PENCIL_SPRITE, "crosshair");

/** Classic MS Paint tilted paint bucket pouring left; hotspot at the paint drop tip (2, 18). */
const FILL_SPRITE: CursorSprite = {
  rows: [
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
  hotX: 2,
  hotY: 18,
  accent: "b",
};
const FILL = pixelCursor(FILL_SPRITE, "crosshair");

/** Classic MS Paint spray can; hotspot at the top-left spray nozzle mist (3, 4). */
const SPRAY_SPRITE: CursorSprite = {
  rows: [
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
  hotX: 3,
  hotY: 4,
  accent: "b",
};
const SPRAY = pixelCursor(SPRAY_SPRITE, "crosshair");

/** Rubber stamp cursor; hotspot at bottom-center of the stamp pad (9, 15). */
const STAMP_SPRITE: CursorSprite = {
  rows: [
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
  hotX: 9,
  hotY: 15,
  accent: "r",
};
const STAMP = pixelCursor(STAMP_SPRITE, "crosshair");

/** Windows' arrow, 12 × 17: outline `k`, fill `c` in the peer's color. */
const ARROW_SPRITE: CursorSprite = {
  rows: [
    "k...........",
    "kk..........",
    "kck.........",
    "kcck........",
    "kccck.......",
    "kcccck......",
    "kccccck.....",
    "kcccccck....",
    "kccccccck...",
    "kcccccccck..",
    "kccccckkkkk.",
    "kcckcck.....",
    "kck.kcck....",
    "kk..kcck....",
    "k....kcck...",
    ".....kcck...",
    "......kk....",
  ],
  hotX: 0,
  hotY: 0,
  accent: "c",
};

/** Compact peer-colored laser bead so remote lasers never look like a local crosshair. */
const REMOTE_LASER_SPRITE: CursorSprite = {
  rows: [
    "..wwwww..",
    ".wwkkkww.",
    "wwkpppkww",
    "wkpppppkw",
    "wkpppppkw",
    "wkpppppkw",
    "wwkpppkww",
    ".wwkkkww.",
    "..wwwww..",
  ],
  hotX: 4,
  hotY: 4,
  accent: "p",
};

/** Tilted pixel paintbrush with peer-colored bristles; hotspot at the tip (2, 15). */
const REMOTE_BRUSH_SPRITE: CursorSprite = {
  rows: [
    "..............www.",
    ".............wkkkw",
    "............wkookw",
    "...........wkookw.",
    "..........wkookw..",
    ".........wkookw...",
    "........wkookw....",
    ".......wksskw.....",
    "......wksskw......",
    ".....wkkkkw.......",
    "....wkpppkw.......",
    "...wkppppkw.......",
    "..wkppppkw........",
    "..wkpppkw.........",
    ".wkppkkw..........",
    ".wkkkw............",
    ".wwww.............",
    "..................",
  ],
  hotX: 2,
  hotY: 15,
  accent: "p",
};

/** Classic tilted rubber eraser with peer-colored sleeve; hotspot at the rubbing corner (3, 8). */
const REMOTE_ERASER_SPRITE: CursorSprite = {
  rows: [
    ".....wwwwwwwwwww.",
    ".....wkkkkkkkkkw.",
    "....wkpppppppkkw.",
    "...wkpppppppkskw.",
    "..wkpppppppksskw.",
    ".wkkkkkkkkkssskw.",
    ".wkwwwwwwwksskw..",
    ".wkwwwwwwwkskw...",
    ".wkwwwwwwwkkw....",
    ".wkkkkkkkkkw.....",
    ".wwwwwwwwwww.....",
  ],
  hotX: 3,
  hotY: 8,
  accent: "p",
};

/** Classic pixel I-beam for remote text placement; hotspot at center (4, 8). */
const REMOTE_TEXT_SPRITE: CursorSprite = {
  rows: [
    "wwwwwwwww",
    "wkkkwkkkw",
    "wwwwkwwww",
    "...wkw...",
    "...wkw...",
    "...wkw...",
    "...wkw...",
    "...wkw...",
    "...wkw...",
    "...wkw...",
    "...wkw...",
    "...wkw...",
    "...wkw...",
    "...wkw...",
    "wwwwkwwww",
    "wkkkwkkkw",
    "wwwwwwwww",
  ],
  hotX: 4,
  hotY: 8,
};

/** Sprites drawn on the canvas overlay for remote peers, keyed by `CursorKind`. */
export const REMOTE_CURSORS: Readonly<Record<CursorKind, CursorSprite>> = {
  arrow: ARROW_SPRITE,
  pencil: PENCIL_SPRITE,
  laser: REMOTE_LASER_SPRITE,
  brush: REMOTE_BRUSH_SPRITE,
  spray: SPRAY_SPRITE,
  fill: FILL_SPRITE,
  eraser: REMOTE_ERASER_SPRITE,
  text: REMOTE_TEXT_SPRITE,
  stamp: STAMP_SPRITE,
};

/** Remote cursor kind for the currently selected tool. */
export function remoteCursorKind(): CursorKind {
  const { tool } = getState();
  switch (tool) {
    case "pencil":
    case "laser":
    case "brush":
    case "spray":
    case "fill":
    case "eraser":
    case "text":
    case "stamp":
      return tool;
    default:
      return "arrow";
  }
}

function eraserCursor(size: number): string {
  const half = Math.floor(size / 2);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect x="0.5" y="0.5" width="${size - 1}" height="${size - 1}" fill="#fff" stroke="#000" stroke-width="1"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${half} ${half}, crosshair`;
}

const ERASERS = [eraserCursor(10), eraserCursor(16), eraserCursor(22)] as const;

function cursorForState(pan: PanCursorState, grab: boolean): string {
  if (pan === "panning") return "grabbing";
  if (pan === "ready") return "grab";
  const { tool, options } = getState();
  switch (tool) {
    case "select":
      return grab ? "move" : "default";
    case "pencil":
      return PENCIL;
    case "laser":
      return LASER;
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

/**
 * Keeps `canvas`'s CSS cursor synchronized with the active tool, options, pan state, and whether
 * Select hovers a shape it can grab.
 */
export function bindCursors(canvas: HTMLElement): {
  setPanState(state: PanCursorState): void;
  setGrab(grab: boolean): void;
  destroy(): void;
} {
  let pan: PanCursorState = "none";
  let grab = false;
  const render = () => {
    canvas.style.cursor = cursorForState(pan, grab);
  };
  const unsubscribe = subscribe(render);
  render();
  return {
    setPanState(next) {
      if (next === pan) return;
      pan = next;
      render();
    },
    setGrab(next) {
      if (next === grab) return;
      grab = next;
      render();
    },
    destroy: unsubscribe,
  };
}
