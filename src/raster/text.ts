// Bitmap and smooth canvas text: the default "classic" font blits the bundled Spleen 6×12 glyphs as
// whole pixels, while "sans", "serif", and "mono" render cleanly on the 2D canvas with system font
// stacks so users can pick higher-legibility typography at any zoom.
import type { TextFont } from "../doc";
import { EMOJI_FONT, EMOJI_SIZE, hasEmoji } from "./emoji";
import { GLYPH_HEIGHT, GLYPH_WIDTH, GLYPHS } from "./glyphs";
import { fillRect, type Raster, rect } from "./raster";

/** Characters a text shape holds (SPEC "Data model"); the rest is never drawn. */
export const MAX_TEXT = 2000;

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;

export type SmoothFont = Exclude<TextFont, "classic">;

/** Smooth font size at scale 1 in world px, inside a GLYPH_HEIGHT (12) world-px line box. */
export const SMOOTH_FONT_SIZE = 10;
/** Alphabetic baseline offset from the top of a line at scale 1 in world px. */
export const SMOOTH_BASELINE = 9.4;

/** System font stacks for smooth canvas text and SVG export. */
export const FONT_STACKS: Record<SmoothFont, string> = {
  sans: 'system-ui, -apple-system, "Segoe UI", Arial, sans-serif',
  serif: 'Georgia, "Times New Roman", Times, serif',
  mono: 'ui-monospace, "SF Mono", "Cascadia Mono", Consolas, Menlo, monospace',
};

/** Canonical px size used for zoom-independent Canvas 2D text measurement. */
const MEASURE_PX = 100;

export const isSmoothFont = (font: string | undefined): font is SmoothFont =>
  font === "sans" || font === "serif" || font === "mono";

export const clampFont = (font: string | undefined): TextFont =>
  isSmoothFont(font) ? font : "classic";

/** Canvas 2D font stack with system color emoji fallback. */
export const canvasFontStack = (font: SmoothFont): string => `${FONT_STACKS[font]}, ${EMOJI_FONT}`;

type MeasureContext = { font: string; measureText(text: string): { width: number } };
let measureCtx: MeasureContext | null | undefined;
let measureFont = "";

function getMeasureContext(): MeasureContext | null {
  if (measureCtx !== undefined) return measureCtx;
  if (typeof OffscreenCanvas !== "undefined") {
    measureCtx = new OffscreenCanvas(1, 1).getContext("2d");
  } else if (typeof document !== "undefined") {
    measureCtx = document.createElement("canvas").getContext("2d");
  } else {
    measureCtx = null;
  }
  return measureCtx;
}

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

/** Card padding of a note in font pixels, so `NOTE_PADDING × scale` world px. */
const NOTE_PADDING = 4;
/** Offset in world px of a note card's hard shadow, right and down. */
export const NOTE_SHADOW = 2;
/** Palette index of the shadow: Gray. */
const SHADOW_COLOR = 1;

/** Glyph columns of a note's text at wrap width `width`: never too few for one emoji. */
export const noteColumns = (width: number, scale: number) =>
  Math.max(
    EMOJI_COLUMNS,
    Math.floor((Math.round(width) - 2 * NOTE_PADDING * scale) / (GLYPH_WIDTH * scale)),
  );

/** Card padding of a note in world px. */
export const notePadding = (scale: number) => NOTE_PADDING * scale;

/** Inner text width of a note in world px, wide enough for at least one emoji. */
export const noteInnerWidth = (width: number, scale: number) =>
  Math.max(EMOJI_SIZE * scale, Math.round(width) - 2 * notePadding(scale));

/**
 * Width in world px of `value` in smooth font `font` at `scale`, invariant to camera zoom and DPR.
 * Falls back to grapheme-cell widths when no Canvas 2D context exists (headless unit tests).
 */
