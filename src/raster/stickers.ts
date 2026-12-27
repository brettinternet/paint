// Bundled animated stickers (SPEC "Whiteboard extras"): looping pixel art in the 16 colors, so a
// sticker shape stores only an id. Each frame is a character grid: `.` is transparent and every
// other character names a palette color, in palette order.
import { EMPTY } from "./raster";

/** Palette index of each grid character: black, gray, maroon, olive, grEen, teal, navy, purple,
 * white, silver, red, yellow, lime, aqua, blue, fuchsia. */
const COLORS = "kgmoetnpwsrylabf";

/** Frames per second of the one clock every sticker shares. */
export const STICKER_FPS = 3;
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

const bulbBase = [
  "......kssk......",
  "......kggk......",
  "......kssk......",
  "......kggk......",
  ".......kk.......",
  blank,
];

const bulbLitOuter = [
  blank,
  "..y..........y..",
  "...y..kkkk..y...",
  ".....kyyyyk.....",
  "....kywwyyyk....",
  ".yy.kywyyyyk.yy.",
  "....kyyyyyyk....",
  "....kyyyyyyk....",
  ".....kyyyyk.....",
  "...y..kyyk..y...",
  ...bulbBase,
];

const bulbLitInner = [
  blank,
  blank,
  "...y..kkkk..y...",
  ".....kyyyyk.....",
  "....kywwyyyk....",
  "..y.kywyyyyk.y..",
  "....kyyyyyyk....",
  "....kyyyyyyk....",
  ".....kyyyyk.....",
  "......kyyk......",
  ...bulbBase,
];

const bulbDim = [
  blank,
  blank,
  "......kkkk......",
  ".....kssssk.....",
  "....kswwsssk....",
  "....kswssssk....",
  "....kssggssk....",
  "....kssggssk....",
  ".....kssssk.....",
  "......kssk......",
  ...bulbBase,
];

const globeRows = [
  "................",
  ".....kkkkkk.....",
  "...kkwwwwsskk...",
  "..k..........k..",
  ".k............k.",
  ".k............k.",
  "k..............k",
  "k..............k",
  "k..............k",
  "k..............k",
  ".k............k.",
  ".k............k.",
  "..k..........k..",
  "...kkwwwwsskk...",
  ".....kkkkkk.....",
  "................",
];

const worldMap = [
  ".####...######..",
  ".####..#######..",
  "..###..######...",
  "...##...####....",
  "...##...####....",
  "....###.####....",
  "....###..###....",
  "....##...##..##.",
  ".....#...##..##.",
  "................",
];

function globeFrame(shift: number): string[] {
  return globeRows.map((row, y) => {
    const landRow = worldMap[y - 3];
    if (!landRow) return row;
    const left = row.indexOf("k");
    const right = row.lastIndexOf("k");
    return Array.from(row, (ch, x) => {
      if (ch !== "." || x <= left || x >= right) return ch;
      const land = landRow[(x - shift + 16) % 16] === "#";
      if (land) return x + y <= 17 ? "l" : "e";
      if ((x === 4 && y === 4) || (x === 3 && y === 5)) return "a";
      return x + y <= 18 ? "b" : "n";
    }).join("");
  });
}

const envelope = [
  ".kkkkkkkkkkkkkk.",
  ".kkwwwwwwwwwwkk.",
  ".kwkwwwwwwwwkwk.",
  ".kwwkwwwwwwkwwk.",
  ".kwwwkkrrkkwwwk.",
  ".kwwksskksskwwk.",
  ".kwksssssssskwk.",
  ".kksssssssssskk.",
  ".kkkkkkkkkkkkkk.",
];

