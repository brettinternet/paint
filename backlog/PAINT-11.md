---
id: PAINT-11
title: "Fill bucket: flood once and store the region"
status: done
labels: [tools, render]
milestone: m-3
blocked_by: [PAINT-23, PAINT-17]
rank: k
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T09:54:23Z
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

- [x] Filling a closed outline covers exactly the enclosed cells of the seed's color: no gap against the outline and no bleed through a 1px diagonal boundary. Verify: `bun test src/raster` golden cases: rectangle, ellipse, concave outline, diagonal 1px boundary, island inside the region, white shape on empty background.
  Evidence: ran 9ed5d8c699e6: mise exec -- bun test src/raster
- [x] Span encoding round-trips, and malformed bytes decode to an empty region rather than throwing in the renderer. Verify: `bun test src/raster` round-trip and corrupted-bytes cases.
  Evidence: ran 9ed5d8c699e6: mise exec -- bun test src/raster
- [x] An unclosed or oversized area writes nothing and shows the message on both layouts; a seed already in the fill color writes nothing. Verify: `bun test src/tools` for both rules; browser check of the message at 1280×800 and 390×844.
  Evidence: ran 9ed5d8c699e6: bun test src/tools # Unit: open/oversized/same-color seed write nothing, only open shows the message. Browser (vite dev, Chrome): fill on an empty board at 1280x800 shows "Area isn't closed" in the status bar and at 390x844 (mobile, touch) in the title bar; 0 shapes written.
- [x] A committed fill looks the same on a peer and after a reload without being recomputed, and stays put when its outline is moved. Verify: two browser contexts by screenshot; move the outline.
  Evidence: claimed 9ed5d8c699e6: Playwright, two contexts in one room over live relays: A fills two halves of an ellipse split by a line; B receives byte-identical fill shapes (x,y,w,h,fill,spans) and an identical canvas hash (ac7b2fc5); B never loads fill.worker (no recompute). A drags the ellipse outline +20,+20 with select: both fills keep their position on A and B, canvases equal (a4a80605). B reload: fills identical from IndexedDB, canvas a4a80605 equals A, worker still not loaded.
- [x] A fill is one undo step and can be selected, moved, and erased. Verify: `bun test src/tools`.
  Evidence: ran 9ed5d8c699e6: mise exec -- bun test src/tools
- [x] The worst-case fill (a nearly full window) keeps the longest main-thread task under 100 ms at 4× CPU throttle. Verify: Performance trace; record the number.
  Evidence: claimed 9ed5d8c699e6: Chrome 4x CPU throttle, 1280x800, worst case: 2046x2046 closed square around the seed (flood covers 2044x2044, 8176 span bytes). Synchronous flood measured 115 ms cold / 51 ms warm and a 122 ms traced task, so rasterize+flood moved to a worker (src/raster/fill.worker.ts). After: Performance trace longest app main-thread task 7.8 ms (pointerup handler 2 ms); the only longer entry is DevTools CpuProfiler::StartProfiling at trace start. Production build (vite preview) also fills via the bundled worker.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 9ed5d8c699e6: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ 9ed5d8c (session 01a2b1c0-3bbe-71ed-9068-0451625254d0): all 6 ACs + DoD 1/3 verified
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 9ed5d8c699e6: sh -c '! git diff "$(git merge-base main HEAD)"..HEAD -U0 -- "*.test.ts" | grep -E "^-[^-]|\.(skip|todo|only)\("'
