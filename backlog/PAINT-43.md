---
id: PAINT-43
title: In-browser agent surface (window.paint API and WebMCP)
status: done
labels: [ui, tools, sync]
milestone: m-8
blocked_by: [PAINT-42]
created: 2026-12-26T22:19:56Z
updated: 2026-12-27T00:52:08Z
---

Expose the agent core (PAINT-42) inside the running app, in production builds, so an agent attached to a tab can act there. This is the only agent surface that works in every room, including `#room=public` and pure peer-to-peer or offline sessions, because it rides the tab's own document and transports.

It serves both actor modes (PAINT-42 "Actor modes"):

- **Delegate:** an agent attached to the user's tab (a WebMCP browser agent, an extension, Chrome DevTools MCP, Playwright over CDP). It shares the user's room, viewport, selection, undo stack, and identity.
- **Independent actor:** an agent that opens the room link in its own browser. It is an ordinary peer with its own identity, which it marks as an agent.

### `window.paint` (production contract, `v: 1`)

```ts
window.paint = {
  v: 1,
  tools: ToolDefinition[], // name, description, inputSchema, readOnly
  call(name: string, args?: unknown): Promise<unknown>, // the tool's JSON result; rejects with Error(message)
};
```

One generic entry point instead of a method per operation: it is self-describing, identical to the MCP and WebMCP tools, and adds nothing to keep in sync. Every call resolves `currentRoom()` when it runs, so nothing re-registers on a hash room switch.

- Put the adapter in `src/ui/agent.ts` as a factory over a small host interface (current doc, view `getCamera`/`setCamera`/`getSize`/`getDpr`, store selection, presence identity, `showMessage`, a PNG renderer) so it is unit-testable under `bun test` without a DOM. `src/main.ts` installs it after the renderer and presence exist.
- Dev hooks (`getState`, `setState`, `getTools`, `doc`, `renderer`, `presence`, `input`, `runCommand`, `showMessage`, `killConnections`) stay behind `import.meta.env.DEV` and are assigned onto the same object, so `scripts/device-check.ts` and `scripts/demo.ts` keep working. A production build exposes exactly `v`, `tools`, and `call`.

### Tools

The seven canonical tools from `src/agent/` (`get_board`, `render_board`, `apply_ops`, `import_archive`, `export_archive`, `undo`, `redo`) through `callTool`, plus the session tools defined here:

| Tool | Input | Result |
| --- | --- | --- |
| `get_view` | `{}` | `{ camera: { x, y, zoom }, bounds, size: [w, h] }` (visible world bounds, CSS px size) |
| `set_view` | `{ bounds }`, `{ ids }`, `{ center: [x, y], zoom? }`, or `{}` for everything | the new `get_view` result; fits with `fitCamera(..., DEFAULT_ZOOM)` like View → Zoom to fit |
| `get_selection` | `{}` | `{ ids }` |
| `set_selection` | `{ ids }` | `{ ids }` (unknown ids dropped; switches to the select tool, as Import does) |
| `get_identity` | `{}` | `{ name, color, agent }` |
| `set_identity` | `{ name?, color?, agent? }` | the new identity |

- `render_board` uses the app's exact renderer: the RGBA path in `src/commands/export.ts` (`renderRgbaPng`) whenever `shapes.some(drawsNative)`, as Save as PNG does, passed to `callTool` as the renderer override. `approximate` is therefore always empty here. Over `call` the PNG is a base64 string: `{ png, bounds, scale, width, height, approximate }`.
- `apply_ops` and `import_archive` each write one `doc.batch()` on the tab's `PaintDoc`: one step on the user's undo stack. After one, show one status message through `showMessage` (for example "Agent changed 3 shapes"). `undo` and `redo` call `PaintDoc` directly, as Edit → Undo does. The view, selection, and identity tools never touch the document or its history.
- In `#room=public` the lobby's rules are `PaintDoc`'s own (PAINT-42 "Bounded documents"): the background is locked, pictures are dropped, and the shape cap evicts outside the undo stack.
- `set_identity` is for an agent in its own browser. It applies to the session through `presence.setIdentity` and is never saved, so calling it in a person's tab cannot outlive a reload. Today Room → Set name saves `{ ...presence.identity, name }` (`src/ui/people.ts`), which would persist a session override. Keep the saved identity (the name and color the person chose) apart from the session override, and never write or read `agent` in localStorage.

### Agent marker

`Identity` (`src/sync/presence.ts`) gains `agent?: true`. `identityOf` keeps it, so it travels in the existing Trystero `who` user state, and `Person` carries it. An agent shows a 16×16 pixel bot icon (drawn in `src/ui/icon.ts` style) in its People list row, its Room menu entry, and its cursor name tag. The flag is voluntary, like names: it is disclosure, not authentication. A delegate never sets it: it is the user.

### WebMCP (progressive enhancement)

