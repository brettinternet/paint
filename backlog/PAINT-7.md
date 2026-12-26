---
id: PAINT-7
title: Local IndexedDB persistence per room
status: draft
labels: [sync]
milestone: m-2
blocked_by: [PAINT-6]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Integrate y-indexeddb keyed by room ID so a peer's last local view of a room survives page reload even when no other peers are online.

## Acceptance criteria

- [ ] Reloading a room with no other peers online restores previously drawn shapes from IndexedDB
- [ ] Switching rooms isolates persisted state by room ID and cleans up the previous persistence provider

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
