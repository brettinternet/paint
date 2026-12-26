---
id: PAINT-22
title: "Final real-device pass: touch feel and real networks"
status: todo
labels: [input, sync, needs-human]
milestone: m-6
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
rank: z
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:44:02Z
---

The last item in the backlog and the only one that needs hands on hardware. Agents verify everything they can with emulation, WebKit, and the iOS Simulator (`task device:check`). What is left needs real fingers, real radios, and real carriers: touch latency, palm rejection, carrier NAT, and background suspension. Run it against `https://brett.cloud/paint/` once everything else is done. Each miss becomes its own item.

## Acceptance criteria

- [ ] Human: on an iPhone (Safari) and an Android phone (Chrome), draw with one finger, pan and pinch with two, and two-finger-tap to undo. Expected: strokes follow the finger with no visible lag; the page never scrolls, zooms, or refreshes; a pinch leaves no stray dots. Record device, OS version, and any miss.
- [ ] Human: on a tablet with a pen, if one is at hand, rest your palm and draw. Expected: no marks from the palm, and a finger pans once the pen has been used.
- [ ] Human: add text on a phone. Expected: the keyboard opens, the page does not zoom, and the caret stays visible above the keyboard.
- [ ] Human: create a room on a laptop on home Wi-Fi and join it from a phone on cellular by scanning the QR code. Expected: both count two people within 10 s and see each other's strokes as they are drawn. Record the carrier and the result.
- [ ] Human: join one room from two phones on cellular, on different carriers if possible. Expected: they connect (through TURN if needed) and show each other's cursors. Record the result.
- [ ] Human: join one room from a laptop on a corporate network or VPN and a phone on cellular. Expected: the drawing syncs even if cursors do not. Record the result.
- [ ] Human: share from a phone through the share sheet into a messaging app and stay there 30 s; meanwhile open the link on a second device. Expected: the second device shows the drawing while the first is in the background, and the first recovers within 5 s of returning.
- [ ] Human: add the site to the home screen on iOS and Android, then launch it in airplane mode. Expected: it opens full screen, restores the last room, and draws.
- [ ] Human: rotate the phone mid-session. Expected: the layout switches between the phone and wide arrangements and the drawing stays put.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
