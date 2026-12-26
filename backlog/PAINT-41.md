---
id: PAINT-41
title: Mobile cursor chat ergonomics
status: done
labels: [ui, sync]
milestone: m-7
created: 2026-12-26T18:51:54Z
updated: 2026-12-26T18:56:19Z
---

Improve cursor chat for phone and cross-device sessions without adding a persistent chat UI: fall back to viewport center when a peer chats before touching the canvas, wrap and clamp bubbles inside the canvas viewport, refresh the 5 s lifetime on Enter/Done, and expose a one-tap menubar chat button on touch when another peer is in a private room.

## Acceptance criteria

- [x] A peer who sends chat before touching the canvas (cursor and last absent, view set) renders a bubble at their viewport center instead of being dropped.
  Evidence: Chromium 390x844 DPR 3 touch verification: peer message with view=[120,140] and no cursor/last rendered 15,836 bubble pixels cleanly inside canvas bounds (x=82..236, y=280..295).
- [x] Long chat messages (up to 80 characters, including unbroken words) wrap and clamp inside a 390x844 mobile canvas without clipping past the viewport edges.
  Evidence: bun test src/render/renderer.test.ts (wrapBubbleText + placeBubble) passed; Chromium 390x844 DPR 3 verified 80-char prose near right edge wrapped onto 2 lines inside margins (x=155..378, y=360..388, screenshot visually inspected) and 80-char unbroken word at [9000,9000] wrapped and clamped inside margins (x=114..378, y=574..628).
- [x] Pressing Enter/Done with non-empty chat refreshes the 5 s lifetime locally and on peers so the bubble remains visible after the keyboard closes.
  Evidence: bun test src/sync/presence.test.ts (setChat with refresh) passed; Chromium touch test typed text, waited 2.5s, pressed Enter, verified immediate hide, second live resend, still active at 3.5s post-Enter (6s post-type), and cleared at 5.6s post-Enter.
- [x] On touch/portrait layout, a one-tap chat button appears in the menubar next to Undo/Redo only in private rooms when another peer is present, and tapping it opens and focuses the chat field.
  Evidence: Chromium 390x844 DPR 3 & 360x640 touch verification: chat button hidden solo, visible (40x44px, 0 menubar overflow, 212px total chrome) with peer in private room, hidden in #room=public with peer, tapping opens and focuses #paint-chat; Win98 speech-bubble icon visually inspected.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: mise exec -- task ci passed (betterleaks, biome, shellcheck, prettier, tsc, 158 bun tests, 17 relay tests, vite build).
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: All 4 acceptance criteria have recorded unit and Playwright mobile browser verification evidence.
- [x] No test was deleted, skipped, or weakened
  Evidence: Added 3 new tests in src/render/renderer.test.ts and src/sync/presence.test.ts; 0 tests deleted, skipped, or weakened (158/158 pass).

## Summary

Added viewport-center fallback for peer chat bubbles (src/ui/people.ts), wrapped and viewport-clamped bubble layout (src/render/renderer.ts), Enter/Done 5 s expiry refresh (src/sync/presence.ts, src/ui/chat.ts), and a conditional touch-menubar chat button visible only in private rooms with peers (src/ui/shell.ts, src/ui/chat.ts). Verified via task ci and Playwright mobile touch browser pass.
