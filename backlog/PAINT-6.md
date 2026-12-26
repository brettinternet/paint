---
id: PAINT-6
title: Trystero and Yjs sync provider
status: done
labels: [sync]
milestone: m-2
blocked_by: [PAINT-5]
rank: b
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T09:05:27Z
---

Sync the document peer to peer with Trystero 0.27 (SPEC "Networking"). Pin the exact Trystero version: 0.27 is a recent rewrite of its API.

- `joinRoom({appId: 'brett.cloud/paint'}, roomId)` with the default Nostr strategy. Trystero publishes only SHA-256 topic hashes and encrypts signaling with AES-256-GCM keyed from the room, so the 256-bit room id is what keeps relays out.
- One binary action `sync`: when a peer connects, both sides send a state vector and answer with the missing update; local updates are broadcast as they happen. No `y-protocols` and no `y-webrtc`.
- Anti-entropy: state vectors are re-exchanged with each peer every 30 s, so a dropped message heals itself.
- The Yjs logic sits behind a small transport interface (send, receive, peer joined). Trystero implements it here, an in-memory fake implements it in tests, and the relay implements it in M6.
- Remote updates are applied with a remote origin, so they never enter the local undo stack.
- The networking module loads with a dynamic import after first paint. Drawing never waits on it, and a failure to load or connect leaves the app fully usable.
- Attaches to the room `open` and `close` hooks; closing a room calls `room.leave()` and drops every listener.
- Verification note: tabs in one browser profile share a Trystero user id. Use two browser contexts.

Out of scope: cursors and live strokes, connection status and reconnect, persistence.

## Acceptance criteria

- [x] Two browser contexts on the same room link converge: shapes drawn, moved, and deleted on either side appear on the other within 1 s. Verify: two automated browser contexts; compare ordered shape lists.
  Evidence: claimed eda20066c644: Two separate playwright-cli browser sessions on one #room link: pencil stroke drawn in B, rect add/move/bringToFront and deletes from either side; ordered [id,type,x,y,z] lists identical on both 1 s after each action
- [x] A late joiner receives the whole document with no action from existing peers. Verify: draw 50 shapes in context A, then open context B; the lists match.
  Evidence: claimed eda20066c644: Context A drew 50 shapes in a fresh room, then a new browser session B opened the link: B had 50 shapes within 2 s; md5 of ordered shape lists identical
- [x] Edits made on both sides while disconnected merge on reconnect with nothing lost, and a deliberately dropped update is repaired by the next state-vector exchange. Verify: `bun test src/sync` with two documents on the in-memory transport, dropping and restoring the link and discarding one message.
  Evidence: independent verify @ eda2006: mise exec -- bun test src/sync -> 3 pass, 0 fail (disconnected merge, dropped update healed by 20 ms resync, remote edits not undoable)
- [x] Remote edits cannot be undone locally. Verify: browser check: A draws, B presses undo, A's shape remains on both.
  Evidence: claimed eda20066c644: Browser: A drew a pencil stroke, B (undo stack 0) pressed Ctrl+Z/Meta+Z, A's shape remained on both (51/51); B's own stroke was undone by Ctrl+Z, confirming the key works. Also unit test 'remote edits do not enter the local undo stack'
- [x] Trystero is absent from the entry chunk, and with the network blocked the app still draws and undoes with no uncaught error. Verify: `bun run build` and inspect `dist/` chunks; block the network in browser tooling and draw.
  Evidence: ran eda20066c644: bun run build # bun run build: entry dist/assets/index-*.js only references the lazy trystero-*.js chunk (no nostr/joinRoom code; relay URLs only in trystero chunk). Playwright: all non-localhost HTTP aborted + every external WebSocket closed (16 blocked) -> drew 2 pencil strokes, Ctrl+Z left 1, 0 pageerrors; also with the trystero chunk request aborted -> drew/undid, 0 pageerrors
- [x] Leaving a room closes its peer connections and relay subscriptions. Verify: switch rooms and confirm the old room's peers see the user leave and no listener fires for the old room.
  Evidence: claimed eda20066c644: Instrumented RTCPeerConnection/WebSocket in two sessions; B switched hash rooms: A's peer connections to B all went 'closed', B's old connections 'closed', B's live Nostr REQ filters kept 0 of the old room's topics; a shape A added afterwards never reached B. syncDoc stop removes the ydoc listener/timer and ignores late messages; room.leave() clears Trystero listeners

## Definition of done

- [x] task ci passes on the final commit
  Evidence: independent verify @ eda2006: mise exec -- task ci -> exit 0 (log /tmp/paint6-verify-ci.log)
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ eda2006 (session verify-01a2b194-7cb5-753e-a2f1-e8f31e94aeb5): all 6 ACs + DoD 1/3 verified
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed eda20066c644: No existing test changed; only src/sync/sync.test.ts added
