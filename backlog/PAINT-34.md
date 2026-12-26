---
id: PAINT-34
title: Arrowheads on lines
status: todo
labels: [tools]
milestone: m-7
blocked_by: [PAINT-4]
rank: y8
created: 2026-12-26T08:15:30Z
updated: 2026-12-26T08:15:32Z
---

Arrows turn lines into diagrams. This is an option on the existing line tool, not a new tool (SPEC "Whiteboard extras").

- The Line options gain an ends row: none, arrow at the end, arrows at both ends. Stored on the `line` shape as `arrow: "end" | "both"`; add it to `src/doc.ts`.
- A head is a filled triangle in the line's color, sized from the width (length 4 + 2 × width pixels, half-width 2 + width), pointing along the line. Integer math in the rasterizer, like every other primitive.
- A line too short to hold its heads draws without them.
- Bounds, dirty tiles, and hit testing include the heads.
- The draft shows the heads while dragging, and Constrain still applies.

## Acceptance criteria

- [ ] Heads rasterize to exact expected pixels at any angle and width. Verify: `bun test src/raster` golden buffers for horizontal, vertical, 45°, and an arbitrary angle at widths 1 and 5, with one and both ends.
- [ ] A head that crosses a tile boundary is never clipped, and a tap on a head selects the line. Verify: `bun test src/render` on the dirty-tile set; `bun test src/tools` for the hit test.
- [ ] The option works in the options popup on the phone layout and in the well on the wide layout, and the draft is pixel-identical to the committed arrow. Verify: emulated interaction at 390×844; screenshots before and after release at 800% zoom.
- [ ] A line without `arrow` renders exactly as before, and two contexts show the same arrow. Verify: `bun test src/raster` unchanged goldens; two browser contexts.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
