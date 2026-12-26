---
id: PAINT-38
title: "Animated stickers: bundled pixel loops instead of GIFs"
status: todo
labels: [tools, render, perf]
milestone: m-7
blocked_by: [PAINT-37]
rank: yq
created: 2026-12-26T08:15:31Z
updated: 2026-12-26T08:15:32Z
---

The retro answer to GIFs: a handful of looping pixel stickers in the spirit of the animated GIFs of the 1990s web. They are bundled, so a sticker costs the document one short id and never any image data (SPEC "Whiteboard extras").

- A new shape type `sticker`: `x, y, sticker` (id), `scale` 1–4. Add it to `src/doc.ts`. Builds that predate it skip and preserve the unknown type.
- Eight to twelve stickers, each 2–8 frames of at most 32×32 pixels in the 16 colors, authored as character grids in source so the art is reviewable in a diff. For example: under construction, spinning star, blinking NEW, bouncing arrow, flame, dancing smiley, party popper, beating heart, hourglass.
- The Stamp tool's options gain a Stickers row. Placing one works like Stick.
- Rendering: visible stickers are drawn on the draft layer and advance on one shared 6 fps clock, so committed tiles are never re-rasterized for animation. The cost, accepted: stickers always draw above other shapes. The clock runs only while a sticker is in view and the tab is visible.
- `prefers-reduced-motion`, PNG export, and Copy image use the first frame.
- A sticker selects, moves, erases, and copies like other shapes; its hit area is the frame box. An unknown sticker id draws nothing.

## Acceptance criteria

- [ ] Placing a sticker commits one `sticker` shape holding only an id, a position, and a scale; one undo removes it; an unknown id draws nothing and throws nothing. Verify: `bun test src/tools`.
- [ ] A sticker animates at 6 fps in two browser contexts while no committed tile is re-rasterized, and no frame is drawn when no sticker is in view or the tab is hidden. Verify: dev counters for tile rasterizations and frames, in view, out of view, and with the page hidden.
- [ ] With reduced motion emulated the sticker shows its first frame and the clock does not run; exported PNGs use the first frame. Verify: emulate `prefers-reduced-motion: reduce`; `bun test` comparing the export to the first frame.
- [ ] On the seeded 5,000-shape board with 50 stickers in view at 390×844, DPR 3, 4× CPU throttle, pan and zoom hold 55 fps or better. Verify: Performance trace; record the numbers.
- [ ] The Stickers row is reachable and usable by touch in the Stamp options popup, and each sticker reads clearly at 200% zoom. Verify: emulated interaction at 390×844; a screenshot of every sticker's frames attached as evidence.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
