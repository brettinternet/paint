// Pure image constants, sizing, and magic-byte validation (zero DOM dependencies).

/** Largest encoded bitmap dimension on its long side, in image pixels (2× world cap for HiDPI). */
export const MAX_IMAGE_PX = 1024;
/** Largest world-pixel dimension on an image shape's long side. */
export const MAX_IMAGE_WORLD_SIDE = 512;
/** Largest encoded image payload stored inline in a Yjs shape (fits inside one 512 KB relay blob). */
export const MAX_IMAGE_BYTES = 192 * 1024;
/** Fraction of the relay room cap above which inserting a picture warns that the room is nearly full. */
export const IMAGE_ROOM_WARN_RATIO = 0.8;
/** Fraction of the relay room cap above which inserting a picture is refused to leave room headroom. */
export const IMAGE_ROOM_LIMIT_RATIO = 0.92;

export type ImageMime = "image/webp" | "image/jpeg" | "image/png";

const RASTER_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|avif)$/i;

/**
 * Sniffs the container format from the leading magic bytes. Rejects SVG, HTML, and arbitrary
 * payloads so only decoded raster image containers are ever passed to `createImageBitmap` or SVG.
 */
export function detectImageMime(bytes: Uint8Array): ImageMime | undefined {
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return "image/webp";
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  return undefined;
}

/** Whether `bytes` is a non-empty supported raster image within `MAX_IMAGE_BYTES`. */
export function isValidImageBytes(bytes: unknown): bytes is Uint8Array {
  return (
    bytes instanceof Uint8Array &&
    bytes.byteLength > 0 &&
    bytes.byteLength <= MAX_IMAGE_BYTES &&
    detectImageMime(bytes) !== undefined
  );
}

/**
 * Scales positive source dimensions proportionally so the long side is at most `maxSide`, returning
 * positive integer dimensions. Returns `[1, 1]` for non-positive or non-finite inputs.
 */
export function fitDimensions(srcW: number, srcH: number, maxSide: number): [w: number, h: number] {
  if (!(srcW > 0 && srcH > 0 && maxSide >= 1 && Number.isFinite(srcW) && Number.isFinite(srcH))) {
    return [1, 1];
  }
  const longSide = Math.max(srcW, srcH);
  if (longSide <= maxSide) {
    return [Math.max(1, Math.round(srcW)), Math.max(1, Math.round(srcH))];
  }
  const scale = maxSide / longSide;
  return [Math.max(1, Math.round(srcW * scale)), Math.max(1, Math.round(srcH * scale))];
}

/** World-pixel box for an inserted picture (long side ≤ 512 world px). */
export const imageWorldSize = (srcW: number, srcH: number): [w: number, h: number] =>
  fitDimensions(srcW, srcH, MAX_IMAGE_WORLD_SIDE);

/** Initial encoded bitmap dimensions for an inserted picture (long side ≤ 1024 px). */
export const imageBitmapSize = (srcW: number, srcH: number): [w: number, h: number] =>
  fitDimensions(srcW, srcH, MAX_IMAGE_PX);

/** Whether a dropped/picked file is a raster picture rather than a Paint SVG/JSON archive. */
export function isRasterImageFile(file: { type: string; name: string }): boolean {
  const type = file.type.toLowerCase();
  if (type === "image/svg+xml") return false;
  if (type.startsWith("image/")) return true;
  return !type && RASTER_EXT_RE.test(file.name);
}
