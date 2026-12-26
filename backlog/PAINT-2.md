---
id: PAINT-2
title: "Yjs document model: shapes map, z-order, and per-user undo"
status: todo
labels: [sync]
milestone: m-1
blocked_by: [PAINT-1]
rank: "1"
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T06:27:53Z
---

Implement `src/doc.ts` as the only module that reads or writes shapes (SPEC "Data model").

- `shapes` is a `Y.Map<id, Y.Map>`; `meta` holds the schema version `v: 1`.
- Stacking order is a `z` integer on each shape: a new shape takes max(z) + 1 and ties sort by id. There is no separate order array, so a shape can never be in one structure and missing from the other.
- All geometry is integer world pixels. `points` is a flat `number[]` relative to `x,y`, written once when the shape is committed.
- Typed helpers: add, patch (move, restyle, reorder), remove, and an ordered read with change events that name the added, changed, and removed ids.
- `Y.UndoManager` on `shapes`, tracking only the local origin, `captureTimeout: 0`. Each helper call is one transaction and one undo step; a batch helper groups several changes into one.
- Shapes with an unknown `type` and unknown fields are kept untouched and skipped by readers, so a tab on an older build does not destroy a newer tab's shapes.

Out of scope: rendering, tools, networking, persistence.

## Acceptance criteria

- [ ] Adding, patching, and removing shapes yields the expected ordered list, and two documents that apply each other's updates in either order converge to the same list, including shapes with equal `z`. Verify: `bun test src/doc.test.ts`.
- [ ] Undo and redo revert exactly one helper call (or one batch) and never touch changes that came from another origin. Verify: `bun test src/doc.test.ts`, case with a remote edit between two local edits.
- [ ] A shape with an unknown type or extra fields survives a load, a patch of another shape, and a re-encode with its content intact. Verify: `bun test src/doc.test.ts`.
- [ ] Subscribers receive the added, changed, and removed ids per transaction rather than a full-document diff. Verify: `bun test src/doc.test.ts`.

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
