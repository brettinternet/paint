import {
  clearUserIdentity,
  getRelaySockets,
  type JsonValue,
  joinRoom,
  type Room as PeerRoom,
} from "trystero";
import { roomLoaded } from "../persist";
import {
  LOBBY,
  onRoomClose,
  onRoomOpen,
  parseHash,
  type Room,
  type Strategy,
  strategyFromHash,
} from "../room";
import { type ConnectionState, connectionState } from "./connection";
import { type IceConfig, iceConfig } from "./ice";
import { APP_ID, type FloodGuard, floodGuard, joinConfig, LOBBY_FLOOD, OPEN_DOOR } from "./lobby";
import type { Identity, Presence } from "./presence";
import { stateVectorMessage, syncDoc } from "./sync";

// Loaded with a dynamic import after first paint. Any failure here leaves the app local-only.

/** How often the connection state is re-derived; relay sockets have no events of their own. */
const POLL_MS = 1000;
/** How long a `peer-connect-failed` shows; Trystero keeps redialing, and the peer may be gone. */
const UNREACHABLE_MS = 60_000;
const ignore = () => {};
/** Dev only: `?p2p=off` skips Trystero, so the relay is the only path between tabs. */
const P2P = !(import.meta.env.DEV && new URLSearchParams(location.search).get("p2p") === "off");
/** Dev only: `?ice=fail` blocks ICE even when a relay provides TURN credentials. */
const ICE_FAIL = import.meta.env.DEV && new URLSearchParams(location.search).get("ice") === "fail";
/** `?ice=relay` sends every peer connection through TURN, to test it against the deployed relay. */
const RELAY_ONLY = new URLSearchParams(location.search).get("ice") === "relay";
// Only builds with a relay contain or load it.
const RELAY_URL = import.meta.env.VITE_RELAY_URL;

type Signaling = { joinRoom: typeof joinRoom; getRelaySockets: typeof getRelaySockets };

const nostr: Signaling = { joinRoom, getRelaySockets };

/** Nostr ships in this chunk; the others load only for a link whose `via` names them. */
function loadSignaling(strategy: Strategy): Promise<Signaling> {
  switch (strategy) {
    case "nostr":
      return Promise.resolve(nostr);
    case "torrent":
      return import("@trystero-p2p/torrent");
    case "mqtt":
      return import("@trystero-p2p/mqtt");
  }
}

type Session = {
  strategy: Strategy;
  signaling: Signaling;
  peer: PeerRoom;
  guard: FloodGuard;
  relayFailed: boolean;
  /** Peer id to when it could not be reached. */
  unreachable: Map<string, number>;
  resync(): void;
  /** Settles once Trystero has let go of the room and its relay sockets. */
  leave(): Promise<void>;
};

