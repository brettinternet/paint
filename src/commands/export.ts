import type { Shape } from "../doc";
import { encodePng, exportBounds, exportScale, rasterizeShapes } from "../raster/png";
import { loadEmojiFor } from "../raster/shape";
import { currentRoom } from "../room";
import { showMessage } from "../ui/status";
import { getState } from "../ui/store";
import { registerCommand } from "./registry";

const TOO_LARGE = "Too large to export; select less";

/** The selected shapes, or every shape when nothing is selected, in stacking order. */
function exportedShapes(): Shape[] {
  const shapes = currentRoom().doc.shapes();
  const selected = new Set(getState().selection);
  const chosen = shapes.filter((s) => selected.has(s.id));
  return chosen.length > 0 ? chosen : shapes;
}

/**
 * Starts rendering the export as a PNG, or shows a message and returns undefined when it is too
 * large. Sizing is synchronous so callers can hand the promise on inside the user gesture.
 */
function renderPng(): Promise<Blob> | undefined {
  const shapes = exportedShapes();
  const bounds = exportBounds(shapes);
  if (!bounds) return undefined;
  const scale = exportScale(bounds);
  if (scale === undefined) {
    showMessage(TOO_LARGE);
    return undefined;
  }
  return loadEmojiFor(shapes)
    .then(() => encodePng(rasterizeShapes(shapes, bounds), scale))
    .then((png) => new Blob([png], { type: "image/png" }));
}

function fileName(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `paint-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.png`;
}

const failed = (what: string) => () => showMessage(`Could not ${what}`);

function canShareFiles(): boolean {
  try {
    const file = new File([], "paint.png", { type: "image/png" });
    return navigator.canShare?.({ files: [file] }) ?? false;
  } catch {
    return false;
  }
}

/** File → Save as PNG and Share image, Edit → Copy image. Register after the selection commands. */
export function registerExportCommands(): void {
  const hasShapes = () => currentRoom().doc.shapes().length > 0;

  registerCommand({
    id: "file.save-png",
    label: "Save as PNG",
    hint: "Saves the picture, or the selection, as a PNG file.",
    menu: "File",
    enabled: hasShapes,
    run: () => {
      renderPng()
        ?.then((blob) => {
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = fileName();
          link.click();
          setTimeout(() => URL.revokeObjectURL(url), 60_000);
        })
        .catch(failed("save the image"));
    },
  });

  if (canShareFiles()) {
    registerCommand({
      id: "file.share-image",
      label: "Share image",
      hint: "Shares the picture, or the selection, as an image.",
      menu: "File",
      enabled: hasShapes,
      run: () => {
        renderPng()
          ?.then((blob) =>
            navigator.share({ files: [new File([blob], fileName(), { type: "image/png" })] }),
          )
          .catch((error: unknown) => {
            if ((error as Error | undefined)?.name !== "AbortError") failed("share the image")();
          });
      },
    });
  }

  registerCommand(
    {
      id: "edit.copy-image",
      label: "Copy image",
      hint: "Copies the picture, or the selection, to the clipboard as an image.",
      menu: "Edit",
      enabled: hasShapes,
      run: () => {
        const png = renderPng();
        if (!png) return;
        // Safari requires the clipboard write inside the gesture, with the data as a promise.
        navigator.clipboard
          .write([new ClipboardItem({ "image/png": png })])
          .then(() => showMessage("Image copied"), failed("copy the image"));
      },
    },
    "edit.bring-to-front",
  );
}
