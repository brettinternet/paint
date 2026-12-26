---
id: PAINT-37
title: "Stamp tool: stick or react with emoji"
status: done
labels: [tools, sync, ui]
milestone: m-7
blocked_by: [PAINT-36, PAINT-19]
rank: yl
created: 2026-12-26T08:15:30Z
updated: 2026-12-26T10:31:19Z
---

One tap to drop an emoji on the board, or to send one that floats away. The retro precedent is the Kid Pix stamp (SPEC "Whiteboard extras").

- A new tool, Stamp (key S), with its own 16×16 icon. It is the eleventh tool; the phone strip must still fit one row at 360 px.
- Options: a quick palette of 24 emoji picked for whiteboarding (thumbs up and down, check, cross, heart, star, question, exclamation, lightbulb, fire, eyes, party, a few faces, and red, yellow, green, and blue dots for voting), a size row (2×, 3×, 4×), and a Stick / React switch.
- Stick: a tap commits a `text` shape holding that one emoji at the chosen scale, centered on the tap. There is no stamp shape type, so it selects, moves, erases, copies, and exports like any text. Draft-then-commit: dragging before release positions it.
- React: a tap sends the emoji on the `live` action. It floats up from that world position and fades over 2 s on every client's overlay. Nothing is stored. At most 5 reactions per second per peer, enforced on send and on receive.
- With `prefers-reduced-motion`, a reaction fades in place instead of floating.

## Acceptance criteria

- [x] Stick commits exactly one `text` shape with one emoji at the chosen scale, centered on the tap, and one undo removes it. Verify: `bun test src/tools`.
  Evidence: ran 83a0654b7027: bun test src/tools
- [x] A reaction sent in context A floats at the same world position in B and is gone within 3 s, with both documents unchanged. Verify: two browser contexts with timed screenshots; compare shape lists.
  Evidence: claimed 83a0654b7027: Playwright, two isolated contexts peered over Trystero in one room, same camera: A tapped React 🎉; onReaction in A and B both reported world (234,147). B canvas bbox top 180px@200ms -> 150px@1100ms (rose), gone in the 3000ms screenshot (only A's cursor left). doc.shapes() JSON identical before/after in A and B (0 shapes).
- [x] Reactions beyond 5 per second from one peer are dropped on receive. Verify: `bun test src/sync` on the receive path.
  Evidence: ran 83a0654b7027: bun test src/sync
- [x] At 360 px width the phone strip shows all eleven tools in one row with targets at least 32×44 CSS px, and the quick-palette cells in the options popup are at least 36×36. Verify: emulated measurement at 360×740.
  Evidence: claimed 83a0654b7027: Playwright 360x740 isMobile hasTouch DPR2: 11 .toolbox .tool all at top=630 (one row), each 32x44 CSS px, right edge 356; Stamp options popup: 24 .choice.emoji cells each 36x36 with pixel-emoji img, popup right 298.
- [x] Every quick-palette emoji exists in the emoji table. Verify: `bun test` looking up each one.
  Evidence: ran 83a0654b7027: bun test src/raster
- [x] With reduced motion emulated, a reaction fades without moving. Verify: emulate `prefers-reduced-motion: reduce` and compare two timed screenshots.
  Evidence: claimed 83a0654b7027: Playwright emulateMedia reducedMotion=reduce on B: reaction bbox top 186px at 200ms and 186px at 1400ms (no movement); screenshots show the emoji faded at 1400ms.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 83a0654b7027: task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ 83a0654 (session 01a2b1e3-bf14-77ac-912e-bf720b00ed9e): all 6 ACs + DoD 1/3 verified
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed 83a0654b7027: git diff 008f2e6..HEAD: tests only added (stamp tools tests, presence reaction tests, raster palette lookup); none deleted, skipped, or loosened.
