# paint — spec

## Goals

1. **Static first.** `dist/` is static files on GitHub Pages and works on its own, peer to peer. The relay (M6) is a free serverless add-on; the site keeps working without it.
2. **Zero friction.** Open the page to draw, share the link to collaborate. No accounts, no install, nothing between opening a link and the first stroke.
3. **Feel like 1998 MS Paint, work like a modern whiteboard.**
4. **Phone and desktop are equal targets.** Every feature works by touch alone and by mouse and keyboard alone.

Not in scope: accounts, permissions, anti-aliased rendering, pressure sensitivity, resizing or rotating shapes.

## How it differs from Paint

- The canvas is infinite, with pan and zoom, instead of a fixed bitmap.
- Everything drawn is an object you can select, move, delete, and undo, rendered as hard pixels.
- All geometry is in integer **world pixels**. The default zoom is 200% (one world pixel is two CSS pixels), so the pixels are visible on any screen and a 1px pencil line is easy to see on a phone.
- The layout rearranges on phones (see UI).

## Rooms and URLs

- `/#room=<id>` joins a room. Generated ids are 32 bytes from `crypto.getRandomValues`, base58-encoded (about 44 characters, 256 bits).
- The id is the room's only secret: it keys signaling encryption and relay encryption. Anyone with the link can read and edit.
- Any non-empty string works as an id (`#room=standup`). A guessable name gives no secrecy.
- With no room in the hash, generate an id and call `history.replaceState`.
- The hash is `key=value&…`. `via` pins the signaling strategy (M5). Unknown keys are preserved.
- The hash never reaches a server, so room ids stay out of access logs.
- Changing the hash leaves the current room and joins the new one without reloading.
- `#room=public` is the shared lobby (M5). It has its own rules (see Public lobby).
- Anything that names storage or leaves the device is derived from the id with HKDF-SHA-256 and a purpose label (IndexedDB name, relay room name, relay key). Trystero receives the id as its room name and publishes only SHA-256 topic hashes.

## Networking

```
Trystero joinRoom({ appId: 'brett.cloud/paint' }, roomId)     Nostr strategy, version pinned
   ├─ action "sync"       Yjs state vectors and updates (binary)
   ├─ action "live"       cursors and in-progress strokes (ephemeral, ~30 Hz)
   ├─ user state "who"    name and color (low frequency)
   └─ onPeerJoin / onPeerLeave / onError

Relay WebSocket (M6, optional)    encrypted Yjs updates only
```

- **Discovery:** Trystero 0.27 with the default Nostr strategy (five public relays in parallel). Signaling is AES-256-GCM encrypted and keyed from the room, so relays see hashed topics and ciphertext.
- **Sync:** when a peer connects, both sides send a state vector and answer with the missing update. Local updates are broadcast as they happen. State vectors are re-exchanged every 30 s and on every reconnect, so a lost message repairs itself. No `y-webrtc`, no `y-protocols`.
- **Transport seam:** the Yjs logic talks to a small transport interface (send, receive, peer joined). Trystero implements it now, the relay in M6, an in-memory fake in tests.
- **Presence is not in the document.** Name and color use Trystero user state. Cursors, viewport centers, and in-progress strokes use the `live` action so none of it is signed per message or stored. Laser strokes, cursor chat, and emoji reactions (M7) ride the same action and are never written anywhere. The one exception is a headless agent, which has no WebRTC: its presence rides the relay (see "Relay"), never the log, and a browser feeds it into `Presence` as one more transport (peer `relay:<from>`), so it counts, lists, and draws like any peer. Browsers only listen there, so nobody is listed twice.
- **Strategy is part of the link.** Peers on different strategies cannot find each other, so a client never switches on its own. `&via=torrent|mqtt` selects another strategy for everyone using that link. When every relay fails, the status offers "Try another network", which pins the next strategy in the link.
- **Lazy and local-first:** networking loads with a dynamic import after first paint. Drawing never waits on the network, and a connection failure leaves the app fully usable.
- **Local persistence:** `y-indexeddb`, one database per room. Every visitor holds a full replica and re-seeds the room when they return.
- **Lifecycle:** phones suspend background tabs. On `visibilitychange` to visible, `pageshow`, and `online`, the app checks its sockets and peers, rejoins if needed, and exchanges state vectors right away.
- **Connection state** is always visible: offline, connecting, alone, connected (n), failed.
- **ICE:** public STUN by default. TURN credentials come from the relay Worker in M6.

## Relay (M6)

A Cloudflare Worker with one SQLite-backed Durable Object per room, on the free plan. It closes three gaps of pure P2P: peer pairs behind strict NATs, a sharer whose phone backgrounds the tab, and rooms that are empty when the last tab closes.

It is a blind append-only log, not a Yjs peer:

