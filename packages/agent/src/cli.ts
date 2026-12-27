#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import SKILL from "../../../public/llms.txt" with { type: "text" };
import { newRoomId } from "../../../src/room";
import { serveMcp } from "./mcp";
import {
  actorKey,
  agentIdentity,
  openSession,
  parseRoom,
  Refusal,
  roomUrl,
  runTool,
  workedAt,
} from "./session";

// `painternet`: JSON on stdout, one-line errors on stderr, non-zero exit on failure.

const USAGE = `Usage: painternet <command> [ROOM] [options]

ROOM is a room link or id; it defaults to PAINT_ROOM.

  new [--ops FILE|-]                    create a room, optionally with initial ops
  inspect [ROOM] [--bounds x0,y0,x1,y1] [--locked|--unlocked] [--group ID]
          [--detail summary|full] [--offset N] [--limit N]
  apply [ROOM] [--ops FILE|-]           apply ops (default: from stdin)
  render [ROOM] --out FILE.png [--bounds x0,y0,x1,y1] [--scale N]
  import [ROOM] FILE [--at x,y]         insert a .paint.svg or .paint.json archive
  export [ROOM] --out FILE              .json writes JSON, anything else SVG
  watch [ROOM]                          JSONL of other actors' changes until interrupted
  mcp                                   MCP server over stdio
  --skill                               print the agent guide and op reference

Environment: PAINT_ROOM, PAINT_RELAY_URL, PAINT_SITE_URL; PAINT_AGENT_NAME and PAINT_AGENT_COLOR
set how people in the room see the agent, PAINT_AGENT_ID keeps one entry for it across commands,
and PAINT_AGENT_PRESENCE=0 keeps one-shot commands from showing it`;

/** How long a one-shot command shows the agent in the room after it exits. */
const PRESENCE_TTL_MS = 45_000;
/** The status beside the agent's cursor after each one-shot tool. */
const STATUS: Record<string, string> = {
  get_board: "Inspecting",
  apply_ops: "Updated board",
  render_board: "Rendered",
  import_archive: "Imported",
  export_archive: "Exported",
};

class Usage extends Error {}

const print = (value: unknown): void => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
};

function ints(value: string, count: number, flag: string): number[] {
  const parts = value.split(",").map(Number);
  if (parts.length !== count || !parts.every(Number.isSafeInteger)) {
    throw new Usage(`${flag} takes ${count} comma-separated integers`);
  }
  return parts;
}

function int(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new Usage(`${flag} takes an integer`);
  return n;
}

function bounds(value: string | undefined) {
  if (value === undefined) return undefined;
  const [x0, y0, x1, y1] = ints(value, 4, "--bounds") as [number, number, number, number];
  return { x0, y0, x1, y1 };
}

/** Ops from a file or stdin: a JSON array of ops, or an object with `ops`. */
function readOps(file: string | undefined): unknown {
  const text = readFileSync(file === undefined || file === "-" ? 0 : file, "utf8");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Refusal("Ops are not valid JSON");
  }
  return Array.isArray(value) ? value : (value as { ops?: unknown } | null)?.ops;
}

/**
 * Opens the room and runs tool `name`: its result, or a `Refusal` with its error. On success it
 * shows the agent in the room for PRESENCE_TTL_MS (the relay keeps that, not this process), then
 * finishes the session, waiting for sends if it wrote.
 */
async function inRoom(
  room: string | undefined,
  name: string,
  args: unknown,
): Promise<Record<string, unknown>> {
  const id = parseRoom(room);
  const session = await openSession(id);
  try {
    const result = await runTool(session, name, args);
    if (!result.ok) throw new Refusal(result.error);
    if (process.env.PAINT_AGENT_PRESENCE !== "0") {
      const identity = agentIdentity();
      const at = workedAt(name, result.value);
      const where = at ? { cursor: at, view: at } : {};
      await session.setPresence(
        { ...identity, agent: true, ...where, chat: STATUS[name] ?? name },
        { ttlMs: PRESENCE_TTL_MS, actor: await actorKey(id, identity) },
      );
    }
    return result as unknown as Record<string, unknown>;
  } finally {
    await session.finish();
  }
}

