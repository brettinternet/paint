// Bitmap text: the bundled font's glyphs blitted as whole pixels, `scale` × `scale` per font pixel.
// Layout steps by grapheme cluster: an emoji is one cell two glyphs wide, anything else one glyph.
import { drawEmoji, EMOJI_SIZE, hasEmoji } from "./emoji";
import { GLYPH_HEIGHT, GLYPH_WIDTH, GLYPHS } from "./glyphs";
import { fillRect, type Raster } from "./raster";

/** Characters a text shape holds (SPEC "Data model"); the rest is never drawn. */
export const MAX_TEXT = 2000;

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;

/** Glyph columns an emoji spans. */
const EMOJI_COLUMNS = EMOJI_SIZE / GLYPH_WIDTH;

/** Glyph rows by code point, top to bottom, leftmost pixel in the high bit. */
const glyphs = new Map<number, Uint8Array>(
  GLYPHS.map((entry) => {
    const rows = new Uint8Array(GLYPH_HEIGHT);
    for (let i = 0; i < GLYPH_HEIGHT; i++) {
      rows[i] = Number.parseInt(entry.slice(4 + 2 * i, 6 + 2 * i), 16);
    }
    return [Number.parseInt(entry.slice(0, 4), 16), rows];
  }),
);

/**
 * Drawn for a character the font lacks: an outline from cap height to the descender, taller than
 * any letter or digit so it is not mistaken for one.
 */
const BOX = (() => {
  const rows = new Uint8Array(GLYPH_HEIGHT);
  const edge = 0xff << (8 - (GLYPH_WIDTH - 1));
  const sides = 0x80 | (0x80 >> (GLYPH_WIDTH - 2));
  const last = GLYPH_HEIGHT - 2;
  for (let i = 1; i <= last; i++) rows[i] = i === 1 || i === last ? edge & 0xff : sides;
  return rows;
})();

const segmenter = new Intl.Segmenter();

export const clampScale = (scale: number | undefined) =>
  Math.min(Math.max(Math.round(scale ?? 1), MIN_SCALE), MAX_SCALE);

/** Glyph columns a grapheme cluster spans. */
export const clusterColumns = (cluster: string) => (hasEmoji(cluster) ? EMOJI_COLUMNS : 1);

/** Glyph columns a line of grapheme clusters spans. */
export const lineColumns = (line: readonly string[]) =>
  line.reduce((n, cluster) => n + clusterColumns(cluster), 0);

/** The text as drawn: at most MAX_TEXT characters, one array of grapheme clusters per line. */
export function textLines(text: string): string[][] {
  return text
    .slice(0, MAX_TEXT)
    .split("\n")
    .map((line) => Array.from(segmenter.segment(line), (s) => s.segment));
}

/** Size in world px of `text` at `scale`: whole glyph cells, the widest line wide. */
export function textSize(text: string, scale: number): { width: number; height: number } {
  const lines = textLines(text);
  const columns = Math.max(...lines.map(lineColumns));
  return { width: columns * GLYPH_WIDTH * scale, height: lines.length * GLYPH_HEIGHT * scale };
}

function drawGlyph(
  r: Raster,
  left: number,
  top: number,
  rows: Uint8Array,
  scale: number,
  color: number,
) {
  for (let i = 0; i < GLYPH_HEIGHT; i++) {
    const bits = rows[i] as number;
    // Each run of set bits is one rectangle.
    for (let c = 0; c < 8; c++) {
      if (!(bits & (0x80 >> c))) continue;
      let end = c;
      while (end + 1 < 8 && bits & (0x80 >> (end + 1))) end++;
      fillRect(r, left + c * scale, top + i * scale, (end - c + 1) * scale, scale, color);
      c = end;
    }
  }
}

/**
 * Draws `text` with its top-left at (x, y), lines `GLYPH_HEIGHT × scale` apart. Emoji keep their
 * own colors; one the table lacks, or drawn before the table loads, is a box centered in its cell.
 */
export function text(
  r: Raster,
  x: number,
  y: number,
  value: string,
  scale: number,
  color: number,
): void {
  const cellW = GLYPH_WIDTH * scale;
  const cellH = GLYPH_HEIGHT * scale;
  textLines(value).forEach((line, row) => {
    const top = y + row * cellH;
    if (top >= r.y + r.height || top + cellH <= r.y) return;
    let column = 0;
    for (const cluster of line) {
      const columns = clusterColumns(cluster);
      const left = x + column * cellW;
      column += columns;
      if (left >= r.x + r.width || left + columns * cellW <= r.x) continue;
      if (columns === 1) {
        drawGlyph(r, left, top, glyphs.get(cluster.codePointAt(0) ?? -1) ?? BOX, scale, color);
      } else if (!drawEmoji(r, left, top, cluster, scale)) {
        drawGlyph(r, left + ((columns - 1) * cellW) / 2, top, BOX, scale, color);
      }
    }
  });
}
