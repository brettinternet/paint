import { createUserIdentity, type JoinRoomConfig, scale } from "trystero";
import { LOBBY } from "../room";

// The public lobby's networking rules (SPEC "Public lobby"): a multi-hop mesh for crowds, and
// peers that flood are cut off whole rather than dropping their updates one by one, which would
// let documents diverge. The document rules live in `PaintDoc` limits.

/** Dev only: `?app=NAME` keeps test traffic, such as a flood, away from real rooms. */
const devApp = import.meta.env.DEV ? new URLSearchParams(location.search).get("app") : null;
export const APP_ID = devApp ? `brett.cloud/paint/${devApp}` : "brett.cloud/paint";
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
  if (id !== LOBBY) return { appId: APP_ID };
  return {
    appId: APP_ID,
    identity: createUserIdentity,
    use: [scale()],
    maxUsers: LOBBY_MAX_USERS,
    maxReceiveBytes: LOBBY_MAX_RECEIVE_BYTES,
  };
}

/**
 * Meters each peer's messages and bytes over fixed windows. Returns whether to accept a message; a
 * peer over either budget is reported to `onFlood` once and refused from then on.
 */
export function floodGuard(
  limits: FloodLimits,
  onFlood: (peer: string) => void,
  now: () => number = Date.now,
): (peer: string, bytes: number) => boolean {
  const meters = new Map<string, { start: number; messages: number; bytes: number }>();
  const flooded = new Set<string>();
  return (peer, bytes) => {
    if (flooded.has(peer)) return false;
    const t = now();
    let meter = meters.get(peer);
    if (!meter || t - meter.start >= limits.windowMs) {
      meter = { start: t, messages: 0, bytes: 0 };
      meters.set(peer, meter);
    }
    meter.messages++;
    meter.bytes += bytes;
    if (meter.messages <= limits.maxMessages && meter.bytes <= limits.maxBytes) return true;
    flooded.add(peer);
    meters.delete(peer);
    onFlood(peer);
    return false;
  };
}
