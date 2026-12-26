import "./tools/stubs";
import { PaintDoc } from "./doc";
import { bindInput } from "./input/dom";
import { Input } from "./input/input";
import { Renderer } from "./render/renderer";
import { getActiveTool, getTools } from "./tools/registry";
import { mountShell } from "./ui/shell";
import { getState, setState } from "./ui/store";

// iOS Safari ignores touch-action for pinch zoom; cancel its gesture events.
for (const type of ["gesturestart", "gesturechange"]) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}

mountShell(document.getElementById("app") as HTMLElement);

const doc = new PaintDoc();
const canvas = document.createElement("canvas");
document.querySelector('[data-slot="canvas"]')?.append(canvas);
const renderer = new Renderer(canvas, doc);
const input = new Input({
  view: renderer,
  tool: getActiveTool,
  undo: () => doc.undo(),
  redo: () => doc.redo(),
});
bindInput(canvas, input);

if (import.meta.env.DEV) {
  const seed = Number(new URLSearchParams(location.search).get("seed"));
  if (seed > 0) {
    const { seedBoard } = await import("./dev/seed");
    seedBoard(doc, seed);
  }
  Object.assign(window, { paint: { getState, setState, getTools, doc, renderer, input } });
}
