---
id: PAINT-42
title: Agent scene operations and board inspection core
status: todo
labels: [tools, export]
created: 2026-12-26T22:19:56Z
updated: 2026-12-26T22:19:56Z
---

Build a pure, DOM-free ergonomic board inspection, atomic batch editing, and snapshot rendering core (`src/agent/`) over `PaintDoc`, `src/raster/png.ts`, and `src/archive.ts`. This serves as the single source of truth reused by both the in-browser agent surface and the headless CLI/MCP adapter.

### Design
- **Palette & color resolution:** accept either canonical palette color names (from `src/palette.ts`, case-insensitive) or integer palette indices `0..15`; expose the full palette legend in board inspection output so agents never guess indices.
- **Board inspection (`describeBoard`):** return room metadata (background index + name, palette legend, shape count, union content bounds `{ x0, y0, x1, y1 } | null`) and shapes in stacking order (`z` ascending) with per-shape computed bounds from `shapeBounds()`. Support optional `bounds` intersection filtering and `detail: "summary" | "full"` (summary omits dense `points` / `spans` / `image` payloads).
- **Atomic batch mutations (`applyOps`):** execute a list of operations in a single `doc.batch()` transaction (one local undo step and one merged Yjs update for relay efficiency):
  - `add`: create any supported shape using named or indexed colors, with optional local `ref` string for referencing within the same batch.
  - `connect`: ergonomic diagram helper that creates a `line` (with optional `arrow: "end" | "both"`) whose endpoints automatically snap to the bounding-box edges of two target shapes (by existing shape ID or earlier batch `ref`).
  - `patch`: move, restyle, edit text, or reorder (`z`, `bringToFront`, `sendToBack`).
  - `remove`: delete shape IDs.
  - `set_background`: update canvas background color (rejected cleanly when `!doc.canSetBackground()`, such as in `#room=public`).
  - Pre-validate every op against `validateShape` / document bounds before mutating so any invalid op rejects the entire batch with a clear error and zero document changes. Return `{ ok, results, affectedBounds }` with created/updated `{ id, ref?, bounds }`.
- **Snapshot rendering (`renderBoard`):** render the full board or a cropped world-pixel `bounds` region to an indexed PNG (`rasterizeShapes` + `encodePng`, respecting canvas background and `MAX_EXPORT_PIXELS`) or lossless `.paint.svg` (`encodeArchiveSvg`). Note: headless PNG uses the software rasterizer (smooth fonts/OS emoji degrade to bitmap metrics); `.paint.svg` preserves all 8 shape types losslessly.
- **Canonical tool schemas:** export JSON-Schema tool definitions (names, descriptions, input schemas) and archive import/export helpers (`decodeArchive` / `encodeArchiveSvg` / `encodeArchiveJson`) so browser WebMCP and headless MCP never drift apart.

## Acceptance criteria

- [ ] describeBoard returns room metadata (background index/name, palette legend, shape count, union bounds) and shapes in stacking order with per-shape computed bounds, supporting bounds filtering and summary/full modes. Verify: unit tests in src/agent/agent.test.ts.
- [ ] applyOps executes add, connect (auto-snapping endpoints to target box edges across existing IDs and same-batch refs), patch (including bringToFront/sendToBack), remove, and set_background atomically in one doc.batch() transaction (single undo step), accepting named palette colors and indices 0..15, and rejects invalid batches with zero document mutations. Verify: unit tests in src/agent/agent.test.ts.
- [ ] renderBoard produces valid indexed PNGs for full boards and cropped world-pixel regions (respecting canvas background and MAX_EXPORT_PIXELS) as well as lossless .paint.svg archives, with zero DOM dependencies. Verify: unit tests in src/agent/agent.test.ts.
- [ ] Canonical JSON-Schema tool definitions and archive import/export helpers are exported from src/agent/ for reuse by both browser and headless adapters, and task ci passes cleanly. Verify: unit tests and task ci.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
