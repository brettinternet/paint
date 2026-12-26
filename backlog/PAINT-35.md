---
id: PAINT-35
title: Laser pointer and cursor chat
status: done
labels: [sync, ui]
milestone: m-7
blocked_by: [PAINT-19]
rank: yc
created: 2026-12-26T08:15:30Z
updated: 2026-12-26T11:40:06Z
---

Two ways to point and talk that leave nothing behind. Both ride the `live` action and the overlay that presence built. Nothing is written to the document or sent to the relay (SPEC "Whiteboard extras").

- Laser: the Pencil options gain Ink / Laser. A laser stroke is drawn in the sender's presence color, locally and on peers, and each point fades out 1.5 s after it was drawn. Nothing is committed and the undo stack is untouched.
- Cursor chat: `/`, or Room → Say something, opens a one-line input. The text appears beside the sender's cursor on every peer as it is typed, at most 80 characters, and disappears 5 s after the last keystroke or on Esc. On touch the input docks above the keyboard and the bubble sits at the sender's last touch point.
- Received chat is rendered as text only, never as HTML.
- Laser points and chat updates share the existing budget of 30 `live` messages per second. Receivers cap a laser at 512 live points and truncate chat to 80 characters whatever the sender does.
- A peer that leaves takes its laser and its bubble with it.
- Cursor chat is off in the public lobby: the command is hidden and received chat is dropped, so strangers cannot put text on each other's screens. The laser still works there.

## Acceptance criteria

- [x] A laser stroke drawn in context A is visible in B while it is drawn and gone within 2 s of ending, and both documents and undo stacks are unchanged. Verify: two browser contexts; compare shape lists and Undo state.
  Evidence: ran 3e94d2fcd9e7: bun /tmp/paint35-verify/assert.ts /tmp/paint35-verify/desktop.js 'o.ac1_midB_points[0] > 0 && o.ac1_midB_ink > 0 && o.ac1_B_lasers_at_1900 === 0 && o.ac1_B_ink_at_1900_vs_base === 0 && JSON.stringify(o.ac1_after) === JSON.stringify(o.before)' # verifier: two Chromium contexts, B sees laser points+ink mid-stroke, none at 1.9 s; Yjs bytes/shapes/undo unchanged in A and B
- [x] Chat typed in A appears beside A's cursor in B as it is typed and disappears 5 s after the last keystroke or on Esc. Verify: two browser contexts with timed screenshots.
  Evidence: ran 3e94d2fcd9e7: bun /tmp/paint35-verify/assert.ts /tmp/paint35-verify/desktop.js 'o.ac2_seen.join() === "h,he,hel,hell,hello" && o.ac2_at4500 === "hello" && o.ac2_at5600 === null && o.ac2_escGoneMs < 1000 && o.ac2_escFieldHidden' # verifier: B saw h..hello per keystroke, still 'hello' at 4.5 s, gone at 5.6 s; Esc cleared B <1 s and hid field
- [x] Received chat is capped and inert: text over 80 characters is truncated and markup is shown literally. Verify: `bun test src/sync` on the receive path; send `<img src=x onerror=alert(1)>` between two contexts and confirm no element is created.
  Evidence: ran 3e94d2fcd9e7: sh /tmp/paint35-verify/ac3.sh # verifier: bun test src/sync, then browser: <img onerror> arrives literal on B, 0 DOM mutations/img, no dialog; 100 typed chars arrive as 80
- [x] Both work by touch at 390×844: laser from the pencil's options popup, chat from the Room menu with the caret visible above the keyboard. Verify: touch emulation with a reduced `visualViewport` height.
  Evidence: ran 3e94d2fcd9e7: bun /tmp/paint35-verify/assert.ts /tmp/paint35-verify/touch.js 'o.laserButtonVisible && o.mode === "laser" && o.B_laserMid[0] > 0 && o.B_laserGoneMs < 2000 && o.shapes.join() === "0,0" && o.focused && o.field.bottom <= 500 && o.field.top >= 0 && o.field.focused && o.field.selStart === o.field.len && o.B_person.chat === "hi there" && o.B_person.cursor === null && o.B_person.last !== null' # verifier: 390x844 DPR3 touch; tap active pencil opens popup, Laser, CDP touch drag on B fades <2 s, 0 shapes; Room > Say something focuses field; visualViewport.height=500 puts field at 450-494, caret at end; B bubble at last touch point
- [x] `/` does not open chat while a text field is focused, and tool shortcuts do not fire while chatting. Verify: type `/` and tool keys in the text editor and in the chat input.
  Evidence: ran 3e94d2fcd9e7: bun /tmp/paint35-verify/assert.ts /tmp/paint35-verify/desktop.js 'o.ac5_fieldValue === "tlerbpx/" && o.ac5_toolBeforeAfter.join() === "pencil,pencil" && o.ac5_toolAfterEscT === "text" && o.ac5_editorFocus === "TEXTAREA.text-editor" && o.ac5_editorValue === "a/p/b" && o.ac5_chatHiddenInEditor' # verifier: '/' in text editor inserts '/', chat hidden; tool keys in chat field go to the field, tool unchanged; T works after Esc
- [x] Neither feature grows the Yjs document or sends a relay frame. Verify: `Y.encodeStateAsUpdate` length unchanged after both; relay frame counter reads 0.
  Evidence: ran 3e94d2fcd9e7: sh /tmp/paint35-verify/ac6.sh # verifier: bun test src/sync, then browser on relay:dev (port 8791): 0 relay frames during laser+chat, 1 after an ink stroke; Yjs bytes unchanged

- [x] In `#room=public` the chat command is absent and chat received from a peer is not shown. Verify: `bun test src/sync` on the receive path with the lobby room; browser check of the Room menu and `/` in the lobby.
  Evidence: ran 3e94d2fcd9e7: sh /tmp/paint35-verify/ac7.sh # verifier: bun test src/sync, then #room=public: Room menu lacks Say something, '/' leaves field hidden, chat forced on in a hostile A not shown on B, laser still reaches B; other rooms list it

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 3e94d2fcd9e7: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran 3e94d2fcd9e7: sh /tmp/paint35-verify/dod2.sh # verifier: bl proof shows all 7 criteria checked with current proof
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 3e94d2fcd9e7: sh /tmp/paint35-verify/dod3.sh # verifier: no removed test/expect lines, no skip/only/todo added
