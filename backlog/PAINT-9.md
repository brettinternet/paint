---
id: PAINT-9
title: Indexed-color tile rasterizer and camera rendering
status: todo
labels: [render, perf]
milestone: m-1
blocked_by: [PAINT-2]
rank: "2"
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T06:27:54Z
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

- [ ] Lines, rectangles, and ellipses rasterize to exact expected index buffers, including 1px and width-5 strokes and shapes that cross tile boundaries. Verify: `bun test src/raster` against golden buffers.
- [ ] Changing or removing one shape re-rasterizes only the tiles it touched, and a shape spanning several tiles has no seam. Verify: `bun test src/render` asserts the dirty-tile set; browser check at a tile boundary at 800% zoom.
- [ ] The canvas stays sharp across resize and DPR changes, and at rest zoom × DPR is an integer when zoom ≥ 100%. Verify: emulate DPR 1, 2, and 3 and resize; a 1px line is a uniform row of blocks at each.
- [ ] Nothing is drawn while nothing changes. Verify: a dev frame counter reads 0 draws over 2 s idle.
- [ ] On a seeded 5,000-shape board at 390×844, DPR 3, 4× CPU throttle: pan and zoom hold 55 fps or better once tiles are cached, and updating a draft stroke costs within 20% of the same update on an empty board. Verify: Performance trace with `?seed=5000`; record the numbers as evidence.
- [ ] Cached tile bytes never exceed the budget while panning across the whole seeded board. Verify: dev counter of cached bytes sampled during a scripted pan.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
