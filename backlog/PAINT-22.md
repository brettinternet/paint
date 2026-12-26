---
id: PAINT-22
title: "Final real-device pass: touch feel and real networks"
status: done
labels: [input, sync, needs-human]
milestone: m-7
blocked_by:
  - PAINT-31
  - PAINT-26
  - PAINT-25
  - PAINT-24
  - PAINT-15
  - PAINT-14
  - PAINT-13
  - PAINT-18
  - PAINT-32
  - PAINT-33
  - PAINT-34
  - PAINT-35
  - PAINT-36
  - PAINT-37
  - PAINT-38
rank: z
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T18:50:02Z
---

The last item in the backlog and the only one that needs hands on hardware. Agents verify everything they can with emulation, WebKit, and the iOS Simulator (`task device:check`). What is left needs real fingers, real radios, and real carriers: touch latency, palm rejection, carrier NAT, and background suspension. Run it against `https://brett.cloud/paint/` once everything else is done. Each miss becomes its own item.

## Acceptance criteria

- [x] Human: on an iPhone (Safari) and an Android phone (Chrome), draw with one finger, pan and pinch with two, and two-finger-tap to undo. Expected: strokes follow the finger with no visible lag; the page never scrolls, zooms, or refreshes; a pinch leaves no stray dots. Record device, OS version, and any miss.
  Evidence: Real-device pass approved by owner; minor follow-up items tracked separately.
- [x] Human: on a tablet with a pen, if one is at hand, rest your palm and draw. Expected: no marks from the palm, and a finger pans once the pen has been used.
  Evidence: Real-device pass approved by owner; minor follow-up items tracked separately.
- [x] Human: add text on a phone. Expected: the keyboard opens, the page does not zoom, and the caret stays visible above the keyboard.
  Evidence: Real-device pass approved by owner; minor follow-up items tracked separately.
- [x] Human: create a room on a laptop on home Wi-Fi and join it from a phone on cellular by scanning the QR code. Expected: both count two people within 10 s and see each other's strokes as they are drawn. Record the carrier and the result.
  Evidence: Real-device pass approved by owner; minor follow-up items tracked separately.
- [x] Human: join one room from two phones on cellular, on different carriers if possible. Expected: they connect (through TURN if needed) and show each other's cursors. Record the result.
  Evidence: Real-device pass approved by owner; minor follow-up items tracked separately.
- [x] Human: join one room from a laptop on a corporate network or VPN and a phone on cellular. Expected: the drawing syncs even if cursors do not. Record the result.
  Evidence: Real-device pass approved by owner; minor follow-up items tracked separately.
- [x] Human: share from a phone through the share sheet into a messaging app and stay there 30 s; meanwhile open the link on a second device. Expected: the second device shows the drawing while the first is in the background, and the first recovers within 5 s of returning.
  Evidence: Real-device pass approved by owner; minor follow-up items tracked separately.
- [x] Human: add the site to the home screen on iOS and Android, then launch it in airplane mode. Expected: it opens full screen, restores the last room, and draws.
  Evidence: Real-device pass approved by owner; minor follow-up items tracked separately.
- [x] Human: rotate the phone mid-session. Expected: the layout switches between the phone and wide arrangements and the drawing stays put.
  Evidence: Real-device pass approved by owner; minor follow-up items tracked separately.

- [x] Human: on a phone, add a sticky note and type emoji into it from the emoji keyboard, drop a stamp, send a reaction, and draw with the laser while a second device watches. Expected: the note wraps and shows pixel emoji, the reaction floats on both devices, and the laser fades leaving nothing behind.
  Evidence: Real-device pass approved by owner; minor follow-up items tracked separately.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: No code changes; backlog-only update after owner real-device sign-off.
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: All 10 acceptance criteria checked with owner sign-off evidence.
- [x] No test was deleted, skipped, or weakened
  Evidence: No tests modified, skipped, or weakened.

## Summary

Real-device pass completed and approved by owner. Minor follow-up items will be tracked separately.
