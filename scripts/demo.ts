// Generates the multiplayer demo GIF (`docs/demo.gif`) by driving three real Chromium clients
// connected to the local dev server over WebRTC (Trystero + Yjs). Nostr signaling relays are
// handled in-process via Playwright's WebSocket routing so the run is fast, deterministic, and
// works offline with zero changes to app code.
//
//   node scripts/demo.ts [--out docs/demo.gif] [--fps 15] [--keep-frames /tmp/frames]

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Page,
  type WebSocketRoute,
} from "playwright";

const VIEWPORT = { width: 800, height: 450 };
const DEFAULT_OUT = "docs/demo.gif";
const DEFAULT_FPS = 15;

type Options = {
  out: string;
  fps: number;
  keepFrames: string | undefined;
};

function parseArgs(argv: readonly string[]): Options {
  let out = DEFAULT_OUT;
  let fps = DEFAULT_FPS;
  let keepFrames: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--out" && argv[i + 1]) out = argv[++i] as string;
    else if (arg === "--fps" && argv[i + 1]) fps = Math.max(5, Math.min(30, Number(argv[++i])));
    else if (arg === "--keep-frames" && argv[i + 1]) keepFrames = argv[++i] as string;
    else if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node scripts/demo.ts [--out docs/demo.gif] [--fps 15] [--keep-frames dir]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { out, fps, keepFrames };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(what: string, probe: () => Promise<T>, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  for (;;) {
    try {
      const value = await probe();
      if (value) return value;
      last = value;
    } catch (error) {
      last = error;
    }
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what} (last: ${String(last)})`);
    await sleep(150);
  }
}

// ---- Dev server ----

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function startDevServer(): Promise<{ origin: string; stop(): void }> {
  const port = await freePort();
  const child = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--strictPort",
    ],
    { stdio: "ignore" },
  );
  const origin = `http://127.0.0.1:${port}`;
  await until("dev server", async () => (await fetch(`${origin}/paint/`)).ok);
  return { origin, stop: () => child.kill() };
}

// ---- In-process Nostr signaling relay for deterministic local WebRTC ----

type NostrFilter = { kinds?: number[]; since?: number; "#x"?: string[] };
type NostrEvent = { id: string; kind: number; created_at: number; tags: string[][] };

function matchesFilter(filter: NostrFilter, event: NostrEvent): boolean {
  if (filter.kinds && !filter.kinds.includes(event.kind)) return false;
  if (filter.since !== undefined && event.created_at < filter.since) return false;
  const xs = filter["#x"];
  if (xs && !event.tags.some(([key, value]) => key === "x" && xs.includes(value ?? ""))) {
    return false;
  }
  return true;
}

class LocalNostrNetwork {
  private readonly hubs = new Map<
    string,
    { subs: Map<WebSocketRoute, Map<string, NostrFilter>>; events: NostrEvent[] }
  >();

  private hub(url: string) {
    let entry = this.hubs.get(url);
    if (!entry) {
      entry = { subs: new Map(), events: [] };
      this.hubs.set(url, entry);
    }
    return entry;
  }

  async attach(context: BrowserContext): Promise<void> {
    await context.routeWebSocket(/^wss:\/\//, (ws) => {
      const hub = this.hub(ws.url());
      const clientSubs = new Map<string, NostrFilter>();
      hub.subs.set(ws, clientSubs);

      ws.onClose(() => {
        hub.subs.delete(ws);
      });

      ws.onMessage((raw) => {
        if (typeof raw !== "string") return;
        let msg: unknown;
        try {
          msg = JSON.parse(raw);
        } catch {
          return;
        }
        if (!Array.isArray(msg)) return;
        const [type, second, third] = msg;
        if (type === "REQ" && typeof second === "string" && third && typeof third === "object") {
          const filter = third as NostrFilter;
          clientSubs.set(second, filter);
          for (const event of hub.events) {
            if (matchesFilter(filter, event)) {
              ws.send(JSON.stringify(["EVENT", second, event]));
            }
          }
          ws.send(JSON.stringify(["EOSE", second]));
        } else if (type === "CLOSE" && typeof second === "string") {
          clientSubs.delete(second);
        } else if (type === "EVENT" && second && typeof second === "object") {
          const event = second as NostrEvent;
          hub.events.push(event);
          if (hub.events.length > 200) hub.events.shift();
          ws.send(JSON.stringify(["OK", event.id, true, ""]));
          for (const [peerWs, peerSubs] of hub.subs) {
            for (const [subId, filter] of peerSubs) {
              if (matchesFilter(filter, event)) {
                peerWs.send(JSON.stringify(["EVENT", subId, event]));
              }
            }
          }
        }
      });
    });
  }
}

