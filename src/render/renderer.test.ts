import { expect, test } from "bun:test";
import { MAX_ZOOM, MIN_ZOOM, settle } from "./camera";
import { HIGHLIGHT_MS, placeBubble, shownHighlights, wrapBubbleText } from "./renderer";

const mono = (s: string) => [...new Intl.Segmenter().segment(s)].length * 8;

test("wrapBubbleText wraps words and breaks unbroken strings without splitting emoji", () => {
  const lines = wrapBubbleText(
    "look at this corner over here before we move the sticky note",
    160,
    mono,
  );
  expect(lines.length).toBeGreaterThan(1);
  for (const line of lines) expect(mono(line)).toBeLessThanOrEqual(160);
  expect(lines.join(" ")).toBe("look at this corner over here before we move the sticky note");

  const long = "👨‍👩‍👧‍👦".repeat(12);
  const broken = wrapBubbleText(long, 40, mono);
  expect(broken.length).toBe(3);
  expect(broken.join("")).toBe(long);
});

test("placeBubble flips left near the right edge and clamps off-screen anchors inside margins", () => {
  // Room on the right: aligns with the cursor name tag at x + 8*s.
  expect(placeBubble(100, 100, 80, 15, 390, 600, 1)).toEqual([108, 100]);
  // Near the right edge: flips left of the anchor so it stays inside the viewport.
  expect(placeBubble(350, 100, 120, 15, 390, 600, 1)).toEqual([226, 100]);
  // Far off-screen in all directions: clamped within 4*s margin.
  expect(placeBubble(5000, 5000, 200, 28, 390, 600, 1)).toEqual([186, 568]);
  expect(placeBubble(-5000, -5000, 200, 28, 390, 600, 1)).toEqual([4, 4]);
});

test("shownHighlights fades each highlight out and clips it to the view", () => {
  const view = { x0: 0, y0: 0, x1: 100, y1: 100 };
  const highlights = [
    { bounds: { x0: -50, y0: 10, x1: 40, y1: 500 }, start: 0 },
    { bounds: { x0: 200, y0: 0, x1: 300, y1: 10 }, start: 0 },
    { bounds: { x0: 10, y0: 10, x1: 20, y1: 20 }, start: HIGHLIGHT_MS / 2 },
  ];
  expect(shownHighlights(highlights, HIGHLIGHT_MS / 2, view)).toEqual([
    { bounds: { x0: 0, y0: 10, x1: 40, y1: 100 }, alpha: 0.5 },
    { bounds: { x0: 10, y0: 10, x1: 20, y1: 20 }, alpha: 1 },
  ]);
  expect(shownHighlights(highlights, HIGHLIGHT_MS, view)).toEqual([
    { bounds: { x0: 10, y0: 10, x1: 20, y1: 20 }, alpha: 0.5 },
  ]);
  expect(shownHighlights(highlights, HIGHLIGHT_MS * 1.5, view)).toEqual([]);
});

test("settle preserves fractional zoom at rest while snapping origin to device pixels", () => {
  const s1 = settle({ x: 10.3, y: -4.2, zoom: 1.35 }, 1);
  expect(s1.zoom).toBe(1.35);
  expect(Math.round(s1.x * s1.zoom)).toBeCloseTo(s1.x * s1.zoom, 10);
  expect(Math.round(s1.y * s1.zoom)).toBeCloseTo(s1.y * s1.zoom, 10);

  const s2 = settle({ x: 3.17, y: 8.81, zoom: 1.72 }, 2);
  expect(s2.zoom).toBe(1.72);
  expect(Math.round(s2.x * s2.zoom * 2)).toBeCloseTo(s2.x * s2.zoom * 2, 10);
  expect(Math.round(s2.y * s2.zoom * 2)).toBeCloseTo(s2.y * s2.zoom * 2, 10);

  expect(settle({ x: 0, y: 0, zoom: 0.01 }, 1).zoom).toBe(MIN_ZOOM);
  expect(settle({ x: 0, y: 0, zoom: 99 }, 1).zoom).toBe(MAX_ZOOM);
});