- The client encrypts each Yjs update with AES-256-GCM (random 96-bit nonce, room name as additional data) under a key derived from the room id. The Worker stores and forwards ciphertext, addressed by a separately derived room name. It never sees a room id or a drawing.
- One hibernating WebSocket per client: `hello {after: seq}` returns later entries, `append {blob}` stores and forwards, `snapshot {upto, blob}` replaces everything at or below `upto`. Clients compact the log by uploading a snapshot when the tail grows. A snapshot too large for one blob (512 KB) goes up as `part {index, blob}` frames, which the relay stages per socket outside the room's byte count and never forwards, then `snapshot {upto, blob, parts}` stores them with the last part and drops what they replace, so a snapshot needs room only for itself, not beside the entries it replaces. A refused snapshot or a closed socket drops its staged parts; all sockets' staged parts together are capped at 8 MB. `synced` lists `parts` in `caps`; against an older relay the client stores parts as plain appends. A refused compaction is not reported as a full room, since no edit was refused.
- Only committed document updates go through the log, about one message per stroke. Cursors and in-progress strokes stay peer to peer.
- **Presence** is state the relay holds per socket, not a stream: no heartbeats, no timers, no storage. `presence {blob}` (at most 1,024 bytes decoded) sets the socket's presence in its hibernation attachment beside a random per-socket id; the relay forwards `presence {from, blob}` to the room's other sockets, replays every stored one to a joiner after `synced`, and sends `presence {from}` (gone) when a socket with presence closes or errors. It never gets a reply, since replies pair with requests in order: the relay classifies a frame of at most 1,496 characters as presence before the shared rate limit and the size check, gives it its own bucket (1 a second, burst 5), and silently drops one over its rate, not base64, or too large. `synced` carries `caps: ["presence", "parts", "presence-ttl"]`; clients send presence only when `presence` is there, since an older relay would answer `bad_request`. **TTL presence** (`presence-ttl`) outlives its socket, for one-shot clients: `presence {blob, ttlMs, actor?}` (ttlMs clamped to 1–60 s; actor at most 32 of `A-Za-z0-9_-`, else the frame is dropped) fills the slot `ttl:<actor>` (else `ttl:<socket id>`), so the next socket of the same actor replaces it instead of adding one. The relay holds at most 16 such slots per room in Durable Object memory, never SQLite; forwards `presence {from, blob, ttlMs}`; prunes expired slots lazily on later frames and joins; replays each live one with its remaining ttlMs; and never announces their end, not even when the socket closes. Each client drops a TTL entry itself when its ttlMs runs out (a fresher frame for the same `from` restarts it), so an idle room need not wake; a room evicted from memory meanwhile forgets them. A client asks for a TTL only when the capability is there and otherwise sends nothing, since an older relay would hold it only as long as the socket. The blob is JSON `{ name, color, agent?, cursor?, view?, chat? }` under the room key with additional data `<room name>:presence`, so a log entry never opens as presence nor presence as an entry; the relay learns only that a socket has presence, and when. Cost: one incoming message per change (billed 20 to 1) while an agent acts, which already wakes the room; nothing while idle, and no rows written.
- Why not server-side Yjs: the free plan allows about 10 ms of CPU per invocation and 2 MB per storage row. Rebuilding and merging a large board on every wake does not fit, and the server would have to read drawings.
- Limits: 8 MB per room, 32 sockets per room, per-socket rate limit, storage deleted 30 days after the last write.
- Origins: a room upgrade with no `Origin` header is accepted (a non-browser client, such as the headless agent); one whose `Origin` is not the site's (or, under `relay:dev`, a localhost one) is refused with 403, including the literal `null`. Browsers set `Origin` and pages cannot forge it, so the check keeps other websites off the relay; a non-browser client could always send any `Origin`, so refusing an absent one protected nothing. `/turn` stays restricted to allowed origins.
- What it sees: derived room names, IP addresses, blob sizes, and timing. Never a room id, a key, or a drawing.
- Free-plan ceilings, shared by every room: 100,000 Durable Object requests a day (a socket open is one; incoming messages may count 20 to 1), 100,000 SQLite rows written a day, 13,000 GB-s of duration a day, 5 GB stored. Past a ceiling the relay errors until 00:00 UTC, and the app falls back to peer to peer.
- `GET /turn` mints 24-hour Cloudflare TURN credentials for the client's `turnConfig`: same origin check, 10 requests a minute per IP, 503 without the TURN secrets. The client fetches it before each join with a 2 s timeout and otherwise joins with STUN only. With a relay, "can't reach" shows only when a peer fails with TURN configured; `?ice=relay` forces every peer connection through TURN.
- Enabled by the build variable `VITE_RELAY_URL`. Without it the app is pure P2P, so forks work unchanged: leave the repository variables `RELAY_URL` and `CLOUDFLARE_ACCOUNT_ID` unset, and the Relay workflow only runs the tests. The public lobby never uses the relay.
- `bun scripts/relay-smoke.ts <relay-url>` appends an encrypted entry to a throwaway room and reads it back.

## Security notes

- Symmetric primitives are 256-bit: AES-256-GCM, SHA-256, HKDF-SHA-256, and a 256-bit room secret.
- **Classical-only cryptography, forced by dependencies:** WebRTC's DTLS key agreement (chosen by the browser), Trystero's peer identities and signatures (ECDSA and ECDH on P-256), and Nostr event signatures (secp256k1). A recorded P2P session could be decrypted by a future quantum attacker. The relay path is not affected: its content is under our AES-256-GCM layer.
- Signaling relays see hashed topics, encrypted handshakes, and IP addresses. The relay operator sees derived room names, IP addresses, sizes, and timing, never content.
- There is no authentication. Possession of the link is the permission.

## Data model (Yjs)

```ts
doc.getMap("shapes"); // Y.Map<id, Y.Map>: one entry per shape
doc.getMap("meta"); // { v: 1, bg?: number } schema version (written at the first local edit) and optional canvas background palette index (default 8, White)

type Shape = {
    id: string;
    type: "path" | "line" | "rect" | "ellipse" | "text" | "fill" | "sticker" | "image";
    z: number; // stacking order: a new shape takes max + 1, ties sort by id
    x: number;
    y: number; // origin, integer world pixels
    points?: number[]; // flat [x0,y0,x1,y1,…] relative to x,y (path, line); written once at commit
    w?: number; // rect, ellipse, fill, and image bounds; wrap width of a note
    h?: number; // rect, ellipse, fill, and image bounds
    stroke?: number; // palette index 0–15: outline, path, or text color
    fill?: number; // palette index: interior of a rect or ellipse, color of a fill shape, or card color of a note
    width?: number; // line width 1–5 (line, rect, ellipse)
    brush?: "pencil" | "brush" | "spray"; // path only
    tip?: "square" | "round" | "slash" | "backslash"; // brush tip
    size?: number; // brush tip or spray size step
    seed?: number; // spray PRNG seed
    text?: string;
    scale?: number; // text size: integer multiple of the bitmap font, 1–4
    font?: "classic" | "sans" | "serif" | "mono"; // text font; omitted means classic bitmap
    spans?: Uint8Array; // fill: run-length rows of the filled region
    arrow?: "end" | "both"; // line: arrowheads
    sticker?: string; // sticker: id of a bundled animation
    image?: Uint8Array; // image: compressed WebP/JPEG bytes, written once at commit
    by?: { name: string; agent?: true }; // who added it, written once at commit; never in a bounded document
    locked?: true; // immune to canvas drags, the marquee, and the eraser; stored only when true
    group?: string; // 1-64 chars; shapes sharing it select, move, and copy together
};
```

