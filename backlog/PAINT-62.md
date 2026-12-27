---
id: PAINT-62
title: Help -> Keyboard Shortcuts window
status: done
labels: [ui, docs]
created: 2026-12-27T03:22:30Z
updated: 2026-12-27T03:46:04Z
---

Add a classic Win98 "Keyboard Shortcuts" window accessible from the Help menu (and via `?`) so users can quickly discover tool keys, editing chords, and canvas/touch gestures without leaving the board.

### Motivation

Paint has a growing set of tool keys, editing chords, view commands, and pointer/touch gestures (pan, zoom, multi-finger undo/redo, color swap, nudge, z-order, lock/group, Select drag modifiers). Putting a clean reference dialog under Help makes them immediately discoverable without adding permanent chrome to the canvas.

### Design

1. Single source of truth (`src/commands/registry.ts`):
   - Export `allCommands(): readonly Command[]` from `src/commands/registry.ts` so the shortcuts dialog reads registered commands dynamically and can never drift from actual bindings.
   - Optionally extract a small platform-aware shortcut formatter (e.g. showing `⌘`/`Cmd` on macOS and `Ctrl` on Windows/Linux, or matching `shortcutText` consistently across menus, tooltips, and the shortcuts dialog).

2. Win98 Keyboard Shortcuts dialog (`src/ui/shortcuts-dialog.ts`, `src/ui/about.ts`, `src/ui/shell.css`):
   - Register `help.shortcuts` (`label: "Keyboard shortcuts…"`, `shortcut: "?"`, `menu: "Help"`, placed before `help.about`) in `registerHelpCommands()` (`src/ui/about.ts`).
   - Build the dialog lazily via `createDialog("Keyboard Shortcuts")` (`src/ui/dialog.ts`) so title-bar dragging, close button, `Esc` dismissal, backdrop click, room-switch auto-close, and keyboard isolation are inherited automatically.
   - Populate/refresh the list when opening from `allCommands()` so newly added commands or tool shortcuts appear automatically.
   - Organize into scannable sections:
     - **Tools** (`tool.*` commands: Select, Pencil, Brush, Spray, Line, Rectangle, Ellipse, Fill, Eraser, Text, Stamp, Laser)
     - **Edit & Selection** (`edit.*` commands + `colors.swap`: Undo, Redo, Cut, Copy, Paste, Duplicate, Delete, Select all, Nudge, Bring to front, Send to back, plus Lock/Unlock and Group/Ungroup automatically when registered)
     - **View & Room** (`view.*`, `room.*`, `help.*` commands with shortcuts: Zoom in/out, 100%, Zoom to fit, Cursor chat `/`, Keyboard shortcuts `?`)
     - **Canvas & Gestures** (concise static rows for non-command pointer/touch interactions: Pan `Space + drag` / middle-drag / wheel / two-finger drag; Zoom `Ctrl + wheel` / pinch; Constrain `Shift + drag`; Touch Undo / Redo two-finger / three-finger tap; Cancel gesture `Esc`; plus any Select drag modifiers present in the app)
   - Style with Win98 beveled `<kbd>` keycaps in a clean two-column layout, bounded with `max-height` and `overflow-y: auto` so short desktop windows and phone screens scroll cleanly without clipping, plus a standard `OK` button at the bottom.
   - Follow AGENTS.md naming rules (do not use the word "retro" anywhere in copy, identifiers, or docs).

3. Documentation (`SPEC.md`):
   - Add `Keyboard shortcuts…` (`?`) to the Help menu description in `SPEC.md`.

### Verification

- Unit tests in `src/commands/` and `src/ui/` verifying `allCommands()`, `help.shortcuts` registration and `?` trigger, and dialog rendering (all sections present, no duplicate shortcuts).
- Browser check via `task device:check` verifying `Help -> Keyboard shortcuts…` and `?` open the dialog cleanly on desktop and mobile viewports and `Esc` / `OK` dismiss it.

## Acceptance criteria

- [x] Help -> Keyboard shortcuts... (shortcut ?) opens a Win98 modal dialog via createDialog listing all registered tool and command shortcuts read dynamically from src/commands/registry.ts plus canvas/pointer/touch gestures, grouped into clear sections. Verify: mise exec -- bun test src/commands/ src/ui/
  Evidence: ran b7368981657c: mise exec -- bun test src/commands/ src/ui/
- [x] The shortcuts dialog renders cleanly and scrolls without clipping on both desktop and mobile viewports, closes with Esc/OK/backdrop click, and keeps keys isolated from canvas shortcuts while open. Verify: mise exec -- task device:check -- api
  Evidence: ran b7368981657c: mise exec -- task device:check -- api
- [x] SPEC.md documents Help -> Keyboard shortcuts. Verify: rg -n 'Keyboard shortcuts' SPEC.md
  Evidence: ran b7368981657c: rg -n 'Keyboard shortcuts' SPEC.md

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran b7368981657c: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed b7368981657c: AC 1-3 each recorded with ran b736898 command evidence
- [x] No test was deleted, skipped, or weakened
  Evidence: ran b7368981657c: git diff --diff-filter=DM --quiet main...HEAD -- '*.test.ts'
