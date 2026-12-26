import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";

const ORIGIN = "https://brett.cloud";
const KEY_ID = "test-key-id";
const TOKEN = "test-api-token";
const configured = { ...env, TURN_KEY_ID: KEY_ID, TURN_KEY_API_TOKEN: TOKEN };

const UPSTREAM = {
  iceServers: [
    { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:53"] },
    {
      urls: [
        "turn:turn.cloudflare.com:3478?transport=udp",
        "turn:turn.cloudflare.com:53?transport=udp",
        "turns:turn.cloudflare.com:443?transport=tcp",
      ],
      username: "user",
      credential: "pass",
    },
  ],
};

function mockUpstream(response: () => Response = () => Response.json(UPSTREAM, { status: 201 })) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async () => response());
}

function turn(
  options: { origin?: string | null; ip?: string; headers?: Record<string, string> } = {},
  workerEnv: Cloudflare.Env = configured,
): Promise<Response> {
  const headers: Record<string, string> = {
    "CF-Connecting-IP": options.ip ?? crypto.randomUUID(),
    ...options.headers,
  };
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin !== null) headers.Origin = origin;
  const request = new Request("https://brett.cloud/paint-relay/turn", { headers });
  return Promise.resolve(
    worker.fetch(request as Request<unknown, IncomingRequestCfProperties>, workerEnv),
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("/turn", () => {
  it("mints ICE servers with the secret key, dropping port 53", async () => {
    const upstream = mockUpstream();
    const res = await turn();
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({
      iceServers: [
        { urls: ["stun:stun.cloudflare.com:3478"] },
        {
          urls: [
            "turn:turn.cloudflare.com:3478?transport=udp",
            "turns:turn.cloudflare.com:443?transport=tcp",
          ],
          username: "user",
          credential: "pass",
        },
      ],
    });

    const [url, init] = upstream.mock.calls[0] ?? [];
    expect(url).toBe(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${KEY_ID}/credentials/generate-ice-servers`,
    );
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("accepts a same-origin request, which carries no Origin header", async () => {
    mockUpstream();
    const res = await turn({ origin: null, headers: { "Sec-Fetch-Site": "same-origin" } });
    expect(res.status).toBe(200);
  });

  it("refuses other origins without calling upstream", async () => {
    const upstream = mockUpstream();
    for (const origin of ["https://evil.example", "http://localhost:5173", "null", null]) {
      const res = await turn({ origin, headers: { "Sec-Fetch-Site": "cross-site" } });
      expect(res.status).toBe(403);
    }
    expect(upstream).not.toHaveBeenCalled();
  });

  it("answers 503 when the secrets are absent", async () => {
    const upstream = mockUpstream();
    const res = await turn({}, env);
    expect(res.status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("answers 502 when upstream fails", async () => {
    mockUpstream(() => new Response("nope", { status: 500 }));
    expect((await turn()).status).toBe(502);
  });

  it("rate limits each client", async () => {
    mockUpstream();
    const ip = crypto.randomUUID();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await turn({ ip })).status);
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
    expect((await turn()).status).toBe(200);
  });
});
