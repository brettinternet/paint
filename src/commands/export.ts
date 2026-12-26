import type { Shape } from "../doc";
import { drawNativeEmoji } from "../raster/emoji";
import { rgbaTable } from "../raster/palette";
import { encodePng, exportBounds, exportScale, rasterizeShapes } from "../raster/png";
import { createRaster, type Raster } from "../raster/raster";
import { type Bounds, drawShape, drawsEmoji, shapeBounds, shapeEmojis } from "../raster/shape";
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

function blitIndexed(
  ctx: CanvasRenderingContext2D,
  r: Raster,
  dx: number,
  dy: number,
  scale: number,
  table: Uint32Array,
): void {
  const src = document.createElement("canvas");
  src.width = r.width;
  src.height = r.height;
  const sctx = src.getContext("2d");
  if (!sctx) throw new Error("2D canvas unavailable");
  const img = new ImageData(r.width, r.height);
  const pixels = new Uint32Array(img.data.buffer);
  for (let i = 0; i < r.data.length; i++) pixels[i] = table[r.data[i] as number] as number;
  sctx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, dx, dy, r.width * scale, r.height * scale);
}

/** Full-color RGBA PNG used when shapes include native emojis, preserving exact z-order. */
function renderRgbaPng(shapes: readonly Shape[], bounds: Bounds, scale: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = (bounds.x1 - bounds.x0) * scale;
  canvas.height = (bounds.y1 - bounds.y0) * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("2D canvas unavailable"));
  blitIndexed(ctx, rasterizeShapes(shapes, bounds), 0, 0, scale, rgbaTable(0xffffffff));
  const transparent = rgbaTable(0);
  for (let i = 0; i < shapes.length; i++) {
    const shape = shapes[i] as Shape;
    if (!drawsEmoji(shape)) continue;
    for (const e of shapeEmojis(shape)) {
      drawNativeEmoji(
        ctx,
        e.cluster,
        (e.x - bounds.x0) * scale,
        (e.y - bounds.y0) * scale,
        e.size * scale,
        e.size * scale,
      );
      const box: Bounds = { x0: e.x, y0: e.y, x1: e.x + e.size, y1: e.y + e.size };
      const above = shapes.slice(i + 1).filter((s) => {
        const b = shapeBounds(s);
        return b !== undefined && b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1;
      });
      if (above.length) {
        const patch = createRaster(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
        for (const s of above) drawShape(patch, s);
        blitIndexed(
          ctx,
          patch,
          (box.x0 - bounds.x0) * scale,
          (box.y0 - bounds.y0) * scale,
          scale,
          transparent,
        );
      }
    }
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("PNG encode failed"))),
      "image/png",
    );
  });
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
  if (shapes.some(drawsEmoji)) return renderRgbaPng(shapes, bounds, scale);
  return encodePng(rasterizeShapes(shapes, bounds), scale).then(
    (png) => new Blob([png], { type: "image/png" }),
  );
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
    separator: true,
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
