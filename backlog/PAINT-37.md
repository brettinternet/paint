---
id: PAINT-37
title: "Stamp tool: stick or react with emoji"
status: todo
labels: [tools, sync, ui]
milestone: m-7
blocked_by: [PAINT-36, PAINT-19]
rank: yl
created: 2026-12-26T08:15:30Z
updated: 2026-12-26T08:15:32Z
---

One tap to drop an emoji on the board, or to send one that floats away. The retro precedent is the Kid Pix stamp (SPEC "Whiteboard extras").

- A new tool, Stamp (key S), with its own 16×16 icon. It is the eleventh tool; the phone strip must still fit one row at 360 px.
- Options: a quick palette of 24 emoji picked for whiteboarding (thumbs up and down, check, cross, heart, star, question, exclamation, lightbulb, fire, eyes, party, a few faces, and red, yellow, green, and blue dots for voting), a size row (2×, 3×, 4×), and a Stick / React switch.
- Stick: a tap commits a `text` shape holding that one emoji at the chosen scale, centered on the tap. There is no stamp shape type, so it selects, moves, erases, copies, and exports like any text. Draft-then-commit: dragging before release positions it.
- React: a tap sends the emoji on the `live` action. It floats up from that world position and fades over 2 s on every client's overlay. Nothing is stored. At most 5 reactions per second per peer, enforced on send and on receive.
- With `prefers-reduced-motion`, a reaction fades in place instead of floating.

## Acceptance criteria

- [ ] Stick commits exactly one `text` shape with one emoji at the chosen scale, centered on the tap, and one undo removes it. Verify: `bun test src/tools`.
- [ ] A reaction sent in context A floats at the same world position in B and is gone within 3 s, with both documents unchanged. Verify: two browser contexts with timed screenshots; compare shape lists.
- [ ] Reactions beyond 5 per second from one peer are dropped on receive. Verify: `bun test src/sync` on the receive path.
- [ ] At 360 px width the phone strip shows all eleven tools in one row with targets at least 32×44 CSS px, and the quick-palette cells in the options popup are at least 36×36. Verify: emulated measurement at 360×740.
- [ ] Every quick-palette emoji exists in the emoji table. Verify: `bun test` looking up each one.
- [ ] With reduced motion emulated, a reaction fades without moving. Verify: emulate `prefers-reduced-motion: reduce` and compare two timed screenshots.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