export function measureSmooth(
  value: string,
  font: SmoothFont,
  scale: number,
  measure?: (text: string) => number,
): number {
  if (!value) return 0;
  if (measure) return measure(value);
  const ctx = getMeasureContext();
  if (ctx) {
    const cssFont = `${MEASURE_PX}px ${canvasFontStack(font)}`;
    if (measureFont !== cssFont) {
      ctx.font = cssFont;
      measureFont = cssFont;
    }
    return ctx.measureText(value).width * ((SMOOTH_FONT_SIZE * scale) / MEASURE_PX);
  }
  let width = 0;
  for (const s of segmenter.segment(value)) {
    width += (hasEmoji(s.segment) ? EMOJI_SIZE : GLYPH_WIDTH) * scale;
  }
  return width;
}

/**
 * A laid-out line: its grapheme clusters, the UTF-16 index in the text of each, and the index the
 * line starts at. Spaces dropped at a wrap belong to the line before, between its last cluster and
 * the next line's start.
 */
export type TextLine = { clusters: string[]; starts: number[]; start: number };

/**
 * `text`'s lines as drawn: at most MAX_TEXT characters, explicit newlines always breaking. With
 * `columns`, word-wrapped to that many glyph columns: breaks at spaces and around emoji, drops the
 * spaces at a break, and splits a word longer than a line between grapheme clusters, so an emoji is
 * never split.
 */
export function layoutLines(text: string, columns?: number): TextLine[] {
  const out: TextLine[] = [];
  let offset = 0;
  for (const paragraph of text.slice(0, MAX_TEXT).split("\n")) {
    const clusters: string[] = [];
    const starts: number[] = [];
    for (const s of segmenter.segment(paragraph)) {
      clusters.push(s.segment);
      starts.push(offset + s.index);
    }
    let line: TextLine = { clusters: [], starts: [], start: offset };
    offset += paragraph.length + 1;
    if (columns === undefined) {
      out.push({ clusters, starts, start: line.start });
      continue;
    }
    let used = 0;
    const push = (k: number) => {
      line.clusters.push(clusters[k] as string);
      line.starts.push(starts[k] as number);
      used += clusterColumns(clusters[k] as string);
    };
    const breakBefore = (k: number) => {
      while (line.clusters.at(-1) === " ") {
        line.clusters.pop();
        line.starts.pop();
      }
      out.push(line);
      line = { clusters: [], starts: [], start: starts[k] as number };
      used = 0;
    };
    // Words: runs of clusters that are neither spaces nor emoji; each emoji is a word of its own.
    let i = 0;
    while (i < clusters.length) {
      const first = clusters[i] as string;
      if (first === " ") {
        // Spaces that overflow the line hang past it and are dropped.
        if (used < columns) push(i);
        i++;
        continue;
      }
      let end = i + 1;
      if (!hasEmoji(first)) {
        while (end < clusters.length) {
          const c = clusters[end] as string;
          if (c === " " || hasEmoji(c)) break;
          end++;
        }
      }
      const width = lineColumns(clusters.slice(i, end));
      if (used + width > columns && line.clusters.some((c) => c !== " ")) breakBefore(i);
      for (let k = i; k < end; k++) {
        if (used + clusterColumns(clusters[k] as string) > columns && used > 0) breakBefore(k);
        push(k);
      }
      i = end;
    }
    out.push(line);
  }
  return out;
}

/** Word wrap: `text`'s lines broken to at most `columns` glyph columns (see `layoutLines`). */
export const wrapLines = (text: string, columns: number): string[][] =>
  layoutLines(text, columns).map((line) => line.clusters);

/**
 * The line and glyph column of a caret before UTF-16 index `index`. At a wrap the caret starts the
 * next line.
 */
export function caretOf(
  lines: readonly TextLine[],
  index: number,
): { line: number; column: number } {
  let line = 0;
  while (line + 1 < lines.length && (lines[line + 1] as TextLine).start <= index) line++;
  const { clusters, starts } = lines[line] as TextLine;
  let column = 0;
  clusters.forEach((c, k) => {
    if ((starts[k] as number) < index) column += clusterColumns(c);
  });
  return { line, column };
}

