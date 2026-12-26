---
id: PAINT-11
title: Deterministic scanline flood fill bucket
status: draft
labels: [tools, render]
milestone: m-4
blocked_by: [PAINT-9]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Implement the Fill bucket tool storing a fill shape (seed point + palette color) in Yjs and rasterizing it at render time via scanline flood fill over all shapes below it in z-order.

## Acceptance criteria

- [ ] Clicking with the Fill tool creates a vector-backed fill shape with seed coordinates and palette index
- [ ] Scanline flood fill rasterizes deterministically over everything below it in z-order in Retro mode
- [ ] Fill shapes sync across peers and can be undone/deleted like other shapes

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
