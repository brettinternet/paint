---
id: PAINT-28
title: Client relay provider with end-to-end encryption
status: todo
labels: [relay, sync]
milestone: m-6
blocked_by: [PAINT-27, PAINT-6, PAINT-7, PAINT-20]
rank: v
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:27:54Z
---

Add the relay as a second transport beside Trystero (SPEC "Relay", "Security notes"). Committed document updates travel both ways; cursors and live strokes stay peer to peer, which keeps relay traffic to about one message per stroke.

- Enabled when the build has `VITE_RELAY_URL`. Without it the app is pure P2P and forks work unchanged.
- From the room id, with HKDF-SHA-256 and distinct labels: the relay room name (sent to the Worker) and a 256-bit AES-GCM key (never leaves the device). Each blob is AES-256-GCM with a random 96-bit nonce and the room name as additional data.
- On open: `hello` with the last `seq` this device applied (kept with the room's local replica), decrypt and apply the entries, then append whatever the local document has that the log lacks. After that, append local edits as they happen, and re-check every 60 s so edits that reached this device only peer to peer still land in the log. Duplicates are harmless.
- Compaction: when the tail passes 200 entries or 1 MB, a caught-up client uploads a `snapshot` of its full state (chunked if needed) with `upto` set to the last `seq` it applied.
- Relay updates are applied with a remote origin, the same as P2P updates.
- The connection state gains the relay: reachable or not, never fatal. Reconnect with backoff and on resume.
- The public lobby never uses the relay.

## Acceptance criteria

- [ ] Encryption round-trips; a blob for one room fails to decrypt in another; a tampered blob is rejected and the document is unchanged; the room name and the key derive differently from one id. Verify: `bun test src/sync` relay crypto cases.
- [ ] With P2P disabled by a dev flag, two browser contexts converge through a local relay. Verify: `task relay:dev` and two contexts.
- [ ] Context A draws and closes; a fresh context B that opens the link later, with nobody online, receives the drawing. Verify: against `task relay:dev`.
- [ ] Edits made offline reach the log after reconnect, and edits that arrived only peer to peer are in the log within 60 s. Verify: `bun test src/sync` with a fake relay speaking the protocol; browser check.
- [ ] After compaction a new joiner downloads the snapshot plus the tail, and two clients compacting at once lose nothing. Verify: `bun test src/sync` with the fake relay; then against `task relay:dev`.
- [ ] With `VITE_RELAY_URL` unset, the app opens no relay connection and the bundle contains no relay URL. Verify: build without the variable; inspect network activity and `dist/`.
- [ ] No cursor or live-stroke message goes to the relay. Verify: 0 relay frames during 10 s of cursor movement.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
