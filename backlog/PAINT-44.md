---
id: PAINT-44
title: Headless agent CLI and MCP server over encrypted relay
status: done
labels: [relay, sync, tools, deploy]
milestone: m-8
blocked_by: [PAINT-42, PAINT-49]
created: 2026-12-26T22:19:56Z
updated: 2026-12-27T01:34:14Z
---

Let an agent join a private room as an independent actor (PAINT-42 "Actor modes") with no browser and no WebRTC: a CLI and an MCP stdio server that speak to the existing end-to-end encrypted relay (`wss://brett.cloud/paint-relay`). The relay stays blind: it sees the HKDF-derived room name and AES-256-GCM ciphertext, never the room id.

Depends on PAINT-42 for `src/agent/` (`TOOLS`, `callTool`, and the functions behind them) and on PAINT-49, which stops the relay client's compaction loop: without it a writer on a large room never goes idle.

### 1. Relay: accept non-browser clients (`relay/src/index.ts`)

- `/room/<name>` WebSocket upgrades: a request with no `Origin` header is accepted; a request whose `Origin` fails `allowedOrigin` is still refused with 403 (this includes the literal `null` origin). `/turn` is unchanged.
- Why this is safe: `Origin` is set by browsers and cannot be forged from a page, so the check keeps other websites off the relay. A non-browser client could always send any `Origin` it liked, so refusing an absent one protected nothing. Limits (`MAX_SOCKETS`, `MAX_BLOB`, `MAX_ROOM`, the per-socket rate limit) are untouched.
- `scripts/relay-smoke.ts` stops forging an `Origin` by default (keep the optional argument).

### 2. Relay client (`src/sync/relay.ts`)

- **No browser imports.** Move `startRelay` (which uses `document`, `window`, `roomStore`, and the room hooks) to `src/sync/relay-room.ts` and update the dynamic import in `src/sync/trystero.ts`. `relay.ts` then imports only Yjs, `relay/src/limits`, `deriveBits`/`deriveName`, and types (`import type` for `RoomStore`: with `verbatimModuleSyntax` an inline `type` specifier would keep the module import), so a headless bundle carries no `y-indexeddb`.
- **`readOnly` option and `enableWrites()`.** A read-only client applies entries and never sends `append` or `snapshot`: no local-update listener, no re-check, no compaction. Ordering alone cannot promise that: the re-check after `synced` appends whatever the document holds that the log does not cover, which includes a `meta.v` written on an empty or expired log and the delete Yjs derives when two clients' `meta.v` writes meet. `enableWrites()` lifts the mode and re-checks at once.
- **`ready: Promise<void>`** on `Relay`: resolves when the client first becomes `up`, which is the `synced` that is accepted, not one that reports an expired log and triggers a second `hello`. Rejects if the relay is closed first; `startRelay` must not leave that rejection unhandled.
- **`flush(timeoutMs = 15_000): Promise<void>`**: captures what the document holds when called (`Y.snapshot`), forces a re-check, and resolves once the relay has acknowledged appends that cover it, riding through a reconnect. It does not wait for compaction. Rejects with the relay's code on `room_full`, and with a timeout error otherwise.
- **`idle(timeoutMs): Promise<void>`**: resolves when the pump has nothing left to do, including a compaction it started. A writer that closes mid-compaction leaves that snapshot's parts in the log as dead weight until the next one.
- A headless caller passes no `store`, so each session replays the log from seq 0 (at most 8 MB).

### 3. Sessions and writes

- A session: `new Y.Doc()` → `relayKeys(id)` → `openRelay({ url: base + "/room/" + keys.name, keys, doc, readOnly: true })` → `await ready` (15 s limit: "Could not reach the relay") → `new PaintDoc(ydoc)`. Constructing `PaintDoc` after sync keeps it from overwriting an existing room's `meta.v` (before sync it would: measured, one 27-byte edit from a fresh client id per connection).
- Read-only work (`inspect`, `render`, `export`, `watch`, and the read tools) never leaves read-only mode, so it writes nothing, on any log: populated, empty, expired, or conflicting.
- Before its first mutation a session calls `enableWrites()`. After each mutation it awaits `flush()` before reporting success, so success means stored. A one-shot command then awaits `idle()` (30 s limit) and closes.
- When `flush` rejects, the edit exists only in this session's document, and the relay client would retry it later. Discard the session (close it; the next call reloads from the relay) and report it: "Not stored: the room is full" for `room_full`, or "Not confirmed: inspect the room before retrying" for a timeout, whose outcome is unknown.

