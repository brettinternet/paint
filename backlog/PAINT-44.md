---
id: PAINT-44
title: Headless agent CLI and MCP server over encrypted relay
status: todo
labels: [relay, sync, tools]
blocked_by: [PAINT-42]
created: 2026-12-26T22:19:56Z
updated: 2026-12-26T22:19:56Z
---

Enable coding and general agents to act as independent actors on private `paint` rooms without a browser or WebRTC, talking directly to the existing end-to-end encrypted Cloudflare relay (`wss://brett.cloud/paint-relay`). Preserves zero-knowledge relay security: the room ID never leaves the client, and the relay continues to see only HKDF-derived room names and AES-256-GCM ciphertext.

### Design
- **Relay non-browser WebSocket access (`relay/src/index.ts`):** allow `/room/<name>` WebSocket upgrades with an *absent* `Origin` header (standard for non-browser CLI/server WebSocket clients) while continuing to reject requests with a mismatched `Origin` (`403`) so third-party websites cannot piggyback on the relay from browsers. Keep `/turn` restricted to allowed browser origins, and preserve all existing per-socket rate limits, `MAX_SOCKETS`, `MAX_BLOB`, and `MAX_ROOM` ceilings.
- **Relay client lifecycle (`src/sync/relay.ts`):** add awaitable initial-sync completion (`ready`) and `flush()` to `openRelay()` so short-lived CLI/MCP commands reliably replay `hello` entries, push one merged encrypted update, wait for relay `ack`, and close cleanly without losing writes or inflating Cloudflare SQLite row counts.
- **Publishable workspace package (`packages/agent/`):** zero-DOM Bun/Node package exposing:
  - **CLI (`paint`):** `new` (generates a 256-bit room ID, applies optional initial ops, outputs `https://brett.cloud/paint/#room=<id>`), `inspect <room>`, `apply <room>` (JSON ops via flag or stdin), `render <room> --format png|svg --out <path>`, `import <room> <file>`, `export <room> --out <path>`, and `watch <room>` (streams remote change summaries as JSONL). Accepts full room URLs or raw room IDs; configurable via `PAINT_RELAY_URL` (default `wss://brett.cloud/paint-relay`). Never logs secret room IDs to stderr/diagnostics.
  - **MCP stdio server (`paint mcp`):** exposes the canonical `src/agent/` tools (`get_board`, `render_board` returning MCP `image` content blocks for PNG or text for SVG, `apply_ops`, `import_archive`, `export_archive`) plus `create_room` and `wait_for_change`. Reuses open relay connections per room across calls with idle teardown.
  - Rejects `#room=public` with a clear error explaining that the public lobby is P2P-only and does not use the relay.
- **Spec update:** document headless agent access and the relay non-browser origin rule in `SPEC.md`.

## Acceptance criteria

- [ ] Relay Worker (relay/src/index.ts) accepts /room/<name> WebSocket upgrades with no Origin header, continues rejecting foreign Origin headers with 403, keeps /turn restricted to allowed browser origins, and enforces existing rate/size/socket limits. Verify: Vitest tests in relay/test/relay.test.ts and relay/test/turn.test.ts.
- [ ] openRelay() in src/sync/relay.ts exposes awaitable initial-sync completion and flush() so batched edits wait for relay ack before disconnecting without dropping updates or writing redundant SQLite rows. Verify: unit tests in src/sync/relay.test.ts.
- [ ] Workspace package (packages/agent/) provides both the paint CLI (new, inspect, apply, render, import, export, watch) and paint mcp stdio server built on src/agent/ and openRelay(), rejecting #room=public clearly and returning MCP image content blocks for PNG renders. Verify: automated CLI and MCP stdio protocol tests against a local relay.
- [ ] End-to-end integration test confirms a headless agent creating and editing a room through the local relay syncs live into a Chromium paint tab with identical shapes (and vice versa), SPEC.md is updated, and task ci passes cleanly. Verify: Playwright + local relay integration test and task ci.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
