---
id: PAINT-15
title: Public room safeguards (size caps, rate limiting, anti-vandalism)
status: draft
labels: [hardening, sync]
milestone: m-5
blocked_by: [PAINT-6]
created: 2026-12-26T05:47:59Z
updated: 2026-12-26T05:47:59Z
---

Protect /#room=public with shape count and points-per-stroke limits, basic incoming update rate limiting, and an anti-vandalism safeguard (decide during refinement between periodic snapshot + local restore vs read-mostly mode).

## Acceptance criteria

- [ ] Public room enforces configurable caps on total shape count and points per stroke
- [ ] Incoming Yjs updates from peers are rate-limited to prevent flood freezes
- [ ] Anti-vandalism policy for /#room=public is documented and implemented

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
