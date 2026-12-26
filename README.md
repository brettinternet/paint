# paint

A multiplayer whiteboard that looks like MS Paint from Windows 95/98. It runs entirely in the browser and peers connect to each other directly, so it deploys as a static site on GitHub Pages with no backend.

## How it works

- **Open the page and draw.** You get a fresh room and the URL becomes `/#room=<id>`.
- **Share the link.** Anyone who opens it joins the same canvas. No accounts, no login.
- **Join Public Canvas.** One button drops you into a shared demo lobby (`/#room=public`).
- **Under the hood it's vectors.** Strokes, shapes and text are vector objects you can select, move and delete on an infinite canvas. You can render them aliased to get the old pixel look.

## Stack

| Concern                    | Choice                                                                                                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Build                      | Vite + TypeScript                                                                                              |
| Peer discovery + transport | [Trystero](https://github.com/dmotz/trystero) (public Nostr / BitTorrent / MQTT relays → WebRTC data channels) |
| Shared state               | [Yjs](https://yjs.dev) CRDT, synced over Trystero                                                              |
| Rendering                  | Custom Canvas 2D engine                                                                                        |
| Chrome                     | Hand-built Win95/98 CSS (beveled gray, 16-color palette)                                                       |
| Hosting                    | GitHub Pages via GitHub Actions                                                                                |

## Trade-offs of going pure P2P

- **Strict NATs.** Without a TURN server, some peer pairs (symmetric NAT, locked-down corporate networks) can't connect.
- **Rooms are ephemeral.** A room exists only while at least one peer has it open. When the last tab closes, the drawing is gone. A local IndexedDB copy can restore your own view of it.
- **Public relays.** Discovery depends on third-party relays that we don't control. Trystero lets us switch strategies if one goes down.
- **No auth.** Anyone with the link can edit. Room IDs are long and random so they're hard to guess, not truly secret.

**Upgrade path:** add a Cloudflare Durable Object per room. It acts as an always-on Yjs peer for persistence and relays traffic for clients that can't connect directly. The client code stays the same apart from one extra provider.

## Development

```sh
bun install
bun run dev      # local dev server
bun run build    # static build to dist/
```

See [SPEC.md](./SPEC.md) for the data model, sync protocol, tools and milestones.
