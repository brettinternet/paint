import { expect, test } from "bun:test";
import { iceConfig } from "./ice";

const SERVERS = [
  { urls: ["stun:stun.cloudflare.com:3478"] },
  { urls: ["turns:turn.cloudflare.com:443?transport=tcp"], username: "u", credential: "c" },
];

test("passes the relay's ICE servers as turnConfig", async () => {
  const urls: string[] = [];
  const config = await iceConfig("wss://brett.cloud/paint-relay/", {
    fetch: async (url: string) => {
      urls.push(url);
      return Response.json({ iceServers: [...SERVERS, { urls: "https://not-ice" }] });
    },
  });
  expect(urls).toEqual(["https://brett.cloud/paint-relay/turn"]);
  expect(config).toEqual({ turnConfig: SERVERS });
});

test("joins with STUN only, on time, when /turn is slow, down, or absent", async () => {
  const hang = (_: string, init: RequestInit) =>
    new Promise<Response>((_resolve, reject) =>
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
    );
  const started = Date.now();
  expect(await iceConfig("wss://relay.test", { fetch: hang, timeoutMs: 50 })).toEqual({});
  expect(Date.now() - started).toBeLessThan(1000);

  const down = async (): Promise<Response> => {
    throw new TypeError("Failed to fetch");
  };
  expect(await iceConfig("wss://relay.test", { fetch: down })).toEqual({});
  const unconfigured = async () => new Response("", { status: 503 });
  expect(await iceConfig("wss://relay.test", { fetch: unconfigured })).toEqual({});

  let called = false;
  const spy = async () => {
    called = true;
    return Response.json({ iceServers: SERVERS });
  };
  expect(await iceConfig(undefined, { fetch: spy, relayOnly: true })).toEqual({
    rtcConfig: { iceTransportPolicy: "relay" },
  });
  expect(called).toBe(false);
});
