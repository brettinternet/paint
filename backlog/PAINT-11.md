---
id: PAINT-11
title: "Fill bucket: flood once and store the region"
status: todo
labels: [tools, render]
milestone: m-3
blocked_by: [PAINT-23, PAINT-17]
rank: k
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T06:28:53Z
---

The fill is computed once, at the click, and stored as a shape. Peers render the stored region and never re-flood, so the result is identical everywhere, survives app version differences, and costs nothing per frame (SPEC "Rendering").

- At the click: rasterize everything in a 2048×2048 world-pixel window centered on the seed, then scanline flood-fill (4-connected) from the seed over cells that show the same color. Empty background counts as white.
- A flood that reaches the window edge means the area is not closed (or is too big): nothing is written and the transient status message says "Area isn't closed".
- If the seed already shows the fill color, nothing is written.
- Stored as a `fill` shape: `x, y, w, h`, the `fill` color, and `spans`, a `Uint8Array` of varint run-lengths per row, encoded and decoded by one module. It moves, deletes, undoes, and syncs like any shape, and hit testing reads the spans.
- A fill does not follow shapes that move later, same as Paint.
- Left button, touch, and pen tip fill with primary; the right button with secondary. Registers an icon and key (F).
- The flood must not block input: chunk it or move it to a worker if the worst case measures over 100 ms.

## Acceptance criteria

- [ ] Filling a closed outline covers exactly the enclosed cells of the seed's color: no gap against the outline and no bleed through a 1px diagonal boundary. Verify: `bun test src/raster` golden cases: rectangle, ellipse, concave outline, diagonal 1px boundary, island inside the region, white shape on empty background.
- [ ] Span encoding round-trips, and malformed bytes decode to an empty region rather than throwing in the renderer. Verify: `bun test src/raster` round-trip and corrupted-bytes cases.
- [ ] An unclosed or oversized area writes nothing and shows the message on both layouts; a seed already in the fill color writes nothing. Verify: `bun test src/tools` for both rules; browser check of the message at 1280×800 and 390×844.
- [ ] A committed fill looks the same on a peer and after a reload without being recomputed, and stays put when its outline is moved. Verify: two browser contexts by screenshot; move the outline.
- [ ] A fill is one undo step and can be selected, moved, and erased. Verify: `bun test src/tools`.
- [ ] The worst-case fill (a nearly full window) keeps the longest main-thread task under 100 ms at 4× CPU throttle. Verify: Performance trace; record the number.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
