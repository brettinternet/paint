import { describe, expect, test } from "bun:test";
import {
  detectImageMime,
  fitDimensions,
  imageBitmapSize,
  imageWorldSize,
  isRasterImageFile,
  isValidImageBytes,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_PX,
  MAX_IMAGE_WORLD_SIDE,
} from "./image";

const WEBP_SAMPLE = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const JPEG_SAMPLE = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const PNG_SAMPLE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

describe("image validation and sizing", () => {
  test("sniffs WebP, JPEG, and PNG magic bytes and rejects SVG, HTML, empty, and oversized blobs", () => {
    expect(detectImageMime(WEBP_SAMPLE)).toBe("image/webp");
    expect(detectImageMime(JPEG_SAMPLE)).toBe("image/jpeg");
    expect(detectImageMime(PNG_SAMPLE)).toBe("image/png");
    expect(isValidImageBytes(WEBP_SAMPLE)).toBe(true);

    const svg = new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>");
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    expect(detectImageMime(svg)).toBeUndefined();
    expect(detectImageMime(html)).toBeUndefined();
    expect(isValidImageBytes(new Uint8Array(0))).toBe(false);
    expect(isValidImageBytes(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBe(false);

    const oversized = new Uint8Array(MAX_IMAGE_BYTES + 1);
    oversized.set(WEBP_SAMPLE);
    expect(isValidImageBytes(oversized)).toBe(false);
  });

  test("scales large photos proportionally to world and bitmap caps while keeping small images 1:1", () => {
    expect(imageWorldSize(4000, 3000)).toEqual([MAX_IMAGE_WORLD_SIDE, 384]);
    expect(imageWorldSize(3000, 4000)).toEqual([384, MAX_IMAGE_WORLD_SIDE]);
    expect(imageBitmapSize(4000, 3000)).toEqual([MAX_IMAGE_PX, 768]);
    expect(imageWorldSize(240, 120)).toEqual([240, 120]);
    expect(fitDimensions(10_000, 1, 512)).toEqual([512, 1]);
    expect(fitDimensions(0, -5, 512)).toEqual([1, 1]);
  });

  test("classifies raster picture files separately from SVG and JSON archives", () => {
    expect(isRasterImageFile({ type: "image/png", name: "shot.png" })).toBe(true);
    expect(isRasterImageFile({ type: "image/jpeg", name: "photo.jpg" })).toBe(true);
    expect(isRasterImageFile({ type: "image/webp", name: "clip.webp" })).toBe(true);
    expect(isRasterImageFile({ type: "", name: "camera.JPEG" })).toBe(true);
    expect(isRasterImageFile({ type: "image/svg+xml", name: "drawing.paint.svg" })).toBe(false);
    expect(isRasterImageFile({ type: "application/json", name: "drawing.paint.json" })).toBe(false);
    expect(isRasterImageFile({ type: "", name: "drawing.paint.svg" })).toBe(false);
  });
});
