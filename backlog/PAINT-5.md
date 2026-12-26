---
id: PAINT-5
title: Hash room routing and Join Public Canvas
status: draft
labels: [sync]
milestone: m-2
blocked_by: [PAINT-2]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Implement URL hash room routing in src/main.ts: parse /#room=<id>, generate a 16+ char base58 room ID via crypto.getRandomValues using history.replaceState when absent, support /#room=public lobby, and switch rooms on hashchange without page reload.

## Acceptance criteria

- [ ] Opening the app with no hash generates a 16+ char base58 room ID via crypto.getRandomValues and calls history.replaceState
- [ ] Navigating to /#room=<id> or /#room=public joins the corresponding room
- [ ] Changing the URL hash tears down the previous room and joins the new room without reloading

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
