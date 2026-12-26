---
id: PAINT-7
title: Local IndexedDB persistence per room
status: done
labels: [sync]
milestone: m-2
blocked_by: [PAINT-6]
rank: c
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T09:16:48Z
---

Keep a local replica of every room the device has visited, so a reload or an offline start shows the drawing at once and the device can re-seed the room for others.

- `y-indexeddb`, one database per room, named from the HKDF-derived storage name rather than the raw id.
- Attached through the room `open` and `close` hooks. Stored state is applied before sync sends its first state vector, so a returning device offers what it holds.
- The camera (position and zoom) is saved per room in localStorage, debounced, and restored on open.
- After the first committed shape the app calls `navigator.storage.persist()` to lower the odds of eviction (Safari can clear site data after seven days without a visit).
- Rooms not opened for 90 days are deleted at startup, tracked by a small last-opened index, so storage stays bounded and old drawings do not linger.

## Acceptance criteria

- [x] Reloading a room with no peers online restores every shape before the first interaction, with an empty undo stack. Verify: browser check: draw, go offline, reload, compare shape lists.
  Evidence: claimed 120ecac01729: Playwright (vite dev, two-room run, scripts /tmp/paint7-ac124.js): drew 2 pencil strokes + 1 rect in room A, then reload with every external WebSocket closed and non-localhost HTTP aborted (no peers): shape id list identical before/after (3/3), all 3 present at first rAF+50ms, undoStack.length 0
- [x] Rooms are isolated: switching rooms closes the previous database, room B never shows room A's shapes, and no database name contains a room id. Verify: browser check with two rooms and `indexedDB.databases()`.
  Evidence: claimed 120ecac01729: Playwright: switched #room A->B by hash: B starts with 0 shapes, B's stroke never appears in A and A's 3 shapes return unchanged; indexedDB.databases() and localStorage keys contain only HKDF names (base58, no 'paint7' room id substring); after switching to B, deleteDatabase(A's db) succeeded with no 'blocked' event, so A's connection was closed
- [x] A returning device re-seeds the room: context A draws and closes; A reopens later while a fresh context B is present; B receives the drawing. Verify: two browser contexts.
  Evidence: claimed 120ecac01729: Two Playwright browser contexts (/tmp/paint7-ac3.js): A drew 2 shapes alone and navigated away; fresh context B opened the room (0 shapes); A reopened the link; B received both shapes (identical ids) within ~1 s. Sync joins only after roomLoaded(room) resolves
- [x] Camera position and zoom are restored per room on reload. Verify: pan and zoom, reload, read the camera.
  Evidence: claimed 120ecac01729: Playwright: setCamera {x:-37,y:12,zoom:4} in room A, wait >500 ms debounce, reload: getCamera() returned {x:-37,y:12,zoom:4}; stored under paint:camera:<derived name>
- [x] Rooms unopened for 90 days are removed at startup and the current room never is. Verify: `bun test` on the pruning rule with a fake clock.
  Evidence: verified 120ecac01729 (independent): mise exec -- bun test src/persist.test.ts -> 1 pass, 0 fail

## Definition of done

- [x] task ci passes on the final commit
  Evidence: verified 120ecac01729 (independent): mise exec -- task ci -> exit 0
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ 120ecac (session 01a2b1a0-7834-709a-8560-2efca7d3dca7): all 5 ACs + DoD 1/3 verified
- [x] No test was deleted, skipped, or weakened
  Evidence: verified 120ecac01729 (independent): git diff --diff-filter=DM main...HEAD -- '*.test.ts' -> empty; no added .skip/.todo/.only
