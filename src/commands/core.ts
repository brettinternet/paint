import type { PaintDoc } from "../doc";
import { type Bounds, shapeBounds } from "../raster/shape";
import {
  type Camera,
  DEFAULT_ZOOM,
  fitCamera,
  MAX_ZOOM,
  MIN_ZOOM,
  zoomAt,
  zoomStep,
} from "../render/camera";
import { currentRoom, newRoom, onRoomOpen } from "../room";
import { swapColors } from "../ui/store";
import { commandsChanged, registerCommand } from "./registry";

export type CommandView = {
  getCamera(): Camera;
  setCamera(camera: Camera): void;
  /** CSS px. */
  getSize(): [width: number, height: number];
  getDpr(): number;
};

/** Union of every shape's pixels; shapes without drawn bounds count as their anchor pixel. */
function contentBounds(doc: PaintDoc): Bounds | undefined {
  let out: Bounds | undefined;
  for (const shape of doc.shapes()) {
    const b = shapeBounds(shape) ?? { x0: shape.x, y0: shape.y, x1: shape.x + 1, y1: shape.y + 1 };
    out = out
      ? {
          x0: Math.min(out.x0, b.x0),
          y0: Math.min(out.y0, b.y0),
          x1: Math.max(out.x1, b.x1),
          y1: Math.max(out.y1, b.y1),
        }
      : b;
  }
  return out;
}

/**
 * The first command set: rooms, history, view, and colors, acting on the current room. Tools
 * register their own commands.
 */
export function registerCoreCommands(view: CommandView): void {
  const doc = () => currentRoom().doc;
  const history = () => doc().undoManager;
  onRoomOpen((room) => {
    for (const event of ["stack-item-added", "stack-item-popped", "stack-cleared"] as const) {
      room.doc.undoManager.on(event, commandsChanged);
    }
    commandsChanged();
  });

  const zoomTo = (zoom: number) => {
    const [w, h] = view.getSize();
    view.setCamera(zoomAt(view.getCamera(), w / 2, h / 2, zoom));
  };

  registerCommand({
    id: "file.new-room",
    label: "New room",
    hint: "Opens a new, empty room.",
    menu: "File",
    run: newRoom,
  });
  registerCommand({
    id: "edit.undo",
    label: "Undo",
    hint: "Undoes the last action.",
    menu: "Edit",
    shortcut: "Ctrl+Z",
    enabled: () => history().canUndo(),
    run: () => doc().undo(),
  });
  registerCommand({
    id: "edit.redo",
    label: "Redo",
    hint: "Redoes the previously undone action.",
    menu: "Edit",
    shortcut: ["Ctrl+Shift+Z", "Ctrl+Y"],
    enabled: () => history().canRedo(),
    run: () => doc().redo(),
  });
  registerCommand({
    id: "view.zoom-in",
    label: "Zoom in",
    hint: "Doubles the magnification.",
    menu: "View",
    shortcut: ["+", "="],
    enabled: () => view.getCamera().zoom < MAX_ZOOM,
    run: () => zoomTo(zoomStep(view.getCamera().zoom, 1)),
  });
  registerCommand({
    id: "view.zoom-out",
    label: "Zoom out",
    hint: "Halves the magnification.",
    menu: "View",
    shortcut: "-",
    enabled: () => view.getCamera().zoom > MIN_ZOOM,
    run: () => zoomTo(zoomStep(view.getCamera().zoom, -1)),
  });
  registerCommand({
    id: "view.actual-size",
    label: "100%",
    hint: "Shows the picture at actual size.",
    menu: "View",
    shortcut: "Ctrl+0",
    run: () => zoomTo(1),
  });
  registerCommand({
    id: "view.fit",
    label: "Zoom to fit",
    hint: "Shows the whole picture.",
    menu: "View",
    shortcut: "Shift+1",
    enabled: () => doc().shapes().length > 0,
    run: () => {
      const bounds = contentBounds(doc());
      if (!bounds) return;
      const [w, h] = view.getSize();
      view.setCamera(fitCamera(bounds, w, h, view.getDpr(), DEFAULT_ZOOM));
    },
  });
  registerCommand({
    id: "colors.swap",
    label: "Swap colors",
    hint: "Swaps the primary and secondary colors.",
    shortcut: "X",
    run: swapColors,
  });
}
