import * as Y from "yjs";
import { MAX_ROOM } from "../../relay/src/limits";
import type { PngRenderer } from "../agent/render";
import { encodeSvg, MAX_ARCHIVE_BYTES, parseArchive, placeArchiveShapes } from "../archive";
import type { NewShape, PaintDoc, Shape } from "../doc";
import { decodeImageBytes, encodeImageBlob } from "../images";
import { isEditable } from "../input/dom";
import { DEFAULT_BACKGROUND } from "../palette";
import { drawNativeEmoji } from "../raster/emoji";
import { IMAGE_ROOM_LIMIT_RATIO, IMAGE_ROOM_WARN_RATIO, isRasterImageFile } from "../raster/image";
import { rgbaTable } from "../raster/palette";
import { encodePng, exportBounds, exportScale, rasterizeShapes } from "../raster/png";
import { createRaster, type Raster } from "../raster/raster";
import {
  type Bounds,
  drawShape,
  drawShapeSmoothText,
  drawsNative,
  drawsSmoothText,
  shapeBounds,
  shapeEmojis,
  unionBounds,
} from "../raster/shape";
import { DEFAULT_ZOOM, fitCamera, screenToWorld } from "../render/camera";
import { currentRoom, isLobby, newRoom } from "../room";
import type { Point } from "../tools/registry";
import { showMessage } from "../ui/status";
import { getState, setState } from "../ui/store";
import type { CommandView } from "./core";
import { registerCommand } from "./registry";

const TOO_LARGE = "Too large to export; select less";
const ARCHIVE_ACCEPT = ".svg,.json,image/svg+xml,application/json";
const IMAGE_ACCEPT = "image/*";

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

/** Full-color RGBA PNG used when shapes include pictures, smooth fonts, or native emojis, preserving z-order. */
async function renderRgbaPng(
  shapes: readonly Shape[],
  bounds: Bounds,
  scale: number,
  bg = DEFAULT_BACKGROUND,
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = (bounds.x1 - bounds.x0) * scale;
  canvas.height = (bounds.y1 - bounds.y0) * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  const bitmaps = new Map<string, ImageBitmap>();
  try {
    for (const shape of shapes) {
      if (shape.type === "image" && shape.image) {
        const bitmap = await decodeImageBytes(shape.image);
        if (bitmap) bitmaps.set(shape.id, bitmap);
      }
    }
    const transparent = rgbaTable(0);
    const bgRgba = transparent[bg] || 0xffffffff;
    blitIndexed(ctx, rasterizeShapes(shapes, bounds), 0, 0, scale, rgbaTable(bgRgba));
    const dx = (wx: number) => (wx - bounds.x0) * scale;
    const dy = (wy: number) => (wy - bounds.y0) * scale;
    const clip = (a: Bounds, b: Bounds): Bounds | undefined => {
      const x0 = Math.max(a.x0, b.x0);
      const y0 = Math.max(a.y0, b.y0);
      const x1 = Math.min(a.x1, b.x1);
      const y1 = Math.min(a.y1, b.y1);
      return x0 < x1 && y0 < y1 ? { x0, y0, x1, y1 } : undefined;
    };
    const blitAbove = (i: number, box: Bounds) => {
      const above = shapes.slice(i + 1).filter((s) => {
        if (s.type === "image") return false;
        const b = shapeBounds(s);
        return b !== undefined && clip(b, box) !== undefined;
      });
      if (!above.length) return;
      const ab = unionBounds(above);
      const region = ab && clip(box, ab);
      if (!region) return;
      const patch = createRaster(
        region.x0,
        region.y0,
        region.x1 - region.x0,
        region.y1 - region.y0,
      );
      for (const s of above) drawShape(patch, s);
      blitIndexed(ctx, patch, dx(region.x0), dy(region.y0), scale, transparent);
    };
    for (let i = 0; i < shapes.length; i++) {
      const shape = shapes[i] as Shape;
      if (!drawsNative(shape)) continue;
      if (shape.type === "image") {
        const bitmap = bitmaps.get(shape.id);
        const box = shapeBounds(shape);
        const visible = box && clip(bounds, box);
        if (!bitmap || !box || !visible) continue;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(
          bitmap,
          dx(box.x0),
          dy(box.y0),
          (box.x1 - box.x0) * scale,
          (box.y1 - box.y0) * scale,
        );
        ctx.imageSmoothingEnabled = false;
        blitAbove(i, visible);
        continue;
      }
      if (drawsSmoothText(shape)) {
        const box = shapeBounds(shape);
        const visible = box && clip(bounds, box);
        if (!visible) continue;
        drawShapeSmoothText(ctx, shape, dx, dy, scale);
        blitAbove(i, visible);
        continue;
      }
      for (const e of shapeEmojis(shape)) {
        drawNativeEmoji(ctx, e.cluster, dx(e.x), dy(e.y), e.size * scale, e.size * scale);
        blitAbove(i, { x0: e.x, y0: e.y, x1: e.x + e.size, y1: e.y + e.size });
      }
    }
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error("PNG encode failed"))),
        "image/png",
      );
    });
  } finally {
    for (const bitmap of bitmaps.values()) bitmap.close();
  }
}

