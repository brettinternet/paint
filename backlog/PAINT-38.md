---
id: PAINT-38
title: "Animated stickers: bundled pixel loops instead of GIFs"
status: done
labels: [tools, render, perf]
milestone: m-7
blocked_by: [PAINT-37]
rank: yq
created: 2026-12-26T08:15:31Z
updated: 2026-12-26T11:08:09Z
---

The retro answer to GIFs: a handful of looping pixel stickers in the spirit of the animated GIFs of the 1990s web. They are bundled, so a sticker costs the document one short id and never any image data (SPEC "Whiteboard extras").

- A new shape type `sticker`: `x, y, sticker` (id), `scale` 1–4. Add it to `src/doc.ts`. Builds that predate it skip and preserve the unknown type.
- Eight to twelve stickers, each 2–8 frames of at most 32×32 pixels in the 16 colors, authored as character grids in source so the art is reviewable in a diff. For example: under construction, spinning star, blinking NEW, bouncing arrow, flame, dancing smiley, party popper, beating heart, hourglass.
- The Stamp tool's options gain a Stickers row. Placing one works like Stick.
- Rendering: visible stickers are drawn on the draft layer and advance on one shared 6 fps clock, so committed tiles are never re-rasterized for animation. The cost, accepted: stickers always draw above other shapes. The clock runs only while a sticker is in view and the tab is visible.
- `prefers-reduced-motion`, PNG export, and Copy image use the first frame.
- A sticker selects, moves, erases, and copies like other shapes; its hit area is the frame box. An unknown sticker id draws nothing.

## Acceptance criteria

- [x] Placing a sticker commits one `sticker` shape holding only an id, a position, and a scale; one undo removes it; an unknown id draws nothing and throws nothing. Verify: `bun test src/tools`.
  Evidence: ran 56ca44f3438d: mise exec -- bun test src/tools # tools.test.ts: sticker commits {type,x,y,sticker,scale} only, one undo removes it, frame-box hit; unknown id: no pixels, no query hit, no throw
- [x] A sticker animates at 6 fps in two browser contexts while no committed tile is re-rasterized, and no frame is drawn when no sticker is in view or the tab is hidden. Verify: dev counters for tile rasterizations and frames, in view, out of view, and with the page hidden.
  Evidence: claimed 56ca44f3438d: Playwright /tmp/paint38-verify/verify.cjs two: contexts A+B peered over Trystero at 390x844 DPR3 touch; star placed by touch in A synced to B. In view 3 s: A draws 18 rasterized 0, B draws 18 rasterized 0 (6 fps); B ink width per tick 64,32,16,32,64,32 (spinning). A out of view 3 s: draws 0. A hidden (Page Visibility emulated: automation keeps tabs visible) 3 s: draws 0; visible again: 18.
- [x] With reduced motion emulated the sticker shows its first frame and the clock does not run; exported PNGs use the first frame. Verify: emulate `prefers-reduced-motion: reduce`; `bun test` comparing the export to the first frame.
  Evidence: ran 56ca44f3438d: mise exec -- bun test src/raster # png.test.ts 'an exported sticker shows its first frame' (export raster == frame 0 blit, != frame 1, PNG pixels match). Playwright B emulateMedia reducedMotion=reduce: ink width 64,64,64,64 (full first frame) and draws 0 over 3 s (clock stopped); /tmp/paint38-verify/b-reduced.png
- [x] On the seeded 5,000-shape board with 50 stickers in view at 390×844, DPR 3, 4× CPU throttle, pan and zoom hold 55 fps or better. Verify: Performance trace; record the numbers.
  Evidence: claimed 56ca44f3438d: Playwright verify.cjs perf: ?seed=5000 + 50 stickers (all 50 in view), 390x844 DPR3 mobile, CDP CPU throttle 4x, 4 s each: pan 60.0 fps (p95 16.7 ms, max 16.8, 1 tile rasterized), zoom 1x-4x 60.0 fps (p95 16.7 ms, max 16.8, 3 tiles). Trace /tmp/paint38-verify/perf-trace.json: FireAnimationFrame p50 0.04 ms, p95 0.62 ms, max 4.91 ms.
- [x] The Stickers row is reachable and usable by touch in the Stamp options popup, and each sticker reads clearly at 200% zoom. Verify: emulated interaction at 390×844; a screenshot of every sticker's frames attached as evidence.
  Evidence: claimed 56ca44f3438d: Playwright 390x844 DPR3 touch: Stamp tapped, popup Stickers row cells 36x36, tapped Spinning star, tapped canvas -> sticker committed (/tmp/paint38-verify/phone-stamp-options.png). Sticker sheet at 200% zoom, 4 consecutive ticks covering every frame of all 9 stickers: /tmp/paint38-verify/sheet-tick{0..3}.png

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 56ca44f3438d: task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ 56ca44f (session 01a2b204-8e89-75ef-833f-5341ca913a86): all 5 ACs + 60.0 fps perf trace + select/move/copy/erase gap checks + DoD 1/3 verified
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed 56ca44f3438d: git diff main..HEAD on *.test.ts: only additions (2 tools tests, 1 png test, imports); nothing removed or skipped
