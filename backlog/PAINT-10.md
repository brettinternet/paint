---
id: PAINT-10
title: Brush tips and seeded spray can
status: done
labels: [tools]
milestone: m-3
blocked_by: [PAINT-3]
rank: i
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T08:49:36Z
---

Two more freehand tools on the path shape (SPEC "Tools").

- Brush: a path with a tip (`square`, `round`, `slash`, `backslash`) in three sizes, chosen from Paint's tip grid in the options well. Rasterized by stamping the tip mask along the Bresenham path.
- Spray can: the tool samples the pointer at a fixed 60 Hz while down, so dwelling adds points. The shape stores those points, a `seed`, and one of three sizes. Dots come from a seeded PRNG walking the points, so they are a pure function of (points, seed, size) and identical on every peer and every redraw.
- Both follow draft-then-commit, use the acting color, and register an icon and key (B, A).

## Acceptance criteria

- [x] Each brush tip stamps the expected mask along a path. Verify: `bun test src/raster` golden buffers for every tip at one size on a diagonal stroke, and one tip at all three sizes.
  Evidence: independent verify e0bd3b1: mise exec -- bun test src/raster -> 9 pass 0 fail (golden buffers for all four tips at medium on a diagonal; round at sizes 1-3)
- [x] Spray dots are a pure function of points, seed, and size, and dwelling in place adds dots. Verify: `bun test src/raster` (two rasterizations equal; more points at one position give more dots); two browser contexts at the same camera match by screenshot.
  Evidence: independent verify e0bd3b1: mise exec -- bun test src/raster -> pass (same points/seed/size equal, other seed differs, repeated point adds dots); playwright: three fresh 1280x800 contexts at default camera, same spray seed 98765 + brush -> byte-identical canvas screenshots, seed 11111 differs
- [x] Tip and size options work in the options popup on the phone layout and in the well on the wide layout, and persist per tool for the session. Verify: emulated interaction at 390×844 and 1280×800.
  Evidence: claimed 1963412b2c41: playwright emulation on commit 1963412 dev server: 1280x800 well: Brush -> Slash + Large, switch to Pencil and back, Slash/Large still pressed; stroke committed brush tip=slash size=3; Spray Large held 400ms committed 25 points (60 Hz dwell). 390x844 isMobile/hasTouch: tap active Brush opens popup (.options.open visible), tap Square + Small, switch to Spray (Large) and back, Brush popup still shows Square/Small; touchscreen tap committed tip=square size=1. Keyboard B/A dispatch belongs to PAINT-17 (no tool shortcut dispatch exists yet); tools declare B and A in the registry.
- [x] Each stroke is one undo step, and Esc or an early second finger writes nothing. Verify: `bun test src/tools`.
  Evidence: independent verify e0bd3b1: mise exec -- bun test src/tools -> 15 pass 0 fail; extra probe /tmp/paint10-verify/esc.test.ts: Esc via Input.cancelGesture mid-stroke for brush and spray, 50ms waits -> no drafts, no shapes, empty undo stack (spray timer stopped)

## Definition of done

- [x] task ci passes on the final commit
  Evidence: independent verify e0bd3b1: mise exec -- task ci -> exit 0
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed e0bd3b11f890: Verify: PASS @ e0bd3b1 (all 4 ACs + B/A shortcuts + Esc cancel independently verified)
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed 1963412b2c41: Only additions to raster/tools tests; existing tests unchanged except MAX_POINTS import moved from ./pencil to ./draw
