---
id: PAINT-5
title: 256-bit hash rooms and room switching
status: done
labels: [sync]
milestone: m-2
blocked_by: [PAINT-2, PAINT-17]
rank: a
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T08:52:38Z
---

Room identity lives entirely in the URL fragment (SPEC "Rooms and URLs").

- `/#room=<id>`. With no room in the hash, generate 32 bytes from `crypto.getRandomValues`, base58-encode them (about 44 characters), and call `history.replaceState`.
- The id is the room's only secret. Any non-empty string up to 128 characters is accepted, so people can pick names; the app promises no secrecy for those.
- The hash is parsed as `key=value&…` so later items can add keys (`via`). Unknown keys are preserved.
- `hashchange` closes the current room (document, undo stack, and whatever later items attach) and opens the new one without a reload. The room module exposes `open` and `close` hooks that persistence and sync attach to.
- File → New room opens a fresh id.
- Purpose-labelled derivations from the id with HKDF-SHA-256 (WebCrypto) for anything that names storage or leaves the device: the IndexedDB name now, the relay room name and key in M6. The raw id is never logged.
- `#room=public` is an ordinary id here. The lobby and its button arrive with their safeguards in M5.

## Acceptance criteria

- [x] Opening the app with no hash produces a base58 id that decodes to 32 bytes from `crypto.getRandomValues` and replaces the URL without adding a history entry. Verify: `bun test src/room.test.ts` (alphabet, decoded length, 1,000 ids unique); browser check that `history.length` is unchanged.
  Evidence: claimed ba8a78ffa34c: bun test src/room.test.ts passes (alphabet, 32-byte decode, 1000 unique ids) at ba8a78f; Playwright: about:blank history.length=1 -> load /paint/ -> 2 with hash #room=<44-char base58> (replaceState added no entry)
- [x] Hash parsing round-trips ids and extra keys, and an empty or missing id yields a new room. Verify: `bun test src/room.test.ts`.
  Evidence: ran f9e8ad33bff7: mise exec -- bun test src/room.test.ts
- [x] Editing the hash, back/forward, and File → New room each swap to an isolated document and undo stack with no page reload. Verify: browser check: draw in room A, switch to B (empty, Undo disabled), a marker set on `window` survives.
  Evidence: claimed ba8a78ffa34c: Playwright at ba8a78f: pencil stroke in room A (1 shape, Undo enabled) -> location.hash=room=standup&via=mqtt: 0 shapes, Undo aria-disabled=true; back/forward and File -> New room (menu click and runCommand) each swap to empty doc with Undo disabled; window.__marker survived all swaps (no reload); New room kept via=mqtt
- [x] Derived names are stable for one id, differ per purpose label, and never contain the id. Verify: `bun test src/room.test.ts`.
  Evidence: ran f9e8ad33bff7: mise exec -- bun test src/room.test.ts

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran f9e8ad33bff7: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed f9e8ad33bff7: Verify: PASS @ f9e8ad3 (all 4 ACs + DoD 1,3 independently verified)
- [x] No test was deleted, skipped, or weakened
  Evidence: ran f9e8ad33bff7: git diff --exit-code --diff-filter=MDR --stat main...HEAD -- '*.test.ts' # no test file modified or deleted vs main
