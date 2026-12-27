---
id: PAINT-55
title: In-memory session activity feed with jump-to and batch select
status: done
labels: [ui, sync]
milestone: m-8
created: 2026-12-27T03:10:51Z
updated: 2026-12-27T03:36:51Z
---

Provide a lightweight, ephemeral 'what just happened' view for the current browser session so users collaborating with an agent or peers can jump to recent edits and select/delete an unwanted remote batch in one click, without persisting a history log in Yjs.

### Motivation

Yjs UndoManager intentionally undoes only local transactions (src/doc.test.ts), so if a headless agent adds 20 unwanted shapes in a batch, Ctrl+Z does nothing and the user must marquee-select them manually. An in-memory session feed gives both visibility and one-click recovery (Select -> Delete) with 0 bytes added to the document or relay.

### Design

1. Activity ring buffer (src/ui/activity.ts):
   - Purely in-memory array capped at 25 entries (newest first), cleared whenever switching rooms (hashchange / new PaintDoc).
   - Observe live PaintDoc change batches after initial sync/hydration completes. Each entry records: at (timestamp), local (boolean), optional author ({ name, agent?: true } from shape by metadata, local identity, or active relay agent when unambiguous), added/changed/removed counts, ids (added/changed shape IDs), union bounds at edit time, and background boolean when meta.bg changed.
   - Ignore no-op batches and coalesce consecutive edits by the same actor within ~1s during bursts.

2. Win98 dialog (src/ui/activity.ts, src/ui/menus.ts, src/ui/shell.css):
   - Register command room.activity ('Activity…') in the Room menu using createDialog('Activity').
   - When empty, show a concise 1-line empty state ('No edits in this session yet.').
   - Each row displays short time (HH:MM), author (with 16x16 BOT_ART icon when agent: true), concise summary ('added 5 shapes', 'edited 2 shapes', 'removed 3 shapes', 'changed background'), and two compact Win98 buttons:
     - Show: pans camera to center on the batch bounds (or zooms to fit if larger than viewport) and closes the dialog.
     - Select: filters ids to shapes still existing in doc, sets selection, switches to Select tool, pans if off-screen, and closes the dialog (disabled if no shapes from that batch remain).

3. Verification:
   - Unit tests for ring-buffer cap, room-switch clearing, initial-hydration exclusion, and surviving-ID filtering.
   - Playwright check in scripts/device-check.ts verifying Room -> Activity… lists a live edit batch, Show centers on it, and Select + Delete removes the batch cleanly.
   - Document Room -> Activity… in SPEC.md.

## Acceptance criteria

- [x] Each browser session records the last 25 live edit batches (added/changed/removed counts, surviving shape ids, union bounds, timestamp, and author when known) in memory only, writing zero bytes to Yjs or IndexedDB, cleared on room switch, and excluding initial hydration. Verify: mise exec -- bun test src/ui/
  Evidence: ran f5ed23b351fe: mise exec -- bun test src/ui/
- [x] Room -> Activity... opens a compact Win98 dialog listing recent batches with Show (pans/fits camera to batch bounds) and Select (selects surviving shapes from that batch so Delete removes an unwanted agent batch in one keypress). Verify: mise exec -- task device:check -- api
  Evidence: ran f5ed23b351fe: mise exec -- task device:check -- api
- [x] SPEC.md documents the Room -> Activity dialog. Verify: rg -n 'Activity' SPEC.md
  Evidence: ran f5ed23b351fe: rg -n Activity SPEC.md

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran f5ed23b351fe: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed 94ae601eb83e: AC1-3 each recorded with a ran-command evidence entry on 94ae601
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed 94ae601eb83e: git diff main...HEAD: only adds src/ui/activity.test.ts and a new api activity device-check leg; no existing test changed
