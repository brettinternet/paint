import { setState } from "../ui/store";
import { brushTool } from "./brush";
import { eraserTool } from "./eraser";
import { lineTool } from "./line";
import { pencilTool } from "./pencil";
import { registerTool } from "./registry";
import { type SelectHost, selectTool } from "./select";
import { ellipseTool, rectTool } from "./shape";
import { sprayTool } from "./spray";
import * as stub from "./stubs";

/**
 * Registers every tool in toolbox order. Call once, before the shell mounts. The select tool is
 * returned: `attach` it to each document, and call `registerCommands` after the history commands so
 * the Edit menu lists them in order.
 */
export function registerTools(host: SelectHost): ReturnType<typeof selectTool> {
  const select = selectTool(host);
  for (const tool of [
    select.tool,
    pencilTool(host),
    brushTool(host),
    sprayTool(host),
    lineTool(host),
    rectTool(host),
    ellipseTool(host),
    stub.fill,
    eraserTool(host),
    stub.text,
  ]) {
    registerTool(tool);
  }
  // Like Paint, open ready to draw: a room link's first stroke is a stroke.
  setState({ tool: "pencil" });
  return select;
}
