---
id: PAINT-33
title: "Sticky notes: opaque text with a card color and word wrap"
status: done
labels: [tools, ui]
milestone: m-7
blocked_by: [PAINT-12]
rank: y3
created: 2026-12-26T08:15:30Z
updated: 2026-12-26T11:15:42Z
---

Paint's text tool had an opaque mode that filled the text box with a color. That is a sticky note. No new tool and no new shape type: a note is a `text` shape with a card color and a wrap width (SPEC "Whiteboard extras").

- The Text options gain a card row: Plain (today's transparent text), then the light palette colors as note colors, yellow first (yellow, cyan, lime, magenta, white, silver). With a card color chosen, a width row appears: S, M, L (96, 160, 240 world pixels).
- Data: `fill` is the card color and `w` the wrap width. Height is never stored; it follows from the wrapped lines. Add both to the text shape's handling in `src/doc.ts`.
- Word wrap lives in the rasterizer as a pure function of text, width, and scale: break at spaces, split a word longer than the line by character, honor explicit newlines. Font metrics are fixed, so every peer breaks lines identically.
- Card: a filled rectangle with 4px padding (times the text scale) and a 2px hard shadow in dark grey along the right and bottom. Text in the acting color.
- The editor wraps at the same width and shows the card color while typing, so nothing moves on commit.
- A note selects, moves, erases, copies, and exports as one shape, and its hit area is the whole card. An empty note commits nothing.
- A build that predates notes shows the same shape as plain unwrapped text, because unknown fields are preserved and ignored.

## Acceptance criteria

- [x] Wrapping is deterministic: it breaks at spaces, splits overlong words, honors newlines, and never draws outside the card. Verify: `bun test src/raster` golden buffers for a short note at S width, an overlong word, and explicit newlines at scales 1 and 2.
  Evidence: ran 856ae1b5211c: mise exec -- bun test src/raster
- [x] A note is one `text` shape with `fill` and `w`; it moves, deletes, erases, copies, and undoes as a unit, and a tap anywhere on the card selects it. Verify: `bun test src/tools`.
  Evidence: ran 856ae1b5211c: mise exec -- bun test src/tools
- [x] The editor and the committed note match in position, width, and line breaks at 100%, 200%, and 800% zoom. Verify: screenshots before and after commit at each zoom.
  Evidence: ran 856ae1b5211c: mise exec node -- sh -c 'node /tmp/paint33-v2/ac3.mjs chromium && node /tmp/paint33-v2/ac3.mjs webkit'
- [x] Card color and width are chosen by touch in the options popup on the phone layout and in the well on the wide layout; Plain restores transparent text. Verify: emulated interaction at 390×844 and 1280×800.
  Evidence: ran 856ae1b5211c: mise exec node -- node /tmp/paint33-v2/ac45.mjs
- [x] Two browser contexts render the same note pixel-identically, and it appears in an exported PNG. Verify: two contexts by screenshot at the same camera; export and compare.
  Evidence: ran 856ae1b5211c: mise exec node -- node /tmp/paint33-v2/ac45.mjs

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 856ae1b5211c: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran 856ae1b5211c: sh -c '/Users/brett/.local/share/mise/installs/github-brettinternet-backlog/latest/bl show PAINT-33 --json | jq -e "[.data.criteria[] | select(.checked and ((.evidence // \"\") | startswith(\"ran \") | not))] | length == 0"'
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 856ae1b5211c: sh -c 'git diff --exit-code --diff-filter=D main...HEAD -- '\''*.test.ts'\'' >/dev/null && ! git diff main...HEAD -- '\''*.test.ts'\'' | grep -E '\''^-[^-]|\.skip\(|\.todo\('\'''
