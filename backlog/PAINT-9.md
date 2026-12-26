---
id: PAINT-9
title: Retro pixel rasterizer and smooth/retro toggle
status: draft
labels: [render]
milestone: m-3
blocked_by: [PAINT-8]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Implement default-on Retro rendering mode (integer world coordinates, imageSmoothingEnabled = false, Bresenham lines and square brushes on an offscreen buffer scaled nearest-neighbor) and a View menu toggle between Retro and anti-aliased Smooth Canvas 2D mode.

## Acceptance criteria

- [ ] Retro mode is enabled by default and renders crisp aliased strokes with nearest-neighbor scaling
- [ ] Bresenham line and square-brush rasterization produce deterministic pixel output across zooms
- [ ] View menu toggles cleanly between Retro and Smooth Canvas 2D rendering without mutating shapes

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
