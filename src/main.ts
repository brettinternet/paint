import { registerCoreCommands } from "./commands/core";
import { runCommand } from "./commands/registry";
import { PaintDoc } from "./doc";
import { bindInput } from "./input/dom";
import { Input } from "./input/input";
import { Renderer } from "./render/renderer";
import { registerTools } from "./tools";
import { getActiveTool, getTools } from "./tools/registry";
import { mountShell } from "./ui/shell";
import { bindShortcuts } from "./ui/shortcuts";
import { showMessage, trackView } from "./ui/status";
import { getState, setState } from "./ui/store";

// iOS Safari ignores touch-action for pinch zoom; cancel its gesture events.
for (const type of ["gesturestart", "gesturechange"]) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}

const doc = new PaintDoc();
// The renderer exists by the time a tool draws.
registerTools({ doc, setDrafts: (shapes) => renderer.setDrafts(shapes) });
mountShell(document.getElementById("app") as HTMLElement);

const canvas = document.createElement("canvas");
document.querySelector('[data-slot="canvas"]')?.append(canvas);
const renderer = new Renderer(canvas, doc);
registerCoreCommands(doc, renderer);
bindShortcuts();
trackView(canvas, renderer);
const input = new Input({
  view: renderer,
  tool: getActiveTool,
  undo: () => runCommand("edit.undo"),
  redo: () => runCommand("edit.redo"),
});
bindInput(canvas, input);

if (import.meta.env.DEV) {
  const seed = Number(new URLSearchParams(location.search).get("seed"));
  if (seed > 0) {
    const { seedBoard } = await import("./dev/seed");
    seedBoard(doc, seed);
  }
  Object.assign(window, {
    paint: { getState, setState, getTools, doc, renderer, input, runCommand, showMessage },
  });
}
