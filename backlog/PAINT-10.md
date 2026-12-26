---
id: PAINT-10
title: Brush sizes and shapes, seeded spray can, and vector eraser
status: draft
labels: [tools]
milestone: m-4
blocked_by: [PAINT-9]
created: 2026-12-26T05:47:58Z
updated: 2026-12-26T05:47:58Z
---

Add Paint-style brush tool with 1-5 sizes and shape options in the options well, deterministic seeded spray-can tool (using Shape.seed so peers render identical dots), and vector eraser that removes touched shapes.

## Acceptance criteria

- [ ] Brush tool supports 1-5 Paint-style widths and shape options from the options well
- [ ] Spray can stores a deterministic seed on the shape so identical dot patterns render across peers
- [ ] Vector eraser removes shapes intersecting the eraser path and participates in local undo/redo

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
