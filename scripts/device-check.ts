// Agent device pass (`task device:check`): one scripted flow against the local dev server in the
// closest stand-ins for real phones that an agent can drive. Local only, not part of `task ci`.
//
//   node scripts/device-check.ts [chromium] [webkit] [simulator] [p2p]
//
// Legs (all by default):
//   chromium   phone profile over CDP: core flow plus pinch, two-finger pan, two-finger-tap undo,
//              and an early second finger that leaves no shape
//   webkit     Playwright WebKit, iPhone profile: core flow up to the second client, chrome
//              budget, clean console
//   simulator  Mobile Safari in the iOS Simulator over safaridriver: a single-finger stroke with
//              no page zoom or scroll, a layout clear of the notch, home indicator, and toolbars,
//              a screenshot, then a cross-engine join with desktop Chromium
//   p2p        `?ice=fail` on two clients: both say why in words and keep their edits, then
//              reload without it, reconnect, and converge
//
// The core flow: open a room, draw a stroke, undo, redo, open a second client on the same link,
// and confirm both count two people and hold the same shapes. Runs against the dev server because
// the hooks it reads (`window.paint`) and `?ice=fail` exist only in dev builds. Peers meet over
// the public Nostr relays, so it needs the internet; `?app=` keeps its traffic out of real rooms.
//
// Runs on the pinned Node (Playwright's WebKit is unconfirmed under Bun on macOS). The simulator
// leg needs remote automation enabled once: `safaridriver --enable`, or Safari → Settings →
// Developer → "Allow remote automation".

import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  chromium,
  devices,
  type Page,
  webkit,
} from "playwright";

const LEGS = ["chromium", "webkit", "simulator", "p2p"] as const;
type Leg = (typeof LEGS)[number];

/** Peers find each other over public relays; WebRTC setup and failure take tens of seconds. */
const PEER_MS = 90_000;
const STEP_MS = 15_000;
/** SPEC "UI": total phone chrome in portrait. */
const CHROME_BUDGET = 220;
const PHONE: BrowserContextOptions = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
};
const CANT_REACH = "Can't reach someone: their network blocks direct connections";

type Result = { check: string; status: "pass" | "fail" | "blocked"; detail: string };
const results: Result[] = [];
const report = (check: string, status: Result["status"], detail = "") => {
  results.push({ check, status, detail });
  console.log(`${status.toUpperCase().padEnd(7)} ${check}${detail ? `: ${detail}` : ""}`);
};

class Check extends Error {}
function assert(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Check(message);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `probe` until it returns a truthy value; on timeout, reports what `seen` returns. */
async function until<T>(
  what: string,
  probe: () => Promise<T>,
  ms = STEP_MS,
  seen?: () => Promise<unknown>,
): Promise<T> {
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
    if (Date.now() > end) {
      if (seen) last = JSON.stringify(await seen().catch((error) => String(error)));
      throw new Check(`timed out waiting for ${what} (saw: ${String(last)})`);
    }
    await sleep(250);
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
    // Vite echoes browser console output; the legs read the console themselves.
    { stdio: "ignore" },
  );
  const origin = `http://127.0.0.1:${port}`;
  await until("the dev server", async () => (await fetch(`${origin}/paint/`)).ok, 30_000);
  return { origin, stop: () => child.kill() };
}

// ---- Pages, through one evaluator so Playwright and WebDriver share the flow ----

/** A browser page: evaluates a JS expression and returns its JSON value. */
type Client = { name: string; eval<T>(expression: string): Promise<T> };

const playwrightClient = (name: string, page: Page): Client => ({
  name,
  eval: (expression) => page.evaluate(expression),
});

const shapeIds = (client: Client) =>
  client.eval<string[]>("window.paint.doc.shapes().map((s) => s.id).sort()");
const shapeCount = async (client: Client) => (await shapeIds(client)).length;

async function ready(client: Client): Promise<void> {
  await until(`${client.name} to load`, () =>
    client.eval<boolean>("Boolean(window.paint?.doc && document.querySelector('canvas'))"),
  );
}

async function expectShapes(client: Client, n: number, what: string): Promise<void> {
  await until(
    `${client.name}: ${what} (${n} shapes)`,
    async () => (await shapeCount(client)) === n,
  );
}

/** The title bar's people count, including this tab; 1 while it is hidden. */
const peopleCount = (client: Client) =>
  client.eval<number>(
    "(() => { const c = document.querySelector('.titlebar .people'); return c && !c.hidden ? Number(c.textContent) : 1; })()",
  );

/** What a client shows about the connection: people count and status. */
const connection = async (client: Client) => ({
  people: await peopleCount(client),
  status: await client.eval<string>(
    "[...document.querySelectorAll('[role=status]')].map((s) => s.textContent).join(' | ') + ' | ' + (document.querySelector('.connection')?.ariaLabel ?? '')",
  ),
});

