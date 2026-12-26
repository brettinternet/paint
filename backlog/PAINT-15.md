---
id: PAINT-15
title: Public canvas lobby with safeguards
status: todo
labels: [hardening, sync]
milestone: m-5
blocked_by: [PAINT-19, PAINT-20, PAINT-7]
rank: r
created: 2026-12-26T05:47:59Z
updated: 2026-12-26T06:28:54Z
---

`#room=public` is a well-known room anyone can join, so it gets rules private rooms do not need (SPEC "Public lobby"). Policy, decided: the lobby is a scratch wall. Vandalism is allowed to happen and nothing is restorable. The safeguards only stop the room from freezing or bloating visitors' browsers.

- Room → Join Public Canvas goes to `#room=public`. The title bar reads "Public canvas" and a one-line notice says anyone can draw and erase here.
- The lobby joins with Trystero's `scale()` plugin, so a crowd forms a multi-hop mesh instead of a full mesh, with `maxUsers` 50 and a lowered `maxReceiveBytes`. `scale()` is experimental: pin the version.
- Rolling canvas: above 2,000 shapes, clients delete the oldest by `z` until the count is back under the cap. Every client deletes the same ids, so concurrent pruning converges.
- Shapes that break the data-model bounds (over 4,096 points, text over 2,000 characters, a fill larger than the fill window) are deleted on arrival by every client and are never rasterized.
- A peer that exceeds an update rate or byte budget is disconnected and ignored for the session. Updates are never silently dropped one by one, which would make documents diverge.
- The lobby is not written to IndexedDB, and not to the relay once M6 exists. It is empty when nobody is there.
- None of this applies to private rooms.

## Acceptance criteria

- [ ] Join Public Canvas opens `#room=public` and shows the notice; private rooms show none. Verify: browser check.
- [ ] With the cap lowered by a dev flag, drawing past it removes the oldest shapes, and two documents pruning at once converge to the same list. Verify: `bun test src/sync` on the prune rule with two documents; two browser contexts.
- [ ] Shapes that break the bounds are removed by every client and never rasterized: a 1,000,000-point shape from a peer causes no task over 100 ms. Verify: `bun test src/sync` injecting oversized shapes with a raw Yjs update; a dev script sending one between two contexts with a Performance trace.
- [ ] A peer that floods updates is disconnected and ignored for the session while the other peers keep syncing. Verify: a dev script flooding from one context with two others observing.
- [ ] The lobby leaves no IndexedDB database behind. Verify: `indexedDB.databases()` after a visit.
- [ ] The lobby join uses `scale()` and `maxUsers` 50, private rooms do not, and five contexts in the lobby still converge. Verify: `bun test` on the join-config function; five browser contexts.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
