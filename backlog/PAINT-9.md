---
id: PAINT-9
title: Indexed-color tile rasterizer and camera rendering
status: done
labels: [render, perf]
milestone: m-1
blocked_by: [PAINT-2]
rank: "2"
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T08:13:30Z
---

Build the only renderer (SPEC "Rendering"). There is no anti-aliased mode and no retro/smooth toggle.

- `src/raster/`: pure functions that draw palette indices into `Uint8Array` buffers. Bresenham lines with width 1–5, midpoint ellipses, span-filled rectangles and ellipses, square tip stamping. No DOM and no Canvas 2D path calls, so output is identical in every browser and testable under `bun test`.
- World tiles of 256×256 world pixels. A tile is the rasterization of every shape that intersects it, in `z` order. The tile→shape-ids grid is also the spatial index for culling and, later, hit testing.
- Frame: blit visible tiles to one viewport canvas (CSS size × `devicePixelRatio`), nearest-neighbor at zoom ≥ 100% and smoothed below. Draw only when dirty, inside `requestAnimationFrame`. Panning and zooming never re-rasterize.
- Camera `{x, y, zoom}`: zoom 25%–1600%, default 200%, world↔screen conversion, zoom about a screen point. At rest, zoom ≥ 100% settles where zoom × DPR is an integer.
- Draft layer: an API to set transient shapes (local in-progress strokes now, remote ones in M2) and a set of hidden shape ids. Drafts render above committed tiles with the same rasterizer; updating a draft does not re-rasterize committed shapes.
- Tile rasterization is time-sliced (about 4 ms per frame, nearest the viewport center first). The tile cache is LRU-bounded (start at 64 MB of pixel data).
- A dev-only seeded board generator (`?seed=N`, stripped from production builds) so performance checks are reproducible.

Out of scope: pointer input, bitmap text, flood fill, brush tips other than square, spray.

## Acceptance criteria

- [x] Lines, rectangles, and ellipses rasterize to exact expected index buffers, including 1px and width-5 strokes and shapes that cross tile boundaries. Verify: `bun test src/raster` against golden buffers.
  Evidence: ran 41adc9d667df: bun test src/raster
- [x] Changing or removing one shape re-rasterizes only the tiles it touched, and a shape spanning several tiles has no seam. Verify: `bun test src/render` asserts the dirty-tile set; browser check at a tile boundary at 800% zoom.
  Evidence: ran 41adc9d667df: bun test src/render
- [x] The canvas stays sharp across resize and DPR changes, and at rest zoom × DPR is an integer when zoom ≥ 100%. Verify: emulate DPR 1, 2, and 3 and resize; a 1px line is a uniform row of blocks at each.
  Evidence: a5e88fa: Chrome DevTools emulation, reload at 390x844 DPR 1/2/3, then live resize to 700x500 and 360x640 at each DPR, plus live 3->2 DPR+resize to 412x900. Requested zoom 2.3 settled to 2 (k=2), 2.5 (k=5), 2.333 (k=7); canvas backing = CSS x DPR every time; a 1px world line read back from the canvas is exactly k device rows tall and 41*k columns wide, all band rows identical, 0 non-palette pixels. Also DPR 1.5 -> k=3. Note: CDP DPR-only emulation fires no resize/matchMedia events, so DPR-only changes were verified via reload; real DPR changes go through matchMedia.
- [x] Nothing is drawn while nothing changes. Verify: a dev frame counter reads 0 draws over 2 s idle.
  Evidence: a5e88fa: dev counter paint.renderer.stats.draws: 0 draws over 2 s idle on the empty board, on ?seed=5000 after load, after a zoom-to-40% change, and after a full-board scripted pan (idleDraws2s=0, idleRasterized=0).
- [x] On a seeded 5,000-shape board at 390×844, DPR 3, 4× CPU throttle: pan and zoom hold 55 fps or better once tiles are cached, and updating a draft stroke costs within 20% of the same update on an empty board. Verify: Performance trace with `?seed=5000`; record the numbers as evidence.
  Evidence: a5e88fa: Chrome, ?seed=5000 (5,000 shapes), 390x844 DPR3 mobile, 4x CPU throttle. After warm-up, scripted 8 s pan (1200 world px out/back) and 6 s zoom 2->1->4->2 via setCamera(rest=false): 174.9 fps / 174.8 fps (display-capped), worst frame 7.2 ms, 0 tiles rasterized; render() JS cost per cached pan frame avg 0.027-0.032 ms, max 3.6 ms; trace saved /tmp/paint9-trace-pan-a5e88fa.json.gz. Draft pencil stroke growing 4 pts x 150 updates, render() per update avg (warm run): seeded 0.109 ms (p95 0.3) vs empty board 0.122 ms (p95 0.4), i.e. seeded <= empty (within 20%).
- [x] Cached tile bytes never exceed the budget while panning across the whole seeded board. Verify: dev counter of cached bytes sampled during a scripted pan.
  Evidence: a5e88fa: Chrome 390x844 DPR3, ?seed=5000 (~5.3k x 5.3k world px, >400 tiles), serpentine pan over the whole board at zoom 1 (8 rows x 45 steps, 1,440 frame samples of paint.renderer.stats.cachedBytes): 465 tiles rasterized, max cachedBytes 67,108,864 = budget (256 tiles), 0 samples over budget, peakCachedBytes 67,108,864.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 41adc9d667df: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed 41adc9d667df: Verify: PASS @ 41adc9d (all 6 ACs independently verified, incl. 400-shape property tests and 4x throttled 60fps check)
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 41adc9d667df: sh -c 'test -z "$(git diff --name-only --diff-filter=D main...HEAD)" && ! git diff main...HEAD -- "*.test.ts" | grep -E "^-[^-]" && ! git diff main...HEAD -- "*.test.ts" | grep -E "^\+.*\.(skip|todo|only)\("'