// ---- Peer driver helpers ----

type Peer = {
  name: string;
  context: BrowserContext;
  page: Page;
  /** Converts world coordinates to viewport CSS coordinates. */
  screen(wx: number, wy: number): Promise<[number, number]>;
  selectTool(id: string): Promise<void>;
  selectOption(key: string, value: string | number): Promise<void>;
  setColors(primary: string, secondary?: string): Promise<void>;
  move(wx: number, wy: number, steps?: number, stepMs?: number): Promise<void>;
  drag(
    from: [number, number],
    to: [number, number],
    steps?: number,
    stepMs?: number,
  ): Promise<void>;
  stroke(points: readonly [number, number][], stepMs?: number): Promise<void>;
  clickWorld(wx: number, wy: number): Promise<void>;
  typeText(
    wx: number,
    wy: number,
    text: string,
    opts?: { scale?: number; card?: number; width?: number; charMs?: number },
  ): Promise<void>;
  chat(text: string, charMs?: number): Promise<void>;
  clearChat(): Promise<void>;
};

async function openPeer(
  browser: Browser,
  nostr: LocalNostrNetwork,
  url: string,
  name: string,
  color: number,
): Promise<Peer> {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  await nostr.attach(context);
  await context.addInitScript(
    ({ idName, idColor }) => {
      localStorage.setItem("paint.identity", JSON.stringify({ name: idName, color: idColor }));
    },
    { idName: name, idColor: color },
  );
  const page = await context.newPage();
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await until(`${name} ready`, () =>
    page.evaluate(() =>
      Boolean(Reflect.get(window, "paint")?.doc && document.querySelector("canvas")),
    ),
  );

  // Lock camera at (0, 0) zoom 2 so all peers share the exact same world coordinates.
  await page.evaluate(() => {
    const paint = Reflect.get(window, "paint") as {
      renderer: { setCamera(cam: { x: number; y: number; zoom: number }): void };
    };
    paint.renderer.setCamera({ x: 0, y: 0, zoom: 2 });
  });

  let curX = 180;
  let curY = 84;

  const screen = async (wx: number, wy: number): Promise<[number, number]> =>
    page.evaluate(
      ([x, y]) => {
        const canvas = document.querySelector("canvas") as HTMLCanvasElement;
        const rect = canvas.getBoundingClientRect();
        const paint = Reflect.get(window, "paint") as {
          renderer: { getCamera(): { x: number; y: number; zoom: number } };
        };
        const cam = paint.renderer.getCamera();
        return [rect.left + (x - cam.x) * cam.zoom, rect.top + (y - cam.y) * cam.zoom];
      },
      [wx, wy] as [number, number],
    );

  const selectTool = async (id: string) => {
    await page.locator(`.toolbox button[data-command="tool.${id}"]`).click();
  };

  const selectOption = async (key: string, value: string | number) => {
    await page
      .locator(`.options button.choice[data-key="${key}"][data-value="${String(value)}"]`)
      .click();
  };

  const setColors = async (primary: string, secondary?: string) => {
    await page.locator(`.palette .colors button[aria-label="${primary}"]`).click();
    if (secondary) {
      await page
        .locator(`.palette .colors button[aria-label="${secondary}"]`)
        .click({ button: "right" });
    }
  };

  const move = async (wx: number, wy: number, steps = 10, stepMs = 22) => {
    const sx0 = curX;
    const sy0 = curY;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const ease = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
      const nx = sx0 + (wx - sx0) * ease;
      const ny = sy0 + (wy - sy0) * ease;
      const [px, py] = await screen(nx, ny);
      await page.mouse.move(px, py);
      curX = nx;
      curY = ny;
      await sleep(stepMs);
    }
  };

  const drag = async (from: [number, number], to: [number, number], steps = 14, stepMs = 24) => {
    await move(from[0], from[1], 6, 18);
    const [sx, sy] = await screen(from[0], from[1]);
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const nx = from[0] + (to[0] - from[0]) * t;
      const ny = from[1] + (to[1] - from[1]) * t;
      const [px, py] = await screen(nx, ny);
      await page.mouse.move(px, py);
      curX = nx;
      curY = ny;
      await sleep(stepMs);
    }
    await page.mouse.up();
  };

  const stroke = async (points: readonly [number, number][], stepMs = 22) => {
    if (points.length === 0) return;
    const first = points[0] as [number, number];
    await move(first[0], first[1], 6, 16);
    const [sx, sy] = await screen(first[0], first[1]);
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    for (let i = 1; i < points.length; i++) {
      const [wx, wy] = points[i] as [number, number];
      const [px, py] = await screen(wx, wy);
      await page.mouse.move(px, py);
      curX = wx;
      curY = wy;
      await sleep(stepMs);
    }
    await page.mouse.up();
  };

  const clickWorld = async (wx: number, wy: number) => {
    await move(wx, wy, 5, 16);
    const [px, py] = await screen(wx, wy);
    await page.mouse.click(px, py);
  };

  const typeText = async (
    wx: number,
    wy: number,
    text: string,
    opts?: { scale?: number; card?: number; width?: number; charMs?: number },
  ) => {
    await selectTool("text");
    await selectOption("scale", opts?.scale ?? 1);
    await selectOption("card", opts?.card ?? -1);
    if (opts?.card !== undefined && opts.card !== -1 && opts.width !== undefined) {
      await selectOption("w", opts.width);
    }
    await clickWorld(wx, wy);
    await page.keyboard.type(text, { delay: opts?.charMs ?? 28 });
    await page.keyboard.press("Control+Enter");
  };

  const chat = async (text: string, charMs = 26) => {
    await page.evaluate(() => {
      const paint = Reflect.get(window, "paint") as { runCommand(id: string): void };
      paint.runCommand("room.chat");
    });
    const input = page.locator("#paint-chat");
    await input.waitFor({ state: "visible" });
    await input.pressSequentially(text, { delay: charMs });
    await input.press("Enter");
  };

  const clearChat = async () => {
    await page.evaluate(() => {
      const paint = Reflect.get(window, "paint") as {
        presence: { setChat(text: string | null): void };
      };
      paint.presence.setChat(null);
    });
  };

  return {
    name,
    context,
    page,
    screen,
    selectTool,
    selectOption,
    setColors,
    move,
    drag,
    stroke,
    clickWorld,
    typeText,
    chat,
    clearChat,
  };
}

