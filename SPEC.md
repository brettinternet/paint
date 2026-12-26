# paint — spec

## Goals

1. Zero backend. `dist/` is static files on GitHub Pages.
2. Zero friction. Open the page to draw, share the URL to collaborate.
3. Feel like 1998 MS Paint, but work like a modern vector whiteboard.

Not in scope for the MVP: accounts, permissions, server persistence, mobile-first UI, export formats other than PNG/SVG.

## Rooms and URLs

- `/#room=<id>` joins a room. `<id>` is 16+ random base58 characters from `crypto.getRandomValues`.
- If there's no hash, generate an id and call `history.replaceState`.
- `/#room=public` is the shared demo lobby. The toolbar has a "Join Public Canvas" button that goes there.
- The hash never reaches a server, so room ids stay out of GitHub Pages access logs.
- Changing the hash leaves the current room and joins the new one without reloading the page.

## Networking

```
Trystero joinRoom({ appId: 'paint' }, roomId)
   ├─ action "y-sync"   → Yjs sync protocol (y-protocols/sync)
   ├─ action "y-aware"  → Yjs awareness (cursors, names, colors, tool)
   └─ onPeerJoin / onPeerLeave
```

- **Discovery:** Trystero with the Nostr strategy by default. Torrent and MQTT are fallbacks you can pick in code (and later via `?strategy=`).
- **Yjs over Trystero:** a small custom provider (~100 LOC) that sends Yjs sync step 1/2 and incremental updates through Trystero actions. We don't use `y-webrtc` directly because it needs its own WebSocket signaling server, and that would add a backend dependency. Its protocol (y-protocols sync + awareness) is reused as-is.
- **Late joiners:** when a peer joins, everyone sends sync step 1 to it. The CRDT merge brings the newcomer fully up to date with no special handling.
- **Local persistence:** `y-indexeddb` keyed by room id. Your own last view of the room survives a reload even when no peers are online.
- **ICE:** public STUN servers only. TURN is a future option (see Upgrade path).

## Data model (Yjs)

```ts
doc.getMap("shapes"); // Y.Map<id, Y.Map>  — one entry per shape
doc.getArray("order"); // Y.Array<id>       — z-order

type Shape = {
    id: string;
    type: "path" | "line" | "rect" | "ellipse" | "text" | "fill";
    x: number;
    y: number; // world coords of origin
    points?: number[]; // flat [x0,y0,x1,y1,…] relative to x,y (path/line)
    w?: number;
    h?: number; // rect/ellipse/text box
    stroke: number; // palette index 0–15
    fill?: number; // palette index, for filled rect/ellipse
    width: number; // 1–5 Paint-style sizes
    brush?: "pencil" | "brush" | "spray";
    text?: string;
    seed?: number; // deterministic spray-can dots
};
```

- While you draw, a stroke streams its points into its `Y.Map` (throttled to ~30 Hz) so other peers see it live.
- **Undo/redo:** `Y.UndoManager` scoped to `shapes` and `order` with `trackedOrigins = {localOrigin}`. Each user only undoes their own actions, even while others keep editing.
- **Awareness state:** `{ name, color, cursor: {x,y}, tool, selection: id[] }`.

## Rendering

- One `<canvas>` sized to the viewport times `devicePixelRatio`. The camera is `{x, y, zoom}`. The canvas is infinite with pan (space-drag or middle mouse) and zoom (wheel or pinch).
- Redraw on demand with `requestAnimationFrame`, using dirty flags from Yjs observers. A simple bounding-box cull is enough for the MVP. Add a spatial index only if profiling shows a need.
- **Retro mode (default on):** draw at integer world coordinates, `imageSmoothingEnabled = false`, and render strokes with Bresenham lines and square brushes onto an offscreen buffer that's scaled up with nearest-neighbor. **Smooth mode:** normal anti-aliased Canvas 2D paths.
- **Fill bucket:** stored as a `fill` shape (seed point + color). It's rasterized at render time with a scanline flood fill over everything below it in z-order. That keeps it vector-backed and deterministic across peers.
- Live cursors are drawn on a separate overlay layer as the classic arrow plus a name tag.

