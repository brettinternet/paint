// Bundled animated stickers (SPEC "Whiteboard extras"): looping pixel art in the 16 colors, so a
// sticker shape stores only an id. Each frame is a character grid: `.` is transparent and every
// other character names a palette color, in palette order.
import { EMPTY } from "./raster";

/** Palette index of each grid character: black, gray, maroon, olive, grEen, teal, navy, purple,
 * white, silver, red, yellow, lime, aqua, blue, fuchsia. */
const COLORS = "kgmoetnpwsrylabf";

/** Frames per second of the one clock every sticker shares. */
export const STICKER_FPS = 6;
/** Largest frame side in pixels. */
const MAX_SIDE = 32;

export type Sticker = {
  id: string;
  label: string;
  width: number;
  height: number;
  /** Palette indices row by row, EMPTY for transparent; frame 0 is the still image. */
  frames: readonly Uint8Array[];
};

function sticker(id: string, label: string, grids: readonly (readonly string[])[]): Sticker {
  const height = grids[0]?.length ?? 0;
  const width = grids[0]?.[0]?.length ?? 0;
  if (!width || width > MAX_SIDE || height > MAX_SIDE || grids.length < 2 || grids.length > 8) {
    throw new Error(`sticker "${id}" needs 2–8 frames of at most ${MAX_SIDE}×${MAX_SIDE}`);
  }
  const frames = grids.map((rows) => {
    if (rows.length !== height || rows.some((row) => row.length !== width)) {
      throw new Error(`sticker "${id}" frames must all be ${width}×${height}: ${rows.join("|")}`);
    }
    return Uint8Array.from(rows.join(""), (c) => {
      if (c === ".") return EMPTY;
      const i = COLORS.indexOf(c);
      if (i < 0) throw new Error(`sticker "${id}" has unknown color "${c}"`);
      return i;
    });
  });
  return { id, label, width, height, frames };
}

const blank = ".".repeat(16);

const starFull = [
  blank,
  ".......kk.......",
  "......kyyk......",
  "......kyyk......",
  ".....kyyyyk.....",
  "kkkkkkyyyykkkkkk",
  ".kyyyyyyyyyyyyk.",
  "..kyyyyyyyyyyk..",
  "...kyyyyyyyyk...",
  "....kyyyyyyk....",
  "....kyyyyyyk....",
  "...kyyyyyyyyk...",
  "...kyyykkyyyk...",
  "..kyyk....kyyk..",
  "..kkk......kkk..",
  blank,
];

const starHalf = [
  blank,
  ".......kk.......",
  "......kyyk......",
  "......kyyk......",
  "......kyyk......",
  "....kkkyykkk....",
  "....kyyyyyyk....",
  ".....kyyyyk.....",
  ".....kyyyyk.....",
  "......kyyk......",
  "......kyyk......",
  ".....kyyyyk.....",
  ".....kyyyyk.....",
  ".....kykkyk.....",
  ".....kk..kk.....",
  blank,
];

const starEdge = [
  blank,
  ".......kk.......",
  ...Array.from({ length: 12 }, () => "......kyyk......"),
  ".......kk.......",
  blank,
];

const heartBig = [
  blank,
  "..kkkk....kkkk..",
  ".krrrrk..krrrrk.",
  "krrwwrrkkrrrrrrk",
  "krwwrrrrrrrrrrrk",
  "krwrrrrrrrrrrrrk",
  "krrrrrrrrrrrrrrk",
  ".krrrrrrrrrrrrk.",
  "..krrrrrrrrrrk..",
  "...krrrrrrrrk...",
  "....krrrrrrk....",
  ".....krrrrk.....",
  "......krrk......",
  ".......kk.......",
  blank,
  blank,
];

const heartSmall = [
  blank,
  blank,
  blank,
  "....kkk..kkk....",
  "...krrrkkrrrk...",
  "...krwrrrrrrk...",
  "...krrrrrrrrk...",
  "....krrrrrrk....",
  ".....krrrrk.....",
  "......krrk......",
  ".......kk.......",
  blank,
  blank,
  blank,
  blank,
  blank,
];

const popperCone = [
  "...kkkkkkkkkk...",
  "...kfyfyfyfyk...",
  "....kyfyfyfk....",
  "....kfyfyfyk....",
  ".....kyfyfk.....",
  ".....kfyfyk.....",
  "......kyfk......",
  ".......kk.......",
];