/** Both count two people and hold the same `n` shapes. */
async function converge(a: Client, b: Client, n: number): Promise<void> {
  await until(
    `${a.name} and ${b.name} to count two people`,
    async () => (await peopleCount(a)) === 2 && (await peopleCount(b)) === 2,
    PEER_MS,
    () => Promise.all([a, b].map(connection)),
  );
  await until(
    `${a.name} and ${b.name} to hold the same ${n} shapes`,
    async () => {
      const [ia, ib] = await Promise.all([shapeIds(a), shapeIds(b)]);
      return ia.length === n && JSON.stringify(ia) === JSON.stringify(ib);
    },
    PEER_MS,
    () => Promise.all([shapeIds(a), shapeIds(b)]),
  );
}

const canvasCenter = (page: Page) =>
  page.evaluate(() => {
    const rect = document.querySelector("canvas")?.getBoundingClientRect();
    if (!rect) throw new Error("no canvas");
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });

/** A zigzag stroke around (x, y) in CSS px, as points. */
const strokePath = (x: number, y: number) =>
  Array.from({ length: 13 }, (_, i) => ({ x: x - 60 + i * 10, y: y + (i % 2 ? 12 : -12) }));

async function mouseStroke(page: Page, dx = 0, dy = 0): Promise<void> {
  const c = await canvasCenter(page);
  const [first, ...rest] = strokePath(c.x + dx, c.y + dy);
  if (!first) return;
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  for (const p of rest) await page.mouse.move(p.x, p.y, { steps: 2 });
  await page.mouse.up();
}

/** A unique room per run, on a test-only app id. */
function roomUrl(origin: string, flags = ""): { app: string; url: (flags?: string) => string } {
  const app = `device-check-${randomBytes(6).toString("hex")}`;
  const room = randomBytes(24).toString("base64url");
  return {
    app,
    url: (extra = flags) => `${origin}/paint/?app=${app}${extra}#room=${room}`,
  };
}

/** A public signaling relay that is down or turns Trystero away: the network, not the app. */
const RELAY_NOISE =
  /^(Trystero: relay failure from |WebSocket connection to 'wss:\/\/[^']+' failed)/;

/** Collects console errors and warnings, and uncaught exceptions. */
function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => {
    const type = message.type();
    if ((type === "error" || type === "warning") && !RELAY_NOISE.test(message.text())) {
      problems.push(`${message.type()}: ${message.text()}`);
    }
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}

async function openClient(
  context: BrowserContext,
  name: string,
  url: string,
  watch?: (page: Page) => void,
): Promise<{ page: Page; client: Client }> {
  const page = await context.newPage();
  watch?.(page);
  await page.goto(url);
  const client = playwrightClient(name, page);
  await ready(client);
  return { page, client };
}

/**
 * Core flow from the first client's stroke onward: stroke, undo, redo on `first` using its own
 * input, then, given `second`, a second client on the same link draws and both converge.
 */
async function coreFlow(
  first: { page: Page; client: Client },
  stroke: () => Promise<void>,
  history: (command: "undo" | "redo") => Promise<void>,
  second?: () => Promise<{ page: Page; client: Client }>,
): Promise<void> {
  const before = await shapeCount(first.client);
  await stroke();
  await expectShapes(first.client, before + 1, "a stroke commits one shape");
  await history("undo");
  await expectShapes(first.client, before, "undo removes it");
  await history("redo");
  await expectShapes(first.client, before + 1, "redo restores it");
  if (!second) return;
  const other = await second();
  await mouseStroke(other.page, 0, 80);
  await converge(first.client, other.client, before + 2);
}

/** Phone history buttons in the menu bar. */
const tapHistory = (page: Page, tap: boolean) => async (command: "undo" | "redo") => {
  const button = page.locator(`.history [data-command="edit.${command}"]`);
  await (tap ? button.tap() : button.click());
};

// ---- Chromium phone over CDP ----

type Touch = { x: number; y: number; id: number };

