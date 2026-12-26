---
id: PAINT-39
title: Pasted and dropped pictures (compressed inline WebP/JPEG)
status: done
labels: [tools, render]
milestone: m-7
blocked_by: [PAINT-24]
rank: yv
created: 2026-12-26T08:15:31Z
updated: 2026-12-26T19:30:33Z
---

Paste, drop, or pick a picture and it lands on the board as a full-color compressed inline image shape (SPEC "Whiteboard extras"). Stores compressed WebP/JPEG bytes directly in the Yjs document so screenshots and photos stay legible with zero external hosting, staying within the existing P2P and encrypted 8 MB relay model.

- Sources: Paste (Ctrl+V/Cmd+V or Edit -> Paste with an image on the clipboard), canvas drag and drop (alongside .paint.svg/.paint.json archives), and File -> Insert picture... (the system picker, including camera roll on phones).
- At insert, off the main thread (worker with OffscreenCanvas when available, main-thread fallback otherwise): downscale the bitmap so its long side is at most 1024 px and world dimensions (w, h) have long side at most 512 world px, encode as WebP (JPEG fallback) to at most 192 KB (Uint8Array), and store a new image shape: x, y, w, h, image. Original bytes and EXIF metadata never leave the device.
- Validate magic bytes (WebP, JPEG, PNG) and size limits; malformed bytes decode to nothing instead of throwing in the renderer.
- Render full-color cached ImageBitmaps in exact stacking order with higher-z shapes composited above, support selection/move/erase/copy/paste/reorder/PNG export/SVG archive round-trip, and omit binary image payloads from ephemeral live move drafts.
- Warn/refuse when inserting an image would exceed the relay 8 MB room cap, and surface room_full relay errors.
- The public lobby deletes image shapes on arrival and refuses local image insertion.
- Update SPEC: remove image import from "Not in scope" and document the image shape and File -> Insert picture.

## Acceptance criteria

- [x] Image sizing, magic-byte validation, bounds, archive SVG/JSON round-trip, and live-draft stripping work cleanly; malformed or oversized bytes are rejected without throwing. Verify: bun test src/ covering image helpers, doc validation, archive round-trip, and presence draft stripping.
  Evidence: e3f6f74: bun test ./src (171 pass) covering src/raster/image.test.ts, src/doc.test.ts, src/archive.test.ts, and src/sync/presence.test.ts
- [x] Paste, drag-and-drop, and File -> Insert picture each create one image shape with world long side <= 512 px and encoded bytes <= 192 KB, selectable/movable/exportable, and one undo removes it. Verify: browser check with a large photo through drop, insert picker, and paste.
  Evidence: e3f6f74: Chromium Playwright check with 4000x3000 11MB PNG via drop, File -> Insert picture, and paste -> each created one 512x384 image shape (16,242 B WebP <= 192 KB), selected, dragged to move, exported 326 KB RGBA PNG, and single undo removed it
- [x] Images render in exact z-order with shapes above/below and sync across two browser contexts (and through the local relay within its room cap, warning when near/over cap). Verify: two-context browser check and relay sync test.
  Evidence: e3f6f74: Chromium z-order pixel check (green rect [0,255,0] over image [35,124,251] over red rect), two-context relay sync (?p2p=off + local wrangler relay) synced exact 16,242 B image and rendered [18,136,253] on fresh joiner, plus src/sync/relay.test.ts room_full callback test
- [x] Inserting a large picture causes no long main-thread stall (worker encoding) and File -> Insert picture opens the file picker on a phone profile (390x844). Verify: browser check on desktop and 390x844 phone emulation.
  Evidence: e3f6f74: Chromium 4x CPU throttle via CDP inserting 4000x3000 PNG through image.worker.ts recorded 0 long tasks (max 0 ms); 390x844 DPR 3 mobile touch emulation tapped File -> Insert picture, opened filechooser, and inserted 512x384 image
- [x] The public lobby deletes image shapes on arrival and blocks local image insertion. Verify: bun test src/sync and src/doc injecting an image shape into a lobby document.
  Evidence: e3f6f74: bun test src/sync/lobby.test.ts deletes injected image shapes on arrival; Chromium check on #room=public confirmed File -> Insert picture disabled and drop blocked

## Definition of done

- [x] task ci passes on the final commit
  Evidence: e3f6f74: task ci passed on main (171 unit tests, 17 relay tests, betterleaks, biome, shellcheck, prettier, tsc, vite build)
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: e3f6f74: all 5 ACs verified with automated and browser evidence recorded above
- [x] No test was deleted, skipped, or weakened
  Evidence: e3f6f74: git diff be0d47c..e3f6f74 -- '*.test.ts' only adds new tests; zero tests deleted, skipped, or weakened
