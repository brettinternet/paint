---
id: PAINT-36
title: Emoji in text from a 16-color pixel table
status: todo
labels: [tools, render]
milestone: m-7
blocked_by: [PAINT-12]
rank: yh
created: 2026-12-26T08:15:30Z
updated: 2026-12-26T08:15:32Z
---

Phones type emoji constantly, and the bitmap font draws them as boxes. Add a generated table of pixel emoji so the OS emoji keyboard becomes the picker, with no picker of our own (SPEC "Whiteboard extras").

- `task emoji:build` generates the table once: take a permissively licensed emoji image set at a pinned version (Noto Emoji's images are published under Apache 2.0; confirm, and record the licence in the repo), downscale each emoji to a square cell as tall as the font's line, snap every pixel to the nearest of the 16 palette colors, and treat alpha under 50% as transparent. No dithering at this size.
- Commit the generated table (4-bit cells plus an index by code-point sequence), so builds need no network. Skin-tone variants are left out; they fall back to the base emoji.
- The app loads the table as a lazy chunk the first time a text shape contains an emoji and re-rasterizes those tiles when it arrives. Until then emoji draw as boxes.
- Text layout segments by grapheme cluster (`Intl.Segmenter`). A sequence in the table draws as one cell. An unknown ZWJ or skin-tone sequence falls back to its base emoji. Anything else draws the box.
- Emoji ignore the text color, scale with the text scale, and wrap in notes like a one-character word.
- While editing, the textarea shows the system's emoji; the committed pixels are ours. Text without emoji keeps the no-jump guarantee; a line with emoji may shift by a few pixels on commit.

## Acceptance criteria

- [ ] The table is reproducible and licensed: running `task emoji:build` twice gives identical bytes, and the source set's licence and version are recorded. Verify: compare checksums of two runs; the licence file is present and README names it.
- [ ] Mixed text rasterizes correctly: Latin with emoji, a ZWJ sequence, a skin-tone variant falling back to its base, and an unknown symbol drawing the box. Verify: `bun test src/raster` golden buffers at scales 1 and 2.
- [ ] The table is lazy: it is absent from the entry chunk, a board without emoji never requests it, and the first emoji triggers one request followed by a re-raster. Verify: inspect `dist/` chunks; watch the network panel on both kinds of board.
- [ ] The table is at most 200 KB compressed. Verify: brotli size of the built asset.
- [ ] Emoji typed or pasted into text and notes look the same in two browser contexts and in an exported PNG. Verify: two contexts by screenshot at the same camera; export and compare.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
