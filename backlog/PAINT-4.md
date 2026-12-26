---
id: PAINT-4
title: Select, move, delete, and undo/redo
status: done
labels: [tools]
milestone: m-1
blocked_by: [PAINT-3, PAINT-17]
rank: "8"
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T09:03:01Z
---

The selection tool and the edit commands around it.

- Hit testing goes through the tile grid index and tests shape geometry, not bounding boxes, with a tolerance of 4 CSS px for mouse and pen and 12 CSS px for touch, independent of zoom. The topmost shape wins.
- Tap or click selects; Shift+click toggles membership; a drag from empty canvas draws a marquee that selects every shape it intersects; a drag from a selected shape moves the selection.
- A move is a draft while dragging and one transaction on release. Esc or a gesture cancel puts everything back.
- The selection outline is Paint's dashed marquee on the screen-space overlay.
- Commands: Delete (Delete, Backspace), Select all (Ctrl/Cmd+A), Deselect (Esc), Undo, Redo. While something is selected the options well shows Delete, so touch needs no keyboard.
- Registers its icon and key (V).

## Acceptance criteria

- [x] A tap or click selects the topmost shape within tolerance, a marquee selects every shape it intersects, and Shift+click toggles membership. Verify: `bun test src/tools` for hit geometry and tolerance per pointer type; browser check for the marquee.
  Evidence: ran dae95e0f6008: bash -c 'mise exec -- bun test src/tools && playwright-cli -s=paint-4-select-move-delete run-code --filename /tmp/paint4-verify/desktop.js'
- [x] Dragging a selection moves all selected shapes together, writes one transaction on release, and one undo returns them all. Verify: `bun test src/tools`.
  Evidence: ran dae95e0f6008: bash -c 'mise exec -- bun test src/tools && playwright-cli -s=paint-4-select-move-delete run-code --filename /tmp/paint4-verify/desktop.js'
- [x] Delete works from the key, the Edit menu, and the options-well button, and undo restores the shapes with the same stacking order. Verify: `bun test src/tools`; touch-emulated delete at 390×844.
  Evidence: ran dae95e0f6008: bash -c 'mise exec -- bun test src/tools && playwright-cli -s=paint-4-select-move-delete run-code --filename /tmp/paint4-verify/desktop.js && playwright-cli -s=paint-4-select-move-delete run-code --filename /tmp/paint4-verify/phone.js'
- [x] Undo and redo are reachable by shortcut, Edit menu, the phone layout's buttons, and two- and three-finger taps, and are disabled with an empty stack. Verify: browser check on both layouts.
  Evidence: ran dae95e0f6008: bash -c 'playwright-cli -s=paint-4-select-move-delete run-code --filename /tmp/paint4-verify/desktop.js && playwright-cli -s=paint-4-select-move-delete run-code --filename /tmp/paint4-verify/phone.js'
- [x] A 1px line can be selected by touch on the first try from 10 CSS px away at 200% zoom. Verify: touch emulation.
  Evidence: ran dae95e0f6008: bash -c 'mise exec -- bun test src/tools && playwright-cli -s=paint-4-select-move-delete run-code --filename /tmp/paint4-verify/phone.js'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran dae95e0f6008: bash -c 'mise exec -- task ci'
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran dae95e0f6008: bash -c '/Users/brett/.local/share/mise/installs/github-brettinternet-backlog/latest/bl proof PAINT-4 --json | jq -e '\''[.data.entries[] | select(.list == "criteria")] | length > 0 and all(.checked and .proof.kind == "ran" and .proof.state == "current")'\'''
- [x] No test was deleted, skipped, or weakened
  Evidence: ran dae95e0f6008: bash -c '! git diff main...HEAD -- '\''*.test.ts'\'' | grep -E '\''^-.*\b(test|it|expect|describe)\(|^\+.*\.(skip|only|todo)\b'\'''
