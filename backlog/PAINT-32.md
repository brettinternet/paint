---
id: PAINT-32
title: "Agent device pass: WebKit, iOS Simulator, and blocked-P2P joins"
status: in-progress
labels: [input, sync, needs-human]
milestone: m-2
blocked_by: [PAINT-4, PAINT-19, PAINT-20, PAINT-21]
rank: g
created: 2026-12-26T06:44:01Z
updated: 2026-12-26T12:05:02Z
---

Real phones wait until the final pass, so agents need the closest stand-ins they can drive themselves. This item builds one scripted smoke flow and runs it in three places. Later items re-run it whenever they touch input, layout, or sync.

- `task device:check` runs one flow against the local preview server: open a room, draw a stroke, undo, redo, open a second client on the same link, and confirm both converge. It is local-only and not part of `task ci`.
- Chromium with a phone profile over CDP (390×844, DPR 3, touch). CDP gives true multi-touch, so this leg adds pinch, two-finger pan, two-finger-tap undo, and the early-second-finger cancel.
- WebKit through Playwright with an iPhone profile: the engine behind iOS Safari, for layout (`100dvh`, safe areas), Pointer Events, clipboard, and `visualViewport` behavior.
- Mobile Safari in the iOS Simulator through `safaridriver` (`platformName: iOS`, `safari:useSimulator: true`): the real mobile browser chrome and viewport. WebDriver there offers single-finger touch only, so this leg draws, checks that the page neither scrolls nor zooms, takes a screenshot (`xcrun simctl io booted screenshot`), and joins the same room as a desktop Chromium client to check WebRTC across engines.
- Blocked P2P: a dev flag makes every ICE attempt fail, which is the strict-NAT case. Both clients must say so in plain words and keep their local edits.
- Host setup the owner does once: `safaridriver --enable`, which asks for the macOS login password of an admin account, or Safari → Settings → Developer → "Allow remote automation". Check first with `safaridriver --enable </dev/null` (exit 0 means enabled). If it is not enabled, park this item with those two options as the human step.
- Run the Playwright legs on the pinned Node. Playwright's Bun support covers its test runner on Linux; launching WebKit under Bun on macOS is unconfirmed.
- Fix small misses here; file larger ones as new items.

## Acceptance criteria

- [x] The Chromium phone leg passes, including pinch, two-finger pan, two-finger-tap undo, and an early second finger that leaves no shape. Verify: `task device:check` exits 0 and reports the Chromium leg passed.
  Evidence: ran 9e2386bfeb03: mise exec -- task device:check -- chromium webkit p2p # chromium: pinch zoom 2->6, two-finger pan tracked fingers at same zoom, two-finger tap undid stroke, early second finger left no shape, two phones converged; webkit (iPhone 15 Pro): chrome 196px of 220px, one-row tool strip, mouse Pointer Events stroke committed one shape, undo/redo, console clean (public-relay socket noise filtered); blocked P2P: ?ice=fail clients both showed "Can't reach someone: their network blocks direct connections", kept their stroke, reloaded without flag, counted two and converged
- [x] The WebKit leg passes: the phone layout is within its chrome budget, a stroke through Pointer Events commits one shape, and the console is clean. Verify: `task device:check` reports the WebKit leg passed.
  Evidence: ran 9e2386bfeb03: mise exec -- task device:check -- chromium webkit p2p # chromium: pinch zoom 2->6, two-finger pan tracked fingers at same zoom, two-finger tap undid stroke, early second finger left no shape, two phones converged; webkit (iPhone 15 Pro): chrome 196px of 220px, one-row tool strip, mouse Pointer Events stroke committed one shape, undo/redo, console clean (public-relay socket noise filtered); blocked P2P: ?ice=fail clients both showed "Can't reach someone: their network blocks direct connections", kept their stroke, reloaded without flag, counted two and converged
- [ ] In Mobile Safari in the iOS Simulator a single-finger drag commits exactly one stroke, `visualViewport.scale` stays 1, the page does not scroll, and the layout clears the notch, the home indicator, and Safari's toolbars. Verify: `task device:check` reports the Simulator leg passed; attach the screenshot path as evidence.
- [ ] Mobile Safari in the Simulator and desktop Chromium on one room link see each other's strokes and both count two people. Verify: `task device:check` reports the cross-engine join passed.
- [x] With the ICE-blocking dev flag both clients show the failed state in words and keep their edits, and without it they reconnect and converge. Verify: `task device:check` reports the blocked-P2P leg passed.
  Evidence: ran 9e2386bfeb03: mise exec -- task device:check -- chromium webkit p2p # chromium: pinch zoom 2->6, two-finger pan tracked fingers at same zoom, two-finger tap undid stroke, early second finger left no shape, two phones converged; webkit (iPhone 15 Pro): chrome 196px of 220px, one-row tool strip, mouse Pointer Events stroke committed one shape, undo/redo, console clean (public-relay socket noise filtered); blocked P2P: ?ice=fail clients both showed "Can't reach someone: their network blocks direct connections", kept their stroke, reloaded without flag, counted two and converged
- [x] AGENTS.md's verification table tells agents to run `task device:check` after input, layout, or sync changes. Verify: the row is present and `task check:format` passes.
  Evidence: ran 9e2386bfeb03: mise exec -- task check:format # AGENTS.md row: Input, layout, or sync (local only, not CI) -> task device:check

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 9e2386bfeb03: mise exec -- task ci
- [ ] Every checked acceptance criterion has recorded verification evidence
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed 9e2386bfeb03: no tests changed; diff adds scripts/device-check.ts, dev flag in src/sync/lobby.ts, Taskfile task, AGENTS row, playwright devDependency
- [ ] Human: on this Mac, run `safaridriver --enable` in a terminal and enter an admin macOS password (or Safari -> Settings -> Developer -> check "Allow remote automation"). Proof: `safaridriver --enable </dev/null` exits 0. Then rerun `task device:check` (or `task device:check -- simulator`) so ACs 3 and 4 can be checked.
