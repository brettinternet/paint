---
id: PAINT-34
title: Arrowheads on lines
status: done
labels: [tools]
milestone: m-7
blocked_by: [PAINT-4]
rank: y8
created: 2026-12-26T08:15:30Z
updated: 2026-12-26T10:46:21Z
---

Arrows turn lines into diagrams. This is an option on the existing line tool, not a new tool (SPEC "Whiteboard extras").

- The Line options gain an ends row: none, arrow at the end, arrows at both ends. Stored on the `line` shape as `arrow: "end" | "both"`; add it to `src/doc.ts`.
- A head is a filled triangle in the line's color, sized from the width (length 4 + 2 × width pixels, half-width 2 + width), pointing along the line. Integer math in the rasterizer, like every other primitive.
- A line too short to hold its heads draws without them.
- Bounds, dirty tiles, and hit testing include the heads.
- The draft shows the heads while dragging, and Constrain still applies.

## Acceptance criteria

- [x] Heads rasterize to exact expected pixels at any angle and width. Verify: `bun test src/raster` golden buffers for horizontal, vertical, 45°, and an arbitrary angle at widths 1 and 5, with one and both ends.
  Evidence: ran b3d1469bb346: bun test src/raster
- [x] A head that crosses a tile boundary is never clipped, and a tap on a head selects the line. Verify: `bun test src/render` on the dirty-tile set; `bun test src/tools` for the hit test.
  Evidence: ran b3d1469bb346: bun test src/render src/tools
- [x] The option works in the options popup on the phone layout and in the well on the wide layout, and the draft is pixel-identical to the committed arrow. Verify: emulated interaction at 390×844; screenshots before and after release at 800% zoom.
  Evidence: claimed b3d1469bb346: Playwright @ b3d1469 (vite dev): 390x844 isMobile hasTouch DPR2 — tapped Line twice, popup open with 'Line ends' group [No arrows, Arrow at end, Arrows at both ends]; tapped both -> aria-pressed=true; CDP touch drag (4,30)->(36,16) at camera zoom 8: canvas screenshot during drag and after release byte-identical; committed {type:line,points:[0,0,32,-14],width:1,arrow:both}. 1280x800 wide: well visible, clicked 'Arrow at end' (pressed), mouse drag at 800% -> draft and committed canvas screenshots byte-identical; committed arrow:end.
- [x] A line without `arrow` renders exactly as before, and two contexts show the same arrow. Verify: `bun test src/raster` unchanged goldens; two browser contexts.
  Evidence: claimed b3d1469bb346: bun test src/raster @ b3d1469: all pre-existing goldens pass unedited (git diff adds only the arrowheads describe and one arrow shape in the tile-boundary set); short-arrow lines equal plain-line goldens. Playwright: two isolated contexts (phone + wide) peered in one room; doc.shapes() JSON identical in A and B (both arrows); at the same camera (zoom 4) a 90x40 world-pixel sample of the canvas is identical in A and B (109 black pixels).

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran b3d1469bb346: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ b3d1469 (session 01a2b1f1-5cde-70d6-b4b9-2920e2d25cb1): all 4 ACs + 3000-line property probe + DoD 1/3 verified
- [x] No test was deleted, skipped, or weakened
  Evidence: ran b3d1469bb346: sh -c '! git diff main...HEAD -- "*.test.ts" | grep -E "^-[^-]|^\+.*\.(skip|only|todo)\(" '
