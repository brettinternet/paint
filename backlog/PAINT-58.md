---
id: PAINT-58
title: Shape locking (locked field, Select/Eraser immunity, and agent support)
status: todo
labels: [tools, ui, sync]
created: 2026-12-27T03:22:30Z
updated: 2026-12-27T03:22:30Z
---

Add soft shape locking (`locked?: true`) so template scaffolding (columns, frames, headers, diagram containers) cannot be accidentally dragged or erased while collaborating on a board.

### Problem

On structured boards (such as a sprint retrospective or kanban layout), large background rectangles (especially filled ones) sit behind sticky notes and strokes. Clicking 1 px outside a note, trying to drag a marquee inside a column, or swiping the eraser immediately grabs or deletes the background box. Soft shape locking—standard in Excalidraw, Miro, FigJam, and Lucid—eliminates accidental layout moves while keeping rooms zero-friction and peer-editable.

### Design

1. Document schema & archives (`src/doc.ts`, `src/archive.ts`):
   - Add optional `locked?: true` to `Shape` and include `"locked"` in `SHAPE_KEYS` and `ShapePatch`.
   - Normalize on write: store literal `true` when locked, delete the key when `false` or `undefined` so unlocked shapes take zero extra bytes.
   - Validate strictly on read (`validateShape` / `PaintDoc.read`): accept only `locked === true` (ignore/drop invalid values; stay forward-compatible).
   - Preserve `locked: true` through `.paint.svg` metadata and `.paint.json` archive round-trips (`encodeArchiveShape` / `decodeArchive`).

2. Select tool & commands (`src/tools/select.ts`, `src/render/renderer.ts`, `src/ui/status.ts`):
   - Follow the Excalidraw interaction model so locking works identically on desktop and touch without extra chrome:
     - **Drag starting on a locked shape** (when no unlocked shape is above it) starts a **marquee selection** instead of moving the locked shape.
     - **Marquee selection** and **Select all** (`Ctrl+A`) skip locked shapes.
     - **Single tap (no drag) on a locked shape** (when no unlocked shape is above it) selects that locked shape in a **non-draggable locked state**: draw a distinct subtle locked outline (e.g., muted gray dashed border or small corner padlock glyph on the overlay), disable Move / Delete / Cut / Nudge / Duplicate-in-place / double-click text edit on locked shapes, and show a concise status-bar hint (`Locked — press Ctrl+Shift+L or click Unlock to edit`).
   - Register commands:
     - `edit.lock` (shortcut `Ctrl+Shift+L`, in Edit menu and Select's `actions` array with a 16x16 pixel padlock icon): locks an unlocked selection or unlocks a selected locked shape in one undoable batch.
     - `edit.unlock-all` ("Unlock all", in Edit menu, enabled whenever `doc.shapes().some((s) => s.locked)`): unlocks every locked shape on the board in one undoable batch.

3. Eraser immunity (`src/tools/eraser.ts`):
   - Skip shapes with `shape.locked === true` in both tap and drag sweeps so the eraser never hides or deletes locked layout shapes.

4. Agent core & guidance (`src/agent/ops.ts`, `src/agent/describe.ts`, `public/llms.txt`, `SPEC.md`):
   - Allow `locked?: boolean` on `add` (all shape types) and `patch` (all shape types; `locked: false` removes the key).
   - Include `locked: true` in `get_board` shape summaries when set.
   - Update `public/llms.txt` (and any skill docs in `packages/agent/`) to advise agents to set `locked: true` on template containers, columns, headers, and frames, and to prefer outline-only rects (`fill` omitted) when the interior matches the canvas background.
   - Document `locked` and Edit → Lock / Unlock all in `SPEC.md`.

### Verification

- Unit tests in `src/doc.test.ts`, `src/archive.test.ts`, `src/tools/tools.test.ts`, and `src/agent/agent.test.ts` covering schema validation, archive round-trips, marquee-over-locked-shape, tap-to-inspect-and-unlock, eraser immunity, and agent `apply_ops`/`get_board`.
- Browser verification via `task device:check` confirming dragging over a locked filled rect creates a marquee instead of moving it, and unlocking restores drag.

## Acceptance criteria

- [ ] Shape supports an optional forward-compatible locked?: true field in src/doc.ts (stored only when true, validated strictly on read, preserved through .paint.svg/.paint.json archives and get_board). Verify: mise exec -- bun test src/doc.test.ts src/archive.test.ts src/agent/agent.test.ts
- [ ] Locked shapes are ignored by Eraser (tap and drag), marquee selection, and Select all; dragging from a locked shape in Select starts a marquee selection instead of moving it, while tapping a locked shape selects it in a non-draggable locked state that can be unlocked via Ctrl+Shift+L, Edit -> Unlock, or the Select options button (and Edit -> Unlock all unlocks all locked shapes). Verify: mise exec -- bun test src/tools/ && mise exec -- task device:check -- api
- [ ] Agent apply_ops accepts locked: true/false on add and patch, get_board reports locked: true, public/llms.txt documents locking template scaffolding and avoiding redundant background fills, and SPEC.md documents shape locking. Verify: mise exec -- task agent:test && rg -n 'locked' SPEC.md public/llms.txt

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
