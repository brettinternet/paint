import { registerCommand } from "../commands/registry";
import { FILL_WINDOW } from "../raster/fill";
import type { FillRequest, FillResponse } from "../raster/fill.worker";
import { pixelIcon } from "../ui/icon";
import { getState } from "../ui/store";
import { colors } from "./draw";
import type { Point, Tool } from "./registry";
import type { SelectHost } from "./select";

export type FillHost = Pick<SelectHost, "doc" | "query"> & {
  /** Shows a transient status message. */
  showMessage(text: string): void;
};

const blank = ".".repeat(16);

const fillBackgroundIcon = pixelIcon([
  blank,
  ".kkkkkkkkkkkkkk.",
  ".kbbbbbbbbbbbbk.",
  ".kbbbbbbbbbbbbk.",
  ".kbbkkkkkkkkbbk.",
  ".kbbkwwwwwwkbbk.",
  ".kbbkwwwwwwkbbk.",
  ".kbbkwwwwwwkbbk.",
  ".kbbkwwwwwwkbbk.",
  ".kbbkwwwwwwkbbk.",
  ".kbbkwwwwwwkbbk.",
  ".kbbkkkkkkkkbbk.",
  ".kbbbbbbbbbbbbk.",
  ".kbbbbbbbbbbbbk.",
  ".kkkkkkkkkkkkkk.",
  blank,
]);

/**
 * Fills the enclosed area under the press with the acting color, once, on release. The shapes in a
 * FILL_WINDOW square around the seed are flooded in a worker, and the region is committed as a
 * `fill` shape to the document of the click. An open area writes nothing and says so; a seed already
 * in the color writes nothing. `settled` resolves once every fill in flight has landed.
 */
export function fillTool(
  host: FillHost,
): Tool & { settled(): Promise<void>; registerCommands(): void } {
  let worker: Worker | undefined;
  let seed: Point | undefined;
  let next = 0;
  const pending = new Map<number, (result: FillResponse["result"]) => void>();
  let idle = Promise.resolve();

  const flood = (request: Omit<FillRequest, "id">) => {
    if (!worker) {
      worker = new Worker(new URL("../raster/fill.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<FillResponse>) => {
        pending.get(data.id)?.(data.result);
        pending.delete(data.id);
      };
    }
    const id = next++;
    const w = worker;
    return new Promise<FillResponse["result"]>((resolve) => {
      pending.set(id, resolve);
      w.postMessage({ id, ...request } satisfies FillRequest);
    });
  };

  return {
    id: "fill",
    label: "Fill with color",
    shortcut: "F",
    options: [],
    actions: [{ command: "edit.fill-background", icon: fillBackgroundIcon }],
    icon: pixelIcon([
      blank,
      ".......kk.......",
      "......k..k......",
      ".....k....k.....",
      ".....k..k..k....",
      "....k..k.k..k...",
      "...k..kkkk...k..",
      "..bbkksssss...k.",
      ".bbbkksssssssk..",
      ".bb..kssssssk...",
      ".bb...kssssk....",
      ".bb....kssk.....",
      ".bb.....kk......",
      "..b.............",
      blank,
      blank,
    ]),
    down(event) {
      seed = event.button === "eraser" ? undefined : [event.x, event.y];
    },
    up(event) {
      if (!seed) return;
      const [x, y] = seed;
      seed = undefined;
      const half = FILL_WINDOW / 2;
      // Stickers float above the picture, so they bound no area.
      const shapes = host
        .query({ x0: x - half, y0: y - half, x1: x + half, y1: y + half })
        .filter((s) => s.type !== "sticker");
      const color = colors(event).act;
      const doc = host.doc;
      const done = flood({ shapes, x, y, color, bg: doc.background() }).then((result) => {
        if (result === "open") host.showMessage("Area isn't closed");
        else if (result !== "same") doc.add({ type: "fill", ...result, fill: color });
      });
      idle = Promise.all([idle, done]).then(() => {});
    },
    cancel() {
      seed = undefined;
    },
    settled: () => idle,
    registerCommands() {
      registerCommand({
        id: "edit.fill-background",
        label: "Fill background",
        hint: "Sets the canvas background to the primary color.",
        menu: "Edit",
        separator: true,
        enabled: () => host.doc.canSetBackground() && host.doc.background() !== getState().primary,
        run: () => host.doc.setBackground(getState().primary),
      });
    },
  };
}
