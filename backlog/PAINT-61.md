---
id: PAINT-61
title: Select power workflows (drag modifiers, Win98 right-click context menu, and shape grouping)
status: todo
labels: [tools, ui, input, sync]
blocked_by: [PAINT-60]
created: 2026-12-27T03:22:30Z
updated: 2026-12-27T03:22:30Z
---

Add standard whiteboard power workflows to Select—drag modifiers, a Win98 right-click context menu, and lightweight shape grouping—so organizing sticky notes and multi-part templates feels as fluid as Excalidraw, Lucid, and FigJam while staying true to 1998 Paint.

### Motivation

- Peeling off copies of sticky notes (`Alt+drag`), aligning them cleanly in columns (`Shift+drag`), forcing a marquee over an unlocked filled container (`Ctrl/Cmd+drag`), and cycling stacked shapes (`Alt+click`) are universal muscle memory across modern whiteboards.
- Right-click in Select currently acts identically to left-click; turning it into a classic Win98 popup menu puts Lock/Unlock, Duplicate, Z-order, Group, and Delete right under the cursor.
- Multi-shape elements (like a column box + header bar + icon + title) break apart when moved unless grouped.

### Design

1. Drag & click modifiers (`src/tools/select.ts`):
   - **`Alt + drag` (duplicate & move):** When dragging from an unlocked shape (or current selection) with `event.alt`, leave the original shapes unhidden and render/move draft copies; on `up`, commit the copies with fresh IDs in one `doc.batch()` undo step and select the new copies.
   - **`Shift + drag` (axis constrain):** While `g.mode === "move"` and `event.shift` is held (note: distinguish `Shift` held at press for additive selection vs `Shift` held during movement), snap `[dx, dy]` to whichever axis has greater `Math.abs` magnitude (`[dx, 0]` or `[0, dy]`).
   - **`Ctrl/Cmd + drag` (force marquee):** When `event.ctrl || event.meta` is held at `down`, bypass `g.hit` move mode and force `g.mode = "marquee"` even when starting over an unlocked filled shape.
   - **`Alt + click` (cycle overlap):** On tap with `event.alt`, collect all unlocked shapes hitting the point in reverse `z` order; if one of them is currently the sole selection, select the next one beneath it (wrapping to topmost).

2. Classic Win98 right-click context menu (`src/ui/context-menu.ts`, `src/tools/select.ts`, `src/ui/shell.css`):
   - Intercept mouse secondary-button (`button === "secondary"`) clicks on the canvas while in Select (do not start a drag/marquee on right-click).
   - Open a Win98 beveled popup menu (reusing the exact `.menu` / `.menu-item` styling and command registry items from `src/ui/menus.ts` so shortcuts, icons, and enabled state stay in sync):
     - Over an unlocked shape (if not already in the selection, select it first): Cut, Copy, Duplicate, Delete, separator, Bring to front, Send to back, separator, Group (if 2+ selected) / Ungroup (if grouped), Lock.
     - Over a locked shape: Unlock (targeting that exact shape), Unlock all (if >1 locked).
     - Over empty canvas: Paste, Select all, Unlock all (if any locked).
   - Clamp menu coordinates inside the viewport, support ArrowUp/ArrowDown/Enter/Esc keyboard navigation, and close on outside pointerdown, scroll/zoom, tool switch, or room switch.
   - Touch parity: every action remains accessible via the Edit menu and Select options well.

3. Lightweight shape grouping (`src/doc.ts`, `src/archive.ts`, `src/tools/select.ts`, `src/agent/ops.ts`, `src/agent/describe.ts`):
   - Add optional forward-compatible `group?: string` (short UUID/string id, max 64 chars) to `Shape`, `SHAPE_KEYS`, and `ShapePatch`. Fits the flat `shapes` Y.Map with no tree structure to get out of sync.
   - Preserve `group` through `.paint.svg` / `.paint.json` archives (remapping group IDs on Import/Paste/Duplicate so copies get a fresh shared group ID rather than merging into the original group!).
   - Expose `group` in `get_board` and allow setting/clearing it in `apply_ops` (`add`/`patch`).
   - Commands: `edit.group` ("Group", `Ctrl+G`, enabled when 2+ unlocked shapes are selected and not already one single group) assigns a fresh `group` ID in one undoable batch; `edit.ungroup` ("Ungroup", `Ctrl+Shift+G`, enabled when selection includes any grouped shape) clears `group` on selected shapes.
   - Selection behavior: clicking a grouped unlocked shape selects all unlocked shapes sharing its `group` ID; double-clicking a grouped shape drills into that single member (selecting just it, or opening text edit if it is a text shape).

4. Documentation (`SPEC.md`):
   - Document drag/click modifiers, Select right-click context menu, and `group` / Group–Ungroup in `SPEC.md`.

### Verification

- Unit tests in `src/doc.test.ts`, `src/archive.test.ts`, `src/tools/tools.test.ts`, and `src/agent/agent.test.ts` covering all four modifiers, group ID remapping on copy/duplicate/import, group selection & double-click drill-in, and context menu item selection.
- Browser verification via `task device:check`.

## Acceptance criteria

- [ ] Select supports Alt+drag to duplicate and drag in one undo step, Shift+drag to constrain movement to the horizontal or vertical axis, Ctrl/Cmd+drag to force marquee selection even over an unlocked filled shape, and Alt+click to cycle through overlapping shapes under the cursor. Verify: mise exec -- bun test src/tools/tools.test.ts
- [ ] Right-clicking on the canvas in Select opens a classic Win98 context menu at the cursor with context-appropriate actions (Cut, Copy, Duplicate, Delete, Bring to Front, Send to Back, Group/Ungroup, Lock/Unlock, Paste, Select all, Unlock all), keyboard-navigable and viewport-clamped, with all actions also reachable via Edit menu/options well on touch. Verify: mise exec -- bun test src/ui/ && mise exec -- task device:check -- api
- [ ] Shape supports an optional forward-compatible group?: string field (preserved in archives, get_board, and apply_ops); Edit -> Group (Ctrl+G) and Edit -> Ungroup (Ctrl+Shift+G) group/ungroup selections, clicking any member selects the unlocked group, and double-clicking drills into an individual member. SPEC.md documents the modifiers, context menu, and grouping. Verify: mise exec -- bun test src/doc.test.ts src/archive.test.ts src/tools/ src/agent/agent.test.ts && rg -n 'Group' SPEC.md

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
