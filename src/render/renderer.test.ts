import { expect, test } from "bun:test";
import { placeBubble, wrapBubbleText } from "./renderer";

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
