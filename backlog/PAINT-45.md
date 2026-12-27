---
id: PAINT-45
title: Relay presence for headless agents
status: done
labels: [relay, sync, ui]
milestone: m-8
blocked_by: [PAINT-44, PAINT-43]
created: 2026-12-26T22:19:56Z
updated: 2026-12-27T02:01:22Z
---

Make a headless agent (PAINT-44) a visible participant: it appears in the People list with its name, color, and agent marker (PAINT-43), with a cursor where it is working and an optional status bubble. Without this an independent actor is a ghost: shapes appear from nobody, and a person alone with an agent is told "Only you are here".

The relay carries it, because a headless agent has no WebRTC. It must cost the free plan almost nothing, so presence is state held by the relay per socket, not a stream: no heartbeats and no timers.

### 1. Relay protocol (`relay/src/index.ts`, constants in `relay/src/limits.ts`)

```
client → relay   {type: "presence", blob}        set this socket's presence (base64; at most MAX_PRESENCE = 1024 bytes decoded)
relay → client   {type: "presence", from, blob}  that socket's presence, new or changed
                 {type: "presence", from}        that socket is gone
                 {type: "synced", head, caps: ["presence"]}
```

- The relay keeps each socket's latest blob in its hibernation attachment (`serializeAttachment({ id, presence })`; the limit is 16,384 bytes and attachments survive hibernation), with `id` a random per-socket id it assigns. Never SQLite: no row, no `seq`, no `MAX_ROOM` accounting, no alarm.
- On a presence frame: store it, then forward it to the room's other sockets with `from`.
- On `hello`: after `synced`, send the joiner every other socket's stored presence. A late joiner sees who is here without anyone re-announcing.
- On `webSocketClose` / `webSocketError`: if the socket had presence, send the others `{type: "presence", from}`, and complete the close handshake as https://developers.cloudflare.com/durable-objects/best-practices/websockets/ describes. The socket is the liveness signal.
- **A presence frame never gets a reply.** The client pairs each `ack`, `synced`, and `error` with its oldest pending request, so a reply to an unsolicited frame would be credited to an append in flight. This needs a change of order in `#handle`, which today takes a token from the shared bucket and checks `MAX_FRAME` before it parses the type. Classify first: a string frame of at most `MAX_PRESENCE_FRAME` characters (the base64 of `MAX_PRESENCE` plus 64) that parses with `type: "presence"` goes to the presence handler and returns nothing, whatever happens there. It has its own token bucket (1 frame per second, burst 5) and never touches the shared one. A frame over its rate, with a blob that is not base64, or over `MAX_PRESENCE` decoded, is dropped. A longer frame cannot be presence and takes the existing path; the client checks the size before it sends.
- `caps: ["presence"]` in `synced` tells clients the relay understands the frame. A client that sent it to an older relay would get `bad_request` and break its own request pairing, so clients send presence only when the capability is advertised.
- Budget (SPEC "Relay"): incoming WebSocket messages bill at 20 to 1 and duration only while a handler runs. An agent's presence changes when it acts, which already wakes the object; nothing is sent while idle.

### 2. Client (`src/sync/relay.ts`)

- The payload is JSON `{ name, color, agent?, cursor?: [x, y] | null, view?: [x, y], chat?: string }`, sealed with the room's AES-256-GCM key and additional data `<room name>:presence`. The distinct additional data keeps a relay from replaying a log entry as presence or presence as a log entry. The relay learns only that a socket has presence, and when.
- `Relay.setPresence(payload)`: seals and sends once synced, only when the capability was advertised, at most once a second (the latest wins), and again after every reconnect (a new socket is a new `from`).
- `RelayOptions.onPresence(from, payload | undefined)`: `undefined` means gone. When the socket drops, report every known `from` as gone; the next `hello` replays the survivors. A blob that fails to open or parse is ignored.

### 3. Browser (`src/sync/relay-room.ts`, `src/sync/presence.ts`, `src/sync/trystero.ts`)

- Feed relay presence into `Presence` as a second `connect()` transport: peer id `relay:<from>`, `identify()` with `{ name, color, agent }` through `identityOf`, and the cursor, view, and chat as a `Live` message (`c`, `v`, `t`), validated by the existing `point` and `chatText`. Its `send` is a no-op: browsers do not publish presence to the relay. Only relay-only clients publish, so nobody is listed twice and no de-duplication is needed.
- Relay people are ordinary `people()`: the title count, the People list with the bot icon, cursor tags, and "jump to their viewport" work unchanged.
- **Chat must not come back.** `Presence.connect` restarts the `CHAT_MS` timer on every message that carries `t`, and the relay replays a socket's stored payload to each joiner, so a naive bridge would show a status again on every cursor move and to everyone who joins later. Two rules prevent it, with no clock shared between machines. The bridge passes `t` only when the payload's `chat` differs from the previous payload of that `from` (and `t: ""` when it was removed). The publisher removes `chat` itself: `CHAT_MS` after setting a status it publishes the payload again without it, so the relay stops replaying it. A joiner inside those five seconds sees the status for up to `CHAT_MS`, which is harmless.
- Connection state counts them: `connectionState` gets the number of relay people and reports `connected` (count = P2P peers + relay people + 1) when either is non-zero.

### 4. Headless (`packages/agent/`)