function sparkleFrame(
  stars: readonly { x: number; y: number; r: number; body: string; tip: string }[],
): string[] {
  const grid = Array.from({ length: 16 }, () => Array.from({ length: 16 }, () => "."));
  const put = (x: number, y: number, c: string) => {
    const row = grid[y];
    if (row && x >= 0 && x < 16) row[x] = c;
  };
  for (const { x, y, r, body, tip } of stars) {
    if (r === 0) {
      put(x, y, tip);
      continue;
    }
    for (let d = 1; d <= r; d++) {
      const c = d === r ? tip : body;
      put(x - d, y, c);
      put(x + d, y, c);
      put(x, y - d, c);
      put(x, y + d, c);
    }
    if (r >= 3) {
      put(x - 1, y - 1, body);
      put(x + 1, y - 1, body);
      put(x - 1, y + 1, body);
      put(x + 1, y + 1, body);
    }
    put(x, y, "w");
  }
  return grid.map((row) => row.join(""));
}

const bombBody = [
  "....kkkkkkk.....",
  "..kkggggkkkkk...",
  ".kggwwgkkkkkkk..",
  ".kgwggkkkkkkkk..",
  "kggggkkkkkkkkkk.",
  "kggkkkkkkkkkkkk.",
  "kggkkkkkkkkkkkk.",
  ".kkkkkkkkkkkkk..",
  ".kkkkkkkkkkkkk..",
  "..kkkkkkkkkkk...",
  "....kkkkkkk.....",
];

const mugBody = [
  "..kkkkkkkkk.....",
  ".kwmmmmmmmwk....",
  ".kwwwwwwwskkkk..",
  ".kwwwwwwwsk.wk..",
  ".kwwwwwwwsk.wk..",
  ".kwwwwwwwskkkk..",
  ".kwwwwwwwsk.....",
  "..kwwwwwsk......",
  "...kkkkkk.......",
  "..gggggggg......",
];

function coffeeFrame(phase: number): string[] {
  const wave = [0, 1, 0, -1];
  const steam = Array.from({ length: 6 }, (_, y) => {
    if (y === 5) return blank;
    const row = Array.from({ length: 16 }, () => ".");
    const c = y === 0 ? "s" : "g";
    const shift = wave[(y + phase) % 4] ?? 0;
    row[4 + shift] = c;
    row[8 + shift] = c;
    return row.join("");
  });
  return [...steam, ...mugBody];
}

const trophyBase = [
  blank,
  "...kkkkkkkkkk...",
  ".kkkkyyyyyykkkk.",
  "k..kyyyyyyyyk..k",
  "k..kyyyyyyyok..k",
  ".k.kyyyyyyook.k.",
  "..kkyyyyyyookk..",
  "....kyyyyook....",
  ".....kyyook.....",
  "......kyok......",
  "......kyok......",
  ".....kkyokk.....",
  "....kmmmmmmk....",
  "...kmmmmmmmmk...",
  "...kkkkkkkkkk...",
  blank,
];

function trophyFrame(glint: number | undefined, spark?: [number, number]): string[] {
  return trophyBase.map((row, y) =>
    Array.from(row, (ch, x) => {
      if (spark && x === spark[0] && y === spark[1]) return "y";
      if ((ch === "y" || ch === "o") && y <= 8) {
        if (glint !== undefined && (x + y === glint || x + y === glint + 1)) return "w";
        if (glint === undefined && x === 5 && (y === 3 || y === 4)) return "w";
      }
      return ch;
    }).join(""),
  );
}

const constructionOn = [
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
];

const constructionOff = [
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
];

const newRed = [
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
];

const newYellow = [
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
];

function floppyFrame(slot: string, led: string): string[] {
  return [
    blank,
    ".kkkkkkkkkkkkk..",
    `.kbk${slot}kbk.`,
    `.kbk${slot}knk.`,
    `.kbk${slot}knk.`,
    `.kbk${slot}knk.`,
    ".kbkkkkkkkkkknk.",
    ".kbbbbbbbbbbbnk.",
    ".kbkkkkkkkkkknk.",
    ".kbkrrrrrrrrknk.",
    ".kbkwwwwwwwwknk.",
    ".kbkwggggggwknk.",
    `.k${led}kwwwwwwwwknk.`,
    `.k${led}kwggggwwwknk.`,
    ".kkkkkkkkkkkkkk.",
    blank,
  ];
}

