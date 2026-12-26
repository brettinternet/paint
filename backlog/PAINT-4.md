---
id: PAINT-4
title: Select, move, delete, and undo/redo
status: todo
labels: [tools]
milestone: m-1
blocked_by: [PAINT-3, PAINT-17]
rank: "8"
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T06:27:54Z
---

The selection tool and the edit commands around it.

- Hit testing goes through the tile grid index and tests shape geometry, not bounding boxes, with a tolerance of 4 CSS px for mouse and pen and 12 CSS px for touch, independent of zoom. The topmost shape wins.
- Tap or click selects; Shift+click toggles membership; a drag from empty canvas draws a marquee that selects every shape it intersects; a drag from a selected shape moves the selection.
- A move is a draft while dragging and one transaction on release. Esc or a gesture cancel puts everything back.
- The selection outline is Paint's dashed marquee on the screen-space overlay.
- Commands: Delete (Delete, Backspace), Select all (Ctrl/Cmd+A), Deselect (Esc), Undo, Redo. While something is selected the options well shows Delete, so touch needs no keyboard.
- Registers its icon and key (V).

## Acceptance criteria

- [ ] A tap or click selects the topmost shape within tolerance, a marquee selects every shape it intersects, and Shift+click toggles membership. Verify: `bun test src/tools` for hit geometry and tolerance per pointer type; browser check for the marquee.
- [ ] Dragging a selection moves all selected shapes together, writes one transaction on release, and one undo returns them all. Verify: `bun test src/tools`.
- [ ] Delete works from the key, the Edit menu, and the options-well button, and undo restores the shapes with the same stacking order. Verify: `bun test src/tools`; touch-emulated delete at 390×844.
- [ ] Undo and redo are reachable by shortcut, Edit menu, the phone layout's buttons, and two- and three-finger taps, and are disabled with an empty stack. Verify: browser check on both layouts.
- [ ] A 1px line can be selected by touch on the first try from 10 CSS px away at 200% zoom. Verify: touch emulation.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
