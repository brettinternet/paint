---
id: PAINT-26
title: Large-board performance pass
status: done
labels: [perf, hardening]
milestone: m-5
blocked_by: [PAINT-10, PAINT-11, PAINT-12, PAINT-19]
rank: s
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T10:32:19Z
---

Measure the finished app against the SPEC "Performance budgets" on a big mixed board, fix what misses, and write the baseline down.

- Extend the dev seeded generator to mix every shape type: paths, brush strokes, spray, shapes, fills, and text.
- Measure on a 5,000-shape mixed board at 390×844, DPR 3, 4× CPU throttle: pan and zoom frame rate, stroke latency from pointer event to pixel, the longest main-thread task while a peer joins and syncs, time from navigation to a possible first stroke, tile memory, document size, and time for a late joiner to be synced.
- Fix small misses here. File a new item for anything that needs a design change (for example moving rasterization to a worker).
- Record the measured numbers in SPEC "Performance budgets".

## Acceptance criteria

- [x] Pan and zoom hold 55 fps or better on the mixed board. Verify: Performance trace during a scripted pan and pinch; record the numbers.
  Evidence: ran 290d27834d83: node /tmp/paint-26-verify/perf.mjs pan # independent: dev :5326, 390x844 DPR3 4x throttle, CDP two-finger touch + trace; asserts >=55 fps in pan, pinch-in to 0.25x, min-zoom pan, pinch-out
- [x] During a scripted stroke on that board every segment is on screen within one frame of its pointer event and no task exceeds 50 ms. Verify: Performance trace.
  Evidence: ran 290d27834d83: node /tmp/paint-26-verify/perf.mjs stroke # independent: 180 pencil moves at 60 Hz, 4x throttle, trace; asserts every draft-changing move drawn in the first frame after it is handled and longest trace task <=50 ms
- [x] A late joiner to that board can draw within 2 s of navigation, is synced within 5 s on a local network, and sees no main-thread task over 200 ms during sync. Verify: two browser contexts with a trace on the joiner.
  Evidence: ran 290d27834d83: node /tmp/paint-26-verify/perf.mjs join # independent: host ?seed=5000 + 4x-throttled traced joiner context, Trystero WebRTC; asserts drawable <2 s, own stroke committed before sync, synced <5 s, no trace task >200 ms
- [x] Cached tile bytes stay within budget and the JS heap does not grow monotonically over 2 minutes of scripted panning. Verify: dev counter and heap samples.
  Evidence: ran 290d27834d83: node /tmp/paint-26-verify/perf.mjs memory # independent: 2 min rAF pan at 0.35x over the 5000 board, GC + heap sample every 10 s; asserts cachedBytes and peak <= budget, >1000 tiles rasterized (eviction), heap growth over last minute <0.5 MB
- [x] The measured baseline is written into SPEC.md. Verify: `task check:format` passes and the numbers are present.
  Evidence: ran 290d27834d83: mise exec -- task check:format # independent: SPEC.md Performance budgets has the PAINT-26 baseline table (13 rows)

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 290d27834d83: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ 290d278 (session verify-paint-26-01a2b1dc): all 5 ACs independently re-traced (pan/pinch 59.2-60 fps, stroke next-frame max 21 ms, late-join 0.94-1.12 s / max task 145-169 ms, 2-min memory flat 13.1-13.7 MB) + DoD 1/3 PASS
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 290d27834d83: git diff --exit-code --stat main...HEAD -- '*.test.ts' relay/test # independent: no *.test.ts or relay test file changed vs main