- **One structure.** Stacking order is the `z` field, not a second array, so a shape can never be in one structure and missing from the other. Bring to front is `z = max + 1`.
- **Draft, then commit.** While the pointer is down a shape is a local draft: drawn on the renderer's draft layer and streamed to peers on the `live` action. On pointer-up it is written to the document in one transaction. A cancelled gesture writes nothing, so a pinch that began as a stroke leaves no trace in the document, the undo stack, or on peers. Moves and erases follow the same rule.
- **Undo/redo:** `Y.UndoManager` on `shapes`, tracking only the local origin, `captureTimeout: 0`. One commit is one undo step. Each user undoes only their own actions.
- **Forward compatibility:** unknown shape types and unknown fields are preserved and skipped. A tab on an older build must not destroy a newer tab's shapes.
- **Bounds:** a path holds at most 4,096 points (a longer stroke continues as a new shape). Text holds at most 2,000 characters.
- **Authors:** `by` is optional, self-declared attribution, not authentication. Readers trim `name` and clamp it to 32 characters, drop a blank one, and keep `agent` only when it is literally `true`; a malformed `by` is dropped, never the shape. A tab stamps the person's name once they set one (never a generated Guest name), `apply_ops` and `import_archive` stamp the calling agent (`agent: true` from the headless CLI/MCP and WebMCP) on shapes that have none, and archives and `get_board` carry it. Bounded documents (the public lobby) neither write nor read it. Selecting shapes shows `Rect 120x48 · by Ada` (or `3 shapes · by Claude (agent)` when all share one author) in the status bar hint.
- **Locking:** `locked` is soft, peer-editable protection for template scaffolding (columns, frames, headers, diagram containers). Writers store literal `true` and delete the key to unlock; readers and archive import accept only `true` and drop any other value, never the shape. Archives and `get_board` carry it. In Select, a drag that starts on a locked shape (topmost under the pointer) draws a marquee instead of moving it; the marquee, Select all, and the Eraser skip locked shapes; a tap selects one in a muted dashed outline that move, nudge, cut, delete, duplicate, and text editing ignore, and the status bar says how to unlock. Edit → Lock / Unlock (Ctrl+Shift+L, also a Select action button) toggles the selection; Edit → Unlock all unlocks every shape. Each is one undo step. Agents lock, unlock, and filter with `locked` in `apply_ops` and `get_board`; locking never limits `apply_ops`.
- **Grouping:** `group` is a flat id (1-64 characters) on each member, so the shapes map stays flat with no tree to fall out of sync. Readers and archive import drop a malformed `group`, never the shape. Archives and `get_board` carry it; File → Import, `import_archive`, Paste, Duplicate, and Alt+drag give each copied group a fresh shared id so copies never join the original group (a lone copied member comes out ungrouped). In Select, a tap, drag, or marquee that reaches an unlocked member takes every unlocked member of its group; a double-tap selects just that member (or edits it, if it is text). Edit → Group (Ctrl+G, enabled for two or more unlocked shapes not already one group) gives the selection a fresh id and Edit → Ungroup (Ctrl+Shift+G) clears it, each one undo step and each a Select action button. Agents set it with `group` on `add`, `connect`, and `patch` (`null` clears it) and list one group with `get_board { group }` (`painternet inspect --group ID`); `set_selection` selects ids exactly as given, without adding the rest of their groups.
- `src/doc.ts` is the only module that reads or writes shapes.

## Rendering

There is one renderer and no anti-aliased mode.

- **Indexed-color software rasterizer** (`src/raster/`): pure functions that draw palette indices into `Uint8Array` buffers. Bresenham lines, midpoint ellipses, span fills, brush-tip stamping, bitmap-glyph blits, seeded spray. No DOM and no Canvas 2D path calls, so output is identical in every browser, testable without a browser, and movable to a worker.
- **World tiles:** the world is cut into 256×256 world-pixel tiles. A tile is the rasterization of every shape that intersects it, in `z` order. The tile→shapes grid is also the spatial index for culling and hit testing.
- **Frame:** blit the visible tiles to one viewport canvas (CSS size × `devicePixelRatio`), nearest-neighbor at zoom ≥ 100% and smoothed below. Draw only when dirty, inside `requestAnimationFrame`. Panning and zooming never re-rasterize.
- **Draft layer:** in-progress shapes (local and remote) render above the committed tiles with the same rasterizer. Extending a stroke costs the same on a crowded board as on an empty one.
- **Budgeting:** tile rasterization is time-sliced (about 4 ms per frame, nearest the viewport center first). The tile cache is LRU-bounded.
- **Camera:** `{x, y, zoom}`, zoom 25%–1600%. Continuous zoom stays where you stop; discrete zoom commands and Fit land on integer device-pixel scales, and the origin settles to whole device pixels at rest.
- **Overlay:** selection marquee, Select's hover outline, remote cursors, and the text editor sit on a separate screen-space layer.
- **Fill bucket:** computed once at the click. Rasterize a 2048×2048 world-pixel window around the seed, flood-fill (4-connected) over cells that show the seed's color (empty cells count as the canvas background color), and store the region as a `fill` shape. A flood that reaches the window edge is an unclosed area: nothing is written and the user is told. Peers render the stored region and never re-flood, so the result cannot differ between peers or app versions. A fill does not follow shapes that move later, same as Paint. A separate "Fill background" action sets the canvas background color (`meta.bg`) to the primary color as one undoable edit (disabled in the public lobby).
- **Export & archiving:** PNG is rendered from the rasterizer, not from the screen, at an integer scale. Vector archiving saves a standalone `.paint.svg` (semantic SVG with `shape-rendering="crispEdges"` and the lossless `{ v: 1, shapes }` scene embedded in `<metadata>`), with no pixel ceiling.

## Input

Pointer Events only. The canvas has `touch-action: none`, uses pointer capture, and reads coalesced events. One input layer turns raw events into navigation or tool events (`down`, `move`, `up`, `cancel` in world pixels), so tools never see browser events.

| Device   | Act                                                        | Pan                              | Zoom           |
| -------- | ---------------------------------------------------------- | -------------------------------- | -------------- |
| Mouse    | Left button: primary color. Right button: secondary color. | Wheel, middle-drag, Space + drag | Ctrl/Cmd+wheel |
| Trackpad | Click-drag                                                 | Two-finger scroll                | Pinch          |
| Touch    | One finger                                                 | Two fingers                      | Pinch          |
| Pen      | Tip. Barrel button: secondary. Eraser end: eraser.         | Finger                           | Pinch          |

