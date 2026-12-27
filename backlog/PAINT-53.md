---
id: PAINT-53
title: Help menu dialog to connect an agent
status: done
labels: [ui, docs]
milestone: m-8
blocked_by: [PAINT-51]
created: 2026-12-27T02:12:24Z
updated: 2026-12-27T02:34:55Z
---

Add a "Connect agent..." command to the Help menu (before a separator and About) that opens a small Win98 modal dialog (using createDialog) with copyable instructions pre-filled for the current room.

### Private rooms
- Show a copyable MCP config JSON block (`npx -y @brettinternet/paint mcp` with `"PAINT_ROOM"` set to the current room URL) with a Copy button.
- Show a copyable CLI command (`npx -y @brettinternet/paint inspect "<current room URL>"`) with a Copy button.
- Refresh both snippets with the current `location.href` every time the dialog opens, and include a link to the README Agents section for `window.paint`, WebMCP, and `PAINT_AGENT_NAME`/`PAINT_AGENT_COLOR`.
- Keep copy minimal and Win98-clean (no walls of helper text).

### Public Canvas (`#room=public`)
- Do not show broken headless snippets for the public room (it is P2P-only and refused by the CLI/MCP server).
- Show a brief notice that headless agents only connect to private rooms, with a button that runs `room.new` (opening a new private room).

## Acceptance criteria

- [x] Help menu exposes a Connect agent command (with bot icon, above About) that opens a Win98 modal dialog; in a private room it pre-fills the current room URL into copyable MCP JSON (`npx -y @brettinternet/paint mcp`) and CLI (`npx -y @brettinternet/paint inspect`) blocks with working Copy buttons, refreshing after a room switch. Verify: mise exec -- bun test src/ui/ && mise exec -- task device:check -- api
  Evidence: ran b3f1f0bb617e: sh -c 'mise exec -- bun test src/ui/ && mise exec -- task device:check -- api'
- [x] On the Public Canvas (#room=public), the dialog hides headless snippets and shows a private-room notice with a button to open a new private room. Verify: mise exec -- bun test src/ui/ && mise exec -- task device:check -- api
  Evidence: ran b3f1f0bb617e: sh -c 'mise exec -- bun test src/ui/ && mise exec -- task device:check -- api'
- [x] SPEC.md documents the Help menu Connect agent dialog. Verify: rg -n "Connect agent" SPEC.md
  Evidence: ran b3f1f0bb617e: rg -n 'Connect agent' SPEC.md

## Definition of done

- [ ] task ci passes on the final commit
- [ ] Every checked acceptance criterion has recorded verification evidence
- [ ] No test was deleted, skipped, or weakened
