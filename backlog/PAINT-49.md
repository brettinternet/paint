---
id: PAINT-49
title: Stop the relay client re-compacting large rooms forever
status: done
priority: high
labels: [relay, sync, perf]
created: 2026-12-26T23:02:46Z
updated: 2026-12-27T00:33:11Z
---

A relay client that compacts a large room never stops: it uploads a full snapshot again and again with no edits in between. Any open tab can be that client.

### Cause

`compact()` in `src/sync/relay.ts` zeroes `tail` and `tailBytes`, then sends the snapshot through `send()`, which adds every `append` to both counters. A snapshot larger than one blob (`CHUNK_BYTES`, about 512 KB) travels as several parts: all but the last are appends, and so is the `COMPACTED` marker. When it finishes, the compactor's own counters hold the snapshot it just wrote. If that is at or past `compactAt`, the pump compacts again at once.

The default byte threshold is 1 to 1.5 MB, jittered per client, and a part is 512 KB, so three counted parts always pass it: every document whose snapshot needs four or more parts loops, which is from about 1.5 MB.

### Measured (2026-12-26, `FakeRelay` from `src/sync/relay.test.ts`, no edits after connect)

| Document | `compactAt` | Result |
| --- | --- | --- |
| 2.33 MB (1,100 texts of 2,000 characters; 5 parts) | default | 12 snapshots in 8 s, still going |
| same | `{ entries: 5, bytes: 1e12 }` | 10 snapshots in 6.5 s, still going |
| same, then one edit | `{ entries: 6, bytes: 1e12 }` | 1 snapshot, then quiet |

The last two rows isolate the cause: after a 5-part snapshot the counters read 5 (four parts and the marker).

### Cost

- Each cycle here is six inserts and as many deletes in the room's Durable Object. `SEND_GAP_MS` keeps the client at 10 frames a second, under the relay's `RATE_PER_SECOND` of 20, so nothing slows it. The free plan allows 100,000 rows written a day across all rooms: one tab left open on one large room spends that within hours, and the object never hibernates.
- Every other client in the room receives each part: megabytes a cycle, for as long as the tab is open.
- `idle()` in PAINT-44 could never resolve for such a room.

### Fix

Only entries a compaction did not write count toward the next one. Send a snapshot's parts and its marker without adding to `tail` and `tailBytes`; entries that arrive from other clients meanwhile still count, as the comment in `compact()` intends. Keep the existing rule that a failed attempt waits for the tail to grow again. Save the counters after a compaction so a reload does not start from stale ones.

Receivers are already right: `receive()` zeroes both counters on a snapshot's last part and on `COMPACTED`.

### Tests (`src/sync/relay.test.ts`)

Count `snapshot` frames in `FakeRelay`. With a document of several parts and a threshold below the part count: exactly one snapshot after the threshold is crossed, none in the following second, the log holds only that snapshot's entries, and a fresh client that connects afterwards receives the whole document. The existing test "a document larger than one blob compacts in parts and arrives whole" loops today without noticing.

## Acceptance criteria

- [x] After a compaction, the client that wrote it does not count the snapshot parts or the marker toward the next one: a multi-part document crossing the threshold produces exactly one snapshot, none in the following second, and a log holding only that snapshot. Verify: mise exec -- bun test src/sync/relay.test.ts
  Evidence: ran 52e10655b8e6: mise exec -- bun test src/sync/relay.test.ts
- [x] Entries from other clients that arrive during or after a compaction still count toward the next one, a client that connects afterwards receives the whole document, and two clients compacting at once still lose nothing. Verify: mise exec -- bun test src/sync/relay.test.ts
  Evidence: ran 52e10655b8e6: mise exec -- bun test src/sync/relay.test.ts

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 52e10655b8e6: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran 52e10655b8e6: sh -c 'bl proof PAINT-49 --json | jq -e "[.data.entries[] | select(.list==\"criteria\")] | length > 0 and all(.checked and .proof.kind==\"ran\" and .proof.state==\"current\")"'
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed 52e10655b8e6: Verify: PASS @ 1f813f7; rebased unchanged to 52e1065 (one test renamed+strengthened, one added; no deletions or skips)