- **Touch arbitration:** a second finger that lands within 200 ms of the first, or before the first has moved 8 CSS px, cancels the gesture (nothing is committed) and starts navigation. A later second finger ends the gesture normally, keeping the stroke, then navigates.
- **Two-finger tap is undo, three-finger tap is redo.**
- **Pen mode:** after the first pen event, a single finger pans instead of drawing (palm rejection).
- **No keyboard required.** Shift-constrain has a toggle in the options well. Right-click on the palette has long-press. Delete has a button. Every shortcut has a menu item.
- **Hit tolerance** depends on the pointer: 4 CSS px for mouse and pen, 12 CSS px for touch, independent of zoom. A shape drawn under the pointer always wins over a higher one that is merely within tolerance. Stickers, pictures, and plain text hit anywhere in their box.
- **Hover:** a mouse or pen moving with no button held, while no gesture or pan runs, goes to the active tool. In Select it outlines the unlocked, unselected shape under the pointer in a fine navy dash on the overlay (never a tile) and shows the `move` cursor over unlocked shapes. In Eraser it outlines in red the shape a tap would erase.
- **Context menu:** in Select, the secondary button (right-click, pen barrel) opens a Win98 popup menu at the pointer built from the command registry, so labels, shortcuts, and enabled state match the menu bar, instead of starting a gesture. Over an unlocked shape (selected first, with its group, unless already selected): Cut, Copy, Duplicate, Delete, Bring to front, Send to back, Group (two or more selected) and/or Ungroup (any grouped), Lock. Over a locked shape (selected alone): Unlock, plus Unlock all when more than one is locked. Over empty canvas (clearing the selection): Paste, Select all, and Unlock all when any is locked. It stays inside the viewport; ArrowUp/ArrowDown/Home/End move, Enter runs, and Esc, a press outside, a pan or zoom, a tool switch, or a room switch closes it. Every entry is also in the Edit menu and, for touch, the Select options well.
- Browser gestures are off inside the app: context menu, text selection, double-tap zoom, page pinch, pull-to-refresh.
- The text editor keeps its caret above the virtual keyboard (`visualViewport`).

## Tools

