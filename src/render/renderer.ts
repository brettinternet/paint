import type { PaintDoc, Shape } from "../doc";
import { ImageBitmapCache } from "../images";
import { DEFAULT_BACKGROUND, PALETTE } from "../palette";
import { drawNativeEmoji, EMOJI_SIZE } from "../raster/emoji";
import { rgbaTable } from "../raster/palette";
import { EMPTY, type Raster } from "../raster/raster";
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
import { getSticker, STICKER_FPS } from "../raster/stickers";
import { type CursorKind, LASER_MS, type LaserStroke } from "../sync/presence";
import { CURSOR_COLORS, REMOTE_CURSORS } from "../ui/cursors";
import { BOT_ART, PIXEL_COLORS } from "../ui/icon";
import { type Camera, clampZoom, DEFAULT_ZOOM, settle } from "./camera";
import { TILE, TileIndex, tileKey } from "./tiles";

const TILE_BYTES = TILE * TILE * 4;
const DEFAULT_BUDGET = 64 * 1024 * 1024;
/** Rasterization time allowed per frame before the rest waits for the next frame. */
const SLICE_MS = 4;

type CachedTile = {
  tx: number;
  ty: number;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** The pixels predate a change and must be rasterized again; they are shown until then. */
  stale: boolean;
};

/** Inclusive range of tile coordinates in view. */
type TileRange = { tx0: number; ty0: number; tx1: number; ty1: number };

/**
 * Another person's pointer (or floating chat anchor): world position, name, CSS color, optional
 * one-line chat text, whether to draw the cursor sprite (default true), and which tool sprite.
 */
export type RemoteCursor = {
  x: number;
  y: number;
  name: string;
  color: string;
  chat?: string | undefined;
  arrow?: boolean | undefined;
  /** Downward anchor offset in CSS px when `arrow` is false (e.g. clear of the local pointer). */
  offsetY?: number | undefined;
  /** Tool sprite to draw when `arrow` is not false; defaults to `"arrow"`. */
  kind?: CursorKind | undefined;
  /** Draws the bot icon before the name. */
  agent?: boolean | undefined;
};

/** A person's laser strokes in their CSS color; each point fades out over LASER_MS. */
export type Laser = { color: string; strokes: readonly Readonly<LaserStroke>[] };

/** A world rectangle on the overlay; a locked shape's is drawn muted. */
export type OverlayRect = Bounds & { locked?: boolean };

/** A reaction on the overlay: an emoji at a world point, from `start` (performance.now() ms). */
type ShownReaction = { emoji: string; x: number; y: number; start: number };

/** How long a reaction shows (ms), how far it rises, and its pixel size (CSS px). */
const REACTION_MS = 2000;
const REACTION_RISE = 64;
const REACTION_SCALE = 3;

/** How long a remote-edit highlight fades for (ms), and how many show at once. */
export const HIGHLIGHT_MS = 1500;
export const MAX_HIGHLIGHTS = 6;

/** A remote edit's world bounds, outlined from `start` (performance.now() ms). */
export type Highlight = { bounds: Bounds; start: number };

/** Each highlight showing at `now` that touches `view`, clipped to it, with its opacity. */
export function shownHighlights(
  highlights: readonly Highlight[],
  now: number,
  view: Bounds,
): { bounds: Bounds; alpha: number }[] {
  return highlights.flatMap(({ bounds, start }) => {
    const t = (now - start) / HIGHLIGHT_MS;
    const clipped = t >= 0 && t < 1 && clipBounds(bounds, view);
    return clipped ? [{ bounds: clipped, alpha: 1 - t }] : [];
  });
}

/** One tick of the shared sticker clock (ms). */
const STICKER_MS = 1000 / STICKER_FPS;

/** Whether the shape is a sticker with more than one frame. */
const animates = (shape: Shape) =>
  shape.type === "sticker" && (getSticker(shape.sticker)?.frames.length ?? 0) > 1;

/** Palette colors light enough to need black text. */
const LIGHT = new Set(["#ffff00", "#00ff00", "#00ffff"]);

const UI_FONT = 'Tahoma, "MS Sans Serif", "Segoe UI", Arial, sans-serif';
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** Maximum bubble text width in CSS px before wrapping. */
const BUBBLE_MAX_CSS_W = 260;

