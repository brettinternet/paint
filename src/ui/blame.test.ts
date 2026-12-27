import { expect, test } from "bun:test";
import type { Shape } from "../doc";
import { selectionHint } from "./blame";

test("the selection line shows size, then the author only when every shape shares one", () => {
  const box = (id: string, by?: Shape["by"]): Shape => ({
    id,
    z: 0,
    type: "rect",
    x: 0,
    y: 0,
    w: 120,
    h: 48,
    stroke: 0,
    ...(by ? { by } : {}),
  });
  const bot = { name: "Claude", agent: true as const };
  expect(selectionHint([])).toBe("");
  expect(selectionHint([box("a")])).toBe("Rect 120x48");
  expect(selectionHint([box("a", bot)])).toBe("Rect 120x48 · by Claude (agent)");
  expect(selectionHint([box("a", bot), box("b", bot)])).toBe("2 shapes · by Claude (agent)");
  expect(selectionHint([box("a", bot), box("b", { name: "Claude" })])).toBe("2 shapes");
  expect(selectionHint([box("a", bot), box("b")])).toBe("2 shapes");
});
