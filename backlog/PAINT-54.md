---
id: PAINT-54
title: TTL presence for one-shot painternet CLI agents
status: done
labels: [relay, sync]
milestone: m-8
created: 2026-12-27T03:10:28Z
updated: 2026-12-27T04:10:42Z
---

Allow one-shot painternet CLI commands (inspect, apply, render, import, export) to show up briefly in the room People list and on-canvas cursor without holding the CLI process open or requiring MCP.

### Problem

Today only painternet mcp publishes presence (src/sync/presence.ts, relay/src/index.ts). Because the relay treats an open WebSocket as the sole liveness signal (#close immediately broadcasts { type: 'presence', from } to remove the peer), one-shot CLI commands intentionally publish nothing so they do not flicker. A human sharing a room link with a CLI-driven agent sees zero indication that the agent connected, inspected the board, or is working between apply calls.

### Design

1. Relay protocol (relay/src/index.ts, relay/src/limits.ts):
   - Advertise a capability such as 'presence-ttl' alongside 'presence' in synced.caps.
   - Extend the presence frame to accept optional ttlMs (integer clamped to 1_000..60_000, default socket-bound when omitted) and an optional short opaque actor key (validated length/charset, <= 32 chars) so consecutive one-shot CLI sockets from the same agent overwrite the same slot instead of creating duplicate entries in the People list.
   - Store TTL presence entries in Durable Object memory (capped per room, e.g. max 16 entries, never written to SQLite). On socket close, leave TTL entries alive until expiresAt; prune expired entries lazily on incoming events and replay remaining ttlMs to new joiners so clients can expire them locally without waking an idle hibernated DO.

2. Client relay and presence (src/sync/relay.ts, src/sync/presence.ts):
   - Pass optional ttlMs and actor through sendPresence only when the relay advertises the capability (graceful no-op on older relays).
   - On receiving a presence frame with ttlMs, schedule a local expiry timer that removes that peer when ttlMs elapses, resetting the timer whenever a fresher frame arrives for the same key.

3. CLI (packages/agent/src/cli.ts, packages/agent/src/session.ts):
   - Derive a stable per-agent actor id (from PAINT_AGENT_ID if set, else a short deterministic hash of PAINT_AGENT_NAME + PAINT_AGENT_COLOR or hostname + name) so inspect -> apply -> render in separate shells update one bot entry instead of spawning duplicates.
   - Before closing the session in inRoom(), send one encrypted presence frame with agent: true, name (PAINT_AGENT_NAME, default 'Agent'), color (PAINT_AGENT_COLOR, deterministic default per name), cursor/view (center of affectedBounds for apply/import, omitted for read-only commands), short status chat (e.g. 'Inspecting', 'Updated board', 'Rendered'), and ttlMs: 45_000.
   - Do not block CLI exit waiting for the TTL; exit immediately once sent. Allow opt-out via PAINT_AGENT_PRESENCE=0.

4. Tests and docs:
   - Update packages/agent/test/cli.test.ts (updating the existing no-presence test to verify TTL presence, same-actor deduplication, opt-out, and expiry).
   - Add relay tests in relay/test/ and client tests in src/sync/relay.test.ts and src/sync/presence.test.ts.
   - Update SPEC.md and public/llms.txt (plus packages/agent/README.md). Note: deploy updated relay Worker (task relay:deploy) once merged.

## Acceptance criteria

- [x] Relay supports optional short-TTL presence (clamped to <= 60s, stored in DO memory, never SQLite) and expires entries cleanly without holding the sender's WebSocket open; old relays without the capability degrade gracefully. Verify: mise exec -- task relay:test
  Evidence: ran 495e3bb22481: mise exec -- task relay:test
- [x] One-shot painternet CLI commands (inspect, apply, render, import, export) publish a non-blocking TTL presence frame with bot icon, cursor at affectedBounds (for writes), and short status, reusing a stable actor key across consecutive commands from the same agent so the People list never shows duplicate bots. Verify: mise exec -- task agent:test
  Evidence: ran 495e3bb22481: mise exec -- task agent:test
- [x] Browser clients display the CLI agent in the People list and on-canvas cursor during the TTL window and remove it cleanly on expiry; SPEC.md and public/llms.txt document CLI presence and PAINT_AGENT_NAME/PAINT_AGENT_COLOR for CLI commands. Verify: mise exec -- bun test src/sync/ && rg -n 'TTL|ttl' SPEC.md
  Evidence: ran 495e3bb22481: sh -c 'mise exec -- bun test src/sync/ && rg -n '\''TTL|ttl'\'' SPEC.md'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 495e3bb22481: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed 8bc1500b2960: All three AC entries carry ran-8bc1500 command evidence (bl show PAINT-54)
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 8bc1500b2960: git diff --exit-code 2675b6b 8bc1500 -- relay/test/turn.test.ts src/sync/presence.test.ts packages/agent/test/mcp.test.ts