function computerFrame(cursor: boolean): string[] {
  const c = cursor ? "ll" : "kk";
  return [
    blank,
    ".kkkkkkkkkkkkkk.",
    ".kwwwwwwwwwwwgk.",
    ".kwkkkkkkkkkkgk.",
    `.kwklkk${c}kkkkgk.`,
    `.kwkklk${c}kkkkgk.`,
    `.kwklkk${c}kkkkgk.`,
    ".kwkkkkkkkkkkgk.",
    ".kwssssssssglgk.",
    ".kggggggggggggk.",
    ".kkkkkkkkkkkkkk.",
    ".....kggggk.....",
    "...kkwwwwsskk...",
    "..kssssssssggk..",
    "..kkkkkkkkkkkk..",
    blank,
  ];
}

const computerOn = computerFrame(true);
const computerOff = computerFrame(false);

function cdFrame(phase: number): string[] {
  const theta = (phase * Math.PI) / 4;
  return Array.from({ length: 16 }, (_, y) =>
    Array.from({ length: 16 }, (_, x) => {
      const dx = x - 7.5;
      const dy = y - 7.5;
      const d = Math.hypot(dx, dy);
      if (d > 7.1 || d <= 1.2) return ".";
      if (d > 6.1 || d <= 1.9) return "k";
      if (d <= 2.7) return x + y < 15 ? "w" : "g";
      let diff = (((Math.atan2(dy, dx) - theta) % Math.PI) + Math.PI) % Math.PI;
      if (diff > Math.PI / 2) diff -= Math.PI;
      if (Math.abs(diff) < 0.22) return "w";
      if (diff >= 0.22 && diff < 0.45) return "a";
      if (diff >= 0.45 && diff < 0.65) return "l";
      if (diff <= -0.22 && diff > -0.45) return "f";
      if (diff <= -0.45 && diff > -0.65) return "y";
      return x + y > 20 ? "g" : "s";
    }).join(""),
  );
}

const handArt = [
  "....kkk......",
  "...kwwk......",
  "kkkkwwkkkkkk.",
  "kbbkwwwwwwwwk",
  "kbbkwwwwwwssk",
  "kbbkwwkkkkkk.",
  "kbbkwwkwwwk..",
  "kbbkwwkkkkk..",
  "kbnkwwkwwk...",
  "kbnkwwkkkk...",
  "kkkksskwk....",
  "....kkkkk....",
];

function handFrame(shift: number): string[] {
  const left = ".".repeat(1 + shift);
  const right = ".".repeat(2 - shift);
  return [blank, blank, ...handArt.map((row) => `${left}${row}${right}`), blank, blank];
}

const eyesBase = [
  blank,
  blank,
  blank,
  "...kkk....kkk...",
  "..kwwwk..kwwwk..",
  ".kwwwwwkkwwwwwk.",
  ".kwwwwwkkwwwwwk.",
  ".kwwwwwkkwwwwwk.",
  ".kwwwwwkkwwwwwk.",
  ".kwwwwwkkwwwwwk.",
  ".kwwwwwkkwwwwwk.",
  "..ksssk..ksssk..",
  "...kkk....kkk...",
  blank,
  blank,
  blank,
];

function eyesFrame(offset: number): string[] {
  const grid = eyesBase.map((row) => Array.from(row));
  for (const baseX of [2, 9]) {
    const x0 = baseX + offset;
    for (let dy = 0; dy < 3; dy++) {
      const row = grid[6 + dy] as string[];
      for (let dx = 0; dx < 3; dx++) {
        row[x0 + dx] = "k";
      }
    }
  }
  return grid.map((row) => row.join(""));
}

