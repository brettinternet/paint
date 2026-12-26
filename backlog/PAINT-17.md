---
id: PAINT-17
title: Command registry, menu bar, status bar, and keyboard shortcuts
status: done
labels: [ui]
milestone: m-1
blocked_by: [PAINT-8, PAINT-16]
rank: "5"
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T08:45:19Z
---

One command table drives every way of invoking an action, so menus, shortcuts, toolbar buttons, and tooltips cannot drift apart (SPEC "UI").

- Command: `{id, label, shortcut?, enabled(), run()}`. Later items register their own commands; this item ships the registry and its surfaces.
- Menu bar: File, Edit, View, Room as Win98 dropdowns built from the registry, showing shortcut text, with disabled commands greyed. Operable by mouse, touch, and keyboard (arrows, Enter, Esc).
- Shortcuts are dispatched from the registry and ignored while a text field has focus. First set: Undo (Ctrl/Cmd+Z), Redo (Ctrl/Cmd+Shift+Z, Ctrl+Y), Zoom in and out (`+`, `-`), 100% (Ctrl/Cmd+0), Zoom to fit (Shift+1), swap colors (X), and the tool keys from the tool registry.
- The phone layout's undo and redo buttons, the two- and three-finger taps, and the Edit menu all run the same commands.
- Tooltips on hover for fine pointers: label and shortcut in the classic yellow box.
- Status bar (wide layout): hint for the hovered command or active tool, world coordinates under the pointer, zoom percentage. It also exposes a transient message slot that later items use; on the phone layout that message shows in the title bar.

## Acceptance criteria

- [x] A command registered once appears in its menu with its shortcut text, runs from the menu, the shortcut, and any bound button, and is disabled everywhere at once. Verify: browser check with Undo on an empty document and again after one edit.
  Evidence: ran aed6ecfa5025: playwright-cli -s=paint-17-command-registry run-code --filename=/tmp/paint-17-verify/ac1.js
- [x] Menus open and close by click, tap, and keyboard; an outside tap closes them; rows are at least 44 CSS px tall on coarse pointers and no menu extends past the viewport at 360 px width. Verify: mouse and touch emulation at 1280×800 and 360×740.
  Evidence: ran aed6ecfa5025: playwright-cli -s=paint-17-command-registry run-code --filename=/tmp/paint-17-verify/ac2.js
- [x] Shortcuts do not fire while typing in an input or textarea. Verify: focus a text field, press tool keys, and the active tool is unchanged.
  Evidence: ran aed6ecfa5025: playwright-cli -s=paint-17-command-registry run-code --filename=/tmp/paint-17-verify/ac3.js
- [x] Zoom in, Zoom out, 100%, and Zoom to fit change the camera, and the status bar shows the zoom. Verify: run each command and read the camera; Zoom to fit on the seeded board shows all content.
  Evidence: ran aed6ecfa5025: playwright-cli -s=paint-17-command-registry run-code --filename=/tmp/paint-17-verify/ac4.js
- [x] The status bar shows integer world coordinates under the pointer and the hint of the hovered tool or menu item; a transient message appears in the status bar on the wide layout and in the title bar on the phone layout. Verify: hover checks at 1280×800; post a message at 390×844.
  Evidence: ran aed6ecfa5025: playwright-cli -s=paint-17-command-registry run-code --filename=/tmp/paint-17-verify/ac5.js

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran aed6ecfa5025: /Users/brett/.zinit/plugins/mise/mise/bin/mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran aed6ecfa5025: sh -c '/Users/brett/.local/share/mise/installs/github-brettinternet-backlog/latest/bl proof PAINT-17 --json | jq -e '\''[.data.entries[] | select(.list == "criteria")] | length > 0 and all(.checked and .proof.kind == "ran" and .proof.state == "current")'\'''
- [x] No test was deleted, skipped, or weakened
  Evidence: ran aed6ecfa5025: sh -c '! git diff main...HEAD -- '\''*.test.ts'\'' | rg -q '\''^-[^-]|^-$|\.(skip|todo|only)\('\'''
