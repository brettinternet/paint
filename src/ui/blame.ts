import type { Author, Shape } from "../doc";
import { shapeBounds } from "../raster/shape";

const byline = ({ name, agent }: Author) => ` · by ${name}${agent ? " (agent)" : ""}`;

/**
 * The status bar's line for a selection: type and size, or a count, then the author when every
 * selected shape shares one. How to unlock when every selected shape is locked. Empty for no
 * selection.
 */
export function selectionHint(shapes: readonly Shape[]): string {
  const [first] = shapes;
  if (!first) return "";
  if (shapes.every((s) => s.locked)) return "Locked — press Ctrl+Shift+L or click Unlock to edit";
  const by = first.by;
  const shared =
    by && shapes.every((s) => s.by?.name === by.name && s.by.agent === by.agent) ? byline(by) : "";
  if (shapes.length > 1) return `${shapes.length} shapes${shared}`;
  const b = shapeBounds(first);
  const type = first.type[0]?.toUpperCase() + first.type.slice(1);
  return `${type}${b ? ` ${b.x1 - b.x0}x${b.y1 - b.y0}` : ""}${shared}`;
}