function join(
  strategy: Strategy,
  signaling: Signaling,
  ice: IceConfig,
  room: Room,
  presence: Presence,
  changed: () => void,
): Session {
  const peer: PeerRoom = signaling.joinRoom({ ...joinConfig(room.id), ...ice }, room.id);
  peer.ready.catch(ignore);
  // In the lobby, a peer over budget is disconnected and ignored for the rest of this session.
  const guard =
    room.id === LOBBY
      ? floodGuard(LOBBY_FLOOD, (peerId) => peer.getPeers()[peerId]?.connection?.close())
      : OPEN_DOOR;
  // Trystero redials a closed peer: a banned one never counts as joined.
  const onPeerJoin = (fn: (peerId: string, userId: string) => void) =>
    peer.onPeerJoin(({ peerId, userId }) => {
      if (guard.welcome(peerId)) fn(peerId, userId);
    });
  const action = peer.makeAction<Uint8Array>("sync");
  const stop = syncDoc(room.doc.ydoc, {
    send: (data, target) => {
      action.send(data, target ? { target } : undefined).catch(ignore);
    },
    onMessage: (fn) =>
      action.onMessage((data, { peerId }) => {
        if (data instanceof Uint8Array && guard.admit(peerId, data.length)) fn(data, peerId);
      }),
    onPeerJoin: (fn) => onPeerJoin((peerId) => fn(peerId)),
  });

  const live = peer.makeAction<JsonValue>("live");
  const who = peer.makeUserState<Identity>("who", presence.identity, { maxBytes: 256 });
  const shared = presence.connect(room.doc, {
    send: (message, target) => {
      live.send(message as JsonValue, target ? { target } : undefined).catch(ignore);
    },
    onMessage: (fn) =>
      live.onMessage((message, { peerId, userId }) => {
        if (guard.admit(peerId, 0)) fn(message, peerId, userId);
      }),
    onPeerJoin,
    onPeerLeave: (fn) => peer.onPeerLeave(({ peerId }) => fn(peerId)),
  });
  who.onChange(
    (value, { peerId, userId, removed, self }) => {
      if (removed) shared.identify(userId, undefined);
      else if (self || guard.admit(peerId, 0)) shared.identify(userId, value);
    },
    {
      replay: true,
    },
  );
  const publish = (identity: Identity) => {
    who.set(identity).catch(ignore);
  };
  publish(presence.identity);
  const offIdentity = presence.onIdentity(publish);

  const session: Session = {
    strategy,
    signaling,
    peer,
    guard,
    relayFailed: false,
    unreachable: new Map(),
    resync: () => action.send(stateVectorMessage(room.doc.ydoc)).catch(ignore),
    leave: () => {
      offIdentity();
      shared.stop();
      stop();
      return peer.leave().catch(ignore);
    },
  };
  peer.onError((error) => {
    if (error.code === "relay-failed") session.relayFailed = true;
    else if (error.code === "peer-connect-failed") {
      // A banned peer that fails to redial is not someone the user can't reach; with a relay,
      // the document still syncs through it, so only a failure through TURN is news.
      if (guard.banned(error.peerId) || (RELAY_URL && !error.turnConfigured)) return;
      session.unreachable.set(error.peerId, Date.now());
    } else return;
    changed();
  });
  onPeerJoin((peerId) => {
    session.unreachable.delete(peerId);
    changed();
  });
  peer.onPeerLeave(changed);
  return session;
}

// MQTT clients report no socket until they have one.
const relaySockets = (session: Session | undefined) =>
  Object.values((session?.signaling ?? nostr).getRelaySockets()).filter(Boolean);
const peerConnections = (session: Session) =>
  Object.entries(session.peer.getPeers())
    .filter(([id]) => !session.guard.banned(id))
    .map(([, p]) => p.connection);
const closed = (pc: RTCPeerConnection | null) =>
  pc?.connectionState === "closed" || pc?.connectionState === "failed";

function derive(
  session: Session | undefined,
  relay: { up(): boolean; people(): number } | undefined,
): ConnectionState {
  const relays = relaySockets(session).filter((s) => s.readyState === WebSocket.OPEN).length;
  if (session && relays > 0) session.relayFailed = false;
  const now = Date.now();
  return connectionState({
    online: navigator.onLine,
    relays,
    relayLog: relay?.up() ?? false,
    relayPeople: relay?.people() ?? 0,
    peers: session ? peerConnections(session).filter((pc) => !closed(pc)).length : 0,
    relayFailed: session?.relayFailed ?? false,
    unreachable: session
      ? [...session.unreachable.values()].some((at) => now - at < UNREACHABLE_MS)
      : false,
  });
}

/** A session that cannot recover on its own: no relay socket alive, or a peer connection gone. */
function stale(session: Session): boolean {
  const sockets = relaySockets(session);
  return (
    sockets.every((s) => s.readyState >= WebSocket.CLOSING) ||
    peerConnections(session).some((pc) => closed(pc) || pc?.connectionState === "disconnected")
  );
}

