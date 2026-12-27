// Agent device pass (`task device:check`): one scripted flow against the local dev server in the
// closest stand-ins for real phones that an agent can drive. Local only, not part of `task ci`.
//
//   node scripts/device-check.ts [chromium] [webkit] [simulator] [p2p] [api] [headless]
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
//   api        `window.paint` in the production build (`vite preview`, offline): exactly v, tools,
//              and call, one undo step per apply_ops, the exact renderer, the lobby's locked
//              background; then two dev clients: the agent marker reaches the other's People list
//              and Room menu, and Set name plus a reload restores no agent flag; Room → Activity…
//              lists the agent's batch, Show frames it, and Select plus Delete removes it;
//              Help → Connect agent carries the room link in its snippets, and on the Public
//              Canvas a notice opens a new private room; Help → Keyboard shortcuts… and `?` on
//              desktop and phone: sections, no repeated shortcut, scrolls without clipping,
//              keys kept from the canvas, and Esc, OK, and backdrop close it; Select hover
//              outlines and `move` cursor, and a new sticky note drags straight from Select and
//              returns there after a double-click edit
//   headless   the `paint` CLI and a Chromium tab (`?p2p=off`) on one room through a local relay
//              (`--var DEV:true`): shapes the CLI applies appear in the tab, and a stroke drawn
//              in the tab appears in `paint inspect`; then `paint mcp` in the room counts as a
//              second person, with the bot icon in the People list and its cursor at its last
//              edit, and is gone when the process ends. Needs `task agent:build` and no internet.
//
// The core flow: open a room, draw a stroke, undo, redo, open a second client on the same link,
// and confirm both count two people and hold the same shapes. Runs against the dev server because
// the hooks it reads (`window.paint`) and `?ice=fail` exist only in dev builds. Peers meet over
// the public Nostr relays, so it needs the internet; `?app=` keeps its traffic out of real rooms.
//
// Runs on the pinned Node (Playwright's WebKit is unconfirmed under Bun on macOS). The simulator
// leg needs remote automation enabled once: `safaridriver --enable`, or Safari → Settings →
// Developer → "Allow remote automation".

import { type ChildProcess, execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync } from "node:fs";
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

const LEGS = ["chromium", "webkit", "simulator", "p2p", "api", "headless"] as const;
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

/** A Vite dev server; with `env`, a second one beside the shared server, so past Vite's lock. */
async function startDevServer(
  env?: Record<string, string>,
): Promise<{ origin: string; stop(): void }> {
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
      ...(env ? ["--bypass-lock"] : []),
    ],
    // Vite echoes browser console output; the legs read the console themselves.
    { stdio: "ignore", env: { ...process.env, ...env } },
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

// ---- In-browser agent API ----

/** `window.paint.call(name, args)`'s result, or `{ error }` when it rejects. */
const agentCall = <T = Record<string, unknown>>(client: Client, name: string, args: unknown = {}) =>
  client.eval<T>(
    `window.paint.call(${JSON.stringify(name)}, ${JSON.stringify(args)}).catch((e) => ({ error: e.message }))`,
  );

const boardTotal = async (client: Client) =>
  (await agentCall<{ total: number }>(client, "get_board")).total;

/** A labeled box and an ellipse joined by an arrow, with smooth-font text: four shapes. */
const DIAGRAM = {
  ops: [
    { op: "add", ref: "a", shape: { type: "rect", x: 0, y: 0, w: 120, h: 48, fill: "Yellow" } },
    {
      op: "add",
      shape: { type: "text", x: 60, y: 24, text: "Start", anchor: "center", font: "sans" },
    },
    { op: "add", ref: "b", shape: { type: "ellipse", x: 220, y: 0, w: 100, h: 48 } },
    { op: "connect", from: "a", to: "b" },
  ],
};

async function startPreview(): Promise<{ origin: string; stop(): void }> {
  const build = spawnSync("mise", ["exec", "--", "bun", "run", "build"], { encoding: "utf8" });
  assert(build.status === 0, `build failed: ${build.stderr || build.stdout}`);
  const port = await freePort();
  const child = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port)],
    { stdio: "ignore" },
  );
  const origin = `http://127.0.0.1:${port}`;
  await until("the preview server", async () => (await fetch(`${origin}/paint/`)).ok, 30_000);
  return { origin, stop: () => child.kill() };
}

/**
 * The production build, offline: exactly `v`, `tools`, and `call`; one undo step per apply_ops;
 * the exact renderer; view and selection outside history; the public lobby's locked background.
 */
