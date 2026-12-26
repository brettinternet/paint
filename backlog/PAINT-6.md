---
id: PAINT-6
title: Trystero and Yjs sync provider
status: todo
labels: [sync]
milestone: m-2
blocked_by: [PAINT-5]
rank: b
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T06:28:53Z
---

Sync the document peer to peer with Trystero 0.27 (SPEC "Networking"). Pin the exact Trystero version: 0.27 is a recent rewrite of its API.

- `joinRoom({appId: 'brettinternet/paint'}, roomId)` with the default Nostr strategy. Trystero publishes only SHA-256 topic hashes and encrypts signaling with AES-256-GCM keyed from the room, so the 256-bit room id is what keeps relays out.
- One binary action `sync`: when a peer connects, both sides send a state vector and answer with the missing update; local updates are broadcast as they happen. No `y-protocols` and no `y-webrtc`.
- Anti-entropy: state vectors are re-exchanged with each peer every 30 s, so a dropped message heals itself.
- The Yjs logic sits behind a small transport interface (send, receive, peer joined). Trystero implements it here, an in-memory fake implements it in tests, and the relay implements it in M6.
- Remote updates are applied with a remote origin, so they never enter the local undo stack.
- The networking module loads with a dynamic import after first paint. Drawing never waits on it, and a failure to load or connect leaves the app fully usable.
- Attaches to the room `open` and `close` hooks; closing a room calls `room.leave()` and drops every listener.
- Verification note: tabs in one browser profile share a Trystero user id. Use two browser contexts.

Out of scope: cursors and live strokes, connection status and reconnect, persistence.

## Acceptance criteria

- [ ] Two browser contexts on the same room link converge: shapes drawn, moved, and deleted on either side appear on the other within 1 s. Verify: two automated browser contexts; compare ordered shape lists.
- [ ] A late joiner receives the whole document with no action from existing peers. Verify: draw 50 shapes in context A, then open context B; the lists match.
- [ ] Edits made on both sides while disconnected merge on reconnect with nothing lost, and a deliberately dropped update is repaired by the next state-vector exchange. Verify: `bun test src/sync` with two documents on the in-memory transport, dropping and restoring the link and discarding one message.
- [ ] Remote edits cannot be undone locally. Verify: browser check: A draws, B presses undo, A's shape remains on both.
- [ ] Trystero is absent from the entry chunk, and with the network blocked the app still draws and undoes with no uncaught error. Verify: `bun run build` and inspect `dist/` chunks; block the network in browser tooling and draw.
- [ ] Leaving a room closes its peer connections and relay subscriptions. Verify: switch rooms and confirm the old room's peers see the user leave and no listener fires for the old room.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