/** The agent's `render_board` through Save as PNG's renderers: exact, so nothing is approximate. */
export const renderPlanPng: PngRenderer = async ({ shapes, bounds, scale, background }) => ({
  png: shapes.some(drawsNative)
    ? new Uint8Array(await (await renderRgbaPng(shapes, bounds, scale, background)).arrayBuffer())
    : await encodePng(rasterizeShapes(shapes, bounds), scale, background),
  approximate: [],
});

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
  const bg = currentRoom().doc.background();
  if (shapes.some(drawsNative)) return renderRgbaPng(shapes, bounds, scale, bg);
  return encodePng(rasterizeShapes(shapes, bounds), scale, bg).then(
    (png) => new Blob([png], { type: "image/png" }),
  );
}

function fileName(ext: string): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `paint-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.${ext}`;
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const failed = (what: string) => () => showMessage(`Could not ${what}`);
const countLabel = (n: number) => `${n} ${n === 1 ? "shape" : "shapes"}`;

function canShareFiles(): boolean {
  try {
    const file = new File([], "paint.png", { type: "image/png" });
    return navigator.canShare?.({ files: [file] }) ?? false;
  } catch {
    return false;
  }
}

/**
 * Opens archived `shapes` at their original coordinates and fits `view` to them. Loads into the
 * current room when it is private and empty; otherwise opens a fresh room so an active board (or
 * the public lobby) is never clobbered.
 */
export function openArchiveShapes(
  shapes: readonly NewShape[],
  view: CommandView,
  bg?: number,
): string[] {
  if (shapes.length === 0) {
    showMessage("Archive is empty");
    return [];
  }
  const room = currentRoom();
  if (
    room.doc.shapes().length > 0 ||
    room.doc.background() !== DEFAULT_BACKGROUND ||
    isLobby(room.id)
  ) {
    newRoom();
  }
  const { doc } = currentRoom();
  let live: string[] = [];
  doc.batch(() => {
    if (bg !== undefined) doc.setBackground(bg);
    live = placeArchiveShapes(doc, shapes);
  });
  setState({ selection: [] });
  const bounds = unionBounds(doc.shapes());
  if (bounds) {
    const [w, h] = view.getSize();
    view.setCamera(fitCamera(bounds, w, h, view.getDpr(), DEFAULT_ZOOM));
  }
  showMessage(`Opened ${countLabel(live.length)}`);
  return live;
}

/**
 * Inserts archived `shapes` into `doc` centered at `center`, with fresh IDs stacked above existing
 * shapes, in a single undoable transaction, and selects them.
 */
export function importArchiveShapes(
  doc: PaintDoc,
  shapes: readonly NewShape[],
  center: Point,
): string[] {
  if (shapes.length === 0) {
    showMessage("Archive is empty");
    return [];
  }
  const live = placeArchiveShapes(doc, shapes, center);
  if (live.length > 0) setState({ tool: "select", selection: live });
  showMessage(`Imported ${countLabel(live.length)}`);
  return live;
}

async function readArchiveFile(
  file: File,
): Promise<{ shapes: NewShape[]; bg?: number } | undefined> {
  if (file.size > MAX_ARCHIVE_BYTES) {
    showMessage("Archive is too large");
    return undefined;
  }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const result = parseArchive(bytes);
    if (!result.ok) {
      showMessage(result.error);
      return undefined;
    }
    if (result.shapes.length === 0) {
      showMessage("Archive is empty");
      return undefined;
    }
    return result.bg !== undefined
      ? { shapes: result.shapes, bg: result.bg }
      : { shapes: result.shapes };
  } catch {
    showMessage("Could not read archive");
    return undefined;
  }
}