async function apiProductionCheck(browser: Browser): Promise<string> {
  const preview = await startPreview();
  const context = await browser.newContext();
  try {
    // Nothing leaves the machine, even before the context goes offline: a production build has
    // no `?app=` isolation.
    await context.route(
      (url) => !url.href.startsWith(preview.origin),
      (route) => route.abort(),
    );
    await context.routeWebSocket(/.*/, (ws) => ws.close());
    const page = await context.newPage();
    const client = playwrightClient("production", page);
    const room = randomBytes(24).toString("base64url");
    await page.goto(`${preview.origin}/paint/#room=${room}`);
    await until("the service worker to control the page", () =>
      client.eval<boolean>("Boolean(navigator.serviceWorker.controller)"),
    );
    await context.setOffline(true);
    const problems = watchConsole(page);
    await page.reload();
    await until("window.paint.v offline", () => client.eval<boolean>("window.paint?.v === 1"));

    const keys = await client.eval<string[]>("Object.keys(window.paint).sort()");
    assert(JSON.stringify(keys) === '["call","tools","v"]', `window.paint keys: ${keys}`);

    const applied = await agentCall(client, "apply_ops", DIAGRAM);
    assert(!applied.error, `apply_ops: ${applied.error}`);
    assert((await boardTotal(client)) === 4, "get_board does not return the diagram");
    const message = await client.eval<string>("document.querySelector('.message')?.textContent");
    assert(message === "Agent changed 4 shapes", `status message: ${message}`);

    const undoAll = async (what: string) => {
      await page.keyboard.press("Control+z");
      await until(what, async () => (await boardTotal(client)) === 0);
      assert((await agentCall(client, "redo")).done === true, "redo did nothing");
      assert((await boardTotal(client)) === 4, "redo did not restore the diagram");
    };
    await undoAll("one Ctrl+Z to remove the whole diagram");

    const before = await agentCall<{ camera: { zoom: number } }>(client, "get_view");
    const view = await agentCall<{ camera: { x: number; zoom: number } }>(client, "set_view", {
      center: [1000, 1000],
      zoom: 4,
    });
    const after = await agentCall<{ camera: { x: number; zoom: number } }>(client, "get_view");
    assert(
      after.camera.zoom === 4 && after.camera.x === view.camera.x && before.camera.zoom !== 4,
      `set_view: ${JSON.stringify({ before, after })}`,
    );
    const { shapes } = await agentCall<{ shapes: { id: string }[] }>(client, "get_board");
    const id = shapes[0]?.id;
    await agentCall(client, "set_selection", { ids: [id] });
    const selected = await agentCall<{ ids: string[] }>(client, "get_selection");
    const selectTool = await client.eval<string | null>(
      "document.querySelector('[data-command=\"tool.select\"]')?.ariaPressed",
    );
    assert(
      selected.ids.length === 1 && selected.ids[0] === id && selectTool === "true",
      `set_selection: ${JSON.stringify(selected)}, select tool pressed ${selectTool}`,
    );
    // Had either written history, this Ctrl+Z would undo it and leave the diagram.
    await undoAll("Ctrl+Z after set_view and set_selection to remove the diagram");

    const imported = await client.eval<Record<string, unknown>>(`(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 16;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#3080ff';
      ctx.fillRect(0, 0, 16, 16);
      const image = canvas.toDataURL('image/webp').split(',')[1];
      const data = JSON.stringify({ v: 1, shapes: [{ type: 'image', x: 0, y: 80, w: 32, h: 32, image }] });
      return window.paint.call('import_archive', { data }).catch((e) => ({ error: e.message }));
    })()`);
    assert(imported.count === 1, `import_archive: ${JSON.stringify(imported)}`);
    const render = await agentCall<{
      png: string;
      width: number;
      height: number;
      approximate: string[];
      error?: string;
    }>(client, "render_board");
    assert(!render.error, `render_board: ${render.error}`);
    const png = Buffer.from(render.png, "base64");
    assert(
      png.subarray(1, 4).toString() === "PNG" &&
        png.readUInt32BE(16) === render.width &&
        png.readUInt32BE(20) === render.height &&
        png[25] === 6,
      "render_board is not the canvas RGBA PNG",
    );
    assert(render.approximate.length === 0, `approximate: ${render.approximate}`);

    await page.evaluate(() => {
      location.hash = "#room=public";
    });
    await until("the public lobby", async () => (await boardTotal(client)) === 0);
    const refused = await agentCall(client, "apply_ops", {
      ops: [{ op: "set_background", color: "Red" }],
    });
    assert(
      String(refused.error).includes("background is locked"),
      `lobby set_background: ${JSON.stringify(refused)}`,
    );
    assert(problems.length === 0, `console: ${problems.join(" | ")}`);
    return `keys v/tools/call; 4-shape apply_ops undone by one Ctrl+Z and redone; ${render.width}x${render.height} RGBA render, approximate empty; lobby refused set_background; console clean`;
  } finally {
    await context.close();
    preview.stop();
  }
}

