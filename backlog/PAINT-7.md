---
id: PAINT-7
title: Local IndexedDB persistence per room
status: todo
labels: [sync]
milestone: m-2
blocked_by: [PAINT-6]
rank: c
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T06:28:53Z
---

Keep a local replica of every room the device has visited, so a reload or an offline start shows the drawing at once and the device can re-seed the room for others.

- `y-indexeddb`, one database per room, named from the HKDF-derived storage name rather than the raw id.
- Attached through the room `open` and `close` hooks. Stored state is applied before sync sends its first state vector, so a returning device offers what it holds.
- The camera (position and zoom) is saved per room in localStorage, debounced, and restored on open.
- After the first committed shape the app calls `navigator.storage.persist()` to lower the odds of eviction (Safari can clear site data after seven days without a visit).
- Rooms not opened for 90 days are deleted at startup, tracked by a small last-opened index, so storage stays bounded and old drawings do not linger.

## Acceptance criteria

- [ ] Reloading a room with no peers online restores every shape before the first interaction, with an empty undo stack. Verify: browser check: draw, go offline, reload, compare shape lists.
- [ ] Rooms are isolated: switching rooms closes the previous database, room B never shows room A's shapes, and no database name contains a room id. Verify: browser check with two rooms and `indexedDB.databases()`.
- [ ] A returning device re-seeds the room: context A draws and closes; A reopens later while a fresh context B is present; B receives the drawing. Verify: two browser contexts.
- [ ] Camera position and zoom are restored per room on reload. Verify: pan and zoom, reload, read the camera.
- [ ] Rooms unopened for 90 days are removed at startup and the current room never is. Verify: `bun test` on the pruning rule with a fake clock.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
