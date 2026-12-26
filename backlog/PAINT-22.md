---
id: PAINT-22
title: "Real-device pass: touch feel and cross-network joins"
status: todo
labels: [input, sync, needs-human]
milestone: m-2
blocked_by: [PAINT-4, PAINT-19, PAINT-20, PAINT-21, PAINT-18]
rank: h
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:27:54Z
---

Emulation cannot judge touch latency, palm rejection, or how real networks treat WebRTC. Someone with devices runs this list once M2 is published and records what they see. Each miss becomes its own item, and the join results show how much the relay milestone (M6) matters in practice.

## Acceptance criteria

- [ ] Human: on an iPhone (Safari) and an Android phone (Chrome), open the published site, draw with one finger, pan and pinch with two, and two-finger-tap to undo. Expected: strokes follow the finger with no visible lag; the page never scrolls, zooms, or refreshes; a pinch leaves no stray dots. Record device, OS version, and any miss.
- [ ] Human: on a tablet with a pen, if one is at hand, rest your palm and draw. Expected: no marks from the palm, and a finger pans once the pen has been used.
- [ ] Human: create a room on a laptop on home Wi-Fi and join it from a phone on cellular by scanning the QR code. Expected: both show "2 people here" within 10 s and see each other's strokes as they are drawn. Record the carrier and the result.
- [ ] Human: join one room from two phones on cellular, on different carriers if possible. Record whether they connect; a failure here is the strict-NAT case.
- [ ] Human: join one room from a laptop on a corporate network or VPN and a phone on cellular. Record the result.
- [ ] Human: share from a phone through the share sheet into a messaging app, stay there 30 s, and return. Expected: the indicator recovers and the room matches the other device within 5 s.
- [ ] Human: rotate the phone mid-session. Expected: the layout switches between phone and wide arrangements and the drawing stays under the same world position.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
