---
id: PAINT-13
title: PNG and SVG export
status: draft
labels: [export]
milestone: m-4
blocked_by: [PAINT-9]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Wire File -> Export PNG and File -> Export SVG so users can download the current drawing cleanly in either raster (matching active Retro/Smooth mode) or vector format.

## Acceptance criteria

- [ ] Export PNG downloads a raster image of the drawing bounds honoring Retro or Smooth mode
- [ ] Export SVG downloads a valid SVG representing the vector shapes and palette colors

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
