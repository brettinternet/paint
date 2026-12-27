# paint

A headless CLI and MCP server for [paint](https://brett.cloud/paint/) rooms. It joins a private room through the end-to-end encrypted relay as its own actor: no browser, no WebRTC. Node 22+ or Bun: `npx -y @brettinternet/paint new`, or install it for a `paint` command.

```sh
paint new [--ops FILE|-]
paint inspect [ROOM] [--bounds x0,y0,x1,y1] [--detail summary|full] [--offset N] [--limit N]
paint apply [ROOM] [--ops FILE|-]
paint render [ROOM] --out board.png [--bounds x0,y0,x1,y1] [--scale N]
paint import [ROOM] board.paint.svg [--at x,y]
paint export [ROOM] --out board.paint.svg
paint watch [ROOM]
paint mcp
```

`ROOM` is a room link or id and defaults to `PAINT_ROOM`. `PAINT_RELAY_URL` and `PAINT_SITE_URL` point it at another deployment.

MCP client configuration:

```json
{
    "mcpServers": {
        "paint": {
            "command": "npx",
            "args": ["-y", "@brettinternet/paint", "mcp"],
            "env": { "PAINT_ROOM": "https://brett.cloud/paint/#room=..." }
        }
    }
}
```

The link is the room's only key: giving it to an agent gives the room to the agent and to its model provider.

Text rendering uses the Spleen font by Frederic Cambus (BSD 2-Clause, `dist/LICENSE.spleen`).
