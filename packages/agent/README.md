# painternet

A headless CLI and MCP server for [paint](https://brett.cloud/paint/) rooms. It joins a private room through the end-to-end encrypted relay as its own actor: no browser, no WebRTC. Node 22+ or Bun: `npx -y painternet new`, or install it globally for `painternet` (and `paint`).

```sh
painternet new [--ops FILE|-]
painternet inspect [ROOM] [--bounds x0,y0,x1,y1] [--detail summary|full] [--offset N] [--limit N]
painternet apply [ROOM] [--ops FILE|-]
painternet render [ROOM] --out board.png [--bounds x0,y0,x1,y1] [--scale N]
painternet import [ROOM] board.paint.svg [--at x,y]
painternet export [ROOM] --out board.paint.svg
painternet watch [ROOM]
painternet mcp
painternet --skill
```

`ROOM` is a room link or id and defaults to `PAINT_ROOM`. `PAINT_RELAY_URL` and `PAINT_SITE_URL` point it at another deployment. Run `npx -y painternet --skill` (or read `https://brett.cloud/paint/llms.txt`) for the full op and shape reference.

MCP client configuration:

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

The agent shows itself to people in the room with a bot icon. `PAINT_AGENT_NAME` (default "Agent") and `PAINT_AGENT_COLOR` (a color name such as `Teal`, or its palette index; default picked by name) set how it appears. `painternet mcp` stays while its session is open, with a cursor at its last edit; the `set_presence` tool changes its name, color, cursor, or a status shown beside the cursor for 5 seconds. Each one-shot command shows it for 45 seconds after it exits, with a short status and, after `apply` or `import`, a cursor at the edit; consecutive commands with the same name and color (or `PAINT_AGENT_ID`) update one entry. `PAINT_AGENT_PRESENCE=0` turns that off.

The link is the room's only key: giving it to an agent gives the room to the agent and to its model provider.

Text rendering uses the Spleen font by Frederic Cambus (BSD 2-Clause, `dist/LICENSE.spleen`).
