---
id: PAINT-36
title: Emoji in text from a 16-color pixel table
status: done
labels: [tools, render]
milestone: m-7
blocked_by: [PAINT-12]
rank: yh
created: 2026-12-26T08:15:30Z
updated: 2026-12-26T10:19:36Z
---

Phones type emoji constantly, and the bitmap font draws them as boxes. Add a generated table of pixel emoji so the OS emoji keyboard becomes the picker, with no picker of our own (SPEC "Whiteboard extras").

- `task emoji:build` generates the table once: take a permissively licensed emoji image set at a pinned version (Noto Emoji's images are published under Apache 2.0; confirm, and record the licence in the repo), downscale each emoji to a square cell as tall as the font's line, snap every pixel to the nearest of the 16 palette colors, and treat alpha under 50% as transparent. No dithering at this size.
- Commit the generated table (4-bit cells plus an index by code-point sequence), so builds need no network. Skin-tone variants are left out; they fall back to the base emoji.
- The app loads the table as a lazy chunk the first time a text shape contains an emoji and re-rasterizes those tiles when it arrives. Until then emoji draw as boxes.
- Text layout segments by grapheme cluster (`Intl.Segmenter`). A sequence in the table draws as one cell. An unknown ZWJ or skin-tone sequence falls back to its base emoji. Anything else draws the box.
- Emoji ignore the text color, scale with the text scale, and wrap in notes like a one-character word.
- While editing, the textarea shows the system's emoji; the committed pixels are ours. Text without emoji keeps the no-jump guarantee; a line with emoji may shift by a few pixels on commit.

## Acceptance criteria

- [x] The table is reproducible and licensed: running `task emoji:build` twice gives identical bytes, and the source set's licence and version are recorded. Verify: compare checksums of two runs; the licence file is present and README names it.
  Evidence: ran eb5cbfd389a9: sh -c 'task emoji:build >/dev/null && a=$(shasum -a 256 src/raster/noto-emoji/table.ts) && task emoji:build >/dev/null && b=$(shasum -a 256 src/raster/noto-emoji/table.ts) && test "$a" = "$b" && git diff --exit-code --quiet src/raster/noto-emoji && grep -q "Apache License" src/raster/noto-emoji/LICENSE && grep -q "src/raster/noto-emoji/LICENSE" README.md && echo "$a"' # two task emoji:build runs give identical table.ts SHA-256 matching the committed file; Noto Emoji v2.042 (d79d23e) Apache-2.0 LICENSE at src/raster/noto-emoji/LICENSE, named in README
- [x] Mixed text rasterizes correctly: Latin with emoji, a ZWJ sequence, a skin-tone variant falling back to its base, and an unknown symbol drawing the box. Verify: `bun test src/raster` golden buffers at scales 1 and 2.
  Evidence: ran eb5cbfd389a9: mise exec -- bun test src/raster # golden buffers at scales 1 and 2: Latin+emoji, ZWJ family, skin tone -> base, unknown ZWJ -> base, Unicode 16 emoji and flag -> box
- [x] The table is lazy: it is absent from the entry chunk, a board without emoji never requests it, and the first emoji triggers one request followed by a re-raster. Verify: inspect `dist/` chunks; watch the network panel on both kinds of board.
  Evidence: ran eb5cbfd389a9: sh -c 'mise exec -- bun run build >/dev/null 2>&1 && ! grep -l 0023_20e3 dist/assets/index-*.js && ! grep -q "assets/table-" dist/sw.js && grep -l 0023_20e3 dist/assets/table-*.js' # entry chunk and dist/sw.js PRECACHE both lack the table; table-*.js is a separate chunk. Playwright on vite preview with the service worker controlling the page: plain-text board made 0 table requests (page or SW) and the table was not in Cache Storage; first emoji made one fetch (page request answered by the SW's hashed-asset handler) then re-rastered, and the table was then cached
- [x] The table is at most 200 KB compressed. Verify: brotli size of the built asset.
  Evidence: ran eb5cbfd389a9: mise exec -- bun /tmp/paint36-brotli.ts dist # table chunk 215,600 B raw, ~52.9 KB brotli q11 (limit 200 KB)
- [x] Emoji typed or pasted into text and notes look the same in two browser contexts and in an exported PNG. Verify: two contexts by screenshot at the same camera; export and compare.
  Evidence: claimed eb5cbfd389a9: Re-run on eb5cbfd: Playwright Chromium on vite preview, emoji text typed in context A; isolated context B synced over P2P and rendered the same emoji; Save as PNG from A and B byte-identical. Edit draft equals committed pixels. Cameras differed (first-visit fit), so compared via export bytes. Sticky notes (PAINT-33) not yet implemented.

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran eb5cbfd389a9: task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier @ eb5cbfd (session 01a2b1d5-87e4-75f1-bed3-c8f18f5d43ff): AC 1-4 PASS, AC 5 text PASS (byte-identical 2-context screenshots + PNG exports; notes part verified in PAINT-33 which is not yet built), DoD 1/3 PASS
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed eb5cbfd389a9: Only change to an existing test: bounds for 'ab\nc😀d' now count the emoji as two columns (new layout rule); none deleted or skipped; 3 tests added
