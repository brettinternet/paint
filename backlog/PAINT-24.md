---
id: PAINT-24
title: "Selection commands: copy, paste, duplicate, nudge, and reorder"
status: done
labels: [tools, ui]
milestone: m-4
blocked_by: [PAINT-4]
rank: n
created: 2026-12-26T06:27:46Z
updated: 2026-12-26T09:23:01Z
---

The edit commands that make a whiteboard fast. All are registry commands, so they appear in the Edit menu, as shortcuts, and in the selection's options well for touch.

- Copy, Cut, Paste (Ctrl/Cmd+C, X, V): an in-app clipboard that survives room switches in the tab. Paste puts copies at the center of the viewport with new ids, on top, selected; repeated pastes step 8px so they do not stack exactly.
- Duplicate (Ctrl/Cmd+D): a copy offset by 8px, selected.
- Nudge: arrow keys move the selection 1px, Shift+arrow 8px. Nudges within 500 ms of each other are one undo step.
- Bring to front and Send to back rewrite `z` to max + 1 and min − 1.
- Every operation is one transaction. Inside the text editor the clipboard shortcuts belong to the browser.

## Acceptance criteria

- [x] Copy then paste creates independent copies with new ids at the top of the stacking order, selected, and one undo removes them all. Verify: `bun test src/tools`.
  Evidence: ran 3bb8e63ce048: mise exec -- bun test src/tools # independent verify: tools.test paste/duplicate/nudge burst/restack/two-doc reorder
- [x] Paste works in a different room from the one the copy was made in. Verify: browser check across a hash change.
  Evidence: claimed 3bb8e63ce048: Chrome on 3bb8e63: 2 shapes in a fresh #room, Ctrl+A, Ctrl+C, set location.hash to another fresh room (0 shapes, same document), Ctrl+V -> rect+line at view center with new ids z 1,2, both selected
- [x] Duplicate, nudge with burst grouping, Bring to front, and Send to back behave as described, and two documents that reorder concurrently converge. Verify: `bun test src/tools`, including the two-document reorder.
  Evidence: ran 3bb8e63ce048: mise exec -- bun test src/tools # independent verify: tools.test paste/duplicate/nudge burst/restack/two-doc reorder
- [x] Every command is reachable without a keyboard on the phone layout. Verify: touch emulation at 390×844 through the Edit menu and the selection's options popup.
  Evidence: claimed 3bb8e63ce048: Chrome 390x844x3 mobile+touch on 3bb8e63: Edit menu has Cut/Copy/Paste/Duplicate/Delete/Select all/Bring to front/Send to back (SPEC order). Select tool popup (4-column grid) holds 8px toggle + Cut/Copy/Paste/Duplicate/Front/Back/Delete + Nudge left/up/down/right; arrows hidden with no selection. Tapped Nudge left/up/down/right (1px each), 8px toggle then Nudge right/down (8px each = Shift+Arrow path), Copy, Paste, Duplicate, Send to back, Bring to front, Cut, Undo - each changed the doc as expected. Desktop 1280x720 well: single column, 347px, no overflow
- [x] Copy and paste inside the text editor move text, not shapes. Verify: copy and paste text in the editor and confirm the document is unchanged.
  Evidence: claimed 3bb8e63ce048: Chrome on 3bb8e63, text tool still a stub so checked with a focused textarea: Cmd+C/V/X/D keydowns stayed defaultPrevented=false (browser owns them), document byte-identical with 2 shapes selected; Cmd+C on body was claimed (true). Guard: isEditable in ui/shortcuts.ts

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 3bb8e63ce048: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: Independent verifier PASS @ 3bb8e63 (session 01a2b1a6-7b9f-72e9-a20d-90b459e3172c): all 5 ACs + DoD 1/3 verified
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed 3bb8e63ce048: git diff dc23395..3bb8e63 -- '*.test.ts': additions only, except registry.test Ctrl+X assertion toBeUndefined -> not.toBe('swap'), since the shared global registry now binds edit.cut to Ctrl+X; intent (Ctrl+X never triggers X) kept