// ---- Geometry helpers ----

function ellipsePoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  count: number,
  turns = 1.05,
): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= count; i++) {
    const a = -Math.PI / 2 + (i / count) * Math.PI * 2 * turns;
    out.push([Math.round(cx + Math.cos(a) * rx), Math.round(cy + Math.sin(a) * ry)]);
  }
  return out;
}

function arcPoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  a0: number,
  a1: number,
  count: number,
): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= count; i++) {
    const a = a0 + (i / count) * (a1 - a0);
    out.push([Math.round(cx + Math.cos(a) * rx), Math.round(cy + Math.sin(a) * ry)]);
  }
  return out;
}

// ---- FFmpeg resolution & GIF encoding ----

function findFfmpeg(): { cmd: string; prefix: string[] } {
  if (process.env.FFMPEG) return { cmd: process.env.FFMPEG, prefix: [] };
  const direct = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" });
  if (direct.status === 0) return { cmd: "ffmpeg", prefix: [] };
  const miseList = spawnSync("mise", ["ls", "--json", "ffmpeg"], { encoding: "utf8" });
  if (miseList.status === 0 && miseList.stdout) {
    try {
      const entries = JSON.parse(miseList.stdout) as { version?: string; installed?: boolean }[];
      const installed = entries.filter((e) => e.installed && e.version).at(-1);
      if (installed?.version) {
        return { cmd: "mise", prefix: ["exec", `ffmpeg@${installed.version}`, "--", "ffmpeg"] };
      }
    } catch {
      // Fall through to error message.
    }
  }
  throw new Error(
    "ffmpeg not found. Install ffmpeg (or `mise install ffmpeg`) or set FFMPEG=/path/to/ffmpeg.",
  );
}

function encodeGif(framesDir: string, fps: number, outPath: string): void {
  const { cmd, prefix } = findFfmpeg();
  const absOut = resolve(outPath);
  mkdirSync(dirname(absOut), { recursive: true });
  const filter =
    "split[s0][s1];[s0]palettegen=max_colors=256:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle";
  execFileSync(
    cmd,
    [
      ...prefix,
      "-y",
      "-framerate",
      String(fps),
      "-i",
      join(framesDir, "frame-%04d.png"),
      "-vf",
      filter,
      "-loop",
      "0",
      absOut,
    ],
    { stdio: "inherit" },
  );
}