## Tools

| Tool                | Behavior                                                                               |
| ------------------- | -------------------------------------------------------------------------------------- |
| Select              | Click or marquee to select. Drag to move. Delete key removes. Shift adds to selection. |
| Pencil              | 1px freehand path                                                                      |
| Brush               | Freehand path with size and shape options                                              |
| Spray can           | Seeded random dots around the pointer path                                             |
| Line                | Straight line. Shift snaps to 45°.                                                     |
| Rectangle / Ellipse | Outline, filled, or outline+fill (Paint's three modes). Shift makes a square/circle.   |
| Fill                | Flood fill at the clicked point                                                        |
| Eraser              | Deletes the shapes it touches (vector erase)                                           |
| Text                | Click to place, then type. Pixel font in retro mode.                                   |

Primary color is left-click and secondary is right-click, same as Paint.

## UI

- Win95/98 chrome is pure CSS: `#c0c0c0` face, 2px outset/inset bevels, a navy title bar, and MS Sans Serif / W95FA-style bitmap fonts.
- Layout matches Paint: tool box on the left, options well under the tools, 16-color palette along the bottom with the primary/secondary swatch, and a status bar showing cursor coords and peer count.
- Menu bar: File (New room, Export PNG/SVG), Edit (Undo, Redo, Delete), View (Retro/Smooth, Zoom), Room (Copy link, Join Public Canvas, set name).
- Toolbar icons are 16×16 pixel-art SVGs we draw ourselves, not ripped from Windows.
- **Palette** (Win 3.x/95 16 colors): `#000000 #808080 #800000 #808000 #008000 #008080 #000080 #800080 #ffffff #c0c0c0 #ff0000 #ffff00 #00ff00 #00ffff #0000ff #ff00ff`.

## Project layout (planned)

```
src/
  main.ts          bootstrap, hash routing
  room.ts          Trystero room + Yjs provider + awareness
  doc.ts           Yjs schema helpers, UndoManager
  render/          camera, canvas renderer, retro rasterizer, flood fill
  tools/           one file per tool, shared Tool interface
  ui/              chrome, palette, menus, status bar (plain DOM + CSS)
public/icons/      16×16 tool icons
.github/workflows/pages.yml
```

No UI framework. The chrome is static DOM and the canvas does the heavy lifting.

## Deploy

- `vite.config.ts` sets `base: '/paint/'` (repo-name path on GitHub Pages).
- A GitHub Actions workflow runs `bun install && bun run build`, then `actions/upload-pages-artifact` and `actions/deploy-pages` on every push to `main`.

## Milestones

1. **Solo canvas.** Vite + TS scaffold, camera pan/zoom, pencil/line/rect/ellipse, select/move/delete, local undo. Deployed to Pages.
2. **Multiplayer.** Hash rooms, Trystero + Yjs provider, live strokes, awareness cursors, per-user undo, IndexedDB persistence, Join Public Canvas.
3. **Paint look.** Win98 chrome, palette with left/right colors, pixel icons, retro rasterizer, status bar.
4. **Full toolbox.** Brush sizes, spray can, fill bucket, eraser, text, PNG/SVG export.
5. **Hardening.** Strategy fallback, reconnect handling, size caps on the public room (shape count and points per stroke), basic rate limiting of incoming updates.

## Upgrade path (post-MVP)

A Cloudflare Worker with one Durable Object per room. It runs `y-protocols` as a permanent peer, stores snapshots in DO storage, and doubles as a WebSocket relay for peers that can't connect over WebRTC. The client adds it as a second Yjs provider alongside Trystero, so pure-P2P keeps working if the Worker goes down. TURN (for example Cloudflare Calls) can be added at the same time.

## Risks and open questions

- **Public room vandalism:** a "clear" is cheap in a CRDT. Options are a periodic snapshot plus a local "restore" button, or making the public room read-mostly.
- **Text input** in retro mode needs a bitmap font with acceptable licensing.
- **Flood fill determinism** depends on identical rasterization across browsers. Retro mode (our own rasterizer) is deterministic. Smooth mode may differ slightly per browser, which is acceptable.
