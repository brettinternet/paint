---
id: PAINT-3
title: Core drawing tools (pencil, line, rectangle, ellipse)
status: todo
labels: [tools]
milestone: m-1
blocked_by: [PAINT-16, PAINT-8]
rank: "6"
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T06:27:54Z
---

The first real tools on the `Tool` interface, and the pattern every later tool follows (SPEC "Tools", "Data model").

- Draft, then commit: while the pointer is down the tool updates a draft on the renderer's draft layer. On `up` it writes the shape in one transaction, which is one undo step. On `cancel` or Esc it discards the draft and writes nothing.
- Pencil: 1px freehand path. A tap draws a single dot.
- Line: straight segment, width 1–5 from the options well.
- Rectangle and ellipse: outline, outline + fill, or solid, chosen in the options well (Paint's three modes), outline width 1–5. The outline uses the acting color (primary for left button, touch, and pen tip; secondary for the right button) and the fill uses the other.
- Constrain (45° lines, squares, circles) with Shift, and with a Constrain toggle in the options well so touch has it too.
- A stroke that passes 4,096 points is committed and continues as a new shape. A zero-size line, rectangle, or ellipse commits nothing.
- Each tool registers a 16×16 icon and its key (P, L, R, O).

## Acceptance criteria

- [ ] Pencil, line, rectangle, and ellipse each commit one shape with integer coordinates relative to its origin, and one undo removes it. Verify: `bun test src/tools` driving the tools with synthetic tool events and reading the document.
- [ ] The draft on screen is pixel-identical to the committed shape, with no shift or flicker on release. Verify: browser check at 800% zoom, screenshots just before and after release.
- [ ] `cancel` and Esc leave the document and the undo stack unchanged. Verify: `bun test src/tools`; a touch-emulated pinch started 100 ms into a stroke leaves no shape.
- [ ] Shift and the Constrain toggle both snap lines to 45° steps and rectangles and ellipses to equal sides. Verify: `bun test src/tools`.
- [ ] The three fill modes and widths 1–5 render as in Paint, with the color roles swapped for the secondary button. Verify: browser check of each mode with both buttons.
- [ ] On the phone layout a tool can be picked in the strip, drawn with one finger, and the canvas panned with two, with no stray marks. Verify: touch emulation at 390×844.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
