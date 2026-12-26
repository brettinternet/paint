---
id: PAINT-23
title: "Eraser: delete touched shapes"
status: done
labels: [tools]
milestone: m-3
blocked_by: [PAINT-4]
rank: j
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T09:12:47Z
---

An object eraser for a vector board: dragging over shapes deletes them whole (SPEC "Tools"). On touch it is the fastest way to delete. To paint over part of something, use the brush in white.

- While dragging, every shape the eraser path touches is hidden at once (the renderer's hidden-ids set). It uses the same geometric hit test and pointer-type tolerance as selection, widened by the eraser size option.
- On release all hidden shapes are removed in one transaction, which is one undo step. Esc or a gesture cancel shows them again and writes nothing.
- A tap erases the topmost shape under the pointer.
- A pen's eraser end uses this tool while in contact, whatever tool is active.
- Registers an icon and key (E).

## Acceptance criteria

- [x] Dragging across several shapes removes exactly those the path touched, in one transaction, and one undo restores them with their stacking order. Verify: `bun test src/tools`.
  Evidence: ran 5902b866499d: mise exec -- bun test src/tools
- [x] Touched shapes vanish during the drag and return on Esc or an early second finger, with nothing written. Verify: `bun test src/tools`; browser check.
  Evidence: ran 5902b866499d: bun test src/tools # Unit: cancel + early second finger restore hidden set, no undo step. Browser (390x844 touch, chrome-devtools): 3 shapes hidden mid-drag, Esc -> 4 shapes and 0 undo steps; early second finger -> 0 undo steps
- [x] A shape lying under another is erased only if the path touches its own geometry, and a tap erases only the topmost. Verify: `bun test src/tools`.
  Evidence: ran 5902b866499d: mise exec -- bun test src/tools
- [x] Erasing works by touch at 390×844 and from a pen's eraser end while another tool is active. Verify: touch emulation; synthetic pen-eraser events.
  Evidence: ran 5902b866499d: bun test src/tools # Browser 390x844x3 mobile+touch: E selects eraser; synthetic touch drag removed 2 of 4 rects in one undo step, undo restored [0,1,2,3]. Synthetic pen eraser-end events (button 5/buttons 32) with pencil active: 2 shapes hidden mid-drag (screenshot), removed on release, tool stays pencil. Unit test covers getActiveTool routing.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 5902b866499d: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ 5902b86 (session 01a2b19c-3b2d-73db-8569-4ab1c3a5b891): all 4 ACs + DoD 1/3 verified
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed 5902b866499d: Diff only adds tests to src/tools/tools.test.ts; no deletions or skips (git show 5902b86 --stat)
