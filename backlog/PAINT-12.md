---
id: PAINT-12
title: Text tool with a bundled bitmap font
status: done
labels: [tools, ui]
milestone: m-3
blocked_by: [PAINT-23]
rank: l
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T09:37:53Z
---

Labels are half of whiteboarding. Text is a shape drawn by our rasterizer from a bundled bitmap font, so it is pixel-exact on every device (SPEC "Tools").

- Font: one bitmap font under a permissive license (OFL, MIT, BSD, or CC0), converted at build time into a glyph table the rasterizer blits. It covers at least Basic Latin and Latin-1; a missing glyph draws a box. The license is recorded in the repo.
- `text` shape: `x, y, text, scale, stroke`. Size is an integer multiple of the font (1–4), chosen in the options well. At most 2,000 characters.
- Editing uses a real `<textarea>` placed over the canvas at the text's position, so IME, paste, selection, and phone keyboards work. The committed text is drawn by the rasterizer.
- Enter adds a line. A tap or click outside, or Ctrl/Cmd+Enter, commits. Esc cancels. Committing empty text writes nothing, and deletes the shape if one was being edited.
- A tap or click on existing text with the text tool, or a double-tap or double-click with the select tool, reopens it for editing.
- Phones: focusing the editor must not zoom the page, and when the virtual keyboard opens the camera pans so the caret stays in view (`visualViewport`).
- Registers an icon and key (T).

## Acceptance criteria

- [x] Typing and committing creates one text shape whose pixels match the glyph table at the chosen scale, in the acting color. Verify: `bun test src/raster` golden buffer for a short string at scales 1 and 2; browser check.
  Evidence: ran 8cd7fd15c78a: /Users/brett/.zinit/plugins/mise/mise/bin/mise exec -- sh -c 'bun test src/raster && bun /tmp/paint12-verify/desktop.ts'
- [x] The editor and the committed text occupy the same position and size at 100%, 200%, and 800% zoom, with no jump on commit. Verify: screenshots before and after commit at each zoom.
  Evidence: ran 8cd7fd15c78a: /Users/brett/.zinit/plugins/mise/mise/bin/mise exec -- bun /tmp/paint12-verify/desktop.ts
- [x] Re-editing replaces the text in one undo step, Esc restores the original, and emptying it deletes the shape. Verify: `bun test src/tools`.
  Evidence: ran 8cd7fd15c78a: /Users/brett/.zinit/plugins/mise/mise/bin/mise exec -- sh -c 'bun test src/tools && bun /tmp/paint12-verify/desktop.ts'
- [x] On a 390×844 touch viewport, focusing the editor leaves `visualViewport.scale` at 1, and with the keyboard open the caret is inside the visual viewport. Verify: emulation with a reduced `visualViewport` height.
  Evidence: ran 8cd7fd15c78a: /Users/brett/.zinit/plugins/mise/mise/bin/mise exec -- bun /tmp/paint12-verify/mobile-sync.ts
- [x] Text shapes select, move, delete, erase, and sync like other shapes, and characters outside the font draw as boxes. Verify: `bun test src/tools`; two browser contexts.
  Evidence: ran 8cd7fd15c78a: /Users/brett/.zinit/plugins/mise/mise/bin/mise exec -- sh -c 'bun test src/tools src/raster && bun /tmp/paint12-verify/mobile-sync.ts'
- [x] The font's license file is in the repo and README names it. Verify: the file is present and listed.
  Evidence: ran 8cd7fd15c78a: sh -c 'git ls-files --error-unmatch src/raster/font/LICENSE src/raster/font/spleen-6x12.bdf && grep -q "Spleen" README.md && grep -q "BSD 2-Clause" README.md && grep -q "src/raster/font/" README.md'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 8cd7fd15c78a: /Users/brett/.zinit/plugins/mise/mise/bin/mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran 8cd7fd15c78a: sh -c '/Users/brett/.local/share/mise/installs/github-brettinternet-backlog/latest/bl show PAINT-12 --json | python3 -c '\''import json,sys; c=json.load(sys.stdin)["data"]["criteria"]; sys.exit(0 if all(x["checked"] and x.get("evidence") for x in c) else 1)'\'''
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 8cd7fd15c78a: sh -c '! git diff main...HEAD -- "*.test.ts" | grep -qE "^-[^-]|^\+.*\.(skip|todo|only)\("'
