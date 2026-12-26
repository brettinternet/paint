---
id: PAINT-13
title: "Export: PNG download, copy image, and share image"
status: todo
labels: [export]
milestone: m-3
blocked_by: [PAINT-4]
rank: m
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T06:28:54Z
---

Get a drawing out of the app and into a chat, a document, or the photo roll in one step (SPEC "Sharing"). SVG export is cut.

- Render from the rasterizer, not from the screen: the bounding box of all shapes, or of the selection when there is one, plus an 8px margin, on white, at an integer scale (2× by default) so pixels stay crisp.
- File → Save as PNG downloads `paint-<date>.png`.
- Edit → Copy image writes the PNG to the clipboard with `ClipboardItem`, using the promise form Safari requires.
- File → Share image calls `navigator.share({files})` where files are shareable (phones: save to Photos, send to a chat) and is hidden elsewhere.
- An export over 16 megapixels drops to 1×; if it is still over, the user gets a message instead of a crashed tab.
- All three commands are disabled on an empty board.

## Acceptance criteria

- [ ] The exported PNG's pixels equal the rasterizer's output for the same bounds and scale, on white, with the 8px margin. Verify: `bun test` comparing decoded PNG pixels to the raster buffer for a small board.
- [ ] With a selection, only the selected shapes are exported. Verify: browser check comparing exported size and content.
- [ ] Copy image puts a PNG on the clipboard in Chromium and WebKit. Verify: read the clipboard item types in browser tooling in both engines.
- [ ] Share image passes one PNG file to `navigator.share` when `navigator.canShare` accepts files, and the command is hidden otherwise. Verify: stub both and assert the call; remove them and check the menu.
- [ ] An export over 16 megapixels drops to 1×, and one still too large shows a message. Verify: the seeded large board.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
