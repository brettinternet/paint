---
id: PAINT-27
title: "Relay Worker: encrypted room log on a Durable Object"
status: done
labels: [relay]
milestone: m-6
blocked_by: [PAINT-1]
rank: t
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T08:02:21Z
---

An always-on meeting point for a room, so a link works when no other tab is open and when two networks refuse a direct connection. It runs on Cloudflare's free plan (Workers and SQLite-backed Durable Objects) and deploys from this repo. The static site keeps working without it (SPEC "Relay").

The relay is a blind append-only log, not a Yjs peer. Clients encrypt every update before sending, so the Worker stores and forwards ciphertext and never sees a drawing or a room id. That also keeps each invocation trivial, which the free plan needs: about 10 ms of CPU per invocation and 2 MB per storage row rule out rebuilding and merging a large Yjs document on every wake.

- `relay/`: Worker entry, one Durable Object class per room addressed by the client-derived room name, `wrangler.toml` with the SQLite migration.
- WebSocket protocol on the hibernation API, so idle rooms cost nothing: `hello {after: seq}` streams entries with a higher `seq`; `append {blob}` assigns the next `seq`, stores the entry, and forwards it to the room's other sockets; `snapshot {upto, blob}` stores the blob as an entry and deletes entries at or below `upto`.
- Limits, enforced server-side: blob size (clients chunk above 512 KB), 8 MB per room, 32 sockets per room, messages per socket per second. Over-limit requests get an error frame, never a silent drop.
- Expiry: an alarm deletes a room's storage 30 days after its last write.
- Upgrade requests are accepted only from the origin in `PAGES_ORIGIN` (`https://brett.cloud`), or localhost in dev.
- The Worker serves under a configurable path prefix (`/paint-relay` in production) so it can sit on a route of the site's own zone.
- Taskfile targets `relay:dev` (wrangler dev) and `relay:test`; `task ci` runs the relay tests.
- Tooling runs on the pinned Node, installed with bun. Wrangler and Miniflare refuse the Bun runtime and need Node 22.19 or later, and Durable Object tests (hibernation, alarms, SQLite rows) need Cloudflare's Vitest integration, not `bun test`.

Out of scope: client code, deploy, TURN.

## Acceptance criteria

- [x] Entries appended on one socket reach the room's other sockets in order, and a later `hello {after}` returns exactly the entries after that `seq`. Verify: `task relay:test` against the local Workers runtime.
  Evidence: independent verify @ c48ebc8: mise exec -- task relay:test -> 11/11 passed (5 extra vitest reruns all 11/11); task ci rc=0. 'forwards appends in order and replays exactly the entries after a seq'.
- [x] `snapshot {upto}` removes exactly the entries at or below `upto` and keeps later ones, including when two snapshots race. Verify: `task relay:test`.
  Evidence: independent verify @ c48ebc8: mise exec -- task relay:test -> 11/11 passed (5 extra vitest reruns all 11/11); task ci rc=0. 'snapshot deletes exactly...' rows [4,5,6] + upto>head bad_request; 'racing snapshots...' rows [5,6,7].
- [x] Blob-size, room-size, socket-count, and rate limits each return an error frame and leave stored data intact. Verify: `task relay:test`.
  Evidence: independent verify @ c48ebc8: mise exec -- task relay:test -> 11/11 passed (5 extra vitest reruns all 11/11); task ci rc=0. 'limits' suite: blob_too_large, room_full, too_many_sockets (close 1008), rate_limited; stored rows unchanged in each.
- [x] The alarm deletes a room's storage after 30 idle days, and a new `hello` then returns an empty log. Verify: `task relay:test` triggering the alarm.
  Evidence: independent verify @ c48ebc8: mise exec -- task relay:test -> 11/11 passed (5 extra vitest reruns all 11/11); task ci rc=0. 'deletes the room 30 days after the last write': alarm == last ts+30d; after alarm socket closed 4000, hello -> synced{head:0}, no rows.
- [x] A room with connected but idle sockets hibernates and wakes on the next message with its sockets intact. Verify: `task relay:test` using the runtime's hibernation test support.
  Evidence: independent verify @ c48ebc8: mise exec -- task relay:test -> 11/11 passed (5 extra vitest reruns all 11/11); task ci rc=0. 'hibernates idle sockets...': after evictDurableObject, fresh instance, 2 sockets, ack seq 2 forwarded.
- [x] Upgrade requests from other origins are refused. Verify: `task relay:test`.
  Evidence: independent verify @ c48ebc8: mise exec -- task relay:test -> 11/11 passed (5 extra vitest reruns all 11/11); task ci rc=0. 'refuses upgrades from other origins' (evil, localhost w/o DEV, null, missing -> 403). task relay:dev smoke: evil 403, localhost:5173 101, brett.cloud 101.
- [x] Stored rows hold only `seq`, a timestamp, and the ciphertext the client sent. Verify: `task relay:test` reading the SQLite rows.
  Evidence: independent verify @ c48ebc8: mise exec -- task relay:test -> 11/11 passed (5 extra vitest reruns all 11/11); task ci rc=0. 'stores only seq, timestamp, and the client's ciphertext': table entries(seq,ts,blob) only, KV empty, bytes equal.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: independent verify @ c48ebc8: mise exec -- task ci rc=0 on clean tree (bun test ./src 5 pass, relay 11 pass, build ok; log /tmp/paint27-verify-c48ebc8-ci.log).
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Verify: PASS @ c48ebc8 (all 7 ACs independently verified, 5/5 vitest stability runs)
- [x] No test was deleted, skipped, or weakened
  Evidence: Commit 8d13589 adds relay/test/relay.test.ts (11 tests) and only narrows root bun test to ./src so the Workers-runtime tests run under vitest via task relay:test; no test deleted, skipped, or weakened.
