---
id: PAINT-60
title: Select and sticky-note ergonomics (hover preview, two-pass hit test, return-to-Select, and note target feel)
status: done
labels: [tools, render, ui, input]
blocked_by: [PAINT-58]
created: 2026-12-27T03:22:30Z
updated: 2026-12-27T04:20:05Z
---

Eliminate blind grabs and awkward tool-switching when placing and rearranging sticky notes and shapes in Select.

### Problem

1. In Select, the cursor is always `default` and there is no hover highlight, so users only discover whether they grabbed a sticky note or a background shape *after* it starts moving.
2. `hitTest` in `src/tools/hit.ts` checks tolerance slop in a single reverse-`z` pass, letting a nearby higher-`z` edge steal a click meant for a shape directly under the pointer; plain `text` shapes also hit-test only on 1 px glyph strokes instead of their text box.
3. Double-clicking a sticky note from Select (`src/tools/text.ts:reopen`) switches to `text` and never switches back to `select` on commit; creating a new sticky note also leaves the user in `text`, causing constant `T` ↔ `V` switching while adding and sorting notes.
4. Single-line sticky notes currently collapse to ~16 world px tall, making them thin, finicky drag targets on desktop and touch.

### Design

1. Two-pass hit testing & plain-text bounds (`src/tools/hit.ts`):
   - In `hitTest(candidates, x, y, radius)`:
     - Pass 1: find the topmost candidate with an exact hit (`radius = 0`).
     - Pass 2 (only if Pass 1 finds nothing and `radius > 0`): fall back to `touches(shape, p, p, radius)` in reverse `z` order.
   - In `rasterize()` (for hit testing): treat plain `text` shapes like `sticker`/`image` (fill their `shapeBounds` rectangle) so clicking anywhere inside a text label grabs it reliably, matching `textTool.textAt`.

2. Hover pipeline & Select hover preview (`src/input/dom.ts`, `src/input/input.ts`, `src/tools/registry.ts`, `src/tools/select.ts`, `src/render/renderer.ts`, `src/ui/cursors.ts`):
   - Forward non-pressed mouse/pen `pointermove` (and `pointerleave`) through `Input` to optional `tool.hover?(event)` / `tool.hoverLeave?()` hooks (do nothing while a gesture or pan is active, and skip touch pointers).
   - In `selectTool`, run `hitTest` on hover and report:
     - Hover target bounds to a distinct lightweight renderer overlay slot (e.g., `renderer.setHover(bounds | undefined)`, drawn in a muted/thin dashed style distinct from the active selection marquee, never dirtying cached tiles). Skip hovering shapes that are already selected.
     - Hover cursor state to `cursors` (`move` when hovering an unlocked shape, `default` over empty canvas or locked shapes).
   - Clear hover outline and cursor on `pointerleave`, pan start, gesture start, or tool switch.

3. Return-to-Select workflow (`src/tools/text.ts`, `src/ui/toolbox.ts`):
   - When `reopen(shape)` is triggered from Select (double-click), record `returnToSelect = true`. On `commit()` or `cancel()`, restore `tool: "select"` with `selection: [shape.id]` (if the shape still exists).
   - Add a compact toggle option in `textTool` (`keepTool` / "Stay in text", default `false` for sticky notes or a general toggle, also toggleable by double-clicking the Text tool button in the toolbox following Excalidraw's tool-lock convention). When creating a new sticky note (`fill !== undefined`) with `keepTool` off, committing a non-empty note switches to `select` and selects the newly created note ID so the user can immediately drag it into position.

4. Sticky-note minimum height & LLM layout docs (`src/raster/text.ts`, `src/agent/tools.ts`, `public/llms.txt`, `SPEC.md`):
   - In `noteLayout()`, enforce a minimum inner content height of 2 text lines (e.g. `Math.max(lines.length, 2) * GLYPH_HEIGHT * scale`, preserving vertical padding and deterministic layout across peers and archives—height is derived, never stored).
   - Update `MANUAL` / `apply_ops` description in `src/agent/tools.ts` and the text/sticky-note geometry section of `public/llms.txt` (which also drives `painternet --skill`) to document the 2-line minimum card height so LLMs spacing stacked sticky notes do not overlap them.
   - Update affected raster/archive/agent tests and document any layout change in `SPEC.md`.

### Verification

- Unit tests in `src/tools/tools.test.ts`, `src/raster/raster.test.ts`, and `src/agent/agent.test.ts` for two-pass hit testing, plain-text box hits, hover state updates, return-to-Select after double-click edit and new sticky note commit, stay-in-tool toggle, and minimum sticky note height.
- Browser check via `task device:check` verifying hover outline, `move` cursor, and post-it create -> drag -> double-click edit -> drag flow.

## Acceptance criteria

- [x] hitTest in src/tools/hit.ts checks exact pixel hits (radius = 0) across all candidates before falling back to tolerance slop, and plain text shapes hit-test by their bounding box (matching textTool.textAt). Verify: mise exec -- bun test src/tools/tools.test.ts
  Evidence: ran b1f5fddae3bc: mise exec -- bun test src/tools/tools.test.ts
- [x] Hovering in Select tool (mouse/pen with no buttons pressed) displays a subtle preview outline around the exact shape under the cursor without dirtying raster tiles and sets the cursor to move over unlocked shapes (default over empty space or locked shapes). Verify: mise exec -- bun test src/render/ src/ui/ && mise exec -- task device:check -- api
  Evidence: ran b1f5fddae3bc: sh -c 'mise exec -- bun test src/render/ src/ui/ && mise exec -- task device:check -- api'
- [x] Double-clicking text or a sticky note from Select always returns to Select (keeping that shape selected) after committing or cancelling; committing a newly created sticky note returns to Select with the new note selected unless Stay in text is toggled; sticky notes enforce a ~2-line minimum card height documented in SPEC.md, src/agent/tools.ts, and public/llms.txt so LLMs space notes accurately. Verify: mise exec -- bun test src/raster/ src/tools/ src/agent/ && mise exec -- task device:check -- api
  Evidence: ran b1f5fddae3bc: sh -c 'mise exec -- bun test src/raster/ src/tools/ src/agent/ && mise exec -- task device:check -- api'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran b1f5fddae3bc: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed e7b5fb49fc73: AC 1-3 each recorded with ran-command evidence on e7b5fb4
- [x] No test was deleted, skipped, or weakened
  Evidence: ran b1f5fddae3bc: sh -c 'test -z "$(git diff --numstat main...HEAD -- "*.test.ts" | awk "\$2 != 0")" && ! git diff main...HEAD -- "*.test.ts" | grep -E "^\+.*[.](skip|only|todo)[(]"'