/** Two dev clients: the agent marker reaches the other, and no reload brings it back. */
async function apiIdentityCheck(browser: Browser, origin: string): Promise<string> {
  const { url } = roomUrl(origin);
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  try {
    const [a, b] = await Promise.all(
      contexts.map((context, i) => openClient(context, `client ${i + 1}`, url())),
    );
    assert(a && b, "two clients");
    const identity = await agentCall(a.client, "set_identity", { name: "Robo", agent: true });
    assert(identity.agent === true, `set_identity: ${JSON.stringify(identity)}`);
    const stored = () => a.client.eval<string | null>("localStorage.getItem('paint.identity')");
    assert(!String(await stored()).includes("agent"), `stored: ${await stored()}`);

    await until(
      "both to count two people",
      async () => (await peopleCount(a.client)) === 2 && (await peopleCount(b.client)) === 2,
      PEER_MS,
      () => Promise.all([a, b].map(({ client }) => connection(client))),
    );
    await b.page.locator(".titlebar .people").click();
    const botRow = ".people-menu .menu-item:has(img.icon)";
    await until("the bot icon in the People list", async () =>
      (await b.page.locator(botRow).textContent())?.includes("Robo"),
    );
    await b.page.keyboard.press("Escape");
    await b.page.locator(".menu-title", { hasText: "Room" }).click();
    const roomEntry = b.page.locator('.menu-item[data-command^="room.person."]:has(img.icon)');
    await until("the bot icon in the Room menu", async () =>
      (await roomEntry.textContent())?.includes("Robo"),
    );
    await b.page.keyboard.press("Escape");

    await a.client.eval("window.paint.runCommand('room.set-name')");
    await a.page.locator("#paint-name").fill("Ada");
    await a.page.keyboard.press("Enter");
    await until("Set name to apply", async () => (await stored())?.includes("Ada"));
    await a.page.reload();
    await ready(a.client);
    const reloaded = await agentCall(a.client, "get_identity");
    assert(
      reloaded.name === "Ada" &&
        reloaded.agent === false &&
        !String(await stored()).includes("agent"),
      `after reload: ${JSON.stringify(reloaded)}, stored ${await stored()}`,
    );
    return "bot icon in the other's People list and Room menu; Set name plus reload restored no agent flag";
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

/**
 * Room → Activity… on the receiving client: an agent peer's batch is listed with the bot icon,
 * Show brings it into view, and Select plus one Delete removes the whole batch on both clients.
 */
async function apiActivityCheck(browser: Browser, origin: string): Promise<string> {
  const { url } = roomUrl(origin);
  const contexts = await Promise.all([
    browser.newContext(),
    browser.newContext({ viewport: { width: 1024, height: 768 } }),
  ]);
  try {
    const [a, b] = await Promise.all(
      contexts.map((context, i) => openClient(context, `client ${i + 1}`, url())),
    );
    assert(a && b, "two clients");
    await agentCall(a.client, "set_identity", { name: "Robo", agent: true });
    await until(
      "both to count two people",
      async () => (await peopleCount(a.client)) === 2 && (await peopleCount(b.client)) === 2,
      PEER_MS,
      () => Promise.all([a, b].map(({ client }) => connection(client))),
    );
    // Remote batches right after someone arrives count as catch-up sync (CATCHUP_MS).
    await b.page.waitForTimeout(2500);
    const applied = await agentCall(a.client, "apply_ops", DIAGRAM);
    assert(!applied.error, `apply_ops: ${applied.error}`);
    await expectShapes(b.client, 4, "the agent's diagram arrives");
    await agentCall(b.client, "set_view", { center: [5000, 5000] });

    const dialog = b.page.locator('dialog[aria-label="Activity"]');
    const open = async () => {
      await b.page.locator(".menu-title", { hasText: "Room" }).click();
      await b.page.locator('.menu-item[data-command="room.activity"]').click();
      await until("the Activity dialog", () => dialog.isVisible());
    };
    await open();
    const row = dialog.locator(".activity-row").first();
    const text = await row.textContent();
    assert(
      (await dialog.locator(".activity-row").count()) === 1 &&
        text?.includes("Robo") &&
        text.includes("added 4 shapes") &&
        (await row.locator(".activity-who img.icon").count()) === 1,
      `Activity row: ${text}`,
    );
    const shot = join(tmpdir(), `paint-device-check-activity-${Date.now()}.png`);
    await b.page.screenshot({ path: shot });
    await row.getByRole("button", { name: "Show" }).click();
    assert(!(await dialog.isVisible()), "Show left the dialog open");
    const { bounds } = await agentCall<{
      bounds: { x0: number; y0: number; x1: number; y1: number };
    }>(b.client, "get_view");
    assert(
      bounds.x0 <= 0 && bounds.y0 <= 0 && bounds.x1 >= 320 && bounds.y1 >= 48,
      `Show: view ${JSON.stringify(bounds)}`,
    );

    await open();
    await row.getByRole("button", { name: "Select" }).click();
    const selected = await agentCall<{ ids: string[] }>(b.client, "get_selection");
    assert(
      JSON.stringify([...selected.ids].sort()) === JSON.stringify(await shapeIds(b.client)),
      `Select: ${JSON.stringify(selected)}`,
    );
    await b.page.keyboard.press("Delete");
    await expectShapes(b.client, 0, "one Delete removes the batch");
    await expectShapes(a.client, 0, "the removal reaches the agent");
    return `agent batch listed with the bot icon; Show framed it; Select plus Delete removed all 4; screenshot ${shot}`;
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

/**
 * Shape locking with a real mouse: a drag that starts on a locked filled rect marquees the note
 * on it instead of moving the rect, a tap selects the rect in its locked state, Ctrl+Shift+L
 * unlocks it, and then the same drag moves it.
 */
async function apiLockingCheck(browser: Browser, origin: string): Promise<string> {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  try {
    const { page, client } = await openClient(context, "locking", roomUrl(origin).url());
    const applied = await agentCall<{ results: { id: string }[]; error?: string }>(
      client,
      "apply_ops",
      {
        ops: [
          { op: "add", shape: { type: "rect", x: 0, y: 0, w: 200, h: 200, fill: 9, locked: true } },
          { op: "add", shape: { type: "rect", x: 120, y: 120, w: 20, h: 20, fill: 11 } },
        ],
      },
    );
    assert(!applied.error, `apply_ops: ${applied.error}`);
    const [frame, note] = applied.results.map((r) => r.id) as [string, string];
    await agentCall(client, "set_view", { center: [100, 100], zoom: 2 });
    await page.keyboard.press("v");

    const camera = await client.eval<{ x: number; y: number; zoom: number }>(
      "window.paint.renderer.getCamera()",
    );
    const box = await page.locator("canvas").first().boundingBox();
    assert(box, "canvas box");
    const screen = (wx: number, wy: number) => ({
      x: box.x + (wx - camera.x) * camera.zoom,
      y: box.y + (wy - camera.y) * camera.zoom,
    });
    const drag = async (from: [number, number], to: [number, number]) => {
      const a = screen(...from);
      const b = screen(...to);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 8 });
      await page.mouse.up();
    };
    const frameShape = () =>
      client.eval<{ x: number; locked?: true }>(`window.paint.doc.get(${JSON.stringify(frame)})`);
    const selection = async () => (await agentCall<{ ids: string[] }>(client, "get_selection")).ids;

    await drag([40, 40], [160, 160]);
    const marqueed = await selection();
    assert(
      (await frameShape()).x === 0 && JSON.stringify(marqueed) === JSON.stringify([note]),
      `drag over locked: frame x ${(await frameShape()).x}, selection ${JSON.stringify(marqueed)}`,
    );

    const tap = screen(40, 40);
    await page.mouse.click(tap.x, tap.y);
    await until(
      "the locked rect to be selected",
      async () => JSON.stringify(await selection()) === JSON.stringify([frame]),
    );
    const hint = await page.locator(".hint").textContent();
    assert(hint?.startsWith("Locked"), `status hint: ${hint}`);
    const shot = join(tmpdir(), `paint-device-check-locked-${Date.now()}.png`);
    await page.screenshot({ path: shot });

    await page.keyboard.press("Control+Shift+L");
    await until("Ctrl+Shift+L to unlock", async () => (await frameShape()).locked === undefined);
    await drag([40, 40], [60, 40]);
    await until("the unlocked rect to move", async () => (await frameShape()).x === 20);
    return `drag on a locked rect marqueed the note; tap selected it with the Locked hint; Ctrl+Shift+L unlocked it and a drag moved it 20px; screenshot ${shot}`;
  } finally {
    await context.close();
  }
}

/**
 * Select power workflows with a real mouse and keyboard: right-click opens the classic context menu
 * for a group (selecting it whole), a locked shape, or empty canvas, clamped inside the viewport and
 * driven by arrow keys; Esc and the wheel close it; its Duplicate and Unlock entries run; Ctrl+G
 * groups and Ctrl+Shift+G ungroups; Alt+drag moves copies and Shift keeps a move on one axis.
 */
async function apiContextMenuCheck(browser: Browser, origin: string): Promise<string> {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  try {
    const { page, client } = await openClient(context, "context-menu", roomUrl(origin).url());
    const applied = await agentCall<{ results: { id: string }[]; error?: string }>(
      client,
      "apply_ops",
      {
        ops: [
          { op: "add", shape: { type: "rect", x: 0, y: 0, w: 80, h: 60, fill: 9, group: "card" } },
          { op: "add", shape: { type: "rect", x: 0, y: 0, w: 80, h: 12, fill: 6, group: "card" } },
          { op: "add", shape: { type: "rect", x: 120, y: 0, w: 60, h: 60, fill: 3, locked: true } },
          { op: "add", shape: { type: "rect", x: 0, y: 100, w: 30, h: 30, fill: 11 } },
        ],
      },
    );
    assert(!applied.error, `apply_ops: ${applied.error}`);
    const [border, header, frame, note] = applied.results.map((r) => r.id) as [
      string,
      string,
      string,
      string,
    ];
    await agentCall(client, "set_view", { center: [90, 60], zoom: 2 });
    await page.keyboard.press("v");

    const camera = await client.eval<{ x: number; y: number; zoom: number }>(
      "window.paint.renderer.getCamera()",
    );
    const box = await page.locator("canvas").first().boundingBox();
    assert(box, "canvas box");
    const screen = (wx: number, wy: number) => ({
      x: box.x + (wx - camera.x) * camera.zoom,
      y: box.y + (wy - camera.y) * camera.zoom,
    });
    const menu = page.locator('.menu[aria-label="Context menu"]');
    const items = async () =>
      menu
        .locator(".menu-item")
        .evaluateAll((nodes) => nodes.map((n) => (n as HTMLElement).dataset.command));
    const rightClick = async (x: number, y: number) => {
      await page.mouse.click(x, y, { button: "right" });
      await until("the context menu to open", async () => menu.isVisible());
    };
    const selection = async () =>
      [...(await agentCall<{ ids: string[] }>(client, "get_selection")).ids].sort();
    const same = (a: readonly string[], b: readonly string[]) =>
      JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
    const shape = (id: string) =>
      client.eval<{ x: number; y: number; locked?: true; group?: string } | undefined>(
        `window.paint.doc.get(${JSON.stringify(id)})`,
      );
    const count = () => client.eval<number>("window.paint.doc.shapes().length");

    // Over a group: the whole group is selected, the menu opens at the pointer with its edits.
    const onCard = screen(40, 40);
    await rightClick(onCard.x, onCard.y);
    assert(same(await selection(), [border, header]), `card selection ${await selection()}`);
    const cardItems = await items();
    assert(
      JSON.stringify(cardItems) ===
        JSON.stringify([
          "edit.cut",
          "edit.copy",
          "edit.duplicate",
          "edit.delete",
          "edit.bring-to-front",
          "edit.send-to-back",
          "edit.ungroup",
          "edit.lock",
        ]),
      `card menu ${JSON.stringify(cardItems)}`,
    );
    assert((await menu.locator(".menu-separator").count()) === 2, "card menu separators");
    const at = await menu.boundingBox();
    assert(
      at && Math.abs(at.x - onCard.x) <= 2 && Math.abs(at.y - onCard.y) <= 2,
      `menu at ${JSON.stringify(at)}, pointer ${JSON.stringify(onCard)}`,
    );
    const shot = join(tmpdir(), `paint-device-check-context-menu-${Date.now()}.png`);
    await page.screenshot({ path: shot });

    // Arrow keys move through the entries, wrapping; Esc closes without running anything.
    const focused = () =>
      page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.command);
    await page.keyboard.press("ArrowDown");
    assert((await focused()) === "edit.cut", `ArrowDown focus ${await focused()}`);
    await page.keyboard.press("ArrowUp");
    assert((await focused()) === "edit.lock", `ArrowUp focus ${await focused()}`);
    await page.keyboard.press("Escape");
    await until("Esc to close the menu", async () => !(await menu.isVisible()));
    assert(same(await selection(), [border, header]), "Esc keeps the selection");

    // Enter on Duplicate copies the group into a fresh group of its own.
    await rightClick(onCard.x, onCard.y);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await until("Duplicate to add two shapes", async () => (await count()) === 6);
    const copies = await Promise.all((await selection()).map(shape));
    assert(
      copies.length === 2 &&
        copies[0]?.group !== undefined &&
        copies[0]?.group === copies[1]?.group &&
        copies[0]?.group !== "card",
      `duplicate groups ${JSON.stringify(copies.map((c) => c?.group))}`,
    );

    // Over a locked shape: just Unlock, which unlocks that shape.
    const onFrame = screen(150, 30);
    await rightClick(onFrame.x, onFrame.y);
    assert(JSON.stringify(await items()) === '["edit.lock"]', `locked menu ${await items()}`);
    await menu.getByText("Unlock", { exact: true }).click();
    await until("Unlock to unlock the frame", async () => !(await shape(frame))?.locked);

    // Over empty canvas near the corner: clamped inside the viewport; the wheel closes it.
    const corner = { x: box.x + box.width - 4, y: box.y + box.height - 4 };
    await rightClick(corner.x, corner.y);
    assert(
      JSON.stringify(await items()) === '["edit.paste","edit.select-all"]',
      `empty menu ${await items()}`,
    );
    const clamped = await menu.boundingBox();
    assert(
      clamped && clamped.x + clamped.width <= 1024 && clamped.y + clamped.height <= 768,
      `clamped menu ${JSON.stringify(clamped)}`,
    );
    await page.mouse.wheel(0, 40);
    await until("the wheel to close the menu", async () => !(await menu.isVisible()));
    await agentCall(client, "set_view", { center: [90, 60], zoom: 2 });

    // Ctrl+G groups the selection and Ctrl+Shift+G ungroups it.
    await agentCall(client, "set_selection", { ids: [note, frame] });
    await page.keyboard.press("Control+g");
    await until("Ctrl+G to group", async () => {
      const [a, b] = await Promise.all([shape(note), shape(frame)]);
      return a?.group !== undefined && a.group === b?.group;
    });
    await page.keyboard.press("Control+Shift+g");
    await until("Ctrl+Shift+G to ungroup", async () => (await shape(note))?.group === undefined);

    // Alt+drag moves copies of the note; Shift keeps a move of the original on one axis.
    const drag = async (from: [number, number], to: [number, number], key?: string) => {
      const a = screen(...from);
      const b = screen(...to);
      await page.mouse.move(a.x, a.y);
      if (key === "Alt") await page.keyboard.down("Alt");
      await page.mouse.down();
      if (key === "Shift") await page.keyboard.down("Shift");
      await page.mouse.move(b.x, b.y, { steps: 8 });
      await page.mouse.up();
      if (key) await page.keyboard.up(key);
    };
    await agentCall(client, "set_selection", { ids: [] });
    await drag([15, 115], [55, 125], "Alt");
    await until("Alt+drag to add a copy", async () => (await count()) === 7);
    const [copy] = await selection();
    const moved = copy ? await shape(copy) : undefined;
    const original = await shape(note);
    assert(
      moved?.x === 40 && moved.y === 110 && original?.x === 0 && original.y === 100,
      `Alt+drag copy ${JSON.stringify(moved)}, original ${JSON.stringify(original)}`,
    );
    await drag([15, 115], [45, 121], "Shift");
    await until("Shift+drag to move along x only", async () => {
      const s = await shape(note);
      return s?.x === 30 && s.y === 100;
    });
    return `right-click menus for a group, a locked shape, and empty canvas (clamped), arrow keys and Esc, Duplicate regrouped, Unlock ran, wheel closed it; Ctrl+G/Ctrl+Shift+G; Alt+drag copied and Shift+drag kept to x; screenshot ${shot}`;
  } finally {
    await context.close();
  }
}

/**
 * Select and sticky-note ergonomics with a real mouse: hovering an unlocked shape outlines it and
 * shows `move`, a locked one or empty canvas `default`; a new note commits into Select with it
 * selected, drags at once, and a double-click edit ends back in Select ready for another drag.
 */
async function apiSelectNotesCheck(browser: Browser, origin: string): Promise<string> {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  try {
    const { page, client } = await openClient(context, "select notes", roomUrl(origin).url());
    const applied = await agentCall<{ results: { id: string }[]; error?: string }>(
      client,
      "apply_ops",
      {
        ops: [
          { op: "add", shape: { type: "rect", x: 0, y: 0, w: 100, h: 100, fill: 9, locked: true } },
          { op: "add", shape: { type: "rect", x: 120, y: 0, w: 40, h: 40, fill: 11 } },
        ],
      },
    );
    assert(!applied.error, `apply_ops: ${applied.error}`);
    const box = applied.results[1]?.id as string;
    await agentCall(client, "set_view", { center: [150, 80], zoom: 2 });
    await page.keyboard.press("v");

    const camera = await client.eval<{ x: number; y: number; zoom: number }>(
      "window.paint.renderer.getCamera()",
    );
    const rect = await page.locator("canvas").first().boundingBox();
    assert(rect, "canvas box");
    const screen = (wx: number, wy: number) => ({
      x: rect.x + (wx - camera.x) * camera.zoom,
      y: rect.y + (wy - camera.y) * camera.zoom,
    });
    const hoverAt = async (wx: number, wy: number) => {
      const p = screen(wx, wy);
      await page.mouse.move(p.x, p.y, { steps: 2 });
      return client.eval<{ cursor: string; outline: unknown }>(
        "({ cursor: document.querySelector('canvas').style.cursor, outline: window.paint.renderer.hover })",
      );
    };
    const drag = async (from: [number, number], to: [number, number]) => {
      const a = screen(...from);
      const b = screen(...to);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 8 });
      await page.mouse.up();
    };
    const state = () =>
      client.eval<{ tool: string; selection: string[] }>(
        "(({ tool, selection }) => ({ tool, selection }))(window.paint.getState())",
      );
    const shape = (id: string) =>
      client.eval<{ x: number; y: number; text?: string }>(
        `window.paint.doc.get(${JSON.stringify(id)})`,
      );

    const onBox = await hoverAt(140, 20);
    assert(
      onBox.cursor === "move" &&
        JSON.stringify(onBox.outline) === JSON.stringify({ x0: 120, y0: 0, x1: 160, y1: 40 }),
      `hover on a shape: ${JSON.stringify(onBox)}`,
    );
    const shot = join(tmpdir(), `paint-device-check-hover-${Date.now()}.png`);
    await page.screenshot({ path: shot });
    const onLocked = await hoverAt(50, 50);
    assert(
      onLocked.cursor === "default" && onLocked.outline === undefined,
      `hover on a locked shape: ${JSON.stringify(onLocked)}`,
    );
    const onEmpty = await hoverAt(140, 120);
    assert(
      onEmpty.cursor === "default" && onEmpty.outline === undefined,
      `hover on empty canvas: ${JSON.stringify(onEmpty)}`,
    );

    // A new note: Text with a card, type, commit; it lands selected in Select.
    await page.keyboard.press("t");
    await client.eval(
      "(({ getState, setState }) => setState({ options: { ...getState().options, text: { ...getState().options.text, card: 11, w: 96 } } }))(window.paint)",
    );
    const place = screen(120, 100);
    await page.mouse.click(place.x, place.y);
    await until("the note editor", async () => page.locator("textarea:focus").count());
    await page.keyboard.type("todo");
    await page.keyboard.press("Control+Enter");
    const created = await until("the new note selected in Select", async () => {
      const s = await state();
      return s.tool === "select" && s.selection.length === 1 ? s.selection[0] : undefined;
    });
    assert(created !== box, "selected the new note");
    const note = await shape(created);
    assert(note.text === "todo", `note text: ${note.text}`);

    // A one-line note is two lines tall: grab it 20 px below its top and drag it 20 px right.
    await drag([note.x + 10, note.y + 20], [note.x + 30, note.y + 20]);
    await until("the note to move", async () => (await shape(created)).x === note.x + 20);

    const dbl = screen(note.x + 30, note.y + 10);
    await page.mouse.dblclick(dbl.x, dbl.y);
    await until("the double-click editor", async () => (await state()).tool === "text");
    await page.keyboard.press("End");
    await page.keyboard.type("!");
    await page.keyboard.press("Control+Enter");
    await until("back in Select with the note selected", async () => {
      const s = await state();
      return s.tool === "select" && JSON.stringify(s.selection) === JSON.stringify([created]);
    });
    assert((await shape(created)).text === "todo!", "the edit committed");
    await drag([note.x + 30, note.y + 20], [note.x + 30, note.y + 40]);
    await until("the edited note to move", async () => (await shape(created)).y === note.y + 20);
    return `hover outlined the rect with move, default over locked and empty; a new note landed selected in Select, dragged, double-click edited, and dragged again; screenshot ${shot}`;
  } finally {
    await context.close();
  }
}

