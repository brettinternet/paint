---
id: PAINT-56
title: Remote-edit spatial highlight and status-bar notice
status: done
labels: [ui, render, sync]
milestone: m-8
created: 2026-12-27T03:10:51Z
updated: 2026-12-27T04:02:38Z
---

Give humans immediate visual feedback when a headless agent or remote peer adds or modifies shapes on the board, without adding any persisted data or permanent UI chrome.

### Problem

When a CLI or MCP agent runs apply_ops (or another peer edits off-center), shapes appear or change instantaneously with no visual cue showing what changed or where to look.

### Design

1. Detect live remote batches (src/main.ts, src/doc.ts):
   - Subscribe to doc.onChange for non-local transactions (!local), gated on initial sync completion so existing shapes never flash when opening a room, hydrating from IndexedDB, or finishing initial relay catch-up.
   - Compute the union world bounds of added and changed shapes (for removed shapes, show status-bar count without requiring old bounds).

2. Overlay highlight (src/render/renderer.ts):
   - Render a lightweight ephemeral pulse overlay (a crisp Win98-style dashed/dotted highlight rectangle in Navy/Aqua or the author palette color around the changed union bounds, fading over ~1.5s via requestAnimationFrame).
   - Draw strictly on the live overlay pass (same layer as selection box, live strokes, and cursors) so cached raster tiles are never dirtied or re-rasterized.
   - Coalesce or cap active highlights (e.g. max 6 concurrent pulses) so rapid remote strokes or Public Canvas activity never hurt 60 fps performance.

3. Transient status-bar notice (src/ui/status.ts):
   - Call showMessage() with a concise summary (e.g. 'Agent added 5 shapes' if author info is available from shape by metadata or active relay presence, else 'Added 5 shapes' or 'Background updated').
   - Avoid overwriting more urgent error or room-full notices, and never fire on empty/no-op transactions.

4. Verification:
   - Unit tests for highlight timing/bounds clamping and non-local/post-hydration gating.
   - Extend scripts/device-check.ts (headless leg) to verify a CLI apply triggers the status-bar notice in the open browser tab without console errors.

## Acceptance criteria

- [x] Live remote shape additions and edits briefly highlight the union bounding box of changed shapes on the canvas overlay (~1.5s fade) without dirtying cached raster tiles, and never fire for local edits or initial room sync. Verify: mise exec -- bun test src/render/ src/ui/
  Evidence: ran 661e896153c8: mise exec -- bun test src/render/ src/ui/
- [x] Live remote batches show a concise transient status-bar message via showMessage (e.g. 'Added 5 shapes', or '<Name> added 5 shapes' when author metadata is present) and do not fire on initial hydration. Verify: mise exec -- task device:check -- headless
  Evidence: ran 661e896153c8: mise exec -- task device:check -- headless
- [x] SPEC.md documents remote-edit feedback. Verify: rg -n 'highlight|remote' SPEC.md
  Evidence: ran 661e896153c8: rg -n 'highlight|remote' SPEC.md

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 661e896153c8: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed b76da62a60a2: AC 1-3 each record a ran b76da62 command
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed b76da62a60a2: git diff main..b76da62 only adds assertions/tests (activity.test.ts, renderer.test.ts) and extends device-check headless leg; nothing removed or skipped
