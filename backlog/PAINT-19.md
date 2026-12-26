---
id: PAINT-19
title: "Presence: cursors, names, live strokes, and people list"
status: todo
labels: [sync, ui]
milestone: m-2
blocked_by: [PAINT-6, PAINT-3, PAINT-17]
rank: d
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:27:54Z
---

Show who is here and what they are doing as it happens (SPEC "Networking", "Sharing"). None of this is stored in the document.

- Identity: a random default name ("Guest 482") and a palette color that is not white or grey, kept in localStorage and changed with Room → Set name. Published through Trystero user state. No prompt on arrival.
- One ephemeral action `live`, at most 30 messages per second, for everything high-frequency: cursor position in world pixels, viewport center, and draft updates (start, append points or replace geometry, end, cancel). Using an action keeps per-message signing out of the hot path.
- Remote drafts go to the renderer's draft layer, so a remote stroke appears while it is drawn and is replaced by the committed shape with no visible jump. A draft whose peer leaves, or goes silent for 5 s, is dropped.
- Remote cursors on the screen-space overlay: the classic arrow with a name tag in the peer's color. A mouse cursor hides when the pointer leaves the canvas. Touch and pen have no hover, so their cursor shows only while in contact.
- Presence is keyed by peer (tab), so two tabs of one browser profile are two cursors with the same name.
- The Room menu lists the people here by name and color; choosing one centers the camera on that peer's viewport. The title bar shows the count.

## Acceptance criteria

- [ ] A stroke drawn in context A appears in B while A's pointer is still down, and on release B shows the committed shape once, with no flicker. Verify: two browser contexts; screenshot B mid-stroke and after release.
- [ ] A stroke cancelled in A (Esc or an early second finger) disappears in B and B's document is unchanged. Verify: two contexts; compare shape lists before and after.
- [ ] A's cursor and name tag track in B at 20 updates per second or better while moving, disappear when A's pointer leaves the canvas or A's touch ends, and are removed within 5 s of A closing the tab. Verify: two contexts; count `live` messages over 2 s; close A.
- [ ] A name set in A updates B's cursor tag and people list, and the name and color survive a reload. Verify: two contexts and a reload.
- [ ] Choosing a person in the Room menu centers the camera on their viewport. Verify: pan A far away, choose A in B, the camera centers match within one tile.
- [ ] No `live` message is sent while the local pointer is idle, and presence adds nothing to the Yjs document. Verify: message counter over 5 s idle reads 0; `Y.encodeStateAsUpdate` length is unchanged after cursor movement.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
