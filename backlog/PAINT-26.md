---
id: PAINT-26
title: Large-board performance pass
status: todo
labels: [perf, hardening]
milestone: m-5
blocked_by: [PAINT-10, PAINT-11, PAINT-12, PAINT-19]
rank: s
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:27:54Z
---

Measure the finished app against the SPEC "Performance budgets" on a big mixed board, fix what misses, and write the baseline down.

- Extend the dev seeded generator to mix every shape type: paths, brush strokes, spray, shapes, fills, and text.
- Measure on a 5,000-shape mixed board at 390×844, DPR 3, 4× CPU throttle: pan and zoom frame rate, stroke latency from pointer event to pixel, the longest main-thread task while a peer joins and syncs, time from navigation to a possible first stroke, tile memory, document size, and time for a late joiner to be synced.
- Fix small misses here. File a new item for anything that needs a design change (for example moving rasterization to a worker).
- Record the measured numbers in SPEC "Performance budgets".

## Acceptance criteria

- [ ] Pan and zoom hold 55 fps or better on the mixed board. Verify: Performance trace during a scripted pan and pinch; record the numbers.
- [ ] During a scripted stroke on that board every segment is on screen within one frame of its pointer event and no task exceeds 50 ms. Verify: Performance trace.
- [ ] A late joiner to that board can draw within 2 s of navigation, is synced within 5 s on a local network, and sees no main-thread task over 200 ms during sync. Verify: two browser contexts with a trace on the joiner.
- [ ] Cached tile bytes stay within budget and the JS heap does not grow monotonically over 2 minutes of scripted panning. Verify: dev counter and heap samples.
- [ ] The measured baseline is written into SPEC.md. Verify: `task check:format` passes and the numbers are present.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
