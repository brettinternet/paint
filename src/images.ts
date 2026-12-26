// Client-side picture compression (via image.worker.ts) and bounded ImageBitmap decode cache.
import {
  detectImageMime,
  fitDimensions,
  imageBitmapSize,
  imageWorldSize,
  isValidImageBytes,
  MAX_IMAGE_BYTES,
} from "./raster/image";
import type { ImageEncodeRequest, ImageEncodeResponse } from "./raster/image.worker";

export type EncodedImage = { w: number; h: number; bytes: Uint8Array };

const QUALITIES = [0.82, 0.68, 0.52] as const;
const MIN_SIDE = 32;
const MAX_CACHED_BITMAPS = 64;

let worker: Worker | undefined;
let nextId = 1;
const pending = new Map<
  number,
  { resolve(value: EncodedImage): void; reject(reason: Error): void }
>();

function encodeInWorker(blob: Blob): Promise<EncodedImage> {
  if (!worker) {
    worker = new Worker(new URL("./raster/image.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<ImageEncodeResponse>) => {
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.ok) entry.resolve({ w: data.w, h: data.h, bytes: data.bytes });
      else entry.reject(new Error(data.error));
    };
    worker.onerror = () => {
      const error = new Error("Picture worker failed");
      for (const entry of pending.values()) entry.reject(error);
      pending.clear();
      worker?.terminate();
      worker = undefined;
    };
  }
  const id = nextId++;
  const w = worker;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    const req: ImageEncodeRequest = { id, blob };
    w.postMessage(req);
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Picture encode failed"))),
      type,
      quality,
    );
  });
}

/** Main-thread fallback for environments without Worker + OffscreenCanvas. */
async function encodeOnMainThread(blob: Blob): Promise<EncodedImage> {
  const bitmap = await createImageBitmap(blob);
  try {
    const [w, h] = imageWorldSize(bitmap.width, bitmap.height);
    let [bw, bh] = imageBitmapSize(bitmap.width, bitmap.height);
    let mime: "image/webp" | "image/jpeg" = "image/webp";

    for (let pass = 0; pass < 8; pass++) {
      const canvas = document.createElement("canvas");
      canvas.width = bw;
      canvas.height = bh;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("2D canvas unavailable");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      if (mime === "image/jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, bw, bh);
      }
      ctx.drawImage(bitmap, 0, 0, bw, bh);

      for (const quality of QUALITIES) {
        let out = await canvasToBlob(canvas, mime, quality);
        if (mime === "image/webp" && out.type !== "image/webp") {
          mime = "image/jpeg";
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, bw, bh);
          ctx.drawImage(bitmap, 0, 0, bw, bh);
          out = await canvasToBlob(canvas, mime, quality);
        }
        const bytes = new Uint8Array(await out.arrayBuffer());
        if (detectImageMime(bytes) && bytes.byteLength <= MAX_IMAGE_BYTES) {
          return { w, h, bytes };
        }
      }

      const nextLong = Math.max(MIN_SIDE, Math.floor(Math.max(bw, bh) * 0.75));
      const [nw, nh] = fitDimensions(bw, bh, nextLong);
      if (nw === bw && nh === bh) break;
      bw = nw;
      bh = nh;
    }

    throw new Error("Picture could not be compressed within the size limit");
  } finally {
    bitmap.close();
  }
}

/**
 * Downscales and compresses `blob` into an inline WebP (or JPEG fallback) payload ready for an
 * `image` shape. Runs in a module worker whenever `Worker` and `OffscreenCanvas` are available.
 */
export function encodeImageBlob(blob: Blob): Promise<EncodedImage> {
  if (typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined") {
    return encodeInWorker(blob);
  }
  return encodeOnMainThread(blob);
}

/** Decodes validated image bytes into an `ImageBitmap`, or `null` when malformed or unreadable. */
export async function decodeImageBytes(bytes: Uint8Array): Promise<ImageBitmap | null> {
  if (!isValidImageBytes(bytes)) return null;
  const mime = detectImageMime(bytes);
  if (!mime || typeof createImageBitmap !== "function") return null;
  try {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return await createImageBitmap(new Blob([copy], { type: mime }));
  } catch {
    return null;
  }
}

type CacheEntry = {
  bytes: Uint8Array;
  bitmap: ImageBitmap | null | "loading";
};

/**
 * LRU-bounded `ImageBitmap` cache keyed by shape id. Calls `onReady` when an async decode finishes
 * so the renderer can repaint; explicitly closes evicted or cleared bitmaps to free GPU memory.
 */
export class ImageBitmapCache {
  private readonly entries = new Map<string, CacheEntry>();
  private generation = 0;

  constructor(private readonly onReady: () => void) {}

  /** Returns the decoded bitmap if ready, or starts decoding once and returns undefined. */
  get(id: string, bytes: Uint8Array | undefined): ImageBitmap | undefined {
    if (!bytes || !isValidImageBytes(bytes)) return undefined;
    const existing = this.entries.get(id);
    if (existing && existing.bytes === bytes) {
      this.entries.delete(id);
      this.entries.set(id, existing);
      return existing.bitmap === "loading" || existing.bitmap === null
        ? undefined
        : existing.bitmap;
    }
    if (existing?.bitmap && existing.bitmap !== "loading") {
      existing.bitmap.close();
    }
    this.entries.delete(id);
    this.evictIfNeeded();
    const entry: CacheEntry = { bytes, bitmap: "loading" };
    this.entries.set(id, entry);
    const gen = this.generation;
    void decodeImageBytes(bytes).then((bitmap) => {
      if (gen !== this.generation || this.entries.get(id) !== entry) {
        bitmap?.close();
        return;
      }
      entry.bitmap = bitmap;
      if (bitmap) this.onReady();
    });
    return undefined;
  }

  /** Closes and drops every cached bitmap (called on room switch or renderer destroy). */
  clear(): void {
    this.generation++;
    for (const entry of this.entries.values()) {
      if (entry.bitmap && entry.bitmap !== "loading") entry.bitmap.close();
    }
    this.entries.clear();
  }

  private evictIfNeeded(): void {
    while (this.entries.size >= MAX_CACHED_BITMAPS) {
      const oldest = this.entries.entries().next().value;
      if (!oldest) break;
      const [key, entry] = oldest;
      if (entry.bitmap && entry.bitmap !== "loading") entry.bitmap.close();
      this.entries.delete(key);
    }
  }
}
