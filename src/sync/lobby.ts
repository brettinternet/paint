import { createUserIdentity, type JoinRoomConfig, scale } from "trystero";
import { LOBBY } from "../room";

// The public lobby's networking rules (SPEC "Public lobby"): a multi-hop mesh for crowds, and
// peers that flood are cut off whole rather than dropping their updates one by one, which would
// let documents diverge. The document rules live in `PaintDoc` limits.

/** Dev only: `?app=NAME` keeps test traffic, such as a flood, away from real rooms. */
const devSearch =
  import.meta.env.DEV && typeof location !== "undefined"
    ? new URLSearchParams(location.search)
    : null;
const devApp = devSearch?.get("app") ?? null;
export const APP_ID = devApp ? `brett.cloud/paint/${devApp}` : "brett.cloud/paint";
/**
 * Dev only: `?ice=fail` gathers no ICE candidates, so every peer connection fails as it would
 * between two strict NATs. Signaling still works, so peers find each other and then can't connect.
 */
const blockIce = devSearch?.get("ice") === "fail";
const rtc: Pick<JoinRoomConfig, "rtcConfig"> = blockIce
  ? { rtcConfig: { iceServers: [], iceTransportPolicy: "relay" } }
  : {};
export const LOBBY_MAX_USERS = 50;
/** The largest message a lobby peer accepts (Trystero's default is 256 MiB). */
export const LOBBY_MAX_RECEIVE_BYTES = 8 * 1024 * 1024;

export type FloodLimits = { windowMs: number; maxMessages: number; maxBytes: number };

/** Well above a busy peer: live presence at 30 Hz, a few commits a second, one full first sync. */
export const LOBBY_FLOOD: FloodLimits = {
  windowMs: 10_000,
  maxMessages: 1000,
  maxBytes: 4 * LOBBY_MAX_RECEIVE_BYTES,
};

/**
 * How to join room `id`. `scale()` is experimental; `trystero` is pinned in package.json. Each
 * lobby join makes a fresh identity that is never stored, so a visit leaves no IndexedDB database.
 */
export function joinConfig(id: string): JoinRoomConfig {
  if (id !== LOBBY) return { appId: APP_ID, ...rtc };
  return {
    appId: APP_ID,
    ...rtc,
    identity: createUserIdentity,
    use: [scale()],
    maxUsers: LOBBY_MAX_USERS,
    maxReceiveBytes: LOBBY_MAX_RECEIVE_BYTES,
  };
}

export type FloodGuard = {
  /** Whether to accept a message of `bytes` from `peer`. */
  admit(peer: string, bytes: number): boolean;
  /** Whether `peer`, joining or redialed, may stay. */
  welcome(peer: string): boolean;
  banned(peer: string): boolean;
};

/** Lets every peer in: private rooms have no flood guard. */
export const OPEN_DOOR: FloodGuard = {
  admit: () => true,
  welcome: () => true,
  banned: () => false,
};

/**
 * Meters each peer's messages and bytes over fixed windows. A peer over either budget is banned
 * for the rest of the session: `disconnect` runs at once and again whenever it rejoins or sends,
 * since Trystero redials a closed peer.
 */
export function floodGuard(
  limits: FloodLimits,
  disconnect: (peer: string) => void,
  now: () => number = Date.now,
): FloodGuard {
  const meters = new Map<string, { start: number; messages: number; bytes: number }>();
  const banned = new Set<string>();
  const refuse = (peer: string) => {
    disconnect(peer);
    return false;
  };
  return {
    admit: (peer, bytes) => {
      if (banned.has(peer)) return refuse(peer);
      const t = now();
      let meter = meters.get(peer);
      if (!meter || t - meter.start >= limits.windowMs) {
        meter = { start: t, messages: 0, bytes: 0 };
        meters.set(peer, meter);
      }
      meter.messages++;
      meter.bytes += bytes;
      if (meter.messages <= limits.maxMessages && meter.bytes <= limits.maxBytes) return true;
      banned.add(peer);
      meters.delete(peer);
      return refuse(peer);
    },
    welcome: (peer) => !banned.has(peer) || refuse(peer),
    banned: (peer) => banned.has(peer),
  };
}