/** Splits `text` into lines whose `measure(line)` fits within `maxWidth`, breaking long words. */
export function wrapBubbleText(
  text: string,
  maxWidth: number,
  measure: (line: string) => number,
): string[] {
  if (!text) return [];
  if (maxWidth <= 0 || measure(text) <= maxWidth) return [text];
  const lines: string[] = [];
  let line = "";
  const pushWord = (word: string) => {
    const joined = line ? `${line} ${word}` : word;
    if (measure(joined) <= maxWidth) {
      line = joined;
      return;
    }
    if (line) {
      lines.push(line);
      line = "";
    }
    if (measure(word) <= maxWidth) {
      line = word;
      return;
    }
    for (const { segment } of GRAPHEMES.segment(word)) {
      const next = line + segment;
      if (line && measure(next) > maxWidth) {
        lines.push(line);
        line = segment;
      } else {
        line = next;
      }
    }
  };
  for (const word of text.split(" ")) {
    if (word) pushWord(word);
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Places a bubble box (`w` × `h` device px) near `(anchorX, anchorY)`, flipping left when it would
 * clip past the right edge and clamping inside `[margin, view - size - margin]`.
 */
export function placeBubble(
  anchorX: number,
  anchorY: number,
  w: number,
  h: number,
  viewW: number,
  viewH: number,
  s: number,
): [x: number, y: number] {
  const margin = 4 * s;
  const maxX = Math.max(margin, viewW - w - margin);
  const maxY = Math.max(margin, viewH - h - margin);
  const rightX = anchorX + 8 * s;
  const rawX = rightX + w + margin > viewW ? anchorX - w - 4 * s : rightX;
  return [Math.min(maxX, Math.max(margin, rawX)), Math.min(maxY, Math.max(margin, anchorY))];
}

function clipBounds(a: Bounds, b: Bounds): Bounds | undefined {
  const x0 = Math.max(a.x0, b.x0);
  const y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1);
  const y1 = Math.min(a.y1, b.y1);
  return x0 < x1 && y0 < y1 ? { x0, y0, x1, y1 } : undefined;
}

export type RenderStats = {
  /** Frames that drew to the canvas. */
  draws: number;
  /** Tiles rasterized. */
  rasterized: number;
  cachedTiles: number;
  cachedBytes: number;
  /** Largest `cachedBytes` ever reached. */
  peakCachedBytes: number;
  budgetBytes: number;
};

function context(canvas: HTMLCanvasElement, options?: CanvasRenderingContext2DSettings) {
  const ctx = canvas.getContext("2d", options);
  if (!ctx) throw new Error("2D canvas unavailable");
  return ctx;
}

/**
 * The only renderer: committed shapes rasterized into cached 256 × 256 world-pixel tiles, blitted
 * to one device-pixel canvas, with drafts rasterized above them. Draws only when something changed.
 */
export class Renderer {
  readonly stats: RenderStats;
  private readonly ctx: CanvasRenderingContext2D;
  private index = new TileIndex();
  private detachDoc = () => {};
  /** Rasterized tiles, least recently used first. */
  private readonly cache = new Map<string, CachedTile>();
  private readonly tileBuffer = new Uint8Array(TILE * TILE);
  private readonly tileImage = new ImageData(TILE, TILE);
  private readonly tilePixels = new Uint32Array(this.tileImage.data.buffer);
  private readonly transparent = rgbaTable(0);
  private bg = DEFAULT_BACKGROUND;
  private readonly draftCanvas = document.createElement("canvas");
  private readonly draftCtx = context(this.draftCanvas);
  private draftBuffer = new Uint8Array(0);
  private draftImage: ImageData | undefined;
  /** Drafts by owner: the local tool, other people. */
  private readonly drafts = new Map<string, readonly Shape[]>();
  private cursors: readonly RemoteCursor[] = [];
  private lasers: readonly Laser[] = [];
  private overlay: readonly OverlayRect[] = [];
  private erase: { rects: readonly Bounds[]; pending: boolean } = { rects: [], pending: false };
  private highlights: Highlight[] = [];
  private hover: Bounds | undefined;
  private reactions: ShownReaction[] = [];
  private readonly reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  /** Each sticker frame as a canvas of its own pixels, made on first use. */
  private readonly stickerFrames = new WeakMap<Uint8Array, HTMLCanvasElement>();
  /** Decoded full-color bitmaps for `image` shapes, LRU-bounded and closed on eviction/clear. */
  private readonly images: ImageBitmapCache;
  /** The pending tick of the sticker clock, which runs only while an animated sticker shows. */
  private tickTimer: ReturnType<typeof setTimeout> | undefined;
  private camera: Camera = { x: 0, y: 0, zoom: DEFAULT_ZOOM };
  private dpr = 1;
  /** Canvas size in device pixels. */
  private width = 0;
  private height = 0;
  private frame = 0;
  private readonly cleanup: (() => void)[] = [];
  private readonly cameraListeners = new Set<(camera: Camera) => void>();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    budgetBytes = DEFAULT_BUDGET,
  ) {
    this.ctx = context(canvas, { alpha: false });
    this.images = new ImageBitmapCache(this.invalidate);
    this.stats = {
      draws: 0,
      rasterized: 0,
      cachedTiles: 0,
      cachedBytes: 0,
      peakCachedBytes: 0,
      budgetBytes,
    };
    this.observeSize();
    // The sticker clock stops while the tab is hidden or motion is reduced; a frame restarts it.
    const onVisibility = () => {
      if (!document.hidden) this.invalidate();
    };
    document.addEventListener("visibilitychange", onVisibility);
    this.reducedMotion.addEventListener("change", this.invalidate);
    this.cleanup.push(
      () => document.removeEventListener("visibilitychange", onVisibility),
      () => this.reducedMotion.removeEventListener("change", this.invalidate),
      () => clearTimeout(this.tickTimer),
    );
    this.invalidate();
  }

  /** Shows `doc` in place of the previous document, dropping its tiles, drafts, and hidden set. */
  setDoc(doc: PaintDoc): void {
    this.detachDoc();
    for (const entry of this.cache.values()) entry.canvas.width = 0;
    this.cache.clear();
    this.images.clear();
    this.updateCacheStats();
    this.index = new TileIndex();
    this.drafts.clear();
    this.highlights = [];
    this.erase = { rects: [], pending: false };
    this.bg = doc.background();
    const detachIndex = this.index.attach(doc);
    const unsubscribe = doc.subscribe(this.invalidate);
    const detachBg = doc.onBackground((bg) => {
      this.bg = bg;
      this.invalidate();
    });
    this.detachDoc = () => {
      detachIndex();
      unsubscribe();
      detachBg();
    };
    this.invalidate();
  }

  getCamera(): Camera {
    return { ...this.camera };
  }

  /** The canvas size in CSS px. */
  getSize(): [width: number, height: number] {
    return [this.width / this.dpr, this.height / this.dpr];
  }

  /** The device pixel ratio the canvas is drawn at. */
  getDpr(): number {
    return this.dpr;
  }

  /** Calls `fn` after every camera change. */
  onCamera(fn: (camera: Camera) => void): () => void {
    this.cameraListeners.add(fn);
    return () => this.cameraListeners.delete(fn);
  }

  /**
   * Moves the camera. A camera at rest snaps the origin to whole device pixels without changing
   * zoom; pass `rest: false` while a gesture is in flight and set the final camera with
   * `rest: true`.
   */
  setCamera(camera: Camera, rest = true): void {
    this.camera = rest ? settle(camera, this.dpr) : { ...camera, zoom: clampZoom(camera.zoom) };
    this.invalidate();
    for (const fn of this.cameraListeners) fn(this.getCamera());
  }

  /**
   * Transient shapes drawn above the committed tiles, in the given order, replacing those `owner`
   * set before. Owners draw in the order they first set drafts.
   */
  setDrafts(shapes: readonly Shape[], owner = "local"): void {
    this.drafts.set(owner, shapes);
    this.invalidate();
  }

  /** Other people's pointers, drawn on the screen-space overlay. */
  setCursors(cursors: readonly RemoteCursor[]): void {
    if (!cursors.length && !this.cursors.length) return;
    this.cursors = cursors;
    this.invalidate();
  }

  /** Laser strokes, drawn on the overlay until their points fade. */
  setLasers(lasers: readonly Laser[]): void {
    if (!lasers.length && !this.lasers.length) return;
    this.lasers = lasers;
    this.invalidate();
  }

  /** Floats `emoji` up from world point (x, y) on the overlay, fading out over REACTION_MS. */
  addReaction(emoji: string, x: number, y: number): void {
    this.reactions.push({ emoji, x, y, start: performance.now() });
    this.invalidate();
  }

  /** Committed shapes to leave out, for example while a draft stands in for them. */
  setHidden(ids: ReadonlySet<string>): void {
    this.index.setHidden(ids);
    this.invalidate();
  }

  /** World rectangles outlined with Paint's dashed marquee on the screen-space overlay. */
  setOverlay(rects: readonly OverlayRect[]): void {
    this.overlay = rects;
    this.invalidate();
  }

  /**
   * Shapes the eraser will remove, ghosted under a red marquee until release (`pending`), or the
   * one a tap would erase, in a fainter red marquee.
   */
  setErasePreview(rects: readonly Bounds[], pending: boolean): void {
    if (!rects.length && !this.erase.rects.length) return;
    this.erase = { rects, pending };
    this.invalidate();
  }

  /** Outlines world `bounds` on the overlay, fading out over HIGHLIGHT_MS; the newest few show. */
  highlight(bounds: Bounds): void {
    const now = performance.now();
    this.highlights = [
      ...this.highlights.filter((h) => now - h.start < HIGHLIGHT_MS),
      { bounds, start: now },
    ].slice(-MAX_HIGHLIGHTS);
    this.invalidate();
  }

  /** The world rectangle Select's hover preview outlines, finer than the marquee; never a tile. */
  setHover(b: Bounds | undefined): void {
    if (!b && !this.hover) return;
    this.hover = b;
    this.invalidate();
  }

  /** Committed shapes whose bounds overlap `b`, in stacking order: the hit-testing index. */
  query(b: Bounds): Shape[] {
    return this.index.query(b);
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    for (const fn of this.cleanup) fn();
    this.detachDoc();
    this.cache.clear();
    this.images.clear();
  }

  private readonly invalidate = () => {
    if (!this.frame) this.frame = requestAnimationFrame(this.render);
  };

  private observeSize(): void {
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = entry.contentRect;
      let w = Math.round(width * dpr);
      let h = Math.round(height * dpr);
      // The exact device-pixel box, unless it disagrees with the DPR (Chrome's DPR emulation).
      const box = entry.devicePixelContentBoxSize?.[0];
      if (box && Math.abs(box.inlineSize - w) <= 1 && Math.abs(box.blockSize - h) <= 1) {
        w = box.inlineSize;
        h = box.blockSize;
      }
      this.resize(w, h, dpr);
    });
    try {
      observer.observe(this.canvas, { box: "device-pixel-content-box" });
    } catch {
      observer.observe(this.canvas);
    }
    // A DPR change without a device-pixel box observation (Safari) changes no observed size.
    let query: MediaQueryList | undefined;
    const onDpr = () => {
      query?.removeEventListener("change", onDpr);
      const dpr = window.devicePixelRatio || 1;
      query = matchMedia(`(resolution: ${dpr}dppx)`);
      query.addEventListener("change", onDpr);
      const { width, height } = this.canvas.getBoundingClientRect();
      this.resize(Math.round(width * dpr), Math.round(height * dpr), dpr);
    };
    onDpr();
    this.cleanup.push(
      () => observer.disconnect(),
      () => query?.removeEventListener("change", onDpr),
    );
  }

  private resize(width: number, height: number, dpr: number): void {
    if (width === this.width && height === this.height && dpr === this.dpr) return;
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = width;
    this.canvas.height = height;
    this.camera = settle(this.camera, dpr);
    for (const fn of this.cameraListeners) fn(this.getCamera());
    // Resizing clears the alpha:false backing store to black; redraw synchronously before paint
    // so window resize never flashes.
    if (this.frame) {
      cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
    this.render();
  }

  private readonly render = () => {
    this.frame = 0;
    if (!this.width || !this.height) return;
    this.takeDirty();
    const view = this.visibleTiles();
    const pending = this.rasterizeVisible(view);
    this.draw(view);
    if (pending) this.invalidate();
  };

  /** Marks cached tiles that changed as stale and drops those no shape touches any more. */
  private takeDirty(): void {
    for (const key of this.index.dirty) {
      const entry = this.cache.get(key);
      if (!entry) continue;
      if (this.index.has(key)) {
        entry.stale = true;
      } else {
        this.cache.delete(key);
        entry.canvas.width = 0;
      }
    }
    this.index.dirty.clear();
    this.updateCacheStats();
  }

  private visibleTiles(): TileRange {
    const { x, y, zoom } = this.camera;
    const w = this.width / this.dpr / zoom;
    const h = this.height / this.dpr / zoom;
    return {
      tx0: Math.floor(x / TILE),
      ty0: Math.floor(y / TILE),
      tx1: Math.ceil((x + w) / TILE) - 1,
      ty1: Math.ceil((y + h) / TILE) - 1,
    };
  }

  /** Rasterizes missing or stale tiles in view, nearest the center first, within the time slice. */
  private rasterizeVisible(view: TileRange): boolean {
    const cx = (view.tx0 + view.tx1) / 2;
    const cy = (view.ty0 + view.ty1) / 2;
    const needed: [number, number, number][] = [];
    for (let ty = view.ty0; ty <= view.ty1; ty++) {
      for (let tx = view.tx0; tx <= view.tx1; tx++) {
        const key = tileKey(tx, ty);
        if (!this.index.has(key) || this.cache.get(key)?.stale === false) continue;
        needed.push([(tx - cx) ** 2 + (ty - cy) ** 2, tx, ty]);
      }
    }
    needed.sort((a, b) => a[0] - b[0]);
    const deadline = performance.now() + SLICE_MS;
    for (let i = 0; i < needed.length; i++) {
      if (i > 0 && performance.now() >= deadline) return true;
      const [, tx, ty] = needed[i] as [number, number, number];
      // A tile that does not fit stays blank; stale tiles further out can still refresh in place.
      this.rasterizeTile(tx, ty, view);
    }
    return false;
  }

  /** Rasterizes one tile into the cache unless it cannot fit without evicting a tile in view. */
  private rasterizeTile(tx: number, ty: number, view: TileRange): void {
    const key = tileKey(tx, ty);
    let entry = this.cache.get(key);
    if (!entry) {
      const canvas = this.takeCanvas(view);
      if (!canvas) return;
      entry = { tx, ty, canvas, ctx: context(canvas), stale: false };
    }
    this.cache.delete(key);
    this.cache.set(key, entry);
    entry.stale = false;
    const indices = this.index.rasterize(tx, ty, this.tileBuffer).data;
    const pixels = this.tilePixels;
    const table = this.transparent;
    for (let i = 0; i < indices.length; i++) pixels[i] = table[indices[i] as number] as number;
    entry.ctx.putImageData(this.tileImage, 0, 0);
    this.stats.rasterized++;
    this.updateCacheStats();
  }

  /** A canvas for a new tile: fresh while under budget, otherwise taken from the LRU tile out of view. */
  private takeCanvas(view: TileRange): HTMLCanvasElement | undefined {
    if ((this.cache.size + 1) * TILE_BYTES <= this.stats.budgetBytes) {
      const canvas = document.createElement("canvas");
      canvas.width = TILE;
      canvas.height = TILE;
      return canvas;
    }
    for (const [key, entry] of this.cache) {
      const inView =
        entry.tx >= view.tx0 &&
        entry.tx <= view.tx1 &&
        entry.ty >= view.ty0 &&
        entry.ty <= view.ty1;
      if (inView) continue;
      this.cache.delete(key);
      return entry.canvas;
    }
    return undefined;
  }

  private updateCacheStats(): void {
    const s = this.stats;
    s.cachedTiles = this.cache.size;
    s.cachedBytes = this.cache.size * TILE_BYTES;
    s.peakCachedBytes = Math.max(s.peakCachedBytes, s.cachedBytes);
  }

  private draw(view: TileRange): void {
    const { ctx, camera } = this;
    const k = camera.zoom * this.dpr;
    // Tile edges round to device pixels so neighbors always meet without a gap.
    const dx = (wx: number) => Math.round((wx - camera.x) * k);
    const dy = (wy: number) => Math.round((wy - camera.y) * k);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = PALETTE[this.bg]?.hex ?? "#ffffff";
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.imageSmoothingEnabled = camera.zoom < 1;
    const still = this.reducedMotion.matches;
    const tick = still ? 0 : Math.floor(performance.now() / STICKER_MS);
    for (let ty = view.ty0; ty <= view.ty1; ty++) {
      for (let tx = view.tx0; tx <= view.tx1; tx++) {
        const key = tileKey(tx, ty);
        const entry = this.cache.get(key);
        if (!entry) continue;
        this.cache.delete(key);
        this.cache.set(key, entry);
        const x0 = dx(tx * TILE);
        const y0 = dy(ty * TILE);
        ctx.drawImage(entry.canvas, x0, y0, dx((tx + 1) * TILE) - x0, dy((ty + 1) * TILE) - y0);
      }
    }
    const viewBounds = this.viewBounds();
    this.drawCommittedNative(viewBounds, dx, dy, k);
    const stickers = this.index.visibleStickers(viewBounds);
    for (const shape of stickers) this.drawSticker(shape, tick, dx, dy);
    const drafts = [...this.drafts.values()].flat();
    const draft = this.rasterizeDrafts(drafts, viewBounds, tick);
    if (draft) {
      const { x0, y0, x1, y1 } = draft;
      const w = x1 - x0;
      const h = y1 - y0;
      ctx.drawImage(this.draftCanvas, 0, 0, w, h, dx(x0), dy(y0), dx(x1) - dx(x0), dy(y1) - dy(y0));
    }
    this.drawDraftNative(drafts, viewBounds, dx, dy, k, tick);
    this.drawOverlay(dx, dy);
    this.drawErasePreview(dx, dy);
    this.drawHighlights(dx, dy, k);
    this.drawLasers(dx, dy);
    this.drawCursors(dx, dy);
    this.drawReactions(dx, dy);
    this.stats.draws++;
    const animated = stickers.some(animates) || draft?.animated;
    if (animated && !still && !document.hidden) this.scheduleTick();
  }

  /** World pixels in view, rounded out to whole pixels. */
  private viewBounds(): Bounds {
    const { x, y, zoom } = this.camera;
    return {
      x0: Math.floor(x),
      y0: Math.floor(y),
      x1: Math.ceil(x + this.width / this.dpr / zoom),
      y1: Math.ceil(y + this.height / this.dpr / zoom),
    };
  }

  /** Draws a committed sticker's frame for `tick` above the tiles. */
  private drawSticker(
    shape: Shape,
    tick: number,
    dx: (wx: number) => number,
    dy: (wy: number) => number,
  ): void {
    const s = getSticker(shape.sticker);
    const b = shapeBounds(shape);
    if (!s || !b) return;
    const frame = s.frames[tick % s.frames.length] as Uint8Array;
    let canvas = this.stickerFrames.get(frame);
    if (!canvas) {
      canvas = document.createElement("canvas");
      canvas.width = s.width;
      canvas.height = s.height;
      const image = new ImageData(s.width, s.height);
      const pixels = new Uint32Array(image.data.buffer);
      for (let i = 0; i < frame.length; i++) {
        pixels[i] = this.transparent[frame[i] as number] as number;
      }
      context(canvas).putImageData(image, 0, 0);
      this.stickerFrames.set(frame, canvas);
    }
    const x0 = dx(b.x0);
    const y0 = dy(b.y0);
    this.ctx.drawImage(canvas, x0, y0, dx(b.x1) - x0, dy(b.y1) - y0);
  }

  /** Draws a frame at the next tick of the shared sticker clock. */
  private scheduleTick(): void {
    if (this.tickTimer !== undefined) return;
    const delay = STICKER_MS - (performance.now() % STICKER_MS) + 1;
    this.tickTimer = setTimeout(() => {
      this.tickTimer = undefined;
      if (!document.hidden) this.invalidate();
    }, delay);
  }

  /**
   * Each overlay rectangle as a black-on-white dashed line a little outside its pixels; a locked
   * shape's as a finer gray one, and Select's hover preview as a short navy dash beneath them.
   */
  private drawOverlay(dx: (wx: number) => number, dy: (wy: number) => number): void {
    if (this.hover) this.strokeMarquee([this.hover], "#ffffff", "#000080", dx, dy, 2);
    if (this.overlay.length) this.strokeMarquee(this.overlay, "#ffffff", "#000000", dx, dy);
  }

  /** Pending erasures as a white wash under a red-on-white marquee; a hover target as a faint marquee. */
  private drawErasePreview(dx: (wx: number) => number, dy: (wy: number) => number): void {
    const { rects, pending } = this.erase;
    if (!rects.length) return;
    const { ctx } = this;
    if (pending) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.6)";
      for (const b of rects)
        ctx.fillRect(dx(b.x0), dy(b.y0), dx(b.x1) - dx(b.x0), dy(b.y1) - dy(b.y0));
    } else {
      ctx.globalAlpha = 0.6;
    }
    this.strokeMarquee(rects, "#ffffff", "#ff0000", dx, dy);
    ctx.globalAlpha = 1;
  }

  /** Each remote-edit highlight as a fading navy-on-aqua marquee; draws frames while any shows. */
  private drawHighlights(dx: (wx: number) => number, dy: (wy: number) => number, k: number): void {
    if (!this.highlights.length) return;
    const now = performance.now();
    this.highlights = this.highlights.filter((h) => now - h.start < HIGHLIGHT_MS);
    // The view less the marquee's outset, so an edge past the view still lands on screen.
    const { x, y } = this.camera;
    const pad = (4 * Math.max(1, Math.round(this.dpr))) / k;
    const view = {
      x0: x + pad,
      y0: y + pad,
      x1: x + this.width / k - pad,
      y1: y + this.height / k - pad,
    };
    for (const { bounds, alpha } of shownHighlights(this.highlights, now, view)) {
      this.ctx.globalAlpha = alpha;
      this.strokeMarquee([bounds], "#00ffff", "#000080", dx, dy);
    }
    this.ctx.globalAlpha = 1;
    if (this.highlights.length) this.invalidate();
  }

  /**
   * Rectangles as `over` dashes `dash` lines long on a solid `under` line a little outside their
   * pixels; locked ones as finer gray dots on white.
   */
  private strokeMarquee(
    rects: readonly OverlayRect[],
    under: string,
    over: string,
    dx: (wx: number) => number,
    dy: (wy: number) => number,
    dash = 4,
  ): void {
    const { ctx } = this;
    const line = Math.max(1, Math.round(this.dpr));
    // A gap from the pixels, and centered on whole device pixels so the line stays crisp.
    const inset = 2 * line + line / 2;
    ctx.lineWidth = line;
    for (const locked of [false, true]) {
      ctx.beginPath();
      for (const b of rects) {
        if (Boolean(b.locked) !== locked) continue;
        const x0 = dx(b.x0) - inset;
        const y0 = dy(b.y0) - inset;
        ctx.rect(x0, y0, dx(b.x1) + inset - x0, dy(b.y1) + inset - y0);
      }
      ctx.setLineDash([]);
      ctx.strokeStyle = locked ? "#ffffff" : under;
      ctx.stroke();
      ctx.setLineDash(locked ? [line, 2 * line] : [dash * line, dash * line]);
      ctx.strokeStyle = locked ? "#808080" : over;
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  /**
   * Each cursor as an optional tool sprite (hotspot on the point) with its name tag below it,
   * expanding into a Win95 mini-window (colored titlebar + tooltip body) while chatting. Text
   * only, never markup.
   */
  private drawCursors(dx: (wx: number) => number, dy: (wy: number) => number): void {
    if (!this.cursors.length) return;
    const { ctx } = this;
    const s = Math.max(1, Math.round(this.dpr));
    for (const cursor of this.cursors) {
      const x = dx(cursor.x);
      const y = dy(cursor.y);
      const showSprite = cursor.arrow !== false;
      const sprite = REMOTE_CURSORS[cursor.kind ?? "arrow"];
      if (showSprite) {
        const sx = x - sprite.hotX * s;
        const sy = y - sprite.hotY * s;
        sprite.rows.forEach((row, j) => {
          for (let i = 0; i < row.length; ) {
            const c = row[i] as string;
            let end = i + 1;
            while (row[end] === c) end++;
            if (c !== ".") {
              const fill = c === sprite.accent ? cursor.color : CURSOR_COLORS[c];
              if (fill) {
                ctx.fillStyle = fill;
                ctx.fillRect(sx + i * s, sy + j * s, (end - i) * s, s);
              }
            }
            i = end;
          }
        });
      }
      const anchorY = showSprite
        ? y + (sprite.rows.length - sprite.hotY + 1) * s
        : y + (cursor.offsetY ?? 0) * s;
      this.drawCursorTag(cursor, x, anchorY, s);
    }
  }

  /**
   * A black-edged name tag in `color` at `(anchorX + 8*s, anchorY)`, or a fused Win95 mini-window
   * with the name as its colored titlebar and wrapped `chat` in a tooltip-yellow body directly
   * underneath, flipped left and clamped to the viewport.
   */
  private drawCursorTag(
    { name, color, chat, agent }: RemoteCursor,
    anchorX: number,
    anchorY: number,
    s: number,
  ): void {
    const { ctx } = this;
    const pad = 4 * s;
    const titleH = 15 * s;
    // The bot art spans columns 1-14 and rows 3-12: 14 px plus a 1 px gap before the name.
    const iconW = agent ? 15 * s : 0;
    const nameFont = `700 ${11 * s}px ${UI_FONT}`;
    ctx.textBaseline = "middle";
    ctx.font = nameFont;
    const nameW = Math.ceil(ctx.measureText(name).width) + 2 * pad + iconW;
    const titleInk = LIGHT.has(color) ? "#000000" : "#ffffff";
    const title = (x: number, y: number) => {
      if (agent) {
        BOT_ART.forEach((row, j) => {
          for (let i = 0; i < row.length; i++) {
            const fill = PIXEL_COLORS[row[i] as string];
            if (!fill) continue;
            ctx.fillStyle = fill;
            ctx.fillRect(x + pad + (i - 1) * s, y + (j - 1) * s, s, s);
          }
        });
      }
      ctx.font = nameFont;
      ctx.fillStyle = titleInk;
      ctx.fillText(name, x + pad + iconW, y + titleH / 2);
    };

    const chatFont = `${11 * s}px ${UI_FONT}`;
    const maxTextW = Math.max(60 * s, Math.min(BUBBLE_MAX_CSS_W * s, this.width - 16 * s));
    ctx.font = chatFont;
    const measure = (line: string) => ctx.measureText(line).width;
    const lines = chat ? wrapBubbleText(chat, maxTextW, measure) : [];

    if (!lines.length) {
      const x = anchorX + 8 * s;
      const y = anchorY;
      ctx.fillStyle = "#000000";
      ctx.fillRect(x - s, y - s, nameW + 2 * s, titleH + 2 * s);
      ctx.fillStyle = color;
      ctx.fillRect(x, y, nameW, titleH);
      title(x, y);
      return;
    }

    const padY = 2 * s;
    const lineH = 13 * s;
    const chatW = Math.ceil(Math.min(maxTextW, Math.max(...lines.map(measure)))) + 2 * pad;
    const w = Math.max(nameW, chatW);
    const bodyH = lines.length * lineH + 2 * padY;
    const totalH = titleH + s + bodyH;
    const [x, y] = placeBubble(anchorX, anchorY, w, totalH, this.width, this.height, s);

    // 1px grey drop shadow, then crisp 1px black outer frame + divider.
    ctx.fillStyle = "#808080";
    ctx.fillRect(x + w + s, y, s, totalH + s);
    ctx.fillRect(x, y + totalH + s, w + 2 * s, s);
    ctx.fillStyle = "#000000";
    ctx.fillRect(x - s, y - s, w + 2 * s, totalH + 2 * s);

    // Titlebar: solid user color + bold name.
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, titleH);
    title(x, y);

    // Body: Win95 tooltip yellow + wrapped black message, left-aligned with the name.
    const bodyY = y + titleH + s;
    ctx.fillStyle = "#ffffe1";
    ctx.fillRect(x, bodyY, w, bodyH);
    ctx.font = chatFont;
    ctx.fillStyle = "#000000";
    lines.forEach((line, i) => {
      ctx.fillText(line, x + pad, bodyY + padY + (i + 0.5) * lineH);
    });
  }

  /**
   * Each laser stroke as a line through its points, every segment fading with its older point.
   * Keeps drawing frames while any point is showing.
   */
  private drawLasers(dx: (wx: number) => number, dy: (wy: number) => number): void {
    if (!this.lasers.length) return;
    const { ctx } = this;
    const now = performance.now();
    const s = Math.max(1, Math.round(this.dpr));
    const fade = (t: number | undefined) => 1 - (now - (t ?? 0)) / LASER_MS;
    let showing = false;
    ctx.lineWidth = 3 * s;
    ctx.lineCap = "butt";
    for (const { color, strokes } of this.lasers) {
      ctx.strokeStyle = ctx.fillStyle = color;
      for (const { points, times } of strokes) {
        const x = (i: number) => dx((points[2 * i] as number) + 0.5);
        const y = (i: number) => dy((points[2 * i + 1] as number) + 0.5);
        for (let i = 0; i < times.length; i++) {
          const alpha = fade(times[i]);
          if (alpha <= 0) continue;
          showing = true;
          ctx.globalAlpha = alpha;
          if (i + 1 < times.length) {
            ctx.beginPath();
            ctx.moveTo(x(i), y(i));
            ctx.lineTo(x(i + 1), y(i + 1));
            ctx.stroke();
          } else if (i === 0) {
            ctx.fillRect(x(i) - 1.5 * s, y(i) - 1.5 * s, 3 * s, 3 * s);
          }
        }
      }
    }
    ctx.globalAlpha = 1;
    if (showing) this.invalidate();
  }

  /**
   * Each reaction's native emoji centered on its point, rising and fading; with reduced motion it
   * only fades. Keeps drawing frames while any is showing.
   */
  private drawReactions(dx: (wx: number) => number, dy: (wy: number) => number): void {
    const now = performance.now();
    this.reactions = this.reactions.filter((r) => now - r.start < REACTION_MS);
    if (!this.reactions.length) return;
    const { ctx } = this;
    const size = EMOJI_SIZE * Math.max(1, Math.round(this.dpr)) * REACTION_SCALE;
    const half = size / 2;
    const still = this.reducedMotion.matches;
    for (const r of this.reactions) {
      const t = (now - r.start) / REACTION_MS;
      const rise = still ? 0 : Math.round(t * REACTION_RISE * this.dpr);
      const left = dx(r.x + 0.5) - half;
      const top = dy(r.y + 0.5) - half - rise;
      ctx.globalAlpha = 1 - t;
      drawNativeEmoji(ctx, r.emoji, left, top, size, size);
    }
    ctx.globalAlpha = 1;
    this.invalidate();
  }

  /**
   * Rasterizes `shapes` over world box `b` into the shared draft canvas and blits them to the
   * viewport. Used for both drafts and higher-z shapes that overlap a native emoji.
   */
  private blitRegion(
    shapes: readonly Shape[],
    b: Bounds,
    dx: (wx: number) => number,
    dy: (wy: number) => number,
    tick: number,
  ): void {
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    if (w <= 0 || h <= 0) return;
    if (this.draftBuffer.length < w * h) this.draftBuffer = new Uint8Array(w * h);
    const r: Raster = {
      data: this.draftBuffer.subarray(0, w * h),
      x: b.x0,
      y: b.y0,
      width: w,
      height: h,
    };
    r.data.fill(EMPTY);
    for (const shape of shapes) drawShape(r, shape, tick);
    if (this.draftImage?.width !== w || this.draftImage.height !== h)
      this.draftImage = new ImageData(w, h);
    const pixels = new Uint32Array(this.draftImage.data.buffer);
    const table = this.transparent;
    for (let i = 0; i < r.data.length; i++) pixels[i] = table[r.data[i] as number] as number;
    const c = this.draftCanvas;
    if (c.width < w || c.height < h) {
      c.width = Math.max(c.width, w);
      c.height = Math.max(c.height, h);
    }
    this.draftCtx.putImageData(this.draftImage, 0, 0);
    this.ctx.drawImage(c, 0, 0, w, h, dx(b.x0), dy(b.y0), dx(b.x1) - dx(b.x0), dy(b.y1) - dy(b.y0));
  }

  /** Draws one `image` shape's decoded bitmap if ready; returns whether anything was drawn. */
  private drawImageShape(
    shape: Shape,
    dx: (wx: number) => number,
    dy: (wy: number) => number,
  ): boolean {
    const b = shapeBounds(shape);
    if (!b) return false;
    const bitmap = this.images.get(shape.id, shape.image);
    if (!bitmap) return false;
    const x0 = dx(b.x0);
    const y0 = dy(b.y0);
    const prev = this.ctx.imageSmoothingEnabled;
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.imageSmoothingQuality = "high";
    this.ctx.drawImage(bitmap, x0, y0, dx(b.x1) - x0, dy(b.y1) - y0);
    this.ctx.imageSmoothingEnabled = prev;
    return true;
  }

  /**
   * Draws committed native 2D canvas content (pictures, smooth-font text, and native emojis) at
   * full resolution in exact stacking order, keeping higher-z tile shapes painted over them.
   */
  private drawCommittedNative(
    view: Bounds,
    dx: (wx: number) => number,
    dy: (wy: number) => number,
    k: number,
  ): void {
    const shapes = this.index.visibleNativeShapes(view);
    if (!shapes.length) return;
    for (const shape of shapes) {
      if (shape.type === "image") {
        const b = shapeBounds(shape);
        const clip = b && clipBounds(view, b);
        if (!clip || !this.drawImageShape(shape, dx, dy)) continue;
        const above = this.index.visibleAbove(shape, clip);
        if (above.length) {
          const ab = unionBounds(above);
          const patch = ab && clipBounds(clip, ab);
          if (patch) this.blitRegion(above, patch, dx, dy, 0);
        }
        continue;
      }
      if (drawsSmoothText(shape)) {
        const b = shapeBounds(shape);
        const clip = b && clipBounds(view, b);
        if (!clip) continue;
        drawShapeSmoothText(this.ctx, shape, dx, dy, k);
        const above = this.index.visibleAbove(shape, clip);
        if (above.length) {
          const ab = unionBounds(above);
          const patch = ab && clipBounds(clip, ab);
          if (patch) this.blitRegion(above, patch, dx, dy, 0);
        }
        continue;
      }
      for (const e of shapeEmojis(shape)) {
        const clip = clipBounds(view, { x0: e.x, y0: e.y, x1: e.x + e.size, y1: e.y + e.size });
        if (!clip) continue;
        const x0 = dx(e.x);
        const y0 = dy(e.y);
        drawNativeEmoji(this.ctx, e.cluster, x0, y0, dx(e.x + e.size) - x0, dy(e.y + e.size) - y0);
        const above = this.index.visibleAbove(shape, clip);
        if (above.length) this.blitRegion(above, clip, dx, dy, 0);
      }
    }
  }

  /** Draws pictures, smooth text, and native emojis inside drafts, keeping later drafts painted over them. */
  private drawDraftNative(
    drafts: readonly Shape[],
    view: Bounds,
    dx: (wx: number) => number,
    dy: (wy: number) => number,
    k: number,
    tick: number,
  ): void {
    for (let i = 0; i < drafts.length; i++) {
      const shape = drafts[i] as Shape;
      if (!drawsNative(shape)) continue;
      if (shape.type === "image") {
        const b = shapeBounds(shape);
        const clip = b && clipBounds(view, b);
        if (!clip || !this.drawImageShape(shape, dx, dy)) continue;
        const above = drafts.slice(i + 1).filter((s) => {
          if (s.type === "image") return false;
          const sb = shapeBounds(s);
          return sb !== undefined && clipBounds(sb, clip) !== undefined;
        });
        if (above.length) {
          const ab = unionBounds(above);
          const patch = ab && clipBounds(clip, ab);
          if (patch) this.blitRegion(above, patch, dx, dy, tick);
        }
        continue;
      }
      if (drawsSmoothText(shape)) {
        const b = shapeBounds(shape);
        const clip = b && clipBounds(view, b);
        if (!clip) continue;
        drawShapeSmoothText(this.ctx, shape, dx, dy, k);
        const above = drafts.slice(i + 1).filter((s) => {
          if (s.type === "image") return false;
          const sb = shapeBounds(s);
          return sb !== undefined && clipBounds(sb, clip) !== undefined;
        });
        if (above.length) {
          const ab = unionBounds(above);
          const patch = ab && clipBounds(clip, ab);
          if (patch) this.blitRegion(above, patch, dx, dy, tick);
        }
        continue;
      }
      for (const e of shapeEmojis(shape)) {
        const clip = clipBounds(view, { x0: e.x, y0: e.y, x1: e.x + e.size, y1: e.y + e.size });
        if (!clip) continue;
        const x0 = dx(e.x);
        const y0 = dy(e.y);
        drawNativeEmoji(this.ctx, e.cluster, x0, y0, dx(e.x + e.size) - x0, dy(e.y + e.size) - y0);
        const above = drafts.slice(i + 1).filter((s) => {
          if (s.type === "image") return false;
          const sb = shapeBounds(s);
          return sb !== undefined && clipBounds(sb, clip) !== undefined;
        });
        if (above.length) this.blitRegion(above, clip, dx, dy, tick);
      }
    }
  }

  /**
   * Rasterizes the drafts' visible part, stickers at frame `tick`, into the top-left of the draft
   * canvas. `animated` reports an animated sticker among them.
   */
  private rasterizeDrafts(
    drafts: readonly Shape[],
    view: Bounds,
    tick: number,
  ): (Bounds & { animated: boolean }) | undefined {
    if (!drafts.length) return undefined;
    const b: Bounds = {
      x0: Number.POSITIVE_INFINITY,
      y0: Number.POSITIVE_INFINITY,
      x1: Number.NEGATIVE_INFINITY,
      y1: Number.NEGATIVE_INFINITY,
    };
    for (const shape of drafts) {
      const s = shapeBounds(shape);
      if (!s) continue;
      b.x0 = Math.min(b.x0, s.x0);
      b.y0 = Math.min(b.y0, s.y0);
      b.x1 = Math.max(b.x1, s.x1);
      b.y1 = Math.max(b.y1, s.y1);
    }
    b.x0 = Math.max(b.x0, view.x0);
    b.y0 = Math.max(b.y0, view.y0);
    b.x1 = Math.min(b.x1, view.x1);
    b.y1 = Math.min(b.y1, view.y1);
    const w = b.x1 - b.x0;
    const h = b.y1 - b.y0;
    if (w <= 0 || h <= 0) return undefined;
    if (this.draftBuffer.length < w * h) this.draftBuffer = new Uint8Array(w * h);
    const r: Raster = {
      data: this.draftBuffer.subarray(0, w * h),
      x: b.x0,
      y: b.y0,
      width: w,
      height: h,
    };
    r.data.fill(EMPTY);
    for (const shape of drafts) drawShape(r, shape, tick);
    if (this.draftImage?.width !== w || this.draftImage.height !== h)
      this.draftImage = new ImageData(w, h);
    const pixels = new Uint32Array(this.draftImage.data.buffer);
    const table = this.transparent;
    for (let i = 0; i < r.data.length; i++) pixels[i] = table[r.data[i] as number] as number;
    const c = this.draftCanvas;
    if (c.width < w || c.height < h) {
      c.width = Math.max(c.width, w);
      c.height = Math.max(c.height, h);
    }
    this.draftCtx.putImageData(this.draftImage, 0, 0);
    const animated = drafts.some((shape) => {
      const s = animates(shape) && shapeBounds(shape);
      return s && s.x0 < view.x1 && view.x0 < s.x1 && s.y0 < view.y1 && view.y0 < s.y1;
    });
    return { ...b, animated: Boolean(animated) };
  }
}
