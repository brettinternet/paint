---
id: PAINT-28
title: Client relay provider with end-to-end encryption
status: done
labels: [relay, sync]
milestone: m-6
blocked_by: [PAINT-27, PAINT-6, PAINT-7, PAINT-20]
rank: v
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T10:44:40Z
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

- [x] Encryption round-trips; a blob for one room fails to decrypt in another; a tampered blob is rejected and the document is unchanged; the room name and the key derive differently from one id. Verify: `bun test src/sync` relay crypto cases.
  Evidence: ran f621207ae59b: mise exec -- bun test src/sync/relay.test.ts -t 'relay encryption'
- [x] With P2P disabled by a dev flag, two browser contexts converge through a local relay. Verify: `task relay:dev` and two contexts.
  Evidence: claimed f621207ae59b: f621207, task relay:dev + VITE_RELAY_URL=ws://localhost:8787/paint-relay vite, ?p2p=off, two Playwright contexts: A drew a mouse stroke + rect, B converged (2 shapes), B drew, A converged (3). Status showed 'Only you are here' from the relay alone.
- [x] Context A draws and closes; a fresh context B that opens the link later, with nobody online, receives the drawing. Verify: against `task relay:dev`.
  Evidence: claimed f621207ae59b: f621207 against task relay:dev: contexts A and B closed (no relay sockets left), fresh context C opened the link with ?p2p=off and received all 3 shapes.
- [x] Edits made offline reach the log after reconnect, and edits that arrived only peer to peer are in the log within 60 s. Verify: `bun test src/sync` with a fake relay speaking the protocol; browser check.
  Evidence: ran f621207ae59b: mise exec -- bun test src/sync/relay.test.ts -t 'offline|peer to peer|expired'
- [x] After compaction a new joiner downloads the snapshot plus the tail, and two clients compacting at once lose nothing. Verify: `bun test src/sync` with the fake relay; then against `task relay:dev`.
  Evidence: ran f621207ae59b: mise exec -- bun test src/sync/relay.test.ts -t 'relay compaction'
- [x] With `VITE_RELAY_URL` unset, the app opens no relay connection and the bundle contains no relay URL. Verify: build without the variable; inspect network activity and `dist/`.
  Evidence: ran f621207ae59b: env -u VITE_RELAY_URL sh -c 'mise exec -- bunx vite build --outDir /tmp/paint28-verify-dist --emptyOutDir >/dev/null && ! grep -rlE "paint-relay|relay-key|relay-room|VITE_RELAY|8787" /tmp/paint28-verify-dist'
- [x] No cursor or live-stroke message goes to the relay. Verify: 0 relay frames during 10 s of cursor movement.
  Evidence: claimed f621207ae59b: f621207 vs task relay:dev, two contexts connected P2P ('2 people here'): 5 s hover + 5 s held pencil stroke (425 moves) produced 0 non-ping relay frames from either; releasing the stroke sent exactly 1 append. Also 0 relay frames over 10 s / 530+ moves with ?p2p=off.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran f621207ae59b: task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ f621207 (session 01a2b1ed-1103-75d2-adb0-976acb5312e9): all 7 ACs + DoD 1/3 independently verified against live relay:dev
- [x] No test was deleted, skipped, or weakened
  Evidence: ran f621207ae59b: sh -c 'test -z "$(git diff --diff-filter=DR --name-only main...HEAD -- "*.test.ts")" && ! git diff main...HEAD -- "*.test.ts" | grep -E "^-[^-]|\.(skip|only|todo)\("'