/**
 * Eraser intent with a real mouse over two notes on an unlocked filled column: hover outlines the
 * note, a drag across both ghosts them (not the column) until Esc cancels it, the same drag
 * released erases only the notes, and a tap on the exposed column erases it.
 */
async function apiEraserCheck(browser: Browser, origin: string): Promise<string> {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  try {
    const { page, client } = await openClient(context, "eraser", roomUrl(origin).url());
    const applied = await agentCall<{ results: { id: string }[]; error?: string }>(
      client,
      "apply_ops",
      {
        ops: [
          { op: "add", shape: { type: "rect", x: 0, y: 0, w: 200, h: 200, fill: 9 } },
          { op: "add", shape: { type: "rect", x: 20, y: 80, w: 40, h: 40, fill: 11 } },
          { op: "add", shape: { type: "rect", x: 100, y: 80, w: 40, h: 40, fill: 11 } },
        ],
      },
    );
    assert(!applied.error, `apply_ops: ${applied.error}`);
    const [column] = applied.results.map((r) => r.id) as [string];
    await agentCall(client, "set_view", { center: [100, 100], zoom: 2 });
    await page.keyboard.press("e");

    const camera = await client.eval<{ x: number; y: number; zoom: number }>(
      "window.paint.renderer.getCamera()",
    );
    const box = await page.locator("canvas").first().boundingBox();
    assert(box, "canvas box");
    const screen = (wx: number, wy: number) => ({
      x: box.x + (wx - camera.x) * camera.zoom,
      y: box.y + (wy - camera.y) * camera.zoom,
    });
    const preview = () =>
      client.eval<{ rects: unknown[]; pending: boolean }>("window.paint.renderer.erase");
    const press = async (from: [number, number], to: [number, number]) => {
      const a = screen(...from);
      const b = screen(...to);
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 12 });
    };

    const over = screen(40, 100);
    await page.mouse.move(over.x, over.y);
    await until("hover to outline the note", async () => {
      const p = await preview();
      return p.rects.length === 1 && !p.pending;
    });

    await press([40, 100], [120, 100]);
    const ghosted = await preview();
    assert(
      ghosted.pending && ghosted.rects.length === 2 && (await shapeCount(client)) === 3,
      `mid-drag: ${JSON.stringify(ghosted)}, ${await shapeCount(client)} shapes`,
    );
    const shot = join(tmpdir(), `paint-device-check-eraser-${Date.now()}.png`);
    await page.screenshot({ path: shot });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    assert((await preview()).rects.length === 0, "Esc left the preview");
    assert((await shapeCount(client)) === 3, "Esc erased shapes");

    await press([40, 100], [120, 100]);
    await page.mouse.up();
    await until(
      "the drag to erase only the notes",
      async () => JSON.stringify(await shapeIds(client)) === JSON.stringify([column]),
    );
    const exposed = screen(80, 40);
    await page.mouse.click(exposed.x, exposed.y);
    await until(
      "a tap on the exposed column to erase it",
      async () => (await shapeCount(client)) === 0,
    );
    return `hover outlined the note; a drag ghosted both notes and Esc kept them; released it erased only the notes; a tap erased the column; screenshot ${shot}`;
  } finally {
    await context.close();
  }
}
/**
 * Help → Connect agent: the room link in both snippets and on the clipboard, fresh after a room
 * switch; on the Public Canvas a notice whose button opens a new private room.
 */