async function main(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      ops: { type: "string" },
      bounds: { type: "string" },
      detail: { type: "string" },
      offset: { type: "string" },
      limit: { type: "string" },
      locked: { type: "boolean" },
      unlocked: { type: "boolean" },
      group: { type: "string" },
      out: { type: "string" },
      scale: { type: "string" },
      at: { type: "string" },
      skill: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [command, ...rest] = positionals;
  if (values.skill || command === "skill") {
    process.stdout.write(SKILL.endsWith("\n") ? SKILL : `${SKILL}\n`);
    return;
  }
  if (values.help || command === undefined || command === "help") {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const room = (max: number) => {
    if (rest.length > max) throw new Usage("Too many arguments");
    return rest[0];
  };

  switch (command) {
    case "new": {
      room(0);
      const id = newRoomId();
      const url = roomUrl(id);
      if (values.ops === undefined) return print({ url });
      const ops = readOps(values.ops);
      const result = await inRoom(id, "apply_ops", { ops });
      return print({ url, results: (result.value as { results: unknown }).results });
    }
    case "inspect": {
      if (values.locked && values.unlocked)
        throw new Usage("Pass --locked or --unlocked, not both");
      const args = {
        bounds: bounds(values.bounds),
        locked: values.locked ? true : values.unlocked ? false : undefined,
        group: values.group,
        detail: values.detail,
        offset: int(values.offset, "--offset"),
        limit: int(values.limit, "--limit"),
      };
      const result = await inRoom(room(1), "get_board", defined(args));
      return print(result.value);
    }
    case "apply": {
      const target = room(1);
      const ops = readOps(values.ops);
      const result = await inRoom(target, "apply_ops", { ops });
      return print(result.value);
    }
    case "render": {
      const out = values.out;
      if (!out) throw new Usage("render needs --out FILE.png");
      const args = { bounds: bounds(values.bounds), scale: int(values.scale, "--scale") };
      const result = await inRoom(room(1), "render_board", defined(args));
      writeFileSync(out, (result.image as { bytes: Uint8Array }).bytes);
      return print(result.value);
    }
    case "import": {
      if (rest.length < 1 || rest.length > 2) throw new Usage("import needs [ROOM] FILE");
      const file = rest.at(-1) as string;
      const target = rest.length === 2 ? rest[0] : undefined;
      const data = readFileSync(file, "utf8");
      const at = values.at === undefined ? undefined : ints(values.at, 2, "--at");
      const args = defined({ data, at: at && { x: at[0], y: at[1] } });
      const result = await inRoom(target, "import_archive", args);
      return print(result.value);
    }
    case "export": {
      const out = values.out;
      if (!out) throw new Usage("export needs --out FILE");
      const format = out.toLowerCase().endsWith(".json") ? "json" : "svg";
      const result = await inRoom(room(1), "export_archive", { format });
      writeFileSync(out, (result.value as { data: string }).data);
      return print({ format });
    }
    case "watch":
      return watch(room(1));
    case "mcp":
      room(0);
      return serveMcp();
    default:
      throw new Usage("Unknown command");
  }
}

/** `value` without undefined fields, which the tools refuse as unknown. */
function defined(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));
}

async function watch(room: string | undefined): Promise<void> {
  const session = await openSession(parseRoom(room));
  session.onChange(print);
  await new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  await session.finish();
}

main(process.argv.slice(2)).catch((error: unknown) => {
  // Only messages written here are shown: any other could quote an argument, which may be a room.
  const code = error instanceof Error && "code" in error ? String(error.code) : "";
  const usage = error instanceof Usage || code.startsWith("ERR_PARSE_ARGS");
  const message =
    error instanceof Refusal || error instanceof Usage
      ? error.message
      : usage
        ? "Unknown option or missing value; see painternet --help"
        : code.startsWith("E")
          ? `Cannot read or write a file (${code})`
          : "Unexpected error";
  process.stderr.write(`painternet: ${message}\n`);
  process.exitCode = usage ? 2 : 1;
});
