---
id: PAINT-8
title: "Responsive Win98 shell: toolbox, options well, and palette on desktop and phone"
status: done
labels: [ui]
milestone: m-1
blocked_by: [PAINT-1]
rank: "4"
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T07:59:14Z
---

Build the Paint window as static DOM and CSS around the canvas: one DOM tree, two CSS grid arrangements (SPEC "UI", with layout diagrams).

- Chrome: `#c0c0c0` face, 2px outset and inset bevels, navy title bar, a bundled pixel UI font with a permissive license and a system fallback.
- Wide layout (landscape, or at least 640 CSS px wide): title bar, menu bar slot, toolbox on the left with the options well under it, palette along the bottom, status bar slot.
- Phone portrait layout: title bar, menu bar slot with undo and redo buttons, canvas, a one-row tool strip, palette. Tapping the active tool again opens its options as a popup above the strip. The status bar is hidden.
- The title bar has slots at the right for the connection indicator and the Share button, filled in M2.
- Tool registry: each tool supplies id, label, 16×16 icon, shortcut, and options panel, and the toolbox renders from the registry. Tools register themselves in their own items. Icons are our own pixel-art SVGs, scaled by whole numbers with `image-rendering: pixelated`.
- Palette: the 16 Win95 colors in 2 rows of 8 plus the primary/secondary swatch. Click or tap sets primary, right-click or long-press sets secondary, activating the swatch swaps them.
- A small state store for the active tool, primary and secondary color, and per-tool options, readable by tools.
- Sizing on coarse pointers: tool and command targets at least 32×44 CSS px, palette cells at least 36×28. Safe-area insets are padded. Controls are real `<button>` elements with accessible names and visible focus.

Out of scope: menu contents and shortcuts (next item), Share behavior (M2), concrete tools.

## Acceptance criteria

- [x] At 1280×800 the layout matches Paint: toolbox left with the options well, palette bottom, status bar, canvas filling the rest. Verify: browser screenshot.
  Evidence: ran f08a6ddcdbc8: env PAINT_URL=http://localhost:5188/paint/ node /tmp/paint8-verify/verify.mjs 1
- [x] At 390×844 portrait with touch emulation the toolbox is one row above the palette, ten registered stub tools are all visible without scrolling at 360 px width, total chrome is at most 220 CSS px tall, and nothing overflows horizontally. Verify: emulated screenshots at 390×844 and 360×740; measure with `getBoundingClientRect`.
  Evidence: ran f08a6ddcdbc8: env PAINT_URL=http://localhost:5188/paint/ node /tmp/paint8-verify/verify.mjs 2
- [x] At 844×390 landscape the wide layout is used and the canvas keeps at least 60% of the viewport height. Verify: emulated screenshot and measurement.
  Evidence: ran f08a6ddcdbc8: env PAINT_URL=http://localhost:5188/paint/ node /tmp/paint8-verify/verify.mjs 3
- [x] Click or tap sets the primary color, right-click and long-press set the secondary, and activating the swatch swaps them; the swatch always shows both. Verify: pointer and touch emulation; read the state store.
  Evidence: ran f08a6ddcdbc8: env PAINT_URL=http://localhost:5188/paint/ node /tmp/paint8-verify/verify.mjs 4
- [x] On coarse pointers every tool and command target is at least 32×44 CSS px and every palette cell at least 36×28. Verify: script over button rects under `(pointer: coarse)` emulation.
  Evidence: ran f08a6ddcdbc8: env PAINT_URL=http://localhost:5188/paint/ node /tmp/paint8-verify/verify.mjs 5
- [x] Tapping the active tool on the phone layout opens its options as a popup that closes on an outside tap; on the wide layout the same options sit in the well. Verify: emulated interaction with a stub tool that registers two options.
  Evidence: ran f08a6ddcdbc8: env PAINT_URL=http://localhost:5188/paint/ node /tmp/paint8-verify/verify.mjs 6
- [x] The bundled UI font's license permits redistribution and is recorded in the repo. Verify: the license file sits next to the font and README names it.
  Evidence: ran f08a6ddcdbc8: sh -c 'ls src/ui/fonts/*.woff2 && grep -q "SIL Open Font License, Version 1.1" src/ui/fonts/OFL.txt && grep -q "Pixelify Sans" README.md && grep -q "OFL.txt" README.md'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran f08a6ddcdbc8: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran f08a6ddcdbc8: sh -c 'mise exec github:brettinternet/backlog -- bl show PAINT-8 --json | python3 -c "import json,sys; c=json.load(sys.stdin)[\"data\"][\"criteria\"]; sys.exit(0 if c and all(x[\"checked\"] and x.get(\"evidence\") for x in c) else 1)"'
- [x] No test was deleted, skipped, or weakened
  Evidence: ran f08a6ddcdbc8: sh -c 'test -z "$(git diff --name-only --diff-filter=DMR "$(git merge-base main HEAD)" HEAD -- "*.test.*" "*.spec.*")"'
