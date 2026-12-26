import type { PaintDoc, Shape } from "../doc";
import type { Raster } from "../raster/raster";
import { EMPTY } from "../raster/raster";
import { type Bounds, drawShape, drawsNative, shapeBounds } from "../raster/shape";

/** Tiles are TILE × TILE world pixels. */
export const TILE = 256;

export const tileKey = (tx: number, ty: number) => `${tx},${ty}`;

type Tile = { tx: number; ty: number; ids: Set<string> };

const byStackingOrder = (a: Shape, b: Shape) =>
  a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function overlaps(shape: Shape, b: Bounds): boolean {
  const s = shapeBounds(shape);
  return s !== undefined && s.x0 < b.x1 && b.x0 < s.x1 && s.y0 < b.y1 && b.y0 < s.y1;
}

/** Visits every tile overlapping world bounds `b`. */
export function forEachTile(b: Bounds, fn: (tx: number, ty: number) => void): void {
  const tx1 = Math.floor((b.x1 - 1) / TILE);
  const ty1 = Math.floor((b.y1 - 1) / TILE);
  for (let ty = Math.floor(b.y0 / TILE); ty <= ty1; ty++) {
    for (let tx = Math.floor(b.x0 / TILE); tx <= tx1; tx++) fn(tx, ty);
  }
}

/**
 * Committed shapes bucketed into world tiles: the spatial index for culling and hit testing, and
 * the record of which tiles need rasterizing again.
 */
export class TileIndex {
  /** Keys of tiles whose pixels changed since the consumer last cleared this set. */
  readonly dirty = new Set<string>();
  private readonly shapes = new Map<string, Shape>();
  private readonly shapeTiles = new Map<string, Tile[]>();
  private readonly tiles = new Map<string, Tile>();
  /** Stickers are never rasterized into tiles: the renderer animates them above the tiles. */
  private readonly stickers = new Map<string, Shape>();
  /** Committed shapes with native 2D canvas content (pictures, smooth fonts, or emojis), drawn over tiles. */
  private readonly native = new Map<string, Shape>();
  private hidden: ReadonlySet<string> = new Set();

  /** Loads every shape in `doc` and follows its changes until the returned function is called. */
  attach(doc: PaintDoc): () => void {
    for (const shape of doc.shapes()) this.set(shape.id, shape);
    return doc.subscribe(({ added, changed, removed }) => {
      for (const id of [...added, ...changed]) this.set(id, doc.get(id));
      for (const id of removed) this.set(id, undefined);
    });
  }

  /** Adds, replaces, or (with `undefined`) removes one shape, dirtying the tiles it left and entered. */
  set(id: string, shape: Shape | undefined): void {
    for (const tile of this.shapeTiles.get(id) ?? []) {
      tile.ids.delete(id);
      const key = tileKey(tile.tx, tile.ty);
      if (!tile.ids.size) this.tiles.delete(key);
      if (!this.hidden.has(id)) this.dirty.add(key);
    }
    this.shapeTiles.delete(id);
    this.shapes.delete(id);
    this.stickers.delete(id);
    this.native.delete(id);
    const bounds = shape && shapeBounds(shape);
    if (!shape || !bounds) return;
    if (shape.type === "sticker") {
      this.stickers.set(id, shape);
      return;
    }
    this.shapes.set(id, shape);
    if (drawsNative(shape)) this.native.set(id, shape);
    const touched: Tile[] = [];
    forEachTile(bounds, (tx, ty) => {
      const key = tileKey(tx, ty);
      let tile = this.tiles.get(key);
      if (!tile) {
        tile = { tx, ty, ids: new Set() };
        this.tiles.set(key, tile);
      }
      tile.ids.add(id);
      touched.push(tile);
      if (!this.hidden.has(id)) this.dirty.add(key);
    });
    this.shapeTiles.set(id, touched);
  }

  /** Hides committed shapes (for example, while a draft stands in for them). */
  setHidden(ids: ReadonlySet<string>): void {
    for (const id of new Set([...this.hidden, ...ids])) {
      if (this.hidden.has(id) === ids.has(id)) continue;
      for (const tile of this.shapeTiles.get(id) ?? []) this.dirty.add(tileKey(tile.tx, tile.ty));
    }
    this.hidden = new Set(ids);
  }

  /** Dirties the tiles of visible shapes matching `test`, so they are rasterized again. */
  redraw(test: (shape: Shape) => boolean): void {
    for (const [id, shape] of this.shapes) {
      if (this.hidden.has(id) || !test(shape)) continue;
      for (const tile of this.shapeTiles.get(id) ?? []) this.dirty.add(tileKey(tile.tx, tile.ty));
    }
  }

  /** Committed shapes, hidden or not, whose bounds overlap `b`, in stacking order. */
  query(b: Bounds): Shape[] {
    const ids = new Set<string>();
    forEachTile(b, (tx, ty) => {
      for (const id of this.tiles.get(tileKey(tx, ty))?.ids ?? []) ids.add(id);
    });
    const out: Shape[] = [];
    for (const id of ids) {
      const shape = this.shapes.get(id);
      if (shape && overlaps(shape, b)) out.push(shape);
    }
    for (const shape of this.stickers.values()) if (overlaps(shape, b)) out.push(shape);
    return out.sort(byStackingOrder);
  }

  /** Visible stickers whose bounds overlap `b`, in stacking order. */
  visibleStickers(b: Bounds): Shape[] {
    const out: Shape[] = [];
    for (const [id, shape] of this.stickers) {
      if (!this.hidden.has(id) && overlaps(shape, b)) out.push(shape);
    }
    return out.sort(byStackingOrder);
  }

  /** Visible shapes with native 2D canvas content (pictures, smooth text, emojis) overlapping `b`, in stacking order. */
  visibleNativeShapes(b: Bounds): Shape[] {
    const out: Shape[] = [];
    for (const [id, shape] of this.native) {
      if (!this.hidden.has(id) && overlaps(shape, b)) out.push(shape);
    }
    return out.sort(byStackingOrder);
  }

  /** Visible tile-rasterized shapes stacked above `target` whose bounds overlap `b`, in order. */
  visibleAbove(target: Shape, b: Bounds): Shape[] {
    const ids = new Set<string>();
    forEachTile(b, (tx, ty) => {
      for (const id of this.tiles.get(tileKey(tx, ty))?.ids ?? []) ids.add(id);
    });
    const out: Shape[] = [];
    for (const id of ids) {
      if (this.hidden.has(id)) continue;
      const shape = this.shapes.get(id);
      if (
        shape &&
        shape.type !== "image" &&
        byStackingOrder(shape, target) > 0 &&
        overlaps(shape, b)
      ) {
        out.push(shape);
      }
    }
    return out.sort(byStackingOrder);
  }

  /** Whether any committed shape intersects the tile. */
  has(key: string): boolean {
    return this.tiles.has(key);
  }

  /** Rasterizes one tile into `out` (TILE × TILE indices) and returns it as a raster. */
  rasterize(tx: number, ty: number, out: Uint8Array = new Uint8Array(TILE * TILE)): Raster {
    out.fill(EMPTY);
    const r: Raster = { data: out, x: tx * TILE, y: ty * TILE, width: TILE, height: TILE };
    for (const shape of this.visibleShapes(tileKey(tx, ty))) drawShape(r, shape);
    return r;
  }

  private visibleShapes(key: string): Shape[] {
    const out: Shape[] = [];
    for (const id of this.tiles.get(key)?.ids ?? []) {
      const shape = this.shapes.get(id);
      if (shape && !this.hidden.has(id)) out.push(shape);
    }
    return out.sort(byStackingOrder);
  }
}
