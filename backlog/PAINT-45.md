---
id: PAINT-45
title: Ephemeral relay presence for headless agents
status: draft
labels: [relay, sync, ui]
blocked_by: [PAINT-44]
created: 2026-12-26T22:19:56Z
updated: 2026-12-26T22:19:56Z
---

Optional follow-up so headless agents collaborating over the encrypted relay appear in the browser's People list with a name/color identity and can show low-frequency cursor or status bubbles without WebRTC and without persisting presence to SQLite.

### Design
- **Relay (`relay/src/index.ts`):** add an unpersisted `ephemeral` WebSocket frame (`{ type: "ephemeral", blob }`) forwarded to the room's other open sockets without writing to SQLite, advancing `seq`, or counting against `MAX_ROOM`. Enforce a strict payload ceiling (e.g. <= 4 KB) and a tight per-socket ephemeral rate limit (e.g. <= 2 msg/s) to stay well within Cloudflare free-plan Durable Object request budgets.
- **Client encryption & presence merge (`src/sync/relay.ts`, `src/sync/presence.ts`):** seal ephemeral presence payloads (`{ id, name, color, cursor?, view?, chat? }`) under the room's existing AES-256-GCM key so the relay stays zero-knowledge. Merge relay-forwarded peers into `Presence` with inactivity/disconnect cleanup and deduplicate peers already present over P2P.
- **Headless adapter (`packages/agent/`):** expose an optional `set_presence` MCP tool and CLI identity options (`--name`, `--color`) so collaborating agents identify themselves and indicate where on the canvas they are working.

## Acceptance criteria

- [ ] Relay Worker forwards ephemeral frames to other sockets in the same room without writing to SQLite, advancing seq, or changing MAX_ROOM byte accounting, while enforcing strict payload size and per-socket rate limits. Verify: Vitest tests in relay/test/relay.test.ts.
- [ ] Browser Presence decrypts and renders relay-forwarded agent identities, cursors, and status/chat bubbles in the People list and overlay, expires silent or disconnected peers cleanly, and deduplicates against P2P peers. Verify: unit tests in src/sync/presence.test.ts and src/sync/relay.test.ts.
- [ ] Headless MCP server exposes set_presence (name, color, cursor, chat) and Playwright + local relay verification confirms a headless agent appears in a live browser tab's People list and overlay while editing, with task ci passing cleanly. Verify: integration test and task ci.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
