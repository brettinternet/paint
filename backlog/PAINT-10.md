---
id: PAINT-10
title: Brush tips and seeded spray can
status: todo
labels: [tools]
milestone: m-3
blocked_by: [PAINT-3]
rank: i
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T06:27:54Z
---

Two more freehand tools on the path shape (SPEC "Tools").

- Brush: a path with a tip (`square`, `round`, `slash`, `backslash`) in three sizes, chosen from Paint's tip grid in the options well. Rasterized by stamping the tip mask along the Bresenham path.
- Spray can: the tool samples the pointer at a fixed 60 Hz while down, so dwelling adds points. The shape stores those points, a `seed`, and one of three sizes. Dots come from a seeded PRNG walking the points, so they are a pure function of (points, seed, size) and identical on every peer and every redraw.
- Both follow draft-then-commit, use the acting color, and register an icon and key (B, A).

## Acceptance criteria

- [ ] Each brush tip stamps the expected mask along a path. Verify: `bun test src/raster` golden buffers for every tip at one size on a diagonal stroke, and one tip at all three sizes.
- [ ] Spray dots are a pure function of points, seed, and size, and dwelling in place adds dots. Verify: `bun test src/raster` (two rasterizations equal; more points at one position give more dots); two browser contexts at the same camera match by screenshot.
- [ ] Tip and size options work in the options popup on the phone layout and in the well on the wide layout, and persist per tool for the session. Verify: emulated interaction at 390×844 and 1280×800.
- [ ] Each stroke is one undo step, and Esc or an early second finger writes nothing. Verify: `bun test src/tools`.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