/** The UTF-16 index of the cluster boundary nearest glyph column `column` on line `line`. */
export function indexAt(lines: readonly TextLine[], line: number, column: number): number {
  const { clusters, starts, start } = lines[
    Math.min(Math.max(line, 0), lines.length - 1)
  ] as TextLine;
  let at = 0;
  for (let k = 0; k < clusters.length; k++) {
    const w = clusterColumns(clusters[k] as string);
    if (column < at + w / 2) return starts[k] as number;
    at += w;
  }
  const last = clusters.length - 1;
  return last < 0 ? start : (starts[last] as number) + (clusters[last] as string).length;
}

/** A laid-out smooth-font line, with its rendered text and measured width in world px. */
export type SmoothTextLine = TextLine & { text: string; width: number };

/**
 * Smooth-font lines as drawn: at most MAX_TEXT characters, explicit newlines always breaking. With
 * `maxWidth` (in world px), word-wrapped at spaces and around emoji, dropping spaces at a break
 * and splitting overlong words between grapheme clusters.
 */
export function smoothLayoutLines(
  value: string,
  font: SmoothFont,
  scale: number,
  maxWidth?: number,
  measure?: (text: string) => number,
): SmoothTextLine[] {
  const widthOf = (s: string) => measureSmooth(s, font, scale, measure);
  const out: SmoothTextLine[] = [];
  let offset = 0;
  for (const paragraph of value.slice(0, MAX_TEXT).split("\n")) {
    const clusters: string[] = [];
    const starts: number[] = [];
    for (const s of segmenter.segment(paragraph)) {
      clusters.push(s.segment);
      starts.push(offset + s.index);
    }
    let line: SmoothTextLine = { text: "", clusters: [], starts: [], start: offset, width: 0 };
    offset += paragraph.length + 1;
    if (maxWidth === undefined) {
      out.push({
        text: paragraph,
        clusters,
        starts,
        start: line.start,
        width: widthOf(paragraph),
      });
      continue;
    }
    const push = (k: number) => {
      const c = clusters[k] as string;
      line.clusters.push(c);
      line.starts.push(starts[k] as number);
      line.text += c;
      line.width = widthOf(line.text);
    };
    const breakBefore = (k: number) => {
      while (line.clusters.at(-1) === " ") {
        line.clusters.pop();
        line.starts.pop();
        line.text = line.text.slice(0, -1);
      }
      line.width = widthOf(line.text);
      out.push(line);
      line = { text: "", clusters: [], starts: [], start: starts[k] as number, width: 0 };
    };
    let i = 0;
    while (i < clusters.length) {
      const first = clusters[i] as string;
      if (first === " ") {
        if (widthOf(`${line.text} `) <= maxWidth) push(i);
        i++;
        continue;
      }
      let end = i + 1;
      if (!hasEmoji(first)) {
        while (end < clusters.length) {
          const c = clusters[end] as string;
          if (c === " " || hasEmoji(c)) break;
          end++;
        }
      }
      const word = clusters.slice(i, end).join("");
      if (line.clusters.some((c) => c !== " ") && widthOf(line.text + word) > maxWidth) {
        breakBefore(i);
      }
      const joined = line.text + word;
      const joinedWidth = widthOf(joined);
      if (joinedWidth <= maxWidth) {
        for (let k = i; k < end; k++) {
          line.clusters.push(clusters[k] as string);
          line.starts.push(starts[k] as number);
        }
        line.text = joined;
        line.width = joinedWidth;
      } else {
        for (let k = i; k < end; k++) {
          const c = clusters[k] as string;
          if (line.clusters.length > 0 && widthOf(line.text + c) > maxWidth) breakBefore(k);
          push(k);
        }
      }
      i = end;
    }
    out.push(line);
  }
  return out;
}