async function chromiumLeg(browser: Browser, origin: string): Promise<string> {
  const { url } = roomUrl(origin);
  // Two devices: separate contexts, so separate storage and peer identities.
  const [context, other] = await Promise.all([
    browser.newContext(PHONE),
    browser.newContext(PHONE),
  ]);
  try {
    const first = await openClient(context, "chromium phone", url());
    const { page, client } = first;
    const cdp = await context.newCDPSession(page);
    const touch = async (type: "touchStart" | "touchMove" | "touchEnd", points: Touch[]) => {
      await cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
    };
    /** One finger along `path`, a frame apart. */
    const fingerStroke = async (dx = 0, dy = 0) => {
      const c = await canvasCenter(page);
      const [start, ...rest] = strokePath(c.x + dx, c.y + dy);
      if (!start) return;
      await touch("touchStart", [{ ...start, id: 1 }]);
      for (const p of rest) {
        await sleep(16);
        await touch("touchMove", [{ ...p, id: 1 }]);
      }
      await touch("touchEnd", []);
    };
    /** Two fingers from `from` offsets to `to` offsets around the canvas center, then lift. */
    const twoFingers = async (
      from: [number, number, number, number],
      to: [number, number, number, number],
      steps = 10,
    ) => {
      const c = await canvasCenter(page);
      const at = (k: number): Touch[] => {
        const lerp = (i: number) =>
          (from[i] ?? 0) + ((to[i] ?? 0) - (from[i] ?? 0)) * (steps ? k / steps : 0);
        return [
          { x: c.x + lerp(0), y: c.y + lerp(1), id: 1 },
          { x: c.x + lerp(2), y: c.y + lerp(3), id: 2 },
        ];
      };
      await touch("touchStart", at(0));
      for (let k = 1; k <= steps; k++) {
        await sleep(16);
        await touch("touchMove", at(k));
      }
      await touch("touchEnd", []);
    };
    type Camera = { x: number; y: number; zoom: number };
    const camera = () => client.eval<Camera>("window.paint.renderer.getCamera()");

    await coreFlow(
      first,
      () => fingerStroke(),
      tapHistory(page, true),
      () => openClient(other, "chromium phone 2", url()),
    );
    const shapes = await shapeCount(client);

    // Pinch out: the camera zooms in and nothing is drawn.
    const before = await camera();
    await twoFingers([-40, 0, 40, 0], [-120, 0, 120, 0]);
    await sleep(300);
    const pinched = await camera();
    assert(pinched.zoom > before.zoom * 1.5, `pinch: zoom ${before.zoom} → ${pinched.zoom}`);
    assert((await shapeCount(client)) === shapes, "pinch drew a shape");

    // Two-finger pan: the world follows the fingers at the same zoom.
    await twoFingers([-40, 0, 40, 0], [40, 60, 120, 60]);
    await sleep(300);
    const panned = await camera();
    const expected = { x: pinched.x - 80 / pinched.zoom, y: pinched.y - 60 / pinched.zoom };
    assert(
      panned.zoom === pinched.zoom &&
        Math.abs(panned.x - expected.x) < 2 &&
        Math.abs(panned.y - expected.y) < 2,
      `pan: camera ${JSON.stringify(pinched)} → ${JSON.stringify(panned)}, expected ${JSON.stringify(expected)}`,
    );
    assert((await shapeCount(client)) === shapes, "two-finger pan drew a shape");

    // Two-finger tap undoes the last stroke.
    await fingerStroke(0, -100);
    await expectShapes(client, shapes + 1, "a finger stroke commits one shape");
    await twoFingers([-30, 0, 30, 0], [-30, 0, 30, 0], 0);
    await expectShapes(client, shapes, "two-finger tap undoes it");

    // A second finger 50 ms into a stroke cancels it: no shape, no undo step.
    const c = await canvasCenter(page);
    await touch("touchStart", [{ x: c.x, y: c.y, id: 1 }]);
    for (let i = 1; i <= 3; i++) {
      await sleep(16);
      await touch("touchMove", [{ x: c.x + i * 10, y: c.y, id: 1 }]);
    }
    await touch("touchStart", [
      { x: c.x + 30, y: c.y, id: 1 },
      { x: c.x + 30, y: c.y + 80, id: 2 },
    ]);
    for (let i = 1; i <= 5; i++) {
      await sleep(16);
      await touch("touchMove", [
        { x: c.x + 30 + i * 10, y: c.y, id: 1 },
        { x: c.x + 30 + i * 10, y: c.y + 80, id: 2 },
      ]);
    }
    await touch("touchEnd", []);
    await sleep(500);
    assert((await shapeCount(client)) === shapes, "an early second finger left a shape");
    return `pinch zoom ${before.zoom} → ${pinched.zoom}, pan (${pinched.x.toFixed(1)}, ${pinched.y.toFixed(1)}) → (${panned.x.toFixed(1)}, ${panned.y.toFixed(1)}), tap undo, early finger left no shape, two phones converged`;
  } finally {
    await Promise.all([context.close(), other.close()]);
  }
}

// ---- WebKit, iPhone profile ----

