---
id: PAINT-4
title: Select, move, delete, and local undo/redo
status: draft
labels: [tools]
milestone: m-1
blocked_by: [PAINT-3]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Implement selection tool (click and marquee selection, Shift multi-select, drag to move selected shapes, Delete key to remove) and wire keyboard undo/redo to the local Y.UndoManager.

## Acceptance criteria

- [ ] Clicking or dragging a marquee selects intersecting shapes; Shift toggles/adds to selection
- [ ] Dragging a selection translates all selected shapes smoothly in world coordinates
- [ ] Delete/Backspace removes selected shapes from both shapes map and z-order array
- [ ] Undo and redo revert and reapply local drawing, move, and delete operations

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
