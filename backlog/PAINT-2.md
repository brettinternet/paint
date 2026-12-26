---
id: PAINT-2
title: Yjs document schema, local UndoManager, and infinite canvas camera
status: draft
labels: [render]
milestone: m-1
blocked_by: [PAINT-1]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Implement src/doc.ts (shapes Y.Map, order Y.Array, Shape types, Y.UndoManager scoped to localOrigin) and src/render/ (viewport DPR canvas, camera {x, y, zoom}, space-drag/middle-mouse pan, wheel/pinch zoom, dirty-flag rAF redraw, and bounding-box culling).

## Acceptance criteria

- [ ] src/doc.ts exposes typed helpers for shapes Y.Map, order Y.Array, and localOrigin UndoManager
- [ ] Canvas resizes cleanly with viewport and devicePixelRatio
- [ ] Panning (space-drag or middle mouse) and zooming (wheel or pinch) transform world coordinates accurately
- [ ] Renderer redraws only when dirty and culls shapes outside the camera viewport

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
