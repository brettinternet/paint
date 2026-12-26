---
id: PAINT-23
title: "Eraser: delete touched shapes"
status: todo
labels: [tools]
milestone: m-3
blocked_by: [PAINT-4]
rank: j
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:27:54Z
---

An object eraser for a vector board: dragging over shapes deletes them whole (SPEC "Tools"). On touch it is the fastest way to delete. To paint over part of something, use the brush in white.

- While dragging, every shape the eraser path touches is hidden at once (the renderer's hidden-ids set). It uses the same geometric hit test and pointer-type tolerance as selection, widened by the eraser size option.
- On release all hidden shapes are removed in one transaction, which is one undo step. Esc or a gesture cancel shows them again and writes nothing.
- A tap erases the topmost shape under the pointer.
- A pen's eraser end uses this tool while in contact, whatever tool is active.
- Registers an icon and key (E).

## Acceptance criteria

- [ ] Dragging across several shapes removes exactly those the path touched, in one transaction, and one undo restores them with their stacking order. Verify: `bun test src/tools`.
- [ ] Touched shapes vanish during the drag and return on Esc or an early second finger, with nothing written. Verify: `bun test src/tools`; browser check.
- [ ] A shape lying under another is erased only if the path touches its own geometry, and a tap erases only the topmost. Verify: `bun test src/tools`.
- [ ] Erasing works by touch at 390×844 and from a pen's eraser end while another tool is active. Verify: touch emulation; synthetic pen-eraser events.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
