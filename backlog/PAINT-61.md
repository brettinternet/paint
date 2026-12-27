---
id: PAINT-61
title: Select power workflows (drag modifiers, Win98 right-click context menu, and shape grouping)
status: done
labels: [tools, ui, input, sync]
blocked_by: [PAINT-60]
created: 2026-12-27T03:22:30Z
updated: 2026-12-27T04:44:12Z
---

Add standard whiteboard power workflows to Select—drag modifiers, a Win98 right-click context menu, and lightweight shape grouping—and expose grouping across every LLM/agent surface so organizing sticky notes and multi-part templates feels as fluid as Excalidraw, Lucid, and FigJam while staying true to 1998 Paint.

### Motivation

- Peeling off copies of sticky notes (`Alt+drag`), aligning them cleanly in columns (`Shift+drag`), forcing a marquee over an unlocked filled container (`Ctrl/Cmd+drag`), and cycling stacked shapes (`Alt+click`) are universal muscle memory across modern whiteboards.
- Right-click in Select currently acts identically to left-click; turning it into a classic Win98 popup menu puts Lock/Unlock, Duplicate, Z-order, Group, and Delete right under the cursor.
- Multi-shape elements (like a column box + header bar + icon + title) break apart when moved unless grouped—both for human users and for LLM agents assembling templates.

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

3. Lightweight shape grouping (`src/doc.ts`, `src/archive.ts`, `src/tools/select.ts`):
   - Add optional forward-compatible `group?: string` (non-empty string id, max 64 chars) to `Shape`, `SHAPE_KEYS`, and `ShapePatch`. Fits the flat `shapes` Y.Map with no tree structure to get out of sync.
   - Preserve `group` through `.paint.svg` / `.paint.json` archives (remapping group IDs on Import/Paste/Duplicate so copies get a fresh shared group ID rather than merging into the original group).
   - Commands: `edit.group` ("Group", `Ctrl+G`, enabled when 2+ unlocked shapes are selected and not already one single group) assigns a fresh `group` ID in one undoable batch; `edit.ungroup` ("Ungroup", `Ctrl+Shift+G`, enabled when selection includes any grouped shape) clears `group` on selected shapes.
   - Selection behavior: clicking a grouped unlocked shape selects all unlocked shapes sharing its `group` ID; double-clicking a grouped shape drills into that single member (selecting just it, or opening text edit if it is a text shape).

4. Full LLM & agent interface (`src/agent/ops.ts`, `src/agent/tools.ts`, `src/agent/describe.ts`, `src/ui/agent.ts`, `packages/agent/src/cli.ts`, `packages/agent/src/mcp.ts`, `public/llms.txt`, `SPEC.md`):
   - Because `window.paint`, WebMCP, `painternet` CLI, and `painternet mcp` all adapt `TOOLS` and `callTool` from `src/agent/tools.ts`, expose grouping cleanly across all surfaces:
     - `src/agent/ops.ts`: add `"group"` to every shape type in `ADD_FIELDS` and `PATCH_FIELDS` (including `fill` and `image` in `PATCH_FIELDS`), plus optional `group` on `connect`. Validate non-empty string up to 64 chars in `parseField()`; `null` in `patch.set` removes `group`.
     - `src/agent/tools.ts`: add `group` to `add.shape`, `connect`, and `patch.set` (`string | null`) JSON schemas; add optional `group?: string` filter to `get_board` schema so agents can inspect all shapes in a group in one call; update `apply_ops` and `get_board` descriptions; include a grouped component example in `EXAMPLES`.
     - `src/agent/describe.ts`: expose `group` on returned shapes in `describeShape` and filter by optional `group` in `describeBoard`.
     - `packages/agent/src/cli.ts`: add `--group <id>` option to `painternet inspect` forwarding to `get_board`.
     - `src/ui/agent.ts`: verify `set_selection` interacts predictably with grouped shapes.
     - `public/llms.txt` (bundled as `painternet --skill`): document `group` in `apply` ops, `inspect --group`, and grouping multi-part components (e.g., column border + header + icon + title).
     - Document drag/click modifiers, Select right-click context menu, and `group` / Group–Ungroup in `SPEC.md`.

### Verification

- Unit tests in `src/doc.test.ts`, `src/archive.test.ts`, `src/tools/tools.test.ts`, `src/agent/agent.test.ts`, `src/ui/agent.test.ts`, and `packages/agent/` (`task agent:test`) covering all four modifiers, group ID remapping on copy/duplicate/import, group selection & double-click drill-in, context menu actions, and `group` across `apply_ops`/`get_board`/CLI/MCP/WebMCP.
- Browser verification via `task device:check`.

## Acceptance criteria

- [x] Select supports Alt+drag to duplicate and drag in one undo step, Shift+drag to constrain movement to the horizontal or vertical axis, Ctrl/Cmd+drag to force marquee selection even over an unlocked filled shape, and Alt+click to cycle through overlapping shapes under the cursor. Verify: mise exec -- bun test src/tools/tools.test.ts
  Evidence: ran 0800e469fda2: mise exec -- bun test src/tools/tools.test.ts
- [x] Right-clicking on the canvas in Select opens a classic Win98 context menu at the cursor with context-appropriate actions (Cut, Copy, Duplicate, Delete, Bring to Front, Send to Back, Group/Ungroup, Lock/Unlock, Paste, Select all, Unlock all), keyboard-navigable and viewport-clamped, with all actions also reachable via Edit menu/options well on touch. Verify: mise exec -- bun test src/ui/ && mise exec -- task device:check -- api
  Evidence: ran 0800e469fda2: sh -c 'mise exec -- bun test src/ui/ && mise exec -- task device:check -- api'
- [x] Shape supports an optional forward-compatible group?: string field (preserved in archives with ID remapping on import/paste/duplicate); Edit -> Group (Ctrl+G) and Edit -> Ungroup (Ctrl+Shift+G) group/ungroup selections with double-click drill-in; LLM surfaces (src/agent/tools.ts JSON schemas/descriptions/EXAMPLES, src/agent/ops.ts, src/agent/describe.ts, window.paint/WebMCP, painternet CLI inspect --group / apply and MCP, public/llms.txt) expose group on add/connect/patch and get_board filtering; SPEC.md documents modifiers, context menu, and grouping. Verify: mise exec -- bun test src/doc.test.ts src/archive.test.ts src/tools/ src/agent/agent.test.ts src/ui/agent.test.ts && mise exec -- task agent:test && rg -n 'group|Group' SPEC.md public/llms.txt
  Evidence: ran 0800e469fda2: sh -c 'mise exec -- bun test src/doc.test.ts src/archive.test.ts src/tools/ src/agent/agent.test.ts src/ui/agent.test.ts && mise exec -- task agent:test && rg -n '\''group|Group'\'' SPEC.md public/llms.txt'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 0800e469fda2: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed ee99c4ab49a8: AC 1-3 each recorded 'ran ee99c4a: <verify command>' evidence
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 0800e469fda2: sh -c '! git diff main...HEAD -- '\''*.test.ts'\'' | grep -E '\''^-[[:space:]]*(test|describe|it|expect)\(|\.(skip|todo|only)\(|^-.*expect\('\'''
