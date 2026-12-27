---
id: PAINT-59
title: Intent-aware Eraser (drag threshold, occlusion and background shielding, and pending-erase preview)
status: done
labels: [tools, render, ui]
blocked_by: [PAINT-58]
created: 2026-12-27T03:22:30Z
updated: 2026-12-27T04:25:50Z
---

Make the Eraser tool anticipate user intent when erasing objects stacked on top of other objects (such as sticky notes or strokes sitting over a column box or filled container) instead of accidentally deleting background shapes behind them.

### Problem

In `src/tools/eraser.ts` today:
1. Any `move` event—even a 1 px mouse tremor during a click—sets `g.dragged = true` and immediately runs `sweep(g, g.last, g.last, false)`, erasing **every** shape stacked at the press point instead of only the topmost one.
2. During a drag, `sweep` filters out already-hidden shapes and deletes every layer along the stroke, so scrubbing over a sticky note or sweeping across two notes inside an unlocked filled column rectangle immediately punches through and deletes the entire column rectangle behind them.
3. Shapes vanish completely mid-stroke with no distinction between "what I meant to erase" and "background collateral", and there is no hover preview before pressing.

### Design

1. Tap-vs-drag threshold (`src/tools/eraser.ts`):
   - Track `start: Point` and `threshold = HIT_TOLERANCE[event.pointer] / host.zoom()` (matching `select.ts`).
   - Do not enter drag mode until pointer travel reaches `threshold`. A tap with slight jitter erases strictly the single topmost unlocked shape under the pointer.

2. Occlusion & background-at-press shielding (`src/tools/eraser.ts`):
   - Always ignore `shape.locked === true`.
   - **Pre-stroke occlusion (no punch-through):** While dragging, evaluate topmost hit-testing against the **pre-stroke** unlocked candidates (do not remove `pending` shapes from occlusion checks). Scrubbing back and forth over a foreground sticky note or doodle marks that note for deletion once and never punches through to the shape directly behind it during the same gesture.
   - **Background-at-press shielding:** At `down`, if a topmost unlocked shape `S` is hit, collect all other unlocked shapes touching the press point with `z < S.z` into `shielded: Set<string>` for the life of this gesture. While dragging, skip any shape in `shielded` so sweeping across multiple sibling post-its inside an unlocked filled column box will not delete the column box when crossing the narrow gaps between notes.
   - **Predictable escape:** If the user starts the eraser press directly on an exposed region of the background box (where the box *is* the topmost hit), `shielded` does not contain the box, so tapping or dragging erases it immediately as expected.

3. Pending-erase visual preview & hover target (`src/tools/eraser.ts`, `src/render/renderer.ts`, `src/main.ts`):
   - Instead of hiding queued shapes completely via `setHidden` during the gesture, pass pending erase IDs/bounds to the renderer's overlay layer (e.g., `setErasePreview(rects)` or dimmed/red-dashed overlay highlight over queued shapes) so shapes remain visibly ghosted until pointer-up commits the single undoable delete batch. Cancelling (`Esc` or multi-touch pinch arbitration) clears the preview and deletes nothing.
   - When mouse/pen hovers over the canvas in Eraser tool (can share the hover plumbing from Select ergonomics or a small canvas hover callback), draw a subtle preview outline on the topmost unlocked shape that a tap would erase.

### Verification

- Unit tests in `src/tools/tools.test.ts` covering:
  - 1 px jitter during a click erases only the topmost shape, not the filled rect behind it.
  - Dragging back and forth across a note on top of an unlocked filled rect erases only the note, not the rect.
  - Dragging across two sibling notes sitting on top of an unlocked filled rect erases both notes without erasing the underlying rect.
  - Starting an eraser tap or drag on an exposed area of the filled rect erases the rect normally.
  - Cancelling (`cancel()`) restores everything cleanly and commits zero doc mutations.
- Browser check via `task device:check`.

## Acceptance criteria

- [x] Eraser requires pointer travel past the pointer hit tolerance before switching from topmost tap to drag-sweep, so small hand jitter on a click only erases the topmost unlocked shape. Verify: mise exec -- bun test src/tools/tools.test.ts
  Evidence: ran cc99d287ffbb: mise exec -- bun test src/tools/tools.test.ts
- [x] During an eraser drag, pre-stroke occlusion shielding prevents scrubbing across a foreground shape from punching through to shapes directly behind it, and background-at-press shielding protects unlocked underlying shapes that were behind the press-point's topmost shape from being deleted when sweeping across sibling shapes on top of them (while starting directly on an exposed part of that underlying shape erases it normally). Verify: mise exec -- bun test src/tools/tools.test.ts
  Evidence: ran cc99d287ffbb: mise exec -- bun test src/tools/tools.test.ts
- [x] Eraser shows a pending-erase visual preview (ghosted/dimmed or dashed-red overlay rather than abrupt disappearance) until pointer-up so accidental hits are obvious and cancellable with Esc, plus a hover target preview on mouse/pen; SPEC.md documents the eraser behavior. Verify: mise exec -- bun test src/render/ src/tools/ && mise exec -- task device:check -- api && rg -n 'Eraser' SPEC.md
  Evidence: ran cc99d287ffbb: sh -c 'mise exec -- bun test src/render/ src/tools/ && mise exec -- task device:check -- api && rg -n '\''Eraser'\'' SPEC.md'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran cc99d287ffbb: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed cc99d287ffbb: AC 1-3 each record a ran cc99d28 command
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed cc99d287ffbb: git diff main..cc99d28 -- '*.test.ts': no test removed or skipped; two eraser tests renamed for ghost preview with equal-or-stronger assertions; 3 tests added
