---
id: PAINT-39
title: Pasted pictures, dithered to 16 colors
status: todo
labels: [tools, render, deferred]
milestone: m-7
blocked_by: [PAINT-24]
rank: yv
created: 2026-12-26T08:15:31Z
updated: 2026-12-26T08:15:32Z
---

Paste or pick a picture and it lands on the board as 16-color pixel art. Deferred on purpose: it reverses the "no image import" line in SPEC, and screenshots with small text lose legibility at 16 colors. Decide after the rest of M7 has been used; remove the `deferred` label to schedule it (SPEC "Whiteboard extras").

- Sources: Edit → Paste with an image on the clipboard, drag and drop, and File → Insert picture (the system picker, which includes the camera roll on phones).
- At insert, in a worker: downscale so the long side is at most 512 world pixels, Floyd–Steinberg dither to the 16 palette colors, and store a new `image` shape: `x, y, w, h, pixels` (4-bit indices, run-length encoded `Uint8Array`). Baked once, like a fill, so it is identical for every peer.
- At most 128 KB encoded per image; a larger result is downscaled again. The original bytes never leave the device.
- The relay client chunks large updates already; an image must stay inside the relay's room cap, and the app says so when a room is nearly full.
- The public lobby deletes `image` shapes on arrival.
- Update SPEC: remove image import from "Not in scope".

## Acceptance criteria

- [ ] Dithering is deterministic and the encoding round-trips; malformed bytes decode to an empty image instead of throwing in the renderer. Verify: `bun test src/raster` golden buffer for a small gradient, round-trip, and corrupted-bytes cases.
- [ ] Paste, drop, and Insert picture each create one `image` shape no larger than 512 pixels on its long side and 128 KB encoded, and one undo removes it. Verify: browser check with a 4000×3000 photo through each path.
- [ ] The image looks the same in two browser contexts and syncs through the local relay within its limits. Verify: two contexts by screenshot; `task relay:dev` with a fresh joiner.
- [ ] Inserting the largest allowed picture causes no main-thread task over 100 ms at 4× CPU throttle, and File → Insert picture opens the system picker on a phone profile. Verify: Performance trace; emulation at 390×844.
- [ ] The public lobby removes `image` shapes on arrival. Verify: `bun test src/sync` injecting one into a lobby document.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
