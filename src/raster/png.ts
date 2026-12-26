import type { Shape } from "../doc";
import { DEFAULT_BACKGROUND, PALETTE } from "../palette";
import { createRaster, type Raster } from "./raster";
import { type Bounds, drawShape, unionBounds } from "./shape";

/** Blank world pixels around exported shapes. */
export const EXPORT_MARGIN = 8;
/** Largest export in output pixels; bigger ones drop to 1×, then refuse. */
export const MAX_EXPORT_PIXELS = 16_000_000;

/** Exported world pixels: the shapes' bounds plus the margin, or undefined for no shapes. */
export function exportBounds(shapes: readonly Shape[]): Bounds | undefined {
  const b = unionBounds(shapes);
  if (!b) return undefined;
  const m = EXPORT_MARGIN;
  return { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m };
}

/** `preferred`, else 1, whichever keeps the export within the limit; undefined when neither does. */
export function exportScale(b: Bounds, preferred = 2): number | undefined {
  const pixels = (b.x1 - b.x0) * (b.y1 - b.y0);
  return [preferred, 1].find((s) => pixels * s * s <= MAX_EXPORT_PIXELS);
}

/** Rasterizes `shapes` in order over `b`; undrawn pixels stay `EMPTY` and export in the background color. */
export function rasterizeShapes(shapes: readonly Shape[], b: Bounds): Raster {
  const r = createRaster(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
  for (const shape of shapes) drawShape(r, shape);
  return r;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = (CRC_TABLE[(c ^ byte) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * An 8-bit indexed PNG of `r`, each pixel enlarged to `scale` × `scale`, with the 16-color palette
 * and empty pixels in `bg` (default white).
 */
export async function encodePng(
  r: Raster,
  scale: number,
  bg = DEFAULT_BACKGROUND,
): Promise<Uint8Array<ArrayBuffer>> {
  const empty = Number.isInteger(bg) && bg >= 0 && bg < PALETTE.length ? bg : DEFAULT_BACKGROUND;
  const width = r.width * scale;
  const height = r.height * scale;
  const stride = width + 1;
  // One filter byte (0, none) per scanline, then palette indices.
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < r.height; y++) {
    const row = raw.subarray(y * scale * stride + 1, (y * scale + 1) * stride);
    for (let x = 0; x < r.width; x++) {
      const index = r.data[y * r.width + x] as number;
      row.fill(index < PALETTE.length ? index : empty, x * scale, (x + 1) * scale);
    }
    for (let k = 1; k < scale; k++)
      raw.copyWithin((y * scale + k) * stride, y * scale * stride, (y * scale + 1) * stride);
  }

  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 3, 0, 0, 0], 8); // bit depth 8, indexed color, deflate, adaptive filters, no interlace
  const palette = new Uint8Array(PALETTE.length * 3);
  PALETTE.forEach(({ hex }, i) => {
    const n = Number.parseInt(hex.slice(1), 16);
    palette.set([n >>> 16, (n >>> 8) & 0xff, n & 0xff], i * 3);
  });

  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("PLTE", palette),
    chunk("IDAT", await deflate(raw)),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
