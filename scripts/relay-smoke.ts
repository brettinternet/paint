// Smoke test for a deployed relay: appends one encrypted entry to a throwaway room, then reads it
// back on a second socket and decrypts it. Exits 0 on success.
//
//   bun scripts/relay-smoke.ts wss://brett.cloud/paint-relay
//   bun scripts/relay-smoke.ts ws://localhost:8787/paint-relay http://localhost:5173
//
// The relay refuses other origins. The default Origin is the relay URL's own origin, which is
// the site's in production (same zone). Against `task relay:dev`, pass the Vite dev origin:
// wrangler dev rewrites an Origin of http://localhost:8787, which the relay then refuses.
import { relayKeys, seal, unseal } from "../src/sync/relay";

const TIMEOUT_MS = 15_000;

const [base, originArg] = process.argv.slice(2);
if (!base) {
  console.error("usage: bun scripts/relay-smoke.ts <relay-url> [origin]");
  process.exit(2);
}
const origin = originArg ?? new URL(base.replace(/^ws/, "http")).origin;

type Frame = { type: string; seq?: number; blob?: string; head?: number; code?: string };

/** Opens a socket, sends `request`, and resolves with the frames up to the one `done` accepts. */
function exchange(url: string, request: object, done: (frame: Frame) => boolean): Promise<Frame[]> {
  return new Promise((resolve, reject) => {
    // Bun's WebSocket accepts headers; the relay checks Origin.
    const ws = new WebSocket(url, { headers: { Origin: origin } } as unknown as string[]);
    const frames: Frame[] = [];
    ws.onopen = () => ws.send(JSON.stringify(request));
    ws.onmessage = (event) => {
      const frame: Frame = JSON.parse(String(event.data));
      if (frame.type === "error") {
        ws.close();
        reject(new Error(`relay error: ${frame.code}`));
        return;
      }
      frames.push(frame);
      if (done(frame)) {
        ws.close();
        resolve(frames);
      }
    };
    ws.onerror = () => reject(new Error(`cannot connect to ${url} with Origin ${origin}`));
    ws.onclose = (event) => reject(new Error(`closed: ${event.code} ${event.reason}`));
  });
}

async function main() {
  const room = crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: "base64url" });
  const keys = await relayKeys(room);
  const url = `${base.replace(/\/+$/, "")}/room/${keys.name}`;
  const plaintext = new TextEncoder().encode(`relay smoke ${new Date().toISOString()}`);
  const blob = (await seal(keys, plaintext)).toBase64();

  const [ack] = await exchange(url, { type: "append", blob }, (f) => f.type === "ack");
  const frames = await exchange(url, { type: "hello", after: 0 }, (f) => f.type === "synced");
  const entry = frames.find((f) => f.type === "entry" && f.seq === ack?.seq);
  if (!entry?.blob) throw new Error(`entry ${ack?.seq} not read back`);
  const opened = await unseal(keys, Uint8Array.fromBase64(entry.blob));
  if (new TextDecoder().decode(opened) !== new TextDecoder().decode(plaintext)) {
    throw new Error("decrypted entry does not match");
  }
  console.log(`ok: ${url} stored and returned seq ${ack?.seq}`);
}

const timer = setTimeout(() => {
  console.error(`timed out after ${TIMEOUT_MS} ms`);
  process.exit(1);
}, TIMEOUT_MS);
main()
  .then(() => {
    clearTimeout(timer);
    process.exit(0);
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
