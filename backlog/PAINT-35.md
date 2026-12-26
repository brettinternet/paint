---
id: PAINT-35
title: Laser pointer and cursor chat
status: todo
labels: [sync, ui]
milestone: m-7
blocked_by: [PAINT-19]
rank: yc
created: 2026-12-26T08:15:30Z
updated: 2026-12-26T08:15:51Z
---

Two ways to point and talk that leave nothing behind. Both ride the `live` action and the overlay that presence built. Nothing is written to the document or sent to the relay (SPEC "Whiteboard extras").

- Laser: the Pencil options gain Ink / Laser. A laser stroke is drawn in the sender's presence color, locally and on peers, and each point fades out 1.5 s after it was drawn. Nothing is committed and the undo stack is untouched.
- Cursor chat: `/`, or Room → Say something, opens a one-line input. The text appears beside the sender's cursor on every peer as it is typed, at most 80 characters, and disappears 5 s after the last keystroke or on Esc. On touch the input docks above the keyboard and the bubble sits at the sender's last touch point.
- Received chat is rendered as text only, never as HTML.
- Laser points and chat updates share the existing budget of 30 `live` messages per second. Receivers cap a laser at 512 live points and truncate chat to 80 characters whatever the sender does.
- A peer that leaves takes its laser and its bubble with it.
- Cursor chat is off in the public lobby: the command is hidden and received chat is dropped, so strangers cannot put text on each other's screens. The laser still works there.

## Acceptance criteria

- [ ] A laser stroke drawn in context A is visible in B while it is drawn and gone within 2 s of ending, and both documents and undo stacks are unchanged. Verify: two browser contexts; compare shape lists and Undo state.
- [ ] Chat typed in A appears beside A's cursor in B as it is typed and disappears 5 s after the last keystroke or on Esc. Verify: two browser contexts with timed screenshots.
- [ ] Received chat is capped and inert: text over 80 characters is truncated and markup is shown literally. Verify: `bun test src/sync` on the receive path; send `<img src=x onerror=alert(1)>` between two contexts and confirm no element is created.
- [ ] Both work by touch at 390×844: laser from the pencil's options popup, chat from the Room menu with the caret visible above the keyboard. Verify: touch emulation with a reduced `visualViewport` height.
- [ ] `/` does not open chat while a text field is focused, and tool shortcuts do not fire while chatting. Verify: type `/` and tool keys in the text editor and in the chat input.
- [ ] Neither feature grows the Yjs document or sends a relay frame. Verify: `Y.encodeStateAsUpdate` length unchanged after both; relay frame counter reads 0.

- [ ] In `#room=public` the chat command is absent and chat received from a peer is not shown. Verify: `bun test src/sync` on the receive path with the lobby room; browser check of the Room menu and `/` in the lobby.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
