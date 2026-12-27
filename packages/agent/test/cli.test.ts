import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { newRoomId } from "../../../src/room";
import {
  idOf,
  type LocalRelay,
  lines,
  logHead,
  paint,
  spawnPaint,
  startRelay,
  tempDir,
  watchPresence,
} from "./helpers";

let relay: LocalRelay;
beforeAll(async () => {
  relay = await startRelay();
});
afterAll(() => relay?.stop());

const box = (x: number) => ({ op: "add", shape: { type: "rect", x, y: 0, w: 20, h: 20 } });
const json = (run: { stdout: string }) => JSON.parse(run.stdout);

/** Runs `paint watch` until it has caught up, then calls `fn` with a reader of its lines. */
async function watching<T>(room: string, fn: (next: () => Promise<string>) => Promise<T>) {
  const proc = spawnPaint(relay, ["watch", room]);
  try {
    // No output marks the catch-up; give the session time to join.
    await Bun.sleep(2000);
    return await fn(lines(proc.stdout));
  } finally {
    proc.kill("SIGINT");
    expect(await proc.exited).toBe(0);
  }
}

describe("paint CLI over the relay", () => {
  test("new, apply, inspect, render, export, and import across processes", async () => {
    const dir = tempDir();
    const created = await paint(relay, ["new", "--ops", "-"], {
      stdin: JSON.stringify([box(0)]),
      env: { PAINT_SITE_URL: "https://paint.test/" },
    });
    expect(created.code).toBe(0);
    const { url, results } = json(created);
    expect(url).toStartWith("https://paint.test/#room=");
    expect(results).toHaveLength(1);
    const id = idOf(url);

    // A link, a bare id, and PAINT_ROOM all name the room.
    const opsFile = join(dir, "ops.json");
    const locked = { op: "add", shape: { ...box(40).shape, locked: true, group: "g" } };
    writeFileSync(opsFile, JSON.stringify({ ops: [locked] }));
    const applied = await paint(relay, ["apply", url, "--ops", opsFile]);
    expect(applied.code).toBe(0);
    expect(json(applied).results).toHaveLength(1);

    const inspected = await paint(relay, ["inspect", id]);
    expect(inspected.code).toBe(0);
    expect(json(inspected).shapes.map((s: { x: number }) => s.x)).toEqual([0, 40]);
    const viaEnv = await paint(relay, ["inspect", "--bounds", "30,0,100,100"], {
      env: { PAINT_ROOM: id },
    });
    expect(json(viaEnv).shapes).toHaveLength(1);
    const xs = async (flag: string) =>
      json(await paint(relay, ["inspect", id, flag])).shapes.map((s: { x: number }) => s.x);
    expect([await xs("--locked"), await xs("--unlocked")]).toEqual([[40], [0]]);
    expect((await paint(relay, ["inspect", id, "--locked", "--unlocked"])).code).toBe(2);
    expect([await xs("--group=g"), await xs("--group=none")]).toEqual([[40], []]);

    const png = join(dir, "board.png");
    const rendered = await paint(relay, ["render", id, "--out", png, "--scale", "1"]);
    expect(rendered.code).toBe(0);
    expect(json(rendered)).toMatchObject({ scale: 1, approximate: [] });
    expect([...readFileSync(png).subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);

    const svg = join(dir, "board.paint.svg");
    const jsonFile = join(dir, "board.paint.json");
    expect((await paint(relay, ["export", id, "--out", svg])).code).toBe(0);
    expect((await paint(relay, ["export", id, "--out", jsonFile])).code).toBe(0);
    expect(readFileSync(svg, "utf8")).toContain("<svg");
    expect(JSON.parse(readFileSync(jsonFile, "utf8"))).toBeObject();

    const other = newRoomId();
    const imported = await paint(relay, ["import", svg, "--at", "500,500"], {
      env: { PAINT_ROOM: other },
    });
    expect(imported.code).toBe(0);
    expect(json(imported).count).toBe(2);
    const copy = json(await paint(relay, ["inspect", other]));
    expect(copy.shapes.map((s: { locked?: true }) => s.locked)).toEqual([undefined, true]);
    expect((await paint(relay, ["import", other, jsonFile])).code).toBe(0);
    expect(json(await paint(relay, ["inspect", other])).shapes).toHaveLength(4);
  });

  test("read-only commands leave the log head unchanged; a small apply adds one entry", async () => {
    const dir = tempDir();
    const id = idOf(json(await paint(relay, ["new", "--ops", "-"], { stdin: "[]" })).url);
    expect((await paint(relay, ["apply", id], { stdin: JSON.stringify([box(0)]) })).code).toBe(0);
    const missing = newRoomId();

    for (const room of [id, missing]) {
      const head = await logHead(relay, room);
      await paint(relay, ["inspect", room]);
      await paint(relay, ["render", room, "--out", join(dir, "r.png")]);
      await paint(relay, ["export", room, "--out", join(dir, "e.svg")]);
      await watching(room, async () => {});
      expect(await logHead(relay, room)).toBe(head);
    }
    expect(await logHead(relay, missing)).toBe(0);

    const head = await logHead(relay, id);
    expect((await paint(relay, ["apply", id], { stdin: JSON.stringify([box(9)]) })).code).toBe(0);
    expect(await logHead(relay, id)).toBe(head + 1);
  });

  test("one-shot commands show the agent for a TTL, in one entry across commands", async () => {
    const id = newRoomId();
    const presence = await watchPresence(relay, id);
    const env = { PAINT_AGENT_NAME: "Claude", PAINT_AGENT_COLOR: "teal" };
    const claude = { name: "Claude", color: 5, agent: true as const };

    const applied = await paint(relay, ["apply", id], { stdin: JSON.stringify([box(0)]), env });
    expect(applied.code).toBe(0);
    const { x0, y0, x1, y1 } = json(applied).affectedBounds;
    const at: [number, number] = [(x0 + x1) / 2, (y0 + y1) / 2];
    await presence.until(([p]) => p?.chat === "Updated board");
    expect([...presence.people.values()]).toEqual([
      { ...claude, cursor: at, view: at, chat: "Updated board" },
    ]);

    // Read-only commands show no cursor. The process exited, so its socket is gone, but the
    // entry stays and is replaced in place.
    expect((await paint(relay, ["inspect", id], { env })).code).toBe(0);
    await presence.until(([p]) => p?.chat === "Inspecting");
    const png = join(tempDir(), "r.png");
    expect((await paint(relay, ["render", id, "--out", png], { env })).code).toBe(0);
    await presence.until(([p]) => p?.chat === "Rendered");
    expect([...presence.people.values()]).toEqual([{ ...claude, chat: "Rendered" }]);
    expect(new Set(presence.frames.map((f) => f.from)).size).toBe(1);
    expect(presence.frames.every((f) => f.presence && f.ttlMs === 45_000)).toBe(true);

    // Another agent gets its own entry; watch and an opted-out command publish nothing.
    const other = { PAINT_AGENT_NAME: "Codex", PAINT_AGENT_ID: "codex-1" };
    expect((await paint(relay, ["inspect", id], { env: other })).code).toBe(0);
    await presence.until((people) => people.length === 2);
    const count = presence.frames.length;
    await watching(id, async () => {});
    const quiet = { ...env, PAINT_AGENT_PRESENCE: "0" };
    const ops = JSON.stringify([box(9)]);
    expect((await paint(relay, ["apply", id], { stdin: ops, env: quiet })).code).toBe(0);
    await Bun.sleep(500);
    expect(presence.frames.length).toBe(count);
    presence.close();
  });

  test("watch prints another actor's changes as JSONL", async () => {
    const id = newRoomId();
    await watching(id, async (next) => {
      const applied = await paint(relay, ["apply", id], { stdin: JSON.stringify([box(0)]) });
      const [{ id: shape }] = json(applied).results;
      expect(JSON.parse(await next())).toEqual({ added: [shape], changed: [], removed: [] });
      const ops = [{ op: "set_background", color: "Navy" }];
      await paint(relay, ["apply", id], { stdin: JSON.stringify(ops) });
      expect(JSON.parse(await next())).toEqual({
        added: [],
        changed: [],
        removed: [],
        background: true,
      });
    });
  });

  test("refuses the public room, an empty id, and a long id without echoing them", async () => {
    const long = "L".repeat(129);
    const cases = [
      ["public", "The Public Canvas is peer to peer only"],
      ["https://brett.cloud/paint/#room=public", "The Public Canvas is peer to peer only"],
      ["https://brett.cloud/paint/#room=&via=mqtt", "Not a room"],
      [long, "Not a room"],
      [`https://brett.cloud/paint/#room=${long}`, "Not a room"],
    ] as const;
    for (const [room, message] of cases) {
      const run = await paint(relay, ["inspect", room]);
      expect(run.code).toBe(1);
      expect(run.stderr).toContain(message);
      expect(run.stderr).not.toContain(long);
      expect(run.stdout).toBe("");
    }
    expect((await paint(relay, ["inspect"])).stderr).toContain("No room");
  });

  test("a failing command never writes the room id to stderr", async () => {
    const id = newRoomId();
    const runs = [
      await paint(relay, ["apply", id], { stdin: JSON.stringify([{ op: "nope" }]) }),
      await paint(relay, ["apply", id], { stdin: "not json" }),
      await paint(relay, ["render", id, "--out", join(tempDir(), "x.png")]),
      await paint(relay, ["import", id, join(tempDir(), "missing.svg")]),
      await paint(relay, ["inspect", id, "--bounds", id]),
      await paint(relay, ["inspect", id, `--${id}`]),
      await paint(relay, ["inspect", id, id]),
      await paint(relay, ["inspect", `https://brett.cloud/paint/#room=${id}`], {
        env: { PAINT_RELAY_URL: "ftp://127.0.0.1:1/x" },
      }),
    ];
    for (const run of runs) {
      expect(run.code).not.toBe(0);
      expect(run.stderr).toStartWith("painternet: ");
      expect(run.stderr.trim().split("\n")).toHaveLength(1);
      expect(run.stderr).not.toContain(id);
    }
  });

  test("--skill prints public/llms.txt and its worked example applies cleanly", async () => {
    const expected = readFileSync(join(import.meta.dir, "../../../public/llms.txt"), "utf8");
    const flag = await paint(relay, ["--skill"]);
    const cmd = await paint(relay, ["skill"]);
    expect(flag.code).toBe(0);
    expect(cmd.code).toBe(0);
    expect(flag.stdout).toBe(expected);
    expect(cmd.stdout).toBe(expected);

    const match = expected.match(/npx -y painternet apply <<'EOF'[^\n]*\n([\s\S]*?)\nEOF/g);
    expect(match?.length).toBeGreaterThanOrEqual(2);
    const id = newRoomId();
    for (const block of match ?? []) {
      const payload = block
        .replace(/^npx -y painternet apply <<'EOF'[^\n]*\n/, "")
        .replace(/\nEOF$/, "");
      const applied = await paint(relay, ["apply", id], { stdin: payload });
      expect(applied.code).toBe(0);
    }
    const inspected = json(await paint(relay, ["inspect", id]));
    expect(inspected.shapes.length).toBe(6);
  });
});