async function webkitLeg(browser: Browser, origin: string): Promise<string> {
  const { url } = roomUrl(origin);
  const iphone = devices["iPhone 15 Pro"] ?? devices["iPhone 13"];
  assert(iphone, "no iPhone profile in Playwright's device list");
  const context = await browser.newContext({ ...iphone });
  try {
    let problems: string[] = [];
    const first = await openClient(context, "webkit iphone", url(), (page) => {
      problems = watchConsole(page);
    });

    const layout = await first.client.eval<{
      chrome: number;
      height: number;
      rows: number;
      width: number;
      scroll: number;
    }>(`(() => {
      const view = document.querySelector('main.viewport').getBoundingClientRect();
      const tops = new Set([...document.querySelectorAll('.toolbox .tool')]
        .filter((b) => !b.hidden).map((b) => Math.round(b.getBoundingClientRect().top)));
      return {
        chrome: innerHeight - view.height,
        height: document.querySelector('.window').getBoundingClientRect().height,
        rows: tops.size,
        width: document.documentElement.scrollWidth,
        scroll: document.documentElement.scrollHeight - innerHeight,
      };
    })()`);
    const viewport = iphone.viewport;
    assert(
      layout.chrome <= CHROME_BUDGET,
      `chrome is ${layout.chrome}px, budget ${CHROME_BUDGET}px`,
    );
    assert(layout.rows === 1, `tool strip wraps into ${layout.rows} rows`);
    assert(
      layout.width <= viewport.width && layout.scroll <= 0,
      `page overflows: ${JSON.stringify(layout)}`,
    );
    const pointerTypes = await first.client.eval<boolean>(
      "typeof PointerEvent === 'function' && 'getCoalescedEvents' in PointerEvent.prototype",
    );
    assert(pointerTypes, "Pointer Events missing");

    // No second client: Playwright's WebKit build exchanges SDP but never completes ICE between
    // local peers, even with Chromium. The simulator leg joins real Mobile Safari instead.
    await coreFlow(first, () => mouseStroke(first.page), tapHistory(first.page, false));
    assert(problems.length === 0, `console: ${problems.join(" | ")}`);
    return `chrome ${layout.chrome}px of ${CHROME_BUDGET}px, one-row tool strip, stroke/undo/redo, console clean`;
  } finally {
    await context.close();
  }
}

// ---- Blocked P2P ----

const statusText = (client: Client) =>
  client.eval<string>(
    "document.querySelector('[data-slot=people] [role=status]')?.textContent ?? ''",
  );

