---
id: PAINT-43
title: In-browser agent surface (window.paint API and WebMCP)
status: todo
labels: [ui, tools]
blocked_by: [PAINT-42]
created: 2026-12-26T22:19:56Z
updated: 2026-12-26T22:19:56Z
---

Expose a versioned, production in-page agent surface so browser-attached agents (WebMCP-capable browsers, Playwright, Chrome DevTools MCP, browser extensions) can act on the user's behalf inside the active tab — sharing the user's active room (including `#room=public` and pure-P2P/offline rooms), camera viewport, selection, and single-step undo stack.

### Design
- **Stable `window.paint` API (`v: 1`):** expose a clean production facade backed by `src/agent/`:
  - Shared board ops: `getBoard`, `renderBoard` (returning PNG bytes/data URL or SVG string), `applyOps`, `importArchive`, `exportArchive`.
  - User-session context ops: `getView` (camera `{ x, y, zoom }` and visible world bounds), `setView` (pan/zoom or fit `"all"` / `"selection"` / shape IDs), `getSelection`, `setSelection`, `undo`, `redo`.
  - Keep dev-only debug hooks (`killConnections`, raw `renderer`, `presence`, etc.) strictly gated behind `import.meta.env.DEV` so they do not leak into the stable production contract.
- **Progressive-enhancement WebMCP (`navigator.modelContext`):** feature-detect `navigator.modelContext` on boot and register the canonical tool definitions from `src/agent/` plus viewport/selection tools, routing invocations to the active room cleanly across hash room switches. Zero runtime overhead or errors when `navigator.modelContext` is absent.
- **Undo safety & feedback:** every mutating invocation commits as one local `doc.batch()` undo step so a single `Ctrl+Z` reverts an agent turn, enforces public-lobby caps/background lock automatically via `PaintDoc`, and shows a concise status-bar message when an agent mutates the board.
- **Spec update:** document the in-browser agent surface in `SPEC.md`.

## Acceptance criteria

- [ ] Production builds expose a versioned window.paint API (v: 1) supporting getBoard, renderBoard, applyOps, getView, setView, getSelection, setSelection, undo, redo, importArchive, and exportArchive across private rooms, #room=public, and offline/pure-P2P sessions without leaking dev-only internals. Verify: unit tests and Playwright production-build check.
- [ ] When navigator.modelContext is present, the app registers the canonical tools from src/agent/ plus view/selection tools and routes calls to the active room across hash room switches; when absent, startup succeeds with zero errors. Verify: unit tests with a mocked navigator.modelContext and room-switch test.
- [ ] Every mutating agent call commits as one local doc.batch() undo step (reversible with a single Ctrl+Z / edit.undo), respects #room=public bounds/background lock, and displays a concise status-bar confirmation. Verify: Playwright browser verification drawing a multi-shape diagram, inspecting renderBoard PNG output, and verifying single-step undo.
- [ ] SPEC.md documents the in-browser agent surface and task ci passes cleanly. Verify: git diff SPEC.md and task ci.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