async function apiConnectCheck(browser: Browser, origin: string): Promise<string> {
  const context = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  try {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: new URL(origin).origin,
    });
    const { url } = roomUrl(origin);
    let problems: string[] = [];
    const { page, client } = await openClient(context, "connect", url(), (tab) => {
      problems = watchConsole(tab);
    });
    const dialog = page.locator('dialog[aria-label="Connect agent"]');
    const open = async () => {
      await page.locator(".menu-title", { hasText: "Help" }).click();
      const item = page.locator('.menu-item[data-command="help.connect-agent"]');
      assert((await item.locator("img.icon").count()) === 1, "Connect agent has no bot icon");
      const labels = await page.locator(".menu:not([hidden]) .menu-item").allTextContents();
      const at = labels.findIndex((label) => label.startsWith("Connect agent"));
      assert(at >= 0 && labels[at + 1]?.startsWith("About"), `Help menu: ${labels}`);
      await item.click();
      await until("the Connect agent dialog", () => dialog.isVisible());
    };
    const snippets = async () => {
      const href = await page.evaluate(() => location.href);
      const guide = new URL("llms.txt", href).href;
      const prompt = await dialog.locator("#paint-connect-prompt").inputValue();
      const mcp = JSON.parse(await dialog.locator("#paint-connect-mcp").inputValue());
      const cli = await dialog.locator("#paint-connect-cli").inputValue();
      assert(
        prompt.includes(href) && prompt.includes(guide) && prompt.includes("painternet --skill"),
        `Prompt: ${prompt}`,
      );
      const server = mcp.mcpServers.paint;
      assert(
        server.command === "npx" &&
          server.args.join(" ") === "-y painternet mcp" &&
          server.env.PAINT_ROOM === href,
        `MCP config: ${JSON.stringify(mcp)}`,
      );
      assert(cli === `npx -y painternet inspect '${href}'`, `CLI: ${cli}`);
      return { href, prompt, cli, guide };
    };

    await open();
    const first = await snippets();
    const guideRes = await fetch(first.guide);
    assert(guideRes.ok, `llms.txt HTTP ${guideRes.status}`);
    assert((await guideRes.text()).includes("# Paint (`painternet`)"), "llms.txt missing header");
    await dialog.locator(".connect-snippet", { hasText: "Prompt" }).getByRole("button").click();
    const copiedPrompt = await page.evaluate(() => navigator.clipboard.readText());
    assert(copiedPrompt === first.prompt, `clipboard prompt: ${copiedPrompt}`);
    await dialog.locator(".connect-snippet", { hasText: "CLI" }).getByRole("button").click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert(copied === first.cli, `clipboard: ${copied}`);
    await dialog.locator(".connect-snippet", { hasText: "MCP" }).getByRole("button").click();
    const json = await page.evaluate(() => navigator.clipboard.readText());
    assert(JSON.parse(json).mcpServers.paint.env.PAINT_ROOM === first.href, `clipboard: ${json}`);
    const shot = join(tmpdir(), `paint-device-check-${Date.now()}`);
    mkdirSync(shot, { recursive: true });
    await page.screenshot({ path: join(shot, "connect-private.png") });
    await dialog.getByRole("button", { name: "Close" }).click();

    await client.eval("window.paint.runCommand('file.new-room')");
    await until(
      "a new room",
      async () => (await page.evaluate(() => location.href)) !== first.href,
    );
    await open();
    const second = await snippets();
    assert(second.href !== first.href, "snippets did not follow the room switch");
    await dialog.getByRole("button", { name: "Close" }).click();

    await page.evaluate(() => {
      location.hash = "#room=public";
    });
    await until("the public lobby", async () =>
      (await page.evaluate(() => location.hash)).includes("room=public"),
    );
    await open();
    assert(
      (await dialog.locator("#paint-connect-mcp").isVisible()) === false &&
        (await dialog.locator("#paint-connect-cli").isVisible()) === false,
      "public dialog shows snippets",
    );
    assert(
      await dialog.getByText("Agents connect only to private rooms.").isVisible(),
      "no private-room notice",
    );
    await page.screenshot({ path: join(shot, "connect-public.png") });
    await dialog.getByRole("button", { name: "New room" }).click();
    await until("the dialog to reopen in a new private room", async () => {
      const hash = await page.evaluate(() => location.hash);
      return (
        !hash.includes("room=public") && (await dialog.locator("#paint-connect-cli").isVisible())
      );
    });
    const third = await snippets();
    assert(third.href !== second.href, "snippets did not follow New room");
    assert(problems.length === 0, `console: ${problems.join(" | ")}`);
    return `snippets and clipboard carry the room link, refreshed after New room; public notice's New room reopens it on a private room; screenshots ${shot}`;
  } finally {
    await context.close();
  }
}

