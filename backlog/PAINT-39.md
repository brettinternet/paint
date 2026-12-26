---
id: PAINT-39
title: Pasted and dropped pictures (compressed inline WebP/JPEG)
status: todo
labels: [tools, render]
milestone: m-7
blocked_by: [PAINT-24]
rank: yv
created: 2026-12-26T08:15:31Z
updated: 2026-12-26T19:16:40Z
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

- [ ] Image sizing, magic-byte validation, bounds, archive SVG/JSON round-trip, and live-draft stripping work cleanly; malformed or oversized bytes are rejected without throwing. Verify: bun test src/ covering image helpers, doc validation, archive round-trip, and presence draft stripping.
- [ ] Paste, drag-and-drop, and File -> Insert picture each create one image shape with world long side <= 512 px and encoded bytes <= 192 KB, selectable/movable/exportable, and one undo removes it. Verify: browser check with a large photo through drop, insert picker, and paste.
- [ ] Images render in exact z-order with shapes above/below and sync across two browser contexts (and through the local relay within its room cap, warning when near/over cap). Verify: two-context browser check and relay sync test.
- [ ] Inserting a large picture causes no long main-thread stall (worker encoding) and File -> Insert picture opens the file picker on a phone profile (390x844). Verify: browser check on desktop and 390x844 phone emulation.
- [ ] The public lobby deletes image shapes on arrival and blocks local image insertion. Verify: bun test src/sync and src/doc injecting an image shape into a lobby document.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
