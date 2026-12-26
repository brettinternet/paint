const COLORS: Record<string, string> = {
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

/**
 * Turns 16 rows of 16 characters into a pixel-art SVG data URL. `.` is transparent; other
 * characters are keys of COLORS.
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
        const fill = COLORS[key];
        if (!fill) throw new Error(`unknown pixel color "${key}"`);
        rects += `<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${fill}"/>`;
      }
      x = end;
    }
  });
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