### 4. Package `packages/agent/`

- `package.json`: name `@brettinternet/paint` (unclaimed on npm on 2026-12-26), bin `paint`, `"type": "module"`, `engines.node >= 22`, `files: ["dist"]`, and `"private": true` so it cannot be published by accident. The license, the public metadata, and the release workflow are PAINT-50; the first publication is PAINT-51.
- Source in `packages/agent/src/`, importing the app's modules by relative path (`../../../src/agent`, `../../../src/sync/relay`, `../../../src/room`, `../../../src/doc`). Build one ESM file with a `#!/usr/bin/env node` shebang: `bun build src/cli.ts --target=node --format=esm --packages external --define import.meta.env.DEV=false --outfile dist/paint.js`. `--packages external` keeps `yjs` and the MCP SDK as real `dependencies` (Bun bundles them by default), so there is one Yjs copy and no vendored third-party code. The define matters because `src/room.ts` reads `import.meta.env.DEV`, which does not exist under Node. Ship `src/raster/font/LICENSE` (Spleen, BSD-2-Clause: its glyphs are in the bundle) in the package.
- Runs on Node ≥ 22 and Bun using only web-standard globals (`WebSocket`, `crypto.subtle`, `CompressionStream`, `Blob`) plus `node:util` `parseArgs`, `node:fs`, and stdio. No DOM.
- Wire it into the repo: add `packages/*` to the root `workspaces`, a package `tsconfig.json`, `packages/**` in `biome.json`, Taskfile targets `agent:build` and `agent:test`, and include the package in `task typecheck` and `task ci`.

**Rooms and configuration**

- A room argument is a full link (`https://brett.cloud/paint/#room=<id>&…`) or a bare id; read `room` with `parseHash`. Accept exactly the ids the browser joins: `roomFromHash` silently replaces an empty id or one over 128 characters with a fresh room, so export that check from `src/room.ts` and reject such an id here. `public` is refused: "The Public Canvas is peer to peer only; use window.paint in a browser".
- `PAINT_RELAY_URL` (default `wss://brett.cloud/paint-relay`), `PAINT_SITE_URL` (default `https://brett.cloud/paint/`, used to print links), and `PAINT_ROOM` (default room for every command and tool, so the link can live in configuration and stay out of the model's context).
- The room id is a secret: it appears only in the output of `new`/`create_room`. Never write it, a link, or a rejected room argument to stderr, errors, or logs.

**CLI** (JSON on stdout, one-line errors on stderr, non-zero exit on failure; `ROOM` is optional when `PAINT_ROOM` is set)

| Command | Does |
| --- | --- |
| `paint new [--ops FILE\|-]` | new 256-bit room id (`newRoomId`), optional initial ops; prints `{ url, results? }` |
| `paint inspect [ROOM] [--bounds x0,y0,x1,y1] [--detail summary\|full] [--offset N] [--limit N]` | `get_board` |
| `paint apply [ROOM] [--ops FILE\|-]` | `apply_ops`, ops from a file or stdin; exit 1 when `ok` is false |
| `paint render [ROOM] --out FILE.png [--bounds …] [--scale N]` | `render_board` to a file; prints `{ bounds, scale, width, height, approximate }` |
| `paint import [ROOM] FILE [--at x,y]` / `paint export [ROOM] --out FILE` | archives; `.json` selects JSON, anything else SVG |
| `paint watch [ROOM]` | JSONL of remote changes until interrupted |
| `paint mcp` | the MCP server below |

A remote change is `{ added, changed, removed, background? }`: shape ids from `doc.subscribe` with `local: false`, and `background: true` when the canvas background changed remotely (`subscribe` covers shapes only, so this needs `onBackground` or a transaction observer that can tell local from remote).

**MCP stdio server (`paint mcp`)**

- Use the official TypeScript MCP SDK's low-level server with a stdio transport (tools capability only) and the raw JSON Schemas from `TOOLS`. Use whichever SDK major is current when implemented (v1: `@modelcontextprotocol/sdk`, `Server` + `StdioServerTransport`).
- Tools: the seven canonical tools, each with an added optional `room` (default `PAINT_ROOM`; an error when neither is set), plus `create_room({ ops? })` → `{ url }` and `wait_for_change({ room?, timeoutMs? })` → the remote changes accumulated since this tool last returned for that room (default 30 s, max 120 s; empty on timeout).
- Results: `render_board` returns an MCP `image` content block (base64 PNG, `image/png`) and a text block with its metadata; everything else returns one text block of JSON. A failed tool returns `isError: true` with the message. Set `readOnlyHint` from `readOnly`.
- Refuse a read-only tool's text result over 256 KB with an error that says how to narrow the request (`ids`, `bounds`, `limit`, or the CLI's `--out`). Never refuse a mutating tool's result after it has written: those are small by design (PAINT-42).
- Sessions are kept per room and opened on first use. After 10 minutes idle a session closes (its undo history goes with it). On stdin close or SIGTERM, wait for `idle()` on the sessions that wrote, then close them all. Log to stderr only.

