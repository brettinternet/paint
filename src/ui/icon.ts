import { PALETTE } from "../palette";

/** Pixel art colors by key; `.` is transparent. */
export const PIXEL_COLORS: Readonly<Record<string, string>> = {
  k: "#000000",
  g: "#808080",
  m: "#800000",
  o: "#808000",
  n: "#000080",
  w: "#ffffff",
  s: "#c0c0c0",
  r: "#ff0000",
  y: "#ffff00",
  b: "#0000ff",
};

/** A robot head: marks a person who says they are an agent. */
export const BOT_ART: readonly string[] = [
  "................",
  "................",
  "................",
  ".......rr.......",
  ".......kk.......",
  "...kkkkkkkkkk...",
  "...kwwwwwwwwk...",
  ".kkkwkkwwkkwkkk.",
  ".kskwkkwwkkwksk.",
  ".kskwwwwwwwwksk.",
  ".kkkwwkkkkwwkkk.",
  "...kwwwwwwwwk...",
  "...kkkkkkkkkk...",
  "................",
  "................",
  "................",
];

/**
 * Turns 16 rows of 16 characters into a pixel-art SVG data URL. `.` is transparent; other
 * characters are keys of PIXEL_COLORS.
 */
export function pixelIcon(rows: readonly string[]): string {
  if (rows.length !== 16 || rows.some((row) => row.length !== 16)) {
    throw new Error(`pixel icon must be 16×16: ${rows.join("|")}`);
  }
  let rects = "";
  rows.forEach((row, y) => {
    for (let x = 0; x < 16; ) {
      const key = row[x] as string;
      let end = x + 1;
      while (row[end] === key) end++;
      if (key !== ".") {
        const fill = PIXEL_COLORS[key];
        if (!fill) throw new Error(`unknown pixel color "${key}"`);
        rects += `<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${fill}"/>`;
      }
      x = end;
    }
  });
  return svgIcon(rects);
}

/**
 * Turns `size`² palette indices, row by row, into a 16×16 pixel-art SVG data URL with the cell
 * centered. Indices outside the palette are transparent.
 */
export function paletteIcon(pixels: Uint8Array, size: number): string {
  const pad = (16 - size) >> 1;
  let rects = "";
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; ) {
      const i = pixels[y * size + x] as number;
      let end = x + 1;
      while (end < size && pixels[y * size + end] === i) end++;
      const fill = PALETTE[i]?.hex;
      if (fill) {
        rects += `<rect x="${pad + x}" y="${pad + y}" width="${end - x}" height="1" fill="${fill}"/>`;
      }
      x = end;
    }
  }
  return svgIcon(rects);
}

/** A 12 × 12 swatch of palette index `color` in a black outline. */
export function swatchIcon(color: number): string {
  const size = 12;
  const pixels = new Uint8Array(size * size).fill(color);
  for (let i = 0; i < size; i++) {
    pixels[i] = pixels[(size - 1) * size + i] = pixels[i * size] = pixels[i * size + size - 1] = 0;
  }
  return paletteIcon(pixels, size);
}

function svgIcon(rects: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges">${rects}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Mirrors pixel art horizontally. */
export function mirror(rows: readonly string[]): string[] {
  return rows.map((row) => [...row].reverse().join(""));
}

/** An `<img>` for a pixel icon; CSS scales it by whole numbers. */
export function iconImage(src: string): HTMLImageElement {
  const img = document.createElement("img");
  img.className = "icon";
  img.src = src;
  img.alt = "";
  img.draggable = false;
  return img;
}
