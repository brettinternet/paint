---
id: PAINT-48
title: Stop writing meta.v on every page load
status: done
labels: [sync, relay, perf]
created: 2026-12-26T22:47:36Z
updated: 2026-12-27T00:30:49Z
---

`new PaintDoc()` writes `meta.v` whenever the Y.Doc has none (`src/doc.ts`, constructor). The app constructs the document before IndexedDB or any peer has delivered state, on a fresh Y.Doc with a new random client id, so every page load of every room makes one local edit.

Measured on 2026-12-26: a `PaintDoc` built before applying an existing room's state ends with its own clock at 1 and a 27-byte update to send; built after, clock 0 and nothing to send.

### Cost

- One relay append (a SQLite row and a wake of the room's Durable Object) per page load, from visitors who drew nothing: after `synced`, the relay client's re-check (`pump` → `covers`) finds the edit uncovered and appends it. The free plan allows 100,000 row writes a day across all rooms.
- One more client id in the document's state vector, forever. Yjs keeps a tombstone for each overwritten value, so every snapshot, state-vector exchange, and IndexedDB replica grows with the number of visits.

### Fix sketch

Do not write on construction. Write `meta.v` at the first local edit when it is still unset: in `batch()`, before the transaction, in its own transaction with no tracked origin so undo cannot remove it. Nothing reads `meta.v` today (`rg -n '"v"' src`), so a room nobody has edited loses nothing by lacking it.

PAINT-44 keeps headless sessions from sending it (they sync before constructing `PaintDoc` and stay read-only until their first edit); this item fixes the browser.

## Acceptance criteria

- [x] Constructing a PaintDoc over an empty or a populated Y.Doc produces no Yjs update; the first local edit writes meta.v once, outside the undo stack, so undoing that edit leaves meta.v set. Verify: mise exec -- bun test src/doc.test.ts
  Evidence: ran e2aebf202125: mise exec -- bun test src/doc.test.ts
- [x] A relay client whose document was opened and never edited appends nothing after synced. Verify: mise exec -- bun test src/sync/relay.test.ts
  Evidence: ran e2aebf202125: mise exec -- bun test src/sync/relay.test.ts

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran f1b90ee90853: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran e2aebf202125: sh -c 'mise exec backlog -- bl proof PAINT-48 --json | jq -e '\''[.data.entries[] | select(.list=="criteria")] | length > 0 and all(.checked and .proof.kind=="ran" and .proof.state=="current")'\'''
- [x] No test was deleted, skipped, or weakened
  Evidence: ran e2aebf202125: sh -c '! git diff main...HEAD -- '\''*.test.ts'\'' | grep -nE '\''^-[^-]|\.(skip|only|todo)\('\'''