/**
 * Joins each room once its stored state is applied and reports the connection state to `show`.
 * Returns a dev hook that kills the relay sockets and peer connections, as a suspended phone would.
 */
export function startSync(
  presence: Presence,
  show: (state: ConnectionState) => void,
  onRoomFull?: () => void,
): { killConnections(): void } {
  let room: Room | undefined;
  let session: Session | undefined;
  let relay: { up(): boolean; people(): number; kill(): void } | undefined;
  const refresh = () => show(derive(session, relay));
  const connect = () => {
    if (!room || !P2P) return;
    const joining = room;
    const strategy = strategyFromHash(location.hash);
    const via = parseHash(location.hash).get("via");
    if (via && via !== strategy) console.warn(`Unknown via "${via}": using nostr`);
    Promise.all([
      loadSignaling(strategy),
      ICE_FAIL ? Promise.resolve({}) : iceConfig(RELAY_URL, { relayOnly: RELAY_ONLY }),
    ])
      .then(([signaling, ice]) => {
        if (session || room !== joining) return;
        // The link changed strategy while this one loaded.
        if (strategyFromHash(location.hash) !== strategy) return connect();
        try {
          session = join(strategy, signaling, ice, joining, presence, refresh);
        } catch {
          // No WebRTC or WebCrypto: stay local.
        }
        refresh();
      })
      .catch(ignore);
  };
  const disconnect = () => {
    const left = session?.leave();
    session = undefined;
    return left;
  };

  onRoomOpen((opened) => {
    room = opened;
    // Join once stored state is applied, so the first state vector offers what this device holds.
    roomLoaded(opened).then(() => {
      if (room === opened && !session) connect();
      refresh();
    });
  });
  onRoomClose(() => {
    disconnect();
    room = undefined;
  });

  // Coming back: rejoin what died, and exchange state vectors with every peer right away. A new
  // network invalidates every path, so `online` always rejoins. Going hidden tears nothing down.
  const resume = (rejoin: boolean) => {
    // Offline there is nothing to rejoin; `online` will.
    if (!session || !navigator.onLine) return refresh();
    if (rejoin || stale(session)) {
      // Rejoin as a new peer: the peer id is fixed per identity, and the others keep their dead
      // state for the old one, ignoring it for up to a minute. Clearing the identity once the old
      // room has let go gives this tab a fresh id; names travel in presence, not the identity.
      const joined = room;
      disconnect()
        // The lobby makes a fresh identity on every join and must not touch IndexedDB.
        ?.then(() => (joined?.id === LOBBY ? undefined : clearUserIdentity(APP_ID)))
        .catch(ignore)
        .then(() => {
          if (!session && room === joined) connect();
          refresh();
        });
    } else {
      session.resync();
    }
    refresh();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") resume(false);
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) resume(false);
  });
  window.addEventListener("online", () => resume(true));
  // A new `via` in the same room ("Try another network", or an edited link) rejoins on that
  // strategy. Nothing else ever changes it: peers on different strategies cannot meet.
  window.addEventListener("hashchange", () => {
    if (!session || session.strategy === strategyFromHash(location.hash)) return;
    const joined = room;
    disconnect()?.then(() => {
      if (!session && room === joined) connect();
      refresh();
    });
    refresh();
  });
  window.addEventListener("offline", refresh);
  setInterval(refresh, POLL_MS);
  refresh();

  if (RELAY_URL) {
    import("./relay-room")
      .then(({ startRelay }) => {
        relay = startRelay(RELAY_URL, presence, refresh, onRoomFull);
      })
      .catch(ignore);
  }

  // Peers notice a closed tab at once instead of when its connections time out.
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    disconnect();
    room = undefined;
  });

  return {
    killConnections: () => {
      for (const socket of relaySockets(session)) socket.close();
      if (session) for (const pc of peerConnections(session)) pc?.close();
      relay?.kill();
      refresh();
    },
  };
}