/**
 * Help → Keyboard shortcuts… and `?` on desktop and phone: every section, no shortcut on two
 * commands, inside the viewport with the list scrolling to its last row, keys kept from the
 * canvas while open, and Esc, OK, and a backdrop click each close it.
 */
async function apiShortcutsCheck(browser: Browser, origin: string): Promise<string> {
  const shot = join(tmpdir(), `paint-device-check-shortcuts-${Date.now()}`);
  mkdirSync(shot, { recursive: true });
  const notes: string[] = [];
  for (const [name, options] of [
    ["desktop", { viewport: { width: 1024, height: 768 } }],
    ["phone", PHONE],
  ] as const) {
    const context = await browser.newContext(options);
    try {
      let problems: string[] = [];
      const { page } = await openClient(
        context,
        `shortcuts ${name}`,
        roomUrl(origin).url(),
        (tab) => {
          problems = watchConsole(tab);
        },
      );
      const dialog = page.locator('dialog[aria-label="Keyboard Shortcuts"]');
      const closed = (how: string) =>
        until(`${how} to close it`, async () => !(await dialog.isVisible()));
      const byKey = async () => {
        await page.keyboard.press("?");
        await until("? to open the dialog", () => dialog.isVisible());
      };

      await page.locator(".menu-title", { hasText: "Help" }).click();
      const item = page.locator('.menu-item[data-command="help.shortcuts"]');
      assert((await item.textContent())?.endsWith("?"), `menu item: ${await item.textContent()}`);
      await item.click();
      await until("the Keyboard Shortcuts dialog", () => dialog.isVisible());

      const headings = await dialog.locator(".shortcuts-heading").allTextContents();
      assert(
        JSON.stringify(headings) ===
          JSON.stringify(["Tools", "Edit & Selection", "File, View & Room", "Canvas & Gestures"]),
        `sections: ${headings}`,
      );
      const chords = await dialog
        .locator(".shortcuts-section:not(:last-child) .shortcuts-chord")
        .allTextContents();
      const repeated = chords.filter((chord, i) => chords.indexOf(chord) !== i);
      assert(repeated.length === 0, `shortcuts on two commands: ${repeated}`);
      const labels = await dialog.locator("dt").allTextContents();
      for (const label of ["Pencil", "Undo", "Zoom to fit", "Keyboard shortcuts", "Pan"]) {
        assert(labels.includes(label), `no ${label} row: ${labels}`);
      }

      const viewport = page.viewportSize();
      const box = await dialog.boundingBox();
      assert(viewport && box, "dialog box");
      assert(
        box.x >= 0 &&
          box.y >= 0 &&
          box.x + box.width <= viewport.width &&
          box.y + box.height <= viewport.height,
        `dialog ${JSON.stringify(box)} outside ${JSON.stringify(viewport)}`,
      );
      const list = dialog.locator(".shortcuts");
      const overflow = await list.evaluate((node) =>
        [node, ...node.querySelectorAll("dt, dd")]
          .filter((cell) => cell.scrollWidth > cell.clientWidth)
          .map((cell) => cell.textContent),
      );
      assert(overflow.length === 0, `clipped: ${overflow.join(" | ")}`);
      await page.screenshot({ path: join(shot, `${name}.png`) });
      await list.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      const last = dialog.locator("dd").last();
      const [listBox, lastBox, ok] = await Promise.all([
        list.boundingBox(),
        last.boundingBox(),
        dialog.getByRole("button", { name: "OK" }).boundingBox(),
      ]);
      assert(
        listBox && lastBox && ok && lastBox.y + lastBox.height <= listBox.y + listBox.height + 1,
        `last row clipped: ${JSON.stringify({ listBox, lastBox })}`,
      );
      assert(ok.y + ok.height <= viewport.height, `OK below the screen: ${JSON.stringify(ok)}`);
      const scrolls = await list.evaluate((node) => node.scrollHeight > node.clientHeight);
      await page.screenshot({ path: join(shot, `${name}-scrolled.png`) });

      const pressed = () => page.locator('.tool[aria-pressed="true"]').getAttribute("data-command");
      const tool = await pressed();
      assert(tool && tool !== "tool.eraser", `active tool: ${tool}`);
      await page.keyboard.press("e");
      assert((await pressed()) === tool, "E reached the canvas shortcuts");
      await page.keyboard.press("Escape");
      await closed("Esc");

      await byKey();
      await dialog.getByRole("button", { name: "OK" }).click();
      await closed("OK");

      await byKey();
      await page.mouse.click(2, viewport.height - 2);
      await closed("a backdrop click");
      assert(problems.length === 0, `console: ${problems.join(" | ")}`);
      notes.push(
        `${name} ${Math.round(box.width)}×${Math.round(box.height)}${scrolls ? " scrolling" : ""}`,
      );
    } finally {
      await context.close();
    }
  }
  return `menu and ? open it; ${notes.join(", ")}; no repeated shortcut; Esc, OK, and backdrop close it; E stayed out of the canvas; screenshots ${shot}`;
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

// ---- Headless agent over a local relay ----

/** The relay Worker under `wrangler dev`, accepting the dev server's localhost origin. */
async function startLocalRelay(): Promise<{ url: string; stop(): void }> {
  const port = await freePort();
  const child = spawn(
    join(process.cwd(), "relay/node_modules/.bin/wrangler"),
    ["dev", "--var", "DEV:true", "--ip", "127.0.0.1", "--port", String(port)]
      .concat(["--inspector-port", "0", "--persist-to", mkdtempSync(join(tmpdir(), "relay-"))])
      .concat(["--log-level", "error"]),
    // Its own process group: wrangler runs workerd in children that a plain kill leaves behind.
    {
      cwd: "relay",
      detached: true,
      stdio: "ignore",
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
    },
  );
  const stop = () => {
    try {
      process.kill(-(child.pid as number), "SIGTERM");
    } catch {}
  };
  const probe = `http://127.0.0.1:${port}/paint-relay/room/${"x".repeat(16)}`;
  try {
    await until("the local relay", async () => (await fetch(probe)).status === 426, 60_000);
  } catch (error) {
    stop();
    throw error;
  }
  return { url: `ws://127.0.0.1:${port}/paint-relay`, stop };
}

/** `paint mcp` over stdio, with a bare JSON-RPC client. */
function startMcp(env: Record<string, string>) {
  const child = spawn(process.execPath, ["packages/agent/dist/paint.js", "mcp"], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const waiting = new Map<number, (message: { result?: unknown; error?: unknown }) => void>();
  let buffer = "";
  child.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
    buffer += chunk;
    for (let newline = buffer.indexOf("\n"); newline >= 0; newline = buffer.indexOf("\n")) {
      const message = JSON.parse(buffer.slice(0, newline));
      buffer = buffer.slice(newline + 1);
      waiting.get(message.id)?.(message);
    }
  });
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  let id = 0;
  const send = (message: object) => child.stdin?.write(`${JSON.stringify(message)}\n`);
  const request = (method: string, params: object) =>
    new Promise<unknown>((resolve, reject) => {
      const current = ++id;
      waiting.set(current, ({ result, error }) =>
        error ? reject(new Check(JSON.stringify(error))) : resolve(result),
      );
      send({ jsonrpc: "2.0", id: current, method, params });
    });
  return {
    async initialize() {
      await request("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "device-check", version: "0" },
      });
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
    },
    async call(name: string, args: object): Promise<Record<string, unknown>> {
      type Result = { content: { text: string }[]; isError?: boolean };
      const result = (await request("tools/call", { name, arguments: args })) as Result;
      const text = result.content.at(-1)?.text ?? "";
      if (result.isError) throw new Check(`paint mcp ${name}: ${text}`);
      return JSON.parse(text);
    },
    async stop() {
      child.stdin?.end();
      await Promise.race([exited, sleep(STEP_MS)]);
      child.kill();
    },
  };
}

