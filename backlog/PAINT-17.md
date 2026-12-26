---
id: PAINT-17
title: Command registry, menu bar, status bar, and keyboard shortcuts
status: todo
labels: [ui]
milestone: m-1
blocked_by: [PAINT-8, PAINT-16]
rank: "5"
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:28:53Z
---

One command table drives every way of invoking an action, so menus, shortcuts, toolbar buttons, and tooltips cannot drift apart (SPEC "UI").

- Command: `{id, label, shortcut?, enabled(), run()}`. Later items register their own commands; this item ships the registry and its surfaces.
- Menu bar: File, Edit, View, Room as Win98 dropdowns built from the registry, showing shortcut text, with disabled commands greyed. Operable by mouse, touch, and keyboard (arrows, Enter, Esc).
- Shortcuts are dispatched from the registry and ignored while a text field has focus. First set: Undo (Ctrl/Cmd+Z), Redo (Ctrl/Cmd+Shift+Z, Ctrl+Y), Zoom in and out (`+`, `-`), 100% (Ctrl/Cmd+0), Zoom to fit (Shift+1), swap colors (X), and the tool keys from the tool registry.
- The phone layout's undo and redo buttons, the two- and three-finger taps, and the Edit menu all run the same commands.
- Tooltips on hover for fine pointers: label and shortcut in the classic yellow box.
- Status bar (wide layout): hint for the hovered command or active tool, world coordinates under the pointer, zoom percentage. It also exposes a transient message slot that later items use; on the phone layout that message shows in the title bar.

## Acceptance criteria

- [ ] A command registered once appears in its menu with its shortcut text, runs from the menu, the shortcut, and any bound button, and is disabled everywhere at once. Verify: browser check with Undo on an empty document and again after one edit.
- [ ] Menus open and close by click, tap, and keyboard; an outside tap closes them; rows are at least 44 CSS px tall on coarse pointers and no menu extends past the viewport at 360 px width. Verify: mouse and touch emulation at 1280×800 and 360×740.
- [ ] Shortcuts do not fire while typing in an input or textarea. Verify: focus a text field, press tool keys, and the active tool is unchanged.
- [ ] Zoom in, Zoom out, 100%, and Zoom to fit change the camera, and the status bar shows the zoom. Verify: run each command and read the camera; Zoom to fit on the seeded board shows all content.
- [ ] The status bar shows integer world coordinates under the pointer and the hint of the hovered tool or menu item; a transient message appears in the status bar on the wide layout and in the title bar on the phone layout. Verify: hover checks at 1280×800; post a message at 390×844.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
