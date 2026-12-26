---
id: PAINT-16
title: Pointer input pipeline and navigation gestures (mouse, trackpad, touch, pen)
status: done
labels: [input]
milestone: m-1
blocked_by: [PAINT-9]
rank: "3"
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T08:25:24Z
---

One input layer turns Pointer Events into navigation or tool events, so tools never see browser events (SPEC "Input").

- Pointer Events only: `touch-action: none` on the canvas, pointer capture, coalesced events for full-rate stroke points.
- Navigation: mouse wheel and trackpad two-finger scroll pan; Ctrl/Cmd+wheel and trackpad pinch zoom about the pointer (Safari `gesture*` events included); middle-drag and Space+drag pan; two-finger touch pans and pinch-zooms about the centroid.
- Tool events: `down`, `move`, `up`, `cancel` in integer world pixels with pointer type, primary or secondary button, and modifier state. This item defines the `Tool` interface and the active-tool slot that later items fill.
- Touch arbitration: a second finger that lands within 200 ms of the first, or before the first has moved 8 CSS px, sends `cancel` and starts navigation. A later second finger sends `up` (the stroke is kept), then navigates.
- Two-finger tap calls undo and three-finger tap calls redo.
- Pen: the tip acts; the barrel button reports secondary; the eraser end reports eraser. After the first pen event a single finger pans instead of acting (palm rejection) for the rest of the session.
- Context menu, text selection, callouts, double-tap zoom, page pinch, and pull-to-refresh are suppressed inside the app.

Out of scope: any concrete tool, on-screen controls.

## Acceptance criteria

- [x] Mouse and trackpad: wheel pans, Ctrl/Cmd+wheel zooms, middle-drag and Space+drag pan, and the world point under the cursor stays under it while zooming. Verify: browser automation dispatching wheel and pointer events and reading the camera.
  Evidence: ran 4b79bd06ff2b: node /tmp/paint16-verify/browser.mjs ac1
- [x] Touch: one finger delivers tool events; two fingers pan and pinch about the centroid with no tool event; dropping back to one finger does not start a stroke mid-gesture. Verify: touch emulation with a logging test tool.
  Evidence: ran 4b79bd06ff2b: node /tmp/paint16-verify/browser.mjs ac2
- [x] Arbitration: a second finger at 100 ms sends `cancel`; a second finger at 600 ms after 50 px of travel sends `up` and then navigation starts. Verify: `bun test src/input` on the arbiter with synthetic timed events.
  Evidence: ran 4b79bd06ff2b: mise exec -- bun test src/input
- [x] A two-finger tap calls undo and a three-finger tap calls redo, and neither fires at the end of a pinch or pan. Verify: `bun test src/input`, plus one touch-emulated check.
  Evidence: ran 4b79bd06ff2b: sh -c 'mise exec -- bun test src/input && node /tmp/paint16-verify/browser.mjs ac4'
- [x] After a pen event a single touch pans; the barrel button reports secondary and the eraser end reports eraser. Verify: `bun test src/input` with synthetic `pointerType: 'pen'` events.
  Evidence: ran 4b79bd06ff2b: mise exec -- bun test src/input
- [x] Tool `move` events carry every coalesced point as integer world pixels with consecutive duplicates removed. Verify: `bun test src/input`.
  Evidence: ran 4b79bd06ff2b: mise exec -- bun test src/input
- [x] Long-press, double-tap, and edge drags on the canvas do not open a context menu, zoom the page, select text, or refresh. Verify: touch emulation at 390×844; `visualViewport.scale` stays 1 and `contextmenu` is prevented.
  Evidence: ran 4b79bd06ff2b: node /tmp/paint16-verify/browser.mjs ac7

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 4b79bd06ff2b: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed 4b79bd06ff2b: Verify: PASS @ 4b79bd0 (all 7 ACs + DoD 1,3 independently verified and ran current)
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 4b79bd06ff2b: sh -c 'test -z "$(git diff --diff-filter=DMR --name-only main...HEAD -- "*.test.*")" && ! git diff main...HEAD -- "*.test.*" | grep -E "^\+.*\.(skip|only|todo)\("'
