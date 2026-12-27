import { pixelIcon } from "../ui/icon";
import type { Point, Tool } from "./registry";

export type LaserHost = {
  /** Adds world points to this tab's laser, a new stroke when `start`; nothing is stored. */
  laser(points: readonly Point[], start: boolean): void;
};

const blank = ".".repeat(16);

/** Ephemeral pointer stroke in the sender's presence color; fades out and is never stored. */
export function laserTool(host: LaserHost): Tool {
  let lasing = false;
  return {
    id: "laser",
    label: "Laser",
    shortcut: "K",
    options: [],
    icon: pixelIcon([
      blank,
      ".r.r.r..........",
      "..rrr...........",
      ".rrwrr..........",
      "..rrr...........",
      ".r.r.r..........",
      "......rkk.......",
      "......kswk......",
      ".......kswk.....",
      "........ksrk....",
      ".........kswk...",
      "..........kswk..",
      "...........kggk.",
      "............kk..",
      blank,
      blank,
    ]),
    down(event) {
      if (event.button === "eraser") return;
      lasing = true;
      host.laser([[event.x, event.y]], true);
    },
    move(event) {
      if (lasing) host.laser(event.points, false);
    },
    up() {
      lasing = false;
    },
    cancel() {
      lasing = false;
    },
  };
}