### 5. Tests

- `relay/test/relay.test.ts`: the Origin rule. `src/sync/relay.test.ts`: `readOnly` appends nothing on a populated log, an empty log, an expired log (saved seq above the head), and a log holding two concurrent `meta.v` writes; `enableWrites` then appends; `ready` waits past an expired-log `synced`; `flush` resolves on ack, rejects on `room_full`, and survives a reconnect.
- `packages/agent/test/` under `bun test`, against the real relay Worker started locally (wrangler is already a dev dependency of `relay/`: `wrangler dev` on a free port, or `unstable_startWorker`), with no `Origin` and without `--var DEV:true`, so the non-browser path is what is tested. They must run inside `task ci` with no network and no Cloudflare login. Cover: `new` → `apply` → `inspect` from a second process → `render` → `export`/`import`; read-only commands leave the log head unchanged (compare `synced.head` on a raw socket before and after), on an existing room and on one that does not exist; a small `apply` to an existing room adds exactly one entry; `public`, an empty id, and a 129-character id are refused; a failing command's stderr never contains the room id; over MCP stdio, `tools/list`, `get_board` before any write appends nothing, `apply_ops` then `get_board`, `render_board` returning image content, `create_room`, `wait_for_change` resolving on a second session's edit and on a background-only change, and a `room_full` write reported as not stored with the next `get_board` showing the relay's state.
- A `headless` leg in `scripts/device-check.ts` (local only): local relay with `--var DEV:true` (the browser's origin is a localhost one), the dev server with `VITE_RELAY_URL` pointing at it, a Chromium tab on a room with `?p2p=off`; `paint apply` shapes appear in the tab, and a stroke drawn in the tab appears in `paint inspect`.

### 6. Docs

- SPEC.md: a headless subsection under "Agents"; in "Relay", replace "Requests from other origins are refused" with the Origin rule above; add `packages/agent/` to "Project layout".
- README.md "Agents": the CLI commands, an MCP client configuration example (`paint mcp` with `PAINT_ROOM`), and the note that giving an agent a link gives it, and its model provider, the room.

### Out of scope

Publishing to npm (PAINT-50, PAINT-51). Presence: the agent is invisible in the People list until PAINT-45. The public lobby and rooms on deployments without a relay, which only a browser can join (PAINT-43).

## Acceptance criteria

- [x] The relay accepts a /room/<name> WebSocket upgrade with no Origin header, still answers 403 to a foreign or null Origin, keeps /turn restricted to allowed origins, and keeps the socket, blob, room, and rate limits. Verify: mise exec -- task relay:test
  Evidence: ran ecb19399272a: mise exec -- task relay:test
- [x] src/sync/relay.ts imports no DOM or IndexedDB code (startRelay lives in src/sync/relay-room.ts and the browser still syncs through it); ready resolves only once the client is up, including after an expired-log synced; flush resolves only after the relay acknowledged the edits the document held when it was called, rejects on room_full and on timeout, and survives a reconnect. Verify: mise exec -- bun test src/sync && sh -c '! rg -n "^import \{.*from \"\.\./persist\"|document\.|window\." src/sync/relay.ts'
  Evidence: ran ecb19399272a: sh -c 'mise exec -- bun test src/sync && ! rg -n "^import \{.*from \"\.\./persist\"|document\.|window\." src/sync/relay.ts'
- [x] A readOnly relay client sends no append or snapshot on a populated log, an empty log, an expired log, and a log holding two concurrent meta.v writes; after enableWrites it appends what the log lacks. Verify: mise exec -- bun test src/sync/relay.test.ts
  Evidence: ran ecb19399272a: mise exec -- bun test src/sync/relay.test.ts
- [x] The paint CLI (new, inspect, apply, render, import, export, watch) works across separate processes against the locally run relay Worker with no Origin header and takes a link, a bare id, or PAINT_ROOM; inspect, render, export, and watch leave the relay log head unchanged on an existing room and on one that does not exist; a small apply to an existing room adds exactly one entry. Verify: mise exec -- task agent:test
  Evidence: ran ecb19399272a: mise exec -- task agent:test
- [x] The CLI refuses the public room, an empty id, and an id over 128 characters with a clear message, and never prints a room id or a rejected room argument to stderr. Verify: mise exec -- task agent:test
  Evidence: ran ecb19399272a: mise exec -- task agent:test
- [x] paint mcp serves the seven canonical tools plus create_room and wait_for_change over stdio: reads before the first write append nothing; render_board returns an image content block; failures return isError; a read-only result over 256 KB is refused with guidance and a mutating result never is; wait_for_change resolves on another session's shape edit and on a background-only change; PAINT_ROOM supplies the default room; a room_full write is reported as not stored and the next get_board shows the relay's state. Verify: mise exec -- task agent:test
  Evidence: ran ecb19399272a: mise exec -- task agent:test
- [x] task agent:build produces packages/agent/dist/paint.js with yjs and the MCP SDK left as external imports; it runs under Node and Bun, and the packed tarball holds only dist, package.json, README, and license files. Verify: sh -c 'mise exec -- task agent:build && rg -q "from \"yjs\"" packages/agent/dist/paint.js && mise exec node -- node packages/agent/dist/paint.js --help && mise exec bun -- bun packages/agent/dist/paint.js --help && cd packages/agent && npm pack --dry-run'
  Evidence: ran ecb19399272a: sh -c 'mise exec -- task agent:build && rg -q "from \"yjs\"" packages/agent/dist/paint.js && mise exec node -- node packages/agent/dist/paint.js --help && mise exec bun -- bun packages/agent/dist/paint.js --help && cd packages/agent && npm pack --dry-run'
- [x] Shapes applied by the CLI appear in a Chromium tab on the same room through the local relay, and a stroke drawn in the tab appears in paint inspect. Verify: mise exec -- task device:check -- headless
  Evidence: ran ecb19399272a: mise exec -- task device:check -- headless
- [x] SPEC.md and README.md document headless access and the relay Origin rule, and task ci typechecks, tests, and builds the package. Verify: mise exec -- task ci
  Evidence: ran ecb19399272a: mise exec -- task ci

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran ecb19399272a: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran ecb19399272a: sh -c 'mise exec backlog -- bl proof PAINT-44 --json | jq -e "[.data.entries[] | select(.list == \"criteria\")] | length == 9 and all(.checked and .proof.kind == \"ran\" and .proof.state == \"current\")"'
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed ecb19399272a: Verify: PASS @ ecb1939 (no deleted, skipped, or weakened tests; only changed assertion reverses absent-Origin 403 -> 101 as specified)
