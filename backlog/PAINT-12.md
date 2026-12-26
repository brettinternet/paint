---
id: PAINT-12
title: Text tool with retro bitmap font support
status: draft
labels: [tools, ui]
milestone: m-4
blocked_by: [PAINT-9]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Implement click-to-place text editing stored as a text shape in Yjs, and select/bundle a permissively licensed pixel/bitmap font for authentic Retro mode rendering.

## Acceptance criteria

- [ ] Clicking with the Text tool opens inline text entry at world coordinates and commits a text shape to Yjs
- [ ] Retro mode renders text using a bundled bitmap/pixel font with acceptable open-source licensing
- [ ] Text shapes support selection, move, delete, color, and multiplayer sync

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
