import { spray } from "../raster/raster";
import { pixelIcon } from "../ui/icon";
import { colors, type DrawHost, option, type PathShape, pathStroke, rasterIcon } from "./draw";
import type { Point, Tool, ToolOption } from "./registry";

const blank = ".".repeat(16);

/** Pointer samples per second while the spray can is down. */
export const SPRAY_HZ = 60;

export const spraySize: ToolOption = {
  key: "size",
  label: "Spray size",
  default: 2,
  choices: ["Small", "Medium", "Large"].map((label, i) => ({
    value: i + 1,
    label,
    icon: rasterIcon((r) => spray(r, 7, 7, [0, 0], 1, 3 + 2 * i, 8 + 8 * i, 0)),
  })),
};

const randomSeed = () => crypto.getRandomValues(new Int32Array(1))[0] as number;

/**
 * Samples the pointer at SPRAY_HZ while down, so dwelling in place adds points and therefore
 * dots. Each path gets a fresh seed; the dots are drawn from (points, seed, size) alone.
 */
export function sprayTool(host: DrawHost): Tool {
  const id = "spray";
  const stroke = pathStroke(host, false);
  let at: Point = [0, 0];
  let timer: ReturnType<typeof setInterval> | undefined;
  const stop = () => {
    clearInterval(timer);
    timer = undefined;
  };

  return {
    id,
    label: "Spray can",
    shortcut: "A",
    options: [spraySize],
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
    down(event) {
      if (event.button === "eraser") return;
      stop();
      const color = colors(event).act;
      const size = option<number>(id, spraySize);
      const make = (x: number, y: number): PathShape => ({
        type: "path",
        brush: "spray",
        x,
        y,
        points: [],
        stroke: color,
        size,
        seed: randomSeed(),
      });
      at = [event.x, event.y];
      stroke.begin(make, event.x, event.y);
      timer = setInterval(() => stroke.add([at]), 1000 / SPRAY_HZ);
    },
    move(event) {
      at = [event.x, event.y];
    },
    up() {
      stop();
      stroke.commit();
    },
    cancel() {
      stop();
      stroke.cancel();
    },
  };
}
