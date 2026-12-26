// Runs a fill off the main thread: a worst-case flood takes over 100 ms at 4× CPU throttle.
import type { Shape } from "../doc";
import { FILL_WINDOW, type FillRegion, floodFill } from "./fill";
import { createRaster, EMPTY } from "./raster";
import { drawShape, loadEmojiFor } from "./shape";

export type FillRequest = { id: number; shapes: Shape[]; x: number; y: number; color: number };
export type FillResponse = { id: number; result: FillRegion | "same" | "open" };

const half = FILL_WINDOW / 2;
const scratch = createRaster(0, 0, FILL_WINDOW, FILL_WINDOW);

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<FillRequest>) => void;
  postMessage(message: FillResponse, transfer: Transferable[]): void;
};

scope.onmessage = async ({ data: { id, shapes, x, y, color } }) => {
  // The flood must see the emoji the user sees, not their placeholders.
  await loadEmojiFor(shapes);
  scratch.x = x - half;
  scratch.y = y - half;
  scratch.data.fill(EMPTY);
  for (const shape of shapes) drawShape(scratch, shape);
  const result = floodFill(scratch, x, y, color);
  scope.postMessage({ id, result }, typeof result === "string" ? [] : [result.spans.buffer]);
};