// Keep a reference until the picker settles so Safari does not collect it mid-dialog.
let activePicker: HTMLInputElement | undefined;

function pickFile(accept: string, onFile: (file: File) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  activePicker = input;
  const clear = () => {
    if (activePicker === input) activePicker = undefined;
  };
  input.addEventListener("change", () => {
    clear();
    const file = input.files?.[0];
    if (file) onFile(file);
  });
  input.addEventListener("cancel", clear);
  input.click();
}

const pickArchive = (onFile: (file: File) => void) => pickFile(ARCHIVE_ACCEPT, onFile);
const pickImage = (onFile: (file: File) => void) => pickFile(IMAGE_ACCEPT, onFile);

function viewportCenter(view: CommandView): Point {
  const [w, h] = view.getSize();
  return screenToWorld(view.getCamera(), w / 2, h / 2);
}

/**
 * Compresses `blob` off the main thread and inserts it as one undoable `image` shape centered at
 * `center` (default: viewport center), enforcing the public lobby ban and relay room cap.
 */
export async function insertImageBlob(
  blob: Blob,
  view: CommandView,
  center?: Point,
): Promise<string | undefined> {
  const room = currentRoom();
  if (isLobby(room.id)) {
    showMessage("Pictures are disabled in the Public Canvas");
    return undefined;
  }
  try {
    const encoded = await encodeImageBlob(blob);
    if (currentRoom() !== room) return undefined;
    const docBytes = Y.encodeStateAsUpdate(room.doc.ydoc).byteLength;
    const projected = docBytes + encoded.bytes.byteLength;
    if (projected > MAX_ROOM * IMAGE_ROOM_LIMIT_RATIO) {
      showMessage("Room is nearly full; delete shapes before adding more pictures");
      return undefined;
    }
    const [cx, cy] = center ?? viewportCenter(view);
    const id = room.doc.add({
      type: "image",
      x: Math.round(cx - encoded.w / 2),
      y: Math.round(cy - encoded.h / 2),
      w: encoded.w,
      h: encoded.h,
      image: encoded.bytes,
    });
    if (room.doc.get(id)) {
      setState({ tool: "select", selection: [id] });
      showMessage(
        projected > MAX_ROOM * IMAGE_ROOM_WARN_RATIO
          ? "Picture inserted (room nearly full)"
          : "Picture inserted",
      );
      return id;
    }
    return undefined;
  } catch {
    showMessage("Could not insert picture");
    return undefined;
  }
}

/** Attempts to read a raster picture from the OS clipboard and insert it; returns whether one was found. */
export async function pasteClipboardImage(view: CommandView): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.clipboard?.read) return false;
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const mime = item.types.find(
        (t) => t.toLowerCase().startsWith("image/") && t.toLowerCase() !== "image/svg+xml",
      );
      if (!mime) continue;
      const blob = await item.getType(mime);
      await insertImageBlob(blob, view);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function clipboardImageFile(data: DataTransfer | null): File | undefined {
  if (!data) return undefined;
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file && isRasterImageFile(file)) return file;
  }
  for (const file of Array.from(data.files ?? [])) {
    if (isRasterImageFile(file)) return file;
  }
  return undefined;
}

export type PasteSelectBridge = {
  hasClipboard(): boolean;
  prefersShapes(): boolean;
  clearShapePreference(): void;
  pasteShapes(): boolean;
};

/**
 * Handles native `paste` events on `window` for both clipboard pictures (with no permission prompt)
 * and in-app copied shapes, leaving editable inputs untouched.
 */
export function bindImagePaste(view: CommandView, select: PasteSelectBridge): () => void {
  const onPaste = (event: ClipboardEvent) => {
    if (event.defaultPrevented || isEditable(event.target)) return;
    const image = clipboardImageFile(event.clipboardData);
    if (image && !select.prefersShapes()) {
      event.preventDefault();
      void insertImageBlob(image, view);
      return;
    }
    if (select.hasClipboard()) {
      event.preventDefault();
      select.pasteShapes();
      return;
    }
    if (image) {
      event.preventDefault();
      void insertImageBlob(image, view);
    }
  };
  const onReturn = () => {
    if (document.visibilityState === "visible") select.clearShapePreference();
  };
  window.addEventListener("paste", onPaste);
  window.addEventListener("focus", onReturn);
  document.addEventListener("visibilitychange", onReturn);
  return () => {
    window.removeEventListener("paste", onPaste);
    window.removeEventListener("focus", onReturn);
    document.removeEventListener("visibilitychange", onReturn);
  };
}