const coolBase = [
  blank,
  ".....kkkkkk.....",
  "...kkyyyyyykk...",
  "..kywyyyyyyyyk..",
  ".kyyyyyyyyyyyyk.",
  ".kkkkkkkkkkkkkk.",
  ".kykkkkkkkkkkyk.",
  ".kykkkkyykkkkyk.",
  ".kyykkyyyykkyyk.",
  ".kyyyyyyyyyyyyk.",
  ".kyykyyyyyykyyk.",
  ".kyyykkkkkkyyyk.",
  "..kyyyyyyyyyyk..",
  "...kkyyyyyykk...",
  ".....kkkkkk.....",
  blank,
];

function coolFrame(glint: number | undefined): string[] {
  if (glint === undefined) return coolBase;
  const grid = coolBase.map((row) => Array.from(row));
  const row6 = grid[6] as string[];
  const row7 = grid[7] as string[];
  for (const lensX of [3, 9]) {
    row6[lensX + 1 + glint] = "w";
    row7[lensX + glint] = "w";
  }
  return grid.map((row) => row.join(""));
}

function eqFrame(
  levels: readonly [number, number, number, number],
  peaks: readonly [number, number, number, number],
): string[] {
  const grid = Array.from({ length: 16 }, () => Array.from("kkkkkkkkkkkkkkkk"));
  grid[0] = Array.from(blank);
  grid[2] = Array.from("knnnnnnnnnnnnssk");
  grid[13] = Array.from("kssssssssssssssk");
  grid[15] = Array.from(blank);
  const barCols = [1, 5, 9, 13];
  barCols.forEach((x0, i) => {
    const level = levels[i] ?? 0;
    const peak = peaks[i] ?? 0;
    for (let y = 12; y >= 13 - level && y >= 3; y--) {
      const c = y >= 10 ? "l" : y >= 7 ? "y" : "r";
      const row = grid[y] as string[];
      row[x0] = c;
      row[x0 + 1] = c;
    }
    const peakY = 12 - peak;
    if (peakY >= 3 && peakY <= 12) {
      const row = grid[peakY] as string[];
      row[x0] = "w";
      row[x0 + 1] = "w";
    }
  });
  return grid.map((row) => row.join(""));
}

const ufoLights = ["l", "y", "r", "a"];

function ufoFrame(top: number, phase: number): string[] {
  const light = (i: number) => ufoLights[(i + phase) % 4] ?? "l";
  const saucer = [
    ".....kkkkkk.....",
    "....kwaaaatk....",
    "...kwwaaaattk...",
    "..kkwwwwwwwwkk..",
    ".kssssssssssssk.",
    `kgg${light(0)}gg${light(1)}gg${light(2)}gg${light(3)}ggk`,
    ".kggggggggggggk.",
    "...kksssssskk...",
    ".....kkkkkk.....",
  ];
  const shadow = {
    2: ".....gggggg.....",
    3: "....gggggggg....",
    4: "...gggggggggg...",
  }[top];
  return [
    ...Array.from({ length: top }, () => blank),
    ...saucer,
    ...Array.from({ length: 14 - top - saucer.length }, () => blank),
    shadow ?? blank,
    blank,
  ];
}

