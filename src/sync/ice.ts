import type { TurnServerConfig } from "trystero";

// TURN credentials from the relay Worker's `GET /turn` (SPEC "Relay"). Without them, Trystero
// uses public STUN only, which about one peer pair in eight cannot get through.

/** Past this, join with STUN only: connecting must not wait on the relay. */
export const TURN_TIMEOUT_MS = 2000;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type IceConfig = { turnConfig?: TurnServerConfig[]; rtcConfig?: RTCConfiguration };

/**
 * The ICE part of Trystero's room config. Resolves within `timeoutMs` and never rejects: with no
 * relay URL, or when `/turn` fails or is slow, there is no `turnConfig`. `relayOnly` forces every
 * connection through TURN, to test it.
 */
export async function iceConfig(
  relayUrl: string | undefined,
  {
    relayOnly = false,
    timeoutMs = TURN_TIMEOUT_MS,
    fetch = globalThis.fetch as Fetch,
  }: { relayOnly?: boolean; timeoutMs?: number; fetch?: Fetch } = {},
): Promise<IceConfig> {
  const config: IceConfig = relayOnly ? { rtcConfig: { iceTransportPolicy: "relay" } } : {};
  if (!relayUrl) return config;
  const url = `${relayUrl.replace(/^ws/, "http").replace(/\/+$/, "")}/turn`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return config;
    const servers = parseServers(await res.json());
    if (servers.length > 0) config.turnConfig = servers;
  } catch {
    // Timed out, offline, or not JSON: STUN only.
  }
  return config;
}

function parseServers(body: unknown): TurnServerConfig[] {
  const list = (body as { iceServers?: unknown } | null)?.iceServers;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry): TurnServerConfig[] => {
    const { urls, username, credential } = (entry ?? {}) as Record<string, unknown>;
    const valid = [urls]
      .flat()
      .filter((u): u is string => typeof u === "string" && /^(stun|turns?):/.test(u));
    if (valid.length === 0) return [];
    const server: TurnServerConfig = { urls: valid };
    if (typeof username === "string") server.username = username;
    if (typeof credential === "string") server.credential = credential;
    return [server];
  });
}
