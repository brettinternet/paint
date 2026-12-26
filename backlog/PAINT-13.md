---
id: PAINT-13
title: "Export: PNG download, copy image, and share image"
status: done
labels: [export]
milestone: m-3
blocked_by: [PAINT-4]
rank: m
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T09:53:26Z
---

Get a drawing out of the app and into a chat, a document, or the photo roll in one step (SPEC "Sharing"). SVG export is cut.

- Render from the rasterizer, not from the screen: the bounding box of all shapes, or of the selection when there is one, plus an 8px margin, on white, at an integer scale (2× by default) so pixels stay crisp.
- File → Save as PNG downloads `paint-<date>.png`.
- Edit → Copy image writes the PNG to the clipboard with `ClipboardItem`, using the promise form Safari requires.
- File → Share image calls `navigator.share({files})` where files are shareable (phones: save to Photos, send to a chat) and is hidden elsewhere.
- An export over 16 megapixels drops to 1×; if it is still over, the user gets a message instead of a crashed tab.
- All three commands are disabled on an empty board.

## Acceptance criteria

- [x] The exported PNG's pixels equal the rasterizer's output for the same bounds and scale, on white, with the 8px margin. Verify: `bun test` comparing decoded PNG pixels to the raster buffer for a small board.
  Evidence: ran 0ccb27efad89: bun test src/raster/png.test.ts # decoded PNG pixels equal independently drawn raster + 8px margin at 2x
- [x] With a selection, only the selected shapes are exported. Verify: browser check comparing exported size and content.
  Evidence: claimed 0ccb27efad89: playwright-cli (Chromium+WebKit): rects at (0,0,10x10 red) and (100,100,20x20 blue); full Save as PNG 272x272 with red+blue+white; select blue only -> 72x72 (20+16)*2 with blue+white only
- [x] Copy image puts a PNG on the clipboard in Chromium and WebKit. Verify: read the clipboard item types in browser tooling in both engines.
  Evidence: claimed 0ccb27efad89: Edit > Copy image via menu click: Chromium navigator.clipboard.read() types [image/png], 272x272; WebKit (clipboard.read denied in automation) Cmd+V paste event clipboardData items [string:image/png, file:image/png], 272x272; message 'Image copied' in both
- [x] Share image passes one PNG file to `navigator.share` when `navigator.canShare` accepts files, and the command is hidden otherwise. Verify: stub both and assert the call; remove them and check the menu.
  Evidence: claimed 0ccb27efad89: Chromium+WebKit: canShare removed -> File menu = [New room, Save as PNG]; canShare/share stubbed -> File menu adds Share image; menu click calls share({files}) with one File paint-<date>.png type image/png
- [x] An export over 16 megapixels drops to 1×, and one still too large shows a message. Verify: the seeded large board.
  Evidence: claimed 0ccb27efad89: Chromium+WebKit ?seed=1000: bounds 2476x2478 (24.5MP at 2x) -> exported 2476x2478 PNG at 1x; ?seed=5000: 5320x5356 (28.5MP at 1x) -> no download, message 'Too large to export; select less'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 0ccb27efad89: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran 0ccb27efad89: sh -c '/Users/brett/.local/share/mise/installs/github-brettinternet-backlog/latest/bl show PAINT-13 --json | jq -e '\''.data.criteria | all(.checked and ((.evidence // "") != ""))'\''' # all AC checked, each with evidence
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 0ccb27efad89: git diff --exit-code --stat main...HEAD -- '*.test.ts' ':!src/raster/png.test.ts' # no existing test file changed vs main
