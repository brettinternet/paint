---
id: PAINT-21
title: "Share: link, QR code, native share sheet, and arrival view"
status: todo
labels: [ui]
milestone: m-2
blocked_by: [PAINT-6, PAINT-7, PAINT-17]
rank: f
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:27:54Z
---

Sharing is the front door: one tap gets someone else into the room, on any device (SPEC "Sharing").

- A Share button in the title bar on every layout, plus Room → Share, Room → Copy link, and Room → Show QR code.
- Where `navigator.share` exists (phones), Share opens the native share sheet with the room URL. Elsewhere it opens a Win98 dialog: the link in a read-only field, already selected; a Copy button that confirms with "Copied"; and a QR code of the link.
- Show QR code opens that dialog on any device, for joining in person or handing a room from desktop to phone.
- The QR code is drawn as crisp pixels from a small library at error-correction level M and must scan for an 88-character link.
- Arrival view: a first visit to a room (no saved camera) fits the camera to the content when the first sync completes, at most 200%. With nothing to show it stays at the origin. A return visit keeps its saved camera.
- Nothing stands between opening a link and drawing: no modal, no name prompt.
- Replace the scaffold's placeholder Open Graph image with a real pixel-art preview card.

## Acceptance criteria

- [ ] With `navigator.share` present, Share calls it with the exact room URL; without it, the dialog opens with the link selected. Verify: stub `navigator.share` in browser tooling and assert its argument; delete it and check the dialog.
- [ ] Copy puts the exact URL, hash included, on the clipboard and confirms; when the clipboard is denied the link stays selected for manual copy and the user is told. Verify: read the clipboard in browser tooling; deny the permission and check the fallback.
- [ ] The QR code decodes to the exact room URL. Verify: decode the generated matrix in `bun test` with a QR reader dev dependency, or decode a screenshot of the dialog.
- [ ] A first-time joiner to a room whose content sits far from the origin sees that content fitted in view after sync; a returning visitor gets their saved camera. Verify: two browser contexts with content drawn around world (5000, 3000).
- [ ] In a fresh browser context the first pointer events on a room link draw a stroke, with no dialog in the way. Verify: fresh context, scripted stroke, one shape in the document.
- [ ] The dialog fits a 360×740 viewport with the whole QR code visible and targets at least 44 CSS px tall. Verify: emulated screenshot and measurement.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
