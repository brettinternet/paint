---
id: PAINT-52
title: Check whether rooms past half the byte cap can still compact
status: draft
labels: [relay, sync]
created: 2026-12-26T23:02:46Z
updated: 2026-12-26T23:02:46Z
---

Derived from reading the code while refining PAINT-44 and PAINT-49; not reproduced. Reproduce it first, and cancel this item if it does not hold.

### Suspected defect

A snapshot too large for one blob is uploaded in parts. All but the last part are plain `append` frames, stored while the entries they will replace are still in the log; only the final `snapshot` frame frees those. The relay's `#append` refuses anything that would take the room past `MAX_ROOM` (8 MB).

So compacting a document of size S needs the log's current bytes plus roughly S to fit in 8 MB, and the log already holds at least S. A room whose document is past about 4 MB could then never compact:

- The parts sent before the refusal stay in the log as dead weight, so each attempt leaves less space than the one before, until ordinary edits are refused too.
- The pump reports the refusal through `onRoomFull`, and the app tells the user "Room is full; newer changes stay local" although none of their edits was refused.

The 8 MB limit in SPEC.md would in practice be about half that.

### Directions (choose after reproducing)

- Client only: treat `room_full` during compaction as a failed compaction, not a refused edit (no `onRoomFull`), and stop compacting that room until the log shrinks. This fixes the false message and the dead weight, not the capacity.
- Protocol: let the relay hold a snapshot's parts outside the room's byte count until the final part commits or the socket closes. This restores the full 8 MB but changes the Worker, its schema, and the client together.

### Reproduction

In `relay/test/relay.test.ts`, against the real Worker: fill a room to about 5 MB of entries, then send the frames `compact()` would (part appends, then `snapshot`), and record which frame is refused and what the room holds afterwards.

## Acceptance criteria

- [ ] A relay Worker test shows whether compacting a room that holds about 5 MB is refused with room_full and what the log holds afterwards; the item is canceled if it is not refused. Verify: mise exec -- task relay:test
- [ ] A compaction the relay refuses does not show the room-full message and leaves no parts behind for later attempts to add to, or SPEC.md states the real capacity. Verify: mise exec -- bun test src/sync/relay.test.ts

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
