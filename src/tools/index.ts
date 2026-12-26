import { brushTool } from "./brush";
import type { DrawHost } from "./draw";
import { lineTool } from "./line";
import { pencilTool } from "./pencil";
import { registerTool } from "./registry";
import { ellipseTool, rectTool } from "./shape";
import { sprayTool } from "./spray";
import * as stub from "./stubs";

/** Registers every tool in toolbox order. Call once, before the shell mounts. */
export function registerTools(host: DrawHost): void {
  for (const tool of [
    stub.select,
    pencilTool(host),
    brushTool(host),
    sprayTool(host),
    lineTool(host),
    rectTool(host),
    ellipseTool(host),
    stub.fill,
    stub.eraser,
    stub.text,
  ]) {
    registerTool(tool);
  }
}
