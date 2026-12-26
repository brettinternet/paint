---
id: PAINT-12
title: Text tool with a bundled bitmap font
status: todo
labels: [tools, ui]
milestone: m-3
blocked_by: [PAINT-23]
rank: l
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T06:28:53Z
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

- [ ] Typing and committing creates one text shape whose pixels match the glyph table at the chosen scale, in the acting color. Verify: `bun test src/raster` golden buffer for a short string at scales 1 and 2; browser check.
- [ ] The editor and the committed text occupy the same position and size at 100%, 200%, and 800% zoom, with no jump on commit. Verify: screenshots before and after commit at each zoom.
- [ ] Re-editing replaces the text in one undo step, Esc restores the original, and emptying it deletes the shape. Verify: `bun test src/tools`.
- [ ] On a 390×844 touch viewport, focusing the editor leaves `visualViewport.scale` at 1, and with the keyboard open the caret is inside the visual viewport. Verify: emulation with a reduced `visualViewport` height.
- [ ] Text shapes select, move, delete, erase, and sync like other shapes, and characters outside the font draw as boxes. Verify: `bun test src/tools`; two browser contexts.
- [ ] The font's license file is in the repo and README names it. Verify: the file is present and listed.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
