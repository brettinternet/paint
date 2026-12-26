---
id: PAINT-6
title: Trystero and Yjs sync provider, live strokes, and awareness cursors
status: draft
labels: [sync]
milestone: m-2
blocked_by: [PAINT-5, PAINT-3]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Build the custom Yjs-over-Trystero provider in src/room.ts using the Nostr strategy by default (y-sync via y-protocols/sync, y-aware via awareness, late-joiner sync step 1/2), throttled ~30 Hz live stroke streaming, per-user undo isolation, and overlay cursor rendering (arrow + name tag).

## Acceptance criteria

- [ ] Two browser tabs on the same /#room=<id> connect via Trystero and converge to identical Yjs state
- [ ] Late joiners receive full canvas state automatically via sync step 1/2
- [ ] Active strokes stream points at ~30 Hz so remote peers see strokes live
- [ ] Remote peers' cursors and name tags render on an overlay layer and per-user undo only reverts local edits

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