export const STICKERS: readonly Sticker[] = [
  sticker("construction", "Under construction", [
    [
      "...y........y...",
      "....y..kk..y....",
      "......kyyk......",
      "..yy..kyyk..yy..",
      "......kkkk......",
      ".......kk.......",
      "kkkkkkkkkkkkkkkk",
      "kyyykkkyyykkkyyk",
      "kyykkkyyykkkyyyk",
      "kykkkyyykkkyyykk",
      "kkkkyyykkkyyykkk",
      "kkkkkkkkkkkkkkkk",
      "..kk........kk..",
      "..kk........kk..",
      "..kk........kk..",
      ".kkkk......kkkk.",
    ],
    [
      blank,
      ".......kk.......",
      "......kook......",
      "......kook......",
      "......kkkk......",
      ".......kk.......",
      "kkkkkkkkkkkkkkkk",
      "kyyykkkyyykkkyyk",
      "kyykkkyyykkkyyyk",
      "kykkkyyykkkyyykk",
      "kkkkyyykkkyyykkk",
      "kkkkkkkkkkkkkkkk",
      "..kk........kk..",
      "..kk........kk..",
      "..kk........kk..",
      ".kkkk......kkkk.",
    ],
  ]),
  sticker("star", "Spinning star", [starFull, starHalf, starEdge, starHalf]),
  sticker("new", "Blinking NEW", [
    [
      blank,
      blank,
      blank,
      blank,
      ".rrrrrrrrrrrrrr.",
      "rrrrrrrrrrrrrrrr",
      "ryrryryyyryrrryr",
      "ryyryryrrryrrryr",
      "ryryyryyrryryryr",
      "ryrryryrrryryryr",
      "ryrryryyyrryryrr",
      "rrrrrrrrrrrrrrrr",
      ".rrrrrrrrrrrrrr.",
      blank,
      blank,
      blank,
    ],
    [
      blank,
      blank,
      blank,
      blank,
      ".yyyyyyyyyyyyyy.",
      "yyyyyyyyyyyyyyyy",
      "yryyryrrryryyyry",
      "yrryryryyyryyyry",
      "yryrryrryyryryry",
      "yryyryryyyryryry",
      "yryyryrrryyryryy",
      "yyyyyyyyyyyyyyyy",
      ".yyyyyyyyyyyyyy.",
      blank,
      blank,
      blank,
    ],
  ]),
  sticker(
    "arrow",
    "Bouncing arrow",
    [1, 3, 5, 3].map((top) => {
      const arrow = [
        "......kkkk......",
        "......krrk......",
        "......krrk......",
        "......krrk......",
        "...kkkkrrkkkk...",
        "....krrrrrrk....",
        ".....krrrrk.....",
        "......krrk......",
        ".......kk.......",
      ];
      const shadow = { 1: "......gggg......", 3: ".....gggggg.....", 5: "....gggggggg...." }[top];
      return [
        ...Array.from({ length: top }, () => blank),
        ...arrow,
        ...Array.from({ length: 15 - top - arrow.length }, () => blank),
        shadow ?? blank,
      ];
    }),
  ),
  sticker("flame", "Flame", [
    [
      blank,
      ".......r........",
      ".......rr.......",
      "......rrr.......",
      "......rrrr..r...",
      ".....rryrr.rr...",
      ".r...rryyrrrr...",
      ".rr.rryyyrrrr...",
      ".rrrrryyyyrrr.r.",
      "..rrryyyyyyrrrr.",
      "..rryyywyyyyrr..",
      "..rryywwwyyyrr..",
      "..rryywwwwyyrr..",
      "...rryywwyyrr...",
      "....rrryyyrr....",
      "......rrrr......",
    ],
    [
      blank,
      "......r.........",
      "......rr........",
      ".....rrr....r...",
      ".....rrrr...r...",
      "....rrryr..rr...",
      "....rryyrr.rr...",
      "..r.rryyyrrrr...",
      "..rrrryyyyrrr...",
      "..rrryyyyyyrrr..",
      ".rrryyyyywyyrr..",
      "..rryywwwyyyrr..",
      "..rryywwwwyyrr..",
      "...rryywwyyrr...",
      "....rrryyyrr....",
      "......rrrr......",
    ],
    [
      blank,
      "........r.......",
      "........rr......",
      "...r....rrr.....",
      "...rr..rrrr.....",
      "...rr.rryrr.....",
      "...rrrryyrrr....",
      "...rrryyyrrr.r..",
      "..rrrryyyyrrrr..",
      "..rrryyyyyyrrr..",
      "..rryyywyyyyrrr.",
      "..rryywwwyyyrr..",
      "..rryywwwwyyrr..",
      "...rryywwyyrr...",
      "....rrryyyrr....",
      "......rrrr......",
    ],
  ]),
  sticker("smiley", "Dancing smiley", [
    [
      blank,
      "...kkkkkkkk.....",
      "..kyyyyyyyyk....",
      ".kyyyyyyyyyyk...",
      ".kyykyyyykyyk...",
      ".kyykyyyykyyk...",
      ".kyyyyyyyyyyk...",
      ".kykyyyyyykyk...",
      ".kyykyyyykyyk...",
      "..kyykkkkyyk....",
      "...kkkkkkkk.....",
      ".....k..k.......",
      "....k....k......",
      "...k......k.....",
      "..kk.......kk...",
      blank,
    ],
    [
      blank,
      ".....kkkkkkkk...",
      "....kyyyyyyyyk..",
      "...kyyyyyyyyyyk.",
      "...kyykyyyykyyk.",
      "...kyykyyyykyyk.",
      "...kyyyyyyyyyyk.",
      "...kykyyyyyykyk.",
      "...kyykyyyykyyk.",
      "....kyykkkkyyk..",
      ".....kkkkkkkk...",
      ".......k..k.....",
      "......k....k....",
      ".....k......k...",
      "...kk.......kk..",
      blank,
    ],
  ]),
  sticker("popper", "Party popper", [
    [
      blank,
      blank,
      blank,
      blank,
      blank,
      "......b..r......",
      ".....r.ly.b.....",
      "......a.f.......",
      ...popperCone,
    ],
    [
      blank,
      blank,
      "....b......r....",
      ".......y........",
      "..r..l....a..b..",
      ".....f..r.......",
      "...a.......y....",
      "......b..l......",
      ...popperCone,
    ],
    [
      ".b....r....y....",
      "..........f...b.",
      "...l............",
      "r.......a.......",
      ".......f.....r..",
      "..y..........l..",
      "........r.......",
      "....b.....a.....",
      ...popperCone,
    ],
  ]),
  sticker("heart", "Beating heart", [heartBig, heartSmall]),
  sticker("hourglass", "Hourglass", [
    [
      ".mmmmmmmmmmmmmm.",
      "..kwwwwwwwwwwk..",
      "..kyyyyyyyyyyk..",
      "...kyyyyyyyyk...",
      "....kyyyyyyk....",
      ".....kyyyyk.....",
      "......kyyk......",
      "......kyyk......",
      "......kyyk......",
      ".....kwwwwk.....",
      "....kwwwwwwk....",
      "...kwwwwwwwwk...",
      "..kwwwwwwwwwwk..",
      "..kwwwwyywwwwk..",
      ".mmmmmmmmmmmmmm.",
      blank,
    ],
    [
      ".mmmmmmmmmmmmmm.",
      "..kwwwwwwwwwwk..",
      "..kwwwwwwwwwwk..",
      "...kwwwwwwwwk...",
      "....kyyyyyyk....",
      ".....kyyyyk.....",
      "......kyyk......",
      "......kyyk......",
      "......kyyk......",
      ".....kwwwwk.....",
      "....kwwwwwwk....",
      "...kwwwwwwwwk...",
      "..kwwwwyywwwwk..",
      "..kwwyyyyyywwk..",
      ".mmmmmmmmmmmmmm.",
      blank,
    ],
    [
      ".mmmmmmmmmmmmmm.",
      "..kwwwwwwwwwwk..",
      "..kwwwwwwwwwwk..",
      "...kwwwwwwwwk...",
      "....kwwwwwwk....",
      ".....kwwwwk.....",
      "......kyyk......",
      "......kyyk......",
      "......kyyk......",
      ".....kwwwwk.....",
      "....kwwyywwk....",
      "...kwyyyyyywk...",
      "..kyyyyyyyyyyk..",
      "..kyyyyyyyyyyk..",
      ".mmmmmmmmmmmmmm.",
      blank,
    ],
    [
      ".mmmmmmmmmmmmmm.",
      "..kwwwwwwwwwwk..",
      "..kwwwwwwwwwwk..",
      "...kwwwwwwwwk...",
      "....kwwwwwwk....",
      ".....kwwwwk.....",
      "......kwwk......",
      "......kwwk......",
      "......kwwk......",
      ".....kwwwwk.....",
      "....kyyyyyyk....",
      "...kyyyyyyyyk...",
      "..kyyyyyyyyyyk..",
      "..kyyyyyyyyyyk..",
      ".mmmmmmmmmmmmmm.",
      blank,
    ],
  ]),
];

const byId = new Map(STICKERS.map((s) => [s.id, s]));

/** The bundled sticker with this id, or undefined for an unknown one. */
export function getSticker(id: unknown): Sticker | undefined {
  return typeof id === "string" ? byId.get(id) : undefined;
}

/** A sticker shape's pixel scale, 1–4. */
export const stickerScale = (scale: number | undefined) =>
  Math.min(Math.max(Math.round(scale ?? 1), 1), 4);