async function p2pLeg(browser: Browser, origin: string): Promise<string> {
  const { url } = roomUrl(origin);
  // Wide layout: the status bar carries the full sentence.
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const clients = await Promise.all(
      contexts.map((context, i) => openClient(context, `blocked ${i + 1}`, url("&ice=fail"))),
    );
    for (const [i, { page, client }] of clients.entries()) {
      await mouseStroke(page, 0, i * 60);
      await expectShapes(client, 1, "its own stroke");
    }
    for (const { client } of clients) {
      await until(
        `${client.name} to say the connection failed`,
        async () => (await statusText(client)) === CANT_REACH,
        PEER_MS,
        () => connection(client),
      );
      assert((await shapeCount(client)) === 1, `${client.name} lost its edit`);
      assert((await peopleCount(client)) === 1, `${client.name} counts a peer it can't reach`);
    }

    // Without the flag, the same tabs reload, rejoin, and merge both edits.
    for (const { page } of clients) await page.goto(url());
    for (const { client } of clients) await ready(client);
    const [a, b] = clients;
    assert(a && b, "two clients");
    await converge({ ...a.client, name: "unblocked 1" }, { ...b.client, name: "unblocked 2" }, 2);
    return `both said "${CANT_REACH}" and kept their stroke; unblocked, both counted two and merged`;
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

// ---- Mobile Safari in the iOS Simulator ----

/** Exit 0 means remote automation is on; it never prompts with stdin closed. */
function safaridriverEnabled(): boolean {
  return (
    spawnSync("safaridriver", ["--enable"], { stdio: ["ignore", "ignore", "ignore"] }).status === 0
  );
}

/** A booted iPhone simulator's UDID, booting the first available one if none is. */
function bootedIphone(): string {
  type Device = { udid: string; name: string; state: string; isAvailable: boolean };
  const list = JSON.parse(
    execFileSync("xcrun", ["simctl", "list", "devices", "available", "--json"], {
      encoding: "utf8",
    }),
  ) as { devices: Record<string, Device[]> };
  const iphones = Object.entries(list.devices)
    .filter(([runtime]) => runtime.includes("iOS"))
    .flatMap(([, devices]) => devices)
    .filter((device) => device.name.startsWith("iPhone") && device.isAvailable);
  const booted = iphones.find((device) => device.state === "Booted");
  if (booted) return booted.udid;
  const device = iphones[0];
  assert(device, "no iPhone simulator installed (Xcode → Settings → Components)");
  execFileSync("xcrun", ["simctl", "boot", device.udid]);
  execFileSync("xcrun", ["simctl", "bootstatus", device.udid, "-b"], { stdio: "ignore" });
  return device.udid;
}

/** One Mobile Safari automation session in the iOS Simulator. */
type SimulatorSession = {
  navigate(url: string): Promise<void>;
  client(name: string): Client;
  touch(points: { x: number; y: number }[]): Promise<void>;
  stop(): Promise<void>;
};

/** A minimal W3C WebDriver client for one safaridriver session. */
class SafariSession implements SimulatorSession {
  private readonly base: string;
  private readonly driver: ChildProcess;

  private constructor(base: string, driver: ChildProcess) {
    this.base = base;
    this.driver = driver;
  }

  static async start(udid: string): Promise<SafariSession> {
    const port = await freePort();
    const driver = spawn("safaridriver", ["-p", String(port)], { stdio: "ignore" });
    const root = `http://127.0.0.1:${port}`;
    try {
      await until("safaridriver", async () => (await fetch(`${root}/status`)).ok, 15_000);
      const response = await fetch(`${root}/session`, {
        method: "POST",
        body: JSON.stringify({
          capabilities: {
            alwaysMatch: {
              browserName: "safari",
              platformName: "iOS",
              "safari:useSimulator": true,
              "safari:deviceUDID": udid,
            },
          },
        }),
      });
      const body = (await response.json()) as {
        value: { sessionId?: string; message?: string; error?: string };
      };
      assert(
        body.value.sessionId,
        `safaridriver refused a session: ${body.value.error}: ${body.value.message}`,
      );
      return new SafariSession(`${root}/session/${body.value.sessionId}`, driver);
    } catch (error) {
      driver.kill();
      throw error;
    }
  }

  async command<T>(method: string, path: string, body?: object): Promise<T> {
    const response = await fetch(this.base + path, {
      method,
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = (await response.json()) as { value: T & { error?: string; message?: string } };
    if (!response.ok)
      throw new Check(`WebDriver ${path}: ${json.value.error}: ${json.value.message}`);
    return json.value;
  }

  async navigate(url: string): Promise<void> {
    await this.command("POST", "/url", { url });
  }

  client(name: string): Client {
    return {
      name,
      eval: (expression) =>
        this.command("POST", "/execute/sync", { script: `return ${expression};`, args: [] }),
    };
  }

  /** One finger along `points` in viewport CSS px. */
  async touch(points: { x: number; y: number }[]): Promise<void> {
    const [start, ...rest] = points;
    if (!start) return;
    const move = (p: { x: number; y: number }, duration: number) => ({
      type: "pointerMove",
      duration,
      origin: "viewport",
      x: Math.round(p.x),
      y: Math.round(p.y),
    });
    await this.command("POST", "/actions", {
      actions: [
        {
          type: "pointer",
          id: "finger",
          parameters: { pointerType: "touch" },
          actions: [
            move(start, 0),
            { type: "pointerDown", button: 0 },
            ...rest.map((p) => move(p, 30)),
            { type: "pointerUp", button: 0 },
          ],
        },
      ],
    });
    await this.command("DELETE", "/actions");
  }

  async stop(): Promise<void> {
    await this.command("DELETE", "").catch(() => {});
    this.driver.kill();
  }
}

type PlistValue = string | number | boolean | Buffer | { [key: string]: PlistValue };

function escapeXml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function toPlistXml(value: PlistValue): string {
  if (typeof value === "string") return `<string>${escapeXml(value)}</string>`;
  if (typeof value === "number") return `<integer>${Math.trunc(value)}</integer>`;
  if (typeof value === "boolean") return value ? "<true/>" : "<false/>";
  if (Buffer.isBuffer(value)) return `<data>${value.toString("base64")}</data>`;
  const entries = Object.entries(value)
    .map(([k, v]) => `<key>${escapeXml(k)}</key>${toPlistXml(v)}`)
    .join("");
  return `<dict>${entries}</dict>`;
}

function encodeBplist(dict: { [key: string]: PlistValue }): Buffer {
  const xml = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0">${toPlistXml(dict)}</plist>`;
  const bin = execFileSync("plutil", ["-convert", "binary1", "-o", "-", "--", "-"], {
    input: xml,
  });
  const frame = Buffer.allocUnsafe(4 + bin.length);
  frame.writeUInt32BE(bin.length, 0);
  bin.copy(frame, 4);
  return frame;
}

function decodeBplistXml(payload: Buffer): string {
  return execFileSync("plutil", ["-convert", "xml1", "-o", "-", "--", "-"], {
    input: payload,
    encoding: "utf8",
  });
}

function plistString(xml: string, key: string): string | undefined {
  const match = xml.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`));
  return match?.[1];
}

function plistData(xml: string, key: string): string | undefined {
  const match = xml.match(new RegExp(`<key>${key}</key>\\s*<data>([\\s\\S]*?)</data>`));
  return match?.[1]
    ? Buffer.from(match[1].replace(/\s+/g, ""), "base64").toString("utf8")
    : undefined;
}

/**
 * Direct WebKit Remote Web Inspector Automation client over the Simulator's `RWI_LISTEN_SOCKET`.
 * Speaks the exact same `Automation.*` JSON-RPC protocol that `safaridriver` sends to Mobile
 * Safari, used when `safaridriver` cannot match a cryptex-mounted Simulator runtime.
 */
class RwiSafariSession implements SimulatorSession {
  private readonly socket: Socket;
  private readonly connId: string;
  private readonly sessionId: string;
  private readonly safariId: string;
  private readonly autoPageId: number;
  private readonly handle: string;
  private seq = 0;
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();

  private constructor(
    socket: Socket,
    connId: string,
    sessionId: string,
    safariId: string,
    autoPageId: number,
    handle: string,
  ) {
    this.socket = socket;
    this.connId = connId;
    this.sessionId = sessionId;
    this.safariId = safariId;
    this.autoPageId = autoPageId;
    this.handle = handle;
  }

  static async start(udid: string): Promise<RwiSafariSession> {
    // Ensure Mobile Safari exposes its Automation target inside this Simulator.
    spawnSync(
      "xcrun",
      [
        "simctl",
        "spawn",
        udid,
        "defaults",
        "write",
        "com.apple.webinspectord",
        "RemoteAutomationEnabled",
        "-bool",
        "true",
      ],
      { stdio: "ignore" },
    );
    spawnSync("xcrun", ["simctl", "launch", udid, "com.apple.mobilesafari"], { stdio: "ignore" });
    const socketPath = execFileSync("xcrun", ["simctl", "getenv", udid, "RWI_LISTEN_SOCKET"], {
      encoding: "utf8",
    }).trim();
    assert(socketPath, "booted Simulator did not expose RWI_LISTEN_SOCKET");

    const socket = createConnection(socketPath);
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", () => resolve());
      socket.once("error", reject);
    });

    const connId = randomUUID().toUpperCase();
    const sessionId = randomUUID().toUpperCase();
    const send = (selector: string, arg: { [key: string]: PlistValue }) => {
      socket.write(encodeBplist({ __selector: selector, __argument: arg }));
    };

    let buf = Buffer.alloc(0);
    const listeners: ((xml: string) => void)[] = [];
    socket.on("data", (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf.readUInt32BE(0);
        if (buf.length < 4 + len) break;
        const body = buf.subarray(4, 4 + len);
        buf = buf.subarray(4 + len);
        const xml = decodeBplistXml(body);
        for (const fn of [...listeners]) fn(xml);
      }
    });

    const { safariId, autoPageId } = await new Promise<{ safariId: string; autoPageId: number }>(
      (resolve, reject) => {
        let foundSafari: string | undefined;
        let requested = false;
        const timer = setTimeout(
          () =>
            reject(new Check("timed out waiting for Simulator Mobile Safari automation target")),
          15_000,
        );
        const onMsg = (xml: string) => {
          const sel = plistString(xml, "__selector");
          if (sel === "_rpc_applicationUpdated:" && xml.includes("com.apple.mobilesafari")) {
            foundSafari = plistString(xml, "WIRApplicationIdentifierKey") ?? foundSafari;
            const readyFlag =
              xml.includes("<key>WIRIsApplicationReadyKey</key>\n\t\t<true/>") ||
              /<key>WIRIsApplicationReadyKey<\/key>\s*<true\/>/.test(xml);
            if (foundSafari && readyFlag && !requested) {
              requested = true;
              send("_rpc_forwardAutomationSessionRequest:", {
                WIRConnectionIdentifierKey: connId,
                WIRApplicationIdentifierKey: foundSafari,
                WIRSessionIdentifierKey: sessionId,
                WIRSessionCapabilitiesKey: {
                  "org.webkit.webdriver.accept-insecure-certificates": true,
                },
              });
            }
          } else if (sel === "_rpc_applicationSentListing:" && xml.includes("WIRTypeAutomation")) {
            const appId = plistString(xml, "WIRApplicationIdentifierKey") ?? foundSafari;
            const autoDict = xml.match(
              /<dict>(?:(?!<\/dict>)[\s\S])*?<string>WIRTypeAutomation<\/string>(?:(?!<\/dict>)[\s\S])*?<\/dict>/,
            )?.[0];
            const pageStr = autoDict?.match(
              /<key>WIRPageIdentifierKey<\/key>\s*<integer>(\d+)<\/integer>/,
            )?.[1];
            if (appId && pageStr) {
              clearTimeout(timer);
              listeners.splice(listeners.indexOf(onMsg), 1);
              resolve({ safariId: appId, autoPageId: Number(pageStr) });
            }
          }
        };
        listeners.push(onMsg);
        send("_rpc_reportIdentifier:", { WIRConnectionIdentifierKey: connId });
      },
    );

    send("_rpc_forwardSocketSetup:", {
      WIRConnectionIdentifierKey: connId,
      WIRApplicationIdentifierKey: safariId,
      WIRPageIdentifierKey: autoPageId,
      WIRSenderKey: sessionId,
      WIRAutomaticallyPause: false,
    });

    const session = new RwiSafariSession(socket, connId, sessionId, safariId, autoPageId, "");
    listeners.push((xml) => {
      if (plistString(xml, "__selector") !== "_rpc_applicationSentData:") return;
      const raw = plistData(xml, "WIRMessageDataKey");
      if (!raw) return;
      const msg = JSON.parse(raw) as {
        id?: number;
        result?: unknown;
        error?: { message?: string };
      };
      if (typeof msg.id !== "number") return;
      const entry = session.pending.get(msg.id);
      if (!entry) return;
      session.pending.delete(msg.id);
      if (msg.error) entry.reject(new Check(`WebKit Automation: ${msg.error.message ?? raw}`));
      else entry.resolve(msg.result);
    });

    const created = (await session.rpc("Automation.createBrowsingContext")) as { handle: string };
    assert(created.handle, "Mobile Safari did not return a browsing context handle");
    (session as unknown as { handle: string }).handle = created.handle;
    return session;
  }

  private rpc(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = ++this.seq;
    const payload = Buffer.from(JSON.stringify({ id, method, params }), "utf8");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Check(`WebKit Automation ${method} timed out`));
      }, 20_000);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.socket.write(
        encodeBplist({
          __selector: "_rpc_forwardSocketData:",
          __argument: {
            WIRConnectionIdentifierKey: this.connId,
            WIRApplicationIdentifierKey: this.safariId,
            WIRPageIdentifierKey: this.autoPageId,
            WIRSenderKey: this.sessionId,
            WIRSocketDataKey: payload,
          },
        }),
      );
    });
  }

  async navigate(url: string): Promise<void> {
    await this.rpc("Automation.navigateBrowsingContext", { handle: this.handle, url });
  }

  client(name: string): Client {
    return {
      name,
      eval: async <T>(expression: string): Promise<T> => {
        const res = (await this.rpc("Automation.evaluateJavaScriptFunction", {
          browsingContextHandle: this.handle,
          frameHandle: "",
          function: `function(){ return (${expression}); }`,
          arguments: [],
        })) as { result?: string };
        return (res.result ? JSON.parse(res.result) : undefined) as T;
      },
    };
  }

  /** One finger along `points` in viewport CSS px via WebKit's native touch generator. */
  async touch(points: { x: number; y: number }[]): Promise<void> {
    const [start, ...rest] = points;
    if (!start) return;
    const at = (p: { x: number; y: number }) => ({ x: Math.round(p.x), y: Math.round(p.y) });
    const s = at(start);
    const steps: { states: Record<string, unknown>[] }[] = [
      {
        states: [
          {
            sourceId: "finger",
            origin: "Viewport",
            location: s,
            mouseInteraction: "Move",
            duration: 0,
          },
        ],
      },
      { states: [{ sourceId: "finger", pressedButton: "Left", mouseInteraction: "Down" }] },
      // A 1 px initial nudge lets UITouch flush pointerdown/touchstart before dragging.
      {
        states: [
          {
            sourceId: "finger",
            origin: "Viewport",
            location: { x: s.x + 1, y: s.y },
            pressedButton: "Left",
            mouseInteraction: "Move",
            duration: 60,
          },
        ],
      },
      ...rest.map((p) => ({
        states: [
          {
            sourceId: "finger",
            origin: "Viewport",
            location: at(p),
            pressedButton: "Left",
            mouseInteraction: "Move",
            duration: 30,
          },
        ],
      })),
      { states: [{ sourceId: "finger", mouseInteraction: "Up" }] },
    ];
    await this.rpc("Automation.performInteractionSequence", {
      handle: this.handle,
      frameHandle: "",
      inputSources: [{ sourceId: "finger", sourceType: "Touch" }],
      steps,
    });
  }

  async stop(): Promise<void> {
    await this.rpc("Automation.closeBrowsingContext", { handle: this.handle }).catch(() => {});
    this.socket.destroy();
  }
}

async function startSimulatorSession(udid: string): Promise<SimulatorSession> {
  if (safaridriverEnabled()) {
    try {
      return await SafariSession.start(udid);
    } catch {
      // Fall back to the Simulator's native RWI Automation socket when safaridriver cannot match
      // a cryptex-mounted runtime.
    }
  }
  return RwiSafariSession.start(udid);
}

async function simulatorLeg(browser: Browser, origin: string): Promise<void> {
  const udid = bootedIphone();
  let session: SimulatorSession;
  try {
    session = await startSimulatorSession(udid);
  } catch (error) {
    const step = `run \`safaridriver --enable\` (asks for an admin's macOS password), or Safari → Settings → Developer → "Allow remote automation"; then rerun \`task device:check\` (${error instanceof Error ? error.message : String(error)})`;
    report("simulator", "blocked", step);
    report("cross-engine join", "blocked", step);
    return;
  }
  const { url } = roomUrl(origin);
  const safari = session.client("mobile safari");
  try {
    try {
      await session.navigate(url());
      await ready(safari);
      // Let the toolbar settle after load, the way a person would wait before drawing.
      await sleep(1000);
      const geometry = `(() => {
        const probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)';
        document.body.append(probe);
        const style = getComputedStyle(probe);
        const insets = { top: parseFloat(style.paddingTop), bottom: parseFloat(style.paddingBottom) };
        probe.remove();
        const title = document.querySelector('.titlebar').getBoundingClientRect();
        const palette = document.querySelector('.palette').getBoundingClientRect();
        const win = document.querySelector('.window').getBoundingClientRect();
        const canvas = document.querySelector('canvas').getBoundingClientRect();
        return {
          insets, titleTop: title.top, paletteBottom: palette.bottom, windowBottom: win.bottom,
          innerHeight, visualHeight: visualViewport.height, scale: visualViewport.scale,
          scrollX, scrollY, offsetTop: visualViewport.offsetTop,
          canvas: { x: canvas.left + canvas.width / 2, y: canvas.top + canvas.height / 2 },
        };
      })()`;
      type Geometry = {
        insets: { top: number; bottom: number };
        titleTop: number;
        paletteBottom: number;
        windowBottom: number;
        innerHeight: number;
        visualHeight: number;
        scale: number;
        scrollX: number;
        scrollY: number;
        offsetTop: number;
        canvas: { x: number; y: number };
      };
      const before = await safari.eval<Geometry>(geometry);
      const shapes = await shapeCount(safari);
      await session.touch(strokePath(before.canvas.x, before.canvas.y));
      await expectShapes(safari, shapes + 1, "a single-finger drag commits one stroke");
      await sleep(500);
      const after = await safari.eval<Geometry>(geometry);
      const shot = join(tmpdir(), `paint-device-check-${Date.now()}`);
      mkdirSync(shot, { recursive: true });
      const screenshot = join(shot, "simulator.png");
      execFileSync("xcrun", ["simctl", "io", udid, "screenshot", screenshot], { stdio: "ignore" });

      assert(after.scale === 1, `visualViewport.scale is ${after.scale}`);
      assert(
        after.scrollX === 0 && after.scrollY === 0 && after.offsetTop === 0,
        `page scrolled: ${JSON.stringify(after)}`,
      );
      // The notch, the home indicator, and Safari's toolbars.
      assert(
        after.titleTop >= after.insets.top,
        `title bar under the notch: ${JSON.stringify(after)}`,
      );
      assert(
        after.paletteBottom <= after.visualHeight - after.insets.bottom + 0.5 &&
          after.windowBottom <= after.visualHeight + 0.5,
        `layout under the home indicator or toolbar: ${JSON.stringify(after)}`,
      );
      report("simulator", "pass", `screenshot ${screenshot}`);
    } catch (error) {
      report("simulator", "fail", error instanceof Error ? error.message : String(error));
    }

    // Cross-engine: desktop Chromium joins the same room.
    const context = await browser.newContext();
    try {
      const desktop = await openClient(context, "desktop chromium", url());
      const n = await shapeCount(safari);
      await mouseStroke(desktop.page, 0, 60);
      const c = await safari.eval<{ x: number; y: number }>(
        "(() => { const r = document.querySelector('canvas').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()",
      );
      await session.touch(strokePath(c.x, c.y - 80));
      await converge(safari, desktop.client, n + 2);
      report("cross-engine join", "pass", "Mobile Safari and desktop Chromium count two and match");
    } catch (error) {
      report("cross-engine join", "fail", error instanceof Error ? error.message : String(error));
    } finally {
      await context.close();
    }
  } finally {
    await session.stop();
  }
}

// ---- Main ----

const args = process.argv.slice(2);
const unknown = args.filter((arg) => !LEGS.includes(arg as Leg));
if (unknown.length) {
  console.error(`unknown leg: ${unknown.join(", ")} (legs: ${LEGS.join(", ")})`);
  process.exit(2);
}
const selected: Leg[] = args.length ? (args as Leg[]) : [...LEGS];

const server = await startDevServer();
const browsers: Partial<Record<"chromium" | "webkit", Browser>> = {};
const launch = async (engine: "chromium" | "webkit") => {
  browsers[engine] ??= await (engine === "chromium" ? chromium : webkit).launch();
  return browsers[engine];
};

const run = async (leg: string, fn: () => Promise<string>) => {
  try {
    report(leg, "pass", await fn());
  } catch (error) {
    report(leg, "fail", error instanceof Error ? error.message : String(error));
  }
};

try {
  for (const leg of selected) {
    console.log(`… ${leg}`);
    if (leg === "chromium")
      await run(leg, async () => chromiumLeg(await launch("chromium"), server.origin));
    if (leg === "webkit")
      await run(leg, async () => webkitLeg(await launch("webkit"), server.origin));
    if (leg === "p2p")
      await run("blocked P2P", async () => p2pLeg(await launch("chromium"), server.origin));
    if (leg === "simulator") {
      try {
        await simulatorLeg(await launch("chromium"), server.origin);
      } catch (error) {
        report("simulator", "fail", error instanceof Error ? error.message : String(error));
      }
    }
  }
} finally {
  await Promise.all(Object.values(browsers).map((browser) => browser?.close()));
  server.stop();
}

console.log("");
for (const { check, status } of results) console.log(`${status.padEnd(7)} ${check}`);
process.exit(results.every((result) => result.status === "pass") ? 0 : 1);
