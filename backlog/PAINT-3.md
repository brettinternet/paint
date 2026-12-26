---
id: PAINT-3
title: Core drawing tools (pencil, line, rectangle, ellipse)
status: draft
labels: [tools]
milestone: m-1
blocked_by: [PAINT-2]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Define the shared Tool interface in src/tools/ and implement pencil (1px freehand path), line (Shift snaps to 45 degrees), rectangle, and ellipse (outline, filled, and outline+fill modes; Shift constrains to square/circle).

## Acceptance criteria

- [ ] Shared Tool interface handles pointer down/move/up and keyboard modifiers
- [ ] Pencil creates freehand path shapes with points relative to shape origin
- [ ] Line creates straight segments and snaps to 45-degree increments when Shift is held
- [ ] Rectangle and ellipse support outline, filled, and outline+fill modes with Shift square/circle constraint

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
