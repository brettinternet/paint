import { type JsonValue, joinRoom } from "trystero";
import { roomLoaded } from "../persist";
import { onRoomClose, onRoomOpen, type Room } from "../room";
import type { Identity, Presence } from "./presence";
import { syncDoc } from "./sync";

// Loaded with a dynamic import after first paint. Any failure here leaves the app local-only.

const APP_ID = "brett.cloud/paint";
const ignore = () => {};

function join(room: Room, presence: Presence): () => void {
  const peer = joinRoom({ appId: APP_ID }, room.id);
  peer.ready.catch(ignore);
  peer.onError(ignore);
  const action = peer.makeAction<Uint8Array>("sync");
  const stop = syncDoc(room.doc.ydoc, {
    send: (data, target) => {
      action.send(data, target ? { target } : undefined).catch(ignore);
    },
    onMessage: (fn) =>
      action.onMessage((data, { peerId }) => {
        if (data instanceof Uint8Array) fn(data, peerId);
      }),
    onPeerJoin: (fn) => peer.onPeerJoin(({ peerId }) => fn(peerId)),
  });

  const live = peer.makeAction<JsonValue>("live");
  const who = peer.makeUserState<Identity>("who", presence.identity, { maxBytes: 256 });
  const shared = presence.connect(room.doc, {
    send: (message, target) => {
      live.send(message as JsonValue, target ? { target } : undefined).catch(ignore);
    },
    onMessage: (fn) => live.onMessage((message, { peerId, userId }) => fn(message, peerId, userId)),
    onPeerJoin: (fn) => peer.onPeerJoin(({ peerId, userId }) => fn(peerId, userId)),
    onPeerLeave: (fn) => peer.onPeerLeave(({ peerId }) => fn(peerId)),
  });
  who.onChange(
    (value, { userId, removed }) => shared.identify(userId, removed ? undefined : value),
    {
      replay: true,
    },
  );
  const publish = (identity: Identity) => {
    who.set(identity).catch(ignore);
  };
  publish(presence.identity);
  const offIdentity = presence.onIdentity(publish);

  return () => {
    offIdentity();
    shared.stop();
    stop();
    peer.leave().catch(ignore);
  };
}

export function startSync(presence: Presence): void {
  const leaves = new Map<Room, () => void>();
  onRoomOpen((room) => {
    // Join once stored state is applied, so the first state vector offers what this device holds.
    leaves.set(room, ignore);
    roomLoaded(room).then(() => {
      if (!leaves.has(room)) return;
      try {
        leaves.set(room, join(room, presence));
      } catch {
        // No WebRTC or WebCrypto: stay local.
      }
    });
  });
  onRoomClose((room) => {
    leaves.get(room)?.();
    leaves.delete(room);
  });
  // Peers notice a closed tab at once instead of when its connections time out.
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    for (const leave of leaves.values()) leave();
    leaves.clear();
  });
}
