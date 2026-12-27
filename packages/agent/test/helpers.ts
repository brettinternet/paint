import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { relayKeys } from "../../../src/sync/relay";

// The real relay Worker under `wrangler dev` (local mode: no network, no login), without
// `--var DEV:true`, and the built CLI under Node, so the non-browser path is what is tested.

const ROOT = join(import.meta.dir, "../../..");
const WRANGLER = join(ROOT, "relay/node_modules/.bin/wrangler");
export const DIST = join(ROOT, "packages/agent/dist/paint.js");
const NODE = Bun.which("node") ?? "node";

export const tempDir = () => mkdtempSync(join(tmpdir(), "paint-agent-test-"));

async function freePort(): Promise<number> {
  const server = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = server;
  await server.stop(true);
  return port as number;
}

export type LocalRelay = { url: string; stop(): void };

export async function startRelay(): Promise<LocalRelay> {
  const port = await freePort();
  const proc = Bun.spawn(
    [
      WRANGLER,
      "dev",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      "0",
      "--persist-to",
      tempDir(),
      "--log-level",
      "error",
    ],
    {
      cwd: join(ROOT, "relay"),
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
      stdout: "ignore",
      stderr: "inherit",
    },
  );
  const probe = `http://127.0.0.1:${port}/paint-relay/room/${"x".repeat(16)}`;
  const start = Date.now();
  for (;;) {
    const status = await fetch(probe).then(
      (r) => r.status,
      () => 0,
    );
    if (status === 426) break;
    if (Date.now() - start > 60_000) {
      proc.kill();
      throw new Error("wrangler dev did not start");
    }
    await Bun.sleep(200);
  }
  return { url: `ws://127.0.0.1:${port}/paint-relay`, stop: () => proc.kill() };
}

export type Run = { code: number; stdout: string; stderr: string };

/** Runs the built `paint` under Node. `PAINT_ROOM` is unset unless `env` sets it. */
export async function paint(
  relay: LocalRelay,
  args: string[],
  options: { env?: Record<string, string>; stdin?: string } = {},
): Promise<Run> {
  const proc = Bun.spawn([NODE, DIST, ...args], {
    env: { ...cleanEnv(), PAINT_RELAY_URL: relay.url, ...options.env },
    stdin: options.stdin === undefined ? "ignore" : new TextEncoder().encode(options.stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout, stderr };
}

function cleanEnv(): Record<string, string | undefined> {
  const { PAINT_ROOM: _, PAINT_SITE_URL: __, ...env } = process.env;
  return env;
}

/** Starts the built `paint` under Node with piped stdio, for `watch` and `mcp`. */
export function spawnPaint(
  relay: LocalRelay,
  args: string[],
  env: Record<string, string> = {},
): Subprocess<"pipe", "pipe", "pipe"> {
  return Bun.spawn([NODE, DIST, ...args], {
    env: { ...cleanEnv(), PAINT_RELAY_URL: relay.url, ...env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
}

/** Reads a stream line by line. */
export function lines(stream: ReadableStream<Uint8Array>): () => Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  return async () => {
    for (;;) {
      const newline = buffer.indexOf("\n");
      if (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        return line;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error("stream ended");
      buffer += decoder.decode(value, { stream: true });
    }
  };
}

/** The relay log's head for room `id`, read on a raw socket with no Origin. */
export async function logHead(relay: LocalRelay, id: string): Promise<number> {
  const { name } = await relayKeys(id);
  const ws = new WebSocket(`${relay.url}/room/${name}`);
  return new Promise((resolve, reject) => {
    ws.onopen = () => ws.send(JSON.stringify({ type: "hello", after: Number.MAX_SAFE_INTEGER }));
    ws.onmessage = (event) => {
      const frame = JSON.parse(String(event.data));
      if (frame.type !== "synced") return;
      ws.close();
      resolve(frame.head);
    };
    ws.onerror = () => reject(new Error("socket error"));
  });
}

/** The room id in a link printed by `new` or `create_room`. */
export const idOf = (url: string) => new URL(url).hash.replace(/^#room=/, "");