/** Lets users drop a picture or `.paint.svg`/`.paint.json` archive onto `target` to insert it there. */
export function bindArchiveDrop(target: HTMLElement, view: CommandView): () => void {
  let depth = 0;
  const hasFiles = (event: DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes("Files");
  const clear = () => {
    depth = 0;
    target.classList.remove("drop-target");
  };
  const onEnter = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth++;
    target.classList.add("drop-target");
  };
  const onOver = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  };
  const onLeave = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) target.classList.remove("drop-target");
  };
  const onDrop = (event: DragEvent) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    clear();
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    const rect = target.getBoundingClientRect();
    const dropPoint = screenToWorld(
      view.getCamera(),
      event.clientX - rect.left,
      event.clientY - rect.top,
    );
    if (isRasterImageFile(file)) {
      void insertImageBlob(file, view, dropPoint);
      return;
    }
    void readArchiveFile(file).then((archive) => {
      if (archive) importArchiveShapes(currentRoom().doc, archive.shapes, dropPoint);
    });
  };
  target.addEventListener("dragenter", onEnter);
  target.addEventListener("dragover", onOver);
  target.addEventListener("dragleave", onLeave);
  target.addEventListener("drop", onDrop);
  return () => {
    clear();
    target.removeEventListener("dragenter", onEnter);
    target.removeEventListener("dragover", onOver);
    target.removeEventListener("dragleave", onLeave);
    target.removeEventListener("drop", onDrop);
  };
}

/**
 * File → Open…, Import…, Insert picture…, Save as SVG, Save as PNG, Share image, and Edit → Copy image.
 * Register after the selection commands.
 */
export function registerExportCommands(view: CommandView, onCopyImage?: () => void): void {
  const hasShapes = () => currentRoom().doc.shapes().length > 0;

  registerCommand({
    id: "file.open",
    label: "Open…",
    hint: "Opens a saved Paint vector archive (.paint.svg or .paint.json).",
    menu: "File",
    separator: true,
    shortcut: "Ctrl+O",
    run: () => {
      pickArchive((file) => {
        void readArchiveFile(file).then((archive) => {
          if (archive) openArchiveShapes(archive.shapes, view, archive.bg);
        });
      });
    },
  });

  registerCommand({
    id: "file.import",
    label: "Import…",
    hint: "Imports shapes from a saved Paint vector archive into this room.",
    menu: "File",
    run: () => {
      pickArchive((file) => {
        void readArchiveFile(file).then((archive) => {
          if (archive) importArchiveShapes(currentRoom().doc, archive.shapes, viewportCenter(view));
        });
      });
    },
  });

  registerCommand({
    id: "file.insert-image",
    label: "Insert picture…",
    hint: "Inserts a picture from your device into this room.",
    menu: "File",
    enabled: () => !isLobby(currentRoom().id),
    run: () => {
      pickImage((file) => {
        void insertImageBlob(file, view);
      });
    },
  });

  registerCommand({
    id: "file.save-svg",
    label: "Save as SVG",
    hint: "Saves the picture, or the selection, as a reusable vector archive (.paint.svg).",
    menu: "File",
    separator: true,
    shortcut: "Ctrl+S",
    enabled: hasShapes,
    run: () => {
      const shapes = exportedShapes();
      if (shapes.length === 0) return;
      const svg = encodeSvg(shapes, currentRoom().doc.background());
      downloadBlob(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }), fileName("paint.svg"));
    },
  });

  registerCommand({
    id: "file.save-png",
    label: "Save as PNG",
    hint: "Saves the picture, or the selection, as a PNG file.",
    menu: "File",
    enabled: hasShapes,
    run: () => {
      renderPng()
        ?.then((blob) => downloadBlob(blob, fileName("png")))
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
            navigator.share({ files: [new File([blob], fileName("png"), { type: "image/png" })] }),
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
        navigator.clipboard.write([new ClipboardItem({ "image/png": png })]).then(() => {
          onCopyImage?.();
          showMessage("Image copied");
        }, failed("copy the image"));
      },
    },
    "edit.bring-to-front",
  );
}
