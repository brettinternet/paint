---
id: PAINT-57
title: Lightweight shape author metadata (by) and status-bar blame
status: done
labels: [sync, ui, tools]
milestone: m-8
created: 2026-12-27T03:10:51Z
updated: 2026-12-27T03:32:39Z
---

Record lightweight, optional author attribution on shapes so users can tell at a glance who (human or agent) drew any shape, without building a heavy persisted commit history.

### Design

1. Document schema (src/doc.ts, src/raster/shape.ts):
   - Add optional by?: { name: string; agent?: true } to Shape (stored compactly in the shape Y.Map only when present; check validateShape and existing Yjs encoding in src/doc.ts so it stays compact and forward-compatible).
   - Validate strictly on read: trim name, clamp to MAX_NAME (32 chars), drop blank names, allow agent: true only when literally boolean true.
   - On the Public Canvas (bounded docs / #room=public), strip and never write by so the public lobby stays anonymous and within byte budgets.

2. Stamping on write:
   - Browser tools (src/tools/*, src/main.ts): pass the local user's current display identity (from Set name / presence identity) when committing shapes in private rooms; omit if the user has not explicitly set a name to avoid noise.
   - Agent core (src/agent/ops.ts, src/agent/tools.ts, src/ui/agent.ts, packages/agent/src/session.ts): accept optional author?: { name: string; agent?: true } context on applyOps and importArchive. Headless CLI and MCP pass { name: PAINT_AGENT_NAME || 'Agent', agent: true }; window.paint and WebMCP pass the current tab identity (marking agent: true if set via set_identity or WebMCP).

3. Status-bar blame (src/ui/status.ts, src/ui/store.ts):
   - When selection is non-empty and no command is hovered, show concise selection info in the status bar hint cell:
     - Single shape: '<Type> <W>x<H> · by <Name>' (with bot/agent marker when by.agent === true, e.g. 'by Claude (agent)').
     - Multi-selection: '<N> shapes · by <Name>' when all selected shapes share one author, or '<N> shapes' when mixed or unattributed.
   - Keep it strictly inside the existing Win98 status bar; no new panels, popovers, or clutter.

4. Archives and agent inspection (src/archive.ts, src/agent/describe.ts):
   - Preserve by cleanly in .paint.svg metadata and .paint.json round-trips while keeping archives without by fully compatible.
   - Expose by in get_board shape summaries so agents can distinguish human-drawn shapes from agent-drawn shapes.

## Acceptance criteria

- [x] Shape supports an optional forward-compatible by field ({ name, agent?: true }), validated and clamped on read (name <= 32 chars, agent strictly true or omitted), omitted on the Public Canvas, and preserved through .paint.svg/.paint.json archives and get_board. Verify: mise exec -- bun test src/doc.test.ts src/archive.test.ts src/agent/agent.test.ts
  Evidence: ran 771bdedeac24: bash -c 'mise exec -- bun test src/doc.test.ts src/archive.test.ts src/agent/agent.test.ts'
- [x] Browser drawing tools stamp the user's current identity (when named in a private room) and agent apply_ops stamps the agent identity (name + agent: true) on created shapes. Verify: mise exec -- bun test src/tools/ src/ui/agent.test.ts && mise exec -- task agent:test
  Evidence: ran 771bdedeac24: bash -c 'mise exec -- bun test src/tools/ src/ui/agent.test.ts && mise exec -- task agent:test'
- [x] Selecting a shape with author metadata displays lightweight blame in the Win98 status bar (e.g. 'Rect 120x48 · by Agent (bot)' or shared author for multi-select) without adding dialogs or toolbar chrome, and SPEC.md documents the schema field. Verify: mise exec -- bun test src/ui/ && rg -n 'by' SPEC.md
  Evidence: ran 771bdedeac24: bash -c 'mise exec -- bun test src/ui/ && rg -n '\''by\?: \{ name: string; agent\?: true \}'\'' SPEC.md'

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 771bdedeac24: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: claimed fbbfcdff97ad: AC1-3 recorded with ran-command evidence on fbbfcdf
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed fbbfcdff97ad: Only tests added/extended; no test deleted, skipped, or weakened (git show fbbfcdf --stat)