async function headlessLeg(browser: Browser): Promise<string> {
  const relay = await startLocalRelay();
  let dev: { origin: string; stop(): void };
  try {
    dev = await startDevServer({ VITE_RELAY_URL: relay.url });
  } catch (error) {
    relay.stop();
    throw error;
  }
  const paint = (args: string[], input?: string) =>
    new Promise<string>((resolve, reject) => {
      const child = execFile(
        process.execPath,
        ["packages/agent/dist/paint.js", ...args],
        { env: { ...process.env, PAINT_RELAY_URL: relay.url } },
        (error, stdout, stderr) => (error ? reject(new Check(stderr.trim())) : resolve(stdout)),
      );
      child.stdin?.end(input ?? "");
    });
  const context = await browser.newContext();
  try {
    const { url } = roomUrl(dev.origin, "&p2p=off");
    let problems: string[] = [];
    const tab = await openClient(context, "chromium tab", url(), (page) => {
      problems = watchConsole(page);
    });
    const room = url();

    const box = (x: number) => ({ op: "add", shape: { type: "rect", x, y: 0, w: 40, h: 40 } });
    await paint(["apply", room], JSON.stringify([box(0), box(60)]));
    await expectShapes(tab.client, 2, "shapes applied by the CLI");

    await mouseStroke(tab.page);
    await expectShapes(tab.client, 3, "a stroke in the tab");
    await until("the stroke to reach paint inspect", async () => {
      const board = JSON.parse(await paint(["inspect", room]));
      return board.shapes.some((shape: { type: string }) => shape.type === "path");
    });

    // A live CLI edit flashes its bounds and names its author in the status bar. Remote batches
    // within 2 s of loading are catch-up sync, so the CLI apply above shows neither.
    await sleep(2000);
    await paint(["apply", room], JSON.stringify([box(120)]));
    await expectShapes(tab.client, 4, "a later CLI apply");
    await until("the remote-edit highlight", () =>
      tab.client.eval<boolean>("window.paint.renderer.highlights.length > 0"),
    );
    const notice = () => tab.client.eval<string>("document.querySelector('.message')?.textContent");
    await until(
      "the remote-edit notice",
      async () => (await notice()) === "Agent added 1 shape",
      STEP_MS,
      notice,
    );

    const mcp = startMcp({
      PAINT_RELAY_URL: relay.url,
      PAINT_ROOM: room,
      PAINT_AGENT_NAME: "Claude",
    });
    try {
      await mcp.initialize();
      const applied = await mcp.call("apply_ops", { ops: [box(200)] });
      const b = applied.affectedBounds as { x0: number; y0: number; x1: number; y1: number };
      const edit = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
      await expectShapes(tab.client, 5, "the shape paint mcp applied");
      await until("the tab to count paint mcp as a second person", async () => {
        return (await peopleCount(tab.client)) === 2;
      });
      const cursor = () =>
        tab.client.eval<number[] | null>(
          "window.paint.presence.people().find((p) => p.agent && p.name === 'Claude')?.cursor ?? null",
        );
      await until(
        "the agent's cursor at its last edit",
        async () => JSON.stringify(await cursor()) === JSON.stringify(edit),
        STEP_MS,
        cursor,
      );
      await tab.page.locator(".titlebar .people").click();
      const botRow = ".people-menu .menu-item:has(img.icon)";
      await until("the bot icon beside the agent in the People list", async () =>
        (await tab.page.locator(botRow).textContent())?.includes("Claude"),
      );
      await tab.page.keyboard.press("Escape");
    } finally {
      await mcp.stop();
    }
    await until("the agent to leave when its process ends", async () => {
      const people = await tab.client.eval<number>("window.paint.presence.people().length");
      return people === 0 && (await peopleCount(tab.client)) === 1;
    });
    assert(problems.length === 0, `console: ${problems.join(" | ")}`);
    return "CLI shapes reach the tab and the tab's stroke reaches paint inspect; a live CLI edit highlights and shows a status notice; paint mcp shows as a second person with the bot icon and its cursor at its last edit, and leaves on exit";
  } finally {
    await context.close();
    dev.stop();
    relay.stop();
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

// The headless leg serves its own build, pointed at its local relay.
const server = selected.some((leg) => leg !== "headless")
  ? await startDevServer()
  : { origin: "", stop() {} };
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
    if (leg === "api") {
      await run("api production", async () => apiProductionCheck(await launch("chromium")));
      await run("api identity", async () =>
        apiIdentityCheck(await launch("chromium"), server.origin),
      );
      await run("api activity", async () =>
        apiActivityCheck(await launch("chromium"), server.origin),
      );
      await run("api connect", async () =>
        apiConnectCheck(await launch("chromium"), server.origin),
      );
      await run("api shortcuts", async () =>
        apiShortcutsCheck(await launch("chromium"), server.origin),
      );
      await run("api locking", async () =>
        apiLockingCheck(await launch("chromium"), server.origin),
      );
      await run("api select notes", async () =>
        apiSelectNotesCheck(await launch("chromium"), server.origin),
      );
      await run("api eraser", async () => apiEraserCheck(await launch("chromium"), server.origin));
      await run("api context menu", async () =>
        apiContextMenuCheck(await launch("chromium"), server.origin),
      );
    }
    if (leg === "headless") await run(leg, async () => headlessLeg(await launch("chromium")));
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