/** Line index and world-px x offset of a caret before UTF-16 `index` in a smooth font. */
export function smoothCaretOf(
  lines: readonly SmoothTextLine[],
  index: number,
  font: SmoothFont,
  scale: number,
  measure?: (text: string) => number,
): { line: number; x: number } {
  let line = 0;
  while (line + 1 < lines.length && (lines[line + 1] as SmoothTextLine).start <= index) line++;
  const { clusters, starts } = lines[line] as SmoothTextLine;
  let prefix = "";
  for (let k = 0; k < clusters.length; k++) {
    if ((starts[k] as number) >= index) break;
    prefix += clusters[k] as string;
  }
  return { line, x: prefix ? measureSmooth(prefix, font, scale, measure) : 0 };
}

/** UTF-16 index of the cluster boundary nearest world-px `targetX` on `line` in a smooth font. */
export function smoothIndexAt(
  lines: readonly SmoothTextLine[],
  line: number,
  targetX: number,
  font: SmoothFont,
  scale: number,
  measure?: (text: string) => number,
): number {
  const { clusters, starts, start } = lines[
    Math.min(Math.max(line, 0), lines.length - 1)
  ] as SmoothTextLine;
  let prefix = "";
  let prev = 0;
  for (let k = 0; k < clusters.length; k++) {
    prefix += clusters[k] as string;
    const next = measureSmooth(prefix, font, scale, measure);
    if (targetX < (prev + next) / 2) return starts[k] as number;
    prev = next;
  }
  const last = clusters.length - 1;
  return last < 0 ? start : (starts[last] as number) + (clusters[last] as string).length;
}

/** A note card is at least this many text lines tall, so a one-liner is an easy drag target. */
export const NOTE_MIN_LINES = 2;

/** A note's wrapped lines and card size in world px, the shadow excluded. */
export function noteLayout(
  text: string,
  width: number,
  scale: number,
  font: TextFont = "classic",
): { lines: string[][]; width: number; height: number } {
  const pad = 2 * notePadding(scale);
  if (isSmoothFont(font)) {
    const lines = smoothLayoutLines(text, font, scale, noteInnerWidth(width, scale));
    const maxLineW = Math.max(0, ...lines.map((l) => Math.ceil(l.width)));
    return {
      lines: lines.map((l) => l.clusters),
      width: Math.max(Math.round(width), maxLineW + pad),
      height: Math.max(lines.length, NOTE_MIN_LINES) * GLYPH_HEIGHT * scale + pad,
    };
  }
  const columns = noteColumns(width, scale);
  const lines = wrapLines(text, columns);
  return {
    lines,
    width: Math.max(Math.round(width), columns * GLYPH_WIDTH * scale + pad),
    height: Math.max(lines.length, NOTE_MIN_LINES) * GLYPH_HEIGHT * scale + pad,
  };
}

