// Renders the app icons (public/icon-*.png) from the favicon's 16×16 pixel art, scaled by whole
// numbers. The output is committed; rerun after changing the art.
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

type Rgb = [number, number, number];
const FACE: Rgb = [0xc0, 0xc0, 0xc0];

/** Matches public/favicon.svg: [x, y, size, color] squares over the face. */
const ART: [number, number, number, Rgb][] = [
  [2, 2, 12, [0xff, 0xff, 0xff]],
  [4, 4, 4, [0xff, 0x00, 0x00]],
  [8, 8, 4, [0x00, 0x00, 0xff]],
];

/** The art on a `grid`-cell face (centered), each cell `scale` px. */
function render(grid: number, scale: number): Uint8Array {
  const pad = (grid - 16) / 2;
  const cell = (x: number, y: number): Rgb => {
    for (let i = ART.length - 1; i >= 0; i--) {
      const [ax, ay, size, color] = ART[i] as (typeof ART)[number];
      if (x >= ax + pad && x < ax + pad + size && y >= ay + pad && y < ay + pad + size) {
        return color;
      }
    }
    return FACE;
  };
  const side = grid * scale;
  const rows = new Uint8Array(side * (1 + side * 3));
  for (let y = 0; y < side; y++) {
    const row = y * (1 + side * 3);
    for (let x = 0; x < side; x++) {
      rows.set(cell(Math.floor(x / scale), Math.floor(y / scale)), row + 1 + x * 3);
    }
  }
  return png(side, rows);
}

function png(side: number, rows: Uint8Array): Uint8Array {
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, side);
  view.setUint32(4, side);
  header.set([8, 2, 0, 0, 0], 8); // 8-bit RGB, no interlace
  return Buffer.concat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", new Uint8Array()),
  ]);
}

writeFileSync("public/icon-192.png", render(16, 12));
writeFileSync("public/icon-512.png", render(16, 32));
// A maskable icon's safe zone is the central circle of 80% diameter; the margin keeps the art in it.
writeFileSync("public/icon-maskable.png", render(24, 24));
