---
id: PAINT-40
title: Vector document archiving (.paint.svg save, open, and import)
status: todo
labels: [export, ui]
created: 2026-12-26T17:46:28Z
updated: 2026-12-26T17:46:28Z
---

Support lossless vector archiving and restoration via self-contained `.paint.svg` files (and plain `.paint.json` on upload), closing the persistence gap left by 30-day relay expiry and local IndexedDB pruning.

### Format
- **`.paint.svg` (default export):** standards-compliant SVG viewable in browsers, Quick Look, GitHub, and external vector editors, with the lossless document JSON embedded inside `<metadata><paint:doc xmlns:paint="https://brett.cloud/paint/v1"><![CDATA[...]]></paint:doc></metadata>` (safely splitting any `]]>` sequences).
- **JSON payload (`{ v: 1, shapes }`):** schema version matching `SCHEMA_VERSION` in `src/doc.ts`, shapes in stacking order (`z` ascending). Only `fill.spans` (`Uint8Array`) needs base64 encoding; all other fields are JSON-native. Omits Yjs CRDT history/tombstones and shape IDs so archives stay small, versioned, and re-importable cleanly across rooms.
- **Visual SVG layer:** semantic vector primitives with `shape-rendering="crispEdges"`, `viewBox` matching `exportBounds(shapes)` (8 px margin) and white background rect:
  - `rect` / `ellipse` → `<rect>` / `<ellipse>` with palette stroke/fill and stroke-width.
  - `line` → `<line>` / `<polyline>` plus filled `<polygon>` arrowheads matching `arrowHeads()`.
  - `path` (pencil/brush) → `<polyline>` (or single-point `<rect>` dot) sized from tip width.
  - `path` (spray) → compact `<path>` of deterministic 1×1 dots from the existing spray PRNG.
  - `fill` → compact `<path>` built from `decodeSpans()` with vertically merged horizontal runs.
  - `text` / sticky note → monospace `<text>`/`<tspan>` lines (plus shadow and card `<rect>` from `noteLayout()` for notes).
  - `sticker` → frame 0 emitted as merged pixel-run `<path>` elements per palette color.
  - No 16M-pixel ceiling: scales cleanly to 5,000+ shape boards.
- **Upload formats:** parser accepts both `.paint.svg` (reads `<metadata>` payload) and raw `.paint.json`.

### Commands & Upload Semantics
- **File → Save as SVG (`Ctrl+S`):** exports the current selection when non-empty, else all shapes, as `paint-YYYY-MM-DD.paint.svg`.
- **File → Open… (`Ctrl+O`):** opens a `.paint.svg` or `.paint.json`. Loads at original coordinates and fits the camera—into the current room if empty, or into a fresh room (`newRoom()`) if the current room already has shapes so collaborative boards are never clobbered.
- **File → Import… & canvas drag-and-drop:** inserts archived shapes into the current room, centered on the viewport (or drop point) with fresh UUIDs and `z > maxZ()` in one `doc.batch()` transaction (single Undo step), and selects the imported shapes for immediate repositioning.

### Safety & Validation
- Cap uploaded file size (16 MB). Never mount uploaded SVG into the live DOM (XSS): parse XML with `DOMParser("image/svg+xml")` (or a pure XML/DOM-free extractor in tests) and read only the namespaced `<paint:doc>` text payload.
- Validate schema version and every shape against `src/doc.ts` bounds (`SHAPE_TYPES`, finite coordinates, `MAX_POINTS`, `MAX_TEXT`, `MAX_EXTENT`, `FILL_WINDOW`, valid base64 `spans` decodable by `decodeSpans`, palette indices 0–15). Reject malformed or non-Paint SVGs with a clear status message without modifying the document.
- Public lobby (`#room=public`) continues to enforce its 2,000-shape cap and bounds automatically via `PaintDoc` limits.

### Spec Update
- Update `SPEC.md` to remove `SVG export` from "Not in scope" and document `.paint.svg` archiving, Open, and Import.

## Acceptance criteria

- [ ] All 7 shape types (path pencil/brush/spray, line with/without arrows, rect, ellipse, text/note with ]]> edge case, fill with RLE spans, sticker) serialize to .paint.svg and round-trip losslessly (including .paint.json import), preserving stacking order and all shape attributes. Verify: unit tests in src/archive.test.ts.
- [ ] Exported .paint.svg is valid standalone SVG with viewBox, crispEdges, palette colors, semantic primitives for vector shapes, merged-run paths for fills/stickers, and scales past PNG's 16M-pixel limit without failing. Verify: unit tests inspecting emitted SVG structure and a large-extent board export.
- [ ] Upload parser rejects non-Paint SVGs, malformed XML/JSON, unsupported schema versions, oversized files, invalid base64/corrupt spans, and out-of-bounds shapes without throwing or mutating the document, and never injects uploaded SVG into the live DOM. Verify: unit tests in src/archive.test.ts.
- [ ] File → Save as SVG (Ctrl+S) downloads .paint.svg (selection-scoped when shapes are selected), File → Open… (Ctrl+O) loads into an empty room or opens a fresh room when non-empty and fits the camera, and File → Import… / canvas drag-and-drop inserts shapes with fresh IDs on top as a single undoable batch and selects them. Verify: unit tests plus browser verification.
- [ ] SPEC.md is updated to reflect .paint.svg vector archiving and remove SVG export from Not in scope, and task ci passes cleanly. Verify: git diff SPEC.md and task ci.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