export const STICKERS: readonly Sticker[] = [
  sticker("construction", "Under construction", [
    constructionOn,
    constructionOn,
    constructionOff,
    constructionOff,
  ]),
  sticker("star", "Spinning star", [starFull, starHalf, starEdge, starHalf]),
  sticker("new", "Blinking NEW", [newRed, newRed, newYellow, newYellow]),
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
  sticker("heart", "Beating heart", [heartBig, heartSmall, heartBig, heartBig]),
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
  sticker("lightbulb", "Lightbulb", [bulbLitOuter, bulbLitInner, bulbDim, bulbLitInner]),
  sticker("globe", "Spinning globe", [0, 4, 8, 12].map(globeFrame)),
  sticker(
    "mail",
    "Mail",
    [3, 2, 3, 4].map((top) => {
      const shadow = {
        2: "....gggggggg....",
        3: "..gggggggggggg..",
        4: ".gggggggggggggg.",
      }[top];
      return [
        ...Array.from({ length: top }, () => blank),
        ...envelope,
        ...Array.from({ length: 14 - top - envelope.length }, () => blank),
        shadow ?? blank,
        blank,
      ];
    }),
  ),
  sticker("sparkles", "Sparkles", [
    sparkleFrame([
      { x: 5, y: 5, r: 3, body: "y", tip: "o" },
      { x: 11, y: 11, r: 2, body: "a", tip: "t" },
      { x: 12, y: 3, r: 1, body: "y", tip: "o" },
    ]),
    sparkleFrame([
      { x: 5, y: 5, r: 2, body: "y", tip: "o" },
      { x: 11, y: 11, r: 3, body: "a", tip: "t" },
      { x: 12, y: 3, r: 2, body: "y", tip: "o" },
    ]),
    sparkleFrame([
      { x: 5, y: 5, r: 1, body: "y", tip: "o" },
      { x: 11, y: 11, r: 2, body: "a", tip: "t" },
      { x: 12, y: 3, r: 3, body: "y", tip: "o" },
    ]),
    sparkleFrame([
      { x: 5, y: 5, r: 2, body: "y", tip: "o" },
      { x: 11, y: 11, r: 1, body: "a", tip: "t" },
      { x: 12, y: 3, r: 2, body: "y", tip: "o" },
    ]),
  ]),
  sticker("bomb", "Bomb", [
    [
      "............r...",
      "..........r.y.r.",
      ".........ooywy..",
      "........o...y.r.",
      "......kggk..r...",
      ...bombBody,
    ],
    [
      "..........y...y.",
      "...........r.r..",
      ".........ooywy..",
      "........o..r.r..",
      "......kggky...y.",
      ...bombBody,
    ],
    [
      blank,
      "...........ryr..",
      ".........ooryr..",
      "........o..rrr..",
      "......kggk......",
      ...bombBody,
    ],
    [
      ".........r....y.",
      "............y...",
      ".........oo.wr..",
      "........o.....r.",
      "......kggk.y....",
      ...bombBody,
    ],
  ]),
  sticker("coffee", "Coffee mug", [0, 1, 2, 3].map(coffeeFrame)),
  sticker("trophy", "Trophy", [
    trophyFrame(7, [1, 0]),
    trophyFrame(10),
    trophyFrame(13, [14, 0]),
    trophyFrame(undefined),
  ]),
  sticker("floppy", "Floppy disk", [
    floppyFrame("nnwssksg", "l"),
    floppyFrame("nwssksgk", "l"),
    floppyFrame("wssksgkg", "e"),
    floppyFrame("nwssksgk", "e"),
  ]),
  sticker("computer", "CRT monitor", [computerOn, computerOn, computerOff, computerOff]),
  sticker("cd", "Spinning CD-ROM", [0, 1, 2, 3].map(cdFrame)),
  sticker("hand", "Pointing hand", [0, 1, 2, 1].map(handFrame)),
  sticker("eyes", "Glancing eyes", [2, 1, 0, 1].map(eyesFrame)),
  sticker("cool", "Cool smiley", [0, 1, 2, undefined].map(coolFrame)),
  sticker("eq", "Equalizer", [
    eqFrame([5, 8, 4, 6], [6, 9, 6, 7]),
    eqFrame([7, 6, 7, 4], [8, 8, 8, 6]),
    eqFrame([4, 7, 8, 5], [7, 8, 9, 6]),
    eqFrame([6, 5, 6, 8], [7, 7, 8, 9]),
  ]),
  sticker("ufo", "Hovering UFO", [ufoFrame(3, 0), ufoFrame(2, 1), ufoFrame(3, 2), ufoFrame(4, 3)]),
];

const byId = new Map(STICKERS.map((s) => [s.id, s]));

/** The bundled sticker with this id, or undefined for an unknown one. */
export function getSticker(id: unknown): Sticker | undefined {
  return typeof id === "string" ? byId.get(id) : undefined;
}

/** A sticker shape's pixel scale, 1–4. */
export const stickerScale = (scale: number | undefined) =>
  Math.min(Math.max(Math.round(scale ?? 1), 1), 4);
