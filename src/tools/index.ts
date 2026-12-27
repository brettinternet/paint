import { setState } from "../ui/store";
import { brushTool } from "./brush";
import { type EraserHost, eraserTool } from "./eraser";
import { type FillHost, fillTool } from "./fill";
import { type LaserHost, laserTool } from "./laser";
import { lineTool } from "./line";
import { pencilTool } from "./pencil";
import { registerTool } from "./registry";
import { type SelectHost, selectTool } from "./select";
import { ellipseTool, rectTool } from "./shape";
import { sprayTool } from "./spray";
import { type StampHost, stampTool } from "./stamp";
import { type TextHost, textTool } from "./text";

/**
 * Registers every tool in toolbox order. Call once, before the shell mounts. The select tool is
 * returned: `attach` it to each document, and call `registerCommands` after the history commands so
 * the Edit menu lists them in order. The text tool is returned for its editor.
 */
export function registerTools(
  host: SelectHost & TextHost & FillHost & StampHost & LaserHost & EraserHost,
): {
  select: ReturnType<typeof selectTool>;
  text: ReturnType<typeof textTool>;
  fill: ReturnType<typeof fillTool>;
} {
  const text = textTool(host);
  const select = selectTool(host, text.reopen);
  const fill = fillTool(host);
  for (const tool of [
    select.tool,
    pencilTool(host),
    brushTool(host),
    sprayTool(host),
    lineTool(host),
    rectTool(host),
    ellipseTool(host),
    fill,
    eraserTool(host),
    text.tool,
    stampTool(host),
    laserTool(host),
  ]) {
    registerTool(tool);
  }
  // Like Paint, open ready to draw: a room link's first stroke is a stroke.
  setState({ tool: "pencil" });
  return { select, text, fill };
}