/** Size in world px of `text` at `scale`: whole glyph cells for classic, measured box for smooth. */
export function textSize(
  text: string,
  scale: number,
  font: TextFont = "classic",
): { width: number; height: number } {
  if (isSmoothFont(font)) {
    const lines = smoothLayoutLines(text, font, scale);
    return {
      width: Math.ceil(Math.max(0, ...lines.map((l) => l.width))),
      height: lines.length * GLYPH_HEIGHT * scale,
    };
  }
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

/** One emoji grapheme cluster's world-pixel cell inside a text or sticky-note shape. */
export type EmojiPlacement = {
  cluster: string;
  x: number;
  y: number;
  size: number;
};

/**
 * Draws `text` with its top-left at (x, y), lines `GLYPH_HEIGHT × scale` apart. Emoji cells are
 * left untouched in the 16-color raster so native emojis can render cleanly above them.
 */
export function text(
  r: Raster,
  x: number,
  y: number,
  value: string,
  scale: number,
  color: number,
): void {
  drawLines(r, x, y, textLines(value), scale, color);
}

/** Draws a sticky note's hard shadow and filled, 1 px Gray-bordered card into `r`. */
export function noteCard(
  r: Raster,
  x: number,
  y: number,
  width: number,
  height: number,
  fill: number,
): void {
  fillRect(r, x + NOTE_SHADOW, y + NOTE_SHADOW, width, height, SHADOW_COLOR);
  rect(r, x, y, width, height, fill, SHADOW_COLOR, 1);
}

/**
 * Draws a sticky note with its card's top-left at (x, y): the card in `fill` over a Gray hard
 * shadow, then `value` word-wrapped inside it in `color`.
 */
export function note(
  r: Raster,
  x: number,
  y: number,
  value: string,
  scale: number,
  color: number,
  fill: number,
  width: number,
): void {
  const card = noteLayout(value, width, scale);
  noteCard(r, x, y, card.width, card.height, fill);
  const pad = notePadding(scale);
  drawLines(r, x + pad, y + pad, card.lines, scale, color);
}

/**
 * Draws smooth-font lines directly onto a 2D canvas at device-pixel scale `k` (`zoom * dpr` on
 * screen, or integer `scale` in PNG export), with line 0's top-left at `(x0, y0)` in canvas px.
 */
export function drawSmoothLines(
  ctx: CanvasRenderingContext2D,
  lines: readonly SmoothTextLine[],
  x0: number,
  y0: number,
  font: SmoothFont,
  scale: number,
  colorHex: string,
  k: number,
): void {
  const fontPx = SMOOTH_FONT_SIZE * scale * k;
  if (fontPx <= 0) return;
  const lineH = GLYPH_HEIGHT * scale * k;
  const baseline = SMOOTH_BASELINE * scale * k;
  ctx.save();
  ctx.font = `${fontPx}px ${canvasFontStack(font)}`;
  ctx.fillStyle = colorHex;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  for (let row = 0; row < lines.length; row++) {
    const line = (lines[row] as SmoothTextLine).text;
    if (line) ctx.fillText(line, x0, y0 + row * lineH + baseline);
  }
  ctx.restore();
}

/** World-pixel placements of every emoji cluster in plain text at `(x, y)` and `scale`. */
export function textEmojis(x: number, y: number, value: string, scale: number): EmojiPlacement[] {
  return lineEmojis(x, y, textLines(value), scale);
}

/** World-pixel placements of every emoji cluster in a sticky note at `(x, y)`. */
export function noteEmojis(
  x: number,
  y: number,
  value: string,
  scale: number,
  width: number,
): EmojiPlacement[] {
  const card = noteLayout(value, width, scale);
  const pad = notePadding(scale);
  return lineEmojis(x + pad, y + pad, card.lines, scale);
}

function lineEmojis(
  x: number,
  y: number,
  lines: readonly (readonly string[])[],
  scale: number,
): EmojiPlacement[] {
  const out: EmojiPlacement[] = [];
  const cellW = GLYPH_WIDTH * scale;
  const cellH = GLYPH_HEIGHT * scale;
  const size = EMOJI_SIZE * scale;
  lines.forEach((line, row) => {
    const top = y + row * cellH;
    let column = 0;
    for (const cluster of line) {
      const columns = clusterColumns(cluster);
      if (columns > 1) out.push({ cluster, x: x + column * cellW, y: top, size });
      column += columns;
    }
  });
  return out;
}

function drawLines(
  r: Raster,
  x: number,
  y: number,
  lines: readonly (readonly string[])[],
  scale: number,
  color: number,
): void {
  const cellW = GLYPH_WIDTH * scale;
  const cellH = GLYPH_HEIGHT * scale;
  lines.forEach((line, row) => {
    const top = y + row * cellH;
    if (top >= r.y + r.height || top + cellH <= r.y) return;
    let column = 0;
    for (const cluster of line) {
      const columns = clusterColumns(cluster);
      const left = x + column * cellW;
      column += columns;
      if (columns !== 1) continue;
      if (left >= r.x + r.width || left + cellW <= r.x) continue;
      drawGlyph(r, left, top, glyphs.get(cluster.codePointAt(0) ?? -1) ?? BOX, scale, color);
    }
  });
}