// ---- Choreography ----

async function choreograph(brett: Peer, maya: Peer, alex: Peer): Promise<void> {
  // Position remote cursors on the canvas before the first beat.
  await Promise.all([maya.move(140, 26, 1, 10), alex.move(272, 26, 1, 10)]);
  await sleep(180);

  // Beat 1: All three draw the colorful architecture boxes simultaneously.
  await Promise.all([
    // Brett: Aqua "App" box on the left
    (async () => {
      await brett.selectTool("rect");
      await brett.selectOption("mode", "both");
      await brett.selectOption("width", 2);
      await brett.setColors("Black", "Aqua");
      await brett.drag([18, 14], [98, 54], 14, 24);
      await brett.setColors("Black");
      await brett.typeText(40, 23, "App", { scale: 2, charMs: 40 });
    })(),

    // Maya: Lime "CRDT" box in the middle
    (async () => {
      await sleep(100);
      await maya.selectTool("rect");
      await maya.selectOption("mode", "both");
      await maya.selectOption("width", 2);
      await maya.setColors("Black", "Lime");
      await maya.drag([136, 14], [228, 54], 14, 24);
      await maya.setColors("Black");
      await maya.typeText(158, 23, "CRDT", { scale: 2, charMs: 40 });
    })(),

    // Alex: Yellow "Peer" box on the right
    (async () => {
      await sleep(200);
      await alex.selectTool("rect");
      await alex.selectOption("mode", "both");
      await alex.selectOption("width", 2);
      await alex.setColors("Black", "Yellow");
      await alex.drag([266, 14], [348, 54], 14, 24);
      await alex.setColors("Black");
      await alex.typeText(283, 23, "Peer", { scale: 2, charMs: 40 });
    })(),
  ]);

  // Beat 2: Maya & Alex connect the boxes with double-headed arrows while Brett adds a yellow sticky note.
  await Promise.all([
    (async () => {
      await brett.setColors("Black");
      await brett.typeText(18, 74, "No login! Just share the link", {
        scale: 1,
        card: 11,
        width: 96,
        charMs: 26,
      });
    })(),

    (async () => {
      await maya.selectTool("line");
      await maya.selectOption("width", 2);
      await maya.selectOption("arrow", "both");
      await maya.setColors("Navy");
      await maya.drag([101, 34], [133, 34], 10, 22);
      // Maya stamps an animated spinning star sticker below the yellow note.
      await maya.selectTool("stamp");
      await maya.selectOption("kind", "sticker");
      await maya.selectOption("emoji", "star");
      await maya.selectOption("scale", 2);
      await maya.clickWorld(54, 144);
    })(),

    (async () => {
      await alex.selectTool("line");
      await alex.selectOption("width", 2);
      await alex.selectOption("arrow", "both");
      await alex.setColors("Navy");
      await alex.drag([231, 34], [263, 34], 10, 22);
      // Alex adds a cyan sticky note.
      await alex.setColors("Black");
      await alex.typeText(132, 74, "+1 ship it! Zero servers", {
        scale: 1,
        card: 13,
        width: 96,
        charMs: 26,
      });
    })(),
  ]);

  // Beat 3: Classic MS Paint fun + cursor chat + animated party popper + laser + emoji reactions!
  await Promise.all([
    // Brett draws a cheerful smiley on the right using Ellipse + Brush.
    (async () => {
      await brett.selectTool("ellipse");
      await brett.selectOption("mode", "both");
      await brett.selectOption("width", 2);
      await brett.setColors("Black", "Yellow");
      await brett.drag([256, 74], [312, 130], 12, 22);
      await brett.selectTool("brush");
      await brett.selectOption("size", 2);
      await brett.setColors("Black");
      await brett.clickWorld(274, 93);
      await brett.clickWorld(294, 93);
      await brett.setColors("Red");
      await brett.stroke(arcPoints(284, 101, 13, 11, 0.25, Math.PI - 0.25, 10), 20);
      await sleep(350);
      // Brett reacts with a heart.
      await brett.selectTool("stamp");
      await brett.selectOption("kind", "emoji");
      await brett.selectOption("emoji", "❤️");
      await brett.selectOption("mode", "react");
      await brett.clickWorld(284, 92);
    })(),

    // Maya chats in a Win95 bubble (placed cleanly in open space) and circles CRDT with her laser!
    (async () => {
      await maya.move(114, 126, 8, 22);
      await maya.chat("zero servers!", 26);
      await sleep(350);
      await maya.selectTool("pencil");
      await maya.selectOption("mode", "laser");
      await maya.stroke(ellipsePoints(182, 34, 56, 26, 28, 1.1), 24);
      await maya.move(114, 126, 8, 22);
    })(),

    // Alex stamps an animated party popper, sends a chat bubble, and fires emoji reactions!
    (async () => {
      await alex.selectTool("stamp");
      await alex.selectOption("kind", "sticker");
      await alex.selectOption("emoji", "popper");
      await alex.selectOption("scale", 2);
      await alex.clickWorld(338, 126);
      await alex.move(214, 126, 8, 22);
      await alex.chat("ship it!", 28);
      await alex.selectOption("kind", "emoji");
      await alex.selectOption("mode", "react");
      await alex.selectOption("emoji", "🔥");
      await alex.clickWorld(182, 36);
      await sleep(240);
      await alex.selectOption("emoji", "🎉");
      await alex.clickWorld(304, 82);
      await sleep(240);
      await alex.selectOption("emoji", "👍");
      await alex.clickWorld(64, 92);
      await alex.move(214, 126, 6, 20);
    })(),
  ]);

  // Hold while animated stickers twinkle, chat bubbles are readable, and reactions float out.
  await sleep(1600);
  await Promise.all([maya.clearChat(), alex.clearChat()]);
  await sleep(300);
}

