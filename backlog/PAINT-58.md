---
id: PAINT-58
title: Shape locking (locked field, Select/Eraser immunity, and agent support)
status: done
labels: [tools, ui, sync]
created: 2026-12-27T03:22:30Z
updated: 2026-12-27T03:58:26Z
---

Add soft shape locking (`locked?: true`) so template scaffolding (columns, frames, headers, diagram containers) cannot be accidentally dragged or erased while collaborating on a board, and expose locking across every LLM/agent surface.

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

4. Full LLM & agent interface (`src/agent/ops.ts`, `src/agent/tools.ts`, `src/agent/describe.ts`, `src/ui/agent.ts`, `packages/agent/src/cli.ts`, `packages/agent/src/mcp.ts`, `public/llms.txt`, `SPEC.md`):
   - Because `window.paint`, WebMCP (`document.modelContext`), `painternet` CLI, and `painternet mcp` all adapt `TOOLS` and `callTool` from `src/agent/tools.ts`, expose locking at the core layer so all four surfaces stay in sync:
     - `src/agent/ops.ts`: add `"locked"` to every shape type in `ADD_FIELDS` and `PATCH_FIELDS` (including `fill` and `image` in `PATCH_FIELDS`), plus optional `locked` on `connect`. In `parseField()`, accept boolean `true`/`false` (storing `true` or removing the key when `false`/`null`). `locked` protects interactive canvas gestures; agents can inspect `locked: true` and lock/unlock or patch shapes directly via `apply_ops`.
     - `src/agent/tools.ts`: update JSON schemas for `apply_ops` (`add.shape`, `connect`, and `patch.set` allowing `boolean | null`), update `get_board` schema with optional `locked?: boolean` filter, update tool descriptions, and include `locked: true` in a worked example in `EXAMPLES`.
     - `src/agent/describe.ts`: expose `locked: true` on shapes returned by `describeShape` and filter by optional `locked?: boolean` in `describeBoard`.
     - `packages/agent/src/cli.ts`: add `--locked` / `--unlocked` (or `--locked true|false`) flag to `painternet inspect` forwarding to `get_board`.
     - `src/ui/agent.ts`: ensure `set_selection` works cleanly when selecting locked shapes (keeping them in the non-draggable locked state).
     - `public/llms.txt` (also bundled as `painternet --skill`): document `locked` in the `apply` ops schema, `inspect` filter, and best practices (lock template containers/columns/headers/frames; prefer outline-only rects with `fill` omitted when the interior matches the canvas background).
     - Document `locked` and Edit → Lock / Unlock all in `SPEC.md`.

### Verification

- Unit tests in `src/doc.test.ts`, `src/archive.test.ts`, `src/tools/tools.test.ts`, `src/agent/agent.test.ts`, `src/ui/agent.test.ts`, and `packages/agent/` (`task agent:test`) covering schema validation, archive round-trips, marquee-over-locked-shape, tap-to-inspect-and-unlock, eraser immunity, `apply_ops`/`get_board` JSON schema + filters, `window.paint`/WebMCP, and `painternet` CLI/MCP.
- Browser verification via `task device:check` confirming dragging over a locked filled rect creates a marquee instead of moving it, and unlocking restores drag.

## Acceptance criteria

- [x] Shape supports an optional forward-compatible locked?: true field in src/doc.ts (stored only when true, validated strictly on read, preserved through .paint.svg/.paint.json archives and get_board). Verify: mise exec -- bun test src/doc.test.ts src/archive.test.ts src/agent/agent.test.ts
  Evidence: ran 969a4b325b6d: mise exec -- bun test src/doc.test.ts src/archive.test.ts src/agent/agent.test.ts
- [x] Locked shapes are ignored by Eraser (tap and drag), marquee selection, and Select all; dragging from a locked shape in Select starts a marquee selection instead of moving it, while tapping a locked shape selects it in a non-draggable locked state that can be unlocked via Ctrl+Shift+L, Edit -> Unlock, or the Select options button (and Edit -> Unlock all unlocks all locked shapes). Verify: mise exec -- bun test src/tools/ && mise exec -- task device:check -- api
  Evidence: ran 969a4b325b6d: sh -c 'mise exec -- bun test src/tools/ && mise exec -- task device:check -- api'
- [x] LLM surfaces (src/agent/tools.ts JSON schemas/descriptions/EXAMPLES, src/agent/ops.ts, src/agent/describe.ts, window.paint/WebMCP, painternet CLI inspect/apply and MCP) expose locked on add/connect/patch and get_board filtering, public/llms.txt (and painternet --skill) documents locking template scaffolding and avoiding redundant background fills, and SPEC.md documents shape locking. Verify: mise exec -- bun test src/agent/agent.test.ts src/ui/agent.test.ts && mise exec -- task agent:test && rg -n 'locked' SPEC.md public/llms.txt
  Evidence: ran 969a4b325b6d: sh -c 'mise exec -- bun test src/agent/agent.test.ts src/ui/agent.test.ts && mise exec -- task agent:test && rg -n '\''locked'\'' SPEC.md public/llms.txt'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 969a4b325b6d: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed 969a4b325b6d: AC 1-3 re-recorded with ran-command evidence on rebased 969a4b3
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed fd0b27ca0d70: git diff HEAD~1 on tests: only additions; cli.test length check replaced by a stricter per-shape locked assertion; archive fixture rect gains locked:true; no skips
