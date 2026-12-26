---
id: PAINT-24
title: "Selection commands: copy, paste, duplicate, nudge, and reorder"
status: todo
labels: [tools, ui]
milestone: m-4
blocked_by: [PAINT-4]
rank: n
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T06:27:54Z
---

The edit commands that make a whiteboard fast. All are registry commands, so they appear in the Edit menu, as shortcuts, and in the selection's options well for touch.

- Copy, Cut, Paste (Ctrl/Cmd+C, X, V): an in-app clipboard that survives room switches in the tab. Paste puts copies at the center of the viewport with new ids, on top, selected; repeated pastes step 8px so they do not stack exactly.
- Duplicate (Ctrl/Cmd+D): a copy offset by 8px, selected.
- Nudge: arrow keys move the selection 1px, Shift+arrow 8px. Nudges within 500 ms of each other are one undo step.
- Bring to front and Send to back rewrite `z` to max + 1 and min − 1.
- Every operation is one transaction. Inside the text editor the clipboard shortcuts belong to the browser.

## Acceptance criteria

- [ ] Copy then paste creates independent copies with new ids at the top of the stacking order, selected, and one undo removes them all. Verify: `bun test src/tools`.
- [ ] Paste works in a different room from the one the copy was made in. Verify: browser check across a hash change.
- [ ] Duplicate, nudge with burst grouping, Bring to front, and Send to back behave as described, and two documents that reorder concurrently converge. Verify: `bun test src/tools`, including the two-document reorder.
- [ ] Every command is reachable without a keyboard on the phone layout. Verify: touch emulation at 390×844 through the Edit menu and the selection's options popup.
- [ ] Copy and paste inside the text editor move text, not shapes. Verify: copy and paste text in the editor and confirm the document is unchanged.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