// ---- Main ----

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const framesDir = options.keepFrames
    ? resolve(options.keepFrames)
    : mkdtempSync(join(tmpdir(), "paint-demo-"));
  mkdirSync(framesDir, { recursive: true });

  const server = await startDevServer();
  const browser = await chromium.launch({ headless: true });

  try {
    const nostr = new LocalNostrNetwork();
    const roomId = randomBytes(16).toString("base64url");
    const url = `${server.origin}/paint/?app=demo#room=${roomId}`;

    const brett = await openPeer(browser, nostr, url, "Brett", 4);
    const maya = await openPeer(browser, nostr, url, "Maya", 14);
    const alex = await openPeer(browser, nostr, url, "Alex", 10);

    // Wait until all 3 peers are connected over WebRTC and recognize each other.
    await until("all 3 peers to connect", async () => {
      const counts = await Promise.all(
        [brett, maya, alex].map((p) =>
          p.page.evaluate(() => {
            const paint = Reflect.get(window, "paint") as {
              presence: { people(): unknown[] };
            };
            return paint.presence.people().length;
          }),
        ),
      );
      return counts.every((n) => n === 2);
    });
    console.log("3 peers connected over WebRTC; capturing frames...");

    // Start steady PNG frame capture via CDP on Brett's window.
    const cdp = await brett.context.newCDPSession(brett.page);
    const frameIntervalMs = Math.round(1000 / options.fps);
    let capturing = true;
    let frameIndex = 0;

    const captureLoop = (async () => {
      const started = Date.now();
      while (capturing) {
        const { data } = (await cdp.send("Page.captureScreenshot", {
          format: "png",
        })) as { data: string };
        writeFileSync(
          join(framesDir, `frame-${String(frameIndex++).padStart(4, "0")}.png`),
          Buffer.from(data, "base64"),
        );
        const nextDue = started + frameIndex * frameIntervalMs;
        const wait = nextDue - Date.now();
        if (wait > 0) await sleep(wait);
      }
    })();

    const t0 = Date.now();
    await choreograph(brett, maya, alex);
    capturing = false;
    await captureLoop;
    const elapsedSec = (Date.now() - t0) / 1000;
    const actualFps = Math.max(5, Math.min(30, Math.round((frameIndex / elapsedSec) * 10) / 10));
    console.log(
      `Captured ${frameIndex} frames in ${elapsedSec.toFixed(2)}s (effective ${actualFps} fps)`,
    );

    encodeGif(framesDir, actualFps, options.out);
    console.log(`Wrote ${options.out}`);
  } finally {
    await browser.close();
    server.stop();
    if (!options.keepFrames) rmSync(framesDir, { recursive: true, force: true });
  }
}

await main();
