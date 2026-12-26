---
id: PAINT-19
title: "Presence: cursors, names, live strokes, and people list"
status: done
labels: [sync, ui]
milestone: m-2
blocked_by: [PAINT-6, PAINT-3, PAINT-17]
rank: d
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T09:32:13Z
---

Show who is here and what they are doing as it happens (SPEC "Networking", "Sharing"). None of this is stored in the document.

- Identity: a random default name ("Guest 482") and a palette color that is not white or grey, kept in localStorage and changed with Room → Set name. Published through Trystero user state. No prompt on arrival.
- One ephemeral action `live`, at most 30 messages per second, for everything high-frequency: cursor position in world pixels, viewport center, and draft updates (start, append points or replace geometry, end, cancel). Using an action keeps per-message signing out of the hot path.
- Remote drafts go to the renderer's draft layer, so a remote stroke appears while it is drawn and is replaced by the committed shape with no visible jump. A draft whose peer leaves, or goes silent for 5 s, is dropped.
- Remote cursors on the screen-space overlay: the classic arrow with a name tag in the peer's color. A mouse cursor hides when the pointer leaves the canvas. Touch and pen have no hover, so their cursor shows only while in contact.
- Presence is keyed by peer (tab), so two tabs of one browser profile are two cursors with the same name.
- The Room menu lists the people here by name and color; choosing one centers the camera on that peer's viewport. The title bar shows the count.

## Acceptance criteria

- [x] A stroke drawn in context A appears in B while A's pointer is still down, and on release B shows the committed shape once, with no flicker. Verify: two browser contexts; screenshot B mid-stroke and after release.
  Evidence: claimed 3b24d21587ec: Rebased 3b24d21, two Playwright contexts (/tmp/paint19-verify.js): A pencil drag -> B mid-stroke 1 remote draft (62 points), 0 doc shapes (/tmp/paint19-B-mid.png); release: 120 rAF frames on B, never a frame with neither draft nor shape nor both, final drafts 0 / shapes 1 (/tmp/paint19-B-after.png). Unit: presence.test.ts stroke appends + draft waits for committed shape
- [x] A stroke cancelled in A (Esc or an early second finger) disappears in B and B's document is unchanged. Verify: two contexts; compare shape lists before and after.
  Evidence: claimed 3b24d21587ec: Rebased 3b24d21, two contexts: A pencil drag then Esc -> B draft 1 -> 0 within 1 ms poll; B ordered shape list identical before/after; A doc unchanged. Unit: presence.test.ts cancel leaves B Yjs state byte-identical
- [x] A's cursor and name tag track in B at 20 updates per second or better while moving, disappear when A's pointer leaves the canvas or A's touch ends, and are removed within 5 s of A closing the tab. Verify: two contexts; count `live` messages over 2 s; close A.
  Evidence: claimed 3b24d21587ec: Rebased 3b24d21, two contexts: 121 A mouse moves over 2 s -> 59 live messages at B (29.5/s); hidden 53 ms after A pointer left canvas; CDP touchStart shows cursor, touchEnd hides it in 53 ms; A tab close -> removed from B in 11 ms
- [x] A name set in A updates B's cursor tag and people list, and the name and color survive a reload. Verify: two contexts and a reload.
  Evidence: claimed 3b24d21587ec: Rebased 3b24d21, two contexts: Room > Set name "Alice" in A -> B tag + Room menu ["Set name…","Alice"] within 2 ms poll (/tmp/paint19-B-menu.png); A reload keeps {name:"Alice",color:10}, B shows Alice again; title count 2
- [x] Choosing a person in the Room menu centers the camera on their viewport. Verify: pan A far away, choose A in B, the camera centers match within one tile.
  Evidence: claimed 3b24d21587ec: Rebased 3b24d21: A camera at x=40000,y=-25000; B ran room.person.<A>; centers A [40226.5,-24865] vs B [40227,-24865], delta 0.5 px (< 256 px tile)
- [x] No `live` message is sent while the local pointer is idle, and presence adds nothing to the Yjs document. Verify: message counter over 5 s idle reads 0; `Y.encodeStateAsUpdate` length is unchanged after cursor movement.
  Evidence: claimed 3b24d21587ec: Rebased 3b24d21: B live-message counter over 5 s with A idle = 0; Yjs update events on A during cursor moves = 0. Unit: presence.test.ts nothing sent while idle, <= 1 message per 34 ms

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 3b24d21587ec: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ 3b24d21 (session verify-paint-19-01a2b1ac): all 6 ACs + DoD 1/3 verified
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed 3b24d21587ec: Rebased 3b24d21: no test deleted or skipped; doc.test.ts change-event expectation gained local fields (stricter); added src/sync/presence.test.ts
