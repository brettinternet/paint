// Generates the pixel emoji table (src/raster/noto-emoji/table.ts) from Noto Emoji's 72 px PNGs at
// a pinned commit: each emoji is box-filtered down to a cell as tall as a text line, alpha under
// 50% becomes transparent, and every other pixel snaps to the nearest palette color, undithered. Run with
// `task emoji:build`; the output is committed so builds need no network. Same input, same bytes.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { PALETTE } from "../src/palette";
import { GLYPH_HEIGHT } from "../src/raster/glyphs";

const REPO = "https://github.com/googlefonts/noto-emoji.git";
/** Tag v2.042 (Unicode 15.1), the last release whose LICENSE is Apache 2.0 rather than the OFL. */
const VERSION = "v2.042";
const COMMIT = "d79d23e6822e0f6e5731b114cbfb26b2a4e380da";
/** SHA-256 over every source PNG's name and bytes, in table order. */
const SOURCE_SHA256 = "7b3cf1e88f9927d3f495d622f759e527e0cb885028efe34327245d4407866b8a";
const SOURCE = `node_modules/.cache/noto-emoji-${VERSION}`;
const OUT_DIR = "src/raster/noto-emoji";
const SIZE = GLYPH_HEIGHT;
const SOURCE_SIZE = 72;
const SKIN_TONES = /_1f3f[b-f]/;

if (!existsSync(SOURCE)) {
  const git = (...args: string[]) => execFileSync("git", args, { stdio: "inherit" });
  git(
    "clone",
    "-q",
    "--depth=1",
    `--branch=${VERSION}`,
    "--filter=blob:none",
    "--sparse",
    REPO,
    SOURCE,
  );
  git("-C", SOURCE, "sparse-checkout", "set", "--no-cone", "/png/72/", "/LICENSE");
}
const head = execFileSync("git", ["-C", SOURCE, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
if (head !== COMMIT) throw new Error(`${SOURCE} is at ${head}, expected ${COMMIT}`);

/** Decodes an 8-bit RGBA, non-interlaced PNG: the only kind in the source set. */
function decodePng(png: Buffer): { width: number; height: number; rgba: Uint8Array } {
  let width = 0;
  let height = 0;
  const idat: Buffer[] = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error("not 8-bit RGBA");
    } else if (type === "IDAT") idat.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const rgba = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x] as number;
      const a = x >= 4 ? (rgba[y * stride + x - 4] as number) : 0;
      const b = y > 0 ? (rgba[(y - 1) * stride + x] as number) : 0;
      const c = x >= 4 && y > 0 ? (rgba[(y - 1) * stride + x - 4] as number) : 0;
      let p: number;
      if (filter === 0) p = 0;
      else if (filter === 1) p = a;
      else if (filter === 2) p = b;
      else if (filter === 3) p = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else throw new Error(`bad filter ${filter}`);
      rgba[y * stride + x] = (v + p) & 0xff;
    }
  }
  return { width, height, rgba };
}

/** An sRGB color in OKLab, where distance follows perceived difference. */
function oklab(r: number, g: number, b: number): [number, number, number] {
  const lin = (c: number) => (c <= 10.31475 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  const [lr, lg, lb] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const palette = PALETTE.map(({ hex }) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return oklab(n >> 16, (n >> 8) & 0xff, n & 0xff);
});

/** Nearest palette index in OKLab with chroma weighted double, so hues survive; ties go low. */
function nearest(r: number, g: number, b: number): number {
  const [L, A, B] = oklab(r, g, b);
  let best = 0;
  let bestD = Number.POSITIVE_INFINITY;
  palette.forEach(([pl, pa, pb], i) => {
    const d = (L - pl) ** 2 + 4 * ((A - pa) ** 2 + (B - pb) ** 2);
    if (d < bestD) {
      best = i;
      bestD = d;
    }
  });
  return best;
}

/**
 * One cell: SIZE² 4-bit palette indices (two per byte, left pixel in the high nibble, 0 where
 * transparent), then a SIZE² bit opacity mask (leftmost pixel in the high bit).
 */
function cell(png: Buffer): Uint8Array {
  const { width, height, rgba } = decodePng(png);
  if (width !== SOURCE_SIZE || height !== SOURCE_SIZE) throw new Error(`${width}×${height}`);
  const k = SOURCE_SIZE / SIZE;
  const out = new Uint8Array((SIZE * SIZE) / 2 + (SIZE * SIZE) / 8);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      // Box filter with premultiplied alpha, so transparent pixels add no color.
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = y * k; sy < (y + 1) * k; sy++) {
        for (let sx = x * k; sx < (x + 1) * k; sx++) {
          const i = (sy * SOURCE_SIZE + sx) * 4;
          const alpha = rgba[i + 3] as number;
          r += (rgba[i] as number) * alpha;
          g += (rgba[i + 1] as number) * alpha;
          b += (rgba[i + 2] as number) * alpha;
          a += alpha;
        }
      }
      if (a * 2 < 255 * k * k) continue;
      const n = y * SIZE + x;
      out[n >> 1] |= nearest(r / a, g / a, b / a) << (n & 1 ? 0 : 4);
      out[(SIZE * SIZE) / 2 + (n >> 3)] |= 0x80 >> (n & 7);
    }
  }
  return out;
}

const dir = `${SOURCE}/png/${SOURCE_SIZE}`;
const sources = readdirSync(dir)
  .filter((name) => /^emoji_u[0-9a-f_]+\.png$/.test(name) && !SKIN_TONES.test(name))
  .map((name) => ({
    name,
    key: name
      .slice(7, -4)
      .split("_")
      .filter((cp) => cp !== "fe0f"),
  }))
  .sort((a, b) => {
    for (let i = 0; i < Math.min(a.key.length, b.key.length); i++) {
      const d = Number.parseInt(a.key[i] as string, 16) - Number.parseInt(b.key[i] as string, 16);
      if (d) return d;
    }
    return a.key.length - b.key.length;
  });

const hash = createHash("sha256");
const cells: Uint8Array[] = [];
for (const { name } of sources) {
  const png = readFileSync(`${dir}/${name}`);
  hash.update(name).update(png);
  cells.push(cell(png));
}
const digest = hash.digest("hex");
if (digest !== SOURCE_SHA256) throw new Error(`source SHA-256 ${digest}`);

copyFileSync(`${SOURCE}/LICENSE`, `${OUT_DIR}/LICENSE`);
writeFileSync(
  `${OUT_DIR}/table.ts`,
  `// Generated by scripts/emoji.ts from Noto Emoji ${VERSION} (${COMMIT}) png/${SOURCE_SIZE}. Do not edit.
// Downscaled to ${SIZE} px and reduced to the 16-color palette. Apache License 2.0: ./LICENSE.

export const EMOJI_SIZE = ${SIZE};

/** Code point sequences without U+FE0F, hex code points joined by "_", one per cell. */
export const EMOJI_KEYS =
  "${sources.map((s) => s.key.join("_")).join(" ")}";

/**
 * Base64 cells in key order: EMOJI_SIZE² 4-bit palette indices, two per byte with the left pixel in
 * the high nibble, then an EMOJI_SIZE² bit opacity mask, leftmost pixel in the high bit.
 */
export const EMOJI_CELLS =
  "${Buffer.concat(cells).toString("base64")}";
`,
);
console.log(`${OUT_DIR}/table.ts: ${cells.length} emoji, source SHA-256 ${digest}`);