| Tool                | Key  | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Select              | V    | Tap or marquee to select, Shift adds. Drag to move. Delete removes. Hold `V` from another tool to use Select temporarily and return on release. Locked shapes are never dragged, marqueed, or erased; tap one to see or unlock it. Double-tap text to edit it; the edit ends back in Select. Alt+drag moves copies, Shift while moving keeps to one axis, Ctrl/Cmd+drag always marquees, and Alt+click cycles through stacked shapes. Right-click opens the context menu. |
| Pencil              | P    | 1px freehand path.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Brush               | B    | Freehand path with Paint's tip shapes and sizes                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Spray can           | A    | Seeded dots along the pointer path; dwelling adds more                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Line                | L    | Straight line, width 1–5. Constrain snaps to 45°. Optional arrowheads (M7).                                                                                                                                                                                                                                                                                                                                                                                               |
| Rectangle / Ellipse | R, O | Outline, outline + fill, or solid (Paint's three modes). Constrain makes a square or circle.                                                                                                                                                                                                                                                                                                                                                                              |
| Fill                | F    | Fills the enclosed area under the pointer, once. Action button (and Edit → Fill background) sets the canvas background to the primary color.                                                                                                                                                                                                                                                                                                                              |
| Eraser              | E    | Deletes the shapes it touches. To paint over part of something, use the brush in white.                                                                                                                                                                                                                                                                                                                                                                                   |
| Text                | T    | Tap to place and type. Classic bitmap font (default) or smooth system Sans, Serif, and Mono at 1–4× size. Tap existing text to edit it; `Esc` or `Ctrl/Cmd+Enter` confirms and leaves the field. A card color makes it a sticky note with word wrap (M7); committing a new note selects it in Select unless Stay in text is on (double-click the Text button).                                                                                                            |
| Stamp               | S    | Tap to stick an emoji or an animated sticker, or to send a reaction that floats away (M7).                                                                                                                                                                                                                                                                                                                                                                                |
| Laser               | K    | Ephemeral pointer stroke in your presence color; fades out and is never stored (M7).                                                                                                                                                                                                                                                                                                                                                                                      |

The acting color is primary for the left button, touch, and pen tip, and secondary for the right button and pen barrel button.

**Eraser intent:** a press that travels less than the hit tolerance is a tap and deletes only the topmost unlocked shape under it. A drag deletes, at each point of its path, the topmost unlocked shape as the board stood before the gesture, so scrubbing a note never punches through to what lies behind it; shapes under the press point's topmost shape are spared for the whole drag, so sweeping across notes on a filled column keeps the column. Pressing on an exposed part of a shape erases it normally. Doomed shapes stay ghosted under a red marquee until release deletes them in one undo step; Esc or a pinch cancels and deletes nothing.

## UI

No UI framework. One DOM tree, two CSS grid arrangements.

Wide (landscape, or at least 640 CSS px wide):

```
┌──────────────────────────────────────────────┐
│ ▣ untitled - Paint            2 here [Share] │ title bar
│ File  Edit  View  Room                       │ menu bar
├────┬─────────────────────────────────────────┤
│tool│                                         │
│box │                canvas                   │
├────┤                                         │
│opts│                                         │
├────┴─────────────────────────────────────────┤
│ [fg/bg] ■■■■■■■■                             │ palette, 2 rows of 8
│         ■■■■■■■■                             │
├──────────────────────────────────────────────┤
│ hint                    │ 120,48 │ 200% │ 2  │ status bar
└──────────────────────────────────────────────┘
```

Phone portrait:

```
┌────────────────────────┐
│ ▣ Paint  2 here [Share]│ title bar with connection state
│ File Edit View Room ↶ ↷│ menu bar, undo and redo
├────────────────────────┤
│                        │
│         canvas         │
│                        │
├────────────────────────┤
│ ▲│ ▶ ✎ ▮ ░ ╱ ▭ ◯ ◈ ⌫ A │ options toggle + tool strip (also tap active tool or long-press)
│ [fg/bg] ■■■■■■■■       │ palette
│         ■■■■■■■■       │
└────────────────────────┘
```

- **Chrome:** `#c0c0c0` face, 2px outset and inset bevels, navy title bar, classic Windows sans-serif UI font (`Tahoma` / `MS Sans Serif` / `Segoe UI` / `Arial`).
- **Phone budget:** total chrome is at most 220 CSS px tall in portrait. The tool strip is one horizontally scrollable row so touch targets stay full size as tools grow. The status bar is hidden; connection state moves to the title bar.
- **Targets on coarse pointers:** tools and commands at least 32×44 CSS px, palette cells at least 36×28. Safe-area insets are padded. The app root is `100dvh` with `overscroll-behavior: none`.
- **Tool registry:** each tool supplies its id, label, 16×16 icon, shortcut, and options panel. The toolbox renders from the registry.
- **Command registry:** one table of `{id, label, shortcut, enabled, run}` feeds the menus, keyboard shortcuts, toolbar buttons, and tooltips, so they cannot drift apart.
- **Menus:** File (New room, Open…, Import…, Insert picture…, Save as SVG, Save as PNG, Share image), Edit (Undo, Redo, Cut, Copy, Paste, Duplicate, Delete, Select all, Copy image, Bring to front, Send to back, Group, Ungroup, Lock/Unlock, Unlock all), View (Zoom in, Zoom out, 100%, Zoom to fit), Room (Share, Copy link, Show QR code, Activity…, Set name, people list, Join Public Canvas), Help (Keyboard shortcuts… `?`, Connect agent…, About).
- **Palette:** tap or click sets primary, right-click or long-press sets secondary, the swatch swaps them (X). Win 3.x/95 colors: `#000000 #808080 #800000 #808000 #008000 #008080 #000080 #800080 #ffffff #c0c0c0 #ff0000 #ffff00 #00ff00 #00ffff #0000ff #ff00ff`.
- **Icons** are 16×16 pixel-art SVGs we draw ourselves, scaled by whole numbers with `image-rendering: pixelated`.
- **Accessibility:** real buttons with names, visible focus, keyboard-operable menus.

## Sharing

- **Share button** in the title bar on every layout. With `navigator.share` (phones) it opens the native share sheet. Otherwise it opens a dialog with the link selected, a Copy button, and a QR code. The QR dialog is always reachable from the Room menu for joining in person.
- **Arrival:** a first visit to a room fits the camera to the content once the first sync completes (at most 200%). A return visit restores that device's last camera. View → Zoom to fit works any time.
- **Identity:** a random default name and palette color, kept in localStorage, changed with Room → Set name. Never a prompt.
- **People:** the Room menu lists who is here; choosing someone jumps to their viewport.
- **Activity:** Room → Activity… opens a Win98 dialog of the last 25 live edit batches in this tab, newest first: time (HH:MM), author (bot icon for agents), and a summary such as "added 5 shapes" or "changed background". **Show** centers the camera on the batch, zooming out only if it does not fit; **Select** selects the batch's shapes that still exist and switches to Select, so one Delete removes an unwanted peer or agent batch that local undo cannot reach. The feed lives only in memory (nothing goes to Yjs, IndexedDB, or the relay), is cleared on a room change, and leaves out stored state and catch-up sync (remote batches within 2 s of loading or of someone arriving). Consecutive batches by one author within 1 s are one entry. The author is the shape's `by` stamp, this tab's identity, or the only other person here; otherwise "Someone".
- **Remote-edit feedback:** each live remote batch the feed records (so never this tab's edits, stored state, or catch-up sync) flashes a navy-on-aqua dashed highlight around the batch's added and changed shapes on the overlay, fading over 1.5 s (at most 6 at once, never touching the tile cache), and shows a status-bar notice such as "Claude added 5 shapes" or "Removed 1 shape". A notice does not replace another message still showing.
- **Link previews:** static title, description, and Open Graph image. The hash is not sent, so every room shows the same card.
- **Getting drawings out and back in:** Save as PNG, Copy image (clipboard), Share image (native share sheet with a file), and Save as SVG (`.paint.svg`, a viewable vector archive carrying the lossless scene in `<metadata>`). A selection exports only itself. File → Open… loads a `.paint.svg` (or `.paint.json`) into the current room when private and empty, or into a fresh room otherwise, and fits the camera; File → Import… and canvas drag-and-drop insert shapes into the current room as one undoable step with fresh ids and select them.
- **Install:** a PWA manifest and service worker (M4) give phones a full-screen app that starts offline.

## Whiteboard extras (M7)

Modern whiteboard features, each shaped so Paint could have shipped it. There is no "modern mode"; they are options on existing tools plus dedicated Stamp and Laser tools.

- **Sticky notes** are Paint's opaque text. A `text` shape with a card color (`fill`) and a wrap width (`w`) draws a filled card with a hard shadow and word-wrapped text. Wrapping is a pure function of text, width, and scale in the rasterizer, so every peer breaks lines identically. Height is derived, never stored: at least two text lines, so a one-line note is still an easy drag target. A build without notes shows the same shape as plain text.
- **Arrowheads** are an option on the line tool (`arrow`), drawn as filled triangles sized from the line width.
- **Emoji** render natively with the system color emoji font inside fixed 12×12 world-pixel cells so layout, wrapping, carets, and bounds stay identical across peers while emoji stay crisp at every zoom. Text layout segments by grapheme cluster, so the OS emoji keyboard is the picker.
- **Stamp tool** has separate Emoji (native) and Classic (animated pixel sticker) pickers. Stick commits a one-emoji `text` shape, so there is no stamp shape type. React sends the emoji on the `live` action; it floats up and fades on every client and is never stored.
- **Animated stickers** are the answer to GIFs: 24 bundled pixel loops, stored as a `sticker` shape holding only an id. Visible stickers animate on the draft layer on one shared 3 fps clock, so committed tiles are never re-rasterized for animation; the cost is that stickers always draw above other shapes. Reduced-motion and export use the first frame.
- **Laser pointer** (`K`) and **cursor chat** (`/`) are ephemeral: drawn on the overlay in the sender's presence color, sent on `live`, rendered as text only, gone seconds later. Once submitted, cursor chat also shows beside the sender's own cursor (or last touch point) until it expires or `Esc`.
- **Real GIFs and linked media are out.** Unbounded media would dominate the document and the relay's room cap, and hotlinking leaks every viewer's IP address to a third party.
- **Pasted and dropped pictures** land as full-color inline `image` shapes (Paste, canvas drag-and-drop, and File → Insert picture…). At insert, a worker downscales the bitmap to at most 1024 px on its long side (world box ≤ 512 world px) and encodes WebP (JPEG fallback) to at most 192 KB; original bytes and metadata never leave the device. Rendered in exact stacking order with higher-z shapes composited above, refused when a room is near the relay cap, and deleted on arrival in the public lobby.

## Public lobby (M5)

`#room=public` is a scratch wall. Vandalism is allowed to happen and nothing is restorable. The safeguards only stop the room from freezing or bloating browsers:

- Trystero `scale()` (multi-hop mesh) with `maxUsers` 50.
- A rolling cap of 2,000 shapes: clients delete the oldest by `z`. Everyone deletes the same ids, so it converges.
- Shapes that break the data-model bounds, span more than 32,768 px, or that readers would skip (unknown types included: the lobby gives up forward compatibility), are never read and are deleted on arrival by every client. A peer over its message or byte budget is disconnected and ignored for the session, never dropped update by update, and is disconnected again whenever it is redialed.
- The lobby is not written to IndexedDB (not even Trystero's identity) or the relay. It is empty when nobody is there.
- Cursor chat is off in the lobby, so strangers cannot put text on each other's screens (M7).
- The canvas background is locked to white in the lobby; background overrides are deleted on arrival.

## Agents (M8)

Agents read, edit, and render a board through one pure, DOM-free core, `src/agent/`, over `PaintDoc`. The in-browser API (`window.paint` and WebMCP) and the headless CLI/MCP server only adapt it, so they cannot drift. Neither mode adds a permission: possession of the link is the permission.

|             | Delegate (on behalf of a user)                  | Independent actor                                       |
| ----------- | ----------------------------------------------- | ------------------------------------------------------- |
| In the room | the user's own tab                              | its own peer                                            |
| Undo        | the user's stack: one agent edit is one Ctrl+Z  | its own stack, for the life of its session              |
| Sees        | the document, the user's selection and viewport | the document                                            |
| Identity    | the user's                                      | its own name and color, marked as an agent              |
| Surface     | `window.paint` / WebMCP in the user's tab       | headless CLI/MCP over the relay, or its own browser tab |

A terminal agent asked to "draw this in my room" is an independent actor ("Brett's agent"): it has the link, not the user's tab.

**Tool surface** (`TOOLS` and the one dispatcher `callTool(doc, name, args)`):

| Tool             | Does                                                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `get_board`      | Background, palette legend, sticker ids, union bounds, and shapes in stacking order with bounds and color names; filtered and paged |
| `render_board`   | An indexed PNG from the software rasterizer; pictures, smooth-font text, and emoji are stand-ins listed in `approximate`            |
| `apply_ops`      | Up to 500 `add`, `connect`, `patch`, `remove`, and `set_background` ops as one atomic batch: one undo step, one Yjs update          |
| `import_archive` | Inserts a `.paint.svg` or `.paint.json` with fresh ids on top as one undo step; the only way in for `fill` and `image` shapes       |
| `export_archive` | The board or chosen shapes as `.paint.svg` or `.paint.json`, with the background                                                    |
| `undo`, `redo`   | The caller's own undo stack                                                                                                         |

- Coordinates are integer world pixels; colors are a palette index or name, output as names; a target is a same-batch `ref`, else a shape id.
- Every argument is untrusted and validated in code; unknown fields are errors. Failures are values (`{ ok: false, error }`), never throws. A failed batch leaves the document byte-for-byte unchanged.
- Every added or patched shape must visibly draw. `connect` lines are static: the data model has no bindings.
- In the public lobby the 2,000-shape cap still evicts outside the undo stack; results list only surviving ids.
- Board content is written by anyone with the link, so tool descriptions tell agents to treat it as data, never instructions.

### In the browser

Every build, production included, exposes the core in the running tab (`src/ui/agent.ts`). It works in every room, including `#room=public` and offline or pure peer-to-peer sessions, because it rides the tab's own document and transports.

```ts
window.paint = {
  v: 1,
  tools: ToolDefinition[], // name, description, inputSchema, readOnly
  call(name: string, args?: unknown): Promise<unknown>, // the tool's JSON result; rejects with Error(message)
};
```

- `call` resolves the current room when it runs, so it follows a hash room switch. `render_board` uses Save as PNG's exact renderer, so `approximate` is always empty; its PNG is a base64 string: `{ png, bounds, scale, width, height, approximate }`.
- `apply_ops` and `import_archive` are each one step on the tab's undo stack and show one status message. `undo` and `redo` are Edit → Undo and Redo.
- Dev builds add test hooks (`doc`, `getState`, `runCommand`, …) to the same object; production has exactly `v`, `tools`, and `call`.

Session tools, which never touch the document or its history:

| Tool            | Input                                                               | Result                                                                           |
| --------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `get_view`      | `{}`                                                                | `{ camera: { x, y, zoom }, bounds, size: [w, h] }`: visible world bounds, CSS px |
| `set_view`      | `{ bounds }`, `{ ids }`, `{ center: [x, y], zoom? }`, or `{}` (all) | the new `get_view`; fits like View → Zoom to fit                                 |
| `get_selection` | `{}`                                                                | `{ ids }`                                                                        |
| `set_selection` | `{ ids }`                                                           | `{ ids }`, unknown ids dropped; switches to the select tool                      |
| `get_identity`  | `{}`                                                                | `{ name, color, agent }`                                                         |
| `set_identity`  | `{ name?, color?, agent? }`                                         | the new identity, for this session only                                          |

**Agent marker.** `Identity` carries an optional `agent: true` in the Trystero `who` user state. A peer with it shows a pixel bot icon in the People list, its Room menu entry, and its cursor tag. Like a name it is disclosure, not authentication. An independent actor in its own browser sets it with `set_identity`; a delegate never does, because it is the user. `set_identity` is never saved: Set name stores only the person's own name and color, and `agent` is never written to or read from localStorage.

**WebMCP** (progressive enhancement). When `document.modelContext` exists, every tool but `render_board` (a browser agent sees the viewport) and `set_identity` (WebMCP is the delegate's context) is registered with `readOnlyHint` from `readOnly` and `untrustedContentHint` on tools that return board content. `execute` runs the same dispatcher as `call` and returns its JSON text; a read-only result over 256 KB is refused with how to narrow it, a mutating one never is. When the API is absent or registration rejects, nothing happens. WebMCP is a Chrome origin trial: `index.html` carries the WebMCP origin trial token for `https://brett.cloud`, which expires on 2027-05-25; renew it before then. Forks have their own origin and no token, so the feature detection above stays the fallback.

### Headless (`packages/agent/`)

The `paint` CLI and MCP stdio server join a private room as an independent actor with no browser and no WebRTC, over the encrypted relay. One ESM file for Node 22+ and Bun (`task agent:build`), using only web-standard globals plus `node:util`, `node:fs`, and stdio; `yjs` and the MCP SDK stay external dependencies.

- **Rooms.** A room argument is a link or a bare id, read like the browser reads the hash; it defaults to `PAINT_ROOM`. Ids a browser would replace (empty, over 128 characters) and `public` (peer to peer only) are refused. `PAINT_RELAY_URL` and `PAINT_SITE_URL` override the relay and the site printed in links. The id appears only in the output of `new` and `create_room`, never in errors or logs.
- **Sessions.** A session replays the room's log from seq 0 read-only (`openRelay({ readOnly: true })`, 15 s to reach the relay), then builds its `PaintDoc`, so it never overwrites the room's `meta.v`. Reads write nothing to the log, whatever it holds. Before its first mutation a session calls `enableWrites()`; after each it awaits `flush()`, so success means stored. A one-shot command then awaits `idle()` (30 s) and closes. When `flush` fails the edit exists only in that session: it is discarded and the call reports "Not stored: the room is full" or "Not confirmed: inspect the room before retrying".
- **CLI.** `paint new [--ops FILE|-]`, `inspect`, `apply`, `render --out FILE.png`, `import FILE [--at x,y]`, `export --out FILE`, `watch` (JSONL of other actors' changes: `{ added, changed, removed, background? }`), and `mcp`. JSON on stdout, one-line errors on stderr, non-zero exit on failure.
- **MCP (`paint mcp`).** The low-level server of the official SDK over stdio with the raw schemas from `TOOLS`: the seven tools, each with an optional `room`, plus `create_room({ ops? })`, `wait_for_change({ room?, timeoutMs? })` (changes since it last returned for that room; default 30 s, max 120 s), and `set_presence` (below). `render_board` returns an image block and its metadata; a read-only text result over 256 KB is refused with how to narrow it; a failed tool returns `isError`. Sessions are kept per room and close after 10 minutes idle, taking their undo history; on stdin close or SIGTERM, writers finish sending first.
- **Presence.** `paint mcp` shows itself in every room it has a session open for, read-only or not, through relay presence: `agent: true`, the name from `PAINT_AGENT_NAME` (default "Agent", at most 32 characters), and the color from `PAINT_AGENT_COLOR` (a person color's name or palette index; default one picked by a hash of the name, so every process of an agent looks the same). After `apply_ops` (and `create_room` with ops) its cursor and view move to the center of `affectedBounds`, after `import_archive` to the center of `bounds`; they stay put without a center (a background-only batch, `undo`, `redo`) or outside ±1,048,576, the range a peer's point may have. `set_presence({ room?, name?, color?, cursor?: [x, y] | null, status?: string | null })` sets them directly; `status` travels as `chat` (at most 80 characters) and shows for 8 s like cursor chat. The client sends at most one presence a second (the latest wins) and again on every new socket. A status passes on in a browser only when it differs from that agent's previous payload, and the agent publishes again without it after 8 s, so neither a cursor move nor a later joiner brings it back. Ending the process closes the socket, which removes the agent.
- **CLI presence.** A participant that exists for a second would only flicker, so each one-shot command (`inspect`, `apply`, `render`, `import`, `export`, and `new --ops`) instead sends one TTL presence (45 s) after its tool succeeds, then exits without waiting: `agent: true`, the same name and color as `paint mcp` (`PAINT_AGENT_NAME`, `PAINT_AGENT_COLOR`), a status (`Inspecting`, `Updated board`, `Rendered`, `Imported`, `Exported`), and after `apply` or `import` a cursor and view at the same center `paint mcp` would use (none for read-only commands). Its actor key is SHA-256 of the room id and `PAINT_AGENT_ID` (else host, name, and color), base64url, 22 characters: consecutive commands of one agent update one People entry, and the relay can neither read the agent's identity nor link it across rooms. `PAINT_AGENT_PRESENCE=0` turns it off; `watch` publishes nothing.

### Connect agent

Help → Keyboard shortcuts… (`?`) opens a Win98 Keyboard Shortcuts dialog rebuilt from the command registry on every open, so it lists every registered shortcut (Tools; Edit & Selection; File, View & Room) plus a fixed Canvas & Gestures section for pointer and touch input that no command carries (pan, zoom, secondary color, Shift-constrain, Shift-select, two- and three-finger taps, Esc). The list scrolls inside the dialog on short screens; Esc, OK, the close button, or a backdrop click dismiss it.

Help → Connect agent… (with the bot icon, above About) opens a Win98 dialog filled from `location.href` on every open. In a private room it leads with a copyable **Prompt** (`Collaborate on this Paint board: <link>` plus the deployment's `llms.txt` URL and `npx -y painternet --skill`), followed by `npx -y painternet inspect '<link>'`, the `painternet mcp` server config (`npx -y painternet mcp` with `PAINT_ROOM` set to the link), and links to `llms.txt` and the README's Agents section. `public/llms.txt` is the single source of truth for both `/paint/llms.txt` (excluded from service-worker precache) and `painternet --skill`. The CLI link is single-quoted for the shell, so nothing in a crafted link runs when the command is pasted. A room change closes the dialog, so its snippets never name another room. On the Public Canvas, which headless agents cannot reach, it shows only "Agents connect only to private rooms." and a New room button that reopens the dialog in the new private room.

## Performance budgets

Measured on a seeded 5,000-shape board at 390×844, DPR 3, 4× CPU throttle:

- Pan and zoom at 55 fps or better.
- A stroke segment is on screen within one frame of its pointer event; no task over 50 ms while drawing.
- A stroke is possible within 2 s of navigation, before sync completes. Networking is a lazy chunk.
- No main-thread task over 200 ms while a late joiner syncs.
- Tile cache within its byte budget; heap stable while panning.

Baseline (PAINT-26): headless Chromium under CDP 4× CPU throttle, the dev server's mixed `?seed=5000` board (every shape kind in equal shares), Playwright touch and mouse input, and Performance traces. Servers and peers are local; the load row uses the production build.

| Measure                                        | Result                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------- |
| Two-finger pan at default zoom                 | 60 fps, worst frame 16.8 ms                                         |
| Pinch out to minimum zoom (whole board) and in | 60 fps, worst frame 16.8 ms, 121 tiles rasterized in slices         |
| Pan at minimum zoom                            | 60 fps, worst frame 16.8 ms                                         |
| Longest task during pan and pinch              | 5.7 ms                                                              |
| Stroke: pointer event to drawn frame           | p50 12.6 ms, p95 16.3 ms, max 29.4 ms; every move in the next frame |
| Longest task while drawing                     | 5.1 ms                                                              |
| Navigation to drawable canvas (production)     | 118 ms median of 5 cold loads                                       |
| Late joiner: drawable, own stroke committed    | 146 ms, 356 ms (before sync)                                        |
| Late joiner: synced (5,000 shapes, WebRTC)     | 1.1 s after navigation                                              |
| Late joiner: longest task during sync          | 146 ms (Yjs apply plus tile index; was 171 ms before PAINT-26)      |
| Tile cache over 2 min of panning at 0.35× zoom | held at the 64 MB budget (256 tiles) with eviction                  |
| JS heap over the same 2 min, after GC          | 13.3–13.6 MB, flat                                                  |
| Document size                                  | about 1.4 MB (`Y.encodeStateAsUpdate`)                              |

## Project layout (planned)

```
src/
  main.ts          bootstrap
  room.ts          room ids, hash routing, key derivation, open/close hooks
  doc.ts           Yjs schema helpers, UndoManager
  raster/          pure indexed-color rasterizer: lines, ellipses, fills, tips, glyphs, flood fill
  render/          camera, tile cache, viewport blit, draft layer, overlay
  input/           pointer pipeline, gesture arbiter
  tools/           one file per tool, shared Tool interface and registry
  sync/            transport interface, Trystero provider, presence, relay provider
  ui/              shell, command registry, menus, palette, dialogs, status
  agent/           DOM-free agent core: board inspection, atomic ops, render, archives, tool definitions
relay/             Cloudflare Worker and Durable Object (M6)
packages/agent/    headless `paint` CLI and MCP server over the relay
public/            icons, fonts, Open Graph image, manifest
.github/workflows/ pages.yml, relay.yml
```

## Deploy

- The site is published at `https://brett.cloud/paint/`: a GitHub Pages project site under the owner's custom domain, proxied by Cloudflare. `vite.config.ts` sets `base: '/paint/'`.
- A GitHub Actions workflow builds and publishes `dist/` with `actions/upload-pages-artifact` and `actions/deploy-pages` on every push to `main`.
- The relay deploys separately: `relay.yml` runs on pushes to `main` that touch `relay/**`, runs the relay tests, then `wrangler deploy` to a route on the same zone, `brett.cloud/paint-relay/*`: same origin as the site, and reachable from networks that block `workers.dev`. It uses the secret `CLOUDFLARE_API_TOKEN`, the variables `CLOUDFLARE_ACCOUNT_ID` and `PAGES_ORIGIN`, and uploads `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` as Worker secrets with `--secrets-file`.
- The Pages build passes the repository variable `RELAY_URL` (`wss://brett.cloud/paint-relay`) as `VITE_RELAY_URL`.
- Agents merge to `main` locally and push after `task ci` passes. Every push to `main` deploys.

## Milestones

1. **Solo canvas.** Scaffold and Pages deploy, document model, tile rasterizer and camera, pointer and touch input, responsive Win98 shell, command registry and menus, pencil/line/rect/ellipse, select/move/delete, undo. Usable on a phone.
2. **Multiplayer and sharing.** 256-bit hash rooms, Trystero + Yjs sync, cursors and live strokes, IndexedDB persistence, connection state and resume, share link/QR/share sheet, scripted device pass (Chromium touch, WebKit, iOS Simulator).
3. **Full toolbox.** Brush, spray can, eraser, fill bucket, text, PNG export with copy and share.
4. **Productivity and install.** Copy/paste, duplicate, nudge, reorder, PWA.
5. **Hardening.** Signaling strategy in the link, public lobby with safeguards, large-board performance pass.
6. **Always-on relay.** Encrypted room log on a free Cloudflare Worker + Durable Object, client relay provider, TURN credentials, deploy.
7. **Whiteboard extras.** Sticky notes, arrowheads, emoji in text, the stamp tool with reactions, animated stickers, laser pointer and cursor chat. Ends with the one human real-device pass.
8. **Agents.** A DOM-free agent core over the document (inspect, atomic edit batches, render, archives, tool definitions), the in-browser `window.paint`/WebMCP surface, a headless CLI/MCP server over the relay, and agent presence.

## Risks and open questions

- **Trystero 0.27** is a recent rewrite and `scale()` is experimental. Pin exact versions.
- **Public signaling relays** are third parties. Five-relay redundancy and `via` are the mitigations; the relay Worker is not a signaling fallback.
- **Safari storage eviction:** script-writable storage can be cleared after seven days without a visit unless the app is installed. The app requests `navigator.storage.persist()`; the relay is the real backstop.
- **Bitmap font coverage** starts at Basic Latin and Latin-1; other characters draw as boxes until the emoji table (M7) covers emoji.
- **Emoji at font height** are only a dozen or so pixels square. Faces, hearts, and hands read well; intricate emoji will not. The licence of the source set must allow redistributing derived bitmaps.
- **Post-quantum gap on the P2P path** (see Security notes). Open question: wrap `sync` and `live` payloads in the same AES-256-GCM layer the relay uses, so P2P content no longer rests on classical DTLS.
- **Free-plan limits** (100k requests and 100k row writes per day) bound relay use. One message per stroke keeps a small group far below them.