- The API is `document.modelContext` (`navigator.modelContext` was removed in Chrome 152). `registerTool(tool, { signal })` returns a Promise; `execute(input, { signal })`; `annotations: { readOnlyHint, untrustedContentHint }`. It is a Chrome origin trial that has changed in most releases: follow https://developer.chrome.com/docs/ai/webmcp/imperative-api and https://developer.chrome.com/docs/ai/webmcp/updates at implementation time, feature-detect every member, and declare the types locally.
- When `document.modelContext` exists, register every tool except `render_board` (a browser agent sees the viewport, and base64 only burns tokens) and `set_identity` (WebMCP is the delegate context). `execute` calls the same dispatcher as `window.paint.call`. Set `readOnlyHint` from `readOnly` and `untrustedContentHint: true` on tools that return board content.
- Refuse a read-only tool's text result over 256 KB with an error that says how to narrow the request. Never refuse a mutating tool's result after it has written: those are small by design (PAINT-42).
- When the API is absent, or registration rejects, nothing happens: no error, no console output.
- Out of scope: the origin trial token for `brett.cloud` (PAINT-46). Until then WebMCP works only where the browser already exposes the API.

### Security

No new authority: any same-origin script could already drive the DOM. Arguments are validated by the core as untrusted input. Board content is written by anyone with the link, which is why the read tools are marked untrusted.

### Verification

Add an `api` leg to `scripts/device-check.ts`, in two parts.

- **Production build, offline.** Serve the `task build` output with `vite preview` and take the browser context offline (the app is local-first). A production build has no `?app=` isolation, so an online `#room=public` would join the real public lobby. Wait on `window.paint.v`, not the dev-only `window.paint.doc` the other legs use. Check in Chromium: `Object.keys(window.paint)` is exactly `v`, `tools`, `call`; `apply_ops` draws a multi-shape diagram that `get_board` returns; one Ctrl+Z removes all of it and `redo` restores it; the status message shows; `render_board` returns a PNG with `approximate` empty while a smooth-font text and a picture are on the board; `set_view` and `set_selection` take effect and leave the undo stack alone; in `#room=public`, `set_background` is refused; the console stays clean.
- **Dev server, two clients** (as the existing legs do, with `?app=` isolation and separate browser contexts): after `set_identity({ name, agent: true })` in one, the other shows the bot icon in its People list; after a manual Set name and a reload, the first client's stored identity carries no agent flag.

### Docs

SPEC.md "Agents": an in-browser subsection (the contract, the session tools, the marker, WebMCP status). README: a short "Agents" section showing `window.paint.call`.

## Acceptance criteria

- [x] A production build exposes window.paint with exactly v, tools, and call; call runs the seven canonical tools and get_view, set_view, get_selection, set_selection, get_identity, and set_identity against the current room, follows a hash room switch, and rejects with the tool's error message on failure. Verify: mise exec -- bun test src/ui/agent.test.ts && mise exec -- task device:check -- api
  Evidence: ran 4d921eaf2f6a: sh -c 'mise exec -- bun test src/sync/presence.test.ts src/ui/agent.test.ts && mise exec -- task device:check -- api'
- [x] apply_ops and import_archive are each one step on the tab's undo stack (a single Ctrl+Z reverts a multi-shape apply_ops, and redo restores it) and show one status message; undo and redo work through call; view, selection, and identity calls leave the undo stack unchanged; the public lobby refuses set_background. Verify: mise exec -- bun test src/ui/agent.test.ts && mise exec -- task device:check -- api
  Evidence: ran 4d921eaf2f6a: sh -c 'mise exec -- bun test src/sync/presence.test.ts src/ui/agent.test.ts && mise exec -- task device:check -- api'
- [x] render_board through call returns a PNG from the app's exact renderer, with approximate empty while smooth-font text and a picture are on the board. Verify: mise exec -- task device:check -- api
  Evidence: ran 4d921eaf2f6a: sh -c 'mise exec -- bun test src/sync/presence.test.ts src/ui/agent.test.ts && mise exec -- task device:check -- api'
- [x] With document.modelContext present, every tool except render_board and set_identity is registered with readOnlyHint and untrustedContentHint and executes through the same dispatcher; a read-only result over 256 KB is refused with guidance and a mutating result never is; without the API, or when registration rejects, startup raises no error and logs nothing. Verify: mise exec -- bun test src/ui/agent.test.ts
  Evidence: ran 4d921eaf2f6a: mise exec -- bun test src/ui/agent.test.ts
- [x] Identity carries agent: true through identityOf and the who user state; a peer with it shows the bot icon in the People list, the Room menu, and its cursor tag; set_identity changes the session identity without writing localStorage, and a later manual Set name plus reload restores no agent flag. Verify: mise exec -- bun test src/sync/presence.test.ts src/ui/agent.test.ts && mise exec -- task device:check -- api
  Evidence: ran 4d921eaf2f6a: sh -c 'mise exec -- bun test src/sync/presence.test.ts src/ui/agent.test.ts && mise exec -- task device:check -- api'
- [x] SPEC.md and README.md document window.paint, the session tools, the agent marker, and the WebMCP status. Verify: rg -n "window\.paint" SPEC.md README.md
  Evidence: ran 4d921eaf2f6a: rg -n 'window\.paint' SPEC.md README.md

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran 4d921eaf2f6a: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran 4d921eaf2f6a: sh -c 'bl proof PAINT-43 --json | jq -e "[.data.entries[] | select(.list==\"criteria\")] | length > 0 and all(.checked and .proof.kind==\"ran\" and .proof.state==\"current\")"'
- [x] No test was deleted, skipped, or weakened
  Evidence: ran 4d921eaf2f6a: sh -c '! git diff main...HEAD -- "*.test.ts" | rg -n "^-[^-]|\.skip\(|\.only\(|test\.todo"'
