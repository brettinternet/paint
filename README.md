# paint

A multiplayer whiteboard that looks like MS Paint from Windows 95/98. It runs entirely in the browser, on phones and desktops, and peers connect to each other directly, so it deploys as a static site on GitHub Pages.

![Multiplayer Paint demo showing three people collaborating on a diagram with live cursors, chat bubbles, sticky notes, laser pointer, stickers, and reactions](docs/demo.gif)

## How it works

- **Open the page and draw.** You get a fresh room and the URL becomes `/#room=<id>`.
- **Share the link.** Anyone who opens it joins the same canvas. No accounts, no login. On a phone the Share button opens the share sheet; on a desktop it shows a QR code.
- **Touch is first class.** One finger draws, two fingers pan and zoom, a two-finger tap undoes. The toolbox moves to the bottom of the screen on phones.
- **Under the hood it's vectors.** Strokes, shapes and text are objects you can select, move and delete on an infinite canvas, rendered as hard pixels in 16 colors.
- **Join Public Canvas.** One button drops you into a shared scratch lobby (`/#room=public`).

## Stack

| Concern                    | Choice                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------- |
| Build                      | Vite + TypeScript, bun                                                                             |
| Peer discovery + transport | [Trystero](https://github.com/dmotz/trystero) (public Nostr relays → WebRTC data channels)         |
| Shared state               | [Yjs](https://yjs.dev) CRDT, synced over Trystero, kept locally in IndexedDB                       |
| Rendering                  | Our own indexed-color software rasterizer, cached in world tiles and blitted to one canvas         |
| Chrome                     | Hand-built Win95/98 CSS (beveled gray, 16-color palette), no UI framework                          |
| Hosting                    | GitHub Pages via GitHub Actions                                                                    |
| Relay (optional, M6)       | Cloudflare Worker + Durable Object on the free plan, storing end-to-end encrypted updates per room |

Text on the canvas is drawn from [Spleen](https://github.com/fcambus/spleen) 6×12 by Frederic Cambus, under the BSD 2-Clause License. The BDF source is in `src/raster/font/` beside its license, `LICENSE`; `bun run glyphs` (part of every build) converts it to the glyph table in `src/raster/glyphs.ts`. Emoji render natively using the system color emoji font inside fixed 12×12 world-pixel layout cells.

## Trade-offs of peer to peer

- **Strict NATs.** Without TURN, roughly one peer pair in eight (carrier-grade NAT, locked-down corporate networks) can't connect directly.
- **Rooms live on devices.** Every visitor keeps a full copy in IndexedDB and re-seeds the room when they return, but a link opened while nobody else is online shows an empty canvas.
- **Phones suspend background tabs.** Switching apps to send the link drops you out of the room until you come back.
- **Public relays.** Discovery depends on third-party relays that we don't control.
- **No auth.** Anyone with the link can read and edit. Room ids are 256 random bits; the link is the key.

The optional relay closes the first three: a free Cloudflare Worker keeps an encrypted log of each room, so links work any time and through any network. It cannot read drawings, and the site works without it.

## Relay

The published site syncs through a relay at `wss://brett.cloud/paint-relay`, alongside peer to peer.

- **What it sees.** Each room's updates are encrypted on your device with AES-256-GCM under a key derived from the room id, which never leaves the link. The relay stores ciphertext under a separately derived room name. It sees that name, IP addresses, sizes, and timing, never a room id or a drawing.
- **Limits.** 8 MB and 32 connections per room, a per-connection rate limit, and storage deleted 30 days after the last edit. It runs on Cloudflare's free plan, whose daily request and write quotas are shared by every room; past them the relay is down until 00:00 UTC and rooms fall back to peer to peer. The public lobby never uses it.
- **Running a fork without it.** Leave the repository variables `RELAY_URL` and `CLOUDFLARE_ACCOUNT_ID` unset. The build is then pure peer to peer, and the Relay workflow only runs the tests.
- **Browsers and other clients.** A connection from a browser must come from the site; one with no `Origin` header (a script, the `paint` CLI) is accepted, since a non-browser client could send any origin anyway.
- **Running your own.** Set the secrets `CLOUDFLARE_API_TOKEN`, `TURN_KEY_ID`, and `TURN_KEY_API_TOKEN`, the variables `CLOUDFLARE_ACCOUNT_ID`, `PAGES_ORIGIN` (your site's origin), and `RELAY_URL`, and the route in `relay/wrangler.toml`. `bun scripts/relay-smoke.ts <relay-url>` checks a deployed relay.

## Agents

An agent attached to a tab (a WebMCP browser agent, Chrome DevTools MCP, Playwright) drives the board through `window.paint`, in every room and offline:

```js
await window.paint.call("apply_ops", {
    ops: [
        { op: "add", ref: "a", shape: { type: "rect", x: 0, y: 0, w: 120, h: 48, fill: "Yellow" } },
        { op: "add", shape: { type: "text", x: 60, y: 24, text: "Start", anchor: "center" } },
    ],
});
await window.paint.call("undo"); // one apply_ops is one Ctrl+Z
```

`window.paint.tools` lists every tool with its JSON Schema, including the session tools (`get_view`, `set_view`, `get_selection`, `set_selection`, `get_identity`, `set_identity`). An agent in its own browser can mark itself with `set_identity({ name, agent: true })`; others see a bot icon beside its name. Where Chrome exposes WebMCP (`document.modelContext`), the same tools are registered there. See SPEC.md "Agents".

The `painternet` CLI (`packages/agent/`, published as `painternet`; `npx -y painternet new`, or `task agent:build` from a checkout) lets an agent or a script join a private room through the relay, with no browser. Commands print JSON; `ROOM` is a link or an id and defaults to `PAINT_ROOM`.

```sh
painternet new [--ops FILE|-]                     # new room, prints { url }
painternet inspect [ROOM] [--bounds x0,y0,x1,y1] [--detail summary|full] [--offset N] [--limit N]
painternet apply [ROOM] [--ops FILE|-]            # ops from a file or stdin
painternet render [ROOM] --out board.png [--bounds x0,y0,x1,y1] [--scale N]
painternet import [ROOM] board.paint.svg [--at x,y]
painternet export [ROOM] --out board.paint.svg    # .json for JSON
painternet watch [ROOM]                           # JSONL of other people's changes
painternet mcp                                    # MCP server over stdio
painternet --skill                                # agent guide and op reference (same as /paint/llms.txt)
```

As an MCP server, with the room in configuration rather than in the conversation:

```json
{
    "mcpServers": {
        "paint": {
            "command": "npx",
            "args": ["-y", "painternet", "mcp"],
            "env": { "PAINT_ROOM": "https://brett.cloud/paint/#room=..." }
        }
    }
}
```

It serves `get_board`, `render_board`, `apply_ops`, `import_archive`, `export_archive`, `undo`, and `redo`, each with an optional `room`, plus `create_room`, `wait_for_change`, and `set_presence`. People in the room see the agent in their People list with a bot icon, and its cursor at its last edit; set `PAINT_AGENT_NAME` (default "Agent") and `PAINT_AGENT_COLOR` (a color name such as `Teal`, or its palette index; default random) in `env`, and call `set_presence({ name?, color?, cursor?, status? })` to point somewhere or show a status beside the cursor for 5 seconds. The link is the room's only key: giving it to an agent gives the room to the agent and to its model provider. The Public Canvas is peer to peer only and not reachable this way.

To release the package, bump `version` in `packages/agent/package.json`, merge to `main`, then push a matching tag: `git tag agent-v0.2.0 && git push origin agent-v0.2.0`. The Agent workflow tests, builds, and publishes it with npm trusted publishing.

## Development

```sh
task init        # tools, dependencies, git hooks
bun run dev      # local dev server
bun run build    # static build to dist/
task relay:dev   # relay Worker on wrangler dev
task agent:test  # paint CLI and MCP server against a local relay
task demo        # regenerate docs/demo.gif
task ci          # full gate
```

To sync through the local relay, start the dev server with `VITE_RELAY_URL=ws://localhost:8787/paint-relay`; add `?p2p=off` to the page URL to make the relay the only path between tabs. `bun scripts/relay-smoke.ts ws://localhost:8787/paint-relay` checks the local relay. For TURN, put `TURN_KEY_ID` and `TURN_KEY_API_TOKEN` in `relay/.dev.vars`; `?ice=relay` forces peer connections through it.

In the dev server, `?seed=5000` loads a reproducible 5,000-shape board, and `paint.renderer.stats` in the console reports draws, rasterized tiles, and cached tile bytes.

See [SPEC.md](./SPEC.md) for the data model, rendering, input, sync protocol, and milestones.