- `paint mcp` publishes presence for every open room session, read-only or not (presence is not a log write): `agent: true`, the name from `PAINT_AGENT_NAME` (default "Agent", at most `MAX_NAME` characters), the color from `PAINT_AGENT_COLOR` (a `PERSON_COLORS` name or index; default a random one per process).
- After a mutation the cursor and view move to where the agent worked, with no extra call: the center of `affectedBounds` for `apply_ops`, and of `bounds` for `import_archive`. They stay where they were when there is no center (a background-only batch, `undo`, `redo`) or when it lies outside ±1,048,576, the range `point` in `src/sync/presence.ts` accepts (export that limit and reuse it).
- New tool `set_presence({ room?, name?, color?, cursor?: [x, y] | null, status?: string | null })`; `status` travels as `chat` (at most `MAX_CHAT` characters) and shows for `CHAT_MS`, like a person's cursor chat.
- One-shot CLI commands publish nothing: a participant that exists for a second would only flicker.

### 5. Tests

- `relay/test/relay.test.ts`: forward with `from`; replay after `synced`; gone on close; state survives `evictDurableObject`; no SQLite row, `seq`, or byte-count change; oversized, invalid, and over-rate frames dropped with no frame sent back; a presence frame between two appends leaves both acks in order; presence frames do not spend the shared bucket, and an exhausted shared bucket does not block presence.
- `src/sync/relay.test.ts` (extend `FakeRelay`): the additional-data separation in both directions; resend after reconnect; gone on socket drop; nothing sent without the capability.
- `src/sync/presence.test.ts` and `src/sync/connection.test.ts`: relay people in `people()` with the agent flag; the count and connection state; a status shows once, is not refreshed by a later cursor-only payload, and is gone after `CHAT_MS`.
- `packages/agent/test/`: a second raw socket sees the MCP session's presence, its cursor after `apply_ops` and `import_archive`, an unchanged cursor after a background-only batch and `undo`, `set_presence`, and a status removed from the stored payload after `CHAT_MS`; a one-shot CLI command sends no presence frame.
- Extend the `headless` leg of `scripts/device-check.ts`: with `paint mcp` connected to the room, the tab's count reads 2, the People list shows the agent's name with the bot icon, its cursor sits at the last edit, and ending the process removes it.

### 6. Docs

SPEC.md: the presence frames and their cost in "Relay", the exception in "Networking" ("Presence is not in the document": a headless agent's presence rides the relay), and "Agents". README.md: `PAINT_AGENT_NAME`, `PAINT_AGENT_COLOR`, and `set_presence`.

### Out of scope

Browsers publishing their own presence to the relay so a headless agent can see people (PAINT-47). Drafts, lasers, and reactions for agents.

## Acceptance criteria

- [x] The relay stores a socket's presence blob only in its hibernation attachment (no SQLite row, seq, or room-byte change), forwards it to the other sockets with from, replays every stored presence to a joiner after synced, sends gone when the socket closes, keeps it across hibernation, and advertises caps: ["presence"] in synced. Verify: mise exec -- task relay:test
  Evidence: ran a0b00ddeebd6: mise exec -- task relay:test
- [x] A presence frame never produces ack, error, or rate_limited: oversized, invalid, and over-rate frames are dropped silently, appends sent around presence frames are still acknowledged in order, presence does not spend the shared rate bucket, and an exhausted shared bucket does not block presence. Verify: mise exec -- task relay:test
  Evidence: ran a0b00ddeebd6: mise exec -- task relay:test
- [x] The client seals presence under the room key with its own additional data (a log blob does not open as presence, nor presence as a log entry), sends it only to a relay that advertised the capability, resends it after a reconnect, reports peers gone when its socket drops, and ignores payloads that fail validation. Verify: mise exec -- bun test src/sync/relay.test.ts
  Evidence: ran a0b00ddeebd6: mise exec -- bun test src/sync/relay.test.ts
- [x] In the browser a relay participant appears in people() with name, color, the agent flag, cursor, view, and chat, is counted in the title count and the connection state (connected, not alone), and disappears on gone; a status shows once, is not refreshed by a later cursor-only payload, and expires after CHAT_MS. Verify: mise exec -- bun test src/sync/presence.test.ts src/sync/connection.test.ts
  Evidence: ran a0b00ddeebd6: mise exec -- bun test src/sync/presence.test.ts src/sync/connection.test.ts
- [x] paint mcp publishes agent: true presence with the configured name and color for each open room; its cursor moves to the center of an apply_ops or import_archive result and stays put after a background-only batch, undo, or an out-of-range center; set_presence works, and a status leaves the relay's stored payload after CHAT_MS; one-shot CLI commands send no presence frame. Verify: mise exec -- task agent:test
  Evidence: ran a0b00ddeebd6: mise exec -- task agent:test
- [x] In a live Chromium tab, a connected paint mcp session shows as a second person with the bot icon in the People list and a cursor at its last edit, and is removed when the process ends. Verify: mise exec -- task device:check -- headless
  Evidence: ran a0b00ddeebd6: mise exec -- task device:check -- headless
- [x] SPEC.md documents the presence frames, their free-plan cost, and the Networking exception; README.md documents the agent identity settings. Verify: rg -n "presence" SPEC.md README.md
  Evidence: ran a0b00ddeebd6: rg -n presence SPEC.md README.md

## Definition of done

- [x] task ci passes on the final commit
  Evidence: ran a0b00ddeebd6: mise exec -- task ci
- [x] Every checked acceptance criterion has recorded verification evidence
  Evidence: ran a0b00ddeebd6: sh -c 'bl proof PAINT-45 --json | jq -e "[.data.entries[] | select(.list==\"criteria\")] | length > 0 and all(.checked and .proof.kind==\"ran\" and .proof.state==\"current\")"'
- [x] No test was deleted, skipped, or weakened
  Evidence: claimed a0b00ddeebd6: Verify: PASS @ 3c5f827; rebased unchanged to a0b00dd (all replaced test assertions are equal or stricter; no deletions, skips, or .only)
